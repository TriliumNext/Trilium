// The spec stroke-replay.mjs copies to apps/client/src/__stroke_replay__/ and deletes after the run.
// It replays one stroke through the real geometry of ink_document.ts and writes what it finds.

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";

import { it } from "vitest";

import {
    buildStrokePoints, createStroke, getShortStrokeOutline, getStrokeOutline, outlineStrokePoints,
    parseInkDocument, type Stroke, StrokeBuilder, trimLiftOff
} from "../widgets/type_widgets/handwriting/ink_document";

type Sample = [ number, number, number, number ];
interface Logged {
    pointerType: string; zoom: number; tool: "pen" | "highlighter"; size: number;
    sensitivity?: number; simulatePressure: boolean; down: Sample; moves: [ Sample[], number[], number[] ][];
}

/** As `LiveStroke`: how many stroke points settle at a time, and how far the runs overlap. */
const SETTLE_CHUNK = 48;
const SETTLE_OVERLAP = 8;

const input = JSON.parse(readFileSync(process.env.STROKE_REPLAY_IN ?? "", "utf8")) as {
    logged?: Logged; content?: string; stroke: number; scale: number; out: string;
};
const lines: string[] = [];

it("replays a stroke", () => {
    const { stroke, frames } = input.logged ? replayLogged(input.logged) : { stroke: savedStroke(), frames: [] };
    const points = buildStrokePoints(stroke);
    const outline = getStrokeOutline(stroke);
    lines.push(`stroke: ${stroke.tool} size=${stroke.size} sensitivity=${stroke.sensitivity ?? "default"} `
        + `simulatePressure=${stroke.simulatePressure} samples=${stroke.points.length / 3} strokePoints=${points.length} `
        + `outlinePoints=${outline.length}`);
    describeSamples(stroke);

    const raw: number[][] = [];
    for (let i = 0; i < stroke.points.length; i += 3) raw.push([ stroke.points[i], stroke.points[i + 1] ]);
    render("start.png", raw[0], outline, undefined, raw, points.map((point) => point.point));
    render("end.png", raw[raw.length - 1], outline, undefined, raw, points.map((point) => point.point));

    if (frames.length) {
        const measured = frames.map((frame, index) => ({ index, ...outside(frame.outline, outline), frame }));
        const over = measured.filter(({ distance }) => distance > 0.5);
        const mean = measured.reduce((sum, { distance }) => sum + distance, 0) / measured.length;
        lines.push(`live frames: ${frames.length}, mean bulge ${mean.toFixed(2)}, over 0.5 units: ${over.length}`);
        const worst = [ ...measured ].sort((a, b) => b.distance - a.distance).slice(0, 10);
        for (const { index, distance, at, frame } of worst) {
            if (!distance) break;
            const near = nearest(frame.points, at);
            const predicted = near >= frame.points.length - frame.predicted;
            lines.push(`  frame ${index}: ${distance.toFixed(2)} outside, at stroke point ${frame.from + near}`
                + `${predicted ? " (predicted)" : ""}, pressure ${frame.points[near].pressure.toFixed(3)}`);
        }
        if (worst[0]?.distance) {
            render("worst-frame.png", worst[0].at, outline, worst[0].frame.outline, raw, worst[0].frame.points.map((point) => point.point));
        }
    }
    writeFileSync(join(input.out, "report.txt"), `${lines.join("\n")}\n`);
}, 120_000);

