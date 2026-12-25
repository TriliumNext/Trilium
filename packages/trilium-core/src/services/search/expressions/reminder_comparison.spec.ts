import type { OptionNames } from "@triliumnext/commons";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import becca from "../../../becca/becca.js";
import BOption from "../../../becca/entities/boption.js";
import { makeLabel, makeNote, makeRelation, resetTree } from "../../../test/reminder_fixtures.js";
import { collectReminderNotes } from "../../reminders/candidates.js";
import { readAllDayTime, readNoteReminders } from "../../reminders/definitions.js";
import { getReminderKey, getStateAttributeId } from "../../reminders/identity.js";
import { isReminderCategoryOff } from "../../reminders/index.js";
import { matchesRange } from "../../reminders/schedule.js";
import { formatReminderState, readState } from "../../reminders/state.js";
import SearchContext from "../search_context.js";
import { parseDateRange, readProcessClock } from "../services/date_range.js";
import searchService from "../services/search.js";
import type { SearchParams } from "../services/types.js";
import type Expression from "./expression.js";
import ReminderComparisonExp, { ReminderQueryState } from "./reminder_comparison.js";

const T0 = Date.UTC(2026, 0, 1);
const SETTINGS = { zone: "Europe/Bucharest", allDayTime: "09:00" };
const EXAMPLE = "note.hasReminderFor(TODAY -> TODAY+7)";
const ERRORS = {
    notCalled: "\"hasReminderFor\" is a search function, so its value goes in parentheses. "
        + `Example: ${EXAMPLE}`,
    missing: "Add a date or a range of dates between the parentheses of \"hasReminderFor\". "
        + `Example: ${EXAMPLE}`,
    dates: (value: string) => `"${value}" is not a date or a range of dates. Example: ${EXAMPLE}`,
    endBeforeStart: (value: string) => `The range "${value}" ends before it starts.`,
    notAvailable: "Reminders cannot be searched here.",
    brackets: "Did not find matching right parenthesis.",
    emptyNot: "\"not()\" needs a condition inside its parentheses. Example: #book and not(#read)"
};

