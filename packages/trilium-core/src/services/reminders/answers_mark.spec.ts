/**
 * The answer that sets the state of a task from the card of its own due date: `markCard()`, its
 * `undoMark()`, and `mark` of `readCardPrompt()`. The other answers are in `answers.spec.ts`.
 */
import type {
    ReminderCardRef, ReminderMarkRequest, ReminderMarkUndoRequest
} from "@triliumnext/commons/src/lib/reminders/api.js";
import { formatReminderDuration } from "@triliumnext/commons/src/lib/reminders/durations.js";
import { parseLocalDateTime } from "@triliumnext/commons/src/lib/reminders/local_time.js";
import { parseReminderTag } from "@triliumnext/commons/src/lib/reminders/tags.js";
import { ReminderZone } from "@triliumnext/commons/src/lib/reminders/zone.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import becca from "../../becca/becca.js";
import BAttribute from "../../becca/entities/battribute.js";
import type BNotification from "../../becca/entities/bnotification.js";
import {
    clearTables, deleteReminderNotes, failOnCall
} from "../../test/notification_fixtures.js";
import {
    buildMarkRequest, getReminderGenerations, planTaskMove, raiseReminderCards,
    readReminderDefinitions, readTaskPlanLabels, type TaskChanges
} from "../../test/reminder_cards.js";
import { getContext } from "../context.js";
import hiddenSubtreeService from "../hidden_subtree.js";
import { getNotificationService } from "../notifications/index.js";
import { formatUtcDateTime } from "../notifications/model.js";
import notes from "../notes.js";
import optionService from "../options.js";
import { getSql } from "../sql/index.js";
import { createTaskStateNote } from "../task_states.js";
import {
    dismissCard, markCard, readCard, readCardPrompt, ReminderAnswerError, snoozeCard, toCardRef,
    undoMark
} from "./answers.js";
import { readState, writeState } from "./state.js";

const ZONE = "Europe/Bucharest";
const MINUTE = 60_000;
/** When the tasks are written. */
const WRITTEN = at("2026-12-13T06:00");
const DUE = at("2026-12-14T09:00");
const NOW = at("2026-12-14T09:20");
const TASK = { due: "", dueDate: "2026-12-14", dueTime: "09:00" };
const DAILY = "RRULE:FREQ=DAILY";
/** The label of the notification times, which a task can have several times. */
const NOTICES = "due:notifyBeforeStart";
const TABLES = [ "notifications", "notification_marks", "notification_private_texts" ];

