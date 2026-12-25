/**
 * @module
 *
 * The answers to a card (design 6.4): Snooze and Dismiss, which write the state and demote the card
 * in one transaction, a new start of the reminder with a Dismiss, the state of a task with a
 * Dismiss of its cards and the way back, and the view of a card for an answer. The internal routes,
 * ETAPI and the AI tools call these functions with values, and every check comes before the first
 * write. Snooze and Dismiss need no definition: the tag of the card names the key and the
 * occurrence.
 */

import {
    compareText,
    describeTaskState,
    isClosingState,
    isReminderGrantLabel,
    isReminderServiceLabel,
    NOTIFICATION_LIVE_LIMIT,
    REMINDER_PRODUCER_NAME,
    type TaskStateMeaning
} from "@triliumnext/commons";
import {
    isCoveredByAnswer,
    type ReminderAnswerResult,
    type ReminderCardInfo,
    type ReminderErrorCode,
    type ReminderMarkInfo,
    type ReminderMarkRequest,
    type ReminderMarkResponse,
    type ReminderNoteAnswer,
    type ReminderPromptInfo,
    type ReminderStatus,
    type TaskStateLabelName
} from "@triliumnext/commons/src/lib/reminders/api.js";
import {
    getReminderClass,
    type ReminderClass,
    type ReminderClassName
} from "@triliumnext/commons/src/lib/reminders/classes.js";
import {
    formatReminderDuration,
    parseReminderDuration,
    type ReminderDuration
} from "@triliumnext/commons/src/lib/reminders/durations.js";
import {
    checkEventDates,
    type EventDates,
    type EventLabelWrite,
    type EventTimes,
    listEventDateWriteNames,
    moveEventDates,
    planEventDateWrites,
    readEventLabels
} from "@triliumnext/commons/src/lib/reminders/event_dates.js";
import { createLabelReader } from "@triliumnext/commons/src/lib/reminders/label_order.js";
import {
    formatLocalDate,
    formatLocalDateTime,
    MINUTES_PER_DAY,
    parseLocalDateTime
} from "@triliumnext/commons/src/lib/reminders/local_time.js";
import {
    formatReminderEnd,
    parseReminderDates,
    parseReminderShorthand,
    parseReminderStart,
    replaceShorthandDates
} from "@triliumnext/commons/src/lib/reminders/shorthand.js";
import { parseReminderTag, type ReminderTag } from "@triliumnext/commons/src/lib/reminders/tags.js";
import { getReminderZone, ReminderZone } from "@triliumnext/commons/src/lib/reminders/zone.js";

import becca from "../../becca/becca.js";
import type {
    BackendActionHandler, BackendActionRequest
} from "../notifications/actions.js";
import { getNotificationService } from "../notifications/index.js";
import { formatUtcDateTime, parseUtcDateTime } from "../notifications/model.js";
import type NotificationService from "../notifications/service.js";
import * as store from "../notifications/store.js";
import { getSql } from "../sql/index.js";
import { getTaskStates } from "../task_states.js";
import { REMINDER_CLASS_BEHAVIOR } from "./class_behavior.js";
import {
    getAnswer,
    isCardRetired,
    readCardNote,
    readScheduleFacts,
    toDemotedTag,
    toScheduleAnswer,
    writeEntry
} from "./commit.js";
import {
    isSameSource,
    isTakenAsTemplate,
    type NoteReminders,
    readAllDayTime,
    readDefinitionSettings,
    readNoteReminders,
    readRemindersFrom,
    readStoredOption,
    type ReminderDefinition,
    type ReminderRow,
    type ReminderSource,
    walkReminderNote
} from "./definitions.js";
import { isCardHeld, isReminderCategoryOff } from "./index.js";
import { createLabelWalkPass } from "./label_walk.js";
import {
    isStoredOnNote, restoreTaskLabels, writeLabels, writeWhole
} from "./label_writes.js";
import { AnswerBudget } from "./limits.js";
import {
    isSamePlanLabels, isStateLabelName, readMarkRequest, readMarkUndoRequest, toPlanLabels
} from "./mark_request.js";
import { removeStateAndMarks } from "./marks.js";
import { buildLiveCard, describeAnswer, REMINDER_PRODUCER, toLiveCard } from "./payload.js";
import {
    findNextOccurrence, getAnchorOffset, getDueTime, getReminderSchedule, isSuppressed,
    withoutLastingPause, withPauseEndedAt
} from "./schedule.js";
import {
    compareStates,
    formatReminderState,
    isCardCovered,
    parseReminderState,
    readState,
    type ReminderAnswer,
    type ReminderState,
    STATE_LABEL,
    writeState
} from "./state.js";
import {
    findShownCard,
    type NoteReminderStatus,
    readStatus,
    type ShownCard,
    toTarget
} from "./status.js";

export { isReminderCardId } from "./status.js";

/** A refusal of an answer that the caller can correct, which an adapter maps by its `code`. */
export class ReminderAnswerError extends Error {
    constructor(readonly code: ReminderErrorCode) {
        super(code);
        this.name = "ReminderAnswerError";
    }
}

/** The generation that an answer names. */
export interface CardRef {
    id: string;
    raisedAtMs: number;
}

/** When an answer is given, by whom, and the notification service that writes its entry. */
export interface AnswerContext {
    /** The moment of the request, read once by the caller. Default: now. */
    nowMs?: number;
    /** A person in a window, or a program: an ETAPI client or an AI tool. */
    source: "user" | "program";
    /** The service of the app, unless a spec gives the one of an instance. */
    notifications?: NotificationService;
}

/** What an answer did. A refusal that the caller can correct throws `ReminderAnswerError`. */
export type AnswerOutcome =
    | { outcome: "answered"; result: ReminderAnswerResult }
    | { outcome: "not-found" }
    /** `isRetired` for a card whose occurrence counts no more (`isRetired()`). */
    | { outcome: "not-waiting"; isRetired?: true };

/** The label writes of a new start: the dates of a calendar entry, or a shorthand's own label. */
export interface StartWrites {
    writes: EventLabelWrite[];
    shorthand: { attributeId: string; value: string } | null;
}

/**
 * Whether the service shows a reminder: it raises it now or later (`scheduled`), its card waits
 * already (`waiting`), only the user's answer stops it (`dismissed`), no occurrence of it applies
 * now or ahead (`past`), its task is done or cancelled and has no occurrence left that notifies
 * until it is reopened (`suppressed`), the category Reminders is off (`reminders-off`), or no
 * reminder zone is set (`no-time-zone`).
 */
export type RaiseOutlook = "scheduled" | "waiting" | "dismissed" | "past" | "suppressed"
    | "reminders-off" | "no-time-zone";

