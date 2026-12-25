import type { LlmStreamChunk } from "@triliumnext/commons";
import { APICallError } from "ai";
import { describe, expect, it } from "vitest";

import { describeStreamError, formatStreamError, type StreamOptions, streamToChunks } from "./stream.js";
import { TOOL_CALL_DECLINED_REASON } from "./tool_approval.js";
import type { ModelPricing, StreamResult } from "./types.js";

type ErrorChunk = Extract<LlmStreamChunk, { type: "error" }>;

/** Build a minimal fake StreamResult exposing just what streamToChunks consumes. */
function fakeResult(parts: unknown[], totalUsage: Promise<unknown>): StreamResult {
    return {
        fullStream: (async function* () {
            for (const part of parts) {
                yield part;
            }
        })(),
        totalUsage
    } as unknown as StreamResult;
}

/** Drain streamToChunks into an array. */
async function collect(result: StreamResult, options?: StreamOptions): Promise<LlmStreamChunk[]> {
    const chunks: LlmStreamChunk[] = [];
    for await (const chunk of streamToChunks(result, options)) {
        chunks.push(chunk);
    }
    return chunks;
}

type UsageChunk = Extract<LlmStreamChunk, { type: "usage" }>;
const usageOf = (chunks: LlmStreamChunk[]) =>
    chunks.find((c): c is UsageChunk => c.type === "usage")!;

/** A representative provider failure: a 404 against a misconfigured base URL. */
function apiCallError(): APICallError {
    return new APICallError({
        message: "Not Found",
        url: "http://localhost:8080/messages",
        requestBodyValues: {},
        statusCode: 404,
        responseBody: '{"message":"Router not found for request POST /messages"}'
    });
}

/**
 * The AI SDK rejects `result.totalUsage` with this generic message whenever the
 * stream produced no steps — which is exactly what happens after a connection-level error.
 */
function noOutputUsage(): Promise<never> {
    return Promise.reject(new Error("No output generated. Check the stream for errors."));
}

const errorsOf = (chunks: LlmStreamChunk[]) =>
    chunks.filter((c): c is ErrorChunk => c.type === "error");

