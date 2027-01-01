import type { TriliumNotification } from "@triliumnext/commons";
import {
    REMINDER_HANDLERS, SOFTWARE_UPDATE_NOTIFICATION, SOFTWARE_UPDATE_SKIP_ACTION_PREFIX
} from "@triliumnext/commons/src/lib/notifications.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    loadTabs: vi.fn(async () => {}),
    executeStartupBundles: vi.fn(),
    updateDisplayedShortcuts: vi.fn(),
    setupWindowShortcuts: vi.fn(async () => {}),
    isElectron: vi.fn(() => false),
    isMobile: vi.fn(() => false),
    setupGlobs: vi.fn(),
    setupClipboardImageEmbed: vi.fn(),
    setupLinkHandlers: vi.fn(),
    showPersistent: vi.fn(),
    preloadCommonNoteTypes: vi.fn(),
    loadReminders: vi.fn(),
    ensureReminderZone: vi.fn(async () => {}),
    loadReminderActions: vi.fn(),
    handleReminderAction: vi.fn(async (_context: unknown) => {}),
    loadDesktopNotifications: vi.fn(),
    startDesktopNotifications: vi.fn()
}));

vi.mock("../services/glob.js", () => ({ default: { setupGlobs: mocks.setupGlobs } }));
vi.mock("../services/clipboard_image_embed.js", () => ({ setupClipboardImageEmbed: mocks.setupClipboardImageEmbed }));
vi.mock("../services/link.js", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../services/link.js")>()),
    setupLinkHandlers: mocks.setupLinkHandlers
}));
vi.mock("../services/i18n.js", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../services/i18n.js")>()),
    t: (key: string, values?: Record<string, string>) => (values ? `${key} ${JSON.stringify(values)}` : key)
}));
vi.mock("../services/toast.js", () => ({ default: { showPersistent: mocks.showPersistent } }));
vi.mock("../widgets/note_types.js", () => ({ preloadCommonNoteTypes: mocks.preloadCommonNoteTypes }));

vi.mock("../services/utils.js", async (importOriginal) => {
    const original = await importOriginal<typeof import("../services/utils.js")>();
    return {
        ...original,
        default: {
            ...original.default,
            isElectron: () => mocks.isElectron(),
            isMobile: () => mocks.isMobile()
        }
    };
});
vi.mock("./zoom.js", async () => {
    const { default: Component } = await import("./component.js");
    return { default: new Component() };
});
vi.mock("./tab_manager.js", async (importOriginal) => {
    const { default: TabManager } = await importOriginal<typeof import("./tab_manager.js")>();
    return {
        default: class extends TabManager {
            loadTabs = mocks.loadTabs;
        }
    };
});
vi.mock("../services/bundle.js", () => ({
    default: { executeStartupBundles: mocks.executeStartupBundles }
}));
vi.mock("../services/reminders.js", () => {
    mocks.loadReminders();
    return { ensureReminderZone: mocks.ensureReminderZone };
});
vi.mock("../services/reminder_actions.js", () => {
    mocks.loadReminderActions();
    return { handleReminderAction: mocks.handleReminderAction };
});
vi.mock("../services/desktop_notifications.js", () => {
    mocks.loadDesktopNotifications();
    return { startDesktopNotifications: mocks.startDesktopNotifications };
});
vi.mock("../services/keyboard_actions.js", async (importOriginal) => ({
    default: {
        ...(await importOriginal<typeof import("../services/keyboard_actions.js")>()).default,
        updateDisplayedShortcuts: mocks.updateDisplayedShortcuts,
        setupWindowShortcuts: mocks.setupWindowShortcuts
    }
}));

import { NoteBootstrapItemsLoader } from "../services/note_bootstrap_items.js";
import notificationStore from "../services/notifications.js";
import options from "../services/options.js";
import server from "../services/server.js";
import appContext from "./app_context.js";
import { startAppAroundLayout } from "./app_startup.js";
import Entrypoints from "./entrypoints.js";
import MainTreeExecutors from "./main_tree_executors.js";
import MobileScreenSwitcherExecutor from "./mobile_screen_switcher.js";
import RootCommandExecutor from "./root_command_executor.js";
import TabManager from "./tab_manager.js";
import zoomComponent from "./zoom.js";

