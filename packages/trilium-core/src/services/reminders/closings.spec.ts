import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
    makeBranch, makeLabel, makeNote, makeRelation, resetTree
} from "../../test/reminder_fixtures.js";
import { getLog } from "../log.js";
import { NOTIFY_CALLBACKS } from "./class_behavior.js";
import {
    type ClosingRecord, formatClosingRecord, parseClosingRecord
} from "./closings.js";
import { readNoteReminders } from "./definitions.js";
import { getActivationAttributeId } from "./identity.js";
import { createLabelWalkPass } from "./label_walk.js";

const SETTINGS = { zone: "Europe/Bucharest", allDayTime: "09:00" };
const T1 = Date.UTC(2026, 11, 23, 10);
const T2 = Date.UTC(2026, 11, 24, 10);
const T3 = Date.UTC(2026, 11, 25, 10);
const T4 = Date.UTC(2026, 11, 26, 10);

beforeEach(() => {
    resetTree();
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe("a record of a closing", () => {
    it("is read only in its form, with real times in their order", () => {
        const ended: ClosingRecord = { beganMs: T1, endedMs: T2 };
        const began: ClosingRecord = { beganMs: T1, endedMs: null };
        expect(formatClosingRecord(ended))
            .toBe("closing-ended 2026-12-23T10:00:00.000Z 2026-12-24T10:00:00.000Z");
        expect(formatClosingRecord(began)).toBe("closing-began 2026-12-23T10:00:00.000Z");
        for (const record of [ ended, began ]) {
            expect(parseClosingRecord(formatClosingRecord(record))).toEqual(record);
        }
        for (const value of [
            "", "closing-ended", "closing-began", "closing-ended 2026-12-23T10:00:00.000Z",
            "closing-began 2026-12-23T10:00:00.000Z 2026-12-24T10:00:00.000Z",
            "closing-began 2026-12-23T10:00:00Z", "closing-began 2026-12-23 10:00:00.000Z",
            "closing-began 2026-02-30T10:00:00.000Z", " closing-began 2026-12-23T10:00:00.000Z",
            "closing-began 2026-12-23T25:00:00.000Z",
            // A closing that ends before it begins, or when it begins.
            "closing-ended 2026-12-24T10:00:00.000Z 2026-12-23T10:00:00.000Z",
            "closing-ended 2026-12-23T10:00:00.000Z 2026-12-23T10:00:00.000Z",
            "longhand 2026-12-23T10:00:00.000Z"
        ]) {
            expect(parseClosingRecord(value), value).toBeNull();
        }
    });
});

describe("the pauses of a note", () => {
    it("are one for the closing that lasts, and one for each that ended, on every reminder", () => {
        makeTask("task");
        makeLabel("task", "reminder", "2026-12-30 | Extra", T1);
        makeLabel("task", "due", "2026-12-31 notifyBeforeStart=off | Off", T1);
        expect(pausesOf("task")).toEqual(Array(3).fill([]));

        makeLabel("task", "taskState", "done", T4);
        record("task", { beganMs: T1, endedMs: T2 });
        const pauses = (occurrences: "all" | "next") => [
            { occurrences, sinceMs: T1, untilMs: T2 }, { occurrences, sinceMs: T4, untilMs: null }
        ];
        // The longhand of both classes, and the shorthand of `reminder`.
        expect(pausesOf("task")).toEqual([ pauses("all"), pauses("next"), pauses("all") ]);
    });

    it("begin with the write that uncovered an older label, while the task is closed", () => {
        makeTask("task");
        makeLabel("task", "taskState", "cancelled", T1);
        record("task", { beganMs: T3, endedMs: null });
        record("task", { beganMs: T2, endedMs: null });
        expect(sincesOf("task")).toEqual([ T3 ]);

        // A label that is newer than every record began its closing itself.
        makeTask("newer");
        makeLabel("newer", "taskState", "cancelled", T4);
        record("newer", { beganMs: T3, endedMs: null });
        expect(sincesOf("newer")).toEqual([ T4 ]);

        makeTask("open");
        makeLabel("open", "taskState", "doing", T1);
        record("open", { beganMs: T3, endedMs: null });
        expect(sincesOf("open")).toEqual([]);
    });

    it("come from the records of the note itself, under their computed IDs", () => {
        const ended: ClosingRecord = { beganMs: T1, endedMs: T2 };
        makeTask("own");
        record("own", ended);
        expect(sincesOf("own")).toEqual([ T1 ]);

        makeTask("wrongId");
        makeLabel("wrongId", "reminder:activated", formatClosingRecord(ended), T2);
        makeTask("inheritable");
        makeLabel("inheritable", "reminder:activated", formatClosingRecord(ended), T2, {
            isInheritable: true,
            attributeId: getActivationAttributeId("inheritable", formatClosingRecord(ended), true)
        });
        makeTask("child");
        makeBranch("child", "inheritable", T1);
        makeTask("template");
        record("template", ended);
        makeTask("taker");
        makeRelation("taker", "template", "template", T1);
        for (const noteId of [ "wrongId", "inheritable", "child", "taker" ]) {
            expect(sincesOf(noteId), noteId).toEqual([]);
        }
    });

    it("are read once per note and class, and the states of tasks once per pass", () => {
        const [ callback ] = NOTIFY_CALLBACKS;
        const shared = vi.spyOn(callback.shared, "read");
        const asked = NOTIFY_CALLBACKS.map((entry) => vi.spyOn(entry, "getPausedSince"));
        const pass = createLabelWalkPass();
        for (const noteId of [ "one", "two", "three" ]) {
            makeTask(noteId);
            makeLabel(noteId, "due:notifyBeforeStart", "1d", T1);
            makeLabel(noteId, "due:notifyBeforeStart", "0m", T1);
            makeLabel(noteId, "due", "2026-12-31", T1);
            readNoteReminders(noteId, SETTINGS, pass);
        }
        expect(shared).toHaveBeenCalledTimes(1);
        expect(asked.map((spy) => spy.mock.calls.length)).toEqual([ 3, 3 ]);

        makeNote("plain");
        readNoteReminders("plain", SETTINGS, createLabelWalkPass());
        expect(shared).toHaveBeenCalledTimes(1);
    });

    it("follow the labels that the callback declares, and no other", () => {
        makeTask("task");
        makeLabel("task", "taskState", "doing", T2);
        vi.spyOn(NOTIFY_CALLBACKS[0], "getPausedSince").mockImplementation(({ readLabel }) =>
            (readLabel("dueDate") ?? readLabel("missing") ?? readLabel("taskState"))?.sinceMs
                ?? null);
        expect(sincesOf("task")).toEqual([ T2 ]);
    });

    it("are none for a callback that fails, which the log names with the note alone", () => {
        const error = vi.spyOn(getLog(), "error").mockImplementation(() => {});
        makeTask("task");
        makeLabel("task", "taskState", "done", T1);
        record("task", { beganMs: T1, endedMs: T2 });
        const callback = NOTIFY_CALLBACKS[1];
        vi.spyOn(callback, "getPausedSince").mockImplementation(() => {
            throw new Error("A text that could be private.");
        });
        expect(readNoteReminders("task", SETTINGS).reminders.map(({ reminderClass, schedule }) =>
            [ reminderClass, schedule.pauses?.map(({ untilMs }) => untilMs) ]))
            .toEqual([ [ "reminder", [ T2, null ] ], [ "due", [ T2 ] ] ]);
        expect(error.mock.calls)
            .toEqual([ [ "Reminders: the callback of class due failed on note task: internal." ] ]);
    });
});

/** A note with the longhand of both classes. */
function makeTask(noteId: string) {
    makeNote(noteId);
    for (const [ name, value ] of [ [ "reminder", "" ], [ "startDate", "2026-12-25" ],
        [ "due", "" ], [ "dueDate", "2026-12-25" ] ]) {
        makeLabel(noteId, name, value, T1);
    }
}

function record(noteId: string, closing: ClosingRecord) {
    const value = formatClosingRecord(closing);
    makeLabel(noteId, "reminder:activated", value, closing.endedMs ?? closing.beganMs,
        { attributeId: getActivationAttributeId(noteId, value, false) });
}

/** The pauses of each reminder of a note. */
function pausesOf(noteId: string) {
    return readNoteReminders(noteId, SETTINGS).reminders.map(({ schedule }) => schedule.pauses);
}

/** Since when each pause of the first reminder of a note lasts. */
function sincesOf(noteId: string) {
    return pausesOf(noteId)[0]?.map(({ sinceMs }) => sinceMs);
}