/** A snooze that has not ended: the card of its occurrence comes back at `untilMs`. */
export interface PendingSnooze {
    /** The notification ID of the reminder. */
    id: string;
    noteId: string;
    reminderClass: ReminderClassName;
    /** The snoozed occurrence, `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm`. */
    occurrence: string;
    untilMs: number;
    /** The public description of the card that comes back. */
    description: string;
}

/** The reminder of a card on this instance, with every reminder of its note. */
interface FoundReminder {
    definition: ReminderDefinition;
    note: NoteReminders;
    /** The attributes that reach the note, in the order of the walk. */
    list: ReminderRow[];
}

/** The task of a card of its own due date that takes a state. */
interface MarkedTask extends FoundReminder {
    card: ShownCard;
    /** The other cards of the task's own due date that take one. */
    otherCards: ShownCard[];
}

/** A new start in the form of the start of a shorthand. */
interface NewStart {
    startDate: string;
    startTime: string | null;
    /** The new end that the request names; without one, the end moves as far as the start. */
    end?: Pick<EventDates, "endDate" | "endTime">;
}

/** A new start that passed every check, ready to be written. */
interface PlannedStart extends StartWrites {
    noteId: string;
    /** The start in the form of an answer: `YYYY-MM-DD [HH:mm]`. */
    start: string;
    /** The keys of the note's reminders that the move replaces. */
    replacedKeys: string[];
}

type NoAnswer = Exclude<AnswerOutcome, { outcome: "answered" }>;

const LIVE_FORMS = new Set<ReminderTag["form"]>([ "due", "return", "back" ]);
const TEN_MINUTES: ReminderDuration = { days: 0, minutes: 10 };
/** The statuses of a note's reminders, from the one that the icon shows first. */
const STATUS_ORDER: ReminderStatus[] = [ "due", "snoozed", "scheduled", "dismissed" ];
const MS_PER_SECOND = 1000;
const MS_PER_MINUTE = 60_000;

/** The answers that the programs of this instance gave in the last minute. */
const programAnswers = new AnswerBudget();

/** The generation of `raisedAt`; `invalid-input` for a value that is no UTC time. */
export function toCardRef(id: string, raisedAt: string): CardRef {
    const raisedAtMs = parseUtcDateTime(raisedAt);
    if (raisedAtMs === null) {
        throw new ReminderAnswerError("invalid-input");
    }
    return { id, raisedAtMs };
}

/**
 * The reminder of the generation of an ID that the view shows at `nowMs`, the one that an answer
 * at that moment acts on. `null` when the view shows no generation of a reminder under the ID.
 */
export function readCard(
    id: string, { nowMs = Date.now() }: { nowMs?: number } = {}
): ReminderCardInfo | null {
    const card = findShownCard(id, nowMs);
    if (!card) {
        return null;
    }
    const state = readState(card.noteId, card.tag.key);
    const found = findReminder(card.noteId, id);
    const isLive = LIVE_FORMS.has(card.tag.form);
    // A snooze of a card that counts no more is no answer: its card will not return.
    const isGone = isLive && isCardGone(found, card)
        && !(state?.kind === "dismissed" && isCardCovered(state, card));
    const isWaiting = isLive && !isGone && !(state && isCardCovered(state, card));
    return {
        id,
        raisedAt: formatUtcDateTime(card.raisedAtMs),
        noteId: card.noteId,
        occurrence: card.tag.occurrence,
        isWaiting,
        ...(isWaiting || isGone ? {} : describeAnswerOf(state, card)),
        isHeld: isCardHeld(card.row),
        ...describePrompts(found),
        ...(found ? {
            start: toAnswerStart(found.definition.start), notifyBefore: found.definition.edge
        } : {}),
        zone: readStoredOption("reminderTimeZone")
    };
}

/**
 * What the prompts of the buttons need for the generation of an ID that the view shows at `nowMs`:
 * the delay of a Snooze, whether a Dismiss takes new dates, and the dates of the reminder. The
 * defaults where the view shows no card of a reminder.
 *
 * @param raisedAtMs the pressed generation, which adds what the choice of a state needs while the
 *   view shows it and it takes one.
 */
export function readCardPrompt(
    id: string, { nowMs = Date.now(), raisedAtMs }: { nowMs?: number; raisedAtMs?: number } = {}
): ReminderPromptInfo {
    const card = findShownCard(id, nowMs);
    const found = card ? findReminder(card.noteId, id) : null;
    const end = found ? formatReminderEnd(found.definition.dates) : null;
    const prompts = describePrompts(found);
    const task = raisedAtMs === undefined ? null : findMarkedTask({ id, raisedAtMs }, nowMs);
    return {
        ...prompts,
        // A card that counts no more is dismissed without a new date.
        asksForReschedule: prompts.asksForReschedule && !(card && isCardGone(found, card)),
        ...(found ? { start: toAnswerStart(found.definition.start) } : {}),
        ...(end ? { end } : {}),
        ...(task ? { mark: describeMark(task, nowMs) } : {})
    };
}

/**
 * Snoozes a card: the state `snoozed`, until now plus the duration or, without one, plus the
 * reminder's own snooze, and the entry in the card's place. A card that counts no more takes no
 * snooze, which would not return.
 */
export function snoozeCard(
    ref: CardRef, { duration }: { duration?: string }, context: AnswerContext
): AnswerOutcome {
    const nowMs = context.nowMs ?? Date.now();
    const given = duration === undefined ? null : parseReminderDuration(duration, "snooze");
    if (duration !== undefined && !given) {
        throw new ReminderAnswerError("invalid-input");
    }
    const card = findCard(ref, context.source, nowMs);
    if ("outcome" in card) {
        return card;
    }
    const found = findReminder(card.noteId, ref.id);
    if (isCardGone(found, card)) {
        return { outcome: "not-waiting", isRetired: true };
    }
    const length = given ?? readSnooze(found);
    checkProgram(context, nowMs);

    const untilMs = getSnoozeEnd(length, card.raisedAtMs, nowMs, readZone());
    const state: ReminderState = {
        key: card.tag.key,
        occurrence: card.tag.occurrence,
        kind: "snoozed",
        answeredMs: card.raisedAtMs,
        untilMs,
        atMs: nowMs
    };
    // A value that would not read back is a fault of the code.
    if (!parseReminderState(formatReminderState(state))) {
        throw new ReminderAnswerError("invalid-input");
    }
    if (!writeAnswer(card, state, null, { ...context, nowMs })) {
        return { outcome: "not-waiting" };
    }
    countProgram(context, nowMs);
    return {
        outcome: "answered",
        result: {
            answer: "snoozed", occurrence: state.occurrence, until: formatUtcDateTime(untilMs)
        }
    };
}

