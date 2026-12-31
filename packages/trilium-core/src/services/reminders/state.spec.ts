import { parseReminderTag, type ReminderTag } from "@triliumnext/commons/src/lib/reminders/tags.js";
import { describe, expect, it } from "vitest";

import becca from "../../becca/becca.js";
import BAttribute, { REMINDER_WRITE } from "../../becca/entities/battribute.js";
import { getContext } from "../context.js";
import notes from "../notes.js";
import { getStateAttributeId } from "./identity.js";
import {
    compareAnswers,
    formatReminderState,
    getAnswerOfTag,
    isCardCovered,
    parseReminderState,
    readState,
    type ReminderAnswer,
    type ReminderState,
    writeState
} from "./state.js";

const KEY = "k3Jd82LmQp0x";
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const DAY = 24 * 60 * MINUTE;
const AT = Date.UTC(2026, 11, 13, 7, 20, 4, 512);
const UNTIL = Date.UTC(2026, 11, 13, 9, 20);

describe("parseReminderState", () => {
    it("reads both forms, and a value that it writes reads back", () => {
        const snoozed = `${KEY} 2026-12-14T09:00 snoozed 2026-12-13T07:00:00.000Z `
            + "2026-12-13T09:20:00Z 2026-12-13T07:20:04.512Z";
        const dismissed = `${KEY} 2026-12-14 dismissed 2026-12-13T09:20:00.000Z `
            + "2026-12-13T09:25:00.001Z";

        expect(parseReminderState(snoozed)).toEqual({
            key: KEY, occurrence: "2026-12-14T09:00", kind: "snoozed",
            answeredMs: Date.UTC(2026, 11, 13, 7), untilMs: Date.UTC(2026, 11, 13, 9, 20),
            atMs: AT
        });
        expect(parseReminderState(dismissed)).toEqual({
            key: KEY, occurrence: "2026-12-14", kind: "dismissed",
            answeredMs: Date.UTC(2026, 11, 13, 9, 20), untilMs: null,
            atMs: Date.UTC(2026, 11, 13, 9, 25, 0, 1)
        });
        for (const value of [ snoozed, dismissed ]) {
            const state = parseReminderState(value);
            expect(state && formatReminderState(state)).toBe(value);
        }
    });

    it("refuses a field of another form", () => {
        const answered = "2026-12-13T07:00:00.000Z";
        const at = "2026-12-13T07:20:04.512Z";
        for (const value of [
            "",
            `${KEY.substring(1)} 2026-12-14 dismissed ${answered} ${at}`,
            `${KEY}! 2026-12-14 dismissed ${answered} ${at}`,
            `${KEY} 2026-12-14 09:00 dismissed ${answered} ${at}`,
            `${KEY} 2026-02-30 dismissed ${answered} ${at}`,
            `${KEY} 2026-12-14T24:00 dismissed ${answered} ${at}`,
            `${KEY} 2026-12-14 Dismissed ${answered} ${at}`,
            `${KEY} 2026-12-14 done ${answered} ${at}`,
            `${KEY} 2026-12-14 dismissed 2026-12-13T07:00:00Z ${at}`,
            `${KEY} 2026-12-14 dismissed ${answered} 2026-12-13 07:20:04.512Z`,
            `${KEY} 2026-12-14 dismissed ${answered} 2026-02-30T07:20:04.512Z`,
            `${KEY} 2026-12-14 dismissed ${answered}`,
            `${KEY} 2026-12-14 dismissed ${answered} ${at} ${at}`,
            `${KEY} 2026-12-14 dismissed  ${answered} ${at}`,
            `${KEY} 2026-12-14 snoozed ${answered} 2026-12-13T09:20:00.000Z ${at}`,
            `${KEY} 2026-12-14 snoozed ${answered} ${at}`
        ]) {
            expect(parseReminderState(value), value).toBeNull();
        }
    });

    it("bounds until: a second after answered, and 368 days after at", () => {
        const late = AT + 367 * DAY;
        expect(parse(snooze({
            answeredMs: AT, untilMs: ceilSecond(late + 10 * MINUTE), atMs: late
        }))).not.toBeNull();
        expect(parse(snooze({
            answeredMs: AT - DAY, untilMs: ceilSecond(AT + 366 * DAY), atMs: AT
        }))).not.toBeNull();

        const atMs = Date.UTC(2026, 11, 13, 7, 20, 4);
        expect(parse(snooze({ answeredMs: AT, untilMs: atMs + 368 * DAY, atMs }))).not.toBeNull();
        expect(parse(snooze({ answeredMs: AT, untilMs: atMs + 368 * DAY + SECOND, atMs })))
            .toBeNull();
        expect(parse(snooze({ answeredMs: AT, untilMs: atMs + 369 * DAY, atMs }))).toBeNull();

        const answeredMs = Date.UTC(2026, 11, 13, 7, 0, 0, 1);
        const second = Date.UTC(2026, 11, 13, 7, 0, 1);
        expect(parse(snooze({ answeredMs, untilMs: second, atMs: AT }))).toBeNull();
        expect(parse(snooze({ answeredMs, untilMs: second + SECOND, atMs: AT }))).not.toBeNull();
    });
});

