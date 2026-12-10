import { describe, expect, it } from "vitest";

import {
    EVENT_TREE_FIXTURES,
    type FixtureAttribute,
    type FixtureNote
} from "./event_date_fixtures.js";
import {
    createLabelReader,
    createWalkPass,
    walkAttributes,
    WALK_GROUP_MAX_NOTES,
    type WalkNote
} from "./label_order.js";

describe("walkAttributes", () => {
    it("gives own attributes by position and ID, then parents by branch ID, then templates", () => {
        const notes = [
            note("event", [ parent("pTwo", "b2"), parent("pOne", "b1") ], [
                label("own2", "x", "2", 1),
                label("own1", "x", "1", 1),
                label("own0", "y", "0", 0),
                relation("toTemplate", "template", "tpl", 5)
            ]),
            note("pOne", [], [
                label("one", "x", "one", 0, true),
                relation("passedTemplate", "inherit", "tplTwo", 1, true),
                label("onePrivate", "x", "private", 2)
            ]),
            note("pTwo", [], [ label("two", "x", "two", 0, true) ]),
            note("tpl", [], [
                label("marker", "template", "", 0),
                label("workspaceMarker", "workspaceTemplate", "", 1),
                label("fromTemplate", "z", "t", 2),
                label("passedOn", "w", "t", 3, true)
            ]),
            note("tplTwo", [], [ label("fromSecond", "z", "t2", 0) ]),
            note("child", [ parent("event", "b3") ], [])
        ];

        for (const isReversed of [ false, true ]) {
            const graph = createGraph(notes, isReversed);
            expect(ids(walkAttributes(graph.get("event")))).toEqual([
                "own0", "own1", "own2", "toTemplate", "one", "passedTemplate", "two",
                "fromTemplate", "passedOn", "fromSecond"
            ]);
            // A template's attribute that is not inheritable stays with the note that takes it,
            // and an inheritable relation makes the child take its template itself.
            expect(ids(walkAttributes(graph.get("child")))).toEqual([
                "one", "passedTemplate", "two", "passedOn", "fromSecond"
            ]);
        }
    });

    it("gives the root and the hidden root nothing from above, and skips a missing target", () => {
        const missingTarget = relation("gone", "template", "missing", 0);
        const notes = [
            note("above", [], [ label("fromAbove", "x", "", 0, true) ]),
            note("root", [ parent("above", "b1") ], [ label("rootLabel", "x", "", 0) ]),
            note("_hidden", [ parent("above", "b2") ], [ missingTarget ])
        ];
        const graph = createGraph(notes);
        expect(ids(walkAttributes(graph.get("root")))).toEqual([ "rootLabel" ]);
        expect(ids(walkAttributes(graph.get("_hidden")))).toEqual([ "gone" ]);
    });

    it("reads the start of each tree fixture, whatever the order of arrival and reading", () => {
        for (const fixture of EVENT_TREE_FIXTURES) {
            for (const isReversed of [ false, true ]) {
                const graph = createGraph(fixture.notes, isReversed);
                const noteIds = Object.keys(fixture.startDates);
                const pass = createWalkPass<FixtureAttribute>();
                for (const noteId of isReversed ? noteIds.slice().reverse() : noteIds) {
                    const attributes = walkAttributes(graph.get(noteId), pass) ?? [];
                    expect(createLabelReader(attributes)("startDate"), `${fixture.name}, ${noteId}`)
                        .toBe(fixture.startDates[noteId]);
                }
            }
        }
    });

    it("gives each note of a group what reaches it through the parents and templates", () => {
        // `b` is a child of `a`, and `a` takes `b` as template; `c` lies outside and gives to both.
        const notes = [
            note("a", [ parent("c", "b0") ], [
                relation("aToB", "template", "b", 0),
                relation("aToBAgain", "inherit", "b", 1),
                relation("aToD", "template", "d", 2),
                label("aShared", "x", "a", 3, true),
                label("aPrivate", "x", "a", 4)
            ]),
            note("b", [ parent("a", "b1") ], [
                label("bMarker", "template", "", 0),
                label("bLabel", "y", "b", 1)
            ]),
            note("c", [], [ label("cShared", "z", "c", 0, true) ]),
            note("d", [], [ label("dLabel", "w", "d", 0) ])
        ];
        const graph = createGraph(notes);
        expect(ids(walkAttributes(graph.get("a")))).toEqual([
            "aToB", "aToBAgain", "aToD", "aShared", "aPrivate", "cShared", "bLabel", "dLabel"
        ]);
        expect(ids(walkAttributes(graph.get("b"))))
            .toEqual([ "bMarker", "bLabel", "aShared", "cShared" ]);
    });

    it("holds the set that a plain iteration gives, in one order, for generated graphs", () => {
        let cyclicGraphs = 0;
        for (let seed = 1; seed <= 600; seed++) {
            const random = createRandom(seed);
            const notes = createRandomGraph(random, 6 + Math.floor(random() * 20));
            const expected = getReferenceSets(notes);
            const graph = createGraph(notes);
            const reversed = createGraph(notes, true);
            const shared = createWalkPass<FixtureAttribute>();
            const order = notes.map((entry) => entry.noteId).sort(() => random() - 0.5);

            for (const noteId of order) {
                const list = walkAttributes(graph.get(noteId)) ?? [];
                const own = notes.find((entry) => entry.noteId === noteId)?.attributes ?? [];
                expect(new Set(ids(list)), `seed ${seed}, ${noteId}`).toEqual(expected.get(noteId));
                expect(new Set(ids(list).slice(0, own.length))).toEqual(new Set(ids(own)));
                expect(ids(walkAttributes(graph.get(noteId), shared))).toEqual(ids(list));
                expect(ids(walkAttributes(reversed.get(noteId)))).toEqual(ids(list));
            }
            if ([ ...shared.groups.values() ].some((group) => group !== null)) {
                cyclicGraphs++;
            }
        }
        expect(cyclicGraphs).toBeGreaterThan(400);
    });

    it("reads a group within its limits, and no note that takes from a group past them", () => {
        const twelve = createGraph(createCompleteGraph(12));
        expect(walkAttributes(twelve.get("t000"))).toHaveLength(12 + 12 * 11);
        expect(walkAttributes(createGraph(createCompleteGraph(13)).get("t000"))).toBeNull();

        expect(WALK_GROUP_MAX_NOTES).toBe(50);
        expect(walkAttributes(createGraph(createRing(50)).get("r0000"))).toHaveLength(100);

        const tooLarge = [
            ...createRing(51),
            note("child", [ parent("r0000", "b1") ], [ label("own", "x", "", 0) ]),
            note("consumer", [], [ relation("toRing", "template", "r0001", 0) ])
        ];
        const graph = createGraph(tooLarge);
        const pass = createWalkPass<FixtureAttribute>();
        expect(walkAttributes(graph.get("child"), pass)).toBeNull();
        expect(walkAttributes(graph.get("consumer"), pass)).toBeNull();
        expect(walkAttributes(graph.get("r0050"), pass)).toBeNull();
    });

    it("stops a group at its limits wherever its offers come from", () => {
        const many = (prefix: string, isInheritable = false) => Array.from({ length: 20_001 },
            (_, index) => label(`${prefix}${index}`, "x", "", index, isInheritable));
        const pair = (aExtra: FixtureAttribute[], aParents: Parent[] = []) => [
            note("a", aParents, [ relation("aToB", "template", "b", 0), ...aExtra ]),
            note("b", [], [ relation("bToA", "template", "a", 0) ])
        ];
        const cases: FixtureNote[][] = [
            pair(many("own")),
            [ ...pair([], [ parent("big", "b1") ]), note("big", [], many("big", true)) ],
            [ ...pair([ relation("aToBig", "template", "big", 1) ]), note("big", [], many("big")) ],
            [ ...pair([], [ parent("r0000", "b1") ]), ...createRing(51) ],
            [ ...pair([ relation("aToRing", "template", "r0000", 1) ]), ...createRing(51) ]
        ];
        for (const notes of cases) {
            const graph = createGraph(notes);
            expect(walkAttributes(graph.get("a"))).toBeNull();
            expect(walkAttributes(graph.get("b"))).toBeNull();
        }
    });

    it("reads each note of a ladder of clones once, with a pass and without one", () => {
        const notes = [ note("top", [], [ label("topLabel", "x", "", 0, true) ]) ];
        let parents = [ parent("top", "t") ];
        for (let level = 1; level <= 22; level++) {
            notes.push(note(`a${level}`, parents, []), note(`b${level}`, parents, []));
            parents = [ parent(`a${level}`, `ba${level}`), parent(`b${level}`, `bb${level}`) ];
        }
        notes.push(note("leaf", parents, []));

        const withoutPass = createGraph(notes);
        expect(ids(walkAttributes(withoutPass.get("leaf")))).toEqual([ "topLabel" ]);
        expect(withoutPass.getReads()).toBe(46);

        const withPass = createGraph(notes);
        const pass = createWalkPass<FixtureAttribute>();
        expect(ids(walkAttributes(withPass.get("leaf"), pass))).toEqual([ "topLabel" ]);
        expect(ids(walkAttributes(withPass.get("a3"), pass))).toEqual([ "topLabel" ]);
        expect(withPass.getReads()).toBe(46);
    });
});

