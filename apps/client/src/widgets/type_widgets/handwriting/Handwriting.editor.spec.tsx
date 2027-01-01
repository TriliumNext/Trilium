import { HANDWRITING_FORMAT_VERSION } from "@triliumnext/commons/src/lib/handwriting.js";
import { HANDWRITING_MIME } from "@triliumnext/commons/src/lib/notes.js";
import { render } from "preact";
import { act } from "preact/test-utils";
import {
    afterEach, beforeEach, describe, expect, it, type MockInstance, onTestFinished, vi
} from "vitest";

import appContext from "../../../components/app_context";
import Component from "../../../components/component";
import NoteContext from "../../../components/note_context";
import type FAttachment from "../../../entities/fattachment";
import type FNote from "../../../entities/fnote";
import type LoadResults from "../../../services/load_results";
import options from "../../../services/options";
import server from "../../../services/server";
import toast from "../../../services/toast";
import { buildNote } from "../../../test/easy-froca";
import { TREE_CLIPBOARD_TYPE } from "../../react/hooks/drag";
import { ParentComponent } from "../../react/react_utils";
import {
    createImage, createStroke, type InkLayout, type InkTool, parseInkDocument,
    type SavedInkDocument, serializeInkDocument
} from "./ink_document";
import type InkSurface from "./ink_surface";

const surfaces = vi.hoisted(() => [] as InkSurface[]);
const chooseNote = vi.hoisted(() => vi.fn());
const loadPicture = vi.hoisted(() => vi.fn());
const openPdf = vi.hoisted(() => vi.fn());
const boox = vi.hoisted(() => ({ schedule: vi.fn(), setMode: vi.fn(), handOverStroke: vi.fn() }));
const useBooxInk = vi.hoisted(() => vi.fn());

vi.mock("../../../services/i18n", () => ({ t: (key: string) => key }));
vi.mock("../../../services/dialog", () => ({ default: { chooseNote } }));
vi.mock("./ink_surface", async (importOriginal) => {
    const original = await importOriginal<typeof import("./ink_surface")>();
    return {
        ...original,
        default: class extends original.default {
            constructor(...args: ConstructorParameters<typeof original.default>) {
                super(...args);
                surfaces.push(this);
            }
        }
    };
});
vi.mock("./handwriting_files", async (importOriginal) => ({
    ...(await importOriginal<typeof import("./handwriting_files")>()), loadPicture
}));
vi.mock("./ink_pdf", async (importOriginal) => ({
    ...(await importOriginal<typeof import("./ink_pdf")>()), openPdf
}));
vi.mock("./boox_ink", async (importOriginal) => ({
    ...(await importOriginal<typeof import("./boox_ink")>()),
    useBooxInk: (...args: unknown[]) => {
        useBooxInk(...args);
        return { current: boox };
    }
}));
vi.mock("./TextBoxEditor", () => ({
    default: ({ edited }: { edited?: { key: string } }) => (
        <div className="mock-editor" data-key={edited?.key} />
    )
}));
vi.mock("../canvas/NoteEmbeddable", () => ({
    default: ({ noteId }: { noteId: string }) => <div className="mock-note" data-note={noteId} />
}));

const { default: Handwriting } = await import("./Handwriting");

const IMAGE_URL = "api/attachments/img1/image/a.png";
const PDF_URL = "api/attachments/pdf1/open";
const VIEW = { x: 300, y: 250, zoom: 1 };
const THUMBNAIL = {
    role: "image", mime: "image/svg+xml", title: "handwriting-export.svg", content: "<svg/>",
    position: 0
};

