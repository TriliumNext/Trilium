import { beforeEach, describe, expect, it, vi } from "vitest";

import * as clipboard from "../services/clipboard_ext.js";
import dateNoteService from "../services/date_notes.js";
import froca from "../services/froca.js";
import openService from "../services/open.js";
import searchService from "../services/search.js";
import utils from "../services/utils.js";
import { buildNote } from "../test/easy-froca.js";
import appContext, { type CommandListenerData } from "./app_context.js";
import type NoteContext from "./note_context.js";
import RootCommandExecutor from "./root_command_executor.js";
import type TabManager from "./tab_manager.js";

describe("openNoteCustomCommand", () => {
    const executor = new RootCommandExecutor();

    beforeEach(() => {
        vi.restoreAllMocks();
    });

    it("opens the command context's note with the application chooser", () => {
        const note = buildNote({ title: "Report", type: "file", mime: "application/pdf" });
        const contexts: Record<string, NoteContext> = { ntx1: { note } as NoteContext };
        appContext.tabManager = {
            getCommandContext: (ntxId?: string | null) => (ntxId ? contexts[ntxId] : undefined)
        } as unknown as TabManager;
        const openNoteCustom = vi.spyOn(openService, "openNoteCustom").mockResolvedValue(undefined);

        executor.openNoteCustomCommand({ ntxId: "ntx1" });
        expect(openNoteCustom).toHaveBeenCalledExactlyOnceWith(note.noteId);

        executor.openNoteCustomCommand({ ntxId: "missing" });
        expect(openNoteCustom).toHaveBeenCalledOnce();
    });
});

describe("copyNoteLinkCommand", () => {
    const executor = new RootCommandExecutor();

    beforeEach(() => {
        vi.restoreAllMocks();
    });

    it("copies a link to the note of the command context, or to the note path it is given", () => {
        const contexts: Record<string, NoteContext> = { ntx1: { notePath: "root/p1/n1" } as NoteContext };
        appContext.tabManager = {
            getCommandContext: (ntxId?: string | null) => (ntxId ? contexts[ntxId] : undefined)
        } as unknown as TabManager;
        const copy = vi.spyOn(clipboard, "copyNoteLinkWithToast").mockResolvedValue(undefined);

        // A shortcut sends only the pane, the tree its own note path.
        const copyLink = (data: object) =>
            executor.copyNoteLinkCommand(data as CommandListenerData<"copyNoteLink">);
        copyLink({ ntxId: "ntx1" });
        expect(copy).toHaveBeenLastCalledWith("root/p1/n1");
        copyLink({ ntxId: "ntx1", notePath: "root/other" });
        expect(copy).toHaveBeenLastCalledWith("root/other");

        copyLink({ ntxId: "missing" });
        expect(copy).toHaveBeenCalledTimes(2);
    });
});

describe("openLinkSearchCommand", () => {
    beforeEach(() => {
        vi.restoreAllMocks();
    });

    it("opens the search of a link in a new tab, or runs it in the tab that shows it", async () => {
        const linkSearch = buildNote({ id: "_linkSearch", title: "Search: q", type: "search" });
        const getLinkSearchNote = vi.spyOn(dateNoteService, "getLinkSearchNote").mockResolvedValue(linkSearch);
        const loadSearchNote = vi.spyOn(froca, "loadSearchNote").mockResolvedValue(undefined);
        const runSearchNote = vi.spyOn(searchService, "runSearchNote").mockResolvedValue(undefined);
        const contexts: NoteContext[] = [];
        const tabManager = {
            getNoteContexts: () => contexts,
            activateNoteContext: vi.fn(),
            openTabWithNoteWithHoisting: vi.fn()
        };
        appContext.tabManager = tabManager as unknown as TabManager;
        const executor = new RootCommandExecutor();
        const openLinkSearch = (searchString: string) =>
            executor.openLinkSearchCommand({ searchString } as CommandListenerData<"openLinkSearch">);

        await openLinkSearch("first");
        expect(getLinkSearchNote).toHaveBeenLastCalledWith("first");
        expect(loadSearchNote).toHaveBeenCalledExactlyOnceWith("_linkSearch");
        expect(tabManager.openTabWithNoteWithHoisting)
            .toHaveBeenCalledExactlyOnceWith("_linkSearch", { activate: true });

        contexts.push({ ntxId: "other", noteId: "n1" } as NoteContext, { ntxId: "shown", noteId: "_linkSearch" } as NoteContext);
        const triggerEvent = vi.spyOn(appContext, "triggerEvent").mockResolvedValue(undefined);
        await openLinkSearch("second");
        expect(getLinkSearchNote).toHaveBeenLastCalledWith("second");
        // The tab drops what is still being typed before the query is replaced.
        expect(triggerEvent).toHaveBeenCalledExactlyOnceWith("beforeSearchStringReplace", { noteId: "_linkSearch" });
        expect(triggerEvent.mock.invocationCallOrder[0])
            .toBeLessThan(getLinkSearchNote.mock.invocationCallOrder[1]);
        expect(tabManager.activateNoteContext).toHaveBeenCalledExactlyOnceWith("shown");
        expect(runSearchNote).toHaveBeenCalledExactlyOnceWith(appContext, "_linkSearch", "shown");
        expect(tabManager.openTabWithNoteWithHoisting).toHaveBeenCalledOnce();
    });
});

