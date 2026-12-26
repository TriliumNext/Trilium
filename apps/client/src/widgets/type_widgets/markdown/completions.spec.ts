import type { CompletionContext } from "@codemirror/autocomplete";
import { markdown } from "@codemirror/lang-markdown";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import VanillaCodeMirror from "@triliumnext/codemirror";
import type { MimeType, TaskStateDef } from "@triliumnext/commons";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type FNote from "../../../entities/fnote";
import mime_types from "../../../services/mime_types.js";
import {
    buildCodeFenceOptions, buildMarkdownCommands, buildTaskItemInsert, codeFenceCompletionSource,
    isClosingFence, linkToNote, markdownCompletionAt, parseCodeFencePrefix
} from "./completions";
import { type OwnLinkTargetReader, registerOwnLinkTargets } from "./editor_utils";

const editorUtils = vi.hoisted(() => ({
    uploadImageAndInsert: vi.fn(),
    insertDateTime: vi.fn(),
    showEditLinkDialog: vi.fn(),
    showIncludeNoteDialog: vi.fn()
}));
vi.mock("./editor_utils", async (importOriginal) => ({
    ...await importOriginal<typeof import("./editor_utils")>(),
    ...editorUtils
}));

// The catalogue is not loaded in specs, and the sample diagrams translate their names as they load.
vi.mock("../../../services/i18n", async (importOriginal) => ({
    ...await importOriginal<typeof import("../../../services/i18n")>(),
    t: (key: string) => key
}));

describe("buildTaskItemInsert", () => {
    it("prepends a bullet when not already in a list item", () => {
        expect(buildTaskItemInsert(" ", false)).toBe("- [ ] ");
        expect(buildTaskItemInsert("x", false)).toBe("- [x] ");
        expect(buildTaskItemInsert("/", false)).toBe("- [/] ");
    });

    it("reuses an existing '- ' bullet to avoid a doubled marker", () => {
        expect(buildTaskItemInsert(" ", true)).toBe("[ ] ");
        expect(buildTaskItemInsert("x", true)).toBe("[x] ");
        expect(buildTaskItemInsert("/", true)).toBe("[/] ");
    });
});

describe("parseCodeFencePrefix", () => {
    it("matches a bare fence opener", () => {
        expect(parseCodeFencePrefix("```")).toEqual({ langStart: 3, typed: "" });
    });

    it("captures the partial language token after the backticks", () => {
        expect(parseCodeFencePrefix("```js")).toEqual({ langStart: 3, typed: "js" });
        expect(parseCodeFencePrefix("```c++")).toEqual({ langStart: 3, typed: "c++" });
    });

    it("accounts for leading indentation in langStart", () => {
        expect(parseCodeFencePrefix("    ```py")).toEqual({ langStart: 7, typed: "py" });
    });

    it("handles fences longer than three backticks", () => {
        expect(parseCodeFencePrefix("`````")).toEqual({ langStart: 5, typed: "" });
    });

    it("rejects non-fence text", () => {
        expect(parseCodeFencePrefix("``")).toBeNull();           // too few backticks
        expect(parseCodeFencePrefix("text ```js")).toBeNull();   // not at line start
        expect(parseCodeFencePrefix("```js ")).toBeNull();       // language already finished (trailing space)
    });
});

describe("isClosingFence", () => {
    function lineStart(doc: string, lineNumber: number): number {
        const state = EditorState.create({ doc, extensions: [ markdown() ] });
        ensureSyntaxTree(state, doc.length);
        return state.doc.line(lineNumber).from;
    }

    function check(doc: string, lineNumber: number): boolean {
        const state = EditorState.create({ doc, extensions: [ markdown() ] });
        ensureSyntaxTree(state, doc.length);
        return isClosingFence(state, state.doc.line(lineNumber).from);
    }

    it("treats the first fence line of a block as an opener", () => {
        expect(check("```js\ncode\n```", 1)).toBe(false);
    });

    it("treats the terminating fence line as a closer", () => {
        expect(check("```js\ncode\n```", 3)).toBe(true);
    });

    it("treats a new fence after a closed block as an opener", () => {
        // The second block's opener must still offer completions.
        expect(check("```js\ncode\n```\n\n```py\nmore\n```", 5)).toBe(false);
    });

    it("does not flag a plain line as a closing fence", () => {
        expect(check("just a paragraph", 1)).toBe(false);
        // Referencing lineStart keeps the helper used and documents the offset math.
        expect(lineStart("```js\ncode\n```", 3)).toBe(11);
    });
});

