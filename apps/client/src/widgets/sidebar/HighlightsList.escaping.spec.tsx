import type { CKTextEditor } from "@triliumnext/ckeditor5";
import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";

import appContext from "../../components/app_context";
import Component from "../../components/component";
import NoteContext from "../../components/note_context";
import options from "../../services/options";
import { buildNote } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import { setEditorNoteId } from "../react/NoteStore";
import { ParentComponent } from "../react/react_utils";
import HighlightsList from "./HighlightsList";

const MARKUP_TEXT = "<img src=x onerror=alert(1)> & more";

describe("HighlightsList with text that reads as markup", () => {
    it("shows the text of a run whose position the editor cannot map to the DOM", async () => {
        const container = await renderHighlight(MARKUP_TEXT);

        const items = [ ...container.querySelectorAll(".highlights-list li") ];
        expect(items.map((item) => ({
            text: item.textContent, images: item.querySelectorAll("img").length
        }))).toEqual([ { text: MARKUP_TEXT, images: 0 } ]);
    });
});

/** Renders the list for an editable note with one underlined run, `data`. */
async function renderHighlight(data: string) {
    options.load({
        rightPaneCollapsedItems: "[]",
        highlightsList: "[\"underline\"]"
    } as Parameters<typeof options.load>[0]);

    const note = buildNote({ title: "Highlights", type: "text" });
    const noteContext = new NoteContext("highlights-escaping-ntx");
    noteContext.noteId = note.noteId;
    noteContext.notePath = note.noteId;
    noteContext.viewScope = { viewMode: "default", isReadOnly: false };
    Object.defineProperty(noteContext, "note", { get: () => note });
    appContext.tabManager = { getActiveContext: () => noteContext } as typeof appContext.tabManager;

    const editor = createEditor(data);
    setEditorNoteId(editor, note.noteId);
    vi.spyOn(noteContext, "getTextEditor").mockImplementation(async (callback) => {
        callback?.(editor);
        return editor;
    });

    const parent = new Component();
    appContext.child(parent);
    let container!: HTMLElement;
    await act(async () => {
        container = renderInto(
            <ParentComponent.Provider value={parent}><HighlightsList /></ParentComponent.Provider>
        );
    });
    for (let i = 0; i < 5; i++) {
        await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    }
    return container;
}

/** An editor whose mapper throws, as CKEditor's does before the view follows the model. */
function createEditor(data: string) {
    const item = {
        data,
        textNode: {},
        startOffset: 0,
        is: (type: string) => type === "$textProxy",
        hasAttribute: (key: string) => key === "underline",
        getAttribute: () => undefined
    };
    return {
        model: {
            document: { getRoot: () => ({}), on: () => {}, off: () => {} },
            createRangeIn: () => ({ getWalker: () => [ { item } ] }),
            createPositionAt: () => ({})
        },
        editing: {
            mapper: {
                toViewPosition: () => {
                    throw new Error("mapping-model-position-view-parent-not-found");
                }
            }
        }
    } as unknown as CKTextEditor;
}
