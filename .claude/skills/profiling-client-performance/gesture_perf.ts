// A template, not a module of the app. Copy it next to the code under investigation for the time of
// the investigation (see SKILL.md, "Measure on a device with no devtools"), then delete the copy.
import { logInfo } from "../../../services/ws";

/** How long without a timed section ends a gesture, in ms. */
const IDLE = 400;

interface Stat { total: number, max: number, count: number }

/**
 * Times sections of the code that a gesture runs (a pan, a pinch, a drag) and, once the gesture
 * ends, sends one entry to the server log: the time between animation frames during the gesture,
 * the script time of each frame and the mean, maximum and total of each section.
 *
 * With `readback`, every second gesture reads one pixel of `flushTarget` back after each section.
 * WebKit queues canvas drawing for its GPU process, so a timer around `drawImage()` reads 0 ms
 * whatever the copy costs; the read waits for the queued work, which puts its cost into the section.
 */
class GesturePerf {
    /** Whether gestures alternate between plain timing and timing with a pixel read back. */
    readback = false;
    /** The canvas to read back from. */
    flushTarget: CanvasRenderingContext2D | undefined;

    private sections = new Map<string, Stat>();
    private intervals: number[] = [];
    private frameScripts: number[] = [];
    private gesture = 0;
    private active = false;
    private lastFrame = 0;
    private frameScript = 0;
    private idleTimer: ReturnType<typeof setTimeout> | undefined;
    private kinds = new Set<string>();
    private context = "";

    /** Whether this gesture reads a pixel back after each section. */
    get flushing() {
        return this.readback && this.gesture % 2 === 1;
    }

    /** A variant to compare within one session: `variant(2)` is 0 for two gestures, then 1 for two. */
    variant(count: number) {
        return (this.gesture >> 1) % count;
    }

    /** Text added to the entry of the gesture: the size of the canvas, the zoom, counters. */
    setContext(context: string) {
        this.context = context;
    }

    /** Runs `fn` as the section `name` of a gesture of `kind`, such as `"pan"`. */
    time<T>(kind: string, name: string, fn: () => T): T {
        this.touch(kind);
        const start = performance.now();
        const result = fn();
        if (this.flushing) this.flushTarget?.getImageData(0, 0, 1, 1);
        const elapsed = performance.now() - start;
        this.frameScript += elapsed;
        const stat = this.sections.get(name) ?? { total: 0, max: 0, count: 0 };
        stat.total += elapsed;
        stat.max = Math.max(stat.max, elapsed);
        stat.count++;
        this.sections.set(name, stat);
        return result;
    }

    private touch(kind: string) {
        this.kinds.add(kind);
        clearTimeout(this.idleTimer);
        this.idleTimer = setTimeout(() => this.end(), IDLE);
        if (this.active) return;
        this.active = true;
        this.lastFrame = 0;
        const tick = (now: number) => {
            if (!this.active) return;
            if (this.lastFrame) {
                this.intervals.push(now - this.lastFrame);
                this.frameScripts.push(this.frameScript);
            }
            this.frameScript = 0;
            this.lastFrame = now;
            requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
    }

    private end() {
        this.active = false;
        const lines = [
            `[gesture-perf] gesture #${this.gesture} ${[ ...this.kinds ].join("+")}`
                + ` readback=${this.flushing ? "on" : "off"} ${this.context}`,
            `  frames=${this.intervals.length} interval ${summarize(this.intervals)}`,
            `  interval buckets ${buckets(this.intervals)}`,
            `  script/frame ${summarize(this.frameScripts)}`
        ];
        for (const [ name, stat ] of [ ...this.sections ].sort((a, b) => b[1].total - a[1].total)) {
            lines.push(`  ${name.padEnd(14)} n=${stat.count} avg=${(stat.total / stat.count).toFixed(2)}`
                + ` max=${stat.max.toFixed(2)} total=${stat.total.toFixed(1)} ms`);
        }
        logInfo(lines.join("\n"));
        this.sections.clear();
        this.intervals = [];
        this.frameScripts = [];
        this.kinds.clear();
        this.gesture++;
    }
}

export const gesturePerf = new GesturePerf();

function summarize(values: number[]) {
    if (!values.length) return "-";
    const sorted = [ ...values ].sort((a, b) => a - b);
    const pick = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))].toFixed(1);
    const avg = values.reduce((sum, v) => sum + v, 0) / values.length;
    return `avg=${avg.toFixed(1)} p50=${pick(0.5)} p90=${pick(0.9)} max=${pick(1)} ms`;
}

/** Counts the frame intervals per range: at 120 Hz a frame is 8.3 ms, at 60 Hz 16.7 ms. */
function buckets(intervals: number[]) {
    const counts = { "<=10": 0, "10-20": 0, "20-40": 0, ">40": 0 };
    for (const value of intervals) {
        if (value <= 10) counts["<=10"]++;
        else if (value <= 20) counts["10-20"]++;
        else if (value <= 40) counts["20-40"]++;
        else counts[">40"]++;
    }
    return Object.entries(counts).map(([ k, v ]) => `${k}:${v}`).join(" ");
}
