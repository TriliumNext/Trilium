/**
 * @module
 *
 * The decision of the commit (design 7.4), as a pure function: from what the commit found for one
 * notification ID to the writes that it makes, in their order, and to what happens to the live
 * card that stays. `commit.ts` gathers the facts and applies the writes in one transaction.
 */

import { formatLocalDateTime } from "@triliumnext/commons/src/lib/reminders/local_time.js";
import type { ReminderMarkKind, ReminderTag } from "@triliumnext/commons/src/lib/reminders/tags.js";

import type { ReminderSchedule } from "./schedule.js";
import { isCardCovered, type ReminderAnswer } from "./state.js";

/** How long a card is held without its reminder before it can be withdrawn (design 6.6). */
export const UNRESOLVED_HOLD_MS = 60 * 60 * 1000;
/** A due time older than this is overdue, and waits for the first sync after a start. */
export const OVERDUE_MS = 60 * 1000;

/** A stored generation of the ID, with its tag as `parseReminderTag()` reads it. */
export interface CardFacts {
    notificationId: string;
    raisedAtMs: number;
    tag: ReminderTag;
    /** The strongest mark that the generation has. */
    mark: ReminderMarkKind | null;
    /** Whether the generation has a private text, which a protected note's card lacks (6.7). */
    hasPrivateText: boolean;
}

/** A mark label of the reminder's key: the mark of a withdrawn card of an occurrence and line. */
export interface MarkFacts {
    occurrence: string;
    lineMs: number;
    mark: ReminderMarkKind;
}

export interface CommitCapacity {
    isCategoryOff: boolean;
    /** Whether a slot is free for a reminder that holds none (design 7.6). */
    hasFreeSlot: boolean;
    /** Whether the store holds its limit of rows. */
    isStoreFull: boolean;
    /** Whether reminders are parked at the store's limit. */
    isParkedAtStore: boolean;
    /** How many raises the pace of 20 a minute allows now. */
    paceLeft: number;
}

/** What the commit found for one notification ID. */
export interface CommitFacts {
    nowMs: number;
    /** The reminder of the note that gives this ID now, `null` when none does. */
    reminder: {
        key: string;
        isAllDay: boolean;
        /** What `schedule.ts` gives, `null` while the zone is not known. */
        schedule: ReminderSchedule | null;
        /** Whether `card` is about an occurrence that counts no more (`isRetired()`). */
        isCardRetired: boolean;
        /** Whether that is because the series lacks the occurrence (`isSkipped()`). */
        isCardSkipped: boolean;
    } | null;
    /** Whether the last read found the reminder, and what took it away since then. */
    wasFound: boolean;
    removedBy: "local" | "option" | "sync" | null;
    /** The answer that counts: the state label, or the tag of a demoted card (design 4.7). */
    answer: ReminderAnswer | null;
    /** When the snooze of `answer` ends, `null` for another answer and one that counts no more. */
    snoozedUntilMs: number | null;
    /**
     * When the card of `answer` came back from its snooze, as the newest generation of the ID,
     * where a later occurrence was due before that. The card can be erased since, with its task.
     */
    returnedMs: number | null;
    /** The newest stored generation of the ID. */
    card: CardFacts | null;
    marks: MarkFacts[];
    capacity: CommitCapacity;
    /** Whether the reminder holds a slot from before the commit. */
    holdsSlot: boolean;
    isNoteWaiting: boolean;
    /** Whether the first sync after a start or a wake has not ended yet (design 7.5). */
    isFirstSyncPending: boolean;
    /** Since when the card has been held without its reminder, `null` when it is not. */
    heldSinceMs: number | null;
    /** Whether a hold without the reminder can end now: a sync converged, or there is none. */
    canEndUnresolved: boolean;
    /** The latest time of the ID that the store refused as erased. */
    erasedUpToMs: number | null;
    /** Whether the note is protected, and whether a protected session is open (design 6.7). */
    isNoteProtected: boolean;
    isSessionOpen: boolean;
}

