import { parseLocalDateTime } from "@triliumnext/commons/src/lib/reminders/local_time.js";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../services/i18n", () => ({ t: (key: string) => key }));

import type FNote from "../../../entities/fnote";
import froca from "../../../services/froca";
import server from "../../../services/server";
import toast from "../../../services/toast";
import ws from "../../../services/ws";
import { buildNote } from "../../../test/easy-froca";
import {
    buildShorthandValue,
    createNewDraft,
    createRescheduleDraft,
    deleteReminder,
    findItemAnswer,
    getDraftEnd,
    getDraftFault,
    getDraftStart,
    getLonghandId,
    getMovedEnd,
    isDraftOff,
    moveDraftStart,
    readLastOccurrenceEnd,
    readOccurrenceFacts,
    readReminderItems,
    type ReminderFormDraft,
    type ReminderItem,
    saveLonghand,
    saveShorthand,
    switchDraftClass,
    toEventDates,
    toRescheduleDates
} from "./reminder_items";

const CALL = "2027-03-20 14:30 -> 15:00 notifyBeforeEnd=5m priority=high snooze=5m anchorId=a1"
    + " trackOngoingProgress | Call the dentist";

afterEach(() => {
    vi.restoreAllMocks();
});

describe("readReminderItems", () => {
    it("lists the longhand first, then the note's own shorthand labels with their parts", () => {
        const event = buildEvent();
        const items = readReminderItems(event);
        expect(items.map(({ id }) => id)).toEqual([
            "longhand", ...event.getOwnedLabels("reminder").map(({ attributeId }) => attributeId)
        ]);

        const [ longhand, call, disabled, unreadable ] = items;
        expect(longhand).toMatchObject({
            reminderClass: "reminder",
            isLonghand: true,
            draft: {
                description: "Prepare the slides", startDate: "2027-03-16", endDate: "",
                startTime: "09:00", endTime: "10:00", recurrence: null,
                start: { isOn: true, leadTime: { days: 0, minutes: 15 } },
                end: { isOn: false }, priority: "medium"
            },
            edges: { start: { lock: "inherited" } }
        });
        expect(call).toMatchObject({
            isLonghand: false,
            kept: { snooze: { days: 0, minutes: 5 }, anchorId: "a1" },
            draft: {
                description: "Call the dentist", startDate: "2027-03-20", startTime: "14:30",
                endDate: "", endTime: "15:00", start: { isOn: true }, priority: "high",
                end: { isOn: true, leadTime: { days: 0, minutes: 5 } },
                tracksOngoingProgress: true, asksForReschedule: false
            }
        });
        expect(disabled.draft && isDraftOff(disabled.draft)).toBe(true);
        // Off, unless the notification of the end is on for a reminder that has an end.
        const draft = createNewDraft(parseLocalDateTime("2027-03-20 09:30") ?? 0);
        const startOff = { ...draft, start: { ...draft.start, isOn: false } };
        const withEnd = { ...startOff, startTime: "10:00", endTime: "11:00" };
        const endOn = { ...draft.end, isOn: true };
        expect(isDraftOff({ ...withEnd, end: endOn })).toBe(false);
        expect(isDraftOff({ ...withEnd, end: { ...endOn, isOn: false } })).toBe(true);
        expect(isDraftOff({ ...startOff, end: endOn })).toBe(true);
        expect(unreadable).toMatchObject({ draft: null, value: "tomorrow | Unreadable" });
    });

    it("leaves out a longhand that is off or has no start date, and inherited shorthands", () => {
        const parent = buildNote({
            title: "Parent",
            "#reminder(inheritable)": "2027-03-16 | Not passed on",
            children: [
                { title: "Off", "#startDate": "2027-03-16", "#reminder": [ "", "off" ] },
                { title: "No date", "#reminder": "" }
            ]
        });
        for (const childId of parent.getChildNoteIds()) {
            expect(readReminderItems(getNote(childId))).toEqual([]);
        }
    });
});