/**
 * Dismisses a card: the state `dismissed` and the entry in the card's place. With `start`, also
 * moves the reminder to that start in the same transaction, and to `end` where it is given;
 * without `end`, the end moves as far as the start. A card that counts no more takes a plain
 * Dismiss of a user alone, which puts the entry in its place.
 */
export function dismissCard(
    ref: CardRef, { start, end }: { start?: string; end?: string }, context: AnswerContext
): AnswerOutcome {
    const nowMs = context.nowMs ?? Date.now();
    if (start === undefined && end !== undefined) {
        throw new ReminderAnswerError("invalid-input");
    }
    const newStart = start === undefined ? null : readNewStart(start, end);
    const card = findCard(ref, context.source, nowMs);
    if ("outcome" in card) {
        return card;
    }
    const found = findReminder(card.noteId, ref.id);
    if ((newStart || context.source === "program") && isCardGone(found, card)) {
        return { outcome: "not-waiting", isRetired: true };
    }
    if (newStart && (!found || !asksForReschedule(found))) {
        throw new ReminderAnswerError("no-reschedule");
    }
    if (newStart?.end && found && getClassOf(found.definition).dates.endDate === null) {
        throw new ReminderAnswerError("invalid-input");
    }
    const planned = found && newStart ? planStart(found, newStart, nowMs) : null;
    checkProgram(context, nowMs);

    const state = toDismissal(card, nowMs);
    if (!writeAnswer(card, state, planned, { ...context, nowMs })) {
        return { outcome: "not-waiting" };
    }
    countProgram(context, nowMs);

    const result: ReminderAnswerResult = { answer: "dismissed", occurrence: state.occurrence };
    if (planned) {
        result.start = planned.start;
    }
    return { outcome: "answered", result };
}

/**
 * Sets the state of a task from the card of its own due date: a Dismiss of the card and of the
 * other cards that the state covers, and the label changes that the window planned, in one
 * transaction. Everything that the plan was made from is compared before, so a request that
 * another change overtook writes nothing.
 *
 * @throws ReminderAnswerError `invalid-input` for a body of another form, and `stale` for a card
 *   that takes no state now and for a plan made from something that has changed.
 */
export function markCard(
    body: unknown, { nowMs = Date.now(), notifications }: Omit<AnswerContext, "source"> = {}
): ReminderMarkResponse {
    const request = readMarkRequest(body);
    if (!request) {
        throw new ReminderAnswerError("invalid-input");
    }
    const task = findMarkedTask(toCardRef(request.id, request.raisedAt), nowMs);
    if (!task || !isUpToDate(request, task, nowMs)) {
        throw new ReminderAnswerError("stale");
    }
    const { from, to, labels, changes } = request;
    const reminderIds = labels.filter(({ name, isOwned }) => isOwned && name === "reminder")
        .map(({ attributeId }) => attributeId);
    if (changes.some(({ attributeId }) =>
        attributeId !== undefined && !reminderIds.includes(attributeId))) {
        throw new ReminderAnswerError("invalid-input");
    }

    const { card, otherCards } = task;
    const { noteId } = card;
    const valueOf = (label: TaskStateLabelName) =>
        changes.find(({ name }) => name === label)?.value;
    // A move leaves the task open. A state that closes it can put it on the last date of its rule.
    const state = valueOf("taskState");
    const isClosed = state === undefined ? isClosingState(from) : state === to.name;
    const answered = {
        occurrence: card.tag.occurrence,
        isClosing: isClosingState(to),
        nextDate: isClosed ? null : valueOf("dueDate")
    };
    const covered = otherCards.filter(({ tag }) => isCoveredByAnswer(tag.occurrence, answered));
    const written = writeWhole(() => {
        for (const answeredCard of [ card, ...covered ]) {
            writeAnswer(answeredCard, toDismissal(answeredCard, nowMs), null,
                { nowMs, notifications });
        }
        return writeLabels(noteId, changes);
    });
    // A script that the writes ran can have deleted the task, and then nothing takes them back.
    return { undo: { noteId, labels: readPlanLabels(noteId) ?? [], ...written } };
}

/**
 * Takes back the label changes of `markCard()` in one transaction, while the task has the labels
 * that it left. The answers of the cards stay.
 *
 * @throws ReminderAnswerError `invalid-input` for a body of another form or with a label that is
 *   not the note's, and `stale` once a label of the task has changed.
 */
export function undoMark(body: unknown) {
    const request = readMarkUndoRequest(body);
    if (!request) {
        throw new ReminderAnswerError("invalid-input");
    }
    const { noteId, labels, restore, added } = request;
    const current = readPlanLabels(noteId);
    if (!current || !isSamePlanLabels(labels, current)) {
        throw new ReminderAnswerError("stale");
    }
    const ownIds = current.filter(({ name, isOwned }) => isOwned && isStateLabelName(name))
        .map(({ attributeId }) => attributeId);
    if (!added.every((attributeId) => ownIds.includes(attributeId))
        || !restore.every((label) => isStoredOnNote(noteId, label))) {
        throw new ReminderAnswerError("invalid-input");
    }
    writeWhole(() => restoreTaskLabels(noteId, { restore, added }));
}

/**
 * The backend handler of the cards of every class (`REMINDER_HANDLERS`): answers a card for a press
 * of its button through a backend port, `snooze` with `input.duration` and `dismiss` with
 * `input.start`, as the actor of the press. A press and the routes share this command path, so they
 * never disagree on a card.
 *
 * @throws ReminderAnswerError `invalid-input` for another action, such as `mark`, whose changes a
 *   window plans, or for an input that is no text.
 */
export function answerPress(request: BackendActionRequest): ReturnType<BackendActionHandler> {
    const { notification, action, input, actor, nowMs } = request;
    const ref = toCardRef(notification.id, notification.raisedAt);
    const context: AnswerContext = { nowMs, source: actor };
    let outcome: AnswerOutcome;
    if (action.id === "snooze") {
        outcome = snoozeCard(ref, { duration: readTextInput(input.duration) }, context);
    } else if (action.id === "dismiss") {
        outcome = dismissCard(ref, { start: readTextInput(input.start) }, context);
    } else {
        throw new ReminderAnswerError("invalid-input");
    }

    if (outcome.outcome === "answered") {
        return { outcome: "handled", result: outcome.result };
    }
    return outcome.outcome === "not-waiting" ? { outcome: "stale" } : { outcome: "not-found" };
}

