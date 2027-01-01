import type { ComponentProps } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import attributes from "../../../services/attributes";
import options from "../../../services/options";
import { dragGutter, placeAt } from "../../../test/drag_gutter";
import { buildNote } from "../../../test/easy-froca";
import { renderInto } from "../../../test/render";

const editableCodeProps = vi.hoisted(() => [] as Record<string, unknown>[]);
vi.mock("../code/Code", () => ({
    EditableCode: (props: Record<string, unknown>) => {
        editableCodeProps.push(props);
        return null;
    },
    ReadOnlyCode: () => null
}));
vi.mock("../../react/hooks/tooltip", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../react/hooks/tooltip")>()),
    useStaticTooltip: () => {}
}));

vi.mock("../../../services/i18n", () => ({ t: (key: string) => key }));
vi.mock("../../layout/NoteContentSwitcher", () => ({
    default: ({ text, templates }: { text: string, templates: { name: string }[] }) =>
        <div className="fake-switcher">{`${text} ${templates.map((sample) => sample.name).join(", ")}`}</div>
}));

import SplitEditor, { SplitEditorActions } from "./SplitEditor";

describe("SplitEditor samples", () => {
    const samples = [ { name: "Reel", content: "X:1" }, { name: "Jig", content: "X:2" } ];
    const switcherText = (props: { samples?: typeof samples, samplesLabel?: string }) => {
        const note = buildNote({ title: "Diagram", type: "mermaid" });
        const container = renderInto(
            <SplitEditor
                note={note} ntxId="pane" noteContext={undefined} viewScope={undefined} parentComponent={undefined}
                previewContent={null} {...props}
            />
        );
        return container.querySelector(".fake-switcher")?.textContent;
    };

    it("offers the samples under the editor, with the given label or a general one", () => {
        expect(switcherText({ samples, samplesLabel: "Sample diagrams:" })).toBe("Sample diagrams: Reel, Jig");
        expect(switcherText({ samples })).toBe("split_editor.samples Reel, Jig");
        expect(switcherText({ samples: [] })).toBeUndefined();
        expect(switcherText({})).toBeUndefined();
    });
});

describe("SplitEditor source editor", () => {
    it("leaves line wrapping to the note's Word wrap and the global option", () => {
        editableCodeProps.length = 0;
        const note = buildNote({ title: "Diagram", type: "mermaid" });
        renderInto(
            <SplitEditor
                note={note} ntxId="pane" noteContext={undefined} viewScope={undefined} parentComponent={undefined}
                previewContent={null}
            />
        );
        expect(editableCodeProps.length).toBeGreaterThan(0);
        for (const props of editableCodeProps) {
            expect(props).not.toHaveProperty("lineWrapping");
        }
    });
});

describe("SplitEditorActions", () => {
    function renderActions(attributes: Record<string, string>, props: { forceReadOnly?: boolean, hasOrientation?: boolean } = {}) {
        const note = buildNote({ title: "Diagram", type: "mermaid", ...attributes });
        const container = renderInto(
            <SplitEditorActions note={note} noteContext={undefined} forceReadOnly={false} hasOrientation {...props} />
        );
        const buttons = [ ...container.querySelectorAll("button") ];
        return {
            orientation: buttons.filter((button) => /bxs-dock-(bottom|left)/.test(button.className) && !button.closest(".btn-group")),
            modes: [ ...container.querySelectorAll(".btn-group button") ].map((button) => button.classList.contains("active"))
        };
    }

    it("marks the display mode that the editor shows, and offers the orientation only in split mode", () => {
        const split = renderActions({});
        expect(split.modes).toEqual([ false, true, false ]);
        expect(split.orientation).toHaveLength(1);
        expect(split.orientation[0].classList.contains("disabled")).toBe(false);

        const source = renderActions({ "#displayMode": "source" });
        expect(source.modes).toEqual([ true, false, false ]);
        expect(source.orientation[0].classList.contains("disabled")).toBe(true);

        expect(renderActions({ "#readOnly": "" }).modes).toEqual([ false, false, true ]);
        expect(renderActions({}, { forceReadOnly: true }).modes).toEqual([ false, false, true ]);
    });

    it("leaves out the orientation button of an editor that fixes its orientation", () => {
        const actions = renderActions({}, { hasOrientation: false });
        expect(actions.orientation).toHaveLength(0);
        expect(actions.modes).toHaveLength(3);
    });
});

