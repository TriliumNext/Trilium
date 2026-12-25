import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../services/i18n.js", () => ({
    t: (key: string, options?: { total?: string; prompt?: string; completion?: string }) => {
        if (options?.total) return `${key}(${options.total})`;
        if (options?.completion) return `${key}(${options.prompt}/${options.completion})`;
        return key;
    }
}));
const mocks = vi.hoisted(() => ({ triggerEvent: vi.fn() }));
vi.mock("../../../components/app_context.js", () => ({ default: { triggerEvent: mocks.triggerEvent } }));
vi.mock("../text/ReadOnlyText.js", () => ({
    // The specs find the text only while its code blocks are static.
    ReadOnlyTextContent: ({ html, hasStaticCode, isChanging }: {
        html: string; hasStaticCode?: boolean; isChanging?: boolean;
    }) => (
        <div className={hasStaticCode ? "markdown-stub" : ""} data-changing={isChanging}>
            {html}
        </div>
    )
}));

import ChatMessage from "./ChatMessage.js";
import type { StoredMessage } from "./llm_chat_types.js";

let host: HTMLElement | undefined;

afterEach(() => {
    if (host) {
        render(null, host);
        host.remove();
        host = undefined;
    }
});

function renderFooter(usage: StoredMessage["usage"]) {
    host ??= document.body.appendChild(document.createElement("div"));
    const target = host;
    const message: StoredMessage = { id: "m1", role: "assistant", content: "hello", createdAt: "2026-01-01T00:00:00.000Z", usage };
    act(() => render(<ChatMessage message={message} />, target));
    const footer = target.querySelector(".llm-chat-footer");
    expect(footer).not.toBeNull();
    return footer;
}

describe("ChatMessage footer", () => {
    it("names the model, and adds the tokens and cost when the provider reports them", () => {
        const full = renderFooter({ promptTokens: 1200, completionTokens: 300, totalTokens: 1500, cost: 0.5, model: "Claude Sonnet 5", provider: "anthropic" });
        expect(full?.querySelector(".llm-chat-usage-model")?.textContent).toBe("Sonnet 5");
        expect(full?.querySelector(".llm-chat-usage-tokens")?.textContent).toBe("llm_chat.total_tokens(1.5k)");
        expect(full?.querySelector(".llm-chat-usage-cost")?.textContent).toBe("~$0.50");
    });

    it("moves to the next unit when the count rounds up to it", () => {
        const shortened = (totalTokens: number) => renderFooter({ promptTokens: totalTokens, totalTokens })?.querySelector(".llm-chat-usage-tokens")?.textContent;
        expect(shortened(999)).toBe("llm_chat.total_tokens(999)");
        expect(shortened(9_940)).toBe("llm_chat.total_tokens(9.9k)");
        expect(shortened(9_960)).toBe("llm_chat.total_tokens(10k)");
        expect(shortened(999_400)).toBe("llm_chat.total_tokens(999k)");
        expect(shortened(999_999)).toBe("llm_chat.total_tokens(1.0M)");
        expect(shortened(1_250_000)).toBe("llm_chat.total_tokens(1.3M)");
    });

    it("names the model of a provider that reports no tokens (the ACP agents)", () => {
        const footer = renderFooter({ model: "Gemini 3.8 Flash (Medium)", provider: "antigravity-agent" });
        expect(footer?.querySelector(".llm-chat-usage-model")?.textContent).toBe("Gemini 3.8 Flash (Medium)");
        expect(footer?.querySelector(".llm-chat-usage-tokens")).toBeNull();
    });

    it("counts the prompt as the total when a provider reports only that, and names no model it did not report", () => {
        const footer = renderFooter({ promptTokens: 800 });
        expect(footer?.querySelector(".llm-chat-usage-model")).toBeNull();
        const tokens = footer?.querySelector(".llm-chat-usage-tokens");
        expect(tokens?.textContent).toBe("llm_chat.total_tokens(800)");
        expect(tokens?.getAttribute("title")).toBe("llm_chat.tokens_detail(800/0)");
    });
});

