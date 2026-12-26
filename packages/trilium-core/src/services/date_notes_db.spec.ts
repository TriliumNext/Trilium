import { dayjs, getWeekString } from "@triliumnext/commons";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import type BNote from "../becca/entities/bnote.js";
import attributeService from "./attributes.js";
import { getContext } from "./context.js";
import dateNotesService from "./date_notes.js";
import noteService from "./notes.js";
import optionService from "./options.js";

let counter = 0;

function createCalendarRoot(labels: string[] = []): BNote {
    counter++;
    return getContext().init(() => {
        const { note } = noteService.createNewNote({
            parentNoteId: "root", title: `date-notes-root-${counter}`, content: "", type: "text"
        });
        for (const label of labels) {
            attributeService.createLabel(note.noteId, label);
        }
        return note;
    });
}

function inContext<T>(cb: () => T) {
    return getContext().init(cb);
}

describe("date_notes (real DB)", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("builds year, quarter, month, week and day notes with their templates", () => {
        const root = createCalendarRoot([ "enableQuarterNote", "enableWeekNote" ]);
        const template = inContext(() => noteService.createNewNote({
            parentNoteId: "root", title: "date-notes-template", content: "", type: "text"
        }).note);
        inContext(() => {
            const relations = [
                "yearTemplate", "quarterTemplate", "monthTemplate", "weekTemplate", "dateTemplate"
            ];
            for (const relation of relations) {
                attributeService.createRelation(root.noteId, relation, template.noteId);
            }
        });

        // 2025-W05 runs from Monday 27 January to Sunday 2 February.
        const dayNote = inContext(() => dateNotesService.getDayNote("2025-01-30", root));
        const weekNote = dayNote.getParentNotes()[0];
        const monthNote = weekNote.getParentNotes()
            .find((note) => note.hasLabel("monthNote", "2025-01"));
        const quarterNote = monthNote?.getParentNotes()[0];
        const yearNote = quarterNote?.getParentNotes()[0];

        expect(dayNote.getLabelValue("dateNote")).toBe("2025-01-30");
        expect(weekNote.getLabelValue("weekNote")).toBe("2025-W05");
        expect(quarterNote?.getLabelValue("quarterNote")).toBe("2025-Q1");
        expect(yearNote?.getLabelValue("yearNote")).toBe("2025");
        expect(yearNote?.getParentNotes()[0]).toBe(root);
        for (const note of [ dayNote, weekNote, monthNote, quarterNote, yearNote ]) {
            expect(note?.getRelationValue("template")).toBe(template.noteId);
        }
        // The week spans two months, so it is cloned into February too.
        expect(weekNote.getParentNotes().map((note) => note.getLabelValue("monthNote")).sort())
            .toStrictEqual([ "2025-01", "2025-02" ]);

        // Existing week and quarter notes are reused.
        const otherDay = inContext(() => dateNotesService.getDayNote("2025-01-28", root));
        expect(otherDay.getParentNotes()[0]).toBe(weekNote);
        expect(inContext(() => dateNotesService.getQuarterNote("2025-Q1", root))).toBe(quarterNote);

        // A week within one month has a single parent.
        const midMonthWeek = inContext(() => dateNotesService.getWeekNote("2025-W03", root));
        expect(midMonthWeek?.getParentNotes()).toHaveLength(1);
    });

    it("creates today's note", () => {
        const root = createCalendarRoot();
        const today = inContext(() => dateNotesService.getTodayNote(root));
        expect(today.getLabelValue("dateNote")).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });

    it("falls back to the default week settings when the options are missing", () => {
        const root = createCalendarRoot([ "enableWeekNote" ]);
        vi.spyOn(optionService, "getOptionOrNull").mockReturnValue(null);

        // 2025-01-01 is a Wednesday; weeks start on Monday by default.
        const firstDay = inContext(() => dateNotesService.getWeekFirstDayNote("2025-01-01", root));
        expect(firstDay.getLabelValue("dateNote")).toBe("2024-12-30");
        expect(firstDay.getParentNotes()[0].getLabelValue("weekNote")).toBe("2025-W01");
    });

    it("creates unprotected journal notes under a protected root, outside a session", () => {
        const root = createCalendarRoot();
        root.isProtected = true;
        try {
            const yearNote = inContext(() => dateNotesService.getYearNote("2031-05-05", root));
            expect(yearNote.isProtected).toBe(false);
        } finally {
            root.isProtected = false;
        }
    });

    describe("in Pacific/Apia, which skipped December 30, 2011", () => {
        useTimeZone("Pacific/Apia");

        it("titles the day note of a skipped day after that day, under its own week", () => {
            // With weeks from Saturday, December 30 and December 31 are in different weeks.
            useWeekStart("6");
            const root = createCalendarRoot([ "enableWeekNote" ]);
            const dayNote = inContext(() => dateNotesService.getDayNote("2011-12-30", root));
            expect(dayNote.getLabelValue("dateNote")).toBe("2011-12-30");
            expect(dayNote.title).toBe("30 - Friday");
            expect(dayNote.getParentNotes()[0].getLabelValue("weekNote")).toBe("2011-W52");

            const isoRoot = createCalendarRoot();
            inContext(() => {
                attributeService.createLabel(isoRoot.noteId, "datePattern", "{isoDate}");
            });
            const isoDayNote = inContext(() => dateNotesService.getDayNote("2011-12-30", isoRoot));
            expect(isoDayNote.title).toBe("2011-12-30");
        });
    });

    describe("in Pacific/Kiritimati, which skipped December 31, 1994", () => {
        useTimeZone("Pacific/Kiritimati");

        it("puts a week note only under the months of its days", () => {
            useWeekStart("7");
            const root = createCalendarRoot([ "enableWeekNote" ]);
            const dayNote = inContext(() => dateNotesService.getDayNote("1994-12-31", root));
            expect(dayNote.title).toBe("31 - Saturday");
            expect(dayNote.getParentNotes()[0].getLabelValue("weekNote")).toBe("1994-W53");

            const lastWeek = inContext(() => dateNotesService.getWeekNote("1994-W53", root));
            expect(getMonthLabels(lastWeek)).toStrictEqual([ "1994-12" ]);
            const firstWeek = inContext(() => dateNotesService.getWeekNote("2026-W01", root));
            expect(getMonthLabels(firstWeek)).toStrictEqual([ "2025-12", "2026-01" ]);
        });

        it("creates today's note for the local date", () => {
            // 02:00 on December 18 in Kiritimati.
            vi.useFakeTimers({ now: new Date("2026-12-17T12:00:00Z"), toFake: [ "Date" ] });
            try {
                const today = inContext(() => dateNotesService.getTodayNote(createCalendarRoot()));
                expect(today.getLabelValue("dateNote")).toBe("2026-12-18");
            } finally {
                vi.useRealTimers();
            }
        });
    });

    describe("isValidWeekStr", () => {
        it("accepts the weeks of the year and rejects week 0 and weeks past the last one", () => {
            useWeekOptions({ firstDayOfWeek: "1", firstWeekOfYear: "0" });
            // Week 1 contains 1 January: 2026 has 52 weeks, its "week 53" is 2027-W01.
            expect(dateNotesService.isValidWeekStr("2026-W01")).toBe(true);
            expect(dateNotesService.isValidWeekStr("2026-W52")).toBe(true);
            expect(dateNotesService.isValidWeekStr("2026-W00")).toBe(false);
            expect(dateNotesService.isValidWeekStr("2026-W53")).toBe(false);
            expect(dateNotesService.isValidWeekStr("2026-W54")).toBe(false);
            expect(dateNotesService.isValidWeekStr("2026-W99")).toBe(false);
        });

        it.each([ "2026-W1", "2026-w01", "2026W01", "2026-W01x", " 2026-W01", "202-W01", "" ])(
            "rejects the malformed week string %j", (weekStr) => {
                expect(dateNotesService.isValidWeekStr(weekStr)).toBe(false);
            });

        it("follows ISO weeks (firstWeekOfYear = 1)", () => {
            useWeekOptions({ firstDayOfWeek: "1", firstWeekOfYear: "1" });
            expect(dateNotesService.isValidWeekStr("2026-W53")).toBe(true);
            expect(dateNotesService.isValidWeekStr("2020-W53")).toBe(true);
            expect(dateNotesService.isValidWeekStr("2025-W53")).toBe(false);
        });

        it("follows a Sunday week start with a full first week (firstWeekOfYear = 2)", () => {
            useWeekOptions({ firstDayOfWeek: "7", firstWeekOfYear: "2", minDaysInFirstWeek: "7" });
            // Week 1 of 2023 starts on Sunday 1 January and week 1 of 2024 on Sunday 7 January.
            expect(dateNotesService.isValidWeekStr("2023-W53")).toBe(true);
            expect(dateNotesService.isValidWeekStr("2026-W53")).toBe(false);
        });

        it.each([
            { firstDayOfWeek: "1", firstWeekOfYear: "0", minDaysInFirstWeek: "4" },
            { firstDayOfWeek: "1", firstWeekOfYear: "1", minDaysInFirstWeek: "4" },
            { firstDayOfWeek: "7", firstWeekOfYear: "0", minDaysInFirstWeek: "4" },
            { firstDayOfWeek: "7", firstWeekOfYear: "2", minDaysInFirstWeek: "7" },
            { firstDayOfWeek: "3", firstWeekOfYear: "2", minDaysInFirstWeek: "1" }
        ])("accepts exactly the weeks that days fall in with %o", (settings) => {
            useWeekOptions(settings);
            const weekSettings = {
                firstDayOfWeek: parseInt(settings.firstDayOfWeek, 10),
                firstWeekOfYear: parseInt(settings.firstWeekOfYear, 10),
                minDaysInFirstWeek: parseInt(settings.minDaysInFirstWeek, 10)
            };

            const weeksOfDays = new Set<string>();
            for (let day = dayjs.utc("2019-12-01"); day.isBefore(dayjs.utc("2028-02-01")); day = day.add(1, "day")) {
                weeksOfDays.add(getWeekString(day, weekSettings));
            }

            for (let year = 2020; year <= 2027; year++) {
                for (let week = 0; week <= 54; week++) {
                    const weekStr = `${year}-W${week.toString().padStart(2, "0")}`;
                    expect(dateNotesService.isValidWeekStr(weekStr), weekStr).toBe(weeksOfDays.has(weekStr));
                }
            }
        });
    });
});

