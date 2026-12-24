import type { WebSocketMessage } from "@triliumnext/commons";
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";

const state = vi.hoisted(() => ({
    models: [] as unknown[],
    /** Records the credentials the route passed to listProviderModels. */
    args: undefined as unknown[] | undefined,
    /** When set, listProviderModels rejects with this (simulates a bad key). */
    throws: undefined as unknown,
    /** Chunks the faked completion yields, one per `await` tick. */
    chunks: [] as unknown[],
    /** When set, runChat throws this instead of yielding. */
    chatThrows: undefined as unknown,
    /** The signal the completion was handed, so the abort route can be asserted. */
    signal: undefined as AbortSignal | undefined,
    /** The stream id the completion was handed. */
    streamId: undefined as string | undefined,
    /** Keeps the faked completion running until it is aborted, as a real one would. */
    holdUntilAborted: false,
    /** Every message broadcast while a stream ran. */
    sent: [] as WebSocketMessage[]
}));

const searchWeb = vi.hoisted(() => vi.fn());

// The route reaches the provider registry through a dynamic import, so that the
// AI SDK stays out of the startup chunk; mocking the module id covers it either way.
vi.mock("../../services/llm/index.js", () => ({
    listProviderModels: async (...args: unknown[]) => {
        state.args = args;
        if (state.throws !== undefined) throw state.throws;
        return state.models;
    }
}));

vi.mock("../../services/llm/web_search.js", () => ({ searchWeb }));

vi.mock("../../services/llm/chat.js", () => ({
    async *runChat(streamId: string, _messages: unknown, _config: unknown, signal?: AbortSignal) {
        state.streamId = streamId;
        state.signal = signal;
        if (state.chatThrows !== undefined) throw state.chatThrows;
        for (const c of state.chunks) yield c;
        if (state.holdUntilAborted) {
            await new Promise<void>(resolve => signal?.addEventListener("abort", () => resolve(), { once: true }));
        }
    }
}));

import { closeToolApprovals, openToolApprovals } from "../../services/llm/tool_approval.js";
import { getLog } from "../../services/log.js";
import ws from "../../services/ws.js";

import { abortChatStream, answerToolCall, getProviderModels, startChatStream, testSearchProvider } from "./llm.js";
import { initAsSystem, initAsUser } from "../../services/context.js";

/**
 * Poll until the completion — which runs detached from the request that started
 * it — reaches the state a test is waiting for. Wall-clock rather than a fixed
 * number of ticks: the completion's first step is a dynamic import, which the
 * test runner can take arbitrarily long to resolve the first time.
 */
function until(condition: () => boolean, what: string): Promise<void> {
    return new Promise((resolve, reject) => {
        const deadline = Date.now() + 2000;
        const check = () => {
            if (condition()) {
                resolve();
            } else if (Date.now() > deadline) {
                reject(new Error(`Timed out waiting for ${what}`));
            } else {
                setTimeout(check, 1);
            }
        };
        check();
    });
}

const untilStreamEnds = () => until(() => state.sent.some(m => m.type === "llm-stream-end"), "the stream to end");

const HELLO = [{ role: "user" as const, content: "hi" }];

/**
 * Spied rather than mocked: core loads both modules while it initialises, before
 * a per-file `vi.mock` could take their place, so the route would go on using the
 * real ones.
 */
let errorLog: MockInstance<(...args: unknown[]) => void>;
beforeEach(() => {
    vi.spyOn(ws, "sendMessageToAllClients").mockImplementation((message) => { state.sent.push(message); });
    errorLog = vi.spyOn(getLog(), "error").mockImplementation(() => {});
});

afterEach(() => {
    vi.restoreAllMocks();
    Object.assign(state, {
        models: [],
        args: undefined,
        throws: undefined,
        chunks: [],
        chatThrows: undefined,
        signal: undefined,
        streamId: undefined,
        holdUntilAborted: false,
        sent: []
    });
});

/** Calls a handler that is for admins only as the instance itself. */
const asSystem = <T, R>(handler: (req: T) => Promise<R>, req: T) => initAsSystem(() => handler(req));

