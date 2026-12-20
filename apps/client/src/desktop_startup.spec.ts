import type { AppLinkTarget } from "@triliumnext/commons";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    startAppAroundLayout: vi.fn(async (_root: HTMLElement) => true),
    setupGlobalTooltip: vi.fn(),
    setupBrowserContextMenu: vi.fn(),
    setupElectronContextMenu: vi.fn(),
    syncNativeWindowWithTheme: vi.fn(),
    setBackgroundEffectsSuspended: vi.fn(),
    onEffectiveThemeStyleChange: vi.fn(),
    isElectron: vi.fn(() => false),
    showError: vi.fn(),
    getTodayNote: vi.fn(),
    getDayNote: vi.fn(),
    searchForNotes: vi.fn(),
    noteTreeFirstRender: Promise.resolve()
}));

vi.mock("./components/app_startup.js", () => ({ startAppAroundLayout: mocks.startAppAroundLayout }));
vi.mock("./services/note_tooltip.js", () => ({ default: { setupGlobalTooltip: mocks.setupGlobalTooltip } }));
vi.mock("./menus/browser_context_menu.js", () => ({ setupContextMenu: mocks.setupBrowserContextMenu }));
vi.mock("./menus/electron_context_menu.js", () => ({ default: { setupContextMenu: mocks.setupElectronContextMenu, setupPlainTextPaste: vi.fn() } }));
vi.mock("./services/native_window.js", () => ({ syncNativeWindowWithTheme: mocks.syncNativeWindowWithTheme }));
vi.mock("./services/theme.js", () => ({
    onEffectiveThemeStyleChange: mocks.onEffectiveThemeStyleChange,
    setBackgroundEffectsSuspended: mocks.setBackgroundEffectsSuspended
}));
vi.mock("./widgets/containers/LeftPane.js", () => ({
    get noteTreeFirstRender() { return mocks.noteTreeFirstRender; }
}));
vi.mock("./services/date_notes.js", () => ({
    default: { getTodayNote: mocks.getTodayNote, getDayNote: mocks.getDayNote }
}));
vi.mock("./services/search.js", () => ({ default: { searchForNotes: mocks.searchForNotes } }));
vi.mock("./services/toast.js", async (importOriginal) => ({
    ...await importOriginal<typeof import("./services/toast.js")>(),
    showError: mocks.showError
}));
vi.mock("./services/utils.js", async (importOriginal) => {
    const original = await importOriginal<typeof import("./services/utils.js")>();
    return { ...original, default: { ...original.default, isElectron: () => mocks.isElectron() } };
});

import appContext from "./components/app_context.js";
import type FNote from "./entities/fnote.js";
import froca from "./services/froca.js";
import toast from "./services/toast.js";
import { startDesktop } from "./desktop_startup.js";

