import { describe, expect, it, onTestFinished, vi } from "vitest";

import CropLayer, {
    applyCropFrame, getCropFrame, MIN_CROP_SIZE, moveCropEdges, slideCrop
} from "./ink_crop";
import { createImage, getUncroppedRect, turnPoint } from "./ink_document";

vi.mock("../../../services/i18n", () => ({ t: (key: string) => key }));

const url = "api/attachments/abc/image/a.png";

describe("CropLayer", () => {
    it("shows the whole picture again from its bar, and is done only when asked", () => {
        vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
            { drawImage: vi.fn() } as unknown as CanvasRenderingContext2D);
        onTestFinished(() => void vi.restoreAllMocks());
        const container = document.createElement("div");
        const image = createImage({
            id: "i", order: 0, url, x: 30, y: 0, width: 40, height: 50,
            crop: { x: 0.3, y: 0, width: 0.4, height: 1 }
        });
        const onDone = vi.fn();
        const layer = new CropLayer(container, image, document.createElement("canvas"), {
            getView: () => ({ zoom: 1, x: 0, y: 0 }), onDone
        });
        const press = (icon: string) => container.querySelector(`button.${icon}`)
            ?.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 }));
        expect([ layer.isChanged(), layer.getImage().width ]).toEqual([ false, 40 ]);
        press("bx-reset");
        expect(layer.isChanged()).toBe(true);
        expect(layer.getImage()).toMatchObject({ id: "i", x: 0, y: 0, width: 100, height: 50 });
        expect(layer.getImage()).not.toHaveProperty("crop");
        expect(onDone).not.toHaveBeenCalled();
        press("bx-check");
        expect(onDone).toHaveBeenCalledOnce();
        layer.destroy();
        expect(container.childElementCount).toBe(0);
    });
});

describe("CropLayer of a turned image", () => {
    it("turns the picture and its frame around the middle of the image, at the zoom", () => {
        vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
            { drawImage: vi.fn() } as unknown as CanvasRenderingContext2D);
        onTestFinished(() => void vi.restoreAllMocks());
        const container = document.createElement("div");
        const image = createImage({
            id: "i", order: 0, url, x: 30, y: 10, width: 40, height: 50, rotation: Math.PI / 2
        });
        const layer = new CropLayer(container, image, document.createElement("canvas"), {
            getView: () => ({ zoom: 2, x: 0, y: 0 }), onDone: vi.fn()
        });
        const shown = container.querySelector<HTMLElement>(".handwriting-crop-shown");
        expect(shown?.style).toMatchObject({
            left: "60px", top: "20px", width: "80px", height: "100px",
            transform: `rotate(${Math.PI / 2}rad)`, transformOrigin: "40px 50px"
        });
        layer.destroy();
    });
});

describe("crop geometry", () => {
    it("moves the edges that a handle names, inside the whole picture", () => {
        const image = createImage({ id: "i", order: 0, url, x: 0, y: 0, width: 100, height: 50 });
        const frame = getCropFrame(image);
        expect(frame).toEqual({
            whole: { x: 0, y: 0, width: 100, height: 50 },
            shown: { x: 0, y: 0, width: 100, height: 50 }
        });

        // The left handle moves the left edge only, and the image keeps its id.
        const left = applyCropFrame(image, moveCropEdges(frame, "w", 30, 20));
        expect([ left.id, left.x, left.y, left.width, left.height ]).toEqual([ "i", 30, 0, 70, 50 ]);
        expect(left.crop).toEqual({ x: 0.3, y: 0, width: 0.7, height: 1 });

        // A corner moves two edges; an edge stays inside the picture and leaves the smallest crop.
        expect(moveCropEdges(frame, "se", -20, -10).shown).toEqual({ x: 0, y: 0, width: 80, height: 40 });
        expect(moveCropEdges(frame, "e", 50, 0).shown).toEqual(frame.shown);
        expect(moveCropEdges(frame, "nw", -10, -10).shown).toEqual(frame.shown);
        expect(moveCropEdges(frame, "w", 95, 0).shown).toEqual({ x: 100 - MIN_CROP_SIZE, y: 0, width: MIN_CROP_SIZE, height: 50 });
        expect(moveCropEdges(frame, "n", 0, 60).shown.height).toBe(MIN_CROP_SIZE);

        // Cropping back out to the whole picture leaves no crop.
        expect(applyCropFrame(left, moveCropEdges(getCropFrame(left), "w", -30, 0))).not.toHaveProperty("crop");
    });

    it("slides the picture under the crop, as far as its edges", () => {
        const image = createImage({
            order: 0, url, x: 30, y: 0, width: 40, height: 50, crop: { x: 0.3, y: 0, width: 0.4, height: 1 }
        });
        const frame = getCropFrame(image);
        expect(frame.whole).toEqual({ x: 0, y: 0, width: 100, height: 50 });

        // The picture follows the pointer, and the part shown stays where it is.
        const slid = applyCropFrame(image, slideCrop(frame, 20, 0));
        expect([ slid.x, slid.width ]).toEqual([ 30, 40 ]);
        expect(slid.crop?.x).toBeCloseTo(0.1);
        // It stops where an edge of the picture reaches the crop.
        expect(slideCrop(frame, 50, 10).whole).toEqual({ x: 30, y: 0, width: 100, height: 50 });
        expect(slideCrop(frame, -50, 0).whole.x).toBe(-30);
    });

    it("crops a rotated image along its own sides, keeping the rest of it in place", () => {
        const image = createImage({ order: 0, url, x: 0, y: 0, width: 100, height: 50, rotation: Math.PI / 2 });
        /** The point on the screen of a point of the image, counted from its top left corner as drawn. */
        const onScreen = (cropped: typeof image, x: number, y: number) => {
            const whole = getUncroppedRect(cropped);
            return turnPoint(
                cropped.x + cropped.width / 2, cropped.y + cropped.height / 2, cropped.rotation,
                whole.x + x, whole.y + y
            ).map((value) => Math.round(value * 1000) / 1000);
        };

        // The right side of the image, which is at the bottom on the screen, moves 40 in.
        const cropped = applyCropFrame(image, moveCropEdges(getCropFrame(image), "e", -40, 0));
        expect([ cropped.width, cropped.height ]).toEqual([ 60, 50 ]);
        expect(cropped.rotation).toBeCloseTo(Math.PI / 2);
        expect(cropped.crop).toEqual({ x: 0, y: 0, width: 0.6, height: 1 });
        // The corners of the picture that stay are where they were.
        expect(onScreen(cropped, 0, 0)).toEqual(onScreen(image, 0, 0));
        expect(onScreen(cropped, 0, 50)).toEqual(onScreen(image, 0, 50));
        expect(onScreen(cropped, 60, 0)).toEqual(onScreen(image, 60, 0));

        // A crop made again from the cropped image starts from the whole picture.
        expect(getCropFrame(cropped).whole).toEqual({ ...getUncroppedRect(cropped) });
        expect(getCropFrame(cropped).whole.width).toBeCloseTo(100);
    });
});