describe("compareAnswers", () => {
    it("puts the later occurrence first, then the later at, then the greater text", () => {
        const base = snooze({});
        expect(compareAnswers(base, { ...base, occurrence: "2026-12-15T09:00", atMs: AT - DAY }))
            .toBe(-1);
        expect(compareAnswers(base, { ...base, atMs: AT + 1 })).toBe(-1);
        expect(compareAnswers(base, dismissal({}))).toBe(1);
        expect(compareAnswers(base, { ...base, untilMs: (base.untilMs ?? 0) + SECOND })).toBe(-1);
        expect(compareAnswers(base, { ...base })).toBe(0);
    });

    it("is a total order over a generated set of answers", () => {
        const answers: ReminderState[] = [];
        for (const occurrence of [ "2026-12-14T09:00", "2026-12-15T09:00" ]) {
            for (const atMs of [ AT, AT + 1 ]) {
                for (const answeredMs of [ AT - 2 * DAY, AT - DAY ]) {
                    answers.push(dismissal({ occurrence, atMs, answeredMs }));
                    for (const untilMs of [ UNTIL, UNTIL + MINUTE ]) {
                        answers.push(snooze({ occurrence, atMs, answeredMs, untilMs }));
                    }
                }
            }
        }

        for (const a of answers) {
            for (const b of answers) {
                const order = compareAnswers(a, b);
                expect(order).not.toBeNull();
                expect(order).toBe(-(compareAnswers(b, a) ?? 0) || 0);
                expect(order === 0).toBe(formatReminderState(a) === formatReminderState(b));
                for (const c of answers) {
                    if ((order ?? 0) > 0 && (compareAnswers(b, c) ?? 0) > 0) {
                        expect(compareAnswers(a, c)).toBe(1);
                    }
                }
            }
        }
    });

    it("cannot settle two snoozes of one at when one of them is a return", () => {
        const returned = returnOf(UNTIL + 30 * MINUTE);
        expect(compareAnswers(snooze({}), returned)).toBeNull();
        expect(compareAnswers(dismissal({}), returned)).toBe(-1);
        expect(compareAnswers(dismissal({ atMs: AT + 1 }), returned)).toBe(1);
    });
});

