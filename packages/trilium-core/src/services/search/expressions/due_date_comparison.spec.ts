import type { OptionNames } from "@triliumnext/commons";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import becca from "../../../becca/becca.js";
import BOption from "../../../becca/entities/boption.js";
import { makeLabel, makeNote, makeRelation, resetTree } from "../../../test/reminder_fixtures.js";
import SearchContext from "../search_context.js";
import searchService from "../services/search.js";
import type { SearchParams } from "../services/types.js";
import { ReminderQueryState } from "./reminder_comparison.js";

const T0 = Date.UTC(2026, 0, 1);

beforeEach(() => {
    resetTree();
    // The options are read from Becca, as on a server that has loaded it.
    becca.loaded = true;
    setOption("reminderTimeZone", "Europe/Bucharest");
    setOption("reminderAllDayTime", "09:00");
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe("note.isDueOn()", () => {
    it("finds a task by its due date, whether it notifies or not and whatever its state", () => {
        task("plain", { dueDate: "2026-12-25" });
        task("notifying", { dueDate: "2026-12-25", due: "" });
        task("early", { dueDate: "2026-12-25", due: "", "due:notifyBeforeStart": "1d" });
        task("silent", { dueDate: "2026-12-25", due: "off" });
        task("done", { dueDate: "2026-12-25", due: "", taskState: "done" });
        task("cancelled", { dueDate: "2026-12-25", taskState: "cancelled" });
        task("answered", { dueDate: "2026-12-25", due: "", "reminder:state": "gevispsAxOGp x" });
        task("timed", { dueDate: "2026-12-25", dueTime: "17:00" });
        task("later", { dueDate: "2026-12-26" });
        task("event", { startDate: "2026-12-25", reminder: "" });
        task("undated", { due: "" });
        task("unreadable", { dueDate: "Christmas" });
        task("unreadableLabel", { due: "Christmas | Party" });
        task("badTime", { dueDate: "2026-12-25", dueTime: "5 pm" });

        const all = [ "answered", "cancelled", "done", "early", "notifying", "plain", "silent",
            "timed" ];
        expect(find("2026-12-25")).toEqual(all);
        expect(find("2026-12-24")).toEqual([]);
        expect(find("2026-12")).toEqual([ ...all, "later" ].sort());
        // A date without a time lasts the whole day, and one with a time that minute.
        expect(find("2026-12-25 17:00")).toEqual(all);
        expect(find("2026-12-25 16:59")).toEqual(all.filter((id) => id !== "timed"));
    });

    it("finds each date of a rule, the due date itself among them", () => {
        // 25 December 2026 is a Friday.
        task("monthly", { dueDate: "2026-12-25", taskRecurrence: "RRULE:FREQ=MONTHLY" });
        task("mondays", { dueDate: "2026-12-25",
            taskRecurrence: "RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=2" });
        task("ended", { dueDate: "2026-12-25", due: "",
            taskRecurrence: "RRULE:FREQ=WEEKLY;UNTIL=20261220" });
        task("label", { due: "2026-12-25 RRULE:FREQ=WEEKLY;UNTIL=20261220 | Label" });
        task("unsupported", { dueDate: "2026-12-25", taskRecurrence: "RRULE:FREQ=HOURLY" });
        task("event", { startDate: "2026-12-25", reminder: "",
            recurrence: "RRULE:FREQ=WEEKLY;UNTIL=20261220" });

        expect(find("2026-12-25")).toEqual([ "ended", "label", "mondays", "monthly" ]);
        expect(find("2026-12-28")).toEqual([ "mondays" ]);
        expect(find("2027-01-01")).toEqual([]);
        expect(find("2027-01-04")).toEqual([]);
        expect(find("2027-01-25")).toEqual([ "monthly" ]);
        // The event starts with a date that its rule lacks, which is none of its dates.
        for (const range of [ "2026-12-25", "2027-01-01" ]) {
            expect(searchIds(`note.hasReminderFor(${range})`), range).toEqual([]);
        }
    });

    it("finds each due date that a note's own labels give, and those that it takes", () => {
        task("several", { dueDate: "2026-12-20" });
        makeLabel("several", "due", "2026-12-25 notifyBeforeStart=off | One", T0);
        makeLabel("several", "due", "2026-12-28 | Two", T0);
        makeNote("template");
        makeLabel("template", "template", "", T0);
        makeLabel("template", "dueDate", "2026-12-25", T0);
        makeNote("taker");
        makeRelation("taker", "template", "template", T0);
        makeNote("project");
        makeLabel("project", "dueDate", "2026-12-28", T0, { isInheritable: true });
        makeLabel("project", "due", "2026-12-25", T0, { isInheritable: true });
        makeNote("child", { parents: [ "project" ] });

        // A shorthand counts on the note that owns it.
        expect(find("2026-12-25")).toEqual([ "project", "several", "taker" ]);
        expect(find("2026-12-28")).toEqual([ "child", "project", "several" ]);
        expect(find("2026-12-20")).toEqual([ "several" ]);
    });

    it("takes the notes of the search: archived and hidden ones only where it has them", () => {
        makeNote("_hidden");
        makeNote("hidden", { parents: [ "_hidden" ] });
        makeLabel("hidden", "dueDate", "2026-12-25", T0);
        task("archived", { dueDate: "2026-12-25", archived: "" });
        task("shown", { dueDate: "2026-12-25" });
        expect(find("2026-12-25")).toEqual([ "shown" ]);
        expect(find("2026-12-25", { includeArchivedNotes: true })).toEqual([ "archived", "shown" ]);
    });

    it("combines with labels, relations and the other functions, on the clock of the query", () => {
        vi.useFakeTimers({ toFake: [ "Date" ] });
        vi.setSystemTime(new Date(2026, 11, 24, 10, 15));
        task("both", { dueDate: "2026-12-25", reminder: "2026-12-25" });
        task("open", { dueDate: "2026-12-25", taskState: "doing" });
        makeNote("author");
        makeRelation("author", "work", "open", T0);

        expect(searchIds("note.isDueOn(TODAY+1)")).toEqual([ "both", "open" ]);
        expect(searchIds("note.isDueOn(TODAY -> TODAY+7) and #taskState = doing"))
            .toEqual([ "open" ]);
        expect(searchIds("note.isDueOn(TODAY+1) and note.hasReminderFor(TODAY+1)"))
            .toEqual([ "both" ]);
        expect(searchIds("note.isDueOn(TODAY+1) and not(note.hasReminderFor(TODAY+1))"))
            .toEqual([ "open" ]);
        expect(searchIds("~work.isDueOn(TODAY+1)")).toEqual([ "author" ]);
        expect(searchIds("note.isDueOn(TODAY)")).toEqual([]);
        // The class reminder has no due date.
        expect(searchIds("note.hasReminderFor(TODAY+1)")).toEqual([ "both" ]);
    });

    it("reads each candidate once for a query, and is refused on share pages", () => {
        for (let index = 0; index < 5; index++) {
            task(`task${index}`, { dueDate: "2026-12-25" });
        }
        makeNote("plain");
        const passes = vi.spyOn(ReminderQueryState.prototype, "getPass");
        expect(searchIds("note.isDueOn(2026-12-25) and note.isDueOn(2026-12-25)")).toHaveLength(5);
        // Two comparisons, five notes each.
        expect(passes).toHaveBeenCalledTimes(10);

        const context = new SearchContext();
        context.noteFilter = () => true;
        expect(searchService.findResultsWithQuery("note.isDueOn(2026-12-25)", context)).toEqual([]);
        expect(context.getError()).toBe("Due dates cannot be searched here.");
    });
});

/** A note under the root with labels. */
function task(noteId: string, labels: Record<string, string>) {
    makeNote(noteId);
    for (const [ name, value ] of Object.entries(labels)) {
        makeLabel(noteId, name, value, T0);
    }
}

function find(range: string, params: SearchParams = {}) {
    return searchIds(`note.isDueOn(${range})`, params);
}

function searchIds(query: string, params: SearchParams = {}) {
    const context = new SearchContext(params);
    const noteIds = searchService.findResultsWithQuery(query, context)
        .map(({ noteId }) => noteId).sort();
    expect(context.getError(), query).toBeNull();
    return noteIds;
}

function setOption(name: OptionNames, value: string) {
    new BOption({ name, value, isSynced: true });
}
