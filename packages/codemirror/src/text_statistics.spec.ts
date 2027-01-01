import { EditorSelection, EditorState } from "@codemirror/state";
import { countText } from "@triliumnext/commons/src/lib/text_statistics.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import CodeMirror from "./index.js";

const commons = vi.hoisted(() => ({ countText: vi.fn() }));
vi.mock("@triliumnext/commons/src/lib/text_statistics.js", async (importOriginal) => {
    const original = await importOriginal<
        typeof import("@triliumnext/commons/src/lib/text_statistics.js")
    >();
    return { ...original, countText: commons.countText.mockImplementation(original.countText) };
});

let editor: CodeMirror;

beforeEach(() => {
    editor = new CodeMirror({ parent: document.body });
});
afterEach(() => editor.destroy());

describe("getTextStatistics", () => {
    it("counts the text, also after it was loaded into a hidden editor", () => {
        expect(editor.getTextStatistics().words).toBe(0);
        editor.setText("one two\n\nthree");
        expect(editor.getTextStatistics()).toEqual({
            words: 3, characters: 12, charactersWithoutSpaces: 11
        });

        vi.spyOn(editor.dom, "checkVisibility").mockReturnValue(false);
        editor.setText("another text");
        expect(editor.getTextStatistics().words).toBe(2);
    });

    it("has the counts of the whole text after any edits, and counts little of it again", () => {
        editor.setText(Array.from({ length: 3000 }, (_, i) => `line ${i} of the text`).join("\n"));
        editor.getTextStatistics();
        const inserts = [ "", " ", "word", "\n", "a\nb\n", "你好" ];
        let seed = 1;
        const random = (limit: number) => {
            seed = (seed * 48271) % 2147483647;
            return seed % limit;
        };

        for (let i = 0; i < 300; i++) {
            const { length } = editor.state.doc;
            const from = random(length);
            commons.countText.mockClear();
            editor.dispatch({ changes: [
                { from, to: Math.min(length, from + random(40)), insert: inserts[random(6)] },
                { from: length, insert: inserts[random(6)] }
            ] });
            const statistics = editor.getTextStatistics();
            const counted = commons.countText.mock.calls.flat().join("").length;
            expect(statistics).toEqual(countText(editor.getText()));
            expect(counted).toBeLessThan(length / 5);
        }
    });

    it("has the same counts for the same text, however the document is divided", () => {
        const lines = Array.from({ length: 64 }, () => "a");
        // Two halves of a flag, at the end of one part of the document and the start of the next.
        lines[31] = "\u{1F1F7}";
        lines[32] = "\u{1F1F4}";
        const counts = { words: 64, characters: 64, charactersWithoutSpaces: 64 };
        editor.setText(lines.join("\n"));
        expect(editor.getTextStatistics()).toEqual(counts);

        editor.setText([ "first", ...lines ].join("\n"));
        editor.dispatch({ changes: { from: 0, to: "first\n".length } });
        expect(editor.getText()).toBe(lines.join("\n"));
        expect(editor.getTextStatistics()).toEqual(counts);
        expect(countText(editor.getText())).toEqual(counts);
    });
});

describe("getSelectionStatistics", () => {
    it("counts the selected text, each range of the selection by itself", () => {
        editor.setText("one two\nthree");
        expect(editor.getSelectionStatistics()).toEqual(countText(""));
        editor.dispatch({ selection: { anchor: 10, head: 2 } });
        expect(editor.getSelectionStatistics()).toEqual(countText("e two\nth"));

        editor.setNamedExtension("multi", EditorState.allowMultipleSelections.of(true));
        editor.dispatch({ selection: EditorSelection.create([
            EditorSelection.range(0, 3), EditorSelection.range(8, 13)
        ]) });
        expect(editor.getSelectionStatistics().words).toBe(2);
    });

    it("counts little of a long selection again after the whole text", () => {
        editor.setText(Array.from({ length: 3000 }, (_, i) => `line ${i} of the text`).join("\n"));
        editor.getTextStatistics();
        commons.countText.mockClear();
        const { length } = editor.state.doc;
        editor.dispatch({ selection: { anchor: 3, head: length - 3 } });
        const statistics = editor.getSelectionStatistics();
        const counted = commons.countText.mock.calls.flat().join("").length;
        expect(counted).toBeLessThan(length / 5);
        expect(statistics).toEqual(countText(editor.getSelectedText()));
    });
});
