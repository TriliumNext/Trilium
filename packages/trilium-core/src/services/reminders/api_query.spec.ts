import type { OptionNames } from "@triliumnext/commons";
import type { ReminderInfo } from "@triliumnext/commons/src/lib/reminders/api.js";
import { getReminderZone } from "@triliumnext/commons/src/lib/reminders/zone.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import becca from "../../becca/becca.js";
import BOption from "../../becca/entities/boption.js";
import { makeLabel, makeNote, resetTree } from "../../test/reminder_fixtures.js";
import hoistedNoteService from "../hoisted_note.js";
import { ReminderQueryState } from "../search/expressions/reminder_comparison.js";
import SearchContext from "../search/search_context.js";
import searchService from "../search/services/search.js";
import { findReminders, listReminders, ReminderApiError } from "./api.js";
import { readNoteReminders } from "./definitions.js";
import { getStateAttributeId } from "./identity.js";
import * as schedule from "./schedule.js";
import { formatReminderState } from "./state.js";

const T0 = Date.UTC(2026, 0, 1);
const ZONE = "Europe/Bucharest";
/** Both options on, as the search reads a range. */
const AS_SEARCH = { includeDismissed: true, includeAdvanceNotification: true };

/** Shorthand values on one note each, the ranges, whether they find them, an all-day time. */
type TieRow = [ string[], string[], boolean, string? ];

