import { REMINDER_HANDLERS } from "@triliumnext/commons";
import { REMINDER_CLASSES } from "@triliumnext/commons/src/lib/reminders/classes.js";
import { beforeEach, describe, expect, it } from "vitest";

import becca from "../../becca/becca.js";
import { makeLabel, makeNote, makeRelation, resetTree } from "../../test/reminder_fixtures.js";
import { type NotifyCallback, REMINDER_CLASS_BEHAVIOR } from "./class_behavior.js";
import { createLabelWalkPass, walkNoteAttributes } from "./label_walk.js";

const T0 = Date.UTC(2026, 11, 1);
const T1 = Date.UTC(2026, 11, 2);
const T2 = Date.UTC(2026, 11, 3);

beforeEach(() => {
    resetTree();
    makeNote("_hidden");
    makeNote("_taskStates", { parents: [ "_hidden" ] });
    // As in the hidden subtree, which closes the anchor and leaves the default state open.
    makeState("_taskStateNone", { stateId: "none" });
    makeState("_taskStateDoing", { stateId: "doing", markdownSymbol: "/" });
    makeState("_taskStateDone", { stateId: "done", isCompleted: "true" });
    makeState("_taskStateCancelled", { stateId: "cancelled", markdownSymbol: "-" });
});

describe("the table of the behavior", () => {
    it("has a row for each class, whose texts exist for the edges that the class has", () => {
        expect(Object.keys(REMINDER_CLASS_BEHAVIOR))
            .toEqual(REMINDER_CLASSES.map(({ name }) => name));
        for (const { name, noticeLabels } of REMINDER_CLASSES) {
            const { texts } = REMINDER_CLASS_BEHAVIOR[name];
            expect(texts.atStart, name).toBeTruthy();
            expect(!!texts.withEnd, name).toBe(noticeLabels.end.length > 0);
        }
    });

    it("gives the cards of each class a handler of their own, which every reader knows", () => {
        const handlers = Object.values(REMINDER_CLASS_BEHAVIOR).map(({ handler }) => handler);
        expect(handlers.sort()).toEqual([ ...REMINDER_HANDLERS ].sort());
        expect(new Set(handlers).size).toBe(REMINDER_CLASSES.length);
    });
});

