import {
    formatLocalDate,
    formatLocalDateTime,
    getDayNumber,
    MINUTES_PER_DAY
} from "@triliumnext/commons/src/lib/reminders/local_time.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import becca from "../../../becca/becca.js";
import { makeLabel, makeNote, resetTree } from "../../../test/reminder_fixtures.js";
import { getReminderZone } from "../../reminders/zone.js";
import SearchContext from "../search_context.js";
import handleParens from "./handle_parens.js";
import lex from "./lex.js";
import {
    joinOperandTokens,
    parseReminderRange,
    type ProcessClock,
    readProcessClock,
    usesReminderProperty
} from "./reminder_range.js";
import searchService from "./search.js";
import type { TokenStructure } from "./types.js";

/** 2026-12-06 10:15:30 on a clock without a change of time. */
const CLOCK: ProcessClock = {
    nowMs: Date.UTC(2026, 11, 6, 10, 15, 30),
    toLocalMinutes: (instantMs) => Math.floor(instantMs / 60_000)
};

describe("parseReminderRange", () => {
    it("reads every side and range of appendix A", () => {
        const rows: [ string, string, string ][] = [
            [ "2026-12-01", "2026-12-01 00:00", "2026-12-01 23:59" ],
            [ "2026-12-01 12:00", "2026-12-01 12:00", "2026-12-01 12:00" ],
            [ "2026-12-01T12:00", "2026-12-01 12:00", "2026-12-01 12:00" ],
            [ "12:00", "2026-12-06 12:00", "2026-12-06 12:00" ],
            [ "9:05", "2026-12-06 09:05", "2026-12-06 09:05" ],
            [ "2026-12", "2026-12-01 00:00", "2026-12-31 23:59" ],
            [ "2028-02", "2028-02-01 00:00", "2028-02-29 23:59" ],
            [ "2026", "2026-01-01 00:00", "2026-12-31 23:59" ],
            [ "TODAY", "2026-12-06 00:00", "2026-12-06 23:59" ],
            [ "TODAY+7", "2026-12-13 00:00", "2026-12-13 23:59" ],
            [ "today - 30", "2026-11-06 00:00", "2026-11-06 23:59" ],
            [ "NOW", "2026-12-06 10:15", "2026-12-06 10:15" ],
            [ "NOW-3600", "2026-12-06 09:15", "2026-12-06 09:15" ],
            [ "NOW+45", "2026-12-06 10:16", "2026-12-06 10:16" ],
            [ "MONTH", "2026-12-01 00:00", "2026-12-31 23:59" ],
            [ "MONTH+1", "2027-01-01 00:00", "2027-01-31 23:59" ],
            [ "MONTH-10", "2026-02-01 00:00", "2026-02-28 23:59" ],
            [ "YEAR", "2026-01-01 00:00", "2026-12-31 23:59" ],
            [ "YEAR-1", "2025-01-01 00:00", "2025-12-31 23:59" ],
            [ "2026-12-01 -> 2026-12-09", "2026-12-01 00:00", "2026-12-09 23:59" ],
            [ "2026-12-01→2026-12-09", "2026-12-01 00:00", "2026-12-09 23:59" ],
            [ "2026-12-01 12:00 -> 2026-12-09", "2026-12-01 12:00", "2026-12-09 23:59" ],
            [ "2026-12-01 12:00 -> 18:00", "2026-12-01 12:00", "2026-12-01 18:00" ],
            [ "2026-12-01 12:00 -> 12:00", "2026-12-01 12:00", "2026-12-01 12:00" ],
            [ "2026-12-01 22:00 -> 02:00", "2026-12-01 22:00", "2026-12-02 02:00" ],
            [ "2026-12-01 -> 18:00", "2026-12-01 00:00", "2026-12-01 18:00" ],
            [ "12:00 -> 18:00", "2026-12-06 12:00", "2026-12-06 18:00" ],
            [ "12:00 -> 2026-12-09", "2026-12-06 12:00", "2026-12-09 23:59" ],
            [ "TODAY -> TODAY+6", "2026-12-06 00:00", "2026-12-12 23:59" ],
            [ "NOW -> TODAY", "2026-12-06 10:15", "2026-12-06 23:59" ],
            [ "TODAY+1 -> 18:00", "2026-12-07 00:00", "2026-12-07 18:00" ],
            [ "MONTH -> MONTH+2", "2026-12-01 00:00", "2027-02-28 23:59" ],
            [ "2026 -> 2027", "2026-01-01 00:00", "2027-12-31 23:59" ]
        ];
        for (const [ operand, from, to ] of rows) {
            expect(read(operand, CLOCK), operand).toEqual([ from, to ]);
        }
    });

    it("refuses the faults of appendix A", () => {
        const rows: [ string, string ][] = [
            [ "2026-12-09 -> 2026-12-01", "end-before-start" ],
            [ "TODAY -> TODAY-1", "end-before-start" ],
            [ "12:00 -> 2026-12-01", "end-before-start" ],
            ...[
                "2026-02-30", "2026-13", "2026-1-1", "26-12-01", "24:00", "12:60", "12:00:00",
                "2026-02-30 12:00", "2026-12-01 24:00", "2026-12-01T12:60", "->",
                "2026-12-01 ->", "-> 2026-12-01", "2026-12-01 -> 2026-12-05 -> 2026-12-09",
                "2026-12-01 12:00 13:00", "TOMORROW", "TODAY+", "TODAY+1.5", "TODAY*2",
                "TODAY+1234567890", "NOW+1234567890", "TODAY+4000000", ""
            ].map((operand): [ string, string ] => [ operand, "unreadable" ])
        ];
        for (const [ operand, fault ] of rows) {
            expect(read(operand, CLOCK), operand).toBe(fault);
        }
    });

    it("bounds the years and the offsets", () => {
        expect(read("0000-01-01", CLOCK)).toEqual([ "0000-01-01 00:00", "0000-01-01 23:59" ]);
        expect(read("9999", CLOCK)).toEqual([ "9999-01-01 00:00", "9999-12-31 23:59" ]);
        expect(read("TODAY+999999999", CLOCK)).toBe("unreadable");
        expect(read("TODAY-999999999", CLOCK)).toBe("unreadable");
        expect(read("MONTH+95676", CLOCK)).toEqual([ "9999-12-01 00:00", "9999-12-31 23:59" ]);
        expect(read("MONTH+95677", CLOCK)).toBe("unreadable");
        expect(read("MONTH-24323", CLOCK)).toEqual([ "0000-01-01 00:00", "0000-01-31 23:59" ]);
        expect(read("MONTH-24324", CLOCK)).toBe("unreadable");
        expect(read("YEAR+7973", CLOCK)).toEqual([ "9999-01-01 00:00", "9999-12-31 23:59" ]);
        expect(read("YEAR+7974", CLOCK)).toBe("unreadable");
        expect(read("YEAR-2027", CLOCK)).toBe("unreadable");
        expect(read("NOW+999999999", CLOCK)).toEqual([ "2058-08-14 12:02", "2058-08-14 12:02" ]);
        const lastDay: ProcessClock = { ...CLOCK, nowMs: Date.UTC(9999, 11, 31, 12) };
        expect(read("NOW", lastDay)).toEqual([ "9999-12-31 12:00", "9999-12-31 12:00" ]);
        expect(read("NOW+43200", lastDay)).toBe("unreadable");
        const firstDay: ProcessClock = {
            ...CLOCK, nowMs: getDayNumber(0, 1, 1) * 86_400_000 + 12 * 3_600_000
        };
        expect(read("NOW", firstDay)).toEqual([ "0000-01-01 12:00", "0000-01-01 12:00" ]);
        expect(read("NOW-86400", firstDay)).toBe("unreadable");
        expect(read("TODAY+0001", CLOCK)).toEqual([ "2026-12-07 00:00", "2026-12-07 23:59" ]);
        // An end time alone that falls on the day after 9999 is past the years too.
        expect(read("9999-12-31 22:00 -> 23:00", CLOCK))
            .toEqual([ "9999-12-31 22:00", "9999-12-31 23:00" ]);
        expect(read("9999-12-31 22:00 -> 02:00", CLOCK)).toBe("unreadable");
    });

    it("reads keywords and times in any case, with any white space, quoted or not", () => {
        expect(read("  Today  ->   today + 6 ", CLOCK)).toEqual(read("TODAY -> TODAY+6", CLOCK));
        expect(read("2026-12-01t12:00", CLOCK)).toEqual(read("2026-12-01T12:00", CLOCK));
        expect(read("2026-12-01   12:00", CLOCK)).toEqual(read("2026-12-01 12:00", CLOCK));
        expect(read("2026-12-01\t->\n2026-12-09", CLOCK))
            .toEqual(read("2026-12-01 -> 2026-12-09", CLOCK));
        expect(read("2026-12-01 → 18:00", CLOCK)).toEqual(read("2026-12-01 -> 18:00", CLOCK));
        // An end time alone is on the first day of the start, also when the start is longer.
        expect(read("TODAY -> 00:00", CLOCK)).toEqual([ "2026-12-06 00:00", "2026-12-06 00:00" ]);
        expect(read("MONTH -> 18:00", CLOCK)).toEqual([ "2026-12-01 00:00", "2026-12-01 18:00" ]);
        // Seconds are no part of a time, and a date takes its time after one space or a `T`.
        expect(read("2026-12-01T12:00:00", CLOCK)).toBe("unreadable");
        expect(read("2026-12-0112:00", CLOCK)).toBe("unreadable");
    });

    it("reads NOW on the instant of a clock that changes its time", () => {
        const bucharest = getReminderZone("Europe/Bucharest");
        if (!bucharest) {
            throw new Error("Europe/Bucharest is a known zone.");
        }
        const clockAt = (nowMs: number): ProcessClock => ({
            nowMs, toLocalMinutes: (instantMs) => bucharest.toLocalMinutes(instantMs)
        });
        // 02:30 on the night that skips 03:00 to 03:59, and the first 03:30 of the night that
        // repeats that hour.
        const spring = clockAt(Date.UTC(2027, 2, 28, 0, 30));
        const autumn = clockAt(Date.UTC(2027, 9, 31, 0, 30));
        const rows: [ ProcessClock, string, string | string[] ][] = [
            [ spring, "NOW", [ "2027-03-28 02:30", "2027-03-28 02:30" ] ],
            [ spring, "NOW+1800", [ "2027-03-28 04:00", "2027-03-28 04:00" ] ],
            [ spring, "NOW+3600", [ "2027-03-28 04:30", "2027-03-28 04:30" ] ],
            [ spring, "NOW-1800", [ "2027-03-28 02:00", "2027-03-28 02:00" ] ],
            [ spring, "NOW -> NOW+3600", [ "2027-03-28 02:30", "2027-03-28 04:30" ] ],
            [ spring, "TODAY", [ "2027-03-28 00:00", "2027-03-28 23:59" ] ],
            [ autumn, "NOW+3600", [ "2027-10-31 03:30", "2027-10-31 03:30" ] ],
            [ autumn, "NOW -> NOW+3600", [ "2027-10-31 03:30", "2027-10-31 03:30" ] ],
            [ autumn, "NOW -> NOW+1800", "end-before-start" ]
        ];
        for (const [ clock, operand, expected ] of rows) {
            expect(read(operand, clock), operand).toEqual(expected);
        }
    });
});

