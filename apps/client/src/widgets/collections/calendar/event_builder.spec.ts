import rrulePlugin from "@fullcalendar/rrule";
import { LOCALES } from "@triliumnext/commons/src/lib/i18n.js";
import {
    EVENT_DATE_FIXTURES,
    EVENT_TREE_FIXTURES
} from "@triliumnext/commons/src/lib/reminders/event_date_fixtures.js";
import { Calendar, EventInput, EventSourceFuncInfo } from "fullcalendar";
import dayGridPlugin from "fullcalendar/daygrid";
import themePlugin from "fullcalendar/themes/forma";
import i18next from "i18next";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import server from "../../../services/server.js";
import { buildEventTree, buildNote, buildNotes } from "../../../test/easy-froca.js";
import {
    buildEvent, buildEvents, buildEventsForCalendar, buildOccurrenceTitle, routineEventDisplay
} from "./event_builder.js";
import { LOCALE_MAPPINGS } from "./index.js";
import { serializeRecurrence } from "./recurrence_model.js";
import { occurrenceKey } from "./selection.js";
import { isValidDuration, parseDurationSeconds } from "./utils.js";

describe("Building events", () => {
    it("supports start date", async () => {
        const noteIds = buildNotes([
            { title: "Note 1", "#startDate": "2025-05-05" },
            { title: "Note 2", "#startDate": "2025-05-07" },
        ]);
        const events = await buildEvents(noteIds);

        expect(events).toHaveLength(2);
        expect(events[0]).toMatchObject({ title: "Note 1", start: "2025-05-05", end: "2025-05-06" });
        expect(events[1]).toMatchObject({ title: "Note 2", start: "2025-05-07", end: "2025-05-08" });
    });

    it("ignores notes with only end date", async () => {
        const noteIds = buildNotes([
            { title: "Note 1", "#endDate": "2025-05-05" },
            { title: "Note 2", "#endDateDate": "2025-05-07" }
        ]);
        const events = await buildEvents(noteIds);

        expect(events).toHaveLength(0);
    });

    it("titles an event by the default of its label, whatever the display language", async () => {
        const note = buildNote({
            title: "Note", "#startDate": "2025-05-05", "#calendar:title": "myTitle",
            "#myTitle": "Hello", "#locale:ro:myTitle": "Salut"
        });
        const language = i18next.language;
        i18next.language = "ro";
        const events = await buildEvents([ note.noteId ]);
        i18next.language = language;
        expect(events.map(({ title }) => title)).toEqual([ "Hello" ]);
    });

    it("leaves out template notes, but not the events made from them", async () => {
        const noteIds = buildNotes([
            { id: "meeting", title: "Meeting", "#template": "", "#startDate": "2025-05-05" },
            { title: "Standup", "~template": "meeting", "#startDate": "2025-05-07" }
        ]);
        const events = await buildEvents(noteIds);

        expect(events.map((event) => event.title)).toEqual([ "Standup" ]);
    });

    it("supports both start date and end date", async () => {
        const noteIds = buildNotes([
            { title: "Note 1", "#startDate": "2025-05-05", "#endDate": "2025-05-05" },
            { title: "Note 2", "#startDate": "2025-05-07", "#endDate": "2025-05-08" },
        ]);
        const events = await buildEvents(noteIds);

        expect(events).toHaveLength(2);
        expect(events[0]).toMatchObject({ title: "Note 1", start: "2025-05-05", end: "2025-05-06" });
        expect(events[1]).toMatchObject({ title: "Note 2", start: "2025-05-07", end: "2025-05-09" });
    });

    it("supports custom start date", async () => {
        const noteIds = buildNotes([
            { title: "Note 1", "#myStartDate": "2025-05-05", "#calendar:startDate": "myStartDate" },
            { title: "Note 2", "#startDate": "2025-05-07", "#calendar:startDate": "myStartDate" },
        ]);
        const events = await buildEvents(noteIds);

        expect(events).toHaveLength(2);
        expect(events[0]).toMatchObject({
            title: "Note 1",
            start: "2025-05-05",
            end: "2025-05-06"
        });
        expect(events[1]).toMatchObject({
            title: "Note 2",
            start: "2025-05-07",
            end: "2025-05-08"
        });
    });

    it("supports custom start date and end date", async () => {
        const noteIds = buildNotes([
            { title: "Note 1", "#myStartDate": "2025-05-05", "#myEndDate": "2025-05-05", "#calendar:startDate": "myStartDate", "#calendar:endDate": "myEndDate" },
            { title: "Note 2", "#myStartDate": "2025-05-07", "#endDate": "2025-05-08", "#calendar:startDate": "myStartDate", "#calendar:endDate": "myEndDate" },
            { title: "Note 3", "#startDate": "2025-05-05", "#myEndDate": "2025-05-05", "#calendar:startDate": "myStartDate", "#calendar:endDate": "myEndDate" },
            { title: "Note 4", "#startDate": "2025-05-07", "#myEndDate": "2025-05-08", "#calendar:startDate": "myStartDate", "#calendar:endDate": "myEndDate" },
        ]);
        const events = await buildEvents(noteIds);

        expect(events).toHaveLength(4);
        expect(events[0]).toMatchObject({ title: "Note 1", start: "2025-05-05", end: "2025-05-06" });
        expect(events[1]).toMatchObject({ title: "Note 2", start: "2025-05-07", end: "2025-05-09" });
        expect(events[2]).toMatchObject({ title: "Note 3", start: "2025-05-05", end: "2025-05-06" });
        expect(events[3]).toMatchObject({ title: "Note 4", start: "2025-05-07", end: "2025-05-09" });
    });

    it("supports label as custom title", async () => {
        const noteIds = buildNotes([
            { title: "Note 1", "#myTitle": "My Custom Title 1", "#startDate": "2025-05-05", "#calendar:title": "myTitle" },
            { title: "Note 2", "#startDate": "2025-05-07", "#calendar:title": "myTitle" },
        ]);
        const events = await buildEvents(noteIds);

        expect(events).toHaveLength(2);
        expect(events[0]).toMatchObject({ title: "My Custom Title 1", start: "2025-05-05" });
        expect(events[1]).toMatchObject({ title: "Note 2", start: "2025-05-07" });
    });

    it("supports relation as custom title", async () => {
        const noteIds = buildNotes([
            { id: "mySharedTitle", title: "My shared title" },
            { title: "Note 1", "~myTitle": "mySharedTitle", "#startDate": "2025-05-05", "#calendar:title": "myTitle" },
            { title: "Note 2", "#startDate": "2025-05-07", "#calendar:title": "myTitle" },
        ]);
        const events = await buildEvents(noteIds);

        expect(events).toHaveLength(2);
        expect(events[0]).toMatchObject({ title: "My shared title", start: "2025-05-05" });
        expect(events[1]).toMatchObject({ title: "Note 2", start: "2025-05-07" });
    });

    it("supports relation as custom title with custom label", async () => {
        const noteIds = buildNotes([
            { id: "mySharedTitle", title: "My custom title", "#myTitle": "My shared custom title", "#calendar:title": "myTitle" },
            { title: "Note 1", "~myTitle": "mySharedTitle", "#startDate": "2025-05-05", "#calendar:title": "myTitle" },
            { title: "Note 2", "#startDate": "2025-05-07", "#calendar:title": "myTitle" },
        ]);
        const events = await buildEvents(noteIds);

        expect(events).toHaveLength(2);
        expect(events[0]).toMatchObject({ title: "My shared custom title", start: "2025-05-05" });
        expect(events[1]).toMatchObject({ title: "Note 2", start: "2025-05-07" });
    });

    it("follows a relation of a custom title only once", async () => {
        const noteIds = buildNotes([
            { id: "farTitle", title: "Far" },
            {
                id: "nearTitle", title: "Near", "~myTitle": "farTitle", "#calendar:title": "myTitle"
            },
            {
                title: "Note 1", "~myTitle": "nearTitle", "#startDate": "2025-05-05",
                "#calendar:title": "myTitle"
            }
        ]);
        const events = await buildEvents(noteIds);
        expect(events.map(({ title }) => title)).toEqual([ "Near" ]);
    });

    it("supports events without an end time", async () => {
        const noteIds = buildNotes([
            { title: "Note 1", "#startDate": "2025-05-05", "#endDate": "2025-05-05", "#startTime": "13:30" },
        ]);
        const events = await buildEvents(noteIds);

        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({
            title: "Note 1",
            start: "2025-05-05T13:30:00",
            end: "2025-05-05"
        });
    });

    it("draws each date fixture at the start and the end that the shared rules give", async () => {
        for (const fixture of EVENT_DATE_FIXTURES) {
            const labels = Object.fromEntries(
                Object.entries(fixture.labels).map(([ name, value ]) => [ `#${name}`, value ]));
            const note = buildNote({ title: fixture.name, ...labels });
            const [ event ] = await buildEvents([ note.noteId ]);
            expect({ start: event?.start, end: event?.end ?? null }, fixture.name).toEqual({
                start: withSeconds(fixture.start),
                end: fixture.end === null ? null : withSeconds(fixture.end)
            });
        }
    });

    it("draws each tree fixture at one start, whatever order Froca loaded it in", async () => {
        for (const [ index, fixture ] of EVENT_TREE_FIXTURES.entries()) {
            for (const isReversed of [ false, true ]) {
                const prefix = `tree${index}${isReversed ? "r" : "f"}`;
                buildEventTree(fixture, prefix, isReversed);
                const noteIds = Object.keys(fixture.startDates);
                const events = await buildEvents(noteIds.map((noteId) => `${prefix}${noteId}`));
                expect(events.map((event) => event.start), `${fixture.name}, ${prefix}`)
                    .toEqual(noteIds.map((noteId) => fixture.startDates[noteId]));
            }
        }
    });

    it("draws nothing for a start date that is no date", async () => {
        const noteIds = buildNotes([ { title: "Someday", "#startDate": "soon" } ]);
        expect(await buildEvents(noteIds)).toEqual([]);
    });
});