describe("the value of a shorthand", () => {
    it("writes back what it read, with the parts that the form does not edit", () => {
        const [ , call, disabled ] = readReminderItems(buildEvent());
        expect(buildShorthandValue(draftOf(call), call.kept, "reminder")).toBe(CALL);
        expect(buildShorthandValue(draftOf(disabled), disabled.kept, "reminder"))
            .toBe("2027-03-21 notifyBeforeStart=off | Disabled");
    });

    it("drops an end date equal to the start, and the end time and notice of a whole day", () => {
        const draft = createNewDraft(at("2027-03-16T08:10"));
        expect(buildShorthandValue({
            ...draft, endDate: "2027-03-16", endTime: "10:00", recurrence: "RRULE:FREQ=DAILY",
            end: { isOn: true, leadTime: { days: 0, minutes: 10 } }, description: "  Stand-up  "
        }, { snooze: null, anchorId: null }, "reminder"))
            .toBe("2027-03-16 09:00 -> 10:00 RRULE:FREQ=DAILY notifyBeforeEnd=10m | Stand-up");
        expect(buildShorthandValue({
            ...draft, startTime: "", endTime: "10:00",
            end: { isOn: true, leadTime: { days: 0, minutes: 0 } }
        }, { snooze: null, anchorId: null }, "reminder")).toBe("2027-03-16");
    });

    it("keeps an end date without a time, the end of that day for a timed reminder", () => {
        expect(toEventDates({ ...createNewDraft(at("2027-03-16T08:10")), endDate: "2027-03-16" }))
            .toEqual({ startDate: "2027-03-16", startTime: "09:00", endDate: "2027-03-16",
                endTime: null });
    });
});

describe("the start and the end in the fields", () => {
    it("shows the end on the day that reminders read it, and no end time for a whole day", () => {
        const draft = createNewDraft(at("2027-03-16T08:10"));
        const endOf = (changes: Partial<ReminderFormDraft>) =>
            getDraftEnd({ ...draft, ...changes });
        expect(getDraftStart(draft)).toBe("2027-03-16T09:00");
        expect(getDraftStart({ ...draft, startTime: "" })).toBe("2027-03-16");
        expect(endOf({})).toBe("");
        expect(endOf({ endTime: "10:00" })).toBe("2027-03-16T10:00");
        expect(endOf({ endDate: "2027-03-18" })).toBe("2027-03-18");
        expect(endOf({ endDate: "2027-03-18", endTime: "08:00" })).toBe("2027-03-18T08:00");
        // An end time before the start is on the next day.
        expect(endOf({ endTime: "08:00" })).toBe("2027-03-17T08:00");
        expect(endOf({ endDate: "2027-03-16", endTime: "08:00" })).toBe("2027-03-17T08:00");
        expect(endOf({ startTime: "", endTime: "10:00" })).toBe("");
        expect(endOf({ startTime: "", endDate: "2027-03-18", endTime: "10:00" }))
            .toBe("2027-03-18");
    });

    it("moves the end as far as the start: by minutes for an end with a time, else by days",
        () => {
            const draft = {
                ...createNewDraft(at("2027-03-16T08:10")), endDate: "2027-03-17", endTime: "10:00"
            };
            const move = (changes: Partial<ReminderFormDraft>, value: string) => pick(
                moveDraftStart({ ...draft, ...changes }, value),
                "startDate", "startTime", "endDate", "endTime");
            expect(move({}, "2027-03-16T23:30")).toEqual({
                startDate: "2027-03-16", startTime: "23:30", endDate: "2027-03-18", endTime: "00:30"
            });
            expect(move({ endTime: "" }, "2027-03-18T08:00")).toEqual({
                startDate: "2027-03-18", startTime: "08:00", endDate: "2027-03-19", endTime: ""
            });
            // The end of a whole day has no time.
            expect(move({}, "2027-03-20")).toEqual({
                startDate: "2027-03-20", startTime: "", endDate: "2027-03-21", endTime: ""
            });
            expect(move({ startTime: "" }, "2027-03-16T09:00")).toEqual({
                startDate: "2027-03-16", startTime: "09:00", endDate: "2027-03-17", endTime: ""
            });
            expect(move({ startTime: "", endDate: "" }, "2027-03-16T09:00")).toEqual({
                startDate: "2027-03-16", startTime: "09:00", endDate: "", endTime: ""
            });
            // Without a start that reads, the end stays.
            expect(move({ startDate: "2027-02-30" }, "2027-03-20T09:00")).toEqual({
                startDate: "2027-03-20", startTime: "09:00", endDate: "2027-03-17", endTime: "10:00"
            });
        });
});

