import {
    compareText, type CoreChannelActor, DUE_REMINDER_HANDLER, REMINDER_HANDLER,
    REMINDER_PRODUCER_NAME
} from "@triliumnext/commons";
import { formatReminderDuration } from "@triliumnext/commons/src/lib/reminders/durations.js";
import {
    formatReminderTag,
    parseReminderTag
} from "@triliumnext/commons/src/lib/reminders/tags.js";
import { getReminderZone, ReminderZone } from "@triliumnext/commons/src/lib/reminders/zone.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import becca from "../../becca/becca.js";
import BNotification from "../../becca/entities/bnotification.js";
import type BNote from "../../becca/entities/bnote.js";
import {
    clearTables,
    deleteReminderNotes,
    fillNotificationStore
} from "../../test/notification_fixtures.js";
import {
    createReminderNote,
    getReminderGenerations,
    raiseReminderCards,
    readReminderDefinitions
} from "../../test/reminder_cards.js";
import { getContext } from "../context.js";
import type { BackendNotificationPort } from "../notifications/core_channels.js";
import { getNotificationService, registerCoreChannel } from "../notifications/index.js";
import {
    formatUtcDateTime,
    getNotificationId,
    getTimeOfNotificationId,
    NotificationError,
    parseContent
} from "../notifications/model.js";
import * as store from "../notifications/store.js";
import notes from "../notes.js";
import optionService from "../options.js";
import { getSql } from "../sql/index.js";
import {
    type AnswerContext,
    applyPlannedWrites,
    clearProgramAnswers,
    dismissCard,
    getSnoozeEnd,
    listPendingSnoozes,
    readCard,
    readCardPrompt,
    readNoteAnswers,
    readRaiseOutlook,
    readReminderStatuses,
    ReminderAnswerError,
    snoozeCard,
    toCardRef
} from "./answers.js";
import { createReminderEntry } from "./api.js";
import { getAnswer } from "./commit.js";
import {
    readNoteReminders,
    type ReminderDefinition,
    type ReminderRow
} from "./definitions.js";
import { setReminderService } from "./index.js";
import { readMarks, writeMark } from "./marks.js";
import { REMINDER_PRODUCER } from "./payload.js";
import type ReminderService from "./service.js";
import { parseReminderState, readState, type ReminderState, writeState } from "./state.js";

const ZONE = "Europe/Bucharest";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** 06:00 on 14 December in the zone, when the reminders are written. */
const WRITTEN = Date.UTC(2026, 11, 14, 4, 0, 0);
/** 09:00 on 14 December in the zone. */
const DUE = Date.UTC(2026, 11, 14, 7, 0, 0);
const NOW = DUE + 20 * MINUTE;
const TABLES = [ "notifications", "notification_marks", "notification_private_texts" ];
const UNKNOWN_ID = `${REMINDER_PRODUCER_NAME}:unknownReminder00001`;

/** The core channels that a test connected, removed after it. */
const removers: (() => void)[] = [];

/** The form of a tag, without the key and the occurrence. */
type TagForm =
    | { form: "due" }
    | { form: "return"; atMs: number }
    | { form: "back"; atMs: number | null; lineMs: number }
    | { form: "dismissed"; atMs: number }
    | { form: "snoozed"; untilMs: number; atMs: number }
    | { form: "withdrawn"; atMs: number | null; lineMs: number; mark: null };

beforeEach(() => {
    vi.useFakeTimers({ now: WRITTEN, toFake: [ "Date" ] });
    getContext().init(() => getSql().transactional(() => {
        deleteReminderNotes();
        clearTables(TABLES);
        setOptions({ reminderTimeZone: ZONE, reminderAllDayTime: "09:00",
            notificationDisabledCategories: "[]", formattingLocale: "" });
    }));
    becca.notifications = {};
    becca.notificationMarks = {};
    becca.notificationPrivateTexts = {};
    clearProgramAnswers();
});

