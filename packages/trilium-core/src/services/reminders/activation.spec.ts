import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import becca from "../../becca/becca.js";
import becca_loader from "../../becca/becca_loader.js";
import BAttribute, { REMINDER_WRITE } from "../../becca/entities/battribute.js";
import BBranch from "../../becca/entities/bbranch.js";
import type BNote from "../../becca/entities/bnote.js";
import { CoreApiTester } from "../../test/api_tester.js";
import { getContext } from "../context.js";
import notes from "../notes.js";
import { getSql } from "../sql/index.js";
import {
    compareRecords,
    getBlockingKinds,
    parseActivationRecord,
    recordRemoval
} from "./activation.js";
import reminderHooks, { type StoredAttributeRow } from "./hooks.js";
import { getActivationAttributeId } from "./identity.js";

const T1 = Date.UTC(2026, 11, 4, 10, 0, 0, 1);
const T2 = Date.UTC(2026, 11, 4, 11, 0, 0, 2);
const T3 = Date.UTC(2026, 11, 4, 12, 0, 0, 3);

let api: CoreApiTester;

beforeAll(() => {
    api = CoreApiTester.build();
});

beforeEach(() => {
    vi.useFakeTimers({ toFake: [ "Date" ] });
    vi.setSystemTime(T1);
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe("the activation record of a removed label", () => {
    it("is written for an opt-out by each way of removal, with the reach of the label",
        async () => {
        const [ deleted, emptied, edited, renamed, narrowed, recased ] = createNotes(6);
        const labels = getContext().init(() => [
            deleted.addLabel("reminder", "off", true),
            emptied.addLabel("reminder", "off"),
            edited.addLabel("reminder", "off"),
            renamed.addLabel("reminder", "off"),
            narrowed.addLabel("reminder", "off", true),
            recased.addLabel("reminder", "off")
        ]);
        vi.setSystemTime(T2);

        getContext().init(() => {
            labels[0].markAsDeleted();
            saveWith(labels[1], { value: "" });
            saveWith(labels[3], { name: "reminderOff" });
            saveWith(labels[4], { isInheritable: false });
            saveWith(labels[5], { value: " OFF " });
        });
        const res = await api.put(`/api/notes/${edited.noteId}/attributes`, { body: [
            { type: "label", name: "reminder", value: "2026-12-16 09:00", isInheritable: false }
        ] });
        expect(res.status).toBe(204);

        const time = iso(T2);
        expect([ deleted, emptied, edited, renamed, narrowed, recased ].map(recordsOf)).toEqual([
            [ `longhand inheritable ${time}` ],
            [ `longhand ${time}` ],
            [ `longhand ${time}` ],
            [ `longhand ${time}` ],
            [ `longhand inheritable ${time}` ],
            []
        ]);
    });

    it("is written for #archived and #template, which a new value leaves in place", () => {
        const [ archived, renamed, revalued, template, inheritableTemplate ] = createNotes(5);
        getContext().init(() => {
            archived.addLabel("archived").markAsDeleted();
            saveWith(renamed.addLabel("archived", "", true), { name: "archivedOld" });
            saveWith(revalued.addLabel("archived"), { value: "yes" });
            template.addLabel("template").markAsDeleted();
            inheritableTemplate.addLabel("template", "", true).markAsDeleted();
        });

        const time = iso(T1);
        expect([ archived, renamed, revalued, template, inheritableTemplate ].map(recordsOf))
            .toEqual([
                [ `all ${time}` ], [ `all inheritable ${time}` ], [], [ `self ${time}` ],
                [ `self ${time}` ]
            ]);
    });

    it("is not written for a label that keeps nothing off, an empty #reminder among them", () => {
        const [ note ] = createNotes(1);
        getContext().init(() => {
            note.addLabel("reminder").markAsDeleted();
            note.addLabel("reminder", "2026-12-16").markAsDeleted();
            note.addLabel("calendarRoot").markAsDeleted();
        });

        expect(recordsOf(note)).toEqual([]);
    });
});

describe("the activation record of a removed off of an edge", () => {
    it("is written by each way of removal, with the kind of the edge", () => {
        const notes = createNotes(7);
        const labels = getContext().init(() => [
            notes[0].addLabel("reminder:notifyBeforeEnd", "off", true),
            notes[1].addLabel("reminder:notifyBeforeStart", "off"),
            notes[2].addLabel("reminder:notifyBeforeEnd", "off"),
            notes[3].addLabel("reminder:notifyInAdvance", "off", true),
            notes[4].addLabel("reminder:notifyBeforeEnd", "off"),
            notes[5].addLabel("reminder:notifyInAdvance", "Off"),
            notes[6].addLabel("reminder", "off")
        ]);
        vi.setSystemTime(T2);

        getContext().init(() => {
            labels[0].markAsDeleted();
            saveWith(labels[1], { name: "reminder:notifyBeforeEnd" });
            saveWith(labels[2], { value: "10m" });
            saveWith(labels[3], { isInheritable: false });
            saveWith(labels[4], { value: " OFF " });
            saveWith(labels[5], { name: "reminder:notifyBeforeStart" });
            labels[6].markAsDeleted();
        });

        const time = iso(T2);
        expect(notes.map(recordsOf)).toEqual([
            [ `end inheritable ${time}` ],
            [ `start ${time}` ],
            [ `end ${time}` ],
            [ `start inheritable ${time}` ],
            [],
            [],
            [ `longhand ${time}` ]
        ]);
    });

    it("is written for a template relation whose target carried an off or a record of an edge",
        () => {
            const [ template, holder ] = createNotes(2);
            const consumers = createNotes(2);
            getContext().init(() => {
                template.addLabel("reminder:notifyBeforeEnd", "off", true);
                template.addLabel("reminder:notifyBeforeStart", "off");
                holder.addLabel("reminder:notifyBeforeEnd", "off").markAsDeleted();
                consumers[0].addRelation("template", template.noteId).markAsDeleted();
                consumers[1].addRelation("template", holder.noteId).markAsDeleted();
            });

            const time = iso(T1);
            expect(consumers.map(recordsOf)).toEqual([
                [ `end inheritable ${time}`, `start ${time}` ],
                [ `end ${time}` ]
            ]);
        });
});

describe("the activation records of the class due", () => {
    it("are written for its own opt-outs, apart from those of the class reminder", () => {
        const tasks = createNotes(6);
        const labels = getContext().init(() => [
            tasks[0].addLabel("due", "off", true),
            tasks[1].addLabel("due", "off"),
            tasks[2].addLabel("due:notifyBeforeStart", "off"),
            tasks[3].addLabel("due", ""),
            tasks[4].addLabel("due:notifyBeforeEnd", "off"),
            tasks[5].addLabel("due", "OFF")
        ]);
        vi.setSystemTime(T2);
        getContext().init(() => {
            labels[0].markAsDeleted();
            // An opt-out of the other class keeps off something else.
            saveWith(labels[1], { name: "reminder" });
            saveWith(labels[2], { value: "1d" });
            labels[3].markAsDeleted();
            labels[4].markAsDeleted();
            saveWith(labels[5], { value: "2026-12-25 | Invoice" });
        });
        const time = iso(T2);
        expect(tasks.map(recordsOf)).toEqual([
            [ `due:longhand inheritable ${time}` ], [ `due:longhand ${time}` ],
            [ `due:start ${time}` ], [], [], [ `due:longhand ${time}` ]
        ]);
        vi.setSystemTime(T3);
        getContext().init(() => saveWith(labels[1], { name: "due" }));
        expect(recordsOf(tasks[1])).toEqual([ `due:longhand ${time}`, `longhand ${iso(T3)}` ]);
    });

    it("are written for a removed template that brought an opt-out of each class", () => {
        const [ template, taker ] = createNotes(2);
        const relation = getContext().init(() => {
            template.addLabel("due", "off");
            template.addLabel("reminder:notifyBeforeStart", "off");
            return taker.addRelation("template", template.noteId);
        });
        vi.setSystemTime(T2);
        getContext().init(() => relation.markAsDeleted());
        expect(recordsOf(taker)).toEqual([ `due:longhand ${iso(T2)}`, `start ${iso(T2)}` ]);
    });
});

describe("the activation record of a removed template relation", () => {
    it("is written when the old target brought an opt-out, and not when it brought nothing", () => {
        const [ withOptOut, plain, otherPlain, repointed, unchanged ] = createNotes(5);
        getContext().init(() => {
            withOptOut.addLabel("reminder", "off");
            saveWith(repointed.addRelation("template", withOptOut.noteId),
                { value: plain.noteId });
            saveWith(unchanged.addRelation("template", plain.noteId),
                { value: otherPlain.noteId });
        });

        expect([ recordsOf(repointed), recordsOf(unchanged) ]).toEqual([
            [ `longhand ${iso(T1)}` ], []
        ]);
    });

    it("reaches as far as the relation carried each kind", () => {
        const [ plainOptOut, inheritableOptOut, mixed ] = createNotes(3);
        const consumers = createNotes(4);
        getContext().init(() => {
            plainOptOut.addLabel("reminder", "off");
            inheritableOptOut.addLabel("reminder", "off", true);
            mixed.addLabel("reminder", "off");
            mixed.addLabel("archived", "", true);

            consumers[0].addRelation("template", plainOptOut.noteId).markAsDeleted();
            consumers[1].addRelation("template", plainOptOut.noteId, true).markAsDeleted();
            consumers[2].addRelation("inherit", inheritableOptOut.noteId).markAsDeleted();
            consumers[3].addRelation("template", mixed.noteId).markAsDeleted();
        });

        const time = iso(T1);
        expect(consumers.map(recordsOf)).toEqual([
            [ `longhand ${time}` ],
            [ `longhand inheritable ${time}` ],
            [ `longhand inheritable ${time}` ],
            [ `all inheritable ${time}`, `longhand ${time}` ]
        ]);
    });

    it("takes the time of the second removal from a record that the template held", () => {
        const [ template, consumer ] = createNotes(2);
        const relation = getContext().init(() => {
            template.addLabel("reminder", "off").markAsDeleted();
            return consumer.addRelation("template", template.noteId);
        });
        vi.setSystemTime(T2);
        getContext().init(() => relation.markAsDeleted());

        expect([ recordsOf(template), recordsOf(consumer) ]).toEqual([
            [ `longhand ${iso(T1)}` ], [ `longhand ${iso(T2)}` ]
        ]);
    });

    it("reads no parent through a search note", () => {
        const [ search, template, consumer ] = createNotes(3);
        getContext().init(() => {
            search.type = "search";
            search.save();
            search.addLabel("reminder", "off", true);
            new BBranch({ noteId: template.noteId, parentNoteId: search.noteId }).save();
            consumer.addRelation("template", template.noteId).markAsDeleted();
        });

        expect(recordsOf(consumer)).toEqual([]);
    });

    it("gives no kind for a target that is not loaded, nor for a row of no kind", () => {
        for (const row of [
            {
                attributeId: "missingTarget1", noteId: "root", type: "relation", name: "template",
                value: "noSuchNote1234", isInheritable: true
            },
            { type: "relation", name: "inherit" },
            { type: "label", name: "plain", value: "off" },
            { type: "label", name: "reminder" },
            { type: "label", name: "reminder:notifyBeforeStart" },
            { type: "label", name: "reminder:notifyBeforeEnd" },
            { type: "bogus", name: "reminder", value: "off" }
        ] as StoredAttributeRow[]) {
            expect(getBlockingKinds(row, null), JSON.stringify(row)).toEqual([]);
        }
    });

    it("counts no record of a template that keeps only its own note off, or that is forged", () => {
        const [ template, consumer ] = createNotes(2);
        getContext().init(() => {
            template.addLabel("plain");
            template.addLabel("template").markAsDeleted();
            for (const value of [ "longhand 2026-12-04T10:00:00.000Z", "longhand yesterday" ]) {
                new BAttribute({
                    noteId: template.noteId, type: "label", name: "reminder:activated", value,
                    position: 0
                }).save({ writer: REMINDER_WRITE });
            }
            consumer.addRelation("template", template.noteId).markAsDeleted();
        });

        expect(becca.getAttribute(getActivationAttributeId(template.noteId, "self", false))?.value)
            .toBe(`self ${iso(T1)}`);
        expect(recordsOf(consumer)).toEqual([]);
    });

    it("reads no parent that a deleted branch names and the database lacks", () => {
        const [ template ] = createNotes(1);
        getContext().init(() => {
            template.addLabel("reminder", "off");
            getSql().execute(/*sql*/`INSERT INTO branches (branchId, noteId, parentNoteId,
                notePosition, prefix, isExpanded, isDeleted, deleteId, utcDateModified)
                VALUES ('ghost_branch', ?, 'ghostParent1', 0, NULL, 0, 1, 'ghostDelete1', ?)`,
            [ template.noteId, "2026-12-04 10:00:00.001Z" ]);
        });

        expect(getBlockingKinds({
            attributeId: "ghostRelation", noteId: "root", type: "relation", name: "template",
            value: template.noteId, isInheritable: false
        }, "ghostDelete1")).toEqual([ { kind: "longhand", isInheritable: false } ]);
    });

    it("takes the time of now for a removal whose date cannot be read", () => {
        const [ note ] = createNotes(1);
        const label = getContext().init(() => note.addLabel("archived"));
        vi.setSystemTime(T2);

        getContext().init(() => recordRemoval({
            before: { ...label.getPojo(), isDeleted: 0 }, after: null, removedAt: "yesterday",
            deleteId: null
        }));

        expect(recordsOf(note)).toEqual([ `all ${iso(T2)}` ]);
    });
});

describe("the activation records of a deletion", () => {
    it("are not written for the labels of a note that goes away", () => {
        const [ note ] = createNotes(1);
        getContext().init(() => {
            note.addLabel("reminder", "off", true);
            note.addLabel("archived");
            note.deleteNote();
        });

        expect(getSql().getValue(/*sql*/`SELECT COUNT(*) FROM attributes
            WHERE noteId = ? AND name = 'reminder:activated'`, [ note.noteId ])).toBe(0);
    });

    it("are written on a consumer that stays, for what the deleted template gave it", () => {
        const [ folder, doomedFolder ] = createNotes(2);
        getContext().init(() => {
            folder.addLabel("reminder", "off", true);
            doomedFolder.addLabel("reminder", "off", true);
        });
        const [ optOut, archived, recorded ] = createNotes(3);
        const [ underFolder ] = createNotes(1, folder.noteId);
        const [ underDoomedFolder ] = createNotes(1, doomedFolder.noteId);
        const templates = [ optOut, archived, recorded, underFolder, underDoomedFolder ];
        const consumers = createNotes(templates.length);
        getContext().init(() => {
            optOut.addLabel("reminder", "off");
            archived.addLabel("archived");
            recorded.addLabel("reminder", "off").markAsDeleted();
            for (const [ index, template ] of templates.entries()) {
                consumers[index].addRelation("template", template.noteId);
            }
        });
        vi.setSystemTime(T2);

        getContext().init(() => {
            for (const template of templates.slice(0, 4)) {
                template.deleteNote();
            }
            doomedFolder.deleteNote();
        });

        const time = iso(T2);
        const expected = [
            [ `longhand ${time}` ],
            [ `all ${time}` ],
            [ `longhand ${time}` ],
            [ `longhand inheritable ${time}` ],
            [ `longhand inheritable ${time}` ]
        ];
        expect(consumers.map(recordsOf)).toEqual(expected);
        expect(templates.map((template) => getSql().getValue(/*sql*/`SELECT COUNT(*)
            FROM attributes WHERE noteId = ? AND name = 'reminder:activated'
            AND value LIKE '% ${time}'`, [ template.noteId ]))).toEqual([ 0, 0, 0, 0, 0 ]);

        getContext().init(() => becca_loader.load());
        expect(consumers.map((consumer) => becca.getNoteOrThrow(consumer.noteId)
            .getOwnedLabels("reminder:activated").length)).toEqual([ 1, 1, 1, 1, 1 ]);
    });
});

describe("the activation record of a group of templates", () => {
    it("holds the kinds that the walk gives a group that it reads", () => {
        const group = createNotes(3);
        const relations = getContext().init(() => {
            group[0].addLabel("reminder", "off");
            return group.flatMap((note) => group
                .filter((other) => other !== note)
                .map((other) => note.addRelation("template", other.noteId)));
        });

        getContext().init(() => relations[2].markAsDeleted());

        expect(relations[2].noteId).toBe(group[1].noteId);
        expect(recordsOf(group[1])).toEqual([ `longhand ${iso(T1)}` ]);
    });

    it("is all, inheritable, for a group past the offers of the walk", () => {
        const ring = createRing(40);
        getContext().init(() => {
            for (const note of ring) {
                for (let index = 0; index < 12; index++) {
                    note.addLabel(`spec${index}`);
                }
            }
        });

        getContext().init(() => ring[0].getOwnedRelations("template")[0].markAsDeleted());

        expect(recordsOf(ring[0])).toEqual([ `all inheritable ${iso(T1)}` ]);
    });

    it("is all, inheritable, for a relation whose removal brings a ring within the limits",
        async () => {
        const deletedRing = createRing(51);
        const repointedRing = createRing(51);
        const [ outside ] = createNotes(1);
        vi.setSystemTime(T2);

        const owner = becca.getNoteOrThrow(deletedRing[0].noteId);
        const relation = owner.getOwnedRelations("template")[0];
        const deleted = await api.delete(
            `/api/notes/${owner.noteId}/attributes/${relation.attributeId}`);
        expect(deleted.status).toBe(204);
        const repointed = await api.put(`/api/notes/${repointedRing[0].noteId}/attributes`, {
            body: [ { type: "relation", name: "template", value: outside.noteId,
                isInheritable: false } ]
        });
        expect(repointed.status).toBe(204);

        expect([ recordsOf(deletedRing[0]), recordsOf(repointedRing[0]) ]).toEqual([
            [ `all inheritable ${iso(T2)}` ], [ `all inheritable ${iso(T2)}` ]
        ]);
        expect(recordsOf(deletedRing[1])).toEqual([]);
    });
});

describe("the time of an activation record", () => {
    it("moves forward with a later removal, and stays with an earlier one", () => {
        const [ note ] = createNotes(1);
        const [ first, second, third ] = getContext().init(() => [
            note.addLabel("reminder", "off"),
            note.addLabel("reminder", "off"),
            note.addLabel("reminder", "off")
        ]);

        vi.setSystemTime(T2);
        getContext().init(() => first.markAsDeleted());
        vi.setSystemTime(T1);
        getContext().init(() => second.markAsDeleted());
        expect(recordsOf(note)).toEqual([ `longhand ${iso(T2)}` ]);

        vi.setSystemTime(T3);
        getContext().init(() => third.markAsDeleted());
        expect(recordsOf(note)).toEqual([ `longhand ${iso(T3)}` ]);
    });
});

describe("a writer of activation records that fails", () => {
    it("fails the deletion and the save, which leave nothing", () => {
        const [ note ] = createNotes(1);
        const label = getContext().init(() => note.addLabel("reminder", "off"));
        const rowOf = () => getSql().getRow(/*sql*/`SELECT value, isDeleted, utcDateModified
            FROM attributes WHERE attributeId = ?`, [ label.attributeId ]);
        const changeOf = () => getSql().getValue(/*sql*/`SELECT changeId FROM entity_changes
            WHERE entityName = 'attributes' AND entityId = ?`, [ label.attributeId ]);
        const row = rowOf();
        const change = changeOf();
        vi.spyOn(reminderHooks, "recordRemoval").mockImplementation(() => {
            throw new Error("The disk is full.");
        });
        vi.setSystemTime(T2);

        expect(() => getContext().init(() => getSql().transactional(() =>
            becca.getAttributeOrThrow(label.attributeId).markAsDeleted()))).toThrow(/disk/);
        getContext().init(() => becca_loader.load());
        expect(() => getContext().init(() => getSql().transactional(() =>
            saveWith(becca.getAttributeOrThrow(label.attributeId), { value: "" }))))
            .toThrow(/disk/);

        expect([ rowOf(), changeOf() ]).toEqual([ row, change ]);
    });
});

describe("activation records as values", () => {
    it("are read only in their form, and ordered by time and then by text", () => {
        expect(parseActivationRecord("longhand 2026-12-04T10:00:00.001Z")).toEqual({
            kind: "longhand", reminderClass: "reminder", scope: "longhand",
            time: "2026-12-04T10:00:00.001Z", timeMs: T1
        });
        expect(parseActivationRecord("due:start 2026-12-04T10:00:00.001Z")).toEqual({
            kind: "due:start", reminderClass: "due", scope: "start",
            time: "2026-12-04T10:00:00.001Z", timeMs: T1
        });
        expect(parseActivationRecord("all 2026-12-04T10:00:00.001Z")).toEqual({
            kind: "all", reminderClass: null, scope: "all",
            time: "2026-12-04T10:00:00.001Z", timeMs: T1
        });
        for (const value of [ "", "longhand", "off 2026-12-04T10:00:00.001Z",
            "all 2026-12-04 10:00:00.001Z", "all 2026-02-30T10:00:00.001Z",
            "self 2026-12-04T10:00:00Z", "all  2026-12-04T10:00:00.001Z",
            "due 2026-12-04T10:00:00.001Z", "due:end 2026-12-04T10:00:00.001Z",
            "reminder:longhand 2026-12-04T10:00:00.001Z", "due:all 2026-12-04T10:00:00.001Z" ]) {
            expect(parseActivationRecord(value), value).toBeNull();
        }

        const read = (value: string) => {
            const record = parseActivationRecord(value);
            if (!record) {
                throw new Error(value);
            }
            return record;
        };
        const later = read("all 2026-12-04T10:00:00.002Z");
        const earlier = read("self 2026-12-04T10:00:00.001Z");
        expect(compareRecords(later, earlier)).toBe(1);
        expect(compareRecords(earlier, later)).toBe(-1);
        expect(compareRecords(read("self 2026-12-04T10:00:00.001Z"),
            read("all 2026-12-04T10:00:00.001Z"))).toBe(1);
        expect(compareRecords(earlier, read("self 2026-12-04T10:00:00.001Z"))).toBe(0);
    });

    it("read the kinds of the two edges, ordered by their time", () => {
        const start = parseActivationRecord("start 2026-12-04T10:00:00.002Z");
        const end = parseActivationRecord("end 2026-12-04T10:00:00.001Z");
        expect([ start?.kind, end?.kind ]).toEqual([ "start", "end" ]);
        expect(start && end && compareRecords(start, end)).toBe(1);
        expect(parseActivationRecord("edge 2026-12-04T10:00:00.001Z")).toBeNull();
    });
});

let counter = 0;

function createNotes(count: number, parentNoteId = "root"): BNote[] {
    return getContext().init(() => Array.from({ length: count }, () => {
        counter++;
        return notes.createNewNote({
            parentNoteId, title: `activation-${counter}`, content: "", type: "text"
        }).note;
    }));
}

/** Notes that each take the next one as template, the last one the first. */
function createRing(size: number) {
    const ring = createNotes(size);
    getContext().init(() => {
        for (const [ index, note ] of ring.entries()) {
            note.addRelation("template", ring[(index + 1) % size].noteId);
        }
    });
    return ring;
}

/** Changes the attribute in place and saves it, as a script can. */
function saveWith(attribute: BAttribute, fields: Partial<Pick<BAttribute,
    "name" | "value" | "isInheritable">>) {
    Object.assign(attribute, fields);
    return attribute.save();
}

/** The records of a note, read from the database, as `<kind> [inheritable] <time>`. */
function recordsOf(note: BNote) {
    const rows = getSql().getRows<{ attributeId: string; value: string; isInheritable: number }>(
        /*sql*/`SELECT attributeId, value, isInheritable FROM attributes
            WHERE noteId = ? AND name = 'reminder:activated' AND isDeleted = 0
            ORDER BY value`, [ note.noteId ]);
    return rows.map(({ attributeId, value, isInheritable }) => {
        const record = parseActivationRecord(value);
        expect(record, value).not.toBeNull();
        expect(attributeId).toBe(getActivationAttributeId(
            note.noteId, record?.kind ?? "all", !!isInheritable));
        return `${record?.kind}${isInheritable ? " inheritable" : ""} ${record?.time}`;
    });
}

function iso(ms: number) {
    return new Date(ms).toISOString();
}
