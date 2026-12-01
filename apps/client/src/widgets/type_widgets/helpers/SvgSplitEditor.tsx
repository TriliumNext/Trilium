import type { ComponentChildren, Ref } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { TransformComponent, TransformWrapper } from "react-zoom-pan-pinch";

import { t } from "../../../services/i18n";
import server from "../../../services/server";
import toast from "../../../services/toast";
import utils, { isMobile } from "../../../services/utils";
import { useTriliumEvent } from "../../react/hooks/events";
import { useNoteLabel } from "../../react/hooks/note";
import { useEffectiveReadOnly } from "../../react/hooks/note_context";
import { useContextualShortcutHints } from "../../react/hooks/shortcuts";
import OverlayControlGroup, { ZoomControls } from "../../react/OverlayControlGroup";
import { RawHtmlBlock } from "../../react/RawHtml";
import { useZoomPanPinch, useZoomPanWheel } from "../../react/zoom_pan";
import {
    useZoomPanKeyboard, ZOOM_PAN_HINTS, ZOOM_PAN_VIEWPORT_CLASS
} from "../../react/zoom_pan_keyboard";
import { ShortcutHintOverlayButton } from "../../shortcut_hints/shortcut_hint_button";
import SplitEditor, { SplitEditorProps } from "./SplitEditor";
import { resolveDisplayMode } from "./split_editor_mode";

