import { formatReminderDuration } from "@triliumnext/commons/src/lib/reminders/durations.js";
import {
    EVENT_TREE_FIXTURES
} from "@triliumnext/commons/src/lib/reminders/event_date_fixtures.js";
import { parseLocalDateTime } from "@triliumnext/commons/src/lib/reminders/local_time.js";
import {
    getLastOccurrence,
    parseSimpleRule,
    type SimpleRule,
    withExceptions
} from "@triliumnext/commons/src/lib/reminders/recurrence_rules.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import BAttribute from "../../becca/entities/battribute.js";
import BBranch from "../../becca/entities/bbranch.js";
import {
    makeBranch,
    makeLabel,
    makeNote,
    makeRelation,
    resetTree,
    toUtcDate
} from "../../test/reminder_fixtures.js";
import {
    type KeptLastOccurrences,
    LastOccurrenceMemo,
    lastOccurrences,
    MAX_REMINDERS_PER_KIND,
    readAllDayTime,
    readLocatedReminders,
    readNoteReminders,
    readSourceDefinitions,
    type ReminderDefinition,
    type ReminderLocator,
    walkReminderNote
} from "./definitions.js";
import {
    type ActivationKind,
    getActivationAttributeId,
    getReminderKey,
    getReminderNotificationId
} from "./identity.js";

const SETTINGS = { zone: "Europe/Bucharest", allDayTime: "09:00" };
const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.UTC(2026, 0, 1);
const T1 = T0 + DAY;
const T2 = T0 + 2 * DAY;
const T3 = T0 + 3 * DAY;
const NO_LEAD = { days: 0, minutes: 0 };

beforeEach(() => {
    resetTree();
});

describe("which notes have reminders", () => {
    it("skips a missing note, a note hidden completely, a template and an archived note", () => {
        makeNote("_hidden");
        makeNote("onlyHidden", { parents: [ "_hidden" ] });
        makeNote("_lbBookmarks", { parents: [ "_hidden" ] });
        makeNote("bookmarked", { parents: [ "root", "_lbBookmarks" ] });
        makeNote("template");
        makeNote("fromTemplate");
        makeNote("archive");
        makeNote("archived", { parents: [ "archive" ] });
        for (const noteId of [ "onlyHidden", "bookmarked", "template", "fromTemplate",
            "archived" ]) {
            makeLabel(noteId, "reminder", "2026-12-16 09:00", T0);
        }
        makeLabel("template", "template", "", T0);
        makeRelation("fromTemplate", "template", "template", T0);
        makeLabel("archive", "archived", "", T0, { isInheritable: true });

        expect(read("missing").skipped).toBe("missing");
        expect(read("onlyHidden").skipped).toBe("hidden");
        expect(read("template").skipped).toBe("template");
        expect(read("archived").skipped).toBe("archived");
        for (const noteId of [ "bookmarked", "fromTemplate" ]) {
            expect(read(noteId).skipped, noteId).toBeNull();
            expect(read(noteId).reminders.map(({ start }) => start), noteId)
                .toEqual([ "2026-12-16T09:00" ]);
        }
    });

    it("skips a note in a group of templates past its limits", () => {
        const ring = Array.from({ length: 51 }, (_, index) => `ring${index}`);
        for (const noteId of ring) {
            makeNote(noteId);
        }
        for (const [ index, noteId ] of ring.entries()) {
            makeRelation(noteId, "template", ring[(index + 1) % ring.length], T0);
        }
        makeLabel("ring0", "reminder", "2026-12-16", T0);

        expect(read("ring0")).toEqual({ reminders: [], faults: [], skipped: "unread" });
    });
});

