import {
    ButtonView, type Command, type CommandExecuteEvent, type DecoratedMethodEvent, DomEmitterMixin,
    type DowncastAttributeEvent, type EditingView, EmojiPicker, EmojiRepository,
    type InsertTextCommandOptions, type Locale, type ModelElement, Plugin, SelectionObserver,
    SpecialCharacters
} from "ckeditor5";

import InsertDateTimePlugin, {
    COMMAND_NAME as DATE_TIME_COMMAND, formatNow
} from "../insert_date_time.js";
import { COMMAND_NAME as MEDIA_COMMAND } from "../insert_media.js";
import {
    COMMAND_NAME as CONTENT_EMBED_COMMAND, getContentEmbedDom, getEmbedToReplace,
    isEmbedAcceptingText
} from "./content_embed.js";
import { INSERT_INLINE_EMBED_COMMAND } from "./inline_source.js";

/** The commands that insert a block, in place of the selected one. */
const BLOCK_COMMANDS = [
    "horizontalLine", "pageBreak", "insertTable", "insertImage", "uploadImage", "insertTemplate",
    CONTENT_EMBED_COMMAND, INSERT_INLINE_EMBED_COMMAND, MEDIA_COMMAND
];

/**
 * Where the insert commands insert: in the text, in the content of the selected embed, which takes
 * only text, or nowhere.
 */
export type InsertTarget = "text" | "content" | "none";

/**
 * Keeps the insert commands from replacing the selected embed. The commands that insert a block are
 * off while an embed is selected. The commands that insert text pass it to the content of the
 * embed, if that has the caret and sets `acceptsText`, and are off otherwise.
 *
 * The content handles two events that the plugin dispatches on its content box: `insertText`, with
 * the text as `detail`, and `restoreFocus`, when the toolbar or a dialog gives the focus back. The
 * text editor would take the focus otherwise, and replace the embed with the next text typed. For
 * content that cannot take the focus back, the text editor does, and the embed stays selected.
 */
export default class ContentEmbedInsert extends Plugin {

    declare public insertTarget: InsertTarget;
    /** The content box that has the caret, also while the toolbar or a dialog has the focus. */
    private caretBox: HTMLElement | null = null;
    private readonly domEmitter = new (DomEmitterMixin())();

    static get requires() {
        return [ EmojiPicker, InsertDateTimePlugin, SpecialCharacters ] as const;
    }

    static get pluginName() {
        return "ContentEmbedInsert" as const;
    }

    init() {
        const { editor } = this;
        const { editing: { downcastDispatcher, view }, model, ui } = editor;
        this.set("insertTarget", "text");

        // Runs during a change: a drop moves the selection and uploads the image in the same one.
        this.listenTo(model.document.selection, "change:range", () => this.update());
        // Fires after each change of the view, and once the content registers its tools.
        this.listenTo(ui, "update", () => this.update());

        this.domEmitter.listenTo(document, "focusin", (_evt, { target }: FocusEvent) => {
            if (this.isInRoot(target)) {
                const isCaret = target instanceof HTMLElement && target.isContentEditable;
                this.setCaretBox(isCaret ? this.getContentBox(target) : null);
            }
        });
        this.domEmitter.listenTo(document, "mousedown", (_evt, { target }: MouseEvent) => {
            // A press outside the content moves the caret out of it.
            if (this.isInRoot(target) && !this.getContentBox(target)) this.setCaretBox(null);
        }, { useCapture: true });
        // Another box size loads the content again, without its caret. The event also fires for an
        // embed that is inserted, or moved with its content, but without an old value.
        this.listenTo<DowncastAttributeEvent<ModelElement>>(
            downcastDispatcher, "attribute:boxSize:contentEmbed", (_evt, { attributeOldValue }) => {
                if (attributeOldValue) this.setCaretBox(null);
            });
        // The toolbar and the dialogs call it to give the focus back.
        view.decorate("focus");
        this.listenTo<DecoratedMethodEvent<EditingView, "focus">>(view, "focus", (evt) => {
            if (this.restoreFocus()) {
                evt.stop();
            } else if (!this.isPageSelectionInText()) {
                // The browser puts its caret at the start of the note, and the view reads it if
                // an earlier change of the selection of the page is still pending.
                //@ts-expect-error: We are accessing a private field.
                view.getObserver(SelectionObserver)?._pendingSelectionChange.clear();
            }
        }, { priority: "high" });

        this.on("change:insertTarget", () => {
            for (const name of BLOCK_COMMANDS) {
                this.setDisabled(name, this.insertTarget !== "text");
            }
            this.setDisabled(DATE_TIME_COMMAND, this.insertTarget === "none");
        });
        this.passText<{ format?: string }>(DATE_TIME_COMMAND,
            (options) => formatNow(editor, options?.format));
        // Typing passes the selection or the range that it replaces.
        this.passText<InsertTextCommandOptions>("insertText",
            (options) => options?.selection || options?.range ? undefined : options?.text ?? "");

        // These replace the buttons of CKEditor, which follow only the selection of the text.
        ui.componentFactory.add("emoji", (locale) => this.createEmojiButton(locale));
        ui.componentFactory.add("specialCharacters",
            (locale) => this.createSpecialCharactersButton(locale));
    }

