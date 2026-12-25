import { type ComponentChild, render as unmountInto } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import { renderInto } from "../../test/render";
import Collapsible from "./Collapsible";

async function render(vnode: ComponentChild) {
    let container: HTMLElement | undefined;
    await act(async () => {
        container = renderInto(vnode);
    });
    if (!container) {
        throw new Error("nothing rendered");
    }
    return container;
}

describe("Collapsible", () => {
    afterEach(() => {
        vi.useRealTimers();
    });

    it("shows its body from the title's toggle", async () => {
        const container = await render(<Collapsible title="Options" initiallyExpanded={false}>body</Collapsible>);
        const title = container.querySelector<HTMLButtonElement>(".collapsible-title");

        expect(title?.getAttribute("aria-expanded")).toBe("false");
        act(() => title?.click());
        expect(title?.getAttribute("aria-expanded")).toBe("true");
    });

    it("puts the body on a card only when asked", async () => {
        const plain = await render(<Collapsible title="Plain">body</Collapsible>);
        const card = await render(<Collapsible title="Card" card>body</Collapsible>);

        expect(plain.querySelector(".collapsible")?.classList.contains("collapsible-card")).toBe(false);
        expect(card.querySelector(".collapsible")?.classList.contains("collapsible-card")).toBe(true);
    });

    it("lets its body overflow only once it has finished opening", async () => {
        vi.useFakeTimers();
        const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
        const container = await render(
            <Collapsible title="Options" initiallyExpanded={false}>body</Collapsible>);
        const title = container.querySelector<HTMLButtonElement>(".collapsible-title");
        const isFullyExpanded = () => container.querySelector(".collapsible-body")
            ?.classList.contains("fully-expanded");
        await wait(200);

        act(() => title?.click());
        await wait(200);
        expect(isFullyExpanded()).toBe(false);
        await wait(100);
        expect(isFullyExpanded()).toBe(true);

        // Closed halfway through opening, it does not turn fully open later.
        act(() => title?.click());
        act(() => title?.click());
        await wait(100);
        act(() => title?.click());
        await wait(500);
        expect(isFullyExpanded()).toBe(false);
        act(() => unmountInto(null, container));
    });
});