beforeEach(() => {
    resetBecca("09:00");
    // 10:00 on 16 March 2027 on a process clock in the reminder zone.
    useClock(Date.UTC(2027, 2, 16, 8, 0), ZONE);
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe("which reminders", () => {
    it("returns each reminder with its earliest occurrence in the range", () => {
        reminderNote("dentist", [ "2027-03-16 14:30 notifyBeforeStart=30m | Dentist" ]);
        reminderNote("trip", [ "2027-03-10 -> 2027-03-20" ]);
        reminderNote("weekly", [ "2027-01-04 08:45 RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR" ]);
        reminderNote("later", [ "2027-03-17" ]);
        reminderNote("before", [ "2027-03-15 10:00" ]);

        expect(findReminders("2027-03-16 -> 2027-03-17")).toStrictEqual([
            { noteId: "trip", definition: "reminder:trip@2027-03-10 -> 2027-03-20",
                notifyBefore: "start", startDate: "2027-03-10", endDate: "2027-03-20", occurrence: { date: "2027-03-10",
                    notifyDate: "2027-03-10", notifyTime: "09:00", isDismissed: false } },
            { noteId: "dentist",
                definition: "reminder:dentist@2027-03-16 14:30 notifyBeforeStart=30m | Dentist",
                notifyBefore: "start", startDate: "2027-03-16", startTime: "14:30",
                description: "Dentist", notifyBeforeStartMinutes: 30, occurrence: { date: "2027-03-16", time: "14:30",
                    notifyDate: "2027-03-16", notifyTime: "14:00", isDismissed: false } },
            { noteId: "later", definition: "reminder:later@2027-03-17", notifyBefore: "start",
                startDate: "2027-03-17",
                occurrence: { date: "2027-03-17", notifyDate: "2027-03-17", notifyTime: "09:00",
                    isDismissed: false } },
            { noteId: "weekly",
                definition: "reminder:weekly@2027-01-04 08:45 RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR",
                notifyBefore: "start", startDate: "2027-01-04", startTime: "08:45",
                recurrence: "RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR", occurrence: { date: "2027-03-17",
                    time: "08:45", notifyDate: "2027-03-17", notifyTime: "08:45",
                    isDismissed: false } }
        ]);
    });

    it("finds a reminder by its advance time only when asked, at the calculated time", () => {
        reminderNote("allDay", [ "2027-03-20 notifyBeforeStart=1d" ]);
        reminderNote("timed", [ "2027-03-20 10:15 notifyBeforeStart=1d2h" ]);
        expect(findReminders("2027-03-19")).toEqual([]);
        expect(findReminders("2027-03-19", { includeAdvanceNotification: true })
            .map(({ noteId, occurrence }) => [ noteId, occurrence ])).toStrictEqual([
            [ "allDay", { date: "2027-03-20", notifyDate: "2027-03-19", notifyTime: "09:00",
                isDismissed: false } ],
            [ "timed", { date: "2027-03-20", time: "10:15", notifyDate: "2027-03-19",
                notifyTime: "08:15", isDismissed: false } ]
        ]);
        // The time of the setting is the advance time of a reminder without a time.
        setOption("reminderAllDayTime", "18:00");
        expect(findReminders("2027-03-19 18:00", { includeAdvanceNotification: true })
            .map(({ noteId }) => noteId)).toEqual([ "allDay" ]);
    });

    it("finds the notes that the search finds with both options, for the rows of the plan", () => {
        const weekly = "2027-01-04 08:45 RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR";
        const rows: TieRow[] = [
            [ [ "2026-12-09" ], [ "2026-12-09", "2026-12-09T23:59" ], true ],
            [ [ "2026-12-09" ], [ "2026-12-08", "2026-12-10", "2026-12-10T00:00" ], false ],
            [ [ "2026-12-09 notifyBeforeStart=1d" ],
                [ "2026-12-08", "2026-12-08T09:00", "2026-12-09" ], true ],
            [ [ "2026-12-09 notifyBeforeStart=1d" ], [ "2026-12-08T08:00 -> 2026-12-08T08:59",
                "2026-12-08T09:01 -> 2026-12-08T23:59", "2026-12-07" ], false ],
            [ [ "2026-12-09 notifyBeforeStart=1d" ], [ "2026-12-08T18:00" ], true, "18:00" ],
            [ [ "2026-12-09 notifyBeforeStart=1d" ], [ "2026-12-08T17:00 -> 2026-12-08T17:59" ],
                false, "18:00" ],
            [ [ "2026-12-09 14:30" ], [ "2026-12-09T14:30", "2026-12-09",
                "2026-12-09T14:00 -> 2026-12-09T15:00" ], true ],
            [ [ "2026-12-09 14:30" ], [ "2026-12-09T14:31", "2026-12-09T14:29" ], false ],
            [ [ "2026-12-09 14:30 notifyBeforeStart=1h30m" ], [ "2026-12-09T13:00" ], true ],
            [ [ "2026-12-09 14:30 notifyBeforeStart=1h30m" ], [ "2026-12-09T12:59" ], false ],
            [ [ "2026-12-09 00:30 notifyBeforeStart=45m" ], [ "2026-12-08" ], true ],
            [ [ "2026-12-01 10:00 -> 11:30" ], [ "2026-12-01T10:00", "2026-12-01T11:29" ], true ],
            [ [ "2026-12-01 10:00 -> 11:30" ], [ "2026-12-01T11:30", "2026-12-01T09:59" ], false ],
            [ [ "2026-12-01 10:00 -> 10:00" ], [ "2026-12-01T10:00" ], true ],
            [ [ "2026-12-01 22:00 -> 2026-12-02 02:00" ], [ "2026-12-02", "2026-12-02T01:59" ],
                true ],
            [ [ "2026-12-01 22:00 -> 2026-12-02 02:00" ], [ "2026-12-02T02:00" ], false ],
            [ [ "2026-12-01 -> 2026-12-05" ], [ "2026-12-03", "2026-12-05" ], true ],
            [ [ "2026-12-01 -> 2026-12-05" ], [ "2026-12-06", "2026-11-30" ], false ],
            [ [ "2026-12-01 10:00 -> 2026-12-04 00:00" ], [ "2026-12-03T23:00" ], true ],
            [ [ "2026-12-01 10:00 -> 2026-12-04 00:00" ], [ "2026-12-04" ], false ],
            [ [ "2026-12-20 notifyBeforeStart=7d", "2026-12-20" ], [ "2026-12-13", "2026-12-20" ],
                true ],
            [ [ "2026-12-20 notifyBeforeStart=7d", "2026-12-20" ], [ "2026-12-14 -> 2026-12-19" ],
                false ],
            [ [ weekly ], [ "2027-01-06", "2027-01-06T08:45", "2037-01-05 -> 2037-01-11" ], true ],
            [ [ weekly ], [ "2027-01-05", "2027-01-03", "2027-01-06T08:46" ], false ],
            [ [ `${weekly};UNTIL=20270131T235959` ], [ "2027-01-29" ], true ],
            [ [ `${weekly};UNTIL=20270131T235959` ], [ "2027-02-03" ], false ],
            [ [ `${weekly};COUNT=3` ], [ "2027-01-08" ], true ],
            [ [ `${weekly};COUNT=3` ], [ "2027-01-11" ], false ],
            [ [ "2027-01-31 RRULE:FREQ=MONTHLY" ], [ "2027-03-31" ], true ],
            [ [ "2027-01-31 RRULE:FREQ=MONTHLY" ], [ "2027-02", "2027-02-28" ], false ],
            [ [ "2028-02-29 RRULE:FREQ=YEARLY" ], [ "2032-02-29" ], true ],
            [ [ "2028-02-29 RRULE:FREQ=YEARLY" ], [ "2029", "2029-02-28 -> 2029-03-01" ], false ],
            [ [ "1990-03-14 RRULE:FREQ=YEARLY notifyBeforeStart=7d" ],
                [ "2027-03-07", "2027-03-14" ], true ],
            [ [ "1990-03-14 RRULE:FREQ=YEARLY notifyBeforeStart=7d" ],
                [ "2027-03-08 -> 2027-03-13" ], false ],
            [ [ "2020-01-01 07:00 RRULE:FREQ=DAILY" ], [ "2020-01-01 -> 2030-01-01" ], true ],
            [ [ "2020-01-01 07:00 RRULE:FREQ=DAILY" ],
                [ "2019", "2019-12-31 -> 2020-01-01T06:59" ], false ],
            [ [ "2027-01-10 RRULE:FREQ=DAILY notifyBeforeStart=2d" ], [ "2027-01-08" ], true ],
            [ [ "2027-01-10 RRULE:FREQ=DAILY notifyBeforeStart=2d" ], [ "2027-01-07" ], false ],
            [ [ "2027-01-04 RRULE:FREQ=DAILY;UNTIL=20261231" ],
                [ "2027-01-04", "2026", "1990 -> 2999" ], false ],
            [ [ "2027-03-28 05:30 notifyBeforeStart=3h" ], [ "2027-03-28T02:30" ], true ],
            [ [ "2027-03-28 05:30 notifyBeforeStart=3h" ], [ "2027-03-28T01:30" ], false ],
            [ [ "2027-03-28 03:30 notifyBeforeStart=10m" ], [ "2027-03-28T03:20" ], true ],
            [ [ "2027-03-28 03:30 notifyBeforeStart=10m" ], [ "2027-03-28T04:20" ], false ],
            [ [ "2027-03-29 03:30 notifyBeforeStart=1d" ], [ "2027-03-28T03:30" ], true ],
            [ [ "2027-03-29 03:30 notifyBeforeStart=1d" ], [ "2027-03-28T04:30" ], false ]
        ];
        for (const [ values, ranges, isFound, allDayTime = "09:00" ] of rows) {
            resetBecca(allDayTime);
            for (const [ index, value ] of values.entries()) {
                reminderNote(`r${index}`, [ value ]);
            }
            for (const range of ranges) {
                const found = noteIdsOf(findReminders(range, AS_SEARCH));
                expect(found, `${values.join(", ")} at ${range}`).toEqual(searchNoteIds(range));
                expect(found.length > 0, `${values.join(", ")} at ${range}`).toBe(isFound);
            }
        }
    });

    it("lists the reminders of a note before a client sets the zone", () => {
        resetTree();
        becca.loaded = true;
        reminderNote("plain", [ "2027-03-16" ]);
        expect(listReminders("plain")).toStrictEqual([
            { noteId: "plain", definition: "reminder:plain@2027-03-16", notifyBefore: "start",
                startDate: "2027-03-16" }
        ]);
    });

    it("gives no result for an archived or a hidden note, whatever the parameters say", () => {
        makeNote("_hidden");
        reminderNote("hidden", [ "2027-03-16" ], [ "_hidden" ]);
        reminderNote("archived", [ "2027-03-16" ]);
        makeLabel("archived", "archived", "", T0);
        expect(findReminders("2027-03-16", { ...AS_SEARCH, includeArchivedNotes: true,
            includeHiddenNotes: true })).toEqual([]);
    });

    it("ends a rule with UNTIL where the search ends it", () => {
        reminderNote("days", [ "2027-03-16 RRULE:FREQ=DAILY;UNTIL=20270318" ]);
        reminderNote("advance",
            [ "2027-03-16 09:00 RRULE:FREQ=DAILY;UNTIL=20270318T090000 notifyBeforeStart=720m" ]);
        expect(occurrencesOf(findReminders("2027-03-18")))
            .toEqual([ "days 2027-03-18", "advance 2027-03-18 09:00" ]);
        expect(findReminders("2027-03-19")).toEqual([]);
        const advance = { includeAdvanceNotification: true };
        const ofAdvance = (range: string) => occurrencesOf(findReminders(range, advance))
            .filter((line) => line.startsWith("advance"));
        expect(ofAdvance("2027-03-17 21:00")).toEqual([ "advance 2027-03-18 09:00" ]);
        expect(ofAdvance("2027-03-18 21:00")).toEqual([]);
        const ranges = [ "2027-03-18", "2027-03-19", "2027-03-17 21:00", "2027-03-18 21:00" ];
        for (const range of ranges) {
            expect(noteIdsOf(findReminders(range, AS_SEARCH)), range)
                .toEqual(searchNoteIds(range));
        }
    });

    it("writes a year outside 0000 to 9999 with a sign and six digits", () => {
        reminderNote("first", [ "0000-01-01 notifyBeforeStart=1d" ]);
        reminderNote("last", [ "9999-12-31 09:00 RRULE:FREQ=DAILY notifyBeforeStart=720m" ]);
        expect(findReminders("0000-01-01")[0].occurrence).toStrictEqual({ date: "0000-01-01",
            notifyDate: "-000001-12-31", notifyTime: "09:00", isDismissed: false });
        expect(findReminders("9999-12-31 21:00", { includeAdvanceNotification: true })[0]
            .occurrence).toStrictEqual({ date: "+010000-01-01", time: "09:00",
            notifyDate: "9999-12-31", notifyTime: "21:00", isDismissed: false });
        expect(searchNoteIds("0000-01-01")).toEqual([ "first" ]);
        expect(searchNoteIds("9999-12-31 21:00")).toEqual([ "last" ]);
    });
});

describe("dismissed occurrences", () => {
    it("leaves out what the last answer covers, unless asked, and marks it", () => {
        reminderNote("once", [ "2027-03-16 10:00" ]);
        writeState("once", "dismissed", "2027-03-16T10:00");
        expect(findReminders("2027-03-16")).toEqual([]);
        expect(findReminders("2027-03-16", { includeDismissed: true })[0].occurrence)
            .toMatchObject({ date: "2027-03-16", isDismissed: true });

        reminderNote("daily", [ "2027-03-14 10:00 RRULE:FREQ=DAILY" ]);
        writeState("daily", "dismissed", "2027-03-16T10:00");
        expect(occurrencesOf(findReminders("2027-03-15 -> 2027-03-20")))
            .toEqual([ "daily 2027-03-17 10:00" ]);
        expect(findReminders("2027-03-15 -> 2027-03-16")).toEqual([]);
        expect(findReminders("2027-03-15 -> 2027-03-20", { includeDismissed: true })
            .find(({ noteId }) => noteId === "daily")?.occurrence)
            .toMatchObject({ date: "2027-03-15", isDismissed: true });

        // A snoozed occurrence comes back, and the occurrences before it are dismissed.
        reminderNote("snoozed", [ "2027-03-14 11:00 RRULE:FREQ=DAILY" ]);
        writeState("snoozed", "snoozed", "2027-03-16T11:00");
        expect(findReminders("2027-03-15 -> 2027-03-20")
            .find(({ noteId }) => noteId === "snoozed")?.occurrence)
            .toMatchObject({ date: "2027-03-16", isDismissed: false });
        expect(findReminders("2027-03-15 -> 2027-03-20", { includeDismissed: true })
            .find(({ noteId }) => noteId === "snoozed")?.occurrence)
            .toMatchObject({ date: "2027-03-15", isDismissed: true });
    });

    it("gives a reminder of two notifications as two objects, each with its time and answer",
        () => {
            reminderNote("meeting",
                [ "2027-03-16 10:00 -> 11:30 notifyBeforeStart=10m notifyBeforeEnd=on" ]);
            writeState("meeting", "dismissed", "2027-03-16T10:00");
            const describe = ({ notifyBefore, notifyBeforeStartMinutes, notifyBeforeEndMinutes,
                occurrence }: ReminderInfo) =>
                ({ notifyBefore, notifyBeforeStartMinutes, notifyBeforeEndMinutes, ...occurrence });
            const fields = { notifyBeforeStartMinutes: 10, notifyBeforeEndMinutes: 0,
                date: "2027-03-16", time: "10:00", notifyDate: "2027-03-16" };
            expect(findReminders("2027-03-16", { includeDismissed: true }).map(describe)).toEqual([
                { notifyBefore: "start", ...fields, notifyTime: "09:50", isDismissed: true },
                { notifyBefore: "end", ...fields, notifyTime: "11:30", isDismissed: false }
            ]);
            expect(findReminders("2027-03-16").map(({ notifyBefore }) => notifyBefore))
                .toEqual([ "end" ]);
        });

    it("ignores a state that does not read or that names another key", () => {
        reminderNote("broken", [ "2027-03-16 10:00" ]);
        const { key } = readNoteReminders("broken", { zone: ZONE, allDayTime: "09:00" })
            .reminders[0];
        makeLabel("broken", "reminder:state", "not a state", T0,
            { attributeId: getStateAttributeId("broken", key) });
        reminderNote("other", [ "2027-03-16 10:00" ]);
        writeState("other", "dismissed", "2027-03-16T10:00", "AbCdEfGhIjKl");
        expect(noteIdsOf(findReminders("2027-03-16"))).toEqual([ "broken", "other" ]);
    });
});

describe("the order and the limit", () => {
    it("orders by occurrence with fixed ties, or the notes by a property", () => {
        reminderNote("b", [ "2027-03-16 10:00", "2027-03-16 10:00 notifyBeforeStart=1h" ]);
        reminderNote("a", [ "2027-03-16 10:00" ]);
        reminderNote("c", [ "2027-03-16 00:00", "2027-03-16" ]);
        reminderNote("aa", [ "2027-03-16 00:00" ]);
        makeNote("d");
        for (const [ name, value ] of [ [ "reminder", "" ], [ "startDate", "2027-03-15" ],
            [ "reminder:notifyBeforeStart", "2h" ], [ "reminder:notifyBeforeStart", "1h" ] ]) {
            makeLabel("d", name, value, T0);
        }
        // A reminder without a time comes first on its day, before a note ID that sorts first.
        const byOccurrence = [ "d 2027-03-15 60", "d 2027-03-15 120", "c 2027-03-16",
            "aa 2027-03-16 00:00", "c 2027-03-16 00:00", "a 2027-03-16 10:00",
            "b 2027-03-16 10:00", "b 2027-03-16 10:00 60" ];
        const range = "2027-03-15 -> 2027-03-16";
        expect(describeOrder(findReminders(range))).toEqual(byOccurrence);
        expect(describeOrder(findReminders(range, { orderDirection: "desc" })))
            .toEqual([ ...byOccurrence ].reverse());
        expect(describeOrder(findReminders(range, { orderBy: "relevancy" })))
            .toEqual(byOccurrence);
        expect(describeOrder(findReminders(range, { limit: 3 })))
            .toEqual(byOccurrence.slice(0, 3));
        expect(findReminders(range, { limit: 0 })).toHaveLength(8);
        expect(findReminders(range, { limit: null })).toHaveLength(8);

        // The notes as the search orders them, and the reminders of each note by occurrence.
        becca.getNoteOrThrow("a").title = "Zeta";
        becca.getNoteOrThrow("b").title = "Alpha";
        becca.getNoteOrThrow("c").title = "Mid";
        becca.getNoteOrThrow("d").title = "Omega";
        becca.getNoteOrThrow("aa").title = "Kappa";
        expect(describeOrder(findReminders(range, { orderBy: "title" }))).toEqual([
            "b 2027-03-16 10:00", "b 2027-03-16 10:00 60", "aa 2027-03-16 00:00", "c 2027-03-16",
            "c 2027-03-16 00:00", "d 2027-03-15 60", "d 2027-03-15 120", "a 2027-03-16 10:00" ]);
        expect(noteIdsInOrder(findReminders(range, { orderBy: "title", orderDirection: "desc" })))
            .toEqual([ "a", "d", "c", "aa", "b" ]);
    });

    it("counts reminders in the limit, where the search counts notes", () => {
        reminderNote("a", [ "2027-03-16 10:00", "2027-03-16 11:00" ]);
        reminderNote("b", [ "2027-03-16 09:00" ]);
        const params = { ...AS_SEARCH, orderBy: "title" };
        expect(noteIdsOf(findReminders("2027-03-16", params))).toEqual([ "a", "b" ]);
        expect(searchNoteIds("2027-03-16", { orderBy: "title" })).toEqual([ "a", "b" ]);
        expect(occurrencesOf(findReminders("2027-03-16", { ...params, limit: 2 })))
            .toEqual([ "a 2027-03-16 10:00", "a 2027-03-16 11:00" ]);
        expect(searchNoteIds("2027-03-16", { orderBy: "title", limit: 2 })).toEqual([ "a", "b" ]);
    });

    it("selects by the ancestor, its depth and the hoisted note, as the search does", () => {
        makeNote("folder");
        makeNote("sub", { parents: [ "folder" ] });
        reminderNote("child", [ "2027-03-16" ], [ "folder" ]);
        reminderNote("grandchild", [ "2027-03-16" ], [ "sub" ]);
        reminderNote("outside", [ "2027-03-16" ]);
        vi.spyOn(hoistedNoteService, "getHoistedNoteId").mockReturnValue("folder");
        const cases: [ Record<string, unknown>, string[] ][] = [
            [ { ancestorNoteId: "folder" }, [ "child", "grandchild" ] ],
            [ { ancestorNoteId: "folder", ancestorDepth: "eq1" }, [ "child" ] ],
            [ {}, [ "child", "grandchild", "outside" ] ],
            [ { ignoreHoistedNote: false }, [ "child", "grandchild" ] ]
        ];
        for (const [ params, expected ] of cases) {
            expect(noteIdsOf(findReminders("2027-03-16", { ...AS_SEARCH, ...params })),
                JSON.stringify(params)).toEqual(expected);
            expect(searchNoteIds("2027-03-16", params), JSON.stringify(params))
                .toEqual(expected);
        }
    });
});

describe("the range and startsAfter", () => {
    it("reads every form of range of the search, and refuses one that does not read", () => {
        reminderNote("today", [ "2027-03-16 14:30" ]);
        for (const range of [ "2027-03-16", "2027-03-16 14:30", "2027-03-16 -> 2027-03-22",
            "2027-03-16 → 2027-03-22", "2027-03-16 12:00 -> 18:00", "TODAY", "TODAY -> TODAY+6",
            "MONTH", "YEAR", "NOW -> NOW+3600", "14:30", "2027-03", "2027", "today-1 -> today" ]) {
            expect(codeOf(() => findReminders(range)), range).toBeNull();
        }
        expect(noteIdsOf(findReminders("TODAY"))).toEqual([ "today" ]);
        const cases: [ unknown, unknown, string ][] = [
            [ "2027-13-01", {}, "invalid-range" ],
            [ "tomorrow", {}, "invalid-range" ],
            [ "", {}, "invalid-range" ],
            [ "2027-03-16 -> 2027-03-15", {}, "end-before-start" ],
            [ 20270316, {}, "invalid-input" ],
            [ "TODAY", null, "invalid-input" ],
            [ "TODAY", [], "invalid-input" ],
            [ "TODAY", { limit: -1 }, "invalid-input" ],
            [ "TODAY", { limit: 1.5 }, "invalid-input" ],
            [ "TODAY", { limit: "3" }, "invalid-input" ],
            [ "TODAY", { orderDirection: "up" }, "invalid-input" ],
            [ "TODAY", { includeDismissed: "yes" }, "invalid-input" ],
            [ "TODAY", { ancestorNoteId: 1 }, "invalid-input" ],
            [ "TODAY", { startsAfter: 5 }, "invalid-input" ],
            [ "TODAY", { startsAfter: "TODAY -> TODAY+1" }, "invalid-range" ],
            [ "TODAY", { startsAfter: "+010000-01-01 09:00" }, "invalid-range" ],
            [ "TODAY", { startsAfter: "soon" }, "invalid-range" ]
        ];
        for (const [ range, params, code ] of cases) {
            expect(codeOf(() => findReminders(range, params)), `${range} ${JSON.stringify(params)}`)
                .toBe(code);
        }
        // A name that the query does not know is ignored, as the search ignores it.
        expect(findReminders("TODAY", { fastSearch: true, mystery: 1 })).toHaveLength(1);
    });

    it("gives the next start after startsAfter, past an occurrence that is going on", () => {
        reminderNote("daily", [ "2027-03-16 09:00 -> 11:00 RRULE:FREQ=DAILY" ]);
        const range = "2027-03-16 10:00 -> 2027-03-31";
        expect(occurrencesOf(findReminders(range))).toEqual([ "daily 2027-03-16 09:00" ]);
        for (const startsAfter of [ "2027-03-16 10:00", "2027-03-16 09:00", "NOW" ]) {
            expect(occurrencesOf(findReminders(range, { startsAfter })), startsAfter)
                .toEqual([ "daily 2027-03-17 09:00" ]);
        }
        expect(occurrencesOf(findReminders(range, { startsAfter: "2027-03-16 08:59" })))
            .toEqual([ "daily 2027-03-16 09:00" ]);
        // A date counts until its end.
        expect(occurrencesOf(findReminders("2027-03-16 -> 2027-03-31",
            { startsAfter: "2027-03-17" }))).toEqual([ "daily 2027-03-18 09:00" ]);
    });

    it("lists an event that crosses midnight once a day, at its own start", () => {
        reminderNote("night", [ "2027-03-16 22:00 -> 02:00 RRULE:FREQ=DAILY" ]);
        const listed: string[] = [];
        for (let day = 0; day < 7; day++) {
            let dayBefore = `TODAY+${day - 1}`;
            if (day === 0) {
                dayBefore = "TODAY-1";
            }
            listed.push(...occurrencesOf(findReminders(`TODAY+${day}`,
                { startsAfter: dayBefore })));
        }
        expect(listed).toEqual([ 16, 17, 18, 19, 20, 21, 22 ].map((day) =>
            `night 2027-03-${day} 22:00`));
    });

    it("reads TODAY and NOW on the clock of the process, not in the reminder zone", () => {
        reminderNote("monday", [ "2027-01-04" ]);
        reminderNote("tuesday", [ "2027-01-05" ]);
        // 23:30 in UTC is 01:30 of the next day in the reminder zone.
        useClock(Date.UTC(2027, 0, 4, 23, 30), "UTC");
        expect(noteIdsOf(findReminders("TODAY"))).toEqual([ "monday" ]);

        reminderNote("nine", [ "2027-01-01 09:00 RRULE:FREQ=DAILY" ]);
        const nowMs = Date.UTC(2027, 0, 4, 8, 30);
        useClock(nowMs, "UTC");
        expect(occurrencesOf(findReminders("NOW -> YEAR+1", { startsAfter: "NOW" }))
            .filter((line) => line.startsWith("nine"))).toEqual([ "nine 2027-01-04 09:00" ]);

        // The sample of the guide writes the current minute of the reminder zone.
        vi.useFakeTimers({ now: nowMs, toFake: [ "Date" ] });
        const zoneNow = new Date().toLocaleString("sv-SE", { timeZone: ZONE }).substring(0, 16);
        expect(zoneNow).toBe("2027-01-04 10:30");
        expect(occurrencesOf(findReminders(`${zoneNow} -> YEAR+1`, { startsAfter: zoneNow }))
            .filter((line) => line.startsWith("nine"))).toEqual([ "nine 2027-01-05 09:00" ]);

        // At the second 03:10 of the autumn change, the 03:30 of that day is the next start.
        reminderNote("early", [ "2026-10-20 03:30 RRULE:FREQ=DAILY" ]);
        const autumnMs = Date.UTC(2026, 9, 25, 1, 10);
        vi.setSystemTime(autumnMs);
        useClock(autumnMs, "UTC");
        const autumnNow = new Date().toLocaleString("sv-SE", { timeZone: ZONE })
            .substring(0, 16);
        expect(autumnNow).toBe("2026-10-25 03:10");
        expect(occurrencesOf(findReminders(`${autumnNow} -> YEAR+1`,
            { startsAfter: autumnNow })).filter((line) => line.startsWith("early")))
            .toEqual([ "early 2026-10-25 03:30" ]);
    });
});

describe("the cost of a query", () => {
    it("reads each note once, no more notes than the search, and each reminder once", () => {
        reminderNote("many", [ "2027-03-16 10:00", "2027-03-16 11:00",
            "2027-03-17 notifyBeforeStart=1d" ]);
        reminderNote("other", [ "2027-03-20" ]);
        makeNote("plain");
        const reads = vi.spyOn(ReminderQueryState.prototype, "getReminders");
        const occurrences = vi.spyOn(schedule, "findOccurrenceInRange");

        expect(findReminders("2027-03-16", AS_SEARCH)).toHaveLength(3);
        const queried = reads.mock.calls.map(([ noteId ]) => noteId).sort();
        expect(queried).toEqual([ "many", "other" ]);
        expect(occurrences).toHaveBeenCalledTimes(4);

        reads.mockClear();
        searchNoteIds("2027-03-16");
        expect(reads.mock.calls.map(([ noteId ]) => noteId).sort()).toEqual(queried);
    });
});

/** Empties Becca, with the options read from it, as on a server that has loaded it. */
function resetBecca(allDayTime: string) {
    resetTree();
    becca.loaded = true;
    setOption("reminderTimeZone", ZONE);
    setOption("reminderAllDayTime", allDayTime);
}

/** Runs the queries on a process clock in a zone, at `nowMs`. */
function useClock(nowMs: number, zoneName: string) {
    const zone = getReminderZone(zoneName);
    if (!zone) {
        throw new Error(`Unknown zone: ${zoneName}`);
    }
    vi.spyOn(ReminderQueryState.prototype, "getClock").mockReturnValue({
        nowMs, toLocalMinutes: (instantMs) => zone.toLocalMinutes(instantMs)
    });
}

function setOption(name: OptionNames, value: string) {
    new BOption({ name, value, isSynced: true });
}

function reminderNote(noteId: string, values: string[], parents = [ "root" ]) {
    makeNote(noteId, { parents });
    for (const value of values) {
        makeLabel(noteId, "reminder", value, T0);
    }
}

/** A state of the first reminder of a note, or of another key. */
function writeState(
    noteId: string, kind: "dismissed" | "snoozed", occurrence: string, otherKey?: string
) {
    const { key } = readNoteReminders(noteId, { zone: ZONE, allDayTime: "09:00" }).reminders[0];
    const value = formatReminderState({ key: otherKey ?? key, occurrence, kind, answeredMs: T0,
        untilMs: kind === "snoozed" ? T0 + 60_000 : null, atMs: T0 + 1000 });
    makeLabel(noteId, "reminder:state", value, T0,
        { attributeId: getStateAttributeId(noteId, key) });
}

/**
 * The notes that `note.hasReminderFor(<range>)` finds with the parameters of a backend script, in
 * the direction that the query takes by default.
 */
function searchNoteIds(range: string, params: Record<string, unknown> = {}) {
    const context = new SearchContext({ includeArchivedNotes: true, ignoreHoistedNote: true,
        orderDirection: "asc", ...params });
    const query = `note.hasReminderFor(${range.replace(/(\d)T(\d)/g, "$1 $2")})`;
    const noteIds = searchService.findResultsWithQuery(query, context).map(({ noteId }) => noteId);
    expect(context.getError(), query).toBeNull();
    return params.orderBy ? noteIds : noteIds.sort();
}

function noteIdsOf(results: ReminderInfo[]) {
    return [ ...new Set(results.map(({ noteId }) => noteId)) ].sort();
}

function noteIdsInOrder(results: ReminderInfo[]) {
    return [ ...new Set(results.map(({ noteId }) => noteId)) ];
}

/** Each result as its note, its occurrence and, past its start, its lead time. */
function describeOrder(results: ReminderInfo[]) {
    return results.map(({ noteId, occurrence, notifyBeforeStartMinutes }) =>
        [ noteId, occurrence?.date, occurrence?.time, notifyBeforeStartMinutes ]
            .filter((part) => part !== undefined).join(" "));
}

/** Each result as its note and the start of its occurrence. */
function occurrencesOf(results: ReminderInfo[]) {
    return results.map(({ noteId, occurrence }) =>
        [ noteId, occurrence?.date, occurrence?.time ].filter((part) => part).join(" "));
}

/** The code of a refusal, or `null` when the call works. */
function codeOf(call: () => unknown) {
    try {
        call();
    } catch (e) {
        if (e instanceof ReminderApiError) {
            return e.code;
        }
        throw e;
    }
    return null;
}