describe("the longhand reminder", () => {
    it("reads the dates of a calendar entry, renamed ones among them, with the inherited flag",
        () => {
        calendar();
        makeNote("entry", { parents: [ "calendar" ] });
        makeLabel("entry", "startDate", "2026-12-16", T0);
        makeLabel("entry", "startTime", "9:00", T0);
        makeLabel("entry", "endTime", "10:30", T0);
        makeLabel("entry", "recurrence", " rrule:FREQ=WEEKLY;INTERVAL=2 ", T0);
        makeLabel("entry", "reminder:description", "Stand-up", T0);
        makeLabel("calendar", "notificationGroup", "Work", T0, { isInheritable: true });
        makeNote("renamed", { parents: [ "calendar" ] });
        makeLabel("renamed", "calendar:startDate", "due", T0);
        makeLabel("renamed", "due", "2026-12-20", T0);
        makeLabel("renamed", "startDate", "2026-12-01", T0);

        const [ entry ] = read("entry").reminders;
        const key = getReminderKey({ anchorId: null, start: "2026-12-16T09:00",
            recurrence: "rrule:FREQ=WEEKLY;INTERVAL=2", leadTime: NO_LEAD, end: null });
        expect(entry).toMatchObject({
            noteId: "entry",
            key,
            notificationId: getReminderNotificationId({ noteId: "entry", key,
                zone: SETTINGS.zone, allDayTime: null }),
            shorthandAttributeId: null,
            start: "2026-12-16T09:00",
            recurrence: "rrule:FREQ=WEEKLY;INTERVAL=2",
            description: "Stand-up",
            group: "Work",
            anchorId: null,
            snooze: null,
            asksForReschedule: false,
            tracksOngoingProgress: false
        });
        expect(entry.schedule).toMatchObject({ isAllDay: false, leadTime: NO_LEAD,
            lastOccurrence: Infinity });
        expect(entry.schedule.end ?? 0).toBe(entry.schedule.start + 90);

        const [ renamed ] = read("renamed").reminders;
        expect(renamed.start).toBe("2026-12-20");
        expect(renamed.notificationId).toBe(getReminderNotificationId({ noteId: "renamed",
            key: renamed.key, zone: SETTINGS.zone, allDayTime: "09:00" }));
        expect(renamed.schedule.lastOccurrence).toBe(renamed.schedule.start);
    });

    it("gives one reminder per lead time, and a fault for one that cannot be read", () => {
        calendar();
        makeLabel("calendar", "reminder:notifyBeforeStart", "1d", T0, { isInheritable: true });
        makeNote("entry", { parents: [ "calendar" ] });
        makeLabel("entry", "startDate", "2026-12-16", T0);
        makeLabel("entry", "reminder:notifyBeforeStart", "0m", T0);
        makeLabel("entry", "reminder:notifyBeforeStart", "2 hours", T1);
        makeLabel("entry", "reminder:notifyBeforeStart", "0m", T0);
        makeRelation("entry", "author", "calendar", T3);
        makeNote("plain", { parents: [ "calendar" ] });
        makeLabel("plain", "startDate", "2026-12-16", T0);
        makeLabel("calendar", "reminder:notifyBeforeStart", "soon", T2, { isInheritable: true });

        const { reminders, faults } = read("entry");
        expect(reminders.map(({ schedule }) => schedule.leadTime)).toEqual([
            { days: 0, minutes: 0 }, { days: 1, minutes: 0 }
        ]);
        expect(faults).toEqual([
            { code: "unreadable", writtenAtMs: T1 },
            { code: "unreadable", writtenAtMs: null }
        ]);
        expect(reminders.every(({ effectiveSinceMs }) => effectiveSinceMs === T0)).toBe(true);
        // A fault only in labels that reach the note from another note has no date of its own.
        expect(read("plain").faults).toEqual([
            { code: "unreadable", writtenAtMs: null }
        ]);
    });

    it("lets the note's own false switch off an inherited flag", () => {
        calendar();
        makeLabel("calendar", "reminder:askForReschedule", "", T0, { isInheritable: true });
        makeLabel("calendar", "reminder:trackOngoingProgress", "true", T0,
            { isInheritable: true });
        makeLabel("calendar", "reminder:snooze", "1h", T0, { isInheritable: true });
        makeNote("entry", { parents: [ "calendar" ] });
        makeLabel("entry", "startDate", "2026-12-16", T0);
        makeLabel("entry", "reminder:askForReschedule", "False", T0);
        makeNote("other", { parents: [ "calendar" ] });
        makeLabel("other", "startDate", "2026-12-16", T0);

        expect(read("entry").reminders[0]).toMatchObject({ asksForReschedule: false,
            tracksOngoingProgress: true, snooze: { days: 0, minutes: 60 } });
        expect(read("other").reminders[0].asksForReschedule).toBe(true);
    });

    it("is off wherever an off comes from, in both orders of position", () => {
        calendar();
        makeNote("offFirst", { parents: [ "calendar" ] });
        makeLabel("offFirst", "reminder", " OFF ", T0, { position: 1 });
        makeLabel("offFirst", "reminder", "", T0, { position: 2 });
        makeNote("offLast", { parents: [ "calendar" ] });
        makeLabel("offLast", "reminder", "", T0, { position: 1 });
        makeLabel("offLast", "reminder", "off", T0, { position: 2 });
        makeNote("folder", { parents: [ "calendar" ] });
        makeLabel("folder", "reminder", "off", T0, { isInheritable: true });
        makeNote("below", { parents: [ "folder" ] });
        makeLabel("below", "reminder", "2026-12-18 08:00", T0);
        for (const noteId of [ "offFirst", "offLast", "below" ]) {
            makeLabel(noteId, "startDate", "2026-12-16", T0);
        }

        expect(read("offFirst").reminders).toEqual([]);
        expect(read("offLast").reminders).toEqual([]);
        expect(read("below").reminders.map(({ start }) => start)).toEqual([ "2026-12-18T08:00" ]);
    });

    it("needs a start date, and reports dates, a rule and a snooze that it cannot use", () => {
        calendar();
        makeNote("noDate", { parents: [ "calendar" ] });
        makeNote("badDate", { parents: [ "calendar" ] });
        makeLabel("badDate", "startDate", "2026-02-30", T2);
        makeNote("badRule", { parents: [ "calendar" ] });
        makeLabel("badRule", "startDate", "2026-12-16", T0);
        makeLabel("badRule", "recurrence", "RRULE:FREQ=HOURLY", T3);
        makeNote("badSnooze", { parents: [ "calendar" ] });
        makeLabel("badSnooze", "startDate", "2026-12-16", T0);
        makeLabel("badSnooze", "reminder:snooze", "0m", T1);
        makeNote("template");
        makeLabel("template", "startTime", "25:00", T3);
        makeNote("fromTemplate", { parents: [ "calendar" ] });
        makeLabel("fromTemplate", "startDate", "2026-12-16", T0);
        makeRelation("fromTemplate", "template", "template", T0);

        expect(read("noDate")).toEqual({ reminders: [], faults: [], skipped: null });
        expect(read("badDate").faults).toEqual([ { code: "unreadable", writtenAtMs: T2 } ]);
        expect(read("badRule").faults).toEqual([ { code: "unsupported", writtenAtMs: T3 } ]);
        expect(read("badSnooze").faults).toEqual([ { code: "unreadable", writtenAtMs: T1 } ]);
        expect(read("fromTemplate").faults).toEqual([ { code: "unreadable", writtenAtMs: T0 } ]);
        for (const noteId of [ "badDate", "badRule", "badSnooze", "fromTemplate" ]) {
            expect(read(noteId).reminders, noteId).toEqual([]);
        }
    });
});

