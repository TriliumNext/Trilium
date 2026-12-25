import {
    CaptureUpdateAction, convertToExcalidrawElements, newElementWith, restoreElements
} from "@excalidraw/excalidraw";
import type {
    ExcalidrawElement, ExcalidrawEmbeddableElement, FileId
} from "@excalidraw/excalidraw/element/types";
import type {
    AppState, BinaryFileData, DataURL, ExcalidrawImperativeAPI
} from "@excalidraw/excalidraw/types";
import {
    imageExtensionForMime, isAcceptedImageMime
} from "@triliumnext/commons/src/lib/image_mimes.js";

import type FNote from "../../../entities/fnote";
import froca from "../../../services/froca";
import { getNoteImageUrl } from "../../../services/image_urls";
import { getUrlForDownload } from "../../../services/open";
import { randomString } from "../../../services/utils";
import { blobToDataURL } from "./image_attachments";
import { fetchImage, getNaturalSize } from "./image_to_drawing";

/** Default size of an embeddable that shows a note, dropped onto the canvas or inserted. */
export const EMBEDDABLE_WIDTH = 480;
export const EMBEDDABLE_HEIGHT = 320;
/** Offset between successive notes when several are added at once. */
const STACK_OFFSET = 24;
/** The part of the view that an image added to the drawing can take at most. */
const MAX_IMAGE_SHARE = 0.8;

/** The elements that show notes on a drawing, and the files of the images among them. */
export interface NoteElements {
    elements: ExcalidrawElement[];
    files: BinaryFileData[];
}

/**
 * Creates the elements that show `noteIds` on a drawing, the first centered on `x`, `y` in scene
 * coordinates and each next one a step down and to the right. An image note, or a file note of an
 * image, becomes an image of it, at most `maxSize`, linking to the note: an embeddable would leave
 * it out of every picture of the drawing, which draws an embeddable as a blank link. Any other
 * note, and an image that cannot be read, becomes an embeddable that shows the note.
 */
export async function createNoteElements(
    noteIds: string[], x: number, y: number, maxSize: { width: number, height: number }
): Promise<NoteElements> {
    const result: NoteElements = { elements: [], files: [] };
    for (const [ index, noteId ] of noteIds.entries()) {
        const centerX = x + index * STACK_OFFSET;
        const centerY = y + index * STACK_OFFSET;
        const note = await froca.getNote(noteId);
        const image = note && isImageNote(note)
            ? await createNoteImage(note, centerX, centerY, maxSize).catch((e: unknown) => {
                console.error(`Could not show the image of the note '${noteId}'`, e);
                return null;
            })
            : null;
        if (image) {
            result.elements.push(image.element);
            result.files.push(image.file);
        } else {
            result.elements.push(...createNoteEmbeddables([ noteId ],
                centerX - EMBEDDABLE_WIDTH / 2, centerY - EMBEDDABLE_HEIGHT / 2));
        }
    }
    return result;
}

/**
 * Creates a text element with the title of the note `noteId`, linking to it, centered on `x`, `y`
 * in scene coordinates and in the text style of `appState`, as the text tool writes.
 */
export async function createNoteLinkElement(
    noteId: string, x: number, y: number, appState: AppState
) {
    const note = await froca.getNote(noteId);
    const [ element ] = convertToExcalidrawElements([ {
        type: "text",
        text: note?.title ?? noteId,
        x,
        y,
        fontSize: appState.currentItemFontSize,
        fontFamily: appState.currentItemFontFamily,
        strokeColor: appState.currentItemStrokeColor,
        link: `root/${noteId}`
    } ]);
    return { ...element, x: x - element.width / 2, y: y - element.height / 2 } as ExcalidrawElement;
}

/** Links the elements `elementIds` of the drawing of `api` to the note `noteId`, in one step. */
export function linkElements(
    api: ExcalidrawImperativeAPI, elementIds: ReadonlySet<string>, noteId: string
) {
    api.updateScene({
        elements: api.getSceneElements().map((element) => (elementIds.has(element.id)
            ? newElementWith(element, { link: `root/${noteId}` })
            : element)),
        captureUpdate: CaptureUpdateAction.IMMEDIATELY
    });
}

