/**
 * @module
 *
 * _Mark as..._ on the card of a task's own due date: an item picker of the states of the task, each
 * with what it does, and the request that writes the plan of the chosen one. The plans are those
 * of the Task List, counted from the date of the card. `markReminderCard()` loads this module at
 * the press.
 */
import type { TaskStateDef } from "@triliumnext/commons";
import {
    isCoveredByAnswer, type ReminderMarkInfo, type ReminderMarkRequest, type ReminderMarkResponse,
    type ReminderMarkUndoRequest, type TaskPlanLabel
} from "@triliumnext/commons/src/lib/reminders/api.js";
import {
    formatLocalDateTime, parseLocalDateTime
} from "@triliumnext/commons/src/lib/reminders/local_time.js";
import { getReminderZone } from "@triliumnext/commons/src/lib/reminders/zone.js";
import {
    CANCELLED_STATE_NAME, describeTaskState, isClosingState, type TaskStateMeaning
} from "@triliumnext/commons/src/lib/task_states.js";

import type FNote from "../entities/fnote.js";
import { formatDateWithWeekday } from "../utils/formatters.js";
import { formatCompletedDate } from "../widgets/collections/tasks/task_labels.js";
import { showTaskMove, type TaskMove } from "../widgets/collections/tasks/TaskRecurrence.js";
import {
    getStateIconClass, listTaskStates, planTaskState, readStateName, readTaskLabels,
    type TaskStatePlan
} from "../widgets/collections/tasks/TaskState.js";
import type { ItemPickerOptions } from "../widgets/dialogs/item_picker.js";
import froca from "./froca.js";
import { t } from "./i18n.js";
import { openNoteTab, pickItemForAction } from "./notification_presses.js";
import notificationStore from "./notifications.js";
import options from "./options.js";
import {
    getPromptInfo, type MarkOptions, type MarkPress, post, type ReminderRequestError, showRefusal,
    type TaskCard
} from "./reminder_actions.js";
import { getTaskStateDefinitions } from "./task_states.js";
import toast from "./toast.js";
import utils from "./utils.js";
import ws from "./ws.js";

const MS_PER_MINUTE = 60_000;
/** The most states that the picker lists without a search field. */
const MAX_UNSEARCHED_STATES = 10;
/** The longest wait for the changes that froca lacks. */
const FROCA_WAIT_MS = 2000;
const MESSAGE_TIMEOUT_MS = 10_000;

/** A state that the picker offers, with what it does to the task. */
interface Choice {
    state: TaskStateDef;
    meaning: TaskStateMeaning;
    plan: TaskStatePlan;
}

/** The choices for a card, and all that they were made from. */
interface Offer {
    card: TaskCard;
    mark: ReminderMarkInfo;
    task: FNote;
    labels: TaskPlanLabel[];
    current: TaskStateMeaning;
    choices: Choice[];
}

/**
 * Asks for a state of the task of a card, and answers the card with it. A choice that core refuses
 * as out of date is asked again where the offer has changed.
 *
 * @param press the press on the button, which opens no picker once a later one took its place.
 * @param refused the offer of the picker before this one, whose choice was out of date.
 */
export async function markTask(
    card: TaskCard, options: MarkOptions, press: MarkPress, refused?: Offer
): Promise<void> {
    const offer = await prepareOffer(card);
    // A refused choice still gets a message after a later press.
    if (!press.isLast() && !refused) {
        return;
    }
    if (!offer || isReplaced(card)) {
        await showTaskMessage(card.noteId, t("reminders.mark_gone"));
        return;
    }
    if (!press.isLast() || (refused && isSameOffer(offer, refused))) {
        await showTaskMessage(card.noteId, t("reminders.answer_failed"));
        return;
    }

    press.isPicking = true;
    const picked = await pickItemForAction(options.anchor, buildPicker(offer, !!refused));
    press.isPicking = false;
    const choice = offer.choices.find(({ state }) => state.name === picked?.key);
    if (!choice) {
        return;
    }

    let undo: ReminderMarkUndoRequest;
    try {
        ({ undo } = await post<ReminderMarkResponse>(
            "reminders/mark", buildRequest(offer, choice)));
    } catch (e) {
        const { code } = e as ReminderRequestError;
        if (code === "stale") {
            // Without live updates, froca still has the labels that core refused.
            await froca.reloadNotes([ card.noteId ]).catch(() => {});
            await markTask(card, options, press, offer);
        } else if (code === "internal") {
            await reportLostAnswer(card);
        } else {
            throw e;
        }
        return;
    }
    const { next } = choice.plan;
    if (next) {
        showTaskMove(offer.task, describeMove(next, offer.mark.day),
            () => void undoMark(undo, options.onUndone));
    }
}

