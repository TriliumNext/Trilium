import type {
    ExcalidrawElbowArrowElement, ExcalidrawElement
} from "@excalidraw/excalidraw/element/types";
import type { LibraryItem } from "@excalidraw/excalidraw/types";
import type { SavedAttachmentBase, SavedAttachmentRow } from "@triliumnext/commons";

/** The title of the attachment in which a canvas saves a library item. */
export function getItemTitle({ id, name }: LibraryItem) {
    return `${id}${name}`;
}

/** The properties of all kinds of elements. */
type ElementProperty<T = ExcalidrawElement | ExcalidrawElbowArrowElement> =
    T extends unknown ? keyof T : never;

/**
 * Whether two items that differ in a property are two versions of an item. The properties that are
 * not compared follow from others, or Excalidraw changes them when it reads a file.
 */
const IS_COMPARED: Record<ElementProperty, boolean> = {
    id: true, type: true, x: true, y: true, width: true, height: true, angle: true, seed: true,
    strokeColor: true, backgroundColor: true, fillStyle: true, strokeWidth: true,
    strokeStyle: true, roundness: true, roughness: true, opacity: true, groupIds: true,
    frameId: true, link: true, locked: true, customData: true, boundElements: false,
    isDeleted: false, index: false, updated: false, version: false, versionNonce: false,
    // Text and frames
    text: true, originalText: true, fontSize: true, fontFamily: true, lineHeight: true,
    textAlign: true, verticalAlign: true, autoResize: true, containerId: true, name: true,
    // Lines, arrows and pen strokes
    points: true, startArrowhead: true, endArrowhead: true, startBinding: true, endBinding: true,
    elbowed: true, fixedSegments: true, startIsSpecial: true, endIsSpecial: true,
    pressures: true, simulatePressure: true, lastCommittedPoint: false,
    // Images
    fileId: true, scale: true, crop: true, status: false
};
const COMPARED_PROPERTIES = Object.entries(IS_COMPARED)
    .filter(([ , isCompared ]) => isCompared).map(([ property ]) => property);

/** What tells the versions of an item apart. A property that is missing is like one that is off. */
export function getItemContent({ elements }: LibraryItem) {
    // Excalidraw deletes a text without content, and leaves it out the next time.
    const shownElements = elements.filter(({ isDeleted }) => !isDeleted);
    return JSON.stringify(shownElements.map((element: Record<string, unknown>) =>
        COMPARED_PROPERTIES.map((property) => element[property] || null)));
}

/** A library item as the canvas read it from its attachment, or as it saved it since. */
export interface SavedItem {
    /** The title of the attachment. */
    title: string;
    /** `null` if a save is on its way or failed, and the server can have the change or not. */
    content: string | null;
    position: number;
    /** The blob that the canvas read or saved last, or an empty text if there is none. */
    blobId: string;
    /** Set until the canvas saves another version of the item. */
    attachmentId?: string;
}

/**
 * The library that a canvas has saved, by the titles of the items in the editor. The title of an
 * attachment is another one if two attachments have it.
 */
export type SavedLibrary = ReadonlyMap<string, SavedItem>;

export function isLibrarySaved(items: LibraryItem[], library: SavedLibrary) {
    return items.length === library.size && items.every((item) =>
        library.get(getItemTitle(item))?.content === getItemContent(item));
}

/** What a save of a library sends, and what the canvas has saved by then. */
export interface LibraryChange {
    rows: SavedAttachmentRow[];
    /** The saved library until the server answers. */
    pending: SavedLibrary;
    /** The saved library after the answer. */
    saved: SavedLibrary;
}

/** The change from the saved library `last` to `items`, without the items that stay as they are. */
export function getLibraryChange(items: LibraryItem[], last: SavedLibrary): LibraryChange {
    const rows: SavedAttachmentRow[] = [];
    const [ pending, saved ] = [ new Map<string, SavedItem>(), new Map<string, SavedItem>() ];
    const [ titles, contents ] = [ items.map(getItemTitle), items.map(getItemContent) ];
    const lastPositions = titles.map((title, index) => {
        const lastItem = last.get(title);
        return lastItem?.content === contents[index] ? lastItem.position : undefined;
    });
    const positions = getPositions(lastPositions);
    const sentTitles = new Set(
        titles.filter((_title, index) => positions[index] !== lastPositions[index]));
    for (const [ index, title ] of titles.entries()) {
        const [ content, position ] = [ contents[index], positions[index] ];
        const lastItem = last.get(title);
        // An attachment whose title another item needs is saved again under the title of its own.
        if (lastItem && !sentTitles.has(title) && !sentTitles.has(lastItem.title)) {
            pending.set(title, lastItem);
            saved.set(title, lastItem);
            continue;
        }

        const blobId = lastItem?.blobId ?? "";
        rows.push({ ...ROW, title, content: JSON.stringify(items[index]), position, blobId });
        pending.set(title, { title, content: null, position, blobId });
        saved.set(title, { title, content, position, blobId });
    }

    for (const [ key, lastItem ] of last) {
        const { title, blobId, attachmentId } = lastItem;
        const isReplaced = key === title && saved.has(key);
        if (isReplaced || saved.get(key) === lastItem) continue;

        rows.push({ ...ROW, title, content: "", blobId, attachmentId, isDeleted: true });
        pending.set(saved.has(key) && attachmentId ? attachmentId : key,
            { ...lastItem, content: null });
    }
    return { rows, pending, saved };
}

const ROW = { role: "canvasLibraryItem", mime: "application/json" };

/** The saved library after `change`, for which the server has answered with `attachments`. */
export function getSavedLibrary(
    { rows, saved }: LibraryChange, attachments: readonly SavedAttachmentBase[]
): SavedLibrary {
    const library = new Map(saved);
    for (const { title } of rows) {
        const item = library.get(title);
        const attachment = attachments.find((other) => other.title === title);
        if (item && attachment) library.set(title, { ...item, blobId: attachment.blobId });
    }
    return library;
}

/**
 * The positions of the items of a library, from `lastPositions`, those of the items that did not
 * change. These keep them, if they are in order. Any other item goes before the next one.
 */
function getPositions(lastPositions: (number | undefined)[]) {
    const lastPosition = Math.max(0, ...lastPositions.filter((position) => position !== undefined));
    let next = 10 + Math.max(10 * lastPositions.length, lastPosition + 10);
    let isNextKept = false;
    return lastPositions.toReversed().map((position = Infinity) => {
        // Two pages can have saved their items at one position.
        const isKept = position < next || (isNextKept && position === next);
        next = isKept ? position : next - 10;
        isNextKept = isKept;
        return next;
    }).toReversed();
}