/**
 * When a snooze ends: now plus the duration, its days counted on the clock of the reminder zone and
 * its hours and minutes added to the instant that they give, as a whole second, at least a second
 * after the answered card.
 */
export function getSnoozeEnd(
    { days, minutes }: ReminderDuration, answeredMs: number, nowMs: number, zone: ReminderZone
) {
    let endMs = nowMs;
    if (days > 0) {
        const localMinutes = zone.toLocalMinutes(nowMs) + days * MINUTES_PER_DAY;
        endMs = zone.toInstant(localMinutes) + nowMs % MS_PER_MINUTE;
    }
    endMs = Math.max(endMs + minutes * MS_PER_MINUTE, answeredMs + MS_PER_SECOND);
    return Math.ceil(endMs / MS_PER_SECOND) * MS_PER_SECOND;
}

/**
 * The walked attributes of a note as `writeNewStart()` leaves them. A date goes on the first label
 * of its name that the note owns, or on a new label after the note's own ones; `null` removes the
 * note's labels of the name, so that an inherited one shows through. A shorthand gets its new
 * value.
 */
export function applyPlannedWrites(
    noteId: string, list: ReminderRow[], { writes, shorthand }: StartWrites
): ReminderRow[] {
    let planned = list.map((row) => row.attribute.attributeId === shorthand?.attributeId
        ? { ...row, attribute: { ...row.attribute, value: shorthand.value } }
        : row);

    for (const { name, value } of writes) {
        const isOwned = ({ attribute }: ReminderRow) => attribute.noteId === noteId
            && attribute.type === "label" && attribute.name === name;
        const index = planned.findIndex(isOwned);
        if (value === null) {
            planned = planned.filter((row) => !isOwned(row));
        } else if (index >= 0) {
            planned = planned.map((row, rowIndex) => rowIndex === index
                ? { ...row, attribute: { ...row.attribute, value } }
                : row);
        } else {
            let end = 0;
            for (const [ rowIndex, { attribute } ] of planned.entries()) {
                if (attribute.noteId === noteId) {
                    end = rowIndex + 1;
                }
            }
            const label = {
                attributeId: "", noteId, type: "label" as const, name, value,
                position: Infinity, isInheritable: false, utcDateModified: undefined
            };
            planned = [ ...planned.slice(0, end), { attribute: label, sinceMs: Infinity },
                ...planned.slice(end) ];
        }
    }
    return planned;
}

/** Forgets the answers that programs gave, for a spec that counts them from zero. */
export function clearProgramAnswers() {
    programAnswers.clear();
}

/** Whether the service shows a reminder, read at `nowMs` as the commit reads it. */
export function readRaiseOutlook(
    definition: ReminderDefinition, { nowMs = Date.now() }: { nowMs?: number } = {}
): RaiseOutlook {
    const zone = getReminderZone(readStoredOption("reminderTimeZone"));
    const allDayTime = readAllDayTime(readStoredOption("reminderAllDayTime"));
    const { newest, answer, schedule } = readScheduleFacts(toTarget(definition),
        { zone, allDayTime, nowMs });
    if (!zone || !schedule) {
        return "no-time-zone";
    }

    const card = newest?.card;
    const isCardWaiting = !!card && LIVE_FORMS.has(card.tag.form)
        && !(answer && isCardCovered(answer, card))
        && !isCardRetired(definition, card, { zone, allDayTime });
    const current = schedule.current
        ? formatLocalDateTime(schedule.current.occurrence, !definition.schedule.isAllDay)
        : null;
    if (isCardWaiting && (current === null || current === card.tag.occurrence)) {
        return "waiting";
    }
    if (!schedule.isFinished) {
        return isReminderCategoryOff() ? "reminders-off" : "scheduled";
    }
    // Read as if nobody had answered and the task were open, what is left was passed by itself.
    const unanswered = getReminderSchedule(withoutLastingPause(definition.schedule), {
        zone, allDayTime, answer: null, effectiveSinceMs: definition.effectiveSinceMs, nowMs
    });
    if (unanswered.isFinished) {
        return "past";
    }
    return isSuppressed(definition.schedule, { zone, allDayTime }) ? "suppressed" : "dismissed";
}

/**
 * The snoozes that the service counts as pending at `nowMs`: the answer that counts is a snooze
 * that has not ended, and no later date of its reminder has come. A snooze that counts no more
 * (`isRetired()`) is left out. Read from the state labels and the stored entries, since an answer
 * can leave no entry. Empty without a reminder zone.
 */
export function listPendingSnoozes(
    { nowMs = Date.now() }: { nowMs?: number } = {}
): PendingSnooze[] {
    const zone = getReminderZone(readStoredOption("reminderTimeZone"));
    if (!zone) {
        return [];
    }
    const allDayTime = readAllDayTime(readStoredOption("reminderAllDayTime"));
    const snoozes: PendingSnooze[] = [];
    for (const noteId of findSnoozedNotes(nowMs)) {
        const list = walkReminderNote(noteId);
        if (typeof list === "string") {
            continue;
        }
        const { reminders } = readRemindersFrom(noteId, list, readDefinitionSettings());
        for (const definition of reminders) {
            const { countedAnswer: answer, schedule } = readScheduleFacts(toTarget(definition),
                { zone, allDayTime, nowMs });
            const untilMs = answer?.untilMs ?? null;
            // A snooze that has ended is current, as is a later date that has come.
            if (!answer || untilMs === null || schedule?.current) {
                continue;
            }
            snoozes.push({
                id: definition.notificationId,
                noteId,
                reminderClass: definition.reminderClass,
                occurrence: answer.occurrence,
                untilMs,
                description: describeReturn(definition, { ...answer, untilMs })
            });
        }
    }
    return snoozes.sort((a, b) => a.untilMs - b.untilMs || a.id.localeCompare(b.id));
}

/**
 * The status of each note's reminders at `nowMs`, read as the commit reads it. A note is left out
 * when none of its reminders notified or ever notifies, or without a zone.
 */
export function readReminderStatuses(
    noteIds: Iterable<string>, { nowMs = Date.now() }: { nowMs?: number } = {}
): Map<string, NoteReminderStatus> {
    const statuses = new Map<string, NoteReminderStatus>();
    const zone = getReminderZone(readStoredOption("reminderTimeZone"));
    if (!zone) {
        return statuses;
    }
    const allDayTime = readAllDayTime(readStoredOption("reminderAllDayTime"));
    const settings = readDefinitionSettings();
    const pass = createLabelWalkPass();
    for (const noteId of noteIds) {
        let shown: NoteReminderStatus | null = null;
        for (const definition of readNoteReminders(noteId, settings, pass).reminders) {
            const facts = readScheduleFacts(toTarget(definition), { zone, allDayTime, nowMs });
            const status = readStatus(definition, facts, { zone, allDayTime });
            if (status && (!shown || isShownBefore(status, shown, nowMs))) {
                shown = status;
            }
        }
        if (shown) {
            statuses.set(noteId, shown);
        }
    }
    return statuses;
}

