/** The date/time command of the text editor, with the code editor that shows a code block. */
import { EditorView } from "@codemirror/view";
import { ClassicEditor, type ContentEmbedHost } from "@triliumnext/ckeditor5";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import options from "../../../services/options";
import { InlineSourceSaves } from "./attachment_saves";
import { insertTextIntoContentEmbed } from "./content_embed_tools";
import EmbedHistories from "./embed_history";
import { enterEmbed, loadInlineEmbed } from "./utils";

const CODE_BLOCK = `<pre><code class="language-text-x-python">print(1)</code></pre>`;

describe("inserting the date and time in a code block", () => {
    let editor: ClassicEditor;
    let saves: InlineSourceSaves;

    beforeEach(async () => {
        // `CodeEditor` reads the theme as a string.
        options.set("codeBlockTheme", "");
        saves = new InlineSourceSaves(() => {});
        const histories = new EmbedHistories(() => editor);
        const contentEmbed: Partial<ContentEmbedHost> = {
            inlineLanguages: [ "mermaid" ],
            loadInline: (source, wrapper, boxSize, loadOptions) => void loadInlineEmbed(
                source, $(wrapper), boxSize, { ...loadOptions, saves, histories }),
            enter: enterEmbed,
            insertText: insertTextIntoContentEmbed
        };
        editor = await ClassicEditor.create(document.createElement("div"), {
            licenseKey: "GPL",
            // Loads the emoji from a server.
            removePlugins: [ "EmojiPicker", "TriliumEmojiMention" ],
            // `HeadingLevelOne` registers the first level, as in `buildConfig()`.
            heading: { options: [ { model: "paragraph", title: "", class: "" } ] },
            contentEmbed,
            formatDateTime: () => "10:30"
        });
        document.body.append(getRoot());
        await act(async () => editor.setData(`<p>a</p>${CODE_BLOCK}<p>b</p>`));
    });

    afterEach(async () => {
        const root = getRoot();
        await act(async () => { await editor.destroy(); });
        root.remove();
    });

    it("inserts at the caret in the code, and keeps the block and its language", async () => {
        const view = await findCodeEditor();
        view.focus();
        view.dispatch({ selection: { anchor: "print(".length } });

        act(() => { editor.execute("insertDateTimeToText"); });
        expect(getSavedNote()).toBe(`<p>a</p>${CODE_BLOCK.replace("1", "10:301")}<p>b</p>`);
        expect(view.state.selection.main.toJSON()).toEqual({ anchor: 11, head: 11 });
        expect(document.activeElement).toBe(view.contentDOM);

        act(() => { editor.execute("undo"); });
        expect(view.state.doc.toString()).toBe("print(1)");
        expect(getSavedNote()).toBe(`<p>a</p>${CODE_BLOCK}<p>b</p>`);
    });

    it("replaces the selected code", async () => {
        const view = await findCodeEditor();
        view.focus();
        view.dispatch({ selection: { anchor: "print(".length, head: "print(1".length } });

        act(() => { editor.execute("insertDateTimeToText"); });
        expect(getSavedNote()).toBe(`<p>a</p>${CODE_BLOCK.replace("1", "10:30")}<p>b</p>`);
        expect(view.state.selection.main.toJSON()).toEqual({ anchor: 11, head: 11 });
    });

    it("inserts in the last block after the arrow keys left it and came back", async () => {
        await act(async () => editor.setData(CODE_BLOCK));
        const view = await findCodeEditor();
        view.focus();
        view.dispatch({ selection: { anchor: view.state.doc.length } });

        press(view.contentDOM, "ArrowRight");
        expect(document.activeElement).toBe(getRoot());
        press(getRoot(), "ArrowLeft");
        expect(document.activeElement).toBe(view.contentDOM);

        act(() => { editor.execute("insertDateTimeToText"); });
        expect(getSavedNote()).toBe(CODE_BLOCK.replace("print(1)", "print(1)10:30"));
    });

    function press(target: HTMLElement, key: string) {
        act(() => {
            target.dispatchEvent(
                new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
        });
    }

    /** The code editor of the block, once it can be edited. */
    function findCodeEditor() {
        return vi.waitFor(() => {
            const element = getRoot().querySelector<HTMLElement>(".cm-editor");
            const view = element && EditorView.findFromDOM(element);
            if (!view || view.state.readOnly) throw new Error("Expected an editable code editor.");
            return view;
        }, { timeout: 5000 });
    }

    /** The note once the code that waits to be saved is in it. */
    function getSavedNote() {
        saves.flush();
        return editor.getData();
    }

    function getRoot() {
        const root = editor.editing.view.getDomRoot();
        if (!root) throw new Error("Expected the editing root.");
        return root;
    }
});