describe("the dates of a reschedule", () => {
    it("starts with the offered start and an empty end, which keeps the length", () => {
        const offered = { startDate: "2027-03-20", startTime: "22:00", endDate: null,
            endTime: "01:00" };
        const draft = createRescheduleDraft(offered);
        expect(pick(draft, "startDate", "startTime", "endDate", "endTime")).toEqual({
            startDate: "2027-03-20", startTime: "22:00", endDate: "", endTime: ""
        });
        // An end after midnight moves with the start, by minutes.
        expect(getMovedEnd(offered, draft)).toBe("2027-03-21T01:00");
        expect(getMovedEnd(offered, { ...draft, startDate: "2027-03-25", startTime: "23:30" }))
            .toBe("2027-03-26T02:30");
        // Whole days move by days, and a reminder without an end keeps none.
        const days = { startDate: "2027-03-20", startTime: null, endDate: "2027-03-22",
            endTime: null };
        expect(getMovedEnd(days, { ...createRescheduleDraft(days), startDate: "2027-04-01" }))
            .toBe("2027-04-03");
        expect(getMovedEnd({ ...days, endDate: null }, createRescheduleDraft(days))).toBe("");
        // So does one whose start field is empty for now.
        expect(getMovedEnd(offered, { ...draft, startDate: "" })).toBe("");
    });

    it("sends the start, and an end only where the field has one", () => {
        const draft = createRescheduleDraft({ startDate: "2027-03-20", startTime: "09:00",
            endDate: null, endTime: null });
        expect(toRescheduleDates(draft)).toEqual({ start: "2027-03-20 09:00" });
        // An end on the day of the start is a time alone, as a shorthand writes it.
        expect(toRescheduleDates({ ...draft, endDate: "2027-03-20", endTime: "13:00" }))
            .toEqual({ start: "2027-03-20 09:00", end: "13:00" });
        expect(toRescheduleDates({ ...draft, endDate: "2027-03-22", endTime: "13:00" }))
            .toEqual({ start: "2027-03-20 09:00", end: "2027-03-22 13:00" });
        // A whole day that ends on its start date lasts one day.
        const day = { ...draft, startTime: "" };
        expect(toRescheduleDates({ ...day, endDate: "2027-03-20" }))
            .toEqual({ start: "2027-03-20", end: "2027-03-20" });
        expect(toRescheduleDates({ ...day, endDate: "2027-03-22" }))
            .toEqual({ start: "2027-03-20", end: "2027-03-22" });
    });
});

describe("getDraftFault", () => {
    it("refuses dates that do not read, an end before the start and a rule reminders lack", () => {
        const draft = createNewDraft(at("2027-03-16T08:10"));
        const custom = "RRULE:FREQ=MONTHLY;BYMONTHDAY=-1";
        const faultOf = (changes: Partial<ReminderFormDraft>, item: ReminderItem | null = null) =>
            getDraftFault({ ...draft, ...changes }, item, "reminder");
        expect(faultOf({})).toBeNull();
        expect(faultOf({ startDate: "" })).toBe("invalid-date");
        expect(faultOf({ startDate: "2027-02-30" })).toBe("invalid-date");
        expect(faultOf({ startTime: "25:00" })).toBe("invalid-time");
        expect(faultOf({ endDate: "2027-03-15" })).toBe("end-before-start");
        expect(faultOf({ recurrence: custom })).toBe("unsupported-rule");
        expect(faultOf({ description: "x".repeat(1000) })).toBe("too-long");

        // The calendar draws any rule of an event, so the longhand takes one.
        const [ longhand ] = readReminderItems(buildEvent());
        expect(faultOf({ recurrence: custom }, longhand)).toBeNull();
    });
});

