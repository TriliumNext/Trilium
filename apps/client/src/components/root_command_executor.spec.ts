import { beforeEach, describe, expect, it, vi } from "vitest";

import * as clipboard from "../services/clipboard_ext.js";
import dateNoteService from "../services/date_notes.js";
import froca from "../services/froca.js";
import openService from "../services/open.js";
import options from "../services/options.js";
import protectedSessionService from "../services/protected_session.js";
import searchService from "../services/search.js";
import { collectShortcutHints } from "../services/shortcut_hints.js";
import utils from "../services/utils.js";
import { buildNote } from "../test/easy-froca.js";
import appContext, { type CommandListenerData } from "./app_context.js";
import type Component from "./component.js";
import type NoteContext from "./note_context.js";
import RootCommandExecutor from "./root_command_executor.js";
import type TabManager from "./tab_manager.js";

vi.mock("../services/shortcut_hints.js", () => ({ collectShortcutHints: vi.fn(() => []) }));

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

describe("commands that act on the open tabs", () => {
    const executor = new RootCommandExecutor();
    const openTab = vi.fn();
    const openContext = vi.fn();
    const activateTab = vi.fn();
    let activeContext: Partial<NoteContext> | undefined;
    let commandContext: Partial<NoteContext> | undefined;
    let mainContexts: { ntxId: string }[];
    let triggerEvent: ReturnType<typeof vi.spyOn>;
    let triggerCommand: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
        vi.restoreAllMocks();
        vi.clearAllMocks();
        openTab.mockResolvedValue({ ntxId: "opened" });
        activeContext = undefined;
        commandContext = undefined;
        mainContexts = [];
        appContext.tabManager = {
            getActiveContext: () => activeContext,
            getActiveContextNotePath: () => activeContext?.notePath,
            getCommandContext: () => commandContext,
            getMainNoteContexts: () => mainContexts,
            openTabWithNoteWithHoisting: openTab,
            openContextWithNote: openContext,
            activateTabContext: activateTab
        } as unknown as TabManager;
        triggerEvent = vi.spyOn(appContext, "triggerEvent").mockResolvedValue(undefined);
        triggerCommand = vi.spyOn(appContext, "triggerCommand").mockResolvedValue(undefined);
    });

    it("unlocks a read-only note, unless its content cannot be written", () => {
        const viewScope: NonNullable<NoteContext["viewScope"]> = {};
        const note = (isContentWritable: boolean) => ({ isContentWritable }) as NoteContext["note"];

        executor.editReadOnlyNoteCommand();
        activeContext = { viewScope, note: note(false) };
        executor.editReadOnlyNoteCommand();
        expect(viewScope.readOnlyTemporarilyDisabled).toBeUndefined();
        expect(triggerEvent).not.toHaveBeenCalled();

        activeContext = { viewScope, note: note(true) };
        executor.editReadOnlyNoteCommand();
        expect(viewScope.readOnlyTemporarilyDisabled).toBe(true);
        expect(triggerEvent).toHaveBeenCalledExactlyOnceWith(
            "readOnlyTemporarilyDisabled", { noteContext: activeContext });
    });

    it("collects the shortcut hints of the focused component, or of the active type widget", async () => {
        const focused = { componentId: "focused" } as Component;
        const typeWidget = { componentId: "type-widget" };
        activeContext = { getTypeWidget: async () => typeWidget } as unknown as NoteContext;
        const getComponentByEl = vi.spyOn(appContext, "getComponentByEl").mockReturnValue(focused);

        await executor.showShortcutHintsCommand();
        expect(collectShortcutHints).toHaveBeenLastCalledWith(focused);
        expect(triggerEvent).toHaveBeenCalledExactlyOnceWith("shortcutHintsRequested", { sections: [] });

        getComponentByEl.mockReturnValue(undefined as never);
        await executor.showShortcutHintsCommand();
        expect(collectShortcutHints).toHaveBeenLastCalledWith(typeWidget);
    });

    it("opens a new SQL console and focuses it, or nothing when none was created", async () => {
        const createSqlConsole = vi.spyOn(dateNoteService, "createSqlConsole").mockResolvedValue(null);
        await executor.showSQLConsoleCommand();
        expect(openTab).not.toHaveBeenCalled();

        createSqlConsole.mockResolvedValue(buildNote({ id: "sqlNote", title: "SQL" }));
        await executor.showSQLConsoleCommand();
        expect(openTab).toHaveBeenCalledExactlyOnceWith("sqlNote", { activate: true });
        expect(triggerEvent).toHaveBeenCalledExactlyOnceWith("focusOnDetail", { ntxId: "opened" });
    });

    it("runs a search before opening it, limited to the subtree it is given", async () => {
        const createSearchNote = vi.spyOn(dateNoteService, "createSearchNote").mockResolvedValue(null);
        const loadSearchNote = vi.spyOn(froca, "loadSearchNote").mockResolvedValue(undefined);
        await executor.searchNotesCommand({ searchString: "q" } as CommandListenerData<"searchNotes">);
        expect(createSearchNote).toHaveBeenLastCalledWith({ searchString: "q", ancestorNoteId: undefined });
        expect(openTab).not.toHaveBeenCalled();

        createSearchNote.mockResolvedValue(buildNote({ id: "searchNote", title: "Search", type: "search" }));
        await executor.searchInSubtreeCommand(
            { notePath: "root/parent/child" } as CommandListenerData<"searchInSubtree">);
        await vi.waitFor(() => expect(openTab).toHaveBeenCalledExactlyOnceWith("searchNote", { activate: true }));
        expect(createSearchNote).toHaveBeenLastCalledWith({ searchString: undefined, ancestorNoteId: "child" });
        expect(loadSearchNote.mock.invocationCallOrder[0]).toBeLessThan(openTab.mock.invocationCallOrder[0]);
    });

    it("acts on the note of the command's pane, and does nothing without one", async () => {
        const openExternally = vi.spyOn(openService, "openNoteExternally").mockResolvedValue(undefined);
        const openOnServer = vi.spyOn(openService, "openNoteOnServer").mockResolvedValue(undefined);
        const runAll = async () => {
            const data = { ntxId: "ntx1" } as never;
            executor.openNoteExternallyCommand(data);
            executor.openNoteOnServerCommand(data);
            executor.showNoteOCRTextCommand(data);
            await executor.showNoteSourceCommand(data);
            await executor.showAttachmentsCommand(data);
            await executor.showAttachmentDetailCommand();
        };

        await runAll();
        for (const spy of [ openExternally, openOnServer, triggerCommand, openTab ]) {
            expect(spy).not.toHaveBeenCalled();
        }

        const note = buildNote({ id: "file1", title: "Report", type: "file", mime: "application/pdf" });
        commandContext = { note, noteId: "file1", notePath: "root/file1" };
        activeContext = { notePath: "root/active" };
        await runAll();
        expect(openExternally).toHaveBeenCalledExactlyOnceWith("file1", "application/pdf");
        expect(openOnServer).toHaveBeenCalledExactlyOnceWith("file1");
        expect(triggerCommand).toHaveBeenCalledExactlyOnceWith("showOcrTextDialog", {
            textUrl: "ocr/notes/file1/text", processUrl: "ocr/process-note/file1"
        });
        expect(openTab.mock.calls).toEqual([
            [ "root/file1", { activate: true, viewScope: { viewMode: "source" } } ],
            [ "root/file1", { activate: true, viewScope: { viewMode: "attachments" } } ],
            [ "root/active", { activate: true, viewScope: { viewMode: "attachments" } } ]
        ]);
    });

    it("opens the system notes in a tab, and the system subtrees hoisted", async () => {
        await executor.showBackendLogCommand();
        await executor.showSpaceUsageCommand();
        expect(openTab.mock.calls).toEqual([
            [ "_backendLog", { activate: true } ],
            [ "_spaceUsage", { activate: true } ]
        ]);

        await executor.showHelpCommand();
        await executor.showShareSubtreeCommand();
        await executor.showHiddenSubtreeCommand();
        await executor.showSQLConsoleHistoryCommand();
        await executor.showSearchHistoryCommand();
        expect(openContext.mock.calls).toEqual(
            [ "_help", "_share", "_hidden", "_sqlConsole", "_search" ]
                .map((noteId) => [ noteId, { activate: true, hoistedNoteId: noteId } ]));
    });

    it("shows, hides and toggles the left pane and the zen mode", () => {
        executor.hideLeftPaneCommand();
        executor.showLeftPaneCommand();
        executor.toggleLeftPaneCommand();
        expect(triggerEvent.mock.calls).toEqual([ false, true, null ]
            .map((leftPaneVisible) => [ "setLeftPaneVisibility", { leftPaneVisible } ]));

        executor.toggleZenModeCommand();
        expect(document.body.classList.contains("zen")).toBe(true);
        expect(triggerEvent).toHaveBeenLastCalledWith("zenModeChanged", { isEnabled: true });
        executor.toggleZenModeCommand();
        expect(document.body.classList.contains("zen")).toBe(false);
        expect(triggerEvent).toHaveBeenLastCalledWith("zenModeChanged", { isEnabled: false });
    });

    it("enters and leaves the protected session", () => {
        const enter = vi.spyOn(protectedSessionService, "enterProtectedSession").mockReturnValue(undefined as never);
        const leave = vi.spyOn(protectedSessionService, "leaveProtectedSession").mockResolvedValue(undefined);
        executor.enterProtectedSessionCommand();
        expect(enter).toHaveBeenCalledOnce();
        expect(leave).not.toHaveBeenCalled();
        executor.leaveProtectedSessionCommand();
        expect(leave).toHaveBeenCalledOnce();
    });

    it("toggles the windows from the tray only on desktop, with the tray enabled", () => {
        const toggleAllWindows = vi.fn();
        vi.stubGlobal("electronApi", { window: { toggleAllWindows } });
        try {
            const isElectron = vi.spyOn(utils, "isElectron").mockReturnValue(false);
            const isTrayDisabled = vi.spyOn(options, "is").mockReturnValue(false);
            executor.toggleTrayCommand();
            isElectron.mockReturnValue(true);
            isTrayDisabled.mockReturnValue(true);
            executor.toggleTrayCommand();
            expect(toggleAllWindows).not.toHaveBeenCalled();

            isTrayDisabled.mockReturnValue(false);
            executor.toggleTrayCommand();
            expect(toggleAllWindows).toHaveBeenCalledOnce();
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it("goes to a tab by its number, or to the last one", () => {
        mainContexts = Array.from({ length: 10 }, (_, index) => ({ ntxId: `tab${index + 1}` }));
        const goToTabs = () => {
            executor.firstTabCommand();
            executor.secondTabCommand();
            executor.thirdTabCommand();
            executor.fourthTabCommand();
            executor.fifthTabCommand();
            executor.sixthTabCommand();
            executor.seventhTabCommand();
            executor.eigthTabCommand();
            executor.ninthTabCommand();
            executor.lastTabCommand();
        };
        goToTabs();
        expect(activateTab.mock.calls).toEqual(mainContexts.map(({ ntxId }) => [ ntxId ]));

        // A number past the last tab does nothing.
        activateTab.mockClear();
        mainContexts = mainContexts.slice(0, 2);
        goToTabs();
        expect(activateTab.mock.calls).toEqual([ [ "tab1" ], [ "tab2" ], [ "tab2" ] ]);
    });
});