describe("buildCodeFenceOptions", () => {
    afterEach(() => vi.restoreAllMocks());

    const mime = (over: Partial<MimeType>): MimeType => ({
        title: "T", mime: "text/x", enabled: true, mdLanguageCode: "x", ...over
    } as MimeType);

    it("emits one option per enabled language, skipping disabled, code-less and duplicate entries", () => {
        vi.spyOn(mime_types, "getMimeTypes").mockReturnValue([
            mime({ mdLanguageCode: "js", title: "JavaScript" }),
            mime({ mdLanguageCode: "py", title: "Python", enabled: false }),  // disabled → skipped
            mime({ mdLanguageCode: undefined, title: "No code" }),            // no language code → skipped
            mime({ mdLanguageCode: "js", title: "JS again" })                 // duplicate code → skipped
        ]);

        expect(buildCodeFenceOptions()).toEqual([{ label: "js", detail: "JavaScript" }]);
    });
});

describe("codeFenceCompletionSource", () => {
    afterEach(() => vi.restoreAllMocks());

    function context(doc: string, pos: number): CompletionContext {
        const state = EditorState.create({ doc, extensions: [ markdown() ] });
        ensureSyntaxTree(state, doc.length);
        return { state, pos } as CompletionContext;
    }

    function withLanguages(...codes: string[]) {
        vi.spyOn(mime_types, "getMimeTypes").mockReturnValue(
            codes.map((code) => ({ title: code, mime: `text/${code}`, enabled: true, mdLanguageCode: code }) as MimeType)
        );
    }

    it("offers the enabled languages right after a fence opener, anchored at the language token", () => {
        withLanguages("js", "py");
        const result = codeFenceCompletionSource(context("```", 3));
        expect(result?.from).toBe(3); // line.from (0) + langStart (3)
        expect(result?.options.map((o) => o.label)).toEqual([ "js", "py" ]);
    });

    it("returns null when the line is not a fence opener", () => {
        withLanguages("js");
        expect(codeFenceCompletionSource(context("plain text", 5))).toBeNull();
    });

    it("returns null on a closing fence, so only openers get language completions", () => {
        withLanguages("js");
        // Cursor on the terminating ``` of `\`\`\`js\ncode\n\`\`\`` — line 3 starts at offset 11.
        expect(codeFenceCompletionSource(context("```js\ncode\n```", 14))).toBeNull();
    });

    it("returns null on a valid opener when no languages are enabled", () => {
        withLanguages(); // none enabled → no options
        expect(codeFenceCompletionSource(context("```", 3))).toBeNull();
    });
});

