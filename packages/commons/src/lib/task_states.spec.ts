import { describe, expect, it } from "vitest";

import {
    CANCELLED_STATE_NAME, DEFAULT_TASK_STATES, describeTaskState, DONE_STATE_ID, DONE_STATE_NAME,
    DONE_TASK_STATE, getActiveTaskStates, getClosedTaskStates, getNextTaskState, isAnchorState,
    isClosingState, isCompletedTaskState, NONE_STATE_ID, NONE_STATE_NAME, NONE_TASK_STATE,
    readTaskStates, type TaskStateDef, type TaskStateSource, type TaskStateValidationReason,
    validateTaskStates
} from "./task_states.js";

function customState(overrides: Partial<TaskStateDef>): TaskStateDef {
    return {
        id: "_id",
        name: "doing",
        title: "Doing",
        markdownSymbol: "/",
        isCompleted: false,
        color: "",
        icon: "bx bx-loader",
        ...overrides
    };
}

describe("validateTaskStates", () => {
    it("keeps anchors and valid custom states", () => {
        const states = [NONE_TASK_STATE, customState({ id: "a", name: "doing" }), DONE_TASK_STATE];
        const { valid, errors } = validateTaskStates(states);

        expect(errors).toHaveLength(0);
        expect(valid).toEqual(states);
    });

    it("drops invalid custom states with the matching reason", () => {
        const scenarios: Array<[Partial<TaskStateDef>, TaskStateValidationReason]> = [
            [{ name: "" }, "undefined-name"],
            [{ name: "in progress" }, "invalid-name"],
            [{ name: "<b>" }, "invalid-name"],
            [{ name: "done" }, "duplicate-name"],
            [{ name: "none" }, "duplicate-name"],
            [{ icon: "" }, "missing-icon"],
            [{ markdownSymbol: "//" }, "invalid-symbol"],
            [{ markdownSymbol: " " }, "invalid-symbol"],
            [{ markdownSymbol: "[" }, "invalid-symbol"],
            [{ markdownSymbol: "X" }, "invalid-symbol"]
        ];

        for (const [overrides, reason] of scenarios) {
            const { valid, errors } = validateTaskStates([customState(overrides)]);
            expect(valid).toHaveLength(0);
            expect(errors).toHaveLength(1);
            expect(errors[0].reason).toBe(reason);
        }
    });

    it("detects duplicates across custom states, keeping the first", () => {
        const first = customState({ id: "a", name: "doing", markdownSymbol: "/" });
        const dupName = customState({ id: "b", name: "doing", markdownSymbol: "?" });
        const dupSymbol = customState({ id: "c", name: "other", markdownSymbol: "/" });

        const { valid, errors } = validateTaskStates([first, dupName, dupSymbol]);

        expect(valid).toEqual([first]);
        expect(errors.map((e) => e.reason)).toEqual(["duplicate-name", "duplicate-symbol"]);
    });

    it("reports the dropped state's id and title", () => {
        const { errors } = validateTaskStates([customState({ id: "abc", title: "My State", name: "" })]);
        expect(errors[0]).toEqual({ id: "abc", title: "My State", reason: "undefined-name" });
    });

    it("allows a custom state with no markdown symbol", () => {
        const { valid, errors } = validateTaskStates([customState({ markdownSymbol: "" })]);
        expect(errors).toHaveLength(0);
        expect(valid).toHaveLength(1);
    });

    it("falls back to empty id/title when the dropped state lacks them", () => {
        const { errors } = validateTaskStates([customState({ id: undefined, title: "", name: "" })]);
        expect(errors[0]).toEqual({ id: "", title: "", reason: "undefined-name" });
    });

    it("uses the name as the dropped state's title when the title is missing", () => {
        const { errors } = validateTaskStates([customState({ title: "", name: "in progress" })]);
        expect(errors[0]).toEqual({ id: "_id", title: "in progress", reason: "invalid-name" });
    });
});

