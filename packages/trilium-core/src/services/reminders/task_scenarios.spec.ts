/**
 * Scenarios of tasks on running instances: due dates (`#due`), and the reminders of a task that is
 * closed and opened again. The scenarios of the class `reminder` are in `scenarios.spec.ts`.
 */
import {
    DUE_REMINDER_HANDLER, type EntityChangeRecord, REMINDER_HANDLER, REMINDER_PRODUCER_NAME
} from "@triliumnext/commons";
import { formatLocalDateTime } from "@triliumnext/commons/src/lib/reminders/local_time.js";
import { parseReminderTag } from "@triliumnext/commons/src/lib/reminders/tags.js";
import { ReminderZone } from "@triliumnext/commons/src/lib/reminders/zone.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import becca from "../../becca/becca.js";
import type BNote from "../../becca/entities/bnote.js";
import {
    buildMarkRequest, planTaskMove, type TaskChanges
} from "../../test/reminder_cards.js";
import ReminderInstances from "../../test/reminder_instances.js";
import type { SyncInstance } from "../../test/sync_instances.js";
import branchService from "../branches.js";
import hiddenSubtreeService from "../hidden_subtree.js";
import notes from "../notes.js";
import { formatUtcDateTime, parseContent } from "../notifications/model.js";
import optionService from "../options.js";
import { getSql } from "../sql/index.js";
import { createTaskStateNote } from "../task_states.js";
import treeService from "../tree.js";
import { RECORD_LABEL } from "./activation.js";
import {
    type AnswerContext, dismissCard, markCard, readCardPrompt, readReminderStatuses, snoozeCard,
    toCardRef, undoMark
} from "./answers.js";
import { readNoteReminders } from "./definitions.js";
import { FIRST_SYNC_WAIT_MS } from "./service.js";

const ZONE = "Europe/Bucharest";
const MINUTE = 60_000;
const START = at("2026-12-20T06:00");
const DAILY_TASK = { due: "", dueDate: "2026-12-25", taskRecurrence: "RRULE:FREQ=DAILY" };
/** Mondays from 21 December. */
const WEEKLY_TASK = { due: "", dueDate: "2026-12-21", taskRecurrence: "RRULE:FREQ=WEEKLY" };

let instances: ReminderInstances;
let server: SyncInstance;

beforeEach(() => {
    instances = new ReminderInstances(START);
    server = instances.server;
    instances.run(server, () => optionService.setOption("reminderTimeZone", ZONE));
});

afterEach(() => {
    instances.dispose();
    vi.restoreAllMocks();
});

describe("a monthly invoice due on 25 December", () => {
    const INVOICE = {
        due: "", dueDate: "2026-12-25", taskRecurrence: "RRULE:FREQ=MONTHLY", taskState: "none"
    };

    /** The card of 25 December, snoozed for three days at 10:00. */
    function snoozeForThreeDays() {
        const task = createTask(server, INVOICE);
        start(server);
        moveTo("2026-12-25T08:59", server);
        expect(liveCardsOf(server, task)).toEqual([]);

        moveTo("2026-12-25T09:00", server);
        const [ card ] = liveCardsOf(server, task);
        expect(card).toMatchObject({ form: "due", occurrence: "2026-12-25",
            description: "Due on Dec 25, 2026." });
        expect(alertsOf(server)).toEqual([ card.notificationId ]);

        moveTo("2026-12-25T10:00", server);
        answerOn(server, (context) => snoozeCard(refOf(card), { duration: "3d" }, context));
        settle(server);
        expect(liveCardsOf(server, task)).toEqual([]);
        expect(statusOf(server, task)).toBe("snoozed");
        return task;
    }

    /** The card of 25 January, which the user leaves alone, and then closes with the task. */
    function closeCardOfJanuary(task: string) {
        moveTo("2027-01-25T08:59", server);
        expect(liveCardsOf(server, task)).toEqual([]);
        moveTo("2027-01-25T09:00", server);
        const cards = liveCardsOf(server, task);
        expect(cards).toMatchObject([ { form: "due", occurrence: "2027-01-25",
            description: "Due on Jan 25, 2027." } ]);
        expect(alertsOf(server)).toHaveLength(2);
        // Ignored for two days, the card waits.
        moveTo("2027-01-27T09:00", server);
        expect(liveCardsOf(server, task)).toEqual(cards);

        setLabels(server, task, { taskState: "none" });
        settle(server);
        expect(liveCardsOf(server, task)).toEqual(cards);
        setLabels(server, task, { taskState: "done" });
        settle(server);
        expect(liveCardsOf(server, task)).toEqual([]);
        expect(statusOf(server, task)).toBe("scheduled");

        moveTo("2027-02-25T09:00", server);
        expect(liveCardsOf(server, task)).toMatchObject([ { occurrence: "2027-02-25" } ]);
    }

    it.each([ "2026-12-25T18:00", "2026-12-26T12:00", "2026-12-28T09:59" ])(
        "holds the snoozed card back once the task is done at %s, and notifies on 25 January",
        (closedAt) => {
            const task = snoozeForThreeDays();
            moveTo(closedAt, server);
            setLabels(server, task, { taskState: "done" });
            settle(server);
            expect(statusOf(server, task)).toBe("scheduled");

            // The snooze ends at 10:00 on the 28th, and brings nothing back.
            for (const time of [ "2026-12-28T10:00", "2026-12-28T10:01", "2026-12-29T09:00" ]) {
                moveTo(time, server);
                expect(liveCardsOf(server, task), time).toEqual([]);
            }
            closeCardOfJanuary(task);
        });

    it.each([ "2026-12-25T18:00", "2026-12-26T12:00" ])(
        "does the same after a completion at %s in the Task List, which moves the due date",
        (closedAt) => {
            const task = snoozeForThreeDays();
            moveTo(closedAt, server);
            completeInTaskList(server, task, "2027-01-25");
            settle(server);

            for (const time of [ "2026-12-28T10:00", "2026-12-29T09:00" ]) {
                moveTo(time, server);
                expect(liveCardsOf(server, task), time).toEqual([]);
            }
            closeCardOfJanuary(task);
        });

    it("brings the snoozed notification back while the task stays open", () => {
        const task = snoozeForThreeDays();
        setLabels(server, task, { taskState: "doing" });
        moveTo("2026-12-28T09:59", server);
        expect(liveCardsOf(server, task)).toEqual([]);
        moveTo("2026-12-28T10:00", server);
        expect(liveCardsOf(server, task)).toMatchObject([ { form: "return",
            occurrence: "2026-12-25", handler: DUE_REMINDER_HANDLER,
            actions: [ "snooze", "dismiss", "mark" ] } ]);
    });
});

describe("a task that stays open", () => {
    it("notifies at each date of its rule, whatever became of the card before it", () => {
        const task = createTask(server, { ...DAILY_TASK, taskState: "none" });
        start(server);
        const states = [ "none", "doing", "maybe", "none" ];
        for (const [ index, day ] of [ "25", "26", "27", "28" ].entries()) {
            setLabels(server, task, { taskState: states[index] });
            moveTo(`2026-12-${day}T09:00`, server);
            const cards = liveCardsOf(server, task);
            expect(cards, day).toMatchObject([ { form: "due", occurrence: `2026-12-${day}` } ]);
            expect(alertsOf(server), day).toHaveLength(index + 1);

            moveTo(`2026-12-${day}T10:00`, server);
            if (index === 0) {
                answerOn(server, (context) => dismissCard(refOf(cards[0]), {}, context));
            } else if (index === 1) {
                answerOn(server, (context) =>
                    snoozeCard(refOf(cards[0]), { duration: "3d" }, context));
            }
        }
    });

    it("shows the date in the text above the description, with the lead time before it", () => {
        const more: Record<string, string>[] =
            [ {}, { dueTime: "17:00", "due:notifyBeforeStart": "2h" } ];
        const [ task, timed ] = more.map((labels) =>
            createTask(server, { due: "", dueDate: "2026-12-25", "due:notifyBeforeStart": "1d",
                "due:description": "Second stage", ...labels }));
        start(server);
        moveTo("2026-12-24T08:59", server);
        expect(liveCardsOf(server, task)).toEqual([]);
        moveTo("2026-12-24T09:00", server);
        expect(textsOf(server, task)).toEqual([ "Due on Dec 25, 2026.\nSecond stage" ]);
        moveTo("2026-12-25T14:59", server);
        expect(liveCardsOf(server, timed)).toEqual([]);
        moveTo("2026-12-25T15:00", server);
        expect(textsOf(server, timed)).toEqual([ "Due on Dec 25, 2026, 05:00 PM.\nSecond stage" ]);
    });

    it("has a card for each class at one date, each with its own answer", () => {
        const task = createTask(server, { due: "", dueDate: "2026-12-25",
            reminder: "2026-12-25 | Call" });
        // A second due date of the task, which its state is not about.
        const billed = createTask(server, { due: "2026-12-25 | Bill" });
        start(server);
        moveTo("2026-12-25T09:00", server);
        const cards = liveCardsOf(server, task);
        expect(textsOf(server, task).sort()).toEqual([ "Call", "Due on Dec 25, 2026." ]);
        const [ due ] = cards.filter(({ description }) => description !== "Call");
        const [ call ] = cards.filter(({ description }) => description === "Call");
        const [ bill ] = liveCardsOf(server, billed);
        expect([ due, call, bill ].map(({ handler, actions }) => [ handler, actions ])).toEqual([
            [ DUE_REMINDER_HANDLER, [ "snooze", "dismiss", "mark" ] ],
            [ REMINDER_HANDLER, [ "snooze", "dismiss" ] ],
            [ DUE_REMINDER_HANDLER, [ "snooze", "dismiss" ] ]
        ]);
        answerOn(server, (context) => dismissCard(refOf(due), {}, context));
        settle(server);
        expect(textsOf(server, task)).toEqual([ "Call" ]);
        // Closed, the task has none.
        setLabels(server, task, { taskState: "done" });
        settle(server);
        expect(liveCardsOf(server, task)).toEqual([]);
    });
});