describe("getAnswerOfTag", () => {
    it("reads the answer of a demoted card and the snooze of a return, within the bounds", () => {
        const raisedAt = Date.UTC(2026, 11, 13, 7, 0, 0, 1);
        expect(getAnswerOfTag(tagOf(`dismissed:${time(AT)}`), raisedAt)).toEqual(dismissal({
            answeredMs: raisedAt - 1
        }));
        const untilMs = Date.UTC(2026, 11, 13, 9, 20);
        expect(getAnswerOfTag(tagOf(`snoozed:${time(untilMs)}:${time(AT)}`), raisedAt))
            .toEqual(snooze({ answeredMs: raisedAt - 1, untilMs }));
        expect(returnOf(untilMs)).toEqual(snooze({ answeredMs: null, untilMs }));
        expect(getAnswerOfTag(tagOf(`${time(AT)}:back:${time(untilMs)}`), untilMs + 5))
            .toEqual(snooze({ answeredMs: null, untilMs }));
        expect(getAnswerOfTag(tagOf(`${time(AT)}:withdrawn:${time(untilMs)}:seen`), untilMs + 1))
            .toEqual(snooze({ answeredMs: null, untilMs }));

        for (const [ text, raisedAtMs ] of [
            [ "", untilMs ],
            [ `back:${time(untilMs)}`, untilMs + 5 ],
            [ `withdrawn:${time(untilMs)}`, untilMs + 1 ],
            [ `snoozed:${time(raisedAt + 999)}:${time(AT)}`, raisedAt + 500 ],
            [ `snoozed:${time(untilMs + 1)}:${time(AT)}`, raisedAt ],
            [ `snoozed:${time(AT + 369 * DAY)}:${time(AT)}`, raisedAt ],
            [ time(AT), UNTIL + 369 * DAY ],
            [ time(AT), untilMs + 1 ]
        ] as const) {
            expect(getAnswerOfTag(tagOf(text), raisedAtMs), text).toBeNull();
        }
    });
});

describe("isCardCovered", () => {
    const due = (occurrence: string, raisedAtMs: number) => ({
        tag: tagOf("", occurrence), raisedAtMs
    });

    it("covers an earlier occurrence, the same one when dismissed, and a card before until", () => {
        const untilMs = Date.UTC(2026, 11, 13, 9, 20);
        const state = snooze({ untilMs });
        expect(isCardCovered(state, due("2026-12-07T09:00", AT - 7 * DAY))).toBe(true);
        expect(isCardCovered(state, due("2026-12-14T09:00", untilMs - 1))).toBe(true);
        expect(isCardCovered(state, due("2026-12-14T09:00", untilMs))).toBe(false);
        expect(isCardCovered(state, due("2026-12-21T09:00", AT + 7 * DAY))).toBe(false);
        expect(isCardCovered(dismissal({}), due("2026-12-14T09:00", AT + DAY))).toBe(true);
        expect(isCardCovered(dismissal({}), {
            tag: tagOf(`back:${time(AT)}`), raisedAtMs: AT + 5
        })).toBe(true);
        expect(isCardCovered({ ...state, key: "otherKey0000" }, due("2026-12-07T09:00", AT)))
            .toBe(false);
    });

    it("covers the return of a snooze only for an answer that wins over that snooze", () => {
        const untilMs = Date.UTC(2026, 11, 13, 9, 20);
        const returned = { tag: tagOf(time(AT)), raisedAtMs: untilMs };

        expect(isCardCovered(dismissal({}), returned)).toBe(false);
        expect(isCardCovered(dismissal({ atMs: AT + 1 }), returned)).toBe(true);
        expect(isCardCovered(snooze({ untilMs: untilMs + MINUTE }), returned)).toBe(false);
        expect(isCardCovered(snooze({ untilMs: untilMs + MINUTE, atMs: AT + 1 }), returned))
            .toBe(true);
        expect(isCardCovered(dismissal({ atMs: AT + 1 }), {
            tag: tagOf(time(AT)), raisedAtMs: UNTIL + 369 * DAY
        })).toBe(false);
    });

    it("covers no card that is not live", () => {
        expect(isCardCovered(dismissal({ atMs: AT + DAY }), {
            tag: tagOf(`dismissed:${time(AT)}`), raisedAtMs: AT
        })).toBe(false);
    });
});

