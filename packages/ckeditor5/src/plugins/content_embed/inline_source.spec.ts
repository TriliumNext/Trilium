import {
    _getModelData as getModelData,
    _setModelData as setModelData,
    BlockQuote,
    ButtonView,
    ClassicEditor,
    DropdownView,
    Essentials,
    List,
    ListItemView,
    type ModelElement,
    type ModelWriter,
    Paragraph,
    TextPartLanguage,
    Undo,
    Widget
} from "ckeditor5";
import { BOX_SIZES } from "@triliumnext/commons/src/lib/content_embeds.js";
import { MIME_TYPE_AUTO } from "@triliumnext/commons/src/lib/mime_type.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createTestEditor } from "../../../test/editor-kit.js";
import BlockReferenceEditing from "../block_reference/block_reference_editing.js";
import Footnotes from "../footnotes/footnotes.js";
import InlineIconEditing from "../inline_icon/inline_icon_editing.js";
import LinkEmbedEditing from "../link_embed/link_embed_editing.js";
import ReferenceLink from "../referencelink.js";
import { SIZE_ATTRIBUTES } from "../resizable_widgets/resizable_widgets.js";
import ContentEmbedBoxSizeDropdown, {
    CONTENT_EMBED_BOX_SIZE_DROPDOWN
} from "./content_embed_box_size_dropdown.js";
import ContentEmbed, {
    BOX_SIZE_COMMAND_NAME,
    CODE_VIEW_COMMAND_NAME,
    CONTENT_EMBED_MENU,
    CONVERT_EMBED_TO_LINK_COMMAND,
    TOGGLE_CAPTION_COMMAND_NAME,
    TOGGLE_TITLE_COMMAND_NAME
} from "./content_embed.js";
import ContentEmbedInlineSource, {
    INSERT_INLINE_EMBED_COMMAND, type InlineEmbedSource, isExtendedCodeBlock
} from "./inline_source.js";

