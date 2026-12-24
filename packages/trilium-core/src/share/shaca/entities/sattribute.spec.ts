import { beforeEach, describe, expect, it, vi } from "vitest";

import * as scriptTrust from "../../../services/script_trust.js";
import { buildShareNote } from "../../../test/shaca_mocking.js";
import shaca from "../shaca.js";
import SAttribute from "./sattribute.js";

describe("SAttribute", () => {
    beforeEach(() => {
        shaca.reset();
    });

    it("registers itself on its note, its target and the share-wide labels", () => {
        const owner = buildShareNote({
            id: "owner",
            children: [ { id: "image" }, { id: "visible" } ]
        });
        const target = buildShareNote({ id: "target" });
        const add = (id: string, type: string, name: string, value: string) =>
            new SAttribute([ id, "owner", type, name, value, false, 0 ]);

        const relation = add("rel", "relation", "related", "target");
        expect(owner.ownedAttributes).toContain(relation);
        expect(shaca.getAttribute("rel")).toBe(relation);
        expect(target.getTargetRelations()).toEqual([ relation ]);

        add("img", "relation", "imageLink", "image");
        add("ext", "relation", "imageLink", "target");
        expect(owner.getVisibleChildNotes().map((note) => note.noteId)).toEqual([ "visible" ]);

        add("blankAlias", "label", "shareAlias", "  ");
        expect(shaca.aliasToNote).toEqual({});
        add("alias", "label", "shareAlias", " my-alias ");
        expect(shaca.aliasToNote).toEqual({ "my-alias": owner });

        expect(shaca.shareRootNote).toBeNull();
        expect(shaca.shareIndexEnabled).toBe(false);
        add("root", "label", "shareRoot", "");
        add("index", "label", "shareIndex", "");
        expect(shaca.shareRootNote).toBe(owner);
        expect(shaca.shareIndexEnabled).toBe(true);
    });

    it("gives an alias to the note that only admins can edit, and the share-wide labels to it alone", () => {
        const [ member, admin ] = [ "member", "admin" ].map((id) => buildShareNote({ id }));
        const canOnlyAdminsEdit = vi.spyOn(scriptTrust, "canOnlyAdminsEdit")
            .mockImplementation((noteId) => noteId === "admin");
        const add = (id: string, noteId: string, name: string, value: string, date: string) =>
            new SAttribute([ id, noteId, "label", name, value, false, 0, date ]);

        add("m1", "member", "shareAlias", "docs", "2026-01-01");
        expect(shaca.aliasToNote.docs).toBe(member);
        add("a1", "admin", "shareAlias", "docs", "2026-02-01");
        add("m2", "member", "shareAlias", "docs", "2025-01-01");
        expect(shaca.aliasToNote.docs).toBe(admin);

        add("m3", "member", "shareRoot", "", "2026-01-01");
        add("m4", "member", "shareIndex", "", "2026-01-01");
        expect([ shaca.shareRootNote, shaca.shareIndexEnabled ]).toEqual([ null, false ]);
        canOnlyAdminsEdit.mockRestore();
    });

    it("tells relations from labels and resolves their notes", () => {
        const owner = buildShareNote({ id: "owner" });
        const target = buildShareNote({ id: "target" });
        const add = (type: string, name: string, value: string, isInheritable = false) =>
            new SAttribute([ `${type}-${name}`, "owner", type, name, value, isInheritable, 3 ]);

        const label = add("label", "color", "red");
        const inheritable = add("label", "cssClass", "x", true);
        const template = add("relation", "template", "target");
        const internalLink = add("relation", "internalLink", "target");
        const empty = add("relation", "related", "");

        expect([ label, inheritable, template, internalLink ].map((a) => a.isAffectingSubtree))
            .toEqual([ false, true, true, false ]);
        expect([ label, template, internalLink ].map((a) => a.isAutoLink()))
            .toEqual([ false, false, true ]);

        expect(label.targetNoteId).toBeUndefined();
        expect(label.targetNote).toBeUndefined();
        expect(() => label.getTargetNote()).toThrow("Attribute 'label-color' is not relation");
        expect(template.targetNoteId).toBe("target");
        expect(template.targetNote).toBe(target);
        expect(template.getTargetNote()).toBe(target);
        expect(empty.getTargetNote()).toBeNull();

        expect(label.note).toBe(owner);
        expect(label.getNote()).toBe(owner);
        expect(inheritable.getPojo()).toEqual({
            attributeId: "label-cssClass",
            noteId: "owner",
            type: "label",
            name: "cssClass",
            position: 3,
            value: "x",
            isInheritable: true
        });
    });
});
