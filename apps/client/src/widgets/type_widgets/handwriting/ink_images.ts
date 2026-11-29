import { type Bounds, boundsIntersect, type InkImage, type Sheet } from "./ink_document";

/** How much of the view a new image fills at most on a canvas without bounds. */
const VIEW_FILL = 0.8;
/** The opacity of the text color that fills the place of an image not loaded yet, or not found. */
const PLACEHOLDER_ALPHA = 0.08;

/** The longest side of the copy of a picture that a dark theme shows, in pixels. */
const MAX_DARK_PICTURE_SIZE = 2048;

/** A decoded picture that a canvas can draw. */
export type Picture = HTMLImageElement | HTMLCanvasElement | ImageBitmap;

export interface ImageLayerHost {
    /** Loads the picture at `url`, or returns `undefined` when it cannot be shown. */
    loadImage(url: string): Promise<Picture | undefined>;
    redrawBounds(bounds: Bounds): void;
}

/**
 * The images of a handwriting note, which `InkSurface` draws under the ink, and their pictures,
 * each loaded once per URL.
 */
export default class ImageLayer {

    private images = new Set<InkImage>();
    /** The picture of each URL once loaded, or `null` for one that could not be. */
    private pictures = new Map<string, Picture | null>();
    /** The copy of each picture that a dark theme shows, made when first drawn. */
    private darkPictures = new Map<string, Picture>();
    private loading = new Map<string, Promise<void>>();

    constructor(private host: ImageLayerHost) {}

    /** Replaces the images with those of a document just loaded. */
    load(images: InkImage[]) {
        for (const [ url, picture ] of this.pictures) {
            if (!picture) this.pictures.delete(url);
        }
        this.images = new Set(images);
        for (const image of images) {
            this.request(image);
        }
    }

    /** The images in drawing order. */
    getAll() {
        return [ ...this.images ].sort((a, b) => a.order - b.order);
    }

    get size() {
        return this.images.size;
    }

    add(image: InkImage) {
        this.images.add(image);
        this.request(image);
        this.host.redrawBounds(image.bounds);
    }

    remove(image: InkImage) {
        if (!this.images.delete(image)) return;
        this.host.redrawBounds(image.bounds);
    }

    /** Resolves once every picture requested so far has loaded or failed. */
    async whenLoaded() {
        await Promise.all(this.loading.values());
    }

    /** The picture of `image` once loaded, or with `dark`, its copy for a dark theme. */
    getPicture(image: InkImage, dark = false) {
        const picture = this.pictures.get(image.url) ?? undefined;
        if (!picture || !dark) return picture;
        let darkPicture = this.darkPictures.get(image.url);
        if (!darkPicture) {
            darkPicture = darkenPicture(picture);
            this.darkPictures.set(image.url, darkPicture);
        }
        return darkPicture;
    }

    /**
     * Draws the images that intersect `bounds` on `ctx`, which is in world units, with `dark` as
     * a dark theme shows them, leaving out those that `skip` returns `true` for.
     */
    draw(
        ctx: CanvasRenderingContext2D, bounds: Bounds, placeholderColor: string, dark: boolean,
        skip?: (image: InkImage) => boolean
    ) {
        if (!this.images.size) return;
        for (const image of this.getAll()) {
            if (!boundsIntersect(image.bounds, bounds) || skip?.(image)) continue;
            this.drawImage(ctx, image, placeholderColor, dark);
        }
    }

    /** Draws `image` on `ctx`, or a rectangle of `placeholderColor` while it has no picture. */
    drawImage(
        ctx: CanvasRenderingContext2D, image: InkImage, placeholderColor: string, dark: boolean
    ) {
        const picture = this.getPicture(image, dark);
        if (picture) {
            ctx.imageSmoothingQuality = "high";
            ctx.drawImage(picture, image.x, image.y, image.width, image.height);
        } else {
            ctx.globalAlpha = PLACEHOLDER_ALPHA;
            ctx.fillStyle = placeholderColor;
            ctx.fillRect(image.x, image.y, image.width, image.height);
            ctx.globalAlpha = 1;
        }
    }

