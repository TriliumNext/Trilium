import {
    getReminderClass, type ReminderParameter
} from "@triliumnext/commons/src/lib/reminders/classes.js";
import { describe, expect, it, vi } from "vitest";

import FAttribute from "../../entities/fattribute";
import type FNote from "../../entities/fnote";
import froca from "../../services/froca";
import server from "../../services/server";
import ws from "../../services/ws";
import { buildNote } from "../../test/easy-froca";
import {
    type EdgeDraft,
    fitNewEventDraft,
    fromLeadTimeAmount,
    getEndLeadLimit,
    getLeadTimeLimit,
    getLeadTimeUnit,
    isLonghandOn,
    MAX_LEAD_MINUTES,
    planDescriptionWrites,
    planReminderDefaultWrites,
    planReminderWrites,
    readEventReminder,
    readLonghandDescription,
    readNewEventReminder,
    readNewEventReminderLabels,
    readReminderDefaultLabels,
    readReminderDefaults,
    readReminderLabels,
    type ReminderDefaultsDraft,
    type ReminderDraft,
    type ReminderLabel,
    type ReminderLabelRole,
    toLeadTimeAmount,
    toReminderDefaultsDraft,
    toReminderDraft,
    writeReminderDefaults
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
            own("reminder:description", "Bring the slides", "i"),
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

    it("keeps the longhand with both edges off when asked, as an off of the note's own", () => {
        const labels = [ own("reminder", "", "f"), own(START, "15m", "g"), own(END, "on", "h") ];
        expect(planReminderWrites(labels, draft({}), true, true)).toEqual([
            { kind: "update", attributeId: "g", name: START, value: "off" },
            { kind: "remove", attributeId: "h" }
        ]);
        // Kept off already, nothing changes; and a flag from the calendar needs no flag of its own.
        expect(planReminderWrites([ own("reminder"), own(START, "off") ], draft({}), true, true))
            .toEqual([]);
        expect(planReminderWrites([ inherited("reminder") ], draft({}), true, true))
            .toEqual([ { kind: "add", name: START, value: "off" } ]);
    });

    it("writes the description over what the note inherits, and reads the first one", () => {
        const description = "reminder:description";
        expect(planDescriptionWrites([ own(description, "Old", "d") ], "  New  ")).toEqual([
            { kind: "update", attributeId: "d", name: description, value: "New" }
        ]);
        expect(planDescriptionWrites([ inherited(description, "Calendar") ], "")).toEqual([
            { kind: "add", name: description, value: "" }
        ]);
        expect(planDescriptionWrites([ own(description, "Mine", "e"),
            inherited(description, "Calendar") ], "Calendar"))
            .toEqual([ { kind: "remove", attributeId: "e" } ]);
        expect(planDescriptionWrites([], " ")).toEqual([]);

        expect(readLonghandDescription([ inherited(description, " Calendar "), own(description) ]))
            .toBe("Calendar");
        expect(readLonghandDescription([])).toBe("");
        expect([ isLonghandOn([ inherited("reminder") ]),
            isLonghandOn([ inherited("reminder"), own("reminder", "OFF") ]),
            isLonghandOn([ own("reminder", "2027-03-16") ]) ]).toEqual([ true, false, false ]);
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
        expect(getLeadTimeUnit(minutes(0))).toBe("minutes");
        expect(getLeadTimeUnit(minutes(45))).toBe("minutes");
        expect(getLeadTimeUnit(minutes(90))).toBe("minutes");
        expect(getLeadTimeUnit(minutes(120))).toBe("hours");
        expect(getLeadTimeUnit({ days: 2, minutes: 0 })).toBe("days");
        expect(getLeadTimeUnit({ days: 1, minutes: 30 })).toBe("minutes");

        expect(toLeadTimeAmount(minutes(120), "hours")).toBe(2);
        expect(toLeadTimeAmount(minutes(90), "hours")).toBeNull();
        expect(toLeadTimeAmount({ days: 1, minutes: 0 }, "days")).toBe(1);
        expect(toLeadTimeAmount({ days: 1, minutes: 30 }, "days")).toBeNull();
        expect(toLeadTimeAmount({ days: 1, minutes: 0 }, "minutes")).toBeNull();
        expect(toLeadTimeAmount({ days: 1, minutes: 30 }, "minutes")).toBe(1470);
        expect(toLeadTimeAmount(minutes(45), "minutes")).toBe(45);
    });

    it("count a day as a calendar day, and the end's as at most the length of the event", () => {
        expect(fromLeadTimeAmount(2, "days")).toEqual({ days: 2, minutes: 0 });
        expect(fromLeadTimeAmount(3, "hours")).toEqual(minutes(180));
        expect(fromLeadTimeAmount(45, "minutes")).toEqual(minutes(45));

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
        expect(getEndLeadLimit({ startDate: "2027-03-16", startTime: "09:00", endTime: "10:30" }))
            .toBe(90);
        expect(getEndLeadLimit({ startDate: "2027-03-16", startTime: "23:00", endTime: "01:00" }))
            .toBe(120);
        expect(getEndLeadLimit({ startDate: "2027-03-16", endDate: null, endTime: null }))
            .toBeNull();
        expect(getEndLeadLimit({ startDate: "2027-02-30", endDate: "2027-03-02" })).toBeNull();
        expect(getEndLeadLimit({ startDate: "", startTime: "09:00", endTime: "10:30" })).toBeNull();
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
        // A template that froca does not hold gives nothing.
        expect(read("deletedTemplate")).toEqual(read());
    });

    it("reads the copies of the calendar's `child:` labels as owned, as core makes them", () => {
        const calendar = buildNote({
            title: "Exams",
            "#child:reminder": "",
            "#child:reminder:notifyBeforeEnd": "1h",
            "#child:reminder:priority(inheritable)": "low",
            "#child:child:reminder": ""
        });
        expect(readNewEventReminderLabels(calendar)
            .map(({ name, value, isOwned }) => [ name, value, isOwned ])).toEqual([
            [ "reminder", "", true ],
            [ END, "1h", true ],
            [ "reminder:priority", "low", true ]
        ]);
    });

    it("drops the notification about the end without an end, and keeps it after the start", () => {
        const both = draft({ start: on(15), end: on(60) });
        expect(fitNewEventDraft(both, null, false)).toEqual({ ...both, end: offAt(60) });
        expect(fitNewEventDraft(both, 90, false)).toBe(both);
        expect(fitNewEventDraft(both, 30, false)).toEqual({ ...both, end: on(30) });
        expect(fitNewEventDraft(both, 30, true)).toBe(both);

        const days = draft({ end: { isOn: true, leadTime: { days: 3, minutes: 0 } } });
        expect(fitNewEventDraft(days, 2 * 24 * 60, false).end.leadTime)
            .toEqual({ days: 2, minutes: 0 });
    });

    it("fits the draft that the form shows, and keeps a lead time that the form can't change",
        () => {
            const meeting = { startDate: "2027-03-16", startTime: "09:00", endTime: "09:30" };
            const calendar = buildNote({
                title: "Meetings", "#reminder(inheritable)": "",
                "#reminder:notifyBeforeEnd(inheritable)": "2h"
            });
            const locked = readNewEventReminder(calendar, undefined, meeting, null);
            expect([ locked.endLeadLimit, locked.reminder.end.lock, locked.draft.end ])
                .toEqual([ 30, "inherited", on(120) ]);

            const plain = buildNote({ title: "Calendar" });
            const cut = readNewEventReminder(plain, undefined, meeting, draft({ end: on(60) }));
            expect(cut.draft.end).toEqual(on(30));
        });
});

