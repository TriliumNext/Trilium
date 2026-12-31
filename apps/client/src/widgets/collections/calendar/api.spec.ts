import { getReminderClass } from "@triliumnext/commons/src/lib/reminders/classes.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import attributes, { setAttribute } from "../../../services/attributes";
import dialog from "../../../services/dialog";
import froca from "../../../services/froca";
import noteAttributeCache from "../../../services/note_attribute_cache";
import note_create from "../../../services/note_create";
import { deleteNoteOrBranch } from "../../../services/note_deletion";
import server from "../../../services/server";
import ws from "../../../services/ws";
import { buildNote } from "../../../test/easy-froca";
import {
    canSplitSeries, changeEvent, moveOccurrence, newEvent, removeFromCalendar, restoreOccurrence,
    skipOccurrence, splitSeries, writeEventDates, writeEventRecurrence, writeEventReminder
} from "./api";

vi.mock("../../../services/attributes", async (importOriginal) => ({
    ...await importOriginal<typeof import("../../../services/attributes")>(),
    setAttribute: vi.fn()
}));

vi.mock("../../../services/dialog", () => ({
    default: { confirmDeleteNoteBoxWithNote: vi.fn() }
}));

vi.mock("../../../services/note_create", () => ({ default: { createNote: vi.fn() } }));
vi.mock("../../../services/note_deletion", () => ({ deleteNoteOrBranch: vi.fn() }));

/** The labels each call wrote or cleared, in order — the name and the value it was set to. */
const writtenLabels = () => vi.mocked(setAttribute).mock.calls.map((call) => [ call[2], call[3] ]);

describe("changeEvent", () => {
    beforeEach(() => vi.mocked(setAttribute).mockClear());

    it("writes the stock labels where the note renames none", async () => {
        const note = buildNote({ title: "Fair", "#startDate": "2026-06-05" });

        await changeEvent(note, { startDate: "2026-06-06", endDate: "2026-06-08", startTime: "13:00", endTime: "14:00" });

        expect(writtenLabels()).toEqual([
            [ "startDate", "2026-06-06" ],
            [ "endDate", "2026-06-08" ],
            [ "startTime", "13:00" ],
            [ "endTime", "14:00" ]
        ]);
    });

    it("writes the labels a note renames for itself, and clears the stock fallback along with a renamed one", async () => {
        const note = buildNote({
            title: "Fair",
            "#calendar:startDate": "myStartDate", "#myStartDate": "2026-06-05",
            "#calendar:endDate": "myEndDate", "#myEndDate": "2026-06-07", "#endDate": "2026-06-06"
        });

        await changeEvent(note, { startDate: "2026-06-09", endDate: null, startTime: null, endTime: null });

        expect(writtenLabels()).toEqual([
            [ "myStartDate", "2026-06-09" ],
            // The stale stock end date goes with the renamed one: left behind, the event builder's
            // fallback would pick it up the moment the renamed label was gone.
            [ "myEndDate", null ],
            [ "endDate", null ],
            [ "startTime", null ],
            [ "endTime", null ]
        ]);
    });

    it("drops an end date equal to the start, a one-day event standing on its start alone", async () => {
        const note = buildNote({ title: "Fair", "#startDate": "2026-06-05" });

        await changeEvent(note, { startDate: "2026-06-06", endDate: "2026-06-06" });

        expect(writtenLabels()).toEqual([
            [ "startDate", "2026-06-06" ],
            [ "endDate", null ],
            [ "startTime", null ],
            [ "endTime", null ]
        ]);
    });

    it("writes an empty label over a time that the note takes from its template", async () => {
        const template = buildNote({
            title: "Meeting", "#startTime": "09:00", "#endTime": "10:00"
        });
        const note = buildNote({
            title: "Standup", "#startDate": "2026-06-05", "~template": template.noteId
        });

        await changeEvent(note, {
            startDate: "2026-06-06", endDate: null, startTime: null, endTime: null
        });

        // A label that the note does not own cannot be removed from it.
        expect(writtenLabels()).toEqual([
            [ "startDate", "2026-06-06" ],
            [ "endDate", null ],
            [ "startTime", "" ],
            [ "endTime", "" ]
        ]);
    });
});

