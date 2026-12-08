import type { AppState, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import type { NoteType } from "@triliumnext/commons";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { buildNote } from "../../../test/easy-froca";
import {
    addNoteElements, createNoteElements, createNoteLinkElement, getMaxImageSize, getViewCenter,
    isImageNote, linkElements
} from "./note_elements";

vi.mock("@excalidraw/excalidraw", () => ({
    CaptureUpdateAction: { IMMEDIATELY: "IMMEDIATELY" },
    // Measures a text 100 by 20, as Excalidraw measures it on the canvas.
    convertToExcalidrawElements: (skeletons: { type: string }[]) => skeletons.map((skeleton) => ({
        id: skeleton.type, ...(skeleton.type === "text" && { width: 100, height: 20 }), ...skeleton
    })),
    newElementWith: (element: object, updates: object) => ({ ...element, ...updates, version: 2 }),
    restoreElements: (elements: object[]) =>
        elements.map((element, index) => ({ id: `embeddable${index}`, ...element }))
}));

describe("note elements", () => {
    let response: { ok: boolean, type: string };

    beforeEach(() => {
        response = { ok: true, type: "image/png" };
        vi.stubGlobal("fetch", vi.fn(async () => ({
            ok: response.ok,
            status: response.ok ? 200 : 404,
            blob: async () => new Blob([ "png" ], { type: response.type })
        })));
        vi.spyOn(HTMLImageElement.prototype, "decode").mockResolvedValue();
        vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(800);
        vi.spyOn(HTMLImageElement.prototype, "naturalHeight", "get").mockReturnValue(600);
        vi.spyOn(console, "error").mockImplementation(() => {});
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it("tells an image note, or a file note of an image, from any other note", () => {
        const isImage = (type: NoteType, mime: string) => (
            isImageNote(buildNote({ title: "N", type, mime }))
        );
        expect(isImage("image", "image/jpeg")).toBe(true);
        expect(isImage("file", "image/webp")).toBe(true);
        expect(isImage("file", "application/pdf")).toBe(false);
        expect(isImageNote(buildNote({ title: "Text", type: "text", content: "" }))).toBe(false);
    });

    it("shows an image note as an image that links to it, fitted and centered", async () => {
        const note = buildNote({ title: "a.png", type: "image", mime: "image/png" });
        const { elements, files } = await createNoteElements([ note.noteId ], 500, 400, {
            width: 400, height: 400
        });

        expect(fetch).toHaveBeenCalledWith(`api/images/${note.noteId}/a.png`);
        // 800 × 600 halved to fit 400 wide, centered on 500, 400.
        expect(elements).toEqual([ expect.objectContaining({
            type: "image", status: "saved", x: 300, y: 250, width: 400, height: 300,
            link: `root/${note.noteId}`
        }) ]);
        expect(files).toEqual([ expect.objectContaining({
            id: elements[0]?.type === "image" ? elements[0].fileId : undefined,
            mimeType: "image/png",
            dataURL: expect.stringMatching(/^data:image\/png/)
        }) ]);
        expect(files[0]?.id).toMatch(/^[A-Za-z0-9]{20}\.png$/);
    });

    it("reads a file note of an image from the file", async () => {
        const note = buildNote({ title: "Scan", type: "file", mime: "image/png" });
        const { elements } = await createNoteElements([ note.noteId ], 0, 0, {
            width: 2000, height: 2000
        });

        expect(fetch).toHaveBeenCalledWith(`api/notes/${note.noteId}/open`);
        expect(elements).toEqual([
            expect.objectContaining({ type: "image", width: 800, height: 600 })
        ]);
    });

    it("shows any other note, or an image it cannot read, in an embeddable, stacked", async () => {
        const text = buildNote({ title: "Text", type: "text", content: "" });
        const unreadable = buildNote({ title: "b.png", type: "image", mime: "image/png" });
        response = { ok: false, type: "text/html" };

        const { elements, files } = await createNoteElements(
            [ text.noteId, unreadable.noteId ], 500, 400, { width: 400, height: 400 }
        );

        // Centered as an image is: 480 × 320, the second one a step further.
        expect(elements).toEqual([
            expect.objectContaining({
                type: "embeddable", x: 260, y: 240, width: 480, height: 320,
                link: `root/${text.noteId}`
            }),
            expect.objectContaining({
                type: "embeddable", x: 284, y: 264, link: `root/${unreadable.noteId}`
            })
        ]);
        expect(files).toEqual([]);
    });

    it("adds the elements with their files, selected, in one step of the history", () => {
        const updateScene = vi.fn();
        const addFiles = vi.fn();
        const api = {
            addFiles, updateScene, getSceneElements: () => [ { id: "existing" } ]
        } as unknown as ExcalidrawImperativeAPI;
        const files = [ { id: "f1" } ];

        addNoteElements(api, { elements: [ { id: "a" }, { id: "b" } ], files } as never);

        expect(addFiles).toHaveBeenCalledExactlyOnceWith(files);
        expect(updateScene).toHaveBeenCalledExactlyOnceWith({
            elements: [ { id: "existing" }, { id: "a" }, { id: "b" } ],
            appState: { selectedElementIds: { a: true, b: true } },
            captureUpdate: "IMMEDIATELY"
        });
    });

    it("writes the title of a note as a centered text that links to it", async () => {
        const note = buildNote({ title: "Plans", type: "text", content: "" });
        const appState = {
            currentItemFontSize: 28, currentItemFontFamily: 5, currentItemStrokeColor: "#e03131"
        } as unknown as AppState;

        expect(await createNoteLinkElement(note.noteId, 500, 400, appState)).toMatchObject({
            type: "text", text: "Plans", link: `root/${note.noteId}`, x: 450, y: 390,
            fontSize: 28, fontFamily: 5, strokeColor: "#e03131"
        });
    });

    it("links the chosen elements to a note, and only them, in one step of the history", () => {
        const updateScene = vi.fn();
        const api = {
            updateScene, getSceneElements: () => [ { id: "a" }, { id: "b" }, { id: "c" } ]
        } as unknown as ExcalidrawImperativeAPI;

        linkElements(api, new Set([ "a", "c" ]), "target");

        expect(updateScene).toHaveBeenCalledExactlyOnceWith({
            elements: [
                { id: "a", link: "root/target", version: 2 },
                { id: "b" },
                { id: "c", link: "root/target", version: 2 }
            ],
            captureUpdate: "IMMEDIATELY"
        });
    });

    it("finds the middle of the view, in scene coordinates", () => {
        const api = {
            getAppState: () => ({
                width: 800, height: 400, scrollX: 10, scrollY: 20, zoom: { value: 2 }
            })
        } as unknown as ExcalidrawImperativeAPI;
        expect(getViewCenter(api)).toEqual({ x: 190, y: 80 });
    });

    it("fits an image in most of the view, at its zoom", () => {
        const api = {
            getAppState: () => ({ width: 1000, height: 500, zoom: { value: 2 } })
        } as unknown as ExcalidrawImperativeAPI;
        expect(getMaxImageSize(api)).toEqual({ width: 400, height: 200 });
    });
});