/**
 * The answers that count at `nowMs` for the notifications of a note's reminders: a dismissal until
 * a later occurrence comes, and a snooze until it ends. A reminder that its closed task keeps back
 * has `suppressed` in their place. Empty without a reminder zone.
 */
export function readNoteAnswers(
    noteId: string, { nowMs = Date.now() }: { nowMs?: number } = {}
): ReminderNoteAnswer[] {
    const zone = getReminderZone(readStoredOption("reminderTimeZone"));
    if (!zone) {
        return [];
    }
    const allDayTime = readAllDayTime(readStoredOption("reminderAllDayTime"));
    const answers: ReminderNoteAnswer[] = [];
    for (const definition of readNoteReminders(noteId, readDefinitionSettings()).reminders) {
        const { reminderClass } = definition;
        const base = {
            ...(getReminderClass(reminderClass).isDefault ? {} : { class: reminderClass }),
            attributeId: definition.shorthandAttributeId,
            notifyBefore: definition.edge
        };
        if (isSuppressed(definition.schedule, { zone, allDayTime })) {
            answers.push({ ...base, answer: "suppressed" });
            continue;
        }
        const { answer, countedAnswer, schedule } = readScheduleFacts(toTarget(definition),
            { zone, allDayTime, nowMs });
        // A later occurrence, or the card back from an ended snooze, replaces the answer. A snooze
        // that will not return is none.
        if (!answer || schedule?.current || answer.kind !== countedAnswer?.kind) {
            continue;
        }
        answers.push({
            ...base,
            answer: answer.kind,
            occurrence: answer.occurrence,
            ...(answer.untilMs === null ? {} : { until: formatUtcDateTime(answer.untilMs) })
        });
    }
    return answers;
}

/**
 * The card that an answer names: the generation that the view shows, when it is the named one and a
 * card. For a program, a card that the stored state covers is answered already.
 */
function findCard(
    ref: CardRef, source: AnswerContext["source"], nowMs: number
): ShownCard | NoAnswer {
    const card = findShownCard(ref.id, nowMs);
    if (!card) {
        return { outcome: "not-found" };
    }
    if (card.raisedAtMs !== ref.raisedAtMs || !LIVE_FORMS.has(card.tag.form)) {
        return { outcome: "not-waiting" };
    }
    const state = source === "program" ? readState(card.noteId, card.tag.key) : null;
    return state && isCardCovered(state, card) ? { outcome: "not-waiting" } : card;
}

/** The Dismiss of a card at `nowMs`. */
function toDismissal({ tag, raisedAtMs }: ShownCard, nowMs: number): ReminderState {
    return {
        key: tag.key, occurrence: tag.occurrence, kind: "dismissed", answeredMs: raisedAtMs,
        untilMs: null, atMs: nowMs
    };
}

/**
 * The task of the card that a request names, when it is the generation that the view shows and it
 * takes a state at `nowMs`; `null` for any other one.
 */
function findMarkedTask(ref: CardRef, nowMs: number): MarkedTask | null {
    const card = findShownCard(ref.id, nowMs);
    const found = card?.raisedAtMs === ref.raisedAtMs ? findReminder(card.noteId, ref.id) : null;
    if (!card || !found || !takesState(found.definition, card, nowMs)) {
        return null;
    }
    const otherCards = found.note.reminders
        .filter(({ notificationId }) => notificationId !== ref.id)
        .flatMap((definition) => {
            const other = findShownCard(definition.notificationId, nowMs);
            return other && takesState(definition, other, nowMs) ? [ other ] : [];
        });
    return { ...found, card, otherCards };
}

/**
 * Whether a card waits for a state of its task: it is about the task's own due date, its
 * occurrence counts, no stored answer covers it, and a Dismiss now would replace the stored one,
 * which a device whose clock is ahead can have dated later.
 */
function takesState(definition: ReminderDefinition, card: ShownCard, nowMs: number) {
    const stored = readState(card.noteId, card.tag.key);
    return definition.shorthandAttributeId === null
        && REMINDER_CLASS_BEHAVIOR[definition.reminderClass].hasMarkAction
        && LIVE_FORMS.has(card.tag.form) && !isCardGone({ definition }, card)
        && !(stored && (isCardCovered(stored, card)
            || compareStates(toDismissal(card, nowMs), stored) <= 0));
}

/** What the choice of a state for a task needs at `nowMs`. */
function describeMark(task: MarkedTask, nowMs: number): ReminderMarkInfo {
    const nextMs = readNextNotice(task, nowMs);
    return {
        day: formatLocalDate(Math.floor(readZone().toLocalMinutes(nowMs) / MINUTES_PER_DAY)),
        otherCards: task.otherCards.map(({ row, raisedAtMs, tag }) => ({
            id: row.id, raisedAt: formatUtcDateTime(raisedAtMs), occurrence: tag.occurrence
        })),
        ...(nextMs === null ? {} : { nextAt: formatUtcDateTime(nextMs) })
    };
}

/**
 * When the date of a card notifies again while its task is open: at a notification time that has
 * not come, or at the end of a snooze. The cards about the date that wait are answered with it,
 * also those that a clock ahead raised before their time. `null` for never, as with the category
 * off, while the service raises nothing.
 */
function readNextNotice({ card, otherCards, definition, note }: MarkedTask, nowMs: number) {
    const occurrence = parseLocalDateTime(card.tag.occurrence);
    if (occurrence === null || isReminderCategoryOff()) {
        return null;
    }
    const allDayTime = readAllDayTime(readStoredOption("reminderAllDayTime"));
    const context = { zone: readZone(), allDayTime, nowMs };
    const answeredIds = [ card, ...otherCards ]
        .filter(({ tag }) => tag.occurrence === card.tag.occurrence).map(({ row }) => row.id);
    const times = note.reminders
        .filter((reminder) => isSameSource(reminder, definition)
            && !answeredIds.includes(reminder.notificationId))
        .flatMap((reminder) => {
            const schedule = withPauseEndedAt(reminder.schedule, nowMs);
            const facts = readScheduleFacts(toTarget({ ...reminder, schedule }), context);
            const answer = toScheduleAnswer(facts.countedAnswer);
            // The dates before this one give way to it, whether they are answered or not.
            const answered = Math.max(answer?.occurrence ?? -Infinity, occurrence - 1);
            const next = findNextOccurrence(schedule, {
                ...context, effectiveSinceMs: reminder.effectiveSinceMs,
                answer: { kind: "dismissed", occurrence: answered }
            });
            if (next?.occurrence === occurrence) {
                return [ next.dueMs ];
            }
            // A snooze gives way to a later date that is due by its end.
            return answer?.kind === "snoozed" && answer.occurrence === occurrence
                && answer.untilMs > nowMs && !facts.schedule?.current
                && (!next || answer.untilMs < next.dueMs)
                ? [ answer.untilMs ]
                : [];
        });
    return times.length > 0 ? Math.min(...times) : null;
}