describe("streamToChunks", () => {
    it("emits text and a final done chunk for a normal stream", async () => {
        const chunks = await collect(fakeResult(
            [
                { type: "text-delta", text: "Hello " },
                { type: "text-delta", text: "world" }
            ],
            Promise.resolve({ inputTokens: 10, outputTokens: 5 })
        ));

        expect(chunks).toEqual([
            { type: "text", content: "Hello " },
            { type: "text", content: "world" },
            {
                type: "usage",
                usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15, cost: undefined, model: undefined }
            },
            { type: "done" }
        ]);
    });

    it("does not mask a real stream error with the generic 'No output generated' error", async () => {
        // A genuine error part arrives, then `totalUsage` rejects because no steps ran.
        const chunks = await collect(fakeResult(
            [{ type: "error", error: apiCallError() }],
            noOutputUsage()
        ));

        // The previous implementation emitted two error chunks — the real one, then the
        // generic "No output generated" — so the client only ever saw the masked one.
        const errors = errorsOf(chunks);
        expect(errors).toHaveLength(1);
        expect(errors[0].error).not.toContain("No output generated");
        expect(errors[0].error).toContain("Not Found");
        // No spurious done chunk should follow a failed stream.
        expect(chunks.some(c => c.type === "done")).toBe(false);
    });

    it("carries HTTP status, URL and response body beside the surfaced error", async () => {
        const chunks = await collect(fakeResult(
            [{ type: "error", error: apiCallError() }],
            noOutputUsage()
        ));

        const [error] = errorsOf(chunks);
        // The message stays the failure alone — the context travels as data so the client
        // can title the card and collapse the noise instead of printing one long line.
        expect(error.error).toBe("Not Found");
        expect(error.errorDetails).toEqual({
            statusCode: 404,
            url: "http://localhost:8080/messages",
            responseBody: '{"message":"Router not found for request POST /messages"}'
        });
    });

    it("surfaces a usage rejection when no error part preceded it", async () => {
        const chunks = await collect(fakeResult(
            [{ type: "text-delta", text: "partial" }],
            noOutputUsage()
        ));

        expect(chunks).toContainEqual({ type: "text", content: "partial" });
        expect(errorsOf(chunks)).toHaveLength(1);
        expect(errorsOf(chunks)[0].error).toContain("No output generated");
        expect(chunks.some(c => c.type === "done")).toBe(false);
    });

    it("streams tool input deltas with the same id used by the final tool-call", async () => {
        // The AI SDK emits the JSON arguments incrementally as `tool-input-delta` chunks
        // before the parsed `tool-call` arrives — clients use the shared id to attach
        // each delta to the right pending tool block.
        const chunks = await collect(fakeResult(
            [
                { type: "tool-input-start", id: "call_42", toolName: "search_notes" },
                { type: "tool-input-delta", id: "call_42", delta: "{\"query\":\"" },
                { type: "tool-input-delta", id: "call_42", delta: "trilium\"}" },
                { type: "tool-call", toolCallId: "call_42", toolName: "search_notes", input: { query: "trilium" } },
                { type: "tool-result", toolCallId: "call_42", toolName: "search_notes", output: "[]" }
            ],
            Promise.resolve({ inputTokens: 1, outputTokens: 1 })
        ));

        expect(chunks).toEqual([
            { type: "tool_input_start", toolCallId: "call_42", toolName: "search_notes" },
            { type: "tool_input_delta", toolCallId: "call_42", delta: "{\"query\":\"" },
            { type: "tool_input_delta", toolCallId: "call_42", delta: "trilium\"}" },
            {
                type: "tool_use",
                toolCallId: "call_42",
                toolName: "search_notes",
                toolInput: { query: "trilium" }
            },
            {
                type: "tool_result",
                toolCallId: "call_42",
                toolName: "search_notes",
                result: "[]",
                isError: false
            },
            {
                type: "usage",
                usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2, cost: undefined, model: undefined }
            },
            { type: "done" }
        ]);
    });

    it("maps reasoning-delta parts to thinking chunks", async () => {
        const chunks = await collect(fakeResult(
            [
                { type: "reasoning-delta", text: "let me think" },
                { type: "text-delta", text: "answer" }
            ],
            Promise.resolve({ inputTokens: 1, outputTokens: 1 })
        ));

        expect(chunks).toContainEqual({ type: "thinking", content: "let me think" });
        expect(chunks).toContainEqual({ type: "text", content: "answer" });
    });

    it("flags tool results whose output object carries an error and stringifies object output", async () => {
        const chunks = await collect(fakeResult(
            [
                { type: "tool-result", toolCallId: "ok", toolName: "search_notes", output: { hits: 2 } },
                { type: "tool-result", toolCallId: "bad", toolName: "search_notes", output: { error: "boom" } }
            ],
            Promise.resolve({ inputTokens: 1, outputTokens: 1 })
        ));

        const results = chunks.filter((c) => c.type === "tool_result") as Extract<LlmStreamChunk, { type: "tool_result" }>[];
        expect(results[0]).toMatchObject({ result: JSON.stringify({ hits: 2 }), isError: false });
        expect(results[1]).toMatchObject({ result: JSON.stringify({ error: "boom" }), isError: true });
    });

    it("reports a call the user declined as a failed result, so its card settles", async () => {
        const chunks = await collect(fakeResult(
            [{ type: "tool-output-denied", toolCallId: "c1", toolName: "delete_note" }],
            Promise.resolve({ inputTokens: 1, outputTokens: 1 })
        ));

        expect(chunks).toContainEqual({
            type: "tool_result",
            toolCallId: "c1",
            toolName: "delete_note",
            result: JSON.stringify({ error: TOOL_CALL_DECLINED_REASON }),
            isError: true
        });
    });

    it("reports a call whose input fails validation as a failed result, so its card settles", async () => {
        // The SDK emits `tool-error` (not `tool-result`) when tool input fails
        // schema validation or `execute` throws; dropping it left the call
        // showing as "[Stopped]" instead of the error.
        const error = new Error("Invalid input for tool get_subtree: depth must be at most 5");
        error.name = "AI_InvalidToolInputError";
        const chunks = await collect(fakeResult(
            [
                { type: "tool-call", toolCallId: "c1", toolName: "get_subtree", input: { noteId: "root", depth: 6 } },
                { type: "tool-error", toolCallId: "c1", toolName: "get_subtree", input: { noteId: "root", depth: 6 }, error }
            ],
            Promise.resolve({ inputTokens: 1, outputTokens: 1 })
        ));

        expect(chunks).toContainEqual({
            type: "tool_result",
            toolCallId: "c1",
            toolName: "get_subtree",
            result: JSON.stringify({ error: "AI_InvalidToolInputError: Invalid input for tool get_subtree: depth must be at most 5" }),
            isError: true
        });
    });

    it("emits citations only for url sources and ignores other source types", async () => {
        const chunks = await collect(fakeResult(
            [
                { type: "source", sourceType: "url", url: "https://a.test", title: "A" },
                { type: "source", sourceType: "document", id: "doc1" }
            ],
            Promise.resolve({ inputTokens: 1, outputTokens: 1 })
        ));

        const citations = chunks.filter((c) => c.type === "citation");
        expect(citations).toEqual([
            { type: "citation", citation: { url: "https://a.test", title: "A" } }
        ]);
    });

    it("emits the error chunk from the outer catch when the stream itself throws", async () => {
        const result = {
            fullStream: (async function* () {
                yield { type: "text-delta", text: "partial" };
                throw new TypeError("stream blew up");
            })(),
            totalUsage: Promise.resolve({ inputTokens: 0, outputTokens: 0 })
        } as unknown as StreamResult;

        const chunks = await collect(result);
        expect(chunks).toContainEqual({ type: "text", content: "partial" });
        expect(errorsOf(chunks)).toEqual([{ type: "error", error: "TypeError: stream blew up" }]);
        expect(chunks.some((c) => c.type === "done")).toBe(false);
    });

    it("does not double-report when the stream throws after an error part was already emitted", async () => {
        const result = {
            fullStream: (async function* () {
                yield { type: "error", error: new Error("first failure") };
                throw new TypeError("secondary explosion");
            })(),
            totalUsage: Promise.resolve({ inputTokens: 0, outputTokens: 0 })
        } as unknown as StreamResult;

        const chunks = await collect(result);
        // errorEmitted is already true, so the outer catch swallows the throw.
        const errors = errorsOf(chunks);
        expect(errors).toHaveLength(1);
        expect(errors[0].error).toContain("first failure");
    });

    it("computes cost from cache read/write token detail tiers", async () => {
        const pricing: ModelPricing = { input: 4, output: 8 };
        const chunks = await collect(fakeResult(
            [],
            Promise.resolve({
                inputTokens: 1_000_000,
                outputTokens: 1_000_000,
                inputTokenDetails: {
                    cacheReadTokens: 200_000,
                    cacheWriteTokens: 100_000,
                    noCacheTokens: 700_000
                }
            })
        ), { model: "m", provider: "anthropic", pricing });

        // 0.7*4 (no-cache) + 0.2*4*0.1 (read) + 0.1*4*1.25 (write) + 1*8 (output)
        const expected = 0.7 * 4 + 0.2 * 4 * 0.1 + 0.1 * 4 * 1.25 + 1 * 8;
        const usage = usageOf(chunks);
        expect(usage.usage.cost).toBeCloseTo(expected, 6);
        // Both display fields reach the client: the name, and the provider that lets it be abbreviated.
        expect(usage.usage.model).toBe("m");
        expect(usage.usage.provider).toBe("anthropic");
    });

    it("lets the provider's report of the turn override the requested model and the listed cost", async () => {
        const steps = [ { response: { modelId: "anthropic/claude-sonnet-5.5" } } ];
        const turn = () => ({
            ...fakeResult([], Promise.resolve({ inputTokens: 1_000_000, outputTokens: 0 })),
            steps: Promise.resolve(steps)
        }) as unknown as StreamResult;
        const options = { model: "Auto Router", provider: "openrouter", pricing: { input: 2, output: 2 } };

        const seen: unknown[] = [];
        const reported = usageOf(await collect(turn(), {
            ...options,
            describeTurn: async (turnSteps) => { seen.push(turnSteps); return { model: "Anthropic: Claude Sonnet 5.5", cost: 0.25 }; }
        }));
        expect(seen).toEqual([ steps ]);
        expect(reported.usage).toMatchObject({ model: "Anthropic: Claude Sonnet 5.5", cost: 0.25, provider: "openrouter" });

        // What the report leaves out, or a report that fails, falls back to the request's own.
        expect(usageOf(await collect(turn(), { ...options, describeTurn: async () => ({}) })).usage)
            .toMatchObject({ model: "Auto Router", cost: 2 });
        const failed = await collect(turn(), { ...options, describeTurn: async () => { throw new Error("offline"); } });
        expect(usageOf(failed).usage).toMatchObject({ model: "Auto Router", cost: 2 });
        expect(failed.at(-1)).toEqual({ type: "done" });
    });

    it("treats all input as no-cache when token details are absent", async () => {
        const pricing: ModelPricing = { input: 2, output: 6 };
        const chunks = await collect(fakeResult(
            [],
            Promise.resolve({
                inputTokens: 1_000_000,
                outputTokens: 0
            })
        ), { pricing });

        // No inputTokenDetails => cacheRead = cacheWrite = 0,
        // noCache = max(0, 1_000_000 - 0 - 0) = 1_000_000
        // 1*2 + 0 (read) + 0 (write) + 0 (output)
        const expected = 1 * 2;
        expect(usageOf(chunks).usage.cost).toBeCloseTo(expected, 6);
    });

    it("derives no-cache tokens via Math.max when details lack noCacheTokens and there is no cache read", async () => {
        const pricing: ModelPricing = { input: 3, output: 5 };
        const chunks = await collect(fakeResult(
            [],
            Promise.resolve({
                inputTokens: 1_000_000,
                outputTokens: 0,
                // details present but only carries a write count; no read, no noCache.
                inputTokenDetails: { cacheWriteTokens: 250_000 }
            })
        ), { pricing });

        // cacheRead = 0 (details.cacheReadTokens ?? 0)
        // noCache = max(0, 1_000_000 - 0 - 250_000) = 750_000
        const expected = 0.75 * 3 + 0.25 * 3 * 1.25;
        expect(usageOf(chunks).usage.cost).toBeCloseTo(expected, 6);
    });

    it("does not emit usage when token counts are not numbers", async () => {
        const chunks = await collect(fakeResult(
            [{ type: "text-delta", text: "hi" }],
            Promise.resolve({ inputTokens: undefined, outputTokens: undefined })
        ));

        expect(chunks.some((c) => c.type === "usage")).toBe(false);
        // Stream still completes cleanly.
        expect(chunks[chunks.length - 1]).toEqual({ type: "done" });
    });

    it("interleaves input deltas for parallel tool calls and forwards distinct ids", async () => {
        // Two parallel tool calls with the same name; without per-call ids the client
        // couldn't tell whose delta belonged to whom.
        const chunks = await collect(fakeResult(
            [
                { type: "tool-input-start", id: "a", toolName: "search_notes" },
                { type: "tool-input-start", id: "b", toolName: "search_notes" },
                { type: "tool-input-delta", id: "a", delta: "{\"query\":\"x\"}" },
                { type: "tool-input-delta", id: "b", delta: "{\"query\":\"y\"}" },
                { type: "tool-call", toolCallId: "a", toolName: "search_notes", input: { query: "x" } },
                { type: "tool-call", toolCallId: "b", toolName: "search_notes", input: { query: "y" } }
            ],
            Promise.resolve({ inputTokens: 1, outputTokens: 1 })
        ));

        const idsByType = chunks.reduce<Record<string, string[]>>((acc, c) => {
            if ("toolCallId" in c) (acc[c.type] ??= []).push(c.toolCallId);
            return acc;
        }, {});
        expect(idsByType.tool_input_start).toEqual(["a", "b"]);
        expect(idsByType.tool_input_delta).toEqual(["a", "b"]);
        expect(idsByType.tool_use).toEqual(["a", "b"]);
    });
});