describe("SplitEditorActions clicks", () => {
    afterEach(() => {
        vi.restoreAllMocks();
        window.glob.device = "desktop";
    });

    it("saves the display mode and the orientation that are picked", () => {
        const setLabel = vi.spyOn(attributes, "setLabel").mockResolvedValue(undefined);
        const saveOption = vi.spyOn(options, "save").mockResolvedValue(undefined);
        const note = buildNote({ title: "Diagram", type: "mermaid" });
        const container = renderInto(
            <SplitEditorActions
                note={note} noteContext={undefined} forceReadOnly={false} hasOrientation
            />
        );

        const modes = [ ...container.querySelectorAll<HTMLElement>(".btn-group button") ];
        for (const mode of modes) mode.click();
        expect(setLabel.mock.calls.map((call) => call.slice(0, 3))).toEqual([
            [ note.noteId, "displayMode", "source" ],
            [ note.noteId, "displayMode", "split" ],
            [ note.noteId, "displayMode", "preview" ]
        ]);

        container.querySelector<HTMLElement>("[class*=bxs-dock]")?.click();
        expect(saveOption.mock.calls).toEqual([ [ "splitEditorOrientation", "horizontal" ] ]);
    });

    it("offers only the display modes on mobile", () => {
        window.glob.device = "mobile";
        const note = buildNote({ title: "Diagram", type: "mermaid" });
        const container = renderInto(
            <SplitEditorActions
                note={note} noteContext={undefined} forceReadOnly={false} hasOrientation
            />
        );
        expect(container.querySelector(".note-actions-custom-display-mode")?.childElementCount)
            .toBe(3);
        expect(container.querySelectorAll("button")).toHaveLength(3);
        expect(container.querySelector(".btn-group")).toBeNull();
    });
});

describe("SplitEditor preview", () => {
    const mount = async (
        attributeDefs: Record<string, string>,
        props: Partial<ComponentProps<typeof SplitEditor>> = {}
    ) => {
        const note = buildNote({
            title: "Diagram", type: "mermaid", content: "graph TD", ...attributeDefs
        });
        let container = document.createElement("div");
        await act(async () => {
            container = renderInto(
                <SplitEditor
                    note={note} ntxId="pane" noteContext={undefined} viewScope={undefined}
                    parentComponent={undefined}
                    previewContent={<i className="picture" />} {...props}
                />
            );
        });
        // The blob of the note loads after its effects ran.
        await act(() => new Promise<void>((resolve) => setTimeout(resolve)));
        return container;
    };

    it("gets the saved content where no editor supplies it", async () => {
        const contentFor = async (attributeDefs: Record<string, string>) => {
            const onContentChanged = vi.fn();
            await mount(attributeDefs, { onContentChanged });
            return onContentChanged.mock.calls.map(([ content ]) => content);
        };

        expect(await contentFor({ "#readOnly": "" })).toEqual([ "graph TD" ]);
        expect(await contentFor({ "#displayMode": "preview" })).toEqual([ "graph TD" ]);
        expect(await contentFor({})).toEqual([]);
    });

    it("heads the error with its first line and folds the rest away", async () => {
        const error = "Parse error on line 2\n  A -->\n  ----^";
        const container = await mount({}, { error, previewStale: true });
        expect(container.querySelector(".note-detail-error-message")?.textContent)
            .toBe("Parse error on line 2");
        expect(container.querySelector(".note-detail-error-card pre")?.textContent)
            .toBe("A -->\n  ----^");
        expect(container.querySelector(".note-detail-error-stale-badge")).not.toBeNull();
        expect(container.querySelector(".on-error .picture")).not.toBeNull();

        const short = await mount({}, { error: "Parse error" });
        expect(short.querySelector(".note-detail-error-message")?.textContent).toBe("Parse error");
        expect(short.querySelector(".note-detail-error-card pre")).toBeNull();
        expect(short.querySelector(".note-detail-error-stale-badge")).toBeNull();
    });
});

