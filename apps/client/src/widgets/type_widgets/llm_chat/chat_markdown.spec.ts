import { describe, expect, it } from "vitest";

import { renderMarkdown } from "./chat_markdown.js";

describe("renderMarkdown", () => {
    function link(markdown: string) {
        const container = document.createElement("div");
        container.innerHTML = renderMarkdown(markdown);
        const anchor = container.querySelector("a");
        expect(anchor?.textContent).toBe("text");
        return {
            href: anchor?.getAttribute("href"), className: anchor?.className,
            messageId: anchor?.dataset.messageId
        };
    }

    it("marks links to notes and to quoted messages, and leaves the others alone", () => {
        expect(link("[text](#root/abc)"))
            .toEqual({ href: "#root/abc", className: "reference-link", messageId: undefined });
        expect(link("[text](#mid-abc1)"))
            .toEqual({ href: "#mid-abc1", className: "chat-message-jump", messageId: "abc1" });
        expect(link("[text](https://example.com)"))
            .toEqual({ href: "https://example.com", className: "", messageId: undefined });
        // Only what the app writes as a message ID makes a jump link.
        expect(link("[text](#mid-a.b)"))
            .toEqual({ href: "#mid-a.b", className: "", messageId: undefined });
    });
});