describe("Building the events of a calendar root", () => {
    it("draws the day notes of every month in range, and their children on the same day",
        async () => {
        const calendar = buildNote({ title: "Journal", "#calendarRoot": "" });
        buildNotes([
            {
                id: "dec31", title: "Dec 31", "#dateNote": "2025-12-31",
                children: [
                    { id: "party", title: "Party" },
                    { id: "dinner", title: "Dinner", "#startDate": "2020-01-01" }
                ]
            },
            { id: "jan1", title: "Jan 1", "#dateNote": "2026-01-01" },
            { id: "undated", title: "Undated", children: [ { id: "lost", title: "Lost" } ] }
        ]);
        const months: Record<string, Record<string, string>> = {
            "2025-12": { "2025-12-31": "dec31" },
            "2026-01": { "2026-01-01": "jan1", "2026-01-02": "undated" }
        };
        const get = vi.spyOn(server, "get").mockImplementation(async (url) =>
            months[/notes-for-month\/([\d-]+)/.exec(url)?.[1] ?? ""] ?? {});

        try {
            const events = await buildEventsForCalendar(calendar, {
                startStr: "2025-11-30T00:00:00", endStr: "2026-01-04T00:00:00"
            } as EventSourceFuncInfo);

            expect(get.mock.calls.map(([ url ]) => url)).toEqual(
                [ "2025-11", "2025-12", "2026-01" ].map((month) =>
                    `special-notes/notes-for-month/${month}?calendarRoot=${calendar.noteId}`));
            expect(events.map(({ id, start, end, allDay }) => [ id, start, end, allDay ])).toEqual([
                [ "dec31", "2025-12-31", "2026-01-01", true ],
                [ "jan1", "2026-01-01", "2026-01-02", true ],
                [ "party", "2025-12-31", "2026-01-01", true ],
                [ "dinner", "2025-12-31", "2026-01-01", true ]
            ]);
        } finally {
            get.mockRestore();
        }
    });
});

