import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import passwordService from "../../services/encryption/password";
import * as cls from "../../services/context";
import protectedSession from "../../services/protected_session";
import { getSql } from "../../services/sql/index";
import userService from "../../services/user_service";
import { CoreApiTester } from "../../test/api_tester";

// Changing/setting a password does real scrypt (N=16384) hashing + data-key
// re-derivation. Under the browser provider that runs in pure JS (@noble/hashes),
// ~10x slower with V8 coverage instrumentation than Node's native scryptSync —
// enough to blow the 5s default. Give the standalone suite a larger
// timeout; the server suite keeps the strict default.
const isBrowserRuntime = typeof self !== "undefined";
if (isBrowserRuntime) {
    vi.setConfig({ testTimeout: 60000, hookTimeout: 60000 });
}

/**
 * Drives the shared core password routes through {@link CoreApiTester} (no
 * Express), so this spec runs under both the node and standalone (WASM) suites.
 */
let api: CoreApiTester;

const REALLY = "yesIReallyWantToResetPasswordAndLoseAccessToMyProtectedNotes";

function getPasswordHash(): string | null {
    return getSql().getValue<string | null>(
        "SELECT value FROM options WHERE name = 'passwordVerificationHash'"
    );
}

describe("Password API (core)", () => {
    beforeAll(() => {
        api = CoreApiTester.build();
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("changes the password when a password is already set", async () => {
        const res = await api.post<{ success: boolean }>("/api/password/change", {
            body: { current_password: "demo1234", new_password: "newpass5678" }
        });
        expect(res.status).toBe(200);
        expect(res.body.success).toBe(true);
    });

    it("answers a wrong current password with a status that the rate limiter counts", async () => {
        const before = getPasswordHash();
        const res = await api.post("/api/password/change", {
            body: { current_password: "not-the-password", new_password: "other5678" }
        });
        expect(res.status).toBe(400);
        expect(getPasswordHash()).toBe(before);
    });

    // Standalone has no users, so every scope there acts for the instance.
    it.skipIf(isBrowserRuntime)("lets only the primary admin change or reset the password", async () => {
        const before = getPasswordHash();
        const otherAdmin = { userId: cls.initAsSystem(() => userService.createUser("password-admin", null, true)) };
        try {
            const change = await api.post("/api/password/change", {
                session: otherAdmin, body: { current_password: "newpass5678", new_password: "other5678" }
            });
            const reset = await api.post("/api/password/reset", { session: otherAdmin, query: { really: REALLY } });

            expect([ change.status, reset.status ]).toEqual([ 403, 403 ]);
            expect(getPasswordHash()).toBe(before);
        } finally {
            cls.initAsSystem(() => userService.deleteUser(otherAdmin.userId));
        }
    });

    it("resets the password only together with a new one while others sign in", async () => {
        const before = getPasswordHash();
        const hashes: (string | null)[] = [];
        vi.spyOn(userService, "hasUsersWithOwnPassword").mockReturnValue(true);
        protectedSession.setDataKey(new Uint8Array(16));

        const reset = (body: object) => api.post("/api/password/reset", { query: { really: REALLY }, body });
        expect(await reset({})).toMatchObject({ status: 200, body: { success: false, code: "new-password-required" } });
        expect((await reset({ new_password: "abc" })).status).toBe(400);
        expect(getPasswordHash()).toBe(before);

        // Nobody must find the instance without a password, which the set-password page takes.
        const pending = api.post<{ success: boolean }>("/api/password/reset", {
            query: { really: REALLY }, body: { new_password: "lost5678" }
        });
        let isDone = false;
        void pending.finally(() => { isDone = true; });
        while (!isDone) {
            hashes.push(getPasswordHash());
            await new Promise((resolve) => setTimeout(resolve, 1));
        }

        expect((await pending).body.success).toBe(true);
        expect(hashes.filter((hash) => !hash)).toEqual([]);
        expect(getPasswordHash()).not.toBe(before);
        expect(protectedSession.isProtectedSessionAvailable()).toBe(false);
        const login = await api.post<{ success: boolean }>("/api/login/protected", { body: { password: "lost5678" } });
        expect(login.body.success).toBe(true);
        protectedSession.resetDataKey();
    });

    it("sets the password via setPassword when none is set yet", async () => {
        const setPassword = vi.spyOn(passwordService, "setPassword").mockResolvedValue({ success: true });
        vi.spyOn(passwordService, "isPasswordSet").mockReturnValue(false);

        const res = await api.post<{ success: boolean }>("/api/password/change", {
            body: { new_password: "brandNew99" }
        });
        expect(res.status).toBe(200);
        expect(res.body.success).toBe(true);
        expect(setPassword).toHaveBeenCalledWith("brandNew99");
    });

    it("rejects a password reset with an incorrect confirmation (400)", async () => {
        const res = await api.post("/api/password/reset", { query: { really: "nope" } });
        expect(res.status).toBe(400);
        // password is still set
        expect(getPasswordHash()).toBeTruthy();
    });

    // Destructive: must run LAST since it clears the password options.
    it("resets the password with the correct confirmation magic string", async () => {
        const res = await api.post<{ success: boolean }>("/api/password/reset", {
            query: { really: REALLY }
        });
        expect(res.status).toBe(200);
        expect(res.body.success).toBe(true);
        expect(getPasswordHash()).toBe("");
    });
});
