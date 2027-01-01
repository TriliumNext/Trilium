import type VanillaCodeMirror from "@triliumnext/codemirror";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setCopiedCode } from "../../../services/clipboard_image_embed";
import { NO_TEXT } from "../../../services/text_counter";
import { registerEmbedCodeEditor } from "./content_embed_tools";
import { prepareEmbedBoxes } from "./embed_boxes";
import { countEditorSelection, countRenderedSelection } from "./text_selection";

const inWrapper = (content: string) => `<div class="include-note-wrapper">${content}</div>`;
const codeBlock = (content: string) => (
    `<figure class="include-note extended-code-block">${inWrapper(content)}</figure>`
);
const CODE_EDITOR = "<div class=\"cm-editor\"><div class=\"cm-line\">a visible line</div></div>";

let page: HTMLElement;

beforeEach(() => {
    page = document.body.appendChild(document.createElement("div"));
});
afterEach(() => {
    document.getSelection()?.removeAllRanges();
    page.remove();
    vi.restoreAllMocks();
});

describe("countRenderedSelection", () => {
    it("counts the text that is selected in the content, and nothing elsewhere", () => {
        page.innerHTML = "<p>outside</p><div><p>one two</p><p>three</p></div>";
        const [ outside, content ] = page.children;
        expect(countRenderedSelection(null)).toEqual(NO_TEXT);
        expect(countRenderedSelection(content)).toEqual(NO_TEXT);
        select(outside);
        expect(countRenderedSelection(content)).toEqual(NO_TEXT);

        select(content.children[0]);
        expect(countRenderedSelection(content).words).toBe(2);
        // The user can drag the selection out of the content.
        select(page);
        expect(countRenderedSelection(content).words).toBe(3);
        document.getSelection()?.collapse(content.children[0], 0);
        expect(countRenderedSelection(content)).toEqual(NO_TEXT);
    });

    it("adds up the ranges that Firefox can select", () => {
        page.innerHTML = "<p>one two</p><p>three</p><p>four</p>";
        const ranges = [ page.children[0], page.children[2] ].map((element) => {
            const range = document.createRange();
            range.selectNodeContents(element);
            return range;
        });
        select(page.children[0]);
        const selection = document.getSelection() as Selection;
        vi.spyOn(selection, "rangeCount", "get").mockReturnValue(2);
        vi.spyOn(selection, "getRangeAt").mockImplementation((index) => ranges[index]);
        expect(countRenderedSelection(page).words).toBe(3);
    });

    it("counts the code of code blocks in the selection, also while their editors load", () => {
        page.innerHTML = "<p>one</p><pre><code>two three\nfour</code></pre>";
        prepareEmbedBoxes(page, { seenNoteIds: new Set() });
        // A box without a source, which only the HTML of a note can contain, is empty.
        page.insertAdjacentHTML("beforeend", codeBlock(""));
        const box = page.querySelector(".extended-code-block") as HTMLElement;
        select(page);
        expect(countRenderedSelection(page).words).toBe(4);

        // The editor is in the page before it returns the part of its code that is selected.
        box.innerHTML = inWrapper(CODE_EDITOR);
        expect(countRenderedSelection(page).words).toBe(4);
        const editor = box.querySelector(".cm-editor") as Element;
        setCopiedCode(editor, () => ({ text: "three\nfour", language: "" }));
        expect(countRenderedSelection(page).words).toBe(3);
    });

    it("counts what is selected in a code block of the note, and in no other embed", () => {
        page.innerHTML = codeBlock(CODE_EDITOR) + codeBlock("<p>not mounted</p>")
            + `<section class="include-note">`
            + `${inWrapper(`<p>text</p>${codeBlock(CODE_EDITOR)}`)}</section>`;
        for (const dom of page.querySelectorAll<HTMLElement>(".cm-editor")) {
            const editor = { dom, getSelectedText: () => "two words" } as VanillaCodeMirror;
            registerEmbedCodeEditor(editor);
        }

        const counts = [ ...page.querySelectorAll(".cm-line, p") ].map((element) => {
            select(element);
            return countRenderedSelection(page).words;
        });
        expect(counts).toEqual([ 2, 0, 0, 0 ]);
        // A selection that starts in an embed and ends after it is one of the note.
        page.append("after it");
        document.getSelection()?.setBaseAndExtent(
            page.querySelectorAll("p")[1], 0, page.lastChild as Text, 5);
        expect(countRenderedSelection(page).words).toBe(1);
    });
});

describe("countEditorSelection", () => {
    it("asks the editor for its selection only while the page has it there", () => {
        const statistics = { words: 5, characters: 20, charactersWithoutSpaces: 16 };
        const countText = vi.fn(() => statistics);
        page.innerHTML = `<p>outside</p><div><p>text</p>${codeBlock(CODE_EDITOR)}</div>`;
        const [ outside, root ] = page.children;
        expect(countEditorSelection(undefined, countText)).toEqual(NO_TEXT);
        select(outside);
        expect(countEditorSelection(root, countText)).toEqual(NO_TEXT);

        // The editor selects a code block whole while the user selects text in it.
        const dom = root.querySelector(".cm-editor") as HTMLElement;
        registerEmbedCodeEditor({ dom, getSelectedText: () => "code" } as VanillaCodeMirror);
        select(root.querySelector(".cm-line") as Element);
        expect(countEditorSelection(root, countText).words).toBe(1);
        expect(countText).not.toHaveBeenCalled();
        select(root.children[0]);
        expect(countEditorSelection(root, countText)).toBe(statistics);
    });
});

function select(element: Element) {
    document.getSelection()?.selectAllChildren(element);
}
