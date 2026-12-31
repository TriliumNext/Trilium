import { REMINDER_PRODUCER_NAME } from "@triliumnext/commons";
import {
    formatReminderTag,
    parseReminderTag
} from "@triliumnext/commons/src/lib/reminders/tags.js";
import { getReminderZone } from "@triliumnext/commons/src/lib/reminders/zone.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import becca from "../../becca/becca.js";
import type BNote from "../../becca/entities/bnote.js";
import BNotification from "../../becca/entities/bnotification.js";
import { clearTables, deleteReminderNotes } from "../../test/notification_fixtures.js";
import { getReminderGenerations } from "../../test/reminder_cards.js";
import { getContext } from "../context.js";
import { getLog } from "../log.js";
import {
    formatUtcDateTime,
    getNotificationId,
    NotificationError,
    parseContent
} from "../notifications/model.js";
import NotificationService from "../notifications/service.js";
import * as store from "../notifications/store.js";
import notes from "../notes.js";
import protectedSessionService from "../protected_session.js";
import { getSql } from "../sql/index.js";
import { encodeUtf8 } from "../utils/binary.js";
import {
    commitReminder, type CommitEnvironment, type CommitTarget, readScheduleFacts
} from "./commit.js";
import { readNoteReminders } from "./definitions.js";
import { getStateAttributeId } from "./identity.js";
import { readMarks, writeMark } from "./marks.js";
import { REMINDER_PRODUCER } from "./payload.js";
import { readState, writeState } from "./state.js";

const ZONE = "Europe/Bucharest";
const WRITTEN = Date.UTC(2026, 11, 14, 4, 0, 0);
/** 09:00 on 14 December in the zone. */
const DUE = Date.UTC(2026, 11, 14, 7, 0, 0);
const NOW = DUE + 20 * 60_000;
const TABLES = [ "notifications", "notification_marks", "notification_private_texts" ];
const PROTECTED_KEY = encodeUtf8("0123456789abcdef");

let notificationService: NotificationService;

beforeEach(() => {
    vi.useFakeTimers({ now: WRITTEN, toFake: [ "Date" ] });
    getContext().init(() => getSql().transactional(() => {
        deleteReminderNotes();
        clearTables(TABLES);
    }));
    becca.notifications = {};
    becca.notificationMarks = {};
    becca.notificationPrivateTexts = {};
    notificationService = new NotificationService({
        store,
        transport: { send: () => {}, getClientCount: () => 1 },
        settings: { isCategoryOff: () => false },
        getLastSyncedBatchTime: () => 0
    });
});

