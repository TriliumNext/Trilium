import { CANVAS_ATTACHMENT_MIME, HANDWRITING_MIME, type NoteType } from "@triliumnext/commons";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import becca from "../becca/becca.js";
import BAttachment from "../becca/entities/battachment.js";
import BAttribute, { REMINDER_WRITE } from "../becca/entities/battribute.js";
import type BBranch from "../becca/entities/bbranch.js";
import type BNote from "../becca/entities/bnote.js";
import { ValidationError } from "../errors.js";
import blobService from "./blob.js";
import { disableEntityEvents, getContext } from "./context.js";
import { getLog } from "./log.js";
import noteService, { findBookmarks, findLlmChatLinks, prepareTitle, saveLinks } from "./notes.js";
import { getNotificationService } from "./notifications/index.js";
import { NotificationError } from "./notifications/model.js";
import optionService from "./options.js";
import protectedSessionService from "./protected_session.js";
import { getStateAttributeId } from "./reminders/identity.js";
import { parseReminderState, writeState } from "./reminders/state.js";
import { fakeRequestProvider } from "../test/request_provider.js";
import { initRequest } from "./request.js";
import { getSql } from "./sql/index.js";
import TaskContext from "./task_context.js";
import { decodeUtf8, encodeUtf8 } from "./utils/binary.js";
import date_utils from "./utils/date.js";

/**
 * The pure link-extraction helpers (findBookmarks, findLlmChatLinks) and the
 * becca-mocked checkImageAttachments path are already covered by
 * apps/server/src/services/notes.spec.ts. This file exercises the real-DB
 * write paths (note creation, update, duplication) which that spec stubs out.
 */

let counter = 0;

/**
 * Creates a fresh text note under the given parent in the real in-memory DB.
 * Each call uses a unique title since the same fixture DB is shared between
 * the `it()`s in this file.
 */
function createNote(parentNoteId: string, overrides: Partial<Parameters<typeof noteService.createNewNote>[0]> = {}): {
    note: BNote;
    branch: BBranch;
} {
    counter++;
    return getContext().init(() =>
        noteService.createNewNote({
            parentNoteId,
            title: `notes-spec-${counter}`,
            content: "<p>hello</p>",
            type: "text",
            ...overrides
        })
    );
}

describe("OCR text across (un)protection", () => {
    const PROTECTED_KEY = encodeUtf8("0123456789abcdef"); // exactly 16 bytes

    /** The text as it is stored on the blob right now, without decrypting it. */
    function storedText(blobId: string | undefined) {
        return getSql().getValue<string | null>("SELECT textRepresentation FROM blobs WHERE blobId = ?", [blobId ?? ""]);
    }

    function setStoredText(blobId: string | undefined, text: string) {
        getSql().execute("UPDATE blobs SET textRepresentation = ? WHERE blobId = ?", [text, blobId ?? ""]);
    }

    function protect(note: BNote, value: boolean) {
        getContext().init(() =>
            noteService.protectNoteRecursively(note, value, false, new TaskContext("spec-protect", "protectNotes", { protect: value }))
        );
    }

    afterEach(() => protectedSessionService.resetDataKey());

    it("carries a note's extracted text onto the blob the re-save produces, encrypting it", () => {
        const { note } = createNote("root", { title: "spec-ocr-carry", content: "image-bytes-carry", type: "image", mime: "image/png" });
        setStoredText(note.blobId, "text read out of the picture");
        const unprotectedBlobId = note.blobId;

        protectedSessionService.setDataKey(PROTECTED_KEY);
        protect(note, true);

        // A new blob, since protection is part of a blob's identity — and the text came with it.
        expect(note.blobId).not.toBe(unprotectedBlobId);
        expect(storedText(note.blobId)).not.toBe("text read out of the picture");
        expect(blobService.decryptTextRepresentation(storedText(note.blobId), true)).toBe("text read out of the picture");

        // And back again, readable without a key once the note no longer needs one.
        protect(note, false);
        expect(storedText(note.blobId)).toBe("text read out of the picture");
    });

    it("carries an attachment's extracted text too", () => {
        const { note } = createNote("root", { title: "spec-ocr-carry-attachment" });
        const attachment = getContext().init(() =>
            note.saveAttachment({ role: "image", mime: "image/png", title: "scan.png", content: "attachment-bytes-carry" })
        );
        setStoredText(attachment.blobId, "text read out of the attachment");

        protectedSessionService.setDataKey(PROTECTED_KEY);
        protect(note, true);

        const protectedAttachment = becca.getAttachmentOrThrow(attachment.attachmentId);
        expect(protectedAttachment.isProtected).toBe(true);
        expect(blobService.decryptTextRepresentation(storedText(protectedAttachment.blobId), true))
            .toBe("text read out of the attachment");
    });

    it("leaves a note that never had extracted text without any", () => {
        const { note } = createNote("root", { title: "spec-ocr-carry-none", content: "image-bytes-none", type: "image", mime: "image/png" });

        protectedSessionService.setDataKey(PROTECTED_KEY);
        protect(note, true);

        expect(storedText(note.blobId)).toBeNull();
    });
});