describe("createLabelReader", () => {
    it("reads the first label of a name, and no relation", () => {
        const read = createLabelReader([
            relation("rel", "due", "someNote", 0),
            label("first", "due", "2026-12-16", 1),
            label("second", "due", "2026-12-17", 2),
            label("empty", "note", "", 3)
        ]);
        expect(read("due")).toBe("2026-12-16");
        expect(read("note")).toBe("");
        expect(read("missing")).toBeNull();
    });
});

type Parent = FixtureNote["parents"][number];

/**
 * Gives notes to the walk as Becca and Froca do, in the order of arrival or reversed, and counts
 * the reads of own attributes.
 */
function createGraph(notes: FixtureNote[], isReversed = false) {
    const byId = new Map(notes.map((entry) => [ entry.noteId, entry ]));
    let reads = 0;
    const ordered = <T>(items: T[]) => (isReversed ? items.slice().reverse() : items.slice());
    const get = (noteId: string): WalkNote<FixtureAttribute> => {
        const entry = byId.get(noteId);
        if (!entry) {
            throw new Error(`No note ${noteId}`);
        }
        return {
            noteId,
            getOwnedAttributes: () => {
                reads++;
                return ordered(entry.attributes);
            },
            getParents: () => ordered(entry.parents).map((item) =>
                ({ branchId: item.branchId, note: get(item.noteId) })),
            getTarget: (targetId) => (byId.has(targetId) ? get(targetId) : null)
        };
    };
    return { get, getReads: () => reads };
}