describe("search notes of the signed-in user", () => {
    it("opens their search history and replaces the query of their link search", async () => {
        const openContextWithNote = vi.fn();
        appContext.tabManager = { openContextWithNote } as unknown as TabManager;
        const triggerEvent = vi.spyOn(appContext, "triggerEvent").mockResolvedValue(undefined);
        vi.spyOn(dateNoteService, "getLinkSearchNote").mockResolvedValue(null);
        const executor = new RootCommandExecutor();

        await executor.showSearchHistoryCommand();
        expect(openContextWithNote).toHaveBeenLastCalledWith("_search", { activate: true, hoistedNoteId: "_search" });

        window.glob.personalNoteIds = {
            llmChat: "llmChat_alice", search: "search_alice", linkSearch: "linkSearch_alice", bulkAction: "bulkAction_alice",
            userHidden: "userHidden_alice", customDictionary: "customDictionary_alice"
        };
        try {
            await executor.showSearchHistoryCommand();
            expect(openContextWithNote)
                .toHaveBeenLastCalledWith("search_alice", { activate: true, hoistedNoteId: "search_alice" });

            await executor.openLinkSearchCommand({ searchString: "q" } as CommandListenerData<"openLinkSearch">);
            expect(triggerEvent).toHaveBeenLastCalledWith("beforeSearchStringReplace", { noteId: "linkSearch_alice" });
        } finally {
            delete window.glob.personalNoteIds;
        }
    });
});

describe("showReminderListCommand", () => {
    it("opens the list in a new tab, of a subtree or at a period when given one", async () => {
        const openTabWithNoteWithHoisting = vi.fn();
        appContext.tabManager = { openTabWithNoteWithHoisting } as unknown as TabManager;
        const show = async (data: { ancestorNoteId?: string; period?: string }) => {
            await new RootCommandExecutor()
                .showReminderListCommand(data as CommandListenerData<"showReminderList">);
            const [ noteId, options ] = openTabWithNoteWithHoisting.mock.lastCall ?? [];
            expect([ noteId, options.activate ]).toEqual([ "_reminderList", true ]);
            return options.viewScope;
        };
        expect(await show({})).toBeNull();
        expect(await show({ ancestorNoteId: "n1" })).toEqual({ ancestorNoteId: "n1" });
        expect(await show({ period: "2027-03-16" })).toEqual({ period: "2027-03-16" });
    });
});

describe("showLaunchBarSubtreeCommand", () => {
    it("opens the launch bar of the layout in use, hoisted", async () => {
        vi.spyOn(utils, "getLaunchBarRootId").mockReturnValue("_lbRoot");
        const triggerCommand = vi.spyOn(appContext, "triggerCommand").mockResolvedValue(undefined);

        await new RootCommandExecutor().showLaunchBarSubtreeCommand();
        expect(triggerCommand).toHaveBeenCalledExactlyOnceWith(
            "openInTreePopup", { noteIdOrPath: "_lbRoot", hoistedNoteId: "_lbRoot" });
    });
});

describe("toggleRibbonTabNoteMapCommand", () => {
    it("opens the link map of the active note in the quick edit popup", () => {
        vi.spyOn(utils, "isMobile").mockReturnValue(false);
        const triggerCommand = vi.spyOn(appContext, "triggerCommand").mockResolvedValue(undefined);
        const triggerEvent = vi.spyOn(appContext, "triggerEvent").mockResolvedValue(undefined);
        let notePath: string | null = "root/note";
        appContext.tabManager = {
            getActiveContext: () => ({ notePath }) as NoteContext
        } as unknown as TabManager;

        new RootCommandExecutor().toggleRibbonTabNoteMapCommand();
        expect(triggerCommand).toHaveBeenCalledExactlyOnceWith(
            "openInPopup", { noteIdOrPath: "root/note", viewScope: { viewMode: "note-map" } });
        expect(triggerEvent).not.toHaveBeenCalled();

        notePath = null;
        new RootCommandExecutor().toggleRibbonTabNoteMapCommand();
        expect(triggerCommand).toHaveBeenCalledOnce();
    });
});