describe("the state label of a note", () => {
    it("is read only under its computed ID, on its note and for its key", () => {
        const noteId = createNote();
        const otherNoteId = createNote();
        const state = snooze({});
        const value = formatReminderState(state);

        getContext().init(() => {
            new BAttribute({
                noteId, type: "label", name: "reminder:state", value, position: 0
            }).save({ writer: REMINDER_WRITE });
            new BAttribute({
                attributeId: getStateAttributeId(noteId, KEY), noteId: otherNoteId,
                type: "label", name: "reminder:state", value, position: 0
            }).save({ writer: REMINDER_WRITE });
        });
        expect(readState(noteId, KEY)).toBeNull();
        expect(readState(otherNoteId, KEY)).toBeNull();

        getContext().init(() => {
            new BAttribute({
                attributeId: getStateAttributeId(otherNoteId, KEY), noteId: otherNoteId,
                type: "label", name: "reminder:state",
                value: value.replace(KEY, "otherKey0000"), position: 0
            }).save({ writer: REMINDER_WRITE });
        });
        expect(readState(otherNoteId, KEY)).toBeNull();
    });

    it("is written only by an answer that wins over the stored one", () => {
        const noteId = createNote();
        const first = snooze({});
        const later = dismissal({ atMs: AT + MINUTE });

        expect(getContext().init(() => writeState(noteId, first))).toBe(true);
        expect(readState(noteId, KEY)).toEqual(first);
        expect(getContext().init(() => writeState(noteId, later))).toBe(true);
        expect(getContext().init(() => writeState(noteId, first))).toBe(false);
        expect(getContext().init(() => writeState(noteId, later))).toBe(false);

        const label = becca.getAttributeOrThrow(getStateAttributeId(noteId, KEY));
        expect([ label.noteId, label.name, label.value, label.isInheritable ])
            .toEqual([ noteId, "reminder:state", formatReminderState(later), false ]);
        expect(readState(noteId, KEY)).toEqual(later);
    });

    it("replaces a row of its ID that another path wrote on another note", () => {
        const noteId = createNote();
        const otherNoteId = createNote();
        const attributeId = getStateAttributeId(noteId, KEY);
        getContext().init(() => new BAttribute({
            attributeId, noteId: otherNoteId, type: "label", name: "reminder:state",
            value: "forged", position: 0
        }).save({ writer: REMINDER_WRITE }));

        expect(getContext().init(() => writeState(noteId, snooze({})))).toBe(true);
        expect(readState(noteId, KEY)).toEqual(snooze({}));
        expect(becca.getNoteOrThrow(otherNoteId).getOwnedLabels("reminder:state")).toEqual([]);
    });
});

let counter = 0;

function createNote() {
    counter++;
    return getContext().init(() => notes.createNewNote({
        parentNoteId: "root", title: `state-${counter}`, content: "", type: "text"
    }).note.noteId);
}

function snooze(fields: Partial<ReminderAnswer>): ReminderState {
    return {
        key: KEY, occurrence: "2026-12-14T09:00", kind: "snoozed",
        answeredMs: Date.UTC(2026, 11, 13, 7), untilMs: UNTIL, atMs: AT, ...fields
    } as ReminderState;
}

function dismissal(fields: Partial<ReminderAnswer>): ReminderState {
    return {
        key: KEY, occurrence: "2026-12-14T09:00", kind: "dismissed",
        answeredMs: Date.UTC(2026, 11, 13, 7), untilMs: null, atMs: AT, ...fields
    } as ReminderState;
}

function parse(state: ReminderState) {
    return parseReminderState(formatReminderState(state));
}

/** The tag of a card of the reminder, with `rest` after its occurrence. */
function tagOf(rest: string, occurrence = "2026-12-14T09:00"): ReminderTag {
    const card = `trilium:reminders:${KEY}:${occurrence.replace(/[-:]/g, "")}`;
    const tag = parseReminderTag(rest ? `${card}:${rest}` : card);
    if (!tag) {
        throw new Error(`Not a tag: ${rest}`);
    }
    return tag;
}

/** The snooze that a return raised at `untilMs` stands for, a snooze given at `AT`. */
function returnOf(untilMs: number) {
    const answer = getAnswerOfTag(tagOf(time(AT)), untilMs);
    if (!answer) {
        throw new Error("The return of the spec stands for no snooze.");
    }
    return answer;
}

function ceilSecond(ms: number) {
    return Math.ceil(ms / SECOND) * SECOND;
}

function time(ms: number) {
    return ms.toString(36).padStart(9, "0");
}