describe("writeEventRecurrence", () => {
    beforeEach(() => vi.mocked(setAttribute).mockClear());

    it("writes the rule under its renamed name, and clears a rule that the note inherits", async () => {
        const template = buildNote({
            title: "Meeting", "#calendar:recurrence": "repeats", "#repeats": "RRULE:FREQ=DAILY"
        });
        const note = buildNote({
            title: "Standup", "#recurrence": "RRULE:FREQ=WEEKLY", "~template": template.noteId
        });

        await writeEventRecurrence(note, "RRULE:FREQ=MONTHLY");
        await writeEventRecurrence(note, null);

        // A label that the note does not own cannot be removed from it.
        expect(writtenLabels()).toEqual([
            [ "repeats", "RRULE:FREQ=MONTHLY" ],
            [ "repeats", "" ],
            [ "recurrence", null ]
        ]);
    });
});

describe("the writers on the due date of a task that is an event as well", () => {
    const DUE = getReminderClass("due");

    beforeEach(() => vi.mocked(setAttribute).mockClear());

    /** A task in a list that repeats, whose rule and start date have other names as an event. */
    function buildTask() {
        const list = buildNote({ title: "List", "#taskRecurrence": "RRULE:FREQ=DAILY",
            "#dueTime": "18:00" });
        return buildNote({
            title: "Water the plants", "~template": list.noteId,
            "#dueDate": "2027-03-16", "#taskRecurrence": "RRULE:FREQ=WEEKLY",
            "#startDate": "2027-03-17", "#recurrence": "RRULE:FREQ=MONTHLY",
            "#calendar:recurrence": "repeats", "#calendar:startDate": "begins",
            "#begins": "2027-03-18", "#repeats": "RRULE:FREQ=YEARLY"
        });
    }

    it("write and clear the rule of the class alone, whatever the calendar renames", async () => {
        const task = buildTask();
        await writeEventRecurrence(task, "RRULE:FREQ=DAILY;INTERVAL=2", undefined, DUE);
        await writeEventRecurrence(task, null, undefined, DUE);
        expect(writtenLabels()).toEqual([
            [ "taskRecurrence", "RRULE:FREQ=DAILY;INTERVAL=2" ],
            // The list gives the task a rule, which an empty label hides.
            [ "taskRecurrence", "" ]
        ]);

        vi.mocked(setAttribute).mockClear();
        await writeEventRecurrence(task, null);
        expect(writtenLabels()).toEqual([ [ "repeats", null ], [ "recurrence", null ] ]);

        vi.mocked(setAttribute).mockClear();
        await writeEventRecurrence(buildNote({ title: "Task", "#taskRecurrence": "x" }), null,
            undefined, DUE);
        expect(writtenLabels()).toEqual([ [ "taskRecurrence", null ] ]);
    });

    it("write the dates of the class alone, and no end for one without it", async () => {
        const task = buildTask();
        await writeEventDates(task,
            { startDate: "2027-03-20", startTime: null, endDate: null, endTime: null },
            undefined, { reminderClass: DUE });
        expect(writtenLabels()).toEqual([ [ "dueDate", "2027-03-20" ], [ "dueTime", "" ] ]);

        vi.mocked(setAttribute).mockClear();
        await writeEventDates(task, { startDate: "2027-03-16", startTime: "18:00" },
            undefined, { skipsUnchanged: true, reminderClass: DUE });
        expect(writtenLabels()).toEqual([]);
    });
});

describe("writeEventReminder", () => {
    it("sends the planned writes one after the other, then waits for Froca", async () => {
        const requests: unknown[][] = [];
        const put = vi.spyOn(server, "put").mockImplementation((async (
            url: string, data?: object
        ) => {
            requests.push([ "put", url, data ]);
        }) as typeof server.put);
        const remove = vi.spyOn(server, "remove").mockImplementation((async (url: string) => {
            requests.push([ "remove", url ]);
        }) as typeof server.remove);
        const wait = vi.spyOn(ws, "waitForMaxKnownEntityChangeId");
        const note = buildNote({
            title: "Meeting", "#startDate": "2027-03-16", "#startTime": "09:00",
            "#endTime": "10:00", "#reminder": "", "#reminder:notifyBeforeStart": "15m",
            "#reminder:notifyBeforeEnd": "on"
        });

        await writeEventReminder(note, {
            start: { isOn: true, leadTime: { days: 0, minutes: 30 } },
            end: { isOn: false, leadTime: { days: 0, minutes: 0 } },
            priority: "high",
            tracksOngoingProgress: false,
            asksForReschedule: false
        });

        const url = `notes/${note.noteId}/attribute`;
        expect(requests).toEqual([
            [ "put", url, {
                attributeId: note.getOwnedLabel("reminder:notifyBeforeStart")?.attributeId,
                type: "label", name: "reminder:notifyBeforeStart", value: "30m",
                isInheritable: false
            } ],
            [ "remove", `${url}s/${note.getOwnedLabel("reminder:notifyBeforeEnd")?.attributeId}` ],
            [ "put", url, {
                attributeId: undefined,
                type: "label", name: "reminder:priority", value: "high", isInheritable: false
            } ]
        ]);
        expect(wait).toHaveBeenCalledOnce();
        put.mockRestore();
        remove.mockRestore();
        wait.mockRestore();
    });
});