describe("notes service (real DB)", () => {
    beforeAll(() => {
        // The in-memory fixture DB and initializeCore are booted by the
        // server suite setup (apps/server/spec/setup.ts), through which
        // co-located trilium-core specs run.
    });

    describe("createNewNote", () => {
        it("creates a text note under root with content, branch and derived mime", () => {
            const { note, branch } = createNote("root", { title: "spec-create-basic", content: "<p>body</p>" });

            expect(becca.notes[note.noteId]).toBe(note);
            expect(note.title).toBe("spec-create-basic");
            expect(note.type).toBe("text");
            expect(note.mime).toBe("text/html");
            expect(note.getContent()).toBe("<p>body</p>");

            expect(branch.parentNoteId).toBe("root");
            expect(branch.noteId).toBe(note.noteId);
            // position derives from MAX existing position + 10 and is therefore positive.
            expect(branch.notePosition).toBeGreaterThan(0);

            // The note row is persisted in the DB, not just becca.
            const row = getSql().getRow<{ title: string }>("SELECT title FROM notes WHERE noteId = ?", [note.noteId]);
            expect(row.title).toBe("spec-create-basic");
        });

        it("honours an explicit notePosition and creates atomic attributes", () => {
            const { note, branch } = createNote("root", {
                title: "spec-create-attrs",
                content: "",
                notePosition: 1234,
                attributes: [
                    { type: "label", name: "myLabel", value: "v1", isInheritable: false, position: 10 },
                    { type: "label", name: "secondLabel", value: "v2", isInheritable: false, position: 20 }
                ]
            });

            expect(branch.notePosition).toBe(1234);
            expect(note.getLabelValue("myLabel")).toBe("v1");
            expect(note.getLabelValue("secondLabel")).toBe("v2");
        });

        it("throws when the parent note does not exist", () => {
            expect(() => createNote("noSuchParent00", { title: "spec-bad-parent" })).toThrow(
                /Parent note 'noSuchParent00' was not found/
            );
        });

        it("throws when the content is null/undefined", () => {
            expect(() =>
                getContext().init(() =>
                    noteService.createNewNote({
                        parentNoteId: "root",
                        title: "spec-null-content",
                        // deliberately invalid content to hit the guard
                        content: null as unknown as string,
                        type: "text"
                    })
                )
            ).toThrow(/Note content must be set/);
        });

        it("refuses to create notes under a forbidden parent like _hidden", () => {
            expect(() => createNote("_hidden", { title: "spec-hidden-child" })).toThrow(
                /Creating child notes into '_hidden' is not allowed/
            );
        });

        it("accepts a well-formed forced noteId and rejects one that links cannot match", () => {
            for (const noteId of [ "forcedSpecId01", "forced_spec_id_02" ]) {
                const { note } = createNote("root", { title: "spec-forced-id", noteId });

                expect(note.noteId).toBe(noteId);
                expect(becca.notes[noteId]).toBe(note);
            }

            for (const noteId of [ null as unknown as string, "", undefined as unknown as string ]) {
                expect(createNote("root", { noteId }).note.noteId).toMatch(/^[A-Za-z0-9]{12}$/);
            }

            const dashedId = "0d8949e4-6fe3-4f4b-82c1-679baf64fccb";
            const countRows = (noteId: string) =>
                getSql().getValue("SELECT COUNT(*) FROM notes WHERE noteId = ?", [ noteId ]);
            for (const noteId of [ dashedId, "abc", "bad/id01", "bad id01" ]) {
                expect(() => createNote("root", { noteId }), noteId).toThrow(/is not valid/);
                expect(becca.notes[noteId]).toBeUndefined();
                expect(countRows(noteId)).toBe(0);
            }

            const numericId = 12345 as unknown as string;
            expect(() => createNote("root", { noteId: numericId })).toThrow(ValidationError);

            for (const noteId of [ 0 as unknown as string, false as unknown as string ]) {
                expect(() => createNote("root", { noteId }), String(noteId)).toThrow(/is not valid/);
            }
        });

        it("refuses a forced noteId that belongs to an existing note", () => {
            const { note } = createNote("root", { title: "spec-existing", content: "<p>keep</p>" });

            expect(() => createNote("root", { noteId: note.noteId, title: "spec-overwrite", content: "x" }))
                .toThrow(ValidationError);
            expect(becca.getNoteOrThrow(note.noteId).title).toBe("spec-existing");
            expect(getContext().init(() => note.getContent())).toBe("<p>keep</p>");
            expect(note.getParentNotes().map((parent) => parent.noteId)).toStrictEqual([ "root" ]);

            expect(() => createNote("root", { noteId: "root", title: "spec-root" })).toThrow(/already exists/);
            expect(becca.getNoteOrThrow("root").title).not.toBe("spec-root");
            expect(becca.getBranch("root_root")).toBeNull();
        });

        it("inherits the template's mime and adds a template relation when creating from a template", () => {
            const template = createNote("root", { title: "spec-template", content: "<p>tmpl</p>" });
            // Give the template a non-default mime so we can verify inheritance.
            getContext().init(() => {
                template.note.mime = "text/special";
                template.note.save();
            });

            const { note } = createNote("root", {
                title: "spec-from-template",
                content: "<p>child</p>",
                templateNoteId: template.note.noteId
            });

            expect(note.mime).toBe("text/special");
            expect(note.getRelationValue("template")).toBe(template.note.noteId);
        });

        it("inherits the parent's child:template when the new note's type matches the template's", () => {
            const template = createNote("root", { title: "spec-child-tmpl-match", content: "<p>day template</p>" });
            const parent = createNote("root", {
                title: "spec-child-tmpl-parent-match",
                attributes: [{ type: "relation", name: "child:template", value: template.note.noteId }]
            });

            const { note } = createNote(parent.note.noteId, { title: "spec-child-tmpl-text", content: "" });

            expect(note.getRelationValue("template")).toBe(template.note.noteId);
            expect(note.type).toBe("text");
            expect(note.getContent()).toBe("<p>day template</p>");
        });

        it("inherits every one of the parent's child:template relations, not just one", () => {
            const t1 = createNote("root", { title: "spec-multi-tmpl-1", content: "<p>one</p>" });
            const t2 = createNote("root", { title: "spec-multi-tmpl-2", content: "<p>two</p>" });
            const parent = createNote("root", {
                title: "spec-multi-tmpl-parent",
                attributes: [
                    { type: "relation", name: "child:template", value: t1.note.noteId },
                    { type: "relation", name: "child:template", value: t2.note.noteId }
                ]
            });

            const { note } = createNote(parent.note.noteId, {
                title: "spec-multi-tmpl-child",
                content: ""
            });

            const applied = note.getRelations("template").map((r) => r.value);
            expect(applied).toEqual([t1.note.noteId, t2.note.noteId]);
        });

        it("lets an explicitly chosen template suppress the child:template defaults", () => {
            const chosen = createNote("root", {
                title: "spec-multi-tmpl-chosen",
                content: "<p>chosen</p>"
            });
            const t1 = createNote("root", { title: "spec-mt-def-1", content: "<p>one</p>" });
            const t2 = createNote("root", { title: "spec-mt-def-2", content: "<p>two</p>" });
            const parent = createNote("root", {
                title: "spec-multi-tmpl-parent-chosen",
                attributes: [
                    { type: "relation", name: "child:template", value: t1.note.noteId },
                    { type: "relation", name: "child:template", value: t2.note.noteId }
                ]
            });

            const { note } = createNote(parent.note.noteId, {
                title: "spec-multi-tmpl-child-chosen",
                content: "",
                templateNoteId: chosen.note.noteId
            });

            const applied = note.getRelations("template").map((r) => r.value);
            expect(applied).toEqual([chosen.note.noteId]);
        });

        it("applies child:template even when the parent also has an inheritable ~template", () => {
            const template = createNote("root", { title: "spec-inh-tmpl", content: "<p>tmpl</p>" });
            const parent = createNote("root", {
                title: "spec-inh-tmpl-parent",
                attributes: [
                    { type: "relation", name: "child:template", value: template.note.noteId },
                    { type: "relation", name: "template", value: template.note.noteId, isInheritable: true }
                ]
            });

            const { note } = createNote(parent.note.noteId, { title: "spec-inh-tmpl-child", content: "" });

            // the relation must be owned, not merely inherited, so the template's content is copied
            expect(note.getOwnedRelations("template").map((r) => r.value)).toEqual([template.note.noteId]);
            expect(note.getContent()).toBe("<p>tmpl</p>");
        });

        it("does not inherit the parent's child:template when the new note's type differs (#3015)", () => {
            const template = createNote("root", { title: "spec-child-tmpl-mismatch", content: "<p>day template</p>" });
            const parent = createNote("root", {
                title: "spec-child-tmpl-parent-mismatch",
                attributes: [
                    { type: "relation", name: "child:template", value: template.note.noteId },
                    { type: "label", name: "child:myLabel", value: "v1" }
                ]
            });

            const { note } = createNote(parent.note.noteId, { title: "spec-child-tmpl-code", content: "", type: "code" });

            // the explicitly chosen type wins: no template relation, no content/type override
            expect(note.getRelationValue("template")).toBeNull();
            expect(note.type).toBe("code");
            expect(note.mime).toBe("text/plain");
            expect(note.getContent()).toBe("");
            // other child: attributes are still inherited
            expect(note.getLabelValue("myLabel")).toBe("v1");
        });

        it("applies a mismatched child:template when no type was explicitly chosen (+ button)", () => {
            const template = createNote("root", {
                title: "spec-child-tmpl-plus",
                type: "code",
                mime: "text/x-python",
                content: "print('hi')"
            });
            const parent = createNote("root", {
                title: "spec-child-tmpl-parent-plus",
                attributes: [{ type: "relation", name: "child:template", value: template.note.noteId }]
            });

            // the + button sends no type at all; the server derives one from the parent,
            // which must not count as an explicit user choice
            const { note } = getContext().init(() =>
                noteService.createNewNoteWithTarget("into", undefined, {
                    parentNoteId: parent.note.noteId,
                    title: "spec-child-tmpl-untyped",
                    content: ""
                })
            );

            expect(note.getRelationValue("template")).toBe(template.note.noteId);
            expect(note.type).toBe("code");
            expect(note.mime).toBe("text/x-python");
            expect(note.getContent()).toBe("print('hi')");
        });

        it("titles a note from its template's #template:titleTemplate before the parent's #titleTemplate", () => {
            const templates = createNote("root", {
                attributes: [
                    { type: "label", name: "template:titleTemplate", value: "Folder ${parentNote.title}", isInheritable: true }
                ]
            });
            const meeting = createNote(templates.note.noteId, {
                attributes: [{ type: "label", name: "template:titleTemplate", value: "Meeting ${parentNote.title}" }]
            });
            const book = createNote(templates.note.noteId);
            const plain = createNote("root");
            const parent = createNote("root", {
                title: "Q4",
                attributes: [
                    { type: "label", name: "titleTemplate", value: "Child of ${parentNote.title}" },
                    { type: "relation", name: "child:template", value: meeting.note.noteId }
                ]
            });
            const untitled = (templateNoteId?: string, title?: string) => createNote(parent.note.noteId, {
                title, templateNoteId
            }).note;

            expect(untitled(undefined).title).toBe("Meeting Q4");
            expect(untitled(book.note.noteId).title).toBe("Folder Q4");
            expect(untitled(plain.note.noteId).title).toBe("Child of Q4");
            expect(untitled(meeting.note.noteId, "Typed").title).toBe("Typed");

            // A note created from Meeting and marked #template does not take Meeting's title along.
            const instance = untitled(meeting.note.noteId);
            getContext().init(() => instance.setLabel("template"));
            expect(untitled(instance.noteId).title).toBe("Child of Q4");
        });
    });

    describe("createNewNote label definition defaults", () => {
        const createWithDefaults = (parentNoteId: string, overrides: Parameters<typeof createNote>[1] = {}) =>
            createNote(parentNoteId, { appliesLabelDefaults: true, ...overrides });
        const today = () => date_utils.localNowDateTime().substring(0, 10);
        const definitionParent = (definition: string, extra: NonNullable<Parameters<typeof createNote>[1]>["attributes"] = []) =>
            createNote("root", {
                attributes: [
                    { type: "label", name: "label:day", value: definition, isInheritable: true },
                    ...(extra ?? [])
                ]
            });

        it("gives a new child the evaluated default of an inherited definition", () => {
            const parent = definitionParent("promoted,single,date,default=${now.format('YYYY-MM-DD')}");

            const { note } = createWithDefaults(parent.note.noteId);

            expect(note.getOwnedLabelValue("day")).toBe(today());
        });

        it("applies a static default and reads the parent note", () => {
            const parent = createNote("root", {
                title: "Shelf",
                attributes: [
                    { type: "label", name: "label:status", value: "single,text,default=todo", isInheritable: true },
                    { type: "label", name: "label:shelf", value: "single,text,default=${parentNote.title}", isInheritable: true }
                ]
            });

            const { note } = createWithDefaults(parent.note.noteId);

            expect(note.getOwnedLabelValue("status")).toBe("todo");
            expect(note.getOwnedLabelValue("shelf")).toBe("Shelf");
        });

        it("keeps a value passed on creation instead of the default", () => {
            const parent = definitionParent("single,date,default=${now.format('YYYY-MM-DD')}");

            const { note } = createWithDefaults(parent.note.noteId, {
                attributes: [{ type: "label", name: "day", value: "2020-01-01" }]
            });

            expect(note.getLabelValues("day")).toEqual([ "2020-01-01" ]);
        });

        it("still applies the other defaults when some labels are passed on creation", () => {
            const parent = definitionParent("single,date,default=${now.format('YYYY-MM-DD')}", [
                { type: "label", name: "label:pain", value: "single,number,default=0", isInheritable: true }
            ]);

            const { note } = createWithDefaults(parent.note.noteId, {
                attributes: [{ type: "label", name: "day", value: "2020-01-01" }]
            });

            expect(note.getOwnedLabelValue("day")).toBe("2020-01-01");
            expect(note.getOwnedLabelValue("pain")).toBe("0");
        });

        it("gives neither the note owning the definition nor a new template the default", () => {
            const parent = definitionParent("single,date,default=${now.format('YYYY-MM-DD')}");
            const template = createWithDefaults(parent.note.noteId, {
                attributes: [{ type: "label", name: "template" }]
            });

            expect(parent.note.getOwnedLabelValue("day")).toBeNull();
            expect(template.note.getOwnedLabelValue("day")).toBeNull();
        });

        it("applies the default of a definition copied from the parent's child:label:*", () => {
            const parent = definitionParent("single,text,default=outer", [
                { type: "label", name: "child:label:status", value: "promoted,single,text,default=todo" },
                { type: "label", name: "child:label:day", value: "single,text,default=copied" }
            ]);

            const { note } = createWithDefaults(parent.note.noteId);

            expect(note.getOwnedLabelValue("label:status")).toBe("promoted,single,text,default=todo");
            expect(note.getOwnedLabelValue("status")).toBe("todo");
            expect(note.getOwnedLabelValues("day")).toEqual([ "copied" ]);
        });

        it("does not reach past a definition the new note holds for an outer default", () => {
            const parent = definitionParent("single,text,default=outer", [
                { type: "label", name: "label:status", value: "single,text,default=todo", isInheritable: true }
            ]);
            const passed = createWithDefaults(parent.note.noteId, {
                attributes: [{ type: "label", name: "label:day", value: "single,select,options=open;closed,default=open" }]
            });
            const copying = definitionParent("single,text,default=outer", [
                { type: "label", name: "child:label:day", value: "single,text" }
            ]);
            const copied = createWithDefaults(copying.note.noteId);

            expect(passed.note.getOwnedLabelValue("status")).toBe("todo");
            expect(passed.note.getOwnedLabelValues("day")).toEqual([]);
            expect(copied.note.getOwnedLabelValue("label:day")).toBe("single,text");
            expect(copied.note.getOwnedLabelValues("day")).toEqual([]);
        });

        it("leaves the labels in unsetLabels without their default", () => {
            const parent = definitionParent("single,text,default=x", [
                { type: "label", name: "label:status", value: "single,text,default=todo", isInheritable: true }
            ]);

            const { note } = createWithDefaults(parent.note.noteId, { unsetLabels: [ "status" ] });

            expect(note.getOwnedLabelValue("day")).toBe("x");
            expect(note.hasLabel("status")).toBe(false);
        });

        it("does not copy the encrypted title of a protected parent into a label", () => {
            protectedSessionService.setDataKey(encodeUtf8("0123456789abcdef"));
            try {
                const parent = createNote("root", {
                    title: "Secret title",
                    isProtected: true,
                    attributes: [
                        { type: "label", name: "label:topic", value: "single,text,default=About ${ parentNote.title }", isInheritable: true },
                        { type: "label", name: "label:kind", value: "single,text,default=${parentNote.getLabelValue('area')}", isInheritable: true },
                        { type: "label", name: "area", value: "work" }
                    ]
                });

                const { note } = createWithDefaults(parent.note.noteId, { isProtected: true });

                expect(parent.note.title).toBe("Secret title");
                expect(note.hasLabel("topic")).toBe(false);
                expect(note.getOwnedLabelValue("kind")).toBe("work");
            } finally {
                protectedSessionService.resetDataKey();
            }
        });

        it("keeps a value lent by a template instead of the default", () => {
            const template = createNote("root", {
                attributes: [
                    { type: "label", name: "template" },
                    { type: "label", name: "day", value: "2020-01-01" }
                ]
            });
            const parent = definitionParent("single,date,default=${now.format('YYYY-MM-DD')}");

            const { note } = createWithDefaults(parent.note.noteId, { templateNoteId: template.note.noteId });

            expect(note.getOwnedLabelValue("day")).toBeNull();
            expect(note.getLabelValue("day")).toBe("2020-01-01");
        });

        it("applies a definition lent by the parent's ~child:template", () => {
            const template = createNote("root", {
                attributes: [
                    { type: "label", name: "template" },
                    { type: "label", name: "label:day", value: "single,date,default=${now.format('YYYY-MM-DD')}" }
                ]
            });
            const parent = createNote("root", {
                attributes: [{ type: "relation", name: "child:template", value: template.note.noteId }]
            });

            const { note } = createWithDefaults(parent.note.noteId);

            expect(note.getOwnedLabelValue("day")).toBe(today());
        });

        it("logs and sets nothing when the default fails to evaluate", () => {
            const error = vi.spyOn(getLog(), "error").mockImplementation(() => {});
            try {
                const parent = definitionParent("single,text,default=${process.exit()}");

                const { note } = createWithDefaults(parent.note.noteId);

                expect(note.hasLabel("day")).toBe(false);
                expect(error).toHaveBeenCalled();
            } finally {
                error.mockRestore();
            }
        });

        it("applies defaults only for a caller that asks for them", () => {
            const parent = definitionParent("single,text,default=x");

            expect(createNote(parent.note.noteId).note.hasLabel("day")).toBe(false);
            expect(createWithDefaults(parent.note.noteId).note.getOwnedLabelValue("day")).toBe("x");
        });

        it("skips a definition whose label cannot be saved", () => {
            const parent = definitionParent("single,text,default=x", [
                { type: "label", name: "label:", value: "single,text,default=x", isInheritable: true },
                { type: "label", name: "label:reminder:state", value: "single,text,default=x", isInheritable: true }
            ]);

            const { note } = createWithDefaults(parent.note.noteId);

            expect(parent.note.getOwnedLabels("label:reminder:state")).toHaveLength(1);
            expect(note.getOwnedAttributes().map(({ name }) => name)).toEqual([ "day" ]);
        });

        it("reads `now` in the time zone of the client, whatever the one of the server", () => {
            const parent = definitionParent("single,text,default=${now.format('YYYY-MM-DDTHH:mm')}");
            const valueAt = (localNowDateTime: string) => getContext().init(() => {
                getContext().set("localNowDateTime", localNowDateTime);
                return noteService.createNewNote({
                    parentNoteId: parent.note.noteId, title: "spec-default-zone", content: "", type: "text",
                    appliesLabelDefaults: true
                }).note.getOwnedLabelValue("day");
            });

            expect(valueAt("2026-12-23 00:30:00.000+1400")).toBe("2026-12-23T00:30");
            expect(valueAt("2026-12-23 23:30:00.000-1100")).toBe("2026-12-23T23:30");
        });

        it("takes the nearest definition of a label, even when only an outer one has a default", () => {
            const outer = definitionParent("single,select,options=todo;done,default=todo");
            const inner = createNote(outer.note.noteId, {
                attributes: [{ type: "label", name: "label:day", value: "single,select,options=open;closed", isInheritable: true }]
            });

            expect(createWithDefaults(outer.note.noteId).note.getOwnedLabelValue("day")).toBe("todo");
            expect(createWithDefaults(inner.note.noteId).note.hasLabel("day")).toBe(false);
        });

        it("gives no default to a note below a template", () => {
            const parent = definitionParent("single,text,default=x");
            for (const name of [ "template", "workspaceTemplate" ]) {
                const template = createNote(parent.note.noteId, { attributes: [{ type: "label", name }] });
                const child = createNote(template.note.noteId);

                expect(createWithDefaults(child.note.noteId).note.hasLabel("day"), name).toBe(false);
            }
        });

        it("adds nothing to notes without a definition carrying a default", () => {
            const parent = definitionParent("promoted,single,date");

            const { note } = createWithDefaults(parent.note.noteId);

            expect(note.getOwnedLabels("day")).toEqual([]);
        });
    });

    describe("createNewNote logging", () => {
        const isCreatedNoteLog = (call: unknown[]) => typeof call[0] === "string" && call[0].includes("Created new note");

        it("logs a line for an interactive note creation", () => {
            const info = vi.spyOn(getLog(), "info");
            try {
                createNote("root", { title: "spec-log-interactive" });
                expect(info.mock.calls.some(isCreatedNoteLog)).toBe(true);
            } finally {
                info.mockRestore();
            }
        });

        it("skips the per-note log line during bulk operations (entity events disabled)", () => {
            const info = vi.spyOn(getLog(), "info");
            try {
                getContext().init(() => {
                    // Mirrors what the import route does: it disables entity events for the whole bulk run,
                    // which createNewNote uses to suppress its otherwise-per-note log line.
                    disableEntityEvents();
                    noteService.createNewNote({
                        parentNoteId: "root",
                        title: "spec-log-bulk",
                        content: "<p>x</p>",
                        type: "text"
                    });
                });
                expect(info.mock.calls.some(isCreatedNoteLog)).toBe(false);
            } finally {
                info.mockRestore();
            }
        });
    });

    describe("createNewNoteWithTarget", () => {
        it("defaults the type from the parent and creates the note for 'into'", () => {
            const parent = createNote("root", { title: "spec-into-parent" });

            const { note, branch } = getContext().init(() =>
                noteService.createNewNoteWithTarget("into", undefined, {
                    parentNoteId: parent.note.noteId,
                    title: "spec-into-child",
                    content: "<p>x</p>",
                    // type intentionally left unset so it is derived from the parent
                    type: undefined as unknown as "text"
                })
            );

            expect(note.type).toBe("text");
            expect(branch.parentNoteId).toBe(parent.note.noteId);
        });

        it("positions a note after an existing sibling branch", () => {
            const parent = createNote("root", { title: "spec-after-parent" });
            const first = createNote(parent.note.noteId, { title: "spec-after-first" });

            const { branch } = getContext().init(() =>
                noteService.createNewNoteWithTarget("after", first.branch.branchId, {
                    parentNoteId: parent.note.noteId,
                    title: "spec-after-second",
                    content: "<p>x</p>",
                    type: "text"
                })
            );

            expect(branch.notePosition).toBe(first.branch.notePosition + 10);
        });

        it("throws on an unknown target", () => {
            expect(() =>
                getContext().init(() =>
                    noteService.createNewNoteWithTarget("sideways" as "into", undefined, {
                        parentNoteId: "root",
                        title: "spec-bad-target",
                        content: "",
                        type: "text"
                    })
                )
            ).toThrow(/Unknown target/);
        });
    });

    describe("saveLinks", () => {
        it("creates internal-link relations to existing target notes and strips absolute hrefs", () => {
            const target = createNote("root", { title: "spec-link-target" });
            const source = createNote("root", { title: "spec-link-source" });

            const content = `<p>link <a href="http://example.com/#root/${target.note.noteId}">here</a></p>`;

            const { content: newContent } = getContext().init(() => saveLinks(source.note, content));

            // Absolute href is rewritten to a relative #root reference.
            expect(newContent).toContain(`href="#root/${target.note.noteId}"`);
            expect(newContent).not.toContain("http://example.com");

            const relation = source.note.getRelations().find((r) => r.name === "internalLink");
            expect(relation).toBeDefined();
            expect(relation!.value).toBe(target.note.noteId);
        });

        it("leaves links whose anchor only starts with root", () => {
            const target = createNote("root", { title: "spec-rootlike-target" });
            const source = createNote("root", { title: "spec-rootlike-source" });

            const content = `<a href="https://example.com/page#rootcause">x</a>`
                + `<a href="https://example.com/#rootkit/${target.note.noteId}">y</a>`;
            const { content: newContent } =
                getContext().init(() => saveLinks(source.note, content));

            expect(newContent).toBe(content);
            expect(source.note.getRelations().filter((r) => r.name === "internalLink"))
                .toHaveLength(0);
        });

        it("creates internal-link relations for links to a part of a note", () => {
            const target = createNote("root", { title: "spec-part-target" });
            const source = createNote("root", { title: "spec-part-source" });

            const content = `<a href="#root/${target.note.noteId}?block=a1:b2">x</a>`
                + `<a href="#root/${target.note.noteId}?bookmark=heading">y</a>`;
            getContext().init(() => saveLinks(source.note, content));

            const relations = source.note.getRelations().filter((r) => r.name === "internalLink");
            expect(relations.map((r) => r.value)).toEqual([ target.note.noteId ]);
        });

        it("creates internal-link relations for the Wikilinks of a Markdown note, parameters included", () => {
            const heading = createNote("root", { title: "spec-md-heading-target" });
            const whole = createNote("root", { title: "spec-md-whole-target" });
            const source = createNote("root", {
                title: "spec-md-source", type: "code", mime: "text/markdown", content: ""
            });

            const content = `See [[${heading.note.noteId}?block=a1%3Ab]] and [[root/parent1/${whole.note.noteId}]].`;
            getContext().init(() => saveLinks(source.note, content));

            const relations = source.note.getRelations().filter((r) => r.name === "internalLink");
            expect(relations.map((r) => r.value).sort())
                .toEqual([ heading.note.noteId, whole.note.noteId ].sort());
        });

        it("relates a Markdown note to the notes its embeds show, read as the note renders", () => {
            const targets = Array.from({ length: 4 }, (_, index) =>
                createNote("root", { title: `spec-md-embed-target-${index}` }).note.noteId);
            const fenced = createNote("root", { title: "spec-md-embed-fenced" }).note.noteId;
            const commented = createNote("root", { title: "spec-md-embed-commented" }).note.noteId;
            const source = createNote("root", {
                title: "spec-md-embed-source", type: "code", mime: "text/x-markdown", content: ""
            });
            const relations = () => source.note.getRelations()
                .filter((relation) => relation.name === "includeNoteLink")
                .map((relation) => relation.value)
                .sort();

            const content = [
                `<figure class="include-note" data-note-id="${targets[0]}" data-block="a:b"></figure>`,
                `<figure data-note-id="${targets[1]}" class="include-note"></figure>`,
                `<figure class="include&#45;note" data-note-id="${targets[2]}"></figure>`,
                `<div class="include-note" DATA-NOTE-ID="${targets[3]}"></div>`,
                "```",
                `<figure class="include-note" data-note-id="${fenced}"></figure>`,
                "```",
                `<!-- <figure class="include-note" data-note-id="${commented}"></figure> -->`
            ].join("\n\n");
            getContext().init(() => saveLinks(source.note, content));
            expect(relations()).toEqual([ ...targets ].sort());

            getContext().init(() => saveLinks(source.note, "No embeds left."));
            expect(relations()).toEqual([]);
        });

        it("removes link relations that are no longer present in the content", () => {
            const target = createNote("root", { title: "spec-unused-target" });
            const source = createNote("root", { title: "spec-unused-source" });

            // First, create the link.
            getContext().init(() => saveLinks(source.note, `<a href="#root/${target.note.noteId}">x</a>`));
            expect(source.note.getRelations().some((r) => r.name === "internalLink")).toBe(true);

            // Then save content without the link; the relation should be marked deleted.
            getContext().init(() => saveLinks(source.note, "<p>no links anymore</p>"));
            expect(source.note.getRelations().some((r) => r.name === "internalLink" && !r.isDeleted)).toBe(false);
        });

        it("keeps the links of the template when a note made from it is saved", () => {
            const [ shared, dropped ] = [ createNote("root").note, createNote("root").note ];
            const linkTo = (noteId: string) => `<a class="reference-link" href="#root/${noteId}">x</a>`;
            const template = createNote("root").note;
            const { note } = createNote("root");
            const getLinks = (from: BNote) => from.getOwnedRelations("internalLink").map(({ value }) => value);
            getContext().init(() => {
                saveLinks(template, linkTo(shared.noteId) + linkTo(dropped.noteId));
                note.setRelation("template", template.noteId);
                saveLinks(note, linkTo(shared.noteId));
            });

            expect(getLinks(template)).toEqual([ shared.noteId, dropped.noteId ]);
            // The note has a link of its own, though it inherits the same one.
            expect(getLinks(note)).toEqual([ shared.noteId ]);
        });

        it("is a no-op for note types it does not scan", () => {
            const code = createNote("root", {
                title: "spec-code",
                content: "let x = 1;",
                type: "code",
                mime: "application/javascript"
            });

            const content = `<a href="#root/root">x</a>`;
            const res = getContext().init(() => saveLinks(code.note, content));

            expect(res).toEqual({ forceFrontendReload: false, content });
            expect(code.note.getRelations().some((r) => r.name === "internalLink")).toBe(false);
        });

        it("strips a stale external srcset from an image already pointing at a local attachment (#srcset)", () => {
            const source = createNote("root", { title: "spec-srcset" });

            // Real-world paste: the image was saved as a local attachment (src rewritten),
            // but the copied HTML still carries a srcset of external URLs. Browsers prefer
            // srcset over src, so once upstream removes those URLs the image vanishes even
            // though the local attachment is still valid.
            const content =
                `<figure class="image image_resized" style="width:49.35%;">` +
                `<img style="aspect-ratio:1290/238;" src="api/attachments/gbsXLfqQwo4a/image/asas.png" alt="" ` +
                `srcset="https://example.com/wp-content/uploads/2025/02/asas.png 1290w, ` +
                `https://example.com/wp-content/uploads/2025/02/asas-300x55.png 300w" ` +
                `sizes="100vw" width="1290" height="238"></figure>`;

            const { content: newContent } = getContext().init(() => saveLinks(source.note, content));

            // The local src is preserved…
            expect(newContent).toContain(`src="api/attachments/gbsXLfqQwo4a/image/asas.png"`);
            // …but the external srcset/sizes are removed so the browser falls back to it.
            expect(newContent).not.toContain("srcset=");
            expect(newContent).not.toContain("example.com");
            expect(newContent).not.toContain("sizes=");
        });

        it("keeps the srcset on an image whose src is still an external URL", () => {
            const source = createNote("root", { title: "spec-srcset-external" });

            // Nothing was localized here (e.g. downloadImagesAutomatically off): the src is
            // still external, so the srcset is the legitimate/only source and must survive.
            const content =
                `<img src="https://example.com/a.png" ` +
                `srcset="https://example.com/a.png 1290w, https://example.com/a-300.png 300w" sizes="100vw">`;

            const { content: newContent } = getContext().init(() => saveLinks(source.note, content));

            // Assert the full srcset value survived intact, not merely that a srcset= token is present.
            expect(newContent).toContain(`srcset="https://example.com/a.png 1290w, https://example.com/a-300.png 300w"`);
        });

        it("strips a srcset containing the opposite quote character without corrupting the tag", () => {
            const source = createNote("root", { title: "spec-srcset-quote" });

            // A single quote inside the double-quoted srcset value must not truncate the strip
            // (a naive [^"']* would stop at the apostrophe and leave a dangling fragment).
            const content =
                `<p><img src="api/attachments/aBc/image/x.png" ` +
                `srcset="https://example.com/it's-a-photo.png 1x"> after</p>`;

            const { content: newContent } = getContext().init(() => saveLinks(source.note, content));

            expect(newContent).toBe(`<p><img src="api/attachments/aBc/image/x.png"> after</p>`);
        });

        it("extracts an inline base64 attachment, deriving its title via prepareTitle", () => {
            const source = createNote("root", { title: "spec-inline-attachment" });

            // A 1x1 PNG embedded inline, with an HTML-entity-encoded link label.
            const pngBase64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
            const content = `<p><a href="data:image/png;base64,${pngBase64}">my &amp; file.png</a></p>`;

            const { content: newContent } = getContext().init(() => saveLinks(source.note, content));

            const attachments = source.note.getAttachments().filter((a) => a.role === "file");
            expect(attachments).toHaveLength(1);
            // prepareTitle stripped the tag context and decoded the &amp; entity for the title.
            expect(attachments[0].title).toBe("my & file.png");
            expect(attachments[0].mime).toBe("image/png");

            // The inline data URL is replaced by a reference-link to the new attachment.
            expect(newContent).toContain(`attachmentId=${attachments[0].attachmentId}`);
            expect(newContent).not.toContain("data:image/png;base64");
        });

        it("relates a mind map to the notes its nodes link to, and lets go of the ones dropped", () => {
            const target = createNote("root", { title: "spec-map-target" });
            const map = createNote("root", {
                title: "spec-map",
                type: "mindMap",
                mime: "application/json",
                content: `{"nodeData":{"id":"root","topic":"Root"}}`
            });
            const buildMap = (hyperLink: string) =>
                JSON.stringify({ nodeData: { id: "root", topic: "Root", children: [{ id: "a", topic: "A", hyperLink }] } });

            getContext().init(() => saveLinks(map.note, buildMap(`#root/${target.note.noteId}`)));

            const relation = map.note.getRelations().find((r) => r.name === "internalLink");
            expect(relation?.value).toBe(target.note.noteId);

            // Pointed elsewhere, the node no longer relates the two notes.
            getContext().init(() => saveLinks(map.note, buildMap("https://example.com")));
            expect(map.note.getRelations().some((r) => r.name === "internalLink" && !r.isDeleted)).toBe(false);
        });

        it("relates a handwriting note to the notes its text boxes link to, and lets go of the ones dropped", () => {
            const target = createNote("root", { title: "spec-ink-target" });
            const sheet = (html: string) => JSON.stringify({
                version: 2, paper: "blank", layout: "infinite",
                objects: [
                    { id: "s", w: 3, p: [ 0, 0, 128 ] },
                    { o: "text", id: "a", x: 0, y: 0, w: 100, html: "<p>plain</p>" },
                    { o: "text", id: "b", x: 0, y: 50, w: 100, html }
                ]
            });
            const ink = createNote("root", { title: "spec-ink", type: "code", mime: HANDWRITING_MIME, content: sheet("") });
            const links = () => ink.note.getRelations().filter((r) => r.name === "internalLink" && !r.isDeleted).map((r) => r.value);

            const html = `<p>See <a class="reference-link" href="#root/${target.note.noteId}">spec-ink-target</a></p>`;
            getContext().init(() => saveLinks(ink.note, sheet(html)));
            expect(links()).toEqual([ target.note.noteId ]);

            getContext().init(() => saveLinks(ink.note, sheet("<p>no link</p>")));
            expect(links()).toEqual([]);
            // Content that is not a document, text boxes without HTML and HTML outside a text box
            // relate the note to nothing.
            const unlinked = [
                "{", "null", JSON.stringify({ objects: [ { o: "text", id: "a" }, null ] }),
                JSON.stringify({ objects: [ { o: "image", id: "a", html } ] })
            ];
            for (const content of unlinked) {
                getContext().init(() => saveLinks(ink.note, sheet(html)));
                expect(links()).toEqual([ target.note.noteId ]);
                getContext().init(() => saveLinks(ink.note, content));
                expect(links()).toEqual([]);
            }
        });
    });

    describe("handwriting note boxes", () => {
        it("relates a handwriting note to the notes its note boxes show", () => {
            const target = createNote("root", { title: "spec-ink-included" });
            const sheet = (objects: unknown[]) => JSON.stringify({ version: 2, paper: "blank", layout: "infinite", objects });
            const ink = createNote("root", { title: "spec-ink-boxes", type: "code", mime: HANDWRITING_MIME, content: sheet([]) });
            const links = () => ink.note.getRelations().filter((r) => r.name === "includeNoteLink" && !r.isDeleted).map((r) => r.value);

            const box = { o: "note", id: "n", noteId: target.note.noteId, x: 0, y: 0, w: 480, h: 320 };
            getContext().init(() => saveLinks(ink.note, sheet([ box, { o: "note", id: "m" }, { o: "image", noteId: target.note.noteId } ])));
            expect(links()).toEqual([ target.note.noteId ]);
            getContext().init(() => saveLinks(ink.note, sheet([])));
            expect(links()).toEqual([]);
        });
    });

    describe("handwriting images", () => {
        const sheet = (...urls: string[]) => {
            const pdfs = urls.filter((url) => url.endsWith("/open"));
            return JSON.stringify({
                version: 2, paper: "ruled", layout: "pages",
                ...(pdfs.length && { pdfs, sheets: pdfs.map((_pdf, index) => [ 1280, 720, index, 0 ]) }),
                objects: urls.filter((url) => !url.endsWith("/open"))
                    .map((url, index) => ({ o: "image", id: `i${index}`, url, x: 0, y: 0, w: 100, h: 50 }))
            });
        };
        const PDF = { role: "file", mime: "application/pdf", title: "slides.pdf", content: new Uint8Array([ 4, 5 ]) };
        const pdfUrlOf = (attachmentId: string | undefined) => `api/attachments/${attachmentId}/open`;
        const urlOf = (attachmentId: string | undefined) => `api/attachments/${attachmentId}/image/a.png`;
        const isScheduled = (attachmentId: string | undefined) =>
            !!becca.getAttachment(attachmentId ?? "")?.utcDateScheduledForErasureSince;

        it("keeps the images on the sheet and the thumbnail, and schedules the others for erasure", () => {
            const { note } = createNote("root", { type: "code", mime: HANDWRITING_MIME, content: sheet() });
            const [ used, removed, thumbnail ] = getContext().init(() => [
                note.saveAttachment(PNG),
                note.saveAttachment({ ...PNG, title: "removed.png" }),
                note.saveAttachment({ ...PNG, mime: "image/svg+xml", title: "handwriting-export.svg" })
            ]);

            getContext().init(() => noteService.updateNoteData(note.noteId, sheet(urlOf(used.attachmentId))));
            expect([ used, removed, thumbnail ].map((attachment) => isScheduled(attachment.attachmentId)))
                .toStrictEqual([ false, true, false ]);

            // Undoing the removal puts the image back on the sheet, which keeps its attachment.
            getContext().init(() => noteService.updateNoteData(note.noteId,
                sheet(urlOf(used.attachmentId), urlOf(removed.attachmentId))));
            expect(isScheduled(removed.attachmentId)).toBe(false);

            // The PDF that is the paper of the note is kept as well, until it is taken away.
            const pdf = getContext().init(() => note.saveAttachment(PDF));
            getContext().init(() => noteService.updateNoteData(note.noteId, sheet(pdfUrlOf(pdf.attachmentId))));
            expect(isScheduled(pdf.attachmentId)).toBe(false);
            getContext().init(() => noteService.updateNoteData(note.noteId, sheet()));
            expect(isScheduled(pdf.attachmentId)).toBe(true);
        });

        it("gives a duplicated note images of its own", async () => {
            const { note } = createNote("root", { type: "code", mime: HANDWRITING_MIME, content: sheet() });
            const image = getContext().init(() => note.saveAttachment(PNG));
            const pdf = getContext().init(() => note.saveAttachment(PDF));
            getContext().init(() => noteService.updateNoteData(note.noteId,
                sheet(urlOf(image.attachmentId), pdfUrlOf(pdf.attachmentId))));

            const copy = getContext().init(() => noteService.duplicateSubtree(note.noteId, "root")).note;
            await vi.waitFor(() => expect(copy.getAttachmentsByRole("file")).toHaveLength(1));
            const [ copied ] = copy.getAttachmentsByRole("image");
            const [ copiedPdf ] = copy.getAttachmentsByRole("file");
            expect(copied.attachmentId).not.toBe(image.attachmentId);
            expect(copiedPdf.attachmentId).not.toBe(pdf.attachmentId);
            expect(copy.getContent()).toBe(sheet(urlOf(copied.attachmentId), pdfUrlOf(copiedPdf.attachmentId)));
        });
    });

    describe("asyncPostProcessContent", () => {
        it("sets the link preview picture download going", async () => {
            // The pass itself is covered in image_download.spec.ts. What matters here is the wiring:
            // saving content is the only thing that starts it.
            const asked: string[] = [];
            initRequest(fakeRequestProvider({
                getImage: async (address: string) => {
                    asked.push(address);
                    const png = Buffer.from(
                        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAAMBAQDJ/pLvAAAAAElFTkSuQmCC",
                        "base64"
                    );
                    return png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength) as ArrayBuffer;
                }
            }));

            const { note } = createNote("root", {
                title: "spec-preview-wiring",
                content: `<section class="link-embed" data-url="https://example.com/p" data-favicon="https://example.com/f.png"></section>`
            });

            await getContext().init(() => noteService.asyncPostProcessContent(note, note.getContent()));

            expect(asked).toEqual([ "https://example.com/f.png" ]);
            expect(note.getAttachments().map((a) => a.role)).toStrictEqual([ "favicon" ]);
        });
    });

    describe("updateNoteData", () => {
        it("persists new content and extracts link relations", () => {
            const target = createNote("root", { title: "spec-update-target" });
            const note = createNote("root", { title: "spec-update", content: "<p>old</p>" }).note;

            const content = `<p>new <a href="#root/${target.note.noteId}">link</a></p>`;
            getContext().init(() => noteService.updateNoteData(note.noteId, content));

            expect(note.getContent()).toContain("new");
            expect(
                note.getRelations().some((r) => r.name === "internalLink" && r.value === target.note.noteId)
            ).toBe(true);
        });

        it("throws when the note is not available", () => {
            expect(() => getContext().init(() => noteService.updateNoteData("doesNotExist99", "<p>x</p>"))).toThrow(
                /not available for change/
            );
        });

        it("updates an attachment of the note by its ID and skips any other attachment ID", () => {
            const note = createNote("root", { title: "spec-update-att", content: "<p>x</p>" }).note;
            const other = createNote("root", { title: "spec-update-att-other" }).note;
            const attachment = { role: "file", mime: "application/json", title: "canvas.json" };
            const save = (owner: BNote, content: string) =>
                getContext().init(() => owner.saveAttachment({ ...attachment, content }));
            const own = save(note, "old");
            const foreign = save(other, "theirs");
            const row = (attachmentId: string | undefined, content: string) =>
                ({ ...attachment, attachmentId, ownerId: note.noteId, content });
            // `becca.getAttachment()` reads the row again, with its current blob.
            const contentOf = (attachmentId: string | undefined) =>
                attachmentId ? becca.getAttachment(attachmentId)?.getContent() : undefined;

            getContext().init(() => noteService.updateNoteData(note.noteId, "<p>x</p>", [
                row(own.attachmentId, "new"),
                row(foreign.attachmentId, "mine"),
                row("deletedAttachment99", "gone")
            ]));

            expect(contentOf(own.attachmentId)).toBe("new");
            expect(contentOf(foreign.attachmentId)).toBe("theirs");
            expect(note.getAttachments().map((a) => a.attachmentId))
                .toStrictEqual([ own.attachmentId ]);
        });

        it("keeps the images that a drawing saved along with the content shows again", () => {
            const note = createNote("root", { title: "spec-update-drawing" }).note;
            const drawing = saveDrawing(note, sceneOf([]));
            const image = getContext().init(() => note.saveAttachment(PNG));
            const content = "<figure class=\"include-note\" "
                + `data-attachment-id="${drawing.attachmentId}"></figure>`;
            const isScheduled = () =>
                !!becca.getAttachment(image.attachmentId ?? "")?.utcDateScheduledForErasureSince;

            getContext().init(() => noteService.updateNoteData(note.noteId, content));
            expect(isScheduled()).toBe(true);

            getContext().init(() => noteService.updateNoteData(note.noteId, content, [ {
                ...DRAWING, attachmentId: drawing.attachmentId, ownerId: note.noteId,
                content: sceneOf([ PNG.title ])
            } ]));
            expect(isScheduled()).toBe(false);
        });
    });

    describe("getPortableContent", () => {
        it("puts in a canvas drawing the images that it refers to", () => {
            const note = createNote("root", { title: "spec-portable" }).note;
            const inline = {
                id: "inline", mimeType: "image/png", dataURL: "data:image/png;base64,AA=="
            };
            const drawing = saveDrawing(note, sceneOf([ PNG.title, "inline" ], { inline }));
            getContext().init(() => {
                note.saveAttachment(PNG);
                note.saveAttachment({ ...PNG, title: "unused.png" });
                note.saveAttachment({ ...PNG, title: "inline" });
            });

            const portable = JSON.parse(decodeUtf8(noteService.getPortableContent(drawing)));
            expect(portable.files).toEqual({
                inline,
                [PNG.title]: {
                    id: PNG.title,
                    mimeType: "image/png",
                    dataURL: "data:image/png;base64,AQID",
                    created: expect.any(Number)
                }
            });
            const { elements } = JSON.parse(sceneOf([ PNG.title, "inline" ]));
            expect(portable.elements).toEqual(elements);
            const now = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 60_000);
            try {
                expect(JSON.parse(decodeUtf8(noteService.getPortableContent(drawing)))).toEqual(portable);
            } finally {
                now.mockRestore();
            }

            const json = getContext().init(() => note.saveAttachment({
                role: "file",
                mime: "application/json",
                title: "a.json",
                content: sceneOf([ PNG.title ])
            }));
            expect(decodeUtf8(noteService.getPortableContent(json))).toBe(sceneOf([ PNG.title ]));
            const malformed = saveDrawing(note, "{");
            expect(decodeUtf8(noteService.getPortableContent(malformed))).toBe("{");
        });
    });

    describe("duplicateSubtree", () => {
        it("duplicates a note and its descendants, remapping internal relations and appending a suffix", () => {
            const root = createNote("root", { title: "spec-dup-root" });
            const child = createNote(root.note.noteId, { title: "spec-dup-child" });

            // Add a relation from the parent to its own child so we can verify remapping.
            getContext().init(() => root.note.setRelation("myRel", child.note.noteId));

            const { note: dupNote } = getContext().init(() => noteService.duplicateSubtree(root.note.noteId, "root"));

            // A brand new note id is allocated.
            expect(dupNote.noteId).not.toBe(root.note.noteId);
            // The duplicate gets the "(dup)" suffix in its title.
            expect(dupNote.title).not.toBe(root.note.title);

            // The internal relation now points at the duplicated child, not the original.
            const dupChildren = dupNote.getChildNotes();
            expect(dupChildren).toHaveLength(1);
            expect(dupNote.getRelationValue("myRel")).toBe(dupChildren[0].noteId);
            expect(dupChildren[0].noteId).not.toBe(child.note.noteId);
        });

        it("duplicates only the note when withChildren is false, keeping references to the original children", () => {
            const parent = createNote("root", { title: "spec-dup-only" });
            const child = createNote(parent.note.noteId, { title: "spec-dup-only-child" });
            getContext().init(() => {
                parent.note.setLabel("iconClass", "bx bx-star");
                parent.note.setRelation("selfRel", parent.note.noteId);
                parent.note.setRelation("childRel", child.note.noteId);
                parent.note.setContent(`<p><a href="#root/${child.note.noteId}">child</a></p>`);
            });

            const { note: dupNote } = getContext().init(() =>
                noteService.duplicateSubtree(parent.note.noteId, "root", { withChildren: false }));

            expect(dupNote.noteId).not.toBe(parent.note.noteId);
            expect(dupNote.getChildNotes()).toHaveLength(0);
            expect(parent.note.getChildNotes().map((n) => n.noteId)).toStrictEqual([ child.note.noteId ]);
            expect(dupNote.getLabelValue("iconClass")).toBe("bx bx-star");
            expect(dupNote.getRelationValue("selfRel")).toBe(dupNote.noteId);
            expect(dupNote.getRelationValue("childRel")).toBe(child.note.noteId);
            expect(dupNote.getContent()).toContain(child.note.noteId);
        });

        it("gives the duplicate attachments of its own, which its content refers to", async () => {
            // A canvas refers to its images by the title of the attachment, not by its ID.
            const scene = JSON.stringify({ elements: [ { type: "image", fileId: "file1" } ] });
            const canvas = createNote("root", { title: "spec-dup-canvas", type: "canvas", content: scene }).note;
            const saved = getContext().init(() => ({
                image: canvas.saveAttachment({ role: "image", mime: "image/png", title: "file1", content: new Uint8Array([ 1, 2 ]) }),
                library: canvas.saveAttachment({ role: "canvasLibraryItem", mime: "application/json", title: "item", content: "{}" })
            }));

            const canvasCopy = getContext().init(() => noteService.duplicateSubtree(canvas.noteId, "root")).note;
            const copies = canvasCopy.getAttachments();
            expect(copies.map(({ role, title }) => [ role, title ]).sort()).toEqual([
                [ "canvasLibraryItem", "item" ], [ "image", "file1" ]
            ]);
            const copiedImage = copies.find(({ title }) => title === "file1");
            expect(copiedImage?.attachmentId).not.toBe(saved.image.attachmentId);
            expect([ ...(copiedImage?.getContent() as Uint8Array) ]).toEqual([ 1, 2 ]);
            expect(canvasCopy.getContent()).toBe(scene);
            expect(canvas.getAttachments()).toHaveLength(2);

            // A text note refers to an attachment by its ID, in the URL of an image or in a link.
            const text = createNote("root", { title: "spec-dup-text", content: "" }).note;
            const { picture, file, unused } = getContext().init(() => ({
                picture: text.saveAttachment({ role: "image", mime: "image/png", title: "a.png", content: new Uint8Array([ 3 ]) }),
                file: text.saveAttachment({ role: "file", mime: "text/plain", title: "notes.txt", content: "kept" }),
                unused: text.saveAttachment({ role: "image", mime: "image/png", title: "old.png", content: new Uint8Array([ 4 ]) })
            }));
            const html = (owner: BNote, pictureId?: string, fileId?: string) => (
                `<img src="api/attachments/${pictureId}/image/a.png">`
                + `<a href="#root/${owner.noteId}?viewMode=attachments&amp;attachmentId=${fileId}">notes</a>`
            );
            getContext().init(() => noteService.updateNoteData(text.noteId,
                html(text, picture.attachmentId, file.attachmentId)));
            expect(becca.getAttachment(unused.attachmentId ?? "")?.utcDateScheduledForErasureSince).toBeTruthy();

            const textCopy = getContext().init(() => noteService.duplicateSubtree(text.noteId, "root")).note;
            const copiedPicture = textCopy.getAttachmentsByRole("image").find(({ title }) => title === "a.png");
            const [ copiedFile ] = textCopy.getAttachmentsByRole("file");
            expect(copiedPicture?.attachmentId).toBeTruthy();
            expect(copiedFile?.attachmentId).toBeTruthy();
            expect(copiedPicture?.attachmentId).not.toBe(picture.attachmentId);
            expect(copiedFile?.attachmentId).not.toBe(file.attachmentId);
            await vi.waitFor(() => expect(textCopy.getContent())
                .toBe(html(textCopy, copiedPicture?.attachmentId, copiedFile?.attachmentId)));
            // The scan of the content found the copies and made no more of them, and an
            // attachment on its way to erasure was not copied.
            expect(textCopy.getAttachments().map(({ title }) => title).sort()).toEqual([ "a.png", "notes.txt" ]);
        });

        it("refuses to duplicate the root note", () => {
            expect(() => getContext().init(() => noteService.duplicateSubtree("root", "root"))).toThrow(
                /Duplicating root is not possible/
            );
        });
    });

    describe("saveRevisionIfNeeded", () => {
        // saveRevisionIfNeeded only creates a revision once the note is at least
        // `revisionSnapshotTimeInterval` seconds old (default 600s). A freshly
        // created note is ~0s old, so with the default interval the revision
        // branch is unreachable and the `disableVersioning` guard would never be
        // exercised. Force the interval to 0 so the branch becomes reachable, and
        // restore the original value afterwards so sibling tests are unaffected.
        let originalInterval: string;

        beforeAll(() => {
            originalInterval = optionService.getOption("revisionSnapshotTimeInterval");
            getContext().init(() => optionService.setOption("revisionSnapshotTimeInterval", "0"));
        });

        afterAll(() => {
            getContext().init(() => optionService.setOption("revisionSnapshotTimeInterval", originalInterval));
        });

        function revisionCount(note: BNote): number {
            return getSql().getValue<number>("SELECT COUNT(*) FROM revisions WHERE noteId = ?", [note.noteId]);
        }

        it("creates a revision for an eligible note without disableVersioning", () => {
            const note = createNote("root", {
                title: "spec-revision-eligible",
                content: "<p>x</p>"
            }).note;

            const before = revisionCount(note);
            getContext().init(() => noteService.saveRevisionIfNeeded(note));
            const after = revisionCount(note);

            expect(after).toBe(before + 1);
        });

        it("does nothing for notes with disableVersioning", () => {
            const note = createNote("root", {
                title: "spec-no-revision",
                content: "<p>x</p>",
                attributes: [
                    { type: "label", name: "disableVersioning", value: "", isInheritable: false, position: 10 }
                ]
            }).note;

            const before = revisionCount(note);
            getContext().init(() => noteService.saveRevisionIfNeeded(note));
            const after = revisionCount(note);

            expect(after).toBe(before);
        });
    });
});

