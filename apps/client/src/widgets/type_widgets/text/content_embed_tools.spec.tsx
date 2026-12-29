import { render } from "preact";
import { useRef } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import type CodeMirror from "@triliumnext/codemirror";

import type { FindTarget } from "../../merged_find";
import {
    type ContentEmbedToolProvider, enterContentEmbed, getEmbedCodeEditor, getEmbedFindTarget,
    MountedEmbedContext, registerContentEmbedTools, registerEmbedCaretTarget,
    registerEmbedCodeEditor, registerEmbedFindTarget,
    useContentEmbedDisplayMode, useContentEmbedEvent, watchContentEmbedTools, watchEmbedFindTargets
} from "./content_embed_tools";

const containers: HTMLElement[] = [];

afterEach(() => {
    for (const container of containers) {
        act(() => render(null, container));
        container.remove();
    }
    containers.length = 0;
});

describe("watchContentEmbedTools", () => {
    it("hears of content that adds its buttons apart, once it joins the container", async () => {
        const container = document.createElement("div");
        document.body.append(container);
        containers.push(container);
        const callback = vi.fn();
        const stopWatching = watchContentEmbedTools(container, callback);

        const content = document.createElement("div");
        const unregister = registerContentEmbedTools(content, {} as ContentEmbedToolProvider);
        expect(callback).not.toHaveBeenCalled();

        container.append(content);
        await vi.waitFor(() => expect(callback).toHaveBeenCalledOnce());

        unregister();
        expect(callback).toHaveBeenCalledTimes(2);
        stopWatching();
    });
});

describe("the targets of an embed", () => {
    it("are found among those of other embeds, the innermost one for a search", () => {
        const [ first, second, empty ] = [ 1, 2, 3 ].map(() => {
            const figure = document.createElement("figure");
            figure.className = "include-note";
            return figure;
        });
        const inner = document.createElement("div");
        second.appendChild(document.createElement("div")).append(inner);
        const other = first.appendChild(document.createElement("div"));
        const target = () => ({}) as unknown as FindTarget;
        const [ innerTarget, outerTarget, otherTarget ] = [ target(), target(), target() ];
        const enter = vi.fn(() => true);
        const enterOther = vi.fn(() => true);
        const outer = second.children[0] as HTMLElement;
        const [ codeEditor, otherCodeEditor ] = [ inner, other ]
            .map((dom) => ({ dom }) as unknown as CodeMirror);
        const cleanups = [
            registerEmbedFindTarget(other, otherTarget),
            registerEmbedFindTarget(outer, outerTarget),
            registerEmbedFindTarget(inner, innerTarget),
            registerEmbedCaretTarget(other, { enter: enterOther }),
            registerEmbedCaretTarget(inner, { enter }),
            registerEmbedCodeEditor(otherCodeEditor),
            registerEmbedCodeEditor(codeEditor)
        ];

        expect(getEmbedFindTarget(second)).toBe(innerTarget);
        cleanups[1]();
        cleanups[1] = registerEmbedFindTarget(outer, outerTarget);
        expect(getEmbedFindTarget(second)).toBe(innerTarget);
        expect(getEmbedFindTarget(first)).toBe(otherTarget);
        expect(getEmbedFindTarget(empty)).toBeNull();
        expect(enterContentEmbed(second, "end")).toBe(true);
        expect(enter).toHaveBeenCalledExactlyOnceWith("end");
        expect(enterOther).not.toHaveBeenCalled();
        expect(enterContentEmbed(empty, "end")).toBe(false);
        expect([ first, second, empty ].map(getEmbedCodeEditor))
            .toEqual([ otherCodeEditor, codeEditor, null ]);

        for (const cleanup of cleanups) cleanup();
        expect(getEmbedFindTarget(second)).toBeNull();
        expect(getEmbedCodeEditor(second)).toBeNull();
    });
});

describe("watchEmbedFindTargets", () => {
    it("tells a target added or removed apart from a change of the content it searches", () => {
        const container = document.createElement("div");
        const outside = document.createElement("div");
        document.body.append(container, outside);
        containers.push(container, outside);
        const callback = vi.fn();
        const stopWatching = watchEmbedFindTargets(container, callback);
        let changeContent: () => void = () => {};
        const target = {
            watchContent: (onChange: () => void) => {
                changeContent = onChange;
                return () => {};
            }
        } as unknown as FindTarget;

        const content = container.appendChild(document.createElement("div"));
        const unregister = registerEmbedFindTarget(content, target);
        changeContent();
        unregister();
        expect(callback.mock.calls).toEqual([ [ "targets" ], [ "content" ], [ "targets" ] ]);

        registerEmbedFindTarget(outside.appendChild(document.createElement("div")), target)();
        expect(callback).toHaveBeenCalledTimes(3);
        stopWatching();
    });
});