function renderMessage(content: StoredMessage["content"], options: { type?: StoredMessage["type"]; isStreaming?: boolean } = {}) {
    host ??= document.body.appendChild(document.createElement("div"));
    const target = host;
    const message: StoredMessage = { id: "m1", role: "assistant", type: options.type, createdAt: "2026-01-01T00:00:00.000Z", content };
    act(() => render(<ChatMessage message={message} isStreaming={options.isStreaming} />, target));
    return target;
}

describe("ChatMessage thinking", () => {
    it("folds each finished thought to its title or first line, in stream order between the tool calls", () => {
        const target = renderMessage([
            { type: "thinking", content: "**Retrieving PC hostname with command**\n\nI'll read `/etc/hostname`." },
            { type: "tool_call", toolCall: { id: "c1", toolName: "shell", input: {}, result: "pc" } },
            { type: "thinking", content: "The file holds **the** `name`.\n\nNothing else to check." },
            { type: "text", content: "Your PC is called pc." }
        ]);

        const blocks = [...(target.querySelector(".llm-chat-message-content")?.children ?? [])];
        expect(blocks.map(el => el.classList.contains("llm-chat-thinking"))).toEqual([true, false, true, false]);

        const [titled, untitled] = target.querySelectorAll(".llm-chat-thinking");
        expect(titled instanceof HTMLDetailsElement && !titled.open).toBe(true);
        expect(titled.querySelector(".expandable-section-label")?.textContent).toBe("Retrieving PC hostname with command");
        const body = titled.querySelector(".llm-chat-thinking-content .markdown-stub")?.textContent;
        expect(body).toContain("<code>/etc/hostname</code>");
        expect(body).not.toContain("Retrieving PC hostname");
        expect(untitled.querySelector(".expandable-section-label")?.textContent).toBe("The file holds the name.");
        const untitledBody = untitled.querySelector(".llm-chat-thinking-content .markdown-stub")?.textContent;
        expect(untitledBody).toContain("Nothing else to check.");
        expect(untitledBody).not.toContain("holds");
    });

    it("calls a thought that starts without words a thought process", () => {
        const target = renderMessage([
            { type: "thinking", content: "**\n\nSome detail." }, { type: "text", content: "Done" }
        ]);
        const thought = target.querySelector(".llm-chat-thinking");
        expect(thought?.querySelector(".expandable-section-label")?.textContent)
            .toBe("llm_chat.thought_process");
        expect(thought?.querySelector(".markdown-stub")?.textContent).toContain("Some detail.");
    });

    it("opens a thought with nothing under its label only when the label is cut off", () => {
        const scrollWidth = vi.spyOn(Element.prototype, "scrollWidth", "get").mockReturnValue(100);
        const clientWidth = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(100);
        try {
            const content = [
                { type: "thinking" as const, content: "I should look up who maintains it." },
                { type: "thinking" as const, content: "\n\n**Acknowledging uncertainty on contentPreview meaning**" }
            ];
            let thoughts = [...renderMessage(content).querySelectorAll(".llm-chat-thinking")];
            expect(thoughts.map(el => el.querySelector(".llm-chat-thinking-label")?.textContent)).toEqual([
                "I should look up who maintains it.",
                "Acknowledging uncertainty on contentPreview meaning"
            ]);
            for (const thought of thoughts) {
                expect(thought instanceof HTMLDetailsElement).toBe(true);
                expect(thought.classList.contains("llm-chat-thinking-fits")).toBe(true);
                expect(thought.querySelector(".llm-chat-thinking-content")).toBeNull();
            }

            host && render(null, host);
            scrollWidth.mockReturnValue(250);
            thoughts = [...renderMessage(content).querySelectorAll(".llm-chat-thinking")];
            for (const thought of thoughts) {
                expect(thought.classList.contains("llm-chat-thinking-fits")).toBe(false);
            }
        } finally {
            scrollWidth.mockRestore();
            clientWidth.mockRestore();
        }
    });

    it("shows the thought being generated under a spinner and its latest title, and folds it once the turn moves on", () => {
        const thought = { type: "thinking" as const, content: "**Reading the hostname**\n\nFirst.\n\n**Checking the network**\n\nSecond." };
        let target = renderMessage([thought], { isStreaming: true });
        let card = target.querySelector(".llm-chat-thinking");
        expect(card?.classList.contains("llm-chat-thinking-live")).toBe(true);
        expect(card?.querySelector("details")).toBeNull();
        expect(card?.querySelector(".bx-spin")).not.toBeNull();
        expect(card?.querySelector(".llm-chat-thinking-title")?.textContent).toBe("Checking the network");
        const thoughtText = card?.querySelector<HTMLElement>(
            ".llm-chat-thinking-content .markdown-stub");
        expect(thoughtText?.textContent).toContain("Second.");
        expect(thoughtText?.dataset.changing).toBe("true");
        expect(card?.querySelector(".llm-chat-cursor")).toBeNull();

        target = renderMessage([thought, { type: "tool_call", toolCall: { id: "c1", toolName: "shell", input: {} } }], { isStreaming: true });
        card = target.querySelector(".llm-chat-thinking");
        expect(card?.classList.contains("llm-chat-thinking-live")).toBe(false);
        expect(card instanceof HTMLDetailsElement && !card.open).toBe(true);
        expect(card?.querySelector(".expandable-section-label")?.textContent).toBe("Reading the hostname");
        expect(card?.querySelector("[data-changing]")).toBeNull();
    });

    it("renders a stored thinking message from before thoughts moved into the reply", () => {
        const target = renderMessage("**Retrieving PC hostname with command**\n\nI'll read `/etc/hostname`.", { type: "thinking" });
        const card = target.querySelector(".llm-chat-thinking");
        expect(card?.querySelector(".expandable-section-label")?.textContent).toBe("Retrieving PC hostname with command");
        expect(card?.querySelector(".llm-chat-thinking-content .markdown-stub")?.textContent).toContain("<code>/etc/hostname</code>");
    });

    it("marks only the text after the last thought or tool call as the reply", () => {
        const target = renderMessage([
            { type: "thinking", content: "**Inspecting available tool names**" },
            { type: "text", content: "I'll add a French pangram." },
            { type: "tool_call", toolCall: { id: "c1", toolName: "create_note", input: {}, result: "{}" } },
            { type: "text", content: "Added the French pangram." }
        ]);
        const replies = [...target.querySelectorAll(".llm-chat-reply")];
        expect(replies.map(el => el.textContent)).toEqual([ "Added the French pangram." ]);

        const plain = renderMessage([{ type: "text", content: "Hello." }]);
        expect(plain.querySelector(".llm-chat-reply")).toBeNull();
    });
});

