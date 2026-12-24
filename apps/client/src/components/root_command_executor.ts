import { LINK_SEARCH_NOTE_ID } from "@triliumnext/commons/src/lib/app_links.js";

import { copyNoteLinkWithToast } from "../services/clipboard_ext.js";
import dateNoteService from "../services/date_notes.js";
import froca from "../services/froca.js";
import openService from "../services/open.js";
import options from "../services/options.js";
import protectedSessionService from "../services/protected_session.js";
import { collectShortcutHints } from "../services/shortcut_hints.js";
import treeService from "../services/tree.js";
import utils from "../services/utils.js";
import appContext, { type CommandListenerData } from "./app_context.js";
import Component from "./component.js";

export default class RootCommandExecutor extends Component {
    editReadOnlyNoteCommand() {
        const noteContext = appContext.tabManager.getActiveContext();
        if (noteContext?.viewScope && noteContext.note?.isContentWritable !== false) {
            noteContext.viewScope.readOnlyTemporarilyDisabled = true;
            appContext.triggerEvent("readOnlyTemporarilyDisabled", { noteContext });
        }
    }

    async showShortcutHintsCommand() {
        const sections = collectShortcutHints(await resolveFocusedComponent());
        appContext.triggerEvent("shortcutHintsRequested", { sections });
    }

    async showSQLConsoleCommand() {
        const sqlConsoleNote = await dateNoteService.createSqlConsole();
        if (!sqlConsoleNote) {
            return;
        }

        const noteContext = await appContext.tabManager.openTabWithNoteWithHoisting(sqlConsoleNote.noteId, { activate: true });

        appContext.triggerEvent("focusOnDetail", { ntxId: noteContext.ntxId });
    }

    async searchNotesCommand({ searchString, ancestorNoteId }: CommandListenerData<"searchNotes">) {
        const searchNote = await dateNoteService.createSearchNote({ searchString, ancestorNoteId });
        if (!searchNote) {
            return;
        }

        // force immediate search
        await froca.loadSearchNote(searchNote.noteId);

        const noteContext = await appContext.tabManager.openTabWithNoteWithHoisting(searchNote.noteId, {
            activate: true
        });
    }

    /**
     * Runs a search that comes from outside the app in the one search note of links: in the tab
     * that shows it, or in a new tab.
     */
    async openLinkSearchCommand({ searchString }: CommandListenerData<"openLinkSearch">) {
        // Before the request, so an unsaved query of the tab cannot overwrite the new one.
        await appContext.triggerEvent("beforeSearchStringReplace", {
            noteId: window.glob.personalNoteIds?.linkSearch ?? LINK_SEARCH_NOTE_ID
        });
        const searchNote = await dateNoteService.getLinkSearchNote(searchString);
        if (!searchNote) {
            return;
        }

        const { tabManager } = appContext;
        const shownIn = tabManager.getNoteContexts().find((noteContext) => noteContext.noteId === searchNote.noteId);
        if (shownIn) {
            await tabManager.activateNoteContext(shownIn.ntxId);
            const { default: searchService } = await import("../services/search.js");
            await searchService.runSearchNote(appContext, searchNote.noteId, shownIn.ntxId);
            return;
        }

        await froca.loadSearchNote(searchNote.noteId);
        await tabManager.openTabWithNoteWithHoisting(searchNote.noteId, { activate: true });
    }

    async searchInSubtreeCommand({ notePath }: CommandListenerData<"searchInSubtree">) {
        const noteId = treeService.getNoteIdFromUrl(notePath);

        this.searchNotesCommand({ ancestorNoteId: noteId });
    }

    copyNoteLinkCommand({ ntxId, notePath }: CommandListenerData<"copyNoteLink">) {
        const path = notePath ?? appContext.tabManager.getCommandContext(ntxId)?.notePath;
        if (path) {
            void copyNoteLinkWithToast(path);
        }
    }

    openNoteExternallyCommand({ ntxId }: CommandListenerData<"openNoteExternally">) {
        const note = appContext.tabManager.getCommandContext(ntxId)?.note;
        if (note) {
            openService.openNoteExternally(note.noteId, note.mime);
        }
    }

    openNoteCustomCommand({ ntxId }: CommandListenerData<"openNoteCustom">) {
        const note = appContext.tabManager.getCommandContext(ntxId)?.note;
        if (note) {
            openService.openNoteCustom(note.noteId);
        }
    }

    openNoteOnServerCommand({ ntxId }: CommandListenerData<"openNoteOnServer">) {
        const noteId = appContext.tabManager.getCommandContext(ntxId)?.noteId;
        if (noteId) {
            openService.openNoteOnServer(noteId);
        }
    }

    enterProtectedSessionCommand() {
        protectedSessionService.enterProtectedSession();
    }

    leaveProtectedSessionCommand() {
        protectedSessionService.leaveProtectedSession();
    }

    hideLeftPaneCommand() {
        appContext.triggerEvent("setLeftPaneVisibility", { leftPaneVisible: false });
    }

    showLeftPaneCommand() {
        appContext.triggerEvent("setLeftPaneVisibility", { leftPaneVisible: true });
    }

    toggleLeftPaneCommand() {
        appContext.triggerEvent("setLeftPaneVisibility", { leftPaneVisible: null });
    }

    async showBackendLogCommand() {
        await appContext.tabManager.openTabWithNoteWithHoisting("_backendLog", { activate: true });
    }