export type CommitWrite =
    /** A live card: due, back from a snooze, or back after its withdrawal. */
    | { kind: "raise"; raisedAtMs: number; tag: ReminderTag; mark: ReminderMarkKind | null;
        replaces: CardFacts | null;
        /** The occurrence on the local clock, in minutes. */
        occurrence: number }
    /** The demoted generation of a card that the answer covers (design 6.5). */
    | { kind: "demote"; card: CardFacts; answer: ReminderAnswer }
    /** The withdrawn entry of a card (design 6.6), with the card's mark. */
    | { kind: "withdraw"; card: CardFacts; mark: ReminderMarkKind | null }
    /** The erasure of a card whose entry cannot be stored, with its mark kept in a label. */
    | { kind: "erase"; card: CardFacts; mark: ReminderMarkKind | null }
    | { kind: "mark"; card: CardFacts; mark: ReminderMarkKind }
    /** The raise of a stored live card again, which adds the private text that it lacks. */
    | { kind: "complete"; card: CardFacts }
    /** The removal of the state of the key and of its mark labels. */
    | { kind: "remove-state" };

/** Why a due occurrence is not raised now. */
export type CommitBlock = "category" | "sync" | "first-sync" | "cap" | "store" | "pace";

export interface CommitDecision {
    writes: CommitWrite[];
    blocked: CommitBlock | null;
    /** The live card that stays: the one raised (`card: null`), or a stored one. */
    stays: { card: CardFacts | null; isVouched: boolean } | null;
    /** Since when the card that stays is held without its reminder. */
    heldSinceMs: number | null;
    /**
     * Whether the reminder holds a slot after the commit: for a live card, or for a snooze that has
     * not returned.
     */
    holdsSlot: boolean;
    /** Whether a raise that waits for the pace also needs a slot that the reminder does not hold. */
    needsSlot: boolean;
}

const SECOND = 1000;
const LIVE_FORMS = new Set<ReminderTag["form"]>([ "due", "return", "back" ]);
const MARK_STRENGTH: Record<ReminderMarkKind, number> = { seen: 1, read: 2 };

/** The rows of design 7.4 that apply to one notification ID. */
export function decide(facts: CommitFacts): CommitDecision {
    const live = facts.card && isLiveCard(facts.card) ? facts.card : null;
    return facts.reminder
        ? decideWithReminder(facts, facts.reminder, live)
        : decideWithoutReminder(facts, live);
}

/** Whether a generation is a card that waits for an answer, not an entry in a card's place. */
export function isLiveCard({ tag }: Pick<CardFacts, "tag">) {
    return LIVE_FORMS.has(tag.form);
}

/** The strongest of two marks. */
export function strongerMark(a: ReminderMarkKind | null, b: ReminderMarkKind | null) {
    if (!a || !b) {
        return a ?? b;
    }
    return MARK_STRENGTH[b] > MARK_STRENGTH[a] ? b : a;
}

/** The time at which the first card of a live card's line was raised (design 6.6). */
export function getLineMs(card: CardFacts) {
    return card.tag.form === "back" ? card.tag.lineMs : card.raisedAtMs;
}

/**
 * No reminder gives the ID. A card of a reminder that a change made here or a change of an option
 * took away is withdrawn; any other card is held, and withdrawn once held an hour where a hold can
 * end. A state is removed only where the change was made (design 6.6).
 */
function decideWithoutReminder(facts: CommitFacts, live: CardFacts | null): CommitDecision {
    const writes: CommitWrite[] = [];
    if (facts.wasFound && facts.removedBy === "local") {
        writes.push({ kind: "remove-state" });
    }
    return decideTakenAwayCard(facts, live, writes);
}

/**
 * Withdraws a live card that its reminder no longer gives, where a change made here or a change of
 * an option took it away, and holds it otherwise, until it has been held an hour where a hold can
 * end. Used for a card without its reminder and for one that counts no more. The latter is erased,
 * without an entry: its task was completed, which is no change of the reminder to tell of. Only a
 * card of an occurrence that the series lacks gets one, so that it comes back with its date.
 */
function decideTakenAwayCard(
    facts: CommitFacts, live: CardFacts | null, writes: CommitWrite[]
): CommitDecision {
    const { nowMs, capacity } = facts;
    const none = {
        writes, blocked: null, stays: null, heldSinceMs: null, holdsSlot: false, needsSlot: false
    };
    if (!live) {
        return none;
    }

    const isTakenAway = facts.wasFound
        && (facts.removedBy === "local" || facts.removedBy === "option");
    const heldSinceMs = facts.heldSinceMs ?? nowMs;
    const canEnd = isTakenAway
        || (nowMs - heldSinceMs >= UNRESOLVED_HOLD_MS && facts.canEndUnresolved);
    if (!canEnd) {
        return { ...none, stays: { card: live, isVouched: false }, heldSinceMs };
    }

    const isRetired = !!facts.reminder?.isCardRetired && !facts.reminder.isCardSkipped;
    // An entry takes the card's row, so at the store's limit the card is erased instead.
    const isErased = isRetired || capacity.isCategoryOff
        || (!isTakenAway && (capacity.isStoreFull || capacity.isParkedAtStore));
    if (!isErased && capacity.paceLeft < 1) {
        return { ...none, blocked: "pace", stays: { card: live, isVouched: false }, heldSinceMs };
    }
    writes.push({
        kind: isErased ? "erase" : "withdraw", card: live, mark: isRetired ? null : live.mark
    });
    return none;
}

