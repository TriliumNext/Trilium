import { beforeEach, describe, expect, it } from "vitest";

import { encodeUtf8 } from "../../services/utils/binary.js";
import { buildShareNote, stubShareSql } from "../../test/shaca_mocking.js";
import shaca from "./shaca.js";

describe("shaca", () => {
    beforeEach(() => {
        shaca.reset();
    });

    it("looks up notes by ID, failing on a missing one unless told to skip it", () => {
        const first = buildShareNote({ id: "first" });
        const second = buildShareNote({ id: "second" });

        expect(shaca.hasNote("first")).toBe(true);
        expect(shaca.hasNote("missing")).toBe(false);
        expect(shaca.getNotes([ "second", "first" ])).toEqual([ second, first ]);
        expect(shaca.getNotes([ "first", "missing", "second" ], true)).toEqual([ first, second ]);
        expect(() => shaca.getNotes([ "first", "missing" ])).toThrow(
            "Note 'missing' was not found in shaca."
        );
    });

    it("looks up branches, attributes and attachments by ID and by entity name", () => {
        const parent = buildShareNote({
            id: "parent",
            "#color": "red",
            attachments: [ { id: "attachment", title: "Attachment" } ],
            children: [ { id: "child" } ]
        });
        const branch = shaca.getBranchFromChildAndParent("child", "parent");
        const [ label ] = parent.getOwnedLabels("color");
        const [ attachment ] = parent.getAttachments();

        expect(branch.getParentNote()).toBe(parent);
        expect(Object.keys(shaca.branches)).toHaveLength(1);
        expect(shaca.getBranch(Object.keys(shaca.branches)[0])).toBe(branch);
        expect(shaca.getAttribute(label.attributeId)).toBe(label);
        expect(shaca.getAttachment("attachment")).toBe(attachment);

        expect(shaca.getEntity("notes", "parent")).toBe(parent);
        expect(shaca.getEntity("attributes", label.attributeId)).toBe(label);
        expect(shaca.getEntity("child_parent_to_branch", "child-parent")).toBe(branch);
        expect(shaca.getEntity("", "parent")).toBeNull();
        expect(shaca.getEntity("notes", "")).toBeNull();
    });

    it("reads only what the content reader lets through, and never a protected note", () => {
        const open = buildShareNote({ id: "open", content: "open text" });
        const locked = buildShareNote({ id: "locked", content: "locked text" });
        const image = buildShareNote({
            id: "image", type: "image", mime: "image/png", content: "png"
        });
        const encrypted = buildShareNote({ id: "encrypted", content: "cipher", isProtected: true });
        buildShareNote({
            id: "owner",
            attachments: [ { id: "file" }, { id: "text", mime: "text/plain" } ]
        });
        const attachment = shaca.getAttachment("file");
        const textAttachment = shaca.getAttachment("text");
        const restoreSql = stubShareSql({ getRow: () => ({ content: encodeUtf8("attached") }) });
        const read = () => [ open, locked, image, encrypted ].map((note) => note.getContent());
        const allExcept = (noteId: string) => (note: { noteId: string }) => note.noteId !== noteId;
        const unscoped = [ "open text", "locked text", "png", "" ];
        const withoutLocked = [ "open text", "", "png", "" ];

        expect(read()).toEqual(unscoped);
        expect(shaca.withContentReader(allExcept("locked"), () => [
            read(),
            shaca.withContentReader(allExcept("image"), read),
            read()
        ])).toEqual([
            withoutLocked,
            [ "open text", "locked text", new Uint8Array(), "" ],
            withoutLocked
        ]);

        expect(shaca.withContentReader(allExcept("owner"), () => [
            attachment.getContent(),
            textAttachment.getContent()
        ])).toEqual([ new Uint8Array(), "" ]);
        expect(shaca.withContentReader(allExcept("locked"), () => attachment.getContent()))
            .toEqual(encodeUtf8("attached"));
        expect(() => shaca.withContentReader(allExcept("locked"), () => {
            throw new Error("handler failed");
        })).toThrow("handler failed");
        expect(read()).toEqual(unscoped);
        restoreSql();
    });
});
