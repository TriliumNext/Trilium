import { describe, expect, it } from "vitest";

import froca from "../../../services/froca";
import { buildNote } from "../../../test/easy-froca";
import {
    type EdgeDraft,
    fromLeadTimeAmount,
    getEndLeadLimit,
    getLeadTimeLimit,
    getLeadTimeUnit,
    MAX_LEAD_MINUTES,
    planCalendarReminderWrites,
    planNewEventReminder,
    planReminderWrites,
    readCalendarReminderLabels,
    readEndLeadLimit,
    readEventReminder,
    readNewEventReminderLabels,
    readReminderLabels,
    type ReminderDraft,
    type ReminderLabel,
    toLeadTimeAmount,
    toReminderDraft
} from "./reminder_model";

const START = "reminder:notifyBeforeStart";
const END = "reminder:notifyBeforeEnd";

describe("readEventReminder", () => {
    it("reads no flag as off, and the flag alone as a reminder at the start", () => {
        expect(readEventReminder([], true)).toEqual({
            start: { isOn: false, leadTime: null, lock: null, blocker: null },
            end: { isOn: false, leadTime: null, lock: null, blocker: null },
            priority: "medium",
            tracksOngoingProgress: false,
            asksForReschedule: false
        });

        const reminder = readEventReminder([ own("reminder") ], true);
        expect(reminder.start).toEqual({
            isOn: true, leadTime: minutes(0), lock: null, blocker: null
        });
        expect(reminder.end.isOn).toBe(false);
    });

    it("reads the lead times of each edge, an empty value as on and an off as none", () => {
        const both = readEventReminder([ own("reminder"), own(START, "15m"), own(END) ], true);
        expect([ both.start.isOn, both.start.leadTime ]).toEqual([ true, minutes(15) ]);
        expect([ both.end.isOn, both.end.leadTime ]).toEqual([ true, minutes(0) ]);

        const endOnly = readEventReminder([
            own("reminder"), own(START, "OFF"), own(END, "1h")
        ], true);
        expect(endOnly.start).toEqual({ isOn: false, leadTime: null, lock: null, blocker: null });
        expect([ endOnly.end.isOn, endOnly.end.leadTime ]).toEqual([ true, minutes(60) ]);

        const alias = readEventReminder([
            own("reminder"), own("reminder:notifyInAdvance", "1d")
        ], true);
        expect(alias.start.leadTime).toEqual({ days: 1, minutes: 0 });

        const unreadable = readEventReminder([ own("reminder"), own(START, "soon") ], true);
        expect([ unreadable.start.isOn, unreadable.start.leadTime ]).toEqual([ false, null ]);
    });

    it("blocks the end of an event without one, and an edge that another note turns off", () => {
        const withoutEnd = readEventReminder([ own("reminder"), own(END, "10m") ], false);
        expect(withoutEnd.end).toEqual({
            isOn: false, leadTime: minutes(10), lock: null, blocker: "no-end"
        });

        const calendarOff = readEventReminder([
            own("reminder"), inherited("reminder", "off")
        ], true);
        expect(calendarOff.start).toMatchObject({ isOn: false, blocker: "off-elsewhere" });
        expect(calendarOff.end).toMatchObject({ isOn: false, blocker: "off-elsewhere" });

        const endOff = readEventReminder([
            own("reminder"), own(END, "on"), inherited(END, " Off ")
        ], true);
        expect(endOff.end).toMatchObject({ isOn: false, blocker: "off-elsewhere" });
        expect(endOff.start).toMatchObject({ isOn: true, blocker: null });

        // The note can remove its own off.
        const ownOff = readEventReminder([ own("reminder", "off"), inherited("reminder") ], true);
        expect(ownOff.start).toMatchObject({ isOn: false, blocker: null });
    });

    it("locks a lead time that comes from another note, or that has others beside it", () => {
        const calendar = readEventReminder([ inherited("reminder"), inherited(START, "1d") ], true);
        expect(calendar.start).toMatchObject({ isOn: true, lock: "inherited" });

        const several = readEventReminder([
            own("reminder"), own(START, "7d"), own(START, "on")
        ], true);
        expect(several.start).toMatchObject({
            isOn: true, leadTime: { days: 7, minutes: 0 }, lock: "several"
        });
    });

    it("reads the first priority, progress flag and reschedule request, in any case", () => {
        const reminder = readEventReminder([
            own("reminder"), own("reminder:priority", " HIGH "),
            inherited("reminder:priority", "low"), own("reminder:trackOngoingProgress"),
            own("reminder:askForReschedule", "true"),
            inherited("reminder:askForReschedule", "false")
        ], true);
        expect([ reminder.priority, reminder.tracksOngoingProgress, reminder.asksForReschedule ])
            .toEqual([ "high", true, true ]);

        const defaults = readEventReminder([
            own("reminder"), own("reminder:priority", ""),
            own("reminder:trackOngoingProgress", "False"),
            own("reminder:askForReschedule", " FALSE ")
        ], true);
        expect([ defaults.priority, defaults.tracksOngoingProgress, defaults.asksForReschedule ])
            .toEqual([ "medium", false, false ]);
    });
});

