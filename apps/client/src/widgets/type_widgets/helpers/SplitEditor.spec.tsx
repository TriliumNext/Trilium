import { describe, expect, it, vi } from "vitest";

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
