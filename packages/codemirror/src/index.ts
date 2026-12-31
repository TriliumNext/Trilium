import {
    defaultKeymap, history, historyKeymap, indentLess, indentMore, isolateHistory
} from "@codemirror/commands";
import { EditorView, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers, placeholder, runScopeHandlers, tooltips, ViewPlugin, ViewUpdate, type EditorViewConfig, KeyBinding } from "@codemirror/view";
import {
    defaultHighlightStyle, syntaxHighlighting, indentUnit, bracketMatching, foldGutter, codeFolding
} from "@codemirror/language";
import {
    Compartment, countColumn, EditorSelection, EditorState, Prec, StateEffect, Transaction,
    type Extension, type Text
} from "@codemirror/state";
import { highlightSelectionMatches } from "@codemirror/search";
import { autocompletion, completionStatus, type CompletionSource } from "@codemirror/autocomplete";
import { indentationMarkers } from "@replit/codemirror-indentation-markers";
import {
    addStatistics, countText, type TextStatistics
} from "@triliumnext/commons/src/lib/text_statistics.js";
import { loadLanguageExtension } from "./syntax_highlighting.js";
import { tokenRangeField, tokenRangesEffect, type TokenRange } from "./token_ranges.js";
import arrowKeyScrolling from "./extensions/arrow_key_scrolling.js";
import smartIndentWithTab from "./extensions/custom_tab.js";
import type { ThemeDefinition } from "./color_themes.js";
import { createSearchHighlighter, SearchHighlighter, searchMatchHighlightTheme } from "./find_replace.js";
import { isInHostSelection, selectInHost, selectOutsideHost } from "./extensions/host_selection.js";
import { isHostedCompletionShown } from "./extensions/hosted_completion.js";
import instantScroll from "./extensions/instant_scroll.js";
import type SharedHistory from "./shared_history.js";
import {
    buildTypeCompletion, type ScriptApiContext, type TypeCompleter
} from "./type_completion/index.js";

export { default as ColorThemes, type ThemeDefinition, type ThemeVariant, getThemeById } from "./color_themes.js";
export {
    default as SharedHistory, type HostHistory, type HostHistoryStep
} from "./shared_history.js";
export {
    hasSelectedText, runLineOperation, runTextTransform, type TextToolTarget
} from "./text_tools.js";
export {
    isScriptMime, type ScriptApiContext, SCRIPT_MIME_BACKEND, SCRIPT_MIME_FRONTEND,
    type TypeCompletionEntry
} from "./type_completion/index.js";
export { triliumLogHighlighter } from "./extensions/trilium_log_highlighter.js";
export { readRanges, tokenRangeField, type TokenRange } from "./token_ranges.js";

// Custom keymap to prevent Ctrl+Enter from inserting a newline
// This allows the parent application to handle the shortcut (e.g., for "Run Active Note")
const preventCtrlEnterKeymap: readonly KeyBinding[] = [
    {
        key: "Ctrl-Enter",
        mac: "Cmd-Enter",
        run: () => true, // Return true to mark event as handled, preventing default newline insertion
        preventDefault: true
    }
];

// Lint diagnostics (e.g. the TypeScript script linter or the Mermaid linter) can produce very
// long messages; without a width cap and wrapping the tooltip overflows the editor and gets
// clipped at the edges. `.cm-tooltip-lint` is the diagnostics list shared by both the gutter
// tooltip (where it also carries `.cm-tooltip`) and the inline hover tooltip (where it's nested
// inside a `.cm-tooltip-hover` wrapper), so targeting it directly covers both.
const lintTooltipTheme = EditorView.baseTheme({
    ".cm-tooltip-lint": {
        maxWidth: "min(40em, 90vw)"
    },
    ".cm-diagnostic": {
        whiteSpace: "pre-wrap",
        overflowWrap: "anywhere"
    }
});

// Chromium maps `autocomplete="off"` on the focused element to Android's
// `TYPE_TEXT_FLAG_NO_SUGGESTIONS`, which is what stops Gboard from offering word completions and
// rewriting what was typed. The `spellcheck`, `autocorrect` and `writingsuggestions` attributes
// CodeMirror already sets reach no equivalent flag, so the on-screen keyboard ignores them.
const noKeyboardSuggestions = EditorView.contentAttributes.of({ autocomplete: "off" });

// CodeMirror sets `autocorrect="off"` and `autocapitalize="off"` on every editor it builds, which
// suits code. An editor holding prose overrides both, since `contentAttributes` is merged in after
// those defaults, so the on-screen keyboard capitalizes sentences and fixes typos again.
const proseKeyboardAttributes = EditorView.contentAttributes.of({
    autocorrect: "on",
    autocapitalize: "sentences"
});

type ContentChangedListener = () => void;

