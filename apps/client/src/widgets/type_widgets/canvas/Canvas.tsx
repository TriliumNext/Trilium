import { Excalidraw } from "@excalidraw/excalidraw";
import clsx from "clsx";
import { TypeWidgetProps } from "../type_widget";
import "@excalidraw/excalidraw/index.css";
import { useColorScheme, useTriliumOption, useTriliumOptionBool } from "../../react/hooks/options";
import { useNoteLabelBoolean } from "../../react/hooks/note";
import { useEffectiveReadOnly } from "../../react/hooks/note_context";
import { useTriliumEvent } from "../../react/hooks/events";
import type { ComponentChildren, RefObject } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import {
    type AppState,
    type ExcalidrawImperativeAPI,
    type ExcalidrawProps,
    type UIOptions
} from "@excalidraw/excalidraw/types";
import options from "../../../services/options";
import "./Canvas.css";
import {
    NonDeleted, NonDeletedExcalidrawElement, ExcalidrawEmbeddableElement
} from "@excalidraw/excalidraw/element/types";
import { goToLinkExt } from "../../../services/link";
import { CanvasNoteMenu } from "./CanvasDrawingMenu";
import { DEFAULT_SIDEBAR, SEARCH_TAB } from "./CanvasEmbedTools";
import CanvasToolChooser from "./CanvasToolChooser";
import useCanvasPersistence from "./persistence";
import { useNoteFullscreen } from "../helpers/note_fullscreen";
import LibraryBrowser from "./LibraryBrowser";
import useCanvasNoteDrop from "./useCanvasNoteDrop";
import { LANGUAGE_MAPPINGS } from "./i18n";
import { DISPLAYABLE_LOCALE_IDS } from "@triliumnext/commons";
import tree from "../../../services/tree";
import NoteEmbeddable from "./NoteEmbeddable";

// currently required by excalidraw, in order to allows self-hosting fonts locally.
// this avoids making excalidraw load the fonts from an external CDN.
window.EXCALIDRAW_ASSET_PATH = getExcalidrawAssetPath(window.location.pathname);

export default function Canvas({ note, noteContext }: TypeWidgetProps) {
    const apiRef = useRef<ExcalidrawImperativeAPI>(null);
    const isReadOnly = useEffectiveReadOnly(note, noteContext);
    const colorScheme = useColorScheme();
    const [ isAlwaysLight, setIsAlwaysLight ] = useNoteLabelBoolean(note, "alwaysLight");
    const persistence = useCanvasPersistence(note, noteContext, apiRef, colorScheme, isReadOnly);

    // "Search in note" opens Excalidraw's search, which finds the text of the drawing.
    useTriliumEvent("findInText", ({ ntxId }) => {
        if (!noteContext?.isCommandTarget(ntxId)) return;
        apiRef.current?.toggleSidebar({ name: DEFAULT_SIDEBAR, tab: SEARCH_TAB, force: true });
    });
    useTriliumEvent("showImageExportDialog", ({ ntxId }) => {
        if (!noteContext?.isCommandTarget(ntxId)) return;
        apiRef.current?.updateScene({ appState: { openDialog: { name: "imageExport" } } });
    });

    return (
        <CanvasEditor
            apiRef={apiRef}
            isReadOnly={isReadOnly}
            colorScheme={colorScheme}
            isAlwaysLight={isAlwaysLight}
            onAlwaysLightChange={setIsAlwaysLight}
            persistence={persistence}
            isDesktopLayout
            hasToolChooser
            noteId={note.noteId}
        >
            <CanvasNoteMenu />
        </CanvasEditor>
    );
}

export interface CanvasEditorProps {
    apiRef: RefObject<ExcalidrawImperativeAPI | null>;
    isReadOnly: boolean;
    colorScheme: AppState["theme"];
    /** Whether the drawing stays light in a dark theme, while Excalidraw's UI is dark. */
    isAlwaysLight?: boolean;
    /** Sets `#alwaysLight`, which the menu of the tool chooser offers when given. */
    onAlwaysLightChange?: (isAlwaysLight: boolean) => void;
    persistence: Partial<ExcalidrawProps>;
    /** Whether the editor moves on the page, as inside a text note that scrolls. */
    isEmbedded?: boolean;
    /** Whether Excalidraw keeps its desktop layout however small the editor is. */
    isDesktopLayout?: boolean;
    /** Whether the tools are overlay controls, rather than Excalidraw's own toolbar. */
    hasToolChooser?: boolean;
    /** The note of the drawing, which the tool chooser does not let it show in itself. */
    noteId?: string;
    /** Limits the pans and zooms of the user. Excalidraw compares it by identity. */
    constrainView?: UIOptions["constrainView"];
    /** Rendered inside Excalidraw, where its hooks such as `useI18n()` work. */
    children?: ComponentChildren;
}

