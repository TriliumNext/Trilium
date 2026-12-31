import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useGlobalShortcut } from "./shortcuts";

describe("useGlobalShortcut", () => {
    const container = document.createElement("div");
    afterEach(() => act(() => render(null, container)));

    it("answers its current shortcut alone, for as long as it is mounted", () => {
        const handler = vi.fn();
        function Host({ shortcut }: { shortcut: string | null }) {
            useGlobalShortcut(shortcut, handler);
            return null;
        }
        /** How often the handler runs for Ctrl+Y and for Ctrl+U. */
        const answers = () => [ "y", "u" ].map((key) => {
            handler.mockClear();
            document.body.dispatchEvent(new KeyboardEvent("keydown", {
                key, code: `Key${key.toUpperCase()}`, ctrlKey: true, bubbles: true
            }));
            return handler.mock.calls.length;
        });

        act(() => render(<Host shortcut="Ctrl+Y" />, container));
        expect(answers()).toEqual([ 1, 0 ]);
        act(() => render(<Host shortcut="Ctrl+U" />, container));
        expect(answers()).toEqual([ 0, 1 ]);
        act(() => render(<Host shortcut={null} />, container));
        expect(answers()).toEqual([ 0, 0 ]);

        act(() => render(<Host shortcut="Ctrl+Y" />, container));
        expect(answers()).toEqual([ 1, 0 ]);
        act(() => render(null, container));
        expect(answers()).toEqual([ 0, 0 ]);
    });
});
