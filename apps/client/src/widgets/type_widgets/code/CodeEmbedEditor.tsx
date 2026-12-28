import type { InlineEmbedSource } from "@triliumnext/ckeditor5";
import type VanillaCodeMirror from "@triliumnext/codemirror";
import { SharedHistory } from "@triliumnext/codemirror";
import { renderStaticEditor } from "@triliumnext/codemirror/src/static_editor.js";
import {
    getMimeTypeFromCKEditorLanguage, normalizeMimeTypeForCKEditor
} from "@triliumnext/commons/src/lib/mime_type.js";
import clsx from "clsx";
import type { ComponentChildren, RefObject } from "preact";
import { useContext, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";

import type FNote from "../../../entities/fnote";
import { setCopiedCode } from "../../../services/clipboard_image_embed";
import type { ContentEditor } from "../../../services/content_renderer";
import { getEmbedCodeView } from "../../../services/content_renderer_text";
import options from "../../../services/options";
import { getEffectiveCodeBlockTheme } from "../../../services/syntax_highlight";
import { CodeMirrorFindTarget } from "../../find_in_code";
import { useNoteLabelOptionalBool } from "../../react/hooks/note";
import { useTriliumOptionBool } from "../../react/hooks/options";
import { useElementShortcut } from "../../react/hooks/shortcuts";
import { CODE_BLOCK_OPTIONS, type CodeOptions } from "../constants";
import {
    MountedEmbedContext, registerEmbedCodeEditor, registerEmbedFindTarget, useContentEmbedEvent
} from "../text/content_embed_tools";
import {
    CaretNavigationContext, findTextEditorAround, useEmbedCaretNavigation, useTextNoteVimMode
} from "../text/editable_embed";
import type { ContentHistory } from "../text/embed_history";
import { CodeEditor, getCodeTheme } from "./Code";

export interface CodeEmbedEditorProps {
    note: FNote | null;
    /** The note that holds an attachment, which images upload to and new notes go under. */
    ownerNote?: FNote | null;
    /** Saves the edits, or `undefined` to show the content read-only. */
    editor: ContentEditor | undefined;
    /** The undo history that the content shares with the text note, also while read-only. */
    history?: ContentHistory;
    content: string;
    mime: string;
    /** The options that set what the props leave out. Defaults to those of code notes. */
    codeOptions?: CodeOptions;
    /** The tab width, or `undefined` to follow the global option. */
    tabWidth: number | undefined;
    /** Whether to indent with tabs, or `undefined` to follow the global option. */
    useTabs: boolean | undefined;
    /** Whether to wrap the lines, over the `#wrapLines` label of `note` and the global option. */
    wrapLines?: boolean;
    /** Whether to show the line numbers, or `undefined` to follow the global option. */
    hasLineNumbers?: boolean;
    /** Holds the CodeMirror view while the editor is open, and `null` once it goes away. */
    viewRef: RefObject<VanillaCodeMirror | null>;
    /** Whether the editor shows. "Search in note" skips a hidden one. Shown by default. */
    isShown?: boolean;
    /** Receives the edited content when the editor goes away. */
    onClose: (content: string) => void;
    /** Receives the content as it is edited. */
    onChange?: (content: string) => void;
    /** Called with CodeMirror once it mounts, for extensions such as a linter. */
    onReady?: (view: VanillaCodeMirror) => void;
    /**
     * Whether Enter and Backspace act as in a code block: Enter past blank lines at the start or
     * the end of the content starts a paragraph beside the embed, and Backspace in empty content
     * turns the embed into a paragraph. Without an `editor`, the arrow keys scroll the code.
     */
    hasCodeBlockKeys?: boolean;
    /** Whether a script gets the completions and diagnostics of TypeScript. Defaults to true. */
    hasLanguageService?: boolean;
    /** Shown over the code, such as the language badge of a code block. */
    children?: ComponentChildren;
}

/**
 * CodeMirror over the content of a code embed, which `editor` saves as it changes. Without an
 * `editor`, the content is read-only.
 */
export default function CodeEmbedEditor({
    note, ownerNote, editor, history, content, mime, codeOptions, tabWidth, useTabs, wrapLines,
    hasLineNumbers, viewRef, isShown = true, onClose, onChange, onReady, hasCodeBlockKeys,
    hasLanguageService, children
}: CodeEmbedEditorProps) {
    const isLoadingRef = useRef(false);
    const containerRef = useRef<HTMLPreElement>(null);
    // In a text note, the Vim mode of the note replaces the option of code notes.
    const textNoteVimMode = useTextNoteVimMode(containerRef);
    const [ vimKeymapEnabled ] = useTriliumOptionBool("vimKeymapEnabled");
    const [ noteWrapLines ] = useNoteLabelOptionalBool(note, "wrapLines");
    const lineWrapping = wrapLines ?? noteWrapLines;
    const isCreatedOnMount = useContext(MountedEmbedContext) !== null;
    // The effects below wait for this state rather than read `viewRef`: a render of this component
    // before the effects flush runs them ahead of the effect of `CodeMirror` that creates the view.
    const [ view, setView ] = useState<VanillaCodeMirror | null>(null);
    useEmbedCaretNavigation(() => viewRef.current, hasCodeBlockKeys);
    useContentEmbedEvent(containerRef, "insertText", (text) => {
        if (editor) viewRef.current?.insertText(text);
    });
    useContentEmbedEvent(containerRef, "restoreFocus", () => viewRef.current?.restoreFocus());
    // The text editor passes the date and time back with `insertText`.
    useElementShortcut(containerRef, "insertDateTimeToText", () => {
        findTextEditorAround(containerRef.current)?.execute("insertDateTimeToText");
    });

    useEffect(() => {
        if (view) {
            onReady?.(view);
        }
    }, [ view ]);

    useEffect(() => {
        if (!view || !isShown) return;

        const unregister = registerEmbedFindTarget(view.dom, new CodeMirrorFindTarget(view));
        return () => {
            unregister();
            // Clears the search matches of an editor that is hidden rather than unmounted.
            if (view.dom.isConnected) {
                view.cleanSearch();
            }
        };
    }, [ view, isShown ]);

    useEffect(() => view ? registerEmbedCodeEditor(view) : undefined, [ view ]);

    useEffect(() => {
        if (!view) return;

        setCopiedCode(view.dom, () => ({
            text: view.getTextInHost(),
            language: normalizeMimeTypeForCKEditor(mime)
        }));
    }, [ view, mime ]);

    // Loads each later `content` before the page paints. The editor starts with the first one.
    useLayoutEffect(() => {
        if (!view || view.getText() === content) return;

        // Loading changes the document as well, which must not schedule a save.
        isLoadingRef.current = true;
        view.loadText(content);
        isLoadingRef.current = false;
        view.clearHistory();
    }, [ view, content ]);

    useLayoutEffect(() => {
        if (!view || !history) return;

        history.shared ??= new SharedHistory(history.host, history.write);
        view.setSharedHistory(history.shared);
        return () => view.setSharedHistory(null);
    }, [ view, history ]);

    // Layout cleanups run as `editor` goes away and during the unmount, before CodeMirror is
    // destroyed, in the order of these hooks.
    useLayoutEffect(() => {
        if (!editor) return;

        return () => {
            const text = viewRef.current?.getText();
            // `release()` reads the pending content through `viewRef`, so the ref clears after it.
            editor.release();
            if (text !== undefined) {
                onClose(text);
            }
        };
    }, [ editor, onClose ]);

    useLayoutEffect(() => () => {
        viewRef.current = null;
    }, []);

    // `CodeMirror` keeps the `onContentChanged` it is created with, which calls the latest one.
    const handleChangeRef = useRef<() => void>(() => {});
    handleChangeRef.current = () => {
        if (editor && !isLoadingRef.current) {
            editor.scheduleSave(() => viewRef.current?.getText() ?? "");
            onChange?.(viewRef.current?.getText() ?? "");
        }
    };

    return (
        <CodeEditor
            ntxId={null}
            editorRef={viewRef}
            containerRef={containerRef}
            className={clsx("code-embed-editor", !editor && "read-only")}
            isCreatedOnMount={isCreatedOnMount}
            doc={content}
            mime={mime}
            codeOptions={codeOptions}
            completions={editor && { note, ownerNote }}
            vimKeybindings={textNoteVimMode ?? vimKeymapEnabled}
            readOnly={!editor}
            hasArrowKeyScrolling={hasCodeBlockKeys}
            lineNumbers={hasLineNumbers}
            hasLanguageService={hasLanguageService}
            onInitialized={() => setView(viewRef.current)}
            onContentChanged={() => handleChangeRef.current()}
            {...(tabWidth !== undefined && { indentSize: tabWidth })}
            {...(useTabs !== undefined && { useTabs })}
            {...(lineWrapping != null && { lineWrapping })}
        >
            {children}
        </CodeEditor>
    );
}

/**
 * Renders the code of `source`, an extended code block in `embed`, in the layout of
 * `InlineCodeEmbed` and without its colors. It holds the place of the component until that mounts.
 */
export async function renderCodeEmbedPlaceholder(source: InlineEmbedSource, embed: HTMLElement) {
    const isEditing = !source.isReadOnly() && embed.dataset.editable === "true";
    const { isCodeWrapped, hasCodeLineNumbers } = getEmbedCodeView(embed);
    const tabWidth = embed.dataset.codeTabWidth || options.get(CODE_BLOCK_OPTIONS.tabWidth);

    const editor = document.createElement("pre");
    editor.className = clsx("code-embed-editor", !isEditing && "read-only");
    editor.append(await renderStaticEditor(source.getSource(), {
        theme: getCodeTheme(getEffectiveCodeBlockTheme()),
        mime: getMimeTypeFromCKEditorLanguage(source.language),
        lineWrapping: isCodeWrapped ?? options.is(CODE_BLOCK_OPTIONS.wrapLines),
        lineNumbers: hasCodeLineNumbers ?? options.is(CODE_BLOCK_OPTIONS.lineNumbers),
        indentSize: parseInt(tabWidth, 10) || 4
    }));
    const content = document.createElement("div");
    content.className = clsx("code-embed-content", !isEditing && "has-copy-button");
    content.append(editor);
    return content;
}

export interface EmbedSourcePaneProps
    extends Omit<CodeEmbedEditorProps, "isShown" | "onClose" | "onChange"> {
    /** The root of the embed content, which the arrow keys enter the source from. */
    rootRef: RefObject<HTMLElement | null>;
    /** Whether the Editable toggle of the embed is on. */
    isEditing: boolean;
    /** Whether the display mode of the embed shows the source. */
    isSourceShown: boolean;
    /** Receives the content as it is edited, and when the editor goes away. */
    onContentChange: (content: string) => void;
}

/**
 * The source pane of an embed laid out by `SplitLayout`: a {@link CodeEmbedEditor} that edits the
 * source while `isEditing`, and shows it read-only otherwise.
 */
export function EmbedSourcePane({
    rootRef, editor, isEditing, isSourceShown, onContentChange, ...editorProps
}: EmbedSourcePaneProps) {
    return (
        <div className="note-detail-split-editor">
            {/* An edited source stays mounted while the rendering shows alone, which keeps its
                undo history. "Search in note" and the arrow keys skip it then. */}
            {(isEditing || isSourceShown) && (
                <CaretNavigationContext.Provider
                    value={isEditing && isSourceShown ? rootRef : null}
                >
                    <CodeEmbedEditor
                        editor={isEditing ? editor : undefined}
                        history={editor?.history}
                        isShown={isSourceShown}
                        onClose={onContentChange}
                        onChange={onContentChange}
                        {...editorProps}
                    />
                </CaretNavigationContext.Provider>
            )}
        </div>
    );
}