describe("Promoted attributes", () => {
    it("supports labels", async () => {
        const note = buildNote({
            "title": "Hello",
            "#weight": "75",
            "#mood": "happy",
            "#label:weight": "promoted,number,single,precision=1",
            "#label:mood": "promoted,alias=Mood,single,text",
            "#calendar:displayedAttributes": "weight,mood"
        });

        const event = await buildEvent(note, { startDate: "2025-04-04" });
        expect(event).toHaveLength(1);
        expect(event[0]?.promotedAttributes).toMatchObject([
            // No alias to go by, so the label says itself.
            [ "weight", "75" ],
            // Named as the definition names it, which is how the note's own promoted field is
            // labelled — the chip would otherwise say the same value under a second name.
            [ "Mood", "happy" ]
        ]);
    });

    it("supports relations", async () => {
        const note = buildNote({
            "title": "Hello",
            "~assignee": buildNote({
                "title": "Target note"
            }).noteId,
            "#calendar:displayedAttributes": "assignee",
            "#relation:assignee": "promoted,alias=Assignee,single,text",
        });

        const event = await buildEvent(note, { startDate: "2025-04-04" });
        expect(event).toHaveLength(1);
        expect(event[0]?.promotedAttributes).toMatchObject([
            [ "Assignee", "Target note" ]
        ]);
    });

    it("says nothing for a relation whose target has no title, rather than the word for nothing", async () => {
        const note = buildNote({
            "title": "Hello",
            "~assignee": buildNote({ "title": "" }).noteId,
            "#calendar:displayedAttributes": "assignee",
            "#relation:assignee": "promoted,alias=Assignee,single,text"
        });

        const event = await buildEvent(note, { startDate: "2025-04-04" });
        expect(event[0]?.promotedAttributes).toMatchObject([
            [ "Assignee", "" ]
        ]);
    });

    it("says an attribute nobody defined by its own name, promotion being no condition of showing one", async () => {
        const note = buildNote({
            title: "Hello",
            "#mood": "happy",
            "#calendar:displayedAttributes": "mood"
        });

        const event = await buildEvent(note, { startDate: "2025-04-04" });
        expect(event[0]?.promotedAttributes).toMatchObject([
            [ "mood", "happy" ]
        ]);
    });

    describe("chosen in the calendar's properties", () => {
        let built = 0;

        /** A calendar with two events, under ids of their own: froca keeps attributes across builds. */
        function calendar() {
            built++;
            const note = buildNote({
                title: "Calendar",
                "#label:location(inheritable)": "promoted,alias=Where,single,text",
                "#label:mood(inheritable)": "promoted,single,text",
                "#label:weight(inheritable)": "promoted,single,text",
                "#label:startDate(inheritable)": "promoted,single,date",
                children: [
                    {
                        id: `fair${built}`, title: "Fair", "#startDate": "2025-05-05",
                        "#location": "Park", "#mood": "good", "#weight": "70"
                    },
                    {
                        id: `gym${built}`, title: "Gym", "#startDate": "2025-05-06", "#weight": "71",
                        "#mood": "tired", "#calendar:displayedAttributes": "weight"
                    }
                ]
            });
            return { note, fair: `fair${built}`, gym: `gym${built}` };
        }

        it("shows the attributes switched on in the settings, in order, under their alias", async () => {
            const { note, fair } = calendar();
            const events = await buildEvents([ fair ], {
                calendar: note,
                settings: [ { name: "mood" }, { name: "weight", hidden: true }, { name: "location" } ]
            });

            expect(events[0]?.promotedAttributes).toEqual([ [ "mood", "good" ], [ "Where", "Park" ] ]);
        });

        it("leaves off what nobody arranged, and the dates the calendar draws itself", async () => {
            const { note, fair } = calendar();
            const events = await buildEvents([ fair ], {
                calendar: note,
                settings: [ { name: "startDate" }, { name: "mood" } ]
            });

            expect(events[0]?.promotedAttributes).toEqual([ [ "mood", "good" ] ]);
        });

        it("gives way to an event's own #calendar:displayedAttributes", async () => {
            const { note, gym } = calendar();
            const events = await buildEvents([ gym ], {
                calendar: note,
                settings: [ { name: "mood" } ]
            });

            expect(events[0]?.promotedAttributes).toEqual([ [ "weight", "71" ] ]);
        });
    });

    it("supports start time and end time", async () => {
        const noteIds = buildNotes([
            { title: "Note 1", "#startDate": "2025-05-05", "#startTime": "13:36", "#endTime": "14:56" },
            { title: "Note 2", "#startDate": "2025-05-07", "#endDate": "2025-05-08", "#startTime": "13:36", "#endTime": "14:56" },
        ]);
        const events = await buildEvents(noteIds);

        expect(events).toHaveLength(2);
        expect(events[0]).toMatchObject({ title: "Note 1", start: "2025-05-05T13:36:00", end: "2025-05-05T14:56:00" });
        expect(events[1]).toMatchObject({ title: "Note 2", start: "2025-05-07T13:36:00", end: "2025-05-08T14:56:00" });
    });

    it("handles start time with missing end time", async () => {
        const noteIds = buildNotes([
            { title: "Note 1", "#startDate": "2025-05-05", "#startTime": "13:30" },
            { title: "Note 2", "#startDate": "2025-05-07", "#endDate": "2025-05-08", "#startTime": "13:36" },
        ]);
        const events = await buildEvents(noteIds);

        expect(events).toHaveLength(2);
        expect(events[0]).toMatchObject({ title: "Note 1", start: "2025-05-05T13:30:00" });
        expect(events[1]).toMatchObject({ title: "Note 2", start: "2025-05-07T13:36:00", end: "2025-05-08" });
    });

});


