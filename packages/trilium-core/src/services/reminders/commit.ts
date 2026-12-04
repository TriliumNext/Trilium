/**
 * @module
 *
 * The commit (design 7.4): the one way in which the reminder service writes. It reads the facts of
 * one notification ID again, asks `decide()`, and applies the writes in one transaction. What
 * `create()` would refuse is checked before, by the capacity that `decide()` reads; a refusal
 * that comes all the same undoes the transaction, and the reminder is parked for it.
 */

import { parseLocalDateTime } from "@triliumnext/commons/src/lib/reminders/local_time.js";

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
import { getSql } from "../sql/index.js";
import {
    type CardFacts,
    type CommitCapacity,
    type CommitDecision,
    type CommitWrite,
    decide,
    getLineMs
} from "./decide.js";
import type { ReminderDefinition } from "./definitions.js";
import type { ReminderMarkKind } from "./identity.js";
import { readMarks, removeStateAndMarks, writeMark } from "./marks.js";
import {
    buildEntry,
    buildLiveCard,
    describeAnswer,
    describeWithdrawal,
    REMINDER_PRODUCER,
    type TextSettings
} from "./payload.js";
import { getReminderSchedule, type ScheduleAnswer } from "./schedule.js";
import {
    compareAnswers,
    getAnswerOfTag,
    readState,
    type ReminderAnswer
} from "./state.js";
import { parseReminderTag, type ReminderTag } from "./tags.js";
import type { ReminderZone } from "./zone.js";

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
    /** How many raises the commit wrote, which count against the pace. */
    raises: number;
    /** A refusal that the capacity did not foresee: the transaction was undone. */
    refusal: "categoryOff" | "full" | "overBudget" | "failed" | null;
    /** The latest time of the ID that the store refused as erased. */
    erasedUpToMs: number | null;
    /** The due time of the current occurrence, which orders a reminder that waits; else now. */
    dueMs: number;
    nextWakeMs: number | null;
    /** Whether the state label of the reminder stays after the commit. */
    hasState: boolean;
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
    const newest = getNewestCard(target.id, target.key);
    const card = newest?.card ?? null;
    const state = readState(target.noteId, target.key);
    const answer = getAnswer(state, card);
    const { zone } = env.settings;
    const schedule = definition && zone ? getSchedule(definition, zone, card, answer, env) : null;

    const decision = decide({
        nowMs: env.nowMs,
        reminder: definition
            ? { key: definition.key, isAllDay: definition.schedule.isAllDay, schedule }
            : null,
        wasFound: target.wasFound,
        removedBy: target.removedBy,
        answer,
        card,
        marks: readMarks(target.noteId, target.key),
        capacity: env.capacity,
        isNoteWaiting: env.isNoteWaiting,
        isFirstSyncPending: env.isFirstSyncPending,
        heldSinceMs: env.heldSinceMs,
        canEndUnresolved: env.canEndUnresolved,
        erasedUpToMs: env.erasedUpToMs
    });

    const result: CommitResult = {
        decision,
        live: null,
        raises: 0,
        refusal: null,
        erasedUpToMs: env.erasedUpToMs,
        dueMs: schedule?.current?.raisedAtMs ?? env.nowMs,
        nextWakeMs: schedule?.nextWakeMs ?? null,
        hasState: state !== null
            && !decision.writes.some(({ kind }) => kind === "remove-state")
    };
    const writer = new CommitWriter(target, env, newest?.row ?? null, result);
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
        return result;
    }

    if (decision.stays?.card) {
        result.live = { notificationId: decision.stays.card.notificationId,
            isVouched: decision.stays.isVouched };
    } else if (decision.stays && writer.raisedId) {
        result.live = { notificationId: writer.raisedId, isVouched: true };
    }
    return result;
}

/** Applies the writes of one decision, inside the transaction of the commit. */
class CommitWriter {

    raisedId: string | null = null;

    constructor(
        private readonly target: CommitTarget,
        private readonly env: CommitEnvironment,
        private readonly cardRow: BNotification | null,
        private readonly result: CommitResult
    ) {}