describe("getProviderModels", () => {

    it("lists models for the credentials in the request body, defaulting a missing key to an empty string", async () => {
        state.models = [{ id: "m1" }];
        await expect(asSystem(getProviderModels, { body: { provider: "openai", apiKey: "sk-test", baseURL: "http://localhost:11434/v1" } }))
            .resolves.toEqual({ models: [{ id: "m1" }] });
        expect(state.args).toEqual(["openai", "sk-test", "http://localhost:11434/v1"]);

        // The subscription provider carries no key of its own — auth is Claude Code's.
        await asSystem(getProviderModels, { body: { provider: "claude-agent" } });
        expect(state.args).toEqual(["claude-agent", "", undefined]);
    });

    it("throws when no provider is given", async () => {
        await expect(asSystem(getProviderModels, { body: {} as never })).rejects.toThrow(/provider is required/);
    });

    it("surfaces a listing failure instead of masking it, whether or not it is an Error", async () => {
        state.throws = new Error("Authentication failed (HTTP 401) — check the API key.");
        await expect(asSystem(getProviderModels, { body: { provider: "openai", apiKey: "bad-key" } }))
            .rejects.toThrow(/Authentication failed \(HTTP 401\)/);

        state.throws = "socket hang up";
        await expect(asSystem(getProviderModels, { body: { provider: "openai", apiKey: "k" } }))
            .rejects.toThrow("socket hang up");
    });
});

describe("testSearchProvider", () => {
    const result = (n: number) => ({ title: `Page ${n}`, url: `https://example.com/${n}`, snippet: "" });

    it("runs the test query with the credentials in the body and returns the first three results", async () => {
        searchWeb.mockResolvedValueOnce([ result(1), result(2), result(3), result(4) ]);
        await expect(asSystem(testSearchProvider, { body: { provider: "searxng", baseURL: "http://localhost:8888" } }))
            .resolves.toEqual({ results: [ result(1), result(2), result(3) ] });
        expect(searchWeb).toHaveBeenCalledWith(
            { provider: "searxng", apiKey: "", baseURL: "http://localhost:8888" }, "Trilium Notes");
    });

    it("rejects a missing provider and reports a search failure as a validation error", async () => {
        await expect(asSystem(testSearchProvider, { body: {} as never })).rejects.toThrow(/provider is required/);
        await expect(asSystem(testSearchProvider, {} as never)).rejects.toThrow(/provider is required/);

        searchWeb.mockRejectedValueOnce(new Error("Could not reach the search provider: connect ECONNREFUSED 127.0.0.1:8888"));
        await expect(asSystem(testSearchProvider, { body: { provider: "searxng", baseURL: "http://localhost:8888" } }))
            .rejects.toMatchObject({ name: "ValidationError", message: "Could not reach the search provider: connect ECONNREFUSED 127.0.0.1:8888" });

        searchWeb.mockRejectedValueOnce("socket hang up");
        await expect(asSystem(testSearchProvider, { body: { provider: "searxng" } }))
            .rejects.toMatchObject({ name: "ValidationError", message: "socket hang up" });
    });
});

describe("startChatStream", () => {
    it("answers immediately, then broadcasts the chunks under the client's id and an end marker", async () => {
        state.chunks = [{ type: "text", content: "Hi" }, { type: "done" }];

        expect(startChatStream({ body: { streamId: "s1", messages: HELLO } })).toEqual({});
        // Nothing has been broadcast yet: the completion outlives the request.
        expect(state.sent).toEqual([]);

        await untilStreamEnds();
        expect(state.sent).toEqual([
            { type: "llm-stream", streamId: "s1", chunk: { type: "text", content: "Hi" } },
            { type: "llm-stream", streamId: "s1", chunk: { type: "done" } },
            { type: "llm-stream-end", streamId: "s1" }
        ]);
        expect(state.streamId).toBe("s1");
    });

    it("rejects a request that could not be matched back to a stream", () => {
        expect(() => startChatStream({ body: { streamId: "", messages: HELLO } })).toThrow(/streamId is required/);
        expect(() => startChatStream({ body: { streamId: "s1", messages: [] } })).toThrow(/messages array is required/);
        expect(() => startChatStream({ body: {} as never })).toThrow(/streamId is required/);
        expect(() => startChatStream({ body: undefined as never })).toThrow(/streamId is required/);
    });

    it("refuses to reuse the id of a stream still running, and frees it once it ends", async () => {
        state.chunks = [{ type: "done" }];
        startChatStream({ body: { streamId: "s1", messages: HELLO } });
        expect(() => startChatStream({ body: { streamId: "s1", messages: HELLO } }))
            .toThrow(/'s1' is already running/);

        await untilStreamEnds();
        expect(() => startChatStream({ body: { streamId: "s1", messages: HELLO } })).not.toThrow();
    });

    it("still ends the stream when the completion throws, reporting it as a chunk", async () => {
        state.chatThrows = new Error("worker died");
        startChatStream({ body: { streamId: "s1", messages: HELLO } });
        await untilStreamEnds();

        expect(state.sent).toEqual([
            { type: "llm-stream", streamId: "s1", chunk: { type: "error", error: "worker died" } },
            { type: "llm-stream-end", streamId: "s1" }
        ]);
        expect(errorLog).toHaveBeenCalledWith(expect.stringContaining("LLM chat stream s1 failed"));
    });

    it("reports a non-Error failure by its string form", async () => {
        state.chatThrows = "socket hang up";
        startChatStream({ body: { streamId: "s1", messages: HELLO } });
        await untilStreamEnds();
        expect(state.sent[0]).toEqual({
            type: "llm-stream", streamId: "s1", chunk: { type: "error", error: "socket hang up" }
        });
    });
});