    async showSpaceUsageCommand() {
        await appContext.tabManager.openTabWithNoteWithHoisting("_spaceUsage", { activate: true });
    }

    async showReminderListCommand(
        { ancestorNoteId, period }: CommandListenerData<"showReminderList">
    ) {
        await appContext.tabManager.openTabWithNoteWithHoisting("_reminderList", {
            activate: true, viewScope: ancestorNoteId || period ? { ancestorNoteId, period } : null
        });
    }

    async showHelpCommand() {
        await this.showAndHoistSubtree("_help");
    }

    async showLaunchBarSubtreeCommand() {
        const rootNote = utils.getLaunchBarRootId();
        appContext.triggerCommand("openInTreePopup", { noteIdOrPath: rootNote, hoistedNoteId: rootNote });
    }

    async showShareSubtreeCommand() {
        await this.showAndHoistSubtree("_share");
    }

    async showHiddenSubtreeCommand() {
        await this.showAndHoistSubtree("_hidden");
    }

    async showSQLConsoleHistoryCommand() {
        await this.showAndHoistSubtree("_sqlConsole");
    }

    async showSearchHistoryCommand() {
        await this.showAndHoistSubtree(window.glob.personalNoteIds?.search ?? "_search");
    }

    async showAndHoistSubtree(subtreeNoteId: string) {
        await appContext.tabManager.openContextWithNote(subtreeNoteId, {
            activate: true,
            hoistedNoteId: subtreeNoteId
        });
    }

    async showNoteSourceCommand({ ntxId }: CommandListenerData<"showNoteSource">) {
        const notePath = appContext.tabManager.getCommandContext(ntxId)?.notePath;

        if (notePath) {
            await appContext.tabManager.openTabWithNoteWithHoisting(notePath, {
                activate: true,
                viewScope: {
                    viewMode: "source"
                }
            });
        }
    }

    showNoteOCRTextCommand({ ntxId }: CommandListenerData<"showNoteOCRText">) {
        const noteId = appContext.tabManager.getCommandContext(ntxId)?.noteId;
        if (noteId) {
            appContext.triggerCommand("showOcrTextDialog", {
                textUrl: `ocr/notes/${noteId}/text`,
                processUrl: `ocr/process-note/${noteId}`
            });
        }
    }

    async showAttachmentsCommand({ ntxId }: CommandListenerData<"showAttachments">) {
        const notePath = appContext.tabManager.getCommandContext(ntxId)?.notePath;

        if (notePath) {
            await appContext.tabManager.openTabWithNoteWithHoisting(notePath, {
                activate: true,
                viewScope: {
                    viewMode: "attachments"
                }
            });
        }
    }

    async showAttachmentDetailCommand() {
        const notePath = appContext.tabManager.getActiveContextNotePath();

        if (notePath) {
            await appContext.tabManager.openTabWithNoteWithHoisting(notePath, {
                activate: true,
                viewScope: {
                    viewMode: "attachments"
                }
            });
        }
    }

    toggleTrayCommand() {
        if (!utils.isElectron() || options.is("disableTray")) return;

        window.electronApi?.window.toggleAllWindows();
    }

    toggleZenModeCommand() {
        const $body = $("body");
        $body.toggleClass("zen");
        const isEnabled = $body.hasClass("zen");
        appContext.triggerEvent("zenModeChanged", { isEnabled });
    }

    /** Opens the link map of the active note in the quick edit popup, as the sidebar card's expand button does. */
    toggleRibbonTabNoteMapCommand() {
        const notePath = appContext.tabManager.getActiveContext()?.notePath;
        if (notePath) {
            void appContext.triggerCommand("openInPopup", { noteIdOrPath: notePath, viewScope: { viewMode: "note-map" } });
        }
    }

    firstTabCommand() {
        this.#goToTab(1);
    }
    secondTabCommand() {
        this.#goToTab(2);
    }
    thirdTabCommand() {
        this.#goToTab(3);
    }
    fourthTabCommand() {
        this.#goToTab(4);
    }
    fifthTabCommand() {
        this.#goToTab(5);
    }
    sixthTabCommand() {
        this.#goToTab(6);
    }
    seventhTabCommand() {
        this.#goToTab(7);
    }
    eigthTabCommand() {
        this.#goToTab(8);
    }
    ninthTabCommand() {
        this.#goToTab(9);
    }
    lastTabCommand() {
        this.#goToTab(Number.POSITIVE_INFINITY);
    }

    #goToTab(tabNumber: number) {
        const mainNoteContexts = appContext.tabManager.getMainNoteContexts();

        const index = tabNumber === Number.POSITIVE_INFINITY ? mainNoteContexts.length - 1 : tabNumber - 1;
        const tab = mainNoteContexts[index];

        if (tab) {
            appContext.tabManager.activateTabContext(tab.ntxId);
        }
    }

}

/**
 * The component to start collecting shortcut hints from: the one owning the focused element, or —
 * when nothing focusable is (e.g. the image/media viewers) — the active pane's type widget.
 */
async function resolveFocusedComponent(): Promise<Component | undefined> {
    const activeEl = document.activeElement;
    if (activeEl instanceof HTMLElement) {
        const component = appContext.getComponentByEl(activeEl) as Component | undefined;
        if (component) {
            return component;
        }
    }

    return appContext.tabManager.getActiveContext()?.getTypeWidget();
}
