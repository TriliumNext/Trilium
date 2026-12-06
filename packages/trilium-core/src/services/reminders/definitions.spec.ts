import {
    EVENT_TREE_FIXTURES
} from "@triliumnext/commons/src/lib/reminders/event_date_fixtures.js";
import { parseLocalDateTime } from "@triliumnext/commons/src/lib/reminders/local_time.js";
import {
    getLastOccurrence,
    parseSimpleRule,
    type SimpleRule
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
    LastOccurrenceMemo,
    lastOccurrences,
    MAX_REMINDERS_PER_KIND,
    readAllDayTime,
    readNoteReminders,
    type ReminderDefinition
} from "./definitions.js";
import {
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
            recurrence: "rrule:FREQ=WEEKLY;INTERVAL=2", leadTime: NO_LEAD });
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
        makeLabel("calendar", "reminder:notifyInAdvance", "1d", T0, { isInheritable: true });
        makeNote("entry", { parents: [ "calendar" ] });
        makeLabel("entry", "startDate", "2026-12-16", T0);
        makeLabel("entry", "reminder:notifyInAdvance", "0m", T0);
        makeLabel("entry", "reminder:notifyInAdvance", "2 hours", T1);
        makeLabel("entry", "reminder:notifyInAdvance", "0m", T0);
        makeRelation("entry", "author", "calendar", T3);
        makeNote("plain", { parents: [ "calendar" ] });
        makeLabel("plain", "startDate", "2026-12-16", T0);
        makeLabel("calendar", "reminder:notifyInAdvance", "soon", T2, { isInheritable: true });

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
        makeLabel("child", "reminder", "2026-12-17T10:00 -> 11:00 notifyInAdvance=1h snooze=5m "
            + "anchorId=a1 askForReschedule trackOngoingProgress | Call", T0);
        makeLabel("child", "reminder", "2026-12-17T10:00 notifyInAdvance=1h anchorId=a1", T0);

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

describe("the revision", () => {
    it("changes with a value or a date of a row that defines the reminder", () => {
        makeNote("note");
        const date = makeLabel("note", "startDate", "2026-12-16", T0);
        makeLabel("note", "reminder", "", T0);
        const shorthand = makeLabel("note", "reminder", "2026-12-18", T0);
        const [ longhand, short ] = read("note").reminders.map(({ revision }) => revision);

        date.utcDateModified = toUtcDate(T1);
        shorthand.value = "2026-12-18 ";
        const [ longhandAfter, shortAfter ] = read("note").reminders
            .map(({ revision }) => revision);
        expect(longhandAfter).not.toBe(longhand);
        expect(shortAfter).not.toBe(short);
    });

    it("reads the all-day time of the option, or 09:00", () => {
        expect(readAllDayTime("8:30")).toBe(510);
        expect(readAllDayTime("noon")).toBe(540);
    });
});

describe("the last occurrence of a rule", () => {
    const start = local("2026-12-14T09:00");

    it("equals the stepped one, and is kept for a rule with COUNT, whatever the order of BYDAY",
        () => {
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
            expect(steps).toEqual([ "DAILY null", "DAILY null", "DAILY 3", "DAILY 3" ]);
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

/** A calendar under the root with the inheritable flag, its branch dated `dateMs`. */
function calendar(dateMs = T0) {
    makeNote("calendar", { dateMs });
    makeLabel("calendar", "reminder", "", T0, { isInheritable: true });
}

function record(noteId: string, kind: "longhand" | "all" | "self", timeMs: number) {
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
