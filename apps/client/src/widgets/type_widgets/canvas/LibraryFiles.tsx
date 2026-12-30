import { loadLibraryFromBlob } from "@excalidraw/excalidraw";
import type {
    ExcalidrawImperativeAPI, LibraryItem, LibraryItems
} from "@excalidraw/excalidraw/types";
import type { CanvasLibraryFile, WebSocketMessage } from "@triliumnext/commons";
import { CANVAS_LIBRARY_OFF_LABEL, isCanvasLibrary } from "@triliumnext/commons/src/lib/notes.js";
import type { RefObject } from "preact";
import { flushSync } from "preact/compat";
import { useEffect, useState } from "preact/hooks";

import server from "../../../services/server";
import { randomString } from "../../../services/utils";
import { subscribeToMessages, subscribeToReconnect } from "../../../services/ws";
import { isLibraryOpen } from "./CanvasEmbedTools";
import { getItemContent, getItemTitle } from "./library_items";

/**
 * Adds the items of the library files (`.excalidrawlib`) in the database to the library of an
 * editor while its sidebar is open. Renders inside `<Excalidraw>`, which has its API by then.
 */
export default function LibraryFiles({ apiRef, root }: {
    apiRef: RefObject<ExcalidrawImperativeAPI | null>;
    /** The element that contains the editor. */
    root: HTMLElement | null;
}) {
    const [ isOpen, setOpen ] = useState(false);

    useEffect(() => apiRef.current?.onChange((_elements, appState) =>
        setOpen(isLibraryOpen(appState))), [ apiRef ]);

    useEffect(() => {
        const api = apiRef.current;
        if (!isOpen || !api) return;

        const show = () => {
            if (shownEditor === api) return;
            shownEditor = api;
            void showLibrary(api);
            void loadLibraryFiles();
        };
        show();
        // The pointer can return to a docked library after another one was opened.
        root?.addEventListener("pointerenter", show);
        return () => {
            root?.removeEventListener("pointerenter", show);
            if (shownEditor === api) shownEditor = null;
        };
    }, [ isOpen, root, apiRef ]);

    return null;
}

/**
 * The editor whose open library the page shows. Excalidraw has one library store for all editors
 * of a page: every sidebar shows the library that was updated last, and adds items to that one.
 */
let shownEditor: ExcalidrawImperativeAPI | null = null;

/**
 * Follows a change of the library of the editor in `root`. `api` is `null` while the editor loads.
 */
export function followLibrary(
    api: ExcalidrawImperativeAPI | null, root: HTMLElement | null, items: LibraryItems
) {
    if (api && root) {
        const library = libraries.get(api) ?? EMPTY_LIBRARY;
        // An item that the user removes, and then imports again, is the canvas's own.
        const ids = new Set(items.map(({ id }) => id));
        const givenContents = new Map(
            [ ...library.givenContents ].filter(([ id ]) => ids.has(id)));
        const newLibrary = { ...library, givenContents };
        const isImported = hasImportedItem(items, newLibrary);
        libraries.set(api, { ...newLibrary, isCorrected: isImported });
        // Only once, or an item that Excalidraw changes each time would be corrected forever.
        if (isImported && !library.isCorrected) void showLibrary(api);
        // The sidebar shows the change by then.
        requestAnimationFrame(() => clearStaleSelection(api, root));
    }
    if (shownEditor && shownEditor !== api) void showLibrary(shownEditor);
}

/** Shows the library of another note in `api`, which saves it as `ownItems`. */
export async function showNoteLibrary(api: ExcalidrawImperativeAPI, ownItems: LibraryItem[]) {
    // What was selected in the last note must not be removed from this one.
    clearSelection(api);
    const newItems = ownItems.map((item) => ({ item, savedId: item.id }));
    await api.updateLibrary({ libraryItems: () => addFileItems(api, newItems), merge: false });
}

/**
 * Replaces the canvas's own items in the library of `api`, after they changed elsewhere. `getItems`
 * gets the present ones, and returns the new ones, or `null` to leave the library as it is.
 */