describe("a task list that notifies about its tasks", () => {
    /** A task as the bar of the list creates it: with its labels, in one request. */
    function addTask(list: string, labels: Record<string, string>) {
        return instances.run(server, () => notes.createNewNote({
            parentNoteId: list, title: "Return the books", content: "", type: "text",
            attributes: Object.entries(labels).map(([ name, value ]) =>
                ({ type: "label", name, value }))
        }).note.noteId);
    }

    it("notices a new task with its due date, and leaves a single one its own switch", () => {
        const list = createTask(server, {});
        const changeList = (change: (note: BNote) => void) =>
            instances.run(server, () => getSql().transactional(() =>
                change(becca.getNoteOrThrow(list))));
        changeList((note) => note.addLabel("due", "", true));
        start(server);
        moveTo("2026-12-21T10:00", server);

        const later = addTask(list, { dueDate: "2026-12-21", dueTime: "10:30" });
        const today = addTask(list, { dueDate: "2026-12-21" });
        const before: Record<string, string>[] =
            [ { dueDate: "2026-12-20" }, { dueDate: "2026-12-21", dueTime: "09:30" } ];
        const passed = before.map((labels) => addTask(list, labels));
        const undated = addTask(list, {});
        settle(server);
        expect(readingOf(server, later)).toBe("scheduled 2026-12-21T10:30");
        // Its time of 09:00 has passed, but its day has not.
        expect(textsOf(server, today)).toEqual([ "Due on Dec 21, 2026." ]);
        for (const task of [ ...passed, undated ]) {
            expect([ statusOf(server, task), cardsOf(server, task) ]).toEqual([ null, [] ]);
        }
        moveTo("2026-12-21T10:30", server);
        expect(textsOf(server, later)).toEqual([ "Due on Dec 21, 2026, 10:30 AM." ]);

        // Turned off, the list leaves no `off` that would keep a task from turning its own on.
        changeList((note) => note.removeLabel("due"));
        setLabels(server, later, { dueTime: "11:00" });
        setLabels(server, today, { due: "", dueTime: "11:00" });
        settle(server);
        expect([ later, today ].map((task) => readingOf(server, task)))
            .toEqual([ null, "scheduled 2026-12-21T11:00" ]);
        moveTo("2026-12-21T11:00", server);
        expect([ later, today ].map((task) => textsOf(server, task)))
            .toEqual([ [], [ "Due on Dec 21, 2026, 11:00 AM." ] ]);
    });
});

describe("a completion in the Task List", () => {
    it("moves the series on under one notification, and its card goes without an entry", () => {
        const task = createTask(server, WEEKLY_TASK);
        start(server);
        moveTo("2026-12-21T09:00", server);
        const [ first ] = liveCardsOf(server, task);
        moveTo("2026-12-28T09:00", server);
        expect(liveCardsOf(server, task)).toMatchObject([ { id: first.id,
            occurrence: "2026-12-28" } ]);

        moveTo("2026-12-29T12:00", server);
        completeInTaskList(server, task, "2027-01-04");
        expect(valueOf(server, task, "taskSeries"))
            .toBe("2026-12-21 RRULE:FREQ=WEEKLY 2027-01-04 RRULE:FREQ=WEEKLY");
        settle(server);
        expect(cardsOf(server, task)).toEqual([]);
        expect(readingOf(server, task)).toBe("scheduled 2027-01-04T09:00");
        moveTo("2027-01-04T09:00", server);
        expect(liveCardsOf(server, task)).toMatchObject([ { id: first.id, form: "due",
            occurrence: "2027-01-04" } ]);
    });

    it("keeps the answer that the next date had before it, and the card that waits for it", () => {
        // Each notifies a day before, so the card of the 26th comes on the 25th.
        const tasks = Array.from({ length: 3 }, () =>
            createTask(server, { ...DAILY_TASK, "due:notifyBeforeStart": "1d" }));
        const [ dismissed, snoozed, waiting ] = tasks;
        start(server);
        moveTo("2026-12-25T09:00", server);
        const cards = tasks.map((task) => liveCardsOf(server, task)[0]);
        expect(cards.map(({ occurrence }) => occurrence)).toEqual(Array(3).fill("2026-12-26"));
        moveTo("2026-12-25T10:00", server);
        answerOn(server, (context) => dismissCard(refOf(cards[0]), {}, context));
        answerOn(server, (context) => snoozeCard(refOf(cards[1]), { duration: "2h" }, context));

        moveTo("2026-12-25T11:00", server);
        for (const task of tasks) {
            completeInTaskList(server, task, "2026-12-26");
        }
        settle(server);
        expect(tasks.map((task) => liveCardsOf(server, task).length)).toEqual([ 0, 0, 1 ]);
        expect(liveCardsOf(server, waiting)).toEqual([ cards[2] ]);
        moveTo("2026-12-25T12:00", server);
        expect(liveCardsOf(server, snoozed)).toMatchObject([ { id: cards[1].id, form: "return",
            occurrence: "2026-12-26" } ]);
        expect(liveCardsOf(server, dismissed)).toEqual([]);

        moveTo("2026-12-26T09:00", server);
        for (const [ index, task ] of tasks.entries()) {
            expect(liveCardsOf(server, task)).toMatchObject([ { id: cards[index].id,
                form: "due", occurrence: "2026-12-27" } ]);
        }
    });

    it("can be undone: a date that has passed counts no more, and one of today does", () => {
        const rows: [ string, string ][] = [
            [ "2026-12-28T12:00", "due 2026-12-28T09:00" ],
            [ "2026-12-29T12:00", "scheduled 2027-01-04T09:00" ]
        ];
        for (const [ undoneAt, reading ] of rows) {
            instances.dispose();
            instances = new ReminderInstances(START);
            server = instances.server;
            instances.run(server, () => optionService.setOption("reminderTimeZone", ZONE));
            const task = createTask(server, WEEKLY_TASK);
            start(server);
            moveTo("2026-12-28T09:00", server);
            expect(liveCardsOf(server, task)).toHaveLength(1);
            moveTo(undoneAt, server);
            completeInTaskList(server, task, "2027-01-04");
            settle(server);
            setLabels(server, task, { dueDate: "2026-12-21", taskSeries: null });
            settle(server);

            // The card of that day was erased, and is not raised again.
            expect(liveCardsOf(server, task), undoneAt).toEqual([]);
            expect(readingOf(server, task), undoneAt).toBe(reading);
            expect(instances.getServices(server).reminders.getSlotCount(), undoneAt).toBe(0);
            moveTo("2027-01-04T09:00", server);
            expect(liveCardsOf(server, task), undoneAt).toMatchObject([
                { form: "due", occurrence: "2027-01-04" } ]);
        }
    });

    it("ends with the last date of its rule, a due date that the rule does not match among them",
        () => {
            // A Friday, and then one Monday.
            const task = createTask(server, { due: "", dueDate: "2026-12-25",
                taskRecurrence: "RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=2" });
            start(server);
            moveTo("2026-12-25T09:00", server);
            expect(liveCardsOf(server, task)).toMatchObject([ { occurrence: "2026-12-25" } ]);
            completeInTaskList(server, task, "2026-12-28",
                { taskRecurrence: "RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=1" });
            settle(server);
            expect(liveCardsOf(server, task)).toEqual([]);
            moveTo("2026-12-28T09:00", server);
            expect(liveCardsOf(server, task)).toMatchObject([ { occurrence: "2026-12-28" } ]);
            setLabels(server, task, { taskState: "done" });
            settle(server);
            expect(liveCardsOf(server, task)).toEqual([]);
            expect(readingOf(server, task)).toBeNull();
            moveTo("2027-01-04T09:00", server);
            expect(liveCardsOf(server, task)).toEqual([]);
        });
});

