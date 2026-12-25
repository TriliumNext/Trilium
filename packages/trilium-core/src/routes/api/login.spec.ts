import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { getContext } from "../../services/context";
import passwordEncryptionService from "../../services/encryption/password_encryption";
import options from "../../services/options";
import protectedSession from "../../services/protected_session";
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

    it("leaves the session locked when it was locked while an unlock derived the key", async () => {
        const sendMessage = vi.spyOn(ws, "sendMessageToAllClients").mockImplementation(() => {});
        const getDataKey = passwordEncryptionService.getDataKey.bind(passwordEncryptionService);
        let releaseKey = () => {};
        const keyHeld = new Promise<void>((resolve) => {
            releaseKey = resolve;
        });
        let derivationStarted = () => {};
        const started = new Promise<void>((resolve) => {
            derivationStarted = resolve;
        });
        vi.spyOn(passwordEncryptionService, "getDataKey").mockImplementation(async (password) => {
            derivationStarted();
            await keyHeld;
            return getDataKey(password);
        });

        const unlock = api.post<{ success: boolean; message?: string }>("/api/login/protected", {
            body: { password: "demo1234" }
        });
        await started;
        await api.post("/api/logout/protected");
        releaseKey();
        const res = await unlock;

        // The client reads any answer with `success: false` as a data key that cannot be read.
        expect(res.status).toBe(400);
        expect(res.body.success).toBeUndefined();
        expect(res.body.message).toBe("The protected session was locked while it was being unlocked. Try again.");
        expect(protectedSession.isProtectedSessionAvailable()).toBe(false);
        expect(sendMessage).not.toHaveBeenCalledWith({ type: "protectedSessionLogin" });
    });
});