describe("markdownCompletionAt", () => {
    /** What is found with the caret at `pos`, or at the end. */
    function at(doc: string, pos = doc.length) {
        const state = EditorState.create({ doc, extensions: [ markdown() ], selection: { anchor: pos } });
        ensureSyntaxTree(state, doc.length);
        const line = state.doc.lineAt(pos);
        return markdownCompletionAt(line.text.slice(0, pos - line.from), false, state);
    }

    it("finds a command at the start of a line or after whitespace, from its slash, by what follows it", () => {
        expect(at("/")).toEqual({ kind: "command", from: 0, query: "" });
        expect(at("some text /todo:in-progress")).toEqual({ kind: "command", from: 10, query: "todo:in-progress" });
        expect(at("first\n  /ta")).toEqual({ kind: "command", from: 2, query: "ta" });
    });

    it("finds a note at the start of a line or after whitespace, from its @, by what follows it", () => {
        expect(at("@")).toEqual({ kind: "note", from: 0, query: "" });
        expect(at("see @Alp")).toEqual({ kind: "note", from: 4, query: "Alp" });
        // A title holds spaces, as the text editor's `@` allows, from the last `@` on.
        expect(at("see @My meeting notes")).toEqual({ kind: "note", from: 4, query: "My meeting notes" });
        expect(at("@a and @b c")).toEqual({ kind: "note", from: 7, query: "b c" });
        // An address is no mention.
        expect(at("mail me@example.com")).toBeNull();
    });

    it("finds a note after [[, as a Wikilink is typed, until its brackets close", () => {
        expect(at("see [[")).toEqual({ kind: "note", from: 4, query: "" });
        expect(at("see [[My meeting no")).toEqual({ kind: "note", from: 4, query: "My meeting no" });
        expect(at("word[[Al")).toEqual({ kind: "note", from: 4, query: "Al" });
        expect(at("see [[Al]] then")).toBeNull();
        expect(at("see [Al")).toBeNull();
        // The marker nearest the caret wins.
        expect(at("[[My @Al")).toEqual({ kind: "note", from: 5, query: "Al" });
        expect(at("@My [[Al")).toEqual({ kind: "note", from: 4, query: "Al" });
        expect(at("`[[Al` b", 5)).toBeNull();
        // A `/` inside an open link is part of the title; after an `@` it opens the commands, as in a text note.
        expect(at("[[my /link")).toEqual({ kind: "note", from: 0, query: "my /link" });
        expect(at("@one /table")).toEqual({ kind: "command", from: 5, query: "table" });
        expect(at("text `a @` b", 9)).toBeNull();
    });

    it("finds none inside a word, past a space, or in code", () => {
        expect(at("and/or")).toBeNull();
        expect(at("/table ")).toBeNull();
        expect(at("```js\nconst a = 1 /")).toBeNull();
        expect(at("text `a /` b", 9)).toBeNull();
    });
});

describe("linkToNote", () => {
    /**
     * Links the note at `notePath` in place of `doc` from `from` to `to`, with the targets of the
     * document that `reader` lists, and returns the text and the caret.
     */
    function link(
        notePath: string, doc: string, from: number, to: number, reader?: OwnLinkTargetReader
    ) {
        const editor = new VanillaCodeMirror({ parent: document.createElement("div") });
        editor.dispatch({ changes: { from: 0, insert: doc } });
        if (reader) {
            registerOwnLinkTargets(editor, reader);
        }
        linkToNote(notePath)(editor, from, to);
        const result = [ editor.state.doc.toString(), editor.state.selection.main.head ];
        editor.destroy();
        return result;
    }

    it("links the note with its heading or anchor, and takes the rest of a Wikilink only while one is typed", () => {
        expect(link("root/abc", "see @Al x", 4, 7)).toEqual([ "see [[abc]] x", 11 ]);
        expect(link("root/abc", "see [[Al]] x", 4, 8)).toEqual([ "see [[abc]] x", 11 ]);
        // A link to a heading replaces the link and the text typed after it, and leaves a later `]]`.
        expect(link("root/abc?block=h1", "see [[abc]]In x]]", 4, 13))
            .toEqual([ "see [[abc?block=h1]] x]]", 20 ]);
    });

    it("leaves the typed text when the pick of a heading of the note was declined", () => {
        const takePendingMarker = vi.fn(() => null);
        const reader: OwnLinkTargetReader = {
            read: () => ({ headings: [], anchors: [], getRange: () => null }),
            takePendingMarker
        };

        expect(link("root/abc?block=h1", "see @In x", 4, 7, reader)[0]).toBe("see @In x");
        expect(takePendingMarker).toHaveBeenCalledOnce();
    });
});