describe("a state set from the card of a task", () => {
    it("lets the date notify again after an open state, and the next date after each", () => {
        const tasks = [ "doing", "done" ].map(() => createTask(server,
            { ...DAILY_TASK, "due:notifyBeforeStart": "1d" }));
        for (const task of tasks) {
            instances.run(server, () =>
                becca.getNoteOrThrow(task).addLabel("due:notifyBeforeStart", "0m"));
        }
        const [ open, moved ] = tasks;
        const dates = () => tasks.map((task) =>
            liveCardsOf(server, task).map(({ occurrence }) => occurrence?.slice(8)).sort());
        start(server);
        moveTo("2026-12-24T10:00", server);
        expect(dates()).toEqual([ [ "25" ], [ "25" ] ]);
        const [ openCard, movedCard ] = tasks.map((task) => liveCardsOf(server, task)[0]);
        expect(markOn(server, open, openCard, "doing", { taskState: "doing" }).nextAt)
            .toBe(utc("2026-12-25T09:00"));
        markOn(server, moved, movedCard, "done", { dueDate: "2026-12-26" });
        settle(server);
        expect(dates()).toEqual([ [], [] ]);
        expect(cardsOf(server, open).map(({ form }) => form)).toEqual([ "dismissed" ]);

        // The date of the 25th comes at its time for the open task alone.
        moveTo("2026-12-25T09:00", server);
        expect(dates()).toEqual([ [ "25", "26" ], [ "26" ] ]);
        moveTo("2026-12-26T09:00", server);
        expect(dates()).toEqual([ [ "26", "27" ], [ "26", "27" ] ]);
        expect(valueOf(server, open, "taskState")).toBe("doing");
        expect(valueOf(server, moved, "taskState")).toBeNull();
    });

    it("uses up a repetition for a completion, none for a skip, and ends with the last one",
        () => {
            const rule = (count: number) => `RRULE:FREQ=DAILY;COUNT=${count}`;
            const task = createTask(server, { ...DAILY_TASK, taskRecurrence: rule(2) });
            start(server);
            /** The card of a date, which is the only one that waits. */
            const cardAt = (day: string) => {
                moveTo(`2026-12-${day}T09:00`, server);
                const cards = liveCardsOf(server, task);
                expect(cards, day).toMatchObject([ { occurrence: `2026-12-${day}` } ]);
                return cards[0];
            };
            cardAt("25");
            // The first date is missed. The second one gives a third, and that one a fourth.
            markOn(server, task, cardAt("26"), "done",
                { dueDate: "2026-12-27", taskRecurrence: rule(1) });
            settle(server);
            markOn(server, task, cardAt("27"), "cancelled", { dueDate: "2026-12-28" });
            settle(server);
            expect(valueOf(server, task, "taskRecurrence")).toBe(rule(1));
            markOn(server, task, cardAt("28"), "done", { taskState: "done" });
            settle(server);
            expect(readingOf(server, task)).toBeNull();
            for (const day of [ "29", "30" ]) {
                moveTo(`2026-12-${day}T09:00`, server);
                expect(liveCardsOf(server, task), day).toEqual([]);
            }
        });

    it("gives the date back to the task that took it, whose card stays answered", () => {
        const task = createTask(server, { ...DAILY_TASK, taskState: "doing" });
        start(server);
        moveTo("2026-12-25T09:00", server);
        const [ card ] = liveCardsOf(server, task);
        const { undo } = markOn(server, task, card, "done", { dueDate: "2026-12-26" });
        settle(server);
        instances.run(server, () => getSql().transactional(() => undoMark(undo)));
        settle(server);
        expect([ "dueDate", "taskState", "taskSeries" ].map((name) =>
            valueOf(server, task, name))).toEqual([ "2026-12-25", "doing", null ]);
        expect(cardsOf(server, task).map(({ form }) => form)).toEqual([ "dismissed" ]);
        moveTo("2026-12-26T09:00", server);
        expect(liveCardsOf(server, task)).toMatchObject([ { id: card.id,
            occurrence: "2026-12-26" } ]);
    });

    it("closes at the last date a task that missed the one before, and stays silent", () => {
        const task = createTask(server, { ...DAILY_TASK,
            "taskRecurrence": "RRULE:FREQ=DAILY;UNTIL=20261226", "due:notifyBeforeStart": "1d" });
        instances.run(server, () => getSql().transactional(() =>
            becca.getNoteOrThrow(task).addLabel("due:notifyBeforeStart", "0m")));
        start(server);
        moveTo("2026-12-25T09:00", server);
        const last = liveCardsOf(server, task)
            .find(({ occurrence }) => occurrence === "2026-12-26");
        if (!last) {
            throw new Error("The card of the last date did not come.");
        }
        markOn(server, task, last, "done", { dueDate: "2026-12-26", taskState: "done" });
        for (const time of [ "2026-12-25T09:01", "2026-12-26T09:00", "2026-12-27T09:00" ]) {
            moveTo(time, server);
            expect(liveCardsOf(server, task), time).toEqual([]);
        }
    });

    it("closes at the last date a task that was done already when it missed a date", () => {
        const task = createTask(server, { ...DAILY_TASK,
            taskRecurrence: "RRULE:FREQ=DAILY;UNTIL=20261227" });
        start(server);
        moveTo("2026-12-24T10:00", server);
        setLabels(server, task, { taskState: "done" });
        moveTo("2026-12-26T09:00", server);
        const [ card ] = liveCardsOf(server, task);
        expect(card).toMatchObject({ occurrence: "2026-12-26" });
        moveTo("2026-12-27T08:00", server);
        // A window does not write the state that the task has, so the closing is that of the 24th.
        const { dueDate, taskSeries } = instances.run(server, () =>
            planTaskMove(task, "2026-12-27"));
        markOn(server, task, card, "done", { dueDate, taskSeries });
        for (const time of [ "2026-12-27T08:01", "2026-12-27T09:00", "2026-12-28T09:00" ]) {
            moveTo(time, server);
            expect(liveCardsOf(server, task), time).toEqual([]);
        }
    });

    it("takes the card back of a date that an Undo removed again", () => {
        const task = createTask(server, { ...DAILY_TASK,
            "taskRecurrence": "RRULE:FREQ=DAILY;COUNT=1", "due:notifyBeforeStart": "1d" });
        start(server);
        moveTo("2026-12-25T09:00", server);
        const [ card ] = liveCardsOf(server, task);
        // The skipped date gives the task another one, whose notification is due at once.
        const { undo } = markOn(server, task, card, "cancelled", { dueDate: "2026-12-26" });
        settle(server);
        expect(liveCardsOf(server, task)).toMatchObject([ { occurrence: "2026-12-26" } ]);
        instances.run(server, () => getSql().transactional(() => undoMark(undo)));
        settle(server);
        expect(liveCardsOf(server, task)).toEqual([]);
        expect(valueOf(server, task, "dueDate")).toBe("2026-12-25");

        // The card comes back with its date.
        completeInTaskList(server, task, "2026-12-26");
        settle(server);
        expect(liveCardsOf(server, task)).toMatchObject([ { form: "back",
            occurrence: "2026-12-26" } ]);
    });

    it.each([
        [ "before its card comes back", "2026-12-25T11:00" ],
        [ "after its card came back", "2026-12-25T13:30" ]
    ])("ends the snooze of a date that an Undo removed again, %s", (_when, undoneAt) => {
        const task = createTask(server, { ...DAILY_TASK,
            "taskRecurrence": "RRULE:FREQ=DAILY;COUNT=1", "due:notifyBeforeStart": "1d" });
        start(server);
        moveTo("2026-12-25T10:00", server);
        const [ card ] = liveCardsOf(server, task);
        const { undo } = markOn(server, task, card, "cancelled", { dueDate: "2026-12-26" });
        settle(server);
        const [ added ] = liveCardsOf(server, task);
        expect(added).toMatchObject({ occurrence: "2026-12-26" });
        answerOn(server, (context) => snoozeCard(refOf(added), { duration: "3h" }, context));
        moveTo(undoneAt, server);
        instances.run(server, () => getSql().transactional(() => undoMark(undo)));
        settle(server);

        const alerts = alertsOf(server);
        while (Date.now() < at("2026-12-28T12:00")) {
            expect(liveCardsOf(server, task), new Date().toISOString()).toEqual([]);
            tickAt(Date.now() + 30 * MINUTE, [ server ]);
        }
        expect(alertsOf(server)).toEqual(alerts);
        expect(statusOf(server, task)).toBe("dismissed");
    });

    it("notifies once about a date that is due when the snooze of the date before it ends", () => {
        const task = createTask(server, DAILY_TASK);
        start(server);
        moveTo("2026-12-25T09:00", server);
        const [ card ] = liveCardsOf(server, task);
        // A tick takes a second, so the snooze ends on the minute without one.
        instances.advance(at("2026-12-26T08:30") - Date.now());
        answerOn(server, (context) => snoozeCard(refOf(card), { duration: "30m" }, context));
        moveTo("2026-12-26T09:00", server);
        const due = liveCardsOf(server, task);
        expect(due).toMatchObject([ { form: "due", occurrence: "2026-12-26" } ]);

        // A change of the note makes the service read it again.
        setLabels(server, task, { "due:priority": "high" });
        settle(server);
        expect(liveCardsOf(server, task)).toEqual(due);
    });

    it.each([
        "on its card", "in the Task List", "in the Task List, with its entry removed,",
        "in the Task List, after a completion by mistake,"
    ])("notifies about a date that a skip %s adds, due before the snooze ended", (place) => {
        const desktop = instances.create("desktop");
        const both = [ server, desktop ];
        const task = createTask(server, { ...DAILY_TASK,
            "taskRecurrence": "RRULE:FREQ=DAILY;COUNT=1", "due:notifyBeforeStart": "1d" });
        instances.converge(desktop);
        start(...both);
        moveTo("2026-12-24T10:00", ...both);
        const [ raised ] = liveCardsOf(server, task);
        answerOn(server, (context) => snoozeCard(refOf(raised), { duration: "1d" }, context));
        settle(server);
        instances.converge(desktop);
        moveTo("2026-12-25T10:05", ...both);
        const [ returned ] = liveCardsOf(server, task);
        expect(returned).toMatchObject({ form: "return", occurrence: "2026-12-25" });

        if (place === "on its card") {
            markOn(server, task, returned, "cancelled", { dueDate: "2026-12-26" });
        } else {
            if (place.includes("mistake")) {
                for (const taskState of [ "done", "none" ]) {
                    setLabels(server, task, { taskState });
                    settle(server);
                }
                expect(cardsOf(server, task)).toEqual([]);
            } else if (place.includes("removed")) {
                answerOn(server, (context) => dismissCard(refOf(returned), {}, context));
                const [ { id, raisedAt } ] = cardsOf(server, task);
                instances.run(server, () => instances.getServices(server).notifications
                    .dismiss([ { id, raisedAt } ], "user"));
                settle(server);
                expect(cardsOf(server, task)).toEqual([]);
            }
            completeInTaskList(server, task, "2026-12-26");
        }
        settle(server);
        const added = liveCardsOf(server, task);
        expect(added).toMatchObject([ { form: "due", occurrence: "2026-12-26" } ]);
        // The other device takes the same card, and raises none of its own.
        for (const time of [ "2026-12-25T10:06", "2026-12-25T12:00", "2026-12-26T09:00" ]) {
            instances.converge(desktop);
            moveTo(time, ...both);
            for (const instance of both) {
                expect(liveCardsOf(instance, task), time).toEqual(added);
            }
        }
    });
});

