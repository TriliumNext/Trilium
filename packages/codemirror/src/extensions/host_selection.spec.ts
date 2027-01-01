import { EditorState, StateEffect } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it } from "vitest";

import { isInHostSelection, selectInHost, selectOutsideHost } from "./host_selection.js";

describe("selection of the host", () => {
    let view: EditorView;

    afterEach(() => view.destroy());

    it("marks the code outside the part that the selection of the host includes", () => {
        view = createView("one\ntwo\n\nfour\nfive");
        expect(isInHostSelection(view.state)).toBe(false);
        expect(getUnselected()).toEqual([ "", "", "", "", "" ]);

        view.dispatch(selectInHost(view.state, 1, 10));
        expect(isInHostSelection(view.state)).toBe(true);
        expect(view.state.selection.main).toMatchObject({ anchor: 1, head: 10 });
        expect(view.dom.classList.contains("cm-in-host-selection")).toBe(true);
        expect(getUnselected()).toEqual([ "o", "", "", "our", "[five]" ]);

        // To the start of the line, and backward from the end of the code.
        view.dispatch(selectInHost(view.state, 0, 9));
        expect(getUnselected()).toEqual([ "", "", "", "[four]", "[five]" ]);
        view.dispatch(selectInHost(view.state, 18, 7));
        expect(getUnselected()).toEqual([ "[one]", "two", "", "", "" ]);

        // Other changes of the editor leave the marks as they are.
        view.dispatch({ effects: StateEffect.define<null>().of(null) });
        expect(getUnselected()).toEqual([ "[one]", "two", "", "", "" ]);
        view.dispatch({ changes: { from: 0, insert: "0\n" } });
        expect(getUnselected()).toEqual([ "[0]", "[one]", "two", "", "", "" ]);

        view.dispatch(selectOutsideHost(3, 3));
        expect(isInHostSelection(view.state)).toBe(false);
        expect(view.dom.classList.contains("cm-in-host-selection")).toBe(false);
        expect(getUnselected()).toEqual([ "", "", "", "", "", "" ]);
    });

    it("marks all of the code while the part is empty", () => {
        view = createView("one\ntwo");
        view.dispatch(selectInHost(view.state, 0, 0));
        expect(getUnselected()).toEqual([ "[one]", "[two]" ]);
        view.dispatch(selectInHost(view.state, 7, 7));
        expect(getUnselected()).toEqual([ "[one]", "two" ]);
    });

    function createView(doc: string) {
        const parent = document.body.appendChild(document.createElement("div"));
        return new EditorView({ parent, state: EditorState.create({ doc }) });
    }

    /** The marked text of each line, in brackets where the whole line is marked. */
    function getUnselected() {
        return [ ...view.dom.querySelectorAll(".cm-line") ].map((line) =>
            line.classList.contains("cm-unselected")
                ? `[${line.textContent}]`
                : [ ...line.querySelectorAll(".cm-unselected") ]
                    .map((mark) => mark.textContent).join());
    }
});
