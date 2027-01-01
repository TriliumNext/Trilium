import "./SplitEditor.css";

import { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef } from "preact/hooks";

import type NoteContext from "../../../components/note_context";
import type FNote from "../../../entities/fnote";
import { t } from "../../../services/i18n";
import { isDesktop, isMobile } from "../../../services/utils";
import { NoteAction } from "../../layout/NoteActionsCustom";
import NoteContentSwitcher, { type NoteContentTemplate } from "../../layout/NoteContentSwitcher";
import { ExtendedAdmonition } from "../../react/Admonition";
import { Badge } from "../../react/Badge";
import { ButtonGroup } from "../../react/Button";
import { useNoteBlob, useNoteLabel } from "../../react/hooks/note";
import { useEffectiveReadOnly, usePublishedNoteActions } from "../../react/hooks/note_context";
import { useTriliumOption } from "../../react/hooks/options";
import ResizeGutter from "../../react/ResizeGutter";
import { EditableCode, EditableCodeProps, ReadOnlyCode } from "../code/Code";
import { DISPLAY_MODE_OPTIONS, type DisplayMode, resolveDisplayMode } from "./split_editor_mode";

export interface SplitEditorProps extends EditableCodeProps {
    className?: string;
    error?: string | null;
    /** When the preview still shows a previous successful render despite the current {@link error}. */
    previewStale?: boolean;
    previewContent: ComponentChildren;
    previewButtons?: ComponentChildren;
    editorBefore?: ComponentChildren;
    forceOrientation?: "horizontal" | "vertical";
    /** Forces the editor pane into read-only mode regardless of the note's own read-only state, e.g. for note types whose content isn't editable as text. */
    forceReadOnly?: boolean;
    /** Replaces the default CodeMirror editor pane, e.g. for note types whose content shouldn't be shown in a code editor (large `file` notes). Implies read-only; combine with {@link forceReadOnly} so the preview is still fed from the blob. */
    editorContent?: ComponentChildren;
    /** Content offered under an empty note, each as a button that writes it to the note. */
    samples?: NoteContentTemplate[];
    /** The text before the {@link samples}. */
    samplesLabel?: string;
    /** Keeps the display mode and orientation buttons out of the note toolbar, for an editor whose panes are not a source and its preview. */
    withoutNoteActions?: boolean;
}

/**
 * Abstract `TypeWidget` which contains a preview and editor pane, each displayed on half of the available screen.
 *
 * The active view is driven by the `#displayMode` label (`source`, `split`, `preview`); when unset
 * it falls back to the `#readOnly` label (truthy → preview, falsy → split). `#displayMode` always
 * wins so an explicit choice is never overridden by `#readOnly`. The editor and preview panes are
 * always mounted; switching modes only toggles a CSS class so CodeMirror state, scroll position and
 * pending edits survive the change.
 *
 * Features:
 *
 * - On desktop, a gutter between the two panes resizes them. A note type can start from another size than half with `--preview-size` in its stylesheet.
 * - Can display errors to the user via {@link setError}.
 * - Horizontal or vertical orientation for the editor/preview split, adjustable via the switch split orientation button floating button.
 */