afterEach(() => {
    notificationService.stop();
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe("a raise", () => {
    it("writes the live card with the mark of a label, and leaves a later one alone", () => {
        const note = createNote("2026-12-14 09:00");
        const target = targetOf(note);
        const result = commit(target, { nowMs: NOW });
        const [ card ] = cardsOf(note);
        expect(result).toMatchObject({ raises: 1, refusal: null,
            live: { notificationId: card.notificationId, isVouched: true },
            dueMs: DUE, nextWakeMs: null });

        // A withdrawn entry with a mark label comes back with the stronger mark.
        const tag = parseReminderTag(card.tag ?? "");
        raiseEntry(note, card.id, DUE + 1, { form: "withdrawn", key: target.key,
            occurrence: tag?.occurrence ?? "", atMs: null, lineMs: DUE, mark: "seen" });
        getContext().init(() => writeMark(note.noteId, { key: target.key,
            occurrence: tag?.occurrence ?? "", lineMs: DUE, mark: "read" }));
        commit(target, { nowMs: NOW });
        const back = cardsOf(note).at(-1);
        expect(back?.raisedAt).toBe(formatUtcDateTime(DUE + 2));
        expect(store.hasMark(back?.notificationId ?? "", "read")).toBe(true);
    });

    it("leaves an occurrence that the store refuses as erased or as late", () => {
        const note = createNote("2026-12-14 09:00");
        const target = targetOf(note);
        vi.spyOn(notificationService, "create").mockReturnValueOnce(
            { outcome: "erased", notification: null }).mockReturnValueOnce(
            { outcome: "late", notification: null });

        expect(commit(target, { nowMs: NOW })).toMatchObject({ raises: 0, erasedUpToMs: DUE,
            live: null });
        expect(commit(target, { nowMs: NOW, erasedUpToMs: DUE - 1 })).toMatchObject({
            raises: 0, erasedUpToMs: DUE - 1, live: null });
    });

    it("undoes the commit on a refusal that the capacity did not foresee", () => {
        const note = createNote("2026-12-14 09:00");
        const target = targetOf(note);
        const error = vi.spyOn(getLog(), "error");
        const create = vi.spyOn(notificationService, "create");
        create.mockReturnValueOnce({ outcome: "categoryOff", notification: null });
        expect(commit(target, { nowMs: NOW }).refusal).toBe("categoryOff");
        create.mockReturnValueOnce({ outcome: "overBudget", notification: null });
        expect(commit(target, { nowMs: NOW }).refusal).toBe("overBudget");
        create.mockImplementationOnce(() => {
            throw new NotificationError("full");
        });
        expect(commit(target, { nowMs: NOW }).refusal).toBe("full");
        create.mockImplementationOnce(() => {
            throw new Error("boom");
        });
        expect(commit(target, { nowMs: NOW }).refusal).toBe("failed");
        create.mockImplementationOnce(() => {
            throw new NotificationError("invalid-input");
        });
        expect(commit(target, { nowMs: NOW }).refusal).toBe("failed");
        expect(error).toHaveBeenCalledTimes(0);
        expect(cardsOf(note)).toEqual([]);

        // A write that fails on its own way is logged, and keeps the stored card held.
        create.mockRestore();
        commit(target, { nowMs: NOW });
        const [ card ] = cardsOf(note);
        vi.spyOn(notificationService, "setState").mockImplementation(() => {
            throw new Error("boom");
        });
        getContext().init(() => writeMark(note.noteId, { key: target.key,
            occurrence: parseReminderTag(card.tag ?? "")?.occurrence ?? "", lineMs: DUE,
            mark: "read" }));
        expect(commit(target, { nowMs: NOW })).toMatchObject({ refusal: "failed",
            live: { notificationId: card.notificationId, isVouched: false } });
        expect(error).toHaveBeenCalledTimes(1);
    });

    it("erases the card that it replaces first, at the store's limit", () => {
        const note = createNote("2026-12-14 09:00 RRULE:FREQ=DAILY");
        const target = targetOf(note);
        commit(target, { nowMs: NOW });
        const next = DUE + 24 * 3600_000;
        const dismiss = vi.spyOn(notificationService, "dismiss");
        commit(target, { nowMs: next, isStoreFull: true });
        expect(dismiss).toHaveBeenCalledWith([ { id: target.id,
            raisedAt: formatUtcDateTime(DUE) } ], "handler");
        expect(cardsOf(note).map(({ raisedAt }) => raisedAt)).toEqual([
            formatUtcDateTime(next) ]);
    });
});

describe("the card of a notification", () => {
    it("has the text of its edge and the level of its priority", () => {
        const note = createNote("2026-12-14 09:00 -> 10:00 notifyBeforeEnd=on priority=low");
        const [ start, end ] = targetsOf(note);
        commit(start, { nowMs: NOW });
        commit(end, { nowMs: DUE + 3_600_000 });

        const rows = cardsOf(note).sort((a, b) => a.raisedAt.localeCompare(b.raisedAt));
        expect(rows.map(({ attentionLevel }) => attentionLevel)).toEqual([ "low", "low" ]);
        const [ startText, endText ] = rows.map(({ content }) => parseContent(content)?.description);
        expect(startText).toMatch(/^Starts at Dec 14, 2026, 09:00\sAM\.$/u);
        expect(endText).toMatch(/^Ends at Dec 14, 2026, 10:00\sAM\.$/u);
    });

    it("keeps the level of a waiting card, and gives the return of a snooze the new one", () => {
        const note = createNote("2026-12-14 09:00 -> 12:00 priority=low");
        commit(targetOf(note), { nowMs: NOW });
        getContext().init(() => {
            const label = note.getOwnedLabels("reminder")[0];
            label.value = "2026-12-14 09:00 -> 12:00 priority=high";
            label.save();
        });
        const target = targetOf(note);
        expect(commit(target, { nowMs: NOW + 1000 }).decision.writes).toEqual([]);
        expect(cardsOf(note).map(({ attentionLevel }) => attentionLevel)).toEqual([ "low" ]);

        snooze(note, target.key, NOW + 2000);
        commit(target, { nowMs: NOW + 3000 });
        commit(target, { nowMs: DUE + 3 * 3_600_000 });
        const returned = cardsOf(note).find(({ tag }) => parseReminderTag(tag ?? "")?.form === "return");
        expect(returned?.attentionLevel).toBe("high");
    });
});

describe("a card of a protected note", () => {
    afterEach(() => {
        protectedSessionService.resetDataKey();
        // The notes are protected in Becca alone, and deleted as plain notes before the next test.
        for (const label of becca.findAttributes("label", "reminder")) {
            const owner = becca.notes[label.noteId];
            if (owner) {
                owner.isProtected = false;
            }
        }
    });

    it("gets its private text when a session opens, raised again with its public row kept",
        () => {
            const note = createNote("2026-12-14 09:00 | Bring the cake");
            getContext().init(() => note.setLabel("notificationGroup", "Birthday"));
            note.isProtected = true;
            const target = targetOf(note);
            commit(target, { nowMs: NOW });
            const [ card ] = cardsOf(note);
            expect(store.getPrivateText(card.notificationId)).toBeFalsy();
            expect(parseContent(card.content)?.title).toBe("Birthday");

            protectedSessionService.setDataKey(PROTECTED_KEY);
            expect(commit(target, { nowMs: NOW + 1000 })).toMatchObject({ raises: 1,
                decision: { writes: [ { kind: "complete" } ] },
                live: { notificationId: card.notificationId, isVouched: true } });
            expect(cardsOf(note)).toEqual([ card ]);
            expect(parseContent(card.content)?.title).toBe("Birthday");
            expect(notificationService.getById(card.id)).toMatchObject({
                protectedTitle: "Birthday: Commit", protectedDescription: "Bring the cake" });
            expect(commit(target, { nowMs: NOW + 2000 }).decision.writes).toEqual([]);
        });

    it("keeps its entry's text private, with the title of the group where it can be read", () => {
        const note = createNote("2026-12-14 09:00 | Bring the cake");
        getContext().init(() => note.setLabel("notificationGroup", "Birthday"));
        note.isProtected = true;
        const target = targetOf(note);
        commit(target, { nowMs: NOW });
        dismiss(note, target.key, NOW);
        protectedSessionService.setDataKey(PROTECTED_KEY);
        commit(target, { nowMs: NOW + 1000 });

        const [ entry ] = cardsOf(note);
        expect(parseReminderTag(entry.tag ?? "")?.form).toBe("dismissed");
        expect(parseContent(entry.content)).toMatchObject({ title: "Birthday",
            description: "Dismissed" });
        expect(notificationService.getById(entry.id)).toMatchObject({
            protectedTitle: "Birthday: Commit", protectedDescription: "Dismissed" });
    });
});

describe("the entries that take a card's place", () => {
    it("demote a card that the state covers, marked read", () => {
        const note = createNote("2026-12-14 09:00");
        const target = targetOf(note);
        commit(target, { nowMs: NOW });
        dismiss(note, target.key, NOW);

        expect(commit(target, { nowMs: NOW + 1000 })).toMatchObject({ raises: 1, live: null });
        const [ entry ] = cardsOf(note);
        expect(parseReminderTag(entry.tag ?? "")).toMatchObject({ form: "dismissed",
            atMs: NOW });
        expect(entry).toMatchObject({ raisedAt: formatUtcDateTime(DUE + 1), type: "standard",
            attentionLevel: "low" });
        expect(store.hasMark(entry.notificationId, "read")).toBe(true);
    });

    it("demote at the store's limit after erasing the card, and erase it when refused", () => {
        const note = createNote("2026-12-14 09:00");
        const target = targetOf(note);
        commit(target, { nowMs: NOW });
        snooze(note, target.key, NOW);
        const erase = vi.spyOn(notificationService, "dismiss");
        commit(target, { nowMs: NOW + 1000, isStoreFull: true });
        expect(erase).toHaveBeenCalledWith([ { id: target.id,
            raisedAt: formatUtcDateTime(DUE) } ], "handler");
        expect(parseReminderTag(cardsOf(note)[0].tag ?? "")?.form).toBe("snoozed");
        erase.mockRestore();

        const other = createNote("2026-12-14 09:00 | Other");
        const otherTarget = targetOf(other);
        commit(otherTarget, { nowMs: NOW });
        dismiss(other, otherTarget.key, NOW);
        vi.spyOn(notificationService, "create").mockImplementation(() => {
            throw new NotificationError("full");
        });
        commit(otherTarget, { nowMs: NOW + 1000 });
        expect(cardsOf(other)).toEqual([]);
    });

    it("withdraw a card with its mark, and erase it with the label when the entry is refused",
        () => {
        const note = createNote("2026-12-14 09:00");
        const target = targetOf(note);
        commit(target, { nowMs: NOW });
        const [ card ] = cardsOf(note);
        getContext().init(() => notificationService.setState(
            [ { id: card.id, raisedAt: card.raisedAt } ], "read"));

        const gone = { ...target, definition: null, wasFound: true, removedBy: "option" as const };
        commit(gone, { nowMs: NOW });
        const [ entry ] = cardsOf(note);
        expect(parseReminderTag(entry.tag ?? "")).toMatchObject({ form: "withdrawn",
            lineMs: DUE, mark: "read" });
        expect(readMarks(note.noteId, target.key)).toHaveLength(1);

        const other = createNote("2026-12-14 09:00 | Other");
        const otherTarget = targetOf(other);
        commit(otherTarget, { nowMs: NOW });
        vi.spyOn(notificationService, "create").mockReturnValue(
            { outcome: "overBudget", notification: null });
        commit({ ...otherTarget, definition: null, wasFound: true, removedBy: "local" },
            { nowMs: NOW });
        expect(cardsOf(other)).toEqual([]);
    });

    it("erase a held card past its hour at the limit, and remove a state", () => {
        const note = createNote("2026-12-14 09:00");
        const target = targetOf(note);
        commit(target, { nowMs: NOW });
        dismiss(note, target.key, NOW);
        const held = { ...target, definition: null };
        commit(held, { nowMs: NOW, heldSinceMs: NOW - 3600_000, canEndUnresolved: true,
            isStoreFull: true });
        expect(cardsOf(note)).toEqual([]);

        commit({ ...held, wasFound: true, removedBy: "local" }, { nowMs: NOW });
        expect(readState(note.noteId, target.key)).toBeNull();
        expect(becca.attributes[getStateAttributeId(note.noteId, target.key)]).toBeUndefined();
    });
});

describe("the facts that a commit reads", () => {
    it("take the newest stored generation of the ID that is a card of its key", () => {
        const note = createNote("2026-12-14 09:00 -> 10:30");
        const target = targetOf(note);
        commit(target, { nowMs: NOW });
        const [ card ] = cardsOf(note);
        expect(parseContent(card.content)?.description)
            .toMatch(/^Scheduled for Dec 14, 2026, 09:00\sAM\.$/u);

        // An older generation that sync brought, and one without a tag, change nothing.
        getContext().init(() => getSql().transactional(() => {
            const older: [ number, string | null ][] = [
                [ DUE - 1000, card.tag ], [ DUE - 2000, null ]
            ];
            for (const [ raisedAtMs, tag ] of older) {
                const raisedAt = formatUtcDateTime(raisedAtMs);
                new BNotification({
                    notificationId: getNotificationId(card.id, raisedAtMs), id: card.id,
                    raisedAt, tag, noteId: note.noteId, category: "reminder",
                    type: "persistent", attentionLevel: "high", isSensitive: false,
                    producer: REMINDER_PRODUCER_NAME, content: JSON.stringify({ v: 1 }),
                    utcDateCreated: raisedAt, utcDateModified: raisedAt
                }).save();
            }
        }));
        expect(cardsOf(note)).toHaveLength(3);
        expect(commit(target, { nowMs: NOW + 1000 })).toMatchObject({ raises: 0,
            live: { notificationId: card.notificationId, isVouched: true } });
    });

    it("leave a withdrawn entry of an earlier occurrence to the date of the reminder", () => {
        const note = createNote("2026-12-13 09:00 RRULE:FREQ=DAILY");
        const target = targetOf(note);
        const yesterday = DUE - 24 * 3600_000;
        raiseEntry(note, target.id, yesterday + 1, { form: "withdrawn", key: target.key,
            occurrence: "2026-12-13T09:00", atMs: null, lineMs: yesterday, mark: null });

        commit(target, { nowMs: NOW });
        expect(cardsOf(note).map(({ raisedAt }) => raisedAt)).toEqual([
            formatUtcDateTime(DUE) ]);
    });
});

describe("a withdrawal", () => {
    it("keeps the at of a snooze return and of a card that came back from one", () => {
        const note = createNote("2026-12-14 09:00");
        const target = targetOf(note);
        const untilMs = DUE + 3 * 3600_000;
        const gone = { ...target, definition: null, wasFound: true, removedBy: "local" as const };
        vi.setSystemTime(untilMs + 60_000);
        for (const [ index, tag ] of [
            { form: "return" as const, key: target.key, occurrence: "2026-12-14T09:00",
                atMs: NOW },
            { form: "back" as const, key: target.key, occurrence: "2026-12-14T09:00",
                atMs: NOW, lineMs: untilMs }
        ].entries()) {
            const raisedAtMs = untilMs + 2 * index;
            getContext().init(() => notificationService.create({
                id: target.id, raisedAt: formatUtcDateTime(raisedAtMs),
                tag: formatReminderTag(tag), noteId: note.noteId, description: "Back",
                category: "reminder", type: "persistent", attentionLevel: "high"
            }, REMINDER_PRODUCER));
            commit(gone, { nowMs: untilMs + 60_000 });
            expect(parseReminderTag(cardsOf(note).at(-1)?.tag ?? "")).toMatchObject({
                form: "withdrawn", atMs: NOW, lineMs: untilMs });
        }
    });

    it("keeps the card when the entry is late or erased, and fails on another error", () => {
        const note = createNote("2026-12-14 09:00");
        const target = targetOf(note);
        commit(target, { nowMs: NOW });
        const gone = { ...target, definition: null, wasFound: true, removedBy: "local" as const };
        const create = vi.spyOn(notificationService, "create");
        for (const outcome of [ "late", "erased" ] as const) {
            create.mockReturnValueOnce({ outcome, notification: null });
            commit(gone, { nowMs: NOW });
            expect(cardsOf(note)).toHaveLength(1);
        }
        create.mockImplementationOnce(() => {
            throw new NotificationError("internal");
        });
        expect(commit(gone, { nowMs: NOW }).refusal).toBe("failed");
        expect(cardsOf(note)).toHaveLength(1);
    });
});

describe("a card of a task that is closed", () => {
    /** A withdrawal by `#reminder=off`, and the reminder back on an hour later. */
    function withdrawAndBringBack(note: BNote, meanwhile: () => void) {
        const target = targetOf(note);
        commit(target, { nowMs: NOW });
        const gone = { ...target, definition: null, removedBy: "local" as const };
        commit(gone, { nowMs: NOW + 1000 });
        expect(formsOf(note)).toEqual([ "withdrawn" ]);
        meanwhile();
        const nowMs = DUE + 26 * 3600_000;
        const result = commit({ ...targetOf(note), wasFound: false }, { nowMs });
        return { result, forms: formsOf(note) };
    }

    function formsOf(note: BNote) {
        return cardsOf(note).map(({ tag }) => parseReminderTag(tag ?? "")?.form);
    }

    function setStateAt(note: BNote, state: string, timeMs: number) {
        vi.setSystemTime(timeMs);
        getContext().init(() => note.setLabel("taskState", state));
    }

    it("comes back after a withdrawal, unless its date passed while the task was closed", () => {
        const open = createNote("2026-12-14 09:00 -> 2026-12-15 10:00");
        expect(withdrawAndBringBack(open, () => {})).toMatchObject({
            result: { raises: 1, holdsSlot: true }, forms: [ "back" ] });

        const closed = createNote("2026-12-14 09:00 -> 2026-12-15 10:00");
        expect(withdrawAndBringBack(closed, () => {
            setStateAt(closed, "done", NOW + 3600_000);
            setStateAt(closed, "none", DUE + 25.5 * 3600_000);
        })).toMatchObject({ result: { raises: 0, holdsSlot: false }, forms: [ "withdrawn" ] });
    });

    it("is erased at the closing, and its answers are read as given", () => {
        const note = createNote("2026-12-14 09:00");
        const target = targetOf(note);
        commit(target, { nowMs: NOW });
        snooze(note, target.key, NOW);
        setStateAt(note, "done", NOW + 1000);
        const closed = targetOf(note);
        const facts = getContext().init(() => readScheduleFacts(closed,
            { zone: getReminderZone(ZONE), allDayTime: 540, nowMs: NOW + 2000 }));
        expect(facts.answer).toMatchObject({ kind: "snoozed" });
        expect(facts.countedAnswer).toMatchObject({ kind: "dismissed", untilMs: null,
            occurrence: "2026-12-14T09:00" });
        expect(facts.schedule).toMatchObject({ current: null, nextWakeMs: null });
        expect(commit({ ...closed, removedBy: "local" }, { nowMs: NOW + 2000, holdsSlot: true }))
            .toMatchObject({ live: null, holdsSlot: false,
                decision: { writes: [ { kind: "erase" } ] } });
        expect(cardsOf(note)).toEqual([]);
        // The state of the reminder stays, for the task to be opened again.
        expect(readState(note.noteId, target.key)?.kind).toBe("snoozed");
    });

    it("holds a slot only for a card that is stored", () => {
        const note = createNote("2026-12-14 09:00");
        const target = targetOf(note);
        const create = vi.spyOn(notificationService, "create");
        for (const outcome of [ "erased", "late" ] as const) {
            create.mockReturnValueOnce({ outcome, notification: null });
            expect(commit(target, { nowMs: NOW }), outcome).toMatchObject({ holdsSlot: false });
        }
        expect(commit(target, { nowMs: NOW })).toMatchObject({ holdsSlot: true, raises: 1 });
        // A refused raise in place of a stored card leaves that card with its slot.
        const daily = createNote("2026-12-14 09:00 RRULE:FREQ=DAILY");
        const series = targetOf(daily);
        commit(series, { nowMs: NOW });
        create.mockReturnValueOnce({ outcome: "erased", notification: null });
        expect(commit(series, { nowMs: DUE + 24 * 3600_000, holdsSlot: true }))
            .toMatchObject({ holdsSlot: true });
    });
});

describe("the answer", () => {
    it("is the later of the state and the answer that a demoted card repeats", () => {
        const note = createNote("2026-12-14 09:00 RRULE:FREQ=DAILY");
        const target = targetOf(note);
        commit(target, { nowMs: NOW });
        const [ card ] = cardsOf(note);
        const tag = parseReminderTag(card.tag ?? "");
        // A demoted card of a later answer than the state keeps the occurrence answered.
        snooze(note, target.key, NOW - 60_000);
        raiseEntry(note, card.id, DUE + 1, { form: "dismissed", key: target.key,
            occurrence: tag?.occurrence ?? "", atMs: NOW });

        expect(commit(target, { nowMs: NOW + 3 * 3600_000 })).toMatchObject({
            raises: 0, live: null });
        // A state about an occurrence that is no date counts for nothing.
        expect(commit({ ...target, key: target.key }, { nowMs: NOW + 3 * 3600_000 })
            .decision.writes).toEqual([]);
    });
});

/** A note with a `#reminder` written before the due time. The clock goes back after. */
function createNote(reminder: string): BNote {
    const nowMs = Date.now();
    vi.setSystemTime(WRITTEN);
    const note = getContext().init(() => {
        const { note: created } = notes.createNewNote({
            parentNoteId: "root", title: "Commit", content: "", type: "text"
        });
        created.setLabel("reminder", reminder);
        return created;
    });
    vi.setSystemTime(nowMs);
    return note;
}

function targetOf(note: BNote): CommitTarget {
    return targetsOf(note)[0];
}

/** The targets of every reminder of a note, in the order of its definitions. */
function targetsOf(note: BNote): CommitTarget[] {
    return readNoteReminders(note.noteId, { zone: ZONE, allDayTime: "09:00" }).reminders
        .map((definition) => ({
            noteId: note.noteId, id: definition.notificationId, key: definition.key, definition,
            wasFound: true, removedBy: null
        }));
}

interface EnvOverrides {
    nowMs: number;
    isStoreFull?: boolean;
    holdsSlot?: boolean;
    heldSinceMs?: number | null;
    canEndUnresolved?: boolean;
    erasedUpToMs?: number | null;
}

function commit(target: CommitTarget, overrides: EnvOverrides) {
    vi.setSystemTime(overrides.nowMs);
    const env: CommitEnvironment = {
        nowMs: overrides.nowMs,
        notifications: notificationService,
        settings: { zone: getReminderZone(ZONE), allDayTime: 540,
            text: { locale: "en", zone: ZONE } },
        capacity: { isCategoryOff: false, hasFreeSlot: true,
            isStoreFull: overrides.isStoreFull ?? false, isParkedAtStore: false, paceLeft: 20 },
        holdsSlot: overrides.holdsSlot ?? false,
        isNoteWaiting: false,
        isFirstSyncPending: false,
        heldSinceMs: overrides.heldSinceMs ?? null,
        canEndUnresolved: overrides.canEndUnresolved ?? false,
        erasedUpToMs: overrides.erasedUpToMs ?? null
    };
    return getContext().init(() => commitReminder(target, env));
}

function dismiss(note: BNote, key: string, atMs: number) {
    getContext().init(() => writeState(note.noteId, { key, occurrence: "2026-12-14T09:00",
        kind: "dismissed", answeredMs: DUE, untilMs: null, atMs }));
}

function snooze(note: BNote, key: string, atMs: number) {
    getContext().init(() => writeState(note.noteId, { key, occurrence: "2026-12-14T09:00",
        kind: "snoozed", answeredMs: DUE, untilMs: DUE + 3 * 3600_000, atMs }));
}

function raiseEntry(
    note: BNote, id: string, raisedAtMs: number, tag: Parameters<typeof formatReminderTag>[0]
) {
    getContext().init(() => notificationService.create({
        id, raisedAt: formatUtcDateTime(raisedAtMs), tag: formatReminderTag(tag),
        noteId: note.noteId, description: "Entry", category: "reminder", type: "standard",
        attentionLevel: "low"
    }, REMINDER_PRODUCER));
}

function cardsOf(note: BNote) {
    return getReminderGenerations(note);
}
