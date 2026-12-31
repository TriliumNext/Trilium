import { describe, expect, it, vi } from "vitest";

describe("useStaticTooltip", () => {
    it("loads Bootstrap once the pointer enters its element, and attaches the tooltip then", async () => {
        // `test/setup.ts` loads the tooltips for every spec, so this one starts from fresh modules.
        vi.resetModules();
        const loaded = { bootstrap: false };
        vi.doMock("bootstrap", async (importOriginal) => {
            loaded.bootstrap = true;
            return await importOriginal();
        });
        const { h, render } = await import("preact");
        const { useRef } = await import("preact/hooks");
        const { act } = await import("preact/test-utils");
        const { getTooltipInstance, useStaticTooltip } = await import("./tooltip");

        function Button() {
            const ref = useRef<HTMLButtonElement>(null);
            useStaticTooltip(ref, { title: "Hello" });
            return h("button", { ref, type: "button" });
        }

        const container = document.createElement("div");
        document.body.append(container);
        act(() => render(h(Button, null), container));
        const button = container.querySelector("button");
        if (!button) throw new Error("expected the button to render");
        await act(async () => { await new Promise((resolve) => setTimeout(resolve)); });
        expect(loaded.bootstrap).toBe(false);
        expect(getTooltipInstance(button)).toBeNull();

        button.dispatchEvent(new PointerEvent("pointerenter"));
        await vi.waitFor(() => expect(getTooltipInstance(button)).not.toBeNull());
        expect(loaded.bootstrap).toBe(true);

        act(() => render(null, container));
        container.remove();
    });
});

describe("useTooltip", () => {
    it("shows the tooltip asked for before Bootstrap loads, unless hidden or disabled",
        async () => {
        vi.resetModules();
        const { h, render } = await import("preact");
        const { useRef } = await import("preact/hooks");
        const { act } = await import("preact/test-utils");
        const { getTooltipInstance, loadTooltips, useTooltip } = await import("./tooltip");
        const config = { title: "Hello", trigger: "manual" as const, animation: false };
        const handles: Record<string, ReturnType<typeof useTooltip>> = {};

        function Button({ id, enabled }: { id: string; enabled: boolean }) {
            const ref = useRef<HTMLButtonElement>(null);
            handles[id] = useTooltip(ref, config, enabled);
            return h("button", { id, ref, type: "button" });
        }
        const container = document.createElement("div");
        document.body.append(container);
        const draw = (isLastEnabled: boolean) => act(() => render([
            h(Button, { id: "shown", enabled: true }),
            h(Button, { id: "hidden", enabled: true }),
            h(Button, { id: "disabled", enabled: isLastEnabled })
        ], container));
        draw(false);
        /** Whether the tooltip of each button is on screen. */
        const shown = () => [ ...container.querySelectorAll("button") ]
            .map((button) => button.hasAttribute("aria-describedby"));

        for (const { showTooltip } of Object.values(handles)) {
            showTooltip();
        }
        handles.hidden.hideTooltip();
        expect(shown()).toEqual([ false, false, false ]);
        await loadTooltips();
        expect(shown()).toEqual([ true, false, false ]);

        draw(true);
        act(() => handles.disabled.showTooltip());
        expect(shown()).toEqual([ true, false, true ]);
        draw(false);
        act(() => handles.shown.hideTooltip());
        expect(shown()).toEqual([ false, false, false ]);
        act(() => handles.disabled.showTooltip());
        expect(shown()).toEqual([ false, false, false ]);

        const [ button ] = container.querySelectorAll("button");
        expect(getTooltipInstance(button)).not.toBeNull();
        act(() => render(null, container));
        expect(getTooltipInstance(button)).toBeNull();
        container.remove();
    });
});

