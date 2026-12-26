import { describe, expect, it } from "vitest";

import { getReminderClass } from "./classes.js";
import type { LabelReader } from "./event_dates.js";
import { findSeriesIdentity, planSeriesLabel, readSeriesForm } from "./series_identity.js";

const DUE = getReminderClass("due");
const DAILY = "RRULE:FREQ=DAILY";

describe("readSeriesForm", () => {
    it("writes the start and the rule of a series as the key hashes them", () => {
        expect(readSeriesForm(task("2026-12-25", DAILY), DUE)).toBe("2026-12-25 RRULE:FREQ=DAILY");
        expect(readSeriesForm(task("2026-12-25", " rrule:freq=weekly;byday=mo;count=2 "), DUE))
            .toBe("2026-12-25 RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=2");
        // The two ways to write a time give one text.
        for (const time of [ "9:00", "09:00" ]) {
            expect(readSeriesForm(task("2026-12-25", DAILY, time), DUE), time)
                .toBe("2026-12-25T09:00 RRULE:FREQ=DAILY");
        }
    });

    it("gives nothing without a rule, and for a date, a time or a rule at fault", () => {
        for (const read of [
            task("2026-12-25", ""), task("", DAILY), task("2026-02-30", DAILY),
            task("2026-12-25", DAILY, "25:00"), task("2026-12-25", "RRULE:FREQ=HOURLY"),
            task("2026-12-25", "every day")
        ]) {
            expect(readSeriesForm(read, DUE)).toBeNull();
        }
    });
});

describe("the label of a series that moved", () => {
    it("keeps the start and the rule that the series had before its first move", () => {
        const first = task("2026-12-25", `${DAILY};COUNT=3`, "9:00");
        const second = task("2026-12-26", `${DAILY};COUNT=2`, "9:00");
        const third = task("2026-12-27", `${DAILY};COUNT=1`, "09:00");
        const identity = { start: "2026-12-25T09:00", rule: `${DAILY};COUNT=3` };

        const once = planSeriesLabel(first, second, [], DUE) ?? "";
        expect(once).toBe("2026-12-25T09:00 RRULE:FREQ=DAILY;COUNT=3"
            + " 2026-12-26T09:00 RRULE:FREQ=DAILY;COUNT=2");
        expect(findSeriesIdentity([ once ], readSeriesForm(second, DUE))).toEqual(identity);

        const twice = planSeriesLabel(second, third, [ once ], DUE) ?? "";
        expect(twice).toBe("2026-12-25T09:00 RRULE:FREQ=DAILY;COUNT=3"
            + " 2026-12-27T09:00 RRULE:FREQ=DAILY;COUNT=1");
        expect(findSeriesIdentity([ twice ], readSeriesForm(third, DUE))).toEqual(identity);
        // The label of the first move says nothing about the dates of the second.
        expect(findSeriesIdentity([ once ], readSeriesForm(third, DUE))).toBeNull();
    });

    it("starts a new series after an edit by hand, and none where the dates do not read", () => {
        const label = planSeriesLabel(
            task("2026-12-25", DAILY), task("2026-12-26", DAILY), [], DUE) ?? "";
        const edited = task("2026-12-30", DAILY);
        expect(findSeriesIdentity([ label ], readSeriesForm(edited, DUE))).toBeNull();
        expect(findSeriesIdentity([ label ],
            readSeriesForm(task("2026-12-26", `${DAILY};INTERVAL=2`), DUE))).toBeNull();
        expect(planSeriesLabel(edited, task("2026-12-31", DAILY), [ label ], DUE))
            .toBe("2026-12-30 RRULE:FREQ=DAILY 2026-12-31 RRULE:FREQ=DAILY");

        expect(planSeriesLabel(task("2026-12-25", ""), edited, [], DUE)).toBeNull();
        expect(planSeriesLabel(edited, task("2026-13-01", DAILY), [], DUE)).toBeNull();
    });

    it("takes the value of two that names the dates, and none that does not read", () => {
        const form = "2026-12-26 RRULE:FREQ=DAILY";
        const good = `2026-12-25 RRULE:FREQ=DAILY ${form}`;
        const identity = { start: "2026-12-25", rule: DAILY };
        expect(findSeriesIdentity(
            [ "2026-12-20 RRULE:FREQ=DAILY 2026-12-21 RRULE:FREQ=DAILY", good ], form))
            .toEqual(identity);
        // The first one that names the dates counts, in the order of the walk.
        expect(findSeriesIdentity([ good, `2026-12-24 RRULE:FREQ=DAILY ${form}` ], form))
            .toEqual(identity);
        expect(findSeriesIdentity([ good ], null)).toBeNull();

        for (const value of [ "", form, `x ${good}`, `${good} x`, ` ${good}`,
            `2026-02-30 RRULE:FREQ=DAILY ${form}`, `2026-12-25T9:00 RRULE:FREQ=DAILY ${form}`,
            `2026-12-25 RRULE:FREQ=HOURLY ${form}`, `2026-12-25 rrule:freq=daily ${form}`,
            `2026-12-25  RRULE:FREQ=DAILY ${form}` ]) {
            expect(findSeriesIdentity([ value ], form), value).toBeNull();
        }
    });
});

/** Reads the labels of a task. */
function task(dueDate: string, taskRecurrence: string, dueTime = ""): LabelReader {
    const labels = new Map(Object.entries({ dueDate, taskRecurrence, dueTime }));
    return (name) => labels.get(name) || null;
}