describe("a weekly task that is closed by its state", () => {
    /** Fridays from 25 December, with the state set at a time, and what comes after. */
    it.each([
        // Closed before the date, on it before and after the card, and later.
        [ "2026-12-23T12:00", "0m", [], "2027-01-01T09:00", "2027-01-08T09:00" ],
        [ "2026-12-25T08:00", "0m", [], "2027-01-01T09:00", "2027-01-08T09:00" ],
        [ "2026-12-25T10:00", "0m", [ "2026-12-25" ], "2027-01-01T09:00", "2027-01-08T09:00" ],
        [ "2026-12-28T12:00", "0m", [ "2026-12-25" ], "2027-01-01T09:00", "2027-01-08T09:00" ],
        [ "2027-01-01T08:00", "0m", [ "2026-12-25" ], "2027-01-08T09:00", "2027-01-15T09:00" ],
        [ "2026-12-31T10:00", "1d", [ "2027-01-01" ], "2027-01-07T09:00", "2027-01-14T09:00" ]
    ])("closed at %s with a lead time of %s, its card goes and the next two come at their times",
        (closedAt, lead, waiting, next, afterNext) => {
            const states = [ "done", "cancelled", createCompletedState(server) ];
            const tasks = states.map(() => createTask(server, { ...WEEKLY_TASK,
                dueDate: "2026-12-25", "due:notifyBeforeStart": lead }));
            start(server);
            for (const day of [ "24", "25", "31" ]) {
                if (at(`2026-12-${day}T09:00`) < at(closedAt)) {
                    moveTo(`2026-12-${day}T09:00`, server);
                }
            }
            moveTo(closedAt, server);
            const occurrences = () => tasks.map((task) =>
                liveCardsOf(server, task).map(({ occurrence }) => occurrence));
            expect(occurrences()).toEqual(tasks.map(() => waiting));
            for (const [ index, task ] of tasks.entries()) {
                setLabels(server, task, { taskState: states[index] });
            }
            settle(server);
            expect(occurrences()).toEqual([ [], [], [] ]);
            expect(tasks.map((task) => readingOf(server, task)))
                .toEqual(tasks.map(() => `scheduled ${next}`));

            const before = alertsOf(server).length;
            tickAt(at(next) - MINUTE, [ server ]);
            expect(occurrences()).toEqual([ [], [], [] ]);
            // The task is closed all along.
            for (const [ index, time ] of [ next, afterNext ].entries()) {
                moveTo(time, server);
                expect(occurrences().flat(), time).toHaveLength(3);
                expect(alertsOf(server).length - before).toBe(3 * (index + 1));
            }
        });

    it("closes its card again when it is closed again, and pauses its own reminder throughout",
        () => {
            const task = createTask(server, { ...WEEKLY_TASK, dueDate: "2026-12-25",
                reminder: "2026-12-25 10:00 RRULE:FREQ=WEEKLY | Own", taskState: "cancelled" });
            start(server);
            moveTo("2026-12-25T10:00", server);
            expect(cardsOf(server, task)).toEqual([]);
            moveTo("2027-01-01T10:00", server);
            expect(textsOf(server, task)).toEqual([ "Due on Jan 1, 2027." ]);
            setLabels(server, task, { taskState: "done" });
            settle(server);
            expect(cardsOf(server, task)).toEqual([]);
            moveTo("2027-01-08T10:00", server);
            expect(textsOf(server, task)).toEqual([ "Due on Jan 8, 2027." ]);

            // Opened on the 9th, the reminder is back from its next date on.
            moveTo("2027-01-09T10:00", server);
            setLabels(server, task, { taskState: null });
            settle(server);
            expect(textsOf(server, task)).toEqual([ "Due on Jan 8, 2027." ]);
            moveTo("2027-01-15T10:00", server);
            expect(textsOf(server, task).sort()).toEqual([ "Due on Jan 15, 2027.", "Own" ]);
        });

    it("is silent about a date that passed before it was opened again", () => {
        const project = createTask(server, {});
        const other = createTask(server, {});
        instances.run(server, () => becca.getNoteOrThrow(project)
            .addLabel("taskState", "cancelled", true));
        const labels = { ...WEEKLY_TASK, dueDate: "2026-12-25",
            reminder: "2026-12-25 09:00 RRULE:FREQ=WEEKLY | Own" };
        const own = createTask(server, { ...labels, taskState: "cancelled" });
        const inherited = createTask(server, labels, project);
        start(server);
        moveTo("2026-12-25T09:00", server);
        expect([ own, inherited ].map((task) => cardsOf(server, task))).toEqual([ [], [] ]);
        moveTo("2026-12-27T12:00", server);
        setLabels(server, own, { taskState: null });
        instances.run(server, () => branchService.moveBranchToNote(
            becca.getBranchOrThrow(`${project}_${inherited}`), other));
        settle(server);
        for (const task of [ own, inherited ]) {
            expect(cardsOf(server, task)).toEqual([]);
            expect(readingOf(server, task)).toBe("scheduled 2027-01-01T09:00");
            expect(valueOf(server, task, RECORD_LABEL)).toMatch(/^closing-ended /);
        }
        moveTo("2027-01-01T09:00", server);
        for (const task of [ own, inherited ]) {
            expect(textsOf(server, task).sort()).toEqual([ "Due on Jan 1, 2027.", "Own" ]);
        }
    });

    it("keeps the card and the snooze of a later date, which came while it was closed", () => {
        const tasks = Array.from({ length: 2 }, () => createTask(server, { ...WEEKLY_TASK,
            dueDate: "2026-12-25", taskState: "cancelled" }));
        start(server);
        moveTo("2027-01-01T09:00", server);
        const cards = tasks.map((task) => liveCardsOf(server, task)[0]);
        answerOn(server, (context) => snoozeCard(refOf(cards[1]), { duration: "3d" }, context));
        moveTo("2027-01-03T09:00", server);
        for (const task of tasks) {
            setLabels(server, task, { taskState: "none" });
        }
        settle(server);
        expect(liveCardsOf(server, tasks[0])).toEqual([ cards[0] ]);
        expect(readingOf(server, tasks[1])).toBe("snoozed 2027-01-01T09:00");
        moveTo("2027-01-04T09:01", server);
        expect(liveCardsOf(server, tasks[1])).toMatchObject([ { form: "return",
            occurrence: "2027-01-01" } ]);
    });
});