/**
 * Whether what a request was made from still holds: what its two states mean, the other cards that
 * wait, the labels of the task, and the day and the next notification that it relies on.
 */
function isUpToDate(
    { from, to, otherCards, labels, day, nextAt }: ReminderMarkRequest, task: MarkedTask,
    nowMs: number
) {
    const states = getTaskStates();
    const hasSameMeaning = ({ id, name, isCompleted }: TaskStateMeaning) => {
        const state = describeTaskState(states, name);
        return state.id === id && state.isCompleted === isCompleted;
    };
    const current = describeMark(task, nowMs);
    return hasSameMeaning(from) && hasSameMeaning(to)
        && current.otherCards.length === otherCards.length
        && current.otherCards.every(({ id, raisedAt }) =>
            otherCards.some((card) => card.id === id && card.raisedAt === raisedAt))
        && isSamePlanLabels(labels, toPlanLabels(task.card.noteId, task.list))
        && (day === undefined || day === current.day)
        && (nextAt === undefined || nextAt === (current.nextAt ?? null));
}

/** The labels that a state of a task is planned from, or `null` for a note that is not read. */
function readPlanLabels(noteId: string) {
    const list = walkReminderNote(noteId);
    return typeof list === "string" ? null : toPlanLabels(noteId, list);
}

/** Whether a card is about an occurrence that counts no more, by the reminder of its ID. */
function isCardGone(found: Pick<FoundReminder, "definition"> | null, card: ShownCard) {
    return !!found && LIVE_FORMS.has(card.tag.form) && isCardRetired(found.definition, card, {
        zone: readZone(), allDayTime: readAllDayTime(readStoredOption("reminderAllDayTime"))
    });
}

function getClassOf({ reminderClass }: Pick<ReminderDefinition, "reminderClass">): ReminderClass {
    return getReminderClass(reminderClass);
}

/** How a card's occurrence was answered, as the commit counts it (`getAnswer()`). */
function describeAnswerOf(state: ReminderState | null, card: ShownCard) {
    const answer = getAnswer(state, card);
    if (answer?.occurrence !== card.tag.occurrence) {
        return {};
    }
    return answer.untilMs === null
        ? { answer: "dismissed" as const }
        : { answer: "snoozed" as const, until: formatUtcDateTime(answer.untilMs) };
}

/** The two checks of a program's answer: the cap of programs, and the budget of the producer. */
function checkProgram(
    { source, notifications = getNotificationService() }: AnswerContext, nowMs: number
) {
    if (source === "program" && (!programAnswers.hasRoom(nowMs)
        || notifications.checkBudget(REMINDER_PRODUCER, { nowMs }) !== null)) {
        throw new ReminderAnswerError("budget");
    }
}

function countProgram({ source }: AnswerContext, nowMs: number) {
    if (source === "program") {
        programAnswers.draw(nowMs);
    }
}

/**
 * Writes the state, the entry in the card's place and a planned start in one transaction, when the
 * state wins over the stored one. At the store's limit, with the category off or the budget used
 * up, the card is erased instead of demoted (design 6.5).
 */
function writeAnswer(
    card: ShownCard, state: ReminderState, planned: PlannedStart | null,
    { nowMs, notifications = getNotificationService() }:
        Pick<AnswerContext, "notifications"> & { nowMs: number }
) {
    return getSql().transactional(() => {
        if (!writeState(card.noteId, state)) {
            return false;
        }
        writeEntry(notifications, card.row, {
            tag: toDemotedTag(state),
            description: describeAnswer(state, readTextSettings()),
            note: readCardNote(card.noteId)
        }, {
            isStoreFull: store.getStoredNotifications().length >= NOTIFICATION_LIVE_LIMIT,
            nowMs
        });
        if (planned) {
            writeNewStart(planned);
        }
        return true;
    });
}

/**
 * The checks of a new start before anything is written. `null` for the reminder's own dates, which
 * move nothing; `date-passed` when the anchor of the edge that moves, the start or else the end,
 * is not after now.
 */
function planStart(found: FoundReminder, newStart: NewStart, nowMs: number) {
    const { definition } = found;
    const dates = toNewDates(newStart);
    const isStartMoved = toDefinitionStart(newStart) !== definition.start;
    if (!isStartMoved && (!newStart.end || isSameTimes(dates, definition.dates))) {
        return null;
    }
    const checked = checkEventDates(dates);
    /* v8 ignore next 3 -- `readNewStart()` read the dates */
    if ("fault" in checked) {
        throw new ReminderAnswerError("invalid-input");
    }
    const { times } = checked;
    const allDayTime = readAllDayTime(readStoredOption("reminderAllDayTime"));
    const edge = isStartMoved ? "start" : "end";
    const anchor = times.start + getAnchorOffset({ ...times, edge }, allDayTime);
    if (readZone().toInstant(anchor) <= nowMs) {
        throw new ReminderAnswerError("date-passed");
    }
    return planNewStart(found, newStart);
}

/**
 * Plans a new start whole: no date of a calendar entry goes into a label of reminders, the planned
 * labels give the start and the end asked for, and the note's reminders, read again over them,
 * keep their faults, their counts and the answered reminder at the new start. `date-unwritable`
 * otherwise.
 */
function planNewStart(found: FoundReminder, newStart: NewStart): PlannedStart {
    const { definition, note, list } = found;
    const writes = definition.shorthandAttributeId === null
        ? planEntryWrites(found, newStart)
        : planShorthandWrite(definition.shorthandAttributeId, getClassOf(definition), newStart);
    const after = writes
        ? readRemindersFrom(definition.noteId, applyPlannedWrites(definition.noteId, list, writes),
            readDefinitionSettings())
        : null;
    if (!writes || !after || !keepsReminders(found, after, toDefinitionStart(newStart))) {
        throw new ReminderAnswerError("date-unwritable");
    }

    const keys = new Set(after.reminders.map(({ key }) => key));
    return {
        ...writes,
        noteId: definition.noteId,
        start: toAnswerStart(toDefinitionStart(newStart)),
        replacedKeys: note.reminders.map(({ key }) => key).filter((key) => !keys.has(key))
    };
}