describe("attachTooltip", () => {
    it("loads on focus too, and shows on the focus that loaded it", async () => {
        vi.resetModules();
        const { attachTooltip, getTooltipInstance } = await import("./tooltip");
        const button = document.createElement("button");
        document.body.append(button);
        const detach = attachTooltip(
            button, { title: "Focused", trigger: "focus", animation: false });

        button.focus();
        button.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
        await vi.waitFor(() => expect(button.hasAttribute("aria-describedby")).toBe(true));
        expect(document.querySelector(".tooltip-inner")?.textContent).toBe("Focused");

        detach();
        expect(getTooltipInstance(button)).toBeNull();
        expect(document.querySelector(".tooltip-inner")).toBeNull();
        button.remove();
    });

    it("shows on the hover that loaded it, on the innermost element under the pointer", async () => {
        const popups = () => [ ...document.querySelectorAll(".tooltip-inner") ]
            .map((popup) => popup.textContent);
        /** Attaches to a container of one icon, and hovers `getHovered()` until Bootstrap loads. */
        async function hover(getHovered: (container: HTMLElement) => Element[], selector?: string) {
            vi.resetModules();
            const { attachTooltip, loadTooltips } = await import("./tooltip");
            const container = document.createElement("div");
            container.innerHTML = `<i data-tip="Icon"></i>`;
            document.body.append(container);
            const hovered = getHovered(container);
            // happy-dom has no pointer, so nothing matches `:hover`.
            const matches = container.matches.bind(container);
            vi.spyOn(container, "matches").mockImplementation((query: string) =>
                (query === ":hover" ? hovered.includes(container) : matches(query)));
            const querySelectorAll = container.querySelectorAll.bind(container);
            vi.spyOn(container, "querySelectorAll").mockImplementation((query: string) => (
                query === ":hover"
                    ? hovered.filter((element) => element !== container)
                    : querySelectorAll(query)) as never);
            const detach = attachTooltip(container, {
                title: (element: Element) => element.getAttribute("data-tip") ?? "Container",
                trigger: "hover", animation: false, ...(selector ? { selector } : {})
            } as Parameters<typeof attachTooltip>[1]);
            container.dispatchEvent(new PointerEvent("pointerenter"));
            await loadTooltips();
            // Bootstrap shows a hovered tooltip after a delay, here of 0 ms.
            await new Promise((resolve) => setTimeout(resolve, 0));
            const shown = popups();
            detach();
            container.remove();
            // `attachTooltip()` disposes of its own tooltip, not of one Bootstrap makes for a child.
            for (const popup of document.querySelectorAll(".tooltip")) popup.remove();
            return shown;
        }

        const iconOf = (container: HTMLElement) => [ ...container.querySelectorAll("i") ];
        expect(await hover((container) => [ container ])).toEqual([ "Container" ]);
        expect(await hover((container) => [ container, ...iconOf(container) ], "i"))
            .toEqual([ "Icon" ]);
        // The pointer left before Bootstrap loaded.
        expect(await hover(() => [])).toEqual([]);
    });

    it("tries again after Bootstrap fails to load", async () => {
        vi.resetModules();
        let attempts = 0;
        vi.doMock("bootstrap", async (importOriginal) => {
            if (++attempts === 1) throw new Error("offline");
            return await importOriginal();
        });
        const { loadBootstrap } = await import("./tooltip");
        await expect(loadBootstrap()).rejects.toThrow();
        vi.doUnmock("bootstrap");
        expect((await loadBootstrap()).Tooltip).toBeDefined();
    });

    it("waits for a hover like the hooks, and attaches nothing once detached", async () => {
        vi.resetModules();
        const { attachTooltip, getTooltipInstance, loadTooltips } = await import("./tooltip");
        const kept = document.createElement("button");
        const removed = document.createElement("button");
        document.body.append(kept, removed);

        attachTooltip(kept, { title: "Kept" });
        const detach = attachTooltip(removed, { title: "Removed" });
        expect(getTooltipInstance(kept)).toBeNull();

        detach();
        kept.dispatchEvent(new PointerEvent("pointerenter"));
        await loadTooltips();
        expect(getTooltipInstance(kept)).not.toBeNull();
        expect(getTooltipInstance(removed)).toBeNull();

        kept.remove();
        removed.remove();
    });
});