/** How long the rendered SVG stays the same before it is saved, in ms. */
const SVG_SAVE_DELAY = 500;
/** The picture of a note without content. */
const EMPTY_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="0" height="0"></svg>`;

interface SvgSplitEditorProps extends Omit<SplitEditorProps, "previewContent"> {
    /**
     * The title of the note attachment used for storing the preview, extension included. Take it from
     * `NOTE_TYPE_IMAGE_ATTACHMENTS` so that the `api/images` endpoints can find it again.
     */
    attachmentTitle: string;
    /**
     * Called upon when the SVG preview needs refreshing, such as when the editor has switched to a new note or the content has switched.
     *
     * The method must return a valid SVG string that will be automatically displayed in the preview.
     *
     * @param content the content of the note, in plain text.
     */
    renderSvg?(content: string): string | Promise<string>;
    /**
     * Draws the content of the note into `element`, as one `<svg>` element, in place of
     * {@link renderSvg}. The elements that it draws are the ones on screen, so the note type can
     * change them afterwards, for example to mark the note of a tune that is playing.
     *
     * It is called only while the preview is shown, as drawing can need to measure text. Content
     * that arrives meanwhile is drawn once the preview shows.
     */
    renderPreview?(element: HTMLElement, content: string): void | Promise<void>;
    /** Buttons of the note type over the picture, placed before the zoom buttons. */
    previewControls?: ComponentChildren;
    /**
     * Shown in the preview pane in place of the picture, by a caller that displays the picture
     * itself, such as in a frame. {@link renderSvg} then gives the picture to save and to export,
     * which is not shown here, and the zoom is the caller's.
     */
    preview?: ComponentChildren;
    /**
     * Makes `currentColor` in the picture follow the color scheme of the page that shows the saved
     * picture as an image, where it is otherwise black. For a picture drawn in `currentColor`.
     */
    followsColorScheme?: boolean;
}

/**
 * A specialization of `SplitTypeWidget` meant for note types that have a SVG preview.
 *
 * This adds the following functionality:
 *
 * - Automatic handling of the preview when content or the note changes via {@link renderSvg}.
 * - Built-in pan and zoom functionality with automatic re-centering.
 * - Automatically displays errors to the user if {@link renderSvg} failed.
 * - Automatically saves the SVG attachment.
 *
 */
export default function SvgSplitEditor({ ntxId, note, attachmentTitle, renderSvg, renderPreview, previewControls, preview, followsColorScheme, ...props }: SvgSplitEditorProps) {
    const [ displayMode ] = useNoteLabel(note, "displayMode");
    const readOnly = useEffectiveReadOnly(note, props.noteContext);
    const mode = resolveDisplayMode(displayMode, readOnly);

    // Where `renderPreview` draws, and the content that waits for the preview to show.
    const [ pictureEl, setPictureEl ] = useState<HTMLDivElement | null>(null);
    const drawTargetRef = useRef<HTMLDivElement | null>(null);
    drawTargetRef.current = mode === "source" ? null : pictureEl;
    const waitingContentRef = useRef<string | undefined>(undefined);
    // `renderPreview` draws into one element, so the draws run one at a time, and a draw whose
    // content a newer one replaced while it waited is skipped.
    const drawQueueRef = useRef<Promise<unknown>>(Promise.resolve());
    const latestDrawRef = useRef(0);

    const renderPicture = useCallback(async (content: string) => {
        let picture: string;
        if (renderPreview) {
            const id = ++latestDrawRef.current;
            const drawing = drawQueueRef.current.then(async () => {
                if (id !== latestDrawRef.current) return undefined;
                const target = drawTargetRef.current;
                if (!target) {
                    waitingContentRef.current = content;
                    return undefined;
                }
                waitingContentRef.current = undefined;
                await renderPreview(target, content);
                const drawn = target.querySelector("svg");
                return drawn ? new XMLSerializer().serializeToString(drawn) : "";
            });
            drawQueueRef.current = drawing.catch(() => undefined);
            const drawnPicture = await drawing;
            if (drawnPicture === undefined) return undefined;
            picture = drawnPicture;
        } else {
            picture = await renderSvg?.(content) ?? "";
        }
        return followsColorScheme ? themeCurrentColor(picture) : picture;
    }, [ renderSvg, renderPreview, followsColorScheme ]);
    const { svg, error, render, reset } = useSvgRender(renderPicture);
    const zoom = useSvgZoom(note.noteId);
    const [ previewEl, setPreviewEl ] = useState<HTMLDivElement | null>(null);

    useEffect(() => {
        if (drawTargetRef.current && waitingContentRef.current !== undefined) {
            void render(waitingContentRef.current);
        }
    }, [ pictureEl, mode, render ]);

    // Wire the keys in every display mode: without a pointer there is no other way to pan the
    // diagram. Source-only mounts no preview, so it registers no hints for it.
    useZoomPanKeyboard(zoom.ref, previewEl);
    useZoomPanWheel(zoom.ref, previewEl);
    useContextualShortcutHints(mode !== "source" ? ZOOM_PAN_HINTS : []);

    // The SVG that the attachment holds, as far as the editor knows: the first one rendered for the
    // note, which the attachment was saved from, then each one saved.
    const savedSvgRef = useRef<string | undefined>(undefined);

    // Reset the render state when switching notes so a previous note's render (and the
    // "showing last valid render" badge) can't briefly carry over to a different note.
    useEffect(() => {
        reset();
        savedSvgRef.current = undefined;
        waitingContentRef.current = undefined;
    }, [ note.noteId ]);

    const saveSvg = useCallback((toSave: string) => {
        if (toSave === savedSvgRef.current) return;
        savedSvgRef.current = toSave;
        server.post(`notes/${note.noteId}/attachments?matchBy=title`, {
            role: "image",
            title: attachmentTitle,
            mime: "image/svg+xml",
            content: toSave || EMPTY_SVG,
            position: 0
        });
    }, [ attachmentTitle, note.noteId ]);

    // A save of the note saves the SVG at once, which also covers a save as the editor closes.
    const onSave = useCallback(() => {
        if (svg !== undefined) saveSvg(svg);
    }, [ svg, saveSvg ]);

    // The SVG also changes with content that the editor does not save, such as a sample diagram
    // written to the note, so each SVG that differs from the attachment's is saved once it settles.
    useEffect(() => {
        if (svg === undefined) return;
        if (savedSvgRef.current === undefined) {
            savedSvgRef.current = svg;
            // A note made before its pictures were saved has no attachment yet.
            note.getAttachments().then((attachments) => {
                if (!attachments.some((a) => a.title === attachmentTitle)) {
                    savedSvgRef.current = undefined;
                    saveSvg(svg);
                }
            }).catch(e => console.error("Failed to get attachments for SVGSplitEditor", e));
            return;
        }
        if (readOnly || svg === savedSvgRef.current) return;
        const timer = setTimeout(() => saveSvg(svg), SVG_SAVE_DELAY);
        return () => clearTimeout(timer);
    }, [ svg ]);

    // Import/export. Exports the `svg` string from `renderSvg()` rather than the on-screen element,
    // which CSS has sized to the preview pane.
    useTriliumEvent("exportSvg", ({ ntxId: eventNtxId }) => {
        if (eventNtxId !== ntxId || !svg) return;

        try {
            utils.downloadSvg(note.title, svg);
        } catch (e) {
            console.warn(e);
            toast.showError(t("svg.export_to_svg"));
        }
    });

    useTriliumEvent("exportPng", async ({ ntxId: eventNtxId }) => {
        if (eventNtxId !== ntxId || !svg) return;
        try {
            await utils.downloadSvgAsPng(note.title, svg);
        } catch (e) {
            console.warn(e);
            toast.showError(t("svg.export_to_png"));
        }
    });

    return (
        <SplitEditor
            className="svg-editor"
            note={note} ntxId={ntxId}
            error={error}
            previewStale={!!svg}
            onContentChanged={render}
            dataSaved={onSave}
            placeholder={t("mermaid.placeholder")}
            previewContent={preview ?? (
                // The transform sits on an ancestor of the diagram, so it survives a re-render of
                // the same note. Keying it on the note drops it when a different one opens.
                <SvgPreview
                    key={note.noteId} svg={svg} zoom={zoom} viewportRef={setPreviewEl}
                    pictureRef={renderPreview ? setPictureEl : undefined}
                />
            )}
            previewButtons={!!svg && (preview ? !!previewControls && (
                <OverlayControlGroup className="svg-preview-controls" placement="bottom-end">
                    {previewControls}
                </OverlayControlGroup>
            ) : (
                <SvgZoomControls zoom={zoom}>
                    {previewControls}
                    {/* At the leading end of the group rather than in the corner opposite, which the
                        render-error card spans the full width of. */}
                    {!isMobile() && <ShortcutHintOverlayButton />}
                </SvgZoomControls>
            ))}
            {...props}
        />
    );
}

/**
 * Adds a style to `svg` that sets its `currentColor` from the color scheme: black, or the light
 * shade that `DRAWING_DARK_FILTER` of canvas pictures makes of black. `svg:root` matches only
 * where the SVG is a document of its own, so the style does nothing in the preview pane, where
 * `currentColor` is the text color of the page already.
 */
export function themeCurrentColor(svg: string) {
    return svg.replace(/<svg\b[^>]*>/, (tag) => (tag.endsWith("/>") ? tag : tag + CURRENT_COLOR_STYLE));
}

const CURRENT_COLOR_STYLE = "<style>svg:root { color: #000; } @media (prefers-color-scheme: dark) { svg:root { color: #ededed; } }</style>";

/**
 * The SVG that `renderSvg` makes of the content passed to `render()`. While the content fails to
 * render, `error` holds why and `svg` keeps the last SVG that rendered. Only the latest
 * `render()` call updates them.
 */
export function useSvgRender(renderSvg: (content: string) => string | undefined | Promise<string | undefined>) {
    const [ svg, setSvg ] = useState<string>();
    const [ error, setError ] = useState<string | null | undefined>();
    const latestRender = useRef(0);

    const render = useCallback(async (content: string) => {
        const id = ++latestRender.current;
        try {
            const rendered = await renderSvg(content);
            // `undefined` is a picture that could not be drawn yet, which leaves the current one.
            if (id !== latestRender.current || rendered === undefined) return;
            setError(null);
            setSvg(rendered);
        } catch (e) {
            if (id !== latestRender.current) return;
            setError((e as Error)?.message ?? String(e));
        }
    }, [ renderSvg ]);

    const reset = useCallback(() => {
        setSvg(undefined);
        setError(undefined);
    }, []);

    return { svg, error, render, reset };
}

export type SvgZoom = ReturnType<typeof useSvgZoom>;

/** The zoom of an {@link SvgPreview}, reset when `resetOn` changes. */
export function useSvgZoom(resetOn?: unknown) {
    return useZoomPanPinch({ minScale: MIN_ZOOM, maxScale: MAX_ZOOM, resetOn });
}

/** The SVG in a pan/zoom viewer, which CSS fits to the preview pane at a scale of 1. */
export function SvgPreview({ svg, zoom, viewportRef, pictureRef }: {
    svg: string | undefined;
    zoom: SvgZoom;
    /** Receives the focusable viewer, for the keyboard and wheel zoom. */
    viewportRef: Ref<HTMLDivElement>;
    /** Receives the element of the picture, which the caller then fills itself; `svg` is not shown. */
    pictureRef?: Ref<HTMLDivElement>;
}) {
    return (
        <div
            ref={viewportRef}
            tabIndex={0}
            role="group"
            aria-label={t("svg.preview")}
            className={`svg-preview-root ${ZOOM_PAN_VIEWPORT_CLASS}`}
        >
            <TransformWrapper
                ref={zoom.ref}
                minScale={MIN_ZOOM}
                maxScale={MAX_ZOOM}
                centerOnInit
                centerZoomedOut
                wheel={zoom.wheel}
                doubleClick={{ mode: "reset" }}
                onTransform={zoom.onTransform}
            >
                <TransformComponent wrapperClass="svg-preview-viewport" contentClass="svg-preview-content">
                    {pictureRef
                        ? <div className="render-container" ref={pictureRef} />
                        : <RawHtmlBlock className="render-container" html={svg} />}
                </TransformComponent>
            </TransformWrapper>
        </div>
    );
}

/** The zoom buttons over an {@link SvgPreview}, between `children` and `after`. */
export function SvgZoomControls({ zoom, children, after }: {
    zoom: SvgZoom;
    children?: ComponentChildren;
    after?: ComponentChildren;
}) {
    return (
        <OverlayControlGroup className="svg-preview-controls" placement="bottom-end">
            {children}
            <ZoomControls
                percent={zoom.scale * 100}
                canZoomIn={zoom.canZoomIn}
                canZoomOut={zoom.canZoomOut}
                onZoomIn={zoom.zoomIn}
                onZoomOut={zoom.zoomOut}
                onReset={zoom.reset}
            />
            {after}
        </OverlayControlGroup>
    );
}

/**
 * Zoom bounds, as a multiple of the fitted view.
 *
 * CSS fits the SVG to the preview pane through its `viewBox` and `preserveAspectRatio` (see the SVG
 * section of SplitEditor.css), so a scale of 1 is already that fitted view and these bounds need no
 * measurement.
 */
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 10;