describe("readOccurrenceFacts", () => {
    it("expires a reminder once its event is over", () => {
        const draft = createNewDraft(at("2027-03-16T08:10"));
        const facts = (changes: Partial<ReminderFormDraft>, now: string) =>
            readOccurrenceFacts({ ...draft, ...changes }, [], at(now), "reminder");
        expect(facts({}, "2027-03-16T08:59")).toEqual({ next: null, isExpired: false });
        expect(facts({}, "2027-03-16T09:00")).toEqual({ next: null, isExpired: true });
        expect(facts({ endTime: "10:00" }, "2027-03-16T09:30")?.isExpired).toBe(false);
        expect(facts({ startTime: "" }, "2027-03-16T23:59")?.isExpired).toBe(false);
        expect(facts({ startTime: "" }, "2027-03-17T00:00")?.isExpired).toBe(true);
        expect(facts({ startDate: "2027-02-30" }, "2027-03-16T09:00")).toBeNull();
    });

    it("gives the next start of a series, without skipped dates, until it ends", () => {
        const draft = createNewDraft(at("2027-03-16T08:10"));
        const facts = (recurrence: string, exceptions: string[] = []) => readOccurrenceFacts(
            { ...draft, recurrence }, exceptions, at("2027-03-17T10:00"), "reminder");
        expect(facts("RRULE:FREQ=DAILY"))
            .toEqual({ next: at("2027-03-18T09:00"), isExpired: false });
        expect(facts("RRULE:FREQ=DAILY", [ "2027-03-18" ])?.next).toBe(at("2027-03-19T09:00"));
        expect(facts("RRULE:FREQ=DAILY;COUNT=2")).toEqual({ next: null, isExpired: true });
        expect(facts("RRULE:FREQ=MONTHLY;BYSETPOS=1")).toEqual({ next: null, isExpired: false });
    });

    it("reads the dates and the rule alone, as a reminder of the list gives them", () => {
        const dates = {
            startDate: "2027-03-16", startTime: "09:00", endDate: "", endTime: "",
            recurrence: "RRULE:FREQ=DAILY"
        };
        expect(readOccurrenceFacts(dates, [], at("2027-03-17T10:00"), "reminder"))
            .toEqual({ next: at("2027-03-18T09:00"), isExpired: false });
    });
});

describe("readLastOccurrenceEnd", () => {
    const dates = {
        startDate: "2027-03-16", startTime: "09:00", endDate: "", endTime: "09:30",
        recurrence: null as string | null
    };
    const lastEnd = (recurrence: string | null, exceptions: string[] = []) =>
        readLastOccurrenceEnd({ ...dates, recurrence }, exceptions, "reminder");

    it("gives the end of the last occurrence of a count, an until, or a reminder without rule",
        () => {
            expect(lastEnd(null)).toBe(at("2027-03-16T09:30"));
            expect(lastEnd("RRULE:FREQ=DAILY;COUNT=3")).toBe(at("2027-03-18T09:30"));
            // A skipped occurrence still counts, so the one before it is the last.
            expect(lastEnd("RRULE:FREQ=DAILY;COUNT=3", [ "2027-03-18" ]))
                .toBe(at("2027-03-17T09:30"));
            expect(lastEnd("RRULE:FREQ=WEEKLY;UNTIL=20270401")).toBe(at("2027-03-30T09:30"));
            expect(readLastOccurrenceEnd({
                ...dates, startTime: "", endTime: "", recurrence: "RRULE:FREQ=DAILY;COUNT=2"
            }, [], "reminder")).toBe(at("2027-03-18T00:00"));
        });

    it("gives Infinity without an end, -Infinity without an occurrence, and null for bad dates",
        () => {
            expect(lastEnd("RRULE:FREQ=DAILY")).toBe(Infinity);
            // A rule that reminders do not support never notifies, so it never expires either.
            expect(lastEnd("RRULE:FREQ=MONTHLY;BYSETPOS=1")).toBe(Infinity);
            expect(lastEnd("RRULE:FREQ=DAILY;UNTIL=20270301")).toBe(-Infinity);
            expect(lastEnd("RRULE:FREQ=DAILY;COUNT=1", [ "2027-03-16" ])).toBe(-Infinity);
            expect(readLastOccurrenceEnd({ ...dates, startDate: "2027-02-30" }, [], "reminder"))
                .toBeNull();
        });
});