describe("the reminder defaults of a note", () => {
    it("are the labels that reach a new child, the note's inheritable ones as owned", () => {
        const planner = buildNote({
            title: "Planner",
            "#reminder:priority(inheritable)": "high",
            "#notificationGroup(inheritable)": "Work",
            children: [ {
                title: "Calendar",
                "#reminder(inheritable)": "",
                "#reminder:notifyBeforeEnd": "on",
                "#reminder:notifyBeforeStart(inheritable)": "1d",
                "#reminder:snooze(inheritable)": "90m"
            } ]
        });
        const calendar = froca.notes[planner.getChildNoteIds()[0] ?? ""];
        if (!calendar) throw new Error("expected the calendar to be built");

        const labels = readReminderDefaultLabels(calendar);
        expect(labels.map(({ name, value, isOwned }) => [ name, value, isOwned ])).toEqual([
            [ "reminder", "", true ],
            [ START, "1d", true ],
            [ "reminder:snooze", "90m", true ],
            [ "reminder:priority", "high", false ],
            [ "notificationGroup", "Work", false ]
        ]);
        expect(readReminderDefaults(labels)).toMatchObject({
            start: { isOn: true, leadTime: { days: 1, minutes: 0 } },
            end: { isOn: false },
            priority: "high",
            group: "Work",
            snooze: minutes(90)
        });
    });

    it("read the first snooze and group, an empty or a wrong snooze as none", () => {
        const read = (...labels: ReminderLabel[]) => readReminderDefaults(labels);
        expect(read(calendarOwn("reminder:snooze", "")).snooze).toBeNull();
        expect(read(calendarOwn("reminder:snooze", "soon"), inherited("reminder:snooze", "1h"))
            .snooze).toBeNull();
        expect(read(calendarOwn("notificationGroup", " "), inherited("notificationGroup", "Home"))
            .group).toBe("");
    });

    it("show the start as the labels give it, and remember the lead time of the end", () => {
        const previous = defaultsDraft({
            start: on(15), end: on(30), priority: "low", group: "Old"
        });
        const shown = toReminderDefaultsDraft(
            readReminderDefaults([ calendarOwn("reminder:priority", "high") ]), previous);
        expect(shown).toEqual(defaultsDraft({
            end: { isOn: false, leadTime: minutes(30) }, priority: "high"
        }));
        expect(toReminderDefaultsDraft(readReminderDefaults([ calendarOwn(START, "1h") ]), previous)
            .start).toEqual({ isOn: false, leadTime: minutes(60) });
    });

    it("switch one notification with the labels that the event popup writes", () => {
        expect(planSwitch([], "start", true))
            .toEqual([ { kind: "add", name: "reminder", value: "" } ]);
        expect(planSwitch([], "end", true)).toEqual([
            { kind: "add", name: START, value: "off" },
            { kind: "add", name: END, value: "on" },
            { kind: "add", name: "reminder", value: "" }
        ]);

        const start = [ calendarOwn("reminder") ];
        expect(planSwitch(start, "end", true))
            .toEqual([ { kind: "add", name: END, value: "on" } ]);
        expect(planSwitch(start, "start", true)).toEqual([]);

        const both = [ calendarOwn("reminder"), calendarOwn(END, "on") ];
        expect(planSwitch(both, "start", false))
            .toEqual([ { kind: "add", name: START, value: "off" } ]);

        const endOnly = [
            calendarOwn("reminder"), calendarOwn(START, "off", "a"), calendarOwn(END, "on")
        ];
        expect(planSwitch(endOnly, "start", true))
            .toEqual([ { kind: "remove", attributeId: "a" } ]);
    });

    it("drop the flag, the offs and the end's labels once both go off, and keep the rest", () => {
        expect(planSwitch([
            calendarOwn(START, "off", "s"), calendarOwn("reminder:priority", "high"),
            calendarOwn("reminder", "", "f"), calendarOwn(END, "on", "e")
        ], "end", false)).toEqual([
            { kind: "remove", attributeId: "f" },
            { kind: "remove", attributeId: "s" },
            { kind: "remove", attributeId: "e" }
        ]);

        // While both stay off, another change keeps them, for the events with their own reminder.
        const priority = { kind: "add", name: "reminder:priority", value: "high" };
        expect(planDefaults([ calendarOwn(START, "off"), calendarOwn(END, "1h") ],
            { priority: "high" })).toEqual([ priority ]);
        expect(planDefaults([ calendarOwn("reminder"), calendarOwn(START, "off") ],
            { priority: "high" })).toEqual([ priority ]);

        // A flag from an ancestor of the calendar would still reach the events.
        const fromAncestor = [ inherited("reminder"), calendarOwn(START, "15m") ];
        expect(planSwitch(fromAncestor, "start", false))
            .toEqual([ { kind: "add", name: "reminder", value: "off" } ]);
        const offHere = [ inherited("reminder"), calendarOwn("reminder", "off", "o") ];
        expect(planSwitch(offHere, "start", true))
            .toEqual([ { kind: "remove", attributeId: "o" } ]);
    });

    it("keep the start's lead time while it is off, beside an off while the end is on", () => {
        // With both off, the lead time stays as written, for the events with their own reminder.
        expect(planDefaults([], { start: offAt(60) }))
            .toEqual([ { kind: "add", name: START, value: "1h" } ]);
        expect(planSwitch([ calendarOwn("reminder", "", "f"), calendarOwn(START, "1d") ],
            "start", false)).toEqual([ { kind: "remove", attributeId: "f" } ]);
        expect(planDefaults([ calendarOwn(START, "60m") ], { priority: "high" }))
            .toEqual([ { kind: "add", name: "reminder:priority", value: "high" } ]);

        // The off comes before a new lead time, and goes once the start is on again.
        const both = [
            calendarOwn("reminder"), calendarOwn(START, "1d", "b"), calendarOwn(END, "on")
        ];
        expect(planSwitch(both, "start", false))
            .toEqual([ { kind: "add", name: START, value: "off" } ]);
        expect(planDefaults(both, { start: offAt(15) })).toEqual([
            { kind: "add", name: START, value: "off" },
            { kind: "update", attributeId: "b", name: START, value: "15m" }
        ]);
        const endOnly = [
            calendarOwn("reminder"), calendarOwn(START, "1d", "l"), calendarOwn(START, "off", "o"),
            calendarOwn(END, "on")
        ];
        expect(planDefaults(endOnly, { start: offAt(15) }))
            .toEqual([ { kind: "update", attributeId: "l", name: START, value: "15m" } ]);
        expect(planDefaults(endOnly, { start: offAt(0) }))
            .toEqual([ { kind: "remove", attributeId: "l" } ]);
        expect(planSwitch(endOnly, "start", true))
            .toEqual([ { kind: "remove", attributeId: "o" } ]);
        expect(planDefaults(
            [ calendarOwn("reminder"), calendarOwn(START, "off"), calendarOwn(END, "on") ],
            { start: offAt(5) }
        )).toEqual([ { kind: "add", name: START, value: "5m" } ]);

        // A parent's lead time stays the only one, and a parent's off needs none of the note's own.
        const locked = [
            calendarOwn("reminder"), inherited(START, "1d"), calendarOwn(START, "off"),
            calendarOwn(END, "on")
        ];
        expect(planDefaults(locked, { start: offAt(15) })).toEqual([]);
        const offAbove = [
            calendarOwn("reminder"), inherited(START, "off"), calendarOwn(END, "on")
        ];
        expect(planDefaults(offAbove, { start: offAt(0) })).toEqual([]);
    });

    it("write a lead time, and the other values also while both notifications are off", () => {
        const start = [ calendarOwn("reminder"), calendarOwn(START, "15m", "l") ];
        expect(planDefaults(start, { start: on(30) }))
            .toEqual([ { kind: "update", attributeId: "l", name: START, value: "30m" } ]);

        expect(planDefaults([], {
            priority: "high", tracksOngoingProgress: true, group: " Work ", snooze: minutes(90)
        })).toEqual([
            { kind: "add", name: "notificationGroup", value: "Work" },
            { kind: "add", name: "reminder:snooze", value: "1h30m" },
            { kind: "add", name: "reminder:priority", value: "high" },
            { kind: "add", name: "reminder:trackOngoingProgress", value: "" }
        ]);
    });

    it("remove the note's own group and snooze, and write empty ones over a parent's", () => {
        const ownValues = [
            calendarOwn("notificationGroup", "Work", "g"),
            calendarOwn("reminder:snooze", "30m", "s")
        ];
        expect(planDefaults(ownValues, { group: "", snooze: null })).toEqual([
            { kind: "remove", attributeId: "g" },
            { kind: "remove", attributeId: "s" }
        ]);

        const fromParent = [
            inherited("notificationGroup", "Home"), inherited("reminder:snooze", "1h")
        ];
        expect(planDefaults(fromParent, { group: "", snooze: null })).toEqual([
            { kind: "add", name: "notificationGroup", value: "" },
            { kind: "add", name: "reminder:snooze", value: "" }
        ]);

        // A snooze that reads the same stays, and a wrong one is replaced.
        expect(planDefaults([ calendarOwn("reminder:snooze", "90m") ], { snooze: minutes(90) }))
            .toEqual([]);
        expect(planDefaults([ calendarOwn("reminder:snooze", "soon", "w") ], { snooze: null }))
            .toEqual([ { kind: "remove", attributeId: "w" } ]);
    });
});