describe("shorthand reminders", () => {
    it("count only on the note that owns them, up to 50, and one per key", () => {
        makeNote("parent");
        makeLabel("parent", "reminder", "2026-12-16 09:00", T0, { isInheritable: true });
        makeNote("child", { parents: [ "parent" ] });
        makeLabel("child", "reminder", "2026-12-17T10:00 -> 11:00 notifyBeforeStart=1h snooze=5m "
            + "anchorId=a1 askForReschedule trackOngoingProgress | Call", T0);
        makeLabel("child", "reminder", "2026-12-17T10:00 notifyBeforeStart=1h anchorId=a1", T0);

        expect(read("parent").reminders).toHaveLength(1);
        const reminders = read("child").reminders;
        expect(reminders).toHaveLength(1);
        expect(reminders[0]).toMatchObject({
            start: "2026-12-17T10:00",
            anchorId: "a1",
            description: "Call",
            snooze: { days: 0, minutes: 5 },
            asksForReschedule: true,
            tracksOngoingProgress: true,
            schedule: { leadTime: { days: 0, minutes: 60 } }
        });
        expect(reminders[0].shorthandAttributeId).not.toBeNull();

        makeNote("many");
        for (let index = 0; index <= MAX_REMINDERS_PER_KIND; index++) {
            const day = String(1 + (index % 28)).padStart(2, "0");
            const month = String(1 + Math.floor(index / 28)).padStart(2, "0");
            makeLabel("many", "reminder", `2027-${month}-${day}`, T0);
        }
        expect(read("many").reminders).toHaveLength(MAX_REMINDERS_PER_KIND);
    });

    it("keep the first of two labels with the same start, whatever their ends", () => {
        makeNote("note");
        makeLabel("note", "reminder", "2026-12-01 10:00 -> 11:00", T0);
        makeLabel("note", "reminder", "2026-12-01 10:00 -> 12:00", T0);
        makeLabel("note", "reminder", "2026-12-01 10:30 -> 12:00", T0);

        expect(read("note").reminders.map(({ schedule }) => [ schedule.start, schedule.end ]))
            .toEqual([
                [ local("2026-12-01T10:00"), local("2026-12-01T11:00") ],
                [ local("2026-12-01T10:30"), local("2026-12-01T12:00") ]
            ]);
    });

    it("reports a value that cannot be read and a rule that is not supported", () => {
        makeNote("note");
        makeLabel("note", "reminder", "tomorrow", T1);
        makeLabel("note", "reminder", "2026-12-16 RRULE:FREQ=HOURLY", T2);
        makeLabel("note", "reminder", "2026-12-16", T0);

        const { reminders, faults } = read("note");
        expect(reminders.map(({ start }) => start)).toEqual([ "2026-12-16" ]);
        expect(faults).toEqual([
            { code: "unreadable", writtenAtMs: T1 },
            { code: "unsupported", writtenAtMs: T2 }
        ]);
    });
});

