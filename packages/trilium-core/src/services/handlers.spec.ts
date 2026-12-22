import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import becca from "../becca/becca.js";
import BAttribute from "../becca/entities/battribute.js";
import BBranch from "../becca/entities/bbranch.js";
import { buildNote } from "../test/becca_easy_mocking.js";
import config from "./config.js";
import eventService from "./events.js";
import handlers from "./handlers.js";
import hiddenSubtreeService from "./hidden_subtree.js";
import noteService from "./notes.js";
import oneTimeTimer from "./one_time_timer.js";
import scriptService from "./script.js";
import treeService from "./tree.js";
import userHomes from "./user_homes.js";
import { randomString } from "./utils/index.js";

// handlers.ts only subscribes to events at import time, so it is otherwise
// covered incidentally (whenever some unrelated test happens to fire one of
// these events), which makes its coverage flaky. These tests drive the handlers
// deterministically by emitting the events and spying on the downstream
// singletons (which handlers.ts holds direct references to).

function addAttribute(noteId: string, type: "label" | "relation", name: string, value: string) {
    return new BAttribute({ noteId, attributeId: randomString(12), type, name, value, position: 0, isInheritable: false });
}

describe("handlers", () => {
    const originalScriptingEnabled = config.Security.backendScriptingEnabled;

    let sortNotesIfNeeded: ReturnType<typeof vi.spyOn>;
    let executeNoteNoException: ReturnType<typeof vi.spyOn>;
    let duplicateSubtree: ReturnType<typeof vi.spyOn>;
    let scheduleExecution: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
        becca.reset();
        buildNote({ id: "root", title: "root" });
        config.Security.backendScriptingEnabled = true;

        sortNotesIfNeeded = vi.spyOn(treeService, "sortNotesIfNeeded").mockImplementation(() => {});
        executeNoteNoException = vi.spyOn(scriptService, "executeNoteNoException").mockImplementation(() => {});
        duplicateSubtree = vi.spyOn(noteService, "duplicateSubtreeWithoutRoot").mockImplementation(() => {});
        scheduleExecution = vi.spyOn(oneTimeTimer, "scheduleExecution").mockImplementation(() => {});
        vi.spyOn(hiddenSubtreeService, "checkHiddenSubtree").mockImplementation(() => {});
    });

    afterEach(() => {
        vi.restoreAllMocks();
        config.Security.backendScriptingEnabled = originalScriptingEnabled;
    });

    describe("runAttachedRelations", () => {
        it("does nothing when backend scripting is disabled", () => {
            config.Security.backendScriptingEnabled = false;
            buildNote({ id: "target", type: "code", mime: "application/javascript;env=backend", content: "" });
            const note = buildNote({ id: "src" });
            addAttribute("src", "relation", "runOnNoteChange", "target");

            handlers.runAttachedRelations(note, "runOnNoteChange", note);
            expect(executeNoteNoException).not.toHaveBeenCalled();
        });

        it("executes each unique target note exactly once", () => {
            const target = buildNote({ id: "target", type: "code", mime: "application/javascript;env=backend", content: "" });
            const note = buildNote({ id: "src" });
            // Two relations pointing at the same target — must only execute once.
            addAttribute("src", "relation", "runOnNoteChange", "target");
            addAttribute("src", "relation", "runOnNoteChange", "target");

            handlers.runAttachedRelations(note, "runOnNoteChange", note);
            expect(executeNoteNoException).toHaveBeenCalledTimes(1);
            expect(executeNoteNoException).toHaveBeenCalledWith(target, expect.objectContaining({ originEntity: note }));
        });

        it("ignores relations whose target note is missing", () => {
            const note = buildNote({ id: "src" });
            addAttribute("src", "relation", "runOnNoteChange", "does-not-exist");

            handlers.runAttachedRelations(note, "runOnNoteChange", note);
            expect(executeNoteNoException).not.toHaveBeenCalled();
        });
    });

    describe("NOTE_TITLE_CHANGED", () => {
        it("runs runOnNoteTitleChange scripts", () => {
            const target = buildNote({ id: "t2", type: "code", mime: "application/javascript;env=backend", content: "" });
            const note = buildNote({ id: "s2" });
            addAttribute("s2", "relation", "runOnNoteTitleChange", "t2");

            eventService.emit(eventService.NOTE_TITLE_CHANGED, note);
            expect(executeNoteNoException).toHaveBeenCalledWith(target, expect.anything());
        });

        it("re-sorts a sorted parent", () => {
            buildNote({ id: "par2", children: [{ id: "chld2" }] });
            addAttribute("par2", "label", "sorted", "");
            const child = becca.notes["chld2"];
            expect(child).toBeDefined();

            eventService.emit(eventService.NOTE_TITLE_CHANGED, child);
            expect(sortNotesIfNeeded).toHaveBeenCalledWith("par2");
        });
    });

    describe("ENTITY_CHANGED (attributes)", () => {
        it("re-sorts the owning note when a 'sorted' label changes", () => {
            buildNote({ id: "p" });
            const attr = addAttribute("p", "label", "sorted", "");

            eventService.emit(eventService.ENTITY_CHANGED, { entityName: "attributes", entity: attr });
            expect(sortNotesIfNeeded).toHaveBeenCalledWith("p");
        });

        it("re-sorts the parent only when the changed label is one of the #sorted levels", () => {
            buildNote({ id: "ml-par", children: [{ id: "ml-chld" }] });
            addAttribute("ml-par", "label", "sorted", "#priority desc, #dueDate, title");

            const unrelated = addAttribute("ml-chld", "label", "priorityNote", "x");
            eventService.emit(eventService.ENTITY_CHANGED, {
                entityName: "attributes", entity: unrelated
            });
            // A bare `title` is the note's title, not a label.
            const titleLabel = addAttribute("ml-chld", "label", "title", "x");
            eventService.emit(eventService.ENTITY_CHANGED, {
                entityName: "attributes", entity: titleLabel
            });
            expect(sortNotesIfNeeded).not.toHaveBeenCalledWith("ml-par");

            const dueDate = addAttribute("ml-chld", "label", "dueDate", "2026-01-01");
            eventService.emit(eventService.ENTITY_CHANGED, {
                entityName: "attributes", entity: dueDate
            });
            expect(sortNotesIfNeeded).toHaveBeenCalledWith("ml-par");
        });

        it("re-sorts the parent when a sort-affecting label (e.g. 'top') changes", () => {
            buildNote({ id: "par", children: [{ id: "chld" }] });
            addAttribute("par", "label", "sorted", "title");
            const topAttr = addAttribute("chld", "label", "top", "");

            eventService.emit(eventService.ENTITY_CHANGED, { entityName: "attributes", entity: topAttr });
            expect(sortNotesIfNeeded).toHaveBeenCalledWith("par");
        });

        it("re-sorts the parents of notes that inherit a change to a #sorted label", () => {
            buildNote({ id: "ai-tpl" });
            buildNote({ id: "ai-folder", children: [{ id: "ai-clone" }] });
            buildNote({
                id: "ai-par",
                "#sorted": "#archived last",
                children: [{ id: "ai-chld", "~template": "ai-tpl" }, { id: "ai-other" }]
            });
            buildNote({ id: "ai-plain", "#sorted": "", children: [{ id: "ai-plain-chld" }] });
            new BBranch({
                noteId: "ai-clone", parentNoteId: "ai-par", branchId: "ai-par_ai-clone"
            });
            new BBranch({
                noteId: "ai-clone", parentNoteId: "ai-plain", branchId: "ai-plain_ai-clone"
            });

            const templateArchived = addAttribute("ai-tpl", "label", "archived", "");
            eventService.emit(eventService.ENTITY_CHANGED, {
                entityName: "attributes", entity: templateArchived
            });
            expect(sortNotesIfNeeded).toHaveBeenCalledWith("ai-par");
            sortNotesIfNeeded.mockClear();

            const folderArchived = new BAttribute({
                noteId: "ai-folder", attributeId: randomString(12), type: "label",
                name: "archived", value: "", position: 0, isInheritable: true
            });
            eventService.emit(eventService.ENTITY_CHANGED, {
                entityName: "attributes", entity: folderArchived
            });
            expect(sortNotesIfNeeded).toHaveBeenCalledWith("ai-par");
            // `ai-plain` also holds the clone, but its #sorted does not name #archived.
            expect(sortNotesIfNeeded).not.toHaveBeenCalledWith("ai-plain");
        });
    });

    describe("ENTITY_CREATED (template relation)", () => {
        it("copies template content and subtree into an empty note", () => {
            buildNote({ id: "tmpl", type: "text", mime: "text/html", content: "TEMPLATE BODY" });
            const note = buildNote({ id: "n", type: "text", mime: "text/html", content: "" });
            const setContent = vi.spyOn(note, "setContent").mockImplementation(() => {});
            vi.spyOn(note, "save").mockReturnValue(note);
            const rel = addAttribute("n", "relation", "template", "tmpl");

            eventService.emit(eventService.ENTITY_CREATED, { entityName: "attributes", entity: rel });

            expect(setContent).toHaveBeenCalledWith("TEMPLATE BODY");
            expect(duplicateSubtree).toHaveBeenCalledWith("tmpl", "n");
        });
    });

    describe("template re-sorting", () => {
        it("re-sorts the parents of notes reached through inherited and chained templates", () => {
            buildNote({ id: "tc-tpl" });
            buildNote({ id: "tc-tpl2", "~template": "tc-tpl" });
            buildNote({ id: "tc-folder", children: [{ id: "tc-chld" }] });
            new BAttribute({
                noteId: "tc-folder", attributeId: randomString(12), type: "relation",
                name: "template", value: "tc-tpl", position: 0, isInheritable: true
            });
            buildNote({ id: "tc-par", "#sorted": "#archived last" });
            new BBranch({ noteId: "tc-chld", parentNoteId: "tc-par", branchId: "tc-par_tc-chld" });
            buildNote({
                id: "tc-par2", "#sorted": "#archived last",
                children: [{ id: "tc-user", "~template": "tc-tpl2" }]
            });

            const archived = addAttribute("tc-tpl", "label", "archived", "");
            eventService.emit(eventService.ENTITY_CHANGED, {
                entityName: "attributes", entity: archived
            });
            expect(sortNotesIfNeeded).toHaveBeenCalledWith("tc-par");
            expect(sortNotesIfNeeded).toHaveBeenCalledWith("tc-par2");
        });
    });

    describe("folder re-sorting", () => {
        it("re-sorts the parents grouping folders when a note gains or loses its only child", () => {
            // The becca loader removes a deleted branch from its parent's children only once loaded.
            becca.loaded = true;
            buildNote({
                id: "fd-ff", "#sorted": "", "#sortFoldersFirst": "", children: [{ id: "fd-note" }]
            });
            buildNote({ id: "fd-key", "#sorted": "folders last, title" });
            buildNote({ id: "fd-plain", "#sorted": "title" });
            for (const parentNoteId of ["fd-key", "fd-plain"]) {
                new BBranch({ noteId: "fd-note", parentNoteId, branchId: `${parentNoteId}_fd-note` });
            }
            buildNote({ id: "fd-c1" });
            buildNote({ id: "fd-c2" });

            const first = new BBranch({
                noteId: "fd-c1", parentNoteId: "fd-note", branchId: "fd-note_fd-c1"
            });
            eventService.emit(eventService.ENTITY_CREATED, { entityName: "branches", entity: first });
            expect(sortNotesIfNeeded).toHaveBeenCalledWith("fd-ff");
            expect(sortNotesIfNeeded).toHaveBeenCalledWith("fd-key");
            expect(sortNotesIfNeeded).not.toHaveBeenCalledWith("fd-plain");
            sortNotesIfNeeded.mockClear();

            // A second child leaves `fd-note` a folder, so its parents keep their order.
            const second = new BBranch({
                noteId: "fd-c2", parentNoteId: "fd-note", branchId: "fd-note_fd-c2"
            });
            eventService.emit(eventService.ENTITY_CREATED, { entityName: "branches", entity: second });
            eventService.emit(eventService.ENTITY_DELETED, {
                entityName: "branches", entityId: second.branchId, entity: second
            });
            expect(sortNotesIfNeeded).not.toHaveBeenCalledWith("fd-ff");

            eventService.emit(eventService.ENTITY_DELETED, {
                entityName: "branches", entityId: first.branchId, entity: first
            });
            expect(sortNotesIfNeeded).toHaveBeenCalledWith("fd-ff");
            expect(sortNotesIfNeeded).toHaveBeenCalledWith("fd-key");
            expect(sortNotesIfNeeded).not.toHaveBeenCalledWith("fd-plain");
        });
    });

    describe("ENTITY_DELETED", () => {
        it("reschedules a hidden-subtree check when a system ('_') note is deleted", () => {
            const sysNote = buildNote({ id: "_systemDeleted", title: "sys" });

            eventService.emit(eventService.ENTITY_DELETED, { entityName: "notes", entity: sysNote });
            expect(scheduleExecution).toHaveBeenCalledWith("hidden-subtree-check", expect.any(Number), expect.any(Function));

            const [ , , check ] = scheduleExecution.mock.calls[0];
            const ensureUserHomes = vi.spyOn(userHomes, "ensureUserHomes").mockImplementation(() => {});
            check();
            expect(hiddenSubtreeService.checkHiddenSubtree).toHaveBeenCalledOnce();
            expect(ensureUserHomes).toHaveBeenCalledOnce();
        });
    });

    describe("runOn* relation events", () => {
        function buildTargetAndSource(relationName: string, sourceId: string) {
            const target = buildNote({ id: `${sourceId}-tgt`, type: "code", mime: "application/javascript;env=backend", content: "" });
            const source = buildNote({ id: sourceId });
            addAttribute(sourceId, "relation", relationName, target.noteId);
            return { target, source };
        }

        it("runs runOnNoteContentChange when note content changes", () => {
            const { target, source } = buildTargetAndSource("runOnNoteContentChange", "ncc");
            eventService.emit(eventService.NOTE_CONTENT_CHANGE, { entity: source });
            expect(executeNoteNoException).toHaveBeenCalledWith(target, expect.anything());
        });

        it("runs runOnChildNoteCreation on the parent when a child is created", () => {
            const { target, source } = buildTargetAndSource("runOnChildNoteCreation", "cnc");
            const child = buildNote({ id: "cnc-child" });
            eventService.emit(eventService.CHILD_NOTE_CREATED, { parentNote: source, childNote: child });
            expect(executeNoteNoException).toHaveBeenCalledWith(target, expect.anything());
        });

        it("runs runOnNoteCreation when a note is created", () => {
            const { target, source } = buildTargetAndSource("runOnNoteCreation", "ncr");
            eventService.emit(eventService.ENTITY_CREATED, { entityName: "notes", entity: source });
            expect(executeNoteNoException).toHaveBeenCalledWith(target, expect.anything());
        });

        it("runs runOnAttributeCreation when an attribute is created", () => {
            const { target } = buildTargetAndSource("runOnAttributeCreation", "acr");
            const trigger = addAttribute("acr", "label", "someLabel", "");
            eventService.emit(eventService.ENTITY_CREATED, { entityName: "attributes", entity: trigger });
            expect(executeNoteNoException).toHaveBeenCalledWith(target, expect.anything());
        });

        it("runs runOnBranchCreation and re-sorts a sorted parent when a branch is created", () => {
            const target = buildNote({ id: "bcr-tgt", type: "code", mime: "application/javascript;env=backend", content: "" });
            const parent = buildNote({ id: "bcr-parent" });
            addAttribute("bcr-parent", "label", "sorted", "");
            buildNote({ id: "bcr-child" });
            addAttribute("bcr-child", "relation", "runOnBranchCreation", target.noteId);
            const branch = new BBranch({ noteId: "bcr-child", parentNoteId: parent.noteId, branchId: "bcr-parent_bcr-child" });

            eventService.emit(eventService.ENTITY_CREATED, { entityName: "branches", entity: branch });
            expect(executeNoteNoException).toHaveBeenCalledWith(target, expect.anything());
            expect(sortNotesIfNeeded).toHaveBeenCalledWith("bcr-parent");
        });

        it("runs runOnBranchChange and re-sorts a sorted parent when a branch changes", () => {
            const target = buildNote({ id: "bch-tgt", type: "code", mime: "application/javascript;env=backend", content: "" });
            const parent = buildNote({ id: "bch-parent" });
            addAttribute("bch-parent", "label", "sorted", "");
            buildNote({ id: "bch-child" });
            addAttribute("bch-child", "relation", "runOnBranchChange", target.noteId);
            const branch = new BBranch({ noteId: "bch-child", parentNoteId: parent.noteId, branchId: "bch-parent_bch-child" });

            eventService.emit(eventService.ENTITY_CHANGED, { entityName: "branches", entity: branch });
            expect(executeNoteNoException).toHaveBeenCalledWith(target, expect.anything());
            expect(sortNotesIfNeeded).toHaveBeenCalledWith("bch-parent");
        });

        it("runs runOnBranchChange for a relation inherited from a parent", () => {
            const target = buildNote({ id: "bchi-tgt", type: "code", mime: "application/javascript;env=backend", content: "" });
            // The child inherits the relation from its parent because it is marked inheritable.
            buildNote({ id: "bchi-parent", children: [{ id: "bchi-child" }] });
            new BAttribute({ noteId: "bchi-parent", attributeId: randomString(12), type: "relation", name: "runOnBranchChange", value: target.noteId, position: 0, isInheritable: true });
            const branch = new BBranch({ noteId: "bchi-child", parentNoteId: "bchi-parent", branchId: "bchi-parent_bchi-child" });

            eventService.emit(eventService.ENTITY_CHANGED, { entityName: "branches", entity: branch });
            expect(executeNoteNoException).toHaveBeenCalledWith(target, expect.anything());
        });

        it("does NOT run runOnBranchChange when the parent's relation is not inheritable", () => {
            const target = buildNote({ id: "bchn-tgt", type: "code", mime: "application/javascript;env=backend", content: "" });
            buildNote({ id: "bchn-parent", children: [{ id: "bchn-child" }] });
            // Not inheritable => the child does not inherit it, so nothing should run.
            new BAttribute({ noteId: "bchn-parent", attributeId: randomString(12), type: "relation", name: "runOnBranchChange", value: target.noteId, position: 0, isInheritable: false });
            const branch = new BBranch({ noteId: "bchn-child", parentNoteId: "bchn-parent", branchId: "bchn-parent_bchn-child" });

            eventService.emit(eventService.ENTITY_CHANGED, { entityName: "branches", entity: branch });
            expect(executeNoteNoException).not.toHaveBeenCalled();
        });

        it("runs runOnBranchDeletion when a branch is deleted", () => {
            const target = buildNote({ id: "bdl-tgt", type: "code", mime: "application/javascript;env=backend", content: "" });
            buildNote({ id: "bdl-child" });
            addAttribute("bdl-child", "relation", "runOnBranchDeletion", target.noteId);
            const branch = new BBranch({ noteId: "bdl-child", parentNoteId: "root", branchId: "root_bdl-child" });

            eventService.emit(eventService.ENTITY_DELETED, { entityName: "branches", entity: branch });
            expect(executeNoteNoException).toHaveBeenCalledWith(target, expect.anything());
        });
    });

    describe("guards against missing notes", () => {
        it("skips re-sorting for the root, for notes outside the cache and for missing templates or branch children", () => {
            const root = becca.getNoteOrThrow("root");
            eventService.emit(eventService.NOTE_TITLE_CHANGED, root);

            buildNote({ "id": "gm-par", "#sorted": "", "children": [ { id: "gm-chld" } ] });
            const evicted = becca.getNoteOrThrow("gm-chld");
            const branch = becca.getBranchFromChildAndParent("gm-chld", "gm-par");
            delete becca.notes["gm-chld"];
            eventService.emit(eventService.NOTE_TITLE_CHANGED, evicted);
            expect(sortNotesIfNeeded).not.toHaveBeenCalled();

            eventService.emit(eventService.ENTITY_CHANGED, { entityName: "branches", entity: branch });
            expect(sortNotesIfNeeded).toHaveBeenCalledWith("gm-par");
            expect(executeNoteNoException).not.toHaveBeenCalled();

            buildNote({ id: "gm-n", content: "" });
            const rel = addAttribute("gm-n", "relation", "template", "gm-missing");
            eventService.emit(eventService.ENTITY_CREATED, { entityName: "attributes", entity: rel });
            expect(duplicateSubtree).not.toHaveBeenCalled();
        });
    });

    describe("inheritable #sorted", () => {
        it("re-sorts the whole subtree of the note", () => {
            buildNote({ id: "is-par", children: [ { id: "is-chld", children: [ { id: "is-gchld" } ] } ] });
            const sorted = new BAttribute({
                noteId: "is-par", attributeId: randomString(12), type: "label",
                name: "sorted", value: "", position: 0, isInheritable: true
            });

            eventService.emit(eventService.ENTITY_CHANGED, { entityName: "attributes", entity: sorted });
            for (const noteId of [ "is-par", "is-chld", "is-gchld" ]) {
                expect(sortNotesIfNeeded).toHaveBeenCalledWith(noteId);
            }
        });
    });

    describe("inverse relations", () => {
        let save: ReturnType<typeof vi.spyOn>;
        let markAsDeleted: ReturnType<typeof vi.spyOn>;

        beforeEach(() => {
            save = vi.spyOn(BAttribute.prototype, "save").mockImplementation(function (this: BAttribute) {
                return this;
            });
            markAsDeleted = vi.spyOn(BAttribute.prototype, "markAsDeleted").mockImplementation(() => {});
        });

        it("creates the missing inverse relation on the target, once", () => {
            buildNote({ "id": "ir-a", "#relation:friend": "promoted,inverse=friendOf" });
            buildNote({ id: "ir-b" });
            const relation = addAttribute("ir-a", "relation", "friend", "ir-b");

            eventService.emit(eventService.ENTITY_CHANGED, { entityName: "attributes", entity: relation });
            const created = save.mock.contexts.find((attr) => attr instanceof BAttribute && attr.name === "friendOf");
            expect(created).toMatchObject({ noteId: "ir-b", type: "relation", value: "ir-a" });

            save.mockClear();
            addAttribute("ir-b", "relation", "friendOf", "ir-a");
            becca.getNoteOrThrow("ir-b").invalidateThisCache();
            eventService.emit(eventService.ENTITY_CHANGED, { entityName: "attributes", entity: relation });
            expect(save.mock.contexts.some((attr) => attr instanceof BAttribute && attr.name === "friendOf")).toBe(false);
        });

        it("ignores definitions without an inverse name and relations to missing notes", () => {
            buildNote({ "id": "ir-c", "#relation:plain": "promoted,inverse", "#relation:dangling": "inverse=danglingOf" });
            buildNote({ id: "ir-d" });

            eventService.emit(eventService.ENTITY_CHANGED, { entityName: "attributes", entity: addAttribute("ir-c", "relation", "plain", "ir-d") });
            eventService.emit(eventService.ENTITY_CHANGED, { entityName: "attributes", entity: addAttribute("ir-c", "relation", "dangling", "ir-missing") });
            expect(save.mock.contexts.some((attr) => attr instanceof BAttribute && attr.noteId === "ir-d")).toBe(false);
        });

        it("deletes the inverse relation pointing back at the note", () => {
            buildNote({ "id": "ir-e", "#relation:friend": "inverse=friendOf" });
            buildNote({ id: "ir-f" });
            buildNote({ id: "ir-other" });
            const back = addAttribute("ir-f", "relation", "friendOf", "ir-e");
            addAttribute("ir-f", "relation", "friendOf", "ir-other");
            const relation = addAttribute("ir-e", "relation", "friend", "ir-f");

            eventService.emit(eventService.ENTITY_DELETED, { entityName: "attributes", entity: relation });
            expect(markAsDeleted.mock.contexts).toEqual([ back ]);
        });
    });
});
