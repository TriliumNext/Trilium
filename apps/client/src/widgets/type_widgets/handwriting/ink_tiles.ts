import type { Bounds } from "./ink_document";
import { getContext } from "./ink_live_stroke";

/** The device pixels per world unit, and the device position of the world origin, in whole pixels. */
export interface TileView {
    scale: number;
    tx: number;
    ty: number;
}

/**
 * Paints the rectangle `x, y, width, height` of `ctx`, in device pixels, with the world drawn at
 * `scale` and its origin at `tx, ty`.
 */
export type TilePainter = (
    ctx: CanvasRenderingContext2D, scale: number, tx: number, ty: number,
    x: number, y: number, width: number, height: number
) => void;

/** The side of a tile, in device pixels. */
export const TILE_SIZE = 512;
/** How many tiles around the visible ones are painted ahead of a pan. */
const RING = 1;
/** How many tiles around the wanted ones keep their canvas. */
const KEEP = 1;
/** How many tiles an animation frame paints ahead of a pan. */
const PAINTS_PER_FRAME = 2;
/** The same once a zoom has settled, when no gesture needs the frames. */
const SETTLED_PAINTS_PER_FRAME = 6;
/** How many of those can be tiles of the underlay, which hold more strokes each. */
const UNDERLAY_PAINTS_PER_FRAME = 2;
/**
 * How many times smaller than the tiles shown the underlay is painted. It covers the area that a
 * zoom out by this factor shows, in as many pixels as the view.
 */
const UNDERLAY_FACTOR = 4;
/** How many unused tile canvases are kept for the next tiles. */
const POOL_LIMIT = 32;
/** The room around changed bounds that is painted again, in device pixels, for antialiased edges. */
const INVALIDATE_MARGIN = 2;

interface Tile {
    canvas: HTMLCanvasElement;
    ctx: CanvasRenderingContext2D;
    i: number;
    j: number;
    painted: boolean;
}

/** The tiles painted at one scale. Tile `i, j` holds the pixels from `i * TILE_SIZE, j * TILE_SIZE` of the world at `scale`. */
interface Generation {
    element: HTMLDivElement;
    scale: number;
    /** The tile at the origin of `element`, which keeps the positions of the tiles in it small. */
    anchorI: number;
    anchorJ: number;
    tiles: Map<string, Tile>;
}

interface TileRange {
    minI: number;
    minJ: number;
    maxI: number;
    maxJ: number;
}

/**
 * The finished content of a handwriting surface as a grid of canvases. A pan moves the grid with a
 * CSS transform, which the compositor applies without painting, and paints only the tiles that
 * come near the view. A zoom scales the grid the same way and paints nothing until `settle()`:
 * tiles at the new scale then replace the scaled ones at once. An underlay of tiles at a smaller
 * scale shows the content around the view while a zoom out uncovers it.
 */
export default class TileLayer {

    private root: HTMLDivElement;
    private current: Generation | undefined;
    /** The generation being painted at the scale of the view, hidden until its visible tiles are done. */
    private next: Generation | undefined;
    private underlay: Generation | undefined;
    /** The underlay of the generation before `current`, shown until `underlay` is painted. */
    private staleUnderlay: Generation | undefined;
    private view: TileView = { scale: 1, tx: 0, ty: 0 };
    private width = 0;
    private height = 0;
    private dpr = 1;
    private pool: Tile[] = [];
    private frame: number | undefined;
    /** Whether no zoom is in progress. A zoom in progress paints nothing. */
    private settled = true;

    constructor(container: HTMLElement, private paint: TilePainter) {
        this.root = document.createElement("div");
        this.root.className = "handwriting-tiles";
        container.append(this.root);
    }

    destroy() {
        if (this.frame !== undefined) cancelAnimationFrame(this.frame);
        this.root.remove();
    }

    /** The color shown where no tile is painted yet. */
    setBackdrop(color: string) {
        this.root.style.backgroundColor = color;
    }

    /** How many tiles hold a canvas. */
    get tileCount() {
        let count = 0;
        for (const generation of [ this.current, this.next, this.underlay, this.staleUnderlay ]) {
            count += generation?.tiles.size ?? 0;
        }
        return count;
    }