describe("the notifications about the start and the end", () => {
    it("gives the start at its time without a label, the end nothing, and one per label", () => {
        calendar();
        makeNote("entry", { parents: [ "calendar" ] });
        meeting("entry");
        expect(edges("entry")).toEqual([ "start 0m" ]);

        makeLabel("entry", "reminder:notifyBeforeEnd", "on", T0);
        makeLabel("entry", "reminder:notifyBeforeEnd", "10m", T0);
        makeLabel("entry", "reminder:notifyBeforeStart", "1d", T0);
        expect(edges("entry")).toEqual([ "start 1d", "end 0m", "end 10m" ]);
    });

    it("reads the alias and the new name as one list in the order of the walk", () => {
        calendar();
        makeLabel("calendar", "reminder:notifyInAdvance", "2d", T0, { isInheritable: true });
        makeNote("entry", { parents: [ "calendar" ] });
        makeLabel("entry", "startDate", "2027-03-16", T0);
        makeLabel("entry", "reminder:notifyInAdvance", "1h", T0);
        makeLabel("entry", "reminder:notifyBeforeStart", " ", T0);
        makeLabel("entry", "reminder:notifyBeforeStart", "60m", T0);
        expect(edges("entry")).toEqual([ "start 60m", "start 0m", "start 2d" ]);

        makeNote("note");
        makeLabel("note", "reminder", "2027-03-16 notifyInAdvance=1d", T0);
        makeLabel("note", "reminder", "2027-03-16 notifyBeforeStart=1d | Other", T0);
        expect(read("note").reminders.map(({ description }) => description)).toEqual([ null ]);
    });

    it("lets an off of an edge win wherever it comes from, and reads no other label of it", () => {
        calendar();
        makeLabel("calendar", "reminder:notifyBeforeEnd", "on", T0, { isInheritable: true });
        makeNote("ownOff", { parents: [ "calendar" ] });
        meeting("ownOff");
        makeLabel("ownOff", "reminder:notifyBeforeEnd", "soon", T1);
        makeLabel("ownOff", "reminder:notifyBeforeEnd", " OFF ", T0);
        makeNote("offFirst", { parents: [ "calendar" ] });
        meeting("offFirst");
        makeLabel("offFirst", "reminder:notifyBeforeStart", "off", T0);
        makeLabel("offFirst", "reminder:notifyBeforeStart", "1d", T0);
        makeNote("folder", { parents: [ "calendar" ] });
        makeLabel("folder", "reminder:notifyBeforeStart", "off", T0, { isInheritable: true });
        makeNote("inheritedOff", { parents: [ "folder" ] });
        meeting("inheritedOff");
        makeLabel("inheritedOff", "reminder:notifyBeforeStart", "1d", T0);
        makeNote("pastFifty", { parents: [ "calendar" ] });
        makeLabel("pastFifty", "startDate", "2027-03-16", T0);
        for (let minutes = 1; minutes <= MAX_REMINDERS_PER_KIND; minutes++) {
            makeLabel("pastFifty", "reminder:notifyBeforeStart", `${minutes}m`, T0);
        }
        makeLabel("pastFifty", "reminder:notifyBeforeStart", "off", T0);

        expect([ edges("ownOff"), read("ownOff").faults ]).toEqual([ [ "start 0m" ], [] ]);
        expect(edges("offFirst")).toEqual([ "end 0m" ]);
        expect(edges("inheritedOff")).toEqual([ "end 0m" ]);
        expect(read("pastFifty")).toEqual({ reminders: [], faults: [], skipped: null });
    });

    it("reports a notice that does not read, and reads no label of the end without an end", () => {
        calendar();
        makeNote("entry", { parents: [ "calendar" ] });
        meeting("entry");
        makeLabel("entry", "reminder:notifyBeforeStart", "soon", T1);
        makeLabel("entry", "reminder:notifyBeforeEnd", "true", T2);
        makeLabel("entry", "reminder:notifyBeforeEnd", "5m", T0);
        makeNote("noEnd", { parents: [ "calendar" ] });
        makeLabel("noEnd", "startDate", "2027-03-16", T0);
        makeLabel("noEnd", "startTime", "10:00", T0);
        makeLabel("noEnd", "reminder:notifyBeforeEnd", "true", T0);
        makeNote("none", { parents: [ "calendar" ] });
        makeLabel("none", "startDate", "2027-03-16", T0);
        makeLabel("none", "reminder:notifyBeforeStart", "off", T0);

        expect(edges("entry")).toEqual([ "end 5m" ]);
        expect(read("entry").faults).toEqual([
            { code: "unreadable", writtenAtMs: T1 }, { code: "unreadable", writtenAtMs: T2 }
        ]);
        expect([ edges("noEnd"), read("noEnd").faults ]).toEqual([ [ "start 0m" ], [] ]);
        expect(read("none")).toEqual({ reminders: [], faults: [], skipped: null });
    });

    it.each([
        [ "2027-03-16 10:00", null, null ],
        [ "2027-03-16 10:00 -> 11:30", "2027-03-16T11:30", "2027-03-16T11:30" ],
        [ "2027-03-16 23:00 -> 01:00", "2027-03-17T01:00", "2027-03-17T01:00" ],
        [ "2027-03-16 10:00 -> 2027-03-18", "2027-03-19T00:00", "2027-03-19T00:00" ],
        [ "2027-03-16 10:00 -> 10:00", null, "2027-03-16T10:00" ],
        [ "2027-03-16", null, "2027-03-17" ],
        [ "2027-03-16 -> 2027-03-16", null, "2027-03-17" ],
        [ "2027-03-16 -> 2027-03-18", "2027-03-18", "2027-03-19" ],
        [ "2027-03-16 -> 2027-03-18 17:00", "2027-03-18", "2027-03-19" ],
        [ "2027-03-16 -> 17:00", null, "2027-03-17" ]
    ])("reads %s with the anchor of its end, and the end of both definitions",
        (dates, anchor, end) => {
            makeNote("note");
            makeLabel("note", "reminder", `${dates} notifyBeforeEnd=on`, T0);
            const reminders = read("note").reminders;
            const keyOf = (endAnchor: string | null) => getReminderKey({ anchorId: null,
                start: reminders[0].start, recurrence: null, leadTime: NO_LEAD, end: endAnchor });

            expect(reminders.map(({ key }) => key))
                .toEqual(anchor ? [ keyOf(null), keyOf(anchor) ] : [ keyOf(null) ]);
            for (const { schedule } of reminders) {
                expect(schedule.end).toBe(end === null ? null : local(end));
            }
        });

    it("marks both definitions of a source that notifies about the end", () => {
        const cases: [ string, string[] ][] = [
            [ "2027-03-16 10:00 -> 11:00 notifyBeforeEnd=10m", [ "start true", "end true" ] ],
            [ "2027-03-16 10:00 -> 11:00", [ "start false" ] ],
            [ "2027-03-16 10:00 notifyBeforeEnd=10m", [ "start false" ] ],
            [ "2027-03-16 10:00 -> 11:00 notifyBeforeStart=off notifyBeforeEnd", [ "end true" ] ],
            [ "2027-03-16 10:00 -> 11:00 notifyBeforeStart=off", [] ]
        ];
        for (const [ index, [ value, expected ] ] of cases.entries()) {
            makeNote(`note${index}`);
            makeLabel(`note${index}`, "reminder", value, T0);
            expect(read(`note${index}`).faults, value).toEqual([]);
            expect(marks(`note${index}`), value).toEqual(expected);
        }

        calendar();
        makeNote("trip", { parents: [ "calendar" ] });
        makeLabel("trip", "startDate", "2027-03-20", T0);
        makeLabel("trip", "endDate", "2027-03-27", T0);
        makeLabel("trip", "reminder:notifyBeforeEnd", "on", T0);
        expect(marks("trip")).toEqual([ "start true", "end true" ]);
        expect(read("trip").reminders[1].key).toBe(getReminderKey({ anchorId: null,
            start: "2027-03-20", recurrence: null, leadTime: NO_LEAD, end: "2027-03-27" }));
    });

    it("reads the priority of a shorthand, and the first one of the longhand", () => {
        calendar();
        makeLabel("calendar", "reminder:priority", "HIGH", T0, { isInheritable: true });
        makeNote("inherited", { parents: [ "calendar" ] });
        makeLabel("inherited", "startDate", "2027-03-16", T0);
        makeLabel("inherited", "reminder", "2027-03-18 priority=low", T0);
        makeNote("empty", { parents: [ "calendar" ] });
        makeLabel("empty", "startDate", "2027-03-16", T0);
        makeLabel("empty", "reminder:priority", "", T0);
        makeNote("plain");
        makeLabel("plain", "reminder", "2027-03-18", T0);
        makeNote("bad", { parents: [ "calendar" ] });
        makeLabel("bad", "startDate", "2027-03-16", T0);
        makeLabel("bad", "reminder:priority", "urgent", T1);
        makeLabel("bad", "reminder", "2027-03-18", T0);

        expect(priorities("inherited")).toEqual([ "high", "low" ]);
        expect(priorities("empty")).toEqual([ "medium" ]);
        expect(priorities("plain")).toEqual([ "medium" ]);
        const bad = read("bad");
        expect(bad.faults).toEqual([ { code: "unreadable", writtenAtMs: T1 } ]);
        expect(bad.reminders.map(({ start, priority }) => `${start} ${priority}`))
            .toEqual([ "2027-03-18 medium" ]);
    });

    it("keeps the key with another priority", () => {
        makeNote("note");
        makeLabel("note", "startDate", "2027-03-16", T0);
        makeLabel("note", "reminder", "", T0);
        const priority = makeLabel("note", "reminder:priority", "low", T0);
        const [ before ] = read("note").reminders;

        priority.value = "high";
        const [ after ] = read("note").reminders;
        expect([ after.key, after.priority ]).toEqual([ before.key, "high" ]);
    });
});

describe("recurrence exceptions", () => {
    it("skip their dates in the longhand's schedule, changing neither key nor effectiveSince",
        () => {
        calendar();
        makeNote("entry", { parents: [ "calendar" ] });
        makeLabel("entry", "startDate", "2026-12-14", T0);
        makeLabel("entry", "startTime", "09:00", T0);
        makeLabel("entry", "recurrence", "RRULE:FREQ=DAILY;COUNT=3", T0);
        const [ before ] = read("entry").reminders;

        makeLabel("entry", "recurrenceException", "2026-12-16", T2);
        makeLabel("entry", "recurrenceException", "not a date", T2);
        const [ after ] = read("entry").reminders;
        expect(after.schedule.rule?.exceptions)
            .toEqual(new Set([ local("2026-12-16") / (24 * 60) ]));
        expect(after.schedule.lastOccurrence).toBe(local("2026-12-15T09:00"));
        expect([ after.key, after.effectiveSinceMs ])
            .toEqual([ before.key, before.effectiveSinceMs ]);
    });

    it("do nothing without a rule, nor to a shorthand", () => {
        makeNote("note");
        makeLabel("note", "startDate", "2026-12-14", T0);
        makeLabel("note", "reminder", "", T0);
        makeLabel("note", "reminder", "2026-12-14 RRULE:FREQ=DAILY", T0);
        makeLabel("note", "recurrenceException", "2026-12-15", T0);
        expect(read("note").reminders.map(({ schedule }) => schedule.rule?.exceptions ?? null))
            .toEqual([ null, null ]);
    });
});

