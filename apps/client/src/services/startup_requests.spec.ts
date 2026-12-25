import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from "vitest";

import { requestStartupData, takeStartupResponse } from "./startup_requests";

const uncheckedGlob = window.glob as unknown as Record<string, unknown>;

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

describe("requestStartupData", () => {
    let fetchMock: Mock<FetchLike>;

    beforeEach(() => {
        vi.useFakeTimers();
        fetchMock = vi.fn<FetchLike>(async () => new Response("{}"));
        vi.stubGlobal("fetch", fetchMock);
    });

    afterEach(() => {
        for (const url of [ "options", "tree", "keyboard-actions" ]) {
            takeStartupResponse(url);
        }
        delete uncheckedGlob.componentId;
        delete uncheckedGlob.csrfToken;
        delete uncheckedGlob.options;
        vi.unstubAllGlobals();
        vi.clearAllTimers();
        vi.useRealTimers();
    });

    it("starts every startup request, and hands each response out once", async () => {
        requestStartupData();

        expect(fetchMock.mock.calls.map(([ url ]) => url)).toEqual([
            "api/options", "api/tree", "api/keyboard-actions"
        ]);
        expect(fetchMock.mock.calls[0][1].headers).toEqual({
            "trilium-component-id": "",
            "x-csrf-token": ""
        });

        const response = takeStartupResponse("tree");
        expect(await response).toBeInstanceOf(Response);
        expect(takeStartupResponse("tree")).toBeUndefined();
        expect(takeStartupResponse("unknown")).toBeUndefined();
    });

    it("skips the options a session already has, and sends the session's headers", () => {
        Object.assign(uncheckedGlob, { componentId: "comp1", csrfToken: "token1", options: {} });

        requestStartupData();

        expect(fetchMock.mock.calls.map(([ url ]) => url)).toEqual([ "api/tree", "api/keyboard-actions" ]);
        expect(fetchMock.mock.calls[0][1].headers).toEqual({
            "trilium-component-id": "comp1",
            "x-csrf-token": "token1"
        });
        expect(takeStartupResponse("options")).toBeUndefined();
    });

    it("aborts a request that outlasts the timeout, and leaves a failure to whoever takes it", async () => {
        fetchMock.mockRejectedValue(new Error("offline"));

        requestStartupData();
        const signal = fetchMock.mock.calls[0][1].signal;
        expect(signal?.aborted).toBe(false);
        vi.advanceTimersByTime(60_000);
        expect(signal?.aborted).toBe(true);

        await expect(takeStartupResponse("options")).rejects.toThrow("offline");
    });
});