/** The least sets of the three ways, by iterating over all notes until nothing grows. */
function getReferenceSets(notes: FixtureNote[]) {
    const byId = new Map(notes.map((entry) => [ entry.noteId, entry ]));
    const attributes = new Map(notes.flatMap((entry) =>
        entry.attributes.map((attribute) => [ attribute.attributeId, attribute ] as const)));
    const sets = new Map(notes.map((entry) => [ entry.noteId, new Set<string>() ]));
    let hasGrown = true;
    while (hasGrown) {
        hasGrown = false;
        for (const entry of notes) {
            const passed = new Set(ids(entry.attributes));
            for (const { noteId } of entry.parents) {
                for (const id of sets.get(noteId) ?? []) {
                    if (attributes.get(id)?.isInheritable) {
                        passed.add(id);
                    }
                }
            }
            const all = new Set(passed);
            for (const id of passed) {
                const attribute = attributes.get(id);
                const isTemplate = attribute?.type === "relation"
                    && (attribute.name === "template" || attribute.name === "inherit");
                if (attribute && isTemplate && byId.has(attribute.value)) {
                    for (const fromTemplate of sets.get(attribute.value) ?? []) {
                        const name = attributes.get(fromTemplate)?.name;
                        const isMarker = attributes.get(fromTemplate)?.type === "label"
                            && (name === "template" || name === "workspaceTemplate");
                        if (!isMarker) {
                            all.add(fromTemplate);
                        }
                    }
                }
            }
            if (all.size !== sets.get(entry.noteId)?.size) {
                sets.set(entry.noteId, all);
                hasGrown = true;
            }
        }
    }
    return sets;
}