const DRAWING = { role: "file", mime: CANVAS_ATTACHMENT_MIME, title: "Canvas.excalidraw" };
const PNG = {
    role: "image", mime: "image/png", title: "f1.png", content: new Uint8Array([ 1, 2, 3 ])
};

/** A canvas scene with an image element for each of `fileIds`, and `files` inline. */
function sceneOf(fileIds: string[], files: object = {}) {
    const elements = fileIds.map((fileId) => ({ type: "image", fileId }));
    return JSON.stringify({ type: "excalidraw", version: 2, elements, files });
}

function saveDrawing(note: BNote, content: string) {
    return getContext().init(() => note.saveAttachment({ ...DRAWING, content }));
}

/**
 * Characterization of the attachment-title derivation used by saveAttachments
 * (the inner label of an inline base64 `<a>` link → a plain-text title). Locks
 * the behavior so the underlying HTML-to-text implementation can be swapped
 * without regressing real-world inputs (filenames, entities, inline markup).
 */
describe("prepareTitle", () => {
    it("decodes HTML entities (named, decimal, hex)", () => {
        expect(prepareTitle("a &amp; b.txt")).toBe("a & b.txt");
        expect(prepareTitle("caf&eacute;.pdf")).toBe("café.pdf");
        expect(prepareTitle("&copy; report.docx")).toBe("© report.docx");
        expect(prepareTitle("price &lt; 100 &gt; 50.csv")).toBe("price < 100 > 50.csv");
        expect(prepareTitle("emoji &#x1F600; file.png")).toBe("emoji 😀 file.png");
    });

    it("strips inline tags, keeping their text", () => {
        expect(prepareTitle("<b>bold</b> name.jpg")).toBe("bold name.jpg");
        expect(prepareTitle('<span class="x">nested <i>tags</i></span>.svg')).toBe("nested tags.svg");
    });

    it("collapses runs of whitespace and trims", () => {
        expect(prepareTitle("spaced    out    name.dat")).toBe("spaced out name.dat");
        expect(prepareTitle("tab\tand\nnewline.bin")).toBe("tab and newline.bin");
        expect(prepareTitle("  leading & trailing  ")).toBe("leading & trailing");
    });

    it("passes plain filenames through unchanged and handles empty input", () => {
        expect(prepareTitle("document.pdf")).toBe("document.pdf");
        expect(prepareTitle("My File (1).png")).toBe("My File (1).png");
        expect(prepareTitle("")).toBe("");
    });
});