describe("effectiveSince", () => {
    it("is the newest of the reminder's rows, each by the way that carried it first", () => {
        calendar(T1);
        makeNote("entry", { parents: [ "calendar" ], dateMs: T2 });
        makeLabel("entry", "startDate", "2026-12-16", T0);
        // The flag of the calendar reaches the clone directly and through a folder.
        makeNote("folder", { parents: [ "calendar" ], dateMs: T0 });
        makeNote("clone", { parents: [ "calendar" ], dateMs: T1 });
        makeBranch("clone", "folder", T3);
        makeLabel("clone", "startDate", "2026-12-16", T0);
        makeNote("template");
        makeLabel("template", "startDate", "2026-12-16", T0);
        makeNote("fromTemplate", { parents: [ "calendar" ], dateMs: T0 });
        makeRelation("fromTemplate", "template", "template", T3);

        expect(since("entry")).toBe(T2);
        expect(since("clone")).toBe(T1);
        expect(since("fromTemplate")).toBe(T3);
    });

    it("counts every #reminder for the longhand, and each record for its own kinds", () => {
        calendar();
        makeNote("entry", { parents: [ "calendar" ] });
        makeLabel("entry", "startDate", "2026-12-16", T0);
        makeLabel("entry", "reminder", "2026-12-18", T0);
        expect(sinces("entry")).toEqual([ T0, T0 ]);

        record("entry", "longhand", T1);
        expect(sinces("entry")).toEqual([ T1, T0 ]);
        record("entry", "all", T2);
        expect(sinces("entry")).toEqual([ T2, T2 ]);
        makeLabel("entry", "reminder", "2026-12-19", T3);
        expect(sinces("entry")).toEqual([ T3, T2, T3 ]);

        makeNote("template");
        makeLabel("template", "startDate", "2026-12-16", T0);
        record("template", "self", T3);
        makeNote("fromTemplate", { parents: [ "calendar" ] });
        makeRelation("fromTemplate", "template", "template", T0);
        expect(sinces("fromTemplate")).toEqual([ T0 ]);
        record("fromTemplate", "self", T2);
        expect(sinces("fromTemplate")).toEqual([ T2 ]);
        // A record under another ID than the one computed for its owner counts for nothing.
        makeLabel("fromTemplate", "reminder:activated", `all ${iso(T3)}`, T0);
        expect(sinces("fromTemplate")).toEqual([ T2 ]);
    });

    it("dates a notification about the end by the rows of the end it reads", () => {
        makeNote("timed");
        makeLabel("timed", "reminder", "", T0);
        makeLabel("timed", "startDate", "2027-03-16", T0);
        makeLabel("timed", "startTime", "10:00", T0);
        makeLabel("timed", "endTime", "11:00", T2);
        makeLabel("timed", "reminder:notifyBeforeEnd", "on", T0);
        makeNote("allDay");
        makeLabel("allDay", "reminder", "", T0);
        makeLabel("allDay", "startDate", "2027-03-16", T0);
        makeLabel("allDay", "endDate", "2027-03-18", T1);
        makeLabel("allDay", "endTime", "17:00", T3);
        makeLabel("allDay", "reminder:notifyBeforeEnd", "on", T0);

        expect(sinces("timed")).toEqual([ T0, T2 ]);
        expect(sinces("allDay")).toEqual([ T0, T1 ]);
    });

    it("counts a record of an edge for the longhand of that edge alone", () => {
        makeNote("entry");
        makeLabel("entry", "reminder", "", T0);
        meeting("entry");
        makeLabel("entry", "reminder:notifyBeforeEnd", "on", T0);
        makeLabel("entry", "reminder", "2027-03-18 10:00 -> 11:00 notifyBeforeEnd=on", T0);
        expect(sinces("entry")).toEqual([ T0, T0, T0, T0 ]);

        record("entry", "start", T1);
        expect(sinces("entry")).toEqual([ T1, T0, T0, T0 ]);
        record("entry", "end", T2);
        expect(sinces("entry")).toEqual([ T1, T2, T0, T0 ]);
        record("entry", "longhand", T3);
        expect(sinces("entry")).toEqual([ T3, T3, T0, T0 ]);
    });
});

describe("the trees of the event fixtures", () => {
    it.each(EVENT_TREE_FIXTURES.flatMap((fixture) => [
        { fixture, isReversed: false }, { fixture, isReversed: true }
    ]))("give the start that the calendar draws: $fixture.name, reversed: $isReversed",
        ({ fixture, isReversed }) => {
        const notes = isReversed ? [ ...fixture.notes ].reverse() : fixture.notes;
        for (const { noteId } of notes) {
            makeNote(noteId);
        }
        for (const { noteId, parents, attributes } of notes) {
            for (const { noteId: parentNoteId, branchId } of order(parents, isReversed)) {
                new BBranch({ branchId, noteId, parentNoteId, notePosition: 0, prefix: null,
                    isExpanded: false, utcDateModified: toUtcDate(T0) });
            }
            for (const attribute of order(attributes, isReversed)) {
                new BAttribute({ ...attribute, noteId, utcDateModified: toUtcDate(T0) });
            }
            makeLabel(noteId, "reminder", "", T0);
        }

        for (const [ noteId, startDate ] of Object.entries(fixture.startDates)) {
            expect(read(noteId).reminders.map(({ start }) => start), noteId)
                .toEqual([ startDate ]);
        }
    });
});

describe("the all-day time", () => {
    it("reads the all-day time of the option, or 09:00", () => {
        expect(readAllDayTime("8:30")).toBe(510);
        expect(readAllDayTime("noon")).toBe(540);
    });
});