/** Runs the specs of the enclosing `describe` with the local time zone set to `timeZone`. */
function useTimeZone(timeZone: string) {
    const originalTimeZone = process.env.TZ;
    beforeAll(() => {
        process.env.TZ = timeZone;
    });
    afterAll(() => {
        if (originalTimeZone === undefined) {
            delete process.env.TZ;
        } else {
            process.env.TZ = originalTimeZone;
        }
    });
}

/** Makes the week options start a week on `firstDayOfWeek`, with January 1 in week 1. */
function useWeekStart(firstDayOfWeek: string) {
    const getOptionOrNull = optionService.getOptionOrNull;
    vi.spyOn(optionService, "getOptionOrNull").mockImplementation((name) => {
        if (name === "firstDayOfWeek") return firstDayOfWeek;
        if (name === "firstWeekOfYear") return "0";
        return getOptionOrNull(name);
    });
}

function getMonthLabels(weekNote: BNote | null) {
    return (weekNote?.getParentNotes() ?? [])
        .map((note) => note.getLabelValue("monthNote"))
        .sort();
}

/** Sets the week options to the given values, leaving the others unset. */
function useWeekOptions(weekOptions: Record<string, string>) {
    vi.spyOn(optionService, "getOptionOrNull").mockImplementation((name) => weekOptions[name] ?? null);
}