describe("startDesktop", () => {
    afterEach(() => {
        vi.clearAllMocks();
        vi.unstubAllGlobals();
        vi.useRealTimers();
        mocks.isElectron.mockReturnValue(false);
        mocks.noteTreeFirstRender = Promise.resolve();
        delete window.electronApi;
    });

    /** An Electron window API with the methods the startup calls, all spied. */
    function stubElectronWindow() {
        const win = {
            onGlobalShortcut: vi.fn(), onOpenInSameTab: vi.fn(), onOpenAppLink: vi.fn(), isDevToolsDocked: vi.fn(() => false),
            onDevToolsDockChanged: vi.fn(), reportStartupMetric: vi.fn(), releaseFirstPaint: vi.fn()
        };
        window.electronApi = { window: win, navigation: { clearNavigationHistory: vi.fn() } } as unknown as typeof window.electronApi;
        return win;
    }

    /** Makes `document.getAnimations()` return `animations`. */
    function stubAnimations(animations: ReturnType<typeof stubAnimation>[]) {
        Object.defineProperty(document, "getAnimations", { value: () => animations, configurable: true });
    }

    /** An animation that `getComputedTiming()` reports as ending at `endTime`. */
    function stubAnimation(endTime: number) {
        return { effect: { getComputedTiming: () => ({ endTime }) }, finish: vi.fn() };
    }

    it("releases the first paint once the note tree has rendered, with the entrance animations finished", async () => {
        mocks.isElectron.mockReturnValue(true);
        vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { callback(0); return 0; });
        const win = stubElectronWindow();
        let renderTree = () => {};
        mocks.noteTreeFirstRender = new Promise<void>((resolve) => { renderTree = resolve; });
        const fade = stubAnimation(200);
        const spinner = stubAnimation(Infinity);
        stubAnimations([ fade, spinner ]);

        const startup = startDesktop(document.createElement("div"));
        await vi.waitFor(() => expect(mocks.startAppAroundLayout).toHaveBeenCalled());
        await new Promise((resolve) => setTimeout(resolve));
        expect(win.releaseFirstPaint).not.toHaveBeenCalled();

        renderTree();
        await startup;
        expect(win.releaseFirstPaint).toHaveBeenCalledTimes(1);
        // An infinite animation, such as a loading spinner, has no end to jump to.
        expect(fade.finish).toHaveBeenCalled();
        expect(spinner.finish).not.toHaveBeenCalled();
        expect(fade.finish.mock.invocationCallOrder[0]).toBeLessThan(win.releaseFirstPaint.mock.invocationCallOrder[0]);
    });

    it("releases the first paint without the note tree after a while", async () => {
        vi.useFakeTimers();
        mocks.isElectron.mockReturnValue(true);
        const win = stubElectronWindow();
        mocks.noteTreeFirstRender = new Promise<void>(() => {});
        stubAnimations([]);

        const startup = startDesktop(document.createElement("div"));
        await vi.advanceTimersByTimeAsync(499);
        expect(win.releaseFirstPaint).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1);
        await startup;
        expect(win.releaseFirstPaint).toHaveBeenCalledTimes(1);
    });

    it("starts the app around the layout, then sets up the tooltips and the browser's context menu", async () => {
        const root = document.createElement("div");
        await startDesktop(root);

        expect(mocks.startAppAroundLayout).toHaveBeenCalledWith(root);
        expect(mocks.setupGlobalTooltip).toHaveBeenCalled();
        expect(mocks.setupBrowserContextMenu).toHaveBeenCalled();
        expect(mocks.setupElectronContextMenu).not.toHaveBeenCalled();
    });

    it("reports no full render when the app fails to start, but still paints its error", async () => {
        mocks.isElectron.mockReturnValue(true);
        vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { callback(0); return 0; });
        stubAnimations([]);
        const win = stubElectronWindow();
        mocks.startAppAroundLayout.mockResolvedValueOnce(false);

        await startDesktop(document.createElement("div"));
        expect(win.reportStartupMetric).not.toHaveBeenCalled();
        expect(win.onOpenAppLink).not.toHaveBeenCalled();
        expect(win.releaseFirstPaint).toHaveBeenCalledTimes(1);
    });

    it("connects the Electron window, and reports the full render after a painted frame", async () => {
        mocks.isElectron.mockReturnValue(true);
        vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { callback(0); return 0; });
        const handlers: { shortcut?: (action: string) => void, sameTab?: (noteId: string) => void, appLink?: (target: AppLinkTarget) => void, dock?: (docked: boolean) => void } = {};
        const win = {
            onGlobalShortcut: vi.fn((callback: (action: string) => void) => { handlers.shortcut = callback; }),
            onOpenInSameTab: vi.fn((callback: (noteId: string) => void) => { handlers.sameTab = callback; }),
            onOpenAppLink: vi.fn((callback: (target: AppLinkTarget) => void) => { handlers.appLink = callback; }),
            isDevToolsDocked: vi.fn(() => true),
            onDevToolsDockChanged: vi.fn((callback: (docked: boolean) => void) => { handlers.dock = callback; }),
            reportStartupMetric: vi.fn(),
            releaseFirstPaint: vi.fn()
        };
        stubAnimations([]);
        const clearNavigationHistory = vi.fn();
        window.electronApi = { window: win, navigation: { clearNavigationHistory } } as unknown as typeof window.electronApi;

        await startDesktop(document.createElement("div"));
        await vi.waitFor(() => expect(mocks.setupElectronContextMenu).toHaveBeenCalled());

        expect(mocks.setupBrowserContextMenu).not.toHaveBeenCalled();
        expect(clearNavigationHistory).toHaveBeenCalled();
        expect(win.reportStartupMetric).toHaveBeenCalledWith("client-full-render");
        // The native window follows the theme, now and on each change of its effective style.
        expect(mocks.syncNativeWindowWithTheme).toHaveBeenCalledTimes(1);
        mocks.onEffectiveThemeStyleChange.mock.calls[0]?.[0]();
        expect(mocks.syncNativeWindowWithTheme).toHaveBeenCalledTimes(2);
        // The background effects are suspended while DevTools is docked into the window.
        expect(mocks.setBackgroundEffectsSuspended).toHaveBeenCalledWith(true);
        handlers.dock?.(false);
        expect(mocks.setBackgroundEffectsSuspended).toHaveBeenLastCalledWith(false);

        const triggerCommand = vi.spyOn(appContext, "triggerCommand").mockResolvedValue(undefined);
        handlers.shortcut?.("jumpToNote");
        expect(triggerCommand).toHaveBeenCalledWith("jumpToNote");
        triggerCommand.mockRestore();
        const openInSameTab = vi.fn();
        const activateOrOpenNote = vi.fn();
        const originalTabManager = appContext.tabManager;
        appContext.tabManager = { openInSameTab, activateOrOpenNote } as unknown as typeof appContext.tabManager;
        handlers.sameTab?.("abc123");
        expect(openInSameTab).toHaveBeenCalledWith("abc123");

        // An app link opens its note, and reports a note that is not in the database.
        const getNote = vi.spyOn(froca, "getNote").mockImplementation(async (noteId) => (noteId === "known" ? {} as FNote : null));
        expect(handlers.appLink).toBeDefined();
        const openNote = (notePath: string, viewScope: Record<string, string> = {}) =>
            handlers.appLink?.({ kind: "note", notePath, viewScope });
        openNote("root/known");
        await vi.waitFor(() => expect(activateOrOpenNote).toHaveBeenCalledWith("root/known", undefined));
        openNote("root/known", { block: "s1:e1" });
        await vi.waitFor(() => expect(activateOrOpenNote).toHaveBeenLastCalledWith("root/known", { block: "s1:e1" }));
        openNote("root/known", { page: "3", heading: "h1" });
        await vi.waitFor(() => expect(activateOrOpenNote)
            .toHaveBeenLastCalledWith("root/known", { page: "3", heading: "h1" }));
        expect(mocks.showError).not.toHaveBeenCalled();
        openNote("root/missing");
        await vi.waitFor(() => expect(mocks.showError).toHaveBeenCalledTimes(1));
        expect(getNote).toHaveBeenLastCalledWith("missing", true);
        expect(activateOrOpenNote).toHaveBeenCalledTimes(3);
        getNote.mockRestore();

        // Today's note opens, created when missing; another day opens only if it exists.
        mocks.getTodayNote.mockResolvedValue({ noteId: "today01" });
        handlers.appLink?.({ kind: "day", date: "today" });
        await vi.waitFor(() => expect(activateOrOpenNote).toHaveBeenLastCalledWith("today01"));
        mocks.searchForNotes.mockResolvedValueOnce([ { noteId: "day0101" } ]);
        handlers.appLink?.({ kind: "day", date: "2026-01-01" });
        await vi.waitFor(() => expect(activateOrOpenNote).toHaveBeenLastCalledWith("day0101"));
        expect(mocks.searchForNotes).toHaveBeenLastCalledWith('#dateNote="2026-01-01"');
        expect(mocks.getDayNote).not.toHaveBeenCalled();

        const showPersistent = vi.spyOn(toast, "showPersistent").mockImplementation(() => {});
        mocks.searchForNotes.mockResolvedValueOnce([]);
        mocks.getDayNote.mockResolvedValue({ noteId: "day0202" });
        handlers.appLink?.({ kind: "day", date: "2026-02-02" });
        await vi.waitFor(() => expect(showPersistent).toHaveBeenCalledOnce());
        expect(mocks.getDayNote).not.toHaveBeenCalled();
        const [ { buttons } ] = showPersistent.mock.calls[0];
        await buttons?.[0].onClick({ dismissToast: vi.fn() });
        expect(mocks.getDayNote).toHaveBeenCalledExactlyOnceWith("2026-02-02");
        expect(activateOrOpenNote).toHaveBeenLastCalledWith("day0202");
        showPersistent.mockRestore();
        activateOrOpenNote.mockClear();

        // A search link runs the search in a new tab.
        const triggerSearch = vi.spyOn(appContext, "triggerCommand").mockResolvedValue(undefined);
        handlers.appLink?.({ kind: "search", query: "meeting notes" });
        await vi.waitFor(() => expect(triggerSearch)
            .toHaveBeenCalledExactlyOnceWith("searchNotes", { searchString: "meeting notes" }));
        expect(activateOrOpenNote).not.toHaveBeenCalled();
        triggerSearch.mockRestore();
        appContext.tabManager = originalTabManager;
    });

    it("leaves the window alone in a desktop build without the Electron API", async () => {
        mocks.isElectron.mockReturnValue(true);
        const rejections = vi.fn();
        process.on("unhandledRejection", rejections);
        await startDesktop(document.createElement("div"));
        await vi.dynamicImportSettled();
        await new Promise((resolve) => setTimeout(resolve));
        process.off("unhandledRejection", rejections);

        expect(rejections).not.toHaveBeenCalled();
        expect(mocks.setupBrowserContextMenu).not.toHaveBeenCalled();
        expect(mocks.setupElectronContextMenu).not.toHaveBeenCalled();
    });
});