describe("Recurrence", () => {
    it("supports valid recurrence without end date", async () => {
        const noteIds = buildNotes([
            {
                title: "Recurring Event",
                "#startDate": "2025-05-05",
                "#recurrence": "FREQ=DAILY;COUNT=5"
            }
        ]);
        const events = await buildEvents(noteIds);

        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({
            title: "Recurring Event",
            start: "2025-05-05",
        });
        expect(events[0].rrule).toContain("DTSTART:20250505");
        expect(events[0].rrule).toContain("FREQ=DAILY;COUNT=5");
        expect(events[0].end).toBeUndefined();
    });

    it("supports recurrence spanning day boundary", async () => {
        const noteIds = buildNotes([
            {
                title: "Recurring Event Spanning Day Boundary",
                "#startDate": "2025-05-05",
                "#startTime": "23:00",
                "#endTime": "1:00",
                "#recurrence": "FREQ=DAILY;COUNT=3"
            }
        ]);
        const events = await buildEvents(noteIds);

        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({
            title: "Recurring Event Spanning Day Boundary",
            start: "2025-05-05T23:00:00",
            duration: { days: 0, hours: 2, minutes: 0 }
        });
        expect(events[0].rrule).toContain("DTSTART:20250505T230000");
        expect(events[0].end).toBeUndefined();
    });

    it("supports recurrence with start and end time (duration calculated)", async () => {
        const noteIds = buildNotes([
            {
                title: "Timed Recurring Event",
                "#startDate": "2025-05-05",
                "#startTime": "13:00",
                "#endTime": "15:30",
                "#recurrence": "FREQ=WEEKLY;COUNT=3"
            }
        ]);
        const events = await buildEvents(noteIds);

        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({
            title: "Timed Recurring Event",
            start: "2025-05-05T13:00:00",
            duration: { days: 0, hours: 2, minutes: 30 }
        });
        expect(events[0].rrule).toContain("DTSTART:20250505T130000");
        expect(events[0].end).toBeUndefined();
    });

    it("removes end date when recurrence is valid", async () => {
        const noteIds = buildNotes([
            {
                title: "Recurring With End",
                "#startDate": "2025-05-05",
                "#endDate": "2025-05-07",
                "#recurrence": "FREQ=DAILY;COUNT=2"
            }
        ]);
        const events = await buildEvents(noteIds);

        expect(events).toHaveLength(1);
        expect(events[0].rrule).toBeDefined();
        expect(events[0].end).toBeUndefined();
    });

    it("keeps a recurring event whole-day where it has no times", async () => {
        const noteIds = buildNotes([
            {
                title: "Recurring Whole Day",
                "#startDate": "2025-05-05",
                "#recurrence": "FREQ=DAILY;COUNT=5"
            },
            {
                title: "Recurring Timed",
                "#startDate": "2025-05-05",
                "#startTime": "13:00",
                "#endTime": "15:30",
                "#recurrence": "FREQ=DAILY;COUNT=5"
            }
        ]);
        const events = await buildEvents(noteIds);

        expect(events).toHaveLength(2);
        // Said outright rather than left to FullCalendar to guess: the rrule plugin reads the whole
        // of the rule for a time, and a `UNTIL=…T235959` — which the recurrence editor writes —
        // makes it guess a timed event however the DTSTART is written.
        expect(events[0].allDay).toBe(true);
        expect(events[1].allDay).toBe(false);
        // And the DTSTART says the same, no midnight invented for a day that has no hours.
        expect(events[0].rrule).toContain("DTSTART:20250505\n");
        expect(events[1].rrule).toContain("DTSTART:20250505T130000\n");
    });

    it("carries the length of a recurring event that runs over days", async () => {
        const noteIds = buildNotes([
            {
                title: "Recurring Single Day",
                "#startDate": "2025-05-05",
                "#recurrence": "FREQ=WEEKLY;COUNT=3"
            },
            {
                title: "Recurring Three Days",
                "#startDate": "2025-05-05",
                "#endDate": "2025-05-07",
                "#recurrence": "FREQ=WEEKLY;COUNT=3"
            }
        ]);
        const events = await buildEvents(noteIds);

        expect(events).toHaveLength(2);
        // Days rather than hours: an `HH:mm` duration has nowhere to put them, so a whole-day
        // occurrence used to come out "00:00" — no length at all.
        expect(events[0].duration).toEqual({ days: 1, hours: 0, minutes: 0 });
        expect(events[1].duration).toEqual({ days: 3, hours: 0, minutes: 0 });
    });

    it("gives no length to an occurrence whose event says only when it starts", async () => {
        const noteIds = buildNotes([
            {
                title: "Recurring Open-Ended",
                "#startDate": "2025-05-05",
                "#startTime": "13:00",
                "#recurrence": "FREQ=DAILY;COUNT=5"
            }
        ]);
        const events = await buildEvents(noteIds);

        expect(events).toHaveLength(1);
        // Nothing said about how long it runs, so nothing is invented: FullCalendar gives the
        // occurrence its default length rather than one worked out from an end that isn't there.
        expect(events[0].duration).toBeUndefined();
        expect(events[0].rrule).toContain("DTSTART:20250505T130000");
    });

    it("writes to console on invalid recurrence rule", async () => {
        const noteIds = buildNotes([
            {
                title: "Invalid Recurrence",
                "#startDate": "2025-05-05",
                "#recurrence": "RRULE:FREQ=INVALID"
            }
        ]);

        const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
        await buildEvents(noteIds);
        const calledWithInvalid = consoleSpy.mock.calls.some(call =>
            call[0].includes("has an invalid #recurrence string")
        );
        expect(calledWithInvalid).toBe(true);
        consoleSpy.mockRestore();
    });

    it("carries the title template and the day the series starts on", async () => {
        const noteIds = buildNotes([
            {
                title: "John Smith",
                "#startDate": "1990-05-12",
                "#startTime": "09:00",
                "#recurrence": "RRULE:FREQ=YEARLY",
                "#calendar:titleTemplate": "${title} (${years})"
            }
        ]);
        const events = await buildEvents(noteIds);

        expect(events[0]).toMatchObject({
            title: "John Smith",
            titleTemplate: "${title} (${years})",
            seriesStart: "1990-05-12"
        });
    });

    describe("in a time zone ahead of UTC", () => {
        useTimeZone("Europe/Bucharest");

        it.each([
            [ "without an end date", "RRULE:FREQ=WEEKLY;BYDAY=SU" ],
            [ "with an end date", "RRULE:FREQ=WEEKLY;BYDAY=SU;UNTIL=20261130T235959Z" ]
        ])("shows each occurrence at the event's local time %s", async (_, recurrence) => {
            const noteIds = buildNotes([
                {
                    title: "Weekly",
                    "#startDate": "2026-10-04",
                    "#startTime": "11:00",
                    "#endTime": "13:00",
                    "#recurrence": recurrence
                }
            ]);
            const events = await buildEvents(noteIds);

            const occurrences = renderOccurrences(events, "2026-10-01");
            expect(occurrences.map(({ start }) => start)).toEqual([
                "2026-10-04 11:00", "2026-10-11 11:00", "2026-10-18 11:00", "2026-10-25 11:00",
                "2026-11-01 11:00", "2026-11-08 11:00"
            ]);
            expect(occurrences.every(({ end }) => end.endsWith(" 13:00"))).toBe(true);
        });

        it("skips the dates a UTC EXDATE names, keeping the rest at local time", async () => {
            const noteIds = buildNotes([
                {
                    title: "Weekly",
                    "#startDate": "2026-10-04",
                    "#startTime": "11:00",
                    "#endTime": "13:00",
                    "#recurrence": [
                        "RRULE:FREQ=WEEKLY;BYDAY=SU",
                        "EXDATE:20261011T110000Z",
                        "EXDATE:20261025T110000Z"
                    ].join("\n")
                }
            ]);
            const events = await buildEvents(noteIds);

            expect(renderOccurrences(events, "2026-10-01").map(({ start }) => start)).toEqual([
                "2026-10-04 11:00", "2026-10-18 11:00", "2026-11-01 11:00", "2026-11-08 11:00"
            ]);
        });

        it.each([
            [ "the recurrence editor writes", untilRule("2026-11-29") ],
            [ "is stored in UTC", "RRULE:FREQ=WEEKLY;BYDAY=SU;UNTIL=20261129T235959Z" ]
        ])("ends the series on the day an UNTIL that %s names", async (_, recurrence) => {
            const noteIds = buildNotes([
                {
                    title: "Weekly",
                    "#startDate": "2026-10-04",
                    "#startTime": "11:00",
                    "#endTime": "13:00",
                    "#recurrence": recurrence
                }
            ]);
            const events = await buildEvents(noteIds);

            expect(renderOccurrences(events, "2026-11-15").map(({ start }) => start)).toEqual([
                "2026-11-01 11:00", "2026-11-08 11:00", "2026-11-15 11:00", "2026-11-22 11:00",
                "2026-11-29 11:00"
            ]);
        });
    });

    describe("in a time zone behind UTC", () => {
        useTimeZone("America/New_York");

        it.each([
            [ "without an end date", "RRULE:FREQ=WEEKLY;BYDAY=SU" ],
            [ "with an end date", "RRULE:FREQ=WEEKLY;BYDAY=SU;UNTIL=20261130T235959Z" ]
        ])("shows a whole-day occurrence on its own day %s", async (_, recurrence) => {
            const noteIds = buildNotes([
                { title: "Weekly", "#startDate": "2026-10-04", "#recurrence": recurrence }
            ]);
            const events = await buildEvents(noteIds);

            const occurrences = renderOccurrences(events, "2026-10-01");
            expect(occurrences.map(({ start }) => start)).toEqual([
                "2026-10-04 00:00", "2026-10-11 00:00", "2026-10-18 00:00", "2026-10-25 00:00",
                "2026-11-01 00:00", "2026-11-08 00:00"
            ]);
        });

        it.each([
            [ "the recurrence editor writes", untilRule("2026-11-29") ],
            [ "is stored in UTC", "RRULE:FREQ=WEEKLY;BYDAY=SU;UNTIL=20261129T235959Z" ]
        ])("keeps a late occurrence on the day an UNTIL that %s names", async (_, recurrence) => {
            const noteIds = buildNotes([
                {
                    title: "Weekly",
                    "#startDate": "2026-10-04",
                    "#startTime": "21:00",
                    "#endTime": "22:00",
                    "#recurrence": recurrence
                }
            ]);
            const events = await buildEvents(noteIds);

            expect(renderOccurrences(events, "2026-11-15").map(({ start }) => start)).toEqual([
                "2026-11-01 21:00", "2026-11-08 21:00", "2026-11-15 21:00", "2026-11-22 21:00",
                "2026-11-29 21:00"
            ]);
        });
    });
});

