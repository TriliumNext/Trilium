import "./code.css";

import { default as VanillaCodeMirror, getThemeById } from "@triliumnext/codemirror";
import { NoteType } from "@triliumnext/commons";
import { MERMAID_ATTACHMENT_MIME } from "@triliumnext/commons/src/lib/notes.js";
import { countText } from "@triliumnext/commons/src/lib/text_statistics.js";
import { Ref } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";

import { CommandListenerData } from "../../../components/app_context";
import FNote from "../../../entities/fnote";
import { t } from "../../../services/i18n";
import { PLAIN_TEXT_MIME } from "../../../services/mime_types";
import type { CurrentVersion } from "../../../services/note_save";
import { consumeSearchTerms } from "../../../services/search_jump";
import { hasSelection, NO_TEXT } from "../../../services/text_counter";
import utils from "../../../services/utils";
import { useTriliumEvent } from "../../react/hooks/events";
import { useSyncedRef } from "../../react/hooks/dom";
import {
    useNoteBlob, useNoteLabel, useNoteLabelInt, useNoteLabelOptionalBool, useNoteProperty
} from "../../react/hooks/note";
import { useColorScheme, useTriliumOption, useTriliumOptionBool } from "../../react/hooks/options";
import { useEditorSpacedUpdate } from "../../react/hooks/editor";
import { useKeyboardShortcuts } from "../../react/hooks/shortcuts";
import { useLegacyImperativeHandlers } from "../../react/hooks/legacy";
import { usePublishedContextData, useSearchTermsConsumer } from "../../react/hooks/note_context";
import { usePublishedTextCounters } from "../../react/hooks/text_statistics";
import { refToJQuerySelector } from "../../react/react_utils";
import {
    CODE_NOTE_OPTIONS, CODE_THEME_DEFAULT_PREFIX as DEFAULT_PREFIX, type CodeOptions
} from "../constants";
import { TypeWidgetProps } from "../type_widget";
import ApiLog from "./ApiLog";
import CodeMirror, { CodeMirrorProps } from "./CodeMirror";
import { type CompletionTarget, useEditorCompletions } from "./editor_completions";

export interface EditableCodeProps extends TypeWidgetProps {
    // if true, the update will be debounced to prevent excessive updates. Especially useful if the editor is linked to a live preview.
    debounceUpdate?: boolean;
    lineWrapping?: boolean;
    updateInterval?: number;
    noteType?: NoteType;
    /**
     * Invoked when the content of the note is changed, such as a different revision or a note
     * switch. `blobId` names the blob of `content` when it was read from the note rather than
     * edited.
     */
    onContentChanged?: (content: string, blobId?: string) => void;
    /** Invoked after the content of the note has been uploaded to the server, using a spaced update. */
    dataSaved?: () => void;
    /** Invoked each time the content is read for a save, before it is sent. */
    onDataTaken?: () => void;
    /**
     * Tries to bring the unsaved changes onto `current`, the version that another writer saved,
     * before the user is asked which version to keep, as `useEditorSpacedUpdate()` describes.
     */
    resolveConflict?: (current: CurrentVersion) => Promise<boolean> | boolean;
    placeholder?: string;
    /** Optional external ref to the underlying CodeMirror `EditorView`. Populated once the editor has initialized. */
    editorRef?: Ref<VanillaCodeMirror>;
    /** Lets an on-screen keyboard offer word completions and autocorrection, for an editor holding prose rather than code. */
    allowKeyboardSuggestions?: boolean;
}