/**
 * The writes of the dates of the reminder's class, those of a calendar entry under the names that
 * `#calendar:` gives them, at the new start and end. `null` for a write into a label of reminders,
 * or for labels that do not give back the moved dates.
 */
function planEntryWrites(
    { definition, list }: FoundReminder, newStart: NewStart
): StartWrites | null {
    const attributes = list.map(({ attribute }) => attribute);
    const read = createLabelReader(attributes);
    const reminderClass = getClassOf(definition);
    const { startDate, startTime, endDate, endTime } = readEventLabels(read, reminderClass);
    /* v8 ignore next 3 -- a longhand definition has a start date */
    if (startDate === null) {
        return null;
    }
    const moved = moveDates({ startDate, startTime, endDate, endTime }, newStart);
    /* v8 ignore next 3 -- the dates of a definition read, and so does a checked start */
    if (!moved) {
        return null;
    }
    const readInherited = createLabelReader(attributes.filter(({ noteId }) =>
        noteId !== definition.noteId));
    const writes = planEventDateWrites({ read, readInherited }, moved,
        { skipsUnchanged: true, reminderClass });
    if (writes.some(({ name }) => isReminderGrantLabel(name) || isReminderServiceLabel(name))) {
        return null;
    }

    const planned = { writes, shorthand: null };
    const after = readEventLabels(createLabelReader(applyPlannedWrites(
        definition.noteId, list, planned).map(({ attribute }) => attribute)), reminderClass);
    const isMoved = after.startDate !== null && isSameTimes({
        startDate: after.startDate, startTime: after.startTime, endDate: after.endDate,
        endTime: after.endTime
    }, moved);
    return isMoved ? planned : null;
}

/** The new value of a shorthand's own label; `null` for one that does not give the moved dates. */
function planShorthandWrite(
    attributeId: string, reminderClass: ReminderClass, newStart: NewStart
): StartWrites | null {
    const label = becca.getAttributeOrThrow(attributeId);
    const parsed = parseReminderShorthand(label.value, reminderClass);
    /* v8 ignore next 3 -- the definition was read from this label just now */
    if ("fault" in parsed) {
        return null;
    }
    const moved = moveDates(parsed.reminder.dates, newStart);
    /* v8 ignore next 3 -- the dates of a shorthand read, and so does a checked start */
    if (!moved) {
        return null;
    }
    const value = replaceShorthandDates(label.value, parsed.reminder, moved);
    const reread = parseReminderShorthand(value, reminderClass);
    if ("fault" in reread || !isSameTimes(reread.reminder.dates, moved)) {
        return null;
    }
    return { writes: [], shorthand: { attributeId, value } };
}

/** Whether two sets of dates give the same start and end, as a reminder reads them. */
function isSameTimes(actual: EventDates, expected: EventDates) {
    const read = (dates: EventDates): EventTimes | null => {
        const checked = checkEventDates(dates);
        return "fault" in checked ? null : checked.times;
    };
    const a = read(actual);
    const b = read(expected);
    return !!a && !!b && a.start === b.start && a.end === b.end && a.isAllDay === b.isAllDay;
}

/**
 * Whether the reminders read over the planned labels keep what the note has: no fault that it does
 * not have now, as many longhand and shorthand reminders, each reminder of the moved source with
 * its edge and its lead time at the new start, and each key of another source with its owner.
 */
function keepsReminders({ definition, note }: FoundReminder, after: NoteReminders, start: string) {
    const isMoved = (reminder: ReminderDefinition) => isSameSource(reminder, definition);
    const isLonghand = ({ shorthandAttributeId }: ReminderDefinition) =>
        shorthandAttributeId === null;
    const countLonghand = (reminders: ReminderDefinition[]) => reminders.filter(isLonghand).length;
    const countFaults = (read: NoteReminders, code: string) =>
        read.faults.filter((fault) => fault.code === code).length;
    const describe = ({ edge, schedule }: ReminderDefinition) =>
        `${edge} ${formatReminderDuration(schedule.leadTime)}`;

    const isMovedWhole = note.reminders.filter(isMoved)
        .every((reminder) => after.reminders.some((moved) => isMoved(moved)
            && describe(moved) === describe(reminder) && moved.start === start));
    const owners = new Map<string, ReminderSource>(after.reminders.map((reminder) =>
        [ reminder.key, reminder ]));
    const keepsOwners = note.reminders.filter((reminder) => !isMoved(reminder))
        .every((reminder) => {
            const owner = owners.get(reminder.key);
            return !!owner && isSameSource(owner, reminder);
        });
    return [ "unreadable", "unsupported" ].every((code) =>
        countFaults(after, code) <= countFaults(note, code))
        && after.reminders.length === note.reminders.length
        && countLonghand(after.reminders) === countLonghand(note.reminders)
        && isMovedWhole && keepsOwners;
}

/**
 * Writes a planned start: the shorthand's own label or the dates of a calendar entry, one write
 * after the other, then removes the states and marks of the keys that the move replaces.
 */
function writeNewStart(planned: PlannedStart) {
    if (planned.shorthand) {
        const label = becca.getAttributeOrThrow(planned.shorthand.attributeId);
        label.value = planned.shorthand.value;
        label.save();
    }
    writeLabels(planned.noteId, planned.writes);
    for (const key of planned.replacedKeys) {
        removeStateAndMarks(planned.noteId, key);
    }
}

/** The reminder of a note whose notification ID is `id` now, with every reminder of the note. */
function findReminder(noteId: string, id: string): FoundReminder | null {
    const list = walkReminderNote(noteId);
    if (typeof list === "string") {
        return null;
    }
    const note = readRemindersFrom(noteId, list, readDefinitionSettings());
    const definition = note.reminders.find(({ notificationId }) => notificationId === id);
    return definition ? { definition, note, list } : null;
}

/**
 * Whether the icon shows reminder `a` before `b`: by `STATUS_ORDER`, then the one nearest to now.
 * Of one status, that is the latest one that came, the earliest one ahead, or the snooze that
 * ends first.
 */
function isShownBefore(a: NoteReminderStatus, b: NoteReminderStatus, nowMs: number) {
    if (a.status !== b.status) {
        return STATUS_ORDER.indexOf(a.status) < STATUS_ORDER.indexOf(b.status);
    }
    const distance = ({ timeMs, untilMs }: NoteReminderStatus) =>
        Math.abs((untilMs ?? timeMs) - nowMs);
    return distance(a) < distance(b);
}