describe("Routine events", () => {
    it("hides timed events on 4+ days a week from the month view only, and only when asked", async () => {
        const noteIds = buildNotes([
            { title: "Sleep", "#startDate": "2026-10-01", "#startTime": "23:00", "#endTime": "07:00", "#recurrence": "RRULE:FREQ=DAILY" },
            { title: "Work", "#startDate": "2026-10-01", "#startTime": "09:00", "#endTime": "17:00", "#recurrence": "RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR" },
            { title: "Gym", "#startDate": "2026-10-01", "#startTime": "18:00", "#recurrence": "RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR" },
            { title: "Medication", "#startDate": "2026-10-01", "#recurrence": "RRULE:FREQ=DAILY" },
            { title: "Dentist", "#startDate": "2026-10-14", "#startTime": "10:00" }
        ]);
        const events = await buildEvents(noteIds);

        // The titles drawn right now, counting a chip mounted and then taken away again as gone.
        const drawn = new Map<string, number>();
        const shown = () => [ ...drawn ].filter(([ , count ]) => count > 0).map(([ title ]) => title).sort();
        let hideRoutineEvents = true;
        const element = document.createElement("div");
        document.body.append(element);
        // Wired as `CalendarView` wires it.
        const calendar: Calendar = new Calendar(element, {
            plugins: [ themePlugin, dayGridPlugin, rrulePlugin ],
            initialView: "dayGridMonth",
            initialDate: "2026-10-12",
            events,
            eventDisplay: routineEventDisplay(hideRoutineEvents, "dayGridMonth"),
            datesSet: ({ view }) =>
                calendar.setOption("eventDisplay", routineEventDisplay(hideRoutineEvents, view.type)),
            eventDidMount: ({ event }) => drawn.set(event.title, (drawn.get(event.title) ?? 0) + 1),
            eventWillUnmount: ({ event }) => drawn.set(event.title, (drawn.get(event.title) ?? 0) - 1)
        });
        try {
            calendar.render();
            expect(shown()).toEqual([ "Dentist", "Gym", "Medication" ]);

            calendar.changeView("dayGridWeek");
            expect(shown()).toEqual([ "Dentist", "Gym", "Medication", "Sleep", "Work" ]);

            calendar.changeView("dayGridMonth");
            expect(shown()).toEqual([ "Dentist", "Gym", "Medication" ]);

            hideRoutineEvents = false;
            calendar.setOption("eventDisplay", routineEventDisplay(hideRoutineEvents, "dayGridMonth"));
            expect(shown()).toEqual([ "Dentist", "Gym", "Medication", "Sleep", "Work" ]);
        } finally {
            calendar.destroy();
            element.remove();
        }
    });
});