describe("toReminderDraft", () => {
    it("shows the reminder, and keeps what its labels no longer give while it is off", () => {
        const on15 = readEventReminder([
            own("reminder"), own(START, "15m"), own("reminder:priority", "high")
        ], true);
        const shown = toReminderDraft(on15, null);
        expect(shown).toEqual(draft({ start: on(15), priority: "high" }));

        const off = readEventReminder([], true);
        const asking = { ...shown, asksForReschedule: true };
        expect(toReminderDraft(off, asking)).toEqual(draft({
            start: { isOn: false, leadTime: minutes(15) }, priority: "high",
            asksForReschedule: true
        }));
        expect(toReminderDraft(off, null)).toEqual(draft({}));
        expect(toReminderDraft(on15, { ...asking, priority: "low", tracksOngoingProgress: true }))
            .toEqual(shown);
    });
});

describe("planReminderWrites", () => {
    it("switches the longhand on with the flag last, writing only what is not a default", () => {
        expect(plan([], { start: on(15) })).toEqual([
            { kind: "add", name: START, value: "15m" },
            { kind: "add", name: "reminder", value: "" }
        ]);

        expect(plan([], {
            start: on(0), priority: "high", tracksOngoingProgress: true, asksForReschedule: true
        })).toEqual([
            { kind: "add", name: "reminder:priority", value: "high" },
            { kind: "add", name: "reminder:trackOngoingProgress", value: "" },
            { kind: "add", name: "reminder:askForReschedule", value: "" },
            { kind: "add", name: "reminder", value: "" }
        ]);

        // Without a lead time of its own, the start would remind at the start.
        expect(plan([], { end: on(0) })).toEqual([
            { kind: "add", name: START, value: "off" },
            { kind: "add", name: END, value: "on" },
            { kind: "add", name: "reminder", value: "" }
        ]);
    });

    it("rewrites the note's own lead time in place, in the largest units", () => {
        const labels = [ own("reminder"), own(START, "15m", "a") ];
        const at = (leadTime: EdgeDraft["leadTime"]) =>
            plan(labels, { start: { isOn: true, leadTime } });

        expect(at(minutes(90))).toEqual([
            { kind: "update", attributeId: "a", name: START, value: "1h30m" }
        ]);
        expect(at({ days: 1, minutes: 0 })).toEqual([
            { kind: "update", attributeId: "a", name: START, value: "1d" }
        ]);
        expect(at(minutes(1440))).toEqual([
            { kind: "update", attributeId: "a", name: START, value: "24h" }
        ]);
        expect(at(minutes(0))).toEqual([ { kind: "remove", attributeId: "a" } ]);
        expect(at(minutes(15))).toEqual([]);

        const alias = [ own("reminder"), own("reminder:notifyInAdvance", "15m", "b") ];
        expect(plan(alias, { start: on(30) })).toEqual([
            { kind: "remove", attributeId: "b" },
            { kind: "add", name: START, value: "30m" }
        ]);

        // A label that gives the lead time already stays as it is written.
        expect(plan(alias, { start: on(15) })).toEqual([]);
        expect(plan([ own("reminder"), own(START, "60m") ], { start: on(60) })).toEqual([]);
    });

    it("switches one edge off while the other stays on", () => {
        const labels = [ own("reminder"), own(START, "15m", "a"), own(END, "on", "b") ];
        expect(plan(labels, { end: on(0) })).toEqual([
            { kind: "update", attributeId: "a", name: START, value: "off" }
        ]);
        expect(plan(labels, { start: on(15) })).toEqual([ { kind: "remove", attributeId: "b" } ]);

        // An edge that is off already keeps its labels.
        expect(plan([
            own("reminder"), inherited(START, "off"), own(START, "15m"), own(END, "on")
        ], { end: on(0) })).toEqual([]);

        // The end of an event without one is not read, so its labels stay.
        expect(plan([ own("reminder"), own(END, "on") ], { start: on(0) }, false)).toEqual([]);
    });

    it("never writes a label that another note owns", () => {
        expect(plan([ inherited("reminder"), inherited("reminder", "off") ], { start: on(0) }))
            .toEqual([]);
        expect(plan([
            inherited("reminder"), inherited(START, "1d"), inherited(START, "off")
        ], { start: on(0) })).toEqual([]);
    });

    it("keeps a locked lead time, and switches its edge with an off of the note's own", () => {
        const calendar = [ inherited("reminder"), inherited(START, "1d") ];
        expect(plan(calendar, { end: on(0) })).toEqual([
            { kind: "add", name: START, value: "off" },
            { kind: "add", name: END, value: "on" }
        ]);
        // The lead time of the draft does not replace the calendar's.
        expect(plan(calendar, { start: on(15) })).toEqual([]);
        expect(plan([ ...calendar, own(START, "off", "c") ], { start: on(15) }))
            .toEqual([ { kind: "remove", attributeId: "c" } ]);

        const several = [ own("reminder"), own(START, "7d"), own(START, "on"), own(END, "on") ];
        expect(plan(several, { end: on(0) }))
            .toEqual([ { kind: "add", name: START, value: "off" } ]);
    });

    it("switches on through an off of the note's own, and keeps the other edge off", () => {
        const labels = [ inherited("reminder"), inherited(END, "on"), own("reminder", "off", "m") ];
        expect(plan(labels, { start: on(0) })).toEqual([
            { kind: "add", name: END, value: "off" },
            { kind: "remove", attributeId: "m" }
        ]);

        // The lead time that the off kept comes back as it is written.
        expect(plan([
            own("reminder"), own(START, "15m"), own(START, "off", "o"), own(END, "on")
        ], { start: on(15), end: on(0) })).toEqual([ { kind: "remove", attributeId: "o" } ]);
    });

    it("switches the longhand off as removeLonghand() of core does", () => {
        expect(plan([
            own(START, "15m", "g"), own("reminder", "", "f"),
            own("reminder:description", "Bring the slides", "i"), own("reminder:state", "x", "s"),
            own("reminder", "2027-03-16 | Call", "j")
        ], {})).toEqual([
            { kind: "remove", attributeId: "f" },
            { kind: "remove", attributeId: "g" },
            { kind: "remove", attributeId: "i" }
        ]);

        expect(plan([ inherited("reminder"), own(END, "on", "k") ], {})).toEqual([
            { kind: "add", name: "reminder", value: "off" },
            { kind: "remove", attributeId: "k" }
        ]);

        // An inheritable flag reaches the note's children, so it stays.
        expect(plan([ { ...own("reminder"), isInheritable: true }, own(START, "1d", "l") ], {}))
            .toEqual([
                { kind: "add", name: "reminder", value: "off" },
                { kind: "remove", attributeId: "l" }
            ]);

        // The end of an event without one does not keep the reminder on.
        expect(plan([ own("reminder", "", "n") ], { end: on(0) }, false))
            .toEqual([ { kind: "remove", attributeId: "n" } ]);

        // An off of the note's own stays, and no second one comes.
        expect(plan([ inherited("reminder"), own("reminder", "off"), own(END, "on", "t") ], {}))
            .toEqual([ { kind: "remove", attributeId: "t" } ]);
    });

    it("writes the priority and the flags over what the note inherits", () => {
        const withStart = (labels: ReminderLabel[], changes: Partial<ReminderDraft>) =>
            plan([ own("reminder"), ...labels ], { start: on(0), ...changes });
        const priority = "reminder:priority";
        const track = "reminder:trackOngoingProgress";
        const reschedule = "reminder:askForReschedule";

        expect(withStart([ inherited(priority, "high") ], { priority: "medium" }))
            .toEqual([ { kind: "add", name: priority, value: "medium" } ]);
        expect(withStart([ own(priority, "high", "p"), inherited(priority, "low") ], {
            priority: "low"
        })).toEqual([ { kind: "remove", attributeId: "p" } ]);
        expect(withStart([ own(priority, "low", "q") ], { priority: "high" })).toEqual([
            { kind: "update", attributeId: "q", name: priority, value: "high" }
        ]);
        expect(withStart([ own(priority, " HIGH "), inherited(priority, "high") ], {
            priority: "high"
        })).toEqual([]);
        expect(withStart([ inherited(track) ], { tracksOngoingProgress: false }))
            .toEqual([ { kind: "add", name: track, value: "false" } ]);
        expect(withStart([ own(track, "", "r") ], { tracksOngoingProgress: false }))
            .toEqual([ { kind: "remove", attributeId: "r" } ]);
        expect(withStart([ inherited(reschedule) ], { asksForReschedule: false }))
            .toEqual([ { kind: "add", name: reschedule, value: "false" } ]);
        expect(withStart([ own(reschedule, "false", "s") ], { asksForReschedule: true }))
            .toEqual([ { kind: "update", attributeId: "s", name: reschedule, value: "" } ]);
    });
});

