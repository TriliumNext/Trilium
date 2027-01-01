import { describe, expect, it } from "vitest";

import { getReminderClass } from "./classes.js";
import { EVENT_DATE_FIXTURES } from "./event_date_fixtures.js";
import {
    checkEventDates,
    type EventDates,
    getAnchorDistance,
    type LabelReader,
    listEventDateWriteNames,
    moveEventDates,
    normalizeEventDates,
    planEventDateWrites,
    readEventLabels
} from "./event_dates.js";
import { parseLocalDateTime } from "./local_time.js";

describe("readEventLabels", () => {
    it("reads each label under its #calendar: name, and the stock one where that is empty", () => {
        expect(readEventLabels(reader({
            "calendar:startDate": "due",
            due: "2026-12-20",
            startDate: "2026-12-16",
            "calendar:endDate": "until",
            until: "",
            endDate: "2026-12-21",
            "calendar:recurrence": "repeats",
            repeats: "RRULE:FREQ=WEEKLY",
            startTime: ""
        }))).toEqual({
            startDate: "2026-12-20",
            endDate: "2026-12-21",
            startTime: null,
            endTime: null,
            recurrence: "RRULE:FREQ=WEEKLY"
        });
    });

    it("gives the start and the end of each fixture by the rules of the calendar", () => {
        for (const fixture of EVENT_DATE_FIXTURES) {
            const labels = readEventLabels(reader(fixture.labels));
            expect(normalizeEventDates(dates(labels)), fixture.name).toEqual({
                start: fixture.start,
                end: fixture.end,
                isAllDay: !fixture.start.includes("T")
            });
        }
    });
});

describe("the labels of a due date", () => {
    const due = getReminderClass("due");
    const labels = {
        dueDate: "2026-12-25", dueTime: "17:00", taskRecurrence: "RRULE:FREQ=MONTHLY",
        startDate: "2026-12-16", endDate: "2026-12-17", recurrence: "RRULE:FREQ=DAILY",
        "calendar:startDate": "deadline", deadline: "2027-01-01", "calendar:dueDate": "deadline"
    };

    it("are read under their own names, without an end and without a name of the calendar", () => {
        expect(readEventLabels(reader(labels), due)).toEqual({
            startDate: "2026-12-25", endDate: null, startTime: "17:00", endTime: null,
            recurrence: "RRULE:FREQ=MONTHLY"
        });
    });

    it("are written and cleared under their own names, and no end is written", () => {
        expect(planEventDateWrites(readers(labels), {
            startDate: "2026-12-31", startTime: null, endDate: "2027-01-01", endTime: "10:00"
        }, { reminderClass: due })).toEqual([
            { name: "dueDate", value: "2026-12-31" }, { name: "dueTime", value: null }
        ]);
        expect(planEventDateWrites(readers({}, labels), { startTime: null },
            { reminderClass: due })).toEqual([ { name: "dueTime", value: "" } ]);
        expect(planEventDateWrites(readers(labels), {
            startDate: "2026-12-25", startTime: "18:00", endTime: null
        }, { reminderClass: due, skipsUnchanged: true }))
            .toEqual([ { name: "dueTime", value: "18:00" } ]);
        expect(listEventDateWriteNames(reader(labels), due)).toEqual([ "dueDate", "dueTime" ]);
    });
});

describe("normalizeEventDates", () => {
    it("draws nothing for a start of no valid shape, and no end for an end of none", () => {
        expect(normalizeEventDates(dates({ startDate: "tomorrow" }))).toBeNull();
        expect(normalizeEventDates(dates({ startDate: "2026-12-16", startTime: "noon" })))
            .toBeNull();
        expect(normalizeEventDates(dates({ startDate: "2026-12-16", endDate: "soon" }))).toEqual(
            { start: "2026-12-16", end: "2026-12-17", isAllDay: true });
        expect(normalizeEventDates(dates({
            startDate: "2026-12-16", startTime: "09:00", endDate: "2026-12-17", endTime: "late"
        }))).toEqual({ start: "2026-12-16T09:00", end: null, isAllDay: false });
    });

    it("lets a day past the end of its month run into the next, as the calendar's dates do", () => {
        expect(normalizeEventDates(dates({ startDate: "2026-02-30" }))).toEqual(
            { start: "2026-03-02", end: "2026-03-03", isAllDay: true });
    });
});