describe("newEvent", () => {
    /** What the calendar was handed to create the note with, the note itself being the mock's. */
    const creationRequest = () => {
        const call = vi.mocked(note_create.createNote).mock.calls[0];
        // `createNote` defaults its options, so the recorded argument is optional to the type even
        // though the calendar always passes one.
        if (!call?.[1]) throw new Error("No note was created.");
        return { parentNoteId: call[0], opts: call[1], componentId: call[2] };
    };

    beforeEach(() => {
        vi.mocked(note_create.createNote).mockReset();
        vi.mocked(note_create.createNote).mockResolvedValue({ note: buildNote({ title: "Fair" }) } as never);
    });

    it("writes only the labels it was given, a bare event standing on its start date alone", async () => {
        const calendar = buildNote({ title: "Calendar" });

        await newEvent(calendar, { startDate: "2026-06-05" });

        const { parentNoteId, opts } = creationRequest();
        expect(parentNoteId).toBe(calendar.noteId);
        expect(opts.attributes).toEqual([
            { type: "label", name: "startDate", value: "2026-06-05" }
        ]);
    });

    it("writes every date and hour it was given, in the order the calendar reads them", async () => {
        const calendar = buildNote({ title: "Calendar" });

        await newEvent(calendar, {
            title: "Fair", startDate: "2026-06-05", endDate: "2026-06-07",
            startTime: "13:00", endTime: "14:30", componentId: "comp-1"
        });

        const { opts, componentId } = creationRequest();
        expect(opts.title).toBe("Fair");
        expect(opts.attributes).toEqual([
            { type: "label", name: "startDate", value: "2026-06-05" },
            { type: "label", name: "endDate", value: "2026-06-07" },
            { type: "label", name: "startTime", value: "13:00" },
            { type: "label", name: "endTime", value: "14:30" }
        ]);
        expect(componentId).toBe("comp-1");
    });

    it("leaves out what was given as nothing, rather than writing an empty label for it", async () => {
        const calendar = buildNote({ title: "Calendar" });

        await newEvent(calendar, { startDate: "2026-06-05", endDate: null, startTime: null, endTime: "" });

        expect(creationRequest().opts.attributes).toEqual([
            { type: "label", name: "startDate", value: "2026-06-05" }
        ]);
    });

    it("keeps the dates and times it was not given unset, whatever their default", async () => {
        const calendar = buildNote({ title: "Calendar" });

        await newEvent(calendar, { startDate: "2026-06-05", endDate: null, endTime: "" });

        expect(creationRequest().opts.unsetLabels).toEqual([ "endDate", "startTime", "endTime" ]);
    });

    it("keeps the labels that rename a date unset, for a date it was given as well", async () => {
        const calendar = buildNote({
            title: "Calendar",
            "#calendar:startDate(inheritable)": "due", "#child:calendar:startTime": "beginsAt",
            "#calendar:endDate": "ownOnly"
        });
        const template = buildNote({ title: "Meeting", "#calendar:endTime": "endsAt" });

        await newEvent(calendar, { startDate: "2026-06-05" });
        expect(creationRequest().opts.attributes).toEqual([
            { type: "label", name: "startDate", value: "2026-06-05" }
        ]);
        expect(creationRequest().opts.unsetLabels?.toSorted()).toEqual([
            "beginsAt", "due", "endDate", "endTime", "startTime"
        ]);

        vi.mocked(note_create.createNote).mockClear();
        await newEvent(calendar, {
            startDate: "2026-06-05",
            template: {
                id: "template:meeting", title: "Meeting", icon: "bx bx-group", group: "user",
                options: { type: "text", templateNoteId: template.noteId }
            }
        });
        expect(creationRequest().opts.unsetLabels?.toSorted()).toEqual([
            "beginsAt", "due", "endDate", "endTime", "endsAt", "startTime"
        ]);
    });

    it("reads the renamed labels of the notes that the calendar's `child:` relations name", async () => {
        const meeting = buildNote({ title: "Meeting", "#calendar:startTime": "beginsAt" });
        const drawing = buildNote({
            title: "Drawing", type: "canvas", "#calendar:endTime": "endsAt"
        });
        const base = buildNote({ title: "Base", "#calendar:endDate(inheritable)": "until" });
        const calendar = buildNote({
            title: "Calendar",
            "~child:template": [ meeting.noteId, drawing.noteId ], "~child:inherit": base.noteId
        });
        // Not loaded until it is asked for.
        delete froca.notes[meeting.noteId];
        const getNotes = vi.spyOn(froca, "getNotes").mockImplementation(async (noteIds) => {
            froca.notes[meeting.noteId] = meeting;
            return Array.from(noteIds as string[], (noteId) => froca.notes[noteId]);
        });
        const stock = [ "endDate", "endTime", "startTime" ];

        try {
            // Core does not apply a `child:template` of another type than the note.
            await newEvent(calendar, { startDate: "2026-06-05" });
            expect(creationRequest().opts.unsetLabels?.toSorted())
                .toEqual([ "beginsAt", ...stock, "until" ]);

            // A chosen template replaces every `child:template`.
            const chosen = buildNote({ title: "Chosen" });
            vi.mocked(note_create.createNote).mockClear();
            await newEvent(calendar, {
                startDate: "2026-06-05",
                template: {
                    id: "template:chosen", title: "Chosen", icon: "bx bx-group", group: "user",
                    options: { type: "text", templateNoteId: chosen.noteId }
                }
            });
            expect(creationRequest().opts.unsetLabels?.toSorted()).toEqual([ ...stock, "until" ]);
        } finally {
            getNotes.mockRestore();
        }
    });

    it("takes the calendar's protection, and hands the new note back for the pane to open on", async () => {
        const calendar = buildNote({ title: "Calendar" });
        const created = buildNote({ title: "Fair" });
        vi.mocked(note_create.createNote).mockResolvedValue({ note: created } as never);

        expect(await newEvent(calendar, { startDate: "2026-06-05" })).toBe(created);

        const { opts } = creationRequest();
        expect(opts.isProtected).toBe(calendar.isProtected);
        // The note is not switched to: the pane opens on it where the calendar stands.
        expect(opts.activate).toBe(false);
    });

    it("makes the note from the template it is given, and a text note without one", async () => {
        const calendar = buildNote({ title: "Calendar" });

        await newEvent(calendar, {
            startDate: "2026-06-05",
            template: {
                id: "template:meeting", title: "Meeting", icon: "bx bx-group", group: "user",
                options: { type: "canvas", mime: "application/json", templateNoteId: "meeting" }
            }
        });
        expect(creationRequest().opts).toMatchObject({
            type: "canvas", mime: "application/json", templateNoteId: "meeting"
        });

        vi.mocked(note_create.createNote).mockClear();
        await newEvent(calendar, { startDate: "2026-06-05" });
        expect(creationRequest().opts.type).toBe("text");
        expect(creationRequest().opts.templateNoteId).toBeUndefined();
    });

    it("overrides the dates and times a template carries with the draft's", async () => {
        vi.mocked(setAttribute).mockClear();
        const calendar = buildNote({ title: "Calendar" });
        const template = buildNote({
            title: "Meeting",
            "#calendar:startDate": "due", "#due": "2026-01-01",
            "#startTime": "09:00", "#endTime": "10:00"
        });
        const note = buildNote({
            title: "Fair", "#startDate": "2026-06-05", "~template": template.noteId
        });
        vi.mocked(note_create.createNote).mockResolvedValue({ note } as never);

        await newEvent(calendar, {
            startDate: "2026-06-05", endTime: "11:00",
            template: {
                id: "template:meeting", title: "Meeting", icon: "bx bx-group", group: "user",
                options: { type: "text", templateNoteId: "meeting" }
            }
        });

        expect(writtenLabels()).toEqual([
            [ "due", "2026-06-05" ],
            [ "startTime", "" ],
            [ "endTime", "11:00" ]
        ]);
    });

    it("writes the reminder once the note exists, over the labels that the note got", async () => {
        const requests: unknown[][] = [];
        const put = vi.spyOn(server, "put").mockImplementation((async (
            url: string, data?: { name?: string; value?: string }
        ) => {
            requests.push([ "put", url, data?.name, data?.value ]);
        }) as typeof server.put);
        const remove = vi.spyOn(server, "remove").mockImplementation((async (url: string) => {
            requests.push([ "remove", url ]);
        }) as typeof server.remove);
        // The note as core creates it, with the `#reminder` that `#child:reminder` gives.
        const calendar = buildNote({
            title: "Exams", "#child:reminder": "",
            children: [ {
                id: "examNote", title: "Exam", "#startDate": "2026-06-05",
                "#startTime": "09:00", "#endTime": "09:30", "#reminder": ""
            } ]
        });
        const exam = froca.getNoteFromCache("examNote");
        vi.mocked(note_create.createNote).mockResolvedValue({ note: exam } as never);
        const dates = { startDate: "2026-06-05", startTime: "09:00", endTime: "09:30" };
        const off = { isOn: false, leadTime: { days: 0, minutes: 0 } };
        const draft = {
            start: off, end: off, priority: "medium" as const,
            tracksOngoingProgress: false, asksForReschedule: false
        };

        await newEvent(calendar, { ...dates, reminder: draft });
        expect(creationRequest().opts.attributes).toEqual([
            { type: "label", name: "startDate", value: "2026-06-05" },
            { type: "label", name: "startTime", value: "09:00" },
            { type: "label", name: "endTime", value: "09:30" }
        ]);
        const url = "notes/examNote/attribute";
        expect(requests).toEqual([
            [ "remove", `${url}s/${exam?.getOwnedLabel("reminder")?.attributeId}` ]
        ]);

        // A lead time of the end longer than the event is cut to the event.
        requests.length = 0;
        const end = { isOn: true, leadTime: { days: 0, minutes: 60 } };
        await newEvent(calendar, { ...dates, reminder: { ...draft, end } });
        expect(requests).toEqual([
            [ "put", url, "reminder:notifyBeforeStart", "off" ],
            [ "put", url, "reminder:notifyBeforeEnd", "30m" ]
        ]);

        // The note exists after a failed write, so the form closes rather than offer a retry.
        put.mockRejectedValueOnce(new Error("offline"));
        expect(await newEvent(calendar, { ...dates, reminder: { ...draft, end } })).toBe(exam);
        put.mockRestore();
        remove.mockRestore();
    });
});