describe("ChatMessage attachments", () => {
    it("opens a PDF in the lightbox and any other file through its link", () => {
        const target = renderMessage([
            { type: "file", attachmentId: "pdf1", mime: "application/pdf", title: "report.pdf", url: "#root/n1?attachmentId=pdf1" },
            { type: "text_file", attachmentId: "txt1", mime: "text/plain", title: "notes.txt", url: "#root/n1?attachmentId=txt1" }
        ]);
        const [ pdf, text ] = [ ...target.querySelectorAll<HTMLAnchorElement>("a.llm-chat-message-file") ];
        expect(pdf?.querySelector(".bxs-file-pdf")).not.toBeNull();
        act(() => pdf?.click());
        expect(mocks.triggerEvent).toHaveBeenCalledExactlyOnceWith("showLightbox", { src: "/api/attachments/pdf1/open", kind: "pdf", title: "report.pdf" });

        expect(text?.getAttribute("href")).toBe("#root/n1?attachmentId=txt1");
        expect(text?.querySelector(".bxs-file-blank")).not.toBeNull();
        act(() => text?.click());
        expect(mocks.triggerEvent).toHaveBeenCalledOnce();
    });
});

describe("ChatMessage content", () => {
    function show(message: Partial<StoredMessage>, props: {
        onRetry?: () => void; streamStatus?: string; isStreaming?: boolean;
    } = {}) {
        host ??= document.body.appendChild(document.createElement("div"));
        const target = host;
        const full: StoredMessage = {
            id: "m1", role: "assistant", content: "hello", createdAt: "2026-01-01T00:00:00.000Z",
            ...message
        };
        act(() => render(<ChatMessage message={full} {...props} />, target));
        return target;
    }

    it("lists the sources by title, quote or number, with the site of each valid link", () => {
        const target = show({
            citations: [
                { url: "https://www.example.co.uk/page", title: "A page" },
                { url: "not a link", citedText: "c".repeat(100) },
                { title: "A book" },
                { url: "https://example.org" }
            ]
        });
        const rows = [ ...target.querySelectorAll(".llm-chat-citations-list tr") ].map((row) => [
            row.querySelector(".llm-chat-citation-title")?.textContent,
            row.querySelector("a")?.getAttribute("href"),
            row.querySelector(".llm-chat-citation-site")?.textContent
        ]);
        expect(rows).toEqual([
            [ "A page", "https://www.example.co.uk/page", "example.co.uk" ],
            [ "c".repeat(80), "not a link", undefined ],
            [ "A book", undefined, undefined ],
            [ "Source 4", "https://example.org", "example.org" ]
        ]);

        expect(show({ citations: [] }).querySelector(".llm-chat-citations-card")).toBeNull();
    });

    it("shows a failed turn with its status and response, and a retry if there is one", () => {
        const onRetry = vi.fn();
        const failed = {
            type: "error" as const, content: "Overloaded",
            errorDetails: { statusCode: 529, responseBody: "busy" }
        };
        let target = show(failed, { onRetry });
        const error = target.querySelector(".llm-chat-error");
        expect(error?.textContent).toContain("llm_chat.error_api");
        expect(error?.querySelector(".llm-chat-error-text")?.textContent).toBe("Overloaded");
        expect(error?.querySelector(".llm-chat-error-details")?.textContent).toContain("busy");
        const retry = error?.querySelector<HTMLElement>(".llm-chat-error-actions button");
        act(() => retry?.click());
        expect(onRetry).toHaveBeenCalledOnce();

        target = show({ type: "error", content: "Offline" });
        expect(target.querySelector(".llm-chat-error")?.textContent).toContain("Offline");
        expect(target.querySelector(".llm-chat-error")?.textContent).not.toContain("error_api");
        expect(target.querySelector(".llm-chat-error-details")).toBeNull();
        expect(target.querySelector(".llm-chat-error-actions")).toBeNull();
    });

    it("links a quote to its source in a question only", () => {
        const content = "> cats\n> (Quoted from <<mid:a1>>)\n\nwhy?";
        const text = (role: StoredMessage["role"]) =>
            show({ role, content }).querySelector(".markdown-stub")?.textContent;
        expect(text("user")).toContain("chat-message-jump");
        expect(text("user")).not.toContain("mid:a1");
        expect(text("assistant")).not.toContain("chat-message-jump");
    });

    it("opens an attached image in the lightbox, between the text blocks around it", () => {
        mocks.triggerEvent.mockClear();
        const image = {
            type: "image" as const, attachmentId: "i1", mime: "image/png", title: "cat.png",
            url: "api/cat.png"
        };
        const target = show({
            role: "user", content: [ { type: "text", content: "Before" }, image ]
        });
        const link = target.querySelector<HTMLElement>("a.llm-chat-message-image");
        expect(link?.querySelector("img")?.getAttribute("src")).toBe("api/cat.png");
        expect(link?.previousElementSibling?.textContent).toContain("Before");
        act(() => link?.click());
        expect(mocks.triggerEvent).toHaveBeenCalledExactlyOnceWith(
            "showLightbox", { src: "api/cat.png", title: "cat.png" });
    });

    it("puts the cursor after the last text of a streaming reply, and its status under it", () => {
        const blocks: StoredMessage["content"] = [
            { type: "text", content: "One" },
            { type: "tool_call", toolCall: { id: "c1", toolName: "shell", input: {} } },
            { type: "tool_call", toolCall: { id: "c2", toolName: "shell", input: {} } },
            { type: "text", content: "Two" }
        ];
        let target = show({ content: blocks }, { isStreaming: true, streamStatus: "Waiting" });
        const cursors = target.querySelectorAll(".llm-chat-cursor");
        expect(cursors).toHaveLength(1);
        expect(cursors[0].parentElement?.textContent).toContain("Two");
        expect(target.querySelector("[role=status]")?.textContent).toBe("Waiting");

        target = show({ content: blocks });
        expect(target.querySelector(".llm-chat-cursor")).toBeNull();
        expect(target.querySelector("[role=status]")).toBeNull();
    });
});