afterEach(() => {
    for (const remove of removers.splice(0)) {
        remove();
    }
    getNotificationService().stop();
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe("Snooze", () => {
    it("writes the state and the demoted card together, until a whole second after now", () => {
        const note = createNote("2026-12-14 09:00");
        const [ card ] = raise(note);
        const untilMs = NOW + 60 * MINUTE + 1000;
        expect(answer(() => snoozeCard(refOf(card), { duration: "1h" }, user(NOW + 500))))
            .toEqual({ outcome: "answered", result: { answer: "snoozed",
                occurrence: "2026-12-14T09:00", until: formatUtcDateTime(untilMs) } });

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
        expect(() => answer(() => snoozeCard(refOf(otherCard), { duration: "1h" }, user(NOW))))
            .toThrow(NotificationError);
        expect(countStates(other.noteId)).toBe(0);
        expect(getSql().getColumn("SELECT notificationId FROM notifications WHERE id = ?",
            [ otherCard.id ])).toEqual([ otherCard.notificationId ]);
    });

    it("writes a value that reads back for the longest snooze and for a card a year old", () => {
        const yearOld = createNote("2025-12-12 09:00", NOW - 400 * DAY);
        const [ old ] = raise(yearOld);
        expect(old.raisedAt).toBe(formatUtcDateTime(Date.UTC(2025, 11, 12, 7, 0, 0)));
        answer(() => snoozeCard(refOf(old), { duration: "10m" }, user(NOW)));
        expect(readState(yearOld.noteId, keyOf(old))?.untilMs).toBe(NOW + 10 * MINUTE);

        const note = createNote("2026-12-14 09:00");
        const [ card ] = raise(note);
        answer(() => snoozeCard(refOf(card), { duration: "366d" }, user(NOW)));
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
        answer(() => snoozeCard(refOf(card), { duration: "1d" }, user(nowMs)));
        expect(readState(note.noteId, keyOf(card))?.untilMs).toBe(nowMs + DAY);

        getContext().init(() => setOptions({ reminderTimeZone: ZONE }));
        const other = createNote("2026-12-14 09:00 | Other");
        const [ otherCard ] = raise(other);
        answer(() => snoozeCard(refOf(otherCard), { duration: "1d" }, user(nowMs)));
        expect(readState(other.noteId, keyOf(otherCard))?.untilMs).toBe(nowMs + DAY - 60 * MINUTE);
    });

    it("says until when in the formatting locale of the options", () => {
        getContext().init(() => setOptions({ formattingLocale: "de" }));
        const note = createNote("2026-12-14 09:00");
        const [ card ] = raise(note);
        answer(() => snoozeCard(refOf(card), { duration: "10m" }, user(NOW)));
        expect(parseContent(cardsOf(note)[0].content)?.description).toContain("Dez.");
    });

    it("comes back at least a second after a card raised by a clock ahead", () => {
        const zone = getReminderZone(ZONE) ?? new ReminderZone("UTC");
        expect(getSnoozeEnd({ days: 0, minutes: 1 }, NOW + 5 * MINUTE, NOW, zone))
            .toBe(NOW + 5 * MINUTE + 1000);
        expect(getSnoozeEnd({ days: 1, minutes: 30 }, DUE, NOW + 250, zone))
            .toBe(NOW + DAY + 30 * MINUTE + 1000);
    });

    it("refuses a duration that the grammar refuses and a time of another form", () => {
        const note = createNote("2026-12-14 09:00");
        const [ card ] = raise(note);
        const ref = refOf(card);
        for (const duration of [ "0m", "1.5h", "", "367d" ]) {
            expect(codeOf(() => snoozeCard(ref, { duration }, user(NOW))), duration)
                .toBe("invalid-input");
        }
        expect(codeOf(() => toCardRef(card.id, "yesterday"))).toBe("invalid-input");
        // A value that would not read back is a fault of the code, and writes nothing.
        vi.spyOn(ReminderZone.prototype, "toInstant").mockReturnValue(NOW + 400 * DAY);
        expect(codeOf(() => snoozeCard(ref, { duration: "1d" }, user(NOW))))
            .toBe("invalid-input");
        expect(cardsOf(note)).toEqual([ card ]);
    });

    it("lasts the reminder's own snooze without a duration, else 10m", () => {
        const until = (outcome: { outcome: string; result?: { until?: string } }) =>
            outcome.result?.until;
        const own = createNote("2026-12-14 09:00 snooze=5m | Own");
        const [ ownCard ] = raise(own);
        expect(until(answer(() => snoozeCard(refOf(ownCard), {}, program(NOW)))))
            .toBe(formatUtcDateTime(NOW + 5 * MINUTE));

        const fallback = createNote("2026-12-14 09:00 | Fallback");
        const [ fallbackCard ] = raise(fallback);
        expect(until(answer(() => snoozeCard(refOf(fallbackCard), {}, user(NOW)))))
            .toBe(formatUtcDateTime(NOW + 10 * MINUTE));
        // Also where this instance lacks the reminder.
        const foreign = raiseForeignCard(createNote("off"), DUE);
        expect(until(answer(() => snoozeCard(refOf(foreign), {}, program(NOW)))))
            .toBe(formatUtcDateTime(NOW + 10 * MINUTE));
    });

    it("writes nothing for a second press, an older card or one that another device answered",
        () => {
            const note = createNote("2026-12-14 09:00 RRULE:FREQ=DAILY");
            const [ first ] = raise(note);
            answer(() => snoozeCard(refOf(first), { duration: "10m" }, user(NOW)));
            const written = readState(note.noteId, keyOf(first));
            const [ entry ] = cardsOf(note);
            expect(answer(() => snoozeCard(refOf(first), { duration: "1h" }, user(NOW + 1000))))
                .toEqual({ outcome: "not-waiting" });
            expect(answer(() => dismissCard(refOf(first), {}, user(NOW + 1000))))
                .toEqual({ outcome: "not-waiting" });
            expect(answer(() => dismissCard(refOf(entry), {}, user(NOW + 1000))))
                .toEqual({ outcome: "not-waiting" });
            expect(readState(note.noteId, keyOf(first))).toEqual(written);
            expect(cardsOf(note)).toEqual([ entry ]);

            // A generation of another producer under a reminder's ID is no card.
            const other = createNote("off");
            const foreign = raiseForeignCard(other, DUE, { producer: "trilium:other" });
            expect(answer(() => dismissCard(refOf(foreign), {}, user(NOW))))
                .toEqual({ outcome: "not-found" });
            expect(becca.notifications[foreign.notificationId]?.tag).toBe(foreign.tag);
            expect(readState(other.noteId, "zzzzzzzzzzzz")).toBeNull();

            const [ next ] = raise(note, DUE + DAY + MINUTE).slice(-1);
            expect(parseReminderTag(next.tag ?? "")?.occurrence).toBe("2026-12-15T09:00");
            answer(() => dismissCard(refOf(first), {}, user(DUE + DAY + MINUTE)));
            expect(cardsOf(note).at(-1)).toEqual(next);
            expect(answer(() => dismissCard({ id: UNKNOWN_ID, raisedAtMs: DUE }, {}, user(NOW))))
                .toEqual({ outcome: "not-found" });
        });

    it("answers the newest of two stored generations of an ID, which sync can leave", () => {
        const note = createNote("2026-12-14 09:00 RRULE:FREQ=DAILY");
        const [ definition ] = definitionsOf(note);
        // The newer generation is stored first.
        const newer = saveCard(note, definition, DUE + DAY, "2026-12-15T09:00");
        const older = saveCard(note, definition, DUE, "2026-12-14T09:00");
        answer(() => dismissCard(refOf(older), {}, user(DUE + DAY + MINUTE)));
        expect(readState(note.noteId, definition.key)).toBeNull();
        answer(() => dismissCard(refOf(newer), {}, user(DUE + DAY + MINUTE)));
        expect(readState(note.noteId, definition.key)).toMatchObject({
            occurrence: "2026-12-15T09:00", answeredMs: DUE + DAY });
    });

    it("stops the card with the category off, at the store's limit and over the budget", () => {
        const offNote = createNote("2026-12-14 09:00 | Off");
        const [ offCard ] = raise(offNote);
        getContext().init(() => setOptions({ notificationDisabledCategories: "[\"reminder\"]" }));
        answer(() => snoozeCard(refOf(offCard), { duration: "10m" }, user(NOW)));
        expect(cardsOf(offNote)).toEqual([]);
        expect(readState(offNote.noteId, keyOf(offCard))?.kind).toBe("snoozed");
        getContext().init(() => setOptions({ notificationDisabledCategories: "[]" }));

        const budgetNote = createNote("2026-12-14 09:00 | Budget");
        const [ budgetCard ] = raise(budgetNote);
        vi.spyOn(getNotificationService(), "create")
            .mockReturnValueOnce({ outcome: "overBudget", notification: null });
        answer(() => dismissCard(refOf(budgetCard), {}, user(NOW)));
        expect(cardsOf(budgetNote)).toEqual([]);
        expect(readState(budgetNote.noteId, keyOf(budgetCard))?.kind).toBe("dismissed");
        vi.restoreAllMocks();

        const fullNote = createNote("2026-12-14 09:00 | Full");
        const [ fullCard ] = raise(fullNote);
        fillNotificationStore(1000 - store.getStoredNotifications().length, NOW);
        answer(() => dismissCard(refOf(fullCard), {}, user(NOW)));
        expect(cardsOf(fullNote).map(({ tag }) => parseReminderTag(tag ?? "")?.form))
            .toEqual([ "dismissed" ]);
        expect(store.getStoredNotifications()).toHaveLength(1000);
    });

    it("works on a card whose reminder this instance does not have", () => {
        const note = createNote("off");
        const card = raiseForeignCard(note, DUE);
        answer(() => snoozeCard(refOf(card), { duration: "10m" }, user(NOW)));
        expect(readState(note.noteId, "zzzzzzzzzzzz")?.kind).toBe("snoozed");
        expect(parseReminderTag(cardsOf(note)[0].tag ?? "")?.form).toBe("snoozed");
        expect(readCard(card.id, { nowMs: NOW })).toMatchObject({ snooze: "10m",
            asksForReschedule: false, isEntryDate: false });
    });
});

describe("the lookup", () => {
    it("finds no card for an ID without a reminder's generation that the view shows", () => {
        const foreign = raiseForeignCard(createNote("off"), DUE, { producer: "trilium:other" });
        const before = tableState();
        for (const ref of [ { id: UNKNOWN_ID, raisedAtMs: DUE }, refOf(foreign),
            { id: `${REMINDER_PRODUCER_NAME}:short`, raisedAtMs: DUE } ]) {
            for (const context of [ user(NOW), program(NOW) ]) {
                expect(answer(() => snoozeCard(ref, {}, context)), ref.id)
                    .toEqual({ outcome: "not-found" });
                expect(answer(() => dismissCard(ref, { start: "2027-01-01" }, context)))
                    .toEqual({ outcome: "not-found" });
            }
            expect(readCard(ref.id, { nowMs: NOW })).toBeNull();
        }
        expect(tableState()).toEqual(before);
    });

    it("finds no waiting card in an older generation, an entry, a withdrawal or a covered card",
        () => {
            const repeating = createNote("2026-12-14 09:00 RRULE:FREQ=DAILY");
            const [ first ] = raise(repeating);
            raise(repeating, DUE + DAY + MINUTE);

            const snoozed = createNote("2026-12-14 09:00 | Snoozed");
            answer(() => snoozeCard(refOf(raise(snoozed)[0]), {}, user(NOW)));
            const dismissed = createNote("2026-12-14 09:00 | Dismissed");
            answer(() => dismissCard(refOf(raise(dismissed)[0]), {}, user(NOW)));
            const withdrawn = createNote("2026-12-14 09:00 | Withdrawn");
            const [ withdrawnCard ] = raise(withdrawn);
            const withdrawal = raiseTagged(withdrawn, withdrawnCard, DUE + 1,
                { form: "withdrawn", atMs: null, lineMs: DUE, mark: null });
            const covered = createNote("2026-12-14 09:00 | Covered");
            const [ coveredCard ] = raise(covered);
            getContext().init(() => writeState(covered.noteId, { key: keyOf(coveredCard),
                occurrence: "2026-12-14T09:00", kind: "snoozed", answeredMs: DUE,
                untilMs: NOW + HOUR, atMs: NOW + MINUTE }));

            const before = tableState();
            for (const [ ref, nowMs ] of [ [ refOf(first), DUE + DAY + 2 * MINUTE ],
                [ refOf(cardsOf(snoozed)[0]), NOW ], [ refOf(cardsOf(dismissed)[0]), NOW ],
                [ refOf(withdrawal), NOW ], [ refOf(coveredCard), NOW ] ] as const) {
                for (const context of [ user(nowMs), program(nowMs) ]) {
                    expect(answer(() => dismissCard(ref, {}, context)), context.source)
                        .toEqual({ outcome: "not-waiting" });
                    expect(answer(() => snoozeCard(ref, {}, context)))
                        .toEqual({ outcome: "not-waiting" });
                }
            }
            expect(tableState()).toEqual(before);
        });

    it("takes the generation that the view shows, for a program and for the user", () => {
        // A generation dated more than an hour ahead hides nothing.
        for (const context of [ program(NOW), user(NOW) ]) {
            const note = createNote(`2026-12-14 09:00 | Ahead for the ${context.source}`);
            const [ card ] = raise(note);
            saveCard(note, definitionsOf(note)[0], NOW + 2 * HOUR, "2026-12-15T09:00");
            expect(readCard(card.id, { nowMs: NOW }))
                .toMatchObject({ raisedAt: card.raisedAt, isWaiting: true });
            expect(answer(() => snoozeCard(refOf(card), {}, context)).outcome).toBe("answered");
        }

        // A generation that arrives after a newer one was erased stays hidden.
        const late = createNote("2026-12-14 09:00 | Late");
        const [ definition ] = definitionsOf(late);
        const newer = saveCard(late, definition, DUE + 10 * MINUTE, "2026-12-14T09:00");
        getContext().init(() => getNotificationService().dismiss(
            [ { id: newer.id, raisedAt: newer.raisedAt } ], "handler"));
        const older = saveCard(late, definition, DUE, "2026-12-14T09:00");
        const before = tableState();
        expect(readCard(older.id, { nowMs: NOW })).toBeNull();
        for (const context of [ program(NOW), user(NOW) ]) {
            expect(answer(() => dismissCard(refOf(older), {}, context)))
                .toEqual({ outcome: "not-found" });
        }
        expect(tableState()).toEqual(before);
    });

    it("leaves a card that a state covers to the state for a program, not for the user", () => {
        const note = createNote("2026-12-14 09:00 | Synced");
        const [ card ] = raise(note);
        const untilMs = DUE + 11 * MINUTE;
        // Device A snoozed the card at 09:01; its state arrived here before its entry.
        getContext().init(() => writeState(note.noteId, { key: keyOf(card),
            occurrence: "2026-12-14T09:00", kind: "snoozed", answeredMs: DUE, untilMs,
            atMs: DUE + MINUTE }));
        const before = tableState();
        expect(answer(() => dismissCard(refOf(card), {}, program(DUE + 2 * MINUTE))))
            .toEqual({ outcome: "not-waiting" });
        expect(tableState()).toEqual(before);
        expect(readCard(card.id, { nowMs: DUE + 2 * MINUTE })).toMatchObject({
            isWaiting: false, answer: "snoozed", until: formatUtcDateTime(untilMs) });

        // The user's press wins by its later `at`.
        expect(answer(() => dismissCard(refOf(card), {}, user(DUE + 2 * MINUTE))).outcome)
            .toBe("answered");
        expect(readState(note.noteId, keyOf(card))?.kind).toBe("dismissed");

        // A card back from the snooze is answerable by a program.
        const other = createNote("2026-12-14 09:00 | Back");
        const [ otherCard ] = raise(other);
        getContext().init(() => writeState(other.noteId, { key: keyOf(otherCard),
            occurrence: "2026-12-14T09:00", kind: "snoozed", answeredMs: DUE, untilMs,
            atMs: DUE + MINUTE }));
        const back = raiseTagged(other, otherCard, untilMs, { form: "return", atMs: DUE + MINUTE });
        expect(readCard(back.id, { nowMs: untilMs + MINUTE })?.isWaiting).toBe(true);
        expect(answer(() => dismissCard(refOf(back), {}, program(untilMs + MINUTE))).outcome)
            .toBe("answered");
    });
});

describe("Dismiss", () => {
    it("writes the state and demotes the card, and keeps the dates without new ones", () => {
        const note = createNote("2026-12-14 09:00 askForReschedule | Call");
        const [ card ] = raise(note);
        expect(answer(() => dismissCard(refOf(card), {}, user(NOW)))).toEqual({
            outcome: "answered",
            result: { answer: "dismissed", occurrence: "2026-12-14T09:00" }
        });
        expect(readState(note.noteId, keyOf(card))).toMatchObject({ kind: "dismissed",
            answeredMs: DUE, untilMs: null, atMs: NOW });
        expect(parseContent(cardsOf(note)[0].content)?.description).toBe("Dismissed");
        expect(note.getOwnedLabelValue("reminder"))
            .toBe("2026-12-14 09:00 askForReschedule | Call");
    });

    it("writes nothing when a later answer is stored", () => {
        const note = createNote("2026-12-14 09:00 askForReschedule");
        const [ card ] = raise(note);
        const later = { key: keyOf(card), occurrence: "2026-12-14T09:00", kind: "snoozed" as const,
            answeredMs: DUE, untilMs: NOW + 60 * MINUTE, atMs: NOW + MINUTE };
        getContext().init(() => writeState(note.noteId, later));
        expect(answer(() => dismissCard(refOf(card), {}, user(NOW))))
            .toEqual({ outcome: "not-waiting" });
        expect(readState(note.noteId, keyOf(card))).toMatchObject({ kind: "snoozed" });
        expect(cardsOf(note)).toEqual([ card ]);
    });

    it("moves a shorthand with the answer, in one transaction, and drops the old key's labels",
        () => {
            const note = createNote(
                "2026-12-14 09:00 -> 10:30 askForReschedule snooze=5m  mystery | Call");
            const [ card ] = raise(note);
            const key = keyOf(card);
            getContext().init(() => writeMark(note.noteId,
                { key, occurrence: "2026-12-14T09:00", lineMs: DUE, mark: "seen" }));
            expect(answer(() => dismissCard(refOf(card), { start: "2026-12-20 14:00" },
                program(NOW)))).toEqual({ outcome: "answered", result: { answer: "dismissed",
                occurrence: "2026-12-14T09:00", start: "2026-12-20 14:00" } });

            expect(note.getOwnedLabelValue("reminder"))
                .toBe("2026-12-20 14:00 -> 15:30 askForReschedule snooze=5m  mystery | Call");
            expect(readState(note.noteId, key)).toBeNull();
            expect(readMarks(note.noteId, key)).toEqual([]);
            const [ entry ] = cardsOf(note);
            expect(parseReminderTag(entry.tag ?? "")).toMatchObject({ form: "dismissed", key });
            expect(store.hasMark(entry.notificationId, "read")).toBe(true);
            expect(definitionsOf(note)[0].start).toBe("2026-12-20T14:00");

            // The state, the entry and the label are written together or not at all.
            const other = createNote("2026-12-14 09:00 askForReschedule | Other");
            const [ otherCard ] = raise(other);
            const labelId = other.getOwnedLabel("reminder")?.attributeId ?? "";
            vi.spyOn(becca.getAttributeOrThrow(labelId), "save").mockImplementation(() => {
                throw new Error("The label cannot be saved.");
            });
            expect(() => getContext().init(() => dismissCard(refOf(otherCard),
                { start: "2026-12-20 14:00" }, program(NOW)))).toThrow("cannot be saved");
            expect(countStates(otherCard.noteId ?? "")).toBe(0);
            expect(getSql().getColumn("SELECT notificationId FROM notifications WHERE id = ?",
                [ otherCard.id ])).toEqual([ otherCard.notificationId ]);
        });

    it("moves a calendar entry under its names, with every longhand reminder of the note", () => {
        const entry = createLabeled([ [ "calendar:startDate", "deadline" ],
            [ "deadline", "2026-12-14" ],
            [ "startTime", "09:00" ], [ "endTime", "10:00" ], [ "reminder", "" ],
            [ "reminder:askForReschedule", "" ], [ "reminder:notifyBeforeStart", "0m" ],
            [ "reminder:notifyBeforeStart", "1h" ], [ "reminder", "2026-12-15 09:00 | Own" ] ]);
        const onTime = cardOfLead(entry, raise(entry), 0);
        const hourAhead = cardOfLead(entry, cardsOf(entry), 60);
        answer(() => snoozeCard(refOf(hourAhead), {}, user(NOW)));
        const shorthand = definitionsOf(entry).find(({ shorthandAttributeId }) =>
            shorthandAttributeId !== null);
        const shorthandState: ReminderState = { key: shorthand?.key ?? "",
            occurrence: "2026-12-15T09:00", kind: "dismissed", answeredMs: DUE, untilMs: null,
            atMs: NOW };
        getContext().init(() => writeState(entry.noteId, shorthandState));

        expect(answer(() => dismissCard(refOf(onTime), { start: "2026-12-20 10:00" },
            program(NOW)))).toMatchObject({ outcome: "answered",
            result: { start: "2026-12-20 10:00" } });
        expect(labelsOf(entry)).toMatchObject({ "calendar:startDate": "deadline",
            deadline: "2026-12-20", startTime: "10:00", endTime: "11:00",
            reminder: [ "", "2026-12-15 09:00 | Own" ] });
        expect(readState(entry.noteId, keyOf(onTime))).toBeNull();
        expect(readState(entry.noteId, keyOf(hourAhead))).toBeNull();
        expect(readState(entry.noteId, shorthandState.key)).toEqual(shorthandState);
        expect(definitionsOf(entry).map(({ start }) => start).sort())
            .toEqual([ "2026-12-15T09:00", "2026-12-20T10:00", "2026-12-20T10:00" ]);
    });

    it("moves a calendar entry whose note has a label at fault, which keeps its fault", () => {
        const entry = createLabeled([ [ "startDate", "2026-12-14" ], [ "startTime", "09:00" ],
            [ "reminder", "" ], [ "reminder:askForReschedule", "" ],
            [ "reminder:notifyBeforeStart", "0m" ], [ "reminder:notifyBeforeStart", "soon" ] ]);
        const [ card ] = raise(entry);
        expect(answer(() => dismissCard(refOf(card), { start: "2026-12-20 09:00" },
            program(NOW))).outcome).toBe("answered");
        expect(entry.getOwnedLabelValue("startDate")).toBe("2026-12-20");
        const settings = { zone: ZONE, allDayTime: "09:00" };
        expect(readNoteReminders(entry.noteId, settings).faults.map(({ code }) => code))
            .toEqual([ "unreadable" ]);
    });

    it("refuses a date that the reminder cannot take, before anything is written", () => {
        const cases = [
            [ createNote("2026-12-14 09:00 -> 2026-12-15 10:00 askForReschedule | Long"),
                "9999-12-31 09:00" ],
            [ createLabeled([ [ "startDate", "2026-12-14" ], [ "startTime", "09:00" ],
                [ "endDate", "2026-12-15" ], [ "endTime", "10:00" ], [ "reminder", "" ],
                [ "reminder:askForReschedule", "" ] ]), "9999-12-31 09:00" ],
            [ createSharedLabel(), "2026-12-20 23:30" ]
        ] as const;
        for (const [ note, start ] of cases) {
            const [ card ] = raise(note);
            const before = tableState();
            expect(codeOf(() => dismissCard(refOf(card), { start }, program(NOW))), start)
                .toBe("date-unwritable");
            expect(tableState()).toEqual(before);
            expect(readCard(card.id, { nowMs: NOW })?.isWaiting).toBe(true);
        }

        // The label of both dates takes a move that stays within one day.
        const shared = createSharedLabel();
        const [ sharedCard ] = raise(shared);
        expect(answer(() => dismissCard(refOf(sharedCard), { start: "2026-12-20 09:00" },
            program(NOW))).outcome).toBe("answered");
        expect(labelsOf(shared)).toMatchObject({ date: "2026-12-20", startTime: "09:00",
            endTime: "10:00" });
    });

    it("refuses a date for a label of reminders, and moves a shorthand's own label", () => {
        const entry = createLabeled([ [ "startDate", "2026-12-14" ],
            [ "calendar:startTime", "reminder:snooze" ], [ "reminder:snooze", "" ],
            [ "reminder", "" ], [ "reminder:askForReschedule", "" ],
            [ "reminder:notifyBeforeStart", "0m" ], [ "reminder:notifyBeforeStart", "1h" ] ]);
        const cards = raise(entry);
        expect(cards).toHaveLength(2);
        const labels = labelsOf(entry);
        const keys = definitionsOf(entry).map(({ key }) => key);
        const before = tableState();
        expect(codeOf(() => dismissCard(refOf(cards[0]), { start: "2026-12-20 09:00" },
            program(NOW)))).toBe("date-unwritable");
        expect(tableState()).toEqual(before);
        expect(labelsOf(entry)).toEqual(labels);
        expect(definitionsOf(entry).map(({ key }) => key)).toEqual(keys);
        expect(readCard(cards[0].id, { nowMs: NOW })?.isWaiting).toBe(true);

        // A date in `#archived` leaves no reminder, which the read of the reminders refuses.
        const archived = createLabeled([ [ "calendar:startDate", "archived" ],
            [ "startDate", "2026-12-14" ], [ "reminder", "" ],
            [ "reminder:askForReschedule", "" ] ]);
        const [ archivedCard ] = raise(archived);
        expect(codeOf(() => dismissCard(refOf(archivedCard), { start: "2026-12-20" },
            program(NOW)))).toBe("date-unwritable");
        expect(archived.getOwnedLabel("archived")).toBeNull();

        // A shorthand rewrites its own `#reminder` label.
        const shorthand = createNote("2026-12-14 09:00 askForReschedule | Own label");
        const [ shorthandCard ] = raise(shorthand);
        expect(answer(() => dismissCard(refOf(shorthandCard), { start: "2026-12-20 09:00" },
            program(NOW))).outcome).toBe("answered");
        expect(shorthand.getOwnedLabelValue("reminder"))
            .toBe("2026-12-20 09:00 askForReschedule | Own label");
    });

    it("moves nothing for the reminder's own start, and keeps the state of a sibling", () => {
        const labels: [ string, string ][] = [ [ "startDate", "2026-12-14" ],
            [ "startTime", "10:00" ], [ "reminder", "" ], [ "reminder:askForReschedule", "" ],
            [ "reminder:notifyBeforeStart", "1d" ], [ "reminder:notifyBeforeStart", "1h" ] ];
        for (const context of [ program(NOW), user(NOW) ]) {
            const event = createLabeled(labels);
            const dayAhead = cardOfLead(event, raise(event), 24 * 60);
            const hourAhead = cardOfLead(event, cardsOf(event), 60);
            answer(() => snoozeCard(refOf(dayAhead), { duration: "1h" }, user(NOW)));
            const before = datesOf(event);
            expect(answer(() => dismissCard(refOf(hourAhead), { start: "2026-12-14 10:00" },
                context)), context.source).toEqual({ outcome: "answered",
                result: { answer: "dismissed", occurrence: "2026-12-14T10:00" } });
            expect(readState(event.noteId, keyOf(hourAhead))?.kind).toBe("dismissed");
            expect(readState(event.noteId, keyOf(dayAhead))?.kind).toBe("snoozed");
            expect(datesOf(event)).toEqual(before);
        }

        // A start in the past that equals the reminder's own is a plain Dismiss too.
        const past = createNote("2026-12-14 09:00 askForReschedule | Past");
        const [ pastCard ] = raise(past);
        expect(answer(() => dismissCard(refOf(pastCard), { start: "2026-12-14 9:00" },
            program(NOW)))).toEqual({ outcome: "answered",
            result: { answer: "dismissed", occurrence: "2026-12-14T09:00" } });
    });

    it("takes no new date for a card whose reminder was just changed, and a plain answer", () => {
        const note = createNote("2026-12-14 09:00 askForReschedule | Changed");
        const [ card ] = raise(note);
        getContext().init(() => {
            const label = note.getOwnedLabel("reminder");
            if (label) {
                label.value = "2026-12-14 09:05 askForReschedule | Changed";
                label.save();
            }
        });
        expect(codeOf(() => dismissCard(refOf(card), { start: "2026-12-20 09:00" },
            program(NOW)))).toBe("no-reschedule");
        const view = readCard(card.id, { nowMs: NOW });
        expect(view).toMatchObject({ isWaiting: true, asksForReschedule: false });
        expect(view?.start).toBeUndefined();

        // Once the service withdraws a card, an answer naming it finds none waiting.
        const withdrawn = createNote("2026-12-14 09:00 askForReschedule | Withdrawn");
        const [ withdrawnCard ] = raise(withdrawn);
        raiseTagged(withdrawn, withdrawnCard, DUE + 1,
            { form: "withdrawn", atMs: null, lineMs: DUE, mark: null });
        expect(answer(() => dismissCard(refOf(withdrawnCard), {}, program(NOW))))
            .toEqual({ outcome: "not-waiting" });

        // A Dismiss without a date is taken.
        expect(answer(() => dismissCard(refOf(card), {}, program(NOW))).outcome)
            .toBe("answered");
    });

    it("refuses a new date before anything is written", () => {
        const refused = [ raise(createNote("2026-12-14 09:00 | No new date"))[0],
            raise(createNote("2026-12-14 09:00 askForReschedule RRULE:FREQ=DAILY"))[0],
            raiseForeignCard(createNote("off"), DUE),
            // A card synced before its note.
            raiseForeignCard({ noteId: "unknownNote1" }, DUE,
                { id: `${REMINDER_PRODUCER_NAME}:unknownNoteCard00001` }) ];
        const [ card ] = raise(createNote("2026-12-14 09:00 askForReschedule | Asks"));
        const before = tableState();
        for (const other of refused) {
            expect(codeOf(() => dismissCard(refOf(other), { start: "2026-12-20" }, program(NOW))))
                .toBe("no-reschedule");
        }
        for (const start of [ "2026-12-14 09:20", "2026-12-14 08:00", "2026-12-14" ]) {
            expect(codeOf(() => dismissCard(refOf(card), { start }, program(NOW))), start)
                .toBe("date-passed");
        }
        for (const start of [ "tomorrow", "2026-02-30", "2026-12-20 | Call", "" ]) {
            expect(codeOf(() => dismissCard(refOf(card), { start }, program(NOW))), start)
                .toBe("invalid-input");
        }
        expect(codeOf(() => dismissCard(refOf(card), { end: "2026-12-20" }, user(NOW))))
            .toBe("invalid-input");
        expect(codeOf(() => snoozeCard(refOf(card), { duration: "0m" }, program(NOW))))
            .toBe("invalid-input");
        expect(tableState()).toEqual(before);
    });

    it("answers a program while the category is off, and leaves no generation", () => {
        const note = createNote("2026-12-14 09:00 | Off");
        const [ card ] = raise(note);
        const moved = createNote("2026-12-14 09:00 askForReschedule | Moved");
        const [ movedCard ] = raise(moved);
        getContext().init(() => setOptions({ notificationDisabledCategories: "[\"reminder\"]" }));

        expect(answer(() => snoozeCard(refOf(card), {}, program(NOW))).outcome).toBe("answered");
        expect(readState(note.noteId, keyOf(card))?.kind).toBe("snoozed");
        expect(cardsOf(note)).toEqual([]);
        expect(answer(() => snoozeCard(refOf(card), {}, program(NOW))))
            .toEqual({ outcome: "not-found" });
        expect(readCard(card.id, { nowMs: NOW })).toBeNull();

        expect(answer(() => dismissCard(refOf(movedCard), { start: "2026-12-20 09:00" },
            program(NOW))).outcome).toBe("answered");
        expect(moved.getOwnedLabelValue("reminder"))
            .toBe("2026-12-20 09:00 askForReschedule | Moved");
        expect(cardsOf(moved)).toEqual([]);
    });
});

describe("a calendar entry whose dates other notes read", () => {
    it("takes no new date, while the notes that read the dates keep them", () => {
        const parent = createLabeled([ [ "startDate", "2026-12-14", true ], [ "reminder", "" ],
            [ "reminder:askForReschedule", "" ],
            [ "reminder", "2026-12-14 09:00 askForReschedule | Own" ] ]);
        const child = createLabeled([ [ "endDate", "2026-12-14" ], [ "reminder", "" ] ],
            parent.noteId);
        const cards = raise(parent);
        const longhand = cardOfLead(parent, cards, 0);
        expect(readCard(longhand.id, { nowMs: NOW })?.asksForReschedule).toBe(false);
        const before = tableState();
        expect(codeOf(() => dismissCard(refOf(longhand), { start: "2026-12-20" }, program(NOW))))
            .toBe("no-reschedule");
        expect(tableState()).toEqual(before);
        // A shorthand of the same note moves, and the child keeps its dates.
        const shorthand = cards.find((card) => card.id !== longhand.id);
        expect(answer(() => dismissCard(refOf(shorthand), { start: "2026-12-20 09:00" },
            program(NOW))).outcome).toBe("answered");
        expect(definitionsOf(child).map(({ start }) => start)).toEqual([ "2026-12-14" ]);

        // A date label renamed by a `#calendar:` label that an ancestor passes down.
        const ancestor = createLabeled([ [ "calendar:startDate", "due", true ] ]);
        const event = createLabeled([ [ "due", "2026-12-14", true ], [ "reminder", "" ],
            [ "reminder:askForReschedule", "" ] ], ancestor.noteId);
        const eventChild = createLabeled([ [ "endDate", "2026-12-14" ], [ "reminder", "" ] ],
            event.noteId);
        const [ eventCard ] = raise(event);
        expect(readCard(eventCard.id, { nowMs: NOW })?.asksForReschedule).toBe(false);
        const unchanged = tableState();
        expect(codeOf(() => dismissCard(refOf(eventCard), { start: "2026-12-20" },
            program(NOW)))).toBe("no-reschedule");
        expect(tableState()).toEqual(unchanged);
        expect(definitionsOf(eventChild).map(({ start }) => start)).toEqual([ "2026-12-14" ]);

        // An event that a `template` or an `inherit` relation of another note names.
        for (const relation of [ "template", "inherit" ]) {
            const template = createLabeled([ [ "startDate", "2026-12-14" ], [ "reminder", "" ],
                [ "reminder:askForReschedule", "" ] ]);
            const [ templateCard ] = raise(template);
            const follower = createLabeled([]);
            getContext().init(() => follower.setRelation(relation, template.noteId));
            expect(codeOf(() => dismissCard(refOf(templateCard), { start: "2026-12-20" },
                program(NOW))), relation).toBe("no-reschedule");
        }
    });

    it("takes no new date once a child reads the dates that the prompt offered", () => {
        const lone = createLabeled([ [ "startDate", "2026-12-14", true ], [ "reminder", "" ],
            [ "reminder:askForReschedule", "" ] ]);
        const [ card ] = raise(lone);
        expect(readCardPrompt(card.id, { nowMs: NOW }).asksForReschedule).toBe(true);
        createLabeled([ [ "endDate", "2026-12-14" ] ], lone.noteId);
        expect(codeOf(() => dismissCard(refOf(card), { start: "2026-12-20" }, user(NOW))))
            .toBe("no-reschedule");
        expect(lone.getOwnedLabelValue("startDate")).toBe("2026-12-14");
        expect(readCard(card.id, { nowMs: NOW })?.isWaiting).toBe(true);
    });

    it("moves a parent whose dates are its own, and leaves its children", () => {
        const parent = createLabeled([ [ "startDate", "2026-12-14" ], [ "reminder", "" ],
            [ "reminder:askForReschedule", "" ] ]);
        const child = createLabeled([ [ "startDate", "2026-12-16" ], [ "reminder", "" ] ],
            parent.noteId);
        const [ card ] = raise(parent);
        expect(answer(() => dismissCard(refOf(card), { start: "2026-12-20" }, program(NOW)))
            .outcome).toBe("answered");
        expect(parent.getOwnedLabelValue("startDate")).toBe("2026-12-20");
        expect(child.getOwnedLabelValue("startDate")).toBe("2026-12-16");
    });
});

describe("the answers of programs", () => {
    it("are 10 a minute for all programs together, and the user is not counted", () => {
        const cards = Array.from({ length: 14 }, (_, index) =>
            raise(createNote(`2026-12-14 09:00 | Card ${index}`))[0]);
        for (const card of cards.slice(0, 10)) {
            expect(answer(() => snoozeCard(refOf(card), {}, program(NOW))).outcome)
                .toBe("answered");
        }
        const before = tableState();
        expect(codeOf(() => snoozeCard(refOf(cards[10]), {}, program(NOW)))).toBe("budget");
        expect(codeOf(() => dismissCard(refOf(cards[10]), { start: "2027-01-01" },
            program(NOW)))).toBe("no-reschedule");
        expect(tableState()).toEqual(before);
        expect(answer(() => dismissCard(refOf(cards[10]), {}, user(NOW))).outcome)
            .toBe("answered");

        // A minute later, an answer that ends as `not-waiting` draws nothing.
        for (const card of cards.slice(0, 9)) {
            expect(answer(() => snoozeCard(refOf(card), {}, program(NOW + MINUTE))))
                .toEqual({ outcome: "not-waiting" });
        }
        for (const card of cards.slice(11, 13)) {
            expect(answer(() => snoozeCard(refOf(card), {}, program(NOW + MINUTE))).outcome)
                .toBe("answered");
        }

        // After the clock is set back, the answers counted ahead of it no longer count.
        expect(answer(() => snoozeCard(refOf(cards[13]), {}, program(NOW - HOUR))).outcome)
            .toBe("answered");
    });

    it("are refused while the producer's budget is used up, before any write", () => {
        // The service raised 20 cards and a notice, and the user answered three of them.
        const cards = Array.from({ length: 20 }, (_, index) =>
            raise(createNote(`2026-12-14 09:00 | Burst ${index}`))[0]);
        getContext().init(() => getNotificationService().create(
            { id: `${REMINDER_PRODUCER_NAME}:more`, title: "More reminders wait" },
            REMINDER_PRODUCER));
        for (const card of cards.slice(0, 3)) {
            answer(() => snoozeCard(refOf(card), {}, user(NOW)));
        }
        // 24 raises of the producer leave 6 to programs.
        for (const card of cards.slice(3, 9)) {
            expect(answer(() => snoozeCard(refOf(card), {}, program(NOW))).outcome)
                .toBe("answered");
            const entry = becca.notifications[getNotificationId(card.id,
                getTimeOfNotificationId(card.notificationId) + 1)];
            expect(parseReminderTag(entry?.tag ?? "")?.form).toBe("snoozed");
        }
        const before = tableState();
        expect(codeOf(() => snoozeCard(refOf(cards[9]), {}, program(NOW)))).toBe("budget");
        expect(tableState()).toEqual(before);

        // After the clock is set back past the producer's draws, `create()` refuses too.
        const setBackMs = NOW - HOUR;
        expect(getNotificationService().checkBudget(REMINDER_PRODUCER, { nowMs: setBackMs }))
            .toBe("budget");
        expect(codeOf(() => snoozeCard(refOf(cards[9]), {}, program(setBackMs))))
            .toBe("budget");
    });
});

describe("a press of a card's button through a backend port", () => {
    it("snoozes and dismisses through the answers, as the actor of the press", () => {
        const person = connectPort("user");
        const machine = connectPort("program");
        const [ card ] = raise(createNote("2026-12-14 09:00 | Pressed"));
        const shown = findShown(person, card);
        expect(person.getActions(shown).map(({ id }) => id)).toEqual([ "snooze", "dismiss" ]);
        expect(answer(() => person.invoke(shown, { index: 0, id: "snooze" },
            { input: { duration: "1h" }, nowMs: NOW }))).toMatchObject({
            outcome: "handled", result: { answer: "snoozed", occurrence: "2026-12-14T09:00" }
        });
        // The answer demoted the card, so the view shows another generation of it.
        expect(answer(() => person.invoke(shown, { index: 1, id: "dismiss" }, { nowMs: NOW })))
            .toEqual({ outcome: "stale" });

        // A stored answer covers the card for a program, and not for a person.
        const synced = createNote("2026-12-14 09:00 | Synced");
        const [ covered ] = raise(synced);
        getContext().init(() => writeState(synced.noteId, { key: keyOf(covered),
            occurrence: "2026-12-14T09:00", kind: "snoozed", answeredMs: DUE,
            untilMs: DUE + 11 * MINUTE, atMs: DUE + MINUTE }));
        const ref = { id: covered.id, raisedAt: covered.raisedAt };
        const dismiss = { index: 1, id: "dismiss", revision: findShown(machine, covered).revision };
        const options = { nowMs: DUE + 2 * MINUTE };
        expect(answer(() => machine.invoke(ref, dismiss, options))).toEqual({ outcome: "stale" });
        expect(answer(() => person.invoke(ref, dismiss, options))).toMatchObject({
            outcome: "handled", result: { answer: "dismissed" }
        });
    });

    it("snoozes and dismisses the card of a due date, whose handler is its own", () => {
        const port = connectPort("user");
        const tasks = [ 1, 2 ].map(() => createLabeled(
            [ [ "due", "" ], [ "dueDate", "2026-12-14" ], [ "dueTime", "09:00" ] ]));
        const [ first, second ] = tasks.map((task) => findShown(port, raise(task)[0]));
        expect(first.handler).toBe(DUE_REMINDER_HANDLER);
        expect(answer(() => port.invoke(first, { index: 0, id: "snooze" },
            { input: { duration: "1h" }, nowMs: NOW }))).toMatchObject({
            outcome: "handled", result: { answer: "snoozed", occurrence: "2026-12-14T09:00" }
        });
        expect(answer(() => port.invoke(second, { index: 1, id: "dismiss" }, { nowMs: NOW })))
            .toMatchObject({ outcome: "handled", result: { answer: "dismissed" } });
    });

    it("refuses a state for the task of a card, which a window plans", () => {
        const port = connectPort("user");
        const [ card ] = raise(createLabeled([ [ "due", "" ], [ "dueDate", "2026-12-14" ] ]));
        const shown = findShown(port, card);
        expect(port.getActions(shown).map(({ id }) => id)).toEqual([ "snooze", "dismiss", "mark" ]);
        const before = tableState();
        expect(codeOf(() => port.invoke(shown, { index: 2, id: "mark" }, { nowMs: NOW })))
            .toBe("invalid-input");
        expect(tableState()).toEqual(before);
    });

    it("refuses a card synced without its buttons, another action and an input of another type",
        () => {
            const port = connectPort("user");
            const note = createNote("2026-12-14 09:00");
            const [ definition ] = definitionsOf(note);
            const synced = saveCard(note, definition, DUE, "2026-12-14T09:00");
            const shown = findShown(port, synced);
            expect(port.getActions(shown)).toEqual([]);
            expect(answer(() => port.invoke({ id: synced.id, raisedAt: synced.raisedAt },
                { index: 0, id: "snooze", revision: shown.revision }, { nowMs: NOW })))
                .toEqual({ outcome: "stale" });

            const [ card ] = raise(createNote("2026-12-14 09:00 | Typed"));
            expect(codeOf(() => port.invoke(findShown(port, card), { index: 0, id: "snooze" },
                { input: { duration: 60 }, nowMs: NOW }))).toBe("invalid-input");

            // A notification of the producer under the ID of a card, without the tag of one.
            const id = `${REMINDER_PRODUCER_NAME}:pressedNotACard00001`;
            getContext().init(() => getNotificationService().create({
                id, title: "Not a card", handler: REMINDER_HANDLER,
                actions: [ { id: "snooze", caption: "Snooze" }, { id: "later", caption: "Later" } ]
            }, REMINDER_PRODUCER));
            const foreign = getContext().init(() => port.find(id, { nowMs: NOW }));
            if (!foreign) {
                throw new Error("The view shows no generation of the notification.");
            }
            expect(answer(() => port.invoke(foreign, { index: 0, id: "snooze" }, { nowMs: NOW })))
                .toEqual({ outcome: "not-found" });
            expect(codeOf(() => port.invoke(foreign, { index: 1, id: "later" }, { nowMs: NOW })))
                .toBe("invalid-input");
        });
});

describe("readCard", () => {
    it("gives every field of a card that waits, and the defaults without the reminder", () => {
        const note = createNote("2026-12-14 09:00 snooze=5m askForReschedule | Read");
        const [ card ] = raise(note);
        expect(readCard(card.id, { nowMs: NOW })).toEqual({
            id: card.id, raisedAt: card.raisedAt, noteId: note.noteId, class: "reminder",
            occurrence: "2026-12-14T09:00", isWaiting: true, isHeld: true, snooze: "5m",
            asksForReschedule: true, isEntryDate: false, start: "2026-12-14 09:00",
            notifyBefore: "start", zone: ZONE
        });
        // A service that vouches for the card releases it.
        setReminderService({ isHeld: () => false } as unknown as ReminderService);
        try {
            expect(readCard(card.id, { nowMs: NOW })?.isHeld).toBe(false);
        } finally {
            setReminderService(null);
        }

        const { entry } = createEntryFromTemplate();
        expect(readCard(raise(entry)[0].id, { nowMs: NOW }))
            .toMatchObject({ isEntryDate: true, start: "2026-12-14 08:30", snooze: "10m" });

        const foreign = readCard(raiseForeignCard(createNote("off"), DUE).id, { nowMs: NOW });
        expect(foreign).toMatchObject({ class: null, snooze: "10m", asksForReschedule: false,
            isEntryDate: false });
        expect(foreign?.start).toBeUndefined();

        expect(readCard(`${REMINDER_PRODUCER_NAME}:x`, { nowMs: NOW })).toBeNull();
        expect(readCard(UNKNOWN_ID, { nowMs: NOW })).toBeNull();
    });

    it("says how an entry's occurrence was answered, and nothing for a withdrawal", () => {
        const snoozed = createNote("2026-12-14 09:00 | Snoozed");
        const [ snoozedCard ] = raise(snoozed);
        answer(() => snoozeCard(refOf(snoozedCard), { duration: "10m" }, user(NOW)));
        expect(readCard(snoozedCard.id, { nowMs: NOW })).toMatchObject({
            raisedAt: formatUtcDateTime(DUE + 1), isWaiting: false, answer: "snoozed",
            until: formatUtcDateTime(NOW + 10 * MINUTE) });

        const dismissed = createNote("2026-12-14 09:00 | Dismissed");
        const [ dismissedCard ] = raise(dismissed);
        answer(() => dismissCard(refOf(dismissedCard), {}, user(NOW)));
        const view = readCard(dismissedCard.id, { nowMs: NOW });
        expect(view).toMatchObject({ isWaiting: false, answer: "dismissed" });
        expect(view?.until).toBeUndefined();

        const withdrawn = createNote("2026-12-14 09:00 | Withdrawn");
        const [ withdrawnCard ] = raise(withdrawn);
        raiseTagged(withdrawn, withdrawnCard, DUE + 1,
            { form: "withdrawn", atMs: null, lineMs: DUE, mark: null });
        const withdrawal = readCard(withdrawnCard.id, { nowMs: NOW });
        expect(withdrawal).toMatchObject({ raisedAt: formatUtcDateTime(DUE + 1),
            isWaiting: false });
        expect(withdrawal?.answer).toBeUndefined();
    });

    it("shows the answer that the commit counts, whichever of the state and the entry won", () => {
        const snooze = (atMs: number, untilMs: number): TagForm =>
            ({ form: "snoozed", untilMs, atMs });
        const cases: { state: Omit<ReminderState, "key">; entry: TagForm;
            expected: { answer?: string; until?: string } }[] = [
            { state: stateOf("snoozed", DUE + MINUTE, DUE + 11 * MINUTE),
                entry: { form: "dismissed", atMs: DUE + 2 * MINUTE },
                expected: { answer: "dismissed", until: undefined } },
            { state: stateOf("dismissed", DUE + 2 * MINUTE, null),
                entry: snooze(DUE + MINUTE, DUE + 11 * MINUTE),
                expected: { answer: "dismissed", until: undefined } },
            { state: stateOf("snoozed", DUE + 2 * MINUTE, DUE + 12 * MINUTE),
                entry: { form: "dismissed", atMs: DUE + MINUTE },
                expected: { answer: "snoozed", until: formatUtcDateTime(DUE + 12 * MINUTE) } }
        ];
        for (const [ index, { state, entry, expected } ] of cases.entries()) {
            const note = createNote(`2026-12-14 09:00 | Order ${index}`);
            const [ card ] = raise(note);
            const stored = { ...state, key: keyOf(card) };
            getContext().init(() => writeState(note.noteId, stored));
            const generation = raiseTagged(note, card, DUE + 1, entry);
            const view = readCard(card.id, { nowMs: NOW });
            expect({ answer: view?.answer, until: view?.until }, `case ${index}`)
                .toEqual(expected);
            const counted = getAnswer(stored, { tag: parseTag(generation), raisedAtMs: DUE + 1 });
            expect(counted?.kind).toBe(expected.answer);
        }

        // A state of a later occurrence gives this occurrence no answer.
        const later = createNote("2026-12-14 09:00 RRULE:FREQ=DAILY");
        const [ laterCard ] = raise(later);
        getContext().init(() => writeState(later.noteId, { key: keyOf(laterCard),
            occurrence: "2026-12-15T09:00", kind: "dismissed", answeredMs: DUE + DAY,
            untilMs: null, atMs: NOW }));
        const view = readCard(laterCard.id, { nowMs: NOW });
        expect(view?.isWaiting).toBe(false);
        expect(view?.answer).toBeUndefined();
    });
});

describe("readCardPrompt", () => {
    it("gives the dates of the reminder beside the prompts, and the defaults without it", () => {
        const call = createNote("2026-12-14 09:00 -> 10:30 snooze=5m askForReschedule | Call");
        const [ callCard ] = raise(call);
        expect(readCardPrompt(callCard.id, { nowMs: NOW })).toEqual({ class: "reminder",
            snooze: "5m", asksForReschedule: true, isEntryDate: false, start: "2026-12-14 09:00",
            end: "10:30" });

        const { entry } = createEntryFromTemplate();
        getContext().init(() => entry.setLabel("endTime", "10:00"));
        expect(readCardPrompt(raise(entry)[0].id, { nowMs: NOW })).toEqual({ class: "reminder",
            snooze: "10m", asksForReschedule: true, isEntryDate: true, start: "2026-12-14 08:30",
            end: "10:00" });

        const repeating = createNote("2026-12-14 09:00 askForReschedule RRULE:FREQ=DAILY");
        expect(readCardPrompt(raise(repeating)[0].id, { nowMs: NOW })).toEqual({
            class: "reminder", snooze: "10m", asksForReschedule: false, isEntryDate: false,
            start: "2026-12-14 09:00" });

        const defaults = {
            class: null, snooze: "10m", asksForReschedule: false, isEntryDate: false
        };
        const foreign = raiseForeignCard(createNote("off"), DUE);
        expect(readCardPrompt(foreign.id, { nowMs: NOW })).toEqual(defaults);
        expect(readCardPrompt(UNKNOWN_ID, { nowMs: NOW })).toEqual(defaults);
    });
});

describe("the new date of a reminder that notifies about the start and the end", () => {
    /** 11:40 on 14 December in the zone, after every card of a meeting from 10:00. */
    const LATE = Date.UTC(2026, 11, 14, 9, 40, 0);
    const MEETING = [ [ "startDate", "2026-12-14" ], [ "startTime", "10:00" ],
        [ "endTime", "11:00" ], [ "reminder", "" ], [ "reminder:askForReschedule", "" ] ] as const;

    /** A shorthand value or the labels of a calendar event, and the cards that ask. */
    const sources: [ string, string | [ string, string ][], string[] ][] = [
        [ "a shorthand whose end is due last",
            "2026-12-14 10:00 -> 11:30 notifyBeforeStart=10m notifyBeforeEnd=on", [ "end 0m" ] ],
        [ "a shorthand whose end is due before its start",
            "2026-12-14 10:00 -> 11:00 notifyBeforeEnd=2h", [ "start 0m" ] ],
        [ "a shorthand whose two notifications are due at one time",
            "2026-12-14 10:00 -> 11:00 notifyBeforeEnd=1h", [ "end 60m" ] ],
        [ "a calendar event with two lead times of the end beside the start",
            [ [ "reminder:notifyBeforeEnd", "2h" ], [ "reminder:notifyBeforeEnd", "on" ] ],
            [ "end 0m" ] ],
        [ "a calendar event with two lead times of the start alone",
            [ [ "reminder:notifyBeforeStart", "1d" ], [ "reminder:notifyBeforeStart", "1h" ] ],
            [ "start 1d", "start 60m" ] ]
    ];

    it.each(sources)("is offered only by the card scheduled last, in %s", (_case, source, asking) => {
        const note = typeof source === "string"
            ? createNote(`${source} askForReschedule`)
            : createLabeled([ ...MEETING, ...source ]);
        const cards = raise(note, LATE);
        const port = connectPort("user");
        expect(cards.map((card) => describeCardOf(note, card)).sort())
            .toEqual(definitionsOf(note).map(describeDefinition).sort());

        for (const card of cards) {
            const label = describeCardOf(note, card);
            const isAsking = asking.includes(label);
            expect(readCard(card.id, { nowMs: LATE }), label).toMatchObject({
                asksForReschedule: isAsking, notifyBefore: label.split(" ")[0]
            });
            if (isAsking) {
                continue;
            }
            const before = tableState();
            expect(codeOf(() => dismissCard(refOf(card), { start: "2026-12-20 10:00" },
                program(LATE))), label).toBe("no-reschedule");
            expect(codeOf(() => port.invoke(findShownAt(port, card, LATE),
                { index: 1, id: "dismiss" }, { input: { start: "2026-12-20 10:00" },
                    nowMs: LATE })), label).toBe("no-reschedule");
            expect(codeOf(() => dismissCard(refOf(card), { start: "2026-12-20 10:00" },
                user(LATE))), label).toBe("no-reschedule");
            expect(tableState()).toEqual(before);
        }

        // The card that asks moves the reminder, and every state of the source goes.
        const keys = definitionsOf(note).map(({ key }) => key);
        const first = cards.find((card) => describeCardOf(note, card) === asking[0]);
        answer(() => dismissCard(refOf(first), { start: "2026-12-20 10:00" }, user(LATE)));
        expect(definitionsOf(note).map(({ start }) => start))
            .toEqual(keys.map(() => "2026-12-20T10:00"));
        expect(keys.map((key) => readState(note.noteId, key))).toEqual(keys.map(() => null));
    });

    it("is offered by the greater key of two lead times of the start due at one time", () => {
        // Without a change of the clock, `1d` and `24h` are due at one time under two keys.
        // The end is due first.
        const note = createLabeled([ ...MEETING, [ "reminder:notifyBeforeStart", "1d" ],
            [ "reminder:notifyBeforeStart", "24h" ], [ "reminder:notifyBeforeEnd", "2d" ] ]);
        const cards = raise(note, LATE);
        expect(cards.map((card) => describeCardOf(note, card)).sort())
            .toEqual([ "end 2d", "start 1440m", "start 1d" ]);
        const [ lower, greater ] = definitionsOf(note)
            .filter(({ edge }) => edge === "start")
            .sort((a, b) => compareText(a.key, b.key))
            .map(({ notificationId }) => cards.find(({ id }) => id === notificationId));
        const dayBefore = formatUtcDateTime(Date.UTC(2026, 11, 13, 8, 0, 0));
        expect([ lower?.raisedAt, greater?.raisedAt ]).toEqual([ dayBefore, dayBefore ]);

        for (const card of cards) {
            expect(readCard(card.id, { nowMs: LATE })?.asksForReschedule,
                describeCardOf(note, card)).toBe(card === greater);
        }
        const before = tableState();
        expect(codeOf(() => dismissCard(refOf(lower), { start: "2026-12-20 10:00" },
            program(LATE)))).toBe("no-reschedule");
        expect(tableState()).toEqual(before);
        expect(answer(() => dismissCard(refOf(greater), { start: "2026-12-20 10:00" },
            user(LATE))).outcome).toBe("answered");
        expect(note.getOwnedLabelValue("startDate")).toBe("2026-12-20");
    });

    it("refuses a move that takes a key from another source, whatever the counts", () => {
        const late16 = Date.UTC(2026, 11, 16, 9, 30, 0);
        const cases = [
            [ "2026-12-16 10:00 -> 11:00 notifyBeforeEnd=on askForReschedule",
                "2026-12-16 10:00 -> 11:00 notifyBeforeStart=off notifyBeforeEnd=on",
                "2026-12-17 10:00" ],
            [ "2026-12-16 10:00 askForReschedule", "2026-12-16 10:00", "2026-12-17 10:00" ],
            [ "2026-12-16 10:00 askForReschedule", "2026-12-17 10:00" ]
        ];
        for (const values of cases) {
            const note = createLabeled(values.map((value) => [ "reminder", value ] as const));
            const [ moved ] = definitionsOf(note).filter(({ shorthandValue }) =>
                shorthandValue === values[0]).slice(-1);
            const card = raise(note, late16).find(({ id }) => id === moved.notificationId);
            const before = tableState();
            expect(codeOf(() => dismissCard(refOf(card), { start: "2026-12-17 10:00" },
                program(late16))), values[0]).toBe("date-unwritable");
            expect(tableState()).toEqual(before);
            expect(note.getOwnedLabels("reminder").map(({ value }) => value)).toEqual(values);
        }
    });

    it("refuses a start without a time that takes the end from a meeting, and moves one with both",
        () => {
            const meeting = createNote(
                "2026-12-14 10:00 -> 11:00 notifyBeforeEnd=on askForReschedule");
            const end = raise(meeting, LATE).find((card) => describeCardOf(meeting, card) === "end 0m");
            const before = tableState();
            expect(codeOf(() => dismissCard(refOf(end), { start: "2026-12-20" }, program(LATE))))
                .toBe("date-unwritable");
            expect(tableState()).toEqual(before);

            // Both notifications of one lead time move, each found by its edge.
            const event = createLabeled([ ...MEETING, [ "reminder:notifyBeforeEnd", "on" ] ]);
            const eventEnd = raise(event, LATE).find((card) =>
                describeCardOf(event, card) === "end 0m");
            expect(answer(() => dismissCard(refOf(eventEnd), { start: "2026-12-20 10:00" },
                program(LATE))).outcome).toBe("answered");
            expect(definitionsOf(event).map(describeDefinition)).toEqual([ "start 0m", "end 0m" ]);
            expect(definitionsOf(event).map(({ start }) => start))
                .toEqual([ "2026-12-20T10:00", "2026-12-20T10:00" ]);
        });

    it("moves the end alone from the card of the end, and refuses an end that takes its reminder",
        () => {
            const note = createNote(
                "2026-12-14 10:00 -> 11:00 notifyBeforeEnd=on askForReschedule");
            const cards = raise(note, LATE);
            const start = cards.find((card) => describeCardOf(note, card) === "start 0m");
            const end = cards.find((card) => describeCardOf(note, card) === "end 0m");
            if (!start || !end) {
                throw new Error("No card of the start or of the end.");
            }
            expect(readCardPrompt(end.id, { nowMs: LATE }))
                .toMatchObject({ start: "2026-12-14 10:00", end: "11:00" });
            // One whole day has no end to notify about.
            const before = tableState();
            expect(codeOf(() => dismissCard(refOf(end), { start: "2026-12-20", end: "2026-12-20" },
                user(LATE)))).toBe("date-unwritable");
            expect(tableState()).toEqual(before);

            answer(() => dismissCard(refOf(end), { start: "2026-12-14 10:00", end: "15:00" },
                user(LATE)));
            expect(note.getOwnedLabelValue("reminder"))
                .toBe("2026-12-14 10:00 -> 15:00 notifyBeforeEnd=on askForReschedule");
            const keys = definitionsOf(note).map(({ key }) => key);
            expect(keys).toContain(keyOf(start));
            expect(keys).not.toContain(keyOf(end));
            expect(readState(note.noteId, keyOf(end))).toBeNull();
        });

    it("keeps the end as the card that asks while the start is snoozed past it", () => {
        const value = "2026-12-14 10:00 -> 11:00 notifyBeforeEnd=on askForReschedule";
        const atStart = Date.UTC(2026, 11, 14, 8, 5, 0);
        const atEnd = Date.UTC(2026, 11, 14, 9, 5, 0);
        const atNoon = Date.UTC(2026, 11, 14, 10, 5, 0);
        for (const isMoved of [ false, true ]) {
            const note = createNote(value);
            const [ start ] = raise(note, atStart);
            const startKey = keyOf(start);
            answer(() => snoozeCard(refOf(start), { duration: "115m" }, user(atStart)));
            const end = raise(note, atEnd).find((card) => describeCardOf(note, card) === "end 0m");
            expect(readCard(end?.id ?? "", { nowMs: atEnd })?.asksForReschedule).toBe(true);
            if (isMoved) {
                answer(() => dismissCard(refOf(end), { start: "2026-12-20 10:00" }, user(atEnd)));
                expect(readState(note.noteId, startKey)).toBeNull();
                raise(note, atNoon);
                expect(cardsOf(note).filter(({ id }) => id === start.id)
                    .map((card) => parseTag(card).form)).toEqual([ "snoozed" ]);
            } else {
                const back = raise(note, atNoon).filter(({ id }) => id === start.id).at(-1);
                expect(parseTag(back ?? start).form).toBe("return");
                expect(readCard(start.id, { nowMs: atNoon })?.asksForReschedule).toBe(false);
            }
        }
    });
});

describe("the new dates of the user's Dismiss", () => {
    it("moves a calendar entry under its renamed labels, with an empty time over an inherited one",
        () => {
            const { entry, template } = createEntryFromTemplate();
            getContext().init(() => entry.setLabel("endTime", "10:00"));
            const cards = raise(entry);
            expect(cards).toHaveLength(2);
            answer(() => dismissCard(refOf(cards[0]), { start: "2026-12-20" }, user(NOW)));

            expect(labelsOf(entry)).toEqual({ "calendar:startDate": "deadline",
                deadline: "2026-12-20", startTime: "", reminder: "",
                "reminder:askForReschedule": "",
                "reminder:notifyBeforeStart": [ "0m", "1h" ] });
            expect(template.getOwnedLabelValue("startTime")).toBe("08:30");
            for (const card of cards) {
                expect(readState(entry.noteId, keyOf(card))).toBeNull();
            }
            expect(definitionsOf(entry).map(({ start }) => start))
                .toEqual([ "2026-12-20", "2026-12-20" ]);
        });

    it("takes a new end with a new start or alone", () => {
        // A new end alone keeps the key of a notification about the start, and its state.
        const call = createNote("2026-12-14 09:00 -> 10:30 askForReschedule | Call");
        const [ callCard ] = raise(call);
        answer(() => dismissCard(refOf(callCard),
            { start: "2026-12-14 09:00", end: "2026-12-15 12:00" }, user(NOW)));
        expect(call.getOwnedLabelValue("reminder"))
            .toBe("2026-12-14 09:00 -> 2026-12-15 12:00 askForReschedule | Call");
        expect(readState(call.noteId, keyOf(callCard))?.kind).toBe("dismissed");

        // A reminder without an end takes the end of a new start.
        const plain = createNote("2026-12-14 09:00 askForReschedule | Plain");
        const [ plainCard ] = raise(plain);
        answer(() => dismissCard(refOf(plainCard), { start: "2026-12-20 14:00", end: "17:00" },
            user(NOW)));
        expect(plain.getOwnedLabelValue("reminder"))
            .toBe("2026-12-20 14:00 -> 17:00 askForReschedule | Plain");
        expect(readState(plain.noteId, keyOf(plainCard))).toBeNull();

        // A calendar entry writes its end under the name that `#calendar:` gives it.
        const entry = createLabeled([ [ "calendar:endDate", "until" ],
            [ "startDate", "2026-12-14" ], [ "startTime", "09:00" ], [ "until", "2026-12-15" ],
            [ "endTime", "10:00" ], [ "reminder", "" ], [ "reminder:askForReschedule", "" ] ]);
        const [ entryCard ] = raise(entry);
        expect(readCardPrompt(entryCard.id, { nowMs: NOW }))
            .toMatchObject({ end: "2026-12-15 10:00", isEntryDate: true });
        answer(() => dismissCard(refOf(entryCard),
            { start: "2026-12-20 09:00", end: "2026-12-22 17:30" }, user(NOW)));
        expect(labelsOf(entry)).toMatchObject({ startDate: "2026-12-20", until: "2026-12-22",
            endTime: "17:30" });
    });

    it("checks the anchor of the edge that moves, and refuses an end that does not read", () => {
        const note = createNote("2026-12-14 09:00 -> 10:30 askForReschedule");
        const [ card ] = raise(note);
        const before = tableState();
        // A start that passed, whatever its end, and a new end alone that passed.
        for (const dates of [ { start: "2026-12-14 08:00", end: "2026-12-20 10:00" },
            { start: "2026-12-14 09:00", end: "09:10" } ]) {
            expect(codeOf(() => dismissCard(refOf(card), dates, user(NOW))), dates.end)
                .toBe("date-passed");
        }
        for (const end of [ "", "soon", "10:00 | Call", "10:00 snooze=5m", "2026-12-19" ]) {
            expect(codeOf(() => dismissCard(refOf(card), { start: "2026-12-20 10:00", end },
                user(NOW))), end).toBe("invalid-input");
        }
        expect(tableState()).toEqual(before);
        expect(readCard(card.id, { nowMs: NOW })?.isWaiting).toBe(true);

        // The reminder's own dates, in another form, are a Dismiss alone.
        expect(codeOf(() => dismissCard(refOf(card),
            { start: "2026-12-14 09:00", end: "2026-12-14 10:30" }, user(NOW)))).toBeNull();
        expect(note.getOwnedLabelValue("reminder"))
            .toBe("2026-12-14 09:00 -> 10:30 askForReschedule");
        expect(readState(note.noteId, keyOf(card))?.kind).toBe("dismissed");
    });

    it("checks a new end of whole days at the all-day time of its last day", () => {
        // Written the day before, when the card of the end came at 09:00.
        const note = createNote("2026-12-10 -> 2026-12-13 notifyBeforeEnd=on askForReschedule",
            WRITTEN - DAY);
        const end = raise(note, NOW - DAY).find((card) => describeCardOf(note, card) === "end 0m");
        vi.setSystemTime(NOW);
        expect(readCardPrompt(end?.id ?? "", { nowMs: NOW }))
            .toMatchObject({ start: "2026-12-10", end: "2026-12-13" });
        expect(codeOf(() => dismissCard(refOf(end), { start: "2026-12-10", end: "2026-12-14" },
            user(NOW)))).toBe("date-passed");
        answer(() => dismissCard(refOf(end), { start: "2026-12-10", end: "2026-12-15" },
            user(NOW)));
        expect(note.getOwnedLabelValue("reminder"))
            .toBe("2026-12-10 -> 2026-12-15 notifyBeforeEnd=on askForReschedule");
    });

    it("writes nothing for a card that another answer replaced, and keeps an edit made meanwhile",
        () => {
            const note = createNote("2026-12-14 09:00 askForReschedule | Call");
            const [ card ] = raise(note);
            expect(answer(() => dismissCard({ ...refOf(card), id: UNKNOWN_ID },
                { start: "2027-01-01" }, user(NOW)))).toEqual({ outcome: "not-found" });

            // Another device snoozes the same card later, then dismisses a card that came back.
            const snooze = { key: keyOf(card), occurrence: "2026-12-14T09:00",
                kind: "snoozed" as const, answeredMs: DUE, untilMs: NOW + 60 * MINUTE,
                atMs: NOW + MINUTE };
            for (const state of [ snooze, { ...snooze, kind: "dismissed" as const,
                answeredMs: DUE + 2, untilMs: null, atMs: NOW + 2 * MINUTE } ]) {
                getContext().init(() => writeState(note.noteId, state));
                const before = tableState();
                expect(answer(() => dismissCard(refOf(card), { start: "2027-01-01" }, user(NOW))),
                    state.kind).toEqual({ outcome: "not-waiting" });
                expect(tableState()).toEqual(before);
            }
            expect(note.getOwnedLabelValue("reminder"))
                .toBe("2026-12-14 09:00 askForReschedule | Call");

            // Another device edits the text of the reminder while the reschedule dialog is open.
            const edited = createNote("2026-12-14 09:00 askForReschedule | Call");
            const [ editedCard ] = raise(edited);
            getContext().init(() => {
                const label = edited.getOwnedLabel("reminder");
                if (label) {
                    label.value = "2026-12-14 09:00 askForReschedule | Call the clinic";
                    label.save();
                }
            });
            answer(() => dismissCard(refOf(editedCard), { start: "2027-01-01 10:00" },
                user(NOW)));
            expect(edited.getOwnedLabelValue("reminder"))
                .toBe("2027-01-01 10:00 askForReschedule | Call the clinic");
        });

    it("moves a card that came back after a withdrawal", () => {
        const note = createNote("2026-12-14 09:00 askForReschedule");
        const [ definition ] = definitionsOf(note);
        const card = raiseForeignCard(note, DUE + 2, {
            id: definition.notificationId, key: definition.key,
            tag: { form: "back", atMs: null, lineMs: DUE }
        });
        answer(() => dismissCard(refOf(card), { start: "2026-12-21 9:00" }, user(NOW)));
        expect(note.getOwnedLabelValue("reminder")).toBe("2026-12-21 09:00 askForReschedule");
    });

    it("moves the label of two of one name that comes first by position", () => {
        const event = createLabeled([ [ "startDate", "2026-12-01" ], [ "startDate", "2026-12-14" ],
            [ "startTime", "09:00" ], [ "reminder", "" ], [ "reminder:askForReschedule", "" ] ]);
        const [ older, newer ] = event.getOwnedLabels("startDate");
        vi.setSystemTime(WRITTEN);
        getContext().init(() => {
            newer.position = older.position - 1;
            newer.save();
        });
        vi.setSystemTime(NOW);
        expect(event.getOwnedLabels("startDate")).toEqual([ older, newer ]);
        expect(definitionsOf(event).map(({ start }) => start)).toEqual([ "2026-12-14T09:00" ]);

        const [ card ] = raise(event);
        answer(() => dismissCard(refOf(card), { start: "2026-12-20 09:00" }, user(NOW)));

        expect([ older.value, newer.value ]).toEqual([ "2026-12-01", "2026-12-20" ]);
        expect(definitionsOf(event).map(({ start }) => start)).toEqual([ "2026-12-20T09:00" ]);
    });
});

describe("applyPlannedWrites", () => {
    it("leaves the walked labels of a note as the writes of a new start do", () => {
        const list = [ row("n", "due", "2026-12-14"), row("n", "startTime", "09:00"),
            row("n", "endTime", "10:00"), row("n", "endTime", "11:00"),
            row("p", "startTime", "08:00"), row("p", "endTime", "12:00"),
            row("p", "endDate", "2026-12-15") ];
        const apply = (writes: { name: string; value: string | null }[]) =>
            applyPlannedWrites("n", list, { writes, shorthand: null })
                .map(({ attribute }) => `${attribute.noteId}:${attribute.name}=${attribute.value}`);

        // A value on the first owned label; `null` drops the owned ones for the inherited one.
        expect(apply([ { name: "due", value: "2026-12-20" }, { name: "endTime", value: null } ]))
            .toEqual([ "n:due=2026-12-20", "n:startTime=09:00", "p:startTime=08:00",
                "p:endTime=12:00", "p:endDate=2026-12-15" ]);
        // An empty value over an inherited label, and two writes of one name, the later kept,
        // both on new labels after the note's own ones.
        expect(apply([ { name: "endDate", value: "" }, { name: "date", value: "2026-12-20" },
            { name: "date", value: "2026-12-21" } ]))
            .toEqual([ "n:due=2026-12-14", "n:startTime=09:00", "n:endTime=10:00",
                "n:endTime=11:00", "n:endDate=", "n:date=2026-12-21", "p:startTime=08:00",
                "p:endTime=12:00", "p:endDate=2026-12-15" ]);

        // A shorthand's new value goes on the label of its ID alone.
        const shorthands = [ row("n", "reminder", "2026-12-14 09:00", "first"),
            row("n", "reminder", "2026-12-15 09:00", "second") ];
        expect(applyPlannedWrites("n", shorthands,
            { writes: [], shorthand: { attributeId: "second", value: "2026-12-20 09:00" } })
            .map(({ attribute }) => attribute.value))
            .toEqual([ "2026-12-14 09:00", "2026-12-20 09:00" ]);
    });
});

describe("readRaiseOutlook", () => {
    it("tells a dismissed date from a reminder ahead, a snoozed one and one due now", () => {
        // A day ahead of 20 December, dismissed at 10:05 on 19 December in the zone.
        const fields = { startDate: "2026-12-20", startTime: "10:00",
            notifyBeforeStartMinutes: 1440, description: "Car service" };
        const service = createNote("2026-12-20 10:00 notifyBeforeStart=1d | Car service");
        const raisedAtMs = Date.UTC(2026, 11, 19, 8, 0);
        const [ card ] = raise(service, raisedAtMs);
        const afterMs = raisedAtMs + 6 * MINUTE;
        answer(() => dismissCard(refOf(card), {}, user(raisedAtMs + 5 * MINUTE)));
        vi.setSystemTime(afterMs);
        expect(outlookOf(definitionsOf(service)[0], afterMs)).toBe("dismissed");
        const same = answer(() => createReminderEntry(service.noteId, fields));
        expect(outlookOf(same.definition, afterMs)).toBe("dismissed");
        const reworded = answer(() => createReminderEntry(service.noteId,
            { ...fields, description: "Service the car" }));
        expect(service.getOwnedLabelValue("reminder"))
            .toBe("2026-12-20 10:00 notifyBeforeStart=1d | Service the car");
        expect(outlookOf(reworded.definition, afterMs)).toBe("dismissed");
        expect(readState(service.noteId, keyOf(card))?.kind).toBe("dismissed");

        vi.setSystemTime(NOW);
        const ahead = createNote("2026-12-20 10:00");
        expect(outlookOf(definitionsOf(ahead)[0], NOW)).toBe("scheduled");
        const snoozed = createNote("2026-12-14 09:00 | Snoozed");
        const [ snoozedCard ] = raise(snoozed);
        answer(() => snoozeCard(refOf(snoozedCard), { duration: "1h" }, user(NOW)));
        expect(outlookOf(definitionsOf(snoozed)[0], NOW + MINUTE)).toBe("scheduled");
        // Its lead time passed at 09:00, so the service raises it at once.
        const early = createNote("2026-12-15 09:00 notifyBeforeStart=1d");
        expect(outlookOf(definitionsOf(early)[0], NOW)).toBe("scheduled");
    });

    it("says that a card waits, also after a call with the reminder's own value", () => {
        const note = createNote("2026-12-14 09:00");
        const [ card ] = raise(note);
        expect(outlookOf(definitionsOf(note)[0], NOW)).toBe("waiting");
        const { definition } = answer(() => createReminderEntry(note.noteId,
            { startDate: "2026-12-14", startTime: "09:00" }, { source: "program", nowMs: NOW }));
        expect(outlookOf(definition, NOW)).toBe("waiting");

        // A state from another device covers the card, which the service demotes next.
        answer(() => writeState(note.noteId, { key: keyOf(card), ...stateOf("dismissed", NOW,
            null) }));
        expect(parseTag(cardsOf(note)[0]).form).toBe("due");
        expect(outlookOf(definition, NOW)).toBe("dismissed");
    });

    it("says that a reminder written after its time is past, also after a program's call", () => {
        // Written at 06:00, an hour after its time.
        const note = createNote("2026-12-14 05:00");
        expect(outlookOf(definitionsOf(note)[0], NOW)).toBe("past");
        const { definition } = answer(() => createReminderEntry(note.noteId,
            { startDate: "2026-12-14", startTime: "05:00" }, { source: "program", nowMs: NOW }));
        expect(outlookOf(definition, NOW)).toBe("past");
    });

    it("puts a category that is off in place of scheduled, and a missing zone before all", () => {
        const ahead = createNote("2026-12-20 10:00");
        const waiting = createNote("2026-12-14 09:00");
        raise(waiting);
        const dismissed = createNote("2026-12-14 09:00 | Dismissed");
        const [ card ] = raise(dismissed);
        answer(() => dismissCard(refOf(card), {}, user(NOW)));
        const past = createNote("2026-12-14 05:00");
        const outlooks = () => [ ahead, waiting, dismissed, past ]
            .map((note) => outlookOf(definitionsOf(note)[0], NOW));
        expect(outlooks()).toEqual([ "scheduled", "waiting", "dismissed", "past" ]);

        getContext().init(() => setOptions({ notificationDisabledCategories: "[\"reminder\"]" }));
        expect(outlooks()).toEqual([ "reminders-off", "waiting", "dismissed", "past" ]);
        for (const zone of [ "", "Mars/Olympus" ]) {
            getContext().init(() => setOptions({ reminderTimeZone: zone }));
            expect(outlooks()).toEqual(Array(4).fill("no-time-zone"));
        }
    });
});

describe("listPendingSnoozes", () => {
    it("lists a snooze that left no entry, with the reminder's text", () => {
        const note = createNote("2026-12-14 09:00 | Pay the bill");
        const [ card ] = raise(note);
        getContext().init(() => setOptions({ notificationDisabledCategories: "[\"reminder\"]" }));
        answer(() => snoozeCard(refOf(card), { duration: "1h" }, program(NOW)));
        expect(cardsOf(note)).toEqual([]);
        expect(readCard(card.id, { nowMs: NOW })).toBeNull();
        expect(pendingSnoozesAt(NOW + MINUTE)).toEqual([ { id: card.id, noteId: note.noteId,
            reminderClass: "reminder", occurrence: "2026-12-14T09:00", untilMs: NOW + HOUR,
            description: "Pay the bill" } ]);
    });

    it("lists a snooze that only a stored entry repeats, as another device demoted the card", () => {
        const note = createNote("2026-12-14 09:00 | Synced");
        const [ card ] = raise(note);
        raiseTagged(note, card, DUE + 1, { form: "snoozed", untilMs: NOW + HOUR, atMs: NOW });
        expect(countStates(note.noteId)).toBe(0);
        expect(pendingSnoozesAt(NOW)).toMatchObject([ { id: card.id, untilMs: NOW + HOUR,
            description: "Synced" } ]);
    });

    it("gives the reminder's text, not the entry's, and the default one for a protected note",
        () => {
            const note = createNote("2026-12-14 09:00 | Pay the bill");
            const [ card ] = raise(note);
            answer(() => snoozeCard(refOf(card), { duration: "1h" }, user(NOW)));
            expect(parseContent(cardsOf(note)[0].content)?.description)
                .toMatch(/^Snoozed until /u);
            expect(pendingSnoozesAt(NOW)).toMatchObject([ { description: "Pay the bill" } ]);
            note.isProtected = true;
            try {
                expect(pendingSnoozesAt(NOW)).toMatchObject([ {
                    description: expect.stringMatching(/^Scheduled for Dec 14, 2026/u) } ]);
            } finally {
                note.isProtected = false;
            }
        });

    it("ends a snooze of a repeating reminder at its next date, whose card waits instead", () => {
        // 14 December 2026 is a Monday.
        const note = createNote("2026-12-14 09:00 RRULE:FREQ=DAILY | Daily");
        const [ card ] = raise(note);
        answer(() => snoozeCard(refOf(card), { duration: "2d" }, user(NOW)));
        expect(pendingSnoozesAt(Date.UTC(2026, 11, 14, 10, 0))).toMatchObject([
            { occurrence: "2026-12-14T09:00", untilMs: NOW + 2 * DAY } ]);

        const tuesday = DUE + DAY;
        raise(note, tuesday);
        expect(readCard(card.id, { nowMs: tuesday }))
            .toMatchObject({ occurrence: "2026-12-15T09:00", isWaiting: true });
        expect(pendingSnoozesAt(tuesday)).toEqual([]);
    });

    it("leaves out a snooze that ended, a Dismiss, a removed reminder, and all without a zone",
        () => {
            const snooze = (reminder: string, duration: string) => {
                const note = createNote(reminder);
                const [ card ] = raise(note);
                answer(() => snoozeCard(refOf(card), { duration }, user(NOW)));
                return note.noteId;
            };
            snooze("2026-12-14 09:00 | Ended", "10m");
            const removed = snooze("2026-12-14 09:00 | Removed", "1h");
            const kept = snooze("2026-12-14 09:00 -> 10:00 | Kept", "1h");
            const dismissed = createNote("2026-12-14 09:00 | Dismissed");
            const [ dismissedCard ] = raise(dismissed);
            answer(() => dismissCard(refOf(dismissedCard), {}, user(NOW)));
            getContext().init(() => becca.getNoteOrThrow(removed).getOwnedLabels("reminder")[0]
                .markAsDeleted());
            // A second reminder of the note, which nobody answered.
            getContext().init(() => becca.getNoteOrThrow(kept)
                .addLabel("reminder", "2026-12-15 09:00 | Later"));
            // A note in the hidden subtree has no reminders, even with a snooze in its state.
            const hidden = getContext().init(() => notes.createNewNote({ parentNoteId: "_hidden",
                title: "Hidden", content: "", type: "text", ignoreForbiddenParents: true }).note);
            getContext().init(() => {
                hidden.addLabel("reminder", "2026-12-14 09:00");
                writeState(hidden.noteId, { key: "hiddenKey001", ...stateOf("snoozed", NOW,
                    NOW + HOUR) });
            });
            fillNotificationStore(1, NOW);

            expect(pendingSnoozesAt(NOW + 11 * MINUTE)).toMatchObject([ { noteId: kept,
                description: "Kept" } ]);
            getContext().init(() => setOptions({ reminderTimeZone: "" }));
            expect(pendingSnoozesAt(NOW + 11 * MINUTE)).toEqual([]);
        });
});

describe("readReminderStatuses", () => {
    it("gives the status of a reminder with the time it is set to", () => {
        // A day ahead of 10:00 on 20 December.
        const ahead = createNote("2026-12-20 10:00 notifyBeforeStart=1d");
        const waiting = createNote("2026-12-14 09:00");
        raise(waiting);
        const snoozed = createNote("2026-12-14 09:00 | Snoozed");
        answer(() => snoozeCard(refOf(raise(snoozed)[0]), { duration: "1h" }, user(NOW)));
        const dismissed = createNote("2026-12-14 09:00 | Dismissed");
        answer(() => dismissCard(refOf(raise(dismissed)[0]), {}, user(NOW)));
        const daily = createNote("2026-12-14 09:00 RRULE:FREQ=DAILY");
        answer(() => dismissCard(refOf(raise(daily)[0]), {}, user(NOW)));
        // The parent has no start date, and passes its longhand to the event below it.
        const calendar = createLabeled([ [ "reminder", "", true ] ]);
        const event = createLabeled([ [ "startDate", "2026-12-16" ], [ "startTime", "18:30" ] ],
            calendar.noteId);
        const all = [ ahead, waiting, snoozed, dismissed, daily, calendar, event ];
        const reminderClass = "reminder";
        const scheduledAt = (timeMs: number) =>
            ({ status: "scheduled", reminderClass, timeMs, untilMs: null });

        expect(statusesAt(all, NOW + MINUTE)).toEqual({
            [ahead.noteId]: scheduledAt(Date.UTC(2026, 11, 19, 8, 0)),
            [waiting.noteId]: { status: "due", reminderClass, timeMs: DUE, untilMs: null },
            [snoozed.noteId]: { status: "snoozed", reminderClass, timeMs: DUE,
                untilMs: NOW + HOUR },
            [dismissed.noteId]: { status: "dismissed", reminderClass, timeMs: DUE, untilMs: null },
            // A repeating reminder that was dismissed waits for its next date.
            [daily.noteId]: scheduledAt(DUE + DAY),
            [event.noteId]: scheduledAt(Date.UTC(2026, 11, 16, 16, 30))
        });

        // Back from its snooze, the reminder is due at its own time again.
        expect(statusesAt([ snoozed ], NOW + HOUR)).toEqual({ [snoozed.noteId]:
            { status: "due", reminderClass, timeMs: DUE, untilMs: null } });
        expect(statusesAt([ daily ], DUE + DAY)).toEqual({ [daily.noteId]:
            { status: "due", reminderClass, timeMs: DUE + DAY, untilMs: null } });
    });

    it("shows the first status of a note's reminders, and of one status the nearest to now", () => {
        const ahead = createLabeled([ [ "reminder", "2026-12-20 10:00" ],
            [ "reminder", "2026-12-18 08:00" ], [ "reminder", "2026-12-19 08:00" ] ]);
        const waiting = createLabeled([ [ "reminder", "2026-12-20 10:00" ],
            [ "reminder", "2026-12-14 08:00" ], [ "reminder", "2026-12-14 09:00" ],
            [ "reminder", "2026-12-21 10:00" ] ]);
        const snoozed = createLabeled([ [ "reminder", "2026-12-14 08:00" ],
            [ "reminder", "2026-12-14 09:00" ], [ "reminder", "2026-12-20 10:00" ] ]);
        const snoozedCards = raise(snoozed);
        answer(() => snoozeCard(refOf(cardAt(snoozedCards, "2026-12-14T08:00")),
            { duration: "30m" }, user(NOW)));
        answer(() => snoozeCard(refOf(cardAt(snoozedCards, "2026-12-14T09:00")),
            { duration: "1h" }, user(NOW)));
        const waitingAndSnoozed = createLabeled([ [ "reminder", "2026-12-14 08:00" ],
            [ "reminder", "2026-12-14 09:00" ] ]);
        answer(() => snoozeCard(refOf(cardAt(raise(waitingAndSnoozed), "2026-12-14T08:00")),
            { duration: "30m" }, user(NOW)));
        const dismissed = createLabeled([ [ "reminder", "2026-12-14 08:00" ],
            [ "reminder", "2026-12-14 09:00" ] ]);
        const dismissedAndAhead = createLabeled([ [ "reminder", "2026-12-14 09:00" ],
            [ "reminder", "2026-12-20 10:00" ] ]);
        for (const card of [ ...raise(dismissed), ...raise(dismissedAndAhead) ]) {
            answer(() => dismissCard(refOf(card), {}, user(NOW)));
        }
        const twentieth = Date.UTC(2026, 11, 20, 8, 0);

        const all = [ ahead, waiting, snoozed, waitingAndSnoozed, dismissed, dismissedAndAhead ];
        const reminderClass = "reminder";
        expect(statusesAt(all, NOW + MINUTE)).toEqual({
            // The earliest time ahead, the latest one that came, the snooze that ends first.
            [ahead.noteId]: { status: "scheduled", reminderClass,
                timeMs: Date.UTC(2026, 11, 18, 6, 0), untilMs: null },
            [waiting.noteId]: { status: "due", reminderClass, timeMs: DUE, untilMs: null },
            [snoozed.noteId]: { status: "snoozed", reminderClass, timeMs: DUE - HOUR,
                untilMs: NOW + 30 * MINUTE },
            [waitingAndSnoozed.noteId]: { status: "due", reminderClass, timeMs: DUE,
                untilMs: null },
            [dismissed.noteId]: { status: "dismissed", reminderClass, timeMs: DUE, untilMs: null },
            [dismissedAndAhead.noteId]: { status: "scheduled", reminderClass, timeMs: twentieth,
                untilMs: null }
        });
    });

    it("leaves out reminders that are off or never notified, skipped notes, and all without a zone",
        () => {
            const off = createNote("off");
            // Written at 06:00, an hour after its time.
            const past = createNote("2026-12-14 05:00");
            const optedOut = createLabeled([ [ "startDate", "2026-12-20" ], [ "reminder", "" ],
                [ "reminder", "off" ] ]);
            const archived = createLabeled([ [ "reminder", "2026-12-20 10:00" ],
                [ "archived", "" ] ]);
            const ahead = createNote("2026-12-20 10:00");
            const all = [ off, past, optedOut, archived, ahead ];

            expect(Object.keys(statusesAt(all, NOW))).toEqual([ ahead.noteId ]);
            expect(getContext().init(() => readReminderStatuses([ "unknownNote1" ])).size)
                .toBe(0);
            getContext().init(() => setOptions({ reminderTimeZone: "" }));
            expect(statusesAt(all, NOW)).toEqual({});
        });
});

describe("readNoteAnswers", () => {
    it("gives a Dismiss until a later date comes, and a snooze until it ends", () => {
        const dismissed = createNote("2026-12-14 09:00 | Dismissed");
        answer(() => dismissCard(refOf(raise(dismissed)[0]), {}, user(NOW)));
        const snoozed = createNote("2026-12-14 09:00 | Snoozed");
        answer(() => snoozeCard(refOf(raise(snoozed)[0]), { duration: "1h" }, user(NOW)));
        const daily = createNote("2026-12-14 09:00 RRULE:FREQ=DAILY | Daily");
        answer(() => dismissCard(refOf(raise(daily)[0]), {}, user(NOW)));
        const labelOf = (note: BNote) => note.getOwnedLabels("reminder")[0].attributeId;
        const at = { notifyBefore: "start", occurrence: "2026-12-14T09:00" };

        expect(noteAnswersAt(dismissed, NOW + MINUTE)).toEqual([
            { attributeId: labelOf(dismissed), answer: "dismissed", ...at } ]);
        expect(noteAnswersAt(snoozed, NOW + MINUTE)).toEqual([ { attributeId: labelOf(snoozed),
            answer: "snoozed", until: formatUtcDateTime(NOW + HOUR), ...at } ]);
        expect(noteAnswersAt(daily, NOW + MINUTE)).toMatchObject([ { answer: "dismissed" } ]);

        // The card comes back at the end of the snooze, and the daily one at its next date.
        expect(noteAnswersAt(snoozed, NOW + HOUR)).toEqual([]);
        expect(noteAnswersAt(daily, DUE + DAY)).toEqual([]);
        expect(noteAnswersAt(dismissed, DUE + DAY)).toHaveLength(1);
    });

    it("gives the longhand no label, and nothing for an unanswered note or without a zone", () => {
        const event = createLabeled([ [ "startDate", "2026-12-14" ], [ "startTime", "09:00" ],
            [ "reminder", "" ] ]);
        answer(() => dismissCard(refOf(raise(event)[0]), {}, user(NOW)));
        const unanswered = createNote("2026-12-14 09:00");
        raise(unanswered);

        expect(noteAnswersAt(event, NOW)).toEqual([ { attributeId: null, notifyBefore: "start",
            answer: "dismissed", occurrence: "2026-12-14T09:00" } ]);
        expect(noteAnswersAt(unanswered, NOW)).toEqual([]);
        expect(getContext().init(() => readNoteAnswers("unknownNote1"))).toEqual([]);
        getContext().init(() => setOptions({ reminderTimeZone: "" }));
        expect(noteAnswersAt(event, NOW)).toEqual([]);
    });
});

describe("the reminders of a closed task", () => {
    /** A task due on 14 December, whose card waits, closed or moved on at 09:20. */
    function createTask(recurrence = "") {
        const task = createLabeled([ [ "due", "" ], [ "dueDate", "2026-12-14" ],
            [ "due:askForReschedule", "" ],
            ...(recurrence ? [ [ "taskRecurrence", recurrence ] as const ] : []) ]);
        return { task, card: raise(task)[0] };
    }

    function close(task: BNote, state = "done") {
        vi.setSystemTime(NOW + MINUTE);
        getContext().init(() => task.setLabel("taskState", state));
    }

    it("are suppressed for the outlook, but for the next date of a repeating due date", () => {
        const { task } = createTask();
        const { task: weekly } = createTask("RRULE:FREQ=WEEKLY");
        const event = createNote("2026-12-14 09:00 RRULE:FREQ=WEEKLY");
        const ahead = createLabeled([ [ "due", "2026-12-20" ] ]);
        for (const note of [ task, weekly, event, ahead ]) {
            close(note, "cancelled");
        }
        const outlooks = [ task, weekly, event, ahead ].map((note) =>
            outlookOf(definitionsOf(note)[0], NOW + 2 * MINUTE));
        expect(outlooks).toEqual([ "suppressed", "scheduled", "suppressed", "suppressed" ]);
        getContext().init(() =>
            setOptions({ notificationDisabledCategories: "[\"reminder\"]" }));
        expect(outlookOf(definitionsOf(weekly)[0], NOW + 2 * MINUTE)).toBe("reminders-off");
        expect(outlookOf(definitionsOf(task)[0], NOW + 2 * MINUTE)).toBe("suppressed");
    });

    it("have no pending snooze of a silent date", () => {
        const { task, card } = createTask();
        answer(() => snoozeCard(refOf(card), { duration: "1h" }, user(NOW)));
        expect(pendingSnoozesAt(NOW + MINUTE)).toMatchObject([ { noteId: task.noteId,
            reminderClass: "due", occurrence: "2026-12-14" } ]);
        close(task);
        expect(pendingSnoozesAt(NOW + 2 * MINUTE)).toEqual([]);
        vi.setSystemTime(NOW + 10 * MINUTE);
        getContext().init(() => task.removeLabel("taskState"));
        expect(pendingSnoozesAt(NOW + 11 * MINUTE)).toHaveLength(1);
    });

    it("say so in the answers of a note, for each of its reminders", () => {
        const { task, card } = createTask();
        const label = getContext().init(() => task.addLabel("due", "2026-12-20 | Label"));
        expect(noteAnswersAt(task, NOW)).toEqual([]);
        answer(() => dismissCard(refOf(card), {}, user(NOW)));
        expect(noteAnswersAt(task, NOW + 1000)).toEqual([ { attributeId: null, class: "due",
            notifyBefore: "start", answer: "dismissed", occurrence: "2026-12-14" } ]);
        close(task);
        expect(noteAnswersAt(task, NOW + 2 * MINUTE)).toEqual([
            { attributeId: null, class: "due", notifyBefore: "start", answer: "suppressed" },
            { attributeId: label.attributeId, class: "due", notifyBefore: "start",
                answer: "suppressed" }
        ]);

        // A series goes on, so it has the answer of its dates.
        const { task: weekly } = createTask("RRULE:FREQ=WEEKLY");
        close(weekly);
        expect(noteAnswersAt(weekly, NOW + 2 * MINUTE)).toEqual([]);
    });

    it("have no answer in a snooze that will not return, and the one in a Dismiss before", () => {
        const { task: snoozed, card } = createTask("RRULE:FREQ=WEEKLY");
        const { task: dismissed, card: other } = createTask("RRULE:FREQ=WEEKLY");
        // The answers of another device, whose cards are still live here.
        const answerOf = (row: BNotification, state: Omit<ReminderState, "key" | "occurrence">) =>
            writeState(row.noteId ?? "", { key: keyOf(row), occurrence: "2026-12-14", ...state });
        getContext().init(() => {
            answerOf(card, { kind: "snoozed", answeredMs: DUE, atMs: NOW, untilMs: NOW + DAY });
            answerOf(other, { kind: "dismissed", answeredMs: DUE, atMs: NOW, untilMs: null });
        });
        const at = { nowMs: NOW + 2 * MINUTE };
        expect(readCard(card.id, at)).toMatchObject({ isWaiting: false, answer: "snoozed" });
        expect(noteAnswersAt(snoozed, at.nowMs)).toMatchObject([ { answer: "snoozed" } ]);
        close(snoozed);
        close(dismissed);
        expect(readCard(card.id, at)).toMatchObject({ isWaiting: false });
        expect(readCard(card.id, at)).not.toHaveProperty("answer");
        expect(noteAnswersAt(snoozed, at.nowMs)).toEqual([]);
        expect(readCard(other.id, at)).toMatchObject({ isWaiting: false, answer: "dismissed" });
        expect(noteAnswersAt(dismissed, at.nowMs)).toMatchObject([ { answer: "dismissed" } ]);
    });

    it("take no Snooze and no new date of a card that counts no more, and a plain Dismiss", () => {
        const { task: closed, card: closedCard } = createTask();
        close(closed);
        const { task: moved, card: movedCard } = createTask("RRULE:FREQ=WEEKLY");
        getContext().init(() => {
            moved.setLabel("taskSeries",
                "2026-12-14 RRULE:FREQ=WEEKLY 2026-12-21 RRULE:FREQ=WEEKLY");
            moved.setLabel("dueDate", "2026-12-21");
        });
        // After an Undo, the last date of the rule is again the one before the card's.
        const { task: undone, card: undoneCard } = createTask("RRULE:FREQ=DAILY;COUNT=1");
        getContext().init(() => {
            undone.setLabel("taskSeries", "2026-12-14 RRULE:FREQ=DAILY;COUNT=1 "
                + "2026-12-13 RRULE:FREQ=DAILY;COUNT=1");
            undone.setLabel("dueDate", "2026-12-13");
        });
        for (const [ task, card ] of [
            [ closed, closedCard ], [ moved, movedCard ], [ undone, undoneCard ]
        ] as const) {
            const before = tableState();
            for (const context of [ user(NOW + 2 * MINUTE), program(NOW + 2 * MINUTE) ]) {
                expect(answer(() => snoozeCard(refOf(card), { duration: "1h" }, context)))
                    .toEqual({ outcome: "not-waiting", isRetired: true });
                expect(answer(() => dismissCard(refOf(card), { start: "2026-12-30" }, context)))
                    .toMatchObject({ outcome: "not-waiting" });
            }
            expect(answer(() => dismissCard(refOf(card), {}, program(NOW + 2 * MINUTE))))
                .toMatchObject({ outcome: "not-waiting" });
            expect(tableState()).toEqual(before);
            expect(readCard(card.id, { nowMs: NOW + 2 * MINUTE }))
                .toMatchObject({ class: "due", isWaiting: false });
            expect(readCardPrompt(card.id, { nowMs: NOW + 2 * MINUTE }))
                .toMatchObject({ class: "due", asksForReschedule: false });

            // The user's Dismiss leaves the entry, as for any card that the panel still shows.
            expect(answer(() => dismissCard(refOf(card), {}, user(NOW + 3 * MINUTE))))
                .toMatchObject({ outcome: "answered" });
            expect(cardsOf(task).map((entry) => parseTag(entry).form)).toEqual([ "dismissed" ]);
        }
    });

    it("ask for a new due date with one field, which moves the task and keeps its other labels",
        () => {
            const { task, card } = createTask();
            getContext().init(() => task.setLabel("dueTime", "17:00"));
            // Another due time is another notification.
            const [ timed ] = raise(task, Date.UTC(2026, 11, 14, 15, 0))
                .filter(({ id }) => id !== card.id);
            const at = Date.UTC(2026, 11, 14, 15, 1);
            expect(readCardPrompt(timed.id, { nowMs: at })).toEqual({ class: "due", snooze: "10m",
                asksForReschedule: true, isEntryDate: true, start: "2026-12-14 17:00" });
            expect(codeOf(() => dismissCard(refOf(timed),
                { start: "2026-12-20", end: "2026-12-21" }, user(at)))).toBe("invalid-input");
            expect(answer(() => dismissCard(refOf(timed), { start: "2026-12-20 18:30" },
                user(at)))).toMatchObject({ outcome: "answered" });
            expect(datesOf(task)).toMatchObject({ dueDate: "2026-12-20", dueTime: "18:30", due: "",
                "due:askForReschedule": "" });
            expect(definitionsOf(task).map(({ start }) => start)).toEqual([ "2026-12-20T18:30" ]);
        });
});

describe("a note with an event and a due date", () => {
    /** An event on 14 December and a task due on that day, each of which asks for a new date. */
    function createBoth() {
        return createLabeled([ [ "startDate", "2026-12-14" ], [ "endDate", "2026-12-15" ],
            [ "reminder", "" ], [ "reminder:askForReschedule", "" ], [ "dueDate", "2026-12-14" ],
            [ "due", "" ], [ "due:askForReschedule", "" ], [ "due:notifyBeforeStart", "5m" ] ]);
    }

    function cardOf(note: BNote, reminderClass: string, cards = raise(note)) {
        const keys = definitionsOf(note).filter((definition) =>
            definition.reminderClass === reminderClass).map(({ key }) => key);
        const card = cards.find((row) => keys.includes(keyOf(row)));
        if (!card) {
            throw new Error(`The note has no card of ${reminderClass}.`);
        }
        return card;
    }

    it("moves the dates of the answered one alone, whose notifications stay with it", () => {
        for (const [ reminderClass, moved, kept ] of [
            [ "reminder", { startDate: "2026-12-20", endDate: "2026-12-21" },
                { dueDate: "2026-12-14" } ],
            [ "due", { dueDate: "2026-12-20" },
                { startDate: "2026-12-14", endDate: "2026-12-15" } ]
        ] as const) {
            const note = createBoth();
            const card = cardOf(note, reminderClass);
            expect(readCardPrompt(card.id, { nowMs: NOW }), reminderClass)
                .toMatchObject({ class: reminderClass, asksForReschedule: true });
            expect(answer(() => dismissCard(refOf(card), { start: "2026-12-20" }, user(NOW))))
                .toMatchObject({ outcome: "answered" });
            expect(datesOf(note), reminderClass).toMatchObject({ ...moved, ...kept });
            // The other one still waits for its answer.
            const other = reminderClass === "due" ? "reminder" : "due";
            expect(readCard(cardOf(note, other, cardsOf(note)).id, { nowMs: NOW }), other)
                .toMatchObject({ class: other, isWaiting: true });
        }
    });

    it("asks at the last notification of each, whenever the other one notifies", () => {
        // The event reminds of its end alone, a week before the task is due.
        const note = createLabeled([ [ "startDate", "2026-12-13" ], [ "endDate", "2026-12-14" ],
            [ "reminder", "" ], [ "reminder:askForReschedule", "" ],
            [ "reminder:notifyBeforeStart", "off" ], [ "reminder:notifyBeforeEnd", "on" ],
            [ "dueDate", "2026-12-21" ], [ "due", "" ] ]);
        expect(readCardPrompt(cardOf(note, "reminder").id, { nowMs: NOW }))
            .toMatchObject({ class: "reminder", asksForReschedule: true });
    });

    it("takes a new date while no other note can read the dates of its own class", () => {
        const note = createLabeled([ [ "startDate", "2026-12-14", true ],
            [ "dueDate", "2026-12-14" ], [ "reminder", "" ], [ "reminder:askForReschedule", "" ],
            [ "due", "" ], [ "due:askForReschedule", "" ] ]);
        createLabeled([], note.noteId);
        const cards = raise(note);
        const asksOf = (reminderClass: string) => readCardPrompt(
            cardOf(note, reminderClass, cards).id, { nowMs: NOW }).asksForReschedule;
        expect([ asksOf("reminder"), asksOf("due") ]).toEqual([ false, true ]);

        const [ startDate ] = note.getOwnedLabels("startDate");
        const [ dueDate ] = note.getOwnedLabels("dueDate");
        getContext().init(() => {
            startDate.isInheritable = false;
            startDate.save();
            dueDate.isInheritable = true;
            dueDate.save();
        });
        expect([ asksOf("reminder"), asksOf("due") ]).toEqual([ true, false ]);
    });
});

/** A note with a `#reminder` written at `writtenAtMs`. The clock goes back after. */
function createNote(reminder: string, writtenAtMs = WRITTEN): BNote {
    return createReminderNote(reminder, { writtenAtMs });
}

/**
 * A note under `parentNoteId` with the labels given, each `[ name, value, isInheritable ]`,
 * written before the due time. The clock moves on to `NOW` after.
 */
function createLabeled(
    labels: (readonly [ string, string ] | readonly [ string, string, boolean ])[],
    parentNoteId = "root"
): BNote {
    vi.setSystemTime(WRITTEN);
    const note = getContext().init(() => {
        const { note: created } = notes.createNewNote({
            parentNoteId, title: "Labeled", content: "", type: "text"
        });
        for (const [ name, value, isInheritable = false ] of labels) {
            created.addLabel(name, value, isInheritable);
        }
        return created;
    });
    vi.setSystemTime(NOW);
    return note;
}

/** An event from 09:00 to 10:00 whose start date and end date are one label, `#date`. */
function createSharedLabel() {
    return createLabeled([ [ "calendar:startDate", "date" ], [ "calendar:endDate", "date" ],
        [ "date", "2026-12-14" ], [ "startTime", "09:00" ], [ "endTime", "10:00" ],
        [ "reminder", "" ], [ "reminder:askForReschedule", "" ] ]);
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
        entry.setLabel("calendar:startDate", "deadline");
        entry.setLabel("deadline", "2026-12-14");
        entry.addLabel("reminder", "");
        entry.addLabel("reminder:askForReschedule", "");
        entry.addLabel("reminder:notifyBeforeStart", "0m");
        entry.addLabel("reminder:notifyBeforeStart", "1h");
        return { entry, template };
    });
    vi.setSystemTime(NOW);
    return created;
}

