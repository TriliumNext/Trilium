import { type ComponentChildren, render } from "preact";
import { useEffect } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import Component from "../../../components/component";
import server from "../../../services/server";
import toast from "../../../services/toast";
import utils from "../../../services/utils";
import { renderInto } from "../../../test/render";
import { ParentComponent } from "../../react/react_utils";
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
const editor = vi.hoisted(() => ({
    loadContent: undefined as ((content: string) => void) | undefined,
    save: undefined as (() => void) | undefined,
    shown: undefined as { error?: string | null, previewStale?: boolean } | undefined
}));
vi.mock("./SplitEditor", () => ({
    default: ({
        previewContent, previewButtons, onContentChanged, dataSaved, error, previewStale
    }: SplitEditorProps) => {
        editor.loadContent = onContentChanged;
        editor.save = dataSaved as (() => void) | undefined;
        editor.shown = { error, previewStale };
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

    it("shows a picture that the page did not draw as an image, never as markup of the page", async () => {
        const post = vi.spyOn(server, "post").mockResolvedValue(undefined);
        const blobs = new Map<string, Blob>();
        const createObjectURL = vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
            const url = `blob:picture-${blobs.size}`;
            blobs.set(url, blob as Blob);
            return url;
        });
        const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
        const hostile = (source: string) => `<svg xmlns="http://www.w3.org/2000/svg" data-source="${source}" onload="alert(1)"><script>alert(2)</script></svg>`;
        const container = document.createElement("div");
        document.body.appendChild(container);
        const props = { ...svgSplitEditorProps(SVG_MARKUP), renderSvg: (content: string) => (content ? hostile(content.split("\n")[0]) : "") };
        await act(async () => render(<SvgSplitEditor {...props} pictureAsImage />, container));

        const image = await vi.waitFor(() => container.querySelector<HTMLImageElement>(".render-container img") ?? expect.unreachable());
        expect(container.querySelector(".render-container svg, .render-container script")).toBeNull();
        const firstUrl = image.src;
        const shown = blobs.get(firstUrl) ?? expect.unreachable();
        expect(shown.type).toBe("image/svg+xml");
        expect(await shown.text()).toBe(hostile("gantt"));
        // What is shown is what is saved, and the zoom buttons are the ones of every picture.
        await vi.waitFor(() => expect(post).toHaveBeenLastCalledWith(
            "notes/note1/attachments?matchBy=title", expect.objectContaining({ content: hostile("gantt") })));
        expect(container.querySelector(".svg-preview-controls")).not.toBeNull();

        // The next picture gets an address of its own, and the one before is let go.
        await act(async () => editor.loadContent?.("flowchart LR"));
        await vi.waitFor(async () => expect(await blobs.get(container.querySelector("img")?.src ?? "")?.text()).toBe(hostile("flowchart LR")));
        expect(revokeObjectURL).toHaveBeenCalledWith(firstUrl);
        expect(container.querySelector("img")?.src).not.toBe(firstUrl);

        // No picture, no image.
        await act(async () => editor.loadContent?.(""));
        await vi.waitFor(() => expect(container.querySelector(".render-container img")).toBeNull());
        act(() => render(null, container));
        container.remove();
        createObjectURL.mockRestore();
        revokeObjectURL.mockRestore();
        post.mockRestore();
    });

    it("shows a picture of the moment in place of the one drawn, without saving or exporting it", async () => {
        const post = vi.spyOn(server, "post").mockResolvedValue(undefined);
        const container = document.createElement("div");
        document.body.appendChild(container);
        const props = svgSplitEditorProps(SVG_MARKUP);
        const show = (liveSvg?: string, followsColorScheme = false) => act(async () => {
            render(<SvgSplitEditor {...props} liveSvg={liveSvg} followsColorScheme={followsColorScheme} />, container);
        });
        const shown = () => container.querySelector(".render-container svg");

        await show();
        await vi.waitFor(() => expect(shown()?.getAttribute("viewBox")).toBe(ORIGINAL_VIEW_BOX));
        await vi.waitFor(() => expect(post).toHaveBeenCalledTimes(1));

        await show(`<svg data-live="1"><rect/></svg>`);
        expect(shown()?.getAttribute("data-live")).toBe("1");
        // Colored as the picture that is drawn, where that one follows the color scheme.
        expect(shown()?.querySelector("style")).toBeNull();
        await show(`<svg data-live="2"><rect/></svg>`, true);
        expect(shown()?.getAttribute("data-live")).toBe("2");
        expect(shown()?.querySelector("style")).not.toBeNull();

        // The picture that was drawn comes back once no other is given, and it alone was saved.
        await show();
        expect(shown()?.getAttribute("viewBox")).toBe(ORIGINAL_VIEW_BOX);
        await new Promise((resolve) => setTimeout(resolve, 600));
        expect(post).toHaveBeenCalledTimes(1);
        expect(post.mock.calls[0][1]).toMatchObject({ content: SVG_MARKUP });

        act(() => render(null, container));
        container.remove();
        post.mockRestore();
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

describe("SvgSplitEditor saves and exports", () => {
    beforeEach(() => {
        vi.spyOn(server, "post").mockResolvedValue(undefined);
        vi.spyOn(console, "warn").mockImplementation(() => {});
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("exports the picture of its own split, and reports a failed export", async () => {
        const { parent } = await mountWithParent(svgSplitEditorProps(SVG_MARKUP));
        const svg = vi.spyOn(utils, "downloadSvg").mockImplementation(() => {});
        const png = vi.spyOn(utils, "downloadSvgAsPng").mockResolvedValue(undefined);
        const showError = vi.spyOn(toast, "showError").mockImplementation(() => {});
        const exportFrom = async (ntxId: string) => {
            await parent.handleEvent("exportSvg", { ntxId });
            await parent.handleEvent("exportPng", { ntxId });
        };

        await exportFrom("other");
        expect(svg).not.toHaveBeenCalled();
        expect(png).not.toHaveBeenCalled();
        await exportFrom("ntx1");
        expect(svg).toHaveBeenCalledExactlyOnceWith("Gantt", SVG_MARKUP);
        expect(png).toHaveBeenCalledExactlyOnceWith("Gantt", SVG_MARKUP);
        expect(showError).not.toHaveBeenCalled();

        svg.mockImplementation(() => { throw new Error("no svg"); });
        png.mockRejectedValue(new Error("no png"));
        await exportFrom("ntx1");
        await vi.waitFor(() => expect(showError).toHaveBeenCalledTimes(2));
    });

    it("keeps the last picture under the error of content that does not render", async () => {
        const { container } = await mountWithParent({
            ...svgSplitEditorProps(SVG_MARKUP),
            renderSvg: async (content: string) => {
                if (content === "broken") throw new Error("Parse error");
                return SVG_MARKUP;
            }
        });
        expect(editor.shown).toEqual({ error: null, previewStale: true });

        await act(async () => editor.loadContent?.("broken"));
        expect(editor.shown).toEqual({ error: "Parse error", previewStale: true });
        expect(container.querySelector(".render-container svg")).not.toBeNull();

        await act(async () => editor.loadContent?.("fixed"));
        expect(editor.shown?.error).toBeNull();
    });

    it("keeps the picture of the latest content when an earlier one renders late", async () => {
        const answers = new Map<string, { svg(): void; fail(): void }>();
        const { container } = await mountWithParent({
            ...svgSplitEditorProps(SVG_MARKUP),
            renderSvg: (content: string) => new Promise<string>((resolve, reject) => {
                if (content.startsWith("gantt")) resolve(SVG_MARKUP);
                answers.set(content, {
                    svg: () => resolve(`<svg data-source="${content}"/>`),
                    fail: () => reject(new Error(`${content} failed`))
                });
            })
        });
        for (const content of [ "first", "second", "third" ]) {
            await act(async () => { editor.loadContent?.(content); });
        }
        await act(async () => answers.get("third")?.svg());
        await act(async () => answers.get("first")?.svg());
        await act(async () => {
            answers.get("second")?.fail();
            await new Promise((resolve) => setTimeout(resolve));
        });
        expect(container.querySelector(".render-container svg")?.getAttribute("data-source"))
            .toBe("third");
        expect(editor.shown?.error).toBeNull();
    });

    it("saves no picture of content that the note goes back to, nor of a read-only note", async () => {
        const buildProps = (labels?: Record<string, string>) => {
            const props = {
                ...svgSplitEditorProps(SVG_MARKUP, labels),
                renderSvg: async (content: string) => `<svg data-source="${content}"/>`
            };
            props.note.getAttachments = async () => [ { title: "gantt-export.svg" } ] as never;
            return props;
        };
        const settle = () => act(() => new Promise<void>((done) => setTimeout(done, 600)));
        await mountWithParent(buildProps());
        const opened = "gantt\nsection Test\nTask: 2024-01-01, 1d";
        await act(async () => editor.loadContent?.("other"));
        await act(async () => editor.loadContent?.(opened));
        await settle();
        expect(server.post).not.toHaveBeenCalled();

        await act(async () => editor.loadContent?.("other"));
        await settle();
        expect(server.post).toHaveBeenCalledOnce();

        await mountWithParent(buildProps({ readOnly: "" }));
        await act(async () => editor.loadContent?.("other"));
        await settle();
        expect(server.post).toHaveBeenCalledOnce();
    });

    it("calls no picture stale when none rendered yet", async () => {
        await act(async () => {
            renderInto(
                <SvgSplitEditor
                    {...svgSplitEditorProps(SVG_MARKUP)}
                    renderSvg={async () => { throw new Error("Parse error"); }}
                />
            );
        });
        await vi.waitFor(() => (
            expect(editor.shown).toEqual({ error: "Parse error", previewStale: false })
        ));
    });

    it("saves the picture with the note at once, and only when it changed", async () => {
        const props = {
            ...svgSplitEditorProps(SVG_MARKUP),
            renderSvg: async (content: string) => `<svg data-source="${content}"/>`
        };
        props.note.getAttachments = async () => [ { title: "gantt-export.svg" } ] as never;
        await mountWithParent(props);

        editor.save?.();
        expect(server.post).not.toHaveBeenCalled();
        await act(async () => editor.loadContent?.("next"));
        editor.save?.();
        editor.save?.();
        expect(server.post).toHaveBeenCalledExactlyOnceWith(
            "notes/note1/attachments?matchBy=title",
            expect.objectContaining({ content: `<svg data-source="next"/>` })
        );
    });

    it("drops the picture of the note before it, and leaves the saved one of the next", async () => {
        const { container, parent } = await mountWithParent(svgSplitEditorProps(SVG_MARKUP));
        await vi.waitFor(() => expect(server.post).toHaveBeenCalledOnce());
        const props = svgSplitEditorProps(`<svg data-source="next"/>`);
        Object.assign(props.note, {
            noteId: "note2", getAttachments: async () => [ { title: "gantt-export.svg" } ]
        });
        await act(async () => {
            render(
                <ParentComponent.Provider value={parent}>
                    <SvgSplitEditor {...props} />
                </ParentComponent.Provider>,
                container
            );
        });
        expect(container.querySelector(".render-container svg")).toBeNull();

        await act(async () => editor.loadContent?.("next"));
        expect(container.querySelector(".render-container svg[data-source='next']")).not.toBeNull();
        await act(() => new Promise<void>((done) => setTimeout(done, 600)));
        expect(server.post).toHaveBeenCalledOnce();
    });

    it("saves no picture when the attachments of the note cannot be read", async () => {
        const logError = vi.spyOn(console, "error").mockImplementation(() => {});
        const props = svgSplitEditorProps(SVG_MARKUP);
        const failure = new Error("offline");
        props.note.getAttachments = async () => { throw failure; };
        const { container } = await mountWithParent(props);

        expect(container.querySelector(".render-container svg")).not.toBeNull();
        expect(logError).toHaveBeenCalledWith(expect.any(String), failure);
        expect(server.post).not.toHaveBeenCalled();
    });
});

async function mountWithParent(props: Parameters<typeof SvgSplitEditor>[0]) {
    const parent = new Component();
    let container = document.createElement("div");
    await act(async () => {
        container = renderInto(
            <ParentComponent.Provider value={parent}>
                <SvgSplitEditor {...props} />
            </ParentComponent.Provider>
        );
    });
    await vi.waitFor(() => (
        expect(container.querySelector(".render-container svg")).not.toBeNull()
    ));
    return { container, parent };
}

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
