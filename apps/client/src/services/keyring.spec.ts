import { afterEach, describe, expect, it, vi } from "vitest";

const server = vi.hoisted(() => ({
    get: vi.fn(async (..._args: unknown[]) => ({ answer: "get" })),
    put: vi.fn(async (..._args: unknown[]) => ({ answer: "put" })),
    remove: vi.fn(async (..._args: unknown[]) => ({ answer: "remove" })),
    postWithSilentErrors: vi.fn(async (..._args: unknown[]) => ({ answer: "post" })),
    postWithTimeout: vi.fn(async (..._args: unknown[]) => ({ answer: "window" })),
    withCredentials: vi.fn(async (..._args: unknown[]) => ({ answer: "credentials" }))
}));
vi.mock("./server.js", () => ({ default: server }));

import {
    confirmInWindow, confirmWithCode, confirmWithCredentials, deleteScriptSecret,
    getKeyringErrorCode, getKeyringStatus, getScriptReview, KeyringRequestError,
    listScriptSecrets, putScriptSecret, requestConfirmation, WINDOW_CONFIRMATION_TIMEOUT_MS,
    withdrawApproval
} from "./keyring.js";

const SILENT = { silentBadRequest: true, silentNotFound: true, silentConflict: true };

afterEach(() => {
    vi.clearAllMocks();
});

describe("the requests of the keyring cards", () => {
    it("reach the routes of the keyring, with the refusals left to the cards", async () => {
        expect(await getKeyringStatus()).toEqual({ answer: "get" });
        expect(server.get).toHaveBeenLastCalledWith("keyring/status", undefined, undefined, SILENT);

        expect(await requestConfirmation({ kind: "approve", noteId: "n1" }))
            .toEqual({ answer: "post" });
        expect(server.postWithSilentErrors).toHaveBeenLastCalledWith(
            "keyring/confirmations", { kind: "approve", noteId: "n1" });

        await confirmWithCode("T 1", "ABC");
        expect(server.postWithSilentErrors).toHaveBeenLastCalledWith(
            "keyring/confirmations/T%201", { code: "ABC" });

        await confirmWithCredentials("T1", { password: "pw", code: "123456" });
        expect(server.withCredentials).toHaveBeenLastCalledWith("POST",
            "keyring/confirmations/T1", {}, { password: "pw", code: "123456" }, SILENT);

        expect(await confirmInWindow("T1")).toEqual({ answer: "window" });
        expect(server.postWithTimeout).toHaveBeenLastCalledWith("keyring/confirmations/T1",
            WINDOW_CONFIRMATION_TIMEOUT_MS, {}, undefined, SILENT);
        expect(WINDOW_CONFIRMATION_TIMEOUT_MS).toBeGreaterThan(5 * 60_000);
    });

    it("reach the routes of the secrets of scripts, with the names encoded", async () => {
        await listScriptSecrets();
        expect(server.get).toHaveBeenLastCalledWith("script-secrets", undefined, undefined, SILENT);

        const body = { value: "v", expected: 3 };
        await putScriptSecret("n/1", "a b", body);
        expect(server.put).toHaveBeenLastCalledWith(
            "script-secrets/script/n%2F1/secrets/a%20b", body, undefined, SILENT);

        await deleteScriptSecret("n1", "token", { expected: 4 });
        expect(server.remove).toHaveBeenLastCalledWith(
            "script-secrets/script/n1/secrets/token", undefined, { expected: 4 }, SILENT);

        await withdrawApproval("n1");
        expect(server.remove).toHaveBeenLastCalledWith(
            "script-secrets/script/n1/approval", undefined, undefined, SILENT);

        await getScriptReview("n1");
        expect(server.get).toHaveBeenLastCalledWith(
            "script-secrets/script/n1/review", undefined, undefined, SILENT);
    });

    it("turn a refusal into its code, and anything else into failed", async () => {
        server.get.mockRejectedValueOnce(JSON.stringify({ code: "locked" }));
        const refusal = await getKeyringStatus().then(() => null, (e: unknown) => e);
        expect(refusal).toBeInstanceOf(KeyringRequestError);
        expect(refusal).toMatchObject({ code: "locked", message: "locked" });

        server.put.mockRejectedValueOnce("not JSON");
        await expect(putScriptSecret("n1", "a", { value: "", expected: 0 }))
            .rejects.toMatchObject({ code: "failed" });

        expect(getKeyringErrorCode(new KeyringRequestError("busy"))).toBe("busy");
        expect(getKeyringErrorCode({ code: "wrong-code" })).toBe("wrong-code");
        expect(getKeyringErrorCode(JSON.stringify({ code: "made-up" }))).toBe("failed");
        expect(getKeyringErrorCode(null)).toBe("failed");
        expect(getKeyringErrorCode(new Error("network"))).toBe("failed");
    });
});
