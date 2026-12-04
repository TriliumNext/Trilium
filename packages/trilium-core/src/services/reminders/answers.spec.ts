import { REMINDER_PRODUCER_NAME } from "@triliumnext/commons";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import becca from "../../becca/becca.js";
import BNotification from "../../becca/entities/bnotification.js";
import type BNote from "../../becca/entities/bnote.js";
import { getContext } from "../context.js";
import { getNotificationService } from "../notifications/index.js";
import {
    formatUtcDateTime,
    getNotificationId,
    NotificationError,
    parseContent
} from "../notifications/model.js";
import * as store from "../notifications/store.js";
import notes from "../notes.js";
import optionService from "../options.js";
import { getSql } from "../sql/index.js";
import {
    dismissCard,
    getPromptInfo,
    getSnoozeEnd,
    ReminderAnswerError,
    rescheduleReminder,
    snoozeCard
} from "./answers.js";
import { commitReminder } from "./commit.js";
import { readNoteReminders } from "./definitions.js";
import { parseReminderState, readState, writeState } from "./state.js";
import { formatReminderTag, parseReminderTag } from "./tags.js";
import { getReminderZone, ReminderZone } from "./zone.js";

const ZONE = "Europe/Bucharest";
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** 06:00 on 14 December in the zone, when the reminders are written. */
const WRITTEN = Date.UTC(2026, 11, 14, 4, 0, 0);
/** 09:00 on 14 December in the zone. */
const DUE = Date.UTC(2026, 11, 14, 7, 0, 0);
const NOW = DUE + 20 * MINUTE;
const TABLES = [ "notifications", "notification_marks", "notification_private_texts" ];

beforeEach(() => {
    vi.useFakeTimers({ now: WRITTEN, toFake: [ "Date" ] });
    getContext().init(() => getSql().transactional(() => {
        for (const label of becca.findAttributes("label", "reminder")) {
            becca.notes[label.noteId]?.deleteNote();
        }
        for (const table of TABLES) {
            getSql().execute(`DELETE FROM ${table}`);
            getSql().execute("DELETE FROM entity_changes WHERE entityName = ?", [ table ]);
        }
        setOptions({ reminderTimeZone: ZONE, reminderAllDayTime: "09:00",
            reminderDefaultSnooze: "10m", notificationDisabledCategories: "[]",
            formattingLocale: "" });
    }));
    becca.notifications = {};
    becca.notificationMarks = {};
    becca.notificationPrivateTexts = {};
});