    /** The topmost image at a point, in world units. */
    hit(x: number, y: number) {
        return this.getAll().reverse().find(({ bounds }) =>
            x >= bounds.minX && x <= bounds.maxX && y >= bounds.minY && y <= bounds.maxY);
    }

    private request({ url }: InkImage) {
        if (this.pictures.has(url) || this.loading.has(url)) return;
        const load = this.host.loadImage(url)
            .catch(() => undefined)
            .then((picture) => {
                this.loading.delete(url);
                this.pictures.set(url, picture ?? null);
                if (!picture) return;
                for (const image of this.images) {
                    if (image.url === url) this.host.redrawBounds(image.bounds);
                }
            });
        this.loading.set(url, load);
    }
}

/**
 * Returns a copy of `picture` as a dark theme shows it: with the same `invert(93%)
 * hue-rotate(180deg)` that turns the thumbnail of a note dark (`DARK_FILTER` in ink_thumbnail.ts),
 * so that a white sheet with dark print becomes a dark one with light print, under ink that is
 * light too. The filter is computed here because Safari's canvas has no `filter`. Returns
 * `picture` itself when its pixels cannot be read.
 */
export function darkenPicture(picture: Picture): Picture {
    const naturalWidth = "naturalWidth" in picture ? picture.naturalWidth : picture.width;
    const naturalHeight = "naturalHeight" in picture ? picture.naturalHeight : picture.height;
    const scale = Math.min(1, MAX_DARK_PICTURE_SIZE / Math.max(naturalWidth, naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(naturalHeight * scale));
    try {
        const ctx = canvas.getContext("2d");
        if (!ctx) return picture;
        ctx.drawImage(picture, 0, 0, canvas.width, canvas.height);
        const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
        if (!pixels) return picture;
        const { data } = pixels;
        for (let i = 0; i < data.length; i += 4) {
            const r = 237.15 - 0.86 * data[i];
            const g = 237.15 - 0.86 * data[i + 1];
            const b = 237.15 - 0.86 * data[i + 2];
            // `Uint8ClampedArray` rounds and clamps what the hue rotation gives.
            data[i] = -0.574 * r + 1.43 * g + 0.144 * b;
            data[i + 1] = 0.426 * r + 0.43 * g + 0.144 * b;
            data[i + 2] = 0.426 * r + 1.43 * g - 0.856 * b;
        }
        ctx.putImageData(pixels, 0, 0);
        return canvas;
    } catch {
        return picture;
    }
}

/** The part of the world on screen: its middle and its size, in world units. */
export interface VisibleArea {
    x: number;
    y: number;
    width: number;
    height: number;
}

/**
 * Returns where a new picture of `naturalWidth` by `naturalHeight` pixels goes: around the middle
 * of the view, at its own size or smaller. On pages, it fits inside `sheet`, the one at the middle
 * of the view, and on a canvas without bounds, in most of the view.
 */
export function placeImage(naturalWidth: number, naturalHeight: number, visible: VisibleArea, sheet?: Sheet) {
    const maxWidth = sheet ? sheet.width : visible.width * VIEW_FILL;
    const maxHeight = sheet ? sheet.height : visible.height * VIEW_FILL;
    const scale = Math.min(1, maxWidth / naturalWidth, maxHeight / naturalHeight);
    const width = naturalWidth * scale;
    const height = naturalHeight * scale;
    let x = visible.x - width / 2;
    let y = visible.y - height / 2;
    if (sheet) {
        x = Math.min(sheet.x + sheet.width - width, Math.max(sheet.x, x));
        y = Math.min(sheet.y + sheet.height - height, Math.max(sheet.y, y));
    }
    return { x, y, width, height };
}
