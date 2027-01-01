import { BalloonToolbar, BlockToolbar, Bold, Code, Italic, Strikethrough } from "ckeditor5";
import { describe, expect, it } from "vitest";

import { createTestEditor } from "../test/editor-kit.js";
import { AttributeEditor } from "./index.js";
import Admonition from "./plugins/admonition/admonition.js";
import BlockDragHandle from "./plugins/block_drag_handle.js";
import BlockReference from "./plugins/block_reference/block_reference.js";
import ItalicAsEmPlugin from "./plugins/italic_as_em.js";
import StrikethroughAsDel from "./plugins/strikethrough_as_del.js";
import {
    CHAT_INPUT_PLUGINS, CLASSIC_EDITOR_PLUGINS, COMMON_PLUGINS, CORE_PLUGINS, MEMO_PLUGINS, POPUP_EDITOR_PLUGINS,
    TEXT_BOX_BLOCK_TOOLBAR, TEXT_BOX_PLUGINS, TEXT_BOX_TOOLBAR
} from "./plugins.js";
import ChildNotePlugin from "./plugins/child_note.js";
import ClipboardPasteTarget from "./plugins/clipboard_paste_target.js";
import ClipboardTrailingObject from "./plugins/clipboard_trailing_object.js";
import CutToNotePlugin from "./plugins/cuttonote.js";
import Uploadfileplugin from "./plugins/file_upload/uploadfileplugin.js";
import FindInLinkWidgets from "./plugins/find_in_link_widgets.js";
import TriliumFormatPainter from "./plugins/format_painter/format_painter.js";
import ContentEmbed from "./plugins/content_embed/content_embed.js";
import InlineWidgetCaret from "./plugins/inline_widget_caret.js";
import InternalLinkPlugin from "./plugins/internallink.js";
import LinkEmbed from "./plugins/link_embed/link_embed.js";
import TriliumSlashCommands from "./plugins/mention/slash_commands.js";
import MentionCustomization from "./plugins/mention_customization.js";
import ReferenceLink from "./plugins/referencelink.js";
import TriliumSnippets from "./plugins/snippets/snippets.js";