describe("notes service edge cases (real DB)", () => {
    const PROTECTED_KEY = encodeUtf8("fedcba9876543210");

    function undeleteContext() {
        return new TaskContext("spec-undelete", "undeleteNotes", null);
    }

    function deleteContext() {
        return new TaskContext("spec-delete", "deleteNotes", null);
    }

    afterEach(() => {
        protectedSessionService.resetDataKey();
        vi.restoreAllMocks();
    });

    describe("createNewNote", () => {
        it("places a note above its siblings under #newNotesOnTop, counting a position of 0", () => {
            const parent = createNote("root", { attributes: [ { type: "label", name: "newNotesOnTop", value: "" } ] });
            createNote(parent.note.noteId, { notePosition: 0 });
            createNote(parent.note.noteId, { notePosition: 20 });

            expect(createNote(parent.note.noteId).branch.notePosition).toBe(-10);
        });

        it("rejects launcher parents, non-launchers in the launcher bars, invalid dates and a missing type", () => {
            const launcher = createNote("root", { type: "launcher", content: "" });

            expect(() => createNote(launcher.note.noteId)).toThrow(ValidationError);
            expect(() => createNote("_lbAvailableLaunchers", { ignoreForbiddenParents: true })).toThrow(/Only 'launcher' notes/);
            expect(() => createNote("root", { dateCreated: "yesterday" })).toThrow();
            expect(() => createNote("root", { utcDateCreated: "yesterday" })).toThrow();
            expect(() => createNote("root", { type: "" as NoteType })).toThrow(/Note type is a required param/);
        });

        it("titles an untitled note with the default title when the parent has no #titleTemplate", () => {
            expect(createNote("root", { title: undefined }).note.title).toBeTruthy();
        });

        it("fails for a template that does not exist", () => {
            expect(() => createNote("root", { templateNoteId: "missingTemplate1" }))
                .toThrow(/Template note 'missingTemplate1' does not exist/);
        });

        it("copies a binary template's content and its file attachments, leaving out the images", () => {
            const template = createNote("root", { type: "file", mime: "application/octet-stream", content: new Uint8Array([ 7, 8 ]) }).note;
            getContext().init(() => {
                template.saveAttachment({ role: "file", mime: "text/plain", title: "notes.txt", content: "kept" });
                template.saveAttachment({ role: "image", mime: "image/png", title: "picture.png", content: "skipped" });
            });
            const emptyTemplate = createNote("root", { type: "file", mime: "application/octet-stream", content: "" }).note;

            const fromTemplate = createNote("root", { type: "file", mime: "application/pdf", templateNoteId: template.noteId, content: "" }).note;
            const fromEmpty = createNote("root", { type: "file", templateNoteId: emptyTemplate.noteId, content: "own" }).note;

            expect(fromTemplate.mime).toBe("application/pdf");
            expect([ ...new Uint8Array(fromTemplate.getContent() as Uint8Array) ]).toStrictEqual([ 7, 8 ]);
            expect(fromTemplate.getAttachments().map((attachment) => attachment.title)).toStrictEqual([ "notes.txt" ]);
            expect(fromEmpty.mime).toBe("application/octet-stream");
            expect(decodeUtf8(fromEmpty.getContent())).toBe("own");
        });
    });

    describe("createNewNoteWithTarget", () => {
        it("inherits a code parent's type and mime, places a note before a sibling and rejects an unknown target", () => {
            const codeParent = createNote("root", { type: "code", mime: "text/x-python", content: "" }).note;
            const sibling = createNote(codeParent.noteId);

            const { note, branch } = getContext().init(() =>
                noteService.createNewNoteWithTarget("before", sibling.branch.branchId, {
                    parentNoteId: codeParent.noteId, title: "spec-before", content: ""
                }));

            expect([ note.type, note.mime ]).toStrictEqual([ "code", "text/x-python" ]);

            // A handwriting note is a code note that a child does not take after.
            const sheet = createNote("root", { type: "code", mime: HANDWRITING_MIME, content: "{}" }).note;
            const child = getContext().init(() => noteService.createNewNoteWithTarget("into", undefined, {
                parentNoteId: sheet.noteId, title: "spec-under-sheet", content: ""
            })).note;
            expect([ child.type, child.mime ]).toStrictEqual([ "text", "text/html" ]);
            expect(branch.notePosition).toBeLessThan(sibling.branch.notePosition);
            expect(() => getContext().init(() => noteService.createNewNoteWithTarget("before", undefined, {
                parentNoteId: "root", title: "spec-no-target", content: "", type: "text"
            }))).toThrow(/Unknown target/);
        });
    });

    describe("protectNoteRecursively", () => {
        it("requires a protected session and leaves an already protected attachment alone", () => {
            const { note } = createNote("root");
            const attachment = getContext().init(() =>
                note.saveAttachment({ role: "file", mime: "text/plain", title: "secret.txt", content: "secret" }));
            const protect = () => getContext().init(() =>
                noteService.protectNoteRecursively(note, true, false, new TaskContext("spec-protect-twice", "protectNotes", { protect: true })));

            expect(protect).toThrow(/without active protected session/);

            protectedSessionService.setDataKey(PROTECTED_KEY);
            protect();
            const protectedBlobId = becca.getAttachmentOrThrow(attachment.attachmentId ?? "").blobId;
            protect();

            expect(becca.getAttachmentOrThrow(attachment.attachmentId ?? "").blobId).toBe(protectedBlobId);
        });

        it("logs and rethrows when an attachment cannot be protected", () => {
            const { note } = createNote("root");
            getContext().init(() => note.saveAttachment({ role: "file", mime: "text/plain", title: "stuck.txt", content: "x" }));
            const error = vi.spyOn(getLog(), "error");
            vi.spyOn(BAttachment.prototype, "setContent").mockImplementation(() => {
                throw new Error("cannot write");
            });

            protectedSessionService.setDataKey(PROTECTED_KEY);
            expect(() => getContext().init(() => noteService.protectNoteRecursively(
                note, true, false, new TaskContext("spec-protect-fail", "protectNotes", { protect: true })))).toThrow("cannot write");
            expect(error).toHaveBeenCalledTimes(2);
        });

        it("protects a note whose notifications fail to become private, logging a code", () => {
            const error = vi.spyOn(getLog(), "error");
            vi.spyOn(getNotificationService(), "protectNotificationsAbout")
                .mockImplementationOnce(() => {
                    throw new NotificationError("invalid-row");
                })
                .mockImplementationOnce(() => {
                    throw new Error("specProtectFault");
                });

            protectedSessionService.setDataKey(PROTECTED_KEY);
            const notes = [ createNote("root").note, createNote("root").note ];
            for (const note of notes) {
                getContext().init(() => noteService.protectNoteRecursively(note, true, false,
                    new TaskContext("spec-protect-notices", "protectNotes", { protect: true })));
            }

            const rows = getSql().getColumn("SELECT isProtected FROM notes WHERE noteId IN (?, ?)",
                notes.map((note) => note.noteId));
            expect(rows).toStrictEqual([ 1, 1 ]);
            const lines = error.mock.calls.map(([ line ]) => String(line));
            expect(lines.map((line) => /: ([a-z-]+)\.$/.exec(line)?.[1]))
                .toStrictEqual([ "invalid-row", "internal" ]);
            expect(lines.join("\n")).not.toContain("specProtectFault");
        });
    });

    describe("links", () => {
        it("finds bookmarks only on anchors without an href, and keeps their labels in sync", () => {
            expect(findBookmarks(`<a id="kept"></a><a id="link" href="#x">x</a>`)).toStrictEqual([ "kept" ]);

            const { note } = createNote("root");
            const bookmarks = () => note.getOwnedLabels("internalBookmark").map((label) => label.value).sort();
            getContext().init(() => noteService.updateNoteData(note.noteId, `<p><a id="one"></a><a id="two"></a></p>`));
            getContext().init(() => noteService.updateNoteData(note.noteId, `<p><a id="two"></a><a id="three"></a></p>`));

            expect(bookmarks()).toStrictEqual([ "three", "two" ]);
        });

        it("reads chat links from text blocks and tool calls only", () => {
            const found: Parameters<typeof findLlmChatLinks>[1] = [];
            findLlmChatLinks(JSON.stringify({ messages: [
                null,
                { role: "assistant", content: [
                    null,
                    { type: "thinking", content: "[[ignored]]" },
                    { type: "tool_call" },
                    { type: "tool_call", toolCall: { input: "not an object" } },
                    { type: "tool_call", toolCall: { input: { noteId: "toolNote1" } } }
                ] }
            ] }), found);

            expect(found).toStrictEqual([ { name: "internalLink", value: "toolNote1" } ]);
        });

        it("ignores a content embed without a note, and scans spreadsheets and canvases", () => {
            const target = createNote("root").note;
            const { note } = createNote("root");
            getContext().init(() => noteService.updateNoteData(note.noteId,
                `<section data-trilium-embed="web"></section><section data-trilium-embed="note" data-note-id="${target.noteId}"></section>`));
            expect(note.getRelations("includeNoteLink").map((relation) => relation.value)).toStrictEqual([ target.noteId ]);

            for (const type of [ "spreadsheet", "canvas" ] as const) {
                const typed = createNote("root", { type, mime: "application/json", content: "{}" }).note;
                expect(getContext().init(() => saveLinks(typed, "{}")).content).toBe("{}");
            }
        });

        it("logs a link scan that fails after a content change", async () => {
            const { note } = createNote("root");
            const error = vi.spyOn(getLog(), "error");
            vi.spyOn(note, "getOwnedRelations").mockImplementation(() => {
                throw new Error("relations unavailable");
            });

            await getContext().init(() => noteService.asyncPostProcessContent(note, "<p>x</p>"));

            expect(error).toHaveBeenCalledWith(expect.stringContaining("relations unavailable"));
        });

        it("throws for a scanned type whose content is binary", () => {
            const chat = createNote("root", { type: "llmChat", mime: "application/json", content: "{}" }).note;
            expect(() => getContext().init(() => saveLinks(chat, new Uint8Array([ 1 ])))).toThrow(/Unrecognized type/);
        });

        it("copies a foreign attachment of an unknown role once, reusing the copy on the next save", () => {
            const owner = createNote("root").note;
            const foreign = getContext().init(() =>
                owner.saveAttachment({ role: "customRole", mime: "text/plain", title: "foreign.txt", content: "foreign" }));
            const { note } = createNote("root");
            const content = `<p><a href="#root/${owner.noteId}?viewMode=attachments&attachmentId=${foreign.attachmentId}">f</a></p>`;

            getContext().init(() => noteService.updateNoteData(note.noteId, content));
            const [ copy ] = note.getAttachments();
            getContext().init(() => noteService.updateNoteData(note.noteId, content));

            expect(copy.role).toBe("customRole");
            expect(note.getAttachments().map((attachment) => attachment.attachmentId)).toStrictEqual([ copy.attachmentId ]);
        });

        it("keeps the place in a foreign attachment that a link to its copy points at", () => {
            const href = (noteId: string, attachmentId: string | undefined) =>
                `#root/${noteId}?viewMode=attachments&amp;attachmentId=${attachmentId}`;
            const owner = createNote("root").note;
            const pdf = getContext().init(() => owner.saveAttachment({
                role: "file", mime: "application/pdf", title: "manual.pdf", content: "%PDF-1.7"
            }));
            const { note } = createNote("root");
            const foreign = href(owner.noteId, pdf.attachmentId);

            const content = "<p><a class=\"reference-link\""
                + ` href="${foreign}&amp;heading=h1&amp;ntxId=x&amp;page=3">manual.pdf</a>`
                + `<a href="${foreign}">manual</a></p>`;
            getContext().init(() => noteService.updateNoteData(note.noteId, content));

            const [ copy ] = note.getAttachments();
            const local = href(note.noteId, copy.attachmentId);
            expect(note.getContent()).toBe("<p><a class=\"reference-link\""
                + ` href="${local}&amp;page=3&amp;heading=h1">manual.pdf</a>`
                + `<a href="${local}">manual</a></p>`);
        });
    });

    describe("updateNoteData attachments", () => {
        it("decodes base64 content and updates an attachment matched by title", () => {
            const { note } = createNote("root");
            const existing = getContext().init(() =>
                note.saveAttachment({ role: "file", mime: "text/plain", title: "by-title.txt", content: "old" }));
            const row = { ownerId: note.noteId, role: "file", mime: "text/plain" };

            getContext().init(() => noteService.updateNoteData(note.noteId, "<p>x</p>", [
                { ...row, title: "encoded.bin", mime: "application/octet-stream", content: "AQID", encoding: "base64" },
                { ...row, title: "by-title.txt", mime: "text/markdown", content: "new" }
            ]));
            getContext().init(() => noteService.updateNoteData(note.noteId, "<p>x</p>", [
                { ...row, title: "by-title.txt", content: "" }
            ]));

            const encoded = note.getAttachmentByTitle("encoded.bin");
            expect([ ...new Uint8Array(encoded?.getContent() as Uint8Array) ]).toStrictEqual([ 1, 2, 3 ]);
            const updated = becca.getAttachmentOrThrow(existing.attachmentId ?? "");
            expect(decodeUtf8(updated.getContent())).toBe("new");
            expect(note.getAttachments().filter((attachment) => attachment.title === "by-title.txt")).toHaveLength(1);
        });
    });

    describe("undeleteNote", () => {
        it("refuses a live note and an orphan whose fallback parent is missing", () => {
            const { note } = createNote("root");
            const parent = createNote("root").note;
            const orphan = createNote(parent.noteId).note;
            getContext().init(() => parent.deleteNote(null, deleteContext()));

            expect(getContext().init(() => noteService.undeleteNote(note.noteId, undeleteContext())).undeleted).toBe(false);
            expect(getContext().init(() => noteService.undeleteNote(orphan.noteId, undeleteContext(), {
                fallbackParentNoteId: "missingParent1"
            })).undeleted).toBe(false);
        });

        it("leaves out a child that was deleted on its own, restoring the rest of the deletion", () => {
            const parent = createNote("root").note;
            getContext().init(() => {
                parent.setLabel("restoredLabel", "yes");
                parent.saveAttachment({ role: "file", mime: "text/plain", title: "restored.txt", content: "x" });
            });
            const otherParent = createNote("root").note;
            const child = createNote(parent.noteId).note;
            getContext().init(() => child.cloneTo(otherParent.noteId));

            // Deleting the parent keeps the child, which still hangs under the other parent.
            getContext().init(() => parent.deleteNote(null, deleteContext()));
            getContext().init(() => child.deleteNote(null, deleteContext()));
            expect(getContext().init(() => noteService.undeleteNote(parent.noteId, undeleteContext())).undeleted).toBe(true);

            const restored = becca.getNoteOrThrow(parent.noteId);
            expect(restored.getChildNotes()).toStrictEqual([]);
            expect(restored.getLabelValue("restoredLabel")).toBe("yes");
            expect(restored.getAttachments().map((attachment) => attachment.title)).toStrictEqual([ "restored.txt" ]);
            expect(becca.getNote(child.noteId)).toBeNull();
        });
    });

    describe("duplicating", () => {
        it("duplicates the children only, and refuses the root and a missing note", () => {
            const original = createNote("root").note;
            createNote(original.noteId, { title: "spec-dup-without-root-child" });
            const target = createNote("root").note;

            getContext().init(() => noteService.duplicateSubtreeWithoutRoot(original.noteId, target.noteId));

            expect(target.getChildNotes().map((note) => note.title)).toStrictEqual([ "spec-dup-without-root-child" ]);
            expect(() => noteService.duplicateSubtreeWithoutRoot("root", target.noteId)).toThrow(/root/);
            expect(() => noteService.duplicateSubtreeWithoutRoot("missingNote1", target.noteId)).toThrow(/Unable to find/);
        });

        it("duplicates into another parent, links inside the subtree and clones within it, and code verbatim", () => {
            const original = createNote("root").note;
            const first = createNote(original.noteId).note;
            const second = createNote(original.noteId).note;
            const shared = createNote(first.noteId, { type: "code", mime: "text/plain", content: `#root/${first.noteId}` }).note;
            getContext().init(() => {
                shared.cloneTo(second.noteId);
                original.setContent(`<p><a href="#root/${first.noteId}">first</a></p>`);
            });
            const elsewhere = createNote("root").note;

            const { note: copy, branch } = getContext().init(() => noteService.duplicateSubtree(original.noteId, elsewhere.noteId));

            const [ firstCopy, secondCopy ] = copy.getChildNotes();
            const [ sharedCopy ] = firstCopy.getChildNotes();
            expect(branch.notePosition).not.toBeNull();
            expect(copy.getContent()).toContain(`#root/${firstCopy.noteId}`);
            expect(secondCopy.getChildNotes()).toStrictEqual([ sharedCopy ]);
            expect(sharedCopy.getContent()).toBe(`#root/${first.noteId}`);
        });

        it("refuses to duplicate a protected note without a protected session", () => {
            const { note } = createNote("root");
            protectedSessionService.setDataKey(PROTECTED_KEY);
            getContext().init(() =>
                noteService.protectNoteRecursively(note, true, false, new TaskContext("spec-dup-protect", "protectNotes", { protect: true })));
            protectedSessionService.resetDataKey();

            expect(() => getContext().init(() => noteService.duplicateSubtree(note.noteId, "root"))).toThrow(/protected session/);
        });
    });
});

