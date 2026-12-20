import type { AppLinkTarget, AppLinkViewScope, ElectronWindowApi } from "@triliumnext/commons";

import appContext, { type CommandNames } from "./components/app_context.js";
import { startAppAroundLayout } from "./components/app_startup.js";
import { setupContextMenu as setupBrowserContextMenu } from "./menus/browser_context_menu.js";
import froca from "./services/froca.js";
import { t } from "./services/i18n.js";
import noteTooltipService from "./services/note_tooltip.js";
import { onEffectiveThemeStyleChange, setBackgroundEffectsSuspended } from "./services/theme.js";
import toast, { showError } from "./services/toast.js";
import utils from "./services/utils.js";
import { noteTreeFirstRender } from "./widgets/containers/LeftPane.js";

/** How long the first paint waits at most for the note tree, once the rest of the startup is done. */
const NOTE_TREE_FIRST_RENDER_WAIT_MS = 500;

/**
 * The part of the desktop startup that `desktop.ts` runs after the first render of the layout:
 * `startAppAroundLayout()`, which both layouts run, then what only the desktop layout has, the
 * handlers of tooltips, context menus and the Electron window.
 */
export async function startDesktop(root: HTMLElement) {
    const started = startAppAroundLayout(root);

    noteTooltipService.setupGlobalTooltip();
    if (utils.isElectron()) {
        void initOnElectron();
    } else {
        setupBrowserContextMenu();
    }

    const succeeded = await started;
    const electronWindow = window.electronApi?.window;
    if (succeeded) {
        // Subscribed once the tabs are restored, because the main process sends the links it holds
        // as soon as the window listens.
        electronWindow?.onOpenAppLink((target) => void openAppLink(target));
    }
    if (electronWindow) {
        await releaseFirstPaint(electronWindow);
    }
    if (succeeded) {
        reportFullRenderStartupMetric();
    }
}

/**
 * Lets the main window paint once the note tree has rendered too, with the entrance animations
 * finished, so that its first frame shows the settled interface. `index.html` holds that paint
 * until then. It is released on a failed startup as well, which shows its error.
 */
async function releaseFirstPaint(electronWindow: ElectronWindowApi) {
    await Promise.race([
        noteTreeFirstRender,
        new Promise((resolve) => setTimeout(resolve, NOTE_TREE_FIRST_RENDER_WAIT_MS))
    ]);
    for (const animation of document.getAnimations()) {
        if (Number.isFinite(animation.effect?.getComputedTiming().endTime)) {
            animation.finish();
        }
    }
    electronWindow.releaseFirstPaint();
}

/** Connects the Electron window: its shortcuts, theme, DevTools dock and context menu. */
async function initOnElectron() {
    const api = window.electronApi;
    if (!api) return;

    const win = api.window;
    // The action name comes from the keyboard-actions registry in the main
    // process; runtime contract is that it's always a valid CommandNames key.
    win.onGlobalShortcut(async (actionName) => appContext.triggerCommand(actionName as CommandNames));
    win.onOpenInSameTab(async (noteId) => appContext.tabManager.openInSameTab(noteId));
    initDevToolsDockDetection(win);

    // Clear navigation history on frontend refresh.
    api.navigation.clearNavigationHistory();

    const [ { syncNativeWindowWithTheme }, { default: electronContextMenu } ] = await Promise.all([
        import("./services/native_window.js"),
        import("./menus/electron_context_menu.js")
    ]);
    syncNativeWindowWithTheme();
    // With an "auto" theme the effective colors of background effects and the native title bar
    // follow the OS color scheme.
    onEffectiveThemeStyleChange(() => syncNativeWindowWithTheme());
    electronContextMenu.setupContextMenu();
    electronContextMenu.setupPlainTextPaste();
}

/** Opens what an app link asks for: a note, a search in a new tab, or a day note of the journal. */
async function openAppLink(target: AppLinkTarget) {
    if (target.kind === "search") {
        await appContext.triggerCommand("searchNotes", { searchString: target.query });
        return;
    }
    if (target.kind === "day") {
        await openDayNote(target.date);
        return;
    }

    await openNotePath(target.notePath, target.viewScope);
}

/**
 * Opens the day note of an app link (`trilium://calendar/days/…`). Today's note is created when
 * missing, as the _Today_ launcher does. The note of another date is opened only if it exists: a
 * link, which any page can fire, must not create notes, so a missing one is offered with a button.
 */
async function openDayNote(date: string) {
    const [ { default: dateNoteService }, { default: searchService } ] = await Promise.all([
        import("./services/date_notes.js"),
        import("./services/search.js")
    ]);

    if (date === "today") {
        const todayNote = await dateNoteService.getTodayNote();
        if (todayNote) {
            await appContext.tabManager.activateOrOpenNote(todayNote.noteId);
        }
        return;
    }

    const [ existingNote ] = await searchService.searchForNotes(`#dateNote="${date}"`);
    if (existingNote) {
        await appContext.tabManager.activateOrOpenNote(existingNote.noteId);
        return;
    }

    toast.showPersistent({
        id: "app-link-day-note",
        icon: "bx bx-calendar",
        message: t("app_links.day_note_missing", { date }),
        timeout: 10000,
        buttons: [ {
            text: t("app_links.create_day_note"),
            onClick: async ({ dismissToast }) => {
                dismissToast();
                const dayNote = await dateNoteService.getDayNote(date);
                if (dayNote) {
                    await appContext.tabManager.activateOrOpenNote(dayNote.noteId);
                }
            }
        } ]
    });
}

/**
 * Opens the note of an app link (`trilium://notes/…`): activates the tab that shows it, or opens
 * it in a new tab, then shows the place the link points to (blocks, a heading). The link comes
 * from outside the app, so the note might not exist.
 */
async function openNotePath(notePath: string, viewScope: AppLinkViewScope) {
    const noteId = notePath.split("/").at(-1);
    if (!noteId || !(await froca.getNote(noteId, true))) {
        showError(t("app_links.note_not_found"));
        return;
    }

    const hasPlace = Object.keys(viewScope).length > 0;
    await appContext.tabManager.activateOrOpenNote(notePath, hasPlace ? { ...viewScope } : undefined);
}

/**
 * Tells the Electron main process that the client finished its initial render
 * (layout widgets attached, froca loaded, tab restoration started) so it gets
 * logged against the other startup metrics. The double requestAnimationFrame
 * defers the report until the browser has painted a frame of the rendered
 * layout, rather than measuring DOM construction only. No-op outside Electron.
 */
function reportFullRenderStartupMetric() {
    requestAnimationFrame(() => {
        requestAnimationFrame(() => {
            window.electronApi?.window.reportStartupMetric("client-full-render");
        });
    });
}

/**
 * Chromium disables the native window material (Mica / vibrancy) while DevTools is docked into
 * the window, which would leave the transparent background effects floating over a solid void —
 * suspend them for the duration. DevTools in a separate window does not affect the material.
 */
function initDevToolsDockDetection(win: ElectronWindowApi) {
    setBackgroundEffectsSuspended(win.isDevToolsDocked());
    win.onDevToolsDockChanged(setBackgroundEffectsSuspended);
}