/** Replays the input as `LiveStroke` takes it, one frame per move, and returns the stroke it saves. */
function replayLogged(log: Logged) {
    const stroke = createStroke({
        tool: log.tool, color: "#000", size: log.size, sensitivity: log.sensitivity, order: 0,
        simulatePressure: log.simulatePressure, points: []
    });
    const builder = new StrokeBuilder(stroke);
    const minDistance = 0.5 / log.zoom;
    const add = ([ x, y, pressure ]: Sample) => {
        if (!stroke.simulatePressure && pressure === 0) return;
        const length = stroke.points.length;
        if (length >= 3 && Math.hypot(x - stroke.points[length - 3], y - stroke.points[length - 2]) < minDistance) return;
        const p = stroke.simulatePressure ? 0.5 : pressure;
        stroke.points.push(x, y, p);
        builder.add(x, y, p);
    };
    const frames: { outline: number[][], points: ReturnType<typeof buildStrokePoints>, from: number, predicted: number }[] = [];
    let settledUpTo = 0;
    add(log.down);
    for (const [ samples, , kept ] of log.moves) {
        for (const sample of samples) add(sample);
        if (stroke.points.length <= 6) {
            frames.push({ outline: getShortStrokeOutline(stroke), points: buildStrokePoints(stroke), from: 0, predicted: 0 });
            continue;
        }
        const { points } = builder;
        while (points.length - SETTLE_OVERLAP - settledUpTo >= SETTLE_CHUNK) settledUpTo += SETTLE_CHUNK;
        const from = Math.max(0, settledUpTo - SETTLE_OVERLAP);
        const preview = builder.preview(kept);
        const tail = [ ...points.slice(from), ...preview ];
        frames.push({ outline: outlineStrokePoints(stroke, tail), points: tail, from, predicted: preview.length });
    }
    if (!stroke.simulatePressure) stroke.points = trimLiftOff(stroke.points);
    return { stroke, frames };
}

function savedStroke(): Stroke {
    const strokes = parseInkDocument(input.content ?? "").strokes;
    const stroke = strokes[strokes.length - input.stroke];
    if (!stroke) throw new Error(`The note has ${strokes.length} strokes.`);
    return stroke;
}

/** Lists the first and last samples: position, pressure (and against the stroke's peak), step and turn. */
function describeSamples(stroke: Stroke) {
    const { points } = stroke;
    const count = points.length / 3;
    let peak = 0;
    for (let i = 2; i < points.length; i += 3) peak = Math.max(peak, points[i]);
    const row = (index: number) => {
        const [ x, y, pressure ] = points.slice(index * 3, index * 3 + 3);
        let step = "";
        let turn = "";
        if (index > 0) {
            const [ px, py ] = points.slice(index * 3 - 3, index * 3 - 1);
            step = Math.hypot(x - px, y - py).toFixed(2);
            if (index > 1) {
                const [ ppx, ppy ] = points.slice(index * 3 - 6, index * 3 - 4);
                let angle = Math.abs(Math.atan2(y - py, x - px) - Math.atan2(py - ppy, px - ppx)) * 180 / Math.PI;
                if (angle > 180) angle = 360 - angle;
                turn = `${angle.toFixed(0)}°`;
            }
        }
        return `  ${String(index).padStart(4)}  ${x.toFixed(2).padStart(9)} ${y.toFixed(2).padStart(9)}  p=${pressure.toFixed(3)} `
            + `(${(pressure / peak).toFixed(2)} of peak)  step=${step.padStart(5)}  turn=${turn}`;
    };
    lines.push(`peak pressure ${peak.toFixed(3)}; first samples:`);
    for (let i = 0; i < Math.min(8, count); i++) lines.push(row(i));
    lines.push("last samples:");
    for (let i = Math.max(0, count - 8); i < count; i++) lines.push(row(i));
}

/** How far the farthest point of `live` lies outside `final`, and where. */
function outside(live: number[][], final: number[][]) {
    let distance = 0;
    let at = live[0] ?? [ 0, 0 ];
    for (const point of live) {
        if (winding(point[0], point[1], final)) continue;
        const d = distanceToPolygon(point[0], point[1], final);
        if (d > distance) {
            distance = d;
            at = point;
        }
    }
    return { distance, at };
}

function nearest(points: { point: number[] }[], [ x, y ]: number[]) {
    let best = 0;
    for (const [ index, { point } ] of points.entries()) {
        if (Math.hypot(point[0] - x, point[1] - y) < Math.hypot(points[best].point[0] - x, points[best].point[1] - y)) best = index;
    }
    return best;
}

/** The winding number of `polygon` around `(x, y)`, which the nonzero rule fills when it is not 0. */
function winding(x: number, y: number, polygon: number[][]) {
    let count = 0;
    for (const [ index, [ ax, ay ] ] of polygon.entries()) {
        const [ bx, by ] = polygon[(index + 1) % polygon.length];
        const cross = (bx - ax) * (y - ay) - (x - ax) * (by - ay);
        if (ay <= y && by > y && cross > 0) count++;
        else if (ay > y && by <= y && cross < 0) count--;
    }
    return count;
}