export async function refreshNoteLibrary(
    api: ExcalidrawImperativeAPI, getItems: (ownItems: LibraryItem[]) => LibraryItem[] | null
) {
    await api.updateLibrary({
        libraryItems: (items) => {
            const newItems = getItems(getOwnItems(api, items));
            if (!newItems) return items;

            // An item that is still there keeps its ID on the page, and so stays selected.
            const getKey = (item: LibraryItem, savedId: string) =>
                `${getItemTitle({ ...item, id: savedId })} ${getItemContent(item)}`;
            const shownIds = new Map(findOwnItems(items, libraries.get(api)).map(
                ({ item, savedId }) => [ getKey(item, savedId), item.id ]));
            return addFileItems(api, newItems.map((item) => {
                const id = shownIds.get(getKey(item, item.id)) ?? item.id;
                return { item: { ...item, id }, savedId: item.id };
            }));
        },
        merge: false
    });
}

/**
 * Clears the selection in the library of `api` if a selected item is gone. Excalidraw would count
 * that item until the library closes, and offer no command for the whole library.
 */
function clearStaleSelection(api: ExcalidrawImperativeAPI, root: HTMLElement) {
    const count = Number(root.querySelector(COUNTER_SELECTOR)?.textContent ?? 0);
    const marked = root.querySelectorAll(".library-unit__checkbox.is-checked").length;
    if (count > marked) clearSelection(api);
}

/** The number of selected items, which the menu of the library shows if there are any. */
const COUNTER_SELECTOR = ".library-actions-counter";

function clearSelection(api: ExcalidrawImperativeAPI) {
    const { openSidebar } = api.getAppState();
    if (!openSidebar || !document.querySelector(COUNTER_SELECTOR)) return;

    // Without its tab, the library unmounts and loses the selection. The sidebar stays open.
    for (const sidebar of [ { ...openSidebar, tab: "" }, openSidebar ]) {
        flushSync(() => api.updateScene({ appState: { openSidebar: sidebar } }));
    }
}

/** Updates the library of `api` to its own items and those of the library files. */
async function showLibrary(api: ExcalidrawImperativeAPI) {
    await api.updateLibrary({
        libraryItems: (items) => addFileItems(api, findOwnItems(items, libraries.get(api))),
        merge: false
    });
}

/** What Trilium knows of the items in the library of an editor. */
interface EditorLibrary {
    /** The contents of the items that come from library files, by their IDs. */
    givenContents: ReadonlyMap<string, string>;
    /** The IDs under which the canvas saves its own items, by those in the library. */
    savedIds: ReadonlyMap<string, string>;
    /** Whether `followLibrary()` has corrected the last change, which was an import. */
    isCorrected: boolean;
}

const EMPTY_LIBRARY: EditorLibrary =
    { givenContents: new Map(), savedIds: new Map(), isCorrected: false };
const libraries = new WeakMap<ExcalidrawImperativeAPI, EditorLibrary>();

/** An item of a canvas, with its ID on the page, and the ID under which the canvas saves it. */
interface OwnItem {
    item: LibraryItem;
    savedId: string;
}

/** The items in the library of `api` that a canvas saves: all but those of library files. */
export function getOwnItems(api: ExcalidrawImperativeAPI, items: LibraryItems) {
    return findOwnItems(items, libraries.get(api)).map(({ item, savedId }): LibraryItem =>
        ({ ...item, id: savedId }));
}

function findOwnItems(
    items: LibraryItems, { givenContents, savedIds }: EditorLibrary = EMPTY_LIBRARY
): OwnItem[] {
    const givenIds = new Set(givenContents.keys());
    // An imported item comes before the given one that it was exported from.
    return items.toReversed().filter(({ id }) => !givenIds.delete(id)).toReversed()
        .map((item) => ({ item, savedId: savedIds.get(item.id) ?? item.id }));
}

