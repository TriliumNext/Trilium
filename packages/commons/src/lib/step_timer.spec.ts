import { afterEach, describe, expect, it, vi } from "vitest";

import { StepTimer } from "./step_timer.js";

describe("StepTimer", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("sums consecutive steps into one line and records each as a measure", () => {
        const clock = [ 10, 130.4, 147, 2900.6 ];
        vi.spyOn(performance, "now").mockImplementation(() => clock.shift() ?? 0);
        const measure = vi.spyOn(performance, "measure").mockImplementation(() => undefined as never);

        const timer = new StepTimer("Database creation", "schema");
        timer.step("hidden subtree");
        timer.step("demo import");

        expect(timer.finish()).toBe("2891 ms (schema 120 ms, hidden subtree 17 ms, demo import 2754 ms)");
        expect(measure.mock.calls).toEqual([
            [ "Database creation: schema", { start: 10, end: 130.4 } ],
            [ "Database creation: hidden subtree", { start: 130.4, end: 147 } ],
            [ "Database creation: demo import", { start: 147, end: 2900.6 } ]
        ]);
    });

    it("starts its first step at the time given, such as the time origin", () => {
        vi.spyOn(performance, "now").mockReturnValue(812);
        vi.spyOn(performance, "measure").mockImplementation(() => undefined as never);

        expect(new StepTimer("Client startup", "page load", 0).finish()).toBe("812 ms (page load 812 ms)");
    });

    it("still reports where performance.measure() is missing", () => {
        vi.spyOn(performance, "now").mockReturnValueOnce(0).mockReturnValueOnce(5);
        vi.spyOn(performance, "measure").mockImplementation(() => {
            throw new TypeError("not supported");
        });

        expect(new StepTimer("Worker startup", "modules").finish()).toBe("5 ms (modules 5 ms)");
    });
});