export function ReadOnlyCode({
    note, viewScope, ntxId, noteContext, isVisible, editorRef
}: TypeWidgetProps & { editorRef?: Ref<VanillaCodeMirror> }) {
    const [ content, setContent ] = useState("");
    const [ editor, setEditor ] = useState<VanillaCodeMirror | null>(null);
    const combinedEditorRef = useCallback((view: VanillaCodeMirror | null) => {
        setEditor(view);
        if (typeof editorRef === "function") editorRef(view);
        else if (editorRef) editorRef.current = view;
    }, [ editorRef ]);
    usePublishedContextData({ note, noteContext, isVisible }, "codeEditor", editor);
    const blob = useNoteBlob(note);
    // Read reactively so switching the language from the dropdown re-highlights live, rather than
    // only after the note is reloaded (unlike the editable view, read-only has no edits to trigger it).
    const mime = useNoteProperty(note, "mime");
    const [ noteTabWidth ] = useNoteLabelInt(note, "tabWidth");
    const [ noteUseTabs ] = useNoteLabelOptionalBool(note, "indentWithTabs");
    const [ noteWrapLines ] = useNoteLabelOptionalBool(note, "wrapLines");
    const loadedNoteIdRef = useRef<string | undefined>(undefined);
    const isLoaded = () => loadedNoteIdRef.current === note.noteId;
    const { refreshCounts } = usePublishedTextCounters(
        { note, noteContext, isVisible: isVisible && mime === PLAIN_TEXT_MIME },
        {
            countText: () => (blob && isLoaded() ? countText(blob.content) : null),
            countSelection: () => (editor && isLoaded() ? countSelection(editor) : null)
        }
    );

    useEffect(() => {
        if (!blob) return;
        loadedNoteIdRef.current = note.noteId;
        refreshCounts();

        let newContent = blob.content;
        if (viewScope?.viewMode === "source") {
            newContent = formatViewSource(note, newContent);
        }

        setContent(newContent);

        // Jump to the first search match when navigated from search results.
        consumeSearchTerms(noteContext, ntxId);
    }, [ blob ]);
    useSearchTermsConsumer(note, noteContext, ntxId);

    return (
        <>
            <CodeEditor
                ntxId={ntxId}
                editorRef={combinedEditorRef}
                className="note-detail-readonly-code-content"
                content={content}
                mime={getHighlightMime(note, mime)}
                readOnly
                {...(noteTabWidth != null && { indentSize: noteTabWidth })}
                {...(noteUseTabs != null && { useTabs: noteUseTabs })}
                {...(noteWrapLines != null && { lineWrapping: noteWrapLines })}
            />
            <ApiLog note={note} />
        </>
    );
}

/**
 * The media type that highlights the content of `note`, given its `mime`. The source of a
 * handwriting note is JSON, which its own media type names to no highlighter. A Mermaid note can
 * have any media type, such as `text/plain` after an import.
 */
export function getHighlightMime(note: FNote, mime: string | null | undefined) {
    if (note.isHandwriting()) return "application/json";
    if (note.type === "mermaid") return MERMAID_ATTACHMENT_MIME;
    return mime ?? "text/plain";
}

export function formatViewSource(note: FNote, content: string) {
    if (note.type === "text") {
        return utils.formatHtml(content);
    }

    if (note.isHandwriting()) {
        return formatHandwritingSource(content);
    }

    if (note.type !== "code" && note.mime === "application/json" && content.length < 512_000) {
        try {
            return JSON.stringify(JSON.parse(content), null, 4);
        } catch (e) {
            // Fallback to content.
        }
    }

    return content;
}

/**
 * Formats the JSON of a handwriting note with one object per line, as the general indentation
 * gives each coordinate of a stroke a line of its own. Content that is not such a document stays
 * as it is.
 */
function formatHandwritingSource(content: string) {
    let doc: unknown;
    try {
        doc = JSON.parse(content);
    } catch {
        return content;
    }
    const saved = (doc ?? {}) as Record<string, unknown>;
    const { objects } = saved;
    if (!doc || typeof doc !== "object" || !Array.isArray(objects)) {
        return content;
    }

    const lines = Object.entries(saved)
        .filter(([ key ]) => key !== "objects")
        .map(([ key, value ]) => `    ${JSON.stringify(key)}: ${JSON.stringify(value)},`);
    const objectLines = objects.map((object) => `        ${JSON.stringify(object)}`);
    return [ "{", ...lines, `    "objects": [`, objectLines.join(",\n"), "    ]", "}" ]
        .filter((line) => line !== "")
        .join("\n");
}