describe("the sources of the reminders", () => {
    it("give each definition the label that gives it, by the first owner of each key", () => {
        makeNote("n1");
        const first = makeLabel("n1", "reminder", "2026-12-14 09:00 -> 10:00 notifyBeforeEnd=on",
            T0);
        const second = makeLabel("n1", "reminder", "2026-12-14 09:00 -> 11:00 notifyBeforeEnd=on",
            T0);
        expect(sourcesOf("n1")).toEqual([ `start ${first.attributeId}`, `end ${first.attributeId}`,
            `end ${second.attributeId}` ]);
        const startId = located("n1").reminders[0].definition.notificationId;

        first.value = "2026-12-14 10:00 -> 11:00 notifyBeforeEnd=on";
        const moved = located("n1").reminders;
        expect(moved.find(({ sourceId, definition }) => sourceId === second.attributeId
            && definition.edge === "start")?.definition.notificationId).toBe(startId);

        // The longhand, read first, owns the key that a shorthand with its start shares.
        makeNote("n2");
        makeLabel("n2", "startDate", "2026-12-14", T0);
        makeLabel("n2", "startTime", "09:00", T0);
        makeLabel("n2", "reminder", "", T0);
        makeLabel("n2", "reminder", "2026-12-14 09:00", T0);
        expect(sourcesOf("n2")).toEqual([ "start null" ]);
    });

    it("give the longhand's notices by their labels, without an off or a repeated lead time",
        () => {
            makeNote("n1");
            makeLabel("n1", "startDate", "2026-12-14", T0);
            makeLabel("n1", "startTime", "09:00", T0);
            makeLabel("n1", "endTime", "10:00", T0);
            makeLabel("n1", "reminder", "", T0);
            const ten = makeLabel("n1", "reminder:notifyBeforeStart", "10m", T0);
            makeLabel("n1", "reminder:notifyBeforeStart", "10m", T0);
            const end = makeLabel("n1", "reminder:notifyBeforeEnd", "on", T0);
            expect(sourcesOf("n1"))
                .toEqual([ `start ${ten.attributeId}`, `end ${end.attributeId}` ]);
            const { definition } = located("n1").reminders[0];
            expect([ definition.hasStartNotification, definition.hasEndNotification ])
                .toEqual([ true, true ]);

            makeLabel("n1", "reminder:notifyBeforeEnd", "off", T0);
            expect(sourcesOf("n1")).toEqual([ `start ${ten.attributeId}` ]);
            expect(located("n1").reminders[0].definition.hasEndNotification).toBe(false);
        });

    it("read a located source alone into the definition that the full read gives", () => {
        makeNote("n1");
        makeLabel("n1", "startDate", "2026-12-14", T0);
        makeLabel("n1", "startTime", "09:00", T0);
        makeLabel("n1", "endTime", "11:00", T0);
        makeLabel("n1", "recurrence", "RRULE:FREQ=DAILY;COUNT=5", T0);
        makeLabel("n1", "reminder", "", T0);
        makeLabel("n1", "reminder:notifyBeforeStart", "1h", T0);
        makeLabel("n1", "reminder:notifyBeforeStart", "10m", T0);
        makeLabel("n1", "reminder:notifyBeforeEnd", "5m", T0);
        makeLabel("n1", "reminder", "2026-12-15 09:00 -> 10:00 notifyBeforeEnd=on | Short", T0);
        makeLabel("n1", "reminder", "2026-12-16 notifyBeforeStart=off | Off", T0);
        const all = located("n1");
        const list = walked("n1");
        const locators = [ ...all.reminders.map(({ definition, sourceId }) => ({
            id: definition.notificationId, sourceId,
            isLonghand: definition.shorthandAttributeId === null, isOff: false
        })), ...all.off.map(({ id, sourceId, definition }) => ({ id, sourceId,
            isLonghand: definition.shorthandAttributeId === null, isOff: true })) ];
        const found = readSourceDefinitions("n1", list, SETTINGS, locators);
        expect(found.size).toBe(locators.length);
        for (const { definition } of all.reminders) {
            expect(describeDefinition(found.get(definition.notificationId)))
                .toEqual(describeDefinition(definition));
        }
        expect(describeDefinition(found.get(all.off[0].id)))
            .toEqual(describeDefinition(all.off[0].definition));

        // A source that no longer gives the ID gives nothing.
        const changed = readSourceDefinitions("n1", list, SETTINGS,
            [ { ...locators[0], id: "trilium:reminders:aaaaaaaaaaaaaaaaaaaa" } ]);
        expect(changed.size).toBe(0);
    });

    it("take a kept last occurrence by source, and across a change only from the same label",
        () => {
            makeNote("n1");
            const label = makeLabel("n1", "reminder",
                "2027-01-04 09:00 RRULE:FREQ=MONTHLY;COUNT=500 | Monthly", T0);
            const [ { definition } ] = located("n1").reminders;
            const keep = (isSameSource: boolean, id = definition.notificationId,
                sourceId: string | null = label.attributeId, isLonghand = false) =>
                ({
                    isSameSource, entries: [ { id, sourceId, isLonghand, lastOccurrence: 12345 } ]
                });

            expect(lastOf("n1", keep(true))).toBe(12345);
            expect(lastOf("n1", keep(true, "other"), { zone: "Europe/Paris", allDayTime: "09:00" }))
                .toBe(12345);
            label.value = "2027-01-04 09:00 RRULE:FREQ=MONTHLY;COUNT=500 | Edited";
            expect(lastOf("n1", keep(false))).toBe(12345);
            expect(lastOf("n1", keep(false, "other"))).not.toBe(12345);
            expect(lastOf("n1", keep(false, definition.notificationId, "other label")))
                .not.toBe(12345);
            expect(lastOf("n1", keep(false, definition.notificationId, null, true)))
                .not.toBe(12345);
        });

    it("take a kept last occurrence of the longhand by source alone", () => {
        makeNote("n1");
        makeLabel("n1", "startDate", "2027-03-16", T0);
        makeLabel("n1", "startTime", "09:00", T0);
        makeLabel("n1", "recurrence", "RRULE:FREQ=DAILY;COUNT=500", T0);
        makeLabel("n1", "reminder", "", T0);
        const keep = (isLonghand: boolean) => ({ isSameSource: true,
            entries: [ { id: "other", sourceId: null, isLonghand, lastOccurrence: 12345 } ] });
        expect(lastOf("n1", keep(true))).toBe(12345);
        expect(lastOf("n1", keep(false))).not.toBe(12345);
    });

    it("read nothing from a source that no longer gives the located reminder", () => {
        makeNote("n1");
        makeLabel("n1", "startDate", "2026-12-14", T0);
        makeLabel("n1", "reminder", "", T0);
        const lead = makeLabel("n1", "reminder:notifyBeforeStart", "off", T0);
        const short = makeLabel("n1", "reminder", "2026-12-16 notifyBeforeStart=off | Off", T0);
        const [ longhandOff, shortOff ] = located("n1").off.map(({ id, sourceId }) =>
            ({ id, sourceId, isLonghand: sourceId === null, isOff: true }));
        expect([ longhandOff.isLonghand, shortOff.sourceId ]).toEqual([ true, short.attributeId ]);
        lead.value = "1h";
        short.value = "2026-12-16 | Off";
        const read = (noteId: string, locator: ReminderLocator) =>
            readSourceDefinitions(noteId, walked(noteId), SETTINGS, [ locator ]).size;
        expect(read("n1", longhandOff)).toBe(0);
        expect(read("n1", shortOff)).toBe(0);

        makeNote("n2");
        const gone = makeLabel("n2", "reminder", "2026-12-15 09:00 | Gone", T0);
        const [ { definition } ] = located("n2").reminders;
        const shorthand = { id: definition.notificationId, sourceId: gone.attributeId,
            isLonghand: false, isOff: false };
        expect(read("n2", { ...shorthand, sourceId: "goneLabel001" })).toBe(0);
        expect(read("n2", { ...shorthand, sourceId: null, isLonghand: true })).toBe(0);

        makeNote("n3");
        makeLabel("n3", "startDate", "2026-12-14", T0);
        makeLabel("n3", "reminder", "", T0);
        const [ archived ] = located("n3").reminders;
        makeLabel("n3", "archived", "", T0);
        expect(read("n3", { id: archived.definition.notificationId, sourceId: null,
            isLonghand: true, isOff: false })).toBe(0);
    });

    it("refuse a value that the longhand kept for the shorthand that takes its key (A.17)", () => {
        makeNote("n1");
        const startDate = makeLabel("n1", "startDate", "2027-03-16", T0);
        makeLabel("n1", "startTime", "09:00", T0);
        makeLabel("n1", "recurrence", "RRULE:FREQ=DAILY;COUNT=2", T0);
        makeLabel("n1", "recurrenceException", "2027-03-17", T0);
        makeLabel("n1", "reminder", "", T0);
        makeLabel("n1", "reminder", "2027-03-16 09:00 RRULE:FREQ=DAILY;COUNT=2 | Short", T0);
        const [ longhand ] = located("n1").reminders;
        expect(longhand.sourceId).toBeNull();
        const kept = longhand.definition.schedule.lastOccurrence;
        expect(kept).toBe(local("2027-03-16T09:00"));

        startDate.value = "";
        const keptByLonghand = { isSameSource: false, entries: [ {
            id: longhand.definition.notificationId, sourceId: null, isLonghand: true,
            lastOccurrence: kept } ] };
        const [ shorthand ] = located("n1", keptByLonghand).reminders;
        expect(shorthand.definition.notificationId).toBe(longhand.definition.notificationId);
        expect(shorthand.definition.schedule.lastOccurrence).toBe(local("2027-03-17T09:00"));
    });

    it("give a reminder whose notifications are off once per value, and its longhand", () => {
        makeNote("n1");
        const rent = makeLabel("n1", "reminder", "2026-12-20 notifyBeforeStart=off | Rent", T0);
        makeLabel("n1", "reminder", "2026-12-20 notifyBeforeStart=off | Rent", T0);
        makeLabel("n1", "reminder", "2026-12-20 10:00 -> 11:00 notifyBeforeStart=off "
            + "notifyBeforeEnd=on", T0);
        makeLabel("n1", "reminder", "2026-12-21 notifyBeforeStart=off notifyBeforeEnd=on", T0);
        const { reminders, off } = located("n1");
        expect(reminders.map(({ definition }) => definition.edge)).toEqual([ "end" ]);
        expect(off.map(({ id, sourceId }) => [ id, sourceId ])).toEqual([
            [ "off:reminder:n1@2026-12-20 notifyBeforeStart=off | Rent", rent.attributeId ],
            [ "off:reminder:n1@2026-12-21 notifyBeforeStart=off notifyBeforeEnd=on",
                expect.any(String) ]
        ]);
        expect(off[0].definition).toMatchObject({ edge: "start", hasStartNotification: false,
            hasEndNotification: false, notices: { start: "off", end: "off" } });

        makeNote("n2");
        makeLabel("n2", "startDate", "2026-12-25", T0);
        makeLabel("n2", "reminder", "", T0);
        makeLabel("n2", "reminder:notifyBeforeStart", "off", T0);
        expect(located("n2").off.map(({ id, sourceId }) => [ id, sourceId ]))
            .toEqual([ [ "off:reminder:n2", null ] ]);

        // A notice at fault is no reminder that is off.
        makeNote("n3");
        makeLabel("n3", "startDate", "2026-12-25", T0);
        makeLabel("n3", "reminder", "", T0);
        makeLabel("n3", "reminder:notifyBeforeStart", "soon", T0);
        expect(located("n3")).toMatchObject({ reminders: [], off: [] });
    });
});

