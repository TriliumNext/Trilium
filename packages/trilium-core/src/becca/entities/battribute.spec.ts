import { describe, expect, it, vi } from "vitest";

import { getContext } from "../../services/context.js";
import noteService from "../../services/notes.js";
import reminderHooks from "../../services/reminders/hooks.js";
import { getSql } from "../../services/sql/index.js";
import { randomString } from "../../services/utils/index.js";
import becca from "../becca.js";
import BAttribute, { REMINDER_WRITE } from "./battribute.js";
import BNote from "./bnote.js";

let counter = 0;

/** Creates a fresh text note under root in the real in-memory DB. */
function createNote(): BNote {
    counter++;
    return getContext().init(() =>
        noteService.createNewNote({
            parentNoteId: "root",
            title: `battribute-spec-${counter}`,
            content: "<p>hello</p>",
            type: "text"
        }).note
    );
}

describe("BAttribute", () => {
    describe("init", () => {
        it("creates a skeleton note when the owner noteId is not yet in becca", () => {
            const skeletonNoteId = `skeleton-${randomString(8)}`;
            expect(skeletonNoteId in becca.notes).toBe(false);

            const attr = new BAttribute({
                attributeId: `attr-${randomString(8)}`,
                noteId: skeletonNoteId,
                type: "label",
                name: "x",
                value: "",
                position: 0,
                isInheritable: false
            });

            const skeleton = becca.getNote(skeletonNoteId);
            expect(skeleton).not.toBeNull();
            expect(skeleton?.ownedAttributes).toContain(attr);
        });

        it("registers a relation against its target note's targetRelations", () => {
            const owner = createNote();
            const target = createNote();

            const attr = new BAttribute({
                attributeId: `attr-${randomString(8)}`,
                noteId: owner.noteId,
                type: "relation",
                name: "myrel",
                value: target.noteId,
                position: 0,
                isInheritable: false
            });

            expect(target.targetRelations).toContain(attr);
        });
    });

    describe("validate", () => {
        it("throws on an invalid attribute type", () => {
            const owner = createNote();
            const attr = new BAttribute({
                attributeId: `attr-${randomString(8)}`,
                noteId: owner.noteId,
                type: "bogus" as never,
                name: "x",
                value: "",
                position: 0,
                isInheritable: false
            });

            expect(() => attr.validate()).toThrow();
        });

        it("throws on an empty name", () => {
            const owner = createNote();
            const attr = new BAttribute({
                attributeId: `attr-${randomString(8)}`,
                noteId: owner.noteId,
                type: "label",
                name: "   ",
                value: "",
                position: 0,
                isInheritable: false
            });

            expect(() => attr.validate()).toThrow();
        });

        it("throws when a relation targets a non-existent note", () => {
            const owner = createNote();
            const attr = new BAttribute({
                attributeId: `attr-${randomString(8)}`,
                noteId: owner.noteId,
                type: "relation",
                name: "myrel",
                value: `does-not-exist-${randomString(8)}`,
                position: 0,
                isInheritable: false
            });

            expect(() => attr.validate()).toThrow();
        });

        it("passes for a valid label", () => {
            const owner = createNote();
            const attr = new BAttribute({
                attributeId: `attr-${randomString(8)}`,
                noteId: owner.noteId,
                type: "label",
                name: "valid",
                value: "v",
                position: 0,
                isInheritable: false
            });

            expect(() => attr.validate()).not.toThrow();
        });
    });

    describe("a first save that fails", () => {
        it("takes the attribute back off its note, so the note can still be deleted", () => {
            const owner = createNote();
            const target = createNote();

            getContext().init(() => {
                const label = new BAttribute({
                    noteId: owner.noteId, type: "label", name: "", value: "x"
                });
                expect(owner.ownedAttributes).toContain(label);
                expect(() => label.save()).toThrow(/Invalid empty name/);

                const relation = new BAttribute({
                    noteId: owner.noteId, type: "relation", name: "reminder:state",
                    value: target.noteId
                });
                expect(() => relation.save()).toThrow(/only the reminder code/);

                expect(owner.ownedAttributes).toEqual([]);
                expect(owner.getAttributes()).toEqual([]);
                expect(target.targetRelations).toEqual([]);
                expect(becca.findAttributes("label", "")).toEqual([]);
                expect(becca.findAttributes("relation", "reminder:state")).toEqual([]);

                owner.deleteNote();
            });
            expect(becca.getNote(owner.noteId)).toBeNull();
        });

        it("leaves nothing behind when the write fails after the attribute got its id", () => {
            const owner = createNote();
            const take = vi.spyOn(reminderHooks, "takeAttributeWrite")
                .mockImplementation(() => {
                    throw new Error("boom");
                });
            const label = new BAttribute({
                noteId: owner.noteId, type: "label", name: "failing name", value: "x"
            });
            try {
                getContext().init(() => {
                    expect(() => label.save()).toThrow("boom");
                });
            } finally {
                take.mockRestore();
            }

            expect(label.attributeId).toBeTruthy();
            expect(label.name).toBe("failing_name");
            expect(becca.getAttribute(label.attributeId)).toBeNull();
            expect(owner.ownedAttributes).toEqual([]);
            expect(becca.findAttributes("label", "failing name")).toEqual([]);
            expect(becca.findAttributes("label", "failing_name")).toEqual([]);
            expect(getSql().getValue("SELECT 1 FROM attributes WHERE attributeId = ?",
                [ label.attributeId ])).toBeFalsy();
        });

        it("puts the attribute back on its note once a later save succeeds", () => {
            const owner = createNote();

            const label = getContext().init(() => {
                const attr = new BAttribute({
                    noteId: owner.noteId, type: "label", name: "", value: "x"
                });
                expect(() => attr.save()).toThrow(/Invalid empty name/);
                attr.name = "fixed";
                return attr.save();
            });

            expect(owner.ownedAttributes).toEqual([ label ]);
            expect(owner.getLabelValue("fixed")).toBe("x");
            expect(becca.findAttributes("label", "fixed")).toContain(label);
            expect(becca.getAttribute(label.attributeId)).toBe(label);
        });

        it("keeps a virtual attribute, which has no stored row, when saving it is refused", () => {
            const owner = createNote();
            const attributeId = `v_attr-${randomString(8)}`;
            const label = new BAttribute({
                attributeId, noteId: owner.noteId, type: "label", name: "virtualLabel", value: "x"
            });
            label.isVirtual = true;

            try {
                label.position = 10;
                expect(() => getContext().init(() => label.save())).toThrow(/virtual entity/);

                expect(owner.ownedAttributes).toContain(label);
                expect(becca.getAttribute(attributeId)).toBe(label);
                expect(becca.findAttributes("label", "virtualLabel")).toContain(label);
            } finally {
                owner.ownedAttributes = owner.ownedAttributes.filter((attr) => attr !== label);
                becca.attributeIndex["label-virtuallabel"]?.delete(label);
                delete becca.attributes[attributeId];
                owner.invalidateThisCache();
            }
        });

        it("keeps an attribute that is already stored when saving a change to it fails", () => {
            const owner = createNote();

            getContext().init(() => {
                const label = owner.addLabel("kept", "x");
                label.name = "";
                expect(() => label.save()).toThrow(/Invalid empty name/);
                expect(owner.ownedAttributes).toContain(label);
                expect(becca.getAttribute(label.attributeId)).toBe(label);
            });
        });
    });

    describe("isAffectingSubtree", () => {
        it("is true for an inheritable label", () => {
            const owner = createNote();
            const attr = new BAttribute({
                attributeId: `attr-${randomString(8)}`,
                noteId: owner.noteId,
                type: "label",
                name: "inh",
                value: "",
                position: 0,
                isInheritable: true
            });

            expect(attr.isAffectingSubtree).toBe(true);
        });

        it("is true for a template relation", () => {
            const owner = createNote();
            const target = createNote();
            const attr = new BAttribute({
                attributeId: `attr-${randomString(8)}`,
                noteId: owner.noteId,
                type: "relation",
                name: "template",
                value: target.noteId,
                position: 0,
                isInheritable: false
            });

            expect(attr.isAffectingSubtree).toBe(true);
        });

        it("is false for a plain non-inheritable label", () => {
            const owner = createNote();
            const attr = new BAttribute({
                attributeId: `attr-${randomString(8)}`,
                noteId: owner.noteId,
                type: "label",
                name: "plain",
                value: "",
                position: 0,
                isInheritable: false
            });

            expect(attr.isAffectingSubtree).toBe(false);
        });
    });

    describe("targetNoteId", () => {
        it("returns the value for a relation", () => {
            const owner = createNote();
            const target = createNote();
            const attr = new BAttribute({
                attributeId: `attr-${randomString(8)}`,
                noteId: owner.noteId,
                type: "relation",
                name: "myrel",
                value: target.noteId,
                position: 0,
                isInheritable: false
            });

            expect(attr.targetNoteId).toBe(target.noteId);
        });

        it("returns undefined for a label", () => {
            const owner = createNote();
            const attr = new BAttribute({
                attributeId: `attr-${randomString(8)}`,
                noteId: owner.noteId,
                type: "label",
                name: "lbl",
                value: "v",
                position: 0,
                isInheritable: false
            });

            expect(attr.targetNoteId).toBeUndefined();
        });
    });

    describe("isAutoLink", () => {
        it("is true for an internalBookmark label", () => {
            const owner = createNote();
            const attr = new BAttribute({
                attributeId: `attr-${randomString(8)}`,
                noteId: owner.noteId,
                type: "label",
                name: "internalBookmark",
                value: "",
                position: 0,
                isInheritable: false
            });

            expect(attr.isAutoLink()).toBe(true);
        });

        it("is true for an internalLink relation", () => {
            const owner = createNote();
            const target = createNote();
            const attr = new BAttribute({
                attributeId: `attr-${randomString(8)}`,
                noteId: owner.noteId,
                type: "relation",
                name: "internalLink",
                value: target.noteId,
                position: 0,
                isInheritable: false
            });

            expect(attr.isAutoLink()).toBe(true);
        });

        it("is false for a plain label", () => {
            const owner = createNote();
            const attr = new BAttribute({
                attributeId: `attr-${randomString(8)}`,
                noteId: owner.noteId,
                type: "label",
                name: "plain",
                value: "",
                position: 0,
                isInheritable: false
            });

            expect(attr.isAutoLink()).toBe(false);
        });

        it("is false when the type is neither label nor relation", () => {
            const owner = createNote();
            const attr = new BAttribute({
                attributeId: `attr-${randomString(8)}`,
                noteId: owner.noteId,
                type: "label",
                name: "plain",
                value: "",
                position: 0,
                isInheritable: false
            });

            // Force an out-of-band type so neither the relation nor the label
            // branch matches, hitting the final fallthrough return.
            attr.type = "bogus" as never;

            expect(attr.isAutoLink()).toBe(false);
        });
    });

    describe("getNote", () => {
        it("returns the owner note when present", () => {
            const owner = createNote();
            const attr = new BAttribute({
                attributeId: `attr-${randomString(8)}`,
                noteId: owner.noteId,
                type: "label",
                name: "lbl",
                value: "",
                position: 0,
                isInheritable: false
            });

            expect(attr.getNote().noteId).toBe(owner.noteId);
        });

        it("throws when the owner note is missing from becca", () => {
            const owner = createNote();
            const attr = new BAttribute({
                attributeId: `attr-${randomString(8)}`,
                noteId: owner.noteId,
                type: "label",
                name: "lbl",
                value: "",
                position: 0,
                isInheritable: false
            });

            // Point the attribute at a noteId that does not exist in becca.
            attr.noteId = `gone-${randomString(8)}`;

            expect(() => attr.getNote()).toThrow();
        });
    });

    describe("getTargetNote", () => {
        it("throws when the attribute is not a relation", () => {
            const owner = createNote();
            const attr = new BAttribute({
                attributeId: `attr-${randomString(8)}`,
                noteId: owner.noteId,
                type: "label",
                name: "lbl",
                value: "",
                position: 0,
                isInheritable: false
            });

            expect(() => attr.getTargetNote()).toThrow();
        });

        it("returns null for a relation with an empty value", () => {
            const owner = createNote();
            const attr = new BAttribute({
                attributeId: `attr-${randomString(8)}`,
                noteId: owner.noteId,
                type: "relation",
                name: "myrel",
                value: "",
                position: 0,
                isInheritable: false
            });

            expect(attr.getTargetNote()).toBeNull();
        });

        it("returns the target note for a relation with a value", () => {
            const owner = createNote();
            const target = createNote();
            const attr = new BAttribute({
                attributeId: `attr-${randomString(8)}`,
                noteId: owner.noteId,
                type: "relation",
                name: "myrel",
                value: target.noteId,
                position: 0,
                isInheritable: false
            });

            expect(attr.getTargetNote()?.noteId).toBe(target.noteId);
        });
    });

    describe("isDefinition / getDefinition / getDefinedName", () => {
        it("recognises a label-definition and parses its defined name and definition", () => {
            const owner = createNote();
            const attr = new BAttribute({
                attributeId: `attr-${randomString(8)}`,
                noteId: owner.noteId,
                type: "label",
                name: "label:foo",
                value: "promoted,single,text",
                position: 0,
                isInheritable: false
            });

            expect(attr.isDefinition()).toBe(true);
            expect(attr.getDefinedName()).toBe("foo");

            const def = attr.getDefinition();
            expect(def.isPromoted).toBe(true);
            expect(def.multiplicity).toBe("single");
            expect(def.labelType).toBe("text");
        });

        it("recognises a relation-definition and parses its defined name", () => {
            const owner = createNote();
            const attr = new BAttribute({
                attributeId: `attr-${randomString(8)}`,
                noteId: owner.noteId,
                type: "label",
                name: "relation:bar",
                value: "",
                position: 0,
                isInheritable: false
            });

            expect(attr.isDefinition()).toBe(true);
            expect(attr.getDefinedName()).toBe("bar");
        });

        it("treats a plain label as not a definition and leaves the name unchanged", () => {
            const owner = createNote();
            const attr = new BAttribute({
                attributeId: `attr-${randomString(8)}`,
                noteId: owner.noteId,
                type: "label",
                name: "plain",
                value: "",
                position: 0,
                isInheritable: false
            });

            expect(attr.isDefinition()).toBe(false);
            expect(attr.getDefinedName()).toBe("plain");
        });

        it("treats a definition prefix without a name as not a definition", () => {
            const owner = createNote();
            const makeAttr = (name: string) => new BAttribute({
                attributeId: `attr-${randomString(8)}`,
                noteId: owner.noteId,
                type: "label",
                name,
                value: "promoted,single,text",
                position: 0,
                isInheritable: false
            });

            expect(makeAttr("label:").isDefinition()).toBe(false);
            expect(makeAttr("relation:").isDefinition()).toBe(false);
        });
    });

    describe("the labels of the reminder service", () => {
        it("are auto links, which the attribute editor neither shows nor deletes", () => {
            const owner = createNote();
            const attributeOf = (type: "label" | "relation", name: string) => new BAttribute({
                attributeId: `attr-${randomString(8)}`, noteId: owner.noteId, type, name,
                value: owner.noteId, position: 0, isInheritable: false
            });

            for (const name of [ "reminder:state", "reminder:activated", "reminder:mark" ]) {
                expect(attributeOf("label", name).isAutoLink(), name).toBe(true);
                expect(attributeOf("relation", name).isAutoLink(), name).toBe(true);
            }
            expect(attributeOf("label", "reminder").isAutoLink()).toBe(false);
        });

        it("are saved by the reminder code alone, also when a save renames one in place", () => {
            const note = createNote();
            const rowOf = (attributeId: string) => getSql().getRowOrNull<{ name: string }>(
                "SELECT name FROM attributes WHERE attributeId = ?", [ attributeId ]);

            getContext().init(() => {
                const state = new BAttribute({
                    noteId: note.noteId, type: "label", name: "reminder:state", value: "x"
                });
                expect(() => state.save()).toThrow(/only the reminder code/);
                expect(state.attributeId).toBeUndefined();

                const plain = note.addLabel("plain");
                plain.name = "Reminder:Mark";
                expect(() => plain.save()).toThrow(/only the reminder code/);
                expect(rowOf(plain.attributeId)).toEqual({ name: "plain" });

                state.save({ writer: REMINDER_WRITE });
                expect(rowOf(state.attributeId)).toEqual({ name: "reminder:state" });
                state.name = "plain";
                expect(() => state.save()).toThrow(/only the reminder code/);
                expect(rowOf(state.attributeId)).toEqual({ name: "reminder:state" });

                const nameless = new BAttribute();
                Object.assign(nameless, { noteId: note.noteId, type: "label" });
                expect(() => nameless.save()).toThrow(/Invalid empty name/);
            });
        });

        it("are saved under a date that the caller gives, as any label is", () => {
            const note = createNote();
            const date = "2026-12-04 10:00:00.001Z";

            const label = getContext().init(() => {
                const plain = note.addLabel("dated");
                plain.value = "changed";
                return plain.save({ utcDateModified: date });
            });

            expect(label.utcDateModified).toBe(date);
            expect(getSql().getValue("SELECT utcDateModified FROM attributes WHERE attributeId = ?",
                [ label.attributeId ])).toBe(date);
            expect(getSql().getValue(/*sql*/`SELECT utcDateChanged FROM entity_changes
                WHERE entityName = 'attributes' AND entityId = ?`, [ label.attributeId ]))
                .toBe(date);
        });
    });

    describe("a local write", () => {
        it("hands the reminder service the stored row and the new one", () => {
            const note = createNote();
            const take = vi.spyOn(reminderHooks, "takeAttributeWrite");
            try {
                const label = getContext().init(() => new BAttribute({
                    noteId: note.noteId, type: "label", name: "startDate", value: "2026-12-14"
                }).save());
                expect(take).toHaveBeenLastCalledWith(null,
                    expect.objectContaining({ name: "startDate", value: "2026-12-14" }));

                getContext().init(() => {
                    label.name = "dueDate";
                    label.save();
                });
                expect(take).toHaveBeenLastCalledWith(
                    expect.objectContaining({ name: "startDate" }),
                    expect.objectContaining({ name: "dueDate" }));

                getContext().init(() => label.markAsDeleted());
                expect(take).toHaveBeenLastCalledWith(
                    expect.objectContaining({ name: "dueDate" }), null);

                // The labels of a note that is being deleted go with the note.
                const calls = take.mock.calls.length;
                getContext().init(() => {
                    new BAttribute({ noteId: note.noteId, type: "label", name: "startDate",
                        value: "2026-12-15" }).save();
                    note.deleteNote();
                });
                expect(take).toHaveBeenCalledTimes(calls + 1);
            } finally {
                take.mockRestore();
            }
        });
    });
});