beforeEach(() => {
    resetTree();
    // The options are read from Becca, as on a server that has loaded it.
    becca.loaded = true;
    setOption("reminderTimeZone", SETTINGS.zone);
    setOption("reminderAllDayTime", SETTINGS.allDayTime);
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe("which notes", () => {
    it("finds a shorthand reminder on its date, and not on the days around it", () => {
        reminderNote("dentist", "2026-12-09 14:30");

        expect(findByReminder("2026-12-09")).toEqual([ "dentist" ]);
        expect(findByReminder("2026-12-09 14:30")).toEqual([ "dentist" ]);
        expect(findByReminder("2026-12-08")).toEqual([]);
        expect(findByReminder("2026-12-10")).toEqual([]);
    });

    it("finds the entries of a calendar with the inheritable flag that have a start date", () => {
        calendar();
        entry("dated", "2026-12-09");
        makeNote("undated", { parents: [ "calendar" ] });
        entry("off", "2026-12-09");
        makeLabel("off", "reminder", "off", T0);

        expect(findByReminder("2026-12-09")).toEqual([ "dated" ]);
    });

    it("finds the note that takes a template with a #reminder, and not the template", () => {
        makeNote("template");
        makeLabel("template", "template", "", T0);
        makeLabel("template", "reminder", "", T0);
        makeLabel("template", "startDate", "2026-12-09", T0);
        makeNote("taker");
        makeRelation("taker", "template", "template", T0);

        expect(findByReminder("2026-12-09")).toEqual([ "taker" ]);
    });

    it("finds no reminder on an archived note, a note hidden on every path or a disabled label",
        () => {
            makeNote("archive");
            makeLabel("archive", "archived", "", T0, { isInheritable: true });
            reminderNote("archived", "2026-12-09", [ "archive" ]);
            makeNote("_hidden");
            reminderNote("hidden", "2026-12-09", [ "_hidden" ]);
            makeNote("disabled");
            makeLabel("disabled", "disabled:reminder", "2026-12-09", T0);
            reminderNote("visible", "2026-12-09");

            expect(findByReminder("2026-12-09")).toEqual([ "visible" ]);
            const everything: SearchParams = {
                includeArchivedNotes: true, includeHiddenNotes: true
            };
            expect(find("note.hasReminderFor(2026-12-09)", everything).noteIds)
                .toEqual([ "visible" ]);
            // The label itself is found on all of them.
            expect(find("#reminder = \"2026-12-09\"", everything).noteIds)
                .toEqual([ "archived", "hidden", "visible" ]);
        });

    it("finds a child that takes a #reminder through a relation that its folder passes on", () => {
        makeNote("template");
        makeLabel("template", "reminder", "", T0);
        makeNote("folder");
        makeRelation("folder", "inherit", "template", T0, { isInheritable: true });
        entry("child", "2026-12-09", [ "folder" ]);
        makeLabel("child", "scope", "", T0);
        makeNote("other");
        makeLabel("other", "scope", "", T0);

        expect(findByReminder("2026-12-09")).toEqual([ "child" ]);
        expect(find("#scope and note.hasReminderFor(2026-12-09)").noteIds).toEqual([ "child" ]);
    });

    it("misses no note that has a reminder, through the hidden root and around saved searches",
        () => {
            makeNote("template");
            makeLabel("template", "reminder", "", T0);
            makeNote("_hidden");
            makeRelation("_hidden", "inherit", "template", T0, { isInheritable: true });
            entry("clone", "2026-12-09", [ "root", "_hidden" ]);
            entry("hiddenOnly", "2026-12-09", [ "_hidden" ]);
            makeNote("search", { type: "search" });
            makeLabel("search", "reminder", "", T0, { isInheritable: true });
            entry("result", "2026-12-09", [ "search", "root" ]);
            entry("searchTaker", "2026-12-09", [ "root" ]);
            makeRelation("searchTaker", "template", "search", T0);

            expect(findByReminder("2026-12-09")).toEqual([ "clone", "searchTaker" ]);
            expect(find("note.hasReminderFor(2026-12-09)", { includeHiddenNotes: true }).noteIds)
                .toEqual([ "clone", "searchTaker" ]);
        });

    it("finds a protected note without a protected session, as its labels are not encrypted",
        () => {
            reminderNote("secret", "2026-12-09 14:30");
            becca.getNoteOrThrow("secret").isProtected = true;

            expect(findByReminder("2026-12-09")).toEqual([ "secret" ]);
        });

    it("reads a note's own shorthand beside an #reminder=off that it owns", () => {
        calendar();
        entry("entry", "2026-12-05");
        makeLabel("entry", "reminder", "off", T0);
        makeLabel("entry", "reminder", "2026-12-09", T0);

        expect(findByReminder("2026-12-09")).toEqual([ "entry" ]);
        expect(findByReminder("2026-12-05")).toEqual([]);
    });
});

describe("several reminders on one note", () => {
    it("matches when one of them does", () => {
        reminderNote("shorthands", "2026-12-01");
        makeLabel("shorthands", "reminder", "2026-12-09", T0);
        calendar();
        entry("leads", "2026-12-20");
        makeLabel("leads", "reminder:notifyBeforeStart", "7d", T0);
        makeLabel("leads", "reminder:notifyBeforeStart", "1d", T0);
        entry("both", "2026-12-22");
        makeLabel("both", "reminder", "2026-12-24", T0);
        reminderNote("readable", "tomorrow");
        makeLabel("readable", "reminder", "2026-12-26", T0);

        expect(findByReminder("2026-12-09")).toEqual([ "shorthands" ]);
        expect(findByReminder("2026-12-13")).toEqual([ "leads" ]);
        expect(findByReminder("2026-12-19")).toEqual([ "leads" ]);
        expect(findByReminder("2026-12-16")).toEqual([]);
        expect(findByReminder("2026-12-22")).toEqual([ "both" ]);
        expect(findByReminder("2026-12-24")).toEqual([ "both" ]);
        expect(findByReminder("2026-12-26")).toEqual([ "readable" ]);
    });

    it("reads at most 50 shorthand labels of a note", () => {
        makeNote("many");
        for (let index = 1; index <= 51; index++) {
            const day = new Date(Date.UTC(2027, 0, index)).toISOString().slice(0, 10);
            makeLabel("many", "reminder", day, T0);
        }

        expect(findByReminder("2027-02-19")).toEqual([ "many" ]);
        expect(findByReminder("2027-02-20")).toEqual([]);
    });

    it("keeps the first of two labels with the same start, as the reminder service does", () => {
        reminderNote("meeting", "2026-12-01 10:00 -> 11:00");
        makeLabel("meeting", "reminder", "2026-12-01 10:00 -> 12:00", T0);
        makeLabel("meeting", "reminder", "2026-12-01 15:00", T0);

        expect(findByReminder("2026-12-01 10:30")).toEqual([ "meeting" ]);
        expect(findByReminder("2026-12-01 11:30")).toEqual([]);
        expect(findByReminder("2026-12-01 15:00")).toEqual([ "meeting" ]);
    });
});

describe("the notification about the end", () => {
    it("finds the advance time of the end, which the span leaves out", () => {
        reminderNote("meeting", "2027-03-16 10:00 -> 11:30 notifyBeforeEnd=on");
        reminderNote("early", "2027-03-16 10:00 -> 11:30 notifyBeforeEnd=3h");
        reminderNote("startOnly", "2027-03-16 10:00 -> 11:30");

        expect(findByReminder("2027-03-16 11:30")).toEqual([ "meeting" ]);
        expect(findByReminder("2027-03-16 08:30")).toEqual([ "early" ]);
    });

    it("ends an event without times at the midnight after its last day, whatever its end time",
        () => {
            reminderNote("range", "2027-03-16 -> 2027-03-18");
            reminderNote("endTime", "2027-03-16 -> 2027-03-18 17:00");

            expect(findByReminder("2027-03-18")).toEqual([ "endTime", "range" ]);
            expect(findByReminder("2027-03-19")).toEqual([]);
        });
});

describe("what does not count", () => {
    it("finds an answered occurrence, one before effectiveSince, and with the category off", () => {
        reminderNote("dismissed", "2026-12-09 14:30");
        const key = getReminderKey({
            reminderClass: "reminder", anchorId: null, start: "2026-12-09T14:30", recurrence: null,
            leadTime: { days: 0, minutes: 0 }, end: null
        });
        const answeredMs = Date.UTC(2026, 11, 9, 12, 31);
        makeLabel("dismissed", "reminder:state", formatReminderState({
            key, occurrence: "2026-12-09T14:30", kind: "dismissed", answeredMs, untilMs: null,
            atMs: answeredMs
        }), answeredMs, { attributeId: getStateAttributeId("dismissed", key) });
        expect(readState("dismissed", key)?.kind).toBe("dismissed");

        const writtenMs = Date.UTC(2027, 5, 1);
        makeNote("late");
        makeLabel("late", "reminder", "2026-12-09", writtenMs);
        expect(readNoteReminders("late", SETTINGS).reminders[0].effectiveSinceMs).toBe(writtenMs);

        setOption("notificationDisabledCategories", "[\"reminder\"]");
        setOption("reminderTimeZone", "");
        expect(isReminderCategoryOff()).toBe(true);

        expect(findByReminder("2026-12-09")).toEqual([ "dismissed", "late" ]);
    });

    it("reads the all-day time of the option", () => {
        reminderNote("birthday", "2026-12-09 notifyBeforeStart=1d");
        setOption("reminderAllDayTime", "18:00");

        expect(find("note.hasReminderFor(2026-12-08 18:00)").noteIds).toEqual([ "birthday" ]);
        expect(find("note.hasReminderFor(2026-12-08 09:00)").noteIds).toEqual([]);

        // Without the option, a reminder without a time is at 09:00.
        delete becca.options.reminderAllDayTime;
        expect(find("note.hasReminderFor(2026-12-08 09:00)").noteIds).toEqual([ "birthday" ]);
    });
});

describe("with the rest of the search", () => {
    beforeEach(() => {
        makeNote("work");
        reminderNote("weeklyMeeting", "2026-12-09 10:00", [ "work" ]);
        makeLabel("weeklyMeeting", "x", "", T0);
        makeNote("child", { parents: [ "weeklyMeeting" ] });
        makeNote("grandchild", { parents: [ "child" ] });
        makeNote("parent");
        reminderNote("call", "2026-12-09 11:00", [ "parent" ]);
        makeNote("plain");
        makeLabel("plain", "x", "", T0);
        makeNote("offNote");
        makeLabel("offNote", "reminder", "off", T0);
        makeNote("pointer");
        makeRelation("pointer", "event", "call", T0);
    });

    it("combines with and, or, a group, not() and full text", () => {
        expect(find("note.hasReminderFor(2026-12-09) and #x").noteIds)
            .toEqual([ "weeklyMeeting" ]);
        expect(find("#x and note.hasReminderFor(2026-12-09)").noteIds)
            .toEqual([ "weeklyMeeting" ]);
        expect(find("note.hasReminderFor(2026-12-09) #x").noteIds).toEqual([ "weeklyMeeting" ]);
        expect(find("note.hasReminderFor(2026-12-09) or #x").noteIds)
            .toEqual([ "call", "plain", "weeklyMeeting" ]);
        expect(find("(note.hasReminderFor(2026-12-09 10:00) "
            + "or note.hasReminderFor(2026-12-09 11:00)) and #x").noteIds)
            .toEqual([ "weeklyMeeting" ]);
        expect(find("#x and not(note.hasReminderFor(2026-12-09))").noteIds).toEqual([ "plain" ]);
        expect(find("meeting note.hasReminderFor(2026-12-09)").noteIds)
            .toEqual([ "weeklyMeeting" ]);
    });

    it("follows relations and traversals to the notes that have the reminder", () => {
        expect(find("~event.hasReminderFor(2026-12-09)").noteIds).toEqual([ "pointer" ]);
        expect(find("note.parents.hasReminderFor(2026-12-09)").noteIds).toEqual([ "child" ]);
        expect(find("note.children.hasReminderFor(2026-12-09)").noteIds)
            .toEqual([ "parent", "work" ]);
        // A subtree includes its own root, so `ancestors` finds the notes themselves too.
        expect(find("note.ancestors.hasReminderFor(2026-12-09)").noteIds)
            .toEqual([ "call", "child", "grandchild", "weeklyMeeting" ]);
        expect(find("note.labels.reminder = off").noteIds).toEqual([ "offNote" ]);
    });

    it("keeps orderBy, limit and a fast search", () => {
        const ordered = find("note.hasReminderFor(2026-12-09) orderBy note.title desc limit 1");
        expect(ordered).toEqual({ noteIds: [ "weeklyMeeting" ], error: null });
        expect(find("note.hasReminderFor(2026-12-09)", { fastSearch: true }).noteIds)
            .toEqual([ "call", "weeklyMeeting" ]);
    });

    it("keeps the parameters of a search: the quick search, an ancestor, an order and a limit",
        () => {
            const day = "note.hasReminderFor(2026-12-09)";
            expect(find(day, { fuzzyAttributeSearch: true }).noteIds)
                .toEqual([ "call", "weeklyMeeting" ]);
            expect(find(day, { ancestorNoteId: "work" }).noteIds).toEqual([ "weeklyMeeting" ]);
            expect(find(day, { orderBy: "title", orderDirection: "desc", limit: 1 }).noteIds)
                .toEqual([ "weeklyMeeting" ]);
        });

    it("finds nothing for a saved search in error, and gives its error", () => {
        makeNote("saved", { type: "search" });
        makeLabel("saved", "searchString", "note.hasReminderFor(2026-02-30)", T0);

        const saved = searchService.searchFromNote(becca.getNoteOrThrow("saved"));
        expect(saved.searchResultNoteIds).toEqual([]);
        expect(saved.error).toBe(ERRORS.dates("2026-02-30"));
    });

    it("reads the dates in every form: quoted, either arrow, any spacing and case", () => {
        const expected = [ "call", "weeklyMeeting" ];
        for (const query of [
            "note.hasReminderFor(2026-12-08 -> 2026-12-09)",
            "note.hasReminderFor(\"2026-12-08 -> 2026-12-09\")",
            "note.hasReminderFor(2026-12-08→2026-12-09)",
            "note.hasReminderFor(2026-12-08->2026-12-09)",
            "NOTE.HASREMINDERFOR(2026-12-08 → 2026-12-09)",
            "note.hasReminderFor('2026-12-08'->'2026-12-09')",
            "note.hasReminderFor ( 2026-12-08\n-> 2026-12-09 )",
            "note.hasReminderFor(2026-12-09 09:00 -> 11:00)",
            "note.hasReminderFor(2026-12-09T10:00->11:00)",
            "=note.hasReminderFor(2026-12-08 -> 2026-12-09)"
        ]) {
            expect(find(query), query).toEqual({ noteIds: expected, error: null });
        }
    });
});

describe("the clock", () => {
    it("names today, this week and this month by the process clock", () => {
        vi.useFakeTimers({ now: new Date(2026, 11, 6, 10, 15), toFake: [ "Date" ] });
        reminderNote("today", "2026-12-06 18:00");
        reminderNote("nextWeek", "2026-12-12");
        reminderNote("lastMonth", "2026-11-30 23:59");

        expect(find("note.hasReminderFor(TODAY)").noteIds).toEqual([ "today" ]);
        // A quoted keyword still names today: a range has no text to compare.
        expect(find("note.hasReminderFor(\"today\")").noteIds).toEqual([ "today" ]);
        expect(find("note.hasReminderFor(today -> today + 6)").noteIds)
            .toEqual([ "nextWeek", "today" ]);
        expect(find("note.hasReminderFor(MONTH)").noteIds).toEqual([ "nextWeek", "today" ]);
        expect(find("note.hasReminderFor(TODAY+1)").noteIds).toEqual([]);
        expect(find("note.hasReminderFor(NOW -> 18:00)").noteIds).toEqual([ "today" ]);
        expect(find("note.hasReminderFor(MONTH-1)").noteIds).toEqual([ "lastMonth" ]);
    });
});

describe("a query in error", () => {
    beforeEach(() => {
        vi.useFakeTimers({ now: new Date(2026, 11, 6, 10, 15), toFake: [ "Date" ] });
        reminderNote("due", "2026-12-06 18:00");
        makeNote("scoped");
        makeLabel("scoped", "scope", "", T0);
        reminderNote("scopedDue", "2026-12-06 09:00");
        makeLabel("scopedDue", "scope", "", T0);
        makeNote("target");
        reminderNote("pointer", "2026-12-06", [ "root" ]);
        makeRelation("pointer", "event", "target", T0);
    });

    it("finds no note for every refusal of the function, with its text", () => {
        const rows: [ string, string ][] = [
            [ "note.hasReminderFor", ERRORS.notCalled ],
            [ "note.hasReminderFor = TODAY", ERRORS.notCalled ],
            [ "note.hasReminderFor >= TODAY", ERRORS.notCalled ],
            [ "note.hasReminderFor TODAY", ERRORS.notCalled ],
            [ "note.hasReminderFor()", ERRORS.missing ],
            [ "note.hasReminderFor(\"\")", ERRORS.missing ],
            [ "note.hasReminderFor(tomorrow)", ERRORS.dates("TOMORROW") ],
            [ "note.hasReminderFor(2026-02-30)", ERRORS.dates("2026-02-30") ],
            [ "note.hasReminderFor(TODAY meeting)", ERRORS.dates("TODAY MEETING") ],
            [ "#scope and not(note.hasReminderFor(2026-02-30))", ERRORS.dates("2026-02-30") ],
            [ "#scope or note.hasReminderFor(2026-02-30)", ERRORS.dates("2026-02-30") ],
            [ "note.hasReminderFor(2026-12-09 -> 2026-12-01)",
                ERRORS.endBeforeStart("2026-12-09 -> 2026-12-01") ],
            [ "~event.hasReminderFor(2026-02-30)", ERRORS.dates("2026-02-30") ],
            [ "note.parents.hasReminderFor(2026-02-30)", ERRORS.dates("2026-02-30") ]
        ];
        for (const [ query, error ] of rows) {
            expect(find(query), query).toEqual({ noteIds: [], error });
            expect(searchService.searchNotes(query), query).toEqual([]);
            expect(searchService.validateSearchQuery(query), query).toBe(error);
        }
    });

    it("finds no note for an error elsewhere in a query that calls the function", () => {
        const rows: [ string, string ][] = [
            [ "#scope and not(note.hasReminderFor(TODAY)", ERRORS.brackets ],
            [ "#scope and (note.hasReminderFor(TODAY", ERRORS.brackets ],
            [ "note.foo = 1 and note.hasReminderFor(TODAY)", "Unrecognized note property \"foo\"" ],
            [ "note.hasReminderFor(TODAY) and note.foo = 1", "Unrecognized note property \"foo\"" ],
            [ "note.hasReminderFor(TODAY) or note.content >= x", "operator >= given" ],
            [ "#scope and note.relations.labels.hasReminderFor(2026-02-30)",
                ERRORS.dates("2026-02-30") ],
            [ "#scope and note.relations.relations.hasReminderFor(2026-02-30)",
                ERRORS.dates("2026-02-30") ],
            [ "#scope and note.\"hasReminderFor\"(2026-02-30)", ERRORS.dates("2026-02-30") ],
            [ "#scope and note.hasReminderFor(TODAY) orderBy note.hasReminderFor",
                "Unrecognized property specifier hasreminderfor" ],
            [ "note.labels.limit = x and note.foo = 1 and note.hasReminderFor(TODAY)",
                "Unrecognized note property \"foo\"" ],
            [ "note.labels.orderby = x and note.foo = 1 and note.hasReminderFor(TODAY)",
                "Unrecognized note property \"foo\"" ],
            [ "note.hasReminderFor(TODAY) and not()", ERRORS.emptyNot ]
        ];
        for (const [ query, error ] of rows) {
            const { noteIds, error: reported } = find(query);
            expect(noteIds, query).toEqual([]);
            expect(reported, query).toContain(error);
            expect(searchService.searchNotes(query), query).toEqual([]);
        }
    });

    it("keeps what a query without the function returns, error and notes", () => {
        becca.getNoteOrThrow("target").title = "note.hasReminderFor(TODAY)";
        const everyNote = [ "due", "pointer", "root", "scoped", "scopedDue", "target" ];
        expect(find("#scope orderBy note.hasReminderFor")).toEqual({
            noteIds: [ "scoped", "scopedDue" ],
            error: "Unrecognized property specifier hasreminderfor"
        });
        expect(find("#scope and (#x")).toEqual({ noteIds: everyNote, error: ERRORS.brackets });
        // An empty `not()` keeps its notes and reports its error.
        expect(find("#scope and not()")).toEqual({ noteIds: everyNote, error: ERRORS.emptyNot });
        const labelled = find("note.labels.reminder = off and note.foo = 1");
        expect(labelled.noteIds).toEqual(everyNote);
        expect(labelled.error).toContain("Unrecognized note property \"foo\"");
        expect(find("\"note.hasReminderFor(TODAY)\""))
            .toEqual({ noteIds: [ "target" ], error: null });
    });

    it("refuses the function where a filter limits the notes that the query can read", () => {
        const filtered: SearchParams = { noteFilter: () => true };
        for (const query of [
            "#scope and not(note.hasReminderFor(TODAY))", "#scope or note.hasReminderFor(TODAY)",
            "note.hasReminderFor(TODAY)", "note.hasReminderFor()", "note.hasReminderFor(tomorrow)",
            "#scope and note.relations.labels.hasReminderFor(TODAY)"
        ]) {
            expect(find(query, filtered), query)
                .toEqual({ noteIds: [], error: ERRORS.notAvailable });
            expect(searchService.searchNotes(query, filtered), query).toEqual([]);
        }
        expect(find("#scope and (note.hasReminderFor(TODAY", filtered))
            .toEqual({ noteIds: [], error: ERRORS.brackets });
        // The share's lint route validates without the filter.
        expect(searchService.validateSearchQuery("note.hasReminderFor(TODAY)")).toBeNull();
    });

    it("counts each call of the function, and the errors of its own query", () => {
        const context = new SearchContext();
        searchService.findResultsWithQuery(
            "note.hasReminderFor(TODAY) and note.parents.hasReminderFor(TODAY)", context);
        expect([ context.strictClauseCount, context.errorCount ]).toEqual([ 2, 0 ]);

        searchService.findResultsWithQuery("note.foo = 1", context);
        expect([ context.strictClauseCount, context.errorCount ]).toEqual([ 2, 1 ]);
        // The error of an earlier query refuses nothing, and `getError()` keeps the first one.
        expect(ids(searchService.findResultsWithQuery("note.hasReminderFor(TODAY)", context)))
            .toEqual([ "due", "pointer", "scopedDue" ]);
        expect(context.getError()).toContain("Unrecognized note property \"foo\"");
    });
});

describe("one state per query", () => {
    beforeEach(() => {
        reminderNote("month", "2026-12-20");
        reminderNote("today", "2026-12-06");
        for (const source of [ "a", "b", "c" ]) {
            makeNote(source);
            makeRelation(source, "event", source === "c" ? "month" : "today", T0);
        }
        vi.useFakeTimers({ now: new Date(2026, 11, 6, 10, 15), toFake: [ "Date" ] });
    });

    it("reads the candidates once, for every call and every relation", () => {
        const reads = vi.spyOn(becca, "findAttributes");
        const context = new SearchContext({ debug: true });
        const found = searchService.findResultsWithQuery(
            "note.hasReminderFor(MONTH) and not(note.hasReminderFor(TODAY))", context);
        expect(ids(found)).toEqual([ "month" ]);
        expect(countReminderReads(reads)).toBe(1);
        const comparisons = findComparisons(readDebugExpression(context));
        expect(comparisons).toHaveLength(2);
        expect(stateOf(comparisons[0])).toBe(stateOf(comparisons[1]));
        // ETAPI returns the debug output after the search, with the state's maps as `{}`.
        const debugOutput = JSON.stringify(context.debugInfo);
        expect(debugOutput).toContain("\"name\":\"ReminderComparisonExp\"");
        expect(debugOutput).toContain("\"reminders\":{}");

        reads.mockClear();
        expect(find("~event.hasReminderFor(TODAY)").noteIds).toEqual([ "a", "b" ]);
        expect(countReminderReads(reads)).toBe(1);
    });

    it("reads nothing for an empty input", () => {
        const reads = vi.spyOn(becca, "findAttributes");
        expect(find("#nothing and note.hasReminderFor(TODAY)").noteIds).toEqual([]);
        expect(countReminderReads(reads)).toBe(0);
    });

    it("answers a second run as the first, as a progressive search runs it", () => {
        const context = new SearchContext({ debug: true });
        expect(ids(searchService.findResultsWithQuery("note.hasReminderFor(TODAY)", context)))
            .toEqual([ "today" ]);
        const expression = readDebugExpression(context);
        becca.getNoteOrThrow("today").getOwnedLabels("reminder")[0].value = "2026-12-07";

        const reads = vi.spyOn(ReminderQueryState.prototype, "getReminders");
        const again = expression.execute(becca.getAllNoteSet(), {}, context);
        expect(again.notes.map(({ noteId }) => noteId)).toEqual([ "today" ]);
        expect(reads).not.toHaveBeenCalled();
        expect(find("note.hasReminderFor(TODAY)").noteIds).toEqual([]);
    });

    it("reads the clock once", () => {
        const state = new ReminderQueryState();
        expect(state.getClock()).toBe(state.getClock());
    });

    it("keeps, for a query, the occurrence of each reminder of the notes that match", () => {
        reminderNote("dentist", "2026-12-09 14:30");
        reminderNote("later", "2026-12-20");
        const parsed = parseDateRange("2026-12-09", readProcessClock());
        if (!("range" in parsed)) {
            throw new Error("The range does not read.");
        }
        const expression = new ReminderComparisonExp(parsed.range, new ReminderQueryState(), {
            reminderClass: null,
            query: { includeDismissed: true, includeAdvanceNotification: false, startsAfter: null }
        });
        const matched = expression.execute(becca.getAllNoteSet());
        expect(matched.notes.map(({ noteId }) => noteId)).toEqual([ "dentist" ]);
        expect(expression.getFound("dentist").map(({ definition, isDismissed }) =>
            [ definition.noteId, isDismissed ])).toEqual([ [ "dentist", false ] ]);
        expect(expression.getFound("later")).toEqual([]);
    });

    it("gives a context used for a second query a new state", () => {
        const context = new SearchContext();
        expect(ids(searchService.findResultsWithQuery("note.hasReminderFor(TODAY)", context)))
            .toEqual([ "today" ]);
        becca.getNoteOrThrow("today").getOwnedLabels("reminder")[0].value = "2026-12-07";
        expect(ids(searchService.findResultsWithQuery("note.hasReminderFor(TODAY)", context)))
            .toEqual([]);

        vi.setSystemTime(new Date(2026, 11, 7, 10, 15));
        expect(ids(searchService.findResultsWithQuery("note.hasReminderFor(TODAY)", context)))
            .toEqual([ "today" ]);
    });
});

/** Searches as the routes do, and gives the note IDs in order of ID with the first error. */
function find(query: string, params: SearchParams = {}) {
    const context = new SearchContext(params);
    const noteIds = ids(searchService.findResultsWithQuery(query, context));
    return { noteIds, error: context.getError() };
}

/**
 * Searches for a range, and checks the answer against a read of every note without the candidates,
 * and that every note with a reminder is a candidate.
 */
function findByReminder(operand: string) {
    const { noteIds, error } = find(`note.hasReminderFor(${operand})`);
    expect(error, operand).toBeNull();

    const parsed = parseDateRange(operand, readProcessClock());
    if (!("range" in parsed)) {
        throw new Error(`${operand} is a range.`);
    }
    const allDayTime = readAllDayTime(SETTINGS.allDayTime);
    const candidates = collectReminderNotes();
    const everyNote: string[] = [];
    for (const noteId of Object.keys(becca.notes)) {
        const { reminders } = readNoteReminders(noteId, SETTINGS);
        if (reminders.length > 0) {
            expect(candidates.has(noteId), `candidate ${noteId}`).toBe(true);
        }
        if (reminders.some(({ schedule }) => matchesRange(schedule, allDayTime, parsed.range))) {
            everyNote.push(noteId);
        }
    }
    expect(noteIds, operand).toEqual(everyNote.sort());
    return noteIds;
}

function ids(results: { noteId: string }[]) {
    return results.map(({ noteId }) => noteId).sort();
}

function setOption(name: OptionNames, value: string) {
    new BOption({ name, value, isSynced: true });
}

function reminderNote(noteId: string, value: string, parents = [ "root" ]) {
    makeNote(noteId, { parents });
    makeLabel(noteId, "reminder", value, T0);
}

/** A calendar under the root with the inheritable flag. */
function calendar() {
    makeNote("calendar");
    makeLabel("calendar", "reminder", "", T0, { isInheritable: true });
}

/** A note with a start date, under the calendar by default. */
function entry(noteId: string, startDate: string, parents = [ "calendar" ]) {
    makeNote(noteId, { parents });
    makeLabel(noteId, "startDate", startDate, T0);
}

function countReminderReads(reads: { mock: { calls: unknown[][] } }) {
    return reads.mock.calls.filter(([ type, name ]) => type === "label" && name === "reminder")
        .length;
}

/** The expression that a search in debug mode keeps. */
function readDebugExpression(context: SearchContext) {
    const info = context.debugInfo as { expression: Expression } | null;
    if (!info) {
        throw new Error("The search ran without debug mode.");
    }
    return info.expression;
}

/** The `ReminderComparisonExp` nodes of an expression tree. */
function findComparisons(root: object): ReminderComparisonExp[] {
    const found: ReminderComparisonExp[] = [];
    const pending: unknown[] = [ root ];
    for (let item = pending.pop(); item !== undefined; item = pending.pop()) {
        if (item instanceof ReminderComparisonExp) {
            found.push(item);
        } else if (item && typeof item === "object" && !(item instanceof Map)) {
            pending.push(...Object.values(item));
        }
    }
    return found;
}

function stateOf(comparison: ReminderComparisonExp) {
    return (comparison as unknown as { state: object }).state;
}
