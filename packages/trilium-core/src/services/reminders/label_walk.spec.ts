import type { BranchRow } from "@triliumnext/commons";
import { beforeEach, describe, expect, it } from "vitest";

import becca from "../../becca/becca.js";
import BAttribute from "../../becca/entities/battribute.js";
import BBranch from "../../becca/entities/bbranch.js";
import BNote from "../../becca/entities/bnote.js";
import {
    collectWalkInputs,
    createLabelWalkPass,
    isOnNoGroup,
    listWalkGroups,
    readDateMs,
    type ReachingAttribute,
    walkNoteAttributes
} from "./label_walk.js";

const BASE = Date.UTC(2026, 0, 1, 0, 0, 0, 0);
const MINUTE = 60_000;

let attributeCount = 0;

beforeEach(() => {
    becca.reset();
    attributeCount = 0;
});

describe("the date that a way carries", () => {
    it("is an own attribute's date, and the latest row of the steps for the others", () => {
        note("folder");
        note("template");
        note("entry");
        branch("entry", "folder", 5);
        const own = attribute("entry", "label", "startDate", "2026-12-16", 1);
        const inherited = attribute("folder", "label", "reminder", "", 3, true);
        const notPassed = attribute("folder", "label", "color", "red", 1);
        const relation = attribute("entry", "relation", "template", "template", 7);
        const fromTemplate = attribute("template", "label", "startTime", "09:00", 9);
        attribute("template", "label", "template", "", 2);

        expect(read("entry")).toEqual([
            [ own.attributeId, at(1) ],
            [ relation.attributeId, at(7) ],
            [ inherited.attributeId, at(5) ],
            [ fromTemplate.attributeId, at(9) ]
        ]);
        expect(read("entry").map(([ id ]) => id)).not.toContain(notPassed.attributeId);
    });

    it("counts the way that carried an attribute first, of a clone and of two relations", () => {
        note("old");
        note("new");
        note("template");
        note("clone");
        branch("clone", "old", 2);
        branch("clone", "new", 30);
        const flag = attribute("old", "label", "reminder", "", 1, true);
        attribute("new", "relation", "template", "template", 40, true);
        attribute("clone", "relation", "template", "template", 20);
        const fromTemplate = attribute("template", "label", "startDate", "2026-12-16", 3);
        // The same flag reaches through both parents once both carry it.
        new BBranch({ branchId: "old_new", noteId: "new", parentNoteId: "old",
            notePosition: 0, prefix: null, isExpanded: false, utcDateModified: date(25) });

        const dates = new Map(read("clone"));
        expect(dates.get(flag.attributeId)).toBe(at(2));
        expect(dates.get(fromTemplate.attributeId)).toBe(at(20));

        // Two templates that both take a third one, through relations of different dates.
        note("late");
        note("early");
        note("base");
        note("entry");
        attribute("entry", "relation", "template", "late", 50);
        attribute("entry", "relation", "template", "early", 5);
        attribute("late", "relation", "template", "base", 1);
        attribute("early", "relation", "template", "base", 1);
        const fromBase = attribute("base", "label", "startDate", "2026-12-16", 1);
        expect(new Map(read("entry")).get(fromBase.attributeId)).toBe(at(5));
    });

    it("carries a relation that a parent passes down, with the branch on the way", () => {
        note("calendar");
        note("template");
        note("entry");
        branch("entry", "calendar", 50);
        attribute("calendar", "relation", "template", "template", 10, true);
        const fromTemplate = attribute("template", "label", "startTime", "09:00", 20);

        expect(new Map(read("entry")).get(fromTemplate.attributeId)).toBe(at(50));
    });

    it("gives two notes that take each other as template each other's dates", () => {
        note("a");
        note("b");
        const aDate = attribute("a", "label", "startDate", "2026-12-16", 4);
        attribute("a", "relation", "template", "b", 6);
        attribute("b", "relation", "template", "a", 8);

        const fromB = new Map(read("b"));
        expect(fromB.get(aDate.attributeId)).toBe(at(8));
        const pass = createLabelWalkPass();
        walkNoteAttributes("a", pass);
        expect(new Map(read("b", pass)).get(aDate.attributeId)).toBe(at(8));
    });

    it("leaves out a search parent, and nothing reaches the root or the hidden root", () => {
        note("search", "search");
        note("root");
        note("_hidden");
        note("child");
        branch("child", "search", 1);
        branch("_hidden", "root", 1);
        attribute("search", "label", "reminder", "", 1, true);
        attribute("root", "label", "archived", "", 1, true);
        attribute("child", "relation", "template", "missingNote", 1);
        // Nor does what a user puts on their bookmarks or launch bar reach the notes there.
        for (const container of [ "lbBookmarks_alice", "lbVisibleLaunchers_alice" ]) {
            note(container);
            branch("child", container, 1);
            attribute(container, "label", "reminder", "", 1, true);
        }
        note("unsaved");
        new BBranch({ noteId: "child", parentNoteId: "unsaved", notePosition: 0, prefix: null,
            isExpanded: false, utcDateModified: date(1) } as BranchRow);
        attribute("unsaved", "label", "reminder", "", 1, true);

        expect(read("child").map(([ id ]) => id)).toEqual([ "attr0003" ]);
        expect(read("_hidden")).toEqual([]);
        expect(walkNoteAttributes("missing")).toBeNull();
    });

    it("is null for a note in a group of templates past its limits", () => {
        const ring = Array.from({ length: 51 }, (_, index) => `ring${index}`);
        for (const noteId of ring) {
            note(noteId);
        }
        for (const [ index, noteId ] of ring.entries()) {
            attribute(noteId, "relation", "template", ring[(index + 1) % ring.length], 1);
        }

        expect(walkNoteAttributes("ring0")).toBeNull();
    });

    it("reads a date that cannot be parsed as Infinity", () => {
        expect(readDateMs({ utcDateModified: "soon" })).toBe(Infinity);
        expect(readDateMs({ utcDateModified: null })).toBe(Infinity);
        expect(readDateMs({ utcDateModified: "2026-01-01 00:01:00.000Z" })).toBe(at(1));
    });
});