export interface EditorConfig {
    parent: HTMLElement;
    /** The text that the editor starts with, outside the undo history. */
    doc?: string;
    placeholder?: string;
    lineWrapping?: boolean;
    /** Whether to show the line numbers in the gutter. Defaults to true. */
    lineNumbers?: boolean;
    vimKeybindings?: boolean;
    readOnly?: boolean;
    /**
     * Whether the arrow keys scroll the code while the editor is read-only, instead of moving its
     * hidden cursor. Defaults to false.
     */
    hasArrowKeyScrolling?: boolean;
    /** Disables some of the nice-to-have features (bracket matching, syntax highlighting, indentation markers) in order to improve performance. */
    preferPerformance?: boolean;
    tabIndex?: number;
    /** The number of spaces used for indentation (also used as the tab display width). Defaults to 4. */
    indentSize?: number;
    /** If true, indent using a tab character instead of spaces. Defaults to false. */
    useTabs?: boolean;
    /**
     * Lets an on-screen keyboard offer word completions, correct typos and capitalize sentences.
     * Defaults to false, which suits code; an editor holding prose, such as the Markdown note
     * type, sets it to true.
     */
    allowKeyboardSuggestions?: boolean;
    /**
     * Whether a script gets the completions, hover docs and diagnostics of a TypeScript language
     * service, which takes tens of megabytes per editor. Defaults to true.
     */
    hasLanguageService?: boolean;
    /** Translations of the texts of CodeMirror, by the English text. */
    phrases?: Record<string, string>;
    onContentChanged?: ContentChangedListener;
}

/** An end of the document, where the cursor enters or leaves the editor. */
export type DocumentEdge = "start" | "end";

/** Where the cursor is, with the line and the column both counted from 1. */
export interface CursorPosition {
    line: number;
    /** The column as displayed, with a tab as wide as the tab size. */
    column: number;
    /** The number of selected characters, all ranges of the selection together. */
    selectionLength: number;
}

function buildIndentUnit(indentSize: number, useTabs: boolean) {
    return useTabs ? "\t" : " ".repeat(indentSize);
}

export default class CodeMirror extends EditorView {

    private config: EditorConfig;
    private languageCompartment: Compartment;
    private historyCompartment: Compartment;
    private editabilityCompartment: Compartment;
    private themeCompartment: Compartment;
    private lineWrappingCompartment: Compartment;
    private lineNumbersCompartment: Compartment;
    private hasLineNumbers: boolean;
    private keyboardSuggestionsCompartment: Compartment;
    private indentUnitCompartment: Compartment;
    private searchHighlightCompartment: Compartment;
    private typeCompletionCompartment: Compartment;
    private completionSourceCompartment: Compartment;
    private vimCompartment: Compartment;
    private hasVimKeybindings: boolean;
    private searchPlugin?: SearchHighlighter | null;
    /** The highlighter that the latest search installed. */
    private latestSearchHighlighter: ReturnType<typeof createSearchHighlighter> | null = null;
    private sharedHistory: SharedHistory | null = null;
    private namedCompartments = new Map<string, Compartment>();
    /** Named completion sources aggregated into the editor's single autocompletion. */
    private completionSources = new Map<string, CompletionSource>();
    /** The language service's completions for the current MIME type, or null where it has none. */
    private typeCompleter: TypeCompleter | null = null;
    /** Monotonic token guarding against out-of-order async type-completion updates. */
    private typeCompletionToken = 0;
    /** The latest type-completion build, which a request for the same MIME type and context joins. */
    private typeCompletionBuild: { key: string; done: Promise<void> } | null = null;
    /** Current MIME type, retained so the type completion can be rebuilt when only the api context changes. */
    private currentMime: string | null = null;
    /** Per-note context tuning the script `api` surface (e.g. custom-request-handler members). */
    private scriptApiContext: ScriptApiContext = {};

