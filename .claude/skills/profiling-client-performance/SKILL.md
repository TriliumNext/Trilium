---
name: profiling-client-performance
description: Use when diagnosing a hard client-side performance problem in Trilium — a stutter while typing, janky dragging, a slow widget, a periodic freeze, "why does this only lag on my real database?". Covers reading a recorded Chrome DevTools trace to find which subsystem is burning the main thread, then the in-app `debug_perf` profiler to measure what a specific operation costs. Also covers measuring a gesture (pan, pinch, drag) on a device with no devtools, such as an iPad, by logging frame intervals and section times to the server log, including GPU work that WebKit defers. Includes analyze-trace.mjs and gesture_perf.ts; don't write a new trace parser or a throwaway timing harness.
---

# Profiling the Trilium client

Three tools. The first two are used in order: skipping the first wastes the second on the wrong subsystem. The third is for a device with no devtools.

| | reads | answers | needs |
|---|---|---|---|
| `analyze-trace.mjs` | a recorded `.json`/`.json.gz` trace | *which subsystem is burning the main thread* | nothing — works on production builds and traces someone else recorded |
| `debug_perf` | a live session | *what does this specific operation cost, and how often* | source changes + a dev build |
| `gesture_perf.ts` | the server log | *what does a gesture cost per frame on an iPad or a phone, and is it script or GPU* | source changes + the dev server |

## 1. Find the subsystem: analyze a trace

Ask for a DevTools Performance recording (Performance panel → record → download). Then:

```bash
# A 90MB trace needs the bigger heap; the default one dies parsing it.
node --max-old-space-size=8192 .claude/skills/profiling-client-performance/analyze-trace.mjs <trace> summary
node ... analyze-trace.mjs <trace> spikes      # self time inside the long tasks only — usually the answer
node ... analyze-trace.mjs <trace> profile 25  # top self/total time across the whole trace
node ... analyze-trace.mjs <trace> timeline    # ASCII busy-per-bucket, for spotting a beat
```

`spikes` is the one to reach for: a stutter *is* the long tasks, and aggregating self time inside
them with a stack attached names the culprit directly. `summary` prints each long task with the gap
from the previous one — a steady gap means a timer or a debounce, an erratic one means the user is
driving it.

Two trace-format traps the script already handles, and which will silently mislead a hand-rolled
parser:

- **Profiles are numbered per process.** Every process starts its `Profile`/`ProfileChunk` ids at
  the same value, so keying on `id` alone merges the browser process's profile into the renderer's
  and attributes main-process frames to page code.
- **The GPU process's vsync thread is busy for the whole trace by design.** Picking "the busiest
  thread" hands you 11.5s of nothing. The renderer main thread is `CrRendererMain`.

Chunk names in a production trace are hashed (`board-B_DI2aI3.js`). Resolve them by extracting from
the installed app rather than guessing:

```bash
npx --yes @electron/asar list "<install>/resources/app.asar" | grep <chunk>
# then extract via the node API with path.join("public","src",<chunk>) — the CLI mangles the separators
```

## 2. Measure the cost: `debug_perf`

`apps/client/src/services/debug_perf.ts`. **Nothing calls into it by default** — that is deliberate.
Add call sites for as long as the investigation takes, then take them back out.

```ts
import { perfCount, perfSpan } from "../services/debug_perf";

perfCount("board.card.render");                    // how often
const end = perfSpan("board.getBoardData");        // how long; end() also returns the ms
try { ... } finally { end(); }
```

Adding the first call site is what pulls the module into the bundle, which is also what puts
`triliumPerf` on `window`. There is nothing else to arm. Then, in the devtools console:

```js
triliumPerf.enable()    // also starts reporting stalls
// ...reproduce the problem...
triliumPerf.report()    // console.table of calls / total / avg / max
```

**Count before you time.** A counter is one line and often reframes the problem outright: "4858 card
renders" divided by 949 cards is *six full redraws*, not the one-per-pointer-move that had been
assumed, which changes what is worth fixing.

### Reproducing against a real database

Most of these only appear at real data volumes. Point a dev build at a **copy** of the user's data:

```powershell
$env:TRILIUM_DATA_DIR = "C:\path\to\a\copy-of-trilium-data"
pnpm desktop:start
```

## 3. Measure on a device with no devtools: `gesture_perf.ts`

