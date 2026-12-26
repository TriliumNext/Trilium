/**
 * @module
 *
 * The commit (design 7.4): the one way in which the reminder service writes. It reads the facts of
 * one notification ID again, asks `decide()`, and applies the writes in one transaction. What
 * `create()` would refuse is checked before, by the capacity that `decide()` reads; a refusal
 * that comes all the same undoes the transaction, and the reminder is parked for it.
 */

import { parseLocalDateTime } from "@triliumnext/commons/src/lib/reminders/local_time.js";
import {
    parseReminderTag,
    type ReminderMarkKind,
    type ReminderTag
} from "@triliumnext/commons/src/lib/reminders/tags.js";
import type { ReminderZone } from "@triliumnext/commons/src/lib/reminders/zone.js";

import becca from "../../becca/becca.js";
import type BNotification from "../../becca/entities/bnotification.js";
import { getLog } from "../log.js";
import {
    formatUtcDateTime,
    getNotificationId,
    getTimeOfNotificationId,
    NotificationError
} from "../notifications/model.js";
import type NotificationService from "../notifications/service.js";
import * as store from "../notifications/store.js";
import { isProtectedSessionAvailable } from "../protected_session.js";
import { getSql } from "../sql/index.js";
import {
    type CardFacts,
    type CommitCapacity,
    type CommitDecision,
    type CommitWrite,
    decide,
    getLineMs,
    isLiveCard
} from "./decide.js";
import type { ReminderDefinition } from "./definitions.js";
import { readMarks, removeStateAndMarks, writeMark } from "./marks.js";
import {
    buildEntry,
    buildLiveCard,
    type CardNote,
    describeAnswer,
    describeWithdrawal,
    REMINDER_PRODUCER,
    type TextSettings,
    toLiveCard
} from "./payload.js";
import {
    getReminderSchedule,
    isRetired,
    isSkipped,
    type ReminderSchedule,
    type ScheduleAnswer,
    type SeriesContext
} from "./schedule.js";
import {
    type CardOfAnswer,
    compareAnswers,
    getAnswerOfTag,
    readState,
    type ReminderAnswer,
    type ReminderState
} from "./state.js";

/** The synced options that a commit reads. */
export interface CommitSettings {
    /** The reminder zone, `null` while it is empty or not known. */
    zone: ReminderZone | null;
    /** `reminderAllDayTime` in minutes after midnight. */
    allDayTime: number;
    text: TextSettings;
}

/** One notification ID of a note: the reminder that gives it now, or what the last read knew. */
export interface CommitTarget {
    noteId: string;
    /** The ID of the notification, without a time. */
    id: string;
    key: string;
    definition: ReminderDefinition | null;
    wasFound: boolean;
    removedBy: "local" | "option" | "sync" | null;
}

/** What the service knows of the instance at the commit. */
export interface CommitEnvironment {
    nowMs: number;
    notifications: NotificationService;
    settings: CommitSettings;
    capacity: CommitCapacity;
    /** Whether the reminder holds a slot from before the commit. */
    holdsSlot: boolean;
    isNoteWaiting: boolean;
    isFirstSyncPending: boolean;
    heldSinceMs: number | null;
    canEndUnresolved: boolean;
    erasedUpToMs: number | null;
}

export interface CommitResult {
    decision: CommitDecision;
    /** The live generation that stays, by its key with its time, vouched for or held. */
    live: { notificationId: string; isVouched: boolean } | null;
    /** Whether the reminder holds a slot now: not for a card that the store refused. */
    holdsSlot: boolean;
    /** How many raises the commit wrote, which count against the pace. */
    raises: number;
    /** A refusal that the capacity did not foresee: the transaction was undone. */
    refusal: "categoryOff" | "full" | "overBudget" | "failed" | null;
    /** The latest time of the ID that the store refused as erased. */
    erasedUpToMs: number | null;
    /** The due time of the current occurrence, which orders a reminder that waits; else now. */
    dueMs: number;
    /** When the current occurrence came due, at its due time or the end of its snooze. */
    currentDueMs: number | null;
    nextWakeMs: number | null;
    /** Whether the state label of the reminder stays after the commit. */
    hasState: boolean;
    /** Whether the reminder is over (design 6.1). */
    isOver: boolean;
}

