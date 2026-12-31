import {
    Alignment,
    BlockQuote,
    Bookmark,
    BookmarkUI,
    type ClassicEditor,
    type Editor,
    Essentials,
    _getModelData as getModelData,
    Heading,
    HorizontalLine,
    Image,
    ImageUpload,
    keyCodes,
    List,
    MentionEditing,
    Paragraph,
    _setModelData as setModelData,
    Table
} from "ckeditor5";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createTestEditor } from "../../../test/editor-kit.js";
import { COMMAND_NAME as CHILD_NOTE_COMMAND } from "../child_note.js";
import { COMMAND_NAME as CONTENT_EMBED_COMMAND } from "../content_embed/content_embed.js";
import { INSERT_ICON_COMMAND } from "../inline_icon/inline_icon_editing.js";
import InlineIconUI from "../inline_icon/inline_icon_ui.js";
import InsertDateTimePlugin, { COMMAND_NAME as INSERT_DATE_TIME_COMMAND, DATE_TIME_PRESETS } from "../insert_date_time.js";
import { COMMAND_NAME as INTERNAL_LINK_COMMAND } from "../internallink.js";
import { COMMAND_NAME as MARKDOWN_IMPORT_COMMAND } from "../markdownimport.js";
import MathUI from "../math/math_ui.js";
import { INSERT_INLINE_EMBED_COMMAND } from "../content_embed/inline_source.js";
import { BUTTON_ICON_SIZE, createLayoutFigure } from "../multicolumn/multicolumn_ui.js";
import TriliumSnippets from "../snippets/snippets.js";
import type { SnippetDefinition } from "../snippets/snippetsconfig.js";
import { COMMAND_NAME as INSERT_MEDIA_COMMAND } from "../insert_media.js";
import TriliumSlashCommands, {
    buildDefaultSlashCommands,
    buildTriliumSlashCommands,
    isSlashCommandEnabled,
    matchSlashCommands,
    type SlashCommandConfig,
    type SlashCommandDefinition
} from "./slash_commands.js";
import TriliumMentionUI from "./trilium_mention_ui.js";
import type { MentionHostedFeed, MentionHostedList } from "./types.js";

/** Longer than the mention UI's 100 ms feed debounce. */
const AFTER_DEBOUNCE = 160;

/** The query the stub list last showed the palette for, or `null` while it is hidden. */
let shownQuery: string | null = null;

/**
 * A host's list for `slashCommand.list`, as the client's behaves for these tests: it lists the
 * palette's entries for the query as it is shown, and takes the first on Enter.
 */
function createStubList(editor: Editor): MentionHostedList {
    let commit: ((item: { id: string; definition: SlashCommandDefinition }) => void) | null = null;
    let entries: SlashCommandDefinition[] = [];

    return {
        show(state) {
            shownQuery = state.query;
            commit = state.commit;
            entries = editor.plugins.get(TriliumSlashCommands).search(state.query);
        },
        hide() {
            shownQuery = null;
            commit = null;
            entries = [];
        },
        handleKeyDown(event) {
            const [ first ] = entries;
            if (event.key !== "Enter" || !commit || !first) {
                return false;
            }
            commit({ id: first.id, definition: first });
            return true;
        },
        element: null
    };
}

const HEADING_OPTIONS = [
    { model: "paragraph", title: "Paragraph" },
    { model: "heading2", view: "h2", title: "Heading 2" },
    { model: "heading3", view: "h3", title: "Heading 3" }
];

describe("matchSlashCommands", () => {
    const definitions: SlashCommandDefinition[] = [
        { id: "table", title: "Table", icon: "", aliases: [ "grid" ] },
        { id: "codeBlock", title: "Code block", icon: "", aliases: [ "snippet" ] },
        { id: "toc", title: "Table of contents", icon: "", aliases: [ "outline" ] },
        { id: "quote", title: "Block quote", icon: "" }
    ];

    it("returns the whole catalog, in order, for an empty query", () => {
        expect(matchSlashCommands(definitions, "").map((d) => d.id)).toEqual([ "table", "codeBlock", "toc", "quote" ]);
        expect(matchSlashCommands(definitions, "   ").map((d) => d.id)).toEqual([ "table", "codeBlock", "toc", "quote" ]);
    });

    it("ranks title prefixes above alias prefixes, and both above substring matches", () => {
        // "Table"/"Table of contents" start with it; "Block quote" only contains it.
        expect(matchSlashCommands(definitions, "table").map((d) => d.id)).toEqual([ "table", "toc" ]);

        // `grid` is an alias of Table; `Code block` merely contains "d".
        expect(matchSlashCommands(definitions, "gri").map((d) => d.id)).toEqual([ "table" ]);

        // Title prefix (Code block) beats alias substring (outline).
        expect(matchSlashCommands(definitions, "co").map((d) => d.id)).toEqual([ "codeBlock", "toc" ]);

        // Last resort: only an alias contains it, and not at its start ("outline").
        expect(matchSlashCommands(definitions, "line").map((d) => d.id)).toEqual([ "toc" ]);
    });

    it("ranks an exact title or alias match above every prefix match", () => {
        const entries: SlashCommandDefinition[] = [
            { id: "layout", title: "2 columns layout", icon: "" },
            { id: "heading", title: "Heading 2", icon: "", aliases: [ "2" ] },
            { id: "code", title: "Code", icon: "" },
            { id: "codeBlock", title: "Code block", icon: "" }
        ];

        expect(matchSlashCommands(entries, "2").map((d) => d.id)).toEqual([ "heading", "layout" ]);
        expect(matchSlashCommands(entries.slice().reverse(), "code").map((d) => d.id)).toEqual([ "code", "codeBlock" ]);
    });

    it("matches case-insensitively and ignores surrounding whitespace", () => {
        expect(matchSlashCommands(definitions, "  BLOCK ").map((d) => d.id)).toEqual([ "quote", "codeBlock" ]);
    });

    it("returns nothing when there is no match", () => {
        expect(matchSlashCommands(definitions, "zzz")).toEqual([]);
    });
});