afterEach(() => {
    getNotificationService().stop();
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe("Snooze", () => {
    it("writes the state and the demoted card together, until a whole second after now", () => {
        const note = createNote("2026-12-14 09:00");
        const [ card ] = raise(note);
        answer(() => snoozeCard({ ...refOf(card), duration: "1h" }, { nowMs: NOW + 500 }));

        const untilMs = NOW + 60 * MINUTE + 1000;
        expect(readState(note.noteId, keyOf(card))).toMatchObject({ kind: "snoozed",
            occurrence: "2026-12-14T09:00", answeredMs: DUE, untilMs, atMs: NOW + 500 });
        const [ entry ] = cardsOf(note);
        expect(entry).toMatchObject({ raisedAt: formatUtcDateTime(DUE + 1), type: "standard",
            attentionLevel: "low" });
        expect(parseReminderTag(entry.tag ?? "")).toMatchObject({ form: "snoozed", untilMs,
            atMs: NOW + 500 });
        expect(store.hasMark(entry.notificationId, "read")).toBe(true);

        // The state and the demoted card are written together or not at all.
        const other = createNote("2026-12-14 09:00 | Other");
        const [ otherCard ] = raise(other);
        vi.spyOn(getNotificationService(), "create").mockImplementation(() => {
            throw new NotificationError("invalid-input");
        });
        expect(() => answer(() => snoozeCard({ ...refOf(otherCard), duration: "1h" },
            { nowMs: NOW }))).toThrow(NotificationError);
        expect(getSql().getValue(/*sql*/`SELECT COUNT(*) FROM attributes
            WHERE noteId = ? AND name = 'reminder:state' AND isDeleted = 0`, [ other.noteId ]))
            .toBe(0);
        expect(getSql().getColumn("SELECT notificationId FROM notifications WHERE id = ?",
            [ otherCard.id ])).toEqual([ otherCard.notificationId ]);
    });

    it("writes a value that reads back for the longest snooze and for a card a year old", () => {
        const yearOld = createNote("2025-12-12 09:00", NOW - 400 * DAY);
        const [ old ] = raise(yearOld);
        expect(old.raisedAt).toBe(formatUtcDateTime(Date.UTC(2025, 11, 12, 7, 0, 0)));
        answer(() => snoozeCard({ ...refOf(old), duration: "10m" }, { nowMs: NOW }));
        expect(readState(yearOld.noteId, keyOf(old))?.untilMs).toBe(NOW + 10 * MINUTE);

        const note = createNote("2026-12-14 09:00");
        const [ card ] = raise(note);
        answer(() => snoozeCard({ ...refOf(card), duration: "366d" }, { nowMs: NOW }));
        expect(readState(note.noteId, keyOf(card))?.untilMs).toBe(NOW + 366 * DAY);

        // Volgograd set its clock back an hour for good on 27 December 2020.
        const volgograd = new ReminderZone("Europe/Volgograd");
        const atMs = Date.UTC(2020, 5, 1, 8, 0, 0, 250);
        const untilMs = getSnoozeEnd({ days: 366, minutes: 0 }, atMs - DAY, atMs, volgograd);
        expect(untilMs).toBe(Date.UTC(2021, 5, 2, 9, 0, 1));
        expect(parseReminderState(`k3Jd82LmQp0x 2020-06-01 snoozed ${
            new Date(atMs - DAY).toISOString()} ${
            new Date(untilMs).toISOString().replace(".000", "")} ${
            new Date(atMs).toISOString()}`)).not.toBeNull();
    });

    it("counts its days on the clock of the zone, in UTC while the zone is not known", () => {
        const note = createNote("2026-12-14 09:00");
        const [ card ] = raise(note);
        // Bucharest sets its clock forward on 28 March 2027.
        const nowMs = Date.UTC(2027, 2, 27, 10, 0, 0);
        getContext().init(() => setOptions({ reminderTimeZone: "Not/AZone" }));
        answer(() => snoozeCard({ ...refOf(card), duration: "1d" }, { nowMs }));
        expect(readState(note.noteId, keyOf(card))?.untilMs).toBe(nowMs + DAY);

        getContext().init(() => setOptions({ reminderTimeZone: ZONE }));
        const other = createNote("2026-12-14 09:00 | Other");
        const [ otherCard ] = raise(other);
        answer(() => snoozeCard({ ...refOf(otherCard), duration: "1d" }, { nowMs }));
        expect(readState(other.noteId, keyOf(otherCard))?.untilMs).toBe(nowMs + DAY - 60 * MINUTE);
    });

    it("says until when in the formatting locale of the options", () => {
        getContext().init(() => setOptions({ formattingLocale: "de" }));
        const note = createNote("2026-12-14 09:00");
        const [ card ] = raise(note);
        answer(() => snoozeCard({ ...refOf(card), duration: "10m" }, { nowMs: NOW }));
        expect(parseContent(cardsOf(note)[0].content)?.description).toContain("Dez.");
    });

    it("comes back at least a second after a card raised by a clock ahead", () => {
        const zone = getReminderZone(ZONE) ?? new ReminderZone("UTC");
        expect(getSnoozeEnd({ days: 0, minutes: 1 }, NOW + 5 * MINUTE, NOW, zone))
            .toBe(NOW + 5 * MINUTE + 1000);
        expect(getSnoozeEnd({ days: 1, minutes: 30 }, DUE, NOW + 250, zone))
            .toBe(NOW + DAY + 30 * MINUTE + 1000);
    });

    it("refuses a duration that the grammar refuses and a body of another form", () => {
        const note = createNote("2026-12-14 09:00");
        const [ card ] = raise(note);
        const ref = refOf(card);
        for (const body of [ { ...ref, duration: "0m" }, { ...ref, duration: "1.5h" }, ref,
            { ...ref, duration: 5 }, null,
            { ...ref, id: "trilium:reminders:short", duration: "5m" },
            { ...ref, raisedAt: "yesterday", duration: "5m" } ]) {
            expect(codeOf(() => snoozeCard(body, { nowMs: NOW })), JSON.stringify(body))
                .toBe("invalid-input");
        }
        // A value that would not read back is a fault of the code, and writes nothing.
        vi.spyOn(ReminderZone.prototype, "toInstant").mockReturnValue(NOW + 400 * DAY);
        expect(codeOf(() => snoozeCard({ ...ref, duration: "1d" }, { nowMs: NOW })))
            .toBe("invalid-input");
        expect(cardsOf(note)).toEqual([ card ]);
    });

    it("writes nothing for a second press, an older card or one that another device answered",
        () => {
            const note = createNote("2026-12-14 09:00 RRULE:FREQ=DAILY");
            const [ first ] = raise(note);
            answer(() => snoozeCard({ ...refOf(first), duration: "10m" }, { nowMs: NOW }));
            const written = readState(note.noteId, keyOf(first));
            const [ entry ] = cardsOf(note);
            answer(() => snoozeCard({ ...refOf(first), duration: "1h" }, { nowMs: NOW + 1000 }));
            answer(() => dismissCard(refOf(first), { nowMs: NOW + 1000 }));
            answer(() => dismissCard(refOf(entry), { nowMs: NOW + 1000 }));
            expect(readState(note.noteId, keyOf(first))).toEqual(written);
            expect(cardsOf(note)).toEqual([ entry ]);

            // A generation of another producer under a reminder's ID is no card.
            const other = createNote("off");
            const foreign = raiseForeignCard(other, DUE, { producer: "trilium:other" });
            answer(() => dismissCard(refOf(foreign), { nowMs: NOW }));
            expect(becca.notifications[foreign.notificationId]?.tag).toBe(foreign.tag);
            expect(readState(other.noteId, "zzzzzzzzzzzz")).toBeNull();

            const [ next ] = raise(note, DUE + DAY + MINUTE).slice(-1);
            expect(parseReminderTag(next.tag ?? "")?.occurrence).toBe("2026-12-15T09:00");
            answer(() => dismissCard(refOf(first), { nowMs: DUE + DAY + MINUTE }));
            expect(cardsOf(note).at(-1)).toEqual(next);
            expect(answer(() => dismissCard({ id: `${REMINDER_PRODUCER_NAME}:unknownReminder00001`,
                raisedAt: next.raisedAt }, { nowMs: NOW }))).toEqual({});
        });

    it("answers the newest of two stored generations of an ID, which sync can leave", () => {
        const note = createNote("2026-12-14 09:00 RRULE:FREQ=DAILY");
        const [ definition ] = definitionsOf(note);
        // The newer generation is stored first.
        const newer = saveCard(note, definition, DUE + DAY, "2026-12-15T09:00");
        const older = saveCard(note, definition, DUE, "2026-12-14T09:00");
        answer(() => dismissCard(refOf(older), { nowMs: DUE + DAY + MINUTE }));
        expect(readState(note.noteId, definition.key)).toBeNull();
        answer(() => dismissCard(refOf(newer), { nowMs: DUE + DAY + MINUTE }));
        expect(readState(note.noteId, definition.key)).toMatchObject({
            occurrence: "2026-12-15T09:00", answeredMs: DUE + DAY });
    });

    it("stops the card with the category off, at the store's limit and over the budget", () => {
        const offNote = createNote("2026-12-14 09:00 | Off");
        const [ offCard ] = raise(offNote);
        getContext().init(() => setOptions({ notificationDisabledCategories: "[\"reminder\"]" }));
        answer(() => snoozeCard({ ...refOf(offCard), duration: "10m" }, { nowMs: NOW }));
        expect(cardsOf(offNote)).toEqual([]);
        expect(readState(offNote.noteId, keyOf(offCard))?.kind).toBe("snoozed");
        getContext().init(() => setOptions({ notificationDisabledCategories: "[]" }));

        const budgetNote = createNote("2026-12-14 09:00 | Budget");
        const [ budgetCard ] = raise(budgetNote);
        vi.spyOn(getNotificationService(), "create")
            .mockReturnValueOnce({ outcome: "overBudget", notification: null });
        answer(() => dismissCard(refOf(budgetCard), { nowMs: NOW }));
        expect(cardsOf(budgetNote)).toEqual([]);
        expect(readState(budgetNote.noteId, keyOf(budgetCard))?.kind).toBe("dismissed");
        vi.restoreAllMocks();

        const fullNote = createNote("2026-12-14 09:00 | Full");
        const [ fullCard ] = raise(fullNote);
        fillStore(1000 - store.getStoredNotifications().length);
        answer(() => dismissCard(refOf(fullCard), { nowMs: NOW }));
        expect(cardsOf(fullNote).map(({ tag }) => parseReminderTag(tag ?? "")?.form))
            .toEqual([ "dismissed" ]);
        expect(store.getStoredNotifications()).toHaveLength(1000);
    });

    it("works on a card whose reminder this instance does not have", () => {
        const note = createNote("off");
        const card = raiseForeignCard(note, DUE);
        answer(() => snoozeCard({ ...refOf(card), duration: "10m" }, { nowMs: NOW }));
        expect(readState(note.noteId, "zzzzzzzzzzzz")?.kind).toBe("snoozed");
        expect(parseReminderTag(cardsOf(note)[0].tag ?? "")?.form).toBe("snoozed");
        expect(getPromptInfo(card.id)).toEqual({ snooze: "10m", asksForReschedule: false,
            isEntryDate: false });
    });
});

describe("Dismiss", () => {
    it("writes the state and demotes the card, and offers a reschedule where it is asked for",
        () => {
            const note = createNote("2026-12-14 09:00 askForReschedule | Call");
            const [ card ] = raise(note);
            const [ definition ] = definitionsOf(note);
            expect(answer(() => dismissCard(refOf(card), { nowMs: NOW }))).toEqual({
                reschedule: {
                    reference: { ...refOf(card), revision: definition.revision },
                    start: "2026-12-14 09:00",
                    isEntryDate: false
                }
            });
            expect(readState(note.noteId, keyOf(card))).toMatchObject({ kind: "dismissed",
                answeredMs: DUE, untilMs: null, atMs: NOW });
            expect(parseContent(cardsOf(note)[0].content)?.description).toBe("Dismissed");

            for (const reminder of [ "2026-12-14 09:00 askForReschedule RRULE:FREQ=DAILY",
                "2026-12-14 09:00" ]) {
                const plain = createNote(reminder);
                expect(answer(() => dismissCard(refOf(raise(plain)[0]), { nowMs: NOW })))
                    .toEqual({});
            }
        });

    it("offers nothing and writes nothing when a later answer is stored", () => {
        const note = createNote("2026-12-14 09:00 askForReschedule");
        const [ card ] = raise(note);
        const later = { key: keyOf(card), occurrence: "2026-12-14T09:00", kind: "snoozed" as const,
            answeredMs: DUE, untilMs: NOW + 60 * MINUTE, atMs: NOW + MINUTE };
        getContext().init(() => writeState(note.noteId, later));
        expect(answer(() => dismissCard(refOf(card), { nowMs: NOW }))).toEqual({});
        expect(readState(note.noteId, keyOf(card))).toMatchObject({ kind: "snoozed" });
        expect(cardsOf(note)).toEqual([ card ]);
    });
});

describe("the reschedule", () => {
    it("rewrites the dates of a shorthand, moves its end and keeps the rest", () => {
        const note = createNote(
            "2026-12-14 09:00 -> 10:30 askForReschedule snooze=5m  mystery | Call");
        const [ card ] = raise(note);
        const offer = answer(() => dismissCard(refOf(card), { nowMs: NOW })).reschedule;
        answer(() => rescheduleReminder({ reference: offer?.reference, start: "2026-12-20 14:00" },
            { nowMs: NOW + MINUTE }));

        expect(note.getOwnedLabelValue("reminder"))
            .toBe("2026-12-20 14:00 -> 15:30 askForReschedule snooze=5m  mystery | Call");
        expect(readState(note.noteId, keyOf(card))).toBeNull();
        expect(definitionsOf(note)[0].start).toBe("2026-12-20T14:00");
    });

    it("moves a calendar entry under its renamed labels, with an empty time over an inherited one",
        () => {
            const { entry, template } = createEntryFromTemplate();
            getContext().init(() => entry.setLabel("endTime", "10:00"));
            const cards = raise(entry);
            expect(cards).toHaveLength(2);
            let reference: unknown = null;
            for (const card of cards) {
                const offer = answer(() => dismissCard(refOf(card), { nowMs: NOW })).reschedule;
                expect(offer).toMatchObject({ start: "2026-12-14 08:30", isEntryDate: true });
                reference = offer?.reference;
            }
            answer(() => rescheduleReminder({ reference, start: "2026-12-20" },
                { nowMs: NOW + MINUTE }));

            expect(labelsOf(entry)).toEqual({ "calendar:startDate": "due", due: "2026-12-20",
                startTime: "", reminder: "", "reminder:askForReschedule": "",
                "reminder:notifyInAdvance": [ "0m", "1h" ] });
            expect(template.getOwnedLabelValue("startTime")).toBe("08:30");
            for (const card of cards) {
                expect(readState(entry.noteId, keyOf(card))).toBeNull();
            }
            expect(definitionsOf(entry).map(({ start }) => start))
                .toEqual([ "2026-12-20", "2026-12-20" ]);
        });

    it("refuses a start that passed, and a reminder that changed since, as stale", () => {
        const note = createNote("2026-12-14 09:00 askForReschedule | Call");
        const [ card ] = raise(note);
        const offer = answer(() => dismissCard(refOf(card), { nowMs: NOW })).reschedule;
        const reference = offer?.reference;
        for (const start of [ "2026-12-14 09:00", "2026-12-14", "2026-12-14 09:20" ]) {
            expect(codeOf(() => rescheduleReminder({ reference, start }, { nowMs: NOW })))
                .toBe("date-passed");
        }
        for (const body of [ { reference, start: "tomorrow" }, { reference, start: 5 }, null,
            { reference: null, start: "2027-01-01" },
            { reference: { ...reference, revision: 5 }, start: "2027-01-01" } ]) {
            expect(codeOf(() => rescheduleReminder(body, { nowMs: NOW }))).toBe("invalid-input");
        }
        expect(codeOf(() => rescheduleReminder({ start: "2027-01-01",
            reference: { ...reference, id: `${REMINDER_PRODUCER_NAME}:unknownReminder00001` } },
        { nowMs: NOW }))).toBe("stale");

        // Another device snoozes the same card, then dismisses a card that came back.
        const snooze = { key: keyOf(card), occurrence: "2026-12-14T09:00", kind: "snoozed" as const,
            answeredMs: DUE, untilMs: NOW + 60 * MINUTE, atMs: NOW + MINUTE };
        getContext().init(() => writeState(note.noteId, snooze));
        expect(codeOf(() => rescheduleReminder({ reference, start: "2027-01-01" },
            { nowMs: NOW }))).toBe("stale");
        getContext().init(() => writeState(note.noteId, { ...snooze, kind: "dismissed",
            answeredMs: DUE + 2, untilMs: null, atMs: NOW + 2 * MINUTE }));
        expect(codeOf(() => rescheduleReminder({ reference, start: "2027-01-01" },
            { nowMs: NOW }))).toBe("stale");

        // A card whose reminder this instance does not have.
        const foreign = raiseForeignCard(createNote("off"), DUE);
        expect(codeOf(() => rescheduleReminder({ start: "2027-01-01",
            reference: { ...refOf(foreign), revision: "any" } }, { nowMs: NOW }))).toBe("stale");

        // Another device edits the reminder while the prompt is open.
        const edited = createNote("2026-12-14 09:00 askForReschedule | Call");
        const [ editedCard ] = raise(edited);
        const editedOffer = answer(() => dismissCard(refOf(editedCard), { nowMs: NOW }))
            .reschedule;
        getContext().init(() => {
            const label = edited.getOwnedLabel("reminder");
            if (label) {
                label.value = "2026-12-14 09:00 askForReschedule | Call the clinic";
                label.save();
            }
        });
        expect(codeOf(() => rescheduleReminder({ reference: editedOffer?.reference,
            start: "2027-01-01" }, { nowMs: NOW }))).toBe("stale");
        expect(edited.getOwnedLabelValue("reminder")).toContain("2026-12-14 09:00");
    });

    it("reschedules a card that came back after a withdrawal", () => {
        const note = createNote("2026-12-14 09:00 askForReschedule");
        const [ definition ] = definitionsOf(note);
        const card = raiseForeignCard(note, DUE + 2, {
            id: definition.notificationId, key: definition.key,
            tag: { form: "back", atMs: null, lineMs: DUE }
        });
        const offer = answer(() => dismissCard(refOf(card), { nowMs: NOW })).reschedule;
        expect(offer?.reference.raisedAt).toBe(formatUtcDateTime(DUE + 2));
        answer(() => rescheduleReminder({ reference: offer?.reference, start: "2026-12-21 9:00" },
            { nowMs: NOW }));
        expect(note.getOwnedLabelValue("reminder")).toBe("2026-12-21 09:00 askForReschedule");
    });
});

describe("the prompts", () => {
    it("offer the delay of the reminder or of the option, and say what the date belongs to", () => {
        const own = createNote("2026-12-14 09:00 snooze=5m askForReschedule");
        expect(getPromptInfo(raise(own)[0].id)).toEqual({ snooze: "5m",
            asksForReschedule: true, isEntryDate: false });

        const { entry } = createEntryFromTemplate();
        expect(getPromptInfo(raise(entry)[0].id)).toEqual({ snooze: "10m",
            asksForReschedule: true, isEntryDate: true });

        getContext().init(() => setOptions({ reminderDefaultSnooze: "1h 30m" }));
        const repeating = createNote("2026-12-14 09:00 askForReschedule RRULE:FREQ=DAILY");
        const repeatingId = raise(repeating)[0].id;
        expect(getPromptInfo(repeatingId)).toEqual({ snooze: "90m", asksForReschedule: false,
            isEntryDate: false });
        getContext().init(() => setOptions({ reminderDefaultSnooze: "soon" }));
        expect(getPromptInfo(repeatingId).snooze).toBe("10m");

        expect(getPromptInfo(`${REMINDER_PRODUCER_NAME}:unknownReminder00001`).snooze).toBe("10m");
        vi.spyOn(optionService, "getOptionOrNull").mockReturnValue(null);
        expect(getPromptInfo(repeatingId).snooze).toBe("10m");
        expect(codeOf(() => getPromptInfo("trilium:reminders:x"))).toBe("invalid-input");
        expect(codeOf(() => getPromptInfo(5))).toBe("invalid-input");
    });
});

/** A note with a `#reminder` written at `writtenAtMs`. The clock goes back after. */
function createNote(reminder: string, writtenAtMs = WRITTEN): BNote {
    const nowMs = Date.now();
    vi.setSystemTime(writtenAtMs);
    const note = getContext().init(() => {
        const { note: created } = notes.createNewNote({
            parentNoteId: "root", title: "Answers", content: "", type: "text"
        });
        created.setLabel("reminder", reminder);
        return created;
    });
    vi.setSystemTime(nowMs);
    return note;
}

/**
 * A calendar entry dated by a renamed label, which takes its start time from a template, with two
 * longhand reminders that ask for a new date.
 */
function createEntryFromTemplate() {
    vi.setSystemTime(WRITTEN);
    const created = getContext().init(() => {
        const { note: template } = notes.createNewNote({
            parentNoteId: "root", title: "Template", content: "", type: "text"
        });
        template.setLabel("startTime", "08:30");
        const { note: entry } = notes.createNewNote({
            parentNoteId: "root", title: "Entry", content: "", type: "text"
        });
        entry.setRelation("template", template.noteId);
        entry.setLabel("calendar:startDate", "due");
        entry.setLabel("due", "2026-12-14");
        entry.addLabel("reminder", "");
        entry.addLabel("reminder:askForReschedule", "");
        entry.addLabel("reminder:notifyInAdvance", "0m");
        entry.addLabel("reminder:notifyInAdvance", "1h");
        return { entry, template };
    });
    vi.setSystemTime(NOW);
    return created;
}

/** Raises the current occurrence of each reminder of a note, as the commit does. */
function raise(note: BNote, nowMs = NOW) {
    vi.setSystemTime(nowMs);
    for (const definition of definitionsOf(note)) {
        getContext().init(() => commitReminder({
            noteId: note.noteId, id: definition.notificationId, key: definition.key, definition,
            wasFound: true, removedBy: null
        }, {
            nowMs,
            notifications: getNotificationService(),
            settings: { zone: getReminderZone(ZONE), allDayTime: 540,
                text: { locale: "en", zone: ZONE } },
            capacity: { isCategoryOff: false, hasFreeSlot: true, isStoreFull: false,
                isParkedAtStore: false, paceLeft: 20 },
            isNoteWaiting: false,
            isFirstSyncPending: false,
            heldSinceMs: null,
            canEndUnresolved: false,
            erasedUpToMs: null
        }));
    }
    return cardsOf(note);
}

/** A live card of a key that the note does not define, as another device raised it. */
function raiseForeignCard(
    note: BNote, raisedAtMs: number,
    { id = `${REMINDER_PRODUCER_NAME}:foreignCard000000001`, key = "zzzzzzzzzzzz",
        tag = { form: "due" }, producer = REMINDER_PRODUCER_NAME }: { id?: string; key?: string;
        tag?: { form: "due" } | { form: "back"; atMs: null; lineMs: number };
        producer?: string } = {}
) {
    vi.setSystemTime(NOW);
    getContext().init(() => getNotificationService().create({
        id, raisedAt: formatUtcDateTime(raisedAtMs), noteId: note.noteId,
        tag: formatReminderTag({ ...tag, key, occurrence: "2026-12-14T09:00" }),
        category: "reminder", type: "persistent", attentionLevel: "high"
    }, { kind: "built-in", name: producer }));
    return becca.notifications[getNotificationId(id, raisedAtMs)];
}

/** A live card of a reminder saved as a row, as sync stores one. */
function saveCard(
    note: BNote, definition: ReturnType<typeof definitionsOf>[number], raisedAtMs: number,
    occurrence: string
) {
    const raisedAt = formatUtcDateTime(raisedAtMs);
    const notificationId = getNotificationId(definition.notificationId, raisedAtMs);
    getContext().init(() => new BNotification({
        notificationId, id: definition.notificationId, raisedAt,
        tag: formatReminderTag({ form: "due", key: definition.key, occurrence }),
        noteId: note.noteId, category: "reminder", type: "persistent", attentionLevel: "high",
        isSensitive: false, producer: REMINDER_PRODUCER_NAME,
        content: JSON.stringify({ v: 1, description: "Card" }), utcDateCreated: raisedAt,
        utcDateModified: raisedAt
    }).save());
    return becca.notifications[notificationId];
}

function definitionsOf(note: BNote) {
    return readNoteReminders(note.noteId, { zone: ZONE, allDayTime: "09:00" }).reminders;
}

/** The generations of the producer about a note, oldest first. */
function cardsOf(note: BNote) {
    return Object.values(becca.notifications)
        .filter(({ noteId, producer }) => noteId === note.noteId
            && producer === REMINDER_PRODUCER_NAME)
        .sort((a, b) => a.notificationId.localeCompare(b.notificationId));
}

/** The labels that a note owns, the values of a repeated name as a list. */
function labelsOf(note: BNote) {
    const labels: Record<string, string | string[]> = {};
    for (const { type, name, value } of note.getOwnedAttributes()) {
        if (type !== "label") {
            continue;
        }
        const known = labels[name];
        labels[name] = known === undefined ? value : [ known, value ].flat();
    }
    return labels;
}

function refOf(card: BNotification) {
    return { id: card.id, raisedAt: card.raisedAt };
}

function keyOf(card: BNotification) {
    return parseReminderTag(card.tag ?? "")?.key ?? "";
}

/** Runs an answer as a route does: in a context and a transaction. */
function answer<T>(run: () => T): T {
    return getContext().init(() => getSql().transactional(run));
}

/** The code of a refusal, or `null` when the answer is not refused. */
function codeOf(run: () => unknown) {
    try {
        answer(run);
        return null;
    } catch (e) {
        if (e instanceof ReminderAnswerError) {
            return e.code;
        }
        throw e;
    }
}

function setOptions(values: Record<string, string>) {
    for (const [ name, value ] of Object.entries(values)) {
        optionService.setOption(name as "reminderTimeZone", value);
    }
}

/** Persistent notifications of a script, which the history never trims. */
function fillStore(count: number) {
    getContext().init(() => getSql().transactional(() => {
        for (let index = 0; index < count; index++) {
            const timeMs = NOW - 60 * MINUTE - index;
            const raisedAt = formatUtcDateTime(timeMs);
            new BNotification({
                notificationId: getNotificationId(`filler${index}`, timeMs), id: `filler${index}`,
                raisedAt, tag: null, noteId: null, category: "general", type: "persistent",
                attentionLevel: "low", isSensitive: false, producer: "script:filler",
                content: JSON.stringify({ v: 1, title: "Filler" }), utcDateCreated: raisedAt,
                utcDateModified: raisedAt
            }).save();
        }
    }));
}