describe("custom lead times", () => {
    it("show in the largest unit that holds them as a whole number", () => {
        expect(getLeadTimeUnit(minutes(0))).toBe("m");
        expect(getLeadTimeUnit(minutes(45))).toBe("m");
        expect(getLeadTimeUnit(minutes(90))).toBe("m");
        expect(getLeadTimeUnit(minutes(120))).toBe("h");
        expect(getLeadTimeUnit({ days: 2, minutes: 0 })).toBe("d");
        expect(getLeadTimeUnit({ days: 1, minutes: 30 })).toBe("m");

        expect(toLeadTimeAmount(minutes(120), "h")).toBe(2);
        expect(toLeadTimeAmount(minutes(90), "h")).toBeNull();
        expect(toLeadTimeAmount({ days: 1, minutes: 0 }, "d")).toBe(1);
        expect(toLeadTimeAmount({ days: 1, minutes: 0 }, "m")).toBeNull();
        expect(toLeadTimeAmount({ days: 1, minutes: 30 }, "m")).toBe(1470);
        expect(toLeadTimeAmount(minutes(45), "m")).toBe(45);
    });

    it("count a day as a calendar day, and the end's as at most the length of the event", () => {
        expect(fromLeadTimeAmount(2, "d")).toEqual({ days: 2, minutes: 0 });
        expect(fromLeadTimeAmount(3, "h")).toEqual(minutes(180));
        expect(fromLeadTimeAmount(45, "m")).toEqual(minutes(45));

        expect(getLeadTimeLimit("start", null)).toBe(MAX_LEAD_MINUTES);
        expect(getLeadTimeLimit("end", 90)).toBe(90);
        expect(getLeadTimeLimit("end", null)).toBe(0);
        expect(getLeadTimeLimit("end", MAX_LEAD_MINUTES * 2)).toBe(MAX_LEAD_MINUTES);
    });
});