describe("Handwriting", () => {
    let host: HTMLDivElement;
    let parent: Component;
    let noteContext: NoteContext;
    let put: MockInstance<typeof server.put>;
    let post: MockInstance<typeof server.post>;
    let upload: MockInstance<typeof server.upload>;
    let showError: MockInstance<typeof toast.showError>;
    let exportThumbnail: MockInstance<InkSurface["exportThumbnail"]>;
    let markThumbnailSaved: MockInstance<InkSurface["markThumbnailSaved"]>;

    beforeEach(async () => {
        surfaces.length = 0;
        const { default: Surface } = await import("./ink_surface");
        exportThumbnail = vi.spyOn(Surface.prototype, "exportThumbnail")
            .mockResolvedValue({ svg: "<svg/>", version: 7 });
        markThumbnailSaved = vi.spyOn(Surface.prototype, "markThumbnailSaved")
            .mockImplementation(() => {});
        vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(stubContext);
        vi.stubGlobal("Path2D", class { moveTo() {} quadraticCurveTo() {} closePath() {} });
        vi.stubGlobal("logError", vi.fn());
        const getRect = Element.prototype.getBoundingClientRect;
        vi.spyOn(Element.prototype, "getBoundingClientRect")
            .mockImplementation(function (this: Element) {
                return this.matches(".handwriting-surface")
                    ? new DOMRect(0, 0, 800, 600) : getRect.call(this);
            });
        Element.prototype.setPointerCapture ??= () => {};

        server.upload ??= async () => undefined;
        put = vi.spyOn(server, "put").mockResolvedValue({});
        post = vi.spyOn(server, "post").mockResolvedValue(undefined);
        upload = vi.spyOn(server, "upload").mockResolvedValue(undefined);
        showError = vi.spyOn(toast, "showError").mockImplementation(() => {});
        const mocks = [ chooseNote, loadPicture, openPdf, useBooxInk, ...Object.values(boox) ];
        for (const mock of mocks) {
            mock.mockReset();
        }

        options.load({
            handwritingFingerDrawing: "false", handwritingTwoFingerUndo: "true",
            handwritingPressureSensitivity: "60", handwritingEraserMode: "stroke",
            handwritingHand: "right", handwritingColors: "[\"#ff0000\"]",
            handwritingInkSettings: "{}"
        });
        parent = new Component();
        noteContext = new NoteContext("ntx");
        noteContext.isActive = () => true;
        host = document.createElement("div");
        document.body.append(host);
    });

    afterEach(async () => {
        await act(async () => render(null, host));
        host.remove();
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    describe("loading and saving", () => {
        it("saves a change with its thumbnail, and marks the thumbnail saved", async () => {
            const note = await show({ strokes: [ stroke() ] });
            expect(getDoc().strokes).toHaveLength(1);
            await save();
            expect(put).not.toHaveBeenCalled();

            await key("a", { ctrlKey: true });
            await key("Delete");
            await save();
            expect(put).toHaveBeenCalledOnce();
            const [ url, , componentId ] = put.mock.calls[0];
            expect(url).toBe(`notes/${note.noteId}/data`);
            expect(componentId).toBe(parent.componentId);
            expect(savedData(0).strokes).toEqual([]);
            expect(savedData(0).attachments).toEqual([ THUMBNAIL ]);
            expect(markThumbnailSaved).toHaveBeenCalledExactlyOnceWith(7);

            // With the saved thumbnail current, a save sends the content alone.
            exportThumbnail.mockResolvedValue(undefined);
            await click("handwriting.undo");
            await save();
            expect(savedData(1).strokes).toHaveLength(1);
            expect(savedData(1).attachments).toBeUndefined();
            expect(markThumbnailSaved).toHaveBeenCalledOnce();
        });

        it("holds a save that waits while a stroke is being drawn", async () => {
            await show({});
            vi.useFakeTimers();
            onTestFinished(() => void vi.useRealTimers());
            const wait = () => act(async () => {
                await vi.advanceTimersByTimeAsync(800);
            });
            const press = (type: string) => act(async () => {
                surfaceEl().dispatchEvent(new PointerEvent(type, {
                    pointerId: 1, pointerType: "mouse", button: 0, clientX: 20, clientY: 20,
                    bubbles: true
                }));
            });
            act(() => surface().setPaper("grid"));
            await wait();
            await press("pointerdown");
            await wait();
            expect(put).not.toHaveBeenCalled();
            await press("pointerup");
            await wait();
            await wait();
            expect(put).toHaveBeenCalledOnce();
            expect(savedData(0).strokes).toHaveLength(1);
        });

        it("makes the thumbnail of a note that has none, and not of an empty note", async () => {
            const note = await show({ strokes: [ stroke() ] }, { attachments: [ "other.png" ] });
            expect(post).toHaveBeenCalledExactlyOnceWith(
                `notes/${note.noteId}/attachments?matchBy=title`, THUMBNAIL);
            expect(markThumbnailSaved).toHaveBeenCalledExactlyOnceWith(7);

            await show({ strokes: [] }, { attachments: [] });
            await show({ strokes: [ stroke() ] });
            await show({ strokes: [ stroke() ] }, { attachments: [], readOnly: true });
            expect(post).toHaveBeenCalledOnce();
        });

        it("makes no thumbnail once another note took the place of the one without it", async () => {
            const left = buildNote({
                title: "Left", type: "code", mime: HANDWRITING_MIME,
                content: serializeInkDocument(toSaved({ strokes: [ stroke() ] }))
            });
            let findNone = () => {};
            left.getAttachments = () => new Promise((resolve) => { findNone = () => resolve([]); });
            await rerender(left);
            await show({ strokes: [ stroke() ] });
            await act(async () => findNone());
            await settle();
            expect(post).not.toHaveBeenCalled();
        });

        it("does not mark a thumbnail saved that the server refuses", async () => {
            const logged = vi.spyOn(console, "error").mockImplementation(() => {});
            post.mockRejectedValue(new Error("offline"));
            await show({ strokes: [ stroke() ] }, { attachments: [] });
            expect(logged).toHaveBeenCalledOnce();
            expect(markThumbnailSaved).not.toHaveBeenCalled();
        });

        it("saves the content alone when its thumbnail cannot be drawn", async () => {
            const logged = vi.spyOn(console, "error").mockImplementation(() => {});
            exportThumbnail.mockRejectedValue(new Error("no canvas"));
            await show({ strokes: [ stroke() ] }, { attachments: [] });
            expect(post).not.toHaveBeenCalled();
            act(() => surface().setPaper("grid"));
            await save();
            expect(savedData(0).strokes).toHaveLength(1);
            expect(savedData(0).attachments).toBeUndefined();
            expect(logged).toHaveBeenCalledTimes(2);
        });

        it("keeps the view when the content of the note was changed elsewhere", async () => {
            const note = await show({ strokes: [ stroke() ], view: undefined });
            // Without a saved view, a note opens at the top of its first page.
            expect(surface().getView().y).toBe(32);
            const view = { x: 420, y: 900, zoom: 2 };
            act(() => surface().showView(view));

            const content = serializeInkDocument(toSaved({ strokes: [ stroke(), stroke({ y: 300 }) ] }));
            note.getBlob = async () => ({ content }) as Awaited<ReturnType<FNote["getBlob"]>>;
            const loadResults = {
                getAttributeRows: () => [], getOptionNames: () => [], getEntityRow: () => undefined,
                isNoteContentReloaded: (noteId: string) => noteId === note.noteId
            } as unknown as LoadResults;
            await act(async () => {
                await parent.handleEvent("entitiesReloaded", { loadResults });
            });
            await vi.waitFor(() => expect(getDoc().strokes).toHaveLength(2));
            expect(surface().getCenterView()).toEqual(view);
        });

        it("shows a note of a later version with a warning, and never saves it", async () => {
            const content = JSON.stringify({
                ...JSON.parse(serializeInkDocument(toSaved({ strokes: [ stroke() ] }))),
                version: HANDWRITING_FORMAT_VERSION + 1
            });
            await show(content, { attachments: [] });
            expect(getDoc().strokes).toHaveLength(1);
            expect(find(".admonition").textContent).toContain("handwriting.newer_version");
            expect(host.querySelector(".handwriting-tools")).toBeNull();
            surface().setPaper("grid");
            await save();
            expect(put).not.toHaveBeenCalled();
            expect(post).not.toHaveBeenCalled();

            // The next note, of this version, is editable again.
            await show({ strokes: [ stroke() ] });
            expect(host.querySelector(".admonition")).toBeNull();
            expect(host.querySelector(".handwriting-tools")).not.toBeNull();
            act(() => surface().setPaper("grid"));
            await save();
            expect(put).toHaveBeenCalledOnce();
        });

        it("shows each note at the view it was left at, else the one saved", async () => {
            const view = { x: 420, y: 900, zoom: 2 };
            const first = await show({ strokes: [ stroke() ], view }, { id: "viewed" });
            expect(surface().getCenterView()).toEqual(view);
            act(() => surface().showView({ x: 100, y: 200, zoom: 1 }));

            await show({ strokes: [ stroke() ] });
            expect(surface().getCenterView()).toEqual(VIEW);
            await rerender(first);
            expect(surface().getCenterView()).toEqual({ x: 100, y: 200, zoom: 1 });

            // Closing the note keeps its view as well.
            act(() => surface().showView({ x: 150, y: 250, zoom: 4 }));
            await act(async () => render(null, host));
            await rerender(first);
            expect(surfaces).toHaveLength(2);
            expect(surface().getCenterView()).toEqual({ x: 150, y: 250, zoom: 4 });
        });
    });

    describe("read-only", () => {
        it("offers no tool of a read-only note, and leaves its content alone", async () => {
            await show({ strokes: [ stroke() ], texts: [ textBox() ] }, { readOnly: true });
            expect(surfaceEl().dataset.tool).toBe("pan");
            expect(surface().readOnly).toBe(true);
            expect(surfaceEl().style.cursor).toBe("");
            for (const selector of [ ".handwriting-toolbar", ".handwriting-rail" ]) {
                expect(host.querySelector(selector)).toBeNull();
            }
            expect(button("handwriting.undo")).toBeNull();
            expect(button("pagination.next_page")).not.toBeNull();

            const before = surface().serialize();
            expect((await key("a", { ctrlKey: true })).defaultPrevented).toBe(false);
            await key("e");
            await key("Delete");
            expect((await paste({ "text/plain": "hello" })).defaultPrevented).toBe(false);
            expect((await drop({ noteIds: [ "other" ] })).defaultPrevented).toBe(false);
            expect((await drop({ files: [ png() ] })).defaultPrevented).toBe(false);
            expect((await drag("dragover", { types: [ "Files" ] })).defaultPrevented).toBe(false);
            expect(surface().serialize()).toBe(before);
            expect(surfaceEl().dataset.tool).toBe("pan");
            expect(upload).not.toHaveBeenCalled();
        });

        it("copies the selection of a read-only note on a cut, and removes nothing", async () => {
            await show({ strokes: [ stroke() ] }, { readOnly: true });
            act(() => surface().selectAll());
            const { event, data } = await copy("cut");
            expect(event.defaultPrevented).toBe(true);
            expect(Object.keys(data)).toEqual([ "application/x-trilium-handwriting" ]);
            expect(getDoc().strokes).toHaveLength(1);
        });
    });

    describe("keyboard", () => {
        it("picks each tool with its key, and shows the rail of the tool", async () => {
            await show({});
            const reachedApp = vi.fn();
            host.addEventListener("keydown", reachedApp);
            expect(surfaceEl().dataset.tool).toBe("pen");
            for (const [ name, init, tool ] of [
                [ "e", {}, "eraser" ], [ "v", {}, "select" ], [ "s", {}, "insertSpace" ], [ "t", {}, "text" ],
                [ "h", {}, "pan" ], [ "P", { shiftKey: true }, "highlighter" ], [ "p", {}, "pen" ]
            ] as const) {
                expect((await key(name, init)).defaultPrevented).toBe(true);
                expect(surfaceEl().dataset.tool).toBe(tool);
                expect(surface().tool).toBe(tool === "text" ? "pan" : tool);
                expect(!!host.querySelector(".handwriting-rail"))
                    .toBe([ "pen", "highlighter", "eraser" ].includes(tool));
                expect(!!button("handwriting.eraser_partial")).toBe(tool === "eraser");
            }

            expect(reachedApp).not.toHaveBeenCalled();

            // Keys of no tool and chords of the application stay unhandled.
            for (const [ name, init ] of [
                [ "x", {} ], [ "e", { ctrlKey: true } ], [ "e", { altKey: true } ],
                [ "Delete", {} ], [ "Escape", {} ]
            ] as const) {
                expect((await key(name, init)).defaultPrevented).toBe(false);
                expect(surfaceEl().dataset.tool).toBe("pen");
            }
            expect(reachedApp).toHaveBeenCalledTimes(5);
        });

        it("undoes and redoes with the chords and the buttons", async () => {
            await show({ strokes: [ stroke() ] });
            const count = () => getDoc().strokes.length;
            const enabled = () => [ "handwriting.undo", "handwriting.redo" ]
                .map((title) => button(title)?.disabled === false);
            expect(enabled()).toEqual([ false, false ]);

            const isHandled = async (...args: Parameters<typeof key>) =>
                (await key(...args)).defaultPrevented;
            expect(await isHandled("A", { ctrlKey: true, shiftKey: true })).toBe(false);
            expect(surfaceEl().dataset.tool).toBe("pen");
            await key("a", { ctrlKey: true });
            expect(surfaceEl().dataset.tool).toBe("select");
            await key("Backspace");
            expect(count()).toBe(0);
            expect(enabled()).toEqual([ true, false ]);
            // AltGr types a character, and reports Ctrl and Alt.
            expect(await isHandled("z", { ctrlKey: true, altKey: true })).toBe(false);
            expect(count()).toBe(0);
            await key("z", { ctrlKey: true });
            expect(count()).toBe(1);
            expect(enabled()).toEqual([ false, true ]);
            await key("Z", { ctrlKey: true, shiftKey: true });
            expect(count()).toBe(0);
            await key("z", { metaKey: true });
            await key("y", { ctrlKey: true });
            expect(count()).toBe(0);
            await click("handwriting.undo");
            expect(count()).toBe(1);
            await click("handwriting.redo");
            expect(count()).toBe(0);
        });

        it("duplicates and clears the selection, and restyles it instead of the pen", async () => {
            await show({ strokes: [ stroke({ size: 3 }) ] });
            expect((await key("d", { ctrlKey: true })).defaultPrevented).toBe(false);
            await key("a", { ctrlKey: true });
            await key("d", { ctrlKey: true });
            expect(getDoc().strokes.map(({ size }) => size)).toEqual([ 3, 3 ]);

            // The copy is selected: only its thickness changes, and the pen keeps its own.
            await key("]");
            expect(getDoc().strokes.map(({ size }) => size)).toEqual([ 3, 3.5 ]);
            expect(surface().size).toBe(3);
            await click("#ff0000");
            expect(getDoc().strokes.map(({ color }) => color)).toEqual([ "auto", "#ff0000" ]);

            expect(host.querySelector(".handwriting-rail")).not.toBeNull();
            await key("Escape");
            expect(host.querySelector(".handwriting-rail")).toBeNull();
            await key("Delete");
            expect(getDoc().strokes).toHaveLength(2);
        });

        it("keeps a custom color of selected strokes on the rail of their tool", async () => {
            options.set("handwritingInkSettings", JSON.stringify({
                highlighter: { color: "#ff0000", size: 4 }
            }));
            await show({ strokes: [ stroke({ tool: "highlighter" }) ] });
            await key("a", { ctrlKey: true });
            const input = find<HTMLInputElement>(".handwriting-custom-color");
            input.value = "#123456";
            await act(async () => {
                input.dispatchEvent(new Event("input", { bubbles: true }));
            });
            expect(getDoc().strokes[0].color).toBe("#123456");

            const custom = () => find<HTMLInputElement>(".handwriting-custom-color").value;
            await key("p");
            expect(custom()).toBe("#000000");
            await key("P", { shiftKey: true });
            expect(custom()).toBe("#123456");
        });

        it("steps the thickness of the pen between its limits", async () => {
            options.load({
                handwritingInkSettings: JSON.stringify({ pen: { color: "auto", size: 11.5 } })
            });
            await show({});
            await key("]");
            await key("]");
            expect(surface().size).toBe(12);
            await key("[");
            expect(surface().size).toBe(11.5);

            // The eraser has no thickness, and leaves that of the pen.
            await key("e");
            await key("[");
            await key("p");
            expect(surface().size).toBe(11.5);
        });

        it("pans while the space bar is held over the surface, and not from a button", async () => {
            await show({});
            await key(" ");
            expect(surfaceEl().dataset.tool).toBe("pan");
            expect(surface().spacePanning).toBe(true);
            await act(async () => {
                container().dispatchEvent(new KeyboardEvent("keyup", { key: "p", bubbles: true }));
            });
            expect(surface().spacePanning).toBe(true);
            await act(async () => {
                container().dispatchEvent(new KeyboardEvent("keyup", { key: " ", bubbles: true }));
            });
            expect(surfaceEl().dataset.tool).toBe("pen");
            expect(surface().spacePanning).toBe(false);

            await key(" ");
            await act(async () => {
                container().dispatchEvent(new Event("focusout", { bubbles: true }));
            });
            expect(surfaceEl().dataset.tool).toBe("pen");

            for (const modifier of [ { ctrlKey: true }, { altKey: true }, { metaKey: true } ]) {
                expect((await key(" ", modifier)).defaultPrevented).toBe(false);
                expect(surface().spacePanning).toBe(false);
            }

            const undo = button("handwriting.undo");
            expect((await key(" ", {}, undo ?? undefined)).defaultPrevented).toBe(false);
            expect(surfaceEl().dataset.tool).toBe("pen");
        });

        it("zooms the canvas with the chords, the wheel and the buttons", async () => {
            await show({});
            const zoom = () => surface().getView().zoom;
            expect((await key("=", { ctrlKey: true })).defaultPrevented).toBe(true);
            expect(zoom()).toBe(1.25);
            await key("-", { ctrlKey: true });
            expect(zoom()).toBe(1);
            await click("zoom_controls.zoom_in");
            await click("zoom_controls.zoom_in");
            expect(zoom()).toBe(1.5625);
            await click("zoom_controls.zoom_out");
            expect(zoom()).toBe(1.25);
            await key("0", { ctrlKey: true });
            expect(zoom()).toBe(1);
            await click("handwriting.zoom_to_fit");
            // The 794 wide page, in 800 less a margin of 32 on both sides.
            expect(zoom()).toBeCloseTo(736 / 794);
        });

        it("turns the pages with the keys and the buttons, on pages only", async () => {
            await show({ strokes: [ stroke({ y: 1500 }) ] });
            const steps = () => [ "pagination.prev_page", "pagination.next_page" ]
                .map((title) => button(title)?.disabled);
            const goToPage = vi.spyOn(surface(), "goToPage");
            act(() => surface().goToPage(0));
            expect(steps()).toEqual([ true, false ]);
            expect((await key("PageDown")).defaultPrevented).toBe(true);
            expect(goToPage).toHaveBeenLastCalledWith(1);
            expect(steps()).toEqual([ false, false ]);
            await click("pagination.next_page");
            expect(goToPage).toHaveBeenLastCalledWith(2);
            expect(steps()).toEqual([ false, true ]);
            await key("PageUp");
            await click("pagination.prev_page");
            expect(goToPage).toHaveBeenLastCalledWith(0);
            expect(steps()).toEqual([ true, false ]);

            act(() => surface().setLayout("infinite"));
            goToPage.mockClear();
            expect((await key("PageDown")).defaultPrevented).toBe(false);
            expect(goToPage).not.toHaveBeenCalled();
            expect(button("pagination.next_page")).toBeNull();
        });

        it("turns the page from the body only while the note is active and on screen", async () => {
            await show({ strokes: [ stroke({ y: 1500 }) ] });
            const goToPage = vi.spyOn(surface(), "goToPage");
            const rects = vi.spyOn(container(), "getClientRects");
            const onScreen = [ new DOMRect(0, 0, 1, 1) ] as unknown as DOMRectList;
            rects.mockReturnValue([] as unknown as DOMRectList);
            expect((await key("PageDown", {}, document.body)).defaultPrevented).toBe(false);
            rects.mockReturnValue(onScreen);
            noteContext.isActive = () => false;
            expect((await key("PageDown", {}, document.body)).defaultPrevented).toBe(false);
            expect(goToPage).not.toHaveBeenCalled();
            noteContext.isActive = () => true;
            expect((await key("PageDown", {}, document.body)).defaultPrevented).toBe(true);
            expect(goToPage).toHaveBeenCalledExactlyOnceWith(1);
        });

        it("leaves the keys typed in a text box to it, except those that zoom", async () => {
            await show({ texts: [ textBox() ] });
            const box = find(".handwriting-text-box");
            expect((await key("e", {}, box)).defaultPrevented).toBe(false);
            expect((await key("a", { ctrlKey: true }, box)).defaultPrevented).toBe(false);
            expect(surfaceEl().dataset.tool).toBe("pen");
            expect((await key("=", { ctrlKey: true }, box)).defaultPrevented).toBe(true);
            expect(surface().getView().zoom).toBe(1.25);
        });

        it("ends the crop of an image with Enter, or leaves it as it was with Escape", async () => {
            loadPicture.mockResolvedValue({ naturalWidth: 100, naturalHeight: 50 });
            const image = createImage({
                url: IMAGE_URL, x: 10, y: 10, width: 100, height: 50, order: 0, at: 0
            });
            await show({ images: [ image ] });
            await key("v");
            const start = () => {
                const [ shown ] = surface()["images"].getAll();
                act(() => {
                    expect(surface().startCrop(shown)).toBe(true);
                });
            };
            const finish = vi.spyOn(surface(), "finishCrop");
            const cancel = vi.spyOn(surface(), "cancelCrop");
            start();
            finish.mockClear();
            await key("Enter");
            expect(surface().isCropping).toBe(false);
            expect(finish).toHaveBeenCalled();
            start();
            finish.mockClear();
            cancel.mockClear();
            await key("Escape");
            expect(surface().isCropping).toBe(false);
            expect(cancel).toHaveBeenCalled();
            expect(finish).not.toHaveBeenCalled();
            // The image stays selected, so a second Escape clears the selection.
            expect((await key("Escape")).defaultPrevented).toBe(true);
            expect((await key("Escape")).defaultPrevented).toBe(false);
        });
    });

    describe("clipboard", () => {
        it("copies and cuts the selection, and pastes it into any note", async () => {
            loadPicture.mockResolvedValue(undefined);
            const image = createImage({
                url: IMAGE_URL, x: 10, y: 10, width: 100, height: 50, order: 0, at: 0
            });
            await show({ strokes: [ stroke() ], images: [ image ] });
            const empty = await copy("copy");
            expect(empty.event.defaultPrevented).toBe(false);
            expect(empty.data).toEqual({});

            await key("a", { ctrlKey: true });
            const copied = await copy("copy");
            expect(copied.event.defaultPrevented).toBe(true);
            expect(getDoc()).toMatchObject({ strokes: [ {} ], images: [ {} ] });
            await key("p");
            expect((await paste(copied.data)).defaultPrevented).toBe(true);
            expect(getDoc().strokes).toHaveLength(2);
            expect(getDoc().images).toHaveLength(2);
            expect(surfaceEl().dataset.tool).toBe("select");

            const cut = await copy("cut");
            expect(getDoc().strokes).toHaveLength(1);
            expect(getDoc().images).toHaveLength(1);

            // Another note cannot show the images of this one.
            await show({});
            await paste(cut.data);
            expect(getDoc().strokes).toHaveLength(1);
            expect(getDoc().images ?? []).toEqual([]);
        });

        it("pastes text as a text box in the middle of the view", async () => {
            await show({});
            await paste({ "text/plain": "a <b>\r\nc" });
            const [ box ] = getDoc().texts ?? [];
            expect(box.html).toBe("<p>a &lt;b&gt;</p><p>c</p>");
            expect(box.x + box.width / 2).toBe(VIEW.x);
            expect(box.y).toBe(VIEW.y);
            expect(surfaceEl().dataset.tool).toBe("select");
            expect(host.querySelector(".handwriting-text-preview")?.textContent).toBe("a <b>c");

            // Ink that cannot be read falls back to the text beside it.
            for (const ink of [ "{", "{}", JSON.stringify({ noteId: "x", content: "{}" }) ]) {
                await paste({ "application/x-trilium-handwriting": ink, "text/plain": "t" });
            }
            expect(getDoc().texts).toHaveLength(4);
            expect((await paste({ "text/plain": "  \n" })).defaultPrevented).toBe(false);
            expect(getDoc().texts).toHaveLength(4);
        });

        it("leaves a paste, a copy and a cut in a text box or outside the note alone", async () => {
            await show({ strokes: [ stroke() ], texts: [ textBox() ] });
            await key("a", { ctrlKey: true });
            const box = find(".handwriting-text-box");
            expect((await copy("cut", box)).data).toEqual({});
            expect((await paste({ "text/plain": "x" }, box)).defaultPrevented).toBe(false);

            container().blur();
            const outside = await paste({ "text/plain": "x" }, document.body, false);
            expect(outside.defaultPrevented).toBe(false);
            expect(getDoc()).toMatchObject({ strokes: [ {} ], texts: [ {} ] });
            expect(getDoc().texts).toHaveLength(1);
        });

        it("uploads pasted images and adds each at the middle of the view", async () => {
            const note = await show({});
            upload.mockResolvedValue({ uploaded: true, url: IMAGE_URL });
            loadPicture.mockResolvedValue({ naturalWidth: 100, naturalHeight: 50 });
            const file = png();
            const event = await paste({ "text/plain": "a.png" }, undefined, true, [ file ]);
            expect(event.defaultPrevented).toBe(true);
            expect(upload).toHaveBeenCalledExactlyOnceWith(
                `notes/${note.noteId}/attachments/upload`, file, undefined, "POST");
            const [ image ] = getDoc().images ?? [];
            expect(image).toMatchObject({ url: IMAGE_URL, width: 100, height: 50 });
            expect([ image.x + 50, image.y + 25 ]).toEqual([ VIEW.x, VIEW.y ]);
            expect(getDoc().texts ?? []).toEqual([]);
            expect(surfaceEl().dataset.tool).toBe("select");
        });
    });

    describe("inserting", () => {
        it("says which images could not be added, and goes on with the next", async () => {
            await show({});
            vi.spyOn(console, "error").mockImplementation(() => {});
            upload.mockRejectedValueOnce(new Error("too large"));
            upload.mockResolvedValue({ uploaded: true, url: IMAGE_URL });
            loadPicture.mockResolvedValueOnce(undefined);
            loadPicture.mockResolvedValue({ naturalWidth: 10, naturalHeight: 10 });
            const text = new File([ "x" ], "a.txt", { type: "text/plain" });
            await choose("image/*", [ png(), text, png(), png() ]);
            expect(upload).toHaveBeenCalledTimes(3);
            expect(showError).toHaveBeenCalledTimes(2);
            expect(showError).toHaveBeenCalledWith("handwriting.image_failed");
            expect(getDoc().images).toHaveLength(1);
        });

        it("drops an image and a PDF whose note was left during the upload", async () => {
            await show({});
            let finish: (value: unknown) => void = () => {};
            upload.mockImplementation(() => new Promise((resolve) => {
                finish = resolve;
            }));
            loadPicture.mockResolvedValue({ naturalWidth: 10, naturalHeight: 10 });
            await choose("image/*", [ png() ]);
            await show({});
            finish({ uploaded: true, url: IMAGE_URL });
            await settle();
            expect(loadPicture).toHaveBeenCalledExactlyOnceWith(IMAGE_URL);
            expect(getDoc().images ?? []).toEqual([]);

            await choose("application/pdf", [ pdf() ]);
            await show({});
            finish({ uploaded: true, url: "#root?attachmentId=pdf1" });
            await settle();
            expect(openPdf).not.toHaveBeenCalled();
            expect(showError).not.toHaveBeenCalled();
        });

        it("adds the pages of the PDFs chosen, and says which could not be read", async () => {
            const note = await show({});
            const sizes = [ { width: 794, height: 1123 }, { width: 900, height: 500 } ];
            upload.mockResolvedValue({
                uploaded: true, url: `#root/${note.noteId}?attachmentId=pdf1`
            });
            openPdf.mockResolvedValue({
                pageCount: 2, sizes, destroy: vi.fn(), render: vi.fn(async () => undefined)
            });
            await choose("application/pdf", [ pdf() ]);
            expect(openPdf).toHaveBeenCalledExactlyOnceWith(PDF_URL);
            expect(getDoc().sheets).toEqual(sizes.map((size, page) => (
                { ...size, source: { url: PDF_URL, page } })));
            expect(showError).not.toHaveBeenCalled();

            upload.mockResolvedValue({ uploaded: false });
            await choose("application/pdf", [ pdf() ]);
            expect(showError).toHaveBeenCalledExactlyOnceWith("handwriting.pdf_failed");
            expect(getDoc().sheets).toHaveLength(2);
        });

        it("asks for the files and the note from the insert menu", async () => {
            const note = await show({});
            const opened: string[] = [];
            vi.spyOn(HTMLInputElement.prototype, "click")
                .mockImplementation(function (this: HTMLInputElement) {
                    opened.push(this.accept);
                });
            await pick("handwriting.insert_image");
            await pick("handwriting.insert_pdf");
            expect(opened).toEqual([ "image/*", "application/pdf" ]);

            const other = buildNote({ title: "Other" });
            chooseNote.mockResolvedValue(other.noteId);
            await pick("handwriting.insert_note");
            await vi.waitFor(() => expect(getDoc().notes).toHaveLength(1));
            const [ box ] = getDoc().notes ?? [];
            expect(box.noteId).toBe(other.noteId);
            expect([ box.x + box.width / 2, box.y + box.height / 2 ]).toEqual([ VIEW.x, VIEW.y ]);
            expect(surfaceEl().dataset.tool).toBe("select");
            expect(host.querySelector(".mock-note")?.getAttribute("data-note")).toBe(other.noteId);

            // The note cannot show itself, and a dialog closed without a choice adds nothing.
            const showMessage = vi.spyOn(toast, "showMessage").mockImplementation(() => {});
            chooseNote.mockResolvedValue(note.noteId);
            await pick("handwriting.insert_note");
            await vi.waitFor(() => expect(showMessage)
                .toHaveBeenCalledExactlyOnceWith("handwriting.insert_note_self"));
            chooseNote.mockResolvedValue(null);
            await pick("handwriting.insert_note");
            await vi.waitFor(() => expect(chooseNote).toHaveBeenCalledTimes(3));
            expect(getDoc().notes).toHaveLength(1);
        });

        it("adds no note chosen after another note was opened", async () => {
            const other = buildNote({ title: "Other" });
            let choose: (noteId: string) => void = () => {};
            chooseNote.mockReturnValue(new Promise((resolve) => {
                choose = resolve;
            }));
            await show({});
            await pick("handwriting.insert_note");
            await vi.waitFor(() => expect(chooseNote).toHaveBeenCalledOnce());
            await show({});
            choose(other.noteId);
            await settle();
            expect(getDoc().notes ?? []).toEqual([]);
            expect(surfaceEl().dataset.tool).toBe("pen");
        });

        it("shows the notes dropped from the tree where they land, except itself", async () => {
            const note = await show({});
            expect((await drop({ noteIds: [ note.noteId ] })).defaultPrevented).toBe(false);
            const event = await drop({ noteIds: [ "one", note.noteId, "two" ], x: 100, y: 50 });
            expect(event.defaultPrevented).toBe(true);
            const boxes = getDoc().notes ?? [];
            expect(boxes.map(({ noteId }) => noteId)).toEqual([ "one", "two" ]);
            // The view has its middle, 400 by 300 on screen, at `VIEW`.
            expect([ boxes[0].x, boxes[0].y ]).toEqual([ 0, 0 ]);
            expect(boxes[1].x).toBeGreaterThan(boxes[0].x);
            expect(surfaceEl().dataset.tool).toBe("select");
        });

        it("adds dropped images and PDFs, and takes only drags it can use", async () => {
            await show({});
            upload.mockImplementation(async (_url: string, file: File) => ({
                uploaded: true,
                url: file.type.startsWith("image/") ? IMAGE_URL : "#root?attachmentId=pdf1"
            }));
            loadPicture.mockResolvedValue({ naturalWidth: 10, naturalHeight: 10 });
            openPdf.mockResolvedValue({
                pageCount: 1, sizes: [ { width: 794, height: 1123 } ], destroy: vi.fn(),
                render: vi.fn(async () => undefined)
            });
            expect((await drop({ files: [ png(), pdf() ] })).defaultPrevented).toBe(true);
            expect(getDoc().images).toHaveLength(1);
            expect(getDoc().sheets?.at(-1)?.source).toEqual({ url: PDF_URL, page: 0 });
            const text = new File([ "x" ], "a.txt");
            expect((await drop({ files: [ text ] })).defaultPrevented).toBe(false);
            expect(upload).toHaveBeenCalledTimes(2);

            const over = (type: string) => drag("dragover", { types: [ type ] });
            expect((await over("Files")).defaultPrevented).toBe(true);
            expect((await over(TREE_CLIPBOARD_TYPE)).defaultPrevented).toBe(true);
            expect((await over("text/plain")).defaultPrevented).toBe(false);
        });
    });

    describe("surface", () => {
        it("passes the options to the surface, and sizes the cursor as the line", async () => {
            options.load({
                handwritingFingerDrawing: "true", handwritingTwoFingerUndo: "false",
                handwritingPressureSensitivity: "20", handwritingEraserMode: "partial",
                handwritingHand: "left", handwritingInkSettings: JSON.stringify({
                    pen: { color: "#00ff00", size: 6 }, highlighter: { color: "#ffff00", size: 8 }
                })
            });
            await show({});
            expect(surface()).toMatchObject({
                color: "#00ff00", size: 6, sensitivity: 20, eraserMode: "partial",
                fingerDrawing: true, twoFingerUndo: false, readOnly: false
            });
            expect(container().classList.contains("handwriting-left-handed")).toBe(true);
            const radius = () => Number(
                decodeURIComponent(surfaceEl().style.cursor).match(/ r='([\d.]+)'/)?.[1]);
            expect(radius()).toBe(3);
            await key("P", { shiftKey: true });
            expect(radius()).toBe(20);
            act(() => surface().showView({ ...VIEW, zoom: 8 }));
            // No cursor is wider than 120 pixels.
            expect(radius()).toBe(60);
            await key("e");
            expect(surfaceEl().style.cursor).toBe("");
        });

        it("falls back to the default sensitivity for an option that cannot be read", async () => {
            options.load({
                handwritingPressureSensitivity: "none", handwritingEraserMode: "other"
            });
            await show({});
            expect(surface()).toMatchObject({ sensitivity: 60, eraserMode: "stroke" });
            expect(container().classList.contains("handwriting-left-handed")).toBe(false);
        });

        it("shows the eraser while a button of the pen erases with an ink tool", async () => {
            await show({});
            await hover(2);
            expect(surfaceEl().dataset.tool).toBe("eraser");
            await hover(0);
            expect(surfaceEl().dataset.tool).toBe("pen");
            await key("v");
            await hover(2);
            expect(surfaceEl().dataset.tool).toBe("select");
        });

        it("lets the firmware of a Boox tablet draw only while ink can be drawn", async () => {
            await show({});
            const isInkActive = () => useBooxInk.mock.lastCall?.[4];
            expect(isInkActive()).toBe(true);
            await key("e");
            expect(isInkActive()).toBe(false);
            await key("p");
            await act(async () => {
                for (const type of [ "pointerdown", "pointerup" ]) {
                    surfaceEl().dispatchEvent(new PointerEvent(type, {
                        pointerId: 1, pointerType: "mouse", button: 0, clientX: 20, clientY: 20,
                        bubbles: true
                    }));
                }
            });
            expect(boox.setMode.mock.calls).toEqual([ [ "draw" ], [ "idle" ] ]);
            expect(getDoc().strokes).toHaveLength(1);

            const refreshTheme = vi.spyOn(surface(), "refreshTheme");
            await act(async () => {
                await parent.handleEvent("themeChanged", { themeStyle: "dark" });
            });
            expect(refreshTheme).toHaveBeenCalledOnce();
            expect(boox.schedule).toHaveBeenCalledOnce();
            await show({}, { readOnly: true });
            expect(isInkActive()).toBe(false);
        });

        it("moves the boxes with the view, and opens a box from its bar", async () => {
            const openInNewTab = vi.fn(async () => undefined);
            appContext.tabManager = { openInNewTab } as unknown as typeof appContext.tabManager;
            const box = {
                id: "n1", noteId: "other", x: 10, y: 10, width: 100, height: 100, order: 0, at: 0
            };
            await show({ notes: [ box ], texts: [ textBox() ] });
            act(() => surface().showView({ x: 0, y: 0, zoom: 2 }));
            for (const layer of [ ".handwriting-note-layer", ".handwriting-text-layer" ]) {
                expect(find(layer).style.transform).toBe("translate(400px, 300px) scale(2)");
            }

            await key("v");
            await pressBox(".handwriting-note-box");
            await click("handwriting.open_note_box");
            expect(openInNewTab).toHaveBeenCalledExactlyOnceWith("other", null, true);

            await pressBox(".handwriting-text-box");
            await click("handwriting.edit_text_box");
            expect(find<HTMLElement>(".handwriting-text-editor-box").dataset.boxId).toBe("t1");
        });

        it("moves a box with the pointer that drags it, before it lands", async () => {
            const box = {
                id: "n1", noteId: "other", x: 100, y: 100, width: 200, height: 200, order: 0, at: 0
            };
            await show({ notes: [ box, { ...box, id: "n2", noteId: "third", x: 500, order: 1 } ] });
            act(() => surface().showView({ x: 400, y: 300, zoom: 1 }));
            await key("v");
            await pressBox(".handwriting-note-box");
            const boxEl = (noteId: string) => find(`.mock-note[data-note="${noteId}"]`)
                .closest<HTMLElement>(".handwriting-note-box");
            const move = (type: string, clientX: number, clientY: number) => act(async () => {
                surfaceEl().dispatchEvent(new PointerEvent(type, {
                    pointerId: 2, pointerType: "mouse", clientX, clientY, button: 0, buttons: 1,
                    bubbles: true
                }));
                await new Promise((resolve) => requestAnimationFrame(resolve));
            });
            await move("pointerdown", 150, 150);
            await move("pointermove", 170, 190);
            expect(boxEl("other")?.style.transform).toBe("translate(20px, 40px)");
            expect(boxEl("third")?.style.transform).toBe("");
            await move("pointerup", 170, 190);
            expect(boxEl("other")?.style).toMatchObject({ transform: "", left: "120px", top: "140px" });
        });

        it("shows its figures once asked, and fills the page of an iPad", async () => {
            await show({ strokes: [ stroke() ] });
            const toggleFigures = async () => {
                await openMenu("common.more_actions");
                await act(async () => document.querySelector<HTMLElement>(".tn-popup .bx-chip")
                    ?.closest<HTMLElement>("li")?.click());
            };
            expect(host.querySelector(".technical-info")).toBeNull();
            await toggleFigures();
            await vi.waitFor(() => expect(find(".handwriting-technical-info").textContent)
                .toContain("handwriting.technical_info_strokes"));
            // The choice lasts for every note until the page is reloaded.
            await act(async () => render(null, host));
            await show({});
            await vi.waitFor(() => find(".handwriting-technical-info"));
            await toggleFigures();
            expect(host.querySelector(".handwriting-technical-info")).toBeNull();

            const isFillingPage = () =>
                container().classList.contains("handwriting-page-fullscreen");
            vi.spyOn(navigator, "userAgent", "get").mockReturnValue("iPad");
            await show({});
            expect(isFillingPage()).toBe(false);
            await click("common.fullscreen");
            expect(isFillingPage()).toBe(true);
            await click("common.exit_fullscreen");
            expect(isFillingPage()).toBe(false);
        });

        it("saves the thumbnail again when the paper becomes always light", async () => {
            const note = await show({ strokes: [ stroke() ] });
            expect(post).not.toHaveBeenCalled();
            vi.spyOn(note, "isLabelTruthy").mockImplementation((name) => name === "alwaysLight");
            const loadResults = {
                getAttributeRows: () => [
                    { type: "label", name: "alwaysLight", noteId: note.noteId }
                ],
                getOptionNames: () => [], getEntityRow: () => undefined,
                isNoteContentReloaded: () => false
            } as unknown as LoadResults;
            const invalidate = vi.spyOn(surface(), "invalidateThumbnail");
            exportThumbnail.mockClear();
            await act(async () => {
                await parent.handleEvent("entitiesReloaded", { loadResults });
            });
            expect(surfaceEl().classList.contains("light-paper")).toBe(true);
            await vi.waitFor(() => expect(post).toHaveBeenCalledExactlyOnceWith(
                `notes/${note.noteId}/attachments?matchBy=title`, THUMBNAIL));
            // Without this, the surface exports nothing, as its content is saved.
            expect(invalidate).toHaveBeenCalledBefore(exportThumbnail);
        });
    });

    //#region Harness

    interface ShowOptions {
        id?: string;
        readOnly?: boolean;
        /** The titles of the attachments, by default the thumbnail. */
        attachments?: string[];
    }

    /** Opens a note of `content` and returns it, once its content is on the surface. */
    async function show(content: Partial<SavedInkDocument> | string, {
        id, readOnly, attachments = [ THUMBNAIL.title ]
    }: ShowOptions = {}) {
        const note = buildNote({
            ...(id && { id }), title: "Ink", type: "code", mime: HANDWRITING_MIME,
            content: typeof content === "string" ? content : serializeInkDocument(toSaved(content)),
            ...(readOnly && { "#readOnly": "" })
        });
        note.getAttachments = async () => attachments.map((title) => ({ title }) as FAttachment);
        await rerender(note);
        return note;
    }

    async function rerender(note: FNote) {
        await act(async () => {
            render(
                <ParentComponent.Provider value={parent}>
                    <Handwriting
                        note={note} noteContext={noteContext} viewScope={undefined} ntxId="ntx"
                        parentComponent={undefined}
                    />
                </ParentComponent.Provider>, host);
        });
        // The content loads in an effect, and a missing thumbnail is saved after it.
        await settle();
        await settle();
    }

    async function settle() {
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve));
        });
    }

    /** Saves what the note has to save, as switching to another note does. */
    async function save() {
        await act(async () => {
            await parent.handleEvent("beforeNoteSwitch", { noteContext });
        });
    }

    /** The document and the attachments that the save of the given index sent. */
    function savedData(index: number) {
        const data = put.mock.calls[index][1] as { content: string, attachments?: object[] };
        return { strokes: parseInkDocument(data.content).strokes, attachments: data.attachments };
    }

    function surface() {
        const last = surfaces.at(-1);
        if (!last) throw new Error("no surface");
        return last;
    }

    const getDoc = () => parseInkDocument(surface().serialize());

    function find<T extends HTMLElement = HTMLElement>(selector: string) {
        const found = host.querySelector<T>(selector);
        if (!found) throw new Error(`expected ${selector}`);
        return found;
    }

    const container = () => find(".handwriting-container");
    const surfaceEl = () => find(".handwriting-surface");
    const button = (title: string) =>
        host.querySelector<HTMLButtonElement>(`button[aria-label="${title}"]`);

    async function click(title: string) {
        const found = button(title);
        if (!found) throw new Error(`expected a button ${title}`);
        await act(async () => found.click());
    }

    async function key(name: string, init: KeyboardEventInit = {}, target: Element = container()) {
        const event = new KeyboardEvent("keydown", {
            key: name, bubbles: true, cancelable: true, ...init
        });
        await act(async () => {
            target.dispatchEvent(event);
        });
        return event;
    }

    async function copy(type: "copy" | "cut", target: Element = container()) {
        const data: Record<string, string> = {};
        const event = await dispatchWith(target, type, "clipboardData", {
            setData: (format: string, value: string) => {
                data[format] = value;
            }
        });
        return { event, data };
    }

    async function paste(
        data: Record<string, string>, target: Element = container(), hasFocus = true,
        files: File[] = []
    ) {
        if (hasFocus) container().focus();
        return dispatchWith(target, "paste", "clipboardData", {
            files, getData: (format: string) => data[format] ?? ""
        });
    }

    function drop({ noteIds, files = [], x = 0, y = 0 }: {
        noteIds?: string[], files?: File[], x?: number, y?: number
    }) {
        return drag("drop", {
            types: noteIds ? [ TREE_CLIPBOARD_TYPE ] : [ "Files" ], files,
            getData: () => JSON.stringify(noteIds?.map((noteId) => ({ noteId })))
        }, { clientX: x, clientY: y });
    }

    function drag(type: string, dataTransfer: object, position = {}) {
        return dispatchWith(surfaceEl(), type, "dataTransfer", dataTransfer, position);
    }

    async function dispatchWith(
        target: Element, type: string, name: string, value: object, others = {}
    ) {
        const event = new Event(type, { bubbles: true, cancelable: true });
        Object.defineProperty(event, name, { value });
        for (const [ other, otherValue ] of Object.entries(others)) {
            Object.defineProperty(event, other, { value: otherValue });
        }
        await act(async () => {
            target.dispatchEvent(event);
            await new Promise((resolve) => setTimeout(resolve));
        });
        return event;
    }

    /** Chooses `files` in the file chooser that accepts `accept`. */
    async function choose(accept: string, files: File[]) {
        const input = find<HTMLInputElement>(`input[accept="${accept}"]`);
        Object.defineProperty(input, "files", { value: files, configurable: true });
        await act(async () => {
            input.dispatchEvent(new Event("change", { bubbles: true }));
            await new Promise((resolve) => setTimeout(resolve));
        });
    }

    async function openMenu(title: string) {
        await click(title);
        await vi.waitFor(() =>
            expect(document.querySelector(".tn-popup li.dropdown-item")).not.toBeNull());
    }

    async function pick(label: string) {
        await openMenu("handwriting.insert");
        const item = [ ...document.querySelectorAll<HTMLElement>(".tn-popup li.dropdown-item") ]
            .find(({ textContent }) => textContent?.trim() === label);
        expect(item).toBeDefined();
        await act(async () => item?.click());
    }

    async function hover(buttons: number) {
        await act(async () => {
            surfaceEl().dispatchEvent(new PointerEvent("pointermove", {
                pointerId: 1, pointerType: "pen", buttons, clientX: buttons, clientY: 0,
                bubbles: true
            }));
        });
    }

    async function pressBox(selector: string) {
        await act(async () => {
            for (const type of [ "pointerdown", "pointerup" ]) {
                find(selector).dispatchEvent(new PointerEvent(type, {
                    pointerId: 1, pointerType: "mouse", button: 0, bubbles: true
                }));
            }
        });
    }

    //#endregion
});

function toSaved(content: Partial<SavedInkDocument>): SavedInkDocument {
    return {
        paper: "ruled", layout: "pages" satisfies InkLayout, view: VIEW, strokes: [], ...content
    };
}

function stroke({ y = 100, size = 3, tool = "pen" as InkTool } = {}) {
    return createStroke({
        tool, color: "auto", size, simulatePressure: false,
        points: [ 100, y, 0.5, 150, y + 20, 0.5, 200, y, 0.5 ], order: 0, at: 0
    });
}

function textBox() {
    return { id: "t1", x: 10, y: 10, width: 200, html: "<p>text</p>", order: 5, at: 0 };
}

const png = () => new File([ "x" ], "a.png", { type: "image/png" });
const pdf = () => new File([ "x" ], "a.pdf", { type: "application/pdf" });

/** A 2D context that draws nothing, as happy-dom has no canvas. */
function stubContext() {
    const target: Record<string | symbol, unknown> = {};
    return new Proxy(target, {
        get: (object, name) => object[name] ?? (() => undefined),
        set: (object, name, value) => {
            object[name] = value;
            return true;
        }
    }) as unknown as RenderingContext;
}