export default function SplitEditor({ note, noteContext, error, previewStale, previewContent, previewButtons, className, editorBefore, forceOrientation, forceReadOnly, editorContent, samples, samplesLabel, withoutNoteActions, ...editorProps }: SplitEditorProps) {
    const splitEditorOrientation = useSplitOrientation(forceOrientation);
    const [ displayMode ] = useNoteLabel(note, "displayMode");
    const readOnly = useEffectiveReadOnly(note, noteContext) || Boolean(forceReadOnly);
    const mode = resolveDisplayMode(displayMode, readOnly);
    const { editorMounted, previewMounted } = useMountedPanes(mode);

    // A widget kept mounted for another note type, or still showing the previous note, publishes nothing.
    const isShown = !withoutNoteActions && !!editorProps.isVisible && noteContext?.noteId === note.noteId;
    const hasOrientation = !forceOrientation;
    const noteActions = useMemo(() => isShown && (
        <SplitEditorActions note={note} noteContext={noteContext} forceReadOnly={Boolean(forceReadOnly)} hasOrientation={hasOrientation} />
    ), [ isShown, note, noteContext, forceReadOnly, hasOrientation ]);
    usePublishedNoteActions(noteContext, "splitEditor", noteActions);

    // The editor only feeds content to the preview when it's an `EditableCode`. `ReadOnlyCode`
    // doesn't expose `onContentChanged`, and in preview-only mode the editor isn't mounted at all —
    // in both cases we read the blob directly so the preview stays populated.
    const editorPropagatesContent = editorMounted.current && !readOnly;
    const fallbackBlob = useNoteBlob(editorPropagatesContent ? null : note);
    const onContentChangedRef = useRef(editorProps.onContentChanged);
    useEffect(() => { onContentChangedRef.current = editorProps.onContentChanged; });
    useEffect(() => {
        if (!editorPropagatesContent && fallbackBlob) {
            onContentChangedRef.current?.(fallbackBlob.content ?? "", fallbackBlob.blobId);
        }
    }, [ fallbackBlob, editorPropagatesContent ]);

    const editor = (
        <>
            {editorBefore}
            <div className="note-detail-split-editor">
                {editorContent ?? (readOnly
                    ? <ReadOnlyCode note={note} noteContext={noteContext} {...editorProps} />
                    : <EditableCode
                        note={note}
                        noteContext={noteContext}
                        updateInterval={750} debounceUpdate
                        {...editorProps}
                    />)}
            </div>
            {!!samples?.length && <NoteContentSwitcher text={samplesLabel ?? t("split_editor.samples")} note={note} templates={samples} />}
        </>
    );

    return (
        <SplitLayout
            className={`note-detail-printable ${className ?? ""}`}
            mode={mode}
            orientation={splitEditorOrientation}
            editor={editor}
            isEditorMounted={editorMounted.current}
            isPreviewMounted={previewMounted.current}
            error={error}
            previewStale={previewStale}
            previewContent={previewContent}
            previewButtons={previewButtons}
        />
    );
}

/**
 * The buttons that a split editor adds to the note toolbar: the split orientation, where the
 * editor does not fix it, and the display mode. Rendered by the toolbar, not by the editor.
 */
export function SplitEditorActions({ note, noteContext, forceReadOnly, hasOrientation }: {
    note: FNote;
    noteContext: NoteContext | undefined;
    forceReadOnly: boolean;
    hasOrientation: boolean;
}) {
    const [ displayMode, setDisplayMode ] = useNoteLabel(note, "displayMode");
    const readOnly = useEffectiveReadOnly(note, noteContext) || forceReadOnly;
    const mode = resolveDisplayMode(displayMode, readOnly);
    const [ orientation, setOrientation ] = useTriliumOption("splitEditorOrientation");
    const upcomingOrientation = orientation === "horizontal" ? "vertical" : "horizontal";
    const modeButtons = DISPLAY_MODE_OPTIONS.map(({ value, icon, titleKey }) => (
        <NoteAction key={value} icon={icon} text={t(titleKey)} active={mode === value} onClick={() => setDisplayMode(value)} />
    ));

    // On mobile the toolbar is a menu and the panes are always stacked.
    if (isMobile()) {
        return <div className="note-actions-custom-display-mode">{modeButtons}</div>;
    }

    return (
        <>
            {hasOrientation && <NoteAction
                text={upcomingOrientation === "vertical" ? t("switch_layout_button.title_vertical") : t("switch_layout_button.title_horizontal")}
                icon={upcomingOrientation === "vertical" ? "bx bxs-dock-bottom" : "bx bxs-dock-left"}
                onClick={() => setOrientation(upcomingOrientation)}
                disabled={mode !== "split"}
            />}
            <div className="note-actions-custom-spacer" />
            <ButtonGroup size="sm">{modeButtons}</ButtonGroup>
            <div className="note-actions-custom-spacer" />
        </>
    );
}

export interface SplitLayoutProps {
    className?: string;
    mode: DisplayMode;
    orientation: "horizontal" | "vertical";
    /** The content of the editor pane. */
    editor: ComponentChildren;
    /** Whether each pane is mounted, see {@link useMountedPanes}. */
    isEditorMounted: boolean;
    isPreviewMounted: boolean;
    error?: string | null;
    /** When the preview still shows a previous successful render despite the current {@link error}. */
    previewStale?: boolean;
    previewContent: ComponentChildren;
    previewButtons?: ComponentChildren;
}

/**
 * The editor and preview panes of a split editor, laid out for `mode`, and the render error over
 * the preview. The panes stay mounted across modes, which only toggle a CSS class.
 */
