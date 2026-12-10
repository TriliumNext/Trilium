import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { TokenResponse } from "./oauth.js";
import {
    createTokenProvider,
    REFRESH_SKEW_MS,
    type TokenProviderDeps,
    TokenProviderError,
    type TokenSnapshot
} from "./token_provider.js";

const NOW = Date.UTC(2026, 10, 29, 12, 0, 0);
const HOUR = 60 * 60 * 1000;

function tokenResponse(overrides: Partial<TokenResponse> = {}): TokenResponse {
    return {
        token_type: "Bearer", access_token: "new-access", refresh_token: "new-refresh",
        expires_in: 3600, ...overrides
    };
}

/** A provider over a snapshot in memory, which a write replaces. */
function setup(initial: TokenSnapshot | undefined) {
    let snapshot = initial;
    const refresh = vi.fn<TokenProviderDeps<TokenSnapshot>["refresh"]>();
    const write = vi.fn<TokenProviderDeps<TokenSnapshot>["write"]>(async (tokens) => {
        snapshot = { ...snapshot, ...tokens };
    });
    const provider = createTokenProvider({ read: () => snapshot, refresh, write });
    return { provider, refresh, write, current: () => snapshot };
}

/** A refresh that answers when the spec calls the function that it returns. */
function holdRefresh(refresh: ReturnType<typeof setup>["refresh"]) {
    let answer = (_tokens: TokenResponse) => undefined as void;
    refresh.mockReturnValue(new Promise<TokenResponse>((resolve) => {
        answer = resolve;
    }));
    return (tokens: TokenResponse) => answer(tokens);
}

beforeEach(() => {
    vi.useFakeTimers({ toFake: [ "Date" ], now: NOW });
});

afterEach(() => {
    vi.useRealTimers();
});

describe("a token provider", () => {
    it("gives the stored token while it is valid for another minute", async () => {
        const { provider, refresh } = setup(
            { accessToken: "live", refreshToken: "r", expiresAt: NOW + REFRESH_SKEW_MS + 1 });

        await expect(provider.get()).resolves.toEqual({ token: "live", isRefreshed: false });
        expect(refresh).not.toHaveBeenCalled();
    });

    it("refreshes a token within the minute, one without its expiry, and none stored",
        async () => {
            for (const snapshot of [
                { accessToken: "stale", refreshToken: "r", expiresAt: NOW + REFRESH_SKEW_MS },
                { accessToken: "stale", refreshToken: "r" },
                { refreshToken: "r" }
            ]) {
                const { provider, refresh, write } = setup(snapshot);
                refresh.mockResolvedValue(tokenResponse());

                await expect(provider.get(), JSON.stringify(snapshot))
                    .resolves.toEqual({ token: "new-access", isRefreshed: true });
                expect(refresh).toHaveBeenCalledWith("r", snapshot, undefined);
                expect(write).toHaveBeenCalledWith({
                    accessToken: "new-access", refreshToken: "new-refresh", expiresAt: NOW + HOUR
                }, snapshot);
            }
        });

    it("refreshes on request whatever the stored token, and passes the signal on", async () => {
        const snapshot = { accessToken: "live", refreshToken: "r", expiresAt: NOW + HOUR };
        const { provider, refresh, current } = setup(snapshot);
        refresh.mockResolvedValue(tokenResponse({ access_token: "forced" }));
        const controller = new AbortController();

        await expect(provider.refresh(controller.signal))
            .resolves.toEqual({ token: "forced", isRefreshed: true });
        expect(refresh).toHaveBeenCalledWith("r", snapshot, controller.signal);
        expect(current()?.accessToken).toBe("forced");

        // A stale token refreshes with the signal of its caller too.
        refresh.mockResolvedValue(tokenResponse({ expires_in: 0 }));
        await provider.refresh();
        await provider.get(controller.signal);
        expect(refresh).toHaveBeenLastCalledWith("new-refresh", expect.anything(),
            controller.signal);
    });

    it("shares one refresh among the calls that come while it runs", async () => {
        const { provider, refresh, write } = setup(
            { accessToken: "stale", refreshToken: "r", expiresAt: NOW - 1000 });
        const answer = holdRefresh(refresh);

        const calls = [ provider.get(), provider.refresh(), provider.get() ];
        answer(tokenResponse());

        expect(await Promise.all(calls)).toEqual([
            { token: "new-access", isRefreshed: true },
            { token: "new-access", isRefreshed: true },
            { token: "new-access", isRefreshed: true }
        ]);
        expect(refresh).toHaveBeenCalledTimes(1);
        expect(write).toHaveBeenCalledTimes(1);
    });

    it("keeps a rotated refresh token, and the old one when the answer carries none",
        async () => {
            const { provider, refresh, current } = setup(
                { accessToken: "stale", refreshToken: "first", expiresAt: NOW - 1000 });
            refresh.mockResolvedValueOnce(
                tokenResponse({ refresh_token: "second", expires_in: 0 }));
            refresh.mockResolvedValueOnce(tokenResponse({ refresh_token: undefined }));

            await provider.get();
            expect(current()?.refreshToken).toBe("second");
            await provider.get();
            expect(refresh).toHaveBeenLastCalledWith("second", expect.anything(), undefined);
            expect(current()).toMatchObject({ refreshToken: "second", expiresAt: NOW + HOUR });
        });

    it("gives no token without stored tokens, or without a refresh token", async () => {
        const gone = setup(undefined);
        for (const call of [ () => gone.provider.get(), () => gone.provider.refresh() ]) {
            await expect(call()).rejects.toMatchObject(
                { name: "TokenProviderError", reason: "gone", cause: undefined });
        }

        const bare = setup({ accessToken: "stale", expiresAt: NOW - 1000 });
        for (const call of [ () => bare.provider.get(), () => bare.provider.refresh() ]) {
            await expect(call()).rejects.toMatchObject({ reason: "no-refresh-token" });
        }
        expect(gone.refresh).not.toHaveBeenCalled();
        expect(bare.refresh).not.toHaveBeenCalled();
    });

    it("wraps a refresh that fails, and lets a later call refresh again", async () => {
        const { provider, refresh, write } = setup(
            { accessToken: "stale", refreshToken: "r", expiresAt: NOW - 1000 });
        const cause = new Error("invalid_grant");
        refresh.mockRejectedValueOnce(cause);
        refresh.mockResolvedValueOnce(tokenResponse());

        const failure = await provider.get().catch((e: unknown) => e);
        expect(failure).toBeInstanceOf(TokenProviderError);
        expect(failure).toMatchObject({ reason: "refresh", cause, message: "refresh" });
        expect(write).not.toHaveBeenCalled();
        await expect(provider.get()).resolves.toMatchObject({ token: "new-access" });
        expect(refresh).toHaveBeenCalledTimes(2);
    });

    it("passes a write that fails on as it is, and frees the refresh for a later call",
        async () => {
            const { provider, refresh, write } = setup(
                { accessToken: "stale", refreshToken: "r", expiresAt: NOW - 1000 });
            refresh.mockResolvedValue(tokenResponse());
            const failure = new Error("The keyring did not take the tokens.");
            write.mockRejectedValueOnce(failure);

            await expect(provider.get()).rejects.toBe(failure);
            await expect(provider.get()).resolves.toMatchObject({ token: "new-access" });
            expect(refresh).toHaveBeenCalledTimes(2);
        });
});