    override destroy() {
        this.domEmitter.stopListening();
        super.destroy();
    }

    /** Sets `insertTarget` from the selection, the caret and the tools of the selected embed. */
    private update() {
        const { editor } = this;
        const embed = getEmbedToReplace(editor);
        if (!embed) {
            this.insertTarget = "text";
            return;
        }

        const hasCaret = !!getContentEmbedDom(editor, embed)?.contains(this.caretBox);
        const isAccepted = hasCaret && !editor.isReadOnly && isEmbedAcceptingText(editor, embed);
        this.insertTarget = isAccepted ? "content" : "none";
    }

    private setCaretBox(box: HTMLElement | null) {
        this.caretBox = box;
        this.update();
    }

    /**
     * Gives the content its focus back, in place of the text editor. Returns `false` if the caret
     * is not in the content, or leaves it: the focus is still in the text editor then.
     */
    private restoreFocus() {
        const focused = document.activeElement;
        if (this.insertTarget !== "content" || this.isInRoot(focused)) return false;

        // Runs after the command, which can open a dialog, close the menu or remove the embed.
        queueMicrotask(() => {
            const { activeElement, body } = document;
            if (activeElement !== focused && activeElement !== body) return;
            if (this.insertTarget === "content") {
                this.caretBox?.dispatchEvent(new CustomEvent("restoreFocus", { bubbles: true }));
            } else {
                this.editor.editing.view.focus();
            }
        });
        return true;
    }

    /**
     * Makes the command `name` pass the text that `getText` returns to the content of the selected
     * embed. The command runs as usual while no embed is selected and for `undefined`.
     */
    private passText<T>(name: string, getText: (options: T | undefined) => string | undefined) {
        // Always registered: `requires` loads the plugins of the two commands.
        const command = this.editor.commands.get(name) as Command;
        this.listenTo<CommandExecuteEvent>(command, "execute", (evt, [ options ]: unknown[]) => {
            if (this.insertTarget === "text") return;
            const text = getText(options as T | undefined);
            if (text === undefined) return;

            evt.stop();
            if (this.insertTarget === "content") {
                const event = new CustomEvent("insertText", { bubbles: true, detail: text });
                this.caretBox?.dispatchEvent(event);
            }
        }, { priority: "high" });
    }

    private setDisabled(name: string, isDisabled: boolean) {
        const command = this.editor.commands.get(name);
        if (isDisabled) {
            command?.forceDisabled(ContentEmbedInsert.pluginName);
        } else {
            command?.clearForceDisabled(ContentEmbedInsert.pluginName);
        }
    }

    /** The button of `EmojiPicker`, on also while the content of an embed takes the emoji. */
    private createEmojiButton(locale: Locale) {
        const { plugins, ui } = this.editor;
        const source = ui.componentFactory.create("menuBar:emoji") as ButtonView;
        const button = createToolbarButton(source, locale);
        button.bind("isEnabled").to(source, "isEnabled", this, "insertTarget",
            plugins.get(EmojiRepository), "isRepositoryReady",
            (isEnabled, insertTarget, isReady) =>
                insertTarget === "content" ? !!isReady : isEnabled);
        button.on("execute", () => {
            if (this.insertTarget === "content") {
                // The button of CKEditor scrolls to the selection first: to the top of the embed.
                plugins.get(EmojiPicker).showUI();
            } else {
                source.fire("execute");
            }
        });
        return button;
    }

    /** The button of `SpecialCharacters`, off while nothing takes the characters. */
    private createSpecialCharactersButton(locale: Locale) {
        const source = this.editor.ui.componentFactory
            .create("menuBar:specialCharacters") as ButtonView;
        const button = createToolbarButton(source, locale);
        button.bind("isEnabled").to(source, "isEnabled", this, "insertTarget",
            (isEnabled, insertTarget) => isEnabled && insertTarget !== "none");
        button.delegate("execute").to(source);
        return button;
    }

    /** Whether the selection of the page is in the text of this editor, not in an embed. */
    private isPageSelectionInText() {
        const { view } = this.editor.editing;
        const node = document.getSelection()?.anchorNode ?? null;
        return !!view.getDomRoot()?.contains(node)
            && !view.getObserver(SelectionObserver)?.checkShouldIgnoreEventFromTarget(node);
    }

    private isInRoot(target: EventTarget | null): target is Element {
        return target instanceof Element
            && !!this.editor.editing.view.getDomRoot()?.contains(target);
    }

    /** The content box of the embed in this editor that `element` is in, or `null`. */
    private getContentBox(element: Element) {
        const box = element.closest<HTMLElement>(".include-note-content");
        return this.isInRoot(box) ? box : null;
    }

}

/** A button of a toolbar with the look of `source`, a button of the menu bar. */
function createToolbarButton(source: ButtonView, locale: Locale) {
    const button = new ButtonView(locale);
    button.set({ label: source.label, icon: source.icon, isToggleable: true, tooltip: true });
    button.bind("isOn").to(source);
    return button;
}

declare module "ckeditor5" {
    interface PluginsMap {
        [ContentEmbedInsert.pluginName]: ContentEmbedInsert;
    }
}