    constructor(config: EditorConfig) {
        const languageCompartment = new Compartment();
        const historyCompartment = new Compartment();
        const editabilityCompartment = new Compartment();
        const themeCompartment = new Compartment();
        const lineWrappingCompartment = new Compartment();
        const lineNumbersCompartment = new Compartment();
        const keyboardSuggestionsCompartment = new Compartment();
        const indentUnitCompartment = new Compartment();
        const searchHighlightCompartment = new Compartment();
        const typeCompletionCompartment = new Compartment();
        const completionSourceCompartment = new Compartment();
        const vimCompartment = new Compartment();

        let extensions: Extension[] = [
            vimCompartment.of([]),
            languageCompartment.of(noExtension),
            lineWrappingCompartment.of(config.lineWrapping ? EditorView.lineWrapping : noExtension),
            keyboardSuggestionsCompartment.of(config.allowKeyboardSuggestions ? proseKeyboardAttributes : noKeyboardSuggestions),
            searchMatchHighlightTheme,
            lintTooltipTheme,
            tooltips({ parent: getTooltipHost() }),
            instantScroll,
            EditorState.phrases.of(config.phrases ?? {}),
            searchHighlightCompartment.of([]),
            typeCompletionCompartment.of([]),
            completionSourceCompartment.of([]),
            highlightActiveLine(),
            lineNumbersCompartment.of(buildLineNumbers(config.lineNumbers !== false)),
            themeCompartment.of([
                syntaxHighlighting(defaultHighlightStyle, { fallback: true })
            ]),
            indentUnitCompartment.of([
                indentUnit.of(buildIndentUnit(config.indentSize ?? 4, !!config.useTabs)),
                EditorState.tabSize.of(config.indentSize ?? 4)
            ]),
            keymap.of([
                ...preventCtrlEnterKeymap,
                ...defaultKeymap,
                ...historyKeymap,
                ...smartIndentWithTab
            ])
        ]

        if (!config.preferPerformance) {
            extensions = [
                ...extensions,
                highlightSelectionMatches(),
                bracketMatching(),
                unfocusedBracketsTheme,
                codeFolding(),
                foldGutter({
                    markerDOM: (isExpanded) => buildFoldMarker(isExpanded, config.phrases)
                }),
                foldMarkerTheme,
                sharedIndentationMarkers
            ];
        }

        extensions.push(
            EditorView.updateListener.of((v) => this.#onDocumentUpdated(v)),
            editabilityCompartment.of(buildEditability(!!config.readOnly, config)),
            historyCompartment.of(config.readOnly ? [] : history())
        );

        super({
            parent: config.parent,
            doc: config.doc,
            extensions
        });

        if (config.tabIndex) {
            this.dom.tabIndex = config.tabIndex;
        }

        this.config = config;
        this.languageCompartment = languageCompartment;
        this.historyCompartment = historyCompartment;
        this.editabilityCompartment = editabilityCompartment;
        this.themeCompartment = themeCompartment;
        this.lineWrappingCompartment = lineWrappingCompartment;
        this.lineNumbersCompartment = lineNumbersCompartment;
        this.hasLineNumbers = config.lineNumbers !== false;
        this.keyboardSuggestionsCompartment = keyboardSuggestionsCompartment;
        this.indentUnitCompartment = indentUnitCompartment;
        this.searchHighlightCompartment = searchHighlightCompartment;
        this.typeCompletionCompartment = typeCompletionCompartment;
        this.completionSourceCompartment = completionSourceCompartment;
        this.vimCompartment = vimCompartment;
        this.hasVimKeybindings = false;
        void this.setVimKeybindings(!!config.vimKeybindings);
    }

    #onDocumentUpdated(v: ViewUpdate) {
        for (const tr of v.transactions) {
            this.sharedHistory?.record(tr);
        }
        if (v.docChanged) {
            this.config.onContentChanged?.();
        }
        for (const listener of this.#updateListeners) listener(v);
    }

    /**
     * Keeps the undo history in `history`, which the editor shares with its host, such as the text
     * note that embeds it. With `null`, the editor keeps a history of its own.
     */
    setSharedHistory(history: SharedHistory | null) {
        if (history === this.sharedHistory) return;

        this.sharedHistory?.detach(this);
        this.sharedHistory = history;
        history?.attach(this);
        this.dispatch({
            effects: [ this.historyCompartment.reconfigure(this.buildHistory(this.state.readOnly)) ]
        });
    }

    /** Undoes or redoes in the shared history. Returns `false` when the editor has none. */
    runSharedHistory(name: "undo" | "redo") {
        if (!this.sharedHistory) return false;

        this.sharedHistory.host[name]();
        return true;
    }

    override destroy() {
        this.sharedHistory?.detach(this);
        this.sharedHistory = null;
        super.destroy();
    }

    private buildHistory(isReadOnly: boolean): Extension {
        if (this.sharedHistory) return sharedHistoryKeys(this);
        return isReadOnly ? [] : history();
    }

    /** Puts `extension` in `compartment`. Does not update the view if it is there already. */
    private reconfigure(compartment: Compartment, extension: Extension) {
        if (extension === compartment.get(this.state)) return;

        this.dispatch({ effects: compartment.reconfigure(extension) });
    }

    #updateListeners: Array<(v: ViewUpdate) => void> = [];

    /**
     * Subscribe to view updates (doc changes, selection changes, viewport changes, etc.).
     * Returns an unsubscribe function. The listener will not fire after the view is destroyed.
     */
    addUpdateListener(listener: (v: ViewUpdate) => void): () => void {
        this.#updateListeners.push(listener);
        return () => {
            const i = this.#updateListeners.indexOf(listener);
            if (i >= 0) this.#updateListeners.splice(i, 1);
        };
    }

    /**
     * Calls `listener` with the cursor position now and each time it changes. Returns an
     * unsubscribe function.
     */
    addCursorPositionListener(listener: (position: CursorPosition) => void): () => void {
        let { doc, selection, tabSize } = this.state;
        let position = this.getCursorPosition();
        listener(position);

        return this.addUpdateListener(() => {
            const { state } = this;
            // Counting the column is linear in the line, so updates such as scrolling skip it.
            if (state.doc === doc && state.selection === selection && state.tabSize === tabSize) {
                return;
            }
            ({ doc, selection, tabSize } = state);

            const next = this.getCursorPosition();
            if (next.line === position.line && next.column === position.column
                && next.selectionLength === position.selectionLength) {
                return;
            }
            position = next;
            listener(position);
        });
    }

    /**
     * The position of the main cursor, which is the end of the main selection that moves, and the
     * length of the selection.
     */
    getCursorPosition(): CursorPosition {
        const { doc, selection, tabSize } = this.state;
        const { head } = selection.main;
        const line = doc.lineAt(head);
        let selectionLength = 0;
        for (const range of selection.ranges) {
            selectionLength += range.to - range.from;
        }

        return {
            line: line.number,
            column: countColumn(line.text, tabSize, head - line.from) + 1,
            selectionLength
        };
    }

    getText() {
        return this.state.doc.toString();
    }

    /** Counts the text. After an edit, only the lines around it are counted again. */
    getTextStatistics(): TextStatistics {
        return countDocument(this.state.doc);
    }

    /** Counts the selected text, which shares most parts of a long selection with the whole text. */
    getSelectionStatistics(): TextStatistics {
        const { doc, selection } = this.state;
        return addStatistics(selection.ranges.map(({ from, to }) =>
            countDocument(doc.slice(from, to))));
    }

    /**
     * Returns the currently selected text.
     *
     * If there are multiple selections, all of them will be concatenated.
     */
    getSelectedText() {
        return this.state.selection.ranges
            .map((range) => this.state.sliceDoc(range.from, range.to))
            .join("");
    }

    setText(content: string) {
        this.replaceText(content, false);
    }

    /** Replaces the content with content loaded from elsewhere, outside the undo history. */
    loadText(content: string) {
        this.replaceText(content, true);
    }

    private replaceText(content: string, isLoad: boolean) {
        const transaction = this.state.update({
            changes: {
                from: 0,
                to: this.state.doc.length,
                insert: content || "",
            },
            annotations: Transaction.addToHistory.of(!isLoad)
        });
        // Dispatching a full-document replacement maps the viewport onto the whole new document,
        // which only a measure shrinks back. A hidden editor, such as one in a background tab, is
        // rebuilt from the new state instead, so it does not keep every line rendered.
        if (!this.dom.checkVisibility()) {
            this.setState(transaction.state);
        } else {
            this.dispatch(transaction);
        }
    }

    /**
     * Applies `theme`, at once if an editor has loaded it before, and sets the `data-theme-name`
     * and `data-theme-variant` attributes of `dom` to its ID and its variant.
     */
    async setTheme(theme: ThemeDefinition) {
        let extension = loadedThemes.get(theme);
        if (!extension) {
            extension = [
                await theme.load(),
                EditorView.editorAttributes.of({
                    "data-theme-name": theme.id, "data-theme-variant": theme.variant
                })
            ];
            loadedThemes.set(theme, extension);
        }
        this.reconfigure(this.themeCompartment, extension);
    }

    /**
     * Makes the editor read-only or editable without replacing its view. An editable editor starts
     * a new undo history.
     */
    setReadOnly(isReadOnly: boolean) {
        if (isReadOnly === this.state.readOnly) return;

        this.dispatch({
            effects: [
                this.editabilityCompartment.reconfigure(
                    buildEditability(isReadOnly, this.config)
                ),
                this.historyCompartment.reconfigure(this.buildHistory(isReadOnly))
            ]
        });
    }

    setLineWrapping(wrapping: boolean) {
        this.reconfigure(
            this.lineWrappingCompartment, wrapping ? EditorView.lineWrapping : noExtension
        );
    }

    setLineNumbers(isShown: boolean) {
        if (isShown === this.hasLineNumbers) return;

        this.hasLineNumbers = isShown;
        this.dispatch({
            effects: [ this.lineNumbersCompartment.reconfigure(buildLineNumbers(isShown)) ]
        });
    }

    /**
     * Turns the Vim keybindings on or off without replacing the view. The first editor to turn
     * them on loads them.
     */
    async setVimKeybindings(isEnabled: boolean) {
        if (isEnabled === this.hasVimKeybindings) return;

        this.hasVimKeybindings = isEnabled;
        let extension: Extension = [];
        try {
            extension = isEnabled ? (await loadVim())() : [];
        } catch (error) {
            // Lets the next call that turns them on load them again.
            this.hasVimKeybindings = false;
            throw error;
        }
        // A call made while the keybindings load wins over this one.
        if (isEnabled !== this.hasVimKeybindings) return;

        this.dispatch({
            effects: [ this.vimCompartment.reconfigure(extension) ]
        });
    }

    setAllowKeyboardSuggestions(allow: boolean) {
        this.reconfigure(
            this.keyboardSuggestionsCompartment,
            allow ? proseKeyboardAttributes : noKeyboardSuggestions
        );
    }

    setIndent(size: number, useTabs: boolean) {
        if (!Number.isFinite(size) || size < 1) size = 4;
        if (size > 16) size = 16;
        this.config.indentSize = size;
        this.config.useTabs = useTabs;
        const unit = buildIndentUnit(size, useTabs);
        if (size === this.state.tabSize && unit === this.state.facet(indentUnit)) return;

        this.dispatch({
            effects: [ this.indentUnitCompartment.reconfigure([
                indentUnit.of(unit), EditorState.tabSize.of(size)
            ]) ]
        });
    }

    setIndentSize(size: number) {
        this.setIndent(size, !!this.config.useTabs);
    }

    setUseTabs(useTabs: boolean) {
        this.setIndent(this.config.indentSize ?? 4, useTabs);
    }

    /** Indents the selected lines by one level more, or by one level less. */
    changeIndent(change: "more" | "less") {
        const command = change === "more" ? indentMore : indentLess;
        command(this);
    }

    /**
     * Inserts `text` in place of the selection, with the cursor after it, in an undo step of its
     * own.
     */
    insertText(text: string) {
        this.dispatch({
            ...this.state.replaceSelection(text),
            userEvent: "input",
            annotations: isolateHistory.of("full"),
            scrollIntoView: true
        });
    }

    /**
     * Clears the history of undo/redo. Generally useful when changing to a new document.
     */
    clearHistory() {
        if (this.state.readOnly || this.sharedHistory) {
            return;
        }

        this.dispatch({
            effects: [ this.historyCompartment.reconfigure([]) ]
        });
        this.dispatch({
            effects: [ this.historyCompartment.reconfigure(history())]
        });
    }

    scrollToEnd() {
        const endPos = this.state.doc.length;
        this.dispatch({
            selection: EditorSelection.cursor(endPos),
        });
    }

    /** Focuses the editor with the cursor at the start or the end of the document. */
    focusAt(edge: DocumentEdge) {
        const position = edge === "start" ? 0 : this.state.doc.length;
        this.dispatch({ selection: EditorSelection.cursor(position), scrollIntoView: true });
        this.focus();
    }

    /**
     * Focuses the editor with its own selection. After an input had the focus, `focus()` alone
     * leaves the cursor at the start in WebKit, which does not tell CodeMirror that the selection
     * of the page has moved.
     */
    restoreFocus() {
        const { anchor, head } = this.state.selection.main;
        const [ start, end ] = [ this.domAtPos(anchor), this.domAtPos(head) ];
        getSelection()?.setBaseAndExtent(start.node, start.offset, end.node, end.offset);
        this.focus();
    }

    /**
     * The edge of the document that the arrow key of `event`, pressed without modifiers, moves
     * the cursor past, or `null` for any other key, while the cursor stays in the document and
     * while the completion list is open.
     */
    getEdgeLeftBy(event: KeyboardEvent): DocumentEdge | null {
        if (!this.isPlainKeyAtCursor(event)) {
            return null;
        }

        const { main } = this.state.selection;
        const length = this.state.doc.length;
        switch (event.key) {
            case "ArrowLeft":
                return main.head === 0 ? "start" : null;
            case "ArrowRight":
                return main.head === length ? "end" : null;
            // The line boundary is the start or end of the visual line, wrapped lines included.
            case "ArrowUp":
                return this.moveToLineBoundary(main, false).head === 0 ? "start" : null;
            case "ArrowDown":
                return this.moveToLineBoundary(main, true).head === length ? "end" : null;
            default:
                return null;
        }
    }

    /**
     * The edge of the document that Enter, pressed without modifiers, leaves past, as it leaves a
     * code block of CKEditor: the end, while the cursor ends a document whose last two lines are
     * blank, and the start, while the cursor starts a document whose first line is empty and
     * followed by another. `null` for any other key, in a Vim mode other than Insert, and while
     * the completion list is open.
     */
    getEdgeLeftByEnter(event: KeyboardEvent): DocumentEdge | null {
        if (event.key !== "Enter" || !this.isPlainKeyAtCursor(event) || this.isInVimCommandMode()) {
            return null;
        }

        const { head } = this.state.selection.main;
        if (head === this.state.doc.length && this.getBlankLinesAt("end")) {
            return "end";
        }
        return head === 0 && this.getBlankLinesAt("start") ? "start" : null;
    }

    /**
     * Whether `event` is Backspace, pressed without modifiers in an empty document, which turns a
     * code block of CKEditor into a paragraph. `false` in a Vim mode other than Insert.
     */
    isBackspaceOnEmpty(event: KeyboardEvent) {
        return event.key === "Backspace" && this.state.doc.length === 0
            && this.isPlainKeyAtCursor(event) && !this.isInVimCommandMode();
    }

    /**
     * Removes the blank lines that Enter leaves past at `edge`, as `getEdgeLeftByEnter()` reports
     * it, in an undo step of its own. Does nothing while those lines are not blank.
     */
    removeBlankLinesAt(edge: DocumentEdge) {
        const changes = this.getBlankLinesAt(edge);
        if (!changes) return;

        this.dispatch({
            changes,
            userEvent: "delete",
            annotations: isolateHistory.of("full")
        });
    }

    /**
     * The range of the blank lines that Enter leaves past at `edge`, with the line break before
     * or after them, or `null` while they are not blank: the last two lines, whitespace allowed,
     * at the end, and an empty first line followed by another at the start.
     */
    private getBlankLinesAt(edge: DocumentEdge) {
        const { doc } = this.state;
        if (edge === "start") {
            return doc.lines >= 2 && doc.line(1).length === 0 ? { from: 0, to: 1 } : null;
        }

        const isBlank = (line: number) => !/\S/.test(doc.line(line).text);
        return doc.lines >= 3 && isBlank(doc.lines) && isBlank(doc.lines - 1)
            ? { from: doc.line(doc.lines - 2).to, to: doc.length }
            : null;
    }

    /** Whether the editor records its changes into a history shared with its host. */
    get hasSharedHistory() {
        return !!this.sharedHistory;
    }

    /**
     * Whether `event` is a key pressed in the editor without modifiers, outside a composition,
     * with a single cursor and no completion list open.
     */
    private isPlainKeyAtCursor(event: KeyboardEvent) {
        const { ranges, main } = this.state.selection;
        const hasModifier = event.shiftKey || event.ctrlKey || event.altKey || event.metaKey;
        return event.target === this.contentDOM && !hasModifier && !event.isComposing
            && ranges.length === 1 && main.empty && completionStatus(this.state) !== "active"
            && !isHostedCompletionShown(this);
    }

    /** Whether Vim keybindings are on and Vim is in a mode other than Insert. */
    private isInVimCommandMode() {
        const vim = this.hasVimKeybindings ? getVimEditor?.(this)?.state.vim : null;
        return !!vim && !vim.insertMode;
    }

    /**
     * Drops the line-wrap side (`assoc`) of the cursor before the caret leaves the editor. On a
     * focus change, CodeMirror moves the DOM selection to that side, which focuses the editor
     * again.
     */
    prepareToLeave() {
        const { main } = this.state.selection;
        if (!main.empty || !main.assoc) return;

        const cursor = EditorSelection.cursor(main.head);
        this.dispatch({ selection: this.state.selection.replaceRange(cursor) });
    }

    /**
     * Selects from `anchor` to `head` as the part of the text that the selection of the host
     * includes, as that of a text note includes a part of a code block. The selection of the host
     * covers the editor, which draws only the part and does not take the focus.
     */
    selectInHost(anchor: number, head: number) {
        const { main } = this.state.selection;
        if (!isInHostSelection(this.state) || main.anchor !== anchor || main.head !== head) {
            this.dispatch(selectInHost(this.state, anchor, head));
        }
    }

    /**
     * Runs the key binding of `event` on the part that `selectInHost()` selects. Returns whether
     * the head of the selection moved.
     */
    moveInHost(event: KeyboardEvent) {
        const { head } = this.state.selection.main;
        runScopeHandlers(this, event, "editor");
        return this.state.selection.main.head !== head;
    }

    /** Ends the part that `selectInHost()` selects, and leaves the cursor at its head. */
    leaveHostSelection() {
        if (isInHostSelection(this.state)) {
            const { head } = this.state.selection.main;
            this.dispatch(selectOutsideHost(head, head));
        }
    }

    /** The text that the selection of the host includes: a part of it, or else the whole text. */
    getTextInHost() {
        return isInHostSelection(this.state) ? this.getSelectedText() : this.getText();
    }

    /** Focuses the editor with the text from `anchor` to `head` selected. */
    focusSelection(anchor: number, head: number) {
        this.dispatch(selectOutsideHost(anchor, head));
        this.focus();
    }

    /** Ends the selection that the user drags, for the host to extend it outside the editor. */
    endMouseSelection() {
        // CodeMirror ends it on a move without a pressed button.
        this.contentDOM.ownerDocument.dispatchEvent(new MouseEvent("mousemove"));
    }

    /**
     * Inserts a blank line at the very top of the document and places the cursor on it — the code-note
     * analog of the Notion-like behavior when pressing Enter in the note title. If the first line is
     * already empty, the cursor is simply moved there instead of inserting another blank line, so a
     * brand-new (empty) note does not end up with two blank lines. No-op for read-only editors, since
     * CodeMirror's `readOnly` facet does not block programmatic transactions.
     */
    insertBlankLineAtTop() {
        if (this.state.readOnly) {
            return;
        }
        const firstLineEmpty = this.state.doc.line(1).length === 0;
        this.dispatch({
            ...(firstLineEmpty ? {} : { changes: { from: 0, insert: "\n" } }),
            selection: EditorSelection.cursor(0),
            // Reveal the new top line — the cursor may have been at the bottom of a long note.
            scrollIntoView: true
        });
    }

    /**
     * Highlights the matches of `searchTerm`. While `isActivating`, the match nearest the cursor
     * becomes the active one and scrolls into view. Once `check` fails after the frame that this
     * waits for, the search paints nothing and removes its highlighter, unless a newer search
     * replaced it.
     */
    async performFind(
        searchTerm: string, matchCase: boolean, wholeWord: boolean, isActivating = true,
        check?: () => boolean
    ) {
        const plugin = createSearchHighlighter();
        this.latestSearchHighlighter = plugin;
        this.dispatch({
            effects: this.searchHighlightCompartment.reconfigure(plugin)
        });

        // Wait for the plugin to activate in the next render cycle
        await new Promise(requestAnimationFrame);
        if (check && !check()) {
            if (this.latestSearchHighlighter === plugin) {
                this.dispatch({ effects: this.searchHighlightCompartment.reconfigure([]) });
                this.latestSearchHighlighter = null;
            }
            this.searchPlugin = null;
            return { totalFound: 0, currentFound: 0 };
        }
        const instance = this.plugin(plugin);
        instance?.searchFor(searchTerm, matchCase, wholeWord, isActivating);
        this.searchPlugin = instance;

        /* v8 ignore next 4 -- the plugin was just installed via the compartment above and the
           view has re-rendered, so `this.plugin()` always resolves it; the guards only cover a
           view destroyed mid-search. */
        return {
            totalFound: instance?.totalFound ?? 0,
            currentFound: instance?.currentFound ?? 0
        }
    }

    async findNext(direction: number, currentFound: number, nextFound: number) {
        this.searchPlugin?.scrollToMatch(nextFound);
    }

    async replace(replaceText: string) {
        this.searchPlugin?.replaceActiveMatch(replaceText);
    }

    async replaceAll(replaceText: string) {
        this.searchPlugin?.replaceAll(replaceText);
    }

    /** Leaves no match of the search active, keeping every match highlighted. */
    clearActiveMatch() {
        this.searchPlugin?.clearActiveMatch();
    }

    /** The matches of the search, in document order. */
    getSearchMatches() {
        return this.searchPlugin?.matchRanges ?? [];
    }

    cleanSearch() {
        if (this.searchPlugin) {
            this.dispatch({
                effects: this.searchHighlightCompartment.reconfigure([])
            });
            this.searchPlugin = null;
        }
    }

    /**
     * Adds or reconfigures a named extension. If the extension has already been
     * added under this name, it is reconfigured in place (no duplicate config error).
     * This is safe to call repeatedly (e.g. from React effects or during hot-reload).
     */
    setNamedExtension(name: string, ext: Extension) {
        let compartment = this.namedCompartments.get(name);
        if (compartment) {
            this.dispatch({ effects: compartment.reconfigure(ext) });
        } else {
            compartment = new Compartment();
            this.namedCompartments.set(name, compartment);
            this.dispatch({ effects: StateEffect.appendConfig.of(compartment.of(ext)) });
        }
    }

    /**
     * Colors the document by tokens that are computed outside the editor, such as by a tokenizer
     * that must not run in the page. They replace the ones given before, and move with the edits
     * made until the next ones are given. `null` removes the colors.
     */
    setTokenRanges(ranges: TokenRange[] | null) {
        if (!ranges) {
            this.setNamedExtension("token-ranges", []);
            return;
        }
        if (!this.state.field(tokenRangeField, false)) this.setNamedExtension("token-ranges", tokenRangeField);
        this.dispatch({ effects: tokenRangesEffect(ranges) });
    }

    async setMimeType(mime: string) {
        this.currentMime = mime;
        const language = await loadLanguageExtension(mime) ?? noExtension;
        // A call made while the language loads wins over this one.
        if (mime !== this.currentMime) return;

        this.reconfigure(this.languageCompartment, language);
        await this.#updateTypeCompletion(mime);
    }

    /**
     * Updates the per-note script `api` context (e.g. whether the note is a custom
     * request handler, which gates the `req`/`res`/`pathParams` members) and rebuilds
     * the type completion in place. Safe to call before a MIME type is set — it takes
     * effect on the next `setMimeType`.
     */
    async setScriptApiContext(context: ScriptApiContext) {
        this.scriptApiContext = context;
        if (this.currentMime !== null) {
            await this.#updateTypeCompletion(this.currentMime);
        }
    }

    /**
     * Enables the TypeScript language service (full completion, hover docs and
     * diagnostics) for backend/frontend script notes, and clears it otherwise.
     * A request for the MIME type and context of the latest build joins that build,
     * since a code note's effects request the same one several times on mount.
     */
    async #updateTypeCompletion(mime: string) {
        if (this.config.hasLanguageService === false) return;

        const key = typeCompletionKey(mime, this.scriptApiContext);
        if (this.typeCompletionBuild?.key === key) {
            return this.typeCompletionBuild.done;
        }

        const done = this.#buildTypeCompletion(mime);
        const build = { key, done };
        this.typeCompletionBuild = build;
        // A failed build is not reused, so the next request tries again.
        done.catch(() => {
            if (this.typeCompletionBuild === build) this.typeCompletionBuild = null;
        });
        return done;
    }

