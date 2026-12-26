import { REMINDER_PRODUCER_NAME } from "@triliumnext/commons";
import type {
    ReminderMarkRequest, ReminderMarkUndoRequest, TaskPlanLabel
} from "@triliumnext/commons/src/lib/reminders/api.js";
import { TASK_LABEL_FIXTURES } from "@triliumnext/commons/src/lib/reminders/event_date_fixtures.js";
import { beforeEach, describe, expect, it } from "vitest";

import BAttribute from "../../becca/entities/battribute.js";
import BBranch from "../../becca/entities/bbranch.js";
import { makeNote, resetTree } from "../../test/reminder_fixtures.js";
import { walkReminderNote } from "./definitions.js";
import {
    isSamePlanLabels, readMarkRequest, readMarkUndoRequest, toPlanLabels
} from "./mark_request.js";

const DOING = { id: "_taskStateDoing", name: "doing", isCompleted: false };
const DONE = { id: "_taskStateDone", name: "done", isCompleted: true };
const CANCELLED = { id: null, name: "cancelled", isCompleted: false };
const CARD = {
    id: `${REMINDER_PRODUCER_NAME}:aBcDeFgHiJkL01234567`, raisedAt: "2026-12-14 07:00:00.000Z"
};
const DUE_DATE: TaskPlanLabel = {
    attributeId: "date", name: "dueDate", value: "2026-12-14", position: 10,
    isInheritable: false, isOwned: true
};
const FLAG: TaskPlanLabel = {
    attributeId: "flag", name: "due", value: "", position: 0, isInheritable: true, isOwned: false
};
const MOVE: ReminderMarkRequest = {
    ...CARD, from: DOING, to: DONE, otherCards: [ { ...CARD, raisedAt: "other" } ],
    labels: [ DUE_DATE, FLAG ], day: "2026-12-14",
    changes: [
        { name: "dueDate", value: "2026-12-15" },
        { name: "reminder", value: "2026-12-15 08:00", attributeId: "reminder" },
        { name: "taskState", value: null }
    ]
};
const UNDO: ReminderMarkUndoRequest = {
    noteId: "task", labels: [ DUE_DATE, FLAG ], restore: [ DUE_DATE ], added: [ "series" ]
};
/** Values that are neither an object nor a list of them. */
const NO_OBJECTS = [ undefined, null, 5, "x", [ 5 ] ];

describe("readMarkRequest", () => {
    it("reads a request, with the fields of an answer that it knows alone", () => {
        expect(readMarkRequest({ ...MOVE, more: 1 })).toEqual(MOVE);
        const { day, ...rest } = MOVE;
        expect(day).toBe("2026-12-14");
        const open = { ...rest, to: DOING, changes: [] };
        for (const nextAt of [ null, "2026-12-14 09:00:00.000Z" ]) {
            expect(readMarkRequest({ ...open, nextAt })).toEqual({ ...open, nextAt });
        }
        const closing = { ...rest, to: CANCELLED, changes: [], otherCards: [], labels: [] };
        expect(readMarkRequest(closing)).toEqual(closing);
    });

    it("refuses a field that is missing or of another form", () => {
        const fields: Partial<Record<keyof ReminderMarkRequest, unknown[]>> = {
            id: [ undefined, 5, "aBcDeFgHiJkL01234567", `${REMINDER_PRODUCER_NAME}:short` ],
            raisedAt: [ undefined, 5, "2026-12-14T07:00:00.000Z" ],
            from: [ ...NO_OBJECTS, { ...DOING, id: undefined }, { ...DOING, name: 5 },
                { ...DOING, isCompleted: "false" } ],
            to: [ ...NO_OBJECTS, { ...DONE, isCompleted: undefined } ],
            otherCards: [ ...NO_OBJECTS, {}, [ { id: CARD.id } ], [ { ...CARD, id: 5 } ] ],
            labels: [ ...NO_OBJECTS, {}, [ DUE_DATE, null ], [ { ...DUE_DATE, attributeId: 5 } ],
                [ { ...DUE_DATE, name: "color" } ], [ { ...DUE_DATE, value: null } ],
                [ { ...DUE_DATE, position: "10" } ], [ { ...DUE_DATE, isInheritable: 0 } ],
                [ { ...DUE_DATE, isOwned: undefined } ] ],
            changes: [ ...NO_OBJECTS, {}, [ { name: "dueDate" } ],
                [ { name: "dueDate", value: 5 } ] ],
            day: [ 5, null ],
            nextAt: [ null, "2026-12-14 09:00:00.000Z" ]
        };
        for (const [ field, values ] of Object.entries(fields)) {
            for (const value of values) {
                expect(readMarkRequest({ ...MOVE, [field]: value }),
                    `${field}: ${JSON.stringify(value)}`).toBeNull();
            }
        }
        for (const body of NO_OBJECTS) {
            expect(readMarkRequest(body), JSON.stringify(body)).toBeNull();
        }
        expect(readMarkRequest({ ...MOVE, day: undefined, changes: [], to: DOING, nextAt: 5 }))
            .toBeNull();
    });

    it("takes each label that a state writes once, by its ID only for a reminder", () => {
        const read = (changes: unknown[]) =>
            readMarkRequest({ ...MOVE, day: undefined, changes })?.changes;
        for (const name of [ "taskRecurrence", "taskSeries", "reminder", "taskCompletedDate",
            "taskState" ]) {
            expect(read([ { name, value: "x" } ]), name).toEqual([ { name, value: "x" } ]);
            expect(read([ { name, value: "x" }, { name, value: null } ]), name).toBeUndefined();
        }
        for (const name of [ "due", "dueTime", "reminder:state", "color", undefined ]) {
            expect(read([ { name, value: "x" } ]), name).toBeUndefined();
        }
        const attributeId = "label";
        expect(read([ { name: "reminder", value: "x", attributeId } ])).toHaveLength(1);
        expect(read([ { name: "reminder", value: "x", attributeId: 5 } ])).toBeUndefined();
        // Without a value, the ID would name one label of all that go.
        expect(read([ { name: "reminder", value: null, attributeId } ])).toBeUndefined();
        expect(read([ { name: "taskState", value: "x", attributeId } ])).toBeUndefined();
    });

    it("takes the day with a new due date alone, and the next time with an open state alone",
        () => {
            const read = (fields: object) => readMarkRequest({ ...MOVE, ...fields }) !== null;
            const moves = [ { name: "dueDate", value: "2026-12-15" } ];
            expect(read({ changes: moves })).toBe(true);
            expect(read({ changes: [ { name: "dueDate", value: null } ] })).toBe(true);
            expect(read({ changes: moves, day: undefined })).toBe(false);
            expect(read({ changes: [] })).toBe(false);
            for (const [ to, isOpen ] of [ [ DOING, true ], [ DONE, false ],
                [ CANCELLED, false ] ] as const) {
                const rest = { to, changes: [], day: undefined };
                expect(read({ ...rest, nextAt: null }), to.name).toBe(isOpen);
                expect(read(rest), to.name).toBe(!isOpen);
            }
        });
});