/** The Excalidraw editor of a canvas note or drawing, loaded and saved by `persistence`. */
export function CanvasEditor({
    apiRef, isReadOnly, colorScheme, isAlwaysLight = false, onAlwaysLightChange, persistence,
    isEmbedded = false,
    isDesktopLayout = false, hasToolChooser = false, noteId, constrainView, children
}: CanvasEditorProps) {
    const isViewMode = isReadOnly || options.is("databaseReadonly");
    const [ locale ] = useTriliumOption("locale");
    const [ isThinStroke ] = useTriliumOptionBool("canvasThinStroke");
    const noteDrop = useCanvasNoteDrop(apiRef, isReadOnly, noteId);
    // A canvas note fills the screen from its overlay controls; a drawing in a text note, from
    // the toolbar of its embed.
    const [ rootEl, setRootEl ] = useState<HTMLDivElement | null>(null);
    const [ isFullscreen, isPageFullscreen, toggleFullscreen ] = useNoteFullscreen(
        hasToolChooser ? rootEl : null, noteId
    );
    const [ isLibraryBrowserShown, setLibraryBrowserShown ] = useState(false);
    // `useSidePanels()` and `usePropertiesSheet()` place the pickers of a drawing in a text note.
    useTopLayerPickers(isEmbedded ? null : rootEl);
    // A canvas note loads the next note into the same Excalidraw editor, so a library that is
    // still downloading is added only if the editor shows the note it was asked for from.
    const noteIdRef = useRef(noteId);
    noteIdRef.current = noteId;
    const addLibrary = useCallback(async (library: Promise<Blob>) => {
        const api = apiRef.current;
        const libraryNoteId = noteIdRef.current;
        const libraryItems = await library;
        if (!api || apiRef.current !== api || noteIdRef.current !== libraryNoteId) return;
        await api.updateLibrary({
            libraryItems,
            merge: true,
            defaultStatus: "published",
            openLibraryMenu: true
        });
    }, [ apiRef ]);

    // Excalidraw maps the pointer with the container position it read last. An embedded editor
    // moves with the note, so it reads the position again before the pointer acts or something
    // drops, and not on each scroll as `detectScroll` would. `refresh()` renders all of
    // Excalidraw, the drawing included, so it runs only once the position changed.
    const refreshPosition = useCallback((e: Event) => {
        const api = apiRef.current;
        const container = (e.currentTarget as HTMLElement).querySelector(".excalidraw-container");
        if (!api || !container) return;

        const { left, top } = container.getBoundingClientRect();
        const { offsetLeft, offsetTop } = api.getAppState();
        if (left !== offsetLeft || top !== offsetTop) {
            api.refresh();
        }
    }, [ apiRef ]);

    /** Use excalidraw's native zoom instead of the global zoom. */
    const onWheel = useCallback((e: MouseEvent) => {
        if (e.ctrlKey) {
            e.preventDefault();
            e.stopPropagation();
        }
    }, []);

    const onLinkOpen = useCallback((element: NonDeletedExcalidrawElement, event: CustomEvent) => {
        let link = element.link;
        if (!link) {
            return false;
        }

        if (link.startsWith("root/")) {
            link = "#" + link;
        }

        const { nativeEvent } = event.detail;
        event.preventDefault();
        return goToLinkExt(nativeEvent, link, null);
    }, []);

    // Allow embeddables that point at a Trilium note (e.g. `root/<noteId>`), which Excalidraw would
    // otherwise reject as an unrecognized provider. Returning `undefined` defers to the default
    // whitelist so normal web embeds keep working.
    const validateEmbeddable = useCallback((link: string) => getNoteIdFromEmbeddableLink(link) ? true : undefined, []);

    // Render the note's content via the shared content renderer instead of the default iframe.
    // Returning `null` falls back to Excalidraw's built-in embeddable rendering.
    const renderEmbeddable = useCallback((element: NonDeleted<ExcalidrawEmbeddableElement>) => {
        const noteId = getNoteIdFromEmbeddableLink(element.link);
        return noteId ? <NoteEmbeddable noteId={noteId} /> : null;
    }, []);

    return (
        <div
            ref={setRootEl}
            className={clsx("canvas-render", isAlwaysLight && "always-light",
                isPageFullscreen && "canvas-page-fullscreen")}
            onWheel={onWheel}
            onPointerOverCapture={isEmbedded ? refreshPosition : undefined}
            onPointerMoveCapture={isEmbedded ? refreshPosition : undefined}
            onPointerDownCapture={isEmbedded ? refreshPosition : undefined}
            onDragOverCapture={isEmbedded ? refreshPosition : undefined}
            onClickCapture={(e) => {
                if (interceptLibraryLink(e)) setLibraryBrowserShown(true);
            }}
        >
            <div className="excalidraw-wrapper" {...noteDrop}>
                <Excalidraw
                    theme={colorScheme}
                    viewModeEnabled={isViewMode}
                    zenModeEnabled={false}
                    isCollaborating={false}
                    detectScroll={false}
                    handleKeyboardGlobally={false}
                    autoFocus={false}
                    langCode={LANGUAGE_MAPPINGS[locale as DISPLAYABLE_LOCALE_IDS] ?? undefined}
                    UIOptions={{
                        canvasActions: {
                            saveToActiveFile: false,
                            export: false
                        },
                        getFormFactor: isDesktopLayout ? getDesktopFormFactor : undefined,
                        constrainView,
                        freedrawStrokeWidthFactor: isThinStroke ? THIN_STROKE_WIDTH_FACTOR : 1
                    }}
                    onLinkOpen={onLinkOpen}
                    validateEmbeddable={validateEmbeddable}
                    renderEmbeddable={renderEmbeddable}
                    {...persistence}
                >
                    {hasToolChooser && (
                        <CanvasToolChooser
                            apiRef={apiRef}
                            isEditable={!isViewMode}
                            isDarkCanvas={colorScheme === "dark" && !isAlwaysLight}
                            isAlwaysLight={isAlwaysLight}
                            onAlwaysLightChange={onAlwaysLightChange}
                            noteId={noteId}
                            fullscreen={{ isFullscreen, onToggle: toggleFullscreen }}
                        />
                    )}
                    {children}
                </Excalidraw>
            </div>
            <LibraryBrowser
                show={isLibraryBrowserShown}
                onHidden={() => setLibraryBrowserShown(false)}
                addLibrary={addLibrary}
            />
        </div>
    )
}