export function SplitLayout({ className, mode, orientation, editor, isEditorMounted, isPreviewMounted, error, previewStale, previewContent, previewButtons }: SplitLayoutProps) {
    const containerRef = useRef<HTMLDivElement>(null);

    const editorCol = isEditorMounted && (
        <div className="note-detail-split-editor-col">{editor}</div>
    );

    const previewCol = isPreviewMounted && <PreviewContainer
        error={error}
        previewStale={previewStale}
        previewContent={previewContent}
        previewButtons={previewButtons}
    />;

    const gutter = mode === "split" && isDesktop() && (
        <ResizeGutter
            orientation={orientation}
            getPane={() => containerRef.current?.querySelector<HTMLElement>(":scope > .note-detail-split-preview-col")}
            onResize={(size, gutter) => resizePreview(containerRef.current, orientation, size, gutter)}
        />
    );

    const layoutClass = mode === "source" ? "split-source-only"
        : mode === "preview" ? "split-read-only"
            : `split-${orientation}`;

    return (
        <div ref={containerRef} className={`note-detail-split ${layoutClass} ${className ?? ""}`}>
            {orientation === "horizontal"
                ? <>{editorCol}{gutter}{previewCol}</>
                : <>{previewCol}{gutter}{editorCol}</>}
        </div>
    );
}

/** The smallest size, in pixels, that a drag of the gutter leaves to a pane. */
const MIN_PANE_SIZE = 100;

/** Sets `--preview-size` to the share that `size` is of the room both panes have. */
function resizePreview(container: HTMLElement | null, orientation: "horizontal" | "vertical", size: number, gutter: HTMLElement) {
    if (!container) return;
    const room = orientation === "horizontal"
        ? container.clientWidth - gutter.offsetWidth
        : container.clientHeight - gutter.offsetHeight;
    if (room <= 0) return;
    const minSize = Math.min(MIN_PANE_SIZE, room / 2);
    const previewSize = Math.min(Math.max(size, minSize), room - minSize);
    container.style.setProperty("--preview-size", `${(previewSize / room * 100).toFixed(2)}%`);
}

/**
 * Which panes of a split editor are mounted: each from the first `mode` that shows it, so that
 * switching back stays instant.
 */
export function useMountedPanes(mode: DisplayMode) {
    const editorMounted = useRef(mode !== "preview");
    const previewMounted = useRef(mode !== "source");
    if (mode !== "preview") editorMounted.current = true;
    if (mode !== "source") previewMounted.current = true;
    return { editorMounted, previewMounted };
}

function PreviewContainer({ error, previewStale, previewContent, previewButtons }: {
    error?: string | null;
    previewStale?: boolean;
    previewContent: ComponentChildren;
    previewButtons?: ComponentChildren;
}) {
    const { summary, details } = error ? splitPreviewError(error) : {};
    return (
        <div className="note-detail-split-preview-col">
            <div className={`note-detail-split-preview ${error ? "on-error" : ""}`}>
                {previewContent}
            </div>
            {error && (
                <ExtendedAdmonition
                    className="note-detail-error-card"
                    type="caution"
                    icon="bx bx-error-circle"
                    title={t("split_editor.render_error")}
                    detailsLabel={t("split_editor.show_details")}
                    details={details && <pre>{details}</pre>}
                >
                    <div className="note-detail-error-message">{summary}</div>
                </ExtendedAdmonition>
            )}
            {error && previewStale && (
                <Badge
                    className="note-detail-error-stale-badge"
                    icon="bx bx-history"
                    text={t("split_editor.last_valid_render")}
                />
            )}
            {/* Placed by whoever supplies them: they stand on a group that brings its own surface
                and pins itself to a corner of the pane (see the SVG section of SplitEditor.css). */}
            {previewButtons}
        </div>
    );
}

/**
 * Splits a raw preview/render error into its first line, shown under the title as a
 * headline, and the remaining lines, revealed by the "show details" collapsible. The
 * first line is never repeated in the details; `details` is omitted when the error is
 * a single line.
 */
function splitPreviewError(error: string): { summary: string; details?: string } {
    const trimmed = error.trim();
    const newlineIndex = trimmed.indexOf("\n");
    if (newlineIndex < 0) {
        return { summary: trimmed };
    }
    return {
        summary: trimmed.slice(0, newlineIndex).trim(),
        details: trimmed.slice(newlineIndex + 1).trim() || undefined
    };
}

function useSplitOrientation(forceOrientation?: "horizontal" | "vertical") {
    const [ splitEditorOrientation ] = useTriliumOption("splitEditorOrientation");
    if (forceOrientation) return forceOrientation;
    if (isMobile()) return "vertical";
    if (!splitEditorOrientation) return "horizontal";
    return splitEditorOrientation as "horizontal" | "vertical";
}