describe("useContentEmbedDisplayMode", () => {
    it("follows the mode of the embed, and is null while it has none", async () => {
        const figure = document.createElement("figure");
        figure.className = "include-note";
        figure.dataset.editable = "true";
        const probe = await mountProbe(figure);
        expect(probe.mode).toBeNull();

        await act(async () => {
            figure.dataset.displayMode = "source";
            await Promise.resolve();
        });
        expect(probe.mode).toBe("source");

        await act(async () => {
            figure.dataset.displayMode = "preview";
            await Promise.resolve();
        });
        expect(probe.mode).toBe("preview");
    });

    it("is null outside an embed", async () => {
        expect((await mountProbe(document.createElement("div"))).mode).toBeNull();
    });

    it("has the mode in the first render of content that mounts in the embed", () => {
        const figure = document.createElement("figure");
        figure.className = "include-note";
        figure.dataset.displayMode = "source";
        document.body.append(figure);
        containers.push(figure);
        const modes: (string | null)[] = [];
        function Probe() {
            const ref = useRef<HTMLDivElement>(null);
            modes.push(useContentEmbedDisplayMode(ref));
            return <div ref={ref} />;
        }

        act(() => render(
            <MountedEmbedContext.Provider value={figure}><Probe /></MountedEmbedContext.Provider>,
            figure
        ));
        expect(modes).toEqual([ "source" ]);
    });

    it("finds the embed that content rendered apart joins later", async () => {
        const container = document.createElement("div");
        const probe = await mountProbe(container, false);
        expect(probe.mode).toBeNull();

        const figure = document.createElement("figure");
        figure.className = "include-note";
        figure.dataset.displayMode = "source";
        document.body.append(figure);
        await act(async () => {
            figure.append(container);
            await Promise.resolve();
        });
        expect(probe.mode).toBe("source");

        await act(async () => {
            figure.dataset.displayMode = "split";
            await Promise.resolve();
        });
        expect(probe.mode).toBe("split");
        figure.remove();
    });

    it("follows the content into the new element of an embed that moves", async () => {
        const [ before, after ] = [ "source", "preview" ].map((displayMode) => {
            const figure = document.createElement("figure");
            figure.className = "include-note";
            figure.dataset.displayMode = displayMode;
            document.body.append(figure);
            containers.push(figure);
            return figure;
        });
        const content = before.appendChild(document.createElement("div"));
        const probe = await mountProbe(content, false);
        expect(probe.mode).toBe("source");

        await act(async () => {
            after.append(content);
            await Promise.resolve();
        });
        expect(probe.mode).toBe("preview");

        // The text editor can reuse the old element for another embed.
        await act(async () => {
            before.dataset.displayMode = "split";
            await Promise.resolve();
        });
        expect(probe.mode).toBe("preview");

        await act(async () => {
            after.dataset.displayMode = "split";
            await Promise.resolve();
        });
        expect(probe.mode).toBe("split");
    });
});

describe("useContentEmbedEvent", () => {
    it("tells the content the events of its own embed, with their detail", () => {
        const [ box, other ] = [ 0, 1 ].map(() => {
            const element = document.body.appendChild(document.createElement("div"));
            containers.push(element);
            return element;
        });
        const insertText = vi.fn();
        const restoreFocus = vi.fn();
        function Probe() {
            const ref = useRef<HTMLDivElement>(null);
            useContentEmbedEvent(ref, "insertText", insertText);
            useContentEmbedEvent(ref, "restoreFocus", restoreFocus);
            return <div ref={ref} />;
        }
        act(() => render(<Probe />, box));

        for (const element of [ other, box ]) {
            element.dispatchEvent(new CustomEvent("insertText", { bubbles: true, detail: "→" }));
        }
        expect(insertText).toHaveBeenCalledExactlyOnceWith("→");
        expect(restoreFocus).not.toHaveBeenCalled();
        box.dispatchEvent(new CustomEvent("restoreFocus", { bubbles: true }));
        expect(restoreFocus).toHaveBeenCalledOnce();

        act(() => render(null, box));
        box.dispatchEvent(new CustomEvent("insertText", { bubbles: true, detail: "→" }));
        expect(insertText).toHaveBeenCalledOnce();
    });
});

async function mountProbe(parent: HTMLElement, isConnected = true) {
    if (isConnected) {
        document.body.append(parent);
    }
    containers.push(parent);

    const probe = { mode: undefined as string | null | undefined };
    function Probe() {
        const ref = useRef<HTMLDivElement>(null);
        probe.mode = useContentEmbedDisplayMode(ref);
        return <div ref={ref} />;
    }

    await act(async () => render(<Probe />, parent));
    return probe;
}