    /** Guarded by a token so a slow build for a previous MIME type can't overwrite a newer one. */
    async #buildTypeCompletion(mime: string) {
        const token = ++this.typeCompletionToken;
        const { extensions, complete } = await buildTypeCompletion(mime, this.scriptApiContext);
        if (token !== this.typeCompletionToken) {
            return; // a newer setMimeType call superseded this one
        }
        this.dispatch({
            effects: this.typeCompletionCompartment.reconfigure(extensions)
        });
        this.typeCompleter = complete;
    }

    /** Whether the MIME type has a TypeScript language service for `getTypeCompletions()`. */
    hasTypeCompletions() {
        return this.typeCompleter !== null;
    }

    /**
     * The language service's completions at the caret, best first, or null where it offers none
     * or the MIME type has no language service.
     */
    async getTypeCompletions() {
        return await this.typeCompleter?.(this.state.selection.main.head) ?? null;
    }

    /**
     * Registers (or, with `null`, removes) a named autocompletion source. All
     * registered sources are merged into the editor's single `autocompletion()`
     * extension — CodeMirror permits only one `override` config per editor, so
     * features (snippets, the TypeScript language service, …) contribute sources
     * here rather than each adding their own autocompletion.
     */
    setCompletionSource(name: string, source: CompletionSource | null) {
        if (source) {
            this.completionSources.set(name, source);
        } else {
            this.completionSources.delete(name);
        }
        const sources = [...this.completionSources.values()];
        this.dispatch({
            effects: this.completionSourceCompartment.reconfigure(
                sources.length
                    ? autocompletion({ override: sources, activateOnTyping: true })
                    : []
            )
        });
    }
}