describe("removeFromCalendar", () => {
    beforeEach(() => vi.mocked(setAttribute).mockClear());

    it("clears the start date under both its names, so the fallback cannot keep the event on", async () => {
        vi.mocked(dialog.confirmDeleteNoteBoxWithNote)
            .mockResolvedValue({ confirmed: true, isDeleteNoteChecked: false });
        const calendar = buildNote({ title: "Calendar" });
        // The renaming is configured but unfilled, so the event stands on the stock label alone —
        // removing only the renamed one would leave it on the calendar.
        const note = buildNote({ title: "Fair", "#calendar:startDate": "myStartDate", "#startDate": "2026-06-05" });

        expect(await removeFromCalendar(note, calendar)).toBe(true);
        expect(writtenLabels()).toEqual([
            [ "myStartDate", null ],
            [ "startDate", null ]
        ]);
    });

    it("deletes the note by the calendar's own branch where that was asked for as well", async () => {
        vi.mocked(dialog.confirmDeleteNoteBoxWithNote)
            .mockResolvedValue({ confirmed: true, isDeleteNoteChecked: true });
        const calendar = buildNote({
            title: "Calendar",
            children: [ { id: "doomedEvent", title: "Fair", "#startDate": "2026-06-05" } ]
        });
        const note = froca.notes["doomedEvent"];

        expect(await removeFromCalendar(note, calendar)).toBe(true);
        // The branch the calendar holds it by, which is what tells a note cloned in from elsewhere
        // from one that lives here and nowhere else.
        expect(deleteNoteOrBranch).toHaveBeenCalledWith("doomedEvent", note.parentToBranch[calendar.noteId]);
        expect(note.parentToBranch[calendar.noteId]).toBeTruthy();
        // The labels are left alone: the note is going, not merely coming off the calendar.
        expect(setAttribute).not.toHaveBeenCalled();
    });

    it("does nothing where the dialog was dismissed", async () => {
        vi.mocked(dialog.confirmDeleteNoteBoxWithNote).mockResolvedValue(undefined);
        const calendar = buildNote({ title: "Calendar" });
        const note = buildNote({ title: "Fair", "#startDate": "2026-06-05" });

        expect(await removeFromCalendar(note, calendar)).toBe(false);
        expect(setAttribute).not.toHaveBeenCalled();
    });
});