/** The middle of the view of the drawing of `api`, in scene coordinates. */
export function getViewCenter(api: ExcalidrawImperativeAPI) {
    const { width, height, scrollX, scrollY, zoom } = api.getAppState();
    return { x: width / 2 / zoom.value - scrollX, y: height / 2 / zoom.value - scrollY };
}

/** The largest size of an image added to the drawing of `api`, most of its view. */
export function getMaxImageSize(api: ExcalidrawImperativeAPI) {
    const { width, height, zoom } = api.getAppState();
    return {
        width: width / zoom.value * MAX_IMAGE_SHARE,
        height: height / zoom.value * MAX_IMAGE_SHARE
    };
}

/** Adds `elements` and their `files` to the drawing of `api`, selected, as one step of history. */
export function addNoteElements(api: ExcalidrawImperativeAPI, { elements, files }: NoteElements) {
    api.addFiles(files);
    api.updateScene({
        elements: [ ...api.getSceneElements(), ...elements ],
        appState: {
            selectedElementIds: Object.fromEntries(elements.map(({ id }) => [ id, true ]))
        },
        captureUpdate: CaptureUpdateAction.IMMEDIATELY
    });
}

/**
 * Creates an embeddable element for each of `noteIds`, linking to the note (`root/<noteId>`), the
 * first with its top left corner at `x`, `y` in scene coordinates and each next one a step down
 * and to the right.
 */
function createNoteEmbeddables(noteIds: string[], x: number, y: number) {
    // `restoreElements` (rather than `convertToExcalidrawElements`) normalizes these partial
    // elements: Excalidraw's element factory is skipped for embeddables, so a bare skeleton
    // would omit `backgroundColor`/`strokeColor`/`seed`/etc. and crash hit-testing. restore
    // fills every default (and generates fresh ids). We assert to the concrete embeddable type
    // (a superset of these literals); an embeddable array is a valid restoreElements input.
    const partialElements = noteIds.map((noteId, i) => ({
        type: "embeddable",
        x: x + i * STACK_OFFSET,
        y: y + i * STACK_OFFSET,
        width: EMBEDDABLE_WIDTH,
        height: EMBEDDABLE_HEIGHT,
        link: `root/${noteId}`
    })) as ExcalidrawEmbeddableElement[];

    return restoreElements(partialElements, null);
}

/** Whether `note` is an image, as an image note or a file note of an image. */
export function isImageNote(note: FNote) {
    return note.type === "image" || (note.type === "file" && isAcceptedImageMime(note.mime));
}

/**
 * Creates the image element of the image note `note`, centered on `x`, `y` and scaled down to fit
 * `maxSize`, with the file that holds its bytes, which the canvas saves as an attachment.
 */
async function createNoteImage(
    note: FNote, x: number, y: number, maxSize: { width: number, height: number }
) {
    const image = await fetchImage(note.type === "image"
        ? getNoteImageUrl(note.noteId, note.title)
        : getUrlForDownload(`api/notes/${note.noteId}/open`));
    const natural = await getNaturalSize(image);
    const scale = Math.min(1, maxSize.width / natural.width, maxSize.height / natural.height);
    const width = natural.width * scale;
    const height = natural.height * scale;

    const fileId = `${randomString(20)}.${imageExtensionForMime(image.type)}` as FileId;
    const file: BinaryFileData = {
        id: fileId,
        mimeType: image.type as BinaryFileData["mimeType"],
        dataURL: await blobToDataURL(image) as DataURL,
        created: Date.now()
    };
    const [ element ] = convertToExcalidrawElements([ {
        type: "image",
        fileId,
        status: "saved",
        x: x - width / 2,
        y: y - height / 2,
        width,
        height,
        link: `root/${note.noteId}`
    } ]);
    return { element, file };
}