let vimLoading: Promise<typeof import("@replit/codemirror-vim").vim> | null = null;
/** `getCM()` of `@replit/codemirror-vim`, once `loadVim()` loaded it. */
let getVimEditor: typeof import("@replit/codemirror-vim").getCM | null = null;

/**
 * Loads the extension of the Vim keybindings on the first call, and again after a load that
 * failed. Vim's `u` and `Ctrl-R` then run the shared history of an editor first.
 */
function loadVim() {
    vimLoading ??= import("@replit/codemirror-vim").then((module) => {
        const { CodeMirror: VimEditor, vim } = module;
        getVimEditor = module.getCM;
        for (const name of [ "undo", "redo" ] as const) {
            const run = VimEditor.commands[name];
            VimEditor.commands[name] = (cm) => {
                if (!(cm.cm6 instanceof CodeMirror && cm.cm6.runSharedHistory(name))) {
                    run(cm);
                }
            };
        }
        return vim;
    }, (error: unknown) => {
        vimLoading = null;
        throw error;
    });
    return vimLoading;
}

const HISTORY_INPUT_TYPES: Record<string, "undo" | "redo" | undefined> = {
    historyUndo: "undo",
    historyRedo: "redo"
};

/** The undo and redo keys and input events of `view`, which run its shared history. */
function sharedHistoryKeys(view: CodeMirror): Extension {
    const undo = () => view.runSharedHistory("undo");
    const redo = () => view.runSharedHistory("redo");
    return [
        Prec.high(keymap.of([
            { key: "Mod-z", run: undo, stopPropagation: true },
            { key: "Mod-y", run: redo, stopPropagation: true },
            { key: "Mod-Shift-z", run: redo, stopPropagation: true }
        ])),
        EditorView.domEventHandlers({
            beforeinput(event) {
                const name = HISTORY_INPUT_TYPES[event.inputType];
                if (!name) return false;

                event.preventDefault();
                return view.runSharedHistory(name);
            }
        })
    ];
}

