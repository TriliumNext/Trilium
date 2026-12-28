import {
    EXTENDED_CODE_BLOCK_DEFAULT_LANGUAGE
} from "@triliumnext/commons/src/lib/content_embeds.js";
import { MIME_TYPE_AUTO } from "@triliumnext/commons/src/lib/mime_type.js";
import {
    CodeBlockCommand, CodeBlockUI, type DowncastAttributeEvent, type Editor, first, type Model,
    type ModelElement, Plugin
} from "ckeditor5";

import CopyToClipboardButton, { createCopyToClipboardButton } from "../copy_to_clipboard_button.js";
import ContentEmbed from "./content_embed.js";
import ContentEmbedInlineSource, {
    getSelectedExtendedCodeBlock, getViewText, isExtendedCodeBlock
} from "./inline_source.js";

/** The button of the embed toolbar that copies the code of the selected extended code block. */
export const EXTENDED_CODE_BLOCK_COPY_BUTTON = "extendedCodeBlockCopy";

/**
 * Extended code blocks: the code blocks of a text note, which the host shows and edits in its code
 * editor, inside an embed. `ContentEmbedInlineSource` loads and saves each one as a
 * `<pre><code class="language-…">`. The `codeBlock` command makes one, and a block saved as
 * `MIME_TYPE_AUTO` takes the language that the host detects.
 *
 * The plugin stands in for `CodeBlock` of CKEditor, and keeps its toolbar button, `CodeBlockUI`.
 */
export default class ExtendedCodeBlock extends Plugin {
    /** Whether the selection is on an extended code block. */
    declare public isSelected: boolean;

    private readonly command: ExtendedCodeBlockCommand;

    static get requires() {
        return [ ContentEmbed, CodeBlockUI, CopyToClipboardButton ] as const;
    }

    static get pluginName() {
        return "ExtendedCodeBlock" as const;
    }

    constructor(editor: Editor) {
        super(editor);

        this.set("isSelected", false);
        // `CodeBlockUI` reads the languages and the command as it initializes, before this plugin.
        editor.config.define("codeBlock", { languages: [] });
        this.command = new ExtendedCodeBlockCommand(editor);
        editor.commands.add("codeBlock", this.command);
    }

    init() {
        const editor = this.editor;

        // Runs before `WidgetToolbarRepository` positions the toolbar from its width.
        this.listenTo(editor.ui, "update", () => {
            this.isSelected = !!getSelectedExtendedCodeBlock(editor);
        }, { priority: "high" });

        editor.ui.componentFactory.add(EXTENDED_CODE_BLOCK_COPY_BUTTON, (locale) => {
            const button = createCopyToClipboardButton(editor, locale);
            button.bind("isVisible").to(this, "isSelected");
            return button;
        });

        // Fires for the language of an inserted block too, with no old value.
        editor.editing.downcastDispatcher.on<DowncastAttributeEvent<ModelElement>>(
            "attribute:language:contentEmbed",
            (_evt, data) => {
                const { attributeNewValue: language, attributeOldValue: oldLanguage } = data;
                if (language === MIME_TYPE_AUTO) {
                    void this.detectLanguage(data.item);
                } else if (typeof language === "string" && typeof oldLanguage === "string"
                    && oldLanguage !== MIME_TYPE_AUTO && isExtendedCodeBlock(editor, data.item)) {
                    // A language that the user set: a detected one replaces `MIME_TYPE_AUTO`.
                    this.command.language = language;
                }
            }
        );
    }

    /**
     * Sets the language that the host detects in the code of `codeBlock`, saved as
     * `MIME_TYPE_AUTO`, outside the undo stack. Code that reads as no language is plain text. The
     * note saves the language, so the detection runs once for each block.
     */
    private async detectLanguage(codeBlock: ModelElement) {
        const editor = this.editor;
        const detect = editor.config.get("contentEmbed")?.detectLanguage;
        if (!detect || editor.isReadOnly) {
            return;
        }

        const code = codeBlock.getAttribute("source") as string | undefined ?? "";
        const language = await detect(code) ?? EXTENDED_CODE_BLOCK_DEFAULT_LANGUAGE;
        const root = codeBlock.root;
        if (editor.state === "destroyed" || !root.is("rootElement")
            || root.rootName === "$graveyard"
            || codeBlock.getAttribute("language") !== MIME_TYPE_AUTO) {
            return;
        }
        editor.model.enqueueChange({ isUndoable: false }, (writer) => {
            writer.setAttribute("language", language, codeBlock);
        });
    }
}