beforeEach(() => {
    vi.useFakeTimers({ now: WRITTEN, toFake: [ "Date" ] });
    run(() => getSql().transactional(() => {
        deleteReminderNotes();
        clearTables(TABLES);
        for (const [ name, value ] of Object.entries({ reminderTimeZone: ZONE,
            reminderAllDayTime: "09:00", notificationDisabledCategories: "[]" })) {
            optionService.setOption(name as "reminderTimeZone", value);
        }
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

describe("markCard", () => {
    it("dismisses the card and writes the labels in their order, or none", () => {
        const taskCompletedDate = "2026-12-14T09:20:00+02:00";
        const cases: [ string, TaskChanges ][] = [
            [ "doing", { taskState: "doing" } ],
            [ "done", { taskCompletedDate, taskState: "done" } ],
            [ "cancelled", { taskState: "cancelled" } ],
            [ "none", {} ]
        ];
        for (const [ to, changes ] of cases) {
            const task = createTask();
            const [ card ] = raise(task);
            const before = getSql().getValue<number>("SELECT MAX(id) FROM entity_changes");
            const { undo } = mark(requestOf(card, to, changes));

            expect(labelsOf(task), to).toEqual({ ...TASK, ...changes });
            expect(shown(task), to).toEqual([ "dismissed 2026-12-14T09:00" ]);
            expect(readState(task, keyOf(card)), to).toMatchObject({ kind: "dismissed",
                occurrence: "2026-12-14T09:00", answeredMs: DUE, atMs: NOW });
            expect(getSql().getColumn(/*sql*/`SELECT attributes.name FROM entity_changes
                JOIN attributes ON attributeId = entityId
                WHERE entityName = 'attributes' AND entity_changes.id > ?
                ORDER BY entity_changes.id`, [ before ]), to)
                .toEqual([ "reminder:state", ...Object.keys(changes) ]);
            expect(undo, to).toMatchObject({ noteId: task, labels: readTaskPlanLabels(task),
                restore: [] });
            expect(undo.added.map((id) => becca.attributes[id].name), to)
                .toEqual(Object.keys(changes));
        }
    });

    it("answers every card about the date, and none of a separate deadline", () => {
        const invoice = "2026-12-14 09:00 anchorId=invoice | Invoice";
        const move = (task: string) => planTaskMove(task, "2026-12-15", `${DAILY};COUNT=4`);
        const cases: [
            string, Record<string, string>, (task: string) => TaskChanges, boolean
        ][] = [
            [ "doing", {}, () => ({ taskState: "doing" }), true ],
            // Closed, the task holds the invoice back, as it does today; moved on, it does not.
            [ "done", {}, () => ({ taskState: "done" }), false ],
            [ "done", { taskRecurrence: `${DAILY};COUNT=5` }, move, true ]
        ];
        for (const [ to, rule, plan, isInvoiceWaiting ] of cases) {
            const task = createTask({ due: [ "", invoice ], [NOTICES]: [ "10m", "0m" ], ...rule });
            raise(task);
            const early = cardOf(task, "10m");
            const other = cardsOf(task).find(({ id }) =>
                ![ early.id, cardOf(task).id ].includes(id));
            expect(promptOf(early).mark?.otherCards).toEqual([ waiting(cardOf(task)) ]);
            mark(requestOf(early, to, plan(task)));
            const name = `${to} ${rule.taskRecurrence}`;
            expect(shown(task), name).toEqual([ "dismissed 2026-12-14T09:00",
                "dismissed 2026-12-14T09:00", "due 2026-12-14T09:00" ]);
            expect(readCard(other?.id ?? "", { nowMs: NOW + MINUTE }), name)
                .toMatchObject({ isWaiting: isInvoiceWaiting });
        }

        // Three cards about one date.
        const task = createTask({ [NOTICES]: [ "10m", "5m", "0m" ] });
        raise(task);
        mark(requestOf(cardOf(task, "5m"), "doing", { taskState: "doing" }));
        expect(shown(task)).toEqual(Array.from({ length: 3 }, () => "dismissed 2026-12-14T09:00"));
    });

    it("answers a card about another date only where the task moves past it", () => {
        const labels = { taskRecurrence: `${DAILY};COUNT=5`,
            [NOTICES]: [ "1d", "0m" ] };
        const [ earlier, later, openEarlier, openLater ] =
            Array.from({ length: 4 }, () => createTask(labels));
        for (const task of [ earlier, later, openEarlier, openLater ]) {
            raise(task);
            expect(shown(task)).toEqual([ "due 2026-12-14T09:00", "due 2026-12-15T09:00" ]);
        }

        mark(requestOf(cardOf(earlier), "done",
            planTaskMove(earlier, "2026-12-15", `${DAILY};COUNT=4`)));
        expect(shown(earlier)).toEqual([ "dismissed 2026-12-14T09:00", "due 2026-12-15T09:00" ]);
        expect(readCard(cardOf(earlier, "1d").id, { nowMs: NOW }))
            .toMatchObject({ isWaiting: true });

        const { undo } = mark(requestOf(cardOf(later, "1d"), "done",
            planTaskMove(later, "2026-12-16", `${DAILY};COUNT=4`)));
        expect(shown(later)).toEqual([ "dismissed 2026-12-14T09:00",
            "dismissed 2026-12-15T09:00" ]);
        expect(labelsOf(later)).toMatchObject({ dueDate: "2026-12-16",
            taskRecurrence: `${DAILY};COUNT=4` });

        // After an _Undo_, both stay entries, and the next dates of both notify.
        run(() => undoMark(undo));
        raise(later, NOW + 2 * MINUTE);
        expect(shown(later)).toEqual([ "dismissed 2026-12-14T09:00",
            "dismissed 2026-12-15T09:00" ]);
        raise(later, at("2026-12-15T09:00"));
        expect(shown(later)).toEqual([ "due 2026-12-15T09:00", "due 2026-12-16T09:00" ]);

        vi.setSystemTime(NOW);
        mark(requestOf(cardOf(openEarlier), "doing", { taskState: "doing" }));
        expect(shown(openEarlier)).toEqual([ "dismissed 2026-12-14T09:00",
            "due 2026-12-15T09:00" ]);
        mark(requestOf(cardOf(openLater, "1d"), "doing", { taskState: "doing" }));
        expect(shown(openLater)).toEqual([ "dismissed 2026-12-15T09:00",
            "due 2026-12-14T09:00" ]);
    });

    it("answers every card of a task that it closes, also with another due date", () => {
        // The 15th is the last date, which the card of the 14th does not name.
        for (const lead of [ "1d", "0m" ]) {
            const task = createTask({ taskRecurrence: `${DAILY};UNTIL=20261215T090000`,
                [NOTICES]: [ "25h", "1d", "0m" ] });
            raise(task);
            expect(shown(task)).toEqual([ "due 2026-12-14T09:00", "due 2026-12-15T09:00",
                "due 2026-12-15T09:00" ]);
            mark(requestOf(cardOf(task, lead), "done",
                { ...planTaskMove(task, "2026-12-15"), taskState: "done" }));
            expect(shown(task), lead).toEqual([ "dismissed 2026-12-14T09:00",
                "dismissed 2026-12-15T09:00", "dismissed 2026-12-15T09:00" ]);
            raise(task, at("2026-12-15T09:00"));
            expect(shown(task), lead).toHaveLength(3);
        }

        // Done since the 13th, the task keeps its state. The 16th is the last date.
        const task = createTask({ taskRecurrence: `${DAILY};UNTIL=20261216T090000`,
            [NOTICES]: [ "1d", "0m" ] });
        vi.setSystemTime(at("2026-12-13T08:00"));
        run(() => becca.getNoteOrThrow(task).setLabel("taskState", "done"));
        const now = at("2026-12-15T09:20");
        raise(task, now);
        expect(shown(task)).toEqual([ "due 2026-12-15T09:00", "due 2026-12-16T09:00" ]);
        const { dueDate, taskSeries } = planTaskMove(task, "2026-12-16");
        mark(requestOf(cardOf(task), "done", { dueDate, taskSeries }, now), now);
        expect(shown(task)).toEqual([ "dismissed 2026-12-15T09:00", "dismissed 2026-12-16T09:00" ]);
    });

    it("refuses a card that takes no state, which the prompt does not offer either", () => {
        /** The card to answer after a change that leaves it without a state. */
        const cases: Record<string, () => { card: ReminderCardRef; task: string }> = {
            "an older generation": () => {
                const task = createTask({ taskRecurrence: DAILY,
                    [NOTICES]: "1d" });
                const [ card ] = raise(task, at("2026-12-13T09:00"));
                raise(task);
                return { card, task };
            },
            "an entry": () => {
                const task = createTask();
                const [ card ] = raise(task);
                run(() => dismissCard(refOf(card), {}, { source: "user", nowMs: NOW }));
                return { card: cardOf(task), task };
            },
            "a card that a stored answer covers": () => {
                const task = createTask();
                const [ card ] = raise(task);
                saveAnswer(task, card, "snoozed", NOW, NOW + 60 * MINUTE);
                return { card, task };
            },
            "a card of a task that was closed": () => {
                const task = createTask();
                const [ card ] = raise(task);
                run(() => becca.getNoteOrThrow(task).setLabel("taskState", "done"));
                return { card, task };
            },
            "a card that its series moved past": () => {
                const task = createTask({ taskRecurrence: DAILY });
                const [ card ] = raise(task);
                write(task, planTaskMove(task, "2026-12-15"));
                return { card, task };
            },
            "a card of a date that an Undo took away": () => {
                const rule = `${DAILY};COUNT=1`;
                const task = createTask({ taskRecurrence: rule });
                const [ card ] = raise(task);
                // The last date of the rule is again the one before the card's.
                write(task, { dueDate: "2026-12-13",
                    taskSeries: `2026-12-14T09:00 ${rule} 2026-12-13T09:00 ${rule}` });
                return { card, task };
            },
            "the card of a label": () => {
                const task = createTask({ due: "2026-12-14 09:00 | Invoice" });
                return { card: raise(task)[0], task };
            },
            "the card of an event": () => {
                const task = createTask({ due: "off", startDate: "2026-12-14", reminder: "" });
                return { card: raise(task)[0], task };
            },
            "no card": () => ({ task: createTask(),
                card: { id: "trilium:reminders:unknownReminder00001",
                    raisedAt: formatUtcDateTime(DUE) } }),
            // A Dismiss at this time would lose to the snooze, so the card would only stay.
            "a card back from a snooze by a clock ahead": () => {
                const task = createTask();
                const [ card ] = raise(task, at("2026-12-14T09:01"));
                saveAnswer(task, card, "snoozed", NOW + 60 * MINUTE, DUE + 10 * MINUTE);
                raise(task);
                expect(shown(task)).toEqual([ "return 2026-12-14T09:00" ]);
                return { card: cardOf(task), task };
            }
        };
        for (const [ name, prepare ] of Object.entries(cases)) {
            const { card, task } = prepare();
            vi.setSystemTime(NOW + MINUTE);
            const before = snapshot(task);
            expect(promptOf(card, NOW + MINUTE), name).not.toHaveProperty("mark");
            for (const [ to, changes ] of [ [ "maybe", {} ],
                [ "done", { taskState: "done" } ] ] as const) {
                const request = buildMarkRequest(card, task,
                    { to, changes, mark: { day: "2026-12-14", otherCards: [] } });
                expect(codeOf(() => mark(request, NOW + MINUTE)), `${name}, ${to}`)
                    .toBe("stale");
            }
            expect(snapshot(task), name).toEqual(before);
        }
    });

    it("refuses a plan of labels that changed since, also one that changes nothing", () => {
        const list = createTask({ taskState: "doing" }, { inheritable: [ "taskState" ] });
        const call = "2026-12-20 09:00 | Call";
        const cases: [ string, Record<string, string | string[]>, (task: string) => void ][] = [
            [ "a state of its own", { taskState: "doing" }, (task) =>
                becca.getNoteOrThrow(task).setLabel("taskState", "maybe") ],
            [ "a state from the parent", {}, () =>
                becca.getNoteOrThrow(list).setLabel("taskState", "maybe") ],
            [ "a new reminder", {}, (task) =>
                becca.getNoteOrThrow(task).addLabel("reminder", call) ],
            [ "a deleted reminder", { reminder: call }, (task) =>
                becca.getNoteOrThrow(task).removeLabel("reminder") ],
            [ "the order of two reminders", { reminder: [ "off", call ] }, (task) =>
                changeLabel(task, "reminder", 1, { position: 0 }) ],
            [ "an inheritable due date", {}, (task) =>
                changeLabel(task, "dueDate", 0, { isInheritable: true }) ],
            [ "a completion of the date before in the list",
                { taskRecurrence: DAILY, [NOTICES]: "1d" },
                (task) => write(task, planTaskMove(task, "2026-12-15")) ]
        ];
        for (const [ name, labels, change ] of cases) {
            run(() => becca.getNoteOrThrow(list).setLabel("taskState", "doing"));
            const task = createTask(labels, { parentNoteId: list });
            const [ card ] = raise(task);
            const request = requestOf(card, "doing", {});
            run(() => change(task));
            const before = snapshot(task);
            expect(codeOf(() => mark(request)), name).toBe("stale");
            expect(snapshot(task), name).toEqual(before);
            // The card still takes a state, by a plan of the labels that it has now.
            const state = readFirst(task, "taskState");
            mark(requestOf(card, state, {}));
            expect(shown(task), name).toEqual([ expect.stringMatching(/^dismissed /u) ]);
        }

        // The label of a request has to be the one that core reads, whoever owns it.
        const task = createTask({ color: "red" });
        const [ card ] = raise(task);
        const request = requestOf(card, "none", {});
        const labels = request.labels.map((label) => ({ ...label, isOwned: !label.isOwned }));
        expect(codeOf(() => mark({ ...request, labels }))).toBe("stale");
        // A label that no plan reads changes nothing here.
        run(() => becca.getNoteOrThrow(task).setLabel("color", "blue"));
        expect(codeOf(() => mark(request))).toBeNull();
    });

    it("refuses a choice that did not know of a card, about the date or another one", () => {
        const cases: [ string, string[], string[] ][] = [
            [ "of the date", [ "10m", "0m" ],
                [ "due 2026-12-14T09:00", "due 2026-12-14T09:00" ] ],
            [ "of the next date", [ "10m", "1d" ],
                [ "due 2026-12-14T09:00", "due 2026-12-15T09:00" ] ]
        ];
        for (const [ name, notices, cards ] of cases) {
            const task = createTask({ taskRecurrence: DAILY, [NOTICES]: notices });
            raise(task, at("2026-12-14T08:55"));
            const request = requestOf(cardOf(task, "10m"), "done", planTaskMove(task, "2026-12-15"),
                at("2026-12-14T08:55"));
            raise(task, at("2026-12-14T09:01"));
            expect(shown(task), name).toEqual(cards);
            const before = snapshot(task);
            expect(codeOf(() => mark(request, at("2026-12-14T09:01"))), name).toBe("stale");
            expect(snapshot(task), name).toEqual(before);
        }
    });

    it("refuses a state whose definition changed since, as the chosen one and as the task's",
        () => {
            run(() => hiddenSubtreeService.checkHiddenSubtree());
            const changes: [ string, (stateNoteId: string, isCompleted: boolean) => void ][] = [
                [ "completed", (id, isCompleted) => becca.getNoteOrThrow(id)
                    .setLabel("isCompleted", String(!isCompleted)) ],
                [ "renamed", (id) => becca.getNoteOrThrow(id).setLabel("stateId", "checked") ],
                [ "deleted", (id) => becca.getNoteOrThrow(id).deleteNote() ],
                [ "colored", (id) => becca.getNoteOrThrow(id).setLabel("color", "red") ]
            ];
            for (const isCompleted of [ true, false ]) {
                for (const isChosen of [ true, false ]) {
                    for (const [ name, change ] of changes) {
                        const stateNoteId = run(() => createTaskStateNote({ name: "reviewed",
                            title: "Reviewed", markdownSymbol: "", isCompleted, color: "",
                            icon: "bx bx-check" }).noteId);
                        // Set on the 13th, a closing state is about that date alone.
                        const task = createTask({ dueDate: "2026-12-13",
                            taskRecurrence: `${DAILY};COUNT=5`,
                            ...(isChosen ? {} : { taskState: "reviewed" }) });
                        const [ card ] = raise(task);
                        const request = isChosen
                            ? requestOf(card, "reviewed", isCompleted
                                ? planTaskMove(task, "2026-12-15", `${DAILY};COUNT=4`)
                                : { taskState: "reviewed" })
                            : requestOf(card, "doing", { taskState: "doing" });
                        run(() => change(stateNoteId, isCompleted));
                        const before = snapshot(task);
                        const text = JSON.stringify({ isCompleted, isChosen, name });
                        const code = codeOf(() => mark(request));
                        expect(code, text).toBe(name === "colored" ? null : "stale");
                        if (code) {
                            expect(snapshot(task), text).toEqual(before);
                        }
                        run(() => becca.notes[stateNoteId]?.deleteNote());
                    }
                }
            }
        });

    it("refuses an open state once the date notifies again at another time than it was told",
        () => {
            const cases: [ string, (task: string) => void ][] = [
                [ "snoozed anew", (task) => saveAnswer(task, cardOf(task, "10m"), "snoozed",
                    NOW + MINUTE, at("2026-12-14T12:00")) ],
                [ "dismissed", (task) => saveAnswer(task, cardOf(task, "10m"), "dismissed",
                    NOW + MINUTE) ]
            ];
            for (const [ name, change ] of cases) {
                for (const [ to, code ] of [ [ "doing", "stale" ], [ "done", null ] ] as const) {
                    const task = createTask({ [NOTICES]: [ "10m", "0m" ] });
                    raise(task);
                    run(() => snoozeCard(refOf(cardOf(task, "10m")), { duration: "1h" },
                        { source: "user", nowMs: NOW }));
                    const request = requestOf(cardOf(task), to, { taskState: to });
                    expect(request.nextAt, name).toBe(to === "doing"
                        ? utc("2026-12-14T10:20") : undefined);
                    change(task);
                    const before = snapshot(task);
                    expect(codeOf(() => mark(request, NOW + 2 * MINUTE)), name).toBe(code);
                    if (code) {
                        expect(snapshot(task), name).toEqual(before);
                    }
                }
            }

            // A notification time that has not come gets another lead time.
            for (const [ to, code ] of [ [ "doing", "stale" ], [ "done", null ] ] as const) {
                const early = at("2026-12-14T08:51");
                const task = createTask({ [NOTICES]: [ "10m", "0m" ] });
                const [ card ] = raise(task, early);
                const request = requestOf(card, to, { taskState: to }, early);
                expect(request.nextAt).toBe(to === "doing" ? formatUtcDateTime(DUE) : undefined);
                run(() => changeLabel(task, NOTICES, 1, { value: "5m" }));
                expect(codeOf(() => mark(request, early)), to).toBe(code);
            }
        });

    it("counts a move from the day that the prompt gave, and no other choice", () => {
        const [ before, after ] = [ at("2026-12-14T23:59"), at("2026-12-15T00:00") ];
        for (const [ to, code ] of [ [ "done", "stale" ], [ "doing", null ] ] as const) {
            const task = createTask({ taskRecurrence: DAILY });
            const [ card ] = raise(task, before);
            const changes = to === "done" ? planTaskMove(task, "2026-12-15") : { taskState: to };
            const request = requestOf(card, to, changes, before);
            expect(request.day).toBe(to === "done" ? "2026-12-14" : undefined);
            expect(codeOf(() => mark(request, after)), to).toBe(code);
        }
        const task = createTask({ taskRecurrence: DAILY });
        const [ card ] = raise(task, after);
        const request = requestOf(card, "done", planTaskMove(task, "2026-12-16"), after);
        expect(request.day).toBe("2026-12-15");
        expect(codeOf(() => mark(request, after))).toBeNull();
    });

    it("writes the first label of a name by position, and removes every one", () => {
        const task = createTask({ taskState: [ "none", "none" ],
            taskCompletedDate: [ "2026-12-01", "2026-12-02" ] });
        const [ card ] = raise(task);
        const [ older, newer ] = becca.getNoteOrThrow(task).getOwnedLabels("taskState");
        run(() => changeLabel(task, "taskState", 1, { position: older.position - 1 }));
        // Becca keeps the order of loading.
        expect(becca.getNoteOrThrow(task).getOwnedLabels("taskState")).toEqual([ older, newer ]);
        mark(requestOf(card, "doing", { taskCompletedDate: null, taskState: "doing" }));
        expect([ older.value, newer.value ]).toEqual([ "none", "doing" ]);
        expect(readFirst(task, "taskState")).toBe("doing");
        expect(labelsOf(task)).not.toHaveProperty("taskCompletedDate");
    });

    it("moves the reminder of the task by its ID, which has to be a reminder of its own", () => {
        const call = "2026-12-20 08:00 | Call";
        const list = createTask({ reminder: call }, { inheritable: [ "reminder" ] });
        const task = createTask({ taskRecurrence: DAILY, reminder: [ "off", call ] },
            { parentNoteId: list });
        const [ card ] = raise(task);
        const [ off, own ] = becca.getNoteOrThrow(task).getOwnedLabels("reminder");
        const request = requestOf(card, "done", planTaskMove(task, "2026-12-15"));
        const withReminder = (attributeId: string) => ({ ...request, changes: [
            ...request.changes,
            { name: "reminder" as const, value: "2026-12-21 08:00 | Call", attributeId }
        ] });
        const foreign = [ becca.getNoteOrThrow(list).getOwnedLabels("reminder")[0],
            becca.getNoteOrThrow(task).getOwnedLabels("dueDate")[0] ];
        const before = snapshot(task);
        for (const attributeId of [ ...foreign.map((label) => label.attributeId), "unknown",
            "" ]) {
            expect(codeOf(() => mark(withReminder(attributeId)))).toBe("invalid-input");
        }
        expect(codeOf(() => mark({ ...request, day: undefined }))).toBe("invalid-input");
        expect(snapshot(task)).toEqual(before);

        const rows = rowsOf(task);
        const { undo } = mark(withReminder(own.attributeId));
        expect([ off.value, own.value ]).toEqual([ "off", "2026-12-21 08:00 | Call" ]);
        expect(labelsOf(list)).toMatchObject({ reminder: call });
        run(() => undoMark(undo));
        expect(rowsOf(task)).toEqual(rows);
    });

    it("lets a snoozed card of the date come back after an open state alone", () => {
        for (const taskRecurrence of [ undefined, DAILY ]) {
            for (const [ to, isBack ] of [ [ "doing", true ], [ "done", false ] ] as const) {
                const task = createTask({ ...(taskRecurrence ? { taskRecurrence } : {}),
                    [NOTICES]: [ "10m", "0m" ] });
                raise(task);
                run(() => snoozeCard(refOf(cardOf(task, "10m")), { duration: "1h" },
                    { source: "user", nowMs: NOW }));
                const isMove = to === "done" && taskRecurrence;
                mark(requestOf(cardOf(task), to, isMove
                    ? planTaskMove(task, "2026-12-15")
                    : { taskState: to }));
                const text = `${taskRecurrence} ${to}`;
                expect(shown(task), text).toEqual([ "dismissed 2026-12-14T09:00",
                    "snoozed 2026-12-14T09:00" ]);
                raise(task, at("2026-12-14T10:20"));
                expect(shown(task).includes("return 2026-12-14T09:00"), text).toBe(isBack);
            }
        }
    });

    it("carries out a request once", () => {
        const task = createTask({ taskRecurrence: `${DAILY};COUNT=3` });
        const [ card ] = raise(task);
        const request = requestOf(card, "done",
            planTaskMove(task, "2026-12-15", `${DAILY};COUNT=2`));
        mark(request);
        const after = snapshot(task);
        expect(codeOf(() => mark(request, NOW + MINUTE))).toBe("stale");
        expect(snapshot(task)).toEqual(after);
        expect(labelsOf(task)).toMatchObject({ dueDate: "2026-12-15",
            taskRecurrence: `${DAILY};COUNT=2` });
    });

    it("carries out an answer whose task a script then deletes, without a way back", () => {
        const task = createTask();
        const [ card ] = raise(task);
        const request = requestOf(card, "done", { taskState: "done" });
        const { save } = BAttribute.prototype;
        const spy = vi.spyOn(BAttribute.prototype, "save");
        spy.mockImplementation(function (this: BAttribute, opts) {
            const saved = save.call(this, opts);
            if (this.name === "taskState") {
                becca.getNoteOrThrow(task).deleteNote();
            }
            return saved;
        });
        const { undo } = mark(request);
        expect(undo.labels).toEqual([]);
        expect(becca.getNote(task)).toBeNull();
        expect(codeOf(() => undoMark(undo))).toBe("stale");
    });

    it("leaves the task and its cards as they were when any of its writes fails", () => {
        const service = getNotificationService();
        const writes: [ string, number, (count: number) => void ][] = [
            // The states of two cards, three changed labels and a new one.
            [ "a saved label", 6, (count) => failOnCall(BAttribute.prototype, "save", count) ],
            [ "a removed label", 2, (count) =>
                failOnCall(BAttribute.prototype, "markAsDeleted", count) ],
            [ "an entry", 2, (count) => failOnCall(service, "create", count) ],
            [ "the mark of an entry", 2, (count) => failOnCall(service, "setState", count) ]
        ];
        for (const [ name, count, fail ] of writes) {
            const { task, request } = prepareWholeMove();
            const { mark: offered } = promptOf(cardOf(task));
            const before = snapshot(task);
            const failed = countFailures(fail, () => mark(request), (call) => {
                expect(snapshot(task), `${name} ${call}`).toEqual(before);
                expect(promptOf(cardOf(task)).mark, `${name} ${call}`).toEqual(offered);
            });
            expect(failed, name).toBe(count);
            expect(shown(task), name).toEqual([ "dismissed 2026-12-14T09:00",
                "dismissed 2026-12-14T09:00" ]);
            expect(labelsOf(task), name).toMatchObject({ dueDate: "2026-12-15",
                reminder: "2026-12-21 08:00 | Call" });
        }
    });
});

describe("undoMark", () => {
    it("gives back every row as it was, under its ID, and leaves the answer", () => {
        const { task, request } = prepareWholeMove();
        const before = rowsOf(task);
        const { undo } = mark(request);
        expect(undo.restore).toEqual([ "dueDate", "taskRecurrence", "reminder",
            "taskCompletedDate", "taskState" ]
            .map((name) => request.labels.find((label) => label.name === name)));
        expect(undo.added.map((id) => becca.attributes[id].name)).toEqual([ "taskSeries" ]);
        expect(rowsOf(task)).not.toEqual(before);
        run(() => undoMark(undo));
        expect(rowsOf(task)).toEqual(before);
        expect(shown(task)).toEqual([ "dismissed 2026-12-14T09:00",
            "dismissed 2026-12-14T09:00" ]);
        // A second one finds other labels.
        expect(codeOf(() => undoMark(undo))).toBe("stale");
    });

    it("gives the children of a task the state back that it passes down", () => {
        const list = createTask({ taskRecurrence: DAILY, taskState: "doing" },
            { inheritable: [ "taskState" ] });
        const child = createTask({}, { parentNoteId: list });
        const [ card ] = raise(list);
        const before = rowsOf(list);
        const { undo } = mark(requestOf(card, "done", planTaskMove(list, "2026-12-15")));
        expect(becca.getNoteOrThrow(child).getLabelValue("taskState")).toBeNull();
        run(() => undoMark(undo));
        expect(becca.getNoteOrThrow(child).getLabelValue("taskState")).toBe("doing");
        expect(rowsOf(list)).toEqual(before);
    });

    it("takes the state away that masked the one of the parent, and gives back two of a name",
        () => {
            const list = createTask({ taskState: "doing" }, { inheritable: [ "taskState" ] });
            const task = createTask({ taskRecurrence: DAILY,
                taskCompletedDate: [ "2026-12-01", "2026-12-02" ] }, { parentNoteId: list });
            const [ card ] = raise(task);
            const before = rowsOf(task);
            const { undo } = mark(requestOf(card, "done",
                { ...planTaskMove(task, "2026-12-15"), taskState: "none" }));
            expect(readFirst(task, "taskState")).toBe("none");
            run(() => undoMark(undo));
            expect(readFirst(task, "taskState")).toBe("doing");
            expect(rowsOf(task)).toEqual(before);
        });

    it("writes the labels in the order of a state, which comes last", () => {
        const { task, request } = prepareWholeMove();
        const { undo } = mark(request);
        const before = getSql().getValue<number>("SELECT MAX(id) FROM entity_changes");
        run(() => undoMark(undo));
        expect(getSql().getColumn(/*sql*/`SELECT attributes.name FROM entity_changes
            JOIN attributes ON attributeId = entityId
            WHERE entityName = 'attributes' AND entity_changes.id > ? AND noteId = ?
            ORDER BY entity_changes.id`, [ before, task ])).toEqual([ "dueDate",
            "taskRecurrence", "taskSeries", "reminder", "taskCompletedDate", "taskState" ]);
    });

    it("writes nothing to a task that changed since, or that is gone", () => {
        const cases: Record<string, (task: string) => void> = {
            "a new due date": (task) =>
                becca.getNoteOrThrow(task).setLabel("dueDate", "2026-12-24"),
            "a deleted reminder": (task) => becca.getNoteOrThrow(task).removeLabel("reminder"),
            "a new state": (task) => becca.getNoteOrThrow(task).setLabel("taskState", "maybe"),
            "a deleted task": (task) => becca.getNoteOrThrow(task).deleteNote()
        };
        for (const [ name, change ] of Object.entries(cases)) {
            const { task, request } = prepareWholeMove();
            const { undo } = mark(request);
            run(() => change(task));
            const before = rowsOf(task);
            expect(codeOf(() => undoMark(undo)), name).toBe("stale");
            expect(rowsOf(task), name).toEqual(before);
        }
        // A name that every object has is the ID of no note.
        expect(codeOf(() => undoMark({ noteId: "constructor", labels: [], restore: [],
            added: [] }))).toBe("stale");
    });

    it("refuses a label that is not the note's, or that no state writes", () => {
        const { task, request } = prepareWholeMove();
        const { undo } = mark(request);
        const [ foreign ] = readTaskPlanLabels(createTask())
            .filter(({ name }) => name === "dueDate");
        const [ flag ] = undo.labels.filter(({ name }) => name === "due");
        const [ dueDate ] = undo.restore;
        const bodies: Partial<ReminderMarkUndoRequest>[] = [
            { restore: [ foreign ] },
            { restore: [ { ...dueDate, attributeId: "unknown" } ] },
            // It would give another label of the note this name.
            { restore: [ { ...dueDate, attributeId: flag.attributeId } ] },
            { added: [ foreign.attributeId ] }, { added: [ flag.attributeId ] },
            { added: [ "unknown" ] }, { restore: [ flag ] }, { labels: undefined },
            { restore: [ dueDate, foreign ] }, { added: [ ...undo.added, "unknown" ] }
        ];
        const before = rowsOf(task);
        for (const body of bodies) {
            expect(codeOf(() => undoMark({ ...undo, ...body })), JSON.stringify(body))
                .toBe("invalid-input");
        }
        expect(rowsOf(task)).toEqual(before);
    });

    it("leaves the task as the answer left it when any of its writes fails", () => {
        for (const [ method, count ] of [ [ "save", 5 ], [ "markAsDeleted", 1 ] ] as const) {
            const { task, request } = prepareWholeMove();
            const original = rowsOf(task);
            const { undo } = mark(request);
            const before = snapshot(task);
            const failed = countFailures(
                (call) => failOnCall(BAttribute.prototype, method, call),
                () => run(() => undoMark(undo)),
                (call) => expect(snapshot(task), `${method} ${call}`).toEqual(before));
            expect(failed, method).toBe(count);
            expect(rowsOf(task), method).toEqual(original);
        }
    });
});

describe("mark of readCardPrompt", () => {
    it("is there only for the generation that the view shows", () => {
        const task = createTask();
        const [ card ] = raise(task);
        const { mark: offered, ...prompt } = promptOf(card);
        expect(offered).toEqual({ day: "2026-12-14", otherCards: [] });
        expect(readCardPrompt(card.id, { nowMs: NOW })).toEqual(prompt);
        expect(readCardPrompt(card.id, { nowMs: NOW, raisedAtMs: DUE + 1 })).toEqual(prompt);

        // A card back from a snooze has the date of the card before it.
        run(() => snoozeCard(refOf(card), { duration: "10m" }, { source: "user", nowMs: NOW }));
        raise(task, NOW + 11 * MINUTE);
        expect(shown(task)).toEqual([ "return 2026-12-14T09:00" ]);
        expect(promptOf(card, NOW + 11 * MINUTE)).not.toHaveProperty("mark");
        expect(promptOf(cardOf(task), NOW + 11 * MINUTE).mark).toEqual(offered);
    });

    it("has the day of the reminder zone, whatever the zone of the machine", () => {
        const task = createTask();
        const [ card ] = raise(task);
        const days = [ "2026-12-14T23:59", "2026-12-15T00:00", "2026-12-15T23:59" ]
            .map((time) => promptOf(card, at(time)).mark?.day);
        expect(days).toEqual([ "2026-12-14", "2026-12-15", "2026-12-15" ]);
    });

    it("says when the date notifies again: at a later time, or at the end of a snooze", () => {
        /** `nextAt` of the card with a lead time, after a snooze of the first one until a time. */
        const nextAt = (
            labels: Record<string, string | string[]>, lead: string, nowMs: number,
            snooze?: { lead: string; atMs: number; duration: string }
        ) => {
            const task = createTask(labels);
            if (snooze) {
                raise(task, snooze.atMs);
                run(() => snoozeCard(refOf(cardOf(task, snooze.lead)),
                    { duration: snooze.duration }, { source: "user", nowMs: snooze.atMs }));
            }
            raise(task, nowMs);
            const offered = promptOf(cardOf(task, lead), nowMs).mark;
            expect(offered).toBeDefined();
            return offered?.nextAt;
        };
        const early = at("2026-12-14T08:55");
        const three = { [NOTICES]: [ "2h", "10m", "0m" ] };
        const two = { [NOTICES]: [ "10m", "0m" ] };
        expect(nextAt({}, "0m", NOW)).toBeUndefined();
        expect(nextAt(two, "0m", NOW)).toBeUndefined();
        expect(nextAt(two, "10m", early)).toBe(utc("2026-12-14T09:00"));
        expect(nextAt(two, "0m", NOW, { lead: "10m", atMs: early, duration: "1h" }))
            .toBe(utc("2026-12-14T09:55"));
        const snooze = { lead: "120m", atMs: at("2026-12-14T08:00") };
        expect(nextAt(three, "10m", early, { ...snooze, duration: "58m" }))
            .toBe(utc("2026-12-14T08:58"));
        expect(nextAt(three, "10m", early, { ...snooze, duration: "2h" }))
            .toBe(utc("2026-12-14T09:00"));

        // The advance notice of the 16th comes at 09:00 on the 15th, before the snooze ends.
        const daily = { taskRecurrence: DAILY, [NOTICES]: [ "1d", "10m" ] };
        const next = at("2026-12-15T08:55");
        const advance = { lead: "1d", atMs: at("2026-12-14T10:00") };
        expect(nextAt(daily, "10m", next, { ...advance, duration: "25h" })).toBeUndefined();
        expect(nextAt(daily, "10m", next, { ...advance, duration: "23h" })).toBeUndefined();
        expect(nextAt(daily, "10m", next, { ...advance, duration: "22h58m" }))
            .toBe(utc("2026-12-15T08:58"));
        // The notice of a separate deadline at the same time is not the date's.
        expect(nextAt({ due: [ "", "2026-12-14 09:00 anchorId=invoice | Invoice" ],
            [NOTICES]: "10m" }, "10m", early)).toBeUndefined();
        // The card of today, or its snooze, gives way to the date of the pressed card.
        const tomorrow = utc("2026-12-15T09:00");
        const ahead = { ...daily, [NOTICES]: [ "1d", "1h", "0m" ] };
        expect(nextAt({ ...daily, [NOTICES]: [ "1d", "0m" ] }, "1d", NOW)).toBe(tomorrow);
        expect(nextAt({ ...daily, [NOTICES]: [ "1d", "0m" ] }, "1d", NOW,
            { lead: "0m", atMs: DUE, duration: "4h" })).toBe(tomorrow);
        expect(nextAt(ahead, "1d", NOW)).toBe(utc("2026-12-15T08:00"));
        expect(nextAt(ahead, "1d", NOW, { lead: "60m", atMs: DUE, duration: "25h" }))
            .toBe(utc("2026-12-15T08:00"));
        // The dates between today and the one of the card come first at the other time.
        expect(nextAt({ ...daily, [NOTICES]: [ "2d", "0m" ] }, "2d", NOW))
            .toBe(utc("2026-12-16T09:00"));
        // The advance notice of the 16th took the place of the snooze, which would end at 18:00.
        expect(nextAt({ ...daily, [NOTICES]: [ "1d", "3h" ] }, "180m", at("2026-12-15T10:00"),
            { lead: "1d", atMs: at("2026-12-14T18:00"), duration: "1d" })).toBeUndefined();
        // The clock was ahead when the date was answered at its later time.
        const answered = createTask(two);
        raise(answered, NOW);
        run(() => dismissCard(refOf(cardOf(answered)), {}, { source: "user", nowMs: NOW }));
        expect(promptOf(cardOf(answered, "10m"), early).mark).toMatchObject({ otherCards: [] });
        expect(promptOf(cardOf(answered, "10m"), early).mark?.nextAt).toBeUndefined();
        // A device whose clock is ahead raised both cards, and one state dismisses both.
        const waiting = createTask(two);
        raise(waiting, NOW);
        for (const lead of [ "10m", "0m" ]) {
            const offered = promptOf(cardOf(waiting, lead), early).mark;
            expect(offered?.otherCards, lead).toHaveLength(1);
            expect(offered?.nextAt, lead).toBeUndefined();
        }
        // Of a later date, nothing is said, also when its card was snoozed.
        expect(nextAt({ ...daily, [NOTICES]: [ "0m", "10m" ] }, "0m", NOW))
            .toBeUndefined();
        expect(nextAt({ ...daily, [NOTICES]: [ "1d", "0m" ] }, "0m", NOW,
            { lead: "1d", atMs: DUE, duration: "1h" })).toBeUndefined();
    });

    it("promises nothing while no reminder is raised", () => {
        const early = at("2026-12-14T08:55");
        const task = createTask({ [NOTICES]: [ "10m", "0m" ] });
        const [ card ] = raise(task, early);
        const request = requestOf(card, "doing", { taskState: "doing" }, early);
        expect(request.nextAt).toBe(utc("2026-12-14T09:00"));
        for (const [ name, value, offered ] of [
            [ "notificationDisabledCategories", "[\"reminder\"]",
                { day: "2026-12-14", otherCards: [] } ],
            // The zone is part of the ID of a card, so without one the card has no reminder.
            [ "reminderTimeZone", "", undefined ]
        ] as const) {
            const previous = optionService.getOption(name);
            run(() => optionService.setOption(name, value));
            expect(promptOf(card, early).mark, name).toEqual(offered);
            expect(codeOf(() => mark(request, early)), name).toBe("stale");
            run(() => optionService.setOption(name, previous));
        }
        expect(codeOf(() => mark(request, early))).toBeNull();
    });

    it("says so as it will be once a closed task is open again", () => {
        // Closed on the 13th by something that does not move the task, after the snooze.
        const task = createTask({ dueDate: "2026-12-13", taskRecurrence: DAILY,
            [NOTICES]: [ "1d", "2h" ] });
        const dayBefore = at("2026-12-13T09:30");
        raise(task, dayBefore);
        run(() => snoozeCard(refOf(cardOf(task, "1d")), { duration: "22h40m" },
            { source: "user", nowMs: dayBefore }));
        vi.setSystemTime(at("2026-12-13T10:00"));
        run(() => becca.getNoteOrThrow(task).setLabel("taskState", "done"));
        const morning = at("2026-12-14T07:30");
        raise(task, morning);
        const card = cardOf(task, "120m");
        const request = requestOf(card, "doing", { taskState: "doing" }, morning);
        expect(request.nextAt).toBe(utc("2026-12-14T08:10"));
        mark(request, morning);
        raise(task, at("2026-12-14T08:10"));
        expect(shown(task)).toEqual([ "dismissed 2026-12-14T09:00", "return 2026-12-14T09:00" ]);
    });

    it("promises no snooze of a date that passed while the task was closed", () => {
        const task = createTask({ dueDate: "2026-12-07", taskRecurrence: "RRULE:FREQ=WEEKLY",
            [NOTICES]: [ "1d", "0m" ] });
        const dayBefore = at("2026-12-13T09:30");
        raise(task, dayBefore);
        run(() => snoozeCard(refOf(cardOf(task, "1d")), { duration: "27h" },
            { source: "user", nowMs: dayBefore }));
        vi.setSystemTime(at("2026-12-13T10:00"));
        run(() => becca.getNoteOrThrow(task).setLabel("taskState", "done"));
        raise(task);
        const request = requestOf(cardOf(task), "doing", { taskState: "doing" });
        expect(request.nextAt).toBeNull();
        mark(request);
        raise(task, at("2026-12-14T12:30"));
        expect(shown(task)).toEqual([ "dismissed 2026-12-14T09:00", "snoozed 2026-12-14T09:00" ]);
    });
});

/** A local time of the reminder zone as an instant. */
function at(localTime: string) {
    return new ReminderZone(ZONE).toInstant(parseLocalDateTime(localTime) ?? NaN);
}

function utc(localTime: string) {
    return formatUtcDateTime(at(localTime));
}

/** Runs a request as a route does: in a context and a transaction. */
function run<T>(request: () => T): T {
    return getContext().init(() => getSql().transactional(request));
}

/** A task due at 09:00 on 14 December. Several values of a name are several labels. */
function createTask(
    labels: Record<string, string | string[]> = {},
    { parentNoteId = "root", inheritable = [] }:
        { parentNoteId?: string; inheritable?: string[] } = {}
) {
    vi.setSystemTime(WRITTEN);
    const noteId = run(() => {
        const { note } = notes.createNewNote({
            parentNoteId, title: "Pay invoice", content: "", type: "text"
        });
        for (const [ name, values ] of Object.entries({ ...TASK, ...labels })) {
            for (const value of [ values ].flat()) {
                note.addLabel(name, value, inheritable.includes(name));
            }
        }
        return note.noteId;
    });
    vi.setSystemTime(NOW);
    return noteId;
}

/**
 * A daily task whose two cards of the date wait, with the request of its completion, which changes
 * three labels, adds one and removes two.
 */
function prepareWholeMove() {
    const task = createTask({ taskRecurrence: `${DAILY};COUNT=3`, taskState: "doing",
        taskCompletedDate: "2026-12-01", reminder: "2026-12-20 08:00 | Call",
        [NOTICES]: [ "10m", "0m" ] });
    raise(task);
    const { taskCompletedDate, taskState, ...moved } =
        planTaskMove(task, "2026-12-15", `${DAILY};COUNT=2`);
    const request = requestOf(cardOf(task), "done",
        { ...moved, reminder: "2026-12-21 08:00 | Call", taskCompletedDate, taskState });
    return { task, request };
}

/** Writes changes as the list does, on a note without two labels of one name. */
function write(task: string, changes: TaskChanges) {
    run(() => {
        const note = becca.getNoteOrThrow(task);
        for (const [ name, value ] of Object.entries(changes)) {
            if (value === null) {
                note.removeLabel(name);
            } else {
                note.setLabel(name, value);
            }
        }
    });
}

/** Changes the label number `index` of a name that a note owns. */
function changeLabel(
    task: string, name: string, index: number,
    change: Partial<Pick<BAttribute, "value" | "position" | "isInheritable">>
) {
    const label = becca.getNoteOrThrow(task).getOwnedLabels(name)[index];
    Object.assign(label, change);
    label.save();
}

/** Raises the current occurrence of each reminder of a task. Returns every generation. */
function raise(task: string, nowMs = NOW) {
    return raiseReminderCards(becca.getNoteOrThrow(task), { zone: ZONE, nowMs });
}

function cardsOf(task: string) {
    return getReminderGenerations(becca.getNoteOrThrow(task));
}

/** The generation of the task's own due date with a lead time, such as `1d` or `120m`. */
function cardOf(task: string, lead = "0m"): BNotification {
    const definitions = readReminderDefinitions(becca.getNoteOrThrow(task), ZONE);
    const definition = definitions.find(({ reminderClass, shorthandAttributeId, schedule }) =>
        reminderClass === "due" && shorthandAttributeId === null
        && formatReminderDuration(schedule.leadTime) === lead);
    const card = cardsOf(task).filter(({ id }) => id === definition?.notificationId).at(-1);
    if (!card) {
        throw new Error(`The task has no card with a lead time of ${lead}.`);
    }
    return card;
}

/** The form and the occurrence of each generation of a task, in the order of the text. */
function shown(task: string) {
    return cardsOf(task).map(({ tag }) => {
        const parsed = parseReminderTag(tag ?? "");
        return `${parsed?.form} ${parsed?.occurrence}`;
    }).sort();
}

function waiting(card: BNotification) {
    const { id, raisedAt, tag } = card;
    return { id, raisedAt, occurrence: parseReminderTag(tag ?? "")?.occurrence };
}

function keyOf(card: BNotification) {
    return parseReminderTag(card.tag ?? "")?.key ?? "";
}

function refOf({ id, raisedAt }: ReminderCardRef) {
    return toCardRef(id, raisedAt);
}

/** The answer of another device to the card of 14 December, as sync stores it. */
function saveAnswer(
    task: string, card: BNotification, kind: "dismissed" | "snoozed", atMs: number,
    untilMs: number | null = null
) {
    run(() => writeState(task, { key: keyOf(card), occurrence: "2026-12-14T09:00", kind,
        answeredMs: DUE, untilMs, atMs }));
}

/** What the prompt of a card gives for the generation. */
function promptOf(card: ReminderCardRef, nowMs = NOW) {
    return run(() => readCardPrompt(card.id, { nowMs, raisedAtMs: refOf(card).raisedAtMs }));
}

/** The request of a choice, made from what the prompt and the labels of the task say now. */
function requestOf(card: BNotification, to: string, changes: TaskChanges, nowMs = NOW) {
    const { mark: offered } = promptOf(card, nowMs);
    if (!offered) {
        throw new Error("The card takes no state.");
    }
    return buildMarkRequest(card, card.noteId ?? "", { to, changes, mark: offered });
}

function mark(request: ReminderMarkRequest, nowMs = NOW) {
    vi.setSystemTime(nowMs);
    return run(() => markCard(request, { nowMs }));
}

/** The value of the first label of a name that reaches a task, or an empty text. */
function readFirst(task: string, name: string) {
    return readTaskPlanLabels(task).find((label) => label.name === name)?.value ?? "";
}

/** The labels that a task owns, without those of the reminder service. */
function labelsOf(task: string) {
    return Object.fromEntries(becca.getNoteOrThrow(task).getOwnedAttributes("label")
        .filter(({ name }) => !name.startsWith("reminder:"))
        .map(({ name, value }) => [ name, value ]));
}

/** The stored labels of a task but those of the reminder service, without their dates. */
function rowsOf(task: string) {
    return getSql().getRows(/*sql*/`
        SELECT attributeId, name, value, position, isInheritable FROM attributes
        WHERE noteId = ? AND isDeleted = 0 AND name NOT LIKE 'reminder:%'
        ORDER BY attributeId`, [ task ]);
}

/** A task and its cards as the database stores them and as Becca holds them. */
function snapshot(task: string) {
    return {
        change: getSql().getValue("SELECT MAX(id) FROM entity_changes"),
        attributes: getSql().getRows(
            "SELECT * FROM attributes WHERE noteId = ? ORDER BY attributeId", [ task ]),
        notifications: getSql().getRows(
            "SELECT * FROM notifications WHERE noteId = ? ORDER BY notificationId", [ task ]),
        marks: getSql().getValue("SELECT COUNT(*) FROM notification_marks"),
        heldLabels: becca.getNoteOrThrow(task).getOwnedAttributes()
            .map((attribute) => attribute.getPojo())
            .sort((a, b) => a.attributeId.localeCompare(b.attributeId)),
        heldCards: cardsOf(task).map((card) => card.getPojo())
    };
}

/**
 * Runs a request with its first write of a kind failing, then with the second one, and so on until
 * it goes through, and calls `check` after each failure. Returns the number of failures.
 */
function countFailures(
    fail: (count: number) => void, request: () => unknown, check: (count: number) => void
) {
    for (let count = 1; ; count++) {
        // The entries that a rollback took back stay drawn from the budget.
        getNotificationService().stop();
        fail(count);
        let hasFailed = false;
        try {
            request();
        } catch (e) {
            hasFailed = e instanceof Error && e.message === "injected";
            expect(hasFailed, String(e)).toBe(true);
        } finally {
            vi.restoreAllMocks();
        }
        if (!hasFailed) {
            return count - 1;
        }
        check(count);
    }
}

/** The code of a refusal, or `null` when the request is carried out. */
function codeOf(request: () => unknown) {
    try {
        run(request);
        return null;
    } catch (e) {
        if (e instanceof ReminderAnswerError) {
            return e.code;
        }
        throw e;
    }
}