describe("the longhand of another class", () => {
    const DUE = getReminderClass("due");
    const LEAD = "due:notifyBeforeStart";

    it("is read from the labels of its class and the group, each with its role", () => {
        const other = buildNote({ title: "Landlord" });
        const list = buildNote({
            title: "Bills",
            "#due(inheritable)": "",
            "#due:notifyBeforeStart(inheritable)": "1d",
            "#reminder(inheritable)": "off",
            children: [ {
                title: "Rent",
                "#dueDate": "2026-12-25",
                "#due:priority": "high",
                "#due:trackOngoingProgress": "",
                "#due:notifyInAdvance": "2d",
                "#reminder": "2026-12-20",
                "#reminder:priority": "low",
                "#notificationGroup": "Home",
                "~due": other.noteId
            } ]
        });
        const task = froca.notes[list.getChildNoteIds()[0] ?? ""];
        const rolesOf = (labels: ReminderLabel[]) =>
            labels.map(({ name, role, isOwned }) => [ name, role, isOwned ]);
        const labels = readReminderLabels(task, DUE);
        expect(rolesOf(labels)).toEqual([
            [ "due:priority", "priority", true ],
            [ "notificationGroup", "group", true ],
            [ "due", "flag", false ],
            [ LEAD, "notifyBeforeStart", false ]
        ]);
        expect(rolesOf(readReminderLabels(task)).map(([ name ]) => name))
            .toEqual([ "reminder", "reminder:priority", "notificationGroup", "reminder" ]);
        expect(rolesOf(readReminderDefaultLabels(list, DUE)))
            .toEqual([ [ "due", "flag", true ], [ LEAD, "notifyBeforeStart", true ] ]);

        expect(readEventReminder(labels, true, DUE)).toEqual({
            start: { isOn: true, leadTime: { days: 1, minutes: 0 }, lock: "inherited",
                blocker: null },
            end: { isOn: false, leadTime: null, lock: null, blocker: "no-end" },
            priority: "high", tracksOngoingProgress: false, asksForReschedule: false
        });
        expect(readReminderDefaults(labels, DUE)).toMatchObject({ group: "Home", snooze: null });
        // The flag of `reminder` is off for the task, which says nothing of its due date.
        expect(isLonghandOn(readReminderLabels(task))).toBe(false);
        // An old name counts for the class that has it.
        const event = buildNote({
            title: "Move out", "#reminder": "", "#reminder:notifyInAdvance": "15m"
        });
        expect(rolesOf(readReminderLabels(event))).toEqual([ [ "reminder", "flag", true ],
            [ "reminder:notifyInAdvance", "notifyBeforeStart", true ] ]);
    });

    it("is switched on and off under its own names, without the parts that it lacks", () => {
        const everything = draft({ start: on(60), end: on(5), priority: "low",
            tracksOngoingProgress: true, asksForReschedule: true });
        // The end stays out, also for a caller that says that the event has one.
        expect(planReminderWrites([], everything, true, false, DUE)).toEqual([
            { kind: "add", name: LEAD, value: "1h" },
            { kind: "add", name: "due:priority", value: "low" },
            { kind: "add", name: "due:askForReschedule", value: "" },
            { kind: "add", name: "due", value: "" }
        ]);
        expect(planDescriptionWrites([], " Second stage ", DUE))
            .toEqual([ { kind: "add", name: "due:description", value: "Second stage" } ]);

        const owned = [ own("due", "", "flag"), own(LEAD, "1h", "lead"),
            own("due:priority", "low", "priority"), own("notificationGroup", "Home", "group") ];
        const endOnly = draft({ end: on(0) });
        expect(planReminderWrites(owned, endOnly, true, false, DUE)).toEqual([
            { kind: "remove", attributeId: "flag" }, { kind: "remove", attributeId: "lead" },
            { kind: "remove", attributeId: "priority" }
        ]);
        expect(planReminderWrites([ inherited("due") ], draft({}), false, false, DUE))
            .toEqual([ { kind: "add", name: "due", value: "off" } ]);
        expect(planReminderWrites([ own("due", "off", "off"), inherited("due") ],
            draft({ start: on(0) }), false, false, DUE))
            .toEqual([ { kind: "remove", attributeId: "off" } ]);
        expect(planReminderWrites([ own("due") ], draft({}), false, true, DUE))
            .toEqual([ { kind: "add", name: LEAD, value: "off" } ]);
    });

    it("is a default of a list by its flag alone, which leaves the labels of `reminder`", () => {
        const current = (labels: ReminderLabel[]) =>
            toReminderDefaultsDraft(readReminderDefaults(labels, DUE), null);
        const switchTo = (labels: ReminderLabel[], isOn: boolean, end = offAt(0)) => {
            const shown = current(labels);
            return planReminderDefaultWrites(labels,
                { ...shown, start: { ...shown.start, isOn }, end }, DUE);
        };
        expect(switchTo([], true)).toEqual([ { kind: "add", name: "due", value: "" } ]);
        expect(switchTo([ calendarOwn("due", "", "flag"), calendarOwn(LEAD, "1d") ], false))
            .toEqual([ { kind: "remove", attributeId: "flag" } ]);
        expect(switchTo([ calendarOwn(LEAD, "1d") ], true))
            .toEqual([ { kind: "add", name: "due", value: "" } ]);
        // An end that is on switches nothing on, as the class has none.
        expect(switchTo([], false, on(0))).toEqual([]);
        expect(planReminderDefaultWrites([], defaultsDraft({ start: on(0), group: "Bills",
            snooze: minutes(5) }), DUE)).toEqual([
            { kind: "add", name: "notificationGroup", value: "Bills" },
            { kind: "add", name: "due:snooze", value: "5m" },
            { kind: "add", name: "due", value: "" }
        ]);
    });
});