describe("plugin lists", () => {
    it("CORE_PLUGINS is a non-empty array", () => {
        expect(Array.isArray(CORE_PLUGINS)).toBe(true);
        expect(CORE_PLUGINS.length).toBeGreaterThan(0);
    });

    it("COMMON_PLUGINS is a non-empty array", () => {
        expect(Array.isArray(COMMON_PLUGINS)).toBe(true);
        expect(COMMON_PLUGINS.length).toBeGreaterThan(0);
    });

    it("POPUP_EDITOR_PLUGINS is a non-empty array", () => {
        expect(Array.isArray(POPUP_EDITOR_PLUGINS)).toBe(true);
        expect(POPUP_EDITOR_PLUGINS.length).toBeGreaterThan(0);
    });

    it("COMMON_PLUGINS includes all CORE_PLUGINS", () => {
        for (const plugin of CORE_PLUGINS) {
            expect(COMMON_PLUGINS).toContain(plugin);
        }
    });

    it("POPUP_EDITOR_PLUGINS includes all COMMON_PLUGINS", () => {
        for (const plugin of COMMON_PLUGINS) {
            expect(POPUP_EDITOR_PLUGINS).toContain(plugin);
        }
    });

    it("all entries in CORE_PLUGINS are functions (plugin constructors)", () => {
        for (const plugin of CORE_PLUGINS) {
            expect(typeof plugin).toBe("function");
        }
    });

    it("all entries in COMMON_PLUGINS are functions (plugin constructors)", () => {
        for (const plugin of COMMON_PLUGINS) {
            expect(typeof plugin).toBe("function");
        }
    });

    it("all entries in POPUP_EDITOR_PLUGINS are functions (plugin constructors)", () => {
        for (const plugin of POPUP_EDITOR_PLUGINS) {
            expect(typeof plugin).toBe("function");
        }
    });

    // The shape checks above are tautological for catching a *dropped* registration: because
    // COMMON_PLUGINS is built by spreading CORE_PLUGINS (and POPUP by spreading COMMON), removing
    // a plugin shrinks both lists and the superset loops still pass. These presence assertions pin
    // specific load-bearing plugins so deleting a registration line in plugins.ts turns the suite red.

    it("CORE_PLUGINS includes the Trilium-specific core plugins", () => {
        expect(CORE_PLUGINS).toContain(MentionCustomization);
        expect(CORE_PLUGINS).toContain(ReferenceLink);
        expect(CORE_PLUGINS).toContain(InlineWidgetCaret);
        // Every editor, the attribute editor and the text boxes of a handwriting note included,
        // pastes clipboard content read by the client through `capturePasteTarget()`.
        expect(CORE_PLUGINS).toContain(ClipboardPasteTarget);
    });

    it("COMMON_PLUGINS includes the in-tree Trilium feature plugins", () => {
        expect(COMMON_PLUGINS).toContain(CutToNotePlugin);
        expect(COMMON_PLUGINS).toContain(InternalLinkPlugin);
        expect(COMMON_PLUGINS).toContain(ChildNotePlugin);
        expect(COMMON_PLUGINS).toContain(ContentEmbed);
        expect(COMMON_PLUGINS).toContain(BlockReference);
        expect(COMMON_PLUGINS).toContain(LinkEmbed);
        expect(COMMON_PLUGINS).toContain(FindInLinkWidgets);
        expect(COMMON_PLUGINS).toContain(Uploadfileplugin);
        expect(COMMON_PLUGINS).toContain(ClipboardTrailingObject);
    });

    it("COMMON_PLUGINS includes the external widget plugins", () => {
        expect(COMMON_PLUGINS).toContain(Admonition);
    });

    it("POPUP_EDITOR_PLUGINS adds BlockToolbar on top of COMMON_PLUGINS", () => {
        expect(POPUP_EDITOR_PLUGINS).toContain(BlockToolbar);
        expect(COMMON_PLUGINS).not.toContain(BlockToolbar);
    });

    it("CLASSIC_EDITOR_PLUGINS adds BlockDragHandle on top of COMMON_PLUGINS", () => {
        expect(CLASSIC_EDITOR_PLUGINS).toContain(BlockDragHandle);
        expect(CLASSIC_EDITOR_PLUGINS).not.toContain(BlockToolbar);
        expect(POPUP_EDITOR_PLUGINS).not.toContain(BlockDragHandle);
    });

    // Each of these replaced a premium plugin, which is why `ckeditor5-premium-features` is no
    // longer a dependency at all. Dropping one of the registrations silently would put the editor
    // back to missing the feature outright, so pin them here.
    it("COMMON_PLUGINS includes the GPL replacements for the former premium plugins", () => {
        expect(COMMON_PLUGINS).toContain(TriliumSlashCommands);
        expect(COMMON_PLUGINS).toContain(TriliumFormatPainter);
        expect(COMMON_PLUGINS).toContain(TriliumSnippets);
    });

    it("MEMO_PLUGINS marks up a sentence, which the chat input deliberately goes without", () => {
        for (const plugin of CHAT_INPUT_PLUGINS) {
            expect(MEMO_PLUGINS).toContain(plugin);
        }
        for (const plugin of [ Bold, Italic, Strikethrough, Code ]) {
            expect(MEMO_PLUGINS).toContain(plugin);
            // Not added to the set the memo builds on: what is typed in the chat box is turned into
            // markdown before it is sent, and that pass keeps the text of an inline wrapper and
            // drops the wrapper. Bold offered there would be bold lost on its way to the model.
            expect(CHAT_INPUT_PLUGINS).not.toContain(plugin);
        }
        // What writes italics as `<em>` and a strikethrough as `<del>`, as the rest of Trilium
        // stores both; they are downcast converters and do nothing without the marks above.
        expect(MEMO_PLUGINS).toContain(ItalicAsEmPlugin);
        expect(MEMO_PLUGINS).toContain(StrikethroughAsDel);
    });
});