describe("the labels of a note", () => {
    it("are the labels of the longhand that reach it, its own first", () => {
        const calendar = buildNote({
            title: "Birthdays",
            "#reminder(inheritable)": "",
            "#reminder:notifyBeforeStart(inheritable)": "1d",
            children: [ {
                title: "John Smith",
                "#startDate": "1990-03-14",
                "#reminder:priority": "high",
                "#reminder:state": "abcdefghijkl 2026-03-14 dismissed 2026-03-14T09:00:00Z 1",
                "#color": "red"
            } ]
        });
        const event = froca.notes[calendar.getChildNoteIds()[0] ?? ""];
        if (!event) throw new Error("expected the event to be built");

        const labels = readReminderLabels(event);
        expect(labels.map(({ name, value, isOwned }) => [ name, value, isOwned ])).toEqual([
            [ "reminder:priority", "high", true ],
            [ "reminder", "", false ],
            [ START, "1d", false ]
        ]);
    });

    it("give the longest lead time of the end, or none for an event without an end", () => {
        expect(readEndLeadLimit(buildNote({
            title: "Meeting", "#startDate": "2027-03-16", "#startTime": "09:00", "#endTime": "10:30"
        }))).toBe(90);
        expect(readEndLeadLimit(buildNote({
            title: "Fair", "#startDate": "2027-03-16", "#endDate": "2027-03-18"
        }))).toBe(2 * 1440);
        expect(readEndLeadLimit(buildNote({ title: "Holiday", "#startDate": "2027-03-16" })))
            .toBeNull();

        expect(getEndLeadLimit({ startDate: "2027-03-16", startTime: "23:00", endTime: "01:00" }))
            .toBe(120);
        expect(getEndLeadLimit({ startDate: "2027-03-16", endDate: null, endTime: null }))
            .toBeNull();
        expect(getEndLeadLimit({ startDate: "2027-02-30", endDate: "2027-03-02" })).toBeNull();
    });
});