describe("SplitEditor gutter", () => {
    function renderEditor(attributeDefs: Record<string, string>, forceOrientation: "horizontal" | "vertical" = "horizontal") {
        const container = renderInto(
            <SplitEditor
                note={buildNote({ title: "Diagram", type: "mermaid", ...attributeDefs })} ntxId="pane"
                noteContext={undefined} viewScope={undefined} parentComponent={undefined}
                previewContent={null} forceOrientation={forceOrientation}
            />
        );
        return {
            split: container.querySelector<HTMLElement>(".note-detail-split"),
            preview: container.querySelector(".note-detail-split-preview-col"),
            gutter: container.querySelector(".gutter")
        };
    }

    it("sets the share of the preview, leaving 100 px to either pane", () => {
        for (const orientation of [ "horizontal", "vertical" ] as const) {
            const { split, preview, gutter } = renderEditor({}, orientation);
            if (!split || !preview || !gutter) throw new Error("No split");
            expect(gutter.previousElementSibling === preview).toBe(orientation === "vertical");
            vi.spyOn(split, orientation === "horizontal" ? "clientWidth" : "clientHeight", "get").mockReturnValue(1005);
            vi.spyOn(gutter as HTMLElement, orientation === "horizontal" ? "offsetWidth" : "offsetHeight", "get").mockReturnValue(5);
            placeAt(gutter, 500, 5);
            placeAt(preview, 505, 500);
            dragGutter(gutter, -100);
            expect(split.style.getPropertyValue("--preview-size")).toBe("60.00%");
            dragGutter(gutter, 450);
            expect(split.style.getPropertyValue("--preview-size")).toBe("10.00%");
            // A preview above its editor, as `order` places it.
            placeAt(preview, 0, 500);
            dragGutter(gutter, 450);
            expect(split.style.getPropertyValue("--preview-size")).toBe("90.00%");
        }
    });

    it("is there only between two visible panes, on desktop", () => {
        expect(renderEditor({}).gutter).not.toBeNull();
        expect(renderEditor({ "#displayMode": "preview" }).gutter).toBeNull();
        expect(renderEditor({ "#displayMode": "source" }).gutter).toBeNull();
        const { device } = window.glob;
        window.glob.device = "mobile";
        try {
            expect(renderEditor({}).gutter).toBeNull();
        } finally {
            window.glob.device = device;
        }
    });
});

describe("SplitEditor orientation", () => {
    /** The class of the layout, and whether the editor comes before the preview. */
    function layoutOf(props: Partial<ComponentProps<typeof SplitEditor>> = {}) {
        const container = renderInto(
            <SplitEditor
                note={buildNote({ title: "Diagram", type: "mermaid" })} ntxId="pane"
                noteContext={undefined} viewScope={undefined} parentComponent={undefined}
                previewContent={null} {...props}
            />
        );
        const split = container.querySelector(".note-detail-split");
        return {
            isVertical: split?.classList.contains("split-vertical"),
            isEditorFirst: split?.firstElementChild
                ?.classList.contains("note-detail-split-editor-col")
        };
    }

    it("follows the option, unless the editor or a mobile screen fixes it", () => {
        const { device } = window.glob;
        const horizontal = { isVertical: false, isEditorFirst: true };
        const vertical = { isVertical: true, isEditorFirst: false };
        options.set("splitEditorOrientation", "");
        expect(layoutOf()).toEqual(horizontal);
        options.set("splitEditorOrientation", "vertical");
        expect(layoutOf()).toEqual(vertical);
        expect(layoutOf({ forceOrientation: "horizontal" })).toEqual(horizontal);

        options.set("splitEditorOrientation", "horizontal");
        expect(layoutOf()).toEqual(horizontal);
        window.glob.device = "mobile";
        try {
            expect(layoutOf()).toEqual(vertical);
        } finally {
            window.glob.device = device;
        }
    });
});