/** Identifies a type-completion build by its MIME type and the context flags that are set. */
function typeCompletionKey(mime: string, context: ScriptApiContext) {
    const flags = Object.entries(context)
        .filter(([ , value ]) => value)
        .map(([ name ]) => name)
        .sort();
    return [ mime, ...flags ].join(" ");
}

/**
 * Returns the body-level element CodeMirror renders tooltips into, outside `.cm-editor`, whose
 * `overflow: hidden` clips an absolutely positioned tooltip (Safari, iOS).
 */
function getTooltipHost() {
    const existing = document.body.querySelector(".cm-tooltip-host");
    if (existing instanceof HTMLElement) {
        return existing;
    }

    const host = document.createElement("div");
    host.className = "cm-tooltip-host";
    document.body.appendChild(host);
    return host;
}

/** The read-only facet with a hidden caret, or the placeholder of an editable editor. */
function buildEditability(isReadOnly: boolean, config: EditorConfig): Extension {
    if (isReadOnly) {
        return [
            EditorState.readOnly.of(true),
            hiddenCaretTheme,
            config.hasArrowKeyScrolling ? arrowKeyScrolling : []
        ];
    }
    return config.placeholder ? placeholder(config.placeholder) : [];
}

/**
 * Hides the caret, and the block cursor that Vim draws in its place. `Prec.highest` outranks the
 * `.cm-content` rule of the color theme.
 */