describe("the last occurrence of a rule", () => {
    const start = local("2026-12-14T09:00");

    it("equals the stepped one, and is kept for a rule with COUNT, whatever the order of BYDAY "
        + "or of the exceptions", () => {
            const steps: string[] = [];
            const memo = new LastOccurrenceMemo(10, (rule, from) => {
                steps.push(`${rule.frequency} ${rule.count}`);
                return getLastOccurrence(rule, from);
            });
            for (const text of [
                "RRULE:FREQ=DAILY;COUNT=3", "RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=5",
                "RRULE:FREQ=MONTHLY;COUNT=10", "RRULE:FREQ=YEARLY;INTERVAL=2;COUNT=4",
                "RRULE:FREQ=DAILY;UNTIL=20261231", "RRULE:FREQ=DAILY"
            ]) {
                expect(memo.get(rule(text), start), text)
                    .toBe(getLastOccurrence(rule(text), start));
            }

            steps.length = 0;
            memo.get(rule("RRULE:FREQ=DAILY;COUNT=3"), start);
            memo.get(rule("RRULE:FREQ=WEEKLY;BYDAY=WE,MO,WE;COUNT=5"), start);
            memo.get(rule("RRULE:FREQ=DAILY"), start);
            memo.get(rule("RRULE:FREQ=DAILY"), start);
            memo.get(rule("RRULE:FREQ=DAILY;COUNT=3"), start + 1);
            memo.get(rule("RRULE:FREQ=DAILY;INTERVAL=2;COUNT=3"), start);
            const skipping = (...days: string[]) =>
                withExceptions(rule("RRULE:FREQ=DAILY;COUNT=4"), days);
            expect(memo.get(skipping("2026-12-17", "2026-12-15"), start))
                .toBe(local("2026-12-16T09:00"));
            memo.get(skipping("2026-12-15", "2026-12-17"), start);
            memo.get(skipping("2026-12-17"), start);
            expect(steps).toEqual([ "DAILY null", "DAILY null", "DAILY 3", "DAILY 3", "DAILY 4",
                "DAILY 4" ]);
        });

    it("drops the key read longest ago past its capacity", () => {
        const steps: number[] = [];
        const memo = new LastOccurrenceMemo(10_000, (rule, from) => {
            steps.push(from);
            return getLastOccurrence(rule, from);
        });
        const counted = rule("RRULE:FREQ=DAILY;COUNT=2");
        for (let key = 1; key <= 10_000; key++) {
            memo.get(counted, key);
        }
        steps.length = 0;
        memo.get(counted, 1);
        memo.get(counted, 10_001);
        memo.get(counted, 1);
        memo.get(counted, 2);
        expect(steps).toEqual([ 10_001, 2 ]);
    });

    it("is stepped to at the first read of the schedule only, and kept by the definition", () => {
        makeNote("note");
        makeLabel("note", "reminder", "2027-01-31 RRULE:FREQ=MONTHLY;COUNT=10000", T0);
        const reads = vi.spyOn(lastOccurrences, "get");
        try {
            const { schedule } = read("note").reminders[0];
            expect(reads).not.toHaveBeenCalled();
            const expected = getLastOccurrence(rule("RRULE:FREQ=MONTHLY;COUNT=10000"),
                local("2027-01-31"));
            expect(schedule.lastOccurrence).toBe(expected);
            expect(schedule.lastOccurrence).toBe(expected);
            expect(reads).toHaveBeenCalledTimes(1);

            // A reminder without a rule has its start as the last occurrence, and reads no memo.
            makeLabel("note", "reminder", "2027-02-02", T0);
            const single = read("note").reminders[1].schedule;
            expect(single.lastOccurrence).toBe(local("2027-02-02"));
            expect(reads).toHaveBeenCalledTimes(1);
        } finally {
            reads.mockRestore();
        }
    });
});