    /** Sets the size of the view, in device pixels. `redraw()` follows it. */
    resize(width: number, height: number, dpr: number) {
        this.width = width;
        this.height = height;
        this.dpr = dpr;
    }

    /** Drops every tile and paints those in `view` again, at its scale. */
    redraw(view: TileView) {
        this.view = view;
        this.settled = true;
        for (const generation of [ this.next, this.current, this.underlay, this.staleUnderlay ]) {
            this.discard(generation);
        }
        this.next = undefined;
        this.staleUnderlay = undefined;
        this.underlay = this.createGeneration(view.scale / UNDERLAY_FACTOR);
        this.current = this.createGeneration(view.scale);
        this.root.append(this.underlay.element, this.current.element);
        this.showSettled();
        this.schedule();
    }

    /** Moves the tiles to `view`. Tiles at another scale are scaled to it until `settle()`. */
    show(view: TileView) {
        if (!this.current) {
            this.redraw(view);
            return;
        }
        if (view.scale !== this.view.scale) this.settled = false;
        this.view = view;
        if (view.scale === this.current.scale) {
            this.showSettled();
        } else {
            for (const generation of [ this.current, this.next, this.underlay, this.staleUnderlay ]) {
                if (generation) this.place(generation);
            }
        }
        this.schedule();
    }

    /** Paints tiles at the scale of the view, after a zoom, to replace those scaled to it. */
    settle() {
        this.settled = true;
        if (this.current && this.current.scale !== this.view.scale && this.next?.scale !== this.view.scale) {
            this.discard(this.next);
            this.next = this.createGeneration(this.view.scale);
            this.root.append(this.next.element);
            this.place(this.next);
            this.fill(this.next, this.getVisibleRange(this.next, 0));
        }
        this.schedule();
    }

    /** Paints `bounds`, in world units, again on the tiles that hold them. */
    invalidate(bounds: Bounds) {
        for (const generation of [ this.current, this.next, this.underlay ]) {
            if (!generation) continue;
            const { scale } = generation;
            const left = Math.floor(bounds.minX * scale) - INVALIDATE_MARGIN;
            const top = Math.floor(bounds.minY * scale) - INVALIDATE_MARGIN;
            const right = Math.ceil(bounds.maxX * scale) + INVALIDATE_MARGIN;
            const bottom = Math.ceil(bounds.maxY * scale) + INVALIDATE_MARGIN;
            for (const tile of generation.tiles.values()) {
                if (!tile.painted) continue;
                const originX = tile.i * TILE_SIZE;
                const originY = tile.j * TILE_SIZE;
                const x = Math.max(0, left - originX);
                const y = Math.max(0, top - originY);
                const width = Math.min(TILE_SIZE, right - originX) - x;
                const height = Math.min(TILE_SIZE, bottom - originY) - y;
                if (width <= 0 || height <= 0) continue;
                tile.ctx.setTransform(1, 0, 0, 1, 0, 0);
                this.paint(tile.ctx, scale, -originX, -originY, x, y, width, height);
            }
        }
    }

    /** Calls `draw` with each painted tile that holds a part of `bounds`, set to draw in world units. */
    drawOver(bounds: Bounds, draw: (ctx: CanvasRenderingContext2D) => void) {
        for (const generation of [ this.current, this.next, this.underlay ]) {
            if (!generation) continue;
            const { scale } = generation;
            for (const tile of generation.tiles.values()) {
                if (!tile.painted) continue;
                const originX = tile.i * TILE_SIZE;
                const originY = tile.j * TILE_SIZE;
                if (bounds.maxX * scale < originX - INVALIDATE_MARGIN
                    || bounds.minX * scale > originX + TILE_SIZE + INVALIDATE_MARGIN
                    || bounds.maxY * scale < originY - INVALIDATE_MARGIN
                    || bounds.minY * scale > originY + TILE_SIZE + INVALIDATE_MARGIN) {
                    continue;
                }
                tile.ctx.setTransform(scale, 0, 0, scale, -originX, -originY);
                draw(tile.ctx);
            }
        }
    }