describe("a task with one date that is closed", () => {
    const SINGLE = { due: "", dueDate: "2026-12-25", "due:notifyBeforeStart": "1d" };

    it("notifies at once when it is opened before the date has passed, and not after it", () => {
        const [ before, after, later ] = Array.from({ length: 3 }, () =>
            createTask(server, { ...SINGLE, taskState: "done" }));
        start(server);
        moveTo("2026-12-22T09:00", server);
        expect([ before, after, later ].map((task) => readingOf(server, task)))
            .toEqual([ null, null, null ]);
        setLabels(server, before, { taskState: "none" });
        settle(server);
        expect(readingOf(server, before)).toBe("scheduled 2026-12-24T09:00");

        moveTo("2026-12-24T15:00", server);
        expect(liveCardsOf(server, before))
            .toMatchObject([ { raisedAt: utc("2026-12-24T09:00") } ]);
        expect(liveCardsOf(server, after)).toEqual([]);
        setLabels(server, after, { taskState: "none" });
        settle(server);
        expect(liveCardsOf(server, after)).toMatchObject([ { raisedAt: utc("2026-12-24T09:00") } ]);

        moveTo("2026-12-27T09:00", server);
        setLabels(server, later, { taskState: "none" });
        settle(server);
        expect(cardsOf(server, later)).toEqual([]);
        expect(readingOf(server, later)).toBeNull();
    });

    it("loses its card for good, and its snooze only where that came back meanwhile", () => {
        const [ waiting, early, late ] = Array.from({ length: 3 }, () =>
            createTask(server, SINGLE));
        start(server);
        moveTo("2026-12-24T09:00", server);
        const cards = [ waiting, early, late ].map((task) => liveCardsOf(server, task)[0]);
        moveTo("2026-12-26T09:00", server);
        answerOn(server, (context) => snoozeCard(refOf(cards[1]), { duration: "27h" }, context));
        answerOn(server, (context) => snoozeCard(refOf(cards[2]), { duration: "2d" }, context));
        moveTo("2026-12-26T12:00", server);
        for (const task of [ waiting, early, late ]) {
            setLabels(server, task, { taskState: "done" });
        }
        settle(server);
        expect(cardsOf(server, waiting)).toEqual([]);
        for (const task of [ early, late ]) {
            expect(liveCardsOf(server, task)).toEqual([]);
            expect(readingOf(server, task)).toBeNull();
        }

        // The snooze of `early` ends at 12:00 on the 27th, while the task is closed.
        moveTo("2026-12-27T13:00", server);
        for (const task of [ waiting, early, late ]) {
            setLabels(server, task, { taskState: "none" });
        }
        settle(server);
        expect([ waiting, early, late ].flatMap((task) => liveCardsOf(server, task))).toEqual([]);
        // The date came before the closing, so it is due again, without its card.
        expect(readingOf(server, waiting)).toBe("due 2026-12-24T09:00");
        expect(readingOf(server, late)).toBe("snoozed 2026-12-24T09:00");
        moveTo("2026-12-28T09:01", server);
        expect(liveCardsOf(server, early)).toEqual([]);
        expect(liveCardsOf(server, late)).toMatchObject([ { form: "return",
            occurrence: "2026-12-25" } ]);
    });

    it("keeps its Dismiss from before the closing", () => {
        const task = createTask(server, SINGLE);
        start(server);
        moveTo("2026-12-24T09:00", server);
        answerOn(server, (context) =>
            dismissCard(refOf(liveCardsOf(server, task)[0]), {}, context));
        setLabels(server, task, { taskState: "done" });
        settle(server);
        expect(readingOf(server, task)).toBeNull();
        moveTo("2026-12-24T12:00", server);
        setLabels(server, task, { taskState: null });
        settle(server);
        expect(readingOf(server, task)).toBe("dismissed 2026-12-24T09:00");
        moveTo("2026-12-26T09:00", server);
        expect(liveCardsOf(server, task)).toEqual([]);
    });

    it("follows a new order of the states, also for a label dated by a clock ahead", () => {
        const [ first, second ] = instances.run(server, () => {
            hiddenSubtreeService.checkHiddenSubtree();
            return [ false, true ].map((isCompleted) => createTaskStateNote({ name: "review",
                title: isCompleted ? "Zz" : "Aa", markdownSymbol: "", isCompleted, color: "",
                icon: "bx bx-check" }).noteId);
        });
        const task = createTask(server, SINGLE);
        instances.run(server, () => {
            const label = becca.getNoteOrThrow(task).addLabel("taskState", "review");
            label.save({ utcDateModified: utc("2026-12-24T12:00") });
        });
        start(server);
        moveTo("2026-12-24T09:00", server);
        expect(liveCardsOf(server, task)).toHaveLength(1);

        const sort = (isReversed: boolean) => {
            instances.run(server, () =>
                treeService.sortNotes("_taskStates", "title", isReversed));
            settle(server);
            const positions = instances.run(server, () => [ first, second ].map((noteId) =>
                becca.getNoteOrThrow(noteId).getParentBranches()[0].notePosition));
            expect(positions[0] < positions[1]).toBe(!isReversed);
        };
        // The closing of a label dated ahead leaves no record, which would mark the task.
        sort(true);
        expect(liveCardsOf(server, task)).toEqual([]);
        expect(pausesOf(server, task)).toHaveLength(1);
        sort(false);
        expect(pausesOf(server, task)).toEqual([]);
        expect(statusOf(server, task)).toBe("due");
    });

    it("closes with its state's definition, and tells the clients of every task in the state",
        () => {
            const state = createCompletedState(server, false);
            const tasks = Array.from({ length: 2 }, () =>
                createTask(server, { ...SINGLE, taskState: state }));
            const other = createTask(server, { ...SINGLE, taskState: "doing" });
            const ahead = createTask(server, { due: "", dueDate: "2027-02-01", taskState: state });
            start(server);
            moveTo("2026-12-24T09:00", server);
            const cards = tasks.flatMap((task) => liveCardsOf(server, task));
            expect(cards).toHaveLength(2);

            const definition = instances.run(server, () => becca.getNoteOrThrow("_taskStates")
                .getChildNotes().find((note) => note.getLabelValue("stateId") === state)?.noteId);
            const messages = () => statusMessagesOf(server);
            const { reminders } = instances.getServices(server);
            const count = messages().length;
            setLabels(server, definition ?? "", { isCompleted: "true" });
            // Before the read, the gate holds the cards from alerts and channels.
            expect(cards.map((card) => reminders.isHeld(card))).toEqual([ true, true ]);
            settle(server);
            expect(tasks.flatMap((task) => cardsOf(server, task))).toEqual([]);
            expect(liveCardsOf(server, other)).toHaveLength(1);
            expect(messages().slice(count).flat())
                .toEqual(expect.arrayContaining([ ...tasks, ahead ]));
            expect(readingOf(server, ahead)).toBeNull();

            const reopened = messages().length;
            setLabels(server, definition ?? "", { isCompleted: "false" });
            settle(server);
            expect(messages().slice(reopened).flat()).toContain(ahead);
            expect(readingOf(server, ahead)).toBe("scheduled 2027-02-01T09:00");
        });
});