describe("readMarkUndoRequest", () => {
    it("reads a request, and refuses a field that is missing or of another form", () => {
        expect(readMarkUndoRequest({ ...UNDO, more: 1 })).toEqual(UNDO);
        expect(readMarkUndoRequest({ ...UNDO, restore: [], added: [] }))
            .toEqual({ ...UNDO, restore: [], added: [] });
        const fields: Record<keyof ReminderMarkUndoRequest, unknown[]> = {
            noteId: [ undefined, 5 ],
            labels: [ ...NO_OBJECTS, [ { ...DUE_DATE, name: "color" } ] ],
            // Of the labels of a plan, a state writes neither the flag nor the time.
            restore: [ ...NO_OBJECTS, [ FLAG ], [ { ...DUE_DATE, name: "dueTime" } ] ],
            added: [ undefined, "series", [ 5 ] ]
        };
        for (const [ field, values ] of Object.entries(fields)) {
            for (const value of values) {
                expect(readMarkUndoRequest({ ...UNDO, [field]: value }),
                    `${field}: ${JSON.stringify(value)}`).toBeNull();
            }
        }
        for (const body of NO_OBJECTS) {
            expect(readMarkUndoRequest(body), JSON.stringify(body)).toBeNull();
        }
    });
});

describe("toPlanLabels", () => {
    beforeEach(resetTree);

    it.each(TASK_LABEL_FIXTURES.flatMap((fixture) => [
        { fixture, isReversed: false }, { fixture, isReversed: true }
    ]))("gives the labels that the client reads: $fixture.name, reversed: $isReversed",
        ({ fixture, isReversed }) => {
            const order = <T>(items: T[]) => isReversed ? [ ...items ].reverse() : items;
            for (const { noteId } of order(fixture.notes)) {
                makeNote(noteId);
            }
            for (const { noteId, parents, attributes } of order(fixture.notes)) {
                for (const { noteId: parentNoteId, branchId } of order(parents)) {
                    new BBranch({ branchId, noteId, parentNoteId, notePosition: 0, prefix: null,
                        isExpanded: false });
                }
                for (const attribute of order(attributes)) {
                    new BAttribute({ ...attribute, noteId });
                }
            }
            const list = walkReminderNote("task");
            expect(typeof list === "string" ? list : toPlanLabels("task", list))
                .toEqual(fixture.labels);
        });
});

describe("isSamePlanLabels", () => {
    it("compares every field of each label, in their order", () => {
        const labels = [ DUE_DATE, FLAG ];
        expect(isSamePlanLabels(labels, labels.map((label) => ({ ...label })))).toBe(true);
        expect(isSamePlanLabels([], [])).toBe(true);
        for (const other of [ [], [ DUE_DATE ], [ FLAG, DUE_DATE ], [ ...labels, FLAG ] ]) {
            expect(isSamePlanLabels(labels, other)).toBe(false);
            expect(isSamePlanLabels(other, labels)).toBe(false);
        }
        const changes: Partial<TaskPlanLabel>[] = [ { attributeId: "other" },
            { name: "taskState" }, { value: "2026-12-15" }, { position: 11 },
            { isInheritable: true }, { isOwned: false } ];
        expect(changes.flatMap((change) => Object.keys(change)).sort())
            .toEqual(Object.keys(DUE_DATE).sort());
        for (const change of changes) {
            expect(isSamePlanLabels(labels, [ { ...DUE_DATE, ...change }, FLAG ]),
                JSON.stringify(change)).toBe(false);
        }
    });
});