export function EditableCode({
    note, ntxId, noteContext, isVisible, debounceUpdate, parentComponent, updateInterval,
    noteType = "code", onContentChanged, dataSaved, onDataTaken, resolveConflict, placeholder,
    editorRef: externalEditorRef, ...editorProps
}: EditableCodeProps) {
    const editorRef = useRef<VanillaCodeMirror>(null);
    const containerRef = useRef<HTMLPreElement>(null);
    const [ editor, setEditor ] = useState<VanillaCodeMirror | null>(null);
    const combinedEditorRef = useCallback((view: VanillaCodeMirror | null) => {
        editorRef.current = view;
        setEditor(view);
        if (typeof externalEditorRef === "function") externalEditorRef(view);
        else if (externalEditorRef) externalEditorRef.current = view;
    }, [externalEditorRef]);
    usePublishedContextData({ note, noteContext, isVisible }, "codeEditor", editor);
    const [ vimKeymapEnabled ] = useTriliumOptionBool("vimKeymapEnabled");
    const [ noteTabWidth ] = useNoteLabelInt(note, "tabWidth");
    const [ noteUseTabs ] = useNoteLabelOptionalBool(note, "indentWithTabs");
    const [ noteWrapLines ] = useNoteLabelOptionalBool(note, "wrapLines");
    const [ customRequestHandler ] = useNoteLabel(note, "customRequestHandler");
    const mime = useNoteProperty(note, "mime");
    const loadedNoteIdRef = useRef<string | undefined>(undefined);
    const isLoaded = () => loadedNoteIdRef.current === note.noteId;
    const { refreshCounts } = usePublishedTextCounters(
        { note, noteContext, isVisible: isVisible && mime === PLAIN_TEXT_MIME },
        {
            countText: () => (editor && isLoaded() ? editor.getTextStatistics() : null),
            countSelection: () => (editor && isLoaded() ? countSelection(editor) : null)
        }
    );
    const spacedUpdate = useEditorSpacedUpdate({
        note,
        noteType,
        noteContext,
        getData: () => {
            const content = editorRef.current?.getText() ?? "";
            onDataTaken?.();
            return { content };
        },
        onContentChange: (content) => {
            const codeEditor = editorRef.current;
            if (!codeEditor) return;
            loadedNoteIdRef.current = note.noteId;
            codeEditor.setText(content ?? "");
            // `setText()` loads a hidden editor without an update, so its listener reports nothing.
            if (!codeEditor.dom.checkVisibility()) {
                onContentChanged?.(content ?? "");
            }
            codeEditor.setMimeType(getHighlightMime(note, note.mime));
            codeEditor.clearHistory();
            refreshCounts();

            // Jump to the first search match when navigated from search results.
            consumeSearchTerms(noteContext, ntxId);
        },
        dataSaved,
        updateInterval,
        resolveConflict
    });

    useSearchTermsConsumer(note, noteContext, ntxId);

    // make sure that script is saved before running it #4028
    useLegacyImperativeHandlers({
        async runActiveNoteCommand(params: CommandListenerData<"runActiveNote">) {
            if (params.ntxId === ntxId) {
                await spacedUpdate.updateNowIfNecessary();
            }

            return await parentComponent?.parent?.triggerCommand("runActiveNote", params);
        }
    });

    useKeyboardShortcuts("code-detail", containerRef, parentComponent, ntxId);

    return (
        <>
            <CodeEditor
                ntxId={ntxId}
                editorRef={combinedEditorRef} containerRef={containerRef}
                mime={getHighlightMime(note, mime)}
                completions={{ note, getNotePath: () => noteContext?.notePath }}
                customRequestHandler={customRequestHandler != null}
                className="note-detail-code-editor"
                placeholder={placeholder ?? t("editable_code.placeholder")}
                vimKeybindings={vimKeymapEnabled}
                tabIndex={300}
                onContentChanged={() => {
                    refreshCounts();
                    if (debounceUpdate) {
                        spacedUpdate.resetUpdateTimer();
                    }
                    spacedUpdate.scheduleUpdate();
                    // Until the text of this note loads, the editor has that of the last one.
                    if (editorRef.current && isLoaded()) {
                        onContentChanged?.(editorRef.current.getText());
                    }
                }}
                {...editorProps}
                {...(noteTabWidth != null && { indentSize: noteTabWidth })}
                {...(noteUseTabs != null && { useTabs: noteUseTabs })}
                {...(noteWrapLines != null && { lineWrapping: noteWrapLines })}
            />
            <ApiLog note={note} />
        </>
    );
}

export interface CodeEditorProps
    extends Omit<CodeMirrorProps, "getSnippets">, Pick<TypeWidgetProps, "ntxId"> {
    /** The content that the `/` list completes, or `undefined` for no list. */
    completions?: CompletionTarget;
    /** The options that set what the other props leave out. Defaults to those of code notes. */
    codeOptions?: CodeOptions;
}