/** Reads what a card offers now. `null` when it takes no state any more. */
async function prepareOffer(card: TaskCard): Promise<Offer | null> {
    const { mark } = await getPromptInfo(card.id, card.raisedAt);
    if (!mark) {
        return null;
    }
    // The labels have to be as new as the prompt, or core refuses the request.
    await Promise.race([ ws.waitForMaxKnownEntityChangeId(), utils.sleep(FROCA_WAIT_MS) ]);
    const [ task, states ] = await Promise.all([
        froca.getNote(card.noteId, true), getTaskStateDefinitions()
    ]);
    if (!task) {
        return null;
    }

    const labels = readTaskLabels(task);
    const current = describeTaskState(states, readStateName(labels));
    const round = { occurrence: card.occurrence, day: mark.day };
    const choices = listTaskStates(states, current.name).map((state) => {
        const meaning = describeTaskState(states, state.name);
        return { state, meaning, plan: planTaskState(labels, current, meaning, round) };
    });
    return { card, mark, task, labels, current, choices };
}

/** Whether two offers were made from the same task, states and cards, on the same day. */
function isSameOffer(first: Offer, second: Offer) {
    const read = ({ mark, labels, current, choices }: Offer) =>
        JSON.stringify([ mark, labels, current, choices.map(({ meaning }) => meaning) ]);
    return read(first) === read(second);
}

/** Whether this window has a newer generation of a card. */
function isReplaced({ id, raisedAt }: TaskCard) {
    return notificationStore.notifications.value
        .some((shown) => shown.id === id && shown.raisedAt > raisedAt);
}

function buildPicker(offer: Offer, hasChanged: boolean): ItemPickerOptions {
    const { card, mark, task, current, choices } = offer;
    // The notice names the zone of every time in the picker.
    const zone = findOtherZone([
        readNextNotice(mark), ...choices.map(({ plan }) => plan.next && toLocalText(plan.next))
    ]);
    const formatDate = zone ? formatDateWithWeekday : formatTaskDate;
    return {
        title: t("reminders.mark_as_title"),
        description: t("reminders.mark_as_description", {
            title: task.title, date: formatDate(card.occurrence, mark.day)
        }),
        notice: buildNotice(offer, zone, hasChanged),
        items: choices.map((choice) => ({
            key: choice.state.name,
            caption: choice.state.title,
            icon: choice.state.icon,
            iconClassName: getStateIconClass(choice.state),
            isCurrent: choice.state.name === current.name,
            detail: describeChoice(offer, choice)
        })),
        isSearchable: choices.length > MAX_UNSEARCHED_STATES
    };
}

/** What the picker says above its choices, a line each. */
function buildNotice({ card, mark }: Offer, zone: string | null, hasChanged: boolean) {
    const count = countSameDate(card, mark);
    return joinLines([
        hasChanged && t("reminders.mark_choose_again"),
        count > 1 && t("reminders.mark_covers", { count }),
        zone && t("reminders.mark_zone", { zone })
    ]);
}

/** What a choice does to the task, and which notifications it answers, a line each. */
function describeChoice({ card, mark }: Offer, { meaning, plan }: Choice) {
    const { occurrence } = card;
    const formatDate = (date: string) => formatDateWithWeekday(date, mark.day);
    const formatDay = (date: string) => formatDate(date.slice(0, 10));
    const isClosing = isClosingState(meaning);
    const nextNotice = isClosing ? undefined : readNextNotice(mark);
    const moveKey = meaning.name === CANCELLED_STATE_NAME
        ? "reminders.mark_skips"
        : "reminders.mark_completes";

    const answered = { occurrence, isClosing, nextDate: plan.next?.date };
    const otherDates = mark.otherCards.map((other) => other.occurrence)
        .filter((date) => date !== occurrence && isCoveredByAnswer(date, answered));
    return joinLines([
        plan.changes.length === 0
            && t("reminders.mark_dismisses", { count: countSameDate(card, mark) }),
        plan.next && t(moveKey, { date: formatDay(occurrence) }),
        plan.next && t("tasks_view.next-occurrence", { date: formatDate(toLocalText(plan.next)) }),
        plan.endsSeries && t("reminders.mark_ends"),
        nextNotice && t("reminders.mark_reminds_again", { date: formatDate(nextNotice) }),
        ...[ ...new Set(otherDates) ].sort().map((date) => t("reminders.mark_also_dismisses", {
            count: otherDates.filter((other) => other === date).length, date: formatDay(date)
        }))
    ]);
}

