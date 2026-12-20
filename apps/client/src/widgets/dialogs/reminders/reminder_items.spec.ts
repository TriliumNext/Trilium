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
    getMovedEnd,
    isDraftOff,
    LONGHAND_ID,
    moveDraftStart,
    readLastOccurrenceEnd,
    readOccurrenceFacts,
    readReminderItems,
    type ReminderFormDraft,
    type ReminderItem,
    saveLonghand,
    saveShorthand,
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
            LONGHAND_ID, ...event.getOwnedLabels("reminder").map(({ attributeId }) => attributeId)
        ]);

        const [ longhand, call, disabled, unreadable ] = items;
        expect(longhand).toMatchObject({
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
        expect(buildShorthandValue(draftOf(call), call.kept)).toBe(CALL);
        expect(buildShorthandValue(draftOf(disabled), disabled.kept))
            .toBe("2027-03-21 notifyBeforeStart=off | Disabled");
    });

    it("drops an end date equal to the start, and the end time and notice of a whole day", () => {
        const draft = createNewDraft(at("2027-03-16T08:10"));
        expect(buildShorthandValue({
            ...draft, endDate: "2027-03-16", endTime: "10:00", recurrence: "RRULE:FREQ=DAILY",
            end: { isOn: true, leadTime: { days: 0, minutes: 10 } }, description: "  Stand-up  "
        }, { snooze: null, anchorId: null }))
            .toBe("2027-03-16 09:00 -> 10:00 RRULE:FREQ=DAILY notifyBeforeEnd=10m | Stand-up");
        expect(buildShorthandValue({
            ...draft, startTime: "", endTime: "10:00",
            end: { isOn: true, leadTime: { days: 0, minutes: 0 } }
        }, { snooze: null, anchorId: null })).toBe("2027-03-16");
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
        expect(getDraftFault(draft, null)).toBeNull();
        expect(getDraftFault({ ...draft, startDate: "" }, null)).toBe("invalid-date");
        expect(getDraftFault({ ...draft, startDate: "2027-02-30" }, null)).toBe("invalid-date");
        expect(getDraftFault({ ...draft, startTime: "25:00" }, null)).toBe("invalid-time");
        expect(getDraftFault({ ...draft, endDate: "2027-03-15" }, null)).toBe("end-before-start");
        expect(getDraftFault({ ...draft, recurrence: custom }, null)).toBe("unsupported-rule");
        expect(getDraftFault({ ...draft, description: "x".repeat(1000) }, null)).toBe("too-long");

        // The calendar draws any rule of an event, so the longhand takes one.
        const [ longhand ] = readReminderItems(buildEvent());
        expect(getDraftFault({ ...draft, recurrence: custom }, longhand)).toBeNull();
    });
});

describe("readOccurrenceFacts", () => {
    it("expires a reminder once its event is over", () => {
        const draft = createNewDraft(at("2027-03-16T08:10"));
        const facts = (changes: Partial<ReminderFormDraft>, now: string) =>
            readOccurrenceFacts({ ...draft, ...changes }, [], at(now));
        expect(facts({}, "2027-03-16T08:59")).toEqual({ next: null, isExpired: false });
        expect(facts({}, "2027-03-16T09:00")).toEqual({ next: null, isExpired: true });
        expect(facts({ endTime: "10:00" }, "2027-03-16T09:30")?.isExpired).toBe(false);
        expect(facts({ startTime: "" }, "2027-03-16T23:59")?.isExpired).toBe(false);
        expect(facts({ startTime: "" }, "2027-03-17T00:00")?.isExpired).toBe(true);
        expect(facts({ startDate: "2027-02-30" }, "2027-03-16T09:00")).toBeNull();
    });

    it("gives the next start of a series, without skipped dates, until it ends", () => {
        const draft = { ...createNewDraft(at("2027-03-16T08:10")), recurrence: "RRULE:FREQ=DAILY" };
        const now = at("2027-03-17T10:00");
        expect(readOccurrenceFacts(draft, [], now))
            .toEqual({ next: at("2027-03-18T09:00"), isExpired: false });
        expect(readOccurrenceFacts(draft, [ "2027-03-18" ], now)?.next)
            .toBe(at("2027-03-19T09:00"));
        expect(readOccurrenceFacts({ ...draft, recurrence: "RRULE:FREQ=DAILY;COUNT=2" }, [], now))
            .toEqual({ next: null, isExpired: true });
        expect(readOccurrenceFacts({ ...draft, recurrence: "RRULE:FREQ=MONTHLY;BYSETPOS=1" }, [],
            now)).toEqual({ next: null, isExpired: false });
    });

    it("reads the dates and the rule alone, as a reminder of the list gives them", () => {
        const dates = {
            startDate: "2027-03-16", startTime: "09:00", endDate: "", endTime: "",
            recurrence: "RRULE:FREQ=DAILY"
        };
        expect(readOccurrenceFacts(dates, [], at("2027-03-17T10:00")))
            .toEqual({ next: at("2027-03-18T09:00"), isExpired: false });
    });
});

describe("readLastOccurrenceEnd", () => {
    const dates = {
        startDate: "2027-03-16", startTime: "09:00", endDate: "", endTime: "09:30",
        recurrence: null as string | null
    };
    const lastEnd = (recurrence: string | null, exceptions: string[] = []) =>
        readLastOccurrenceEnd({ ...dates, recurrence }, exceptions);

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
            }, [])).toBe(at("2027-03-18T00:00"));
        });

    it("gives Infinity without an end, -Infinity without an occurrence, and null for bad dates",
        () => {
            expect(lastEnd("RRULE:FREQ=DAILY")).toBe(Infinity);
            // A rule that reminders do not support never notifies, so it never expires either.
            expect(lastEnd("RRULE:FREQ=MONTHLY;BYSETPOS=1")).toBe(Infinity);
            expect(lastEnd("RRULE:FREQ=DAILY;UNTIL=20270301")).toBe(-Infinity);
            expect(lastEnd("RRULE:FREQ=DAILY;COUNT=1", [ "2027-03-16" ])).toBe(-Infinity);
            expect(readLastOccurrenceEnd({ ...dates, startDate: "2027-02-30" }, [])).toBeNull();
        });
});

describe("findItemAnswer", () => {
    it("gives an item the earliest end of its snoozes, else its Dismiss", () => {
        const item = { id: "label1" } as ReminderItem;
        const longhand = { id: LONGHAND_ID } as ReminderItem;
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
        await saveShorthand(event, call, { ...draftOf(call), description: "Call again" });
        await saveShorthand(event, null, createNewDraft(at("2027-03-16T08:10")));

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