describe("findItemAnswer", () => {
    it("gives an item the earliest end of its snoozes, else its Dismiss", () => {
        const item = { id: "label1" } as ReminderItem;
        const longhand = { id: "longhand" } as ReminderItem;
        const answers = [
            { attributeId: "label1", notifyBefore: "start" as const, answer: "dismissed" as const,
                occurrence: "2027-03-16T09:00" },
            { attributeId: null, notifyBefore: "start" as const, answer: "dismissed" as const,
                occurrence: "2027-03-16" }
        ];
        expect(findItemAnswer(item, answers)).toEqual({ kind: "dismissed" });
        expect(findItemAnswer(longhand, answers)).toEqual({ kind: "dismissed" });
        expect(findItemAnswer(item, [ ...answers,
            { ...answers[0], notifyBefore: "end", answer: "snoozed",
                until: "2027-03-16 09:10:00.000Z" }
        ])).toEqual({ kind: "snoozed", untilMs: Date.UTC(2027, 2, 16, 9, 10) });
        expect(findItemAnswer({ id: "other" } as ReminderItem, answers)).toBeNull();
    });
});

describe("the clock", () => {
    it("starts a new reminder at the next full hour, on the next day after the last one", () => {
        expect(createNewDraft(at("2027-03-16T14:20")))
            .toMatchObject({ startDate: "2027-03-16", startTime: "15:00", endDate: "" });
        expect(createNewDraft(at("2027-03-16T23:30")))
            .toMatchObject({ startDate: "2027-03-17", startTime: "00:00" });
    });
});

describe("the writes", () => {
    it("saves a shorthand into its own label, and a new one into a new label", async () => {
        const { puts } = stubRequests();
        const event = buildEvent();
        const [ , call ] = readReminderItems(event);
        await saveShorthand(event, call, { ...draftOf(call), description: "Call again" },
            "reminder");
        await saveShorthand(event, null, createNewDraft(at("2027-03-16T08:10")), "reminder");

        expect(puts).toEqual([
            [ `notes/${event.noteId}/attribute`, { attributeId: call.id, type: "label",
                name: "reminder", value: CALL.replace("Call the dentist", "Call again"),
                isInheritable: false } ],
            [ `notes/${event.noteId}/attribute`, { attributeId: undefined, type: "label",
                name: "reminder", value: "2027-03-16 09:00", isInheritable: false } ]
        ]);
    });

    it("saves the dates and rule of the longhand, then keeps it with both off", async () => {
        const { puts } = stubRequests();
        const event = buildEvent();
        const [ longhand ] = readReminderItems(event);
        const draft = draftOf(longhand);
        await saveLonghand(event, longhand, {
            ...draft, startTime: "11:00", endTime: "12:00", recurrence: "RRULE:FREQ=WEEKLY",
            start: { ...draft.start, isOn: false }, description: "Bring the slides"
        });

        const setAttribute = `notes/${event.noteId}/set-attribute`;
        const putAttribute = `notes/${event.noteId}/attribute`;
        expect(puts.map(([ url, body ]) => [ url, pick(body, "name", "value") ])).toEqual([
            [ setAttribute, { name: "startTime", value: "11:00" } ],
            [ setAttribute, { name: "endTime", value: "12:00" } ],
            [ setAttribute, { name: "recurrence", value: "RRULE:FREQ=WEEKLY" } ],
            [ putAttribute, { name: "reminder:description", value: "Bring the slides" } ],
            // The calendar's lead time stays, and an `off` of the note's own keeps the start off.
            [ putAttribute, { name: "reminder:notifyBeforeStart", value: "off" } ]
        ]);
    });

    it("deletes the label of a shorthand, and the longhand through the route that removes it",
        async () => {
            const { puts, removes, posts } = stubRequests();
            const event = buildEvent();
            const [ longhand, call ] = readReminderItems(event);
            expect(await deleteReminder(event, call)).toBe(true);
            expect(await deleteReminder(event, longhand)).toBe(true);

            expect(removes).toEqual([ `notes/${event.noteId}/attributes/${call.id}` ]);
            expect(puts).toEqual([]);
            expect(posts).toEqual([ [ "reminders/remove",
                { definition: `reminder:${event.noteId}`, isUnscheduledIncluded: true } ] ]);
        });

    it("tells when the longhand was not deleted, as it changed or the route refused", async () => {
        const { post } = stubRequests();
        const showError = vi.spyOn(toast, "showError").mockImplementation(() => {});
        const event = buildEvent();
        const [ longhand ] = readReminderItems(event);
        post.mockResolvedValueOnce({ isRemoved: false });
        expect(await deleteReminder(event, longhand)).toBe(false);
        expect(showError).toHaveBeenCalledExactlyOnceWith("reminders.delete_changed");

        showError.mockClear();
        post.mockRejectedValueOnce(JSON.stringify({ code: "calendar-labels" }));
        expect(await deleteReminder(event, longhand)).toBe(false);
        expect(showError).toHaveBeenCalledExactlyOnceWith("reminders.delete_failed");
    });
});