describe("readTaskStates", () => {
    /** A definition note with its place under the container and its labels. */
    function source(noteId: string, position: number, labels: Record<string, string>, extra: Partial<TaskStateSource> = {}): TaskStateSource {
        const values = new Map(Object.entries(labels));
        return { noteId, title: `Title of ${noteId}`, position, branchId: `_taskStates_${noteId}`, readLabel: (name) => values.get(name) ?? null, ...extra };
    }

    it("reads the anchors as they are built in, each custom state from its labels, and no archived one", () => {
        const { valid, errors } = readTaskStates([
            source(NONE_STATE_ID, 0, { stateId: "renamed" }),
            source(DONE_STATE_ID, 20, { isCompleted: "false", archived: "" }),
            source("shipped", 10, { stateId: "shipped", markdownSymbol: "!", isCompleted: "true", color: "#123", iconClass: "bx bx-box", isHidden: "true" }),
            source("old", 30, { stateId: "old", iconClass: "bx bx-x", archived: "" })
        ]);

        expect(errors).toEqual([]);
        expect(valid).toEqual([ NONE_TASK_STATE, {
            id: "shipped", name: "shipped", title: "Title of shipped", markdownSymbol: "!", isCompleted: true,
            color: "#123", icon: "bx bx-box", isHidden: true
        }, DONE_TASK_STATE ]);
    });

    it("takes the name of a state for an empty title, which decides nothing", () => {
        const labels = { stateId: "shipped", isCompleted: "true", iconClass: "bx bx-box" };
        const { valid, errors } = readTaskStates([ source("shipped", 10, labels, { title: "" }) ]);
        expect(errors).toEqual([]);
        expect(valid).toMatchObject([ { name: "shipped", title: "shipped", isCompleted: true } ]);
    });

    it("drops a definition that has no name or no icon yet", () => {
        const { valid, errors } = readTaskStates([
            source("unnamed", 10, { iconClass: "bx bx-box" }),
            source("plain", 20, { stateId: "plain" })
        ]);
        expect(valid).toEqual([]);
        expect(errors).toEqual([
            { id: "unnamed", title: "Title of unnamed", reason: "undefined-name" },
            { id: "plain", title: "Title of plain", reason: "missing-icon" }
        ]);
    });

    it("keeps the first of two states of one name, by position and then by branch ID, however they arrive", () => {
        const open = source("open", 10, { stateId: "review", iconClass: "bx bx-x" }, { branchId: "b2" });
        const completed = source("completed", 10, { stateId: "review", iconClass: "bx bx-x", isCompleted: "true" }, { branchId: "b1" });
        for (const sources of [ [ open, completed ], [ completed, open ] ]) {
            const { valid, errors } = readTaskStates(sources);
            expect(valid.map((state) => state.id)).toEqual([ "completed" ]);
            expect(errors).toEqual([ { id: "open", title: "Title of open", reason: "duplicate-name" } ]);
        }
        // The position decides before the branch ID.
        expect(readTaskStates([ completed, { ...open, position: 5 } ]).valid.map((state) => state.id)).toEqual([ "open" ]);
    });
});

describe("isAnchorState", () => {
    it("treats the built-in unchecked anchor as an anchor", () => {
        expect(isAnchorState("none")).toBe(true);
        expect(isAnchorState(NONE_STATE_NAME)).toBe(true);
    });

    it("treats the built-in checked anchor as an anchor", () => {
        expect(isAnchorState("done")).toBe(true);
        expect(isAnchorState(DONE_STATE_NAME)).toBe(true);
    });

    it("rejects customizable and empty state names", () => {
        expect(isAnchorState("doing")).toBe(false);
        expect(isAnchorState("")).toBe(false);
    });
});

describe("DEFAULT_TASK_STATES", () => {
    it("orders the states None, Doing, Done, Maybe, Cancelled", () => {
        expect(DEFAULT_TASK_STATES.map((state) => state.name)).toEqual([
            "none",
            "doing",
            "done",
            "maybe",
            "cancelled"
        ]);
    });
});