/** The wrapper in which Radix renders the pickers of the properties (colors, fonts). */
export const PICKER_SELECTOR = "[data-radix-popper-content-wrapper]";

/**
 * Moves each picker that opens in `root` into the top layer. Radix renders the pickers in the
 * drawing, where the stacking context of `#center-pane` keeps them under the right pane.
 */
function useTopLayerPickers(root: HTMLElement | null) {
    useEffect(() => {
        if (!root) return;

        const raisePickers = () => {
            for (const picker of root.querySelectorAll<HTMLElement>(PICKER_SELECTOR)) {
                setTopLayer(picker, true);
            }
        };
        const observer = new MutationObserver(raisePickers);
        observer.observe(root, { childList: true, subtree: true });
        raisePickers();
        return () => observer.disconnect();
    }, [ root ]);
}

/**
 * Moves `element` into the top layer, or back into the drawing. The `popover` attribute is present
 * exactly while the element is in the top layer; removing it hides the popover.
 */
export function setTopLayer(element: HTMLElement, isMoved: boolean) {
    if (isMoved === element.hasAttribute("popover")) return;

    if (isMoved) {
        element.setAttribute("popover", "manual");
        element.showPopover();
    } else {
        element.removeAttribute("popover");
    }
}

/**
 * Cancels a click on the link of the library sidebar, which would take the user to
 * libraries.excalidraw.com and back through a new window, and returns whether it was one, for
 * `LibraryBrowser` to open in its place.
 */
function interceptLibraryLink(e: MouseEvent) {
    if (!(e.target instanceof Element) || !e.target.closest(".library-menu-browse-button")) {
        return false;
    }
    e.preventDefault();
    e.stopPropagation();
    return true;
}

/**
 * The width of a pen stroke while thin strokes are on, as a factor of the picked width. Excalidraw
 * after 0.18.1 draws its pen at the same widths.
 */
const THIN_STROKE_WIDTH_FACTOR = 0.5;

/** The form factor of Excalidraw's desktop layout, for an editor of any size. */
function getDesktopFormFactor() {
    return "desktop" as const;
}

/**
 * Extracts a Trilium note ID from an embeddable's link, accepting the canonical note-path form
 * (`root/<noteId>` or `#root/<noteId>`). Returns `null` for anything else so non-note embeds are
 * left to Excalidraw's default handling.
 */
function getNoteIdFromEmbeddableLink(link: string | null) {
    if (!link) {
        return null;
    }

    const cleaned = link.replace(/^#/, "");
    if (!cleaned.startsWith("root/")) {
        return null;
    }

    return tree.getNoteIdFromUrl(cleaned);
}

/** Where Excalidraw downloads its fonts from, for a page served at `pathname`. */
export function getExcalidrawAssetPath(pathname: string) {
    return `${pathname.replace(/\/+$/, "")}/node_modules/@excalidraw/excalidraw/dist/prod`;
}
