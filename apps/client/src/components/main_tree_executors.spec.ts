import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import branchService from "../services/branches.js";
import clipboard from "../services/clipboard.js";
import froca from "../services/froca.js";
import hoistedNoteService from "../services/hoisted_note.js";
import noteCreateService from "../services/note_create.js";
import options from "../services/options.js";
import protectedSession from "../services/protected_session.js";
import protectedSessionHolder from "../services/protected_session_holder.js";
import treeService from "../services/tree.js";
import { buildNote } from "../test/easy-froca.js";
import type NoteTreeWidget from "../widgets/note_tree.js";
import appContext from "./app_context.js";
import MainTreeExecutors from "./main_tree_executors.js";
import type TabManager from "./tab_manager.js";

describe("protecting and unprotecting a subtree", () => {
    let executor: MainTreeExecutors;
    let triggerCommand: ReturnType<typeof vi.spyOn>;
    let protectNote: ReturnType<typeof vi.spyOn>;
    let sessionAvailable: boolean;

    beforeEach(() => {
        vi.restoreAllMocks();
        executor = new MainTreeExecutors();
        triggerCommand = vi.spyOn(executor, "triggerCommand").mockReturnValue(undefined);
        protectNote = vi.spyOn(protectedSession, "protectNote").mockResolvedValue(undefined);
        vi.spyOn(options, "is").mockImplementation((name) => name === "isPasswordSet");
        sessionAvailable = false;
        vi.spyOn(protectedSessionHolder, "isProtectedSessionAvailable").mockImplementation(() => sessionAvailable);
    });

    it("always confirms unprotecting, even inside a protected session", () => {
        for (const available of [ false, true ]) {
            sessionAvailable = available;
            executor.unprotectSubtreeCommand({ noteId: "journal", selectedOrActiveBranchIds: [] });
        }

        expect(protectNote).not.toHaveBeenCalled();
        expect(triggerCommand).toHaveBeenCalledTimes(2);
        expect(triggerCommand).toHaveBeenNthCalledWith(1, "showProtectSubtreeDialog", { noteId: "journal", protect: false });
        expect(triggerCommand).toHaveBeenNthCalledWith(2, "showProtectSubtreeDialog", { noteId: "journal", protect: false });
    });

    it("protects at once inside a protected session, and asks for the password outside one", () => {
        executor.protectSubtreeCommand({ noteId: "drafts", selectedOrActiveBranchIds: [] });
        expect(triggerCommand).toHaveBeenCalledExactlyOnceWith("showProtectSubtreeDialog", { noteId: "drafts", protect: true });
        expect(protectNote).not.toHaveBeenCalled();

        sessionAvailable = true;
        executor.protectSubtreeCommand({ noteId: "drafts", selectedOrActiveBranchIds: [] });
        expect(protectNote).toHaveBeenCalledExactlyOnceWith("drafts", true, true);
        expect(triggerCommand).toHaveBeenCalledOnce();
    });

    it("points to setting a password when none is set", () => {
        vi.spyOn(options, "is").mockReturnValue(false);

        executor.unprotectSubtreeCommand({ noteId: "journal", selectedOrActiveBranchIds: [] });
        executor.protectSubtreeCommand({ noteId: "drafts", selectedOrActiveBranchIds: [] });

        expect(triggerCommand).toHaveBeenCalledTimes(2);
        expect(triggerCommand).toHaveBeenCalledWith("showPasswordNotSet");
        expect(triggerCommand).not.toHaveBeenCalledWith("showProtectSubtreeDialog", expect.anything());
    });
});

