import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import becca from "../../becca/becca.js";
import { getContext } from "../context.js";
import notes from "../notes.js";
import { getSql } from "../sql/index.js";
import { getMarkAttributeId, getStateAttributeId } from "./identity.js";
import {
    formatReminderMark,
    MARK_LABEL,
    parseReminderMark,
    readMarks,
    removeStateAndMarks,
    type ReminderMark,
    writeMark
} from "./marks.js";
import { readState, saveServiceLabel, writeState } from "./state.js";

const KEY = "k3Jd82LmQp0x";
const OTHER_KEY = "Zz9Jd82LmQp0";
const LINE = Date.UTC(2026, 11, 14, 7, 0, 0);
const LINE_KEY = LINE.toString(36).padStart(9, "0");
const SEEN: ReminderMark = { key: KEY, occurrence: "2026-12-14T09:00", lineMs: LINE, mark: "seen" };

beforeEach(() => {
    vi.useFakeTimers({ toFake: [ "Date" ] });
    vi.setSystemTime(LINE + 60_000);
});

afterEach(() => {
    vi.useRealTimers();
});

describe("the value of a mark label", () => {
    it("is written and read back, and anything else is no mark", () => {
        const value = formatReminderMark(SEEN);
        expect(value).toBe(`${KEY} 2026-12-14T09:00 ${LINE_KEY} seen`);
        expect(parseReminderMark(value)).toEqual(SEEN);
        expect(parseReminderMark(`${KEY} 2026-12-14 ${LINE_KEY} read`)).toEqual({
            ...SEEN, occurrence: "2026-12-14", mark: "read" });

        for (const bad of [ `short 2026-12-14 ${LINE_KEY} seen`,
            `${KEY} 2026-02-30 ${LINE_KEY} seen`, `${KEY} 2026-12-14 TOOLONG123 seen`,
            `${KEY} 2026-12-14 ${LINE_KEY} pending`,
            `${KEY} 2026-12-14 ${LINE_KEY} seen extra`, "", KEY, `${KEY} 2026-12-14` ]) {
            expect(parseReminderMark(bad), bad).toBeNull();
        }
    });
});

describe("the labels of a note", () => {
    it("are written once under the computed ID, and read by key under that ID alone", () => {
        const noteId = createNote();
        const read: ReminderMark = { ...SEEN, mark: "read" };
        getContext().init(() => {
            writeMark(noteId, SEEN);
            writeMark(noteId, read);
            writeMark(noteId, { ...SEEN, key: OTHER_KEY });
            // A row under another ID counts for nothing.
            saveServiceLabel({ attributeId: "forgedMark0123456789", noteId, name: MARK_LABEL,
                value: formatReminderMark({ ...SEEN, lineMs: LINE + 1 }), isInheritable: false });
        });
        const attributeId = getMarkAttributeId(noteId, KEY, SEEN.occurrence, LINE, "seen");
        const changeId = changeIdOf(attributeId);
        getContext().init(() => writeMark(noteId, SEEN));

        expect(changeIdOf(attributeId)).toBe(changeId);
        expect(becca.getAttributeOrThrow(attributeId).value).toBe(formatReminderMark(SEEN));
        expect(readMarks(noteId, KEY)).toEqual([ SEEN, read ]);
        expect(readMarks(noteId, OTHER_KEY)).toEqual([ { ...SEEN, key: OTHER_KEY } ]);
        expect(readMarks("missingNote1", KEY)).toEqual([]);
    });

    it("are removed with the state of their key, and those of another key stay", () => {
        const noteId = createNote();
        getContext().init(() => {
            writeState(noteId, {
                key: KEY, occurrence: SEEN.occurrence, kind: "dismissed", answeredMs: LINE,
                untilMs: null, atMs: LINE + 1000
            });
            writeMark(noteId, SEEN);
            writeMark(noteId, { ...SEEN, key: OTHER_KEY });
            removeStateAndMarks(noteId, KEY);
            removeStateAndMarks(noteId, "noStateHere0");
        });

        expect(readState(noteId, KEY)).toBeNull();
        expect(becca.attributes[getStateAttributeId(noteId, KEY)]).toBeUndefined();
        expect(readMarks(noteId, KEY)).toEqual([]);
        expect(readMarks(noteId, OTHER_KEY)).toHaveLength(1);
    });
});

function createNote() {
    return getContext().init(() => notes.createNewNote({
        parentNoteId: "root", title: "Marks", content: "", type: "text"
    }).note.noteId);
}

function changeIdOf(attributeId: string) {
    return getSql().getValue<string>(
        "SELECT changeId FROM entity_changes WHERE entityName = 'attributes' AND entityId = ?",
        [ attributeId ]);
}