describe("a task on two devices", () => {
    let desktop: SyncInstance;

    beforeEach(() => {
        desktop = instances.create("desktop");
    });

    /** Tasks on both devices, whose services run. */
    function startWith(...labels: Record<string, string>[]) {
        const tasks = labels.map((entry) => createTask(server, entry));
        instances.converge(desktop);
        start(server, desktop);
        return tasks;
    }

    /** A sync that converges, then the hour after which a card held without cause goes. */
    function syncAndWait() {
        instances.converge(desktop);
        settle(server, desktop);
        const later = Date.now() + 61 * MINUTE;
        tickAt(later, [ server, desktop ]);
        instances.converge(desktop);
        settle(server, desktop);
        instances.converge(desktop);
        settle(server, desktop);
    }

    /** Sends what one side has for the other, one change at a time, with `check` after each. */
    function transferInParts(
        client: SyncInstance, direction: "pull" | "push", check: (part: number) => void
    ) {
        const cursor = () => direction === "pull" ? client.lastSyncedPull : client.lastSyncedPush;
        let part = 0;
        for (let before = -1; before !== cursor();) {
            before = cursor();
            instances[direction](client, { batchSize: 1, maxBatches: 1 });
            check(++part);
        }
        return part;
    }

    it("raises one card for a due date, with one alert on each", () => {
        const [ task ] = startWith({ ...WEEKLY_TASK, "due:notifyBeforeStart": "2h" });
        moveTo("2026-12-21T07:00", server, desktop);
        const cards = liveCardsOf(server, task);
        expect(cards).toHaveLength(1);
        expect(liveCardsOf(desktop, task)).toEqual(cards);
        instances.converge(desktop);
        settle(server, desktop);
        for (const instance of [ server, desktop ]) {
            expect(cardsOf(instance, task), instance.name).toEqual(cards);
            expect(alertsOf(instance), instance.name).toEqual([ cards[0].notificationId ]);
        }
    });

    it.each([ "push first", "pull first" ])(
        "joins a completion on one and an answer on the other, given offline (%s)", (order) => {
            const labels = { ...DAILY_TASK, "due:notifyBeforeStart": "1d" };
            const tasks = startWith(labels, labels);
            moveTo("2026-12-25T09:00", server, desktop);
            const cards = tasks.map((task) => liveCardsOf(desktop, task)[0]);
            tickAt(at("2026-12-25T10:00"), [ server, desktop ]);
            answerOn(desktop, (context) => dismissCard(refOf(cards[0]), {}, context));
            answerOn(desktop, (context) =>
                snoozeCard(refOf(cards[1]), { duration: "3h" }, context));
            for (const task of tasks) {
                completeInTaskList(server, task, "2026-12-26");
            }
            settle(server, desktop);
            // The card of the 26th is about the first date of the series that moved on.
            expect(liveCardsOf(server, tasks[0])).toHaveLength(1);

            const steps = [ () => instances.push(desktop, { batchSize: 1 }),
                () => instances.pull(desktop, { batchSize: 1 }) ];
            for (const step of order === "push first" ? steps : steps.reverse()) {
                step();
                settle(server, desktop);
                expect(alertsOf(server)).toHaveLength(2);
                expect(alertsOf(desktop)).toHaveLength(2);
            }
            instances.converge(desktop);
            settle(server, desktop);
            for (const instance of [ server, desktop ]) {
                expect(tasks.flatMap((task) => liveCardsOf(instance, task)), instance.name)
                    .toEqual([]);
            }
            moveTo("2026-12-25T13:01", server, desktop);
            for (const instance of [ server, desktop ]) {
                expect(tasks.map((task) => liveCardsOf(instance, task).map(({ form }) => form)),
                    instance.name).toEqual([ [], [ "return" ] ]);
            }
        });

    it("answers the cards of a date on both once one set a state and they synced", () => {
        for (const [ to, changes ] of [ [ "doing", { taskState: "doing" } ],
            [ "done", { dueDate: "2026-12-26" } ] ] as const) {
            instances.dispose();
            instances = new ReminderInstances(START);
            server = instances.server;
            instances.run(server, () => optionService.setOption("reminderTimeZone", ZONE));
            desktop = instances.create("desktop");
            const task = createTask(server, { ...DAILY_TASK, "due:notifyBeforeStart": "10m" });
            instances.run(server, () =>
                becca.getNoteOrThrow(task).addLabel("due:notifyBeforeStart", "0m"));
            instances.converge(desktop);
            start(server, desktop);
            moveTo("2026-12-25T09:00", server, desktop);
            const [ card ] = liveCardsOf(desktop, task);
            expect(liveCardsOf(server, task), to).toHaveLength(2);
            markOn(desktop, task, card, to, changes);
            instances.converge(desktop);
            settle(server, desktop);
            for (const instance of [ server, desktop ]) {
                expect(cardsOf(instance, task).map(({ form }) => form),
                    `${to} ${instance.name}`).toEqual([ "dismissed", "dismissed" ]);
            }
        }
    });

    it("moves a date once when both set the same state before they sync", () => {
        const rule = (count: number) => `RRULE:FREQ=DAILY;COUNT=${count}`;
        const [ task ] = startWith({ ...DAILY_TASK, taskRecurrence: rule(3) });
        moveTo("2026-12-25T09:00", server, desktop);
        for (const instance of [ server, desktop ]) {
            markOn(instance, task, liveCardsOf(instance, task)[0], "done",
                { dueDate: "2026-12-26", taskRecurrence: rule(2) });
        }
        instances.converge(desktop);
        settle(server, desktop);
        for (const instance of [ server, desktop ]) {
            expect([ "dueDate", "taskRecurrence" ].map((name) => valueOf(instance, task, name)),
                instance.name).toEqual([ "2026-12-26", rule(2) ]);
            expect(cardsOf(instance, task).map(({ form }) => form), instance.name)
                .toEqual([ "dismissed" ]);
        }
        moveTo("2026-12-26T09:00", server, desktop);
        for (const instance of [ server, desktop ]) {
            expect(liveCardsOf(instance, task), instance.name)
                .toMatchObject([ { occurrence: "2026-12-26" } ]);
        }
    });

    it.each([ [ "done", "cancelled", false ], [ "cancelled", "done", false ],
        [ "done", "cancelled", true ], [ "cancelled", "done", true ] ])(
        "keeps a whole task after %s on one and then %s on the other, moved before: %s",
        (first, second, hasSeries) => {
            const rule = (count: number) => `RRULE:FREQ=DAILY;COUNT=${count}`;
            const [ task ] = startWith({ ...DAILY_TASK,
                taskRecurrence: rule(hasSeries ? 4 : 3) });
            let day = 25;
            if (hasSeries) {
                moveTo("2026-12-25T09:00", server, desktop);
                markOn(server, task, liveCardsOf(server, task)[0], "done",
                    { dueDate: "2026-12-26", taskRecurrence: rule(3) });
                syncAndWait();
                day++;
            }
            moveTo(`2026-12-${day}T09:00`, server, desktop);
            for (const [ instance, to ] of [ [ server, first ], [ desktop, second ] ] as const) {
                moveTo(`2026-12-${day}T09:${to === first ? "10" : "20"}`, server, desktop);
                markOn(instance, task, liveCardsOf(instance, task)[0], to, {
                    dueDate: `2026-12-${day + 1}`,
                    ...(to === "done" ? { taskRecurrence: rule(2) } : {})
                });
            }
            syncAndWait();
            for (const instance of [ server, desktop ]) {
                expect([ "dueDate", "taskRecurrence" ].map((name) =>
                    valueOf(instance, task, name)), instance.name)
                    .toEqual([ `2026-12-${day + 1}`, rule(2) ]);
                expect(liveCardsOf(instance, task), instance.name).toEqual([]);
            }
            moveTo(`2026-12-${day + 1}T09:00`, server, desktop);
            syncAndWait();
            for (const instance of [ server, desktop ]) {
                expect(liveCardsOf(instance, task), instance.name)
                    .toMatchObject([ { occurrence: `2026-12-${day + 1}` } ]);
            }
        });

    it("loses the card that one raised offline, once the task was closed on the other", () => {
        const [ single, weekly ] = startWith({ due: "", dueDate: "2026-12-25" },
            { ...WEEKLY_TASK, dueDate: "2026-12-25" });
        const tasks = [ single, weekly ];
        moveTo("2026-12-23T12:00", server, desktop);
        for (const task of tasks) {
            setLabels(server, task, { taskState: "done" });
        }
        moveTo("2026-12-25T09:00", server, desktop);
        expect(tasks.flatMap((task) => cardsOf(server, task))).toEqual([]);
        const cards = tasks.map((task) => liveCardsOf(desktop, task)[0]);
        expect(cards).toHaveLength(2);

        instances.converge(desktop);
        settle(server, desktop);
        // The card arrives on the server, which neither vouches for it nor alerts.
        expect(tasks.map((task) => liveCardsOf(server, task)[0].id))
            .toEqual(cards.map(({ id }) => id));
        for (const instance of [ server, desktop ]) {
            const { reminders } = instances.getServices(instance);
            expect(cards.map((card) => reminders.isHeld(card)), instance.name)
                .toEqual([ true, true ]);
            for (const [ index, card ] of cards.entries()) {
                expect(answerOn(instance, (context) =>
                    snoozeCard(refOf(card), { duration: "1h" }, context)), instance.name)
                    .toEqual({ outcome: "not-waiting", isRetired: true });
                expect(valueOf(instance, tasks[index], "reminder:state")).toBeNull();
            }
        }
        expect(alertsOf(server)).toEqual([]);

        syncAndWait();
        for (const instance of [ server, desktop ]) {
            expect(tasks.flatMap((task) => cardsOf(instance, task)), instance.name).toEqual([]);
        }
        // Opened again on either one, the date stays silent.
        setLabels(server, single, { taskState: null });
        setLabels(desktop, weekly, { taskState: null });
        syncAndWait();
        for (const instance of [ server, desktop ]) {
            expect(tasks.flatMap((task) => cardsOf(instance, task)), instance.name).toEqual([]);
        }
        moveTo("2027-01-01T09:00", server, desktop);
        for (const instance of [ server, desktop ]) {
            expect(tasks.map((task) => liveCardsOf(instance, task).length), instance.name)
                .toEqual([ 0, 1 ]);
        }
    });

    it("loses the card of a date that passed on the other while the task was closed there", () => {
        // The control stays cancelled on the server, so its card of 1 January is a real one.
        const labels = { ...WEEKLY_TASK, dueDate: "2026-12-25" };
        const [ task, control ] = startWith(labels, labels);
        moveTo("2026-12-23T12:00", server, desktop);
        setLabels(server, task, { taskState: "cancelled" });
        setLabels(server, control, { taskState: "cancelled" });
        moveTo("2026-12-25T09:00", server, desktop);
        expect([ task, control ].map((noteId) => liveCardsOf(desktop, noteId).length))
            .toEqual([ 1, 1 ]);
        moveTo("2026-12-27T12:00", server, desktop);
        setLabels(server, task, { taskState: null });
        expect(statusOf(server, task)).toBe("scheduled");

        syncAndWait();
        for (const instance of [ server, desktop ]) {
            expect([ task, control ].flatMap((noteId) => cardsOf(instance, noteId)),
                instance.name).toEqual([]);
            expect(readingOf(instance, task), instance.name).toBe("scheduled 2027-01-01T09:00");
        }
        moveTo("2027-01-01T09:00", server, desktop);
        instances.converge(desktop);
        settle(server, desktop);
        for (const instance of [ server, desktop ]) {
            expect([ task, control ].map((noteId) => liveCardsOf(instance, noteId).length),
                instance.name).toEqual([ 1, 1 ]);
        }
    });

    it.each([ "pull", "push" ] as const)(
        "has the record of a closing with each part of a %s with the open state", (direction) => {
            const project = createTask(server, {});
            instances.run(server, () => becca.getNoteOrThrow(project)
                .addLabel("taskState", "cancelled", true));
            const labels = { ...WEEKLY_TASK, dueDate: "2026-12-25" };
            const inherited = createTask(server, labels, project);
            const own = createTask(server, { ...labels, taskState: "done" });
            instances.converge(desktop);
            start(server, desktop);
            const [ from, to ] = direction === "pull" ? [ server, desktop ] : [ desktop, server ];
            moveTo("2026-12-26T12:00", server, desktop);

            // The inherited state ends by an own open one, then an own closed one that ends too.
            setLabels(from, inherited, { taskState: "doing" });
            setLabels(from, own, { taskState: "none" });
            moveTo("2026-12-27T12:00", server, desktop);
            setLabels(from, inherited, { taskState: null });
            moveTo("2026-12-28T12:00", server, desktop);
            setLabels(from, inherited, { taskState: "done" });
            setLabels(from, own, { taskState: "done" });
            moveTo("2026-12-29T12:00", server, desktop);
            setLabels(from, inherited, { taskState: "none" });
            setLabels(from, own, { taskState: null });
            const expected = [ inherited, own ].map((task) => pausesOf(from, task));
            expect(expected.map((pauses) => pauses.length)).toEqual([ 3, 2 ]);
            const started = [ inherited, own ].map((task) => pausesOf(to, task));

            const parts = transferInParts(desktop, direction, (part) => {
                for (const [ index, task ] of [ inherited, own ].entries()) {
                    const pauses = pausesOf(to, task);
                    const isOpen = pauses.every(({ untilMs }) => untilMs !== null);
                    if (isOpen && started[index].some(({ untilMs }) => untilMs === null)) {
                        expect(pauses, `${part}`).toEqual(expected[index]);
                    }
                }
            });
            expect(parts).toBeGreaterThan(6);
            expect([ inherited, own ].map((task) => pausesOf(to, task))).toEqual(expected);
        });

    it.each([ [ 0, 1 ], [ 1, 0 ] ])(
        "has it on a third device too, for a closing that two ended offline (%d, then %d)",
        (...order) => {
            const [ laptop, phone ] = [ "laptop", "phone" ].map((name) => instances.create(name));
            const [ task ] = startWith({ ...WEEKLY_TASK, dueDate: "2026-12-25" });
            moveTo("2026-12-23T12:00", server, desktop);
            setLabels(server, task, { taskState: "cancelled" });
            const devices = [ desktop, laptop ];
            for (const client of [ ...devices, phone ]) {
                instances.converge(client);
            }
            // Each opens the task by itself, on another day.
            const ends = [ "2026-12-27T12:00", "2026-12-28T12:00" ];
            for (const [ index, client ] of devices.entries()) {
                moveTo(ends[index], server);
                setLabels(client, task, { taskState: "doing" });
            }

            /** The record of the closing that the open state ended comes with that state. */
            const check = (instance: SyncInstance) => {
                const [ label ] = instances.run(instance, () =>
                    becca.getNoteOrThrow(task).getOwnedLabels("taskState"));
                const pauses = pausesOf(instance, task);
                if (label.value === "doing") {
                    const openedMs = Date.parse(`${label.utcDateModified}`.replace(" ", "T"));
                    expect(pauses.map(({ untilMs }) => untilMs), instance.name)
                        .toContain(openedMs);
                } else {
                    expect(pauses.some(({ untilMs }) => untilMs === null)).toBe(true);
                }
            };
            for (const index of order) {
                transferInParts(devices[index], "push", () => {
                    check(server);
                    transferInParts(phone, "pull", () => check(phone));
                });
            }
            for (const client of [ ...devices, phone, ...devices ]) {
                instances.converge(client);
            }
            for (const instance of [ server, ...devices, phone ]) {
                expect(valueOf(instance, task, "taskState"), instance.name).toBe("doing");
                expect(pausesOf(instance, task), instance.name).toHaveLength(2);
                expect(readingOf(instance, task), instance.name)
                    .toBe("scheduled 2027-01-01T09:00");
            }
        });

    it("takes a snooze as one from before the sync where the record comes after the state", () => {
        const [ task ] = startWith({ due: "", dueDate: "2026-12-25" });
        moveTo("2026-12-23T12:00", server, desktop);
        setLabels(server, task, { taskState: "done" });
        moveTo("2026-12-25T09:00", server, desktop);
        const [ card ] = liveCardsOf(desktop, task);
        moveTo("2026-12-27T12:00", server, desktop);
        setLabels(server, task, { taskState: null });

        // The repair of a sector sends rows in another order than that of their writes.
        const isRecord = ({ entityChange, entity }: EntityChangeRecord) =>
            entityChange.entityName === "attributes"
                && (entity as { name?: string } | undefined)?.name === RECORD_LABEL;
        instances.pullSelected(desktop, (record) => !isRecord(record));
        settle(desktop);
        expect(pausesOf(desktop, task)).toEqual([]);
        // The card alerts nobody while the note waits, and still takes an answer.
        expect(instances.getServices(desktop).reminders.isHeld(card)).toBe(true);
        expect(answerOn(desktop, (context) =>
            snoozeCard(refOf(card), { duration: "2h" }, context))).toMatchObject(
            { outcome: "answered" });

        syncAndWait();
        moveTo("2026-12-27T15:00", server, desktop);
        for (const instance of [ server, desktop ]) {
            expect(liveCardsOf(instance, task), instance.name).toEqual([]);
            expect(readingOf(instance, task), instance.name).toBe("dismissed 2026-12-25T09:00");
        }
        expect(alertsOf(desktop)).toHaveLength(1);
        expect(alertsOf(server)).toEqual([]);
    });

    it("ends the snooze of the other one where it came back while the task was closed", () => {
        const single = { due: "", dueDate: "2026-12-25" };
        const [ lost, kept, twice ] = startWith(single, single, single);
        const tasks = [ lost, kept, twice ];
        moveTo("2026-12-25T09:00", server, desktop);
        moveTo("2026-12-26T12:00", server, desktop);
        // Offline: until noon of the 28th, until 15:00, and until 18:00 of the 29th.
        const untils = [ "2026-12-28T12:00", "2026-12-28T15:00", "2026-12-29T18:00" ];
        for (const [ index, task ] of tasks.entries()) {
            const [ card ] = liveCardsOf(desktop, task);
            const minutes = (at(untils[index]) - Date.now()) / MINUTE;
            answerOn(desktop, (context) =>
                snoozeCard(refOf(card), { duration: `${Math.round(minutes)}m` }, context));
        }
        moveTo("2026-12-27T12:00", server, desktop);
        for (const task of tasks) {
            setLabels(server, task, { taskState: "done" });
        }
        moveTo("2026-12-28T13:00", server, desktop);
        for (const task of tasks) {
            setLabels(server, task, { taskState: null });
        }
        // The desktop raised the snoozed card at noon, before it heard of the closing.
        settle(desktop);
        expect(liveCardsOf(desktop, lost)).toMatchObject([ { form: "return" } ]);

        moveTo("2026-12-29T12:00", server, desktop);
        setLabels(server, twice, { taskState: "done" });
        moveTo("2026-12-29T20:00", server, desktop);
        setLabels(server, twice, { taskState: null });
        syncAndWait();
        for (const instance of [ server, desktop ]) {
            expect(tasks.map((task) => liveCardsOf(instance, task).map(({ form }) => form)),
                instance.name).toEqual([ [], [ "return" ], [] ]);
        }
    });

    it("keeps every record for a device that was offline for a month", () => {
        const labels = { ...WEEKLY_TASK, dueDate: "2026-12-25" };
        const [ task ] = startWith(labels);
        for (const [ closed, opened ] of [ [ "2026-12-23T12:00", "2026-12-27T12:00" ],
            [ "2027-01-22T08:00", "2027-01-24T12:00" ] ]) {
            moveTo(closed, server, desktop);
            setLabels(server, task, { taskState: "cancelled" });
            moveTo(opened, server, desktop);
            setLabels(server, task, { taskState: null });
            settle(server);
        }
        // The desktop raised the card of each Friday, the last one that of 22 January.
        expect(liveCardsOf(desktop, task)).toMatchObject([ { occurrence: "2027-01-22" } ]);
        expect(liveCardsOf(server, task)).toEqual([]);

        // A sync that stops in the middle leaves no date for which the server was silent.
        for (let part = 0; part < 6; part++) {
            instances.pull(desktop, { batchSize: 1, maxBatches: 1 });
            settle(desktop);
            const reading = readingOf(desktop, task);
            expect([ "due 2027-01-22T09:00", "scheduled 2027-01-29T09:00" ], String(part))
                .toContain(reading);
        }
        syncAndWait();
        for (const instance of [ server, desktop ]) {
            expect(cardsOf(instance, task), instance.name).toEqual([]);
            expect(pausesOf(instance, task), instance.name).toHaveLength(2);
        }
        moveTo("2027-01-29T09:00", server, desktop);
        for (const instance of [ server, desktop ]) {
            expect(liveCardsOf(instance, task), instance.name)
                .toMatchObject([ { occurrence: "2027-01-29" } ]);
        }
    });

    it("ends a snooze that arrives a month after the closing in which it came back", () => {
        const [ task ] = startWith({ due: "", dueDate: "2026-12-25" });
        moveTo("2026-12-26T12:00", server, desktop);
        const [ card ] = liveCardsOf(desktop, task);
        // Offline since then: until noon of the 28th.
        answerOn(desktop, (context) =>
            snoozeCard(refOf(card), { duration: "2d" }, context));
        for (const [ closed, opened ] of [ [ "2026-12-27T12:00", "2026-12-28T13:00" ],
            [ "2027-01-30T12:00", "2027-01-30T13:00" ] ]) {
            moveTo(closed, server, desktop);
            setLabels(server, task, { taskState: "done" });
            moveTo(opened, server, desktop);
            setLabels(server, task, { taskState: null });
            settle(server);
        }
        expect(liveCardsOf(desktop, task)).toMatchObject([ { form: "return" } ]);

        // The record of the first closing arrives before the open state, and ends the snooze.
        const readings = Array.from({ length: 8 }, () => {
            instances.pull(desktop, { batchSize: 1, maxBatches: 1 });
            settle(desktop);
            return readingOf(desktop, task);
        });
        expect(readings[0]).toBe("due 2026-12-25T09:00");
        const ended = readings.indexOf("dismissed 2026-12-25T09:00");
        expect(ended).toBeGreaterThan(-1);
        expect(new Set(readings.slice(ended))).toEqual(new Set([ "dismissed 2026-12-25T09:00" ]));

        syncAndWait();
        for (const instance of [ server, desktop ]) {
            expect(cardsOf(instance, task), instance.name).toEqual([]);
            expect(pausesOf(instance, task), instance.name).toHaveLength(2);
            expect(readingOf(instance, task), instance.name).toBe("dismissed 2026-12-25T09:00");
        }
    });

    it("raises nothing for a completed state that arrives in two parts", () => {
        const [ task ] = startWith({ due: "", dueDate: "2026-12-25" });
        createCompletedState(server);
        setLabels(server, task, { taskState: "paid" });
        moveTo("2026-12-25T08:59", server);
        // All but the label that says that the state counts as completed.
        const isCompletedRow = ({ entityChange, entity }: EntityChangeRecord) =>
            entityChange.entityName === "attributes"
                && (entity as { name?: string } | undefined)?.name === "isCompleted";
        instances.pullSelected(desktop, (record) => !isCompletedRow(record));
        moveTo("2026-12-25T09:00", server, desktop);
        settle(desktop);
        expect(valueOf(desktop, task, "taskState")).toBe("paid");
        expect(cardsOf(desktop, task)).toEqual([]);
        instances.converge(desktop);
        settle(server, desktop);
        expect(cardsOf(desktop, task)).toEqual([]);
        expect(alertsOf(desktop)).toEqual([]);
    });

    it("takes the new due date that one gave for a card of a task closed on the other", () => {
        const [ task ] = startWith({ due: "", dueDate: "2026-12-25",
            "due:askForReschedule": "" });
        moveTo("2026-12-23T12:00", server, desktop);
        setLabels(server, task, { taskState: "done" });
        moveTo("2026-12-25T09:00", server, desktop);
        const [ card ] = liveCardsOf(desktop, task);
        answerOn(desktop, (context) =>
            dismissCard(refOf(card), { start: "2027-01-08" }, context));
        syncAndWait();
        for (const instance of [ server, desktop ]) {
            expect(valueOf(instance, task, "dueDate"), instance.name).toBe("2027-01-08");
            expect(readingOf(instance, task), instance.name).toBeNull();
            expect(liveCardsOf(instance, task), instance.name).toEqual([]);
        }
        moveTo("2027-01-02T09:00", server, desktop);
        setLabels(server, task, { taskState: null });
        instances.converge(desktop);
        settle(server, desktop);
        moveTo("2027-01-08T09:00", server, desktop);
        for (const instance of [ server, desktop ]) {
            expect(liveCardsOf(instance, task), instance.name)
                .toMatchObject([ { occurrence: "2027-01-08" } ]);
        }
    });
});