describe("checkEventDates", () => {
    it("gives the times of valid dates, a timed event's bare end date ending with its day", () => {
        const times = (value: Partial<EventDates>) => checkEventDates(dates(value));
        expect(times({ startDate: "2026-12-16" })).toEqual({
            times: { start: minutes("2026-12-16"), end: minutes("2026-12-17"), isAllDay: true }
        });
        expect(times({ startDate: "2026-12-16", startTime: "13:30", endDate: "2026-12-16" }))
            .toEqual({ times: {
                start: minutes("2026-12-16T13:30"), end: minutes("2026-12-17"), isAllDay: false
            } });
        const nine = minutes("2026-12-16T09:00");
        expect(times({ startDate: "2026-12-16", startTime: "09:00", endTime: "09:00" }))
            .toEqual({ times: { start: nine, end: nine, isAllDay: false } });
        expect(times({ startDate: "2026-12-16", startTime: "9:00" })).toEqual({
            times: { start: minutes("2026-12-16T09:00"), end: null, isAllDay: false }
        });
    });

    it("refuses a date that does not exist, a time of another form, an end before it", () => {
        const fault = (value: Partial<EventDates>) => {
            const result = checkEventDates(dates(value));
            return "fault" in result ? result.fault : null;
        };
        expect(fault({ startDate: "2026-02-30" })).toBe("invalid-date");
        expect(fault({ startDate: "2026-12-16", endDate: "2026-13-01" })).toBe("invalid-date");
        expect(fault({ startDate: "2026-12-16", startTime: "25:00" })).toBe("invalid-time");
        expect(fault({ startDate: "2026-12-16", startTime: "09:00", endTime: "9:60" }))
            .toBe("invalid-time");
        expect(fault({ startDate: "2026-12-16", endDate: "2026-12-15" })).toBe("end-before-start");
        expect(fault({ startDate: "2026-12-16", endDate: "2026-12-16" })).toBeNull();
        expect(fault({
            startDate: "2026-12-16", startTime: "09:00", endDate: "2026-12-14", endTime: "10:00"
        })).toBe("end-before-start");
        expect(fault({ startDate: "2026-12-16", startTime: "09:00", endDate: "2026-12-15" }))
            .toBe("end-before-start");
    });
});

describe("getAnchorDistance", () => {
    const distance = (value: Partial<EventDates>) => {
        const result = checkEventDates(dates(value));
        return "fault" in result ? undefined : getAnchorDistance(result.times);
    };

    it("gives the length of a timed event, and the days from the first to the last day", () => {
        expect(distance({ startDate: "2026-12-16", startTime: "09:00", endTime: "10:30" }))
            .toBe(90);
        expect(distance({ startDate: "2026-12-16", startTime: "23:00", endTime: "01:00" }))
            .toBe(120);
        expect(distance({ startDate: "2026-12-16", startTime: "13:30", endDate: "2026-12-16" }))
            .toBe(630);
        expect(distance({ startDate: "2026-12-16", endDate: "2026-12-18" })).toBe(2 * 1440);
        // A start without a time uses no end time.
        expect(distance({ startDate: "2026-12-16", endDate: "2026-12-18", endTime: "17:00" }))
            .toBe(2 * 1440);
    });

    it("gives null for an event without an end", () => {
        expect(distance({ startDate: "2026-12-16", startTime: "09:00" })).toBeNull();
        expect(distance({ startDate: "2026-12-16", startTime: "09:00", endTime: "09:00" }))
            .toBeNull();
        expect(distance({ startDate: "2026-12-16" })).toBeNull();
        expect(distance({ startDate: "2026-12-16", endDate: "2026-12-16" })).toBeNull();
        expect(distance({ startDate: "2026-12-16", endTime: "17:00" })).toBeNull();
    });
});

describe("planEventDateWrites", () => {
    it("writes each date under the name the note reads it by", () => {
        const labels = readers({ "calendar:startDate": "due", due: "2026-06-05" });
        expect(planEventDateWrites(labels, {
            startDate: "2026-06-06", endDate: "2026-06-08", startTime: "13:00", endTime: "14:00"
        })).toEqual([
            { name: "due", value: "2026-06-06" },
            { name: "endDate", value: "2026-06-08" },
            { name: "startTime", value: "13:00" },
            { name: "endTime", value: "14:00" }
        ]);
    });

    it("removes a label of the note, and writes an empty one over a label that reaches it", () => {
        const labels = readers(
            {
                "calendar:endDate": "until", until: "2026-06-07", endDate: "2026-06-06",
                endTime: "10:00"
            },
            { endDate: "2026-06-01", endTime: "10:00" }
        );
        const draft = { endDate: null, startTime: "", endTime: null };
        expect(planEventDateWrites(labels, draft)).toEqual([
            { name: "until", value: null },
            { name: "endDate", value: "" },
            { name: "startTime", value: null },
            { name: "endTime", value: "" }
        ]);
    });

    it("leaves out what is unchanged where asked to", () => {
        const labels = readers(
            { "calendar:startDate": "due", due: "2026-06-05", startTime: "09:00" });
        expect(planEventDateWrites(labels, {
            startDate: "2026-06-05", endDate: undefined, startTime: "10:00", endTime: null
        }, { skipsUnchanged: true })).toEqual([ { name: "startTime", value: "10:00" } ]);
        expect(planEventDateWrites(labels, { startDate: "2026-06-05" })).toEqual([
            { name: "due", value: "2026-06-05" }
        ]);
    });
});