describe("an editor raised on MEMO_PLUGINS", () => {
    /** As the memo is built: the plugins every minimal editor carries, and the memo's own upon them. */
    const memoEditor = () => createTestEditor([ ...CORE_PLUGINS, ...MEMO_PLUGINS ]);

    it("carries every button the memo's toolbar is built from", async () => {
        const editor = await memoEditor();

        // The toolbar of a `BalloonEditor` is raised from the names it is configured with, and a
        // name nothing answers to is dropped with a warning rather than reported. The memo's list
        // (see NodeMemo.tsx) is pinned here so that thinning this set turns the suite red instead.
        for (const item of [
            "bold", "italic", "strikethrough", "code",
            "link", "bulletedList", "numberedList", "blockQuote", "codeBlock"
        ]) {
            expect(editor.ui.componentFactory.has(item)).toBe(true);
        }
    });

    it("registers the markdown spellings of those marks, which follow from the commands", async () => {
        const editor = await memoEditor();

        // Autoformat adds `**bold**`, `_italic_`, `` `code` `` and `~~struck~~` only where the
        // matching command answers, so a set without the marks leaves those spellings inert too —
        // which is what the memo's field did before them.
        for (const command of [ "bold", "italic", "strikethrough", "code" ]) {
            expect(editor.commands.get(command)).toBeDefined();
        }
    });

    it("raises a toolbar over the selection out of the items it is configured with", async () => {
        // What the memo's field relies on, and the whole of how it gets a toolbar: an
        // `AttributeEditor` is a `BalloonEditor`, whose constructor loads `BalloonToolbar` itself
        // and defines `balloonToolbar` from `toolbar`. The field passed an empty list until now,
        // which is the only reason nothing was ever shown.
        const editorElement = document.createElement("div");
        document.body.appendChild(editorElement);
        const editor = await AttributeEditor.create(editorElement, {
            licenseKey: "GPL",
            extraPlugins: MEMO_PLUGINS,
            toolbar: { items: [ "bold", "italic" ] }
        });

        try {
            const balloonToolbar = editor.plugins.get("BalloonToolbar") as BalloonToolbar;
            expect(balloonToolbar.toolbarView.items.length).toBe(2);
        } finally {
            await editor.destroy();
            editorElement.remove();
        }
    });

    it("writes italics and strikethrough the way the rest of Trilium stores them", async () => {
        const editor = await memoEditor();

        editor.setData("<p><i>slanted</i> and <s>struck</s></p>");

        expect(editor.getData()).toBe("<p><em>slanted</em> and <del>struck</del></p>");
    });
});