describe("generated graphs", () => {
    it.each(Array.from({ length: 300 }, (_, seed) => seed))(
        "match the earliest derivation of each attribute, seed %i", (seed) => {
        const noteIds = generateGraph(seed);
        const shared = createLabelWalkPass();
        for (const noteId of [ ...noteIds ].reverse()) {
            const expected = bruteForce(noteId);
            const alone = walkNoteAttributes(noteId);
            const fromShared = walkNoteAttributes(noteId, shared);
            expect(toMap(alone), `seed ${seed} note ${noteId}`).toEqual(expected);
            expect(toMap(fromShared), `seed ${seed} note ${noteId}, shared`).toEqual(expected);
        }
    });
});

describe("collectWalkInputs", () => {
    it("gives the notes, their parents and the targets of their relations, up to the root", () => {
        note("root");
        note("folder");
        note("search", "search");
        note("template");
        note("entry");
        branch("folder", "root", 0);
        branch("search", "root", 0);
        branch("entry", "folder", 0);
        branch("entry", "search", 0);
        attribute("entry", "relation", "template", "template", 0);
        attribute("entry", "relation", "inherit", "missing", 0);
        attribute("entry", "relation", "imageLink", "folder", 0);
        expect([ ...collectWalkInputs([ "entry" ]) ].sort())
            .toEqual([ "entry", "folder", "root", "template" ]);
        expect([ ...collectWalkInputs([ "missing" ]) ]).toEqual([ "missing" ]);
    });

    it("lists the cyclic groups that a pass met, and tells a note on no group", () => {
        note("root");
        note("a");
        note("b");
        note("c");
        for (const noteId of [ "a", "b", "c" ]) {
            branch(noteId, "root", 0);
        }
        attribute("a", "relation", "inherit", "b", 0);
        attribute("b", "relation", "inherit", "a", 0);
        const pass = createLabelWalkPass();
        walkNoteAttributes("a", pass);
        walkNoteAttributes("c", pass);
        expect(listWalkGroups(pass).map((members) => members.sort())).toEqual([ [ "a", "b" ] ]);
        expect([ isOnNoGroup(pass, "a"), isOnNoGroup(pass, "c"), isOnNoGroup(pass, "x") ])
            .toEqual([ false, true, false ]);
    });
});

function note(noteId: string, type: "text" | "search" = "text") {
    return new BNote({ noteId, title: noteId, type, mime: "text/html", isProtected: false,
        blobId: "" });
}

function branch(noteId: string, parentNoteId: string, minutes: number) {
    return new BBranch({ branchId: `${parentNoteId}_${noteId}`, noteId, parentNoteId,
        notePosition: 0, prefix: null, isExpanded: false, utcDateModified: date(minutes) });
}

function attribute(
    noteId: string, type: "label" | "relation", name: string, value: string, minutes: number,
    isInheritable = false
) {
    attributeCount++;
    return new BAttribute({
        attributeId: `attr${String(attributeCount).padStart(4, "0")}`, noteId, type, name, value,
        position: attributeCount, isInheritable, utcDateModified: date(minutes)
    });
}