    /**
     * Places the generations of a view at the scale of `current`, paints the tiles of `current`
     * that came into view and gives a canvas to those to paint ahead.
     */
    private showSettled() {
        const { current, underlay } = this;
        if (!current) return;
        for (const generation of [ current, this.next, underlay, this.staleUnderlay ]) {
            if (generation) this.place(generation);
        }
        if (this.width <= 1 || this.height <= 1) return;

        const visible = this.getVisibleRange(current, 0);
        this.fill(current, this.getVisibleRange(current, RING));
        for (const tile of current.tiles.values()) {
            if (!tile.painted && isInRange(tile, visible)) this.paintTile(current, tile);
        }
        if (underlay) this.fill(underlay, this.getUnderlayRange(underlay));
    }

    private createGeneration(scale: number): Generation {
        const element = document.createElement("div");
        element.className = "handwriting-tile-generation";
        // The tile under the middle of the view.
        const ratio = this.view.scale / scale;
        return {
            element,
            scale,
            anchorI: Math.floor((this.width / 2 - this.view.tx) / ratio / TILE_SIZE),
            anchorJ: Math.floor((this.height / 2 - this.view.ty) / ratio / TILE_SIZE),
            tiles: new Map()
        };
    }

    private discard(generation: Generation | undefined) {
        if (!generation) return;
        for (const tile of generation.tiles.values()) {
            this.release(tile);
        }
        generation.tiles.clear();
        generation.element.remove();
    }

    /** Moves `generation` to where the view shows its tiles. */
    private place(generation: Generation) {
        const ratio = this.view.scale / generation.scale;
        const x = (this.view.tx + generation.anchorI * TILE_SIZE * ratio) / this.dpr;
        const y = (this.view.ty + generation.anchorJ * TILE_SIZE * ratio) / this.dpr;
        generation.element.style.transform = ratio === 1
            ? `translate(${x}px, ${y}px)`
            : `translate(${x}px, ${y}px) scale(${ratio})`;
    }

    /** The tiles of `generation` that the view shows, and `around` more on each side. */
    private getVisibleRange(generation: Generation, around: number): TileRange {
        return this.getRange(generation, 0, 0, this.width, this.height, around);
    }

    /** The tiles of the underlay that a zoom out by `UNDERLAY_FACTOR` around the middle of the view shows. */
    private getUnderlayRange(underlay: Generation): TileRange {
        const marginX = this.width * (UNDERLAY_FACTOR - 1) / 2;
        const marginY = this.height * (UNDERLAY_FACTOR - 1) / 2;
        return this.getRange(underlay, -marginX, -marginY, this.width + marginX, this.height + marginY, 0);
    }

    /** The tiles of `generation` under a rectangle of the view, in device pixels, and `around` more on each side. */
    private getRange(
        generation: Generation, left: number, top: number, right: number, bottom: number, around: number
    ): TileRange {
        const ratio = this.view.scale / generation.scale;
        return {
            minI: Math.floor((left - this.view.tx) / ratio / TILE_SIZE) - around,
            minJ: Math.floor((top - this.view.ty) / ratio / TILE_SIZE) - around,
            maxI: Math.floor((right - 1 - this.view.tx) / ratio / TILE_SIZE) + around,
            maxJ: Math.floor((bottom - 1 - this.view.ty) / ratio / TILE_SIZE) + around
        };
    }

    /** Gives a canvas to each tile of `generation` in `range`, for `pump()` to paint, and takes the canvas of those far from it. */
    private fill(generation: Generation, range: TileRange) {
        for (const [ key, tile ] of generation.tiles) {
            if (tile.i < range.minI - KEEP || tile.i > range.maxI + KEEP
                || tile.j < range.minJ - KEEP || tile.j > range.maxJ + KEEP) {
                generation.tiles.delete(key);
                this.release(tile);
            }
        }
        for (let j = range.minJ; j <= range.maxJ; j++) {
            for (let i = range.minI; i <= range.maxI; i++) {
                const key = `${i},${j}`;
                if (!generation.tiles.has(key)) generation.tiles.set(key, this.acquire(generation, i, j));
            }
        }
    }

