import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import * as cls from "../../services/context";
import { getContext } from "../../services/context";
import options from "../../services/options";
import protectedSession from "../../services/protected_session";
import userService from "../../services/user_service";
import { encodeBase64 } from "../../services/utils/binary";
import ws from "../../services/ws";
import { CoreApiTester } from "../../test/api_tester";
import { withServerTexts } from "../../test/translations";

// The protected-session login does real scrypt (N=16384) password verification
// and data-key derivation. Under the browser provider that runs in pure JS
// (@noble/hashes), ~10x slower with V8 coverage instrumentation than Node's native
// scryptSync — enough to blow the 5s default. Give the standalone
// suite a larger timeout; the server suite keeps the strict default.
const isBrowserRuntime = typeof self !== "undefined";
if (isBrowserRuntime) {
    vi.setConfig({ testTimeout: 60000, hookTimeout: 60000 });
}

/**
 * Drives the shared core protected-session login routes through
 * {@link CoreApiTester} (no Express), so this spec runs under both the node and
 * standalone (WASM) suites.
 */
let api: CoreApiTester;

describe("Login (protected session) API (core)", () => {
    beforeAll(() => {
        api = CoreApiTester.build();
    });

    afterEach(() => {
        vi.restoreAllMocks();
        protectedSession.resetDataKey();
    });

    it("rejects a wrong protected-session password", async () => {
        const res = await api.post("/api/login/protected", {
            body: { password: "wrongpassword" }
        });
        // The rate limiter counts only a status of 400 or above.
        expect(res.status).toBe(400);
        expect(protectedSession.isProtectedSessionAvailable()).toBe(false);
    });

    it("answers data-key-unreadable to the correct password, and opens no session", async () => {
        const stored = options.getOption("encryptedDataKey");
        // A value that the recovery path of issue 510 would return as the key.
        getContext().init(() => options.setOption(
            "encryptedDataKey", encodeBase64(Uint8Array.from({ length: 12 }, (_, i) => i))));
        try {
            const res = await withServerTexts(
                { "password.session-data-key-unreadable": "unreadable" },
                () => api.post<{ success: boolean; message?: string; code?: string }>(
                    "/api/login/protected", { body: { password: "demo1234" } })
            );
            expect(res.status).toBe(200);
            expect(res.body).toEqual({
                success: false,
                message: "unreadable",
                code: "data-key-unreadable"
            });
            expect(protectedSession.isProtectedSessionAvailable()).toBe(false);
        } finally {
            getContext().init(() => options.setOption("encryptedDataKey", stored));
        }
    });

    it("logs in to the protected session with the correct password", async () => {
        const sendMessage = vi.spyOn(ws, "sendMessageToAllClients").mockImplementation(() => {});
        const res = await api.post<{ success: boolean }>("/api/login/protected", {
            body: { password: "demo1234" }
        });
        expect(res.status).toBe(200);
        expect(res.body.success).toBe(true);
        expect(protectedSession.isProtectedSessionAvailable()).toBe(true);
        expect(sendMessage).toHaveBeenCalledWith({ type: "protectedSessionLogin" });
    });

    it("touches the protected session", async () => {
        // establish a session first
        vi.spyOn(ws, "sendMessageToAllClients").mockImplementation(() => {});
        await api.post("/api/login/protected", { body: { password: "demo1234" } });

        const res = await api.post("/api/login/protected/touch");
        expect(res.status).toBe(204);
        expect(protectedSession.getLastProtectedSessionOperationDate()).toBeTruthy();
    });

    it("logs out from the protected session", async () => {
        const sendMessage = vi.spyOn(ws, "sendMessageToAllClients").mockImplementation(() => {});
        await api.post("/api/login/protected", { body: { password: "demo1234" } });
        expect(protectedSession.isProtectedSessionAvailable()).toBe(true);

        const res = await api.post("/api/logout/protected");
        expect(res.status).toBe(204);
        expect(protectedSession.isProtectedSessionAvailable()).toBe(false);
        expect(sendMessage).toHaveBeenCalledWith({ type: "protectedSessionLogout" });
    });

    // Standalone has no users, so every scope there acts for the instance.
    it.skipIf(isBrowserRuntime)("ends the shared session when an admin or the last member leaves", async () => {
        const [ alice, bob ] = cls.initAsSystem(() => [ "protected-alice", "protected-bob" ]
            .map((username) => ({ userId: userService.createUser(username, null, false) })));
        const admin = { userId: cls.initAsSystem(() => userService.getAdminUserId()) };
        const toAll = vi.spyOn(ws, "sendMessageToAllClients").mockImplementation(() => {});
        const toUser = vi.spyOn(ws, "sendMessageToUser").mockImplementation(() => {});
        const enter = (session: { userId: string }) =>
            api.post("/api/login/protected", { session, body: { password: "demo1234" } });
        const leave = async (session: { userId: string }) => {
            const { status } = await api.post("/api/logout/protected", { session });
            return [ status, protectedSession.isProtectedSessionAvailable() ];
        };

        try {
            await enter(alice);
            expect(await leave(bob)).toEqual([ 400, true ]);
            expect(await leave(alice)).toEqual([ 204, false ]);

            await enter(alice);
            await enter(bob);
            expect(await leave(alice)).toEqual([ 400, true ]);
            expect(await leave(alice)).toEqual([ 400, true ]);
            expect(await leave(bob)).toEqual([ 204, false ]);

            await enter(alice);
            await enter(bob);
            expect(await leave(admin)).toEqual([ 204, false ]);

            // Whoever entered the ended session is forgotten.
            await enter(bob);
            expect(await leave(bob)).toEqual([ 204, false ]);

            // Without a session there is nothing to end for the others, whose apps would reload.
            toAll.mockClear();
            expect(await leave(bob)).toEqual([ 204, false ]);
            expect(toAll).not.toHaveBeenCalled();
            expect(toUser).toHaveBeenCalledWith(bob.userId, { type: "protectedSessionLogout" });
        } finally {
            cls.initAsSystem(() => {
                userService.deleteUser(alice.userId);
                userService.deleteUser(bob.userId);
            });
        }
    });
});
