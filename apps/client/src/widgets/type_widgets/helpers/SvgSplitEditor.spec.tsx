import { type ComponentChildren, render } from "preact";
import { useEffect } from "preact/hooks";
import { act } from "preact/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";

import server from "../../../services/server";
import type { SplitEditorProps } from "./SplitEditor";
import SvgSplitEditor, { themeCurrentColor } from "./SvgSplitEditor";

// react-zoom-pan-pinch measures its boxes, which happy-dom cannot do. This fake keeps the parts the
// controls drive: `zoomIn`/`zoomOut` add their step to the current scale and clamp it to the given
// bounds, copying `handleCalculateButtonZoom`; `resetTransform` returns to the fitted view; and each
// change calls `onTransform`, which is what updates the readout. It also records the props, so the
// tests can assert what the component passes to the library.
const { transformWrapperSpy } = vi.hoisted(() => ({ transformWrapperSpy: vi.fn() }));

vi.mock("react-zoom-pan-pinch", async () => {
    const { forwardRef, useImperativeHandle, useRef } = await import("preact/compat");

    interface FakeProps {
        children?: ComponentChildren;
        minScale: number;
        maxScale: number;
        onTransform?: (ref: unknown, state: { scale: number }) => void;
    }

    return {
        TransformWrapper: forwardRef((props: FakeProps, ref) => {
            transformWrapperSpy(props);
            // One object, mutated in place: `useZoomPanPinch` reads `instance.state.scale` as a
            // button is pressed, so a fresh snapshot per render would be one step behind.
            const state = useRef({ scale: 1 });
            const apply = (target: number) => {
                const rounded = Number(target.toFixed(3));
                state.current.scale = Math.min(props.maxScale, Math.max(props.minScale, rounded));
                props.onTransform?.(null, { scale: state.current.scale });
            };
            useImperativeHandle(ref, () => ({
                instance: { state: state.current },
                zoomIn: (step: number) => apply(state.current.scale + step),
                zoomOut: (step: number) => apply(state.current.scale - step),
                resetTransform: () => apply(1)
            }));
            return props.children;
        }),
        TransformComponent: (props: { children?: ComponentChildren; wrapperClass?: string }) => (
            <div className={props.wrapperClass}>{props.children}</div>
        )
    };
});

// SplitEditor pulls in CodeMirror, Split.js and a Bootstrap ribbon that have nothing to do with
// the pan/zoom behavior under test; stub it down to just the preview pane and the controls over it,
// and fire the same `onContentChanged` callback the real editor would once content arrives.
// `loadContent` stands for the editor loading content, as it does when the note is saved elsewhere.
const editor = vi.hoisted(() => ({ loadContent: undefined as ((content: string) => void) | undefined }));
vi.mock("./SplitEditor", () => ({
    default: ({ previewContent, previewButtons, onContentChanged }: SplitEditorProps) => {
        editor.loadContent = onContentChanged;
        useEffect(() => {
            onContentChanged?.("gantt\nsection Test\nTask: 2024-01-01, 1d");
        }, []);
        return <div>{previewContent}{previewButtons}</div>;
    }
}));

// The bootstrap tooltip the control buttons wear needs real layout, which happy-dom hasn't.
vi.mock("../../react/hooks/tooltip", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../react/hooks/tooltip")>()),
    useStaticTooltip: () => {}
}));

const ORIGINAL_VIEW_BOX = "0 0 1234 56";
const SVG_MARKUP = `<svg viewBox="${ORIGINAL_VIEW_BOX}" xmlns="http://www.w3.org/2000/svg">`
    + `<rect width="10" height="10"/></svg>`;