describe("the callback of a closed task", () => {
    it("holds back a task that is done, cancelled or in a completed state of the user", () => {
        makeState("paid", { stateId: "paid", isCompleted: "true", markdownSymbol: "p" });
        makeState("waiting", { stateId: "waiting", isCompleted: "false", markdownSymbol: "w" });
        makeState("shelved", { stateId: "shelved", isCompleted: "true", archived: "" });
        makeState("noIcon", { stateId: "noIcon", isCompleted: "true", iconClass: "" });
        makeState("spaced", { stateId: "not a name", isCompleted: "true" });
        makeState("noTitle", { stateId: "noTitle", isCompleted: "true" });
        becca.getNoteOrThrow("noTitle").title = "";

        const rows: [ string | null, boolean ][] = [
            [ null, false ], [ "", false ], [ "none", false ], [ "doing", false ],
            [ "waiting", false ], [ "unknown", false ], [ "Done", false ], [ " done", false ],
            [ "shelved", false ], [ "noIcon", false ], [ "not a name", false ],
            [ "done", true ], [ "cancelled", true ], [ "paid", true ], [ "noTitle", true ]
        ];
        for (const [ index, [ state, isClosed ] ] of rows.entries()) {
            const noteId = `task${index}`;
            makeNote(noteId);
            if (state !== null) {
                makeLabel(noteId, "taskState", state, T1);
            }
            for (const { name } of REMINDER_CLASSES) {
                expect(pausedSince(name, noteId), `${name} ${state}`).toBe(isClosed ? T1 : null);
            }
        }
    });

    it("counts done and cancelled without any definition, whatever the definitions say", () => {
        makeNote("done");
        makeLabel("done", "taskState", "done", T1);
        makeNote("cancelled");
        makeLabel("cancelled", "taskState", "cancelled", T1);
        const [ [ cancelledLabel ] ] = [ "isCompleted" ].map((name) =>
            becca.getNoteOrThrow("_taskStateDone").getOwnedLabels(name));
        cancelledLabel.value = "false";
        expect(pausedSince("due", "done")).toBe(T1);

        resetTree();
        for (const state of [ "done", "cancelled", "doing" ]) {
            makeNote(state);
            makeLabel(state, "taskState", state, T1);
        }
        expect([ "done", "cancelled", "doing" ].map((state) => pausedSince("due", state)))
            .toEqual([ T1, T1, null ]);
    });

    it("counts no definition whose labels cannot be read", () => {
        // A ring of templates past the limit of a group.
        const ring = Array.from({ length: 51 }, (_, index) => `ring${index}`);
        for (const noteId of ring) {
            makeNote(noteId);
        }
        for (const [ index, noteId ] of ring.entries()) {
            makeRelation(noteId, "template", ring[(index + 1) % ring.length], T0);
        }
        makeState("paid", { stateId: "paid", isCompleted: "true", markdownSymbol: "p" });
        makeNote("task");
        makeLabel("task", "taskState", "paid", T1);
        expect(pausedSince("due", "task")).toBe(T1);

        makeRelation("paid", "template", "ring0", T0);
        expect(pausedSince("due", "task")).toBeNull();
    });

    it("gives the date since which the state reaches the task, own or from another note", () => {
        makeNote("own");
        makeLabel("own", "taskState", "done", T1);
        makeNote("project", { dateMs: T0 });
        makeLabel("project", "taskState", "cancelled", T1, { isInheritable: true });
        makeNote("movedIn", { parents: [ "project" ], dateMs: T2 });
        makeNote("template");
        makeLabel("template", "taskState", "done", T0);
        makeNote("taker");
        makeRelation("taker", "template", "template", T2);
        // The first state counts: an own one before the one of a parent.
        makeNote("open", { parents: [ "project" ], dateMs: T0 });
        makeLabel("open", "taskState", "doing", T0);

        expect([ "own", "movedIn", "taker", "open" ].map((noteId) => pausedSince("due", noteId)))
            .toEqual([ T1, T2, T2, null ]);
    });

    it("covers the next occurrence of a due date, and every one of a reminder", () => {
        expect([ callbackOf("reminder").pauses, callbackOf("due").pauses ])
            .toEqual([ "all", "next" ]);
    });

    it("asks for the labels that it declares, and reads nothing else of the note", () => {
        for (const { name } of REMINDER_CLASSES) {
            const callback = callbackOf(name);
            const asked: string[] = [];
            callback.getPausedSince({
                noteId: "task", shared: new Set(),
                readLabel: (label) => {
                    asked.push(label);
                    return null;
                }
            });
            expect([ ...new Set(asked) ].sort(), name).toEqual([ ...callback.labels ].sort());
        }
    });

    it("reads the definitions through their declared labels, in the order of the tree", () => {
        // Of two definitions of one name, the first by position and then by branch ID counts.
        makeState("second", { stateId: "review", isCompleted: "true", markdownSymbol: "r" }, 20);
        makeState("first", { stateId: "review", isCompleted: "false", markdownSymbol: "v" }, 10);
        const { shared } = callbackOf("due");
        expect(shared.parentNoteId).toBe("_taskStates");
        expect(shared.read(createLabelWalkPass()).has("review")).toBe(false);
        becca.getBranchOrThrow("_taskStates_first").notePosition = 30;
        expect(shared.read(createLabelWalkPass()).has("review")).toBe(true);
        becca.getBranchOrThrow("_taskStates_first").notePosition = 20;
        expect(shared.read(createLabelWalkPass()).has("review")).toBe(false);

        // Each declared label changes the answer, and no other label of the definition does.
        const isClosed = () => shared.read(createLabelWalkPass()).has("review");
        const labels = Object.fromEntries(becca.getNoteOrThrow("first")
            .getOwnedAttributes("label")
            .map((label) => [ label.name, label ]));
        labels.isCompleted.value = "true";
        expect(isClosed()).toBe(true);
        for (const [ name, value ] of [ [ "color", "red" ], [ "isHidden", "true" ],
            [ "template", "" ] ]) {
            makeLabel("first", name, value, T0);
            expect(isClosed(), name).toBe(true);
        }
        labels.stateId.value = "other";
        expect(isClosed()).toBe(true);
        becca.getNoteOrThrow("second").getOwnedLabels("isCompleted")[0].value = "";
        expect(isClosed()).toBe(false);
    });
});

function callbackOf(name: keyof typeof REMINDER_CLASS_BEHAVIOR): NotifyCallback {
    const { callback } = REMINDER_CLASS_BEHAVIOR[name];
    if (!callback) {
        throw new Error(`The class ${name} has no callback.`);
    }
    return callback;
}

/** Since when the callback of a class holds a note back, as the reader of its labels asks it. */
function pausedSince(name: keyof typeof REMINDER_CLASS_BEHAVIOR, noteId: string) {
    const pass = createLabelWalkPass();
    const list = walkNoteAttributes(noteId, pass) ?? [];
    const callback = callbackOf(name);
    return callback.getPausedSince({
        noteId,
        readLabel: (label) => {
            const row = list.find(({ attribute }) => attribute.type === "label"
                && attribute.name === label);
            return row ? { value: row.attribute.value, sinceMs: row.sinceMs } : null;
        },
        shared: callback.shared.read(pass)
    });
}

/** A definition of a task state with an icon, below the container of the states. */
function makeState(noteId: string, labels: Record<string, string>, notePosition = 0) {
    makeNote(noteId, { parents: [ "_taskStates" ] });
    becca.getBranchOrThrow(`_taskStates_${noteId}`).notePosition = notePosition;
    for (const [ name, value ] of Object.entries({ iconClass: "bx bx-check", ...labels })) {
        makeLabel(noteId, name, value, T0);
    }
}