describe("skipping an occurrence", () => {
    it("adds one exception per date, and restores only the note's own", async () => {
        const addLabel = vi.spyOn(attributes, "addLabel").mockResolvedValue(undefined);
        const remove = vi.spyOn(server, "remove").mockResolvedValue(undefined);
        const template = buildNote({
            title: "Template", "#recurrenceException(inheritable)": "2026-12-25"
        });
        const note = buildNote({
            title: "Standup", "#recurrenceException": "2026-12-22", "~template": template.noteId
        });
        // easy-froca caches each note's attributes as built, before the template is known.
        delete noteAttributeCache.attributes[note.noteId];

        await skipOccurrence(note, "2026-12-15");
        await skipOccurrence(note, "2026-12-22");
        await skipOccurrence(note, "2026-12-25");
        expect(addLabel.mock.calls)
            .toEqual([ [ note.noteId, "recurrenceException", "2026-12-15" ] ]);

        await restoreOccurrence(note, "2026-12-22");
        await restoreOccurrence(note, "2026-12-25");
        const own = note.getOwnedLabels("recurrenceException")[0];
        expect(remove.mock.calls)
            .toEqual([ [ `notes/${note.noteId}/attributes/${own?.attributeId}` ] ]);
    });
});

describe("moving an occurrence", () => {
    beforeEach(() => {
        vi.mocked(setAttribute).mockClear();
        vi.mocked(note_create.createNote).mockReset();
    });

    function series() {
        return buildNote({
            title: "Standup",
            "#startDate": "2026-12-01",
            "#startTime": "09:00",
            "#recurrence": "RRULE:FREQ=WEEKLY",
            "#recurrenceException": "2026-12-08",
            "#color": "red",
            "#reminder": "",
            "#reminder:notifyBeforeStart": "10m",
            "#reminder:state": "abcdefghijkl 2026-12-01T09:00 dismissed 2026-12-01T09:05:00Z 1",
            "#location(inheritable)": "Room 4"
        });
    }

    it("makes a child of the series with its own attributes and the new dates, then skips the old date",
        async () => {
            const addLabel = vi.spyOn(attributes, "addLabel").mockResolvedValue(undefined);
            const note = series();
            const part = buildNote({ title: "Standup" });
            vi.mocked(note_create.createNote).mockResolvedValue({ note: part, branch: undefined });

            expect(await moveOccurrence(note, "2026-12-15",
                { startDate: "2026-12-16", startTime: "10:00", endTime: "11:00" })).toBe(part);

            // The dates, the rule and its exceptions are the series'; an inheritable label reaches
            // the child from its parent; the reminder's state is the service's own.
            expect(note_create.createNote).toHaveBeenCalledWith(note.noteId, expect.objectContaining({
                title: "Standup",
                isProtected: false,
                activate: false,
                attributes: [
                    { type: "label", name: "color", value: "red", isInheritable: false },
                    { type: "label", name: "reminder", value: "", isInheritable: false },
                    { type: "label", name: "reminder:notifyBeforeStart", value: "10m", isInheritable: false }
                ]
            }), undefined);
            expect(vi.mocked(setAttribute).mock.calls
                .filter(([ target ]) => target === part)
                .map((call) => [ call[2], call[3] ]))
                .toEqual(expect.arrayContaining([
                    [ "startDate", "2026-12-16" ], [ "startTime", "10:00" ], [ "endTime", "11:00" ]
                ]));
            expect(addLabel).toHaveBeenCalledWith(note.noteId, "recurrenceException", "2026-12-15");
            expect(addLabel.mock.invocationCallOrder[0])
                .toBeGreaterThan(vi.mocked(note_create.createNote).mock.invocationCallOrder[0]);
        });

    it("keeps the days of an occurrence moved to several, and writes no end for a single day",
        async () => {
        vi.spyOn(attributes, "addLabel").mockResolvedValue(undefined);
        for (const [ endDate, expected ] of [
            [ "2026-12-18", [ [ "endDate", "2026-12-18" ] ] ], [ "2026-12-16", [] ]
        ] as const) {
            const part = buildNote({ title: "Standup" });
            vi.mocked(note_create.createNote).mockResolvedValue({ note: part, branch: undefined });
            await moveOccurrence(series(), "2026-12-15", { startDate: "2026-12-16", endDate });
            expect(vi.mocked(setAttribute).mock.calls
                .filter(([ target, , name ]) => target === part && name === "endDate")
                .map((call) => [ call[2], call[3] ])).toEqual(expected);
        }
    });

    it("stops the child from repeating by a rule it inherits", async () => {
        vi.spyOn(attributes, "addLabel").mockResolvedValue(undefined);
        const note = buildNote({
            title: "Standup", "#startDate": "2026-12-01", "#calendar:recurrence": "repeats",
            "#repeats(inheritable)": "RRULE:FREQ=WEEKLY",
            // The copy of the series' own attributes, which `createNote()` would write.
            children: [ { title: "Standup", "#calendar:recurrence": "repeats" } ]
        });
        const part = froca.getNoteFromCache(note.getChildNoteIds()[0] ?? "");
        if (!part) throw new Error("expected the child to be built");
        vi.mocked(note_create.createNote).mockResolvedValue({ note: part, branch: undefined });

        await moveOccurrence(note, "2026-12-15", { startDate: "2026-12-16" });

        expect(vi.mocked(setAttribute).mock.calls
            .filter(([ target ]) => target === part)
            .map((call) => [ call[2], call[3] ]))
            .toEqual(expect.arrayContaining([ [ "repeats", "" ] ]));
    });

    it("skips nothing when the child could not be made", async () => {
        const addLabel = vi.spyOn(attributes, "addLabel").mockResolvedValue(undefined);
        vi.mocked(note_create.createNote).mockRejectedValue(new Error("offline"));

        await expect(moveOccurrence(series(), "2026-12-15", { startDate: "2026-12-16" }))
            .rejects.toThrow("offline");
        // Created, but not found afterwards.
        vi.mocked(note_create.createNote).mockResolvedValue({ note: null, branch: undefined });
        await expect(moveOccurrence(series(), "2026-12-15", { startDate: "2026-12-16" }))
            .rejects.toThrow(/could not be created/);
        expect(addLabel).not.toHaveBeenCalled();
    });
});