describe("SvgSplitEditor", () => {
    beforeEach(() => transformWrapperSpy.mockClear());

    it("renders the diagram inside the pan/zoom viewport, with its viewBox untouched", async () => {
        const { container, controls, unmount } = await mount();

        const svgEl = container.querySelector(".svg-preview-viewport .render-container svg");
        expect(svgEl).not.toBeNull();
        // The fit comes from the viewBox rather than from a measured scale, so it must not be
        // stripped — svg-pan-zoom used to, which shrank gantt charts to invisibility on a re-fit
        // (#9749).
        expect(svgEl?.getAttribute("viewBox")).toBe(ORIGINAL_VIEW_BOX);

        expect(transformWrapperSpy).toHaveBeenCalledWith(
            expect.objectContaining({ minScale: 0.5, maxScale: 10 })
        );

        // Without a pointer the keys are the only way to pan, so the preview shows a hints button
        // alongside the three zoom steps.
        expect(controls().all.length).toBe(4);

        unmount();
        container.remove();
    });

    it("says the scale the diagram is drawn at, and fits it back to the pane when the readout is pressed", async () => {
        const { container, controls, unmount } = await mount();

        expect(controls().readout.textContent).toBe("100%");

        act(() => controls().zoomIn.click());
        expect(controls().readout.textContent).toBe("120%");

        act(() => controls().zoomIn.click());
        expect(controls().readout.textContent).toBe("144%");

        act(() => controls().readout.click());
        expect(controls().readout.textContent).toBe("100%");

        unmount();
        container.remove();
    });

    it("takes the keys on a press, in a split with the editor as much as on its own", async () => {
        // This matters most beside the editor: `smartIndentWithTab` consumes Tab, so a press on the
        // preview is the only way to reach the keys that pan the diagram.
        const modes: Record<string, string>[] = [ {}, { displayMode: "preview" } ];
        for (const labels of modes) {
            const { container, preview, unmount } = await mount(labels);

            expect(preview().tabIndex).toBe(0);
            expect(preview().className).toContain("tn-zoom-pan-viewport");

            act(() => { preview().dispatchEvent(new Event("pointerup", { bubbles: true })); });
            expect(document.activeElement).toBe(preview());

            unmount();
            container.remove();
        }
    });

    it("leaves a step with no room left to it disabled", async () => {
        const { container, controls, unmount } = await mount();

        expect(controls().zoomOut.disabled).toBe(false);

        // Far enough to be clamped at either end, so the readout sits exactly on the bound — which
        // is where the rounding the tolerance covers would otherwise leave the button live.
        for (let i = 0; i < 20; i++) act(() => controls().zoomOut.click());
        expect(controls().readout.textContent).toBe("50%");
        expect(controls().zoomOut.disabled).toBe(true);
        expect(controls().zoomIn.disabled).toBe(false);

        for (let i = 0; i < 30; i++) act(() => controls().zoomIn.click());
        expect(controls().readout.textContent).toBe("1000%");
        expect(controls().zoomIn.disabled).toBe(true);
        expect(controls().zoomOut.disabled).toBe(false);

        unmount();
        container.remove();
    });

    it("gives the picture a style for its currentColor only when asked to follow the color scheme", async () => {
        const style = "<style>svg:root { color: #000; } @media (prefers-color-scheme: dark) { svg:root { color: #ededed; } }</style>";
        const nested = `<svg xmlns="http://www.w3.org/2000/svg" fill="currentColor"><svg><path/></svg></svg>`;
        expect(themeCurrentColor(nested))
            .toBe(`<svg xmlns="http://www.w3.org/2000/svg" fill="currentColor">${style}<svg><path/></svg></svg>`);
        expect(themeCurrentColor("")).toBe("");
        expect(themeCurrentColor("<svg/>")).toBe("<svg/>");

        const pictureStyles = async (followsColorScheme: boolean) => {
            const container = document.createElement("div");
            document.body.appendChild(container);
            await act(async () => {
                render(<SvgSplitEditor {...svgSplitEditorProps(SVG_MARKUP)} followsColorScheme={followsColorScheme} />, container);
            });
            await vi.waitFor(() => expect(container.querySelector(".render-container svg")).not.toBeNull());
            const count = container.querySelectorAll(".render-container svg > style").length;
            act(() => render(null, container));
            container.remove();
            return count;
        };
        expect(await pictureStyles(false)).toBe(0);
        expect(await pictureStyles(true)).toBe(1);
    });

    it("lets the note type draw into the preview, once it shows, and saves what it drew", async () => {
        const post = vi.spyOn(server, "post").mockResolvedValue(undefined);
        const drawn: string[] = [];
        const renderPreview = (element: HTMLElement, content: string) => {
            drawn.push(content.split("\n")[0]);
            const picture = document.createElementNS("http://www.w3.org/2000/svg", "svg");
            picture.setAttribute("data-source", content.split("\n")[0]);
            element.replaceChildren(picture);
        };
        const mountWith = async (labels: Record<string, string>) => {
            const container = document.createElement("div");
            document.body.appendChild(container);
            const props = { ...svgSplitEditorProps(SVG_MARKUP, labels), renderSvg: undefined, renderPreview };
            await act(async () => render(<SvgSplitEditor {...props} />, container));
            return { container, props };
        };

        const { container } = await mountWith({});
        await vi.waitFor(() => expect(container.querySelector(".render-container svg[data-source='gantt']")).not.toBeNull());
        await vi.waitFor(() => expect(post).toHaveBeenLastCalledWith(
            "notes/note1/attachments?matchBy=title",
            expect.objectContaining({ content: expect.stringContaining(`data-source="gantt"`) })
        ));

        // The picture is the element that was drawn, so a change made to it stays through a render.
        const picture = container.querySelector(".render-container svg");
        picture?.setAttribute("data-marked", "");
        await act(async () => container.querySelector<HTMLButtonElement>(".svg-preview-controls button:last-child")?.click());
        expect(container.querySelector(".render-container svg")).toBe(picture);
        expect(picture?.hasAttribute("data-marked")).toBe(true);

        await act(async () => editor.loadContent?.("flowchart LR"));
        await vi.waitFor(() => expect(container.querySelector("svg[data-source='flowchart LR']")).not.toBeNull());
        act(() => render(null, container));
        container.remove();

        // In source mode the preview is hidden, so the content waits for it to show.
        drawn.length = 0;
        const hidden = await mountWith({ displayMode: "source" });
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(drawn).toEqual([]);
        hidden.props.note.getLabelValue = () => "split";
        await act(async () => render(<SvgSplitEditor {...hidden.props} note={{ ...hidden.props.note } as typeof hidden.props.note} />, hidden.container));
        await vi.waitFor(() => expect(drawn).toEqual([ "gantt" ]));
        act(() => render(null, hidden.container));
        hidden.container.remove();
    });

    it("draws one content at a time, skipping the content that a newer one replaced while it waited", async () => {
        vi.spyOn(server, "post").mockResolvedValue(undefined);
        const started: string[] = [];
        const finishers: (() => void)[] = [];
        const renderPreview = (element: HTMLElement, content: string) => new Promise<void>((resolve) => {
            const source = content.split("\n")[0];
            started.push(source);
            finishers.push(() => {
                const picture = document.createElementNS("http://www.w3.org/2000/svg", "svg");
                picture.setAttribute("data-source", source);
                element.replaceChildren(picture);
                resolve();
            });
        });
        const container = document.createElement("div");
        document.body.appendChild(container);
        const props = { ...svgSplitEditorProps(SVG_MARKUP), renderSvg: undefined, renderPreview };
        await act(async () => render(<SvgSplitEditor {...props} />, container));
        await vi.waitFor(() => expect(started).toEqual([ "gantt" ]));

        // Not awaited: the render that `loadContent` starts ends only once its draw has finished.
        act(() => void editor.loadContent?.("B"));
        act(() => void editor.loadContent?.("C"));
        // The newest draw that started finishes first.
        for (let finish = finishers.pop(); finish; finish = finishers.pop()) {
            await act(async () => finish());
            await new Promise((resolve) => setTimeout(resolve, 10));
        }

        expect(started).toEqual([ "gantt", "C" ]);
        expect(container.querySelector(".render-container svg")?.getAttribute("data-source")).toBe("C");
        act(() => render(null, container));
        container.remove();
    });

    it("saves the picture of content that the note gets from elsewhere, and of no content at all", async () => {
        const post = vi.spyOn(server, "post").mockResolvedValue(undefined);
        const container = document.createElement("div");
        document.body.appendChild(container);
        const props = {
            ...svgSplitEditorProps(SVG_MARKUP),
            renderSvg: async (content: string) => (
                content.trim() ? `<svg data-source="${content.split("\n")[0]}"/>` : ""
            )
        };
        props.note.getAttachments = async () => [ { title: "gantt-export.svg" } ] as never;

        await act(async () => {
            render(<SvgSplitEditor {...props} />, container);
        });
        await vi.waitFor(() => expect(container.querySelector("svg[data-source='gantt']")).not.toBeNull());
        // The picture of the content that the note opened with is the one it already has.
        await new Promise((resolve) => setTimeout(resolve, 700));
        expect(post).not.toHaveBeenCalled();

        // A sample diagram is written to the note without the editor, which loads it.
        await act(async () => editor.loadContent?.("flowchart LR\nA --> B"));
        await vi.waitFor(() => expect(post).toHaveBeenLastCalledWith(
            "notes/note1/attachments?matchBy=title",
            expect.objectContaining({ title: "gantt-export.svg", content: `<svg data-source="flowchart LR"/>` })
        ));

        // Without content, the picture is empty rather than the last diagram.
        await act(async () => editor.loadContent?.(""));
        await vi.waitFor(() => expect(post).toHaveBeenLastCalledWith(
            "notes/note1/attachments?matchBy=title",
            expect.objectContaining({ content: expect.stringMatching(/^<svg [^>]*><\/svg>$/) })
        ));
        expect(post).toHaveBeenCalledTimes(2);

        act(() => render(null, container));
        container.remove();
        post.mockRestore();
    });
});