describe("the due date of a task", () => {
    const WEEKLY = "RRULE:FREQ=WEEKLY;BYDAY=MO";

    it("is a longhand of its own beside that of the event, and a shorthand of its label", () => {
        const task = buildTask();
        const items = readReminderItems(task);
        const [ longhand, dueLonghand, ...shorthands ] = items;
        const kinds = items.map(({ reminderClass, isLonghand }) => [ reminderClass, isLonghand ]);
        expect(kinds).toEqual([
            [ "reminder", true ], [ "due", true ], [ "due", false ], [ "due", false ],
            [ "reminder", false ]
        ]);
        expect(longhand).toMatchObject({
            id: "longhand", exceptions: [ "2027-03-23" ],
            draft: { startDate: "2027-03-16", startTime: "", recurrence: "RRULE:FREQ=DAILY" }
        });
        // The rule of the task has no exceptions, and its due date no end.
        expect(dueLonghand).toMatchObject({
            id: "longhand:due", exceptions: [],
            edges: { start: { lock: "inherited", blocker: null }, end: { blocker: "no-end" } },
            draft: {
                description: "Bring the card", startDate: "2027-03-17", startTime: "09:00",
                endDate: "", endTime: "", recurrence: WEEKLY,
                start: { isOn: true, leadTime: { days: 1, minutes: 0 } }, end: { isOn: false },
                priority: "high", tracksOngoingProgress: false, asksForReschedule: true
            }
        });
        expect([ getLonghandId(), getLonghandId("reminder"), getLonghandId("due") ])
            .toEqual([ "longhand", "longhand", "longhand:due" ]);

        const [ due, unreadable, reminder ] = shorthands;
        expect(due).toMatchObject({ edges: null, exceptions: [], draft: {
            description: "Pay the invoice", startDate: "2027-03-20", startTime: "",
            start: { isOn: true, leadTime: { days: 2, minutes: 0 } }, end: { isOn: false }
        } });
        expect(reminder.draft?.end.isOn).toBe(true);
        expect(unreadable).toMatchObject({ draft: null, value: "2027-03-20 -> 2027-03-21" });
    });

    it("starts tomorrow without a time, and a switch keeps the start that the user changed", () => {
        const now = at("2027-03-16T14:20");
        const reminder = createNewDraft(now);
        const newStart = getDraftStart(reminder);
        expect(createNewDraft(now, "due")).toMatchObject({
            startDate: "2027-03-17", startTime: "", endDate: "", endTime: "",
            start: { isOn: true, leadTime: { days: 0, minutes: 0 } }, end: { isOn: false }
        });
        expect(createNewDraft(at("2027-03-31T00:00"), "due").startDate).toBe("2027-04-01");

        const due = switchDraftClass({ draft: reminder, newStart }, "due", now);
        expect(due).toEqual({ draft: createNewDraft(now, "due"), newStart: "2027-03-17" });
        expect(switchDraftClass(due, "reminder", now)).toEqual({ draft: reminder, newStart });

        // The parts that a due date lacks go, and the others stay.
        const changed: ReminderFormDraft = {
            ...reminder, description: "Pay the invoice", startDate: "2027-04-02",
            endDate: "2027-04-03", endTime: "10:00", recurrence: WEEKLY, priority: "high",
            start: { isOn: false, leadTime: { days: 1, minutes: 0 } },
            end: { isOn: true, leadTime: { days: 0, minutes: 5 } },
            tracksOngoingProgress: true, asksForReschedule: true
        };
        const switched = switchDraftClass({ draft: changed, newStart }, "due", now);
        expect(switched.draft).toEqual({
            ...changed, endDate: "", endTime: "", end: createNewDraft(now, "due").end,
            tracksOngoingProgress: false
        });
        expect(switchDraftClass(switched, "reminder", now).draft).toEqual(switched.draft);
    });

    it("writes the parts of its class into the value, and counts its start as a date", () => {
        const now = at("2027-03-16T14:20");
        const draft = { ...createNewDraft(now, "due"), description: "Pay the invoice" };
        const kept = { snooze: { days: 1, minutes: 0 }, anchorId: null };
        expect(buildShorthandValue({ ...draft, asksForReschedule: true }, kept, "due"))
            .toBe("2027-03-17 snooze=1d askForReschedule | Pay the invoice");
        // The parts that a due date lacks are left out.
        expect(buildShorthandValue({
            ...draft, endDate: "2027-03-18", end: { isOn: true, leadTime: { days: 0, minutes: 5 } },
            tracksOngoingProgress: true
        }, { snooze: null, anchorId: null }, "due")).toBe("2027-03-17 | Pay the invoice");
        expect(getDraftFault(draft, null, "due")).toBeNull();
        const unsupported = { ...draft, recurrence: "RRULE:FREQ=MONTHLY;BYSETPOS=1" };
        expect(getDraftFault(unsupported, null, "due")).toBe("unsupported-rule");

        // 17 March 2027 is a Wednesday, which the rule of an event skips.
        const dates = { ...draft, recurrence: `${WEEKLY};COUNT=2` };
        expect(readOccurrenceFacts(dates, [], now, "due")?.next).toBe(at("2027-03-17T00:00"));
        expect(readOccurrenceFacts(dates, [], now, "reminder")?.next).toBe(at("2027-03-22T00:00"));
        expect(readLastOccurrenceEnd(dates, [], "due")).toBe(at("2027-03-23T00:00"));
        expect(readLastOccurrenceEnd(dates, [], "reminder")).toBe(at("2027-03-30T00:00"));
    });

    it("has the answers of its own class, and shows a closed task before any answer", () => {
        const answer = { notifyBefore: "start" as const, occurrence: "2027-03-16" };
        const answers = [
            { ...answer, attributeId: null, answer: "dismissed" as const },
            { ...answer, class: "due" as const, attributeId: null, answer: "snoozed" as const,
                until: "2027-03-16 09:10:00.000Z" }
        ];
        const longhand = { id: "longhand" } as ReminderItem;
        const dueLonghand = { id: "longhand:due" } as ReminderItem;
        expect(findItemAnswer(longhand, answers)).toEqual({ kind: "dismissed" });
        expect(findItemAnswer(dueLonghand, answers))
            .toEqual({ kind: "snoozed", untilMs: Date.UTC(2027, 2, 16, 9, 10) });
        expect(findItemAnswer(dueLonghand, [ ...answers, {
            class: "due", attributeId: null, notifyBefore: "start", answer: "suppressed"
        } ])).toEqual({ kind: "suppressed" });
    });

    it("is saved into the labels of its class, which leaves those of the event", async () => {
        const { puts, posts, removes } = stubRequests();
        const task = buildTask();
        const [ , longhand, shorthand ] = readReminderItems(task);
        const draft = draftOf(longhand);
        await saveLonghand(task, longhand, {
            ...draft, startDate: "2027-03-18", startTime: "", recurrence: null,
            description: "Bring both cards", start: { ...draft.start, isOn: false }
        });
        await saveShorthand(task, shorthand, { ...draftOf(shorthand), startTime: "08:00" }, "due");
        await saveShorthand(task, null, createNewDraft(at("2027-03-16T14:20"), "due"), "due");
        expect(puts.map(([ , body ]) => pick(body, "name", "value"))).toEqual([
            { name: "dueDate", value: "2027-03-18" },
            { name: "due:description", value: "Bring both cards" },
            { name: "due:notifyBeforeStart", value: "off" },
            { name: "due", value: "2027-03-20 08:00 notifyBeforeStart=2d | Pay the invoice" },
            { name: "due", value: "2027-03-17" }
        ]);
        expect(removes).toEqual([ "dueTime", "taskRecurrence" ].map((name) =>
            `notes/${task.noteId}/attributes/${task.getOwnedLabel(name)?.attributeId}`));

        expect(await deleteReminder(task, longhand)).toBe(true);
        expect(posts).toEqual([ [ "reminders/remove",
            { definition: `due:${task.noteId}`, isUnscheduledIncluded: true } ] ]);
    });
});

