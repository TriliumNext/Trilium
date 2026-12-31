import { render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, it } from "vitest";

import { renderInto } from "../../../test/render";
import ChatPreview from "./ChatPreview";
import type { StoredMessage } from "./llm_chat_types";

describe("ChatPreview", () => {
    it("marks the highlights of the messages in the markup, and drops them with the highlight",
        () => {
        const answer: StoredMessage = {
            id: "m2", role: "assistant", content: "The quick brown fox",
            createdAt: "2026-01-01T00:00:00.000Z",
            highlights: [ { id: "h1", start: 4, end: 9, quotedText: "quick" } ]
        };
        const question: StoredMessage = {
            id: "m1", role: "user", content: "Which fox?", createdAt: "2026-01-01T00:00:00.000Z"
        };
        const container = renderInto(<ChatPreview messages={[ question, answer ]} />);
        const messages = [ ...container.querySelectorAll<HTMLElement>("[data-message-id]") ];
        expect(messages.map((message) => message.dataset.messageId)).toEqual([ "m1", "m2" ]);
        expect(messages[0].textContent).toContain("Which fox?");
        const marks = () => [ ...container.querySelectorAll("mark") ].map((el) => el.textContent);
        expect(marks()).toEqual([ "quick" ]);

        act(() => render(
            <ChatPreview messages={[ question, { ...answer, highlights: [] } ]} />, container));
        expect(marks()).toEqual([]);
        expect(messages[1].textContent).toContain("The quick brown fox");
    });
});