/** The number of notifications about the date of a card that wait, with the card itself. */
function countSameDate({ occurrence }: TaskCard, { otherCards }: ReminderMarkInfo) {
    return 1 + otherCards.filter((other) => other.occurrence === occurrence).length;
}

/** The request of a choice. The task is completed at the pick, and not when the picker opened. */
function buildRequest(offer: Offer, { meaning, plan }: Choice): ReminderMarkRequest {
    const { card, mark, labels, current } = offer;
    return {
        id: card.id,
        raisedAt: card.raisedAt,
        from: current,
        to: meaning,
        otherCards: mark.otherCards.map(({ id, raisedAt }) => ({ id, raisedAt })),
        ...(isClosingState(meaning) ? {} : { nextAt: mark.nextAt ?? null }),
        labels,
        changes: plan.changes.map((change) =>
            (change.name === "taskCompletedDate" && change.value
                ? { ...change, value: formatCompletedDate() }
                : change)),
        ...(plan.changes.some(({ name }) => name === "dueDate") ? { day: mark.day } : {})
    };
}

/** The message after a move. */
function describeMove(next: TaskMove["next"], day: string) {
    return t("reminders.mark_moved", { date: formatTaskDate(toLocalText(next), day) });
}

/** A date of the task, with the zone of its time where the device has another clock. */
function formatTaskDate(localText: string, day: string) {
    const date = formatDateWithWeekday(localText, day);
    const zone = findOtherZone([ localText ]);
    return zone ? `${date} (${zone})` : date;
}

/** Takes the labels of an answer back, or says why the task was not restored. */
async function undoMark(undo: ReminderMarkUndoRequest, onUndone?: () => void) {
    try {
        await post("reminders/mark/undo", undo);
    } catch (e) {
        const { code } = e as ReminderRequestError;
        if (code === "stale") {
            await showTaskMessage(undo.noteId, t("reminders.mark_not_restored"));
        } else if (code === "internal") {
            await showTaskMessage(undo.noteId, t("reminders.mark_unsure"));
        } else {
            showRefusal(e);
        }
    }
    onUndone?.();
}

/**
 * Says what holds after a request without an answer, which core can have carried out. A card that
 * still takes a state was not answered.
 */
async function reportLostAnswer({ id, raisedAt, noteId }: TaskCard) {
    const prompt = await getPromptInfo(id, raisedAt, { silentAllErrors: true }).catch(() => null);
    if (prompt?.mark) {
        toast.showError(t("reminders.answer_failed"));
    } else {
        await showTaskMessage(noteId,
            t(prompt ? "reminders.mark_gone" : "reminders.mark_unsure"));
    }
}

/** Shows a message about a task, with a button that opens the task while it exists. */
async function showTaskMessage(noteId: string, message: string) {
    const task = await froca.getNote(noteId, true);
    toast.showPersistent({
        id: `reminder-mark-${noteId}`,
        icon: "bx bx-info-circle",
        title: task?.title,
        message,
        timeout: MESSAGE_TIMEOUT_MS,
        buttons: task ? [ {
            text: t("reminders.open_task"),
            onClick: ({ dismissToast }) => {
                dismissToast();
                void openNoteTab(noteId);
            }
        } ] : undefined
    });
}

/** A due date as `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm`. */
function toLocalText({ date, time }: TaskMove["next"]) {
    return time ? `${date}T${time}` : date;
}

/** When the date notifies again, on the wall clock of the reminder zone. */
function readNextNotice({ nextAt }: ReminderMarkInfo) {
    const zone = getZone();
    return nextAt && zone
        ? formatLocalDateTime(zone.toLocalMinutes(Date.parse(nextAt.replace(" ", "T"))), true)
        : undefined;
}

/** The name of the reminder zone where the clock of this device differs from it at a time. */
function findOtherZone(localTexts: (string | undefined)[]) {
    const zone = getZone();
    return zone && localTexts.some((text) => {
        const localTime = text?.includes("T") ? parseLocalDateTime(text) : null;
        if (localTime === null) {
            return false;
        }
        const instantMs = zone.toInstant(localTime);
        const deviceOffsetMs = -new Date(instantMs).getTimezoneOffset() * MS_PER_MINUTE;
        return zone.getOffsetMs(instantMs) !== deviceOffsetMs;
    }) ? zone.name : null;
}

function getZone() {
    return getReminderZone(options.get("reminderTimeZone"));
}

/** The lines that there are, or `undefined` without one. */
function joinLines(lines: (string | false | null | undefined)[]) {
    return lines.filter((line) => line).join("\n") || undefined;
}