/** An event in a calendar that gives it the longhand, with three shorthands of its own. */
function buildEvent() {
    const calendar = buildNote({
        title: "Calendar",
        "#reminder(inheritable)": "",
        "#reminder:notifyBeforeStart(inheritable)": "15m",
        children: [ {
            title: "Meeting",
            "#startDate": "2027-03-16",
            "#startTime": "9:00",
            "#endTime": "10:00",
            "#reminder:description": "Prepare the slides",
            "#reminder": [ CALL, "2027-03-21 notifyBeforeStart=off | Disabled",
                "tomorrow | Unreadable" ]
        } ]
    });
    return getNote(calendar.getChildNoteIds()[0] ?? "");
}

/**
 * A task of a list that notifies a day before, which is an event of the calendar as well, with a
 * reminder and two due dates of its own.
 */
function buildTask() {
    const list = buildNote({
        title: "Tasks",
        "#due(inheritable)": "",
        "#due:notifyBeforeStart(inheritable)": "1d",
        "#due:askForReschedule(inheritable)": "",
        children: [ {
            title: "Collect the parcel",
            "#dueDate": "2027-03-17",
            "#dueTime": "9:00",
            "#taskRecurrence": "RRULE:FREQ=WEEKLY;BYDAY=MO",
            "#due:description": "Bring the card",
            "#due:priority": "high",
            // A due date has no end, so the second does not read.
            "#due": [ "2027-03-20 notifyBeforeStart=2d | Pay the invoice",
                "2027-03-20 -> 2027-03-21" ],
            "#reminder": [ "", "2027-03-19 10:00 -> 11:00 notifyBeforeEnd=on | Call" ],
            "#startDate": "2027-03-16",
            "#recurrence": "RRULE:FREQ=DAILY",
            "#recurrenceException": "2027-03-23"
        } ]
    });
    return getNote(list.getChildNoteIds()[0] ?? "");
}