describe("describeTaskState", () => {
    const states = [ ...DEFAULT_TASK_STATES,
        customState({ id: "shippedNote", name: "shipped", isCompleted: true }) ];

    it("names the note of a state, and none for a state without a definition", () => {
        expect(describeTaskState(states, "shipped"))
            .toEqual({ id: "shippedNote", name: "shipped", isCompleted: true });
        expect(describeTaskState(states, "doing"))
            .toEqual({ id: "_taskStateDoing", name: "doing", isCompleted: false });
        expect(describeTaskState(states, "gone"))
            .toEqual({ id: null, name: "gone", isCompleted: false });
        expect(describeTaskState([], "done"))
            .toEqual({ id: null, name: "done", isCompleted: true });
    });

    it("tells the states that close a task, _Cancelled_ by its name", () => {
        const names = [ ...states.map(({ name }) => name), "gone" ];
        const closing = names.filter((name) => isClosingState(describeTaskState(states, name)));
        expect(closing).toEqual([ "done", "cancelled", "shipped" ]);
        expect(new Set(closing)).toEqual(getClosedTaskStates(states));
        expect(isClosingState({ name: "cancelled", isCompleted: true })).toBe(true);
    });
});

describe("task state cycle", () => {
    const hidden = customState({ name: "later", title: "Later", markdownSymbol: ">", isHidden: true });
    const finished = customState({ name: "shipped", title: "Shipped", markdownSymbol: "!", isCompleted: true });
    const states = [ NONE_TASK_STATE, customState({ name: "doing" }), DONE_TASK_STATE, hidden, finished ];

    it("offers the states that are not hidden, in their order", () => {
        expect(getActiveTaskStates(states).map((state) => state.name)).toEqual([ "none", "doing", "done", "shipped" ]);
    });

    it("steps to the next offered state, round to the first, and from a hidden or unknown one to the first", () => {
        expect(getNextTaskState(states, undefined)).toBe("doing");
        expect(getNextTaskState(states, NONE_STATE_NAME)).toBe("doing");
        expect(getNextTaskState(states, "doing")).toBe(DONE_STATE_NAME);
        expect(getNextTaskState(states, "shipped")).toBe(NONE_STATE_NAME);
        expect(getNextTaskState(states, "later")).toBe(NONE_STATE_NAME);
        expect(getNextTaskState(states, "gone")).toBe(NONE_STATE_NAME);
        // With no state offered, the cycle falls back on `none`.
        expect(getNextTaskState([], "doing")).toBe(NONE_STATE_NAME);
        expect(getNextTaskState([ customState({ name: "_later", isHidden: true }) ], undefined)).toBe(NONE_STATE_NAME);
    });

    it("counts a state as completed by its definition, and an unknown one only as done", () => {
        expect(isCompletedTaskState(states, DONE_STATE_NAME)).toBe(true);
        expect(isCompletedTaskState(states, "shipped")).toBe(true);
        expect(isCompletedTaskState(states, "doing")).toBe(false);
        expect(isCompletedTaskState(states, undefined)).toBe(false);
        expect(isCompletedTaskState([], DONE_STATE_NAME)).toBe(true);
        expect(isCompletedTaskState(states, "gone")).toBe(false);
    });

    it("counts the completed states and the cancelled one as closed, defined or not", () => {
        expect([ ...getClosedTaskStates(states) ].sort()).toEqual([ CANCELLED_STATE_NAME, DONE_STATE_NAME, "shipped" ]);
        expect([ ...getClosedTaskStates(DEFAULT_TASK_STATES) ].sort()).toEqual([ CANCELLED_STATE_NAME, DONE_STATE_NAME ]);
        // Neither needs a definition, and a state without one is open.
        expect([ ...getClosedTaskStates([]) ].sort()).toEqual([ CANCELLED_STATE_NAME, DONE_STATE_NAME ]);
    });
});