const hiddenCaretTheme = Prec.highest(EditorView.theme({
    ".cm-content": {
        caretColor: "transparent"
    },
    ".cm-vimCursorLayer": {
        display: "none"
    }
}));

/**
 * Hides the bracket highlights while the editor has no focus, as the base theme of
 * `bracketMatching()` does. The color themes style `.cm-matchingBracket` regardless of focus.
 */
const unfocusedBracketsTheme = Prec.highest(EditorView.theme({
    "&:not(.cm-focused) .cm-matchingBracket, &:not(.cm-focused) .cm-nonmatchingBracket": {
        backgroundColor: "transparent",
        outline: "none",
        boxShadow: "none"
    }
}));

/** The counts of documents and of their parts. */
const countedParts = new WeakMap<Text, TextStatistics>();

/**
 * Counts `text`, a document or a part of one. A document is a tree of parts that never change: an
 * edit creates the parts around it and shares all others, which keep their counts.
 */
function countDocument(text: Text): TextStatistics {
    let statistics = countedParts.get(text);
    if (!statistics) {
        statistics = text.children
            ? addStatistics(text.children.map(countDocument))
            : countText(text.toString());
        countedParts.set(text, statistics);
    }
    return statistics;
}

/** One for all editors, as every call of `indentationMarkers()` adds rules to the page. */
const sharedIndentationMarkers = indentationMarkers();

