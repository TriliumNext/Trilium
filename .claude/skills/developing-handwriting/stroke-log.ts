// Sends the input of each stroke drawn to the server log, for stroke-replay.mjs.
// Copy it next to `ink_live_stroke.ts` for the time of an investigation, wire the three call sites
// that SKILL.md lists ("Diagnosing the shape of a stroke"), and delete both when done.

import type { LiveStrokeHost } from "./ink_live_stroke";
import type { Stroke } from "./ink_document";

type Sample = [ x: number, y: number, pressure: number, time: number ];

/**
 * Records one stroke: the pointer-down sample, then each move with its coalesced samples, the
 * predicted samples and those `trimPrediction()` kept, all in world units. `flush()` writes it as
 * one `JS Info: [stroke-log] {…}` line.
 */
export class StrokeLog {

    private readonly t0 = performance.now();
    private readonly down: Sample;
    private readonly moves: [ Sample[], number[], number[] ][] = [];

    constructor(
        e: PointerEvent,
        private readonly stroke: Pick<Stroke, "tool" | "size" | "sensitivity" | "simulatePressure">,
        private readonly host: Pick<LiveStrokeHost, "toWorld" | "getZoom">
    ) {
        this.down = this.sample(e);
    }

    /** Records a move: its coalesced events, and the predicted `x, y, pressure` triples before and after trimming. */
    move(events: PointerEvent[], predicted: number[], kept: number[]) {
        this.moves.push([ events.map((event) => this.sample(event)), predicted.map(round), kept.map(round) ]);
    }

    flush() {
        if (typeof window.logInfo !== "function") return;
        const { tool, size, sensitivity, simulatePressure } = this.stroke;
        window.logInfo(`[stroke-log] ${JSON.stringify({
            pointerType: this.pointerType, zoom: round(this.host.getZoom()), dpr: window.devicePixelRatio,
            tool, size, sensitivity, simulatePressure, userAgent: navigator.userAgent,
            down: this.down, moves: this.moves
        })}`);
    }

    private pointerType = "";

    private sample(event: PointerEvent): Sample {
        this.pointerType ||= event.pointerType;
        const { x, y } = this.host.toWorld(event.clientX, event.clientY);
        return [ round(x), round(y), round(event.pressure), Math.round(event.timeStamp - this.t0) ];
    }
}

function round(value: number) {
    return Math.round(value * 1000) / 1000;
}