describe("the reminder of a new event", () => {
    it("reads what the calendar passes down and what the template gives, none of it owned", () => {
        const template = buildNote({
            title: "Exam", "#template": "",
            "#reminder:priority": "high", "#reminder:trackOngoingProgress": ""
        });
        const calendar = buildNote({
            title: "School",
            "#reminder(inheritable)": "",
            "#reminder:notifyBeforeStart(inheritable)": "1d",
            "#reminder:notifyBeforeEnd": "1h"
        });

        const read = (templateNoteId?: string) =>
            readNewEventReminderLabels(calendar, templateNoteId)
                .map(({ name, value, isOwned }) => [ name, value, isOwned ]);
        expect(read(template.noteId)).toEqual([
            [ "reminder", "", false ],
            [ START, "1d", false ],
            [ "reminder:priority", "high", false ],
            [ "reminder:trackOngoingProgress", "", false ]
        ]);
        expect(read()).toEqual([ [ "reminder", "", false ], [ START, "1d", false ] ]);
    });

    it("adds only the labels that the draft needs, and none for the end of an event without one",
        () => {
            const birthdays = buildNote({ title: "Birthdays", "#reminder(inheritable)": "" });
            expect(planNewEventReminder(birthdays, undefined, { startDate: "2027-03-16" },
                draft({ start: on(15), end: on(30), priority: "high" }))).toEqual([
                { name: START, value: "15m" },
                { name: "reminder:priority", value: "high" }
            ]);

            const calendar = buildNote({ title: "Calendar" });
            const meeting = { startDate: "2027-03-16", startTime: "09:00", endTime: "10:00" };
            expect(planNewEventReminder(calendar, undefined, meeting, draft({ end: on(30) })))
                .toEqual([
                    { name: START, value: "off" },
                    { name: END, value: "30m" },
                    { name: "reminder", value: "" }
                ]);

            const exam = buildNote({ title: "Exam", "#template": "", "#reminder": "" });
            expect(planNewEventReminder(calendar, exam.noteId, meeting, draft({ start: on(0) })))
                .toEqual([]);
        });
});

