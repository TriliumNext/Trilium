import type { BulkAction } from "@triliumnext/commons";
import i18next from "i18next";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import becca from "../becca/becca.js";
import BAttribute from "../becca/entities/battribute.js";
import type BBranch from "../becca/entities/bbranch.js";
import type BNote from "../becca/entities/bnote.js";
import bulkActionService from "./bulk_actions.js";
import cloningService from "./cloning.js";
import config from "./config.js";
import { getContext } from "./context.js";
import { getLog } from "./log.js";
import noteService from "./notes.js";
import { parseReminderState, writeState } from "./reminders/state.js";
import { getSql } from "./sql/index.js";

let counter = 0;

/**
 * Creates a fresh text note under the given parent in the real in-memory DB.
 * Each call uses a unique title since the same fixture DB is shared between
 * the `it()`s in this file.
 */
function createNote(parentNoteId: string): { note: BNote; branch: BBranch } {
    counter++;
    return getContext().init(() =>
        noteService.createNewNote({
            parentNoteId,
            title: `bulk-actions-spec-${counter}`,
            content: "<p>hello</p>",
            type: "text"
        })
    );
}

describe("bulk_actions service (real DB)", () => {
    // The executeScript action runs a backend script, gated by the backendScriptingEnabled toggle.
    const originalScriptingEnabled = config.Security.backendScriptingEnabled;

    beforeAll(() => {
        config.Security.backendScriptingEnabled = true;
    });

    afterAll(() => {
        config.Security.backendScriptingEnabled = originalScriptingEnabled;
    });

    describe("executeActions", () => {
        it("skips note IDs that don't resolve to a note", () => {
            // No note exists for this id, so nothing should throw and no handler runs.
            expect(() =>
                getContext().init(() =>
                    bulkActionService.executeActions(
                        [{ name: "addLabel", labelName: "foo", labelValue: "bar" }],
                        ["doesNotExist123"]
                    )
                )
            ).not.toThrow();
        });

        it("accepts both an array and a Set of note IDs", () => {
            const a = createNote("root");
            const b = createNote("root");

            getContext().init(() =>
                bulkActionService.executeActions(
                    [{ name: "addLabel", labelName: "fromSet" }],
                    new Set([a.note.noteId, b.note.noteId])
                )
            );

            expect(a.note.hasLabel("fromSet")).toBe(true);
            expect(b.note.hasLabel("fromSet")).toBe(true);
        });

        it("isolates per-note handler failures and keeps applying to remaining notes", () => {
            const note = createNote("root");

            // executeScript throws (ReferenceError), but the failure is caught per action,
            // so the subsequent addLabel action still runs against the same note.
            const actions: BulkAction[] = [
                { name: "executeScript", script: "thisIsNotDefined()" },
                { name: "addLabel", labelName: "appliedAfterFailure" }
            ];

            expect(() => getContext().init(() => bulkActionService.executeActions(actions, [note.note.noteId]))).not.toThrow();
            expect(note.note.hasLabel("appliedAfterFailure")).toBe(true);
        });

        it("goes on with a note that is deleted already when an action on it fails", () => {
            const { note } = createNote("root");
            const deleteNote = vi.spyOn(note, "deleteNote");
            getContext().init(() => bulkActionService.executeActions([
                { name: "deleteNote" }, { name: "executeScript", script: "missing()" },
                { name: "deleteNote" }
            ], [ note.noteId ]));
            expect(becca.getNote(note.noteId)).toBeNull();
            expect(deleteNote).toHaveBeenCalledTimes(2);
        });
    });

    describe("label actions", () => {
        it("addLabel / updateLabelValue / renameLabel / deleteLabel", () => {
            const note = createNote("root");

            getContext().init(() =>
                bulkActionService.executeActions(
                    [{ name: "addLabel", labelName: "color", labelValue: "red" }],
                    [note.note.noteId]
                )
            );
            expect(note.note.getOwnedLabelValue("color")).toBe("red");

            getContext().init(() =>
                bulkActionService.executeActions(
                    [{ name: "updateLabelValue", labelName: "color", labelValue: "blue" }],
                    [note.note.noteId]
                )
            );
            expect(note.note.getOwnedLabelValue("color")).toBe("blue");

            getContext().init(() =>
                bulkActionService.executeActions(
                    [{ name: "renameLabel", oldLabelName: "color", newLabelName: "shade" }],
                    [note.note.noteId]
                )
            );
            expect(note.note.hasOwnedLabel("color")).toBe(false);
            expect(note.note.getOwnedLabelValue("shade")).toBe("blue");

            getContext().init(() =>
                bulkActionService.executeActions([{ name: "deleteLabel", labelName: "shade" }], [note.note.noteId])
            );
            expect(note.note.hasOwnedLabel("shade")).toBe(false);
        });

        it("skip the labels of the reminder service", () => {
            const { note } = createNote("root");
            const state = parseReminderState("k3Jd82LmQp0x 2026-12-14 dismissed "
                + "2026-12-13T07:00:00.000Z 2026-12-13T07:20:04.512Z");
            if (!state) {
                throw new Error("The state of the spec does not parse.");
            }
            getContext().init(() => {
                writeState(note.noteId, state);
                note.addLabel("plain", "x");
            });
            const rowsOf = () => getSql().getRows(/*sql*/`SELECT attributeId, name, value
                FROM attributes WHERE noteId = ? AND isDeleted = 0 ORDER BY name`, [ note.noteId ]);
            const before = rowsOf();

            getContext().init(() => bulkActionService.executeActions([
                { name: "addLabel", labelName: "reminder:mark", labelValue: "x" },
                { name: "updateLabelValue", labelName: "reminder:state", labelValue: "x" },
                { name: "renameLabel", oldLabelName: "reminder:state", newLabelName: "renamed" },
                { name: "renameLabel", oldLabelName: "plain", newLabelName: "child:reminder:mark" },
                { name: "deleteLabel", labelName: "reminder:state" }
            ], [ note.noteId ]));

            expect(rowsOf()).toEqual(before);
        });
    });

    describe("labels with translations", () => {
        /** Creates a note with inheritable labels and gives its ID. */
        function createWith(labels: Record<string, string>) {
            const { note } = createNote("root");
            getContext().init(() => {
                for (const [ name, value ] of Object.entries(labels)) {
                    note.addLabel(name, value, true);
                }
            });
            return note.noteId;
        }

        function apply(noteId: string, ...actions: BulkAction[]) {
            getContext().init(() => bulkActionService.executeActions(actions, [ noteId ]));
        }

        /** The labels of a note, which must be the same in Becca and in the database. */
        function labelsOf(noteId: string) {
            const labels = becca.getNoteOrThrow(noteId).getOwnedAttributes("label")
                .map(({ name, value }) => `${name}=${value}`)
                .sort();
            const rows = getSql().getColumn<string>(/*sql*/`SELECT name || '=' || value
                FROM attributes WHERE noteId = ? AND isDeleted = 0`, [ noteId ]);
            expect(rows.sort()).toEqual(labels);
            return labels;
        }

        function rename(oldLabelName: string, newLabelName: string): BulkAction {
            return { name: "renameLabel", oldLabelName, newLabelName };
        }

        it("renames the translations with their label, replacing those of the new name", () => {
            const noteId = createWith({
                a: "Hello", "locale:ro:a": "Salut", "locale:ro:b": "old", "locale:de:b": "alt",
                "locale:ro:c": "c"
            });
            apply(noteId, rename("a", "b"));

            expect(labelsOf(noteId)).toEqual([ "b=Hello", "locale:ro:b=Salut", "locale:ro:c=c" ]);
            const labels = becca.getNoteOrThrow(noteId).getOwnedAttributes("label");
            expect(labels.every((label) => label.isInheritable)).toBe(true);
        });

        it("leaves the translations where the new name is taken or cannot have any", () => {
            const taken = createWith({
                a: "Hello", "locale:ro:a": "Salut", b: "Welcome", "locale:de:b": "Willkommen"
            });
            apply(taken, rename("a", "b"));
            expect(labelsOf(taken))
                .toEqual([ "b=Hello", "b=Welcome", "locale:de:b=Willkommen", "locale:ro:a=Salut" ]);

            // The name is taken in the form that it is stored in.
            const other = createWith({ a: "Hello", "locale:ro:a": "Salut", b_c: "Welcome" });
            apply(other, rename("a", "b c"));
            expect(labelsOf(other)).toEqual([ "b_c=Hello", "b_c=Welcome", "locale:ro:a=Salut" ]);

            const setting = createWith({ a: "red", "locale:ro:a": "roșu" });
            apply(setting, rename("a", "color"));
            expect(labelsOf(setting)).toEqual([ "color=red", "locale:ro:a=roșu" ]);

            const same = createWith({ a: "Hello", "locale:ro:a": "Salut" });
            apply(same, rename("a", "a"));
            expect(labelsOf(same)).toEqual([ "a=Hello", "locale:ro:a=Salut" ]);

            const withoutDefault = createWith({ "locale:ro:a": "Salut", "locale:ro:b": "Hei" });
            const before = labelsOf(withoutDefault);
            apply(withoutDefault, rename("a", "b"));
            expect(labelsOf(withoutDefault)).toEqual(before);
        });

        it("changes one translation alone by its stored name", () => {
            const noteId = createWith({ a: "Hello", "locale:ro:a": "Salut", "locale:de:a": "x" });
            apply(noteId, rename("locale:ro:a", "locale:fr:a"),
                { name: "deleteLabel", labelName: "locale:de:a" });
            expect(labelsOf(noteId)).toEqual([ "a=Hello", "locale:fr:a=Salut" ]);
        });

        it("refuses an empty new name before it changes anything", () => {
            const noteId = createWith({
                a: "Hello", "locale:ro:a": "Salut", "locale:ro:unnamed": "x"
            });
            const before = labelsOf(noteId);
            for (const newName of [ "", "  ", undefined as unknown as string ]) {
                apply(noteId, rename("a", newName));
                expect(labelsOf(noteId), `"${newName}"`).toEqual(before);
            }
        });

        it("writes a label and its translations together, or none of them", () => {
            /** Makes the next write of the label `name` fail, as on a full disk. */
            function failOnce(method: "save" | "markAsDeleted", name: string) {
                const original = BAttribute.prototype[method] as (...args: unknown[]) => unknown;
                const spy = vi.spyOn(BAttribute.prototype, method)
                    .mockImplementation(function (this: BAttribute, ...args: unknown[]) {
                        if (this.name !== name) {
                            return original.apply(this, args) as never;
                        }
                        spy.mockRestore();
                        throw new Error("The disk is full.");
                    });
            }

            const renamed = [ "b=Hello", "locale:ro:b=Salut" ];
            const cases: [ "save" | "markAsDeleted", string, BulkAction, string[] ][] = [
                [ "save", "b", rename("a", "b"), renamed ],
                [ "save", "locale:ro:b", rename("a", "b"), renamed ],
                [ "markAsDeleted", "locale:ro:a", { name: "deleteLabel", labelName: "a" },
                    [ "locale:de:b=alt" ] ]
            ];
            for (const [ method, failing, action, after ] of cases) {
                const noteId = createWith({
                    a: "Hello", "locale:ro:a": "Salut", "locale:de:b": "alt"
                });
                const before = labelsOf(noteId);

                failOnce(method, failing);
                apply(noteId, action);
                expect(labelsOf(noteId), `${action.name} fails at ${failing}`).toEqual(before);

                // The next action of the same batch works on the note that Becca loaded again.
                failOnce(method, failing);
                apply(noteId, action, action);
                expect(labelsOf(noteId), `${action.name} again`).toEqual(after);
            }
        });

        it("deletes a label with its translations, so that none comes back with the name", () => {
            const noteId = createWith({ a: "Hello", "locale:ro:a": "Salut", "locale:ro:b": "b" });
            const withoutDefault = createWith({ "locale:ro:a": "Salut" });
            for (const id of [ noteId, withoutDefault ]) {
                apply(id, { name: "deleteLabel", labelName: "a" });
            }
            expect(labelsOf(noteId)).toEqual([ "locale:ro:b=b" ]);
            expect(labelsOf(withoutDefault)).toEqual([]);
        });

        it("applies an action with an empty name to all labels, translations included", () => {
            const [ deleted, renamed ] = [ 1, 2 ].map(
                () => createWith({ a: "Hello", "locale:ro:a": "Salut" }));
            apply(deleted, { name: "deleteLabel", labelName: "" });
            expect(labelsOf(deleted)).toEqual([]);
            apply(renamed, rename("", "b"));
            expect(labelsOf(renamed)).toEqual([ "b=Hello", "b=Salut" ]);
        });

        it("deletes the label alone with `keepTranslations`", () => {
            const noteId = createWith({ a: "Design", "locale:ro:a": "Proiectare" });
            apply(noteId, { name: "deleteLabel", labelName: "a", keepTranslations: true });
            expect(labelsOf(noteId)).toEqual([ "locale:ro:a=Proiectare" ]);
        });
    });

    describe("relation actions", () => {
        it("addRelation / updateRelationTarget / renameRelation / deleteRelation", () => {
            const note = createNote("root");
            const targetA = createNote("root");
            const targetB = createNote("root");

            getContext().init(() =>
                bulkActionService.executeActions(
                    [{ name: "addRelation", relationName: "link", targetNoteId: targetA.note.noteId }],
                    [note.note.noteId]
                )
            );
            expect(note.note.getOwnedRelationValue("link")).toBe(targetA.note.noteId);

            getContext().init(() =>
                bulkActionService.executeActions(
                    [{ name: "updateRelationTarget", relationName: "link", targetNoteId: targetB.note.noteId }],
                    [note.note.noteId]
                )
            );
            expect(note.note.getOwnedRelationValue("link")).toBe(targetB.note.noteId);

            getContext().init(() =>
                bulkActionService.executeActions(
                    [{ name: "renameRelation", oldRelationName: "link", newRelationName: "ref" }],
                    [note.note.noteId]
                )
            );
            expect(note.note.getOwnedRelations("link").length).toBe(0);
            expect(note.note.getOwnedRelationValue("ref")).toBe(targetB.note.noteId);

            getContext().init(() =>
                bulkActionService.executeActions([{ name: "deleteRelation", relationName: "ref" }], [note.note.noteId])
            );
            expect(note.note.getOwnedRelations("ref").length).toBe(0);
        });
    });

    it("renameLabel / renameRelation keep inheritable attributes inheritable", () => {
        const note = createNote("root");
        getContext().init(() => {
            note.note.addLabel("color", "red", true);
            note.note.addRelation("link", "root", true);
            bulkActionService.executeActions(
                [
                    { name: "renameLabel", oldLabelName: "color", newLabelName: "shade" },
                    { name: "renameRelation", oldRelationName: "link", newRelationName: "ref" }
                ],
                [note.note.noteId]
            );
        });

        expect(note.note.getOwnedLabel("shade")).toMatchObject({ value: "red", isInheritable: true });
        expect(note.note.getOwnedRelation("ref")).toMatchObject({ value: "root", isInheritable: true });
    });

    describe("renameNote", () => {
        it("evaluates the new title as a template with `note` in scope", () => {
            const note = createNote("root");

            getContext().init(() =>
                bulkActionService.executeActions(
                    [{ name: "renameNote", newTitle: "Prefix - ${note.noteId}" }],
                    [note.note.noteId]
                )
            );

            expect(note.note.title).toBe(`Prefix - ${note.note.noteId}`);
        });

        it("reads the default of a label, whatever the display language", () => {
            const { note } = createNote("root");
            getContext().init(() => {
                note.addLabel("greeting", "Hello");
                note.addLabel("locale:ro:greeting", "Salut");
            });
            const language = i18next.language;
            i18next.language = "ro";
            getContext().init(() => bulkActionService.executeActions(
                [ { name: "renameNote", newTitle: "${note.getLabelValue('greeting')} 1" } ],
                [ note.noteId ]
            ));
            i18next.language = language;

            expect(note.title).toBe("Hello 1");
        });

        it("leaves the title untouched when the evaluated value is identical", () => {
            const note = createNote("root");
            const original = note.note.title;

            getContext().init(() =>
                bulkActionService.executeActions(
                    [{ name: "renameNote", newTitle: original }],
                    [note.note.noteId]
                )
            );

            expect(note.note.title).toBe(original);
        });
    });

    describe("executeScript", () => {
        it("runs the script against the note and persists changes", () => {
            const note = createNote("root");

            getContext().init(() =>
                bulkActionService.executeActions(
                    [{ name: "executeScript", script: "note.setLabel('scripted', 'yes')" }],
                    [note.note.noteId]
                )
            );

            expect(note.note.getOwnedLabelValue("scripted")).toBe("yes");
        });

        it("persists mutations even when the script returns early", () => {
            // A top-level `return` (used to exit early) must not skip the implicit
            // note.save(). A title change only reaches the DB via note.save(), so we
            // assert against the persisted row (the in-memory becca entity reflects the
            // mutation regardless of whether save() ran).
            const note = createNote("root");

            getContext().init(() =>
                bulkActionService.executeActions(
                    [{ name: "executeScript", script: "note.title = 'renamed by script';\nreturn;" }],
                    [note.note.noteId]
                )
            );

            const persistedTitle = getSql().getValue<string>("SELECT title FROM notes WHERE noteId = ?", [note.note.noteId]);
            expect(persistedTitle).toBe("renamed by script");
        });

        it("is a no-op for an empty / whitespace-only script", () => {
            const note = createNote("root");
            const labelsBefore = note.note.getOwnedAttributes().length;

            expect(() =>
                getContext().init(() =>
                    bulkActionService.executeActions([{ name: "executeScript", script: "   " }], [note.note.noteId])
                )
            ).not.toThrow();
            expect(note.note.getOwnedAttributes().length).toBe(labelsBefore);
        });
    });

    describe("deleteNote", () => {
        it("marks the targeted note as deleted", () => {
            const note = createNote("root");

            getContext().init(() =>
                bulkActionService.executeActions([{ name: "deleteNote" }], [note.note.noteId])
            );

            expect(note.note.isDeleted).toBe(true);
        });
    });

    describe("saveRevision", () => {
        it("saves a named revision capturing the note's current content", () => {
            const note = createNote("root");
            expect(note.note.getRevisions().length).toBe(0);

            getContext().init(() =>
                bulkActionService.executeActions([{ name: "saveRevision", revisionName: "milestone" }], [note.note.noteId])
            );

            const revisions = note.note.getRevisions();
            expect(revisions.length).toBe(1);
            // The revision "name" is stored in its description field.
            expect(revisions[0].description).toBe("milestone");
        });

        it("saves an unnamed revision when no name is provided", () => {
            const note = createNote("root");

            getContext().init(() =>
                bulkActionService.executeActions([{ name: "saveRevision" }], [note.note.noteId])
            );

            const revisions = note.note.getRevisions();
            expect(revisions.length).toBe(1);
            expect(revisions[0].description).toBe("");
        });

        it("skips a note whose content is not available", () => {
            const note = createNote("root");
            vi.spyOn(note.note, "isContentAvailable").mockReturnValue(false);

            getContext().init(() =>
                bulkActionService.executeActions([ { name: "saveRevision" } ], [ note.note.noteId ])
            );

            expect(note.note.getRevisions().length).toBe(0);
        });
    });

    describe("deleteRevisions", () => {
        it("erases all revisions of the targeted note", () => {
            const note = createNote("root");

            getContext().init(() => note.note.saveRevision());
            expect(note.note.getRevisions().length).toBeGreaterThan(0);

            getContext().init(() =>
                bulkActionService.executeActions([{ name: "deleteRevisions" }], [note.note.noteId])
            );

            expect(note.note.getRevisions().length).toBe(0);
        });
    });

    describe("moveNote", () => {
        it("moves a single-parent note to the target parent", () => {
            const note = createNote("root");
            const target = createNote("root");

            getContext().init(() =>
                bulkActionService.executeActions(
                    [{ name: "moveNote", targetParentNoteId: target.note.noteId }],
                    [note.note.noteId]
                )
            );

            expect(target.note.getChildNotes().some((n) => n.noteId === note.note.noteId)).toBe(true);
            expect(becca.getBranchFromChildAndParent(note.note.noteId, "root")).toBeNull();
        });

        it("clones (rather than moves) a note that has multiple parents", () => {
            const note = createNote("root");
            const secondParent = createNote("root");
            const target = createNote("root");

            // Give the note a second branch so getParentBranches().length > 1.
            getContext().init(() =>
                cloningService.cloneNoteToParentNote(note.note.noteId, secondParent.note.noteId)
            );
            expect(note.note.getParentBranches().length).toBeGreaterThan(1);

            getContext().init(() =>
                bulkActionService.executeActions(
                    [{ name: "moveNote", targetParentNoteId: target.note.noteId }],
                    [note.note.noteId]
                )
            );

            // A clone is created under the target while the originals remain.
            expect(becca.getBranchFromChildAndParent(note.note.noteId, target.note.noteId)).not.toBeNull();
            expect(becca.getBranchFromChildAndParent(note.note.noteId, "root")).not.toBeNull();
        });

        it("logs a refused move of a single-parent note", () => {
            const note = createNote("root");
            const info = vi.spyOn(getLog(), "info");

            try {
                getContext().init(() =>
                    bulkActionService.executeActions(
                        [ { name: "moveNote", targetParentNoteId: note.note.noteId } ],
                        [ note.note.noteId ]
                    )
                );

                expect(info).toHaveBeenCalledWith(expect.stringContaining(
                    `Moving/cloning note ${note.note.noteId} to ${note.note.noteId} failed`));
                expect(becca.getBranchFromChildAndParent(note.note.noteId, "root")).not.toBeNull();
            } finally {
                info.mockRestore();
            }
        });

        it("leaves the note in place when the clone is refused", () => {
            const note = createNote("root");
            const secondParent = createNote("root");
            getContext().init(() =>
                cloningService.cloneNoteToParentNote(note.note.noteId, secondParent.note.noteId)
            );

            getContext().init(() =>
                bulkActionService.executeActions(
                    [ { name: "moveNote", targetParentNoteId: note.note.noteId } ],
                    [ note.note.noteId ]
                )
            );

            expect(note.note.getParentNotes().map((parent) => parent.noteId).sort())
                .toStrictEqual([ "root", secondParent.note.noteId ].sort());
        });

        it("is a no-op when the target parent does not exist", () => {
            const note = createNote("root");

            expect(() =>
                getContext().init(() =>
                    bulkActionService.executeActions(
                        [{ name: "moveNote", targetParentNoteId: "doesNotExist123" }],
                        [note.note.noteId]
                    )
                )
            ).not.toThrow();

            // The note stays where it was.
            expect(becca.getBranchFromChildAndParent(note.note.noteId, "root")).not.toBeNull();
        });
    });

    describe("executeActionsFromNote", () => {
        it("reads, parses and applies actions stored in the note's `action` labels", () => {
            const definitionNote = createNote("root");
            const target = createNote("root");

            getContext().init(() => {
                definitionNote.note.addLabel("action", JSON.stringify({ name: "addLabel", labelName: "fromDefinition", labelValue: "1" }));
                definitionNote.note.addLabel("action", JSON.stringify({ name: "addLabel", labelName: "second", labelValue: "2" }));
            });

            getContext().init(() =>
                bulkActionService.executeActionsFromNote(definitionNote.note, [target.note.noteId])
            );

            expect(target.note.getOwnedLabelValue("fromDefinition")).toBe("1");
            expect(target.note.getOwnedLabelValue("second")).toBe("2");
        });

        it("skips malformed JSON and unknown action handlers, applying only the valid ones", () => {
            const definitionNote = createNote("root");
            const target = createNote("root");

            getContext().init(() => {
                // Invalid JSON.
                definitionNote.note.addLabel("action", "{ not valid json");
                // Unknown handler name.
                definitionNote.note.addLabel("action", JSON.stringify({ name: "noSuchHandler", foo: "bar" }));
                // Valid action.
                definitionNote.note.addLabel("action", JSON.stringify({ name: "addLabel", labelName: "valid", labelValue: "ok" }));
            });

            expect(() =>
                getContext().init(() =>
                    bulkActionService.executeActionsFromNote(definitionNote.note, [target.note.noteId])
                )
            ).not.toThrow();

            expect(target.note.getOwnedLabelValue("valid")).toBe("ok");
        });
    });

    describe("convertNote", () => {
        function createMarkdownNote(): BNote {
            counter++;
            return getContext().init(() =>
                noteService.createNewNote({
                    parentNoteId: "root",
                    title: `bulk-convert-md-${counter}`,
                    content: "# Heading",
                    type: "code",
                    mime: "text/x-markdown"
                }).note
            );
        }

        it("converts only notes matching the conversion's source type, skipping the rest", () => {
            const textNote = createNote("root").note;
            const markdownNote = createMarkdownNote();

            getContext().init(() =>
                bulkActionService.executeActions(
                    [{ name: "convertNote", conversion: "htmlToMarkdown" }],
                    [textNote.noteId, markdownNote.noteId]
                )
            );

            // The text note is converted to a Markdown code note...
            expect(textNote.type).toBe("code");
            expect(textNote.mime).toBe("text/x-markdown");
            // ...while the already-Markdown note is left untouched.
            expect(markdownNote.type).toBe("code");
            expect(markdownNote.getContent()).toBe("# Heading");
        });

        it("converts a Markdown note back to a text note", () => {
            const markdownNote = createMarkdownNote();

            getContext().init(() =>
                bulkActionService.executeActions(
                    [{ name: "convertNote", conversion: "markdownToHtml" }],
                    [markdownNote.noteId]
                )
            );

            expect(markdownNote.type).toBe("text");
            expect(markdownNote.mime).toBe("text/html");
            expect(markdownNote.getContent()).toContain("<h2>Heading</h2>");
        });

        it("does nothing for an unknown or unset conversion", () => {
            const textNote = createNote("root").note;

            expect(() =>
                getContext().init(() =>
                    bulkActionService.executeActions(
                        [{ name: "convertNote", conversion: "" as never }],
                        [textNote.noteId]
                    )
                )
            ).not.toThrow();

            expect(textNote.type).toBe("text");
        });
    });
});
