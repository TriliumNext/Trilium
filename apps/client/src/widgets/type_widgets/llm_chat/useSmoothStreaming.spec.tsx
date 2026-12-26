import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderInto } from "../../../test/render";
import { type SmoothStreamingHandle, useSmoothStreaming } from "./useSmoothStreaming";

describe("useSmoothStreaming", () => {
    let handle: SmoothStreamingHandle;
    let container: HTMLElement;
    let renders: number;

    beforeEach(() => {
        renders = 0;
        vi.useFakeTimers({
            toFake: [ "requestAnimationFrame", "cancelAnimationFrame", "performance" ]
        });
        function Harness() {
            handle = useSmoothStreaming({ baseCharsPerSecond: 100, maxBacklogSeconds: 0.5 });
            renders++;
            return null;
        }
        act(() => { container = renderInto(<Harness />); });
    });

    afterEach(() => {
        act(() => render(null, container));
        vi.useRealTimers();
    });

    const append = (text: string) => act(() => handle.append(text));
    const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

    it("reveals a short text at a steady pace, redrawing less often than the screen does", () => {
        append("abcdefghij");
        expect(handle.displayedText).toBe("");
        const before = renders;
        wait(32);
        expect(renders).toBe(before);
        expect(handle.displayedText).toBe("");
        wait(16);
        expect(handle.displayedText).toBe("abcd");
        wait(200);
        expect(handle.displayedText).toBe("abcdefghij");
        // With the whole text shown, no frame is asked for.
        expect(vi.getTimerCount()).toBe(0);
        append("k");
        wait(48);
        expect(handle.displayedText).toBe("abcdefghijk");
    });

    it("catches up with a long text, and starts nothing for an empty chunk", () => {
        append("");
        expect(vi.getTimerCount()).toBe(0);
        append("x".repeat(1000));
        wait(48);
        // 1000 characters within half a second, instead of 100 a second.
        expect(handle.displayedText.length).toBeGreaterThan(80);
    });

    it("shows the rest at once when drained, forgets it when reset, and stops when unmounted",
        () => {
        append("abcdefghij");
        wait(48);
        act(() => handle.drain());
        expect(handle.displayedText).toBe("abcdefghij");
        expect(vi.getTimerCount()).toBe(0);

        append("klm");
        act(() => handle.reset());
        expect(handle.displayedText).toBe("");
        expect(vi.getTimerCount()).toBe(0);
        append("new");
        wait(200);
        expect(handle.displayedText).toBe("new");

        append("more");
        expect(vi.getTimerCount()).toBe(1);
        act(() => render(null, container));
        expect(vi.getTimerCount()).toBe(0);
    });
});