    private paintTile(generation: Generation, tile: Tile) {
        tile.ctx.setTransform(1, 0, 0, 1, 0, 0);
        this.paint(tile.ctx, generation.scale, -tile.i * TILE_SIZE, -tile.j * TILE_SIZE, 0, 0, TILE_SIZE, TILE_SIZE);
        tile.painted = true;
        // The tiles of `next` show together, once they replace `current`.
        if (generation !== this.next) tile.canvas.style.visibility = "";
    }

    private acquire(generation: Generation, i: number, j: number): Tile {
        let tile = this.pool.pop();
        if (!tile) {
            const canvas = document.createElement("canvas");
            canvas.width = TILE_SIZE;
            canvas.height = TILE_SIZE;
            tile = { canvas, ctx: getContext(canvas, { alpha: false }), i, j, painted: false };
        }
        tile.i = i;
        tile.j = j;
        tile.painted = false;
        const size = TILE_SIZE / this.dpr;
        Object.assign(tile.canvas.style, {
            left: `${(i - generation.anchorI) * size}px`,
            top: `${(j - generation.anchorJ) * size}px`,
            width: `${size}px`,
            height: `${size}px`,
            visibility: "hidden"
        });
        generation.element.append(tile.canvas);
        return tile;
    }

    private release(tile: Tile) {
        tile.canvas.remove();
        if (this.pool.length < POOL_LIMIT) {
            this.pool.push(tile);
        } else {
            // Frees the memory of the canvas without waiting for the garbage collector.
            tile.canvas.width = 0;
            tile.canvas.height = 0;
        }
    }

    private schedule() {
        this.frame ??= requestAnimationFrame(() => {
            this.frame = undefined;
            this.pump();
        });
    }

    /**
     * Paints a few of the tiles that wait, unless a zoom is in progress: those of `next`, then
     * those of `current` around the view, then the underlay.
     */
    private pump() {
        if (!this.settled) return;
        const zoomed = this.current?.scale !== this.view.scale;
        let budget = zoomed ? SETTLED_PAINTS_PER_FRAME : PAINTS_PER_FRAME;
        let waiting = false;
        for (const generation of [ this.next, this.current, this.underlay ]) {
            if (!generation || (zoomed && generation !== this.next)) continue;
            if (generation === this.underlay) budget = Math.min(budget, UNDERLAY_PAINTS_PER_FRAME);
            const pending = [ ...generation.tiles.values() ].filter((tile) => !tile.painted);
            if (!pending.length) continue;
            const ratio = this.view.scale / generation.scale;
            const centerI = (this.width / 2 - this.view.tx) / ratio / TILE_SIZE - 0.5;
            const centerJ = (this.height / 2 - this.view.ty) / ratio / TILE_SIZE - 0.5;
            const distance = (tile: Tile) => Math.max(Math.abs(tile.i - centerI), Math.abs(tile.j - centerJ));
            pending.sort((a, b) => distance(a) - distance(b));
            for (const tile of pending) {
                if (budget <= 0) {
                    waiting = true;
                    break;
                }
                this.paintTile(generation, tile);
                budget--;
            }
            if (waiting) break;
        }

        const { next, underlay } = this;
        if (next && [ ...next.tiles.values() ].every((tile) => tile.painted)) {
            this.discard(this.current);
            this.discard(this.staleUnderlay);
            this.staleUnderlay = underlay;
            this.current = next;
            this.next = undefined;
            for (const tile of next.tiles.values()) {
                tile.canvas.style.visibility = "";
            }
            this.underlay = this.createGeneration(next.scale / UNDERLAY_FACTOR);
            next.element.before(this.underlay.element);
            if (next.scale === this.view.scale) this.showSettled();
            waiting = true;
        } else if (this.staleUnderlay && underlay?.tiles.size
            && [ ...underlay.tiles.values() ].every((tile) => tile.painted)) {
            this.discard(this.staleUnderlay);
            this.staleUnderlay = undefined;
        }
        if (waiting) this.schedule();
    }
}

function isInRange(tile: Tile, range: TileRange) {
    return tile.i >= range.minI && tile.i <= range.maxI && tile.j >= range.minJ && tile.j <= range.maxJ;
}