describe("listEventDateWriteNames", () => {
    it("lists each date name and the name that #calendar: gives it", () => {
        expect(listEventDateWriteNames(reader({
            "calendar:startDate": "due", "calendar:endDate": "", "calendar:endTime": "until"
        }))).toEqual([ "startDate", "due", "endDate", "startTime", "endTime", "until" ]);
    });

    it("lists every name that a move of each fixture writes, a cleared end included", () => {
        for (const fixture of EVENT_DATE_FIXTURES) {
            const labels = readers(fixture.labels);
            const names = listEventDateWriteNames(labels.read);
            const { startDate, startTime, endDate, endTime } = readEventLabels(labels.read);
            const from = dates({ startDate, startTime, endDate, endTime });
            const drafts = [
                moveEventDates(from, start("2027-01-10", "23:30")),
                moveEventDates(from, start("2027-01-10")),
                dates({ startDate: "2027-01-10" })
            ];
            for (const draft of drafts) {
                for (const { name } of planEventDateWrites(labels, draft ?? {})) {
                    expect(names, fixture.name).toContain(name);
                }
            }
        }
    });
});

describe("moveEventDates", () => {
    it("moves the start alone where there is no end", () => {
        expect(moveEventDates(dates({ startDate: "2026-12-16", startTime: "09:00" }),
            start("2026-12-20"))).toEqual(dates({ startDate: "2026-12-20" }));
        expect(moveEventDates(dates({ startDate: "2026-12-16" }), start("2026-12-20", "08:15")))
            .toEqual(dates({ startDate: "2026-12-20", startTime: "08:15" }));
    });

    it("moves a timed end of a timed event by minutes, with a date once it falls on another day",
        () => {
            const meeting = dates({
                startDate: "2026-12-16", startTime: "09:00", endTime: "10:30"
            });
            expect(moveEventDates(meeting, start("2026-12-20", "14:00"))).toEqual(dates({
                startDate: "2026-12-20", startTime: "14:00", endTime: "15:30"
            }));
            expect(moveEventDates(meeting, start("2026-12-20", "23:30"))).toEqual(dates({
                startDate: "2026-12-20", startTime: "23:30", endDate: "2026-12-21", endTime: "01:00"
            }));
            expect(moveEventDates(dates({
                startDate: "2026-12-16", startTime: "09:00", endDate: "2026-12-18", endTime: "17:00"
            }), start("2026-12-20", "10:00"))).toEqual(dates({
                startDate: "2026-12-20", startTime: "10:00", endDate: "2026-12-22", endTime: "18:00"
            }));
            // An end time before the start time ends on the next day.
            expect(moveEventDates(dates({
                startDate: "2026-12-16", startTime: "22:00", endTime: "01:00"
            }), start("2026-12-20", "21:00"))).toEqual(dates({
                startDate: "2026-12-20", startTime: "21:00", endDate: "2026-12-21", endTime: "00:00"
            }));
        });

    it("moves any other end by days, and drops the end time for a start without a time", () => {
        const days = dates({ startDate: "2026-12-16", endDate: "2026-12-18" });
        expect(moveEventDates(days, start("2026-12-30"))).toEqual(dates({
            startDate: "2026-12-30", endDate: "2027-01-01"
        }));
        expect(moveEventDates(days, start("2026-12-20", "09:00"))).toEqual(dates({
            startDate: "2026-12-20", startTime: "09:00", endDate: "2026-12-22"
        }));
        expect(moveEventDates(dates({
            startDate: "2026-12-16", startTime: "09:00", endDate: "2026-12-17"
        }), start("2026-12-20", "23:00"))).toEqual(dates({
            startDate: "2026-12-20", startTime: "23:00", endDate: "2026-12-21"
        }));
        expect(moveEventDates(dates({
            startDate: "2026-12-16", startTime: "09:00", endTime: "10:30"
        }), start("2026-12-20"))).toEqual(dates({ startDate: "2026-12-20" }));
    });

    it("gives nothing for dates that do not read", () => {
        const valid = dates({ startDate: "2026-12-16", startTime: "09:00" });
        expect(moveEventDates(dates({ startDate: "2026-02-30" }), start("2026-12-20"))).toBeNull();
        expect(moveEventDates(dates({ startDate: "2026-12-16", startTime: "25:00" }),
            start("2026-12-20"))).toBeNull();
        expect(moveEventDates({ ...valid, endDate: "2026-13-01" }, start("2026-12-20")))
            .toBeNull();
        expect(moveEventDates({ ...valid, endTime: "x" }, start("2026-12-20"))).toBeNull();
        expect(moveEventDates(valid, start("2026-12-32"))).toBeNull();
    });
});

/** Reads labels from a record, as a note that owns them reads them. */
function reader(labels: Record<string, string>): LabelReader {
    return (name) => (name in labels ? labels[name] : null);
}

/** The readers of a note that owns `own` and takes `inherited` from another note. */
function readers(own: Record<string, string>, inherited: Record<string, string> = {}) {
    return { read: reader({ ...inherited, ...own }), readInherited: reader(inherited) };
}

function dates(value: Partial<Record<keyof EventDates, string | null>>): EventDates {
    return {
        startDate: value.startDate ?? "",
        endDate: value.endDate ?? null,
        startTime: value.startTime ?? null,
        endTime: value.endTime ?? null
    };
}

function start(startDate: string, startTime: string | null = null) {
    return { startDate, startTime };
}

function minutes(text: string) {
    return parseLocalDateTime(text);
}