/** An instant of the reminder zone, such as `2026-12-25T09:00`. */
function at(localTime: string) {
    const zone = new ReminderZone(ZONE);
    const [ date, time ] = localTime.split("T");
    const [ hours, minutes ] = time.split(":").map(Number);
    return zone.toInstant(Date.parse(`${date}T00:00Z`) / MINUTE + hours * 60 + minutes);
}

/** A note under the root, or under `parentNoteId`, with labels. */
function createTask(
    instance: SyncInstance, labels: Record<string, string>, parentNoteId = "root"
) {
    return instances.run(instance, () => {
        const { note } = notes.createNewNote({
            parentNoteId, title: "Pay invoice", content: "", type: "text"
        });
        for (const [ name, value ] of Object.entries(labels)) {
            note.setLabel(name, value);
        }
        return note.noteId;
    });
}

/** Starts the services of instances, and lets their wait for a first sync run out. */
function start(...running: SyncInstance[]) {
    for (const instance of running) {
        instances.startServices(instance);
    }
    tickAt(Date.now() + FIRST_SYNC_WAIT_MS, running);
}

/** Moves the clock to a local time and lets each instance run what came due. */
function moveTo(localTime: string, ...running: SyncInstance[]) {
    tickAt(at(localTime), running);
}

function tickAt(timeMs: number, running: SyncInstance[]) {
    instances.advance(Math.max(0, timeMs - Date.now()));
    for (const instance of running) {
        instances.tick(instance);
    }
}