describe("commands of the tree", () => {
    const originalTree = appContext.noteTreeWidget;
    const originalTabManager = appContext.tabManager;
    let executor: MainTreeExecutors;
    let triggerCommand: ReturnType<typeof vi.spyOn>;
    let createNote: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
        vi.restoreAllMocks();
        executor = new MainTreeExecutors();
        triggerCommand = vi.spyOn(executor, "triggerCommand").mockReturnValue(undefined);
        createNote = vi.spyOn(noteCreateService, "createNote").mockResolvedValue({ note: null, branch: undefined });
        setTree(undefined);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        setTree(originalTree);
        appContext.tabManager = originalTabManager;
    });

    /** Sets the tree of the desktop layout, or none, as in the mobile layout. */
    function setTree(tree: object | undefined) {
        appContext.noteTreeWidget = tree as NoteTreeWidget;
    }

    it("clones and moves the given notes, or else those selected in the tree", async () => {
        await executor.cloneNotesToCommand({} as never);
        await executor.moveNotesToCommand({} as never);
        expect(triggerCommand).not.toHaveBeenCalled();

        setTree({ getSelectedOrActiveNodes: () => [ { data: { noteId: "n1", branchId: "b1" } } ] });
        await executor.cloneNotesToCommand({} as never);
        await executor.moveNotesToCommand({} as never);
        await executor.cloneNotesToCommand({ selectedOrActiveNoteIds: [ "n2" ] } as never);
        await executor.moveNotesToCommand({ selectedOrActiveBranchIds: [ "b2" ] } as never);
        expect(triggerCommand.mock.calls).toEqual([
            [ "cloneNoteIdsTo", { noteIds: [ "n1" ] } ],
            [ "moveBranchIdsTo", { branchIds: [ "b1" ] } ],
            [ "cloneNoteIdsTo", { noteIds: [ "n2" ] } ],
            [ "moveBranchIdsTo", { branchIds: [ "b2" ] } ]
        ]);
    });

    it("creates a note under the active one, with its protection", async () => {
        let activeContext: object | undefined;
        appContext.tabManager = { getActiveContext: () => activeContext } as unknown as TabManager;
        await executor.createNoteIntoCommand();
        activeContext = { notePath: "root/n1", note: null };
        await executor.createNoteIntoCommand();
        expect(createNote).not.toHaveBeenCalled();

        activeContext = { notePath: "root/n1", note: { isProtected: true } };
        await executor.createNoteIntoCommand();
        expect(createNote).toHaveBeenCalledExactlyOnceWith("root/n1", { isProtected: true, saveSelection: false });
    });

    it("creates a note after the active one, except after the root or the hoisted note", async () => {
        vi.spyOn(treeService, "getNotePath").mockReturnValue("root/parent");
        vi.spyOn(treeService, "getParentProtectedStatus").mockReturnValue(true);
        vi.spyOn(hoistedNoteService, "getHoistedNoteId").mockReturnValue("hoisted");
        let node: object | null = null;

        await executor.createNoteAfterCommand();
        setTree({ getActiveNode: () => node });
        await executor.createNoteAfterCommand();
        for (const noteId of [ "root", "hoisted" ]) {
            node = { data: { noteId, branchId: "b1" }, getParent: () => null };
            await executor.createNoteAfterCommand();
        }
        expect(createNote).not.toHaveBeenCalled();

        node = { data: { noteId: "n1", branchId: "b1" }, getParent: () => null };
        await executor.createNoteAfterCommand();
        expect(createNote).toHaveBeenCalledExactlyOnceWith("root/parent", {
            target: "after", targetBranchId: "b1", isProtected: true, saveSelection: false
        });
    });

    it("leaves search results out of deleting and of editing the prefix", async () => {
        const deleteNotes = vi.spyOn(branchService, "deleteNotes").mockResolvedValue(true);
        const triggerEvent = vi.spyOn(appContext, "triggerEvent").mockResolvedValue(undefined);
        const clearSelectedNodes = vi.fn();
        setTree({ clearSelectedNodes });

        const onlyResults = { selectedOrActiveBranchIds: [ "virt-b1" ] } as never;
        await executor.deleteNotesCommand(onlyResults);
        await executor.editBranchPrefixCommand(onlyResults);
        for (const spy of [ deleteNotes, clearSelectedNodes, triggerEvent ]) {
            expect(spy).not.toHaveBeenCalled();
        }

        const mixed = { selectedOrActiveBranchIds: [ "virt-b1", "b2" ] } as never;
        await executor.deleteNotesCommand(mixed);
        expect(deleteNotes).toHaveBeenCalledExactlyOnceWith([ "b2" ]);
        expect(clearSelectedNodes).toHaveBeenCalledOnce();
        await executor.editBranchPrefixCommand(mixed);
        expect(triggerEvent).toHaveBeenCalledExactlyOnceWith(
            "editBranchPrefix", { selectedOrActiveBranchIds: [ "b2" ], node: undefined });
    });

    it("cuts, copies and pastes, at the given branch before that of the node", () => {
        const copy = vi.spyOn(clipboard, "copy").mockResolvedValue(undefined);
        const cut = vi.spyOn(clipboard, "cut").mockReturnValue(undefined);
        const pasteInto = vi.spyOn(clipboard, "pasteInto").mockResolvedValue(undefined);
        const pasteAfter = vi.spyOn(clipboard, "pasteAfter").mockResolvedValue(undefined);

        executor.copyNotesToClipboardCommand({ selectedOrActiveBranchIds: [ "b1" ] } as never);
        executor.cutNotesToClipboardCommand({ selectedOrActiveBranchIds: [ "b2" ] } as never);
        expect(copy).toHaveBeenCalledExactlyOnceWith([ "b1" ]);
        expect(cut).toHaveBeenCalledExactlyOnceWith([ "b2" ]);

        const node = { data: { branchId: "ofNode" } };
        for (const data of [ {}, { node }, { node, branchId: "given" } ]) {
            executor.pasteNotesFromClipboardCommand(data as never);
            executor.pasteNotesAfterFromClipboardCommand(data as never);
        }
        expect(pasteInto.mock.calls).toEqual([ [ "ofNode" ], [ "given" ] ]);
        expect(pasteAfter.mock.calls).toEqual([ [ "ofNode" ], [ "given" ] ]);
    });

    it("opens the dialogs of a subtree for the given note before that of the node", async () => {
        const node = { data: { noteId: "ofNode" } };
        for (const data of [ {}, { node }, { node, noteId: "given" } ]) {
            await executor.importIntoNoteCommand(data as never);
            await executor.recentChangesInSubtreeCommand(data as never);
        }
        executor.protectSubtreeCommand({} as never);
        executor.unprotectSubtreeCommand({} as never);
        expect(triggerCommand.mock.calls).toEqual([
            [ "showImportDialog", { noteId: "ofNode" } ],
            [ "showRecentChanges", { ancestorNoteId: "ofNode" } ],
            [ "showImportDialog", { noteId: "given" } ],
            [ "showRecentChanges", { ancestorNoteId: "given" } ]
        ]);
    });

    it("duplicates each note it can read, with or without its children", async () => {
        vi.stubGlobal("logError", vi.fn());
        const duplicate = vi.spyOn(noteCreateService, "duplicateSubtree").mockResolvedValue(undefined);
        const isSessionAvailable = vi.spyOn(protectedSessionHolder, "isProtectedSessionAvailable")
            .mockReturnValue(false);
        const parent = buildNote({ id: "parent", title: "Parent", children: [
            { id: "open", title: "Open" }, { id: "secret", title: "Secret" }
        ] });
        froca.notes["secret"].isProtected = true;
        const branchIds = [ "missing", ...parent.getChildBranches().map((branch) => branch.branchId) ];
        const data = { selectedOrActiveBranchIds: branchIds } as never;

        await executor.duplicateSubtreeCommand(data);
        expect(duplicate.mock.calls).toEqual([ [ "open", "parent", { withChildren: true } ] ]);

        duplicate.mockClear();
        isSessionAvailable.mockReturnValue(true);
        await executor.duplicateNoteCommand(data);
        expect(duplicate.mock.calls).toEqual([
            [ "open", "parent", { withChildren: false } ],
            [ "secret", "parent", { withChildren: false } ]
        ]);
    });

    it("toggles the archived notes of the tree, if there is one", async () => {
        const toggleArchivedNotes = vi.fn();
        await executor.toggleArchivedNotesCommand();
        setTree({ toggleArchivedNotes });
        await executor.toggleArchivedNotesCommand();
        expect(toggleArchivedNotes).toHaveBeenCalledOnce();
    });
});
