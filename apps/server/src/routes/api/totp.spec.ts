import { cls, options } from "@triliumnext/core";
import type { Request } from "express";
import type { TotpConfig, TotpOptions } from "time2fa";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockGenerateKey, mockValidate } = vi.hoisted(() => ({
    mockGenerateKey: vi.fn<GenerateKey>(),
    mockValidate: vi.fn<typeof import("time2fa").Hotp.validate>()
}));

vi.mock("time2fa", async (importOriginal) => ({
    ...await importOriginal<typeof import("time2fa")>(),
    Totp: { generateKey: mockGenerateKey },
    Hotp: { validate: mockValidate }
}));

import recoveryCodes from "../../services/encryption/recovery_codes.js";
import totpEncryption from "../../services/encryption/totp_encryption.js";
import sql from "../../services/sql.js";
import totpRoute from "./totp.js";

const SECRET = "JBSWY3DPEHPK3PXP";

describe("TOTP API", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockGenerateKey.mockReturnValue({ secret: SECRET, url: `otpauth://totp/Trilium:localhost?issuer=Trilium&secret=${SECRET}` });
        mockValidate.mockReturnValue(true);
        // Reset secret + codes each test, so the persist assertions below are meaningful.
        cls.init(() => {
            totpEncryption.resetTotpSecret();
            recoveryCodes.clearRecoveryCodes();
        });
    });

    it("generates a base32 secret and otpauth URL without persisting it", () => {
        const result = cls.init(() => totpRoute.generateSecret({ hostname: "localhost" } as Request));
        expect(result.success).toBe(true);
        expect(result.message).toMatch(/^[A-Z2-7]+$/);
        expect(result.url).toContain("otpauth://");
        // The request hostname is used as the account label under the "Trilium" issuer.
        expect(mockGenerateKey).toHaveBeenCalledWith(
            { issuer: "Trilium", user: "localhost" }, expect.anything());
        // Generation must not store the secret — that only happens at enable.
        expect(totpRoute.getTOTPStatus().set).toBe(false);
    });

    it("verifySecret issues recovery codes but persists nothing when the code is valid", () => {
        mockValidate.mockReturnValue(true);
        const result = runVerify({ secret: SECRET, token: "000000" }) as
            { success: boolean; recoveryCodes?: string[] };
        expect(result.success).toBe(true);
        expect(result.recoveryCodes).toHaveLength(8);
        expect(mockValidate).toHaveBeenCalledWith(
            { passcode: "000000", secret: SECRET, counter: expect.any(Number) }, expect.anything());
        // Verifying alone must neither enable TOTP nor store the recovery codes.
        expect(totpRoute.getTOTPStatus().set).toBe(false);
        expect(recoveryCodes.isRecoveryCodeSet()).toBe(false);
    });

    it("verifySecret rejects an invalid code", () => {
        mockValidate.mockReturnValue(false);
        expect(runVerify({ secret: SECRET, token: "999999" })).toEqual({ success: false });
        expect(totpRoute.getTOTPStatus().set).toBe(false);
    });

    it("verifySecret rejects missing secret or token without validating", () => {
        expect(runVerify({ token: "000000" })).toEqual({ success: false });
        expect(runVerify({ secret: SECRET })).toEqual({ success: false });
        expect(runVerify({})).toEqual({ success: false });
        expect(mockValidate).not.toHaveBeenCalled();
    });

    it("enableSecret commits the secret and recovery codes, activating TOTP", () => {
        const codes = Array.from({ length: 8 }, (_, i) => `recovery-code-${i}`);
        expect(runEnable({ secret: SECRET, recoveryCodes: codes })).toEqual({ success: true });
        expect(totpRoute.getTOTPStatus().set).toBe(true);
        expect(totpRoute.getTOTPStatus().message).toBe(true);
        expect(recoveryCodes.isRecoveryCodeSet()).toBe(true);
    });

    it("enableSecret enforces TOTP at login even when the stored mfaMethod is stale", () => {
        // Simulates an upgraded install where an older resetTotp left mfaMethod = "" behind. The
        // sign-in dropdown reads "" as "local" and never rewrites it during enrollment, so the
        // commit itself must select the TOTP method — otherwise isTotpEnabled() stays false and
        // login would silently skip the second factor the user believes is active.
        cls.init(() => options.setOption("mfaMethod", ""));
        const codes = Array.from({ length: 8 }, (_, i) => `recovery-code-${i}`);
        expect(runEnable({ secret: SECRET, recoveryCodes: codes })).toEqual({ success: true });
        expect(totpRoute.getTOTPStatus().message).toBe(true);
    });

    it("enableSecret rejects a missing secret or empty recovery codes without persisting", () => {
        expect(runEnable({ recoveryCodes: [ "a" ] })).toEqual({ success: false });
        expect(runEnable({ secret: SECRET })).toEqual({ success: false });
        expect(runEnable({ secret: SECRET, recoveryCodes: [] })).toEqual({ success: false });
        expect(totpRoute.getTOTPStatus().set).toBe(false);
    });

    it("reports the TOTP status", () => {
        const status = totpRoute.getTOTPStatus();
        expect(status.success).toBe(true);
        expect(typeof status.message).toBe("boolean");
        expect(typeof status.set).toBe("boolean");
    });

    it("resetTOTP removes the secret and the recovery codes, deactivating TOTP", () => {
        runEnable({ secret: SECRET, recoveryCodes: [ "recovery-code" ] });
        expect(totpRoute.getTOTPStatus()).toEqual(
            { success: true, message: true, set: true, isCodeAsked: true });

        expect(cls.init(() => totpRoute.resetTOTP(request({})))).toEqual({ success: true });

        expect(totpRoute.getTOTPStatus()).toEqual(
            { success: true, message: false, set: false, isCodeAsked: false });
        expect(recoveryCodes.isRecoveryCodeSet()).toBe(false);
    });

    it("enableSecret clears the legacy state: a new secret makes older copies worthless", () => {
        cls.init(() => options.setOption("secondFactorState", "legacy"));

        runEnable({ secret: SECRET, recoveryCodes: [ "recovery-code" ] });

        expect(options.getOption("secondFactorState")).toBe("");
    });

    it("writes the sign-in method, and refuses one it does not know", () => {
        const setMethod = (method: unknown) =>
            cls.init(() => totpRoute.setMethod(request({ method })));

        expect(setMethod("oauth")).toEqual({ success: true });
        expect(options.getOption("mfaMethod")).toBe("oauth");
        expect(() => setMethod("")).toThrow("Unknown sign-in method");
        expect(setMethod("totp")).toEqual({ success: true });
    });

    it("logs out the other sessions when the sign-in method or the secret changes", () => {
        const withOtherSession = (change: () => unknown) => {
            cls.init(() => {
                sql.execute("DELETE FROM sessions");
                sql.execute(`INSERT INTO sessions (id, data, expires)
                    VALUES ('current', '{}', 0), ('other', '{}', 0)`);
                change();
            });
            return sql.getColumn<string>("SELECT id FROM sessions ORDER BY id");
        };
        const totpOn = { totpEnabled: true, ssoEnabled: false };
        const totpOff = { totpEnabled: false, ssoEnabled: false };

        const enabling = request({ secret: SECRET, recoveryCodes: [ "recovery-code" ] });
        expect(withOtherSession(() => totpRoute.enableSecret(enabling))).toEqual([ "current" ]);
        expect(enabling.session.lastAuthState).toEqual(totpOn);

        const keeping = request({ method: "totp" }, totpOn);
        expect(withOtherSession(() => totpRoute.setMethod(keeping))).toEqual([ "current", "other" ]);

        const switching = request({ method: "oauth" }, totpOn);
        expect(withOtherSession(() => totpRoute.setMethod(switching))).toEqual([ "current" ]);
        expect(switching.session.lastAuthState).toEqual(totpOff);

        cls.init(() => totpRoute.setMethod(request({ method: "totp" })));
        const resetting = request({}, totpOn);
        expect(withOtherSession(() => totpRoute.resetTOTP(resetting))).toEqual([ "current" ]);
        expect(resetting.session.lastAuthState).toEqual(totpOff);
    });

    it("hands the page of the sign-in settings what this device holds", () => {
        cls.init(() => {
            options.setOption("secondFactorState", "legacy");
            options.setOption("totpWrongCodeCount", JSON.stringify({
                count: 5, lastAt: new Date().toISOString()
            }));
            options.setOption("startupRepairRecord", JSON.stringify([
                { name: "mfaMethod", count: 1, lastAt: new Date().toISOString() }
            ]));
        });
        try {
            const records = totpRoute.getSignInRecords();

            expect(records).toMatchObject(
                { secondFactorState: "legacy", wrongCodeCount: 5, attempts: [] });
            expect(records.repairs.map(({ name }) => name)).toEqual([ "mfaMethod" ]);
            expect(records.waitUntil).toBeGreaterThan(Date.now());
        } finally {
            cls.init(() => {
                for (const name of [
                    "secondFactorState",
                    "totpWrongCodeCount",
                    "startupRepairRecord"
                ] as const) {
                    options.setOption(name, "");
                }
            });
        }
    });
});

function runVerify(body: unknown) {
    return cls.init(() => totpRoute.verifySecret({ body } as unknown as Request));
}

function runEnable(body: unknown) {
    return cls.init(() => totpRoute.enableSecret(request(body)));
}

type GenerateKey = (opts: TotpOptions, config?: TotpConfig) => { secret: string; url: string };

type AuthState = Request["session"]["lastAuthState"];

/** A request of the session `current`, which logged in under `lastAuthState`. */
function request(body: unknown, lastAuthState?: AuthState) {
    return { body, session: { lastAuthState }, sessionID: "current" } as unknown as Request;
}