/**
 * Mounts `SvgSplitEditor` and waits for the rendered diagram and its controls. `controls()` re-reads
 * the buttons on every call, because the group re-renders whenever the scale changes.
 */
async function mount(labels: Record<string, string> = {}) {
    const container = document.createElement("div");
    document.body.appendChild(container);

    await act(async () => {
        render(<SvgSplitEditor {...svgSplitEditorProps(SVG_MARKUP, labels)} />, container);
    });

    await vi.waitFor(() => expect(container.querySelectorAll(".svg-preview-controls button").length).toBeGreaterThanOrEqual(3));

    // The zoom steps are the last three on the group; the shortcut-hints button leads it.
    const controls = () => {
        const buttons = [ ...container.querySelectorAll<HTMLButtonElement>(".svg-preview-controls button") ];
        const [ zoomOut, readout, zoomIn ] = buttons.slice(-3);
        return { zoomOut, readout, zoomIn, all: buttons };
    };

    const preview = () => {
        const el = container.querySelector<HTMLDivElement>(".svg-preview-root");
        if (!el) throw new Error("Expected the preview viewport to be present.");
        return el;
    };

    return { container, controls, preview, unmount: () => act(() => render(null, container)) };
}

/**
 * Minimal props for `SvgSplitEditor`; SplitEditor is mocked away, so most of `SplitEditorProps`
 * is unused.
 */
function svgSplitEditorProps(svgMarkup: string, labels: Record<string, string> = {}) {
    const note = {
        noteId: "note1",
        title: "Gantt",
        getAttachments: async () => [],
        getLabelValue: (name: string) => labels[name] ?? null,
        isLabelTruthy: (name: string) => name in labels && labels[name] !== "false"
    };

    return {
        ntxId: "ntx1",
        note,
        noteContext: {},
        attachmentTitle: "gantt-export.svg",
        renderSvg: async () => svgMarkup
    } as unknown as Parameters<typeof SvgSplitEditor>[0];
}