describe("the labels of the reminder service in notes", () => {
    const STATE = "k3Jd82LmQp0x 2026-12-14 dismissed 2026-12-13T07:00:00.000Z "
        + "2026-12-13T07:20:04.512Z";

    /** The names of the attributes that a note owns, from the database. */
    function namesOf(noteId: string) {
        return getSql().getColumn<string>(/*sql*/`SELECT name FROM attributes
            WHERE noteId = ? AND isDeleted = 0 ORDER BY name`, [ noteId ]);
    }

    function writeStateOn(noteId: string) {
        const state = parseReminderState(STATE);
        if (!state) {
            throw new Error("The state of the spec does not parse.");
        }
        getContext().init(() => writeState(noteId, state));
        return getStateAttributeId(noteId, state.key);
    }

    it("are not taken from the attributes of a new note, a child: copy or a duplicate", () => {
        const parent = createNote("root").note;
        getContext().init(() => {
            new BAttribute({
                noteId: parent.noteId, type: "label", name: "child:reminder:mark", value: "x",
                position: 0
            }).save({ writer: REMINDER_WRITE });
            parent.addLabel("child:plain");
        });
        const created = createNote(parent.noteId, { attributes: [
            { type: "label", name: "reminder:state", value: STATE },
            { type: "label", name: "kept", value: "" }
        ] }).note;
        writeStateOn(created.noteId);

        const copy = getContext().init(() =>
            noteService.duplicateSubtree(created.noteId, "root")).note;

        expect(namesOf(created.noteId)).toEqual([ "kept", "plain", "reminder:state" ]);
        expect(namesOf(copy.noteId)).toEqual([ "kept", "plain" ]);
    });

    it("are put back under their IDs by the restore of a deleted note", () => {
        const note = createNote("root").note;
        const stateId = writeStateOn(note.noteId);
        getContext().init(() => note.deleteNote(null,
            new TaskContext("spec-delete", "deleteNotes", null)));
        expect(namesOf(note.noteId)).toEqual([]);

        const result = getContext().init(() => noteService.undeleteNote(note.noteId,
            new TaskContext("spec-undelete", "undeleteNotes", null)));

        expect(result.undeleted).toBe(true);
        expect(becca.getAttributeOrThrow(stateId).value).toBe(STATE);
        expect(namesOf(note.noteId)).toEqual([ "reminder:state" ]);
    });
});