describe("TriliumSlashCommands", () => {
    let editor: ClassicEditor;

    async function createEditor(slashCommand: SlashCommandConfig = {}) {
        editor = await createTestEditor(
            [ Essentials, Paragraph, Heading, BlockQuote, MentionEditing, TriliumMentionUI, TriliumSlashCommands ],
            { heading: { options: HEADING_OPTIONS }, slashCommand: { list: createStubList, ...slashCommand } }
        );
        setModelData(editor.model, "<paragraph>[]</paragraph>");
    }

    /** The `/` feed the plugin registered, as the mention UI sees it. */
    function slashFeed(): MentionHostedFeed | undefined {
        return editor.config.get("mention.hostedFeeds")?.find((candidate) => candidate.marker === "/");
    }

    /** The ids of the palette's entries for `query`, as its list shows them. */
    function paletteIds(query: string) {
        return editor.plugins.get(TriliumSlashCommands).search(query).map((definition) => definition.id);
    }

    function paletteTitles(query: string) {
        return editor.plugins.get(TriliumSlashCommands).search(query).map((definition) => definition.title);
    }

    function type(text: string) {
        editor.model.change((writer) => {
            editor.model.insertContent(writer.createText(text), editor.model.document.selection.getFirstPosition());
        });
    }

    function pressEnter() {
        editor.editing.view.document.fire("keydown", {
            keyCode: keyCodes.enter,
            domEvent: new KeyboardEvent("keydown", { key: "Enter" }),
            preventDefault: () => {},
            stopPropagation: () => {},
            domTarget: editor.editing.view.getDomRoot()
        });
    }

    async function settle() {
        await new Promise((resolve) => setTimeout(resolve, AFTER_DEBOUNCE));
    }

    beforeEach(async () => {
        shownQuery = null;
        await createEditor();
    });

    it("registers itself and a `/` feed that opens on the bare marker, in the host's list", async () => {
        expect(TriliumSlashCommands.pluginName).toBe("TriliumSlashCommands");
        expect(editor.plugins.get(TriliumSlashCommands)).toBeInstanceOf(TriliumSlashCommands);
        expect(slashFeed()?.minimumCharacters).toBe(0);
        expect(slashFeed()?.list).toBe(createStubList);

        type("/quo");
        await settle();
        expect(shownQuery).toBe("quo");
    });

    it("registers no feed for a host that gives it no list", async () => {
        editor = await createTestEditor([ Essentials, Paragraph, BlockQuote, MentionEditing, TriliumMentionUI, TriliumSlashCommands ]);
        expect(slashFeed()).toBeUndefined();
        // The catalog is still there to be searched.
        expect(paletteIds("")).not.toEqual([]);
    });

    describe("catalog", () => {
        it("derives heading entries from heading.options, so the palette matches the configured levels", () => {
            const defaults = buildDefaultSlashCommands(editor).map((definition) => definition.id);

            // Trilium reserves heading1 for the note title, so it is absent from the options.
            expect(defaults.slice(0, 3)).toEqual([ "paragraph", "heading2", "heading3" ]);
            expect(defaults).not.toContain("heading1");
        });

        it("offers the heading for a bare level number, ahead of the layout with that many columns", () => {
            const entries = [ ...buildDefaultSlashCommands(editor), ...buildTriliumSlashCommands(editor) ];

            for (const level of [ "2", "3" ]) {
                const ids = matchSlashCommands(entries, level).map((definition) => definition.id);
                expect(ids[0]).toBe(`heading${level}`);
                expect(ids).toContain(`multicolumn-layout-${level}`);
            }
        });

        // The configured titles are English message ids, and CKEditor's own catalogs translate them
        // — its heading dropdown does the same. Without this the palette showed English titles
        // beside descriptions that were translated, since those went through `t()` already.
        it("translates the heading titles rather than using the configured English verbatim", async () => {
            editor = await createTestEditor(
                [ Essentials, Paragraph, Heading, BlockQuote, MentionEditing, TriliumMentionUI, TriliumSlashCommands ],
                {
                    heading: { options: HEADING_OPTIONS },
                    translations: [ {}, { en: { dictionary: { "Paragraph": "Paragraf", "Heading 2": "Titlu 2" } } } ]
                }
            );

            const titles = buildDefaultSlashCommands(editor).slice(0, 3).map((definition) => definition.title);

            expect(titles).toEqual([ "Paragraf", "Titlu 2", "Heading 3" ]);
        });

        it("falls back to a heading-free palette in an editor that configures neither headings nor slash commands", async () => {
            editor = await createTestEditor(
                [ Essentials, Paragraph, BlockQuote, MentionEditing, TriliumMentionUI, TriliumSlashCommands ]
            );
            setModelData(editor.model, "<paragraph>[]</paragraph>");

            // No `heading.options` to derive from, so the palette carries no headings at all...
            expect(buildDefaultSlashCommands(editor).map((definition) => definition.id))
                .toEqual([ "blockQuote", "codeBlock", "insertTable", "horizontalLine", "indent", "outdent", "uploadImage" ]);

            // ...and of the command-backed ones, only the one whose plugin is actually loaded
            // survives the catalog.
            const ids = paletteIds("");
            expect(ids).toContain("blockQuote");
            expect(ids).not.toContain("codeBlock");
            expect(ids.filter((id) => id.startsWith("heading"))).toEqual([]);

            // Trilium's own entries are gated on what they run as well: no alignment, admonition,
            // math or anchor without its plugin.
            expect(ids).toEqual([ "blockQuote" ]);
        });

        it("uses a generic icon for a heading level outside h1-h6", async () => {
            await createEditor();
            editor.config.set("heading.options", [ { model: "headingCustom", title: "Custom heading" } ]);

            const [ custom ] = buildDefaultSlashCommands(editor);
            expect(custom.id).toBe("headingCustom");
            expect(custom.icon).toBeTruthy();
        });

        it("hides entries whose command no plugin registered", async () => {
            const ids = paletteIds("");

            // BlockQuote is loaded in this editor; CodeBlock and Table are not.
            expect(ids).toContain("blockQuote");
            expect(ids).not.toContain("codeBlock");
            expect(ids).not.toContain("insertTable");
        });

        it("drops entries named by removeCommands", async () => {
            await createEditor({ removeCommands: [ "blockQuote", "heading3" ] });
            const ids = paletteIds("");

            expect(ids).not.toContain("blockQuote");
            expect(ids).not.toContain("heading3");
            expect(ids).toContain("heading2");
        });

        it("hides an entry whose command is registered but disabled for the current selection", async () => {
            const blockQuote = editor.commands.get("blockQuote");

            if (!blockQuote) {
                throw new Error("the editor should register the blockQuote command");
            }

            expect(paletteIds("")).toContain("blockQuote");

            // Committing an entry first deletes the `/query`, so an entry whose command would no-op
            // costs the user their input and returns nothing.
            blockQuote.forceDisabled("spec");
            expect(paletteIds("")).not.toContain("blockQuote");

            blockQuote.clearForceDisabled("spec");
            expect(paletteIds("")).toContain("blockQuote");
        });

        it("honours an entry's own isEnabled predicate, which is the only gate an execute-only entry has", () => {
            const isEnabled = vi.fn(() => false);
            const definition: SlashCommandDefinition = { id: "custom", title: "Custom thing", icon: "<svg/>", execute: () => {}, isEnabled };

            expect(isSlashCommandEnabled(editor, definition)).toBe(false);
            expect(isEnabled).toHaveBeenCalledWith(editor);

            isEnabled.mockReturnValue(true);
            expect(isSlashCommandEnabled(editor, definition)).toBe(true);
        });

        it("marks each entry by whether it inserts, wraps or transforms content", () => {
            const entries = [ ...buildDefaultSlashCommands(editor), ...buildTriliumSlashCommands(editor) ];
            const flagged = (flag: "willInsert" | "willWrap" | "willTransform") =>
                entries.filter((definition) => definition[flag]).map((definition) => definition.id);

            expect(flagged("willWrap")).toEqual([
                "heading2", "heading3", "blockQuote", "codeBlock",
                "bulletedList", "numberedList", "todoList",
                "note", "tip", "important", "caution", "warning",
                "collapsible", "tabs", "multicolumn-layout-2", "multicolumn-layout-3",
                "multicolumn-layout-4", "aside"
            ]);
            expect(flagged("willTransform")).toEqual([
                "paragraph", "indent", "outdent",
                "align-left", "align-center", "align-right", "align-justify", "ai-assistant"
            ]);
            expect(flagged("willInsert")).toEqual(expect.arrayContaining([
                "insertTable", "ai-assistant", "collapsible", "tabs", "multicolumn-layout-2"
            ]));
            expect(entries.filter((definition) =>
                !definition.willInsert && !definition.willWrap && !definition.willTransform
            )).toEqual([]);
        });

        it("orders the catalog as CKEditor's own entries, then Trilium's, then the snippets", async () => {
            // The editor loads alignment and bookmarks, which Trilium's entries need to be offered.
            await editor.destroy();
            editor = await createTestEditor(
                [ Essentials, Paragraph, Heading, BlockQuote, Alignment, Bookmark, MentionEditing, TriliumMentionUI, TriliumSlashCommands ],
                { heading: { options: HEADING_OPTIONS }, slashCommand: { list: createStubList } }
            );
            setModelData(editor.model, "<paragraph>[]</paragraph>");
            const ids = paletteIds("");

            // The heading entries lead the defaults; Trilium's own group follows them.
            expect(ids[0]).toBe("paragraph");
            expect(ids.indexOf("blockQuote")).toBeLessThan(ids.indexOf("align-left"));
            expect(ids.indexOf("align-left")).toBeLessThan(ids.indexOf("anchor"));
        });
    });

    describe("image upload", () => {
        /** The palette entry opens a file picker, so the spec drives the `<input>` it creates. */
        function uploadEntry(target: Editor): SlashCommandDefinition {
            const definition = buildDefaultSlashCommands(target).find((candidate) => candidate.id === "uploadImage");

            if (!definition) {
                throw new Error("the palette should carry an `uploadImage` entry");
            }

            return definition;
        }

        it("is offered only where an `uploadImage` command is registered", async () => {
            expect(isSlashCommandEnabled(editor, uploadEntry(editor))).toBe(false);
            expect(paletteIds("")).not.toContain("uploadImage");

            editor = await createTestEditor(
                [ Essentials, Paragraph, Image, ImageUpload, MentionEditing, TriliumMentionUI, TriliumSlashCommands ]
            );
            setModelData(editor.model, "<paragraph>[]</paragraph>");

            expect(isSlashCommandEnabled(editor, uploadEntry(editor))).toBe(true);
            expect(paletteIds("")).toContain("uploadImage");

            // The entries inserted beside a block include those that do not apply to the selection.
            editor.commands.get("uploadImage")?.forceDisabled("spec");
            expect(paletteIds("")).not.toContain("uploadImage");
            expect(editor.plugins.get(TriliumSlashCommands).listAll().map(({ id }) => id))
                .toContain("uploadImage");
        });

        it("uploads only the picked files whose type `image.upload.types` allows", async () => {
            editor = await createTestEditor(
                [ Essentials, Paragraph, Image, ImageUpload, MentionEditing, TriliumMentionUI, TriliumSlashCommands ],
                { image: { upload: { types: [ "png", "svg+xml" ] } } }
            );
            setModelData(editor.model, "<paragraph>[]</paragraph>");

            const execute = vi.spyOn(editor, "execute").mockReturnValue(undefined);
            const click = vi.spyOn(HTMLInputElement.prototype, "click").mockReturnValue(undefined);

            uploadEntry(editor).execute?.(editor);

            expect(click).toHaveBeenCalledOnce();
            const input = click.mock.instances[0] as HTMLInputElement;

            // `accept` narrows the native picker to the configured types, and the `+` in a type
            // like `svg+xml` survives into the filter regexp rather than being read as a quantifier.
            expect(input.accept).toBe("image/png,image/svg+xml");
            expect(input.type).toBe("file");
            expect(input.isConnected).toBe(true);

            const png = new File([ "" ], "a.png", { type: "image/png" });
            const svg = new File([ "<svg/>" ], "b.svg", { type: "image/svg+xml" });
            const text = new File([ "" ], "c.txt", { type: "text/plain" });
            const gif = new File([ "" ], "d.gif", { type: "image/gif" });

            input.files = filesOf(png, svg, text, gif);
            input.dispatchEvent(new Event("change"));

            expect(execute).toHaveBeenCalledWith("uploadImage", { file: [ png, svg ] });
            expect(input.isConnected).toBe(false);
        });

        it("uploads nothing, and still cleans up, when the picker yields no allowed image", async () => {
            editor = await createTestEditor(
                [ Essentials, Paragraph, Image, ImageUpload, MentionEditing, TriliumMentionUI, TriliumSlashCommands ],
                { image: { upload: { types: [ "png" ] } } }
            );

            const execute = vi.spyOn(editor, "execute").mockReturnValue(undefined);
            const click = vi.spyOn(HTMLInputElement.prototype, "click").mockReturnValue(undefined);

            uploadEntry(editor).execute?.(editor);
            const input = click.mock.instances[0] as HTMLInputElement;

            input.files = filesOf(new File([ "" ], "c.txt", { type: "text/plain" }));
            input.dispatchEvent(new Event("change"));

            expect(execute).not.toHaveBeenCalled();
            expect(input.isConnected).toBe(false);
        });

        it("accepts nothing in an editor that configures no upload types", async () => {
            // `image.upload.types` is undefined without `ImageUpload`; reading it must not throw.
            const click = vi.spyOn(HTMLInputElement.prototype, "click").mockReturnValue(undefined);

            uploadEntry(editor).execute?.(editor);
            const input = click.mock.instances[0] as HTMLInputElement;

            expect(input.accept).toBe("");
            input.remove();
        });
    });

    describe("snippets", () => {
        const SNIPPETS: SnippetDefinition[] = [
            {
                title: "Greeting",
                data: "<p>Hello there</p>",
                description: "A friendly hello",
                iconClass: "tn-icon bx bx-note",
                iconColorClass: "use-note-color"
            },
            { title: "Signature", data: () => "<p>Sincerely, spec</p>" }
        ];

        async function createSnippetEditor(definitions: SnippetDefinition[] = SNIPPETS) {
            editor = await createTestEditor(
                [ Essentials, Paragraph, Heading, BlockQuote, MentionEditing, TriliumMentionUI, TriliumSlashCommands, TriliumSnippets ],
                { heading: { options: HEADING_OPTIONS }, toolbar: [], slashCommand: { list: createStubList }, snippets: { definitions } }
            );
            setModelData(editor.model, "<paragraph>[]</paragraph>");
        }

        it("lists each snippet after the built-ins, found by its title or the generic aliases", async () => {
            await createSnippetEditor();

            const ids = paletteIds("");
            expect(ids.slice(-2)).toEqual([ "snippet-0", "snippet-1" ]);
            const snippets = editor.plugins.get(TriliumSlashCommands).search("").slice(-2);
            expect(snippets.map((definition) => definition.willInsert)).toEqual([ true, true ]);

            expect(paletteTitles("greet")).toEqual([ "Greeting" ]);

            const byAlias = paletteTitles("snippet");
            expect(byAlias).toContain("Greeting");
            expect(byAlias).toContain("Signature");
        });

        it("offers no snippet entries in an editor without the snippets plugin", async () => {
            const ids = paletteIds("");
            expect(ids.some((id) => id.startsWith("snippet-"))).toBe(false);
        });

        it("inserts the snippet content on commit, for string and callback data alike", async () => {
            await createSnippetEditor();

            type("/greeting");
            await settle();
            pressEnter();

            let data = getModelData(editor.model, { withoutSelection: true });
            expect(data).toContain("Hello there");
            expect(data).not.toContain("greeting");

            // A fresh empty paragraph: right after the inserted content the slash would be
            // mid-word, and a mid-word `/` deliberately never opens the palette.
            setModelData(editor.model, "<paragraph>[]</paragraph>");
            type("/signature");
            await settle();
            pressEnter();

            data = getModelData(editor.model, { withoutSelection: true });
            expect(data).toContain("Sincerely, spec");
        });

        it("reflects updateDefinitions() on the next query, since the catalog is rebuilt per keystroke", async () => {
            await createSnippetEditor();

            editor.plugins.get(TriliumSnippets).updateDefinitions([ { title: "Renamed", data: "<p>x</p>" } ]);

            const titles = paletteTitles("");
            expect(titles).toContain("Renamed");
            expect(titles).not.toContain("Greeting");
        });

        it("hides snippets while the insertTemplate command is disabled, like any command-gated entry", async () => {
            await createSnippetEditor();
            const insertTemplate = editor.commands.get("insertTemplate");

            if (!insertTemplate) {
                throw new Error("the snippets plugin should register the insertTemplate command");
            }

            insertTemplate.forceDisabled("spec");
            expect(paletteTitles("")).not.toContain("Greeting");
        });
    });

    describe("execution", () => {
        it("runs a commandName entry and removes the trigger text", async () => {
            type("/quo");
            await settle();

            pressEnter();

            const data = getModelData(editor.model, { withoutSelection: true });
            expect(data).toContain("<blockQuote>");
            expect(data).not.toContain("quo");
        });

        // The alignment entries are execute-only — they run `alignment` with an argument rather than
        // naming a command — so committing one exercises the `execute` path end to end.
        it("runs an entry's own execute callback, with the editor as its argument", async () => {
            // Alignment has to be loaded for its command to exist; the entry itself names no
            // command, so it is the `execute` callback that reaches it.
            editor = await createTestEditor(
                [ Essentials, Paragraph, Alignment, MentionEditing, TriliumMentionUI, TriliumSlashCommands ],
                { slashCommand: { list: createStubList } }
            );
            setModelData(editor.model, "<paragraph>[]</paragraph>");
            const execute = vi.spyOn(editor, "execute");

            // One word, since the `/` marker pattern stops at a space.
            type("/Justify");
            await settle();
            pressEnter();

            expect(execute).toHaveBeenCalledWith("alignment", { value: "justify" });
        });

        it("passes the level to the heading command rather than executing an id", async () => {
            type("/heading");
            await settle();

            // "Heading 2" is the first configured level, so it is the pre-selected suggestion.
            pressEnter();

            expect(getModelData(editor.model, { withoutSelection: true })).toContain("<heading2>");
        });

        it("runs an entry picked outside the palette, unless it does not apply there", () => {
            const palette = editor.plugins.get(TriliumSlashCommands);
            const blockQuote = palette.search("quote")
                .find((definition) => definition.id === "blockQuote");
            if (!blockQuote) {
                throw new Error("the palette should offer the block quote entry");
            }

            editor.commands.get("blockQuote")?.forceDisabled("spec");
            palette.run(blockQuote);
            expect(getModelData(editor.model)).toBe("<paragraph>[]</paragraph>");

            editor.commands.get("blockQuote")?.clearForceDisabled("spec");
            palette.run(blockQuote);
            expect(getModelData(editor.model))
                .toBe("<blockQuote><paragraph>[]</paragraph></blockQuote>");
        });

        it("keeps the trigger text when the selected command goes disabled before Enter", async () => {
            type("/quo");
            await settle();

            // The entry was listed while enabled; committing it deletes the `/quo` first, so a
            // command that no-ops here would silently eat the user's input. Disable it after the
            // panel is populated to reproduce the window the query-time filter cannot see.
            const blockQuote = editor.commands.get("blockQuote");

            if (!blockQuote) {
                throw new Error("the editor should register the blockQuote command");
            }

            blockQuote.forceDisabled("spec");
            pressEnter();

            const data = getModelData(editor.model, { withoutSelection: true });
            expect(data).not.toContain("<blockQuote>");
            expect(data).toContain("quo");
        });
    });

    describe("inserting beside a block", () => {
        const WITH_LINE_SELECTED = "<paragraph>a</paragraph>[<horizontalLine></horizontalLine>]";

        beforeEach(async () => {
            editor = await createTestEditor([
                Essentials, Paragraph, Heading, BlockQuote, HorizontalLine, List, Table,
                MentionEditing, TriliumMentionUI, TriliumSlashCommands
            ], { heading: { options: HEADING_OPTIONS }, slashCommand: { list: createStubList } });
        });

        /** The palette's entry `id`, wherever the selection is. */
        function entry(id: string) {
            const definition = editor.plugins.get(TriliumSlashCommands).listAll()
                .find((candidate) => candidate.id === id);
            if (!definition) {
                throw new Error(`the palette should have the ${id} entry`);
            }
            return definition;
        }

        /** The element at `path` from the root. */
        function elementAt(...path: number[]) {
            const node = editor.model.document.getRoot()?.getNodeByPath(path);
            if (!node?.is("element")) {
                throw new Error(`the root should have an element at ${path.join(",")}`);
            }
            return node;
        }

        it("lists the entries disabled at the selection, but none without a command", () => {
            setModelData(editor.model, "<paragraph>[]a</paragraph>");
            editor.commands.get("blockQuote")?.forceDisabled("spec");
            const ids = editor.plugins.get(TriliumSlashCommands).listAll()
                .map((definition) => definition.id);

            expect(paletteIds("")).not.toContain("blockQuote");
            expect(ids).toEqual(expect.arrayContaining([ "blockQuote", "horizontalLine" ]));
            expect(ids).not.toContain("codeBlock");
            expect(ids).not.toContain("math");
        });

        it("runs an entry in a new paragraph before or after a block, undone in one step", () => {
            setModelData(editor.model, WITH_LINE_SELECTED);
            const palette = editor.plugins.get(TriliumSlashCommands);
            const scroll = vi.spyOn(editor.editing.view, "scrollToTheSelection");

            palette.runBeside(entry("heading2"), elementAt(1), "after");
            expect(getModelData(editor.model)).toBe(
                "<paragraph>a</paragraph><horizontalLine></horizontalLine><heading2>[]</heading2>");
            expect(scroll).toHaveBeenCalledOnce();

            editor.execute("undo");
            expect(getModelData(editor.model, { withoutSelection: true }))
                .toBe("<paragraph>a</paragraph><horizontalLine></horizontalLine>");

            palette.runBeside(entry("blockQuote"), elementAt(0), "before");
            expect(getModelData(editor.model))
                .toBe("<blockQuote><paragraph>[]</paragraph></blockQuote><paragraph>a</paragraph>"
                    + "<horizontalLine></horizontalLine>");
        });

        it("inserts nothing beside a list item, or where the schema allows no paragraph", () => {
            const data = "<paragraph listIndent=\"0\" listItemId=\"a\" listType=\"bulleted\">"
                + "[]a</paragraph><table><tableRow><tableCell><paragraph>b</paragraph></tableCell>"
                + "</tableRow></table>";
            setModelData(editor.model, data);
            const palette = editor.plugins.get(TriliumSlashCommands);
            const listItem = elementAt(0);
            const cell = elementAt(1, 0, 0);

            expect(palette.canInsertBeside(listItem, "before")).toBe(false);
            expect(palette.canInsertBeside(cell, "after")).toBe(false);
            expect(palette.canInsertBeside(elementAt(1), "after")).toBe(true);
            palette.runBeside(entry("heading2"), listItem, "after");
            palette.runBeside(entry("heading2"), cell, "after");
            expect(getModelData(editor.model)).toBe(data);
        });

        it("runs nothing where the model allows no edit", () => {
            setModelData(editor.model, "<paragraph>[]a</paragraph>");
            editor.model.on("canEditAt", (evt) => {
                evt.return = false;
                evt.stop();
            }, { priority: "highest" });

            const palette = editor.plugins.get(TriliumSlashCommands);
            palette.runBeside(entry("heading2"), elementAt(0), "after");
            expect(getModelData(editor.model)).toBe("<paragraph>[]a</paragraph>");
        });
    });

    it("does not open the palette on a mid-word slash", async () => {
        type("and/or");
        await settle();

        expect(shownQuery).toBeNull();
    });
});