/** What the schedule of one notification ID reads: the newest card, the answer and the schedule. */
export interface ScheduleFacts {
    /** The newest stored generation of the ID, as a card when its tag names the key. */
    newest: { row: BNotification; card: CardFacts } | null;
    state: ReminderState | null;
    /** The answer as given: the state label, or the answer that a demoted card repeats. */
    answer: ReminderAnswer | null;
    /**
     * The answer as the schedule counts it. A snooze of an occurrence that counts no more
     * (`isRetired()`) is a dismissal here, since it does not return.
     */
    countedAnswer: ReminderAnswer | null;
    /** `null` without a reminder that gives the ID, or without a zone. */
    schedule: ReminderSchedule | null;
}

type RaiseWrite = Extract<CommitWrite, { kind: "raise" }>;

/** A refusal of the store inside the transaction, which undoes it. */
class RefusedRaise extends Error {
    constructor(readonly refusal: NonNullable<CommitResult["refusal"]>) {
        super(refusal);
    }
}

/** Reads the facts of a notification ID again, decides, and writes in one transaction. */
export function commitReminder(target: CommitTarget, env: CommitEnvironment): CommitResult {
    const { definition } = target;
    const { zone, allDayTime } = env.settings;
    const { newest, state, answer, countedAnswer, schedule } = readScheduleFacts(target,
        { zone, allDayTime, nowMs: env.nowMs });
    const card = newest?.card ?? null;
    const note = readCardNote(target.noteId);

    const decision = decide({
        nowMs: env.nowMs,
        reminder: definition
            ? {
                key: definition.key,
                isAllDay: definition.schedule.isAllDay,
                schedule,
                isCardRetired: !!card && !!zone
                    && isCardRetired(definition, card, { zone, allDayTime }),
                isCardSkipped: !!card && isCardSkipped(definition, card)
            }
            : null,
        wasFound: target.wasFound,
        removedBy: target.removedBy,
        answer,
        snoozedUntilMs: countedAnswer?.untilMs ?? null,
        returnedMs: getReturnTime(target.id, answer, schedule?.current ?? null, env.nowMs),
        card,
        marks: readMarks(target.noteId, target.key),
        capacity: env.capacity,
        holdsSlot: env.holdsSlot,
        isNoteWaiting: env.isNoteWaiting,
        isFirstSyncPending: env.isFirstSyncPending,
        heldSinceMs: env.heldSinceMs,
        canEndUnresolved: env.canEndUnresolved,
        erasedUpToMs: env.erasedUpToMs,
        isNoteProtected: note.isProtected,
        isSessionOpen: isProtectedSessionAvailable()
    });

    const result: CommitResult = {
        decision,
        live: null,
        holdsSlot: decision.holdsSlot,
        raises: 0,
        refusal: null,
        erasedUpToMs: env.erasedUpToMs,
        dueMs: schedule?.current?.raisedAtMs ?? env.nowMs,
        currentDueMs: schedule?.current?.raisedAtMs ?? null,
        nextWakeMs: schedule?.nextWakeMs ?? null,
        hasState: state !== null
            && !decision.writes.some(({ kind }) => kind === "remove-state"),
        isOver: !!schedule?.isOver
    };
    const writer = new CommitWriter(target, env, { row: newest?.row ?? null, note }, result);
    try {
        if (decision.writes.length > 0) {
            getSql().transactional(() => {
                for (const write of decision.writes) {
                    writer.apply(write);
                }
            });
        }
    } catch (e) {
        result.refusal = e instanceof RefusedRaise ? e.refusal : "failed";
        result.raises = 0;
        if (!(e instanceof RefusedRaise)) {
            getLog().error(`Reminders: a commit of note ${target.noteId} failed: internal.`);
        }
        result.live = card && decision.stays?.card ? { notificationId: card.notificationId,
            isVouched: false } : null;
        result.holdsSlot = result.live !== null;
        return result;
    }

    if (decision.stays?.card) {
        result.live = { notificationId: decision.stays.card.notificationId,
            isVouched: decision.stays.isVouched };
    } else if (decision.stays && writer.raisedId) {
        result.live = { notificationId: writer.raisedId, isVouched: true };
    } else if (decision.stays) {
        // The store refused the card, as erased or as late, so the one before it stays.
        result.holdsSlot = env.holdsSlot && card !== null && isLiveCard(card);
    }
    return result;
}

/**
 * Reads the newest stored card of a notification ID, the answer that counts and the schedule of
 * its reminder over them, as the commit reads them.
 */