/** A reminder gives the ID: raise its current occurrence, demote what its answer covers. */
function decideWithReminder(
    facts: CommitFacts,
    reminder: NonNullable<CommitFacts["reminder"]>,
    live: CardFacts | null
): CommitDecision {
    const { answer, card, capacity, nowMs } = facts;
    // A card that counts no more is answered by a Dismiss alone: its snooze will not return.
    const isRetired = !!live && reminder.isCardRetired
        && !(answer?.kind === "dismissed" && isCardCovered(answer, live));
    const isCovered = !!live && !isRetired && !!answer && isCardCovered(answer, live);
    const raise = findRaise(facts, reminder);
    let blocked: CommitBlock | null = null;
    // A snooze holds a slot until its return, which asks for none (`holdsSnoozeSlot()`).
    const isNewSlot = !!raise && !raise.isSnoozeReturn && !live && !facts.holdsSlot;
    if (raise) {
        if (capacity.isCategoryOff) {
            blocked = "category";
        } else if (facts.isNoteWaiting) {
            blocked = "sync";
        } else if (facts.isFirstSyncPending && raise.raisedAtMs < nowMs - OVERDUE_MS) {
            blocked = "first-sync";
        } else if (isNewSlot && !capacity.hasFreeSlot) {
            blocked = "cap";
        } else if (!card && capacity.isStoreFull) {
            blocked = "store";
        }
    }

    // An occurrence that counts no more keeps the key, so its card is taken away here, unless a
    // newer occurrence replaces it through `raise`. A blocked raise keeps its block, so the
    // service tries it again once the block lifts.
    if (isRetired && (!raise || blocked)) {
        const takenAway = decideTakenAwayCard(facts, live, []);
        return takenAway.blocked ? takenAway : { ...takenAway, blocked };
    }
    const writes: CommitWrite[] = [];
    const isRaised = !!raise && !blocked;
    const isDemoted = isCovered && !isRaised;
    const creates = Number(isRaised) + Number(isDemoted && !capacity.isCategoryOff);
    if (creates > capacity.paceLeft) {
        return {
            writes: [],
            blocked: raise && !blocked ? "pace" : blocked,
            stays: live ? { card: live, isVouched: false } : null,
            heldSinceMs: null,
            holdsSlot: !!live || holdsSnoozeSlot(facts, raise),
            needsSlot: isNewSlot && !blocked
        };
    }

    if (raise && isRaised) {
        writes.push({ kind: "raise", raisedAtMs: raise.raisedAtMs, tag: raise.tag,
            mark: raise.mark, replaces: card, occurrence: raise.occurrence });
    }
    // With the category off no demoted card is stored, so the answered one is erased.
    if (live && isDemoted && answer) {
        writes.push(capacity.isCategoryOff
            ? { kind: "erase", card: live, mark: null }
            : { kind: "demote", card: live, answer });
    }

    let stays: CommitDecision["stays"] = isRaised ? { card: null, isVouched: true } : null;
    if (live && !isRaised && !isDemoted) {
        stays = { card: live, isVouched: !facts.isNoteWaiting };
        const labelMark = findMarkLabel(facts.marks, live.tag.occurrence, getLineMs(live));
        if (strongerMark(live.mark, labelMark) !== live.mark && labelMark) {
            writes.push({ kind: "mark", card: live, mark: labelMark });
        }
        // A raise that adds the private text waits for the pace, and the card stays as it is.
        if (lacksPrivateText(facts, live)) {
            if (capacity.paceLeft < 1) {
                blocked = "pace";
            } else {
                writes.push({ kind: "complete", card: live });
            }
        }
    }
    return {
        writes,
        blocked,
        stays,
        heldSinceMs: null,
        holdsSlot: !!stays || holdsSnoozeSlot(facts, raise),
        needsSlot: false
    };
}

