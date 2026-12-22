import { afterEach, describe, expect, it, vi } from "vitest";

import { NoteMapNodeObject } from "./data";
import { createFade, createGesturePause, getFadedAlpha, getHoveredNeighbourhood } from "./interaction";

describe("getHoveredNeighbourhood", () => {
    const node = (id: string) => ({ id, name: id, type: "text", color: null, icon: "bx bx-file" });
    const [ hovered, pointedAt, pointingAt, elsewhere ] = [ node("hovered"), node("pointedAt"), node("pointingAt"), node("elsewhere") ];
    const link = (source: NoteMapNodeObject | string, target: NoteMapNodeObject | string) => ({ id: `${source}-${target}`, source, target, name: "relates" });

    it("gathers what the hovered note is related to, whichever way each relation runs", () => {
        const own = [ link(hovered, pointedAt), link(pointingAt, hovered) ];
        const { neighbours, highlightLinks } = getHoveredNeighbourhood(hovered, [
            ...own,
            link(pointedAt, elsewhere),
            // A relation whose ends the graph has yet to look up, which it is drawn without.
            link("hovered", "elsewhere")
        ]);

        expect([ ...neighbours ]).toEqual([ pointedAt, pointingAt ]);
        expect([ ...highlightLinks ]).toEqual(own);
    });

    it("has nothing to gather for a note nothing is related to", () => {
        const { neighbours, highlightLinks } = getHoveredNeighbourhood(elsewhere, [ link(hovered, pointedAt) ]);

        expect(neighbours.size).toBe(0);
        expect(highlightLinks.size).toBe(0);
    });
});

describe("getFadedAlpha", () => {
    it("draws whole what a hover leaves alone, and steps back what it does not", () => {
        // Nothing hovered at all, and the notes a hover is about: both drawn whole.
        expect(getFadedAlpha(0)).toBe(1);
        expect(getFadedAlpha(1)).toBe(1);

        // The rest of the map, and the way there.
        expect(getFadedAlpha(-1)).toBeCloseTo(0.15);
        expect(getFadedAlpha(-0.5)).toBeCloseTo(0.575);
    });
});

describe("createFade", () => {
    afterEach(() => vi.restoreAllMocks());

    /** The clock the fade is run against, which is the one the animation frames are drawn on. */
    const atTime = (ms: number) => vi.spyOn(performance, "now").mockReturnValue(ms);

    it("takes a value to where a change puts it over the fade, and clamps it there", () => {
        atTime(0);
        let hovered = false;
        const fade = createFade([ "hovered", "other" ], (element) => (hovered && element !== "hovered" ? -1 : 0));

        // Nothing has been changed yet, so there is nothing on its way anywhere.
        expect(fade.get("other")).toBe(0);

        // Where everything stands is taken down before the change is made, that being what the fade
        // about to start reads from.
        fade.restart();
        hovered = true;
        expect(fade.get("other")).toBe(0);

        // Half of the fade's 160ms.
        atTime(80);
        expect(fade.get("other")).toBeCloseTo(-0.5);
        // What the hover is about does not move at all.
        expect(fade.get("hovered")).toBe(0);

        atTime(10_000);
        expect(fade.get("other")).toBe(-1);
    });

    it("starts a fade from wherever the last one had got to", () => {
        atTime(0);
        let hovered = false;
        const fade = createFade([ "other" ], () => (hovered ? -1 : 0));
        fade.restart();
        hovered = true;

        // The pointer leaves the note halfway through the fade its arrival started.
        atTime(80);
        fade.restart();
        hovered = false;

        // Which is where the way back begins, rather than from the map as it stands with nothing
        // hovered — half of the way back from half faded is a quarter.
        atTime(160);
        expect(fade.get("other")).toBeCloseTo(-0.25);
    });

    it("reads no clock once a fade has ended, until the next one starts", () => {
        const clock = atTime(0);
        let hovered = false;
        const fade = createFade([ "other" ], () => (hovered ? -1 : 0));
        fade.restart();
        hovered = true;

        atTime(10_000);
        expect(fade.get("other")).toBe(-1);
        clock.mockClear();
        expect(fade.get("other")).toBe(-1);
        expect(clock).not.toHaveBeenCalled();

        // A new fade starts from where the last one ended.
        fade.restart();
        hovered = false;
        atTime(10_080);
        expect(fade.get("other")).toBeCloseTo(-0.5);
    });
});

describe("createGesturePause", () => {
    afterEach(() => vi.useRealTimers());

    it("pauses once for a gesture and resumes a while after it has ended", () => {
        vi.useFakeTimers();
        const pause = vi.fn();
        const resume = vi.fn();
        const gesture = createGesturePause({ pause, resume });

        // The end of a gesture that never moved the view, as a click is, resumes nothing.
        gesture.ended();
        vi.advanceTimersByTime(1000);
        expect(resume).not.toHaveBeenCalled();

        gesture.moved();
        gesture.moved();
        expect(pause).toHaveBeenCalledTimes(1);

        // An animated zoom ends and starts again on every frame, which keeps it paused.
        gesture.ended();
        vi.advanceTimersByTime(100);
        gesture.moved();
        vi.advanceTimersByTime(1000);
        expect(resume).not.toHaveBeenCalled();
        expect(pause).toHaveBeenCalledTimes(1);

        gesture.ended();
        vi.advanceTimersByTime(149);
        expect(resume).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1);
        expect(resume).toHaveBeenCalledTimes(1);

        // Stopped before the delay has run out, it does not resume.
        gesture.moved();
        gesture.ended();
        gesture.stop();
        vi.advanceTimersByTime(1000);
        expect(resume).toHaveBeenCalledTimes(1);
    });
});