/**
 * The palette entries for Trilium's own features. These used to be built by the host and injected
 * through `slashCommand.extraCommands`, and were tested against a bare translator function; they are
 * built from the editor now, so the definitions come from a real one.
 */
describe("buildTriliumSlashCommands", () => {
    let editor: ClassicEditor;

    /** Records `execute()` calls and serves plugin lookups, standing in for the *target* editor. */
    function makeFakeEditor(commands: Record<string, unknown> = {}) {
        const pluginInstances = new Map<unknown, unknown>();
        const executeSpy = vi.fn();
        const fake = {
            execute: executeSpy,
            plugins: { get: (key: unknown) => pluginInstances.get(key) },
            commands: { get: (name: string) => commands[name] }
        } as unknown as Editor;
        return { fake, executeSpy, pluginInstances };
    }

    beforeEach(async () => {
        editor = await createTestEditor(
            [ Essentials, Paragraph, BlockQuote, MentionEditing, TriliumMentionUI, TriliumSlashCommands ],
            { mermaid: { samples: [ { name: "Flowchart", content: "graph TD;" } ] } }
        );
    });

    function definition(id: string) {
        const found = buildTriliumSlashCommands(editor).find((entry) => entry.id === id);
        if (!found) throw new Error(`no palette entry with id "${id}"`);
        return found;
    }

    it("offers the page break first for /page, and a child note for a new page", () => {
        const catalog = buildTriliumSlashCommands(editor);
        const ids = (query: string) => matchSlashCommands(catalog, query).map((entry) => entry.id);
        expect(ids("page")[0]).toBe("page-break");
        expect(ids("page")).toContain("child-note");
        expect(ids("new page")[0]).toBe("child-note");
        expect(ids("subpage")[0]).toBe("child-note");
    });

    // One case per entry rather than a test each: the shape is identical, only the data differs.
    it.each([
        [ "collapsible", "Collapsible block", "collapsible" ],
        [ "aside", "Aside", "insertAside" ],
        [ "footnote", "Footnote", "InsertFootnote" ],
        [ "web-link", "Link to a web page", INTERNAL_LINK_COMMAND ],
        [ "web-link-icon", "Link to a web page (with icon)", INTERNAL_LINK_COMMAND ],
        [ "web-link-card", "Link to a web page (as a card)", INTERNAL_LINK_COMMAND ],
        [ "note-link", "Link to a note (internal link)", INTERNAL_LINK_COMMAND ],
        [ "anchor-link", "Link to a heading or anchor", INTERNAL_LINK_COMMAND ],
        [ "media-embed", "Audio/video embed", INSERT_MEDIA_COMMAND ],
        [ "attach-file", "Attach file as a link", "fileUpload" ],
        [ "attach-and-embed-file", "Attach and embed file", "fileUpload" ],
        [ "drawing-canvas", "Drawing canvas", "fileUpload" ],
        [ "child-note", "Create a new child note", CHILD_NOTE_COMMAND ],
        [ "content-embed", "Include note", CONTENT_EMBED_COMMAND ],
        [ "page-break", "Page break", "pageBreak" ],
        [ "markdown-import", "Markdown import", MARKDOWN_IMPORT_COMMAND ],
        [ "icon", "Icon", INSERT_ICON_COMMAND ],
        [ "bulletedList", "Bulleted list", "bulletedList" ],
        [ "numberedList", "Numbered list", "numberedList" ],
        [ "todoList", "To-do list", "todoList" ],
        [ "mermaid", "Mermaid diagram", INSERT_INLINE_EMBED_COMMAND ]
    ])("defines %s, running its command with an icon and a description", (id, title, commandName) => {
        const entry = definition(id);

        expect(entry.title).toBe(title);
        expect(entry.commandName).toBe(commandName);
        expect(entry.description).toBeTruthy();
        expect(entry.icon).toContain("<svg");
    });

    it.each([
        [ "attach-file", {} ],
        [ "attach-and-embed-file", { asEmbed: true } ]
    ])("%s attaches every file picked, of any type, and returns the focus", (id, options) => {
        const execute = vi.spyOn(editor, "execute").mockReturnValue(undefined);
        const focus = vi.spyOn(editor.editing.view, "focus");
        const click = vi.spyOn(HTMLInputElement.prototype, "click").mockReturnValue(undefined);

        definition(id).execute?.(editor);

        expect(click).toHaveBeenCalledOnce();
        const input = click.mock.instances[0] as HTMLInputElement;
        expect(input.type).toBe("file");
        expect(input.accept).toBe("");
        expect(input.multiple).toBe(true);
        expect(input.isConnected).toBe(true);

        const pdf = new File([ "" ], "a.pdf", { type: "application/pdf" });
        const png = new File([ "" ], "b.png", { type: "image/png" });
        input.files = filesOf(pdf, png);
        input.dispatchEvent(new Event("change"));

        expect(execute).toHaveBeenCalledWith("fileUpload", { file: [ pdf, png ], ...options });
        expect(focus).toHaveBeenCalled();
        expect(input.isConnected).toBe(false);
        click.mockRestore();
    });

    it("inserts a drawing canvas as its button does, and returns the focus", () => {
        const execute = vi.spyOn(editor, "execute").mockReturnValue(undefined);
        const focus = vi.spyOn(editor.editing.view, "focus");

        definition("drawing-canvas").execute?.(editor);

        expect(execute).toHaveBeenCalledExactlyOnceWith("fileUpload", {
            file: [ expect.objectContaining({
                name: "Canvas.excalidraw", type: "application/vnd.excalidraw+json"
            }) ],
            asEmbed: true,
            boxSize: "resizable",
            hideTitle: true,
            editable: true,
            quiet: true,
            focusEmbed: true
        });
        expect(focus).toHaveBeenCalled();
    });

    it.each([ "attach-and-embed-file", "drawing-canvas" ])(
        "offers %s only where both a file and an embed can go",
        (id) => {
            const fileUpload = { isEnabled: true };
            const contentEmbed = { isEnabled: true };
            const { fake } = makeFakeEditor({
                fileUpload, [CONTENT_EMBED_COMMAND]: contentEmbed
            });
            const isEnabled = definition(id).isEnabled;
            expect(isEnabled?.(fake)).toBe(true);

            contentEmbed.isEnabled = false;
            expect(isEnabled?.(fake)).toBe(false);

            contentEmbed.isEnabled = true;
            fileUpload.isEnabled = false;
            expect(isEnabled?.(fake)).toBe(false);

            expect(isEnabled?.(makeFakeEditor().fake)).toBe(false);
        }
    );

    it.each([
        [ "align-left", "left" ],
        [ "align-center", "center" ],
        [ "align-right", "right" ],
        [ "align-justify", "justify" ]
    ])("%s runs the alignment command with value %s", (id, value) => {
        const { fake, executeSpy } = makeFakeEditor();

        definition(id).execute?.(fake);

        expect(executeSpy).toHaveBeenCalledWith("alignment", { value });
    });

    it("offers no date/time entries without the date/time plugin", () => {
        expect(buildTriliumSlashCommands(editor).some((entry) => entry.id.startsWith("datetime"))).toBe(false);
    });

    describe("date/time entries", () => {
        let formatDateTime: ReturnType<typeof vi.fn>;

        beforeEach(async () => {
            formatDateTime = vi.fn((_date: Date, format?: string) => format ?? "2026-09-25 10:30");
            editor = await createTestEditor([ Essentials, Paragraph, InsertDateTimePlugin ], { formatDateTime });
        });

        function dateTimeEntries() {
            return buildTriliumSlashCommands(editor).filter((entry) => entry.id.startsWith("datetime"));
        }

        it("shows the default format's output under the plain entry", () => {
            const entry = definition("datetime");

            expect(entry.title).toBe("Insert date/time");
            expect(entry.description).toBe("2026-09-25 10:30");
            expect(entry.commandName).toBe(INSERT_DATE_TIME_COMMAND);
            expect(entry.icon).toContain("<svg");
            expect(entry.willInsert).toBe(true);
        });

        it("offers each preset titled with its output, inserting in that format", () => {
            const { fake, executeSpy } = makeFakeEditor();
            const presets = dateTimeEntries().slice(1);

            expect(presets.map((entry) => entry.title))
                .toEqual(DATE_TIME_PRESETS.map(({ format, kind }) => (kind === "time" ? `Insert time: ${format}` : `Insert date/time: ${format}`)));
            expect(presets.map((entry) => entry.title)).toContain("Insert time: HH:mm");

            for (const [ index, entry ] of presets.entries()) {
                expect(entry.commandName).toBe(INSERT_DATE_TIME_COMMAND);
                expect(entry.willInsert).toBe(true);
                entry.execute?.(fake);
                expect(executeSpy).toHaveBeenLastCalledWith(INSERT_DATE_TIME_COMMAND, { format: DATE_TIME_PRESETS[index].format });
            }
        });

        it("leaves out a preset whose output matches the default format", () => {
            formatDateTime.mockImplementation((_date: Date, format?: string) => (format === "HH:mm" ? "2026-09-25 10:30" : format ?? "2026-09-25 10:30"));

            expect(dateTimeEntries()).toHaveLength(DATE_TIME_PRESETS.length);
        });

        it("finds every date/time entry by the words people type for it", () => {
            const entries = dateTimeEntries();

            for (const query of [ "date", "time", "now", "today", "timestamp" ]) {
                expect(matchSlashCommands(entries, query)).toHaveLength(entries.length);
            }
        });
    });

    it("finds the to-do list under the names other editors give it", () => {
        const definitions = buildTriliumSlashCommands(editor);

        // None of these reach the title: the hyphen in "To-do list" keeps "todo" from matching it
        // as a prefix or a substring, and the rest are words the title never uses.
        for (const query of [ "todo", "task", "checklist", "checkbox" ]) {
            expect(matchSlashCommands(definitions, query).map((entry) => entry.id))
                .toContain("todoList");
        }
    });

    it("finds the collapsible block under the names other editors give it", () => {
        const definitions = buildTriliumSlashCommands(editor);

        // "collapse" earns its place among the aliases: the title starts with "collapsi", so
        // a fully typed "collapse" matches neither its prefix nor a substring of it.
        for (const query of [
            "details", "fold", "toggle", "collapse", "expand", "accordion", "spoiler",
            "summary", "disclosure", "hide"
        ]) {
            expect(matchSlashCommands(definitions, query).map((entry) => entry.id))
                .toContain("collapsible");
        }
    });

    it("defines one entry per admonition type, each applying its own type", () => {
        const { fake, executeSpy } = makeFakeEditor();

        for (const type of [ "note", "tip", "important", "caution", "warning" ]) {
            const entry = definition(type);
            expect(entry.icon).toContain("<svg");
            expect(entry.aliases).toContain("box");

            entry.execute?.(fake);
            expect(executeSpy).toHaveBeenCalledWith("admonition", { forceValue: type });
        }
    });

    it("defines one multicolumn entry per column count, each inserting equal columns", () => {
        const { fake, executeSpy } = makeFakeEditor();

        const layouts = [ [ 2, "1-1" ], [ 3, "1-1-1" ], [ 4, "1-1-1-1" ] ] as const;
        for (const [ count, value ] of layouts) {
            const entry = definition(`multicolumn-layout-${count}`);
            expect(entry.title).toBe(`${count} columns layout`);
            expect(entry.description)
                .toBe(`Arrange content in ${count} equal columns side by side.`);
            expect(entry.commandName).toBe("multicolumnLayout");
            expect(entry.icon).toBe(createLayoutFigure(value, BUTTON_ICON_SIZE));

            entry.execute?.(fake);
            expect(executeSpy).toHaveBeenLastCalledWith("multicolumnLayout", { value });
        }
    });

    it("finds the multicolumn entries by the feature's name, fewest columns first", () => {
        const definitions = buildTriliumSlashCommands(editor);
        const layouts = (query: string) => matchSlashCommands(definitions, query)
            .map((entry) => entry.id)
            .filter((id) => id.startsWith("multicolumn"));

        const all = [ "multicolumn-layout-2", "multicolumn-layout-3", "multicolumn-layout-4" ];

        for (const query of [ "multicolumn", "columns", "layout", "side by side" ]) {
            expect(layouts(query)).toEqual(all);
        }
        expect(matchSlashCommands(definitions, "3")[0]?.id).toBe("multicolumn-layout-3");
    });

    it("finds the aside first by the names of a box beside the text", () => {
        const definitions = buildTriliumSlashCommands(editor);

        const queries = [ "aside", "sidebar", "side note", "margin note", "text box", "float" ];
        for (const query of queries) {
            expect(matchSlashCommands(definitions, query)[0]?.id, query).toBe("aside");
        }
    });

    it("lists the link entries first for /link, and finds each by the words people type", () => {
        const definitions = buildTriliumSlashCommands(editor);
        const ids = (query: string) => matchSlashCommands(definitions, query)
            .map((entry) => entry.id);
        const webLinks = [ "web-link", "web-link-icon", "web-link-card" ];

        expect(ids("link").slice(0, 5)).toEqual([ ...webLinks, "note-link", "anchor-link" ]);
        for (const query of [ "url", "website", "hyperlink", "external link" ]) {
            expect(ids(query)).toEqual(expect.arrayContaining(webLinks));
        }
        expect(ids("link preview")).toEqual([ "web-link-icon", "web-link-card" ]);
        expect(ids("card")[0]).toBe("web-link-card");
        for (const query of [ "internal link", "trilium link", "reference link" ]) {
            expect(ids(query)[0]).toBe("note-link");
        }
        for (const query of [ "heading", "anchor", "section" ]) {
            expect(ids(query)).toContain("anchor-link");
        }
    });

    it("lists the media entry first for the words people type for a video or an audio file", () => {
        const definitions = buildTriliumSlashCommands(editor);

        for (const query of [ "youtube", "video", "audio", "media" ]) {
            expect(matchSlashCommands(definitions, query)[0]?.id).toBe("media-embed");
        }
    });

    it.each([
        [ "web-link", { target: "url", display: "textLink" } ],
        [ "web-link-icon", { target: "url", display: "iconAndTextLink" } ],
        [ "web-link-card", { target: "url", display: "cardLink" } ],
        [ "note-link", { target: "note" } ],
        [ "anchor-link", { target: "anchor" } ]
    ])("%s opens the link dialog on its page, displaying the link as picked", (id, options) => {
        const { fake, executeSpy } = makeFakeEditor();

        definition(id).execute?.(fake);

        expect(executeSpy).toHaveBeenCalledExactlyOnceWith(INTERNAL_LINK_COMMAND, options);
    });

    it("opens the math balloon rather than running a command", () => {
        const { fake, pluginInstances } = makeFakeEditor();
        const showUI = vi.fn();
        pluginInstances.set(MathUI, { _showUI: showUI });

        definition("math").execute?.(fake);

        expect(showUI).toHaveBeenCalledOnce();
    });

    // The balloon needs the view and mapper settled, which they are not until the slash command has
    // finished its own DOM and selection cleanup.
    it.each([
        [ "anchor", BookmarkUI, "_showFormView" ],
        [ "icon", InlineIconUI, "showPicker" ]
    ] as const)("defers the %s entry's balloon to the next tick", (id, plugin, method) => {
        vi.useFakeTimers();
        try {
            const { fake, pluginInstances } = makeFakeEditor();
            const show = vi.fn();
            pluginInstances.set(plugin, { [method]: show });

            definition(id).execute?.(fake);
            expect(show).not.toHaveBeenCalled();

            vi.runAllTimers();
            expect(show).toHaveBeenCalledOnce();
        } finally {
            vi.useRealTimers();
        }
    });

    // The samples come from `mermaid.samples`, which the editor already carries for the Mermaid UI —
    // it was passed to the builder separately back when the host built these definitions.
    it("builds one entry per Mermaid sample, inserting that sample's source", () => {
        const execute = vi.spyOn(editor, "execute").mockReturnValue(undefined);
        const sample = definition("mermaid-sample-0");

        expect(sample.title).toBe("Mermaid diagram: Flowchart");
        expect(sample.description).toBe("Insert a \"Flowchart\" Mermaid diagram template");
        expect(sample.aliases).toContain("Flowchart");
        expect(sample.willInsert).toBe(true);

        sample.execute?.(editor);
        expect(execute).toHaveBeenCalledWith(
            INSERT_INLINE_EMBED_COMMAND, { language: "mermaid", source: "graph TD;" }
        );
    });

    it("carries no sample entries when the editor configures none", async () => {
        editor = await createTestEditor(
            [ Essentials, Paragraph, BlockQuote, MentionEditing, TriliumMentionUI, TriliumSlashCommands ]
        );

        const ids = buildTriliumSlashCommands(editor).map((entry) => entry.id);
        expect(ids).toContain("mermaid");
        expect(ids.filter((id) => id.startsWith("mermaid-sample-"))).toEqual([]);
    });

    describe("AI quick actions", () => {
        /** The assistant requires one; nothing here renders a response, so identity will do. */
        const sanitizeHtml = (html: string) => html;
        const GROUPS = [
            {
                id: "edit",
                label: "Edit or review",
                actions: [
                    { id: "fixTypos", label: "Fix typos", prompt: "Fix all mistakes." },
                    { id: "makeShorter", label: "Make shorter", prompt: "Shorten it." }
                ]
            },
            {
                id: "translate",
                label: "Translate",
                // A label that only reads as a command together with its group heading, which is
                // why the host composes one.
                actions: [ { id: "german", label: "German", commandLabel: "Translate to German", prompt: "Translate the content to German." } ]
            }
        ];

        /**
         * The palette only asks the editor whether the assistant is loaded and what it configured,
         * so a stub keeps this spec off the plugin itself — the entries are the palette's own
         * contribution, and the assistant has its own tests for what running one does.
         */
        function withAssistantLoaded(quickActions = GROUPS) {
            editor.config.set("aiAssistant", { quickActions, sanitizeHtml });
            const hasPlugin = editor.plugins.has.bind(editor.plugins);
            vi.spyOn(editor.plugins, "has").mockImplementation(
                (key) => key === "AiAssistantUI" || hasPlugin(key)
            );
            // Answering `has` is not enough: the palette reads the list off the plugin rather than
            // off the config, which only seeded it. Every other key falls through to the real
            // collection, which the rest of `buildTriliumSlashCommands` still asks about.
            const getPlugin = editor.plugins.get.bind(editor.plugins);
            vi.spyOn(editor.plugins, "get").mockImplementation(
                ((key: unknown) => (key === "AiAssistantUI" ? { quickActions } : getPlugin(key as string))) as never
            );
        }

        function aiEntries() {
            return buildTriliumSlashCommands(editor).filter((entry) => entry.id.startsWith("ai-") && entry.id !== "ai-assistant");
        }

        // The prefix marks them out in a palette of insert-a-thing entries, and `commandLabel`
        // wins over the bare label the menu shows under a group heading.
        it("prefixes each configured action and says what it applies to", () => {
            withAssistantLoaded();

            expect(aiEntries().map((entry) => ({ id: entry.id, title: entry.title, description: entry.description }))).toEqual([
                { id: "ai-fixTypos", title: "AI: Fix typos", description: "Applies to the current paragraph." },
                { id: "ai-makeShorter", title: "AI: Make shorter", description: "Applies to the current paragraph." },
                { id: "ai-german", title: "AI: Translate to German", description: "Applies to the current paragraph." }
            ]);
            expect(aiEntries().map((entry) => entry.willTransform)).toEqual([ true, true, true ]);
        });

        it("answers to /ai through the prefix, and to its group's name through an alias", () => {
            withAssistantLoaded();

            expect(matchSlashCommands(aiEntries(), "ai").map((entry) => entry.id))
                .toEqual([ "ai-fixTypos", "ai-makeShorter", "ai-german" ]);
            // "Edit or review" is nowhere in "AI: Fix typos", so the group has to come along.
            expect(matchSlashCommands(aiEntries(), "edit or").map((entry) => entry.id))
                .toEqual([ "ai-fixTypos", "ai-makeShorter" ]);
        });

        it("hands the picked action to the assistant", () => {
            withAssistantLoaded();
            const { fake, pluginInstances } = makeFakeEditor();
            const runQuickAction = vi.fn();
            pluginInstances.set("AiAssistantUI", { runQuickAction });

            aiEntries()[0].execute?.(fake);

            expect(runQuickAction).toHaveBeenCalledWith(GROUPS[0].actions[0]);
        });

        it("is offered only while the assistant command is enabled", () => {
            withAssistantLoaded();
            const entry = aiEntries()[0];

            expect(isSlashCommandEnabled(makeFakeEditor({ aiAssistant: { isEnabled: true } }).fake, entry)).toBe(true);
            expect(isSlashCommandEnabled(makeFakeEditor({ aiAssistant: { isEnabled: false } }).fake, entry)).toBe(false);
            // No LLM provider configured at all: the command is never registered.
            expect(isSlashCommandEnabled(makeFakeEditor().fake, entry)).toBe(false);
        });

        it("contributes nothing when the assistant is not loaded", () => {
            editor.config.set("aiAssistant", { quickActions: GROUPS, sanitizeHtml });

            expect(aiEntries()).toEqual([]);
        });

        it("contributes nothing when the host configured no actions", () => {
            withAssistantLoaded([]);

            expect(aiEntries()).toEqual([]);
        });
    });

    // The reason these moved out of the host: the host translator only ever resolved Trilium's own
    // catalog, so strings CKEditor already translates — "Align left", "Page break" — stayed English.
    it("translates through the editor, so CKEditor's own strings resolve too", async () => {
        editor = await createTestEditor(
            [ Essentials, Paragraph, BlockQuote, MentionEditing, TriliumMentionUI, TriliumSlashCommands ],
            { translations: [ {}, { en: { dictionary: { "Align left": "Aliniază la stânga", "Page break": "Întrerupere de pagină" } } } ] }
        );

        expect(definition("align-left").title).toBe("Aliniază la stânga");
        expect(definition("page-break").title).toBe("Întrerupere de pagină");
    });
});

/** Builds the `FileList` a file input holds after the user picks `files`. */
function filesOf(...files: File[]): FileList {
    const transfer = new DataTransfer();

    for (const file of files) {
        transfer.items.add(file);
    }

    return transfer.files;
}
