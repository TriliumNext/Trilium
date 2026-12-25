import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
    AUTO_COLOR, type Bounds, createImage, createStroke, type InkImage, PageLayout, type Stroke, StrokeIndex
} from "./ink_document";
import type { MeasuredTextBox } from "./ink_text";

const getPageTop = (index: number) => new PageLayout().getPageTop(index);
import InkThumbnail from "./ink_thumbnail";

describe("ink thumbnail", () => {
    /** The color of each stroke filled on the thumbnail. */
    let fills: string[];
    /** The canvas of each `fill()` call, in the order of `fills`. */
    let filledCanvases: HTMLCanvasElement[];
    /** What each call drew, in order: `"picture"` for an image, the color for a stroke and the text of a text box. */
    let drawn: string[];
    let texts: MeasuredTextBox[];
    /** The area that the thumbnail last asked the text boxes of. */
    let askedWithin: Bounds | undefined;
    let strokes: Set<Stroke>;
    let images: InkImage[];
    let firstSheet = { minX: 0, minY: 0, maxX: 794, maxY: 1123 };
    const picture = document.createElement("canvas");
    let background: { picture: HTMLCanvasElement, rect: { x: number, y: number, width: number, height: number } } | undefined;
    let index: StrokeIndex;
    let thumbnail: InkThumbnail;
    let imagesLoaded: Promise<void>;
    let lightPaper: boolean;

    beforeEach(() => {
        fills = [];
        filledCanvases = [];
        drawn = [];
        images = [];
        texts = [];
        vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
            const canvas = this;
            const ctx = {
                fillStyle: "", globalAlpha: 1, font: "", textBaseline: "", setTransform() {},
                fillText: (text: string) => drawn.push(`${text} in ${ctx.fillStyle}`),
                fill: () => {
                    fills.push(ctx.fillStyle);
                    filledCanvases.push(canvas);
                    drawn.push(ctx.fillStyle);
                },
                drawImage: () => drawn.push("picture")
            };
            return ctx as unknown as CanvasRenderingContext2D;
        });
        vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((callback) => {
            callback(new Blob([ "png" ], { type: "image/png" }));
        });
        vi.stubGlobal("Path2D", class { moveTo() {} quadraticCurveTo() {} closePath() {} });
        strokes = new Set();
        index = new StrokeIndex();
        imagesLoaded = Promise.resolve();
        lightPaper = false;
        thumbnail = new InkThumbnail({
            getAll: () => strokes,
            query: (bounds) => index.query(bounds),
            getFirstSheet: () => firstSheet,
            getImages: () => images,
            getPicture: (image) => (image.url.includes("loaded") ? picture : undefined),
            whenImagesLoaded: () => imagesLoaded,
            getBackground: () => background,
            isLightPaper: () => lightPaper,
            getTexts: (within) => {
                askedWithin = within;
                return texts;
            }
        });
        thumbnail.reset("pages");
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    function draw(x: number, y: number, color = AUTO_COLOR) {
        const stroke = createStroke({
            tool: "pen", color, size: 3, simulatePressure: false, order: strokes.size,
            points: [ x, y, 0.5, x + 10, y + 10, 0.5, x + 20, y, 0.5 ]
        });
        strokes.add(stroke);
        index.add(stroke);
        thumbnail.add(stroke);
        return stroke;
    }

    it("shows the first page, drawing each new stroke onto it, until it is saved", async () => {
        expect(await thumbnail.export()).toBeUndefined();

        draw(100, getPageTop(1) + 100);
        expect(await thumbnail.export()).toBeUndefined();

        draw(100, 100, "#ff0000");
        const first = await thumbnail.export();
        expect(first?.svg).toMatch(/^<svg [^>]*width="600" height="849"/);
        expect(first?.svg).toContain(
            "@media (prefers-color-scheme: dark) { .handwriting-themed { filter: invert(93%) hue-rotate(180deg); } }");
        expect(first?.svg).toContain(`<image class="handwriting-themed" href="data:image/png;base64,${btoa("png")}"`);
        expect(layers(first?.svg)).toEqual([ "themed" ]);
        expect(fills).toEqual([ "#ff0000" ]);

        // A stroke drawn while that picture was saving keeps it changed.
        draw(200, 200);
        expect(fills).toEqual([ "#ff0000", "#000" ]);
        thumbnail.markSaved(first?.version ?? -1);
        const second = await thumbnail.export();
        expect(second).toBeDefined();
        thumbnail.markSaved(second?.version ?? -1);
        thumbnail.markSaved(first?.version ?? -1);
        expect(await thumbnail.export()).toBeUndefined();
        expect(fills).toHaveLength(2);
    });

    it("gives no picture for a document loaded while the picture was being drawn", async () => {
        let finishLoading = () => {};
        imagesLoaded = new Promise((resolve) => {
            finishLoading = resolve;
        });
        draw(100, 100, "#ff0000");
        const pending = thumbnail.export();

        // The surface loads another note while the images of the first one load.
        strokes.clear();
        index = new StrokeIndex();
        thumbnail.reset("pages");
        draw(100, 100, "#00ff00");
        finishLoading();
        expect(await pending).toBeUndefined();
        expect(fills).toEqual([]);

        // The next export draws the note that is shown now.
        expect(await thumbnail.export()).toBeDefined();
        expect(fills).toEqual([ "#00ff00" ]);

        // Or while the picture was being encoded.
        let encode = () => {};
        vi.mocked(HTMLCanvasElement.prototype.toBlob).mockImplementationOnce((callback) => {
            encode = () => callback(new Blob([ "png" ], { type: "image/png" }));
        });
        thumbnail.invalidate();
        const encoding = thumbnail.export();
        await vi.waitFor(() => expect(fills).toHaveLength(2));
        thumbnail.reset("pages");
        encode();
        expect(await encoding).toBeUndefined();
    });

    it("fails when the browser cannot encode the picture, and tries again on the next export", async () => {
        draw(100, 100, "#ff0000");
        vi.mocked(HTMLCanvasElement.prototype.toBlob).mockImplementationOnce((callback) => callback(null));
        await expect(thumbnail.export()).rejects.toThrow();
        expect((await thumbnail.export())?.svg).toContain(btoa("png"));
    });

    it("draws the text of the text boxes over the ink of the first page", async () => {
        const textBox = (text: string, y: number, color?: string): MeasuredTextBox => ({
            bounds: { minX: 100, minY: y, maxX: 400, maxY: y + 40 }, x: 100, y,
            runs: [ { text, x: 108, y: y + 12, font: "16px serif", ...(color && { color }) } ]
        });
        draw(100, 500, "#ff0000");
        texts = [ textBox("on the page", 100), textBox("colored", 200, "rgb(0, 0, 255)"), textBox("on the next page", getPageTop(1) + 10) ];
        thumbnail.markChanged(texts[0]);
        await thumbnail.export();
        expect(askedWithin).toEqual(firstSheet);
        expect(drawn).toEqual([ "#ff0000", "on the page in #000", "colored in rgb(0, 0, 255)" ]);

        // A stroke clear of the text is drawn onto the picture, and one under a text box has the
        // picture drawn again, so that the text stays over the ink.
        drawn = [];
        draw(500, 800, "#00ff00");
        expect(drawn).toEqual([ "#00ff00" ]);
        drawn = [];
        draw(150, 110, "#0000ff");
        expect(drawn).toEqual([]);
        await thumbnail.export();
        expect(drawn.slice(-2)).toEqual([ "on the page in #000", "colored in rgb(0, 0, 255)" ]);
        expect(drawn).toHaveLength(5);
    });

    it("fits the text boxes of a canvas without bounds, with or without ink", async () => {
        thumbnail.reset("infinite");
        texts = [ { bounds: { minX: 1000, minY: 2000, maxX: 1200, maxY: 2100 }, x: 1000, y: 2000, runs: [ { text: "typed", x: 1008, y: 2012, font: "16px serif" } ] } ];
        thumbnail.markChanged(texts[0]);
        const exported = await thumbnail.export();
        expect(askedWithin).toBeUndefined();
        // The box of 200 by 100 with a margin of 16 on each side.
        expect(exported?.svg).toMatch(/^<svg [^>]*width="232" height="132"/);
        expect(drawn).toEqual([ "typed in #000" ]);
    });

    it("draws all the strokes again once one is removed", async () => {
        const removed = draw(100, 100);
        draw(200, 200, "#00ff00");
        await thumbnail.export();
        fills = [];

        strokes.delete(removed);
        index.remove(removed);
        thumbnail.markChanged(removed);
        expect(fills).toEqual([]);
        await thumbnail.export();
        expect(fills).toEqual([ "#00ff00" ]);
    });

    it("draws the pictures of the images under the ink, as a WebP that a dark theme leaves as it is", async () => {
        const toBlob = vi.mocked(HTMLCanvasElement.prototype.toBlob);
        /** Exports the thumbnail, giving its layers and the format each is encoded in. */
        const exportLayers = async () => {
            toBlob.mockClear();
            const svg = (await thumbnail.export())?.svg;
            return { layers: layers(svg), types: toBlob.mock.calls.map(([ , type ]) => type) };
        };
        const add = (url: string, y: number) => {
            const image = createImage({ url, x: 100, y, width: 200, height: 100, order: images.length });
            images.push(image);
            thumbnail.markChanged(image);
            return image;
        };
        draw(100, 100, "#ff0000");
        thumbnail.markSaved((await thumbnail.export())?.version ?? -1);
        expect(toBlob).toHaveBeenLastCalledWith(expect.anything(), "image/png", expect.anything());

        // An image on another page, or one whose picture did not load, leaves the thumbnail as it is.
        add("api/attachments/loaded1/image/a.png", getPageTop(1) + 10);
        expect(await thumbnail.export()).toBeUndefined();
        add("api/attachments/missing/image/a.png", 100);
        drawn = [];
        expect(await exportLayers()).toEqual({ layers: [ "themed" ], types: [ "image/png" ] });
        expect(drawn).toEqual([ "#ff0000" ]);

        // The pictures lie on a layer of their own, between ink that a dark theme turns light.
        const shown = add("api/attachments/loaded2/image/a.png", 100);
        drawn = [];
        expect(await exportLayers()).toEqual({ layers: [ "as is", "themed" ], types: [ "image/webp", "image/png" ] });
        expect(drawn).toEqual([ "picture", "#ff0000" ]);
        draw(150, 150, "#00ff00");
        expect(filledCanvases.at(-1)).toBe(filledCanvases.at(-2));
        expect(drawn).toEqual([ "picture", "#ff0000", "#00ff00" ]);

        // The first page of a PDF lies under the images, and darkens with the ink.
        background = { picture, rect: { x: 0, y: 0, width: 794, height: 446 } };
        thumbnail.invalidate();
        drawn = [];
        expect(await exportLayers()).toEqual({
            layers: [ "themed", "as is", "themed" ], types: [ "image/webp", "image/webp", "image/png" ]
        });
        expect(drawn).toEqual([ "picture", "picture", "#ff0000", "#00ff00" ]);

        // Without images, the ink goes on the layer of that page.
        const added = images;
        images = [];
        thumbnail.invalidate();
        drawn = [];
        expect(await exportLayers()).toEqual({ layers: [ "themed" ], types: [ "image/webp" ] });
        expect(drawn).toEqual([ "picture", "#ff0000", "#00ff00" ]);
        images = added;

        // Paper that is always light is never darkened.
        lightPaper = true;
        thumbnail.invalidate();
        expect((await exportLayers()).layers).toEqual([ "as is", "as is", "as is" ]);
        lightPaper = false;
        background = undefined;

        // A first sheet of another size, as that of a slide, is shown whole.
        firstSheet = { minX: -243, minY: 0, maxX: 1037, maxY: 720 };
        thumbnail.invalidate();
        expect((await thumbnail.export())?.svg).toMatch(/^<svg [^>]*width="600" height="338"/);
        firstSheet = { minX: 0, minY: 0, maxX: 794, maxY: 1123 };

        // On a canvas without bounds, the thumbnail fits the images as well as the ink, which
        // starts 3 units before the image, with 16 units around them.
        images = [ shown ];
        thumbnail.setLayout("infinite");
        expect((await thumbnail.export())?.svg).toMatch(/^<svg [^>]*width="235" height="135"/);
    });

    it("fits the strokes of a canvas without bounds, and grows past a stroke outside them", async () => {
        thumbnail.setLayout("infinite");
        expect((await thumbnail.export())?.svg).toContain(`width="0" height="0"`);

        draw(0, 0);
        expect((await thumbnail.export())?.svg).toMatch(/^<svg [^>]*width="58" height="48"/);
        fills = [];

        draw(5, 5);
        expect(fills).toEqual([ "#000" ]);
        draw(1000, 0);
        expect(fills).toEqual([ "#000" ]);
        expect((await thumbnail.export())?.svg).toMatch(/^<svg [^>]*width="600" height="31"/);
        expect(fills).toHaveLength(4);
    });
});

/** Whether each layer of `svg` is darkened by a dark theme (`"themed"`) or left `"as is"`. */
function layers(svg: string | undefined) {
    return [ ...(svg ?? "").matchAll(/<image (class="handwriting-themed" )?href=/g) ].map(([ , themed ]) => (themed ? "themed" : "as is"));
}