describe("writeReminderDefaults", () => {
    /**
     * Makes `server.put` store each label on `note` in Froca, as the server and the sync would,
     * the first one once `firstRequest()` settles.
     */
    function storeLabels(note: FNote, firstRequest: () => Promise<void>) {
        const sent: unknown[][] = [];
        const put = vi.spyOn(server, "put").mockImplementation((async (
            _url: string, data?: object
        ) => {
            const { name, value, isInheritable } = data as {
                name: string; value: string; isInheritable: boolean
            };
            sent.push([ name, value, isInheritable ]);
            if (sent.length === 1) {
                await firstRequest();
            }
            const attributeId = `${note.noteId}stored${sent.length}`;
            froca.attributes[attributeId] = new FAttribute(froca, {
                attributeId, noteId: note.noteId, type: "label", name, value,
                position: sent.length, isInheritable
            });
            note.attributes.push(attributeId);
        }) as typeof server.put);
        return { sent, put };
    }

    const switchOn = (edge: "start" | "end") => (current: ReminderDefaultsDraft) => {
        const changed = { ...current };
        changed[edge] = { ...current[edge], isOn: true };
        return changed;
    };

    it("adds inheritable labels, each call planned from what the one before left", async () => {
        const calendar = buildNote({ title: "Birthdays" });
        let release = () => {};
        const { sent, put } = storeLabels(calendar, () => new Promise((resolve) => {
            release = resolve;
        }));
        const wait = vi.spyOn(ws, "waitForMaxKnownEntityChangeId").mockResolvedValue(undefined);

        const first = writeReminderDefaults(calendar, switchOn("start"));
        const second = writeReminderDefaults(calendar, switchOn("end"));
        await vi.waitFor(() => expect(sent).toHaveLength(1));
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(sent).toHaveLength(1);

        release();
        await Promise.all([ first, second ]);
        expect(sent).toEqual([
            [ "reminder", "", true ],
            [ "reminder:notifyBeforeEnd", "on", true ]
        ]);
        expect(wait).toHaveBeenCalledTimes(2);
        put.mockRestore();
        wait.mockRestore();
    });

    it("writes the labels of the class that it is given", async () => {
        const list = buildNote({ title: "Bills", "#reminder(inheritable)": "" });
        const { sent, put } = storeLabels(list, () => Promise.resolve());
        const wait = vi.spyOn(ws, "waitForMaxKnownEntityChangeId").mockResolvedValue(undefined);
        await writeReminderDefaults(list, switchOn("start"), getReminderClass("due"));
        expect(sent).toEqual([ [ "due", "", true ] ]);
        put.mockRestore();
        wait.mockRestore();
    });

    it("goes on with the next call after a request fails", async () => {
        const calendar = buildNote({ title: "Holidays" });
        const { sent, put } = storeLabels(calendar, () => Promise.reject(new Error("offline")));
        const wait = vi.spyOn(ws, "waitForMaxKnownEntityChangeId").mockResolvedValue(undefined);

        await expect(writeReminderDefaults(calendar, switchOn("start"))).resolves.toBeUndefined();
        await writeReminderDefaults(calendar, switchOn("start"));
        expect(sent).toEqual([ [ "reminder", "", true ], [ "reminder", "", true ] ]);
        expect(calendar.getOwnedLabels("reminder")).toHaveLength(1);
        put.mockRestore();
        wait.mockRestore();
    });
});