describe("an editor raised on TEXT_BOX_PLUGINS", () => {
    /**
     * As a text box is built: an `AttributeEditor` with the set added to its own plugins, and a
     * formula engine in place of KaTeX, which the client configures.
     */
    const textBoxEditor = () => createTestEditor([ ...CORE_PLUGINS, ...TEXT_BOX_PLUGINS ], {
        blockToolbar: TEXT_BOX_BLOCK_TOOLBAR,
        math: { engine: (equation: string, element: HTMLElement) => { element.textContent = equation; } }
    });

    it("builds on the memo's plugins and carries every button of the text box's toolbars", async () => {
        for (const plugin of [
            ...MEMO_PLUGINS, BlockToolbar, TriliumSlashCommands, ClipboardTrailingObject
        ]) {
            expect(TEXT_BOX_PLUGINS).toContain(plugin);
        }
        // The toolbar over a selection formats, and the block toolbar inserts.
        expect(TEXT_BOX_TOOLBAR).toContain("bold");
        expect(TEXT_BOX_TOOLBAR).not.toContain("math");
        expect(TEXT_BOX_BLOCK_TOOLBAR).toEqual(expect.arrayContaining([ "heading", "bulletedList", "insertTable", "math" ]));

        const editor = await textBoxEditor();
        // A name that nothing answers to is dropped with a warning.
        for (const item of [ ...TEXT_BOX_TOOLBAR, ...TEXT_BOX_BLOCK_TOOLBAR ].filter((name) => name !== "|")) {
            expect(editor.ui.componentFactory.has(item), item).toBe(true);
        }
    });

    it("offers only the slash commands a text box can run, admonitions among them", async () => {
        const editor = await textBoxEditor();
        const palette = editor.plugins.get(TriliumSlashCommands);
        const offered = palette.listAll().map(({ id }) => id);
        expect(offered).toEqual(expect.arrayContaining([ "note", "warning", "math" ]));
        // Anchors need the bookmarks of text notes.
        expect(offered).not.toContain("anchor");

        editor.setData("<p>Careful</p>");
        const note = palette.listAll().find(({ id }) => id === "note");
        expect(note).toBeDefined();
        if (note) palette.run(note);
        expect(editor.getData()).toBe(`<aside class="admonition note"><p>Careful</p></aside>`);

        // An editor without admonitions is not offered them.
        const bare = await createTestEditor([ ...CORE_PLUGINS, TriliumSlashCommands ]);
        expect(bare.plugins.get(TriliumSlashCommands).listAll().map(({ id }) => id))
            .not.toEqual(expect.arrayContaining([ "note" ]));
        await bare.destroy();
    });

    it("keeps what a page imported into a text box holds", async () => {
        const editor = await textBoxEditor();
        const keeps = (html: string, ...kept: string[]) => {
            editor.setData(html);
            const data = editor.getData();
            for (const part of kept) {
                expect(data).toContain(part);
            }
        };

        keeps(`<table><tbody><tr><td>Hi there</td><td style="background-color:#ffff00">How are you</td></tr></tbody></table>`,
            "<table", "Hi there", "background-color:#ffff00");
        keeps(`<p><span style="background-color:#ffff00">Yellow</span> <span style="color:#ff0000">red</span></p>`,
            "background-color:#ffff00", "color:#ff0000");
        keeps(`<h2>Heading</h2><p><u>under</u> x<sub>2</sub> y<sup>3</sup> <span class="text-small">small</span></p><hr>`,
            "<h2>Heading</h2>", "<u>under</u>", "<sub>2</sub>", "<sup>3</sup>", "text-small", "<hr>");
        keeps(`<ul class="todo-list"><li><label class="todo-list__label"><input type="checkbox" checked="checked" disabled="disabled"><span class="todo-list__label__description">Done</span></label></li></ul>`,
            "todo-list", "checked", "Done");
        keeps(`<figure class="image"><img src="api/attachments/abc/image/image.png" width="20" height="10"><figcaption>Caption</figcaption></figure>`,
            `src="api/attachments/abc/image/image.png"`, "Caption");
        keeps(`<p>See <a class="reference-link" href="#root/abc123">Linked</a> and <a href="https://example.com">a site</a></p>`,
            `href="#root/abc123"`, "reference-link", `href="https://example.com"`);
        keeps(`<ol style="list-style-type:lower-latin;"><li>first</li></ol>`, "lower-latin", "first");
        // The tags of a OneNote page, as icons.
        keeps(`<p><span class="tn-icon bx bx-star"></span> Important</p>`, `<span class="tn-icon bx bx-star">`, "Important");
        keeps(`<p>Area: <span class="math-tex">\\(\\pi r^2\\)</span></p>`, `<span class="math-tex">\\(\\pi r^2\\)</span>`);
        // A color is saved with the variable that adapts it to the theme.
        keeps(`<p><span style="color:#ff0000;">red</span></p>`, "--tn-color:#ff0000");
    });
});