/** Whether the library has an own item that `addFileItems()` would change, as after an import. */
function hasImportedItem(items: LibraryItems, library: EditorLibrary) {
    const contents = new Set(library.givenContents.values());
    const [ ids, titles ] = [ new Set<string>(), new Set<string>() ];
    const importedItems = findOwnItems(items, library).filter(({ item, savedId }) => {
        const title = getItemTitle({ ...item, id: savedId });
        const isRepeated = ids.has(item.id) || titles.has(title);
        ids.add(item.id);
        titles.add(title);
        const isOther = getShownId(item) !== item.id;
        // The picture can be that of either content by now, so none of them keeps the ID.
        if (isOther) contentsById.set(item.id, null);
        return isRepeated || isOther || contents.has(getItemContent(item));
    });
    return importedItems.length > 0;
}

/** The library to show in `api`: `ownItems`, and those of the library files while it is open. */
function addFileItems(api: ExcalidrawImperativeAPI, ownItems: OwnItem[]) {
    const [ shownItems, savedIds ] = [ new Map<string, LibraryItem>(), new Map<string, string>() ];
    const savedTitles = new Set<string>();
    // Of two items with one title, the first one was imported. The other one stays saved as it is.
    for (const { item, savedId } of ownItems.toReversed()) {
        const isSaved = (id: string) => savedTitles.has(getItemTitle({ ...item, id }));
        // A copy is saved under the ID that the page shows it with.
        const isCopy = isSaved(savedId);
        const shownId = getShownId(item);
        const isTaken = shownItems.has(shownId) || (isCopy && isSaved(shownId));
        const id = isTaken ? randomString(12) : shownId;
        shownItems.set(id, { ...item, id });
        savedIds.set(id, isCopy ? id : savedId);
        savedTitles.add(getItemTitle({ ...item, id: isCopy ? id : savedId }));
    }
    const items = [ ...shownItems.values() ].reverse();

    const givenContents = new Map<string, string>();
    if (isLibraryOpen(api.getAppState())) {
        // The canvas or another file can have the same item.
        const contents = new Set(items.map(getItemContent));
        for (const item of fileItems) {
            const content = getItemContent(item);
            if (contents.has(content)) continue;
            const id = getShownId(item);
            items.push({ ...item, id });
            contents.add(content);
            givenContents.set(id, content);
        }
    }
    libraries.set(api, { ...(libraries.get(api) ?? EMPTY_LIBRARY), givenContents, savedIds });
    return items;
}

/** The content that each ID stands for on this page, or `null` if it has stood for two. */
const contentsById = new Map<string, string | null>();
/** The other IDs of items whose own one stands for another content, by that ID and the content. */
const otherIds = new Map<string, string>();

/**
 * The ID under which the page shows an item: its own one, unless that stands for another content.
 * Excalidraw selects, exports and removes items by ID, and keeps their pictures by ID.
 */
function getShownId(item: LibraryItem) {
    const content = getItemContent(item);
    const key = `${item.id} ${content}`;
    const id = otherIds.get(key) ?? item.id;
    const shownContent = contentsById.get(id);
    if (shownContent === undefined || shownContent === content) {
        contentsById.set(id, content);
        return id;
    }
    const otherId = randomString(12);
    otherIds.set(key, otherId);
    contentsById.set(otherId, content);
    return otherId;
}

/** The IDs of the items that were read from library files, by their contents. */
const fileItemIds = new Map<string, string>();

/** The items of all library files, in the order of the files. */
let fileItems: LibraryItem[] = [];
/** The files of the last list, by their blob IDs. */
let libraryFiles = new Map<string, LibraryFile>();
/** The IDs of the notes and attachments in the last list. */
let listedIds: ReadonlySet<string> = new Set();
/** The last request for the list. */
let lastRequest: ListRequest | undefined;

interface LibraryFile {
    entityId: string;
    /** The items of this version of the file, or of the last one until this one is read. */
    items: LibraryItem[];
    /** Resolves once this version is read. */
    whenRead: Promise<void>;
}