describe("readProcessClock", () => {
    afterEach(() => {
        vi.useRealTimers();
    });

    it("reads the time of the process, and an instant through the local fields of Date", () => {
        const nowMs = Date.UTC(2026, 11, 6, 23, 59, 59, 999);
        vi.useFakeTimers({ now: nowMs, toFake: [ "Date" ] });
        const clock = readProcessClock();
        expect(clock.nowMs).toBe(nowMs);
        for (const instantMs of [ nowMs, Date.UTC(2027, 2, 28, 0, 30), 0, -86_400_000 * 400 ]) {
            const date = new Date(instantMs);
            const day = getDayNumber(date.getFullYear(), date.getMonth() + 1, date.getDate());
            expect(clock.toLocalMinutes(instantMs))
                .toBe(day * MINUTES_PER_DAY + date.getHours() * 60 + date.getMinutes());
        }
    });
});

describe("the keywords of a range", () => {
    beforeEach(() => {
        resetTree();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it("name what resolveConstantOperand() names for the same keyword", () => {
        // A Monday, on a whole minute, a little before midnight and at the end of a month.
        vi.useFakeTimers({ now: new Date(2026, 10, 30, 23, 58, 0), toFake: [ "Date" ] });
        const cases: [ string, (from: number) => string ][] = [
            ...[ "TODAY", "TODAY+1", "TODAY - 31", "TODAY+400" ].map(
                (keyword): [ string, (from: number) => string ] => [ keyword, formatDay ]),
            ...[ "MONTH", "MONTH+1", "MONTH-13", "MONTH + 3" ].map(
                (keyword): [ string, (from: number) => string ] =>
                    [ keyword, (from) => formatDay(from).slice(0, 7) ]),
            ...[ "YEAR", "YEAR+1", "YEAR-20" ].map(
                (keyword): [ string, (from: number) => string ] =>
                    [ keyword, (from) => formatDay(from).slice(0, 4) ]),
            ...[ "NOW", "NOW+120", "NOW-3600", "NOW + 60" ].map(
                (keyword): [ string, (from: number) => string ] =>
                    [ keyword, (from) => `${formatLocalDateTime(from, true).replace("T", " ")}:00` ]
            )
        ];
        for (const [ index, [ keyword, format ] ] of cases.entries()) {
            const parsed = parseReminderRange(keyword.toUpperCase(), readProcessClock());
            if (!("range" in parsed)) {
                throw new Error(`${keyword} is a range.`);
            }
            const value = format(parsed.range.from);
            const match = makeNote(`match${index}`);
            makeLabel(match.noteId, `when${index}`, value, 0);
            makeLabel(makeNote(`other${index}`).noteId, `when${index}`, `${value}0`, 0);

            const found = searchService.findResultsWithQuery(`#when${index} = ${keyword}`,
                new SearchContext()).map(({ noteId }) => noteId);
            expect(found, `${keyword}: ${value}`).toEqual([ match.noteId ]);
        }
        expect(Object.keys(becca.notes)).toContain("match0");
    });
});

describe("joinOperandTokens", () => {
    it("reads the forms of the request back from the tokens of the lexer", () => {
        const rows: [ string, string, string ][] = [
            [ "note.reminder = 2026-12-01", "2026-12-01", "end" ],
            [ "note.reminder = 2026-12-01 -> 2026-12-09", "2026-12-01 -> 2026-12-09", "end" ],
            [ "note.reminder = 2026-12-01 12:00 -> 2026-12-09", "2026-12-01 12:00 -> 2026-12-09",
                "end" ],
            [ "note.reminder = TODAY -> TODAY+6", "TODAY -> TODAY+6", "end" ],
            [ "note.reminder = 2026-12-01->2026-12-09", "2026-12-01->2026-12-09", "end" ],
            [ "note.reminder = 2026-12-01 12:00→2026-12-09", "2026-12-01 12:00→2026-12-09", "end" ],
            [ "note.reminder = TODAY+7 -> TODAY+14 #calendar", "TODAY+7 -> TODAY+14", "#calendar" ],
            [ "note.reminder = today -> today + 6 and #x", "TODAY -> TODAY + 6", "and" ],
            [ "=note.reminder = 2026-12-01T12:00 #x", "2026-12-01T12:00", "#x" ]
        ];
        for (const [ query, text, next ] of rows) {
            expect(operandOf(query), query).toEqual({ text, next });
        }
    });

    it("ends the operand where a clause ends, as section 3.2 lists", () => {
        const rows: [ string, string, string ][] = [
            [ "note.reminder = TODAY #calendar", "TODAY", "#calendar" ],
            [ "(note.reminder = TODAY) or #todo", "TODAY", "end" ],
            [ "note.reminder = TODAY -> TODAY + 6 and #x", "TODAY -> TODAY + 6", "and" ],
            [ "note.reminder = TODAY orderBy note.title", "TODAY", "orderby" ],
            [ "note.reminder = TODAY note.type = text", "TODAY", "note" ],
            [ "note.reminder = TODAY meeting", "TODAY MEETING", "end" ],
            [ "note.reminder = TODAY or #x", "TODAY", "or" ],
            [ "note.reminder = TODAY not(#x)", "TODAY", "not" ],
            [ "note.reminder = TODAY limit 3", "TODAY", "limit" ],
            [ "note.reminder = TODAY ~event", "TODAY", "~event" ],
            [ "note.reminder = TODAY (#a or #b)", "TODAY", "group" ],
            [ "note.reminder = #x", "", "#x" ],
            [ "note.reminder = \"and\" -> \"#x\"", "AND -> #X", "end" ]
        ];
        for (const [ query, text, next ] of rows) {
            expect(operandOf(query), query).toEqual({ text, next });
        }
        expect(parseReminderRange("TODAY MEETING", CLOCK)).toEqual({ fault: "unreadable" });
    });

    it("joins the quoting forms of section 3.2, and reads only those that the lexer keeps", () => {
        const rows: [ string, string, boolean ][] = [
            [ "\"2026-12-01 -> 2026-12-09\"", "2026-12-01 -> 2026-12-09", true ],
            [ "\"2026-12-01 → 2026-12-09\"", "2026-12-01 → 2026-12-09", true ],
            [ "\"2026-12-01\"->\"2026-12-09\"", "2026-12-01 -> 2026-12-09", true ],
            [ "\"2026-12-01\" -> \"2026-12-09\"", "2026-12-01 -> 2026-12-09", true ],
            [ "\"2026-12-01\" → \"2026-12-09\"", "2026-12-01 → 2026-12-09", true ],
            [ "\"2026-12-01\"→ \"2026-12-09\"", "2026-12-01 → 2026-12-09", true ],
            [ "\"2026-12-01\"->2026-12-09", "2026-12-01 ->2026-12-09", true ],
            [ "\"2026-12-01\"→2026-12-09", "2026-12-01 →2026-12-09", true ],
            [ "2026-12-01->\"2026-12-09\"", "2026-12-01-> 2026-12-09", true ],
            [ "\"2026-12-01\"→\"2026-12-09\"", "2026-12-01 →\"2026-12-09\"", false ],
            [ "\"2026-12-01\" →\"2026-12-09\"", "2026-12-01 →\"2026-12-09\"", false ],
            [ "2026-12-01→\"2026-12-09\"", "2026-12-01→\"2026-12-09\"", false ]
        ];
        const expected = read("2026-12-01 -> 2026-12-09", CLOCK);
        for (const [ operand, text, isRange ] of rows) {
            const joined = operandOf(`note.reminder = ${operand}`);
            expect(joined, operand).toEqual({ text, next: "end" });
            expect(read(joined.text, CLOCK), operand).toEqual(isRange ? expected : "unreadable");
        }
    });

    it("takes no token at the end of a level, and joins tokens without indices with spaces", () => {
        const tokens: TokenStructure = [ { token: "today" }, { token: "->" }, { token: "today" } ];
        expect(joinOperandTokens(tokens, 0)).toEqual({ text: "TODAY -> TODAY", last: 2 });
        expect(joinOperandTokens(tokens, 3)).toEqual({ text: "", last: 2 });
        expect(joinOperandTokens([ [ { token: "#a" } ] ], 0)).toEqual({ text: "", last: -1 });
    });
});

describe("usesReminderProperty", () => {
    it("finds a comparison of the property wherever the parser reads one", () => {
        for (const query of [
            "note.reminder = TODAY", "note.REMINDER = TODAY", "~event.reminder = TODAY",
            "note.parents.reminder = TODAY", "note.children.children.reminder = TODAY",
            "~event.parents.reminder = TODAY", "#scope and not(note.reminder = TODAY",
            "#scope and (note.reminder = TODAY", "note.foo = 1 and note.reminder = TODAY",
            "note.reminder = TODAY and note.foo = 1", "note.relations.labels.reminder = x",
            "note.relations.relations.reminder = x", "~labels.reminder = x",
            "~relations.reminder = x", "note.\"reminder\" = x", "note.'reminder' = x",
            "#scope and note.reminder = TODAY orderBy note.reminder",
            "#x = limit and note.reminder = TODAY", "#x = orderby and note.reminder = TODAY",
            "note.labels.limit = x and note.foo = 1 and note.reminder = TODAY",
            "note.labels.orderby = x and note.foo = 1 and note.reminder = TODAY",
            "note.relations.limit.title = x and note.reminder = TODAY",
            "note.relations.orderby.reminder = x", "#limit and note.reminder = TODAY",
            "(#a orderBy #b) and note.reminder = TODAY", "note.reminder→TODAY",
            "#scope and note.reminder→TODAY",
            "#scope = ')' and note.reminder = TODAY orderBy note.reminder",
            "#scope or note.reminder", "note.reminder",
            // A stray operator or dot, and an operator after a relation, leave the next token a
            // clause; the offset of a date keyword belongs to its value.
            "note.foo = 1 and = note.reminder = TODAY", "note.foo = 1 and . note.reminder = TODAY",
            "note.foo = 1 and ~rel = note.reminder = TODAY",
            "note.relations.x = note.reminder = TODAY",
            "#x = today - limit and note.foo = 1 and note.reminder = TODAY",
            "#x = today - note.reminder = TODAY", "note.foo = 1 and # = note.reminder = TODAY"
        ]) {
            expect(uses(query), query).toBe(true);
        }
    });

    it("finds none in a label, a relation, a value, full text or the sort keys", () => {
        for (const query of [
            "note.labels.reminder = off", "note.parents.labels.reminder = x",
            "note.relations.reminder.title = x", "note.relations.labels.title = x",
            "note.labels.labels = x", "~reminder.title = x", "\"note.reminder = TODAY\"",
            "#x = \"note.reminder\"", "note.title = a.reminder", "note.title = 'note.reminder'",
            "#x = labels", "#x = relations.reminder", "#x = 'relations.labels.reminder'",
            "#x = note.reminder", "reminder", "#reminder", "#reminder and note.foo = 1",
            "#reminder.x = 1", "#reminder = off", "#a→b", "#scope orderBy note.reminder",
            "#scope orderBy note.title, note.reminder desc limit 10",
            "#scope and note.labels.limit = x orderBy note.reminder",
            "#scope = ')' orderBy note.reminder", "#scope = \")\" orderBy note.reminder",
            "(#a) orderBy note.reminder", "(#a = ')' orderBy note.reminder",
            "#a) orderBy note.reminder", "#scope limit 5", "note.title = x",
            "#x = \"today\" - limit note.reminder", "#!x = note.reminder",
            "note.labels.x = note.reminder", "~rel.title = note.reminder",
            "note.content = today - limit note.reminder"
        ]) {
            expect(uses(query), query).toBe(false);
        }
    });
});

/** The range as two local times, `YYYY-MM-DD HH:mm`, or the fault. */
function read(operand: string, clock: ProcessClock) {
    const parsed = parseReminderRange(operand, clock);
    if ("fault" in parsed) {
        return parsed.fault;
    }
    const format = (time: number) => formatLocalDateTime(time, true).replace("T", " ");
    return [ format(parsed.range.from), format(parsed.range.to) ];
}

function formatDay(from: number) {
    return formatLocalDate(Math.floor(from / MINUTES_PER_DAY));
}

/** The operand of the comparison of `reminder` in a query, and what comes after it. */
function operandOf(query: string) {
    const level = findLevel(handleParens(lex(query).expressionTokens));
    const operator = level.findIndex((token) => !Array.isArray(token) && token.token === "=");
    const { text, last } = joinOperandTokens(level, operator + 1);
    const next = level[last + 1];
    if (next === undefined) {
        return { text, next: "end" };
    }
    return { text, next: Array.isArray(next) ? "group" : next.token };
}

/** The level of nested tokens that contains the segment `reminder`. */
function findLevel(tokens: TokenStructure): TokenStructure {
    if (tokens.some((token) => !Array.isArray(token) && token.token === "reminder")) {
        return tokens;
    }
    for (const token of tokens) {
        if (Array.isArray(token)) {
            return findLevel(token);
        }
    }
    throw new Error("No level holds the segment reminder.");
}

function uses(query: string) {
    return usesReminderProperty(lex(query).expressionTokens);
}
