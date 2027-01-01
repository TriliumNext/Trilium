import type { ElectronApi } from "@triliumnext/commons";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { showBackendScriptingDisabledToast } from "../services/backend_scripting.js";
import bundleService from "../services/bundle.js";
import dateNoteService from "../services/date_notes.js";
import dialog from "../services/dialog.js";
import froca from "../services/froca.js";
import options from "../services/options.js";
import protectedSessionHolder from "../services/protected_session_holder.js";
import server from "../services/server.js";
import toastService from "../services/toast.js";
import utils from "../services/utils.js";
import ws from "../services/ws.js";
import { buildNote } from "../test/easy-froca.js";
import appContext from "./app_context.js";
import Entrypoints from "./entrypoints.js";
import type NoteContext from "./note_context.js";
import type TabManager from "./tab_manager.js";

vi.mock("../services/backend_scripting.js", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../services/backend_scripting.js")>()),
    showBackendScriptingDisabledToast: vi.fn()
}));

describe("openInWindowCommand", () => {
    const entrypoints = new Entrypoints();

    beforeEach(() => {
        vi.restoreAllMocks();
        delete window.electronApi;
    });

    it("opens a browser window on the extra-window URL", async () => {
        const open = vi.spyOn(window, "open").mockReturnValue(null);

        await entrypoints.openInWindowCommand({ notePath: "root/abc123", hoistedNoteId: "root" });

        const [url] = open.mock.calls[0];
        expect(String(url)).toMatch(/[?&]extraWindow=1/);
        expect(String(url)).toMatch(/#root\/abc123$/);
    });

    it("uses window.open on desktop too; the main process adopts the child", async () => {
        window.electronApi = {} as unknown as ElectronApi;
        const open = vi.spyOn(window, "open").mockReturnValue(null);

        await entrypoints.openInWindowCommand({ notePath: "root/abc123", hoistedNoteId: "root" });

        const [url] = open.mock.calls[0];
        expect(String(url)).toMatch(/[?&]extraWindow=1/);
        expect(String(url)).toMatch(/#root\/abc123$/);
    });

    it("places the window at the requested position, in device-independent pixels on desktop", async () => {
        const open = vi.spyOn(window, "open").mockReturnValue(null);
        const windowPosition = { x: 300, y: 200 };

        await entrypoints.openInWindowCommand({ notePath: "root/abc123" });
        expect(open.mock.calls[0][2]).toBe("width=1000,height=800");

        await entrypoints.openInWindowCommand({ notePath: "root/abc123", windowPosition });
        expect(open.mock.calls[1][2]).toBe("width=1000,height=800,left=300,top=200");

        window.electronApi = { window: { getZoomFactor: () => 1.5 } } as unknown as ElectronApi;
        await entrypoints.openInWindowCommand({ notePath: "root/abc123", windowPosition });
        expect(open.mock.calls[2][2]).toBe("width=1000,height=800,left=450,top=300");
    });

    it("opens a new window without a note", async () => {
        const open = vi.spyOn(window, "open").mockReturnValue(null);
        await entrypoints.openNewWindowCommand();
        const url = new URL(String(open.mock.calls[0][0]), "http://localhost");
        expect(url.searchParams.get("extraWindow")).toBe("1");
        expect(url.hash).toBe("");
    });
});

describe("logoutCommand", () => {
    const entrypoints = new Entrypoints();

    beforeEach(() => {
        vi.restoreAllMocks();
        document.body.replaceChildren();
        window.history.replaceState({}, "", "/");
        window.glob = {
            ...window.glob,
            baseApiUrl: "api/",
            csrfToken: "csrf-test-token"
        };
    });

    it("submits a CSRF-protected form navigation to the logout route", () => {
        const submit = vi.spyOn(HTMLFormElement.prototype, "submit").mockImplementation(() => {});
        const closeForLogout = vi.spyOn(ws, "closeForLogout").mockImplementation(() => {});

        entrypoints.logoutCommand();

        const form = document.body.querySelector("form");
        expect(form).not.toBeNull();
        expect(form?.method).toBe("POST");
        expect(form?.action).toBe("http://localhost:3000/logout");
        expect(form?.querySelector("input[name='x-csrf-token']")?.getAttribute("value"))
            .toBe("csrf-test-token");
        expect(submit).toHaveBeenCalledOnce();
        expect(closeForLogout).toHaveBeenCalledBefore(submit);

        // The route resolves against the page like every other request, so a sub-path
        // deployment keeps its prefix.
        document.body.replaceChildren();
        window.history.replaceState({}, "", "/trilium/");
        entrypoints.logoutCommand();
        expect(document.body.querySelector("form")?.action)
            .toBe("http://localhost:3000/trilium/logout");
        window.history.replaceState({}, "", "/");
    });
});

describe("runActiveNoteCommand", () => {
    const entrypoints = new Entrypoints();

    beforeEach(() => {
        vi.restoreAllMocks();
    });

    it("runs the note of the context the command names, rather than the active tab's", async () => {
        buildNote({ id: "tabNote", title: "Tab", type: "code", mime: "text/x-sqlite;schema=trilium" });
        buildNote({ id: "popupQuery", title: "Popup", type: "code", mime: "text/x-sqlite;schema=trilium" });
        const tabContext = { ntxId: "tab", note: froca.getNoteFromCache("tabNote") } as NoteContext;
        const popupContext = { ntxId: "_popup-editor", note: froca.getNoteFromCache("popupQuery") } as NoteContext;
        appContext.tabManager = {
            getCommandContext: (ntxId?: string | null) => (ntxId === popupContext.ntxId ? popupContext : tabContext)
        } as TabManager;
        const post = vi.spyOn(server, "post").mockResolvedValue({ success: true, results: [] });
        const triggerEvent = vi.spyOn(appContext, "triggerEvent").mockResolvedValue(undefined);
        vi.spyOn(toastService, "showMessage").mockImplementation(() => {});

        await entrypoints.runActiveNoteCommand({ ntxId: "_popup-editor" });
        expect(post).toHaveBeenCalledWith("sql/execute/popupQuery");
        expect(triggerEvent).toHaveBeenCalledWith("sqlQueryResults", expect.objectContaining({ ntxId: "_popup-editor" }));

        // Without a context named, the active tab's note runs.
        post.mockClear();
        await entrypoints.runActiveNoteCommand();
        expect(post).toHaveBeenCalledWith("sql/execute/tabNote");
        expect(triggerEvent)
            .toHaveBeenLastCalledWith("sqlQueryResults", expect.objectContaining({ ntxId: "tab" }));
    });

    it("confirms a script only once it has run, and leaves other notes alone", async () => {
        const showMessage = vi.spyOn(toastService, "showMessage").mockImplementation(() => {});
        const runFrontend = vi.spyOn(bundleService, "getAndExecuteBundle")
            .mockResolvedValue(undefined);
        const runBackend = vi.spyOn(server, "postWithSilentInternalServerError")
            .mockResolvedValue(undefined);
        options.load({ backendScriptingEnabled: "true" });
        /** Runs a new note and answers whether the run was confirmed. */
        const run = async (id: string, mime: string, type: "code" | "text" = "code") => {
            showMessage.mockClear();
            const note = buildNote({ id, title: id, type, mime });
            appContext.tabManager = {
                getCommandContext: () => ({ ntxId: "tab", note })
            } as unknown as TabManager;
            await entrypoints.runActiveNoteCommand();
            return showMessage.mock.calls.length === 1;
        };
        const frontend = "application/javascript;env=frontend";
        const backend = "application/javascript;env=backend";

        expect(await run("frontendScript", frontend)).toBe(true);
        expect(runFrontend).toHaveBeenCalledExactlyOnceWith(
            "frontendScript", null, null, null, { rethrow: true });
        runFrontend.mockRejectedValueOnce(new Error("The script failed."));
        expect(await run("failingFrontend", frontend)).toBe(false);

        expect(await run("backendScript", backend)).toBe(true);
        expect(runBackend).toHaveBeenCalledExactlyOnceWith("script/run/backendScript");
        runBackend.mockRejectedValueOnce(new Error("The script failed."));
        expect(await run("failingBackend", backend)).toBe(false);

        runBackend.mockClear();
        options.load({ backendScriptingEnabled: "false" });
        expect(await run("disabledBackend", backend)).toBe(false);
        expect(showBackendScriptingDisabledToast)
            .toHaveBeenCalledExactlyOnceWith("disabledBackend");
        expect(runBackend).not.toHaveBeenCalled();

        const post = vi.spyOn(server, "post").mockResolvedValue({ success: true, results: [] });
        await run("styles", "text/css");
        expect(post).not.toHaveBeenCalled();
        expect(runBackend).not.toHaveBeenCalled();

        runFrontend.mockClear();
        expect(await run("notCode", frontend, "text")).toBe(false);
        expect(runFrontend).not.toHaveBeenCalled();
        appContext.tabManager = { getCommandContext: () => null } as unknown as TabManager;
        showMessage.mockClear();
        await entrypoints.runActiveNoteCommand();
        expect(showMessage).not.toHaveBeenCalled();
    });
});

describe("revision commands", () => {
    const entrypoints = new Entrypoints();

    beforeEach(() => {
        vi.restoreAllMocks();
    });

    it("save a revision of the note in the context with the command's ntxId, rather than the active tab's", async () => {
        const tabContext = { ntxId: "tab", noteId: "tabNote" } as NoteContext;
        const popupContext = { ntxId: "_popup-editor", noteId: "popupNote" } as NoteContext;
        appContext.tabManager = {
            getCommandContext: (ntxId?: string | null) => (ntxId === popupContext.ntxId ? popupContext : tabContext)
        } as TabManager;
        const post = vi.spyOn(server, "post").mockResolvedValue({});
        vi.spyOn(toastService, "showMessage").mockImplementation(() => {});
        vi.spyOn(dialog, "prompt").mockResolvedValue("Milestone");

        await entrypoints.forceSaveRevisionCommand({ ntxId: "_popup-editor" });
        expect(post).toHaveBeenLastCalledWith("notes/popupNote/revision");

        await entrypoints.saveNamedRevisionCommand({ ntxId: "_popup-editor" });
        expect(post).toHaveBeenLastCalledWith("notes/popupNote/revision", { description: "Milestone" });

        await entrypoints.forceSaveRevisionCommand();
        expect(post).toHaveBeenLastCalledWith("notes/tabNote/revision");
    });

    it("saves a revision without a name for an empty one, and none once canceled", async () => {
        let noteId: string | null = "tabNote";
        appContext.tabManager = {
            getCommandContext: () => ({ noteId })
        } as unknown as TabManager;
        const post = vi.spyOn(server, "post").mockResolvedValue({});
        const showMessage = vi.spyOn(toastService, "showMessage").mockImplementation(() => {});
        const prompt = vi.spyOn(dialog, "prompt").mockResolvedValueOnce("");

        await entrypoints.saveNamedRevisionCommand();
        expect(post)
            .toHaveBeenCalledExactlyOnceWith("notes/tabNote/revision", { description: undefined });
        expect(showMessage).toHaveBeenCalledOnce();

        prompt.mockResolvedValueOnce(null);
        await entrypoints.saveNamedRevisionCommand();
        expect(prompt).toHaveBeenCalledTimes(2);
        noteId = null;
        await entrypoints.saveNamedRevisionCommand();
        expect(prompt).toHaveBeenCalledTimes(2);
        expect(post).toHaveBeenCalledOnce();
        expect(showMessage).toHaveBeenCalledOnce();
    });
});

describe("toggleFullscreenCommand", () => {
    const entrypoints = new Entrypoints();

    beforeEach(() => {
        vi.restoreAllMocks();
        delete window.electronApi;
    });

    it("enters and leaves the page's full screen in a browser", () => {
        const requestFullscreen = vi.fn(async () => {});
        const exitFullscreen = vi.fn(async () => {});
        document.documentElement.requestFullscreen = requestFullscreen;
        document.exitFullscreen = exitFullscreen;

        Object.defineProperty(document, "fullscreenElement", { value: null, configurable: true });
        entrypoints.toggleFullscreenCommand();
        expect(requestFullscreen).toHaveBeenCalledOnce();
        expect(exitFullscreen).not.toHaveBeenCalled();

        Object.defineProperty(document, "fullscreenElement", {
            value: document.documentElement,
            configurable: true
        });
        entrypoints.toggleFullscreenCommand();
        expect(exitFullscreen).toHaveBeenCalledOnce();
        expect(requestFullscreen).toHaveBeenCalledOnce();
    });

    it("toggles the full screen of the window on desktop", () => {
        let isFullScreen = false;
        const setFullScreen = vi.fn((value: boolean) => {
            isFullScreen = value;
        });
        window.electronApi = {
            window: { setFullScreen, isFullScreen: () => isFullScreen }
        } as unknown as ElectronApi;
        entrypoints.toggleFullscreenCommand();
        entrypoints.toggleFullscreenCommand();
        expect(setFullScreen.mock.calls).toEqual([ [ true ], [ false ] ]);
    });
});

describe("window commands", () => {
    const entrypoints = new Entrypoints();

    beforeEach(() => {
        vi.restoreAllMocks();
        delete window.electronApi;
    });

    it("goes through the history of the window on desktop, and of the page in a browser", () => {
        const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
        const forward = vi.spyOn(window.history, "forward").mockImplementation(() => {});
        entrypoints.backInNoteHistoryCommand();
        expect([ back.mock.calls.length, forward.mock.calls.length ]).toEqual([ 1, 0 ]);
        entrypoints.forwardInNoteHistoryCommand();
        expect([ back.mock.calls.length, forward.mock.calls.length ]).toEqual([ 1, 1 ]);

        const navigationGoToIndex = vi.fn();
        const toggleDevTools = vi.fn();
        window.electronApi = {
            navigation: { navigationGetActiveIndex: () => 4, navigationGoToIndex },
            window: { toggleDevTools }
        } as unknown as ElectronApi;
        entrypoints.backInNoteHistoryCommand();
        entrypoints.forwardInNoteHistoryCommand();
        expect(navigationGoToIndex.mock.calls).toEqual([ [ 3 ], [ 5 ] ]);
        expect([ back.mock.calls.length, forward.mock.calls.length ]).toEqual([ 1, 1 ]);
        entrypoints.openDevToolsCommand();
        expect(toggleDevTools).toHaveBeenCalledOnce();
        delete window.electronApi;
    });

    it("remembers the version of the layout it switches to, and reloads the page", async () => {
        const reload = vi.spyOn(utils, "reloadFrontendApp").mockImplementation(() => {});
        await entrypoints.switchToMobileVersionCommand();
        expect(document.cookie).toContain("trilium-device=mobile");
        await entrypoints.switchToDesktopVersionCommand();
        expect(document.cookie).toContain("trilium-device=desktop");
        entrypoints.reloadFrontendAppCommand();
        expect(reload).toHaveBeenCalledTimes(3);
        document.cookie = "trilium-device=; expires=Thu, 01 Jan 1970 00:00:00 GMT";
    });
});

describe("hoisting commands", () => {
    const entrypoints = new Entrypoints();
    const context = {
        hoistedNoteId: "root",
        unhoist: vi.fn(async () => {}),
        setHoistedNoteId: vi.fn(async (_noteId: string) => {}),
        isEmpty: () => false,
        setNote: vi.fn()
    };
    /** An empty split that is not the active one. */
    const pane = {
        hoistedNoteId: "root",
        setHoistedNoteId: vi.fn(async (_noteId: string) => {}),
        isEmpty: () => true,
        setNote: vi.fn()
    };

    beforeEach(() => {
        vi.restoreAllMocks();
        vi.stubGlobal("logError", vi.fn());
        context.hoistedNoteId = "root";
        context.unhoist.mockClear();
        context.setHoistedNoteId.mockClear();
        useActiveContext(context);
        return () => vi.unstubAllGlobals();
    });

    function useActiveContext(active: typeof context | null) {
        appContext.tabManager = {
            getActiveContext: () => active,
            getActiveContextNoteId: () => "activeNote",
            getCommandContext: (ntxId?: string | null) => (ntxId === "pane" ? pane : active)
        } as unknown as TabManager;
    }

    it("toggles the hoisting of a note, but never hoists a saved search", async () => {
        buildNote({ id: "activeNote", title: "Active" });
        buildNote({ id: "savedSearch", title: "Search", type: "search" });

        await entrypoints.toggleNoteHoistingCommand({});
        expect(context.setHoistedNoteId).toHaveBeenCalledExactlyOnceWith("activeNote");

        context.hoistedNoteId = "activeNote";
        await entrypoints.toggleNoteHoistingCommand({ noteId: "activeNote" });
        expect(context.unhoist).toHaveBeenCalledOnce();

        await entrypoints.toggleNoteHoistingCommand({ noteId: "savedSearch" });
        expect(context.setHoistedNoteId).toHaveBeenCalledOnce();
        expect(context.unhoist).toHaveBeenCalledOnce();
    });

    it("hoists a note that is not hoisted yet; does nothing without an active tab", async () => {
        await entrypoints.hoistNoteCommand({ noteId: "root" });
        expect(context.setHoistedNoteId).not.toHaveBeenCalled();
        await entrypoints.hoistNoteCommand({ noteId: "workspace" });
        expect(context.setHoistedNoteId).toHaveBeenCalledExactlyOnceWith("workspace");
        await entrypoints.unhoistCommand();
        expect(context.unhoist).toHaveBeenCalledOnce();

        useActiveContext(null);
        await entrypoints.toggleNoteHoistingCommand({ noteId: "workspace" });
        await entrypoints.hoistNoteCommand({ noteId: "workspace" });
        await entrypoints.unhoistCommand();
        expect(context.setHoistedNoteId).toHaveBeenCalledOnce();
        expect(context.unhoist).toHaveBeenCalledOnce();
        expect(logError).toHaveBeenCalledOnce();
    });

    it("hoists in the split the command names", async () => {
        await entrypoints.hoistNoteCommand({ noteId: "workspace", ntxId: "pane" });
        expect(pane.setHoistedNoteId).toHaveBeenCalledExactlyOnceWith("workspace");
        expect(context.setHoistedNoteId).not.toHaveBeenCalled();
    });

    it("opens the note it is already hoisted to only in an empty split", async () => {
        pane.hoistedNoteId = "workspace";
        await entrypoints.hoistNoteCommand({ noteId: "workspace", ntxId: "pane" });
        expect(pane.setNote).toHaveBeenCalledExactlyOnceWith("workspace", { keepScreen: true });

        context.hoistedNoteId = "workspace";
        await entrypoints.hoistNoteCommand({ noteId: "workspace" });
        expect(context.setNote).not.toHaveBeenCalled();
    });
});

describe("special notes", () => {
    const entrypoints = new Entrypoints();

    beforeEach(() => {
        vi.restoreAllMocks();
    });

    it("creates a note in the inbox and starts naming it, protected as the inbox is", async () => {
        const inbox = buildNote({ id: "inboxNote", title: "Inbox" });
        const getInboxNote = vi.spyOn(dateNoteService, "getInboxNote").mockResolvedValue(inbox);
        const post = vi.spyOn(server, "post").mockResolvedValue({ note: { noteId: "created" } });
        const triggerEvent = vi.spyOn(appContext, "triggerEvent").mockResolvedValue(undefined);
        const openTabWithNoteWithHoisting = vi.fn();
        appContext.tabManager = { openTabWithNoteWithHoisting } as unknown as TabManager;
        const session = vi.spyOn(protectedSessionHolder, "isProtectedSessionAvailable")
            .mockReturnValue(true);
        const isLastProtected = () =>
            (post.mock.lastCall?.[1] as { isProtected: boolean }).isProtected;

        // Froca learns of the new note with the changes that the server sends.
        let receiveChanges = () => {};
        const changes = vi.spyOn(ws, "waitForMaxKnownEntityChangeId")
            .mockReturnValueOnce(new Promise((resolve) => { receiveChanges = resolve; }));
        const creating = entrypoints.createNoteIntoInboxCommand();
        await vi.waitFor(() => expect(changes).toHaveBeenCalledOnce());
        await Promise.resolve();
        expect(openTabWithNoteWithHoisting).not.toHaveBeenCalled();
        receiveChanges();
        await creating;
        expect(post).toHaveBeenCalledExactlyOnceWith(
            "notes/inboxNote/children?target=into",
            { content: "", type: "text", isProtected: false });
        expect(openTabWithNoteWithHoisting)
            .toHaveBeenCalledExactlyOnceWith("created", { activate: true });
        expect(triggerEvent)
            .toHaveBeenCalledExactlyOnceWith("focusAndSelectTitle", { isNewNote: true });

        inbox.isProtected = true;
        await entrypoints.createNoteIntoInboxCommand();
        expect(isLastProtected()).toBe(true);
        session.mockReturnValue(false);
        await entrypoints.createNoteIntoInboxCommand();
        expect(isLastProtected()).toBe(false);

        post.mockClear();
        getInboxNote.mockResolvedValue(null);
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        await entrypoints.createNoteIntoInboxCommand();
        expect(post).not.toHaveBeenCalled();
        expect(warn).toHaveBeenCalledOnce();
    });

    it("opens today's note in the active tab, when there is one", async () => {
        const openInSameTab = vi.fn();
        appContext.tabManager = { openInSameTab } as unknown as TabManager;
        const getTodayNote = vi.spyOn(dateNoteService, "getTodayNote").mockResolvedValue(null);
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        await entrypoints.openTodayNoteCommand();
        expect(openInSameTab).not.toHaveBeenCalled();
        expect(warn).toHaveBeenCalledOnce();

        getTodayNote.mockResolvedValue(buildNote({ id: "today", title: "Today" }));
        await entrypoints.openTodayNoteCommand();
        expect(openInSameTab).toHaveBeenCalledExactlyOnceWith("today");
    });
});