function read(noteId: string, pass = createLabelWalkPass()) {
    return (walkNoteAttributes(noteId, pass) ?? [])
        .map(({ attribute, sinceMs }) => [ attribute.attributeId, sinceMs ] as const);
}

function toMap(list: ReachingAttribute[] | null) {
    return new Map((list ?? []).map(({ attribute, sinceMs }) =>
        [ attribute.attributeId, sinceMs ]));
}

function date(minutes: number) {
    return new Date(at(minutes)).toISOString().replace("T", " ");
}

function at(minutes: number) {
    return BASE + minutes * MINUTE;
}

/** Notes with branches that form no cycle, labels, and relations that can. Returns the IDs. */
function generateGraph(seed: number) {
    const random = createRandom(seed);
    const pick = <T>(values: readonly T[]) => values[Math.floor(random() * values.length)];
    const count = 2 + Math.floor(random() * 5);
    const noteIds = Array.from({ length: count }, (_, index) => `g${seed}n${index}`);
    for (const noteId of noteIds) {
        note(noteId);
    }
    for (const [ index, noteId ] of noteIds.entries()) {
        const parents = new Set<string>();
        for (let i = 0; index > 0 && i < 1 + Math.floor(random() * 2); i++) {
            parents.add(noteIds[Math.floor(random() * index)]);
        }
        for (const parentNoteId of parents) {
            branch(noteId, parentNoteId, Math.floor(random() * 12));
        }
        for (let i = Math.floor(random() * 4); i > 0; i--) {
            attribute(noteId, "label", pick([ "a", "b", "template" ]), "",
                Math.floor(random() * 12), random() < 0.5);
        }
        for (let i = Math.floor(random() * 3); i > 0; i--) {
            attribute(noteId, "relation", pick([ "template", "inherit" ]), pick(noteIds),
                Math.floor(random() * 12), random() < 0.5);
        }
    }
    return noteIds;
}

/**
 * The dates of design 6.1 by a plain iteration over every note until no date gets earlier: an
 * own attribute's date; a parent's date of an inheritable one after the branch; a template's date
 * of one that is not `#template` after the relation, which the note's own attributes and its
 * parents carry.
 */
function bruteForce(noteId: string) {
    const notes = Object.values(becca.notes);
    const passed = new Map(notes.map((current) => [ current.noteId, new Map<string, number>() ]));
    const all = new Map(notes.map((current) => [ current.noteId, new Map<string, number>() ]));
    const lower = (dates: Map<string, number> | undefined, id: string, ms: number) => {
        if (dates && ms < (dates.get(id) ?? Infinity)) {
            dates.set(id, ms);
            return true;
        }
        return false;
    };

    for (let isChanged = true; isChanged;) {
        isChanged = false;
        for (const current of notes) {
            const own = passed.get(current.noteId);
            const reached = all.get(current.noteId);
            for (const attribute of current.getOwnedAttributes()) {
                isChanged = lower(own, attribute.attributeId, readDateMs(attribute)) || isChanged;
            }
            for (const parentBranch of current.getParentBranches()) {
                for (const [ id, ms ] of all.get(parentBranch.parentNoteId) ?? []) {
                    if (becca.attributes[id].isInheritable
                        && parentBranch.parentNote?.type !== "search") {
                        isChanged = lower(own, id, Math.max(readDateMs(parentBranch), ms))
                            || isChanged;
                    }
                }
            }
            for (const [ id, ms ] of own ?? []) {
                isChanged = lower(reached, id, ms) || isChanged;
                const relation = becca.attributes[id];
                if (relation.type !== "relation"
                    || (relation.name !== "template" && relation.name !== "inherit")) {
                    continue;
                }
                for (const [ templateId, templateMs ] of all.get(relation.value) ?? []) {
                    const { type, name } = becca.attributes[templateId];
                    if (type !== "label" || (name !== "template" && name !== "workspaceTemplate")) {
                        isChanged = lower(reached, templateId, Math.max(ms, templateMs))
                            || isChanged;
                    }
                }
            }
        }
    }
    return all.get(noteId);
}

/** Mulberry32: a small seeded generator, so that a failing case can be run again. */
function createRandom(seed: number) {
    let state = seed + 0x9e3779b9;
    return () => {
        state = (state + 0x6d2b79f5) | 0;
        let value = Math.imul(state ^ (state >>> 15), 1 | state);
        value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
        return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    };
}