function getNote(noteId: string): FNote {
    const note = froca.notes[noteId];
    if (!note) {
        throw new Error(`The note ${noteId} was not built.`);
    }
    return note;
}

function draftOf(item: ReminderItem | undefined): ReminderFormDraft {
    if (!item?.draft) {
        throw new Error("The item has no draft.");
    }
    return item.draft;
}

/** A local time `YYYY-MM-DDTHH:mm`, in minutes. */
function at(text: string) {
    const minutes = parseLocalDateTime(text);
    if (minutes === null) {
        throw new Error(`${text} is no local time.`);
    }
    return minutes;
}

/** Records the requests that the writes send, which answer at once. */
function stubRequests() {
    const puts: [ string, unknown ][] = [];
    const removes: string[] = [];
    const posts: [ string, unknown ][] = [];
    const post = vi.spyOn(server, "postWithSilentErrors").mockImplementation((async (
        url: string, data?: unknown
    ) => {
        posts.push([ url, data ]);
        return { isRemoved: true };
    }) as typeof server.postWithSilentErrors);
    vi.spyOn(server, "put").mockImplementation((async (url: string, data?: unknown) => {
        puts.push([ url, data ]);
        return {};
    }) as typeof server.put);
    vi.spyOn(server, "remove").mockImplementation((async (url: string) => {
        removes.push(url);
        return {};
    }) as typeof server.remove);
    vi.spyOn(ws, "waitForMaxKnownEntityChangeId").mockResolvedValue(undefined);
    return { puts, removes, posts, post };
}

function pick(body: unknown, ...keys: string[]) {
    const record = body as Record<string, unknown>;
    return Object.fromEntries(keys.map((key) => [ key, record[key] ]));
}