    apply(write: CommitWrite) {
        switch (write.kind) {
            case "raise":
                this.raise(write);
                return;
            case "demote":
                this.replaceWithEntry(write.card, toDemotedTag(write.card, write.answer),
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
        const { definition, noteId, id } = this.target;
        /* v8 ignore next 3 -- decide() raises only for a reminder that gives the ID */
        if (!definition) {
            return;
        }
        if (replaces && this.env.capacity.isStoreFull) {
            this.env.notifications.dismiss([ this.toRef(replaces.raisedAtMs) ], "handler");
        }

        const { start, end } = definition.schedule;
        const outcome = this.create(buildLiveCard({
            id,
            raisedAtMs,
            tag,
            noteId,
            noteTitle: becca.notes[noteId].getTitleOrProtected(),
            description: definition.description,
            group: definition.group,
            occurrence,
            durationMinutes: end === null ? null : end - start,
            isAllDay: definition.schedule.isAllDay
        }, this.env.settings.text));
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

    /**
     * Puts an entry in a card's place, one millisecond after it, marked read. When the entry
     * cannot be stored, the card is erased instead (design 6.5, 6.6).
     */
    private replaceWithEntry(
        card: CardFacts, tag: ReminderTag, description: string, mark: ReminderMarkKind | null
    ) {
        const row = this.cardRow;
        /* v8 ignore next 3 -- decide() names the newest stored generation, which is the row */
        if (!row || row.notificationId !== card.notificationId) {
            return;
        }
        if (this.env.capacity.isStoreFull) {
            this.env.notifications.dismiss([ this.toRef(card.raisedAtMs) ], "handler");
        }

        let outcome: string;
        try {
            outcome = this.env.notifications.create(
                buildEntry(row, { raisedAtMs: card.raisedAtMs + 1, tag, description }),
                REMINDER_PRODUCER, { whenOverBudget: "refuse", nowMs: this.env.nowMs }).outcome;
        } catch (e) {
            if (!(e instanceof NotificationError && e.code === "full")) {
                throw e;
            }
            outcome = "full";
        }
        if (outcome === "new" || outcome === "stored") {
            this.result.raises++;
            this.env.notifications.setState([ this.toRef(card.raisedAtMs + 1) ], "read");
        } else if (outcome !== "late" && outcome !== "erased") {
            this.env.notifications.dismiss([ this.toRef(card.raisedAtMs) ], "handler");
        }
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
                mark: getStrongestMark(row.notificationId)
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
    env: CommitEnvironment
) {
    const read = (effectiveSinceMs: number) => getReminderSchedule(definition.schedule, {
        zone, allDayTime: env.settings.allDayTime, answer: toScheduleAnswer(answer),
        effectiveSinceMs, nowMs: env.nowMs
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
function getAnswer(state: ReminderAnswer | null, card: CardFacts | null) {
    const isDemoted = card?.tag.form === "dismissed" || card?.tag.form === "snoozed";
    const tagAnswer = card && isDemoted ? getAnswerOfTag(card.tag, card.raisedAtMs) : null;
    if (!state || !tagAnswer) {
        return state ?? tagAnswer;
    }
    /* v8 ignore next -- a demoted card names the generation that it answered: the order is set */
    return (compareAnswers(tagAnswer, state) ?? 0) > 0 ? tagAnswer : state;
}

function toScheduleAnswer(answer: ReminderAnswer | null): ScheduleAnswer | null {
    const occurrence = answer ? parseLocalDateTime(answer.occurrence) : null;
    if (!answer || occurrence === null) {
        return null;
    }
    return answer.untilMs === null
        ? { kind: "dismissed", occurrence }
        : { kind: "snoozed", occurrence, untilMs: answer.untilMs };
}

function toDemotedTag(card: CardFacts, answer: ReminderAnswer): ReminderTag {
    const base = { key: card.tag.key, occurrence: answer.occurrence };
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