let nextAttributeId = 0;

/** A label that the note owns. */
function own(name: string, value = "", attributeId = `own${++nextAttributeId}`): ReminderLabel {
    return {
        attributeId, name, role: roleOf(name), value, isInheritable: false, isOwned: true
    };
}

/** An inheritable label that the calendar owns. */
function calendarOwn(name: string, value = "", attributeId?: string): ReminderLabel {
    return { ...own(name, value, attributeId), isInheritable: true };
}

/** A label that reaches the note from its calendar. */
function inherited(name: string, value = ""): ReminderLabel {
    const attributeId = `inherited${++nextAttributeId}`;
    return {
        attributeId, name, role: roleOf(name), value, isInheritable: true, isOwned: false
    };
}

/** The role of a label of either class. */
function roleOf(name: string): ReminderLabelRole {
    if (name === "notificationGroup") {
        return "group";
    }
    const [ , parameter ] = name.split(":");
    if (parameter === "notifyInAdvance") {
        return "notifyBeforeStart";
    }
    return parameter ? parameter as ReminderParameter : "flag";
}

function minutes(count: number) {
    return { days: 0, minutes: count };
}

/** An edge that is on, `count` minutes before its time. */
function on(count: number): EdgeDraft {
    return { isOn: true, leadTime: minutes(count) };
}