function distanceToPolygon(x: number, y: number, polygon: number[][]) {
    let best = Infinity;
    for (const [ index, [ ax, ay ] ] of polygon.entries()) {
        const [ bx, by ] = polygon[(index + 1) % polygon.length];
        const dx = bx - ax;
        const dy = by - ay;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
        best = Math.min(best, Math.hypot(ax + t * dx - x, ay + t * dy - y));
    }
    return best;
}

/**
 * Writes an 800 px PNG centered on `center`: the finished outline in grey, a live outline in
 * translucent red, the raw samples green, the stroke points blue and the outline's points black.
 */
function render(name: string, center: number[], final: number[][], live: number[][] | undefined, raw: number[][], strokePoints: number[][]) {
    const size = 800;
    const image = Buffer.alloc(size * size * 3, 255);
    const toPixel = ([ x, y ]: number[]) => [ (x - center[0]) * input.scale + size / 2, (y - center[1]) * input.scale + size / 2 ];
    fill(image, size, final.map(toPixel), [ 170, 170, 170 ], 1);
    if (live) fill(image, size, live.map(toPixel), [ 230, 40, 40 ], 0.45);
    for (const point of final) dot(image, size, toPixel(point), [ 0, 0, 0 ]);
    for (const point of raw) dot(image, size, toPixel(point), [ 0, 160, 0 ]);
    for (const point of strokePoints) dot(image, size, toPixel(point), [ 0, 0, 255 ]);
    writeFileSync(join(input.out, name), png(image, size));
}

function fill(image: Buffer, size: number, polygon: number[][], rgb: number[], alpha: number) {
    for (let y = 0; y < size; y++) {
        const crossings: { x: number, direction: number }[] = [];
        for (const [ index, [ ax, ay ] ] of polygon.entries()) {
            const [ bx, by ] = polygon[(index + 1) % polygon.length];
            if ((ay > y) !== (by > y)) crossings.push({ x: ax + (bx - ax) * (y - ay) / (by - ay), direction: by > ay ? 1 : -1 });
        }
        crossings.sort((a, b) => a.x - b.x);
        let count = 0;
        for (let k = 0; k < crossings.length - 1; k++) {
            count += crossings[k].direction;
            if (!count) continue;
            for (let x = Math.max(0, Math.ceil(crossings[k].x)); x < Math.min(size, crossings[k + 1].x); x++) {
                const offset = (y * size + x) * 3;
                for (let channel = 0; channel < 3; channel++) {
                    image[offset + channel] = Math.round(image[offset + channel] * (1 - alpha) + rgb[channel] * alpha);
                }
            }
        }
    }
}

function dot(image: Buffer, size: number, [ x, y ]: number[], rgb: number[]) {
    for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
            const px = Math.round(x) + dx;
            const py = Math.round(y) + dy;
            if (px < 0 || py < 0 || px >= size || py >= size) continue;
            const offset = (py * size + px) * 3;
            image[offset] = rgb[0];
            image[offset + 1] = rgb[1];
            image[offset + 2] = rgb[2];
        }
    }
}

function png(rgb: Buffer, size: number) {
    const rows = Buffer.alloc((size * 3 + 1) * size);
    for (let y = 0; y < size; y++) rgb.copy(rows, y * (size * 3 + 1) + 1, y * size * 3, (y + 1) * size * 3);
    const chunk = (type: string, data: Buffer) => {
        const length = Buffer.alloc(4);
        length.writeUInt32BE(data.length);
        const body = Buffer.concat([ Buffer.from(type), data ]);
        const crc = Buffer.alloc(4);
        crc.writeUInt32BE(crc32(body) >>> 0);
        return Buffer.concat([ length, body, crc ]);
    };
    const header = Buffer.alloc(13);
    header.writeUInt32BE(size, 0);
    header.writeUInt32BE(size, 4);
    header[8] = 8;
    header[9] = 2;
    return Buffer.concat([
        Buffer.from([ 137, 80, 78, 71, 13, 10, 26, 10 ]), chunk("IHDR", header), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))
    ]);
}

function crc32(buffer: Buffer) {
    let crc = ~0;
    for (const byte of buffer) {
        crc ^= byte;
        for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (0xEDB88320 & -(crc & 1));
    }
    return ~crc;
}
