/**
 * The user's approval of the tool calls a chat turn makes.
 *
 * A turn holds its tool calls until the user answers them: `runChat()` opens a
 * {@link ToolApprovals} under the turn's stream id, the provider asks it about every
 * call through the AI SDK's `toolApproval` option, and the answer arrives through
 * `POST /api/llm-chat/tool-approval`, which looks the turn up by that id. Waiting
 * inside the turn keeps the conversation history free of tool calls, which the
 * client does not send back.
 */

import type { LlmPermissionMode, LlmToolApprovalAnswer, LlmToolApprovalRequest } from "@triliumnext/commons";

import type { ToolKind } from "./tools/index.js";

/** The reason the model is given for a call the user declined. */
export const TOOL_CALL_DECLINED_REASON = "The user declined this tool call.";

/** What decides which calls of a turn wait for the user. */
export interface ToolApprovalPolicy {
    /** The tools the chat allowed, whose calls run without asking. */
    allowedTools?: Iterable<string>;
    /** Absent means `"always_ask"`. */
    mode?: LlmPermissionMode;
    /**
     * What a tool's calls touch. `"app_content"` and `"web"` never ask, and `"ask_before_changes"`
     * lets `"read"` run too. Absent, every tool counts as a change.
     */
    kindOf?: (toolName: string) => ToolKind;
    /** How long a call waits for an answer before it is declined. Absent, it waits as long as the turn. */
    timeoutMs?: number;
}

/** The tool calls of one turn that wait for the user's answer. */
export class ToolApprovals {
    private readonly pending = new Map<string, { toolName: string; settle: (approved: boolean) => void }>();
    /** The tools whose calls run without asking. */
    private readonly allowedTools: Set<string>;
    private readonly mode: LlmPermissionMode;
    private readonly kindOf: (toolName: string) => ToolKind;
    private readonly timeoutMs?: number;
    /** Called with every request, so the turn can pass it on to the client. */
    onRequest?: (request: LlmToolApprovalRequest) => void;

    constructor(private readonly abortSignal?: AbortSignal, policy: ToolApprovalPolicy = {}) {
        this.allowedTools = new Set(policy.allowedTools);
        this.mode = policy.mode ?? "always_ask";
        this.kindOf = policy.kindOf ?? (() => "change");
        this.timeoutMs = policy.timeoutMs;
    }

    /**
     * Ask the user about a tool call. Resolves to whether it was approved; a turn that
     * is stopped, ends, or reaches the time limit before the user answers declines the call. A call the permission
     * mode lets through, or of a tool the chat allowed, is approved without asking.
     */
    request(request: LlmToolApprovalRequest): Promise<boolean> {
        if (this.abortSignal?.aborted) {
            return Promise.resolve(false);
        }
        if (this.runsUnasked(request.toolName)) {
            return Promise.resolve(true);
        }

        return new Promise((resolve) => {
            const settle = (approved: boolean) => {
                clearTimeout(timer);
                this.pending.delete(request.toolCallId);
                this.abortSignal?.removeEventListener("abort", onAbort);
                resolve(approved);
            };
            const onAbort = () => settle(false);
            const timer = this.timeoutMs === undefined ? undefined : setTimeout(onAbort, this.timeoutMs);
            this.abortSignal?.addEventListener("abort", onAbort, { once: true });
            this.pending.set(request.toolCallId, { toolName: request.toolName, settle });
            this.onRequest?.(request);
        });
    }

    /**
     * Settle a pending call. Approved with the `"chat"` scope, its tool is allowed from then on,
     * and the other calls of it that wait are approved too. Returns `false` when no call with
     * that id is waiting.
     */
    answer(toolCallId: string, approved: boolean, scope?: LlmToolApprovalAnswer["scope"]): boolean {
        const call = this.pending.get(toolCallId);
        if (!call) {
            return false;
        }
        call.settle(approved);
        if (approved && scope === "chat") {
            this.allowedTools.add(call.toolName);
            for (const waiting of [ ...this.pending.values() ]) {
                if (waiting.toolName === call.toolName) {
                    waiting.settle(true);
                }
            }
        }
        return true;
    }

    private runsUnasked(toolName: string): boolean {
        if (this.mode === "dont_ask" || this.allowedTools.has(toolName)) {
            return true;
        }
        const kind = this.kindOf(toolName);
        return kind === "app_content" || kind === "web"
            || (kind === "read" && this.mode === "ask_before_changes");
    }

    /** Decline every call that still waits. */
    declineAll(): void {
        for (const { settle } of [ ...this.pending.values() ]) {
            settle(false);
        }
    }
}

/** The approvals of the running turns, by `approvalsKey()`. */
const openApprovals = new Map<string, ToolApprovals>();

/**
 * Open the approvals of a turn under its stream id and the user who runs it. Returns `undefined`
 * when that user already runs a turn with that id.
 */
export function openToolApprovals(
    streamId: string,
    abortSignal?: AbortSignal,
    policy?: ToolApprovalPolicy,
    userId?: string
): ToolApprovals | undefined {
    const key = approvalsKey(streamId, userId);
    if (openApprovals.has(key)) {
        return undefined;
    }
    const approvals = new ToolApprovals(abortSignal, policy);
    openApprovals.set(key, approvals);
    return approvals;
}

/** Close the approvals of a finished turn, declining whatever still waits. */
export function closeToolApprovals(streamId: string, userId?: string): void {
    const key = approvalsKey(streamId, userId);
    openApprovals.get(key)?.declineAll();
    openApprovals.delete(key);
}

/**
 * Pass on the user's answer to a tool call. Returns `false` when the turn has ended, belongs
 * to another user, or the call was already answered.
 */
export function answerToolApproval(
    streamId: string,
    toolCallId: string,
    approved: boolean,
    scope?: LlmToolApprovalAnswer["scope"],
    userId?: string
): boolean {
    return openApprovals.get(approvalsKey(streamId, userId))?.answer(toolCallId, approved, scope) ?? false;
}

function approvalsKey(streamId: string, userId = ""): string {
    return `${userId}:${streamId}`;
}
