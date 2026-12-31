import {
    REMINDER_HANDLERS, SOFTWARE_UPDATE_NOTIFICATION, SOFTWARE_UPDATE_SKIP_ACTION_PREFIX
} from "@triliumnext/commons/src/lib/notifications.js";

import bundleService from "../services/bundle.js";
import { setupClipboardImageEmbed } from "../services/clipboard_image_embed.js";
import froca from "../services/froca.js";
import glob from "../services/glob.js";
import { t } from "../services/i18n.js";
import keyboardActionsService from "../services/keyboard_actions.js";
import { setupLinkHandlers } from "../services/link.js";
import { startCoreChannels } from "../services/notification_core_channels.js";
import notificationStore from "../services/notifications.js";
import options from "../services/options.js";
import { whenPluginsListed } from "../plugins/plugins.js";
import toastService from "../services/toast.js";
import utils from "../services/utils.js";
import { preloadCommonNoteTypes } from "../widgets/note_types.js";
import appContext from "./app_context.js";
import Entrypoints from "./entrypoints.js";
import MainTreeExecutors from "./main_tree_executors.js";
import MobileScreenSwitcherExecutor from "./mobile_screen_switcher.js";
import RootCommandExecutor from "./root_command_executor.js";
import ShortcutComponent from "./shortcut_component.js";
import { StartupChecks } from "./startup_checks.js";
import TabManager from "./tab_manager.js";
import zoomComponent from "./zoom.js";

/**
 * Builds the application on top of `appContext` around `root`, a layout that Preact has already
 * rendered: sets up the globals, the components that execute commands and the handlers of links and
 * pasted images, restores the tabs once froca has the note tree, then registers the handler of
 * reminder cards, starts the notification store and preloads the common note types. A failure to
 * start shows a critical error. Resolves to whether the app started.
 *
 * `mobile.ts` calls it after the first render, and `desktop_startup.ts`, which adds what only the
 * desktop layout has. Only an entry point imports this module. `app_context.ts` holds the command
 * and event bus that services import, so it must not import the components that are built here.
 */
export async function startAppAroundLayout(root: HTMLElement) {
    glob.setupGlobs();
    initComponents();
    keyboardActionsService.updateDisplayedShortcuts($(root));
    appContext.triggerEvent("initialRenderComplete", {});
    setupClipboardImageEmbed();
    setupLinkHandlers();

    if (window.glob.areNotesLoading) {
        // Nothing else happens until the note tree arrives.
        preloadCommonNoteTypes();
        void import("../services/note_bootstrap_items.js")
            .then(({ NoteBootstrapItemsLoader }) => appContext.child(new NoteBootstrapItemsLoader()));
    }

    try {
        await Promise.all([ froca.initializedPromise, whenPluginsListed() ]);
        await appContext.tabManager.loadTabs();
    } catch (e) {
        toastService.showPersistent({
            id: "critical-error",
            title: t("toast.critical-error.title"),
            icon: "alert",
            message: t("toast.critical-error.message", { message: e instanceof Error ? e.message : String(e) })
        });
        console.error("Critical error occured", e);
        return false;
    }

    registerReminderHandler();
    registerSoftwareUpdateHandler();
    notificationStore.start();
    startCoreChannels();
    startSystemNotifications();
    checkReminderZone();
    setTimeout(() => bundleService.executeStartupBundles(), 2000);
    preloadCommonNoteTypes();
    return true;
}

/** Registers one handler for the cards of every class. Its module loads at the first press. */
function registerReminderHandler() {
    for (const name of REMINDER_HANDLERS) {
        notificationStore.registerActionHandler(name, async (context) => {
            const { handleReminderAction } = await import("../services/reminder_actions.js");
            await handleReminderAction(context);
        });
    }
}

/**
 * Runs the actions of the notice of a newer release: the skip action stores its release in
 * `skippedSoftwareUpdateVersion`, which the backend reads to end the notice, and the other action
 * and a click on the card open the release page.
 */
function registerSoftwareUpdateHandler() {
    notificationStore.registerActionHandler(SOFTWARE_UPDATE_NOTIFICATION, async ({ action }) => {
        if (action?.id.startsWith(SOFTWARE_UPDATE_SKIP_ACTION_PREFIX)) {
            const version = action.id.slice(SOFTWARE_UPDATE_SKIP_ACTION_PREFIX.length);
            await options.save("skippedSoftwareUpdateVersion", version);
        } else {
            window.open(RELEASES_PAGE_URL);
        }
    });
}

const RELEASES_PAGE_URL = "https://github.com/TriliumNext/Trilium/releases/latest";

/** Starts the part of the system notifications that runs in a window of the desktop application. */
function startSystemNotifications() {
    if (!utils.isElectron()) {
        return;
    }

    import("../services/desktop_notifications.js")
        .then(({ startDesktopNotifications }) => startDesktopNotifications())
        .catch((e) => console.error("Could not start the system notifications.", e));
}

/** Sets the zone of reminders when none is set. Loads `services/reminders.ts` only then. */
function checkReminderZone() {
    if (options.get("reminderTimeZone")) {
        return;
    }

    import("../services/reminders.js")
        .then(({ ensureReminderZone }) => ensureReminderZone())
        .catch((e) => console.error("Could not set the time zone of reminders.", e));
}

function initComponents() {
    appContext.tabManager = new TabManager();

    appContext.components = [
        appContext.tabManager,
        new RootCommandExecutor(),
        new Entrypoints(),
        new MainTreeExecutors(),
        new ShortcutComponent(),
        new StartupChecks()
    ];

    if (utils.isMobile()) {
        appContext.components.push(new MobileScreenSwitcherExecutor());
    }

    for (const component of appContext.components) {
        appContext.child(component);
    }

    if (utils.isElectron()) {
        appContext.child(zoomComponent);
    }

    void keyboardActionsService.setupWindowShortcuts();
}