describe("startAppAroundLayout", () => {
    let reminderZone: string;

    beforeEach(() => {
        vi.spyOn(notificationStore, "start").mockImplementation(() => {});
        reminderZone = "UTC";
        const getOption = options.get.bind(options);
        vi.spyOn(options, "get").mockImplementation((name) =>
            (name === "reminderTimeZone" ? reminderZone : getOption(name)));
    });

    afterEach(() => {
        if (appContext.children.includes(zoomComponent)) {
            appContext.removeChild(zoomComponent);
        }
        vi.useRealTimers();
        vi.restoreAllMocks();
        vi.clearAllMocks();
    });

    it("sets up the globals and the handlers of links and pasted images, and preloads the common note types once started", async () => {
        vi.spyOn(server, "get").mockResolvedValue([]);
        const started = startAppAroundLayout(document.createElement("div"));
        // Before the tabs are restored, so a link clicked meanwhile opens.
        expect(mocks.setupGlobs).toHaveBeenCalled();
        expect(mocks.setupClipboardImageEmbed).toHaveBeenCalled();
        expect(mocks.setupLinkHandlers).toHaveBeenCalled();
        expect(mocks.preloadCommonNoteTypes).not.toHaveBeenCalled();
        expect(notificationStore.start).not.toHaveBeenCalled();

        expect(await started).toBe(true);
        expect(mocks.preloadCommonNoteTypes).toHaveBeenCalled();
        expect(notificationStore.start).toHaveBeenCalledOnce();
        expect(mocks.showPersistent).not.toHaveBeenCalled();
    });

    it("preloads the common note types while the notes load", async () => {
        vi.spyOn(server, "get").mockResolvedValue([]);
        window.glob.areNotesLoading = true;
        try {
            const started = startAppAroundLayout(document.createElement("div"));
            expect(mocks.preloadCommonNoteTypes).toHaveBeenCalled();
            await started;
            await vi.dynamicImportSettled();
            expect(appContext.children.some((child) => child instanceof NoteBootstrapItemsLoader))
                .toBe(true);
        } finally {
            window.glob.areNotesLoading = false;
        }
    });

    it("shows a critical error, and preloads nothing, when the app fails to start", async () => {
        vi.spyOn(server, "get").mockResolvedValue([]);
        vi.spyOn(console, "error").mockImplementation(() => {});
        mocks.loadTabs.mockRejectedValueOnce(new Error("no tree"));
        expect(await startAppAroundLayout(document.createElement("div"))).toBe(false);

        expect(mocks.showPersistent).toHaveBeenCalledWith(expect.objectContaining({
            id: "critical-error",
            message: expect.stringContaining("no tree")
        }));
        expect(mocks.preloadCommonNoteTypes).not.toHaveBeenCalled();
        expect(notificationStore.start).not.toHaveBeenCalled();

        mocks.loadTabs.mockRejectedValueOnce("offline");
        await startAppAroundLayout(document.createElement("div"));
        expect(mocks.showPersistent).toHaveBeenLastCalledWith(expect.objectContaining({
            message: expect.stringContaining("offline")
        }));
    });

    it("builds the components that execute commands around a rendered layout, then restores the tabs", async () => {
        vi.useFakeTimers();
        // What `StartupChecks` and `ShortcutComponent` ask for as they are built.
        const get = server.get.bind(server);
        vi.spyOn(server, "get").mockImplementation((async (url: string) => {
            if (url === "system-checks") return { isCpuArchMismatch: false };
            if (url === "keyboard-shortcuts-for-notes") return [];
            return get(url);
        }) as typeof server.get);
        const root = document.createElement("div");
        const rendered = vi.fn();
        appContext.registerHandler("initialRenderComplete", rendered);

        await startAppAroundLayout(root);

        expect(appContext.tabManager).toBeInstanceOf(TabManager);
        for (const type of [ TabManager, RootCommandExecutor, Entrypoints, MainTreeExecutors ]) {
            expect(appContext.components.some((component) => component instanceof type)).toBe(true);
        }
        expect(mocks.setupWindowShortcuts).toHaveBeenCalled();
        expect(mocks.updateDisplayedShortcuts.mock.calls[0]?.[0]?.[0]).toBe(root);
        expect(rendered).toHaveBeenCalledTimes(1);
        expect(mocks.loadTabs).toHaveBeenCalledTimes(1);

        expect(mocks.executeStartupBundles).not.toHaveBeenCalled();
        vi.advanceTimersByTime(2000);
        expect(mocks.executeStartupBundles).toHaveBeenCalledTimes(1);
        appContext.removeHandler("initialRenderComplete", rendered);
        expect(appContext.children).not.toContain(zoomComponent);
    });

    it("writes the zone of reminders, loading its module only when no zone is set", async () => {
        vi.spyOn(server, "get").mockResolvedValue([]);
        const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

        await startAppAroundLayout(document.createElement("div"));
        await vi.dynamicImportSettled();
        expect(mocks.loadReminders).not.toHaveBeenCalled();
        expect(mocks.ensureReminderZone).not.toHaveBeenCalled();

        reminderZone = "";
        mocks.ensureReminderZone.mockRejectedValueOnce(new Error("offline"));
        expect(await startAppAroundLayout(document.createElement("div"))).toBe(true);
        await vi.waitFor(() => expect(consoleError).toHaveBeenCalled());
        expect(mocks.loadReminders).toHaveBeenCalledOnce();
        expect(mocks.ensureReminderZone).toHaveBeenCalledOnce();
    });

    it("registers the handler of reminder cards before the store starts, and loads its module "
        + "only at a press", async () => {
        vi.spyOn(server, "get").mockResolvedValue([]);
        const register = vi.spyOn(notificationStore, "registerActionHandler");

        await startAppAroundLayout(document.createElement("div"));
        await vi.dynamicImportSettled();
        const names = register.mock.calls.map(([ name ]) => name);
        expect(names.slice(0, REMINDER_HANDLERS.length)).toEqual(REMINDER_HANDLERS);
        expect(register.mock.invocationCallOrder[REMINDER_HANDLERS.length - 1])
            .toBeLessThan(vi.mocked(notificationStore.start).mock.invocationCallOrder[0]);
        expect(mocks.loadReminderActions).not.toHaveBeenCalled();

        for (const name of REMINDER_HANDLERS) {
            mocks.handleReminderAction.mockClear();
            const handler = notificationStore.getActionHandler(name);
            const context = { action: null, notification: {} as TriliumNotification };
            await handler?.(context);
            expect(mocks.handleReminderAction, name).toHaveBeenCalledExactlyOnceWith(context);
        }
        expect(mocks.loadReminderActions).toHaveBeenCalledOnce();
    });

    it("skips a release from its notice, or opens the page of the releases", async () => {
        vi.spyOn(server, "get").mockResolvedValue([]);
        const save = vi.spyOn(options, "save").mockResolvedValue(undefined);
        const open = vi.spyOn(window, "open").mockReturnValue(null);
        await startAppAroundLayout(document.createElement("div"));
        const handler = notificationStore.getActionHandler(SOFTWARE_UPDATE_NOTIFICATION);
        const press = (id: string | null) => handler?.({
            action: id === null ? null : { id, caption: "" },
            notification: {} as TriliumNotification
        });

        await press(`${SOFTWARE_UPDATE_SKIP_ACTION_PREFIX}0.110.0`);
        expect(save).toHaveBeenCalledExactlyOnceWith("skippedSoftwareUpdateVersion", "0.110.0");
        expect(open).not.toHaveBeenCalled();

        await press("open");
        await press(null);
        expect(open).toHaveBeenCalledTimes(2);
        expect(save).toHaveBeenCalledOnce();
    });

    it("switches between the tree and the note in the mobile layout only", async () => {
        vi.spyOn(server, "get").mockResolvedValue([]);
        const switchers = () => appContext.components
            .filter((component) => component instanceof MobileScreenSwitcherExecutor);
        await startAppAroundLayout(document.createElement("div"));
        expect(switchers()).toHaveLength(0);

        mocks.isMobile.mockReturnValue(true);
        await startAppAroundLayout(document.createElement("div"));
        mocks.isMobile.mockReturnValue(false);
        expect(switchers()).toHaveLength(1);
    });

    it("adds the zoom of the window in the desktop app", async () => {
        vi.spyOn(server, "get").mockResolvedValue([]);
        mocks.isElectron.mockReturnValue(true);
        await startAppAroundLayout(document.createElement("div"));
        mocks.isElectron.mockReturnValue(false);

        expect(appContext.children).toContain(zoomComponent);
    });

    it("starts the system notifications in a window of the desktop app only", async () => {
        vi.spyOn(server, "get").mockResolvedValue([]);
        const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
        await startAppAroundLayout(document.createElement("div"));
        await vi.dynamicImportSettled();
        expect(mocks.startDesktopNotifications).not.toHaveBeenCalled();

        mocks.isElectron.mockReturnValue(true);
        await startAppAroundLayout(document.createElement("div"));
        await vi.waitFor(() => expect(mocks.startDesktopNotifications).toHaveBeenCalledOnce());
        mocks.startDesktopNotifications.mockImplementationOnce(() => {
            throw new Error("no API");
        });
        await startAppAroundLayout(document.createElement("div"));
        mocks.isElectron.mockReturnValue(false);
        await vi.waitFor(() => expect(consoleError).toHaveBeenCalledWith(
            "Could not start the system notifications.", expect.any(Error)));
    });
});