describe("Recurrence exceptions", () => {
    it("skips the dates of #recurrenceException, timed or all-day, ignoring what is no date",
        async () => {
        const noteIds = buildNotes([
            {
                title: "Timed", "#startDate": "2026-10-05", "#startTime": "18:30",
                "#recurrence": "RRULE:FREQ=DAILY;UNTIL=20261009T235959Z",
                "#recurrenceException": [ "2026-10-06", "2026-10-08", "soon", "2026-02-30" ]
            },
            {
                title: "All day", "#startDate": "2026-10-05",
                "#recurrence": "RRULE:FREQ=WEEKLY;COUNT=3",
                "#recurrenceException": "2026-10-12"
            }
        ]);
        const events = await buildEvents(noteIds);

        expect(renderOccurrences(events, "2026-10-01").map(({ start }) => start)).toEqual([
            "2026-10-05 00:00", "2026-10-05 18:30", "2026-10-07 18:30", "2026-10-09 18:30",
            "2026-10-19 00:00"
        ]);
    });
});

describe("Occurrence keys", () => {
    it("tells the occurrences of a recurring event apart, and leaves a single event without one", async () => {
        const noteIds = buildNotes([
            { title: "Gym", "#startDate": "2026-10-05", "#startTime": "18:00", "#recurrence": "RRULE:FREQ=WEEKLY;COUNT=3" },
            { title: "Dentist", "#startDate": "2026-10-14", "#startTime": "10:00" }
        ]);
        const events = await buildEvents(noteIds);

        const element = document.createElement("div");
        document.body.append(element);
        const calendar = new Calendar(element, {
            plugins: [ themePlugin, dayGridPlugin, rrulePlugin ],
            initialView: "dayGridMonth",
            initialDate: "2026-10-12",
            events
        });
        try {
            calendar.render();
            const keys = calendar.getEvents()
                .map((event) => [ event.title, occurrenceKey(event) ])
                .sort(([ a, x ], [ b, y ]) => `${a}${x}`.localeCompare(`${b}${y}`));
            expect(keys).toEqual([
                [ "Dentist", undefined ],
                [ "Gym", "2026-10-05" ], [ "Gym", "2026-10-12" ], [ "Gym", "2026-10-19" ]
            ]);
        } finally {
            calendar.destroy();
            element.remove();
        }
    });
});