/**
 * Turns the selected text blocks into extended code blocks, one for each run of sibling blocks, and
 * has the first take the focus.
 */
class ExtendedCodeBlockCommand extends CodeBlockCommand {
    /** The language of a new block: the one set last on a block, as a code block language. */
    language = EXTENDED_CODE_BLOCK_DEFAULT_LANGUAGE;

    override refresh() {
        // The selection is never inside the code, which the code editor of the host holds.
        this.value = false;
        this.isEnabled = !!first(getReplaceableBlocks(this.editor.model));
    }

    override execute(options: { language?: string; usePreviousLanguageChoice?: boolean } = {}) {
        const editor = this.editor;
        const model = editor.model;
        const language = options.language || this.language;
        const blocks = [ ...getReplaceableBlocks(model) ];
        const isFence = blocks.length === 1 && isFenceTyped(editor, blocks[0], !!options.usePreviousLanguageChoice);

        this.language = language;
        model.change((writer) => {
            const codeBlocks = getSiblingRuns(blocks).map((run) => {
                const codeBlock = writer.createElement("contentEmbed", {
                    language,
                    source: isFence ? getCode(editor, run[0]).slice(CODE_FENCE.length)
                        : run.map((block) => getCode(editor, block)).join("\n"),
                    boxSize: "full",
                    hideTitle: true,
                    editable: true
                });
                writer.insert(codeBlock, run[0], "before");
                // A block of a list item stays one, and a referenced block keeps its ID.
                for (const [ name, value ] of run[0].getAttributes()) {
                    if (model.schema.checkAttribute(codeBlock, name)) {
                        writer.setAttribute(name, value, codeBlock);
                    }
                }
                for (const block of run) {
                    writer.remove(block);
                }
                return codeBlock;
            });
            editor.plugins.get(ContentEmbedInlineSource).focusOnLoad(codeBlocks[0]);
            writer.setSelection(codeBlocks[0], "on");
        });
        editor.editing.view.scrollToTheSelection();
    }
}

/** The selected blocks that an embed can replace. An object, such as another embed, is none. */
function* getReplaceableBlocks(model: Model) {
    const { document, schema } = model;
    for (const block of document.selection.getSelectedBlocks()) {
        if (!schema.isLimit(block)
            && schema.checkChild(model.createPositionBefore(block), "contentEmbed")) {
            yield block;
        }
    }
}

/**
 * `blocks`, in document order, as the runs of blocks that follow each other in one parent and in
 * one list item, or outside a list.
 */
function getSiblingRuns(blocks: ModelElement[]) {
    const runs: ModelElement[][] = [];
    for (const block of blocks) {
        const run = runs.at(-1);
        const last = run?.at(-1);
        if (run && last?.nextSibling === block
            && last.getAttribute("listItemId") === block.getAttribute("listItemId")) {
            run.push(block);
        } else {
            runs.push([ block ]);
        }
    }
    return runs;
}

/** The text of `block` as code: a soft break is a line break, and a link to a note its title. */
function getCode(editor: Editor, block: ModelElement) {
    return getViewText(editor.data.toView(block));
}

/** The fence the autoformat of CKEditor opens a code block with. */
const CODE_FENCE = "```";

/**
 * Whether the caret follows a fence at the start of the block. Autoformat can run with text
 * after the caret, and replaces the block before CKEditor's live range removes the fence.
 */
function isFenceTyped(editor: Editor, block: ModelElement, isAutoformat: boolean) {
    const selection = editor.model.document.selection;
    const caret = selection.getFirstPosition();
    return selection.isCollapsed && !!caret && caret.parent === block && caret.offset === CODE_FENCE.length
        && (isAutoformat ? getCode(editor, block).startsWith(CODE_FENCE) : getCode(editor, block) === CODE_FENCE);
}

declare module "ckeditor5" {
    interface PluginsMap {
        [ExtendedCodeBlock.pluginName]: ExtendedCodeBlock;
    }
}