describe("the reminder of every event of a calendar", () => {
    it("reads the labels that reach a new event, the calendar's inheritable ones as owned", () => {
        const planner = buildNote({
            title: "Planner",
            "#reminder:priority(inheritable)": "high",
            children: [ {
                title: "Calendar",
                "#reminder(inheritable)": "",
                "#reminder:notifyBeforeEnd": "on",
                "#reminder:notifyBeforeStart(inheritable)": "1d"
            } ]
        });
        const calendar = froca.notes[planner.getChildNoteIds()[0] ?? ""];
        if (!calendar) throw new Error("expected the calendar to be built");

        expect(readCalendarReminderLabels(calendar)
            .map(({ name, value, isOwned }) => [ name, value, isOwned ])).toEqual([
            [ "reminder", "", true ],
            [ START, "1d", true ],
            [ "reminder:priority", "high", false ]
        ]);
    });

    it("switches one notification with the labels that the event popup writes", () => {
        expect(planCalendar([], "start", true))
            .toEqual([ { kind: "add", name: "reminder", value: "" } ]);
        expect(planCalendar([], "end", true)).toEqual([
            { kind: "add", name: START, value: "off" },
            { kind: "add", name: END, value: "on" },
            { kind: "add", name: "reminder", value: "" }
        ]);

        const start = [ calendarOwn("reminder") ];
        expect(planCalendar(start, "end", true))
            .toEqual([ { kind: "add", name: END, value: "on" } ]);
        expect(planCalendar(start, "start", true)).toEqual([]);

        const both = [ calendarOwn("reminder"), calendarOwn(END, "on") ];
        expect(planCalendar(both, "start", false))
            .toEqual([ { kind: "add", name: START, value: "off" } ]);

        const endOnly = [
            calendarOwn("reminder"), calendarOwn(START, "off", "a"), calendarOwn(END, "on")
        ];
        expect(planCalendar(endOnly, "start", true))
            .toEqual([ { kind: "remove", attributeId: "a" } ]);
    });

    it("removes the flag and the notice labels once both are off, and keeps the others", () => {
        expect(planCalendar([
            calendarOwn(START, "off", "s"), calendarOwn("reminder:priority", "high"),
            calendarOwn("reminder", "", "f"), calendarOwn(END, "on", "e")
        ], "end", false)).toEqual([
            { kind: "remove", attributeId: "f" },
            { kind: "remove", attributeId: "s" },
            { kind: "remove", attributeId: "e" }
        ]);

        // A flag from an ancestor of the calendar would still reach the events.
        const fromAncestor = [ inherited("reminder"), calendarOwn(START, "15m", "l") ];
        expect(planCalendar(fromAncestor, "start", false)).toEqual([
            { kind: "add", name: "reminder", value: "off" },
            { kind: "remove", attributeId: "l" }
        ]);
        const offHere = [ inherited("reminder"), calendarOwn("reminder", "off", "o") ];
        expect(planCalendar(offHere, "start", true))
            .toEqual([ { kind: "remove", attributeId: "o" } ]);
    });
});

let nextAttributeId = 0;

/** A label that the note owns. */
function own(name: string, value = "", attributeId = `own${++nextAttributeId}`): ReminderLabel {
    return { attributeId, name, value, isInheritable: false, isOwned: true };
}

/** An inheritable label that the calendar owns. */
function calendarOwn(name: string, value = "", attributeId?: string): ReminderLabel {
    return { ...own(name, value, attributeId), isInheritable: true };
}

/** A label that reaches the note from its calendar. */
function inherited(name: string, value = ""): ReminderLabel {
    const attributeId = `inherited${++nextAttributeId}`;
    return { attributeId, name, value, isInheritable: true, isOwned: false };
}

function minutes(count: number) {
    return { days: 0, minutes: count };
}

/** An edge that is on, `count` minutes before its time. */
function on(count: number): EdgeDraft {
    return { isOn: true, leadTime: minutes(count) };
}

/** A draft with everything off, at the time itself, and at the default priority. */
function draft(changes: Partial<ReminderDraft>): ReminderDraft {
    return {
        start: { isOn: false, leadTime: minutes(0) },
        end: { isOn: false, leadTime: minutes(0) },
        priority: "medium",
        tracksOngoingProgress: false,
        asksForReschedule: false,
        ...changes
    };
}

function plan(labels: ReminderLabel[], changes: Partial<ReminderDraft>, hasEnd = true) {
    return planReminderWrites(labels, draft(changes), hasEnd);
}

function planCalendar(labels: ReminderLabel[], edge: "start" | "end", isOn: boolean) {
    return planCalendarReminderWrites(labels, edge, isOn);
}