describe("buildOccurrenceTitle", () => {
    /** A FullCalendar event for the occurrence that starts on `start`. */
    function occurrence(titleTemplate: string | null, start: Date, seriesStart = "1990-05-12") {
        return { title: "John Smith", start, extendedProps: { titleTemplate, seriesStart } };
    }

    it("leaves an event with no template under its plain title", () => {
        expect(buildOccurrenceTitle(occurrence(null, new Date(2026, 4, 12)))).toBe("John Smith");
    });

    it("counts the whole years from the start date to the occurrence", () => {
        expect(buildOccurrenceTitle(occurrence("${title} (${years})", new Date(2026, 4, 12))))
            .toBe("John Smith (36)");
        expect(buildOccurrenceTitle(occurrence("${title} turns ${years}", new Date(2027, 4, 12))))
            .toBe("John Smith turns 37");
        expect(buildOccurrenceTitle(occurrence("${title} (${years})", new Date(1990, 4, 12))))
            .toBe("John Smith (0)");
    });

    it("reads both the occurrence's date and the series'", () => {
        const template =
            "${title}, born ${startDate.format('YYYY')}, turns ${years} in ${date.format('YYYY')}";
        expect(buildOccurrenceTitle(occurrence(template, new Date(2026, 4, 12))))
            .toBe("John Smith, born 1990, turns 36 in 2026");
    });

    it("falls back to the plain title for a template the evaluator rejects, saying so once", () => {
        const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
        const broken = occurrence("${nmae} (${years})", new Date(2026, 4, 12));

        expect(buildOccurrenceTitle(broken)).toBe("John Smith");
        expect(buildOccurrenceTitle(broken)).toBe("John Smith");
        expect(consoleSpy).toHaveBeenCalledOnce();
        expect(consoleSpy.mock.calls[0]?.[0]).toContain("#calendar:titleTemplate");
        consoleSpy.mockRestore();
    });
});