describe("describeStreamError", () => {
    it("splits an APICallError into its message and the call's context", () => {
        // The SDK's class name (AI_APICallError) is dropped: it names an internal, and the
        // status it stands for is reported as data instead.
        expect(describeStreamError(apiCallError())).toEqual({
            message: "Not Found",
            details: {
                statusCode: 404,
                url: "http://localhost:8080/messages",
                responseBody: '{"message":"Router not found for request POST /messages"}'
            }
        });
    });

    it("truncates an oversized response body", () => {
        const err = new APICallError({
            message: "Boom",
            url: "http://example.com/api",
            requestBodyValues: {},
            statusCode: 500,
            responseBody: "x".repeat(900)
        });
        const responseBody = describeStreamError(err).details?.responseBody ?? "";
        expect(responseBody.endsWith("…")).toBe(true);
        expect(responseBody.length).toBeLessThan(900);
    });

    it("omits details entirely for an APICallError lacking status, url and body", () => {
        const err = new APICallError({
            message: "Opaque failure",
            url: "",
            requestBodyValues: {},
            statusCode: undefined,
            responseBody: undefined
        });
        expect(describeStreamError(err)).toEqual({ message: "Opaque failure" });
    });

    it("falls back to name and message for a plain Error, and stringifies a non-Error", () => {
        expect(describeStreamError(new TypeError("bad input"))).toEqual({ message: "TypeError: bad input" });
        expect(describeStreamError("just a string")).toEqual({ message: "just a string" });
    });
});

describe("formatStreamError", () => {
    it("rejoins message and context onto the single line the log can show", () => {
        expect(formatStreamError(describeStreamError(apiCallError()))).toBe(
            "Not Found (HTTP 404, URL http://localhost:8080/messages, "
            + 'response: {"message":"Router not found for request POST /messages"})'
        );
    });

    it("returns the bare message when there is no context to append", () => {
        expect(formatStreamError({ message: "TypeError: bad input" })).toBe("TypeError: bad input");
        expect(formatStreamError({ message: "Timed out", details: {} })).toBe("Timed out");
    });
});
