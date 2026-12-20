import { beforeAll, describe, expect, it } from "vitest";

import becca from "../../becca/becca";
import { createTextNote } from "../../test/api_fixtures";
import { CoreApiTester } from "../../test/api_tester";

let api: CoreApiTester;

describe("Calendar API (core)", () => {
    beforeAll(() => {
        api = CoreApiTester.build();
    });

    async function addLabel(noteId: string, name: string, value = "", isInheritable = false) {
        const res = await api.post(`/api/notes/${noteId}/attributes`, {
            body: { type: "label", name, value, isInheritable }
        });
        expect(res.status).toBe(204);
    }

    it("duplicates the note after the series and divides the occurrences", async () => {
        const calendar = await createTextNote(api, { title: "Calendar" });
        const series = await createTextNote(api, {
            parentNoteId: calendar.noteId, title: "Standup", content: "<p>Agenda</p>"
        });
        const moved = await createTextNote(api, { parentNoteId: series.noteId, title: "Moved" });
        await addLabel(series.noteId, "calendar:startDate", "eventStart");
        await addLabel(series.noteId, "eventStart", "2026-12-01");
        await addLabel(series.noteId, "startTime", "09:00");
        await addLabel(series.noteId, "recurrence", "RRULE:FREQ=DAILY;COUNT=10");
        await addLabel(series.noteId, "recurrenceException", "2026-12-02");
        await addLabel(series.noteId, "recurrenceException", "2026-12-06");
        await addLabel(series.noteId, "location", "Room 1", true);

        const res = await api.post<{ note: { noteId: string } }>(
            `/api/notes/${series.noteId}/calendar/split-series`,
            { body: { occurrence: "2026-12-04", parentNoteId: calendar.noteId } }
        );
        expect(res.status).toBe(200);

        const source = becca.getNoteOrThrow(series.noteId);
        const part = becca.getNoteOrThrow(res.body.note.noteId);
        expect(part.title).toBe("Standup");
        expect(part.getContent()).toBe("<p>Agenda</p>");
        expect(part.getParentNotes().map(({ noteId }) => noteId)).toEqual([ calendar.noteId ]);
        expect(becca.getNoteOrThrow(calendar.noteId).getChildNotes().map(({ noteId }) => noteId))
            .toEqual([ series.noteId, part.noteId ]);
        expect(part.getChildNotes()).toHaveLength(0);
        expect(source.getChildNotes().map(({ noteId }) => noteId)).toEqual([ moved.noteId ]);

        expect(source.getLabelValue("eventStart")).toBe("2026-12-01");
        expect(source.getLabelValue("recurrence")).toBe("RRULE:FREQ=DAILY;UNTIL=20261203T235959");
        expect(source.getOwnedLabels("recurrenceException").map(({ value }) => value))
            .toEqual([ "2026-12-02" ]);

        expect(part.getLabelValue("eventStart")).toBe("2026-12-04");
        expect(part.getOwnedLabels("startDate")).toHaveLength(0);
        expect(part.getLabelValue("startTime")).toBe("09:00");
        expect(part.getLabelValue("recurrence")).toBe("RRULE:FREQ=DAILY;COUNT=7");
        expect(part.getOwnedLabels("recurrenceException").map(({ value }) => value))
            .toEqual([ "2026-12-06" ]);
        expect(part.getOwnedLabel("location")?.isInheritable).toBe(true);
    });

    it("writes the rule as the parts' own when the series inherits it", async () => {
        const calendar = await createTextNote(api, { title: "Calendar" });
        const group = await createTextNote(api, { parentNoteId: calendar.noteId, title: "Group" });
        const series = await createTextNote(api, { parentNoteId: group.noteId, title: "Daily" });
        await addLabel(group.noteId, "recurrence", "RRULE:FREQ=DAILY", true);
        await addLabel(series.noteId, "startDate", "2026-12-01");

        const res = await api.post<{ note: { noteId: string } }>(
            `/api/notes/${series.noteId}/calendar/split-series`,
            { body: { occurrence: "2026-12-05", parentNoteId: group.noteId } });
        expect(res.status).toBe(200);
        const ownRule = (noteId: string) =>
            becca.getNoteOrThrow(noteId).getOwnedLabelValue("recurrence");
        expect([ ownRule(series.noteId), ownRule(res.body.note.noteId) ])
            .toEqual([ "RRULE:FREQ=DAILY;UNTIL=20261204T235959", "RRULE:FREQ=DAILY" ]);
    });

    it("answers 400 without writing anything for a date that cannot split the series", async () => {
        const calendar = await createTextNote(api, { title: "Calendar" });
        const series = await createTextNote(api, { parentNoteId: calendar.noteId, title: "Once" });
        await addLabel(series.noteId, "startDate", "2026-12-01");
        await addLabel(series.noteId, "recurrence", "RRULE:FREQ=DAILY");
        const undated = await createTextNote(api, {
            parentNoteId: calendar.noteId, title: "Undated"
        });
        await addLabel(undated.noteId, "recurrence", "RRULE:FREQ=DAILY");

        const url = `/api/notes/${series.noteId}/calendar/split-series`;
        const first = await api.post(url,
            { body: { occurrence: "2026-12-01", parentNoteId: calendar.noteId } });
        const foreignParent = await api.post(url,
            { body: { occurrence: "2026-12-03", parentNoteId: "root" } });
        const missingParent = await api.post(url, { body: { occurrence: "2026-12-03" } });
        const noBody = await api.post(url);
        const noStart = await api.post(`/api/notes/${undated.noteId}/calendar/split-series`,
            { body: { occurrence: "2026-12-03", parentNoteId: calendar.noteId } });
        expect([ first, foreignParent, missingParent, noBody, noStart ].map(({ status }) => status))
            .toEqual([ 400, 400, 400, 400, 400 ]);
        expect(becca.getNoteOrThrow(calendar.noteId).getChildNotes()).toHaveLength(2);
        expect(becca.getNoteOrThrow(series.noteId).getLabelValue("recurrence"))
            .toBe("RRULE:FREQ=DAILY");
    });
});