describe("abortChatStream", () => {
    it("aborts the signal the running completion was given, which ends the stream", async () => {
        state.holdUntilAborted = true;
        startChatStream({ body: { streamId: "s1", messages: HELLO } });
        // Let the completion start, so it has been handed its signal.
        await until(() => state.signal !== undefined, "the completion to start");
        expect(state.signal?.aborted).toBe(false);
        expect(state.sent).toEqual([]);

        expect(abortChatStream({ body: { streamId: "s1" } })).toEqual({});
        expect(state.signal?.aborted).toBe(true);

        await untilStreamEnds();
        expect(state.sent).toEqual([{ type: "llm-stream-end", streamId: "s1" }]);
    });

    it("ignores an id that is not running, and a request with no id at all", () => {
        expect(() => abortChatStream({ body: { streamId: "nope" } })).not.toThrow();
        expect(() => abortChatStream({ body: {} })).not.toThrow();
    });
});

describe("answerToolCall", () => {
    afterEach(() => closeToolApprovals("s1"));

    it("settles the call waiting in the turn, and reports an answer that came too late", async () => {
        const approvals = openToolApprovals("s1");
        const decision = approvals?.request({ toolCallId: "c1", toolName: "create_note", toolInput: {} });

        expect(answerToolCall({ body: { streamId: "s1", toolCallId: "c1", approved: true } })).toEqual({ answered: true });
        await expect(decision).resolves.toBe(true);

        // Answered already, a call of another turn, and a turn that has ended.
        expect(answerToolCall({ body: { streamId: "s1", toolCallId: "c1", approved: false } })).toEqual({ answered: false });
        expect(answerToolCall({ body: { streamId: "s2", toolCallId: "c1", approved: true } })).toEqual({ answered: false });
    });

    it("takes the answer from the user who runs the turn, and from no one else", async () => {
        const decision = openToolApprovals("s1", undefined, {}, "alice")?.request({ toolCallId: "c1", toolName: "create_note", toolInput: {} });
        const answerAs = (userId: string) => initAsUser(userId, () =>
            answerToolCall({ body: { streamId: "s1", toolCallId: "c1", approved: true } }));
        try {
            expect(answerAs("bob")).toEqual({ answered: false });
            expect(answerAs("alice")).toEqual({ answered: true });
            await expect(decision).resolves.toBe(true);
        } finally {
            closeToolApprovals("s1", "alice");
        }
    });

    it("allows the tool for the rest of the turn when the answer is scoped to the chat", async () => {
        const approvals = openToolApprovals("s1");
        const decision = approvals?.request({ toolCallId: "c1", toolName: "create_note", toolInput: {} });

        expect(answerToolCall({ body: { streamId: "s1", toolCallId: "c1", approved: true, scope: "chat" } })).toEqual({ answered: true });
        await expect(decision).resolves.toBe(true);
        await expect(approvals?.request({ toolCallId: "c2", toolName: "create_note", toolInput: {} })).resolves.toBe(true);
    });

    it("rejects an answer that names no call or gives no decision", () => {
        expect(() => answerToolCall({ body: { streamId: "s1", toolCallId: "c1" } })).toThrow(/approved are required/);
        expect(() => answerToolCall({ body: { streamId: "s1", approved: true } })).toThrow(/approved are required/);
        expect(() => answerToolCall({ body: { toolCallId: "c1", approved: true } })).toThrow(/approved are required/);
        expect(() => answerToolCall({ body: undefined as never })).toThrow(/approved are required/);
        expect(() => answerToolCall({ body: { streamId: "s1", toolCallId: "c1", approved: true, scope: "forever" as "chat" } }))
            .toThrow(/scope/);
    });
});