export function readScheduleFacts(
    target: Pick<CommitTarget, "noteId" | "id" | "key" | "definition">,
    { zone, allDayTime, nowMs }: { zone: ReminderZone | null; allDayTime: number; nowMs: number }
): ScheduleFacts {
    const newest = getNewestCard(target.id, target.key);
    const card = newest?.card ?? null;
    const state = readState(target.noteId, target.key);
    const answer = getAnswer(state, card);
    const { definition } = target;
    const countedAnswer = definition && zone
        ? countAnswer(definition, answer, { zone, allDayTime })
        : answer;
    const schedule = definition && zone
        ? getSchedule(definition, zone, card, answer, { allDayTime, nowMs })
        : null;
    return { newest, state, answer, countedAnswer, schedule };
}

/** Whether a card is about an occurrence that counts no more: see `isRetired()`. */
export function isCardRetired(
    { schedule }: Pick<ReminderDefinition, "schedule">, card: CardOfAnswer, context: SeriesContext
): boolean {
    const occurrence = parseLocalDateTime(card.tag.occurrence);
    const untilMs = getAnswerOfTag(card.tag, card.raisedAtMs)?.untilMs ?? null;
    return occurrence !== null && isRetired(schedule, { occurrence, untilMs }, context);
}

/** Whether a card is about an occurrence that its series lacks: see `isSkipped()`. */
function isCardSkipped({ schedule }: ReminderDefinition, { tag }: CardOfAnswer) {
    const occurrence = parseLocalDateTime(tag.occurrence);
    return occurrence !== null && isSkipped(schedule, occurrence);
}

/**
 * When the card of an answer came back from its snooze. The newest generation of the ID tells it,
 * also one that was erased since. Read only where a later occurrence was due before that: one of
 * the same instant can be the card of that occurrence itself.
 */
function getReturnTime(
    id: string, answer: ReminderAnswer | null, current: ReminderSchedule["current"], nowMs: number
) {
    const untilMs = answer?.untilMs ?? null;
    if (untilMs === null || !current || current.raisedAtMs >= untilMs) {
        return null;
    }
    return store.getNewestKnownTime(id, nowMs) === untilMs ? untilMs : null;
}

/** An answer as the schedule counts it: a snooze that counts no more is a dismissal. */
function countAnswer(
    { schedule }: ReminderDefinition, answer: ReminderAnswer | null, context: SeriesContext
): ReminderAnswer | null {
    const occurrence = answer ? parseLocalDateTime(answer.occurrence) : null;
    return answer?.kind === "snoozed" && occurrence !== null
        && isRetired(schedule, { occurrence, untilMs: answer.untilMs }, context)
        ? { ...answer, kind: "dismissed", untilMs: null }
        : answer;
}

/** Applies the writes of one decision, inside the transaction of the commit. */
class CommitWriter {

    raisedId: string | null = null;

    constructor(
        private readonly target: CommitTarget,
        private readonly env: CommitEnvironment,
        /** The newest stored generation of the ID, and the note as the text of a card reads it. */
        private readonly read: { row: BNotification | null; note: CardNote },
        private readonly result: CommitResult
    ) {}

    apply(write: CommitWrite) {
        switch (write.kind) {
            case "raise":
                this.raise(write);
                return;
            case "complete":
                this.complete(write.card);
                return;
            case "demote":
                this.replaceWithEntry(write.card, toDemotedTag(write.answer),
                    describeAnswer(write.answer, this.env.settings.text), null);
                return;
            case "withdraw":
                this.replaceWithEntry(write.card, toWithdrawnTag(write.card, write.mark),
                    describeWithdrawal(), write.mark);
                return;
            case "erase":
                this.erase(write.card, write.mark);
                return;
            case "mark":
                this.env.notifications.setState([ this.toRef(write.card.raisedAtMs) ],
                    write.mark);
                return;
            case "remove-state":
                removeStateAndMarks(this.target.noteId, this.target.key);
                return;
        }
    }

    private raise({ raisedAtMs, tag, mark, replaces, occurrence }: RaiseWrite) {
        const { definition, id } = this.target;
        /* v8 ignore next 3 -- decide() raises only for a reminder that gives the ID */
        if (!definition) {
            return;
        }
        if (replaces && this.env.capacity.isStoreFull) {
            this.env.notifications.dismiss([ this.toRef(replaces.raisedAtMs) ], "handler");
        }

        const outcome = this.create(this.buildCard(definition, raisedAtMs, tag, occurrence));
        if (outcome === "erased") {
            this.result.erasedUpToMs = Math.max(this.result.erasedUpToMs ?? -Infinity, raisedAtMs);
            return;
        }
        if (outcome === "late") {
            return;
        }
        this.result.raises++;
        this.raisedId = getNotificationId(id, raisedAtMs);
        if (mark) {
            this.env.notifications.setState([ this.toRef(raisedAtMs) ], mark);
        }
    }

