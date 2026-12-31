import {
    CaptureUpdateAction, exportToSvg, getCommonBounds, getSceneVersion, restoreElements,
    restoreLibraryItems
} from "@excalidraw/excalidraw";
import {
    ExcalidrawElement, ExcalidrawFreeDrawElement, NonDeletedExcalidrawElement
} from "@excalidraw/excalidraw/element/types";
import {
    AppState, BinaryFileData, BinaryFiles, ExcalidrawImperativeAPI, ExcalidrawInitialDataState,
    ExcalidrawProps, LibraryItem
} from "@excalidraw/excalidraw/types";
import type { DeferredPromise, DrawingFrame } from "@triliumnext/commons";
import { getDrawingPictureTitle, readDrawingFrame } from "@triliumnext/commons/src/lib/notes.js";
import { deferred } from "@triliumnext/commons/src/lib/utils.js";
import { RefObject } from "preact";
import { useContext, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";

import NoteContext from "../../../components/note_context";
import type FAttachment from "../../../entities/fattachment";
import type FBlob from "../../../entities/fblob";
import FNote from "../../../entities/fnote";
import type { ContentEditor } from "../../../services/content_renderer";
import froca from "../../../services/froca";
import type { NoteSaver } from "../../../services/note_save";
import options from "../../../services/options";
import server from "../../../services/server";
import ws from "../../../services/ws";
import { useTriliumEvent, useTriliumEvents } from "../../react/hooks/events";
import { useWhenShown } from "../../react/hooks/dom";
import { SavedData, useEditorSpacedUpdate } from "../../react/hooks/editor";
import { ParentComponent } from "../../react/react_utils";
import { isInFullscreen } from "../text/content_embed_tools";
import {
    type DrawingScene, getDrawingHistory, isInteracting, type SavedAppState, showDrawingScene
} from "./drawing_history";
import {
    applyDrawingView, type DrawingView, getBoundedView, getDrawingView, getFittedView, getFrame,
    getFrameView, getFrameViewAt, getRootElements, isSameFrame, isSameView, takeAppliedView
} from "./drawing_view";
import {
    buildNewImageAttachments, CANVAS_EXPORT_TITLE, IMAGE_ROLE, loadImageAttachments, loadImageFiles
} from "./image_attachments";
import {
    getItemContent, getItemTitle, getLibraryChange, getSavedLibrary, isLibrarySaved,
    type LibraryChange, type SavedItem, type SavedLibrary
} from "./library_items";
import { getOwnItems, refreshNoteLibrary, showNoteLibrary } from "./LibraryFiles";
import { schedulePicture, watchPictures } from "./picture_schedule";

/** The library of a canvas as its attachments have it. */
interface LoadedLibrary {
    items: LibraryItem[];
    saved: SavedLibrary;
    /** Whether the content of each attachment was read. */
    isComplete: boolean;
}

export interface CanvasContent {
    elements: ExcalidrawElement[];
    files: BinaryFileData[];
    appState: Partial<AppState>;
    /** The part of a drawing that its box shows, as `parseContent()` reads it. */
    frame?: DrawingFrame | null;
}

/** Subset of the app state that should be persisted whenever they change. This explicitly excludes transient state like the current selection or zoom level. */
type ImportantAppState = Pick<AppState, "gridModeEnabled" | "viewBackgroundColor">;

/** The part of a scene that its picture shows. */
type PictureScene = Pick<DrawingScene, "elements" | "appState" | "frame">;

/** A point of a pen stroke, relative to the stroke. */
type StrokePoint = ExcalidrawFreeDrawElement["points"][number];

/**
 * How long the saves of a canvas note pause before its picture is drawn, in ms. Previews in the app
 * show the picture.
 */
const NOTE_PICTURE_DELAY = 5000;
/**
 * How long the saves of a canvas drawing pause before its picture is drawn, in ms. Only shared
 * pages show the picture.
 */
const DRAWING_PICTURE_DELAY = 30000;
/** The space around the shapes in the picture of a drawing, in scene units. */
const PICTURE_PADDING = 5;

export default function useCanvasPersistence(note: FNote, noteContext: NoteContext | null | undefined, apiRef: RefObject<ExcalidrawImperativeAPI | null>, theme: AppState["theme"], isReadOnly: boolean): Partial<ExcalidrawProps> {
    /**
     * needed to ensure, that multipleOnChangeHandler calls do not trigger a save.
     * we compare the scene version as suggested in:
     * https://github.com/excalidraw/excalidraw/issues/3014#issuecomment-778115329
     *
     * info: sceneVersions are not incrementing. it seems to be a pseudo-random number
     */
    const currentSceneVersion = useRef(0);

    /**
     * The library as it is saved. `null` while that of the note loads, as the editor still has the
     * library of the last note.
     */
    const savedLibrary = useRef<SavedLibrary | null>(null);
    /** Counts the loads of a library, of which an earlier one can end last. */
    const libraryLoadId = useRef(0);
    /** The library as Excalidraw last reported it, without the items of library files. */
    const ownItems = useRef<LibraryItem[]>([]);
    /** Whether the library has changed elsewhere since the canvas began to read it. */
    const isLibraryStale = useRef(false);
    /** Whether Excalidraw has the library, which it adds to its own one at the start. */
    const isLibraryReady = useRef(false);
    const saverRef = useRef<NoteSaver<SavedData>>(null);
    const parentComponent = useContext(ParentComponent);

    // fileIds of images this session owns as attachments (loaded at start + uploaded this session).
    // Drives both skip-reupload and orphan cleanup: an owned fileId no longer on the canvas marks
    // its attachment for deletion (mirrors the library-item cleanup above).
    const persistedImageFileIds = useRef<Set<string>>(new Set());

    // The note being loaded by the latest onContentChange. Async loads below capture the id they
    // started for and bail if the user switched notes before they resolved, so a stale load can't
    // inject the previous note's images or overwrite the new note's owned-fileId set.
    const activeNoteIdRef = useRef<string | null>(null);

    const appStateToCompare = useRef<Partial<ImportantAppState>>({});

    // The first content load must go through Excalidraw's `initialData` promise, not
    // `updateScene`: Excalidraw's async mount initialization RESETS the scene when it
    // completes, and it hands out the imperative API before that reset lands. Anything
    // loaded via `updateScene` in that window is wiped — and the wipe then looks like a
    // user edit and gets saved over the note (#10279). Excalidraw awaits this promise and
    // applies its value as part of that very reset, so the first load cannot be clobbered.
    const initialDataRef =
        useRef<DeferredPromise<ExcalidrawInitialDataState | null> | undefined>(undefined);
    if (!initialDataRef.current) {
        initialDataRef.current = deferred<ExcalidrawInitialDataState | null>();
    }
    const initialData = initialDataRef.current;

    // Whether `initialData` has been resolved; until then every incoming content belongs to
    // the initial load (latest one wins via the run counter below).
    const initialDataResolvedRef = useRef(false);
    const initialLoadRunRef = useRef(0);

    // False from resolving `initialData` with a non-empty scene until Excalidraw has actually
    // applied it. In that window the scene is still empty, so `onChange` must not interpret
    // it as "the user deleted everything" and schedule a save.
    const initialSceneAppliedRef = useRef(true);
    const canSavePicture = !isReadOnly && !options.is("databaseReadonly");

    function setLoadedLibrary({ items, saved, isComplete }: LoadedLibrary) {
        ownItems.current = items;
        savedLibrary.current = saved;
        if (!isComplete) isLibraryStale.current = true;
        saverRef.current?.forgetAttachments(note.noteId);
    }

    /** Shows what changed elsewhere, once the canvas has saved the changes of its own. */
    async function refreshLibrary() {
        if (!isLibraryStale.current) return;
        // `froca` can have the attachments as they were before the last save of the canvas.
        await ws.waitForMaxKnownEntityChangeId();

        const [ api, lastLibrary ] = [ apiRef.current, savedLibrary.current ];
        // A save of the last note can end after the next one is shown.
        const isShown = activeNoteIdRef.current === note.noteId && isLibraryReady.current;
        if (!api || !isShown || !isLibraryStale.current) return;
        if (!lastLibrary || !isLibrarySaved(ownItems.current, lastLibrary)) return;

        isLibraryStale.current = false;
        const library = await loadLibrary(note);
        if (!library.isComplete) {
            // The next change of the library or of the note tries again.
            isLibraryStale.current = true;
            return;
        }
        void refreshNoteLibrary(api, (shownItems) => {
            if (savedLibrary.current !== lastLibrary || !isLibrarySaved(shownItems, lastLibrary)) {
                // The canvas has changed, saved or loaded its library since. `onLibraryChange`
                // tries again, as Excalidraw reports each update.
                isLibraryStale.current = true;
                return null;
            }
            setLoadedLibrary(library);
            return library.items;
        });
    }

    useTriliumEvent("entitiesReloaded", ({ loadResults }) => {
        const rows = loadResults.getAttachmentRows(parentComponent?.componentId);
        const isLibraryChanged = rows.some(({ ownerId, role }) =>
            ownerId === note.noteId && role === "canvasLibraryItem");
        if (isLibraryChanged) {
            isLibraryStale.current = true;
            void refreshLibrary();
        }
    });

    async function loadInitialContent(newContent: string) {
        const runId = ++initialLoadRunRef.current;
        const loadedNoteId = note.noteId;
        activeNoteIdRef.current = loadedNoteId;

        const content = parseContent(newContent, note);
        const elements = restoreLoadedElements(content.elements);

        // Legacy notes carry inline images in `content.files` (a fileId-keyed record);
        // current notes store them as attachments. Both go into `initialData.files`.
        const files: BinaryFiles = {};
        for (const file of Object.values(content.files ?? {})) {
            files[file.id] = file;
        }

        try {
            isLibraryStale.current = false;
            const [ imageResult, library ] =
                await Promise.all([ loadImageAttachments(note), loadLibrary(note) ]);
            if (initialLoadRunRef.current !== runId) return; // superseded by a newer load

            for (const file of imageResult.files) {
                files[file.id] = file;
            }
            persistedImageFileIds.current = new Set(imageResult.metadata.map((m) => m.fileId));

            setLoadedLibrary(library);

            const expectedSceneVersion = getSceneVersion(elements);
            currentSceneVersion.current = expectedSceneVersion;
            initialSceneAppliedRef.current = expectedSceneVersion === 0;
            initialDataResolvedRef.current = true;

            initialData.resolve({
                elements,
                appState: { ...getNoteAppState(content), theme },
                files,
                libraryItems: ownItems.current
            });
            if (canSavePicture) {
                void refreshNotePicture(note, { elements, appState: content.appState }, files,
                    () => currentSceneVersion.current === expectedSceneVersion);
            }
        } catch (err) {
            console.error("Failed to prepare initial canvas data", err);
            if (initialLoadRunRef.current !== runId) return;
            initialDataResolvedRef.current = true;
            initialSceneAppliedRef.current = true;
            setLoadedLibrary({ items: [], saved: new Map(), isComplete: false });
            // Resolve anyway so Excalidraw does not stay on its loading screen forever.
            initialData.resolve({
                elements,
                appState: { ...getNoteAppState(content), theme },
                files
            });
        }
    }

    // Content that arrived after the initial load but before the imperative API was
    // available (defensive; replayed by the `excalidrawAPI` callback below).
    const pendingContentRef = useRef<string | null>(null);

    function loadContent(api: ExcalidrawImperativeAPI, newContent: string) {
        // If only the drawing has changed elsewhere, the library stays, as it follows the changes
        // of its attachments. Changes that are not saved go, as a draft has them.
        const isSameNote = activeNoteIdRef.current === note.noteId;
        const isLibraryKept = isSameNote && !!savedLibrary.current
            && isLibrarySaved(ownItems.current, savedLibrary.current);
        if (!isLibraryKept) savedLibrary.current = null;
        persistedImageFileIds.current = new Set();

        // The note this load run belongs to; async results below are ignored if it's superseded.
        const loadedNoteId = note.noteId;
        activeNoteIdRef.current = loadedNoteId;

        const content = parseContent(newContent, note);

        loadData(api, content, theme);

        // Initialize tracking state after loading to prevent redundant updates from initial
        // onChange events
        currentSceneVersion.current = getSceneVersion(api.getSceneElements());
        const loadedSceneVersion = currentSceneVersion.current;

        // Images live as attachments (titled with their fileId); fetch them, rebuild their
        // data URLs and inject them so elements referencing those fileIds render. Legacy notes
        // that still carry inline images in `content.files` were already loaded by loadData().
        loadImageAttachments(note).then(({ files, metadata }) => {
            if (activeNoteIdRef.current !== loadedNoteId) return; // note switched mid-load
            if (files.length > 0) {
                api.addFiles(files);
            }
            persistedImageFileIds.current = new Set(metadata.map((m) => m.fileId));

            if (canSavePicture) {
                const allFiles: BinaryFiles = {};
                for (const file of [ ...Object.values(content.files ?? {}), ...files ]) {
                    allFiles[file.id] = file;
                }
                void refreshNotePicture(note, content, allFiles,
                    () => currentSceneVersion.current === loadedSceneVersion);
            }
        });

        // load the library state
        if (isLibraryKept) {
            void refreshLibrary();
            return;
        }
        const loadId = ++libraryLoadId.current;
        // The page can still have to hear of the last save of this note.
        isLibraryStale.current = isSameNote;
        void loadLibrary(note).then((library) => {
            if (libraryLoadId.current !== loadId) return; // superseded by a newer load
            setLoadedLibrary(library);
            void showNoteLibrary(api, ownItems.current);
        });
    }

    // Latest-render closure over `note`/`theme` for the replay: `excalidrawAPI` fires only once
    // per Excalidraw mount, so it must not load through the closure it captured back then if
    // the user switched notes before the API arrived.
    const loadContentRef = useRef(loadContent);
    loadContentRef.current = loadContent;

    const spacedUpdate = useEditorSpacedUpdate({
        note,
        noteContext,
        noteType: "canvas",
        saverRef,
        onContentChange(newContent) {
            // The first content belongs to Excalidraw's mount initialization and must be
            // routed through `initialData` (see above), never through `updateScene`.
            if (!initialDataResolvedRef.current) {
                void loadInitialContent(newContent); // errors handled internally
                return;
            }

            const api = apiRef.current;
            if (!api) {
                pendingContentRef.current = newContent;
                return;
            }

            pendingContentRef.current = null;
            loadContent(api, newContent);
        },
        async getData() {
            const api = apiRef.current;
            if (!api) return;
            const elements = api.getSceneElements();
            const appState = api.getAppState();
            const files = api.getFiles();
            appStateToCompare.current = getImportantAppState(appState);

            // Images are persisted as attachments (keyed by fileId), not inline, so the content
            // stays small. Elements keep their `fileId`; the bytes are reattached on load. Kept as
            // an empty object for shape compatibility with loadData() and legacy content.
            const content = buildSceneContent(elements, appState, {});
            const attachments: SavedData["attachments"] = [];

            // Persist newly inserted images as attachments. `content` carries only the fileId
            // references, so the bytes live here. Removed images are not deleted from
            // the client: the server's saveLinks/checkImageAttachments scans the saved scene JSON and
            // schedules now-unreferenced image attachments for erasure (same as the spreadsheet).
            const activeFiles = getActiveFiles(elements, files);
            for (const attachment of buildNewImageAttachments(activeFiles, persistedImageFileIds.current)) {
                attachments.push(attachment);
                persistedImageFileIds.current.add(attachment.title);
            }

            const lastLibrary = savedLibrary.current;
            let libraryChange: LibraryChange | undefined;
            if (lastLibrary && !isLibrarySaved(ownItems.current, lastLibrary)) {
                libraryChange = getLibraryChange(ownItems.current, lastLibrary);
                attachments.push(...libraryChange.rows);
                savedLibrary.current = libraryChange.pending;
            }

            const data = { content: JSON.stringify(content), attachments };
            savedScenes.set(data, {
                noteId: note.noteId, scene: content, files, libraryChange
            });
            return data;
        },
        dataSaved(data) {
            const saved = savedScenes.get(data);
            if (saved) {
                // By now, a later save can be on its way, or the library of the next note shown.
                if (saved.libraryChange && savedLibrary.current === saved.libraryChange.pending) {
                    savedLibrary.current = getSavedLibrary(saved.libraryChange,
                        saverRef.current?.getAttachments(saved.noteId) ?? []);
                }
                void refreshLibrary();
                scheduleNotePicture(saved.noteId, saved.scene, saved.files);
            }
        }
    });

    // The open canvas exports its scene as it is, with the changes not saved yet.
    useTriliumEvents([ "exportSvg", "exportPng" ], async ({ ntxId }, eventName) => {
        const api = apiRef.current;
        if (!api || ntxId !== noteContext?.ntxId) return;

        const { downloadPicture } = await import("../../../menus/export_menu_items");
        const scene = buildSceneContent(api.getSceneElements(), api.getAppState(), {});
        await downloadPicture(note.title, () => renderCanvasExport(scene, api.getFiles()),
            eventName === "exportSvg" ? "svg" : "png");
    });

    return {
        initialData,
        excalidrawAPI: (api) => {
            const pendingContent = pendingContentRef.current;
            apiRef.current = api;

            // Flush content that arrived while the API was unavailable (#10279).
            if (pendingContent !== null) {
                pendingContentRef.current = null;
                loadContentRef.current(api, pendingContent);
            }
        },
        onChange: (_elements, appState) => {
            if (!apiRef.current || isReadOnly) return;
            const oldSceneVersion = currentSceneVersion.current;
            const newSceneVersion = getSceneVersion(apiRef.current.getSceneElements());

            // Excalidraw's mount initialization has not applied `initialData` yet: the scene
            // is still empty, and saving it would wipe the note. A non-zero version is the
            // signal that the initial content has landed.
            if (!initialSceneAppliedRef.current) {
                if (newSceneVersion === 0) {
                    return;
                }
                initialSceneAppliedRef.current = true;
            }

            let hasChanges = (newSceneVersion !== oldSceneVersion);

            // There are cases where the scene version does not change, but appState did.
            if (!hasChanges) {
                const importantAppState = appStateToCompare.current;
                const currentAppState = apiRef.current.getAppState();
                for (const key in importantAppState) {
                    if (importantAppState[key as keyof ImportantAppState] !== currentAppState[key as keyof ImportantAppState]) {
                        hasChanges = true;
                        break;
                    }
                }
            }

            if (hasChanges) {
                spacedUpdate.resetUpdateTimer();
                // Excalidraw reports each move of a drag: the save waits until the pointer is up.
                if (appState.cursorButton !== "down") {
                    spacedUpdate.scheduleUpdate();
                    currentSceneVersion.current = newSceneVersion;
                }
            }
        },
        onLibraryChange: (items) => {
            const api = apiRef.current;
            if (!api || isReadOnly || !savedLibrary.current) return;

            ownItems.current = getOwnItems(api, items);
            isLibraryReady.current = true;
            if (isLibrarySaved(ownItems.current, savedLibrary.current)) {
                void refreshLibrary();
            } else {
                spacedUpdate.resetUpdateTimer();
                spacedUpdate.scheduleUpdate();
            }
        }
    };
}

interface DrawingPersistenceOptions {
    /** The view to open the drawing at, instead of the saved one. */
    initialView?: DrawingView | null;
    /** The tool to open the drawing with, instead of the selection tool. */
    initialTool?: AppState["activeTool"];
    /** Called once Excalidraw shows the loaded scene. */
    onSceneShown?: () => void;
    /**
     * The element that holds Excalidraw. The undo history of the note watches input in it, and a
     * save made elsewhere shows once it is shown.
     */
    rootRef?: RefObject<HTMLElement | null>;
    /** Called with the view of the box as it changes, outside fullscreen. */
    onViewChange?: (view: DrawingView) => void;
    /**
     * Whether Excalidraw fills the frame box, which shows the frame whole at the width it has, so
     * that a change of the width changes the zoom.
     */
    isFrameBox?: boolean;
    /** The frame as the box last saved it, which replaces the one read from the drawing. */
    frame?: DrawingFrame | null;
    /** Whether the user is resizing the box, which keeps the view as the size changes. */
    isResizing?: () => boolean;
    /** Whether a move by the user changes the frame; `false` while the box crops the frame. */
    canReframe?: () => boolean;
    /** Called with the frame as it is read, taken from the view, or moved by the user. */
    onFrameChange?: (frame: DrawingFrame) => void;
    /** Called once the drawing shows at the view of its box, which has a size, or is empty. */
    onViewReady?: () => void;
}

/** The size of the box in pixels. */
interface BoxSize {
    width: number;
    height: number;
}

/**
 * Loads a canvas drawing from an attachment and passes its changes to `editor`, which saves them.
 * Without `editor`, the drawing is read-only.
 */
export function useCanvasDrawingPersistence(
    attachment: FAttachment,
    editor: ContentEditor | undefined,
    apiRef: RefObject<ExcalidrawImperativeAPI | null>,
    theme: AppState["theme"],
    options: DrawingPersistenceOptions = {}
): Partial<ExcalidrawProps> {
    const {
        initialView, initialTool, onSceneShown, rootRef, onViewChange, isFrameBox, frame,
        isResizing, canReframe, onFrameChange, onViewReady
    } = options;
    const currentSceneVersion = useRef(0);
    /** The saved part of the app state, read from the editor at the first change. */
    const appStateToCompare = useRef<ImportantAppState | null>(null);
    // Same guard as the canvas note: the scene is empty until Excalidraw applies `initialData`.
    const initialSceneAppliedRef = useRef(true);
    const referencedFileIds = useRef<ReadonlySet<string>>(new Set());
    const isFitPendingRef = useRef(false);
    /** Whether the loaded scene shows nothing, known once it loads. */
    const isLoadedSceneEmptyRef = useRef(false);
    const isSceneShownRef = useRef(false);
    /** The view of the box and its size in pixels, which fullscreen leaves alone. */
    const boxRef = useRef<(BoxSize & { view: DrawingView }) | null>(null);
    /** The frame that the drawing saves: read from it, else taken from the view and the box. */
    const frameRef = useRef<DrawingFrame | null>(null);
    /** The last width that Excalidraw reported. */
    const boxWidthRef = useRef(0);
    const isViewReadyRef = useRef(false);
    useEffect(() => {
        if (frame) frameRef.current = frame;
    }, [ frame ]);

    const [ initialData ] = useState(async (): Promise<ExcalidrawInitialDataState> => {
        const unsavedContent = editor?.getUnsavedContent();
        const blobContent = unsavedContent === undefined
            ? (await attachment.getBlob())?.content ?? ""
            : unsavedContent;
        const content = parseContent(blobContent, attachment);
        const loaded = await loadDrawingFiles(attachment, content);
        referencedFileIds.current = loaded.referencedFileIds;

        const elements = restoreLoadedElements(content.elements);
        currentSceneVersion.current = getSceneVersion(elements);
        initialSceneAppliedRef.current = currentSceneVersion.current === 0;
        isLoadedSceneEmptyRef.current = !elements.some((element) => !element.isDeleted);
        frameRef.current = content.frame ?? null;
        const savedView = content.frame ? getFrameView(content.frame) : null;
        isFitPendingRef.current = !initialView && !savedView && !content.appState?.zoom
            && !isLoadedSceneEmptyRef.current;
        // With unsaved changes, their save schedules the picture.
        if (editor?.canEdit() && unsavedContent === undefined && !isLoadedSceneEmptyRef.current) {
            const loadedVersion = currentSceneVersion.current;
            void refreshDrawingPicture(attachment, blobContent, loaded.files,
                () => currentSceneVersion.current === loadedVersion);
        }

        return {
            elements,
            // A drawing shows the background of the note unless one is picked for it.
            appState: {
                viewBackgroundColor: "transparent", ...content.appState, ...savedView,
                ...initialView, theme, ...(initialTool ? { activeTool: initialTool } : {})
            },
            files: loaded.files
        };
    });
    // Created with the load above, so that a step applied while Excalidraw loads reaches it.
    const [ drawingMount ] = useState(() =>
        editor?.history && getDrawingHistory(editor.history).mount());

    // A layout cleanup runs during the unmount, before Excalidraw's `componentWillUnmount()` empties
    // the scene that `detach()` and `release()` read; a passive one runs after paint.
    useLayoutEffect(() => () => drawingMount?.detach(), [ drawingMount ]);
    useLayoutEffect(() => () => editor?.release(), [ editor ]);

    /**
     * Whether a save of the drawing waits until Excalidraw shows the loaded scene, or until the
     * user ends a change.
     */
    const isSaveWaitingRef = useRef(false);
    const showRequestRef = useRef(0);
    const whenShown = useWhenShown(rootRef);

    /** Reads the saved drawing now, and shows it once `rootRef` is shown. */
    async function loadSavedDrawing() {
        if (!apiRef.current || !isSceneShownRef.current) {
            isSaveWaitingRef.current = true;
            return;
        }
        isSaveWaitingRef.current = false;
        const request = ++showRequestRef.current;
        const blob = await attachment.getBlob();
        if (blob && request === showRequestRef.current) {
            whenShown(() => void showSavedDrawing(blob.content ?? "", request));
        }
    }

    /**
     * Shows `savedContent`, the saved drawing, in place. Does nothing while `editor` has unsaved
     * changes of the drawing: they replace the saved drawing when they save.
     */
    async function showSavedDrawing(savedContent: string, request: number) {
        const api = apiRef.current;
        const isCurrent = () => request === showRequestRef.current && apiRef.current === api
            && editor?.getUnsavedContent() === undefined;
        if (!api || !isCurrent()) return;
        // The save waits until the user ends the change in progress.
        const isUserChanging = () => {
            if (!isInteracting(api.getAppState())) return false;
            isSaveWaitingRef.current = true;
            return true;
        };
        if (isUserChanging()) return;

        const content = parseContent(savedContent, attachment);
        adoptSavedFrame(api, content.frame ?? null);
        const elements = restoreLoadedElements(content.elements);
        const appState: ImportantAppState = {
            gridModeEnabled: content.appState?.gridModeEnabled ?? false,
            viewBackgroundColor: content.appState?.viewBackgroundColor ?? "transparent"
        };
        const shownAppState = getImportantAppState(api.getAppState());
        // A restore deletes an empty text element, so the shown elements are restored as well.
        if (isSameScene(restoreLoadedElements(api.getSceneElements()), elements)
            && appState.gridModeEnabled === shownAppState.gridModeEnabled
            && appState.viewBackgroundColor === shownAppState.viewBackgroundColor) {
            return;
        }

        const shownFiles = api.getFiles();
        const loaded = await loadDrawingFiles(attachment, {
            ...content,
            elements: elements.filter((element) =>
                "fileId" in element && element.fileId && !shownFiles[element.fileId])
        });
        if (!isCurrent() || isUserChanging()) return;

        referencedFileIds.current = new Set([
            ...referencedFileIds.current, ...loaded.referencedFileIds
        ]);
        const scene = { elements, appState, files: loaded.files };
        if (!drawingMount?.show(scene)) {
            showDrawingScene(api, scene);
        }
        // Excalidraw replaces the elements at once and renders the app state later.
        currentSceneVersion.current = getSceneVersion(api.getSceneElements());
        appStateToCompare.current = appState;
    }

    /**
     * The view that fills the frame box with the frame once its width changed, as the layout
     * changes it. `null` while the view fits, while the user resizes the box, or in fullscreen.
     */
    function getFrameBoxView(state: AppState, size: BoxSize | null) {
        const current = frameRef.current;
        if (!isFrameBox || !current || !size || size.width === boxWidthRef.current) return null;
        boxWidthRef.current = size.width;
        if (isResizing?.() || isInFullscreen(rootRef?.current ?? null)) return null;
        const view = getFrameViewAt(current, size.width);
        return isSameView(view, getDrawingView(state)) ? null : view;
    }

    /**
     * Keeps `saved`, the frame that another view of the drawing saved, which the next save here
     * carries, and shows it in a frame box outside fullscreen, as a move of Trilium's own.
     */
    function adoptSavedFrame(api: ExcalidrawImperativeAPI, saved: DrawingFrame | null) {
        const current = frameRef.current;
        if (!saved || (current && isSameFrame(saved, current))) return;
        frameRef.current = saved;
        onFrameChange?.(saved);
        const width = boxRef.current?.width;
        if (!isFrameBox || !width || isInFullscreen(rootRef?.current ?? null)) return;
        applyDrawingView(api, getFrameViewAt(saved, width));
    }

    /**
     * Reports the frame, read from the drawing or taken from `view` in a box of `size`, and the
     * view as ready, once the drawing shows at it.
     */
    function readyFrame(view: DrawingView, size: BoxSize | null) {
        if (isViewReadyRef.current) return;
        isViewReadyRef.current = true;
        if (size && !frameRef.current) {
            frameRef.current = getFrame(view, size.width, size.height);
        }
        if (frameRef.current) onFrameChange?.(frameRef.current);
        onViewReady?.();
    }

    /**
     * Follows the view and the size of the box in `boxRef`, outside fullscreen and once the
     * pointer is up, and tells whether the user moved the view, which moves the frame unless the
     * box crops it.
     */
    function followBox(api: ExcalidrawImperativeAPI, state: AppState, size: BoxSize | null) {
        if (isInFullscreen(rootRef?.current ?? null) || state.cursorButton === "down") return false;
        const view = getDrawingView(state);
        const isApplied = takeAppliedView(api, view);
        const box = boxRef.current;
        const boxSize = size ?? { width: box?.width ?? 0, height: box?.height ?? 0 };
        if (box && isSameView(box.view, view)) {
            boxRef.current = { ...box, ...boxSize };
            return false;
        }
        boxRef.current = { view, ...boxSize };
        onViewChange?.(view);
        if (!box || isApplied || canReframe?.() === false) return false;
        if (boxSize.width && boxSize.height) {
            frameRef.current = getFrame(view, boxSize.width, boxSize.height);
            onFrameChange?.(frameRef.current);
        }
        return true;
    }

    useTriliumEvent("entitiesReloaded", ({ loadResults }) => {
        // While no other Excalidraw of the text note shows the drawing, the saves of `editor` come
        // from this one, which shows them already.
        const isOnlyDrawing = !drawingMount || drawingMount.isOnlyDrawing();
        const rows = loadResults.getAttachmentRows(isOnlyDrawing ? editor?.componentId : undefined);
        const isSaved = rows.some((row) =>
            row.attachmentId === attachment.attachmentId && !row.isDeleted);
        if (isSaved) {
            void loadSavedDrawing();
        }
    });
    // A save made elsewhere while changes waited shows once the user picks its version.
    useEffect(() => editor?.subscribeVersionLoaded?.(() => void loadSavedDrawing()),
        [ editor, attachment ]);

    return {
        initialData,
        excalidrawAPI: (api) => {
            apiRef.current = api;
        },
        onChange: (elements, state) => {
            const api = apiRef.current;
            // Excalidraw reports its size only once the drawing is laid out in the note.
            const size = state.width && state.height
                ? { width: state.width, height: state.height }
                : null;
            const fitted = isFitPendingRef.current
                && getFittedView(elements, state.width, state.height);
            if (fitted) isFitPendingRef.current = false;
            const view = fitted || getBoundedView(elements, state) || getFrameBoxView(state, size);
            if (api && view) applyDrawingView(api, view);
            if (!api) return;

            const sceneVersion = getSceneVersion(api.getSceneElements());
            if (!isSceneShownRef.current && (isLoadedSceneEmptyRef.current || sceneVersion)) {
                isSceneShownRef.current = true;
                drawingMount?.attach(api, rootRef?.current ?? null, {
                    read: () => readDrawing(attachment, editor),
                    write: (scene) => editor?.scheduleSave(
                        () => serializeDrawing(scene, referencedFileIds.current),
                        (content) => scheduleDrawingPicture(attachment, content, scene.files)
                    )
                });
                onSceneShown?.();
            }
            if (isSaveWaitingRef.current && isSceneShownRef.current
                && !isInteracting(api.getAppState())) {
                void loadSavedDrawing();
            }
            if (isSceneShownRef.current && (size || isLoadedSceneEmptyRef.current)) {
                readyFrame(view ?? getDrawingView(state), size);
            }
            const isViewMoved = isSceneShownRef.current && followBox(api, state, size);
            if (!editor) return;

            if (!initialSceneAppliedRef.current) {
                if (sceneVersion === 0) return;
                initialSceneAppliedRef.current = true;
            }
            drawingMount?.record();

            // Each change postpones the save, as in a canvas note. Excalidraw reports each move of
            // a drag, so the save waits until the pointer is up.
            if (state.cursorButton === "down") {
                if (sceneVersion !== currentSceneVersion.current) editor.postponeSave?.();
                return;
            }

            const appState = getImportantAppState(api.getAppState());
            const previousAppState = appStateToCompare.current;
            appStateToCompare.current = appState;
            const isAppStateChanged = !!previousAppState
                && (previousAppState.gridModeEnabled !== appState.gridModeEnabled
                    || previousAppState.viewBackgroundColor !== appState.viewBackgroundColor);
            if (sceneVersion === currentSceneVersion.current && !isAppStateChanged
                && !isViewMoved) {
                return;
            }

            currentSceneVersion.current = sceneVersion;
            editor.postponeSave?.();
            editor.scheduleSave(
                () => serializeDrawing({
                    elements: api.getSceneElements(),
                    appState: { ...api.getAppState(), ...boxRef.current?.view },
                    files: api.getFiles(),
                    frame: frameRef.current
                }, referencedFileIds.current),
                (content) => scheduleDrawingPicture(attachment, content, api.getFiles())
            );
        }
    };
}

/**
 * The images of the canvas drawing in `content`: the ones it keeps inline, and the ones it refers
 * to by file ID, which the note that owns `entity` keeps as image attachments titled with that ID.
 * `referencedFileIds` lists the latter.
 */
export async function loadDrawingFiles(
    entity: FNote | Pick<FAttachment, "ownerId">,
    content: CanvasContent
) {
    const files: BinaryFiles = {};
    for (const file of Object.values(content.files ?? {})) {
        files[file.id] = file;
    }

    const referencedFileIds = new Set<string>();
    for (const element of content.elements ?? []) {
        if ("fileId" in element && element.fileId && !files[element.fileId]) {
            referencedFileIds.add(element.fileId);
        }
    }

    if (referencedFileIds.size) {
        const owner = entity instanceof FNote ? entity : await froca.getNote(entity.ownerId);
        const images = (await owner?.getAttachmentsByRole(IMAGE_ROLE) ?? [])
            .filter((attachment) => referencedFileIds.has(attachment.title));
        for (const file of (await loadImageFiles(images)).files) {
            files[file.id] = file;
        }
    }

    return { files, referencedFileIds };
}

/**
 * The picture of the canvas drawing `scene` with the images `files`, as the list of attachments,
 * print and shared pages show it, or `null` for an empty drawing. A drawing saved with a frame
 * shows the frame, at its size on screen. With `background`, the picture is drawn on the
 * scene's background color instead of a transparent one.
 */
export async function exportDrawingPicture(
    scene: PictureScene,
    files: BinaryFiles,
    isDark: boolean,
    background = false
) {
    const elements = (scene.elements ?? []).filter((element) => !element.isDeleted);
    if (!elements.length) {
        return null;
    }

    const picture = await exportToSvg({
        elements,
        appState: { ...scene.appState, exportBackground: background, exportWithDarkMode: isDark },
        files,
        exportPadding: PICTURE_PADDING
    });
    const frame = readDrawingFrame(scene.frame);
    if (frame) {
        framePicture(picture, elements, frame);
    }
    return picture;
}

/**
 * The SVG a canvas note is exported as: `scene` on its background, in the light theme, as
 * Excalidraw's own export draws it by default. `undefined` for an empty canvas.
 */
export async function renderCanvasExport(scene: PictureScene, files: BinaryFiles) {
    return (await exportDrawingPicture(scene, files, false, true))?.outerHTML;
}

/** The SVG the canvas note `note` is exported as, drawn from its saved scene and images. */
export async function renderSavedCanvasExport(note: FNote) {
    const content = parseContent(await note.getContent() ?? "", note);
    const { files } = await loadDrawingFiles(note, content);
    return renderCanvasExport(content, files);
}

/**
 * Crops `picture`, the export of `elements`, to `frame`, at the size of the frame on screen. The
 * shapes outside the frame stay in the picture, outside its view.
 */
function framePicture(
    picture: SVGSVGElement,
    elements: readonly ExcalidrawElement[],
    frame: DrawingFrame
) {
    const [ , , width, height ] = (picture.getAttribute("viewBox") ?? "").split(" ").map(Number);
    if (!width || !height) return;

    // The picture ends at the bottom right corner of the shapes, past the names of frames, which
    // sit above the frames and widen the export at the top.
    const [ , , maxX, maxY ] = getCommonBounds(getRootElements(elements));
    const x = frame.x - (maxX + PICTURE_PADDING - width);
    const y = frame.y - (maxY + PICTURE_PADDING - height);
    picture.setAttribute("viewBox", `${round(x)} ${round(y)} ${frame.width} ${frame.height}`);
    picture.setAttribute("width", `${round(frame.width * frame.scale)}`);
    picture.setAttribute("height", `${round(frame.height * frame.scale)}`);
}

/** `value` to thousandths, as the frame is saved. */
function round(value: number) {
    return Number(value.toFixed(3));
}

/** The saved content that the latest picture of each canvas drawing comes from, by its ID. */
const drawnPictureContents = new Map<string, string>();
/** The last picture write of each canvas drawing, which the next write waits for, by its ID. */
const pictureWrites = new Map<string, Promise<void>>();

/** The picture of an empty canvas drawing. */
const EMPTY_PICTURE = `<svg xmlns="http://www.w3.org/2000/svg" width="0" height="0"></svg>`;

/** The filter that Excalidraw draws a drawing in dark colors with. */
export const DRAWING_DARK_FILTER = "invert(93%) hue-rotate(180deg)";
/** The filter that keeps the colors of a picture in a drawing drawn with `DRAWING_DARK_FILTER`. */
export const IMAGE_DARK_FILTER = "invert(100%) hue-rotate(180deg) saturate(1.25)";

/** The class of a saved picture, which scopes its own style. */
const SAVED_PICTURE_CLASS = "trilium-drawing-picture";
/** The class of a `<use>` element that places a bitmap in a saved picture. */
const BITMAP_CLASS = "trilium-drawing-bitmap";

/**
 * Draws a saved picture in the dark colors of Excalidraw while the page that shows it has a dark
 * color scheme, with the filters of Excalidraw's dark export: the root inverted, the bitmaps in it
 * inverted back. The filter of a bitmap is on its `<use>` element, as Excalidraw sets it: a filter
 * on the `<image>` in the `<symbol>` does not apply.
 */
const SAVED_PICTURE_STYLE = `@media (prefers-color-scheme: dark) {
    svg.${SAVED_PICTURE_CLASS} {
        filter: ${DRAWING_DARK_FILTER};
    }
    svg.${SAVED_PICTURE_CLASS} use.${BITMAP_CLASS} {
        filter: ${IMAGE_DARK_FILTER};
    }
}`;

/**
 * Saves the picture of the canvas drawing in `drawing`, drawn from its saved `content`, as the
 * image attachment that shared pages show in place of the drawing. The picture follows the light
 * or dark color scheme of the page. `files` are the images of the drawing already loaded; the
 * others load from the note.
 */
export async function saveDrawingPicture(
    drawing: Pick<FAttachment, "attachmentId" | "ownerId">,
    content: string,
    files: BinaryFiles = {}
) {
    const { attachmentId, ownerId } = drawing;
    drawnPictureContents.set(attachmentId, content);
    try {
        const scene = JSON.parse(content) as CanvasContent;
        const isLoaded = (scene.elements ?? []).every((element) =>
            !("fileId" in element) || !element.fileId || files[element.fileId]);
        const picture = await exportDrawingPicture(
            scene,
            isLoaded ? files : (await loadDrawingFiles(drawing, scene)).files,
            false
        );
        if (picture) {
            followColorScheme(picture);
        }

        await queuePictureWrite(attachmentId, async () => {
            // A newer save draws a picture of its own.
            if (drawnPictureContents.get(attachmentId) !== content) return;

            await server.post(`notes/${ownerId}/attachments?matchBy=title`, {
                role: IMAGE_ROLE,
                mime: "image/svg+xml",
                title: getDrawingPictureTitle(attachmentId),
                content: picture?.outerHTML ?? EMPTY_PICTURE
            });
        });
    } catch (e) {
        console.error(`Could not save the picture of the canvas drawing '${attachmentId}'`, e);
    } finally {
        if (drawnPictureContents.get(attachmentId) === content) {
            drawnPictureContents.delete(attachmentId);
        }
    }
}

/** Runs `write` once the previous picture write of the drawing `attachmentId` is done. */
async function queuePictureWrite(attachmentId: string, write: () => Promise<void>) {
    const queued = (pictureWrites.get(attachmentId) ?? Promise.resolve()).then(write);
    const settled = queued.catch(() => {});
    pictureWrites.set(attachmentId, settled);
    try {
        await queued;
    } finally {
        if (pictureWrites.get(attachmentId) === settled) {
            pictureWrites.delete(attachmentId);
        }
    }
}

/** Adds `SAVED_PICTURE_STYLE` to `picture`, so that it follows the color scheme of its page. */
function followColorScheme(picture: SVGSVGElement) {
    const style = picture.ownerDocument.createElementNS(picture.namespaceURI, "style");
    style.textContent = SAVED_PICTURE_STYLE;
    picture.classList.add(SAVED_PICTURE_CLASS);
    picture.prepend(style);
    markBitmaps(picture);
}

/**
 * Adds `BITMAP_CLASS` to the `<use>` elements of `picture` that place a bitmap. Excalidraw puts each
 * image in a `<symbol>`; an SVG image keeps its colors in the dark export.
 */
function markBitmaps(picture: SVGSVGElement) {
    const bitmapHrefs = new Set<string>();
    for (const image of picture.querySelectorAll("symbol > image")) {
        const symbol = image.parentElement;
        if (symbol && !image.getAttribute("href")?.startsWith("data:image/svg+xml")) {
            bitmapHrefs.add(`#${symbol.id}`);
        }
    }
    for (const use of picture.querySelectorAll("use")) {
        if (bitmapHrefs.has(use.getAttribute("href") ?? "")) {
            use.classList.add(BITMAP_CLASS);
        }
    }
}

/** The drawing that `attachment` saves, with the changes that `editor` has yet to save. */
async function readDrawing(
    attachment: FAttachment,
    editor: ContentEditor | undefined
): Promise<DrawingScene> {
    const content = parseContent(
        editor?.getUnsavedContent() ?? (await attachment.getBlob())?.content ?? "", attachment);
    const { files } = await loadDrawingFiles(attachment, content);
    return {
        elements: content.elements ?? [],
        appState: content.appState ?? {},
        files,
        frame: content.frame ?? null
    };
}

/**
 * Saves `frame` as the part of the drawing in `attachment` that its box shows, with the content
 * as it is, changes that wait for a save included.
 */
export async function saveDrawingFrame(
    attachment: FAttachment,
    editor: ContentEditor,
    frame: DrawingFrame
) {
    const unsaved = editor.getUnsavedContent();
    const saved = unsaved ?? (await attachment.getBlob())?.content ?? "";
    // A change scheduled while the blob loads is newer than the blob.
    const content = parseContent(unsaved ?? editor.getUnsavedContent() ?? saved, attachment);
    const elements = (content.elements ?? []).filter(
        (element): element is NonDeletedExcalidrawElement => !element.isDeleted);
    const files: BinaryFiles = {};
    for (const file of Object.values(content.files ?? {})) {
        files[file.id] = file;
    }
    editor.scheduleSave(
        () => JSON.stringify(buildSceneContent(elements, content.appState ?? {}, files, frame)),
        (saved) => scheduleDrawingPicture(attachment, saved, files)
    );
}

/**
 * The content of a canvas drawing. Unlike a canvas note, a drawing keeps its images inline, except
 * the ones it refers to by file ID.
 */
function serializeDrawing(scene: DrawingScene, referencedFileIds: ReadonlySet<string>) {
    const elements = scene.elements.filter(
        (element): element is NonDeletedExcalidrawElement => !element.isDeleted);
    const files = getActiveFiles(elements, scene.files);
    for (const fileId of referencedFileIds) {
        delete files[fileId];
    }
    return JSON.stringify(buildSceneContent(elements, scene.appState, files, scene.frame));
}

/**
 * Loaded `elements` as Excalidraw restores them when it loads a scene: a text element without text
 * is deleted, with a new version, and elements without a size are dropped. A second restore
 * changes nothing, so the scene that Excalidraw shows has the version of the result.
 */
function restoreLoadedElements(elements: readonly ExcalidrawElement[] | undefined) {
    return restoreElements(elements ?? [], null, { repairBindings: true });
}

/** Whether `shown` and `saved` hold the same elements, deleted ones aside, at the same versions. */
function isSameScene(shown: readonly ExcalidrawElement[], saved: readonly ExcalidrawElement[]) {
    const getVersion = (element: ExcalidrawElement) => `${element.version}:${element.versionNonce}`;
    const shownVersions = new Map(shown
        .filter((element) => !element.isDeleted)
        .map((element) => [ element.id, getVersion(element) ]));
    const savedElements = saved.filter((element) => !element.isDeleted);
    return savedElements.length === shownVersions.size
        && savedElements.every((element) => shownVersions.get(element.id) === getVersion(element));
}

export function parseContent(newContent: string, entity: FNote | FAttachment): CanvasContent {
    let content: CanvasContent = {
        elements: [],
        files: [],
        appState: {}
    };
    if (newContent) {
        try {
            content = JSON.parse(newContent) as CanvasContent;
            content.frame = readDrawingFrame(content.frame);
        } catch (err) {
            console.error(
                "Error parsing content. Probably note.type changed. Starting with empty canvas",
                entity,
                err
            );
        }
    }
    return content;
}

/** The scene that each save of a canvas note sends, which its picture is drawn from. */
const savedScenes = new WeakMap<
    SavedData,
    {
        noteId: string; scene: PictureScene; files: BinaryFiles; libraryChange?: LibraryChange;
    }
>();

/** Schedules the picture of the canvas note `noteId`, drawn from `scene`, for a pause in saves. */
function scheduleNotePicture(noteId: string, scene: PictureScene, files: BinaryFiles) {
    schedulePicture(noteId, () => saveNotePicture(noteId, scene, files), NOTE_PICTURE_DELAY);
}

/** Saves the picture of the canvas note `noteId`, which previews and shared pages show. */
async function saveNotePicture(noteId: string, scene: PictureScene, files: BinaryFiles) {
    // A picture waits for a pause in saves, and the note can become a handwriting note meanwhile.
    if (froca.getNoteFromCache(noteId)?.type !== "canvas") return;
    try {
        const picture = await exportDrawingPicture(scene, files, false);
        if (picture) {
            followColorScheme(picture);
        }
        await server.post(`notes/${noteId}/attachments?matchBy=title`, {
            role: IMAGE_ROLE,
            mime: "image/svg+xml",
            title: CANVAS_EXPORT_TITLE,
            content: picture?.outerHTML ?? EMPTY_PICTURE
        });
    } catch (e) {
        console.error(`Could not save the picture of the canvas note '${noteId}'`, e);
    }
}

/**
 * Schedules a picture of `scene`, loaded from `note`, when the saved one is missing or older. None
 * is scheduled once a change replaced the scene, as `isCurrent()` tells, or once a save scheduled a
 * picture of its own.
 */
async function refreshNotePicture(
    note: FNote,
    scene: PictureScene,
    files: BinaryFiles,
    isCurrent: () => boolean
) {
    if (!(scene.elements ?? []).some((element) => !element.isDeleted)) return;
    const isUnscheduled = watchPictures(note.noteId);
    try {
        const picture = await getPicture(note, CANVAS_EXPORT_TITLE);
        const isOutdated = !picture
            || picture.utcDateModified < (await note.getMetadata()).utcDateModified;
        if (isOutdated && isCurrent() && isUnscheduled()) {
            scheduleNotePicture(note.noteId, scene, files);
        }
    } catch (e) {
        console.error(`Could not check the picture of the canvas note '${note.noteId}'`, e);
    }
}

/** Schedules the picture of `drawing`, drawn from its saved `content`, for when its saves pause. */
function scheduleDrawingPicture(drawing: FAttachment, content: string, files: BinaryFiles) {
    schedulePicture(
        drawing.attachmentId,
        () => saveDrawingPicture(drawing, content, files),
        DRAWING_PICTURE_DELAY
    );
}

/**
 * Schedules a picture of `drawing`, saved as `content`, when the saved one is missing or older.
 * None is scheduled once a change replaced the content, as `isCurrent()` tells, or once a save from
 * any view of the drawing scheduled a picture of its own.
 */
async function refreshDrawingPicture(
    drawing: FAttachment,
    content: string,
    files: BinaryFiles,
    isCurrent: () => boolean
) {
    const isUnscheduled = watchPictures(drawing.attachmentId);
    try {
        const owner = await froca.getNote(drawing.ownerId);
        if (!owner) return;
        const picture = await getPicture(owner, getDrawingPictureTitle(drawing.attachmentId));
        const isOutdated = !picture || picture.utcDateModified < drawing.utcDateModified;
        if (isOutdated && isCurrent() && isUnscheduled()) {
            scheduleDrawingPicture(drawing, content, files);
        }
    } catch (e) {
        const { attachmentId } = drawing;
        console.error(`Could not check the picture of the canvas drawing '${attachmentId}'`, e);
    }
}

/** The image attachment `title` of `owner`, the picture of a drawing, or `undefined`. */
async function getPicture(owner: FNote, title: string) {
    return (await owner.getAttachmentsByRole(IMAGE_ROLE))
        .find((attachment) => attachment.title === title);
}

/**
 * The scene as the content of a canvas note or of a canvas drawing stores it. A drawing with a
 * `frame` saves the view of the frame, which older versions open at.
 */
function buildSceneContent(
    elements: readonly NonDeletedExcalidrawElement[],
    appState: Partial<SavedAppState>,
    files: Record<string, BinaryFileData>,
    frame?: DrawingFrame | null
) {
    const view = frame ? getFrameView(frame) : appState;
    return {
        type: "excalidraw",
        version: 2,
        elements: elements.map(roundStroke),
        files,
        appState: {
            scrollX: view.scrollX,
            scrollY: view.scrollY,
            zoom: view.zoom,
            gridModeEnabled: appState.gridModeEnabled,
            viewBackgroundColor: appState.viewBackgroundColor
        },
        ...(frame ? { frame } : {})
    };
}

/** The saved copy of each pen stroke, with the version of the stroke that it copies. */
const roundedStrokes = new WeakMap<ExcalidrawElement, {
    version: number;
    versionNonce: number;
    stroke: ExcalidrawFreeDrawElement;
}>();

/**
 * `element`, with the coordinates and the pressures of a pen stroke rounded to thousandths.
 * Excalidraw keeps the full precision of the pointer events, which adds about half to the size of
 * a handwritten scene. Excalidraw changes an element in place, so the copy is kept by version.
 */
export function roundStroke(element: ExcalidrawElement): ExcalidrawElement {
    if (element.type !== "freedraw") return element;
    const rounded = roundedStrokes.get(element);
    if (rounded?.version === element.version && rounded.versionNonce === element.versionNonce) {
        return rounded.stroke;
    }

    const round = (value: number) => Math.round(value * 1000) / 1000;
    const stroke: ExcalidrawFreeDrawElement = {
        ...element,
        x: round(element.x),
        y: round(element.y),
        width: round(element.width),
        height: round(element.height),
        points: element.points.map(([ x, y ]) => [ round(x), round(y) ] as StrokePoint),
        pressures: element.pressures.map(round),
        // Excalidraw clears it when it loads a scene.
        lastCommittedPoint: null
    };
    roundedStrokes.set(element, {
        version: element.version, versionNonce: element.versionNonce, stroke
    });
    return stroke;
}

/** The files that an element of the scene uses. */
function getActiveFiles(elements: readonly NonDeletedExcalidrawElement[], files: BinaryFiles) {
    const activeFiles: Record<string, BinaryFileData> = {};
    for (const element of elements) {
        if ("fileId" in element && element.fileId) {
            activeFiles[element.fileId] = files[element.fileId];
        }
    }
    return activeFiles;
}

function getImportantAppState(appState: ImportantAppState): ImportantAppState {
    return {
        gridModeEnabled: appState.gridModeEnabled,
        viewBackgroundColor: appState.viewBackgroundColor
    };
}

function loadData(api: ExcalidrawImperativeAPI, content: CanvasContent, theme: AppState["theme"]) {
    const { elements, files } = content;
    const appState: Partial<AppState> = { ...getNoteAppState(content), theme };

    // files are expected in an array when loading. they are stored as a key-index object
    // see example for loading here:
    // https://github.com/excalidraw/excalidraw/blob/c5a7723185f6ca05e0ceb0b0d45c4e3fbcb81b2a/src/packages/excalidraw/example/App.js#L68
    // Only legacy notes still carry inline images here; new saves persist images as attachments
    // (loaded separately via loadImageAttachments) and leave `content.files` empty.
    const fileArray: BinaryFileData[] = [];
    for (const fileId in files) {
        fileArray.push(files[fileId]);
    }

    // Update the scene
    // TODO: Fix type of sceneData
    api.updateScene({
        elements,
        appState: appState as AppState,
        // Scene initialization must be excluded from the undo store. The default (EVENTUALLY)
        // folds this load into the user's next captured action, so undoing their first stroke
        // would restore the previously displayed note's scene (#7148).
        captureUpdate: CaptureUpdateAction.NEVER
    });
    api.addFiles(fileArray);
    api.history.clear();
}

/**
 * The app state of the canvas note `content`, transparent without a saved background, as a
 * drawing in a text note is: it shows the note through it, where Excalidraw's default white turns
 * black in a dark theme. A canvas saved with a background keeps it.
 */
function getNoteAppState(content: CanvasContent): Partial<AppState> {
    return { viewBackgroundColor: "transparent", ...content.appState };
}

/** The library that a canvas has saved, one item in each attachment. */
async function loadLibrary(note: FNote): Promise<LoadedLibrary> {
    const items: LibraryItem[] = [], saved = new Map<string, SavedItem>();
    let isComplete = false;
    try {
        const attachments = (await note.getAttachmentsByRole("canvasLibraryItem"))
            .toSorted((a, b) => (a.position ?? 0) - (b.position ?? 0));
        const blobs = await Promise.all(attachments.map((attachment) => attachment.getBlob()));
        for (const [ index, { attachmentId, title, position = 0 } ] of attachments.entries()) {
            const blob = blobs[index], item = blob && readLibraryItem(blob, attachmentId);
            if (!item) continue;

            // Devices that save an item while they are offline leave two attachments of a title.
            if (saved.has(getItemTitle(item))) item.id = attachmentId;
            const content = getItemContent(item);
            const savedItem = { title, content, position, blobId: blob.blobId, attachmentId };
            saved.set(getItemTitle(item), savedItem);
            items.push(item);
        }
        isComplete = blobs.every((blob) => blob);
    } catch (e) {
        console.error(`Could not load the library of canvas '${note.noteId}'`, e);
    }
    // An attachment without its content can be one that the server does not have any more.
    if (!isComplete) note.attachments = null;
    return { items, saved, isComplete };
}

function readLibraryItem(blob: FBlob, attachmentId: string): LibraryItem | undefined {
    try {
        const data = blob.getJsonContentSafely() as LibraryItem | null;
        // Items that an older version of Excalidraw saved can lack properties.
        return data ? restoreLibraryItems([ data ], "unpublished")[0] : undefined;
    } catch (e) {
        console.error(`Could not read the library item '${attachmentId}'`, e);
    }
}