interface ListRequest {
    isAnswered: boolean;
    /** The messages that the page got before the answer. */
    messages: WebSocketMessage[];
}

/** Lists the library files, reads those that are new, and offers their items. */
async function loadLibraryFiles() {
    const request: ListRequest = { isAnswered: false, messages: [] };
    lastRequest = request;
    try {
        const list = await server.get<CanvasLibraryFile[]>("canvas-libraries").finally(() => {
            request.isAnswered = true;
        });
        // A later request has the newer list, even if its answer came first.
        if (request !== lastRequest) return;

        listedIds = new Set(list.map(({ entityId }) => entityId));
        // The server can have made the list before a change that the page knows of.
        if (request.messages.some(changesLibraryFiles)) return await loadLibraryFiles();

        const lastItems = new Map(
            Array.from(libraryFiles.values(), ({ entityId, items }) => [ entityId, items ]));
        libraryFiles = new Map(list.map((file) => {
            const { entityId, blobId } = file;
            const version = libraryFiles.get(blobId)
                ?? readLibraryFile(file, lastItems.get(entityId));
            // Of several files with the same content, another one can be in the list now.
            version.entityId = entityId;
            return [ blobId, version ];
        }));
        // A file that is gone does not wait for those that are still read.
        offerFileItems();
        await Promise.all(Array.from(libraryFiles.values(), ({ whenRead }) => whenRead));
        offerFileItems();
    } catch (e) {
        console.error("Could not load the library files", e);
    }
}

/** Offers the items of the files in the last list, and shows them if any changed. */
function offerFileItems() {
    const items = Array.from(libraryFiles.values(), (file) => file.items).flat();
    const isChanged = items.length !== fileItems.length
        || items.some((item, index) => item !== fileItems[index]);
    if (!isChanged) return;

    fileItems = items;
    if (shownEditor) void showLibrary(shownEditor);
}

/** Starts to read a library file, which has the items of its last version until then. */
function readLibraryFile(
    { entityName, entityId, blobId }: CanvasLibraryFile, lastItems: LibraryItem[] = []
) {
    const read = async () => {
        try {
            const response = await fetch(`api/${entityName}/${entityId}/open?blobId=${blobId}`);
            if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);

            const items = await loadLibraryFromBlob(await response.blob(), "published");
            // An item keeps its ID, and so stays selected, if its file changes or another has it.
            file.items = items.map((item): LibraryItem => {
                const content = getItemContent(item);
                const id = fileItemIds.get(content) ?? randomString(12);
                fileItemIds.set(content, id);
                return { ...item, id, status: "published" };
            });
        } catch (e) {
            console.error(`Could not read the library in ${entityName} '${entityId}'`, e);
            file.items = [];
            if (libraryFiles.get(blobId) !== file) return;
            // The next list tries again, right now if another file has this content.
            libraryFiles.delete(blobId);
            if (file.entityId !== entityId) void loadLibraryFiles();
        }
    };
    const file: LibraryFile = { entityId, items: lastItems, whenRead: Promise.resolve() };
    file.whenRead = read();
    return file;
}

subscribeToMessages((message) => {
    if (lastRequest && !lastRequest.isAnswered) lastRequest.messages.push(message);
    if (shownEditor && changesLibraryFiles(message)) void loadLibraryFiles();
});
// The page misses the changes while it is not connected.
subscribeToReconnect(() => {
    if (shownEditor) void loadLibraryFiles();
});

/**
 * Whether a message is about a change of a library file that was listed, or of one to list. The
 * list has the protected files only during a protected session.
 */
function changesLibraryFiles(message: WebSocketMessage) {
    if (message.type === "protectedSessionLogin") return true;

    return message.type === "frontend-update"
        && message.data.entityChanges.some(({ entityId, entity }) =>
            listedIds.has(entityId) || listedIds.has(entity?.noteId)
            || entity?.name === CANVAS_LIBRARY_OFF_LABEL || entity?.name === "archived"
            || isCanvasLibrary(entity?.mime, entity?.title, entity?.value));
}