/** The notes with a state, or a stored entry, of a snooze that has not ended at `nowMs`. */
function findSnoozedNotes(nowMs: number) {
    const noteIds = new Set<string>();
    for (const label of becca.findAttributes("label", STATE_LABEL)) {
        if ((parseReminderState(label.value)?.untilMs ?? 0) > nowMs) {
            noteIds.add(label.noteId);
        }
    }
    for (const row of store.getStoredNotifications()) {
        const tag = row.producer === REMINDER_PRODUCER_NAME ? parseReminderTag(row.tag ?? "") : null;
        if (row.noteId && tag?.form === "snoozed" && tag.untilMs > nowMs) {
            noteIds.add(row.noteId);
        }
    }
    return noteIds;
}

/** The public description of the card that a snooze brings back, as a waiting card shows it. */
function describeReturn(
    definition: ReminderDefinition, answer: ReminderAnswer & { untilMs: number }
) {
    const occurrence = parseLocalDateTime(answer.occurrence);
    /* v8 ignore next 3 -- a state and a tag hold an occurrence that reads */
    if (occurrence === null) {
        return "";
    }
    return buildLiveCard(toLiveCard(definition, {
        id: definition.notificationId,
        raisedAtMs: answer.untilMs,
        tag: { form: "return", key: answer.key, occurrence: answer.occurrence, atMs: answer.atMs },
        note: readCardNote(definition.noteId),
        occurrence
    }), readTextSettings()).description;
}

/**
 * Whether a Dismiss takes a new date (design 6.4): the reminder has `askForReschedule` and does not
 * repeat, the dates of a calendar entry are its own, and it is scheduled last in its source.
 */
function asksForReschedule(found: FoundReminder) {
    const { definition, list } = found;
    return definition.asksForReschedule && definition.recurrence === null
        && (definition.shorthandAttributeId !== null
            || !hasSharedDates(definition.noteId, list, getClassOf(definition)))
        && isScheduledLast(found);
}

/**
 * Whether a reminder is the one that its source schedules last, where the source notifies about
 * the start and about the end: by the due time, then the end after the start, then the key. In a
 * source of one edge, every reminder is.
 */
function isScheduledLast({ definition, note }: FoundReminder) {
    const source = note.reminders.filter((reminder) => isSameSource(reminder, definition));
    if (source.every(({ edge }) => edge === definition.edge)) {
        return true;
    }
    const context = {
        zone: readZone(), allDayTime: readAllDayTime(readStoredOption("reminderAllDayTime"))
    };
    const dueOf = (reminder: ReminderDefinition) =>
        getDueTime(reminder.schedule, reminder.schedule.start, context);
    const isEnd = (reminder: ReminderDefinition) => Number(reminder.edge === "end");
    const ordered = [ ...source ].sort((a, b) => dueOf(a) - dueOf(b) || isEnd(a) - isEnd(b)
        || compareText(a.key, b.key));
    return ordered[ordered.length - 1].key === definition.key;
}

/**
 * Whether another note can read the dates that a class reads of a note: a `template` or `inherit`
 * relation names the note, or the note has a child and owns, as inheritable, a label under a name
 * that a new date can write. Reads no note but this one and the relations that name it.
 */
function hasSharedDates(noteId: string, list: ReminderRow[], reminderClass: ReminderClass) {
    if (isTakenAsTemplate(noteId)) {
        return true;
    }
    const note = becca.getNoteOrThrow(noteId);
    if (!note.hasChildren()) {
        return false;
    }
    const read = createLabelReader(list.map(({ attribute }) => attribute));
    const names = listEventDateWriteNames(read, reminderClass);
    return names.some((name) =>
        note.getOwnedLabels(name).some(({ isInheritable }) => isInheritable));
}

/**
 * A new start in the form of the start of a shorthand, with a new end as a shorthand writes it;
 * `invalid-input` for other text, and for an end before the start.
 */
function readNewStart(text: string, endText?: string): NewStart {
    const start = parseReminderStart(text);
    if (!start) {
        throw new ReminderAnswerError("invalid-input");
    }
    if (endText === undefined) {
        return start;
    }
    const dates = parseReminderDates(text, endText);
    if (!dates) {
        throw new ReminderAnswerError("invalid-input");
    }
    return { ...start, end: { endDate: dates.endDate, endTime: dates.endTime } };
}

/** The dates of a new start, with the end that it names, else none. */
function toNewDates({ startDate, startTime, end }: NewStart): EventDates {
    return { startDate, startTime, endDate: end?.endDate ?? null, endTime: end?.endTime ?? null };
}

/** `dates` at a new start, with the end that it names, else with the end moved as far. */
function moveDates(dates: EventDates, newStart: NewStart) {
    const { startDate, startTime } = newStart;
    return newStart.end ? toNewDates(newStart) : moveEventDates(dates, { startDate, startTime });
}

/** A start in the form of a definition: `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm`. */
function toDefinitionStart({ startDate, startTime }: Pick<EventDates, "startDate" | "startTime">) {
    return startTime ? `${startDate}T${startTime}` : startDate;
}

/** A start of a definition in the form of an answer and an offer: `YYYY-MM-DD [HH:mm]`. */
function toAnswerStart(start: string) {
    return start.replace("T", " ");
}

/** The fields of the prompts that come from a card's reminder, or their defaults without one. */
function describePrompts(found: FoundReminder | null) {
    return {
        class: found?.definition.reminderClass ?? null,
        snooze: formatReminderDuration(readSnooze(found)),
        asksForReschedule: !!found && asksForReschedule(found),
        isEntryDate: found?.definition.shorthandAttributeId === null
    };
}

/** The duration of a Snooze without one: the reminder's own, else 10 minutes. */
function readSnooze(found: FoundReminder | null): ReminderDuration {
    return found?.definition.snooze ?? TEN_MINUTES;
}

/** The reminder zone; UTC while it is empty or not known, in which nothing is raised. */
function readZone() {
    return getReminderZone(readStoredOption("reminderTimeZone")) ?? new ReminderZone("UTC");
}

/** The synced options that the text of a demoted card reads (design 6.3). */
function readTextSettings() {
    return {
        locale: readStoredOption("formattingLocale") || readStoredOption("locale"),
        zone: readStoredOption("reminderTimeZone")
    };
}

/** An input of a press as text. @throws ReminderAnswerError `invalid-input` for another type. */
function readTextInput(value: unknown): string | undefined {
    if (value === undefined || typeof value === "string") {
        return value;
    }
    throw new ReminderAnswerError("invalid-input");
}