export function CodeEditor({
    ntxId, containerRef: externalContainerRef, editorRef: externalEditorRef, mime, onInitialized,
    lineWrapping, lineNumbers, allowKeyboardSuggestions, completions,
    codeOptions = CODE_NOTE_OPTIONS, ...editorProps
}: CodeEditorProps) {
    const codeEditorRef = useRef<VanillaCodeMirror>(null);
    const [ view, setView ] = useState<VanillaCodeMirror | null>(null);
    const containerRef = useSyncedRef(externalContainerRef);
    const initialized = useRef($.Deferred());
    const getSnippets = useEditorCompletions(view, mime, completions);
    const [ defaultLineWrapping ] = useTriliumOptionBool(codeOptions.wrapLines);
    const [ defaultLineNumbers ] = useTriliumOptionBool(codeOptions.lineNumbers);
    const [ defaultTabWidth ] = useTriliumOption(codeOptions.tabWidth);
    const [ codeNoteIndentWithTabs ] = useTriliumOptionBool("codeNoteIndentWithTabs");
    const [ matchesApp ] = useTriliumOptionBool(codeOptions.themeMatchesApp);
    const [ singleTheme ] = useTriliumOption(codeOptions.theme);
    const [ lightTheme ] = useTriliumOption(codeOptions.lightTheme);
    const [ darkTheme ] = useTriliumOption(codeOptions.darkTheme);
    const colorScheme = useColorScheme();

    const effectiveTheme = matchesApp
        ? (colorScheme === "dark" ? darkTheme : lightTheme)
        : singleTheme;

    // React to theme changes. `onInitialized` applies it too, for an editor `CodeMirror` creates
    // after this effect has run.
    useEffect(() => {
        if (codeEditorRef.current) applyTheme(codeEditorRef.current, effectiveTheme);
    }, [ codeEditorRef, effectiveTheme ]);

    useTriliumEvent("executeWithCodeEditor", async ({ resolve, ntxId: eventNtxId }) => {
        if (eventNtxId !== ntxId) return;
        await initialized.current.promise();
        resolve(codeEditorRef.current!);
    });

    useTriliumEvent("executeWithContentElement", async ({ resolve, ntxId: eventNtxId}) => {
        if (eventNtxId !== ntxId) return;
        await initialized.current.promise();
        resolve(refToJQuerySelector(containerRef));
    });

    useTriliumEvent("scrollToEnd", ({ ntxId: eventNtxId }) => {
        if (eventNtxId !== ntxId) return;
        const editor = codeEditorRef.current;
        if (!editor) return;
        editor.scrollToEnd();
        editor.focus();
    });

    useTriliumEvent("focusOnDetail", ({ ntxId: eventNtxId, insertNewlineAtTop }) => {
        if (eventNtxId !== ntxId) return;
        const editor = codeEditorRef.current;
        if (!editor) return;
        if (insertNewlineAtTop) {
            editor.insertBlankLineAtTop();
            // The code editor itself is `overflow: hidden`; the surrounding `.scrolling-container`
            // scrolls (together with the inline title), so CodeMirror's own scrollIntoView can't
            // reveal the new top line. Scroll that container to the top once the line has rendered.
            requestAnimationFrame(() => editor.dom.closest(".scrolling-container")?.scrollTo({ top: 0 }));
        }
        editor.focus();
    });

    return <CodeMirror
        {...editorProps}
        mime={mime}
        getSnippets={getSnippets}
        editorRef={codeEditorRef}
        containerRef={containerRef}
        lineWrapping={lineWrapping ?? defaultLineWrapping}
        lineNumbers={lineNumbers ?? defaultLineNumbers}
        allowKeyboardSuggestions={allowKeyboardSuggestions ?? mime === "text/plain"}
        indentSize={editorProps.indentSize ?? (parseInt(defaultTabWidth) || 4)}
        useTabs={editorProps.useTabs ?? codeNoteIndentWithTabs}
        onInitialized={() => {
            if (containerRef.current) {
                if (typeof externalContainerRef === "function") externalContainerRef(containerRef.current);
                else if (externalContainerRef) externalContainerRef.current = containerRef.current;
            }
            if (codeEditorRef.current) {
                applyTheme(codeEditorRef.current, effectiveTheme);
                if (typeof externalEditorRef === "function") externalEditorRef(codeEditorRef.current);
                else if (externalEditorRef) externalEditorRef.current = codeEditorRef.current;
            }
            setView(codeEditorRef.current);
            initialized.current.resolve();
            onInitialized?.();
        }}
    />;
}

/** Counts the text that is selected in `editor`. */
function countSelection(editor: VanillaCodeMirror) {
    return hasSelection(editor.dom) ? editor.getSelectionStatistics() : NO_TEXT;
}

function applyTheme(editor: VanillaCodeMirror, effectiveTheme: string | undefined) {
    const theme = getCodeTheme(effectiveTheme);
    if (theme) {
        void editor.setTheme(theme);
    }
}

/**
 * The code theme that the `default:`-prefixed `optionValue` names, the only kind the editor knows
 * how to load, or `null`.
 */
export function getCodeTheme(optionValue: string | null | undefined) {
    if (!optionValue?.startsWith(DEFAULT_PREFIX)) return null;
    return getThemeById(optionValue.substring(DEFAULT_PREFIX.length));
}