describe("splitting a series", () => {
    it("offers the split after the first occurrence of a rule the editor can show", () => {
        const event = (recurrence?: string) => buildNote({
            title: "Event", "#startDate": "2026-12-01", ...(recurrence ? { "#recurrence": recurrence } : {})
        });
        const weekly = event("RRULE:FREQ=WEEKLY");
        const custom = event("RRULE:FREQ=MONTHLY;BYMONTHDAY=1,15");
        expect([
            canSplitSeries(weekly, "2026-12-08"),
            canSplitSeries(weekly, "2026-12-01"),
            canSplitSeries(custom, "2026-12-15"),
            canSplitSeries(event(), "2026-12-08")
        ]).toEqual([ true, false, false, false ]);
    });

    it("splits under the parent through which the calendar shows the note", async () => {
        const post = vi.spyOn(server, "post").mockResolvedValue({ note: { noteId: "part" } });
        // A clone outside the calendar comes first among the parents of the note.
        const elsewhere = buildNote({ title: "Elsewhere", children: [ { title: "Standup" } ] });
        const [ note ] = await elsewhere.getChildNotes();
        const calendar = buildNote({ title: "Calendar", children: [ { title: "Group" } ] });
        const [ group ] = await calendar.getChildNotes();
        group.addChild(note.noteId, "groupBranch", false);
        note.addParent(group.noteId, "groupBranch", false);

        expect(await splitSeries(note, "2026-12-08", calendar)).toBe("part");
        expect(post).toHaveBeenCalledWith(`notes/${note.noteId}/calendar/split-series`,
            { occurrence: "2026-12-08", parentNoteId: group.noteId });

        // A note that the calendar shows without holding it, as its search results do.
        const search = buildNote({ title: "Search" });
        await splitSeries(note, "2026-12-08", search);
        expect(post).toHaveBeenLastCalledWith(expect.any(String),
            { occurrence: "2026-12-08", parentNoteId: search.noteId });
    });
});