/** Two ticks of each instance: a change is read, and what it wrote is read too. */
function settle(...running: SyncInstance[]) {
    for (let round = 0; round < 2; round++) {
        tickAt(Date.now(), running);
    }
}

/** Sets labels of a note, or deletes those given as `null`. */
function setLabels(
    instance: SyncInstance, noteId: string, labels: Record<string, string | null>
) {
    instances.run(instance, () => getSql().transactional(() => {
        const note = becca.getNoteOrThrow(noteId);
        for (const [ name, value ] of Object.entries(labels)) {
            if (value === null) {
                note.removeLabel(name);
            } else {
                note.setLabel(name, value);
            }
        }
    }));
}

/**
 * Sets a state from a card as the window of an instance does: with a new due date and no
 * `taskSeries`, the changes of a move, which stays open without a `taskState`. Returns the `undo`
 * of the answer, and the `nextAt` that the prompt gave.
 */
function markOn(
    instance: SyncInstance, task: string, card: { id: string; raisedAt: string }, to: string,
    given: TaskChanges
) {
    return answerOn(instance, ({ notifications }) => {
        const { mark } = readCardPrompt(card.id, refOf(card));
        if (!mark) {
            throw new Error("The card takes no state.");
        }
        const { dueDate, taskRecurrence, taskSeries, taskState } = given;
        const changes = dueDate && taskSeries === undefined
            ? { ...planTaskMove(task, dueDate, taskRecurrence ?? undefined),
                ...(taskState ? { taskState } : {}) }
            : given;
        const { undo } = markCard(buildMarkRequest(card, task, { to, changes, mark }),
            { notifications });
        return { undo, nextAt: mark.nextAt };
    });
}

/** What a completion in the Task List writes: the next due date, and an open state. */
function completeInTaskList(
    instance: SyncInstance, noteId: string, dueDate: string, changes: Record<string, string> = {}
) {
    const { taskSeries = null } = instances.run(instance, () =>
        planTaskMove(noteId, dueDate, changes.taskRecurrence));
    setLabels(instance, noteId, { ...changes, dueDate, taskState: "none", taskSeries });
}

/** A state of the user, completed or not. Returns its name. */
function createCompletedState(instance: SyncInstance, isCompleted = true) {
    return instances.run(instance, () => {
        hiddenSubtreeService.checkHiddenSubtree();
        createTaskStateNote({ name: "paid", title: "Paid", markdownSymbol: "", isCompleted,
            color: "", icon: "bx bx-check" });
        return "paid";
    });
}

/** The first label of a name that reaches a note, or `null`. */
function valueOf(instance: SyncInstance, noteId: string, name: string) {
    return instances.run(instance, () => becca.getNoteOrThrow(noteId).getLabelValue(name));
}

/** The texts of the live cards of a note. */
function textsOf(instance: SyncInstance, noteId: string) {
    return liveCardsOf(instance, noteId).map(({ description }) => description ?? "");
}

/** The closings of a task as its due date reads them, by their beginning. */
function pausesOf(instance: SyncInstance, noteId: string) {
    return instances.run(instance, () => {
        const settings = { zone: ZONE, allDayTime: "09:00" };
        const due = readNoteReminders(noteId, settings).reminders
            .find(({ reminderClass }) => reminderClass === "due");
        return [ ...due?.schedule.pauses ?? [] ].sort((a, b) => a.sinceMs - b.sinceMs);
    });
}

/** The note IDs that each message of a changed status named. */
function statusMessagesOf(instance: SyncInstance) {
    return instances.getServices(instance).sent.flatMap((message) =>
        message.type === "reminder-status-changed" ? [ message.noteIds ?? [ "every note" ] ] : []);
}

function utc(localTime: string) {
    return formatUtcDateTime(at(localTime));
}

/** The live cards of a note, oldest first: due, back from a snooze or back after a withdrawal. */
function liveCardsOf(instance: SyncInstance, noteId: string) {
    return cardsOf(instance, noteId).filter(({ form }) =>
        form === "due" || form === "return" || form === "back");
}

/** The generations of the producer about a note, oldest first. */
function cardsOf(instance: SyncInstance, noteId: string) {
    return instances.run(instance, () => Object.values(becca.notifications)
        .filter((row) => row.noteId === noteId && row.producer === REMINDER_PRODUCER_NAME)
        .map(({ notificationId, id, raisedAt, tag, content }) => {
            const parsed = parseReminderTag(tag ?? "");
            const { description, handler, actions } = parseContent(content) ?? {};
            return { notificationId, id, raisedAt, tag, form: parsed?.form,
                occurrence: parsed?.occurrence, description, handler,
                actions: actions?.map((action) => action.id) };
        })
        .sort((a, b) => a.notificationId.localeCompare(b.notificationId)));
}

/** The generations that the notifications of an instance alerted its clients to. */
function alertsOf(instance: SyncInstance) {
    return instances.getServices(instance).sent.flatMap((message) =>
        message.type === "notification-alert" ? [ message.notificationId ] : []);
}

/** The status of a note in the tree, `null` without one. */
function statusOf(instance: SyncInstance, noteId: string) {
    return instances.run(instance, () => readReminderStatuses([ noteId ]).get(noteId)?.status
        ?? null);
}

/** That status with its time in the zone, such as `scheduled 2026-12-25T09:00`. */
function readingOf(instance: SyncInstance, noteId: string) {
    const reading = instances.run(instance, () => readReminderStatuses([ noteId ]).get(noteId));
    return reading ? `${reading.status} ${formatLocalDateTime(
        new ReminderZone(ZONE).toLocalMinutes(reading.timeMs), true)}` : null;
}

function refOf(card: { id: string; raisedAt: string }) {
    return toCardRef(card.id, card.raisedAt);
}

/** Runs the user's answer on an instance as its route does: in one transaction, on its services. */
function answerOn<T>(instance: SyncInstance, answer: (context: AnswerContext) => T): T {
    return instances.run(instance, () => getSql().transactional(() =>
        answer({ source: "user", notifications: instances.getServices(instance).notifications })));
}