    /** Raises a stored live card again, which adds the private text that it lacks (6.7). */
    private complete(card: CardFacts) {
        const { definition } = this.target;
        const occurrence = parseLocalDateTime(card.tag.occurrence);
        /* v8 ignore next 3 -- decide() completes a card of the reminder that gives the ID */
        if (!definition || occurrence === null) {
            return;
        }
        this.create(this.buildCard(definition, card.raisedAtMs, card.tag, occurrence));
        this.result.raises++;
    }

    /** The input of a live card of the reminder. */
    private buildCard(
        definition: ReminderDefinition, raisedAtMs: number, tag: ReminderTag, occurrence: number
    ) {
        return buildLiveCard(toLiveCard(definition, {
            id: this.target.id, raisedAtMs, tag, note: this.read.note, occurrence
        }), this.env.settings.text);
    }

    private replaceWithEntry(
        card: CardFacts, tag: ReminderTag, description: string, mark: ReminderMarkKind | null
    ) {
        const { row, note } = this.read;
        /* v8 ignore next 3 -- decide() names the newest stored generation, which is the row */
        if (!row || row.notificationId !== card.notificationId) {
            return;
        }
        const isWritten = writeEntry(this.env.notifications, row, { tag, description, note },
            { isStoreFull: this.env.capacity.isStoreFull, nowMs: this.env.nowMs });
        this.result.raises += Number(isWritten);
        this.writeMarkLabel(card, mark);
    }

    private erase(card: CardFacts, mark: ReminderMarkKind | null) {
        this.env.notifications.dismiss([ this.toRef(card.raisedAtMs) ], "handler");
        this.writeMarkLabel(card, mark);
    }

    private writeMarkLabel(card: CardFacts, mark: ReminderMarkKind | null) {
        if (mark) {
            writeMark(this.target.noteId, {
                key: card.tag.key, occurrence: card.tag.occurrence, lineMs: getLineMs(card), mark
            });
        }
    }

    /** The reference of a generation of the ID that the notification service takes. */
    private toRef(raisedAtMs: number) {
        return { id: this.target.id, raisedAt: formatUtcDateTime(raisedAtMs) };
    }

    /** Raises a live card; a refusal that the capacity did not foresee undoes the commit. */
    private create(input: ReturnType<typeof buildLiveCard>) {
        let outcome: string;
        try {
            outcome = this.env.notifications.create(input, REMINDER_PRODUCER,
                { whenOverBudget: "refuse", nowMs: this.env.nowMs }).outcome;
        } catch (e) {
            throw new RefusedRaise(e instanceof NotificationError && e.code === "full"
                ? "full"
                : "failed");
        }
        if (outcome === "categoryOff" || outcome === "overBudget") {
            throw new RefusedRaise(outcome);
        }
        return outcome;
    }

}

/**
 * Puts an entry in a card's place, one millisecond after it, marked read. When the entry cannot
 * be stored, the card is erased instead (design 6.5, 6.6). At the store's limit the card is
 * erased first, since the store counts its rows before it replaces one.
 *
 * @returns whether the entry was stored, which counts as a raise.
 */
export function writeEntry(
    notifications: NotificationService,
    row: BNotification,
    entry: { tag: ReminderTag; description: string; note: CardNote },
    { isStoreFull, nowMs }: { isStoreFull: boolean; nowMs: number }
): boolean {
    const raisedAtMs = getTimeOfNotificationId(row.notificationId);
    const toRef = (timeMs: number) => ({ id: row.id, raisedAt: formatUtcDateTime(timeMs) });
    if (isStoreFull) {
        notifications.dismiss([ toRef(raisedAtMs) ], "handler");
    }

    let outcome: string;
    try {
        outcome = notifications.create(buildEntry(row,
            { raisedAtMs: raisedAtMs + 1, tag: entry.tag, description: entry.description },
            entry.note), REMINDER_PRODUCER, { whenOverBudget: "refuse", nowMs }).outcome;
    } catch (e) {
        if (!(e instanceof NotificationError && e.code === "full")) {
            throw e;
        }
        outcome = "full";
    }
    if (outcome === "new" || outcome === "stored") {
        notifications.setState([ toRef(raisedAtMs + 1) ], "read");
        return true;
    }
    if (outcome !== "late" && outcome !== "erased") {
        notifications.dismiss([ toRef(raisedAtMs) ], "handler");
    }
    return false;
}