function createRandomGraph(random: () => number, size: number): FixtureNote[] {
    const noteIds = createIds("n", size, 3);
    let sequence = 0;
    const notes = noteIds.map((noteId, index): FixtureNote => {
        const parents: Parent[] = [];
        for (let count = index > 0 ? 1 + Math.floor(random() * 2) : 0; count > 0; count--) {
            const parentId = noteIds[Math.floor(random() * index)];
            if (!parents.some((item) => item.noteId === parentId)) {
                parents.push(parent(parentId, `b${noteId}${parentId}`));
            }
        }
        const attributes = Array.from({ length: Math.floor(random() * 3) }, (_, position) => {
            const name = pickLabelName(random);
            return label(`a${sequence++}`, name, `${noteId}-${position}`, Math.floor(random() * 30),
                random() < 0.5);
        });
        return note(noteId, parents, attributes);
    });
    for (const entry of notes) {
        for (let count = random() < 0.4 ? 1 + Math.floor(random() * 2) : 0; count > 0; count--) {
            const name = random() < 0.7 ? "template" : "inherit";
            const target = noteIds[Math.floor(random() * size)];
            entry.attributes.push(relation(`a${sequence++}`, name, target,
                Math.floor(random() * 30), random() < 0.4));
        }
    }
    return notes;
}

/** Notes that each take all the others as template, with one inheritable label each. */
function createCompleteGraph(size: number): FixtureNote[] {
    const noteIds = createIds("t", size, 3);
    return noteIds.map((noteId) => note(noteId, [], [
        label(`${noteId}x`, "x", noteId, 0, true),
        ...noteIds.filter((other) => other !== noteId)
            .map((other) => relation(`${noteId}to${other}`, "template", other, 10))
    ]));
}

/** Notes that each take the next as template, the last the first. */
function createRing(size: number): FixtureNote[] {
    const noteIds = createIds("r", size, 4);
    return noteIds.map((noteId, index) => note(noteId, [], [
        label(`${noteId}x`, "x", noteId, 0),
        relation(`${noteId}next`, "template", noteIds[(index + 1) % size], 10)
    ]));
}

/** Note IDs that sort as numbered: `n000`, `n001` and on. */
function createIds(prefix: string, size: number, width: number) {
    return Array.from({ length: size }, (_, index) =>
        `${prefix}${String(index).padStart(width, "0")}`);
}

/** Mostly `due` and `x`, and now and then the `template` marker. */
function pickLabelName(random: () => number) {
    if (random() < 0.1) {
        return "template";
    }
    return random() < 0.5 ? "due" : "x";
}

/** A seeded generator, so that a failing graph can be built again from its seed. */
function createRandom(seed: number) {
    let state = seed >>> 0;
    return () => {
        state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
        return state / 2 ** 32;
    };
}

function note(noteId: string, parents: Parent[], attributes: FixtureAttribute[]): FixtureNote {
    return { noteId, parents, attributes };
}

function parent(noteId: string, branchId: string): Parent {
    return { noteId, branchId };
}

function label(
    attributeId: string, name: string, value: string, position: number, isInheritable = false
): FixtureAttribute {
    return { attributeId, type: "label", name, value, position, isInheritable };
}

function relation(
    attributeId: string, name: string, value: string, position: number, isInheritable = false
): FixtureAttribute {
    return { attributeId, type: "relation", name, value, position, isInheritable };
}

function ids(attributes: readonly FixtureAttribute[] | null) {
    return (attributes ?? []).map((attribute) => attribute.attributeId);
}