An iPad, a phone or the mobile app has no console to read `triliumPerf.report()` from, and a trace
cannot be recorded there. `gesture_perf.ts` (in this skill's folder) sends its figures to the
**server log** instead, so the user makes the gesture on the device and the numbers are read from
`apps/server/data/log/trilium-<date>.log` (the device must load the client from `pnpm server:start`).

1. Copy `gesture_perf.ts` next to the code under investigation and fix its import of `ws`.
2. Export `logInfo` from `apps/client/src/services/ws.ts` for the time of the investigation; it
   sends a `log-info` WebSocket message that the server writes as `JS Info: …`.
3. Wrap each step of the gesture: `gesturePerf.time("pan", "pan.selfCopy", () => { … })`. Call
   `gesturePerf.setContext(…)` with the canvas size, the zoom and any counter worth a column.
4. Ask for a few gestures with half a second of rest between them: 400 ms without a timed section
   ends a gesture and writes one entry. `grep -A12 "\[gesture-perf\]"` on the log reads them.

An entry holds the time between animation frames during the gesture (mean, median, 90th percentile,
maximum, and a count per range), the script time per frame, and each section's count, mean, maximum
and total.

**Read the frame intervals before the sections.** At 120 Hz a frame is 8.3 ms; a median of 16 ms with
a script time near 0 means the frames are lost after the script: in the GPU process or the
compositor. That is what a canvas that changes whole on every frame looks like.

**Safari's timer has a resolution of 1 ms**, so a section reads `0.00` or `1.00`. Trust the totals over
many frames, not one value.

**WebKit defers canvas drawing**, so a section around `drawImage()` reads 0 ms whatever the copy
costs. Set `gesturePerf.readback = true` and `gesturePerf.flushTarget` to the canvas's context: every
second gesture then reads one pixel back after each section, which waits for the queued work and puts
its cost into the section. Compare the two gestures of a pair: low without the read and high with it
is GPU work; high both times is script. The read itself costs 1 to 2 ms, which a cheap section in the
same gesture shows. This is how drawing a 1604×1812 canvas onto itself was found to take 15 to 19 ms a
frame behind a script time of under 1 ms.

**Compare variants in one session.** `gesturePerf.variant(2)` alternates every two gestures, so the
old and the new code path run minutes apart on the same device and document. Put the variant in the
context string, and check the log shows both ran before believing a verdict from the screen.

Delete the copy, its call sites and the `logInfo` export when done.

## Interpreting what comes back

**A STALL line is not the cost of an operation.** It is the gap between animation frames, so on a
saturated main thread it spans *every* operation that fell inside one contiguous busy period. Two
runs are then not comparable — a "regression" from 434ms to 1196ms was two redraws landing in one
stall rather than anything getting slower. For "what did this cost", use a span; only its returned
duration is per-operation.

**Check for saturation first.** `summary` prints it. Above ~60% busy, stall durations stop meaning
much and the timeline stops having gaps to read.

**Long Tasks are Chromium-only.** Firefox has no `longtask` entry type, and
`observe({ entryTypes })` drops an unrecognized one with a console warning instead of throwing — so
a naive observer reports nothing at all, which reads as "no stalls happened". `debug_perf` checks
`supportedEntryTypes` and falls back to an animation-frame watchdog, and says which it is using.

**To separate JavaScript from layout and paint**, close a span in a `useLayoutEffect`: it runs after
Preact has mutated the DOM but before the browser paints. Compare its total against the stall total.
Most of the stall inside the span means JS; most of it outside means layout/paint, and no amount of
memoization will help.

**Dev-build numbers are inflated but proportionate** — roughly 1.5× against a production Electron
build in practice. Ratios and rankings transfer; absolute figures don't. Firefox's frame-gap
watchdog is coarser than Chromium's Long Tasks, so prefer the desktop app for final numbers.

## Method

**Measure before predicting, and say which you are doing.** Predictions from reading code have a
poor record here: "keying the fragment will speed up dragging" (no measurable change), "splitting
the context alone will change nothing" (halved the average stall), "the dragover DOM measuring is
the hot path" (12ms out of 5655ms). Every change that actually moved a number came from a
measurement first. When you must guess, state it as a hypothesis and name the number that would
confirm it.

**A null result is a result.** Land it if it's a correctness fix, say plainly that it bought
nothing, and put that in the commit message.

## Patterns that keep showing up

- **A context change re-renders every consumer, `memo` included.** A component reading a context
  that changes often cannot be memoized out of the render path at all. Split volatile state into its
  own context first; `memo()` is inert until then.
- **`Intl.*` constructors are ~30× the cost of using the formatter.** Anything constructing one per
  row per render is the leaf cost. `apps/client/src/utils/formatters.ts` memoizes on locale + option
  set; `formatters.bench.ts` guards it.
- **Change-detection predicates that are broader than they look.** `LoadResults.getNoteIds()` returns
  every note in the change set whatever changed about it, so a check meaning "did the title change?"
  also fires on every content autosave.
- **Keys belong on the element the `.map()` returns.** A key on a child inside a returned fragment
  identifies nothing, and the list reconciles positionally.

## When done

Take the call sites out — `grep -rn "perfSpan\|perfCount\|perfLog\|perfTime" apps/client/src` should
return only `debug_perf.ts` itself. Leaving them behind gathers measurements nobody reads. The module
stays; it is the tool, not the measurement.