/** The note of a card as its text reads it: its title only where it can be read. */
export function readCardNote(noteId: string): CardNote {
    const note = becca.getNote(noteId);
    return {
        isProtected: !!note?.isProtected,
        title: note?.isContentAvailable() ? note.title : null
    };
}

/** The newest stored generation of an ID, as a card when its tag names the reminder's key. */
function getNewestCard(id: string, key: string) {
    let newest: { row: BNotification; card: CardFacts } | null = null;
    for (const row of store.getGenerations(id)) {
        const tag = row.tag ? parseReminderTag(row.tag) : null;
        if (tag?.key === key && (!newest || row.notificationId > newest.row.notificationId)) {
            newest = { row, card: {
                notificationId: row.notificationId,
                raisedAtMs: getTimeOfNotificationId(row.notificationId),
                tag,
                mark: getStrongestMark(row.notificationId),
                hasPrivateText: !!store.getPrivateText(row.notificationId)
            } };
        }
    }
    return newest;
}

function getStrongestMark(notificationId: string): ReminderMarkKind | null {
    if (store.hasMark(notificationId, "read")) {
        return "read";
    }
    return store.hasMark(notificationId, "seen") ? "seen" : null;
}

/**
 * The schedule of a reminder (design 6.1). A withdrawn entry shows that its reminder applied when
 * the card was raised, so a later date of the reminder's rows does not keep the entry's own
 * occurrence back: setting a change back brings the card back (design 6.6). Any other
 * occurrence keeps rule 1.
 */
function getSchedule(
    definition: ReminderDefinition,
    zone: ReminderZone,
    card: CardFacts | null,
    answer: ReminderAnswer | null,
    { allDayTime, nowMs }: { allDayTime: number; nowMs: number }
) {
    const read = (effectiveSinceMs: number) => getReminderSchedule(definition.schedule, {
        zone, allDayTime, answer: toScheduleAnswer(answer), effectiveSinceMs, nowMs
    });
    const schedule = read(definition.effectiveSinceMs);
    if (card?.tag.form !== "withdrawn") {
        return schedule;
    }
    const occurrence = parseLocalDateTime(card.tag.occurrence);
    const revived = read(Math.min(definition.effectiveSinceMs, card.tag.lineMs - 1));
    return revived.current?.occurrence === occurrence ? revived : schedule;
}

/** The answer that counts: the state label, or the answer that a demoted card repeats. */
export function getAnswer(state: ReminderAnswer | null, card: CardOfAnswer | null) {
    const isDemoted = card?.tag.form === "dismissed" || card?.tag.form === "snoozed";
    const tagAnswer = card && isDemoted ? getAnswerOfTag(card.tag, card.raisedAtMs) : null;
    if (!state || !tagAnswer) {
        return state ?? tagAnswer;
    }
    /* v8 ignore next -- a demoted card names the generation that it answered: the order is set */
    return (compareAnswers(tagAnswer, state) ?? 0) > 0 ? tagAnswer : state;
}

/** An answer as the schedule reads it, with its occurrence on the local clock. */
export function toScheduleAnswer(answer: ReminderAnswer | null): ScheduleAnswer | null {
    const occurrence = answer ? parseLocalDateTime(answer.occurrence) : null;
    if (!answer || occurrence === null) {
        return null;
    }
    return answer.untilMs === null
        ? { kind: "dismissed", occurrence }
        : { kind: "snoozed", occurrence, untilMs: answer.untilMs };
}

/** The tag of a demoted card, which repeats the answer that covers it (design 6.5). */
export function toDemotedTag(answer: ReminderAnswer): ReminderTag {
    const base = { key: answer.key, occurrence: answer.occurrence };
    return answer.untilMs === null
        ? { form: "dismissed", ...base, atMs: answer.atMs }
        : { form: "snoozed", ...base, untilMs: answer.untilMs, atMs: answer.atMs };
}

function toWithdrawnTag(card: CardFacts, mark: ReminderMarkKind | null): ReminderTag {
    const { tag } = card;
    const atMs = tag.form === "return" || tag.form === "back" ? tag.atMs : null;
    return {
        form: "withdrawn", key: tag.key, occurrence: tag.occurrence, atMs,
        lineMs: getLineMs(card), mark
    };
}