/**
 * Expands `events` through FullCalendar and its rrule plugin, the way the calendar view does, and
 * returns the local start and end of each occurrence in the month view around `date`.
 */
function renderOccurrences(events: EventInput[], date: string) {
    const element = document.createElement("div");
    document.body.append(element);
    const calendar = new Calendar(element, {
        plugins: [ themePlugin, dayGridPlugin, rrulePlugin ],
        initialView: "dayGridMonth",
        initialDate: date,
        events
    });
    calendar.render();

    const occurrences = calendar.getEvents()
        .map(({ start, end }) => ({ start: formatLocal(start), end: formatLocal(end) }))
        .sort((a, b) => a.start.localeCompare(b.start));
    calendar.destroy();
    element.remove();
    return occurrences;
}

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

/** A weekly Sunday rule ending on `date`, as the recurrence editor writes it. */
function untilRule(date: string) {
    return serializeRecurrence({
        kind: "simple",
        rule: {
            frequency: "WEEKLY",
            interval: 1,
            weekdays: [ "SU" ],
            ends: { type: "until", date }
        }
    }) ?? "";
}

/** A local time of `normalizeEventDates()` with seconds, as `buildEvent()` passes it on. */
function withSeconds(localTime: string) {
    return localTime.includes("T") ? `${localTime}:00` : localTime;
}

function formatLocal(date: Date | null) {
    if (!date) return "";
    const pad = (value: number) => String(value).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} `
        + `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}


describe("isValidDuration", () => {
    it("accepts valid durations", () => {
        expect(isValidDuration("00:01:00")).toBe(true);  // minimum: 1 minute
        expect(isValidDuration("00:15:00")).toBe(true);
        expect(isValidDuration("00:30:00")).toBe(true);
        expect(isValidDuration("01:00:00")).toBe(true);
        expect(isValidDuration("24:00:00")).toBe(true);  // maximum: 24 hours
    });

    it("rejects durations below 1 minute", () => {
        expect(isValidDuration("00:00:00")).toBe(false);
        expect(isValidDuration("00:00:30")).toBe(false);
        expect(isValidDuration("00:00:59")).toBe(false);
    });

    it("rejects durations above 24 hours", () => {
        expect(isValidDuration("25:00:00")).toBe(false);
        expect(isValidDuration("24:01:00")).toBe(false);
    });

    it("rejects invalid formats", () => {
        expect(isValidDuration("00:aa:00")).toBe(false);
        expect(isValidDuration("abc")).toBe(false);
        expect(isValidDuration("1:0:0")).toBe(false);
        expect(isValidDuration("")).toBe(false);
        expect(isValidDuration(null)).toBe(false);
        expect(isValidDuration(undefined)).toBe(false);
    });

    it("rejects out-of-range minute/second values", () => {
        expect(isValidDuration("00:60:00")).toBe(false);
        expect(isValidDuration("00:00:60")).toBe(false);
    });
});

/**
 * What the length of a slot is read by, a tap on the grid making an event of exactly one (see
 * draftFromDateClick in index.tsx). Bounded lengths are {@link isValidDuration}'s business; this
 * only says how long one lasts.
 */
describe("parseDurationSeconds", () => {
    it("reads a duration written as hours, minutes and seconds", () => {
        expect(parseDurationSeconds("00:15:00")).toBe(15 * 60);
        expect(parseDurationSeconds("01:00:00")).toBe(60 * 60);
        expect(parseDurationSeconds("00:00:30")).toBe(30);
        expect(parseDurationSeconds("24:00:00")).toBe(24 * 60 * 60);
    });

    it("answers nothing for what is not written that way", () => {
        expect(parseDurationSeconds("1:0:0")).toBe(null);
        expect(parseDurationSeconds("00:60:00")).toBe(null);
        expect(parseDurationSeconds("abc")).toBe(null);
        expect(parseDurationSeconds("")).toBe(null);
        expect(parseDurationSeconds(null)).toBe(null);
        expect(parseDurationSeconds(undefined)).toBe(null);
    });
});

describe("Building locales", () => {
    it("every language has a locale defined", async () => {
        for (const { id, contentOnly } of LOCALES) {
            if (contentOnly) {
                continue;
            }

            const fullCalendarLocale = LOCALE_MAPPINGS[id];

            if (id !== "en") {
                expect(fullCalendarLocale, `For locale ${id}`).toBeDefined();
            } else {
                expect(fullCalendarLocale).toBeNull();
            }
        }
    });
});