describe("buildMarkdownCommands", () => {
    let editor: VanillaCodeMirror;

    beforeEach(() => {
        vi.clearAllMocks();
        const parent = document.createElement("div");
        document.body.append(parent);
        editor = new VanillaCodeMirror({ parent });
    });

    afterEach(() => editor.destroy());

    let currentNote: FNote | null = { noteId: "first" } as FNote;
    let editedNote: FNote | null = null;

    const todo = (name: string, markdownSymbol: string): TaskStateDef => ({ name, title: name, markdownSymbol, isCompleted: false, icon: `bx bx-${name}` });

    function commands(taskStates: TaskStateDef[] = []) {
        return buildMarkdownCommands({
            editorView: editor,
            getOwnerNote: () => currentNote,
            getEditedNote: () => editedNote,
            taskStates
        });
    }

    /**
     * Puts `doc` in the editor, followed by `after`, and runs the command `id` on the command
     * typed at the end of `doc`.
     */
    function run(id: string, doc: string, taskStates: TaskStateDef[] = [], after = "") {
        editor.dispatch({
            changes: { from: 0, to: editor.state.doc.length, insert: doc + after },
            selection: { anchor: doc.length }
        });
        const entry = commands(taskStates).find((candidate) => candidate.id === id);
        if (!entry) throw new Error(`no command ${id}`);
        entry.apply(editor, doc.lastIndexOf("/"), doc.length);
        return editor.state.doc.toString();
    }

    it("titles and draws each command as the text editor does, found by what is typed after the slash too", () => {
        const entries = commands([ todo("done", "x"), todo("half", "/") ]);
        const byId = (id: string) => entries.find((entry) => entry.id === id);

        expect(byId("table")).toMatchObject({ title: "markdown_slash_commands.titles.table", aliases: [ "table", "grid" ] });
        expect(byId("table")?.iconSvg).toContain("<svg");
        expect(byId("tip")?.iconSvg).toContain("<svg");
        expect(byId("todo:done")).toMatchObject({ aliases: expect.arrayContaining([ "todo:done", "done" ]), icon: "bx bx-done" });
        // The marker of a custom state is no standard Markdown, as its description tells.
        expect(byId("todo:done")?.description).toBe("markdown_slash_commands.todo");
        expect(byId("todo:half")?.description).toBe("markdown_slash_commands.todo_nonstandard");
        // One run of commands, with no dividers, as the text editor lists them.
        expect(entries.some((entry) => entry.startsGroup)).toBe(false);
    });

    it("replaces the typed command with what it inserts", () => {
        expect(run("todo:done", "- /todo", [ todo("done", "x") ])).toBe("- [x] ");
        expect(run("todo:done", "/todo", [ todo("done", "x") ])).toBe("- [x] ");
        expect(run("tip", "/tip")).toBe("> [!TIP]\n> ");
    });

    it("numbers a footnote past the highest one, and selects what to type over", () => {
        expect(run("footnote", "a[^2] b /foot")).toBe("a[^2] b [^3]\n\n[^3]: ");
        expect(editor.state.selection.main.head).toBe(editor.state.doc.length);

        run("table", "/table");
        const { from, to } = editor.state.selection.main;
        expect(editor.state.sliceDoc(from, to)).toBe("markdown_slash_commands.placeholders.table_column");
    });

    it("inserts a block as Markdown reads it, with the part to type over selected", () => {
        const placeholders = "markdown_slash_commands.placeholders";
        const selected = () => {
            const { from, to } = editor.state.selection.main;
            return editor.state.sliceDoc(from, to);
        };

        const formula = `\\text{${placeholders}.math}`;
        expect(run("math", "See\n/math")).toBe(`See\n$$\n${formula}\n$$`);
        expect(selected()).toBe(formula);

        const diagram = "graph TD\n    A --> B";
        expect(run("mermaid", "/mermaid")).toBe(`\`\`\`mermaid\n${diagram}\n\`\`\``);
        expect(selected()).toBe(diagram);

        expect(run("collapsible", "/fold")).toBe([
            "<details class=\"trilium-collapsible\">",
            `<summary>${placeholders}.collapsible_summary</summary>`,
            "",
            `${placeholders}.collapsible_details`,
            "",
            "</details>"
        ].join("\n"));
        expect(selected()).toBe(`${placeholders}.collapsible_summary`);

        // The blank line keeps the text after it out of the HTML block.
        expect(run("page-break", "/page", [], "Next"))
            .toBe("<div class=\"page-break\"></div>\n\nNext");
        expect(editor.state.sliceDoc(editor.state.selection.main.head)).toBe("Next");
    });

    it("fills a diagram block with the sample chosen by its type", () => {
        const samples = commands().filter((entry) => entry.id.startsWith("mermaid:"));
        expect(samples.length).toBeGreaterThan(1);

        const sources = samples.map((entry) => {
            const block = /^```mermaid\n([^]+\S)\n```$/.exec(run(entry.id, `/${entry.id}`));
            const { head } = editor.state.selection.main;
            expect(editor.state.sliceDoc(0, head), entry.id).toBe("```mermaid\n");
            return block?.[1];
        });
        expect(sources).not.toContain(undefined);
        expect(new Set(sources).size).toBe(samples.length);
    });

    it("inserts two tabs on a line of their own and selects the first title", () => {
        const tabs = [
            "=== \"markdown_slash_commands.placeholders.tab_title\"",
            "",
            "    markdown_slash_commands.placeholders.tab_content",
            "",
            "=== \"markdown_slash_commands.placeholders.tab_title\"",
            "",
            "    markdown_slash_commands.placeholders.tab_content"
        ].join("\n");
        expect(commands().find((entry) => entry.id === "tabs")).toMatchObject({
            title: "markdown_slash_commands.titles.tabs",
            aliases: expect.arrayContaining([ "tabs", "tabbed", "variants" ])
        });

        expect(run("tabs", "/tabs")).toBe(tabs);
        const { from, to } = editor.state.selection.main;
        expect([ from, to ]).toEqual([ 5, 5 + "markdown_slash_commands.placeholders.tab_title".length ]);

        expect(run("tabs", "Intro /tabs")).toBe(`Intro\n\n${tabs}`);
    });

    it("inserts an aside on lines of its own, a blank line from the text after it", () => {
        const text = "markdown_slash_commands.placeholders.aside";
        const aside = `<aside>\n\n${text}\n\n</aside>`;
        expect(commands().find((entry) => entry.id === "aside")).toMatchObject({
            title: "markdown_slash_commands.titles.aside",
            aliases: expect.arrayContaining([ "aside", "sidebar", "side note" ])
        });

        const textsAfter = [ "", "\nNext", "\n\nNext", "\n\n\nNext", " more" ];
        expect(textsAfter.map((after) => run("aside", "/aside", [], after))).toEqual([
            aside, `${aside}\n\nNext`, `${aside}\n\nNext`, `${aside}\n\n\nNext`, `${aside}\n\n more`
        ]);

        expect(run("aside", "Intro /aside")).toBe(`Intro\n\n${aside}`);
        const { from, to } = editor.state.selection.main;
        expect(editor.state.sliceDoc(from, to)).toBe(text);
    });

    it("uploads an image picked to the note shown once the file arrives", () => {
        let picker: HTMLInputElement | undefined;
        const click = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(function (this: HTMLInputElement) { picker = this; });
        currentNote = { noteId: "first" } as FNote;

        expect(run("image", "/image")).toBe("");
        expect(picker?.accept).toBe("image/*");

        currentNote = { noteId: "second" } as FNote;
        const file = new File([ "x" ], "a.png", { type: "image/png" });
        if (!picker) throw new Error("no file picker opened");
        Object.defineProperty(picker, "files", { value: [ file ] });
        picker.dispatchEvent(new Event("change"));
        expect(editorUtils.uploadImageAndInsert)
            .toHaveBeenCalledExactlyOnceWith(editor, currentNote, file);

        // Without an owner note, nothing uploads.
        currentNote = null;
        picker.dispatchEvent(new Event("change"));
        expect(editorUtils.uploadImageAndInsert).toHaveBeenCalledOnce();
        click.mockRestore();
    });

    it("removes the typed command, then runs a dialog or an insertion on the editor", () => {
        expect(run("date", "On /date")).toBe("On ");
        expect(run("link", "See /link")).toBe("See ");
        expect(run("include", "/include")).toBe("");
        const { insertDateTime, showEditLinkDialog, showIncludeNoteDialog } = editorUtils;
        for (const action of [ insertDateTime, showIncludeNoteDialog ]) {
            expect(action).toHaveBeenCalledExactlyOnceWith(editor);
        }
        expect(showEditLinkDialog).toHaveBeenCalledExactlyOnceWith(editor, undefined);

        // The dialog lists the headings of the note being edited.
        editedNote = { noteId: "edited", getBestNotePathString: () => "root/edited" } as FNote;
        run("link", "/link");
        expect(showEditLinkDialog)
            .toHaveBeenLastCalledWith(editor, { noteId: "edited", notePath: "root/edited" });
        editedNote = null;
    });
});