/** Raises the current occurrence of each reminder of a note, as the commit does. */
function raise(note: BNote, nowMs = NOW) {
    return raiseReminderCards(note, { zone: ZONE, nowMs });
}

/** A live card of a key that the note does not define, as another device raised it. */
function raiseForeignCard(
    note: Pick<BNote, "noteId">, raisedAtMs: number,
    { id = `${REMINDER_PRODUCER_NAME}:foreignCard000000001`, key = "zzzzzzzzzzzz",
        tag = { form: "due" }, producer = REMINDER_PRODUCER_NAME }: { id?: string; key?: string;
        tag?: TagForm; producer?: string } = {}
) {
    vi.setSystemTime(NOW);
    getContext().init(() => getNotificationService().create({
        id, raisedAt: formatUtcDateTime(raisedAtMs), noteId: note.noteId,
        tag: formatReminderTag({ ...tag, key, occurrence: "2026-12-14T09:00" }),
        category: "reminder", type: "persistent", attentionLevel: "high"
    }, { kind: "built-in", name: producer }));
    return becca.notifications[getNotificationId(id, raisedAtMs)];
}

/** A generation of a card's ID with a tag of the given form, as the commit or a peer writes it. */
function raiseTagged(note: BNote, card: BNotification, raisedAtMs: number, tag: TagForm) {
    return raiseForeignCard(note, raisedAtMs, { id: card.id, key: keyOf(card), tag });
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

/** The edge and the lead time of a definition, such as `end 0m`. */
function describeDefinition({ edge, schedule }: ReminderDefinition) {
    return `${edge} ${formatReminderDuration(schedule.leadTime)}`;
}

/** The edge and the lead time of the reminder of a card. */
function describeCardOf(note: BNote, card: BNotification) {
    const definition = definitionsOf(note).find(({ notificationId }) => notificationId === card.id);
    return definition ? describeDefinition(definition) : "none";
}

/** The card of the longhand reminder of a lead time, in minutes. */
function cardOfLead(note: BNote, cards: BNotification[], leadMinutes: number) {
    const definition = definitionsOf(note).find(({ shorthandAttributeId, schedule }) =>
        shorthandAttributeId === null
        && schedule.leadTime.days * 24 * 60 + schedule.leadTime.minutes === leadMinutes);
    const card = cards.find(({ id }) => id === definition?.notificationId);
    if (!card) {
        throw new Error(`No card of the reminder ${leadMinutes} minutes ahead.`);
    }
    return card;
}

function definitionsOf(note: BNote) {
    return readReminderDefinitions(note, ZONE);
}

/** The generations of the producer about a note, oldest first. */
function cardsOf(note: BNote) {
    return getReminderGenerations(note);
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

/** The labels that a note owns, without the states of its reminders. */
function datesOf(note: BNote) {
    const labels = labelsOf(note);
    delete labels["reminder:state"];
    return labels;
}

/**
 * What an answer can write: the newest entity change, which every write of a synced row adds, and
 * the rows of the tables that it writes.
 */
function tableState() {
    return {
        change: getSql().getValue("SELECT MAX(id) FROM entity_changes"),
        attributes: getSql().getValue("SELECT COUNT(*) FROM attributes WHERE isDeleted = 0"),
        notifications: getSql().getValue("SELECT COUNT(*) FROM notifications"),
        marks: getSql().getValue("SELECT COUNT(*) FROM notification_marks")
    };
}

function countStates(noteId: string) {
    return getSql().getValue(/*sql*/`SELECT COUNT(*) FROM attributes
        WHERE noteId = ? AND name = 'reminder:state' AND isDeleted = 0`, [ noteId ]);
}

/** A label in a walked list. */
function row(noteId: string, name: string, value: string, attributeId = `${noteId}-${name}`):
    ReminderRow {
    return {
        attribute: { attributeId, noteId, type: "label", name, value, position: 0,
            isInheritable: false, utcDateModified: undefined },
        sinceMs: 0
    };
}

function stateOf(kind: ReminderState["kind"], atMs: number, untilMs: number | null) {
    return { occurrence: "2026-12-14T09:00", kind, answeredMs: DUE, untilMs, atMs };
}

function refOf(card: BNotification | undefined) {
    if (!card) {
        throw new Error("There is no card to answer.");
    }
    return toCardRef(card.id, card.raisedAt);
}

function keyOf(card: BNotification) {
    return parseReminderTag(card.tag ?? "")?.key ?? "";
}

function parseTag(card: BNotification) {
    const tag = parseReminderTag(card.tag ?? "");
    if (!tag) {
        throw new Error("The generation has no tag of a reminder.");
    }
    return tag;
}

function outlookOf(definition: ReminderDefinition | undefined, nowMs: number) {
    if (!definition) {
        throw new Error("The note has no reminder.");
    }
    return getContext().init(() => readRaiseOutlook(definition, { nowMs }));
}

function pendingSnoozesAt(nowMs: number) {
    return getContext().init(() => listPendingSnoozes({ nowMs }));
}

function noteAnswersAt(note: BNote, nowMs: number) {
    return getContext().init(() => readNoteAnswers(note.noteId, { nowMs }));
}

/** The status of each note's reminders at a time, as an object by note ID. */
function statusesAt(notesToRead: BNote[], nowMs: number) {
    const noteIds = notesToRead.map(({ noteId }) => noteId);
    return Object.fromEntries(getContext().init(() => readReminderStatuses(noteIds, { nowMs })));
}

/** The card of an occurrence, such as `2026-12-14T09:00`, among the cards of a note. */
function cardAt(cards: BNotification[], occurrence: string) {
    return cards.find((card) => parseTag(card).occurrence === occurrence);
}

function user(nowMs: number): AnswerContext {
    return { source: "user", nowMs };
}

/** The port of a core channel of the actor, removed after the test. */
function connectPort(actor: CoreChannelActor) {
    const ports: BackendNotificationPort[] = [];
    removers.push(registerCoreChannel({
        id: `spec:${actor}`, actor, text: "public",
        connect: (port) => {
            ports.push(port);
        }
    }));
    return ports[0];
}

/** The generation of a card that the view of a port shows now. */
function findShown(port: BackendNotificationPort, card: BNotification) {
    return findShownAt(port, card, NOW);
}

/** The generation of a card that the view of a port shows at a time. */
function findShownAt(port: BackendNotificationPort, card: BNotification, nowMs: number) {
    const shown = getContext().init(() => port.find(card.id, { nowMs }));
    if (!shown) {
        throw new Error("The view shows no generation of the card.");
    }
    return shown;
}

function program(nowMs: number): AnswerContext {
    return { source: "program", nowMs };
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