/** An edge that is off, with a lead time of `count` minutes. */
function offAt(count: number): EdgeDraft {
    return { isOn: false, leadTime: minutes(count) };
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

/** A draft of defaults with everything off, as `draft()`, without a group or a snooze. */
function defaultsDraft(changes: Partial<ReminderDefaultsDraft>): ReminderDefaultsDraft {
    return { ...draft({}), group: "", snooze: null, ...changes };
}

function plan(labels: ReminderLabel[], changes: Partial<ReminderDraft>, hasEnd = true) {
    return planReminderWrites(labels, draft(changes), hasEnd);
}

/** The writes of the defaults that `labels` give, with `changes` made to them. */
function planDefaults(labels: ReminderLabel[], changes: Partial<ReminderDefaultsDraft>) {
    const current = toReminderDefaultsDraft(readReminderDefaults(labels), null);
    return planReminderDefaultWrites(labels, { ...current, ...changes });
}

/** The writes that switch one notification of the defaults on or off, as the dropdown does. */
function planSwitch(labels: ReminderLabel[], edge: "start" | "end", isOn: boolean) {
    const current = toReminderDefaultsDraft(readReminderDefaults(labels), null);
    current[edge] = { ...current[edge], isOn };
    return planReminderDefaultWrites(labels, current);
}