/**
 * The live card that the current occurrence needs, or `null` when nothing is current or the
 * store would refuse it: as `late` when the newest stored generation is not older, which the
 * occurrence's own card is not, or as `erased`. A withdrawn entry of the occurrence that nobody
 * answered brings its card back one millisecond after it, with its line, its `at` and the
 * strongest mark (design 6.6). A generation of an earlier occurrence never makes the card `late`
 * or `erased`: the card then comes right after it, and one back from a snooze at the next whole
 * second, since its time stands for the end of the snooze.
 */
function findRaise(facts: CommitFacts, reminder: NonNullable<CommitFacts["reminder"]>) {
    const { answer, card } = facts;
    const current = reminder.schedule?.current;
    if (!current) {
        return null;
    }

    const occurrence = formatLocalDateTime(current.occurrence, !reminder.isAllDay);
    const base = { key: reminder.key, occurrence };
    if (card?.tag.form === "withdrawn" && card.tag.occurrence === occurrence) {
        const { atMs, lineMs } = card.tag;
        const withdrawn: CardFacts = {
            ...card, raisedAtMs: card.raisedAtMs - 1, tag: { form: "back", ...base, atMs, lineMs }
        };
        if (!answer || !isCardCovered(answer, withdrawn)) {
            return {
                raisedAtMs: card.raisedAtMs + 1,
                tag: withdrawn.tag,
                mark: strongerMark(card.tag.mark, findMarkLabel(facts.marks, occurrence, lineMs)),
                isSnoozeReturn: atMs !== null,
                occurrence: current.occurrence
            };
        }
    }

    const earliestMs = getEarliestRaise(facts, occurrence);
    const raisedAtMs = Math.max(current.raisedAtMs, current.isSnoozeReturn
        ? Math.ceil(earliestMs / SECOND) * SECOND
        : earliestMs);
    const isLate = !!card && card.raisedAtMs >= raisedAtMs;
    const isErased = facts.erasedUpToMs !== null && raisedAtMs <= facts.erasedUpToMs;
    if (isLate || isErased) {
        return null;
    }
    const tag: ReminderTag = current.isSnoozeReturn && answer
        ? { form: "return", ...base, atMs: answer.atMs }
        : { form: "due", ...base };
    return {
        raisedAtMs,
        tag,
        mark: findMarkLabel(facts.marks, occurrence, raisedAtMs),
        isSnoozeReturn: current.isSnoozeReturn,
        occurrence: current.occurrence
    };
}

/**
 * The earliest time for a card after those of earlier occurrences, 0 without one. The card before
 * can have come back from a snooze after the due time of an occurrence that a move added. The
 * entry of an answer takes the first millisecond after its card, and both can be erased, so the
 * stored generation and the answer about an erased one give the same time.
 */
function getEarliestRaise({ answer, returnedMs, card }: CommitFacts, occurrence: string) {
    const afterCard = card && card.tag.occurrence < occurrence
        ? card.raisedAtMs + (isLiveCard(card) ? 2 : 1)
        : 0;
    const afterAnswer = answer && answer.occurrence < occurrence
        ? Math.max(answer.answeredMs ?? 0, returnedMs ?? 0) + 2
        : 0;
    return Math.max(afterCard, afterAnswer);
}

/**
 * Whether a live card of a protected note lacks the private text that a protected session lets
 * the service add (design 6.7), while the card is vouched for and its category stores.
 */
function lacksPrivateText(facts: CommitFacts, card: CardFacts) {
    return facts.isNoteProtected && facts.isSessionOpen && !card.hasPrivateText
        && !facts.isNoteWaiting && !facts.capacity.isCategoryOff;
}

/**
 * Whether the reminder holds a slot for a snooze whose return has not come, or is blocked (design
 * 7.6). It takes one above the cap too, as a stored card does: in the queue of the raises that
 * wait for a slot, its return would come after every reminder that is due before it.
 */
function holdsSnoozeSlot(facts: CommitFacts, raise: { isSnoozeReturn: boolean } | null) {
    return raise
        ? raise.isSnoozeReturn
        : facts.snoozedUntilMs !== null && facts.snoozedUntilMs > facts.nowMs;
}

/** The strongest mark that the labels name for an occurrence and a line. */
function findMarkLabel(marks: MarkFacts[], occurrence: string, lineMs: number) {
    let strongest: ReminderMarkKind | null = null;
    for (const mark of marks) {
        if (mark.occurrence === occurrence && mark.lineMs === lineMs) {
            strongest = strongerMark(strongest, mark.mark);
        }
    }
    return strongest;
}