function walked(noteId: string) {
    const list = walkReminderNote(noteId);
    if (typeof list === "string") {
        throw new Error(`The note is not walked: ${list}`);
    }
    return list;
}

function located(noteId: string, kept?: KeptLastOccurrences, settings = SETTINGS) {
    return readLocatedReminders(noteId, walked(noteId), settings, kept);
}

/** The edge and the source of each reminder of a note. */
function sourcesOf(noteId: string) {
    return located(noteId).reminders.map(({ definition, sourceId }) =>
        `${definition.edge} ${sourceId}`);
}

/** The last occurrence of the first reminder of a note, read with a kept value. */
function lastOf(noteId: string, kept: KeptLastOccurrences, settings = SETTINGS) {
    return located(noteId, kept, settings).reminders[0].definition.schedule.lastOccurrence;
}

function describeDefinition(definition: ReminderDefinition | undefined) {
    return definition && JSON.stringify({ ...definition,
        schedule: { ...definition.schedule, lastOccurrence: definition.schedule.lastOccurrence } });
}

function read(noteId: string) {
    return readNoteReminders(noteId, SETTINGS);
}

function since(noteId: string) {
    return read(noteId).reminders[0]?.effectiveSinceMs;
}

function sinces(noteId: string) {
    return read(noteId).reminders.map(({ effectiveSinceMs }: ReminderDefinition) =>
        effectiveSinceMs);
}

/** The edge and the lead time of each reminder of a note. */
function edges(noteId: string) {
    return read(noteId).reminders.map(({ edge, schedule }) =>
        `${edge} ${formatReminderDuration(schedule.leadTime)}`);
}

/** The edge of each reminder of a note, and whether its source notifies about the end. */
function marks(noteId: string) {
    return read(noteId).reminders.map(({ edge, hasEndNotification }) =>
        `${edge} ${hasEndNotification}`);
}

function priorities(noteId: string) {
    return read(noteId).reminders.map(({ priority }) => priority);
}

/** The dates of a meeting from 10:00 to 11:30 on 16 March 2027. */
function meeting(noteId: string) {
    makeLabel(noteId, "startDate", "2027-03-16", T0);
    makeLabel(noteId, "startTime", "10:00", T0);
    makeLabel(noteId, "endTime", "11:30", T0);
}

/** A calendar under the root with the inheritable flag, its branch dated `dateMs`. */
function calendar(dateMs = T0) {
    makeNote("calendar", { dateMs });
    makeLabel("calendar", "reminder", "", T0, { isInheritable: true });
}

function record(noteId: string, kind: ActivationKind, timeMs: number) {
    return makeLabel(noteId, "reminder:activated", `${kind} ${iso(timeMs)}`, T0,
        { attributeId: getActivationAttributeId(noteId, kind, false) });
}

function iso(ms: number) {
    return new Date(ms).toISOString();
}

function order<T>(values: T[], isReversed: boolean) {
    return isReversed ? [ ...values ].reverse() : values;
}

function local(text: string) {
    const time = parseLocalDateTime(text);
    if (time === null) {
        throw new Error(`Not a local time: ${text}`);
    }
    return time;
}

function rule(text: string): SimpleRule {
    const parsed = parseSimpleRule(text);
    if (!parsed) {
        throw new Error(`Not a simple rule: ${text}`);
    }
    return parsed;
}
