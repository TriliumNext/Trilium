import { describe, expect, it, vi } from "vitest";

import { buildNote } from "../../../test/easy-froca";
import { renderInto } from "../../../test/render";

vi.mock("../code/Code", () => ({ EditableCode: () => null, ReadOnlyCode: () => null }));
vi.mock("../../react/hooks/tooltip", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../react/hooks/tooltip")>()),
    useStaticTooltip: () => {}
}));

import { SplitEditorActions } from "./SplitEditor";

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