describe("ContentEmbedInlineSource", () => {
    let editor: ClassicEditor;
    let loadInlineEmbed: ReturnType<typeof vi.fn>;

    beforeEach(async () => {
        loadInlineEmbed = vi.fn();
        editor = await createTestEditor([
            Essentials, Paragraph, Undo, Widget, ContentEmbed, ContentEmbedBoxSizeDropdown
        ], {
            contentEmbed: { inlineLanguages: [ "mermaid" ], loadInline: loadInlineEmbed }
        });
    });

    function getEmbed() {
        const embed = editor.model.document.getRoot()?.getChild(0);
        expect(embed?.is("element", "contentEmbed")).toBe(true);
        return embed as ModelElement;
    }

    function getLoadedSource(call = 0) {
        return loadInlineEmbed.mock.calls[call][0] as InlineEmbedSource;
    }

    it("loads a code block of an inline language as an embed of its source, and saves it back", () => {
        editor.setData(
            `<pre spellcheck="false">`
            + `<code class="language-mermaid" data-trilium-display-mode="source">`
            + `graph TD;\n    A--&gt;B</code></pre>`
        );

        const embed = getEmbed();
        expect(embed.getAttribute("sourceLanguage")).toBe("mermaid");
        expect(embed.getAttribute("source")).toBe("graph TD;\n    A-->B");
        expect(embed.getAttribute("boxSize")).toBe("resizable");
        expect(embed.getAttribute("hideTitle")).toBe(true);
        expect(embed.getAttribute("editable")).toBe(true);
        expect(embed.getAttribute("displayMode")).toBe("source");
        expect(editor.getData()).toBe(
            `<pre data-box-size="resizable" data-display-mode="source" data-hide-title="true"`
            + ` data-editable="true">`
            + `<code class="language-mermaid">`
            + `graph TD;\n    A--&gt;B</code></pre>`
        );
    });

    it("opens a diagram of the old plugin editable, in its mode or split", () => {
        const modes = [ [ "", "split" ], [ " data-trilium-display-mode=\"preview\"", "preview" ],
            [ " data-trilium-display-mode=\"other\"", "split" ] ];
        for (const [ attribute, mode ] of modes) {
            editor.setData(`<pre><code class="language-mermaid"${attribute}>a</code></pre>`);
            expect(getEmbed().getAttribute("displayMode")).toBe(mode);
            expect(getEmbed().getAttribute("editable")).toBe(true);
        }

        // A saved embed keeps the mode it has, or none.
        editor.setData(`<pre data-box-size="resizable"><code class="language-mermaid">a</code></pre>`);
        expect(getEmbed().getAttribute("displayMode")).toBeUndefined();
        expect(getEmbed().getAttribute("editable")).toBeUndefined();
        editor.setData(`<pre data-box-size="resizable" data-display-mode="source">`
            + `<code class="language-mermaid" data-trilium-display-mode="preview">a</code></pre>`);
        expect(getEmbed().getAttribute("displayMode")).toBe("source");
    });

    it("keeps the box size, the flags, the position and the size of the embed on the <pre>", () => {
        const html = `<pre style="--include-note-height:12em;" data-box-size="resizable"`
            + ` data-editable="true" data-hide-title="true" data-position="wrap-left">`
            + `<code class="language-mermaid">x</code></pre>`;
        editor.setData(html);

        const embed = getEmbed();
        expect(embed.getAttribute("boxSize")).toBe("resizable");
        expect(embed.getAttribute("editable")).toBe(true);
        expect(embed.getAttribute("position")).toBe("wrap-left");
        expect(embed.getAttribute(SIZE_ATTRIBUTES.height)).toBe("12em");
        expect(editor.getData()).toContain(`data-box-size="resizable"`);
        expect(editor.getData()).toContain(`data-editable="true"`);
        expect(editor.getData()).toContain(`data-position="wrap-left"`);
        expect(editor.getData()).toContain("--include-note-height:12em");
    });

    it("reads a box size saved by an older version as the size it became, at its height", () => {
        editor.setData(`<pre data-box-size="small"><code class="language-mermaid">a</code></pre>`
            + `<pre style="--include-note-height:7em;" data-box-size="medium">`
            + `<code class="language-mermaid">b</code></pre>`
            + `<pre data-box-size="tiny"><code class="language-mermaid">c</code></pre>`);

        const embeds = [ ...editor.model.document.getRoot()?.getChildren() ?? [] ];
        expect(embeds.map((embed) => embed.is("element")
            && [ embed.getAttribute("boxSize"), embed.getAttribute(SIZE_ATTRIBUTES.height) ]))
            .toEqual([ [ "resizable", "10em" ], [ "resizable", "7em" ], [ "resizable", undefined ] ]);
        expect(editor.getData()).toBe(
            `<pre style="--include-note-height:10em;" data-box-size="resizable" data-hide-title="true">`
            + `<code class="language-mermaid">a</code></pre>`
            + `<pre style="--include-note-height:7em;" data-box-size="resizable" data-hide-title="true">`
            + `<code class="language-mermaid">b</code></pre>`
            + `<pre data-box-size="resizable" data-hide-title="true">`
            + `<code class="language-mermaid">c</code></pre>`
        );
    });

    it("keeps how the embed shows its code on the <pre>, set by the code view command", () => {
        const html = `<pre data-box-size="resizable" data-hide-title="true"`
            + ` data-code-wrap-lines="true" data-code-line-numbers="false">`
            + `<code class="language-mermaid">x</code></pre>`;
        editor.setData(html);

        expect([ "codeWrapLines", "codeLineNumbers" ].map((name) => getEmbed().getAttribute(name)))
            .toEqual([ "true", "false" ]);
        expect(editor.getData()).toBe(html);

        editor.model.change((writer) => writer.setSelection(getEmbed(), "on"));
        expect(editor.commands.get(CODE_VIEW_COMMAND_NAME)?.isEnabled).toBe(true);
        editor.execute(CODE_VIEW_COMMAND_NAME, { wrapLines: null, lineNumbers: true });
        expect(editor.getData()).toBe(`<pre data-box-size="resizable" data-hide-title="true"`
            + ` data-code-line-numbers="true"><code class="language-mermaid">x</code></pre>`);
    });

    it("leaves inline code alone, and text beside the code of a <pre>", () => {
        editor.setData(
            `<pre>\n<code class="language-mermaid">graph TD;</code>\n</pre>`
            + `<pre>$ <code class="language-text-x-sh">ls</code></pre>`
            + `<p><code class="language-mermaid">graph LR;</code></p>`
        );

        const embed = /<contentEmbed [^>]*sourceLanguage="([^"]*)"[^>]*><\/contentEmbed>/g;
        const model = getModelData(editor.model, { withoutSelection: true });
        expect(model.replace(embed, "[$1]"))
            .toBe("[mermaid]<paragraph>$ </paragraph>[text-x-sh]<paragraph>graph LR;</paragraph>");
    });

    it("has the host render the source, and writes its changes outside the undo stack", () => {
        editor.setData(`<pre><code class="language-mermaid">graph TD;</code></pre>`);

        expect(loadInlineEmbed).toHaveBeenCalledOnce();
        const [ source, wrapper, boxSize, options ] = loadInlineEmbed.mock.calls[0];
        expect(source.language).toBe("mermaid");
        expect(source.getSource()).toBe("graph TD;");
        expect(source.isReadOnly()).toBe(false);
        expect((wrapper as HTMLElement).classList.contains("include-note-wrapper")).toBe(true);
        expect(boxSize).toBe("resizable");
        expect(options).toEqual({ isFocused: false });

        const listener = vi.fn();
        source.subscribe(listener);
        source.setSource("graph LR;");
        expect(getEmbed().getAttribute("source")).toBe("graph LR;");
        expect(source.getSource()).toBe("graph LR;");
        expect(listener).toHaveBeenCalledOnce();
        // The host keeps the undo steps of the source in `EmbedHistory`.
        expect(editor.commands.get("undo")?.isEnabled).toBe(false);
        // Writing the source does not draw the embed again, which would remount its editor.
        expect(loadInlineEmbed).toHaveBeenCalledOnce();

        // A box drawn again gets the same source, which keys the undo steps of its editor.
        editor.model.change((writer) => writer.setSelection(getEmbed(), "on"));
        editor.execute(BOX_SIZE_COMMAND_NAME, { value: "full" });
        expect(loadInlineEmbed).toHaveBeenCalledTimes(2);
        expect(getLoadedSource(1)).toBe(source);
    });

    it("ignores a write of the same source, and stops calling a listener that unsubscribed", () => {
        editor.setData(`<pre><code class="language-mermaid">a</code></pre>`);
        const source = getLoadedSource();
        const listener = vi.fn();
        const other = vi.fn();
        const unsubscribe = source.subscribe(listener);
        source.subscribe(other);

        source.setSource("a");
        expect(listener).not.toHaveBeenCalled();

        unsubscribe();
        source.setSource("b");
        expect(listener).not.toHaveBeenCalled();
        expect(other).toHaveBeenCalledOnce();
    });

    it("reads the text of a highlighted code block, its line breaks included", () => {
        editor.setData(
            `<pre><code class="language-mermaid">graph TD;<br>`
            + `<span class="hljs-keyword">A</span>--&gt;B</code></pre>`
        );

        expect(getEmbed().getAttribute("source")).toBe("graph TD;\nA-->B");
    });

    it("saves an embed that has lost its source or its Editable flag", () => {
        editor.setData(`<pre data-box-size="resizable" data-editable="true">`
            + `<code class="language-mermaid">a</code></pre>`);
        editor.model.change((writer) => {
            writer.removeAttribute("source", getEmbed());
            writer.removeAttribute("editable", getEmbed());
        });

        expect(getLoadedSource().getSource()).toBe("");
        expect(editor.getData()).toBe(`<pre data-box-size="resizable" data-hide-title="true">`
            + `<code class="language-mermaid"></code></pre>`);
    });

    it("makes no embed where the schema allows none", () => {
        editor.model.schema.addChildCheck((_context, definition) =>
            definition.name === "contentEmbed" ? false : undefined);
        editor.setData(`<pre><code class="language-mermaid">graph TD;</code></pre>`);

        expect(getModelData(editor.model, { withoutSelection: true }))
            .not.toContain("<contentEmbed");
        expect(loadInlineEmbed).not.toHaveBeenCalled();
    });

    it("makes no diagram of any code block when the host lists no inline language", async () => {
        const bare = await createTestEditor([ Essentials, Paragraph, Widget, ContentEmbed ]);
        bare.setData(`<pre><code class="language-mermaid">graph TD;</code></pre>`);

        const embed = bare.model.document.getRoot()?.getChild(0) as ModelElement;
        expect(isExtendedCodeBlock(bare, embed)).toBe(true);
        expect(embed.getAttribute("sourceLanguage")).toBe(MIME_TYPE_AUTO);
    });

    it("inserts a new embed editable and untitled, and has its content take the focus", () => {
        setModelData(editor.model, "<paragraph>[]</paragraph>");

        editor.execute(INSERT_INLINE_EMBED_COMMAND, { language: "mermaid", source: "graph TD;" });

        const embed = editor.model.document.selection.getSelectedElement();
        expect(embed?.getAttribute("sourceLanguage")).toBe("mermaid");
        expect(embed?.getAttribute("source")).toBe("graph TD;");
        expect(embed?.getAttribute("boxSize")).toBe("resizable");
        expect(embed?.getAttribute("hideTitle")).toBe(true);
        expect(embed?.getAttribute("editable")).toBe(true);
        expect(loadInlineEmbed.mock.calls[0][3]).toEqual({ isFocused: true });
    });

    it("offers only the box sizes that need no title, and loads the others as Resizable", () => {
        for (const boxSize of [ "compact", "expandable" ]) {
            editor.setData(
                `<pre data-box-size="${boxSize}"><code class="language-mermaid">a</code></pre>`);
            expect(getEmbed().getAttribute("boxSize")).toBe("resizable");
        }

        editor.model.change((writer) => writer.setSelection(getEmbed(), "on"));
        const plugin = editor.plugins.get(ContentEmbed);
        const wrapper = editor.editing.view.getDomRoot()?.querySelector(".include-note-wrapper");
        if (!wrapper) throw new Error("Expected a rendered embed.");
        expect(plugin.getBoxSizes(wrapper).map(({ value }) => value))
            .toEqual([ "resizable", "full" ]);
        expect(plugin.getBoxSizes().map(({ value }) => value)).toEqual(BOX_SIZES);

        editor.execute(BOX_SIZE_COMMAND_NAME, { value: "compact" });
        expect(getEmbed().getAttribute("boxSize")).toBe("resizable");
        editor.execute(BOX_SIZE_COMMAND_NAME, { value: "full" });
        expect(getEmbed().getAttribute("boxSize")).toBe("full");

        const dropdown = editor.ui.componentFactory.create(CONTENT_EMBED_BOX_SIZE_DROPDOWN);
        if (!(dropdown instanceof DropdownView)) throw new Error("Expected a dropdown.");
        dropdown.render();
        dropdown.isOpen = true;
        const shown = Array.from(dropdown.listView?.items ?? [])
            .map((item) => (item instanceof ListItemView ? item.children.first : null))
            .filter((button) => button instanceof ButtonView && button.isVisible)
            .map((button) => (button as ButtonView).label);
        expect(shown).toEqual([ "Resizable", "Full", "Default" ]);
    });

    it("offers the menu button in the toolbar, and no caption button", () => {
        const menu = editor.ui.componentFactory.create(CONTENT_EMBED_MENU);
        const caption = editor.ui.componentFactory.create(TOGGLE_CAPTION_COMMAND_NAME);
        if (!(menu instanceof ButtonView) || !(caption instanceof ButtonView)) {
            throw new Error("Expected two buttons.");
        }

        editor.setData(`<pre><code class="language-mermaid">a</code></pre>`);
        editor.model.change((writer) => writer.setSelection(getEmbed(), "on"));
        expect([ menu.isVisible, caption.isVisible ]).toEqual([ true, false ]);

        editor.setData(`<figure class="include-note" data-note-id="n1" data-box-size="resizable">`
            + `</figure>`);
        editor.model.change((writer) => writer.setSelection(getEmbed(), "on"));
        expect([ menu.isVisible, caption.isVisible ]).toEqual([ false, true ]);
    });

    it("offers no title, caption or link for an embed that shows no note", () => {
        editor.setData(`<pre><code class="language-mermaid">a</code></pre>`);
        editor.model.change((writer) => writer.setSelection(getEmbed(), "on"));

        expect(editor.commands.get(TOGGLE_TITLE_COMMAND_NAME)?.isEnabled).toBe(false);
        expect(editor.commands.get(TOGGLE_CAPTION_COMMAND_NAME)?.isEnabled).toBe(false);
        expect(editor.commands.get(CONVERT_EMBED_TO_LINK_COMMAND)?.isEnabled).toBe(false);
        const figure = editor.editing.view.getDomRoot()?.querySelector(".include-note");
        expect(figure && editor.plugins.get(ContentEmbed).getEmbedStateAt(figure))
            .toMatchObject({ isTitleSupported: false, isCaptionSupported: false });
    });

    describe("moving embeds", () => {
        let loadNote: ReturnType<typeof vi.fn>;

        beforeEach(async () => {
            loadNote = vi.fn();
            const showSource = (source: InlineEmbedSource, wrapper: HTMLElement) => {
                wrapper.innerHTML = `<div class="include-note-content" tabindex="-1"></div>`;
                wrapper.firstElementChild?.append(source.getSource());
            };
            loadInlineEmbed.mockImplementation(showSource);
            editor = await createTestEditor([
                Essentials, Paragraph, BlockQuote, Undo, Widget, ContentEmbed
            ], {
                contentEmbed: {
                    inlineLanguages: [ "mermaid" ], loadInline: loadInlineEmbed, loadNote
                }
            });
            editor.setData([ "a", "b", "c" ]
                .map((source) => `<pre><code class="language-mermaid">${source}</code></pre>`)
                .join("") + `<figure class="include-note" data-note-id="n1"></figure>`);
        });

        function getBlock(index: number) {
            const block = editor.model.document.getRoot()?.getChild(index);
            if (!block?.is("element")) {
                throw new Error(`Expected a block at ${index}.`);
            }
            return block;
        }

        /** Moves the block at `from` before the one at `to`. */
        function move(from: number, to: number, writer: ModelWriter) {
            const root = editor.model.document.getRoot();
            if (root) {
                writer.move(writer.createRangeOn(getBlock(from)), root, to);
            }
        }

        /** The content that each embed shows, in document order. */
        function getShown() {
            const wrappers = editor.editing.view.getDomRoot()
                ?.querySelectorAll("figure > .include-note-wrapper");
            return [ ...wrappers ?? [] ].map((wrapper) => wrapper.textContent);
        }

        it("keeps the content of an embed moved down, up or into a container", () => {
            editor.model.change((writer) => move(0, 3, writer));
            expect(getShown()).toEqual([ "b", "c", "a", "" ]);
            editor.model.change((writer) => move(2, 1, writer));
            expect(getShown()).toEqual([ "b", "a", "c", "" ]);

            editor.execute("undo");
            editor.execute("undo");
            expect(getShown()).toEqual([ "a", "b", "c", "" ]);
            editor.execute("redo");
            expect(getShown()).toEqual([ "b", "c", "a", "" ]);

            editor.model.change((writer) => writer.setSelection(getBlock(1), "on"));
            editor.execute("blockQuote");
            expect(getBlock(1).name).toBe("blockQuote");
            expect(getShown()).toEqual([ "b", "c", "a", "" ]);
            expect(loadInlineEmbed).toHaveBeenCalledTimes(3);

            // The listeners of the content find the embed that it moved with.
            const contents = editor.editing.view.getDomRoot()
                ?.querySelectorAll<HTMLElement>(".include-note-content");
            contents?.[2]?.focus();
            expect(editor.model.document.selection.getSelectedElement()).toBe(getBlock(2));
        });

        it("keeps the content of embeds that one change puts in another order", () => {
            editor.model.change((writer) => {
                move(1, 0, writer);
                move(2, 0, writer);
            });

            expect(getShown()).toEqual([ "c", "b", "a", "" ]);
            expect(loadInlineEmbed).toHaveBeenCalledTimes(3);
        });

        it("keeps the content of the embeds beside one that moves in a long note", () => {
            // Past 200 children, the renderer gives the elements of moved children to others.
            editor.setData(`${editor.getData()}${"<p>text</p>".repeat(200)}`);
            loadInlineEmbed.mockClear();

            editor.model.change((writer) => move(0, 2, writer));
            expect(getShown()).toEqual([ "b", "a", "c", "" ]);
            editor.model.change((writer) => move(2, 0, writer));
            expect(getShown()).toEqual([ "c", "b", "a", "" ]);
            expect(loadInlineEmbed).not.toHaveBeenCalled();
        });

        it("keeps where the content of the embeds is scrolled to", async () => {
            const scroller = editor.editing.view.getDomRoot()
                ?.querySelector<HTMLElement>(".include-note-content");
            if (!scroller) {
                throw new Error("Expected the content of an embed.");
            }
            scroller.style.cssText = "height: 40px; overflow: auto;";
            scroller.innerHTML = `<div style="width: 4000px; height: 400px;"></div>`;
            const scrolled = new Promise((resolve) => {
                scroller.addEventListener("scroll", resolve, { once: true });
            });
            scroller.scrollTo({ top: 120, left: 30, behavior: "instant" });
            await scrolled;

            for (const [ from, to ] of [ [ 0, 3 ], [ 2, 0 ] ]) {
                editor.model.change((writer) => move(from, to, writer));
                expect([ scroller.scrollTop, scroller.scrollLeft ]).toEqual([ 120, 30 ]);
            }

            // Content that the host removed is not scrolled.
            const scrollTo = vi.spyOn(scroller, "scrollTo");
            scroller.remove();
            editor.model.change((writer) => move(0, 3, writer));
            expect(scrollTo).not.toHaveBeenCalled();
        });

        it("loads the content of an embed that changes its box size as it moves", () => {
            editor.model.change((writer) => {
                writer.setAttribute("boxSize", "full", getBlock(0));
                move(0, 3, writer);
            });

            expect(getShown()).toEqual([ "b", "c", "a", "" ]);
            expect(loadInlineEmbed).toHaveBeenCalledTimes(4);
            expect(loadInlineEmbed.mock.calls[3][2]).toBe("full");
        });

        it("loads the content of an embed that comes back, or that shows a note", () => {
            const removed = getBlock(0);
            editor.model.change((writer) => writer.remove(removed));
            // The model keeps removed embeds, which must not hold their content in memory.
            const inlineSource = editor.plugins.get(ContentEmbedInlineSource);
            expect(inlineSource.reuseWrapper(removed)).toBeNull();
            editor.execute("undo");
            expect(getShown()).toEqual([ "a", "b", "c", "" ]);
            expect(loadInlineEmbed).toHaveBeenCalledTimes(4);

            // A frame in the content of a note loads again wherever it moves in the page.
            expect(loadNote).toHaveBeenCalledOnce();
            editor.model.change((writer) => move(3, 0, writer));
            expect(getShown()).toEqual([ "", "a", "b", "c" ]);
            expect(loadNote).toHaveBeenCalledTimes(2);
            expect(loadInlineEmbed).toHaveBeenCalledTimes(4);
        });

        it("lets go of the content of every embed with the editor", async () => {
            const embed = getBlock(0);
            const inlineSource = editor.plugins.get(ContentEmbedInlineSource);
            expect(inlineSource.reuseWrapper(embed)).not.toBeNull();

            await editor.destroy();
            expect(inlineSource.reuseWrapper(embed)).toBeNull();
        });
    });

    it("takes no part in the language of the text around it", async () => {
        const mixed = await createTestEditor([
            Essentials, Paragraph, Widget, ContentEmbed, TextPartLanguage
        ], {
            contentEmbed: { inlineLanguages: [ "mermaid" ], loadInline: loadInlineEmbed }
        });
        const command = mixed.commands.get("textPartLanguage");
        const blocks = [
            `<pre><code class="language-text-x-python">x</code></pre>`,
            `<pre data-box-size="full" data-hide-title="true">`
                + `<code class="language-mermaid">graph TD</code></pre>`,
            `<figure class="include-note" data-note-id="n1" data-box-size="full">&nbsp;</figure>`
        ];
        const embeds = blocks.join("");
        mixed.setData(`<p>a</p>${embeds}`);

        mixed.execute("selectAll");
        mixed.execute("textPartLanguage", { languageCode: "fr" });
        expect(mixed.getData()).toBe(`<p><span lang="fr" dir="ltr">a</span></p>${embeds}`);
        mixed.execute("textPartLanguage");
        expect(mixed.getData()).toBe(`<p>a</p>${embeds}`);

        for (const [ index, block ] of blocks.entries()) {
            const embed = mixed.model.document.getRoot()?.getChild(index + 1) ?? null;
            mixed.model.change((writer) => writer.setSelection(embed, "on"));
            expect(command?.isEnabled, block).toBe(false);
        }

        // Other applications save the language of a text around its blocks.
        for (const block of blocks) {
            mixed.setData(`<span lang="fr" dir="ltr">${block}</span>`);
            expect(mixed.getData()).toBe(block);
        }
    });

    describe("extended code blocks", () => {
        it("loads a code block of any language as an embed, and saves it back", () => {
            const source = "def a():\n    pass";
            const html = `<pre><code class="language-text-x-python">${source}</code></pre>`;

            // Version 0.107 saved a class and the settings of the embed.
            for (const saved of [ html, html.replace("<pre>", `<pre class="extended-code-block"`
                + ` data-box-size="full" data-hide-title="true" data-editable="true">`) ]) {
                editor.setData(saved);

                const embed = getEmbed();
                expect(isExtendedCodeBlock(editor, embed)).toBe(true);
                expect([
                    "sourceLanguage", "source", "boxSize", "hideTitle", "editable", "displayMode"
                ].map((name) => embed.getAttribute(name)))
                    .toEqual([ "text-x-python", source, "full", true, true, undefined ]);
                expect(editor.getData()).toBe(html);
            }

            editor.setData(`<pre><code class="language-mermaid">a</code></pre>`);
            expect(isExtendedCodeBlock(editor, getEmbed())).toBe(false);
        });

        it("leaves the language of a code block without a known one to be detected", () => {
            const auto = `<pre><code class="language-${MIME_TYPE_AUTO}">a</code></pre>`;
            editor.setData(`<pre><code>a</code></pre>`
                + `<pre><code class="hljs">a</code></pre>`
                + `<pre><code class="hljs language-js">a</code></pre>`);
            expect(editor.getData()).toBe(auto + auto + auto);

            // A later version can have set a language that this one does not know.
            const later = `<pre><code class="language-text-x-later">a</code></pre>`;
            editor.setData(later + later.replace("language-", "hljs language-"));
            expect(editor.getData()).toBe(later + later);
        });

        it("saves the settings that a code block at its defaults has not", () => {
            const blocks = [
                `<pre style="--include-note-width:30em;" data-box-size="resizable"`
                    + ` data-position="left" data-hide-title="true" data-editable="true">`,
                `<pre data-box-size="resizable" data-hide-title="true" data-code-tab-width="2">`,
                `<pre data-box-size="full" data-hide-title="true">`,
                `<pre data-code-wrap-lines="true" data-code-line-numbers="false">`
            ].map((pre) => `${pre}<code class="language-text-x-python">x</code></pre>`);

            for (const html of blocks) {
                editor.setData(html);
                expect(editor.getData()).toBe(html);
            }
        });

        it("saves the links and icons in code as loaded, until the code changes", async () => {
            const sanitizeHtml = vi.fn((html: string) => html.replace(` onclick="x()"`, ""));
            const rich = await createTestEditor([
                Essentials, Paragraph, Widget, ContentEmbed, ReferenceLink, InlineIconEditing,
                LinkEmbedEditing, Footnotes
            ], {
                contentEmbed: { inlineLanguages: [], loadInline: loadInlineEmbed, sanitizeHtml }
            });
            const wrap = (code: string) =>
                `<pre><code class="language-text-x-python">${code}</code></pre>`;
            const objects = [
                [ `<a class="reference-link" href="#root/abc">My  note</a>`, "My  note" ],
                [ `<span class="tn-icon bx bx-star"></span>`, "" ],
                [ `<span class="link-mention" data-url="https://example.com"></span>`, "" ],
                [ `<span class="footnote-reference" data-footnote-reference=""`
                    + ` data-footnote-index="1" data-footnote-id="f1"><sup><a href="#fnf1">[1]</a>`
                    + `</sup></span>`, "[1]" ]
            ];

            for (const [ object, text ] of objects) {
                const html = wrap(`if a &lt; b:\n    x  =  ${object}\n`);
                rich.setData(html);
                const embed = rich.model.document.getRoot()?.getChild(0) as ModelElement;
                expect(embed.getAttribute("source")).toBe(`if a < b:\n    x  =  ${text}\n`);
                expect(rich.getData()).toBe(html);

                const source = loadInlineEmbed.mock.lastCall?.[0] as InlineEmbedSource;
                source.setSource("changed");
                expect(rich.getData()).toBe(wrap("changed"));
                // The same code again, as after an undo.
                source.setSource(`if a < b:\n    x  =  ${text}\n`);
                expect(rich.getData()).toBe(html);
            }

            // Formatting is no part of the code, and what the page runs is not kept.
            sanitizeHtml.mockClear();
            rich.setData(wrap(`<span class="hljs-keyword">if</span> <b>a</b><br>b`));
            expect(rich.getData()).toBe(wrap("if a\nb"));
            expect(sanitizeHtml).not.toHaveBeenCalled();
            rich.setData(wrap(`<a class="reference-link" href="#root/abc" onclick="x()">A</a>`));
            expect(rich.getData()).toBe(wrap(`<a class="reference-link" href="#root/abc">A</a>`));
        });

        it("saves the text of a link in code without a host that sanitizes it", async () => {
            const bare = await createTestEditor([
                Essentials, Paragraph, Widget, ContentEmbed, ReferenceLink
            ]);
            const block = (code: string) =>
                `<pre><code class="language-text-plain">${code}</code></pre>`;

            bare.setData(block(`<a class="reference-link" href="#root/abc">A</a>`));
            expect(bare.getData()).toBe(block("A"));
        });

        it("marks the box of the editing view, and none of a diagram", () => {
            editor.setData(`<pre><code class="language-text-x-python">x</code></pre>`
                + `<pre><code class="language-mermaid">a</code></pre>`);

            const figures = editor.editing.view.getDomRoot()?.querySelectorAll("figure") ?? [];
            expect([ ...figures ].map((figure) => figure.classList.contains("extended-code-block")))
                .toEqual([ true, false ]);
            expect(figures[0]?.dataset.language).toBe("text-x-python");
        });

        it("changes the language through the code view command", () => {
            editor.setData(`<pre><code class="language-text-plain">x</code></pre>`);
            editor.model.change((writer) => writer.setSelection(getEmbed(), "on"));

            editor.execute(CODE_VIEW_COMMAND_NAME, { language: "text/x-c++src" });
            expect(getEmbed().getAttribute("sourceLanguage")).toBe("text-x-c-src");
            expect(getEmbed().getAttribute("codeLanguage")).toBeUndefined();
            expect(getLoadedSource().language).toBe("text-x-c-src");
            const figure = editor.editing.view.getDomRoot()?.querySelector("figure");
            expect(figure?.dataset.language).toBe("text-x-c-src");
            expect(editor.getData()).toContain(`<code class="language-text-x-c-src">x</code>`);

            // An extended code block always has a language.
            editor.execute(CODE_VIEW_COMMAND_NAME, { language: null });
            expect(getEmbed().getAttribute("sourceLanguage")).toBe("text-x-c-src");
        });

        it("inserts an embed of the box size given", () => {
            setModelData(editor.model, "<paragraph>[]</paragraph>");

            editor.execute(INSERT_INLINE_EMBED_COMMAND, {
                language: "text-x-python", source: "", boxSize: "full"
            });

            const embed = editor.model.document.selection.getSelectedElement();
            expect(embed?.getAttribute("boxSize")).toBe("full");
            expect(editor.getData())
                .toBe(`<pre><code class="language-text-x-python"></code></pre>`);
        });

        it("keeps the block ID on the <code>, where a code block of CKEditor has it", async () => {
            const referenced = await createTestEditor([
                Essentials, Paragraph, Widget, ContentEmbed, BlockReferenceEditing
            ], {
                contentEmbed: { inlineLanguages: [ "mermaid" ], loadInline: loadInlineEmbed }
            });
            const html = `<pre><code class="language-text-x-python"`
                + ` data-trilium-block-id="b1">x</code></pre>`;
            referenced.setData(html);
            expect(referenced.getData()).toBe(html);

            // An earlier version saved the block ID on the <pre>, also of a diagram.
            referenced.setData(`<pre data-trilium-block-id="b1">`
                + `<code class="language-text-x-python">x</code></pre>`
                + `<pre data-trilium-block-id="b:2"><code class="language-mermaid">a</code></pre>`);
            expect(referenced.getData()).toContain(html);
            expect(referenced.getData()).toContain(`<code class="language-mermaid">a</code>`);
        });

        it("keeps a code block in its list item, and a diagram out of it", async () => {
            const listed = await createTestEditor([
                Essentials, Paragraph, Widget, List, ContentEmbed
            ], {
                contentEmbed: { inlineLanguages: [ "mermaid" ], loadInline: loadInlineEmbed }
            });
            const html = `<ol><li><p>one</p><pre><code class="language-text-x-python">x</code>`
                + `</pre></li><li>two</li></ol>`;

            listed.setData(html);
            expect(getModelData(listed.model, { withoutSelection: true }))
                .toMatch(/<contentEmbed [^>]*listItemId="[^>]*source="x"/);
            expect(listed.getData().replace(/ data-list-item-id="[^"]*"/g, "")).toBe(html);

            listed.setData(
                `<ul><li>one<pre><code class="language-mermaid">a</code></pre></li></ul>`);
            const model = getModelData(listed.model, { withoutSelection: true });
            expect(model).toMatch(/<contentEmbed [^>]*sourceLanguage="mermaid"/);
            expect(model).not.toMatch(/<contentEmbed [^>]*listItemId/);
        });

        it("writes the source that the host holds back before a copy", async () => {
            let source: InlineEmbedSource | undefined;
            const plugins = [ Essentials, Paragraph, Widget, ContentEmbed ];
            const copying = await createTestEditor(plugins, {
                contentEmbed: {
                    inlineLanguages: [],
                    loadInline: (loaded) => {
                        source = loaded;
                    },
                    flushInline: () => source?.setSource("y")
                }
            });
            copying.setData(`<pre><code class="language-text-plain">x</code></pre>`);
            const embed = copying.model.document.getRoot()?.getChild(0);
            if (!embed) throw new Error("Expected an embed.");
            copying.model.change((writer) => writer.setSelection(embed, "on"));

            const copied = new Map<string, string>();
            copying.editing.view.document.fire("copy", {
                dataTransfer: { setData: (type: string, data: string) => copied.set(type, data) },
                preventDefault: () => {},
                method: "copy"
            });

            expect(copied.get("text/html")).toContain(`<code class="language-text-plain">y</code>`);
            expect(copied.get("text/plain")).toBe("y");
        });
    });
});