/** The content of an empty compartment. One for all, as `reconfigure()` compares by identity. */
const noExtension: Extension = [];

/** The extension of each theme that an editor has loaded, with the attribute that names it. */
const loadedThemes = new WeakMap<ThemeDefinition, Extension>();

/**
 * The line numbers with the number of the active line highlighted, or a gutter merged into the
 * code area. The fold markers left in a hidden gutter take no highlight.
 */
function buildLineNumbers(isShown: boolean): Extension {
    return isShown ? [ lineNumbers(), highlightActiveLineGutter() ] : hiddenLineNumbers;
}

/**
 * Merges the gutter, which still holds the fold markers, into the code area while the line
 * numbers are off, and keeps the markers off the edge of the editor. The gutter has the
 * background of the editor, because long lines scroll under it. `Prec.highest` outranks the
 * `.cm-gutters` rule of the color theme. The class is for stylesheets.
 */
const hiddenLineNumbers: Extension = [
    EditorView.editorAttributes.of({ class: "cm-no-line-numbers" }),
    Prec.highest(EditorView.theme({
        ".cm-scroller": {
            backgroundColor: "inherit"
        },
        ".cm-gutters": {
            border: "none",
            paddingInlineStart: "8px",
            backgroundColor: "inherit"
        }
    }))
];

/**
 * The arrow beside a line that folds, or beside a folded one. CSS draws it, so that a stylesheet
 * can replace the arrows of `foldMarkerTheme`.
 */
function buildFoldMarker(isExpanded: boolean, phrases: EditorConfig["phrases"]) {
    const marker = document.createElement("span");
    marker.className = isExpanded ? "cm-fold-marker expanded" : "cm-fold-marker";
    const title = isExpanded ? "Fold line" : "Unfold line";
    marker.title = phrases?.[title] ?? title;
    return marker;
}

/** The arrows that `foldGutter()` has by default. */
const foldMarkerTheme = EditorView.baseTheme({
    ".cm-fold-marker::before": {
        content: "\"›\""
    },
    ".cm-fold-marker.expanded::before": {
        content: "\"⌄\""
    }
});
