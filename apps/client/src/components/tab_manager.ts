import { Mutex } from "@triliumnext/commons/src/lib/utils.js";

import Component from "./component.js";
import SpacedUpdate from "../services/spaced_update.js";
import server from "../services/server.js";
import options from "../services/options.js";
import froca from "../services/froca.js";
import treeService from "../services/tree.js";
import utils from "../services/utils.js";
import { calculateHash, getNoteIdFromUrl, parseNavigationStateFromUrl } from "../services/navigation_state.js";
import NoteContext from "./note_context.js";
import appContext from "./app_context.js";
import { partitionPinnedFirst } from "../services/tab_pinning.js";
import type { EventData, NoteCommandData, WindowPosition } from "./app_context.js";
import type FNote from "../entities/fnote.js";
import type { ViewScope } from "../services/link.js";

/** Where a newly created tab is inserted in the row: appended to the end, or right after the active tab. */
type TabPlacement = "end" | "afterCurrent";

interface TabState {
    contexts: NoteContext[];
    position: number;
}

export interface NoteContextState {
    ntxId: string;
    mainNtxId: string | null;
    notePath: string | null;
    hoistedNoteId: string;
    active: boolean;
    viewScope: Record<string, any>;
    pinned?: boolean;
    lastActiveNtxId?: string | null;
}

/** A `switchToHistoryEntry()` call, and the note context that shows its entry. */
export interface HistoryEntry {
    noteContext: NoteContext;
}

export default class TabManager extends Component {
    public children: NoteContext[];
    public mutex: Mutex;
    public activeNtxId: string | null;
    public recentlyClosedTabs: TabState[];
    public tabsUpdate: SpacedUpdate;
    /** Whether `loadTabs()` has finished and triggered `tabsRestored`. */
    public tabsRestored = false;
    /** The current `switchToHistoryEntry()` call, until another note context is activated. */
    private historyEntry: HistoryEntry | null = null;

    constructor() {
        super();

        this.children = [];
        this.mutex = new Mutex();
        this.activeNtxId = null;
        this.recentlyClosedTabs = [];

        this.tabsUpdate = new SpacedUpdate(async () => {
            if (!appContext.isMainWindow) {
                return;
            }
            if (options.is("databaseReadonly")) {
                return;
            }

            const openNoteContexts = this.noteContexts
                .map((nc) => nc.getPojoState())
                .filter((t) => !!t);

            await server.put("options", {
                openNoteContexts: JSON.stringify(openNoteContexts)
            });
        });

        appContext.addBeforeUnloadListener(this);
    }

    get noteContexts(): NoteContext[] {
        return this.children;
    }

    /** Note contexts outside the tab row, such as the quick edit popup's, which commands can still name by `ntxId`. */
    private detachedContexts = new Map<string, NoteContext>();

    registerDetachedContext(noteContext: NoteContext) {
        if (noteContext.ntxId) {
            this.detachedContexts.set(noteContext.ntxId, noteContext);
        }
    }

    /** Removes `noteContext`, unless another context has since been registered under its `ntxId`. */
    unregisterDetachedContext(noteContext: NoteContext) {
        if (noteContext.ntxId && this.detachedContexts.get(noteContext.ntxId) === noteContext) {
            this.detachedContexts.delete(noteContext.ntxId);
        }
    }

    get mainNoteContexts(): NoteContext[] {
        return this.noteContexts.filter((nc) => !nc.mainNtxId);
    }

    async loadTabs() {
        try {
            const noteContextsToOpen = (appContext.isMainWindow && options.getJson("openNoteContexts")) || [];

            // preload all notes at once
            await froca.getNotes([...noteContextsToOpen.flatMap((tab: NoteContextState) =>
                [getNoteIdFromUrl(tab.notePath), tab.hoistedNoteId])], true);

            const filteredNoteContexts = noteContextsToOpen.filter((openTab: NoteContextState) => {
                const noteId = getNoteIdFromUrl(openTab.notePath);
                if (!noteId || !(noteId in froca.notes)) {
                    // note doesn't exist so don't try to open tab for it
                    return false;
                }

                if (!(openTab.hoistedNoteId in froca.notes)) {
                    openTab.hoistedNoteId = "root";
                }

                return true;
            });

            // resolve before opened tabs can change this
            const parsedFromUrl = parseNavigationStateFromUrl(window.location.href);

            if (filteredNoteContexts.length === 0) {
                parsedFromUrl.ntxId = parsedFromUrl.ntxId || NoteContext.generateNtxId(); // generate already here, so that we later know which one to activate

                filteredNoteContexts.push(
                    ...buildNoteContextStatesFromUrl(parsedFromUrl, parsedFromUrl.ntxId)
                );
            } else if (!filteredNoteContexts.find((tab: NoteContextState) => tab.active)) {
                filteredNoteContexts[0].active = true;
            }

            await this.tabsUpdate.allowUpdateWithoutChange(async () => {
                for (const tab of filteredNoteContexts) {
                    const noteContext = await this.openContextWithNote(tab.notePath, {
                        activate: tab.active,
                        ntxId: tab.ntxId,
                        mainNtxId: tab.mainNtxId,
                        hoistedNoteId: tab.hoistedNoteId,
                        viewScope: tab.viewScope,
                        pinned: tab.pinned
                    });

                    // restore which split was last focused in this tab (validated lazily on read)
                    if (tab.lastActiveNtxId) {
                        noteContext.lastActiveNtxId = tab.lastActiveNtxId;
                    }
                }
            });

            // if there's a notePath in the URL, make sure it's open and active
            // (useful, for e.g., opening clipped notes from clipper or opening link in an extra window)
            // Splits are skipped: the panes were just built from this very URL, with the
            // intended one focused, so switching would only pull focus back to the first pane.
            if (parsedFromUrl.notePath && !parsedFromUrl.splits?.length) {
                await appContext.tabManager.switchToNoteContext(
                    parsedFromUrl.ntxId,
                    parsedFromUrl.notePath,
                    parsedFromUrl.viewScope,
                    parsedFromUrl.hoistedNoteId
                );
            } else if (parsedFromUrl.searchString) {
                await appContext.triggerCommand("searchNotes", {
                    searchString: parsedFromUrl.searchString
                });
            }
        } catch (e: unknown) {
            if (e instanceof Error) {
                logError(`Loading note contexts '${options.get("openNoteContexts")}' failed: ${e.message} ${e.stack}`);
            } else {
                logError(`Loading note contexts '${options.get("openNoteContexts")}' failed: ${String(e)}`);
            }

            // try to recover
            await this.openEmptyTab();
        }

        this.tabsRestored = true;
        await this.triggerEvent("tabsRestored", {});
    }

    noteSwitchedEvent({ noteContext }: EventData<"noteSwitched">) {
        if (noteContext.isActive()) {
            this.setCurrentNavigationStateToHash();
        }

        this.tabsUpdate.scheduleUpdate();
    }

    setCurrentNavigationStateToHash() {
        const calculatedHash = this.calculateHash();
        const activeNoteContext = this.getActiveContext();

        // Activating another note context is a new navigation, even while the history entry loads.
        if (this.historyEntry?.noteContext !== activeNoteContext) {
            this.historyEntry = null;
        }

        // update if it's the first history entry or there has been a change
        if (window.history.length === 0 || calculatedHash !== window.location?.hash) {
            // using pushState instead of directly modifying document.location because it does not trigger hashchange
            if (this.historyEntry) {
                window.history.replaceState(null, "", calculatedHash);
            } else {
                window.history.pushState(null, "", calculatedHash);
            }
        }

        this.updateDocumentTitle(activeNoteContext);

        this.triggerEvent("activeNoteChanged", {ntxId:activeNoteContext?.ntxId}); // trigger this even in on popstate event
    }

    calculateHash(): string {
        const activeNoteContext = this.getActiveContext();
        if (!activeNoteContext) {
            return "";
        }

        return calculateHash({
            notePath: activeNoteContext.notePath,
            ntxId: activeNoteContext.ntxId,
            hoistedNoteId: activeNoteContext.hoistedNoteId,
            viewScope: activeNoteContext.viewScope
        });
    }

    getNoteContexts(): NoteContext[] {
        return this.noteContexts;
    }

    getMainNoteContexts(): NoteContext[] {
        return this.noteContexts.filter((nc) => nc.isMainContext());
    }

    getNoteContextById(ntxId: string | null): NoteContext {
        const noteContext = this.noteContexts.find((nc) => nc.ntxId === ntxId)
            ?? (ntxId ? this.detachedContexts.get(ntxId) : undefined);

        if (!noteContext) {
            throw new Error(`Cannot find noteContext id='${ntxId}'`);
        }

        return noteContext;
    }

    getActiveContext(): NoteContext | null {
        return this.activeNtxId ? this.getNoteContextById(this.activeNtxId) : null;
    }

    getActiveMainContext(): NoteContext | null {
        return this.activeNtxId ? this.getNoteContextById(this.activeNtxId).getMainContext() : null;
    }

    /** Returns the note context with the given `ntxId`, or the active one when `ntxId` is empty. Returns `null` for an unknown `ntxId`. */
    getCommandContext(ntxId: string | null | undefined): NoteContext | null {
        if (!ntxId) {
            return this.getActiveContext();
        }

        return this.noteContexts.find((nc) => nc.ntxId === ntxId) ?? this.detachedContexts.get(ntxId) ?? null;
    }

    getActiveContextNotePath(): string | null {
        const activeContext = this.getActiveContext();
        return activeContext?.notePath ?? null;
    }

    getActiveContextNote(): FNote | null {
        const activeContext = this.getActiveContext();
        return activeContext ? activeContext.note : null;
    }

    getActiveContextNoteId(): string | null {
        const activeNote = this.getActiveContextNote();
        return activeNote ? activeNote.noteId : null;
    }

    getActiveContextNoteType(): string | null {
        const activeNote = this.getActiveContextNote();
        return activeNote ? activeNote.type : null;
    }

    getActiveContextNoteMime(): string | null {
        const activeNote = this.getActiveContextNote();
        return activeNote ? activeNote.mime : null;
    }

    async switchToNoteContext(
        ntxId: string | null,
        notePath: string,
        viewScope: Record<string, any> = {},
        hoistedNoteId: string | null = null
    ) {
        const noteContext = this.noteContexts.find((nc) => nc.ntxId === ntxId) ||
            await this.openEmptyTab();

        await this.activateNoteContext(noteContext.ntxId);

        if (hoistedNoteId) {
            await noteContext.setHoistedNoteId(hoistedNoteId);
        }

        if (notePath) {
            await noteContext.setNote(notePath, { viewScope });
        }
    }

    /**
     * Shows the history entry the browser went to. While its note context is active, the hash
     * updates replace the entry instead of pushing one, so the entries after it stay reachable.
     */
    async switchToHistoryEntry(
        ntxId: string | null,
        notePath: string,
        viewScope: Record<string, any> = {}
    ) {
        const noteContext = this.noteContexts.find((nc) => nc.ntxId === ntxId) ||
            await this.openEmptyTab();
        const historyEntry: HistoryEntry = { noteContext };
        this.historyEntry = historyEntry;

        try {
            await this.activateNoteContext(noteContext.ntxId);
            await noteContext.setNote(notePath, { viewScope, historyEntry });
        } finally {
            if (this.historyEntry === historyEntry) {
                this.historyEntry = null;
            }
        }
    }

    async openAndActivateEmptyTab() {
        const noteContext = await this.openEmptyTab();
        await this.activateNoteContext(noteContext.ntxId);
        noteContext.setEmpty();
    }

    async openEmptyTab(
        ntxId: string | null = null,
        hoistedNoteId: string = "root",
        mainNtxId: string | null = null,
        pinned: boolean = false,
        placement: TabPlacement = "end"
    ): Promise<NoteContext> {
        const noteContext = new NoteContext(ntxId, hoistedNoteId, mainNtxId);
        // set before setEmpty/newNoteContextCreated so the tab renders in its pinned state from the start
        noteContext.pinned = pinned;
        noteContext.setEmpty();

        const existingNoteContext = this.children.find((nc) => nc.ntxId === noteContext.ntxId);

        if (existingNoteContext) {
            await existingNoteContext.setHoistedNoteId(hoistedNoteId);
            return existingNoteContext;
        }

        noteContext.setParent(this);
        this.children.splice(this.getNewTabInsertionIndex(placement), 0, noteContext);

        await this.triggerEvent("newNoteContextCreated", { noteContext });

        return noteContext;
    }

    /**
     * Index in `children` where a newly created (unpinned) tab is inserted.
     * `"end"` appends; `"afterCurrent"` inserts right after the active tab and all of its splits,
     * clamped so an unpinned tab never lands inside the pinned group (which `reorderPinnedFirst`
     * keeps grouped at the front of the row).
     */
    private getNewTabInsertionIndex(placement: TabPlacement): number {
        if (placement === "end") {
            return this.children.length;
        }

        // Resolve the active main context without getActiveMainContext(): it throws on a stale
        // activeNtxId, which would bypass the activeIndex === -1 fallback below.
        const activeContext = this.activeNtxId
            ? this.noteContexts.find((nc) => nc.ntxId === this.activeNtxId)
            : undefined;
        const activeMainNtxId = activeContext?.getMainContext().ntxId;
        const activeIndex = activeMainNtxId
            ? this.children.findIndex((nc) => nc.ntxId === activeMainNtxId)
            : -1;

        if (activeIndex === -1) {
            return this.children.length;
        }

        // Skip past the active tab's main context and all of its splits.
        let index = activeIndex + 1;
        while (index < this.children.length && this.children[index].mainNtxId === activeMainNtxId) {
            index++;
        }

        // Pinned tabs stay grouped first, so never insert the new (unpinned) tab inside them.
        const firstUnpinnedIndex = this.children.findIndex((nc) => !this.isPartOfPinnedTab(nc));
        const minIndex = firstUnpinnedIndex === -1 ? this.children.length : firstUnpinnedIndex;

        return Math.max(index, minIndex);
    }

    private isPartOfPinnedTab(noteContext: NoteContext): boolean {
        return !!noteContext.getMainContext().pinned;
    }

    async openInNewTab(
        targetNoteId: string,
        hoistedNoteId: string | null = null,
        activate: boolean = false,
        placement: TabPlacement = "end"
    ) {
        const noteContext = await this.openEmptyTab(
            null,
            hoistedNoteId || this.getActiveContext()?.hoistedNoteId,
            null,
            false,
            placement
        );

        await noteContext.setNote(targetNoteId);

        if (activate && noteContext.notePath) {
            this.activateNoteContext(noteContext.ntxId, false);
            await this.triggerEvent("noteSwitchedAndActivated", {
                noteContext,
                notePath: noteContext.notePath
            });
        }
    }

    async openInSameTab(targetNoteId: string, hoistedNoteId: string | null = null) {
        const activeContext = this.getActiveContext();
        if (!activeContext) return;

        await activeContext.setHoistedNoteId(hoistedNoteId || activeContext.hoistedNoteId);
        await activeContext.setNote(targetNoteId);
    }

    async openTabWithNoteWithHoisting(
        notePath: string,
        opts: {
            activate?: boolean | null;
            ntxId?: string | null;
            mainNtxId?: string | null;
            hoistedNoteId?: string | null;
            viewScope?: Record<string, any> | null;
            placement?: TabPlacement | null;
        } = {}
    ): Promise<NoteContext> {
        const noteContext = this.getActiveContext();
        let hoistedNoteId = "root";

        if (noteContext) {
            const resolvedNotePath = await treeService.resolveNotePath(notePath, noteContext.hoistedNoteId);

            if (resolvedNotePath?.includes(noteContext.hoistedNoteId) || resolvedNotePath?.includes("_hidden")) {
                hoistedNoteId = noteContext.hoistedNoteId;
            }
        }

        opts.hoistedNoteId = hoistedNoteId;

        return this.openContextWithNote(notePath, opts);
    }

    async openContextWithNote(
        notePath: string | null,
        opts: {
            activate?: boolean | null;
            ntxId?: string | null;
            mainNtxId?: string | null;
            hoistedNoteId?: string | null;
            viewScope?: Record<string, any> | null;
            pinned?: boolean | null;
            /** Where the new tab is placed in the row. Defaults to `"end"`; link/middle-click opens pass `"afterCurrent"`. */
            placement?: TabPlacement | null;
            /** The `switchToHistoryEntry()` call that opens this tab. */
            historyEntry?: HistoryEntry | null;
        } = {}
    ): Promise<NoteContext> {
        const activate = !!opts.activate;
        const ntxId = opts.ntxId || null;
        const mainNtxId = opts.mainNtxId || null;
        const hoistedNoteId = opts.hoistedNoteId || "root";
        const viewScope = opts.viewScope || { viewMode: "default" };

        const noteContext = await this.openEmptyTab(
            ntxId,
            hoistedNoteId,
            mainNtxId,
            !!opts.pinned,
            opts.placement ?? "end"
        );
        if (notePath) {
            await noteContext.setNote(notePath, {
                // if activate is false, then send normal noteSwitched event
                triggerSwitchEvent: !activate,
                // A tab opened in the background, as when the tabs are restored, leaves the mobile
                // layout on the tab the user is in and is not a visit to its note.
                keepScreen: !activate,
                skipRecentNotes: !activate,
                viewScope: viewScope
            });
        }

        if (activate && noteContext.notePath) {
            // The new tab shows the history entry in place of the pinned tab.
            if (opts.historyEntry) {
                opts.historyEntry.noteContext = noteContext;
            }

            this.activateNoteContext(noteContext.ntxId, false);

            await this.triggerEvent("noteSwitchedAndActivated", {
                noteContext,
                notePath: noteContext.notePath // resolved note path
            });
        }

        return noteContext;
    }

    async activateOrOpenNote(noteId: string) {
        for (const noteContext of this.getNoteContexts()) {
            if (noteContext.note && noteContext.note.noteId === noteId) {
                this.activateNoteContext(noteContext.ntxId);
                return;
            }
        }

        // if no tab with this note has been found we'll create new tab
        await this.openContextWithNote(noteId, { activate: true });
    }

    /**
     * Whether a click on a note in `noteContext` opens a tab of its own, as the user can ask for.
     * Never on mobile, which shows one tab at a time, nor in a popup, which is none of the tabs.
     */
    opensClickedNotesInNewTab(noteContext: NoteContext | null | undefined) {
        return !!noteContext && options.is("openClickedNotesInNewTab") && !utils.isMobile()
            && this.noteContexts.includes(noteContext);
    }

    /**
     * Shows the note at `notePath` in a tab of its own: the one that already shows it, the current
     * one if that is empty, or else a new one next to the current one.
     */
    async openNoteInOwnTab(notePath: string, viewScope?: ViewScope) {
        const { noteId } = treeService.getNoteIdAndParentIdFromUrl(notePath);
        const activeContext = this.getActiveContext();
        const existing = [ activeContext, ...this.noteContexts ]
            .find((noteContext) => noteContext && noteContext.noteId === noteId);
        if (existing) {
            if (existing !== activeContext) {
                await this.activateNoteContext(existing.ntxId);
            }
            if (viewScope || existing.viewScope?.viewMode !== "default") {
                await existing.setNote(notePath, { viewScope });
            }
        } else if (activeContext?.isEmpty()) {
            await activeContext.setNote(notePath, { viewScope });
        } else {
            await this.openTabWithNoteWithHoisting(notePath, {
                activate: true, viewScope, placement: "afterCurrent"
            });
        }
    }

    async activateNoteContext(ntxId: string | null, triggerEvent: boolean = true) {
        if (!ntxId) {
            logError("activateNoteContext: ntxId is null");
            return;
        }

        if (ntxId === this.activeNtxId) {
            return;
        }

        this.activeNtxId = ntxId;

        // remember which split is focused within its tab, so re-activating the tab restores it
        const activatedContext = this.noteContexts.find((nc) => nc.ntxId === ntxId);
        if (activatedContext) {
            activatedContext.getMainContext().lastActiveNtxId = ntxId;
        }

        if (triggerEvent) {
            const noteContext = this.getNoteContextById(ntxId);
            // Switching to a context visits its note, which a tab opened in the background has not.
            if (noteContext.notePath) {
                noteContext.saveToRecentNotes(noteContext.notePath);
            }

            await this.triggerEvent("activeContextChanged", { noteContext });
        }

        this.tabsUpdate.scheduleUpdate();

        this.setCurrentNavigationStateToHash();
    }

    /** Activates a tab, restoring focus to the split that was last focused within it (or its main split). */
    async activateTabContext(mainNtxId: string | null) {
        if (!mainNtxId) {
            return;
        }

        const mainContext = this.noteContexts.find((nc) => nc.ntxId === mainNtxId);
        if (!mainContext) {
            // tab vanished (e.g. closed mid-switch); avoid activateNoteContext throwing on a stale id
            return;
        }

        const remembered = mainContext.lastActiveNtxId;
        const targetNtxId = remembered && this.noteContexts.some((nc) => nc.ntxId === remembered)
            ? remembered
            : mainNtxId;

        await this.activateNoteContext(targetNtxId);
    }

    async removeNoteContext(ntxId: string | null): Promise<boolean> {
        // removing note context is an async process which can take some time, if users presses CTRL-W quickly, two
        // close events could interleave which would then lead to attempting to activate already removed context.
        return await this.mutex.runExclusive(async (): Promise<boolean> => {
            let noteContextToRemove;

            try {
                noteContextToRemove = this.getNoteContextById(ntxId);
            } catch {
                // note context not found
                return false;
            }

            if (noteContextToRemove.pinned) {
                // a pinned context can't be closed — the tab must be unpinned first. This single guard
                // makes Ctrl-W, middle-click, the bulk "close others/right/all" commands and the
                // pinned note's split pane all refuse to close it.
                return false;
            }

            if (noteContextToRemove.isMainContext()) {
                const mainNoteContexts = this.getNoteContexts().filter((nc) => nc.isMainContext());

                if (mainNoteContexts.length === 1) {
                    if (noteContextToRemove.isEmpty()) {
                        // this is already the empty note context, no point in closing it and replacing with another
                        // empty tab
                        return false;
                    }

                    await this.openEmptyTab();
                }
            }

            // close dangling tooltips
            $("body > div.tooltip").remove();

            const noteContextsToRemove = noteContextToRemove.getSubContexts();
            const ntxIdsToRemove = noteContextsToRemove.map((nc) => nc.ntxId);

            await this.triggerEvent("beforeNoteContextRemove", { ntxIds: ntxIdsToRemove.filter((id) => id !== null) });

            if (!noteContextToRemove.isMainContext()) {
                const siblings = noteContextToRemove.getMainContext().getSubContexts();
                const idx = siblings.findIndex((nc) => nc.ntxId === noteContextToRemove.ntxId);
                const contextToActivateIdx = idx === siblings.length - 1 ? idx - 1 : idx + 1;
                const contextToActivate = siblings[contextToActivateIdx];

                await this.activateNoteContext(contextToActivate.ntxId);
            } else if (this.mainNoteContexts.length <= 1) {
                await this.openAndActivateEmptyTab();
            } else if (ntxIdsToRemove.includes(this.activeNtxId)) {
                const idx = this.mainNoteContexts.findIndex((nc) => nc.ntxId === noteContextToRemove.ntxId);

                if (idx === this.mainNoteContexts.length - 1) {
                    await this.activatePreviousTabCommand();
                } else {
                    await this.activateNextTabCommand();
                }
            }

            this.removeNoteContexts(noteContextsToRemove);
            return true;
        });
    }

    removeNoteContexts(noteContextsToRemove: NoteContext[]) {
        const ntxIdsToRemove = noteContextsToRemove.map((nc) => nc.ntxId);

        const position = this.noteContexts.findIndex((nc) => ntxIdsToRemove.includes(nc.ntxId));

        this.children = this.children.filter((nc) => !ntxIdsToRemove.includes(nc.ntxId));

        this.addToRecentlyClosedTabs(noteContextsToRemove, position);

        this.triggerEvent("noteContextRemoved", { ntxIds: ntxIdsToRemove.filter((id) => id !== null) });

        this.tabsUpdate.scheduleUpdate();
    }

    addToRecentlyClosedTabs(noteContexts: NoteContext[], position: number) {
        if (noteContexts.length === 1 && noteContexts[0].isEmpty()) {
            return;
        }

        this.recentlyClosedTabs.push({ contexts: noteContexts, position: position });
    }

    tabReorderEvent({ ntxIdsInOrder }: { ntxIdsInOrder: string[] }) {
        const order: Record<string, number> = {};

        let i = 0;

        for (const ntxId of ntxIdsInOrder) {
            for (const noteContext of this.getNoteContextById(ntxId).getSubContexts()) {
                if (noteContext.ntxId) {
                    order[noteContext.ntxId] = i++;
                }
            }
        }

        this.children.sort((a, b) => {
            if (!a.ntxId || !b.ntxId) return 0;
            return (order[a.ntxId] ?? 0) < (order[b.ntxId] ?? 0) ? -1 : 1;
        });

        this.tabsUpdate.scheduleUpdate();
    }

    noteContextReorderEvent({
        ntxIdsInOrder,
        oldMainNtxId,
        newMainNtxId
    }: {
        ntxIdsInOrder: string[];
        oldMainNtxId?: string;
        newMainNtxId?: string;
    }) {
        const order = Object.fromEntries(ntxIdsInOrder.map((v, i) => [v, i]));

        this.children.sort((a, b) => {
            if (!a.ntxId || !b.ntxId) return 0;
            return (order[a.ntxId] ?? 0) < (order[b.ntxId] ?? 0) ? -1 : 1;
        });

        if (oldMainNtxId && newMainNtxId) {
            this.children.forEach((c) => {
                if (c.ntxId === newMainNtxId) {
                    // new main context has null mainNtxId
                    c.mainNtxId = null;
                } else if (c.ntxId === oldMainNtxId || c.mainNtxId === oldMainNtxId) {
                    // old main context or subcontexts all have the new mainNtxId
                    c.mainNtxId = newMainNtxId;
                }
            });
        }

        this.tabsUpdate.scheduleUpdate();
    }

    async activateNextTabCommand() {
        const activeMainNtxId = this.getActiveMainContext()?.ntxId;
        if (!activeMainNtxId) return;

        const oldIdx = this.mainNoteContexts.findIndex((nc) => nc.ntxId === activeMainNtxId);
        const newActiveNtxId = this.mainNoteContexts[oldIdx === this.mainNoteContexts.length - 1 ? 0 : oldIdx + 1].ntxId;

        await this.activateTabContext(newActiveNtxId);
    }

    async activatePreviousTabCommand() {
        const activeMainNtxId = this.getActiveMainContext()?.ntxId;
        if (!activeMainNtxId) return;

        const oldIdx = this.mainNoteContexts.findIndex((nc) => nc.ntxId === activeMainNtxId);
        const newActiveNtxId = this.mainNoteContexts[oldIdx === 0 ? this.mainNoteContexts.length - 1 : oldIdx - 1].ntxId;

        await this.activateTabContext(newActiveNtxId);
    }

    async moveActiveTabLeftCommand() {
        await this.moveActiveTab(-1);
    }

    async moveActiveTabRightCommand() {
        await this.moveActiveTab(1);
    }

    /**
     * Swaps the active tab, splits included, with its neighbour. It stops at either end of the row
     * and at the edge of the pinned group, since `reorderPinnedFirst()` keeps pinned tabs in front.
     */
    private async moveActiveTab(offset: number) {
        const activeContext = this.noteContexts.find((nc) => nc.ntxId === this.activeNtxId);
        const activeMainNtxId = activeContext?.mainNtxId ?? activeContext?.ntxId;
        const mainContexts = this.mainNoteContexts;
        const index = mainContexts.findIndex((nc) => nc.ntxId === activeMainNtxId);
        const neighbour = mainContexts[index + offset];
        if (index === -1 || !neighbour || neighbour.pinned !== mainContexts[index].pinned) return;

        [ mainContexts[index], mainContexts[index + offset] ] = [ neighbour, mainContexts[index] ];
        this.children = mainContexts.flatMap((main) => main.getSubContexts());

        await this.triggerEvent("tabsReordered", {});
        this.tabsUpdate.scheduleUpdate();
    }

    async focusNoteSplitLeftCommand() {
        await this.focusAdjacentNoteSplit(-1);
    }

    async focusNoteSplitRightCommand() {
        await this.focusAdjacentNoteSplit(1);
    }

    /**
     * Moves the focus one pane along inside the active tab. The panes of a tab are a row, so this
     * stops at either end rather than wrapping around to the far side, and it never crosses into a
     * neighbouring tab.
     */
    private async focusAdjacentNoteSplit(offset: number) {
        const activeContext = this.noteContexts.find((nc) => nc.ntxId === this.activeNtxId);
        if (!activeContext) return;

        const panes = activeContext.getMainContext().getSubContexts();
        const currentIndex = panes.indexOf(activeContext);
        const targetNtxId = panes[currentIndex + offset]?.ntxId;
        if (!targetNtxId) return;

        // Activating the pane is what the tree and hoisting follow; the caret is a separate event,
        // which the type widgets pick up for the pane it names.
        await this.activateNoteContext(targetNtxId);
        await this.triggerEvent("focusOnDetail", { ntxId: targetNtxId });
    }

    async closeActiveTabCommand() {
        await this.removeNoteContext(this.activeNtxId);
    }

    async pinTabCommand({ ntxId }: { ntxId: string }) {
        await this.setTabPinned(ntxId, true);
    }

    async unpinTabCommand({ ntxId }: { ntxId: string }) {
        await this.setTabPinned(ntxId, false);
    }

    async setTabPinned(ntxId: string | null, pinned: boolean) {
        let mainContext: NoteContext;
        try {
            mainContext = this.getNoteContextById(ntxId).getMainContext();
        } catch {
            return;
        }

        // can't pin an empty tab (nothing to lock onto); unpinning is always allowed
        if (pinned && mainContext.isEmpty()) {
            return;
        }

        if (mainContext.pinned === pinned) {
            return;
        }

        mainContext.pinned = pinned;
        this.reorderPinnedFirst();

        await this.triggerEvent("tabPinStateChanged", { ntxId: mainContext.ntxId, pinned });
        this.tabsUpdate.scheduleUpdate();
    }

    /** Keeps pinned tabs (with their splits) grouped at the front of the context list. */
    reorderPinnedFirst() {
        const orderedMain = partitionPinnedFirst(this.mainNoteContexts, (nc) => nc.pinned);
        this.children = orderedMain.flatMap((main) => main.getSubContexts());
    }

    beforeUnloadEvent(): boolean {
        this.tabsUpdate.updateNowIfNecessary();
        return true; // don't block closing the tab, this metadata is not that important
    }

    openNewTabCommand() {
        this.openAndActivateEmptyTab();
    }

    async closeAllTabsCommand() {
        for (const ntxIdToRemove of this.mainNoteContexts.map((nc) => nc.ntxId)) {
            await this.removeNoteContext(ntxIdToRemove);
        }
    }

    async closeOtherTabsCommand({ ntxId }: { ntxId: string }) {
        for (const ntxIdToRemove of this.mainNoteContexts.map((nc) => nc.ntxId)) {
            if (ntxIdToRemove !== ntxId) {
                await this.removeNoteContext(ntxIdToRemove);
            }
        }
    }

    async closeRightTabsCommand({ ntxId }: { ntxId: string }) {
        const ntxIds = this.mainNoteContexts.map((nc) => nc.ntxId);
        const index = ntxIds.indexOf(ntxId);

        if (index !== -1) {
            const idsToRemove = ntxIds.slice(index + 1);
            for (const ntxIdToRemove of idsToRemove) {
                await this.removeNoteContext(ntxIdToRemove);
            }
        }
    }

    async closeTabCommand({ ntxId }: { ntxId: string }) {
        await this.removeNoteContext(ntxId);
    }

    async moveTabToNewWindowCommand({ ntxId, windowPosition }: { ntxId: string; windowPosition?: WindowPosition }) {
        // capture before removing: closing the tab takes its split panes down with it
        const target = this.captureTabAsWindowTarget(ntxId);

        if (target && await this.removeNoteContext(ntxId)) {
            this.triggerCommand("openInWindow", { ...target, windowPosition });
        }
    }

    async copyTabToNewWindowCommand({ ntxId }: { ntxId: string }) {
        const target = this.captureTabAsWindowTarget(ntxId);

        if (target) {
            this.triggerCommand("openInWindow", target);
        }
    }

    /** Every pane of one tab — its main context and the splits beside it — in row order. */
    getTabPanes(mainNtxId: string | null) {
        return this.noteContexts.filter((nc) =>
            nc.ntxId === mainNtxId || nc.mainNtxId === mainNtxId);
    }

    /**
     * Describes a whole tab — every split pane in order, and which of them is focused — as a target
     * for `openInWindow`.
     *
     * Returns `null` when the tab is already gone. The tear-off drag fires from `dragMove`,
     * which can deliver several events before the first removal completes, so a second call for
     * the same tab is expected rather than exceptional.
     */
    captureTabAsWindowTarget(ntxId: string): NoteCommandData | null {
        const mainContext = this.noteContexts.find((nc) => nc.ntxId === ntxId);

        if (!mainContext) {
            return null;
        }

        const panes = this.getTabPanes(ntxId);
        const splits = panes.filter((nc) => nc.ntxId !== mainContext.ntxId);

        return {
            notePath: mainContext.notePath,
            hoistedNoteId: mainContext.hoistedNoteId,
            viewScope: mainContext.viewScope,
            splits: splits.map((nc) => ({
                notePath: nc.notePath,
                hoistedNoteId: nc.hoistedNoteId,
                viewScope: nc.viewScope
            })),
            activeSplit: Math.max(panes.indexOf(getFocusedPane(mainContext, panes)), 0)
        };
    }

    async reopenLastTabCommand() {
        const closeLastEmptyTab: NoteContext | undefined = await this.mutex.runExclusive(async () => {
            let closeLastEmptyTab
            if (this.recentlyClosedTabs.length === 0) {
                return closeLastEmptyTab;
            }

            if (this.noteContexts.length === 1 && this.noteContexts[0].isEmpty()) {
                // new empty tab is created after closing the last tab, this reverses the empty tab creation
                closeLastEmptyTab = this.noteContexts[0];
            }

            const lastClosedTab = this.recentlyClosedTabs.pop();
            if (!lastClosedTab) return closeLastEmptyTab;

            const noteContexts = lastClosedTab.contexts;

            for (const noteContext of noteContexts) {
                this.child(noteContext);

                await this.triggerEvent("newNoteContextCreated", { noteContext });
            }

            //  restore last position of contexts stored in tab manager
            const ntxsInOrder = [
                ...this.noteContexts.slice(0, lastClosedTab.position),
                ...this.noteContexts.slice(-noteContexts.length),
                ...this.noteContexts.slice(lastClosedTab.position, -noteContexts.length)
            ];

            // Update mainNtxId if the restored pane is the main pane in the split pane
            const { oldMainNtxId, newMainNtxId } = (() => {
                if (noteContexts.length !== 1) {
                    return { oldMainNtxId: undefined, newMainNtxId: undefined };
                }

                const mainNtxId = noteContexts[0]?.mainNtxId;
                const index = this.noteContexts.findIndex(c => c.ntxId === mainNtxId);

                // No need to update if the restored position is after mainNtxId
                if (index === -1 || lastClosedTab.position > index) {
                    return { oldMainNtxId: undefined, newMainNtxId: undefined };
                }

                return {
                    oldMainNtxId: this.noteContexts[index].ntxId ?? undefined,
                    newMainNtxId: noteContexts[0]?.ntxId ?? undefined
                };
            })();

            this.triggerCommand("noteContextReorder", {
                ntxIdsInOrder: ntxsInOrder.map((nc) => nc.ntxId).filter((id) => id !== null),
                oldMainNtxId,
                newMainNtxId
            });

            let mainNtx = noteContexts.find((nc) => nc.isMainContext());
            if (mainNtx) {
                // reopened a tab, need to reorder new tab widget in tab row
                await this.triggerEvent("contextsReopened", {
                    mainNtxId: mainNtx.ntxId,
                    tabPosition: ntxsInOrder.filter((nc) => nc.isMainContext()).findIndex((nc) => nc.ntxId === mainNtx.ntxId)
                });
            } else {
                // reopened a single split, need to reorder the pane widget in split note container
                await this.triggerEvent("contextsReopened", {
                    mainNtxId: ntxsInOrder[lastClosedTab.position].ntxId,
                    // this is safe since lastClosedTab.position can never be 0 in this case
                    tabPosition: lastClosedTab.position - 1
                });
            }

            const noteContextToActivate = noteContexts.length === 1 ? noteContexts[0] : noteContexts.find((nc) => nc.isMainContext());
            if (!noteContextToActivate) return closeLastEmptyTab;

            await this.activateNoteContext(noteContextToActivate.ntxId);

            await this.triggerEvent("noteSwitched", {
                noteContext: noteContextToActivate,
                notePath: noteContextToActivate.notePath
            });
            return closeLastEmptyTab;
        });

        if (closeLastEmptyTab) {
            await this.removeNoteContext(closeLastEmptyTab.ntxId);
        }
    }

    hoistedNoteChangedEvent() {
        this.tabsUpdate.scheduleUpdate();
    }

    async updateDocumentTitle(activeNoteContext: NoteContext | null) {
        if (!activeNoteContext) return;

        const titleFragments = [
            // it helps to navigate in history if note title is included in the title
            await activeNoteContext.getNavigationTitle(),
            "Trilium Notes"
        ].filter(Boolean);

        document.title = titleFragments.join(" - ");
    }

    async entitiesReloadedEvent({ loadResults }: EventData<"entitiesReloaded">) {
        // Auto-unpin tabs whose note was deleted, otherwise they'd get stuck (pinned tabs can't be
        // closed). Collected synchronously up-front, before the per-context handlers clear noteId.
        const deletedPinnedNtxIds = this.mainNoteContexts
            .filter((nc) => nc.pinned && nc.noteId && loadResults.isNoteReloaded(nc.noteId)
                && loadResults.getEntityRow("notes", nc.noteId)?.isDeleted)
            .map((nc) => nc.ntxId);

        for (const ntxId of deletedPinnedNtxIds) {
            await this.setTabPinned(ntxId, false);
        }

        const activeContext = this.getActiveContext();

        if (activeContext && loadResults.isNoteReloaded(activeContext.noteId)) {
            await this.updateDocumentTitle(activeContext);
        }
    }

    async frocaReloadedEvent() {
        // A rebuild drops the notes the backend no longer has. Collected before the per-context
        // handlers clear noteId, as in entitiesReloadedEvent().
        const removedPinnedNtxIds = this.mainNoteContexts
            .filter((nc) => nc.pinned && nc.noteId && !(nc.noteId in froca.notes))
            .map((nc) => nc.ntxId);

        for (const ntxId of removedPinnedNtxIds) {
            await this.setTabPinned(ntxId, false);
        }

        const activeContext = this.getActiveContext();
        if (activeContext) {
            await this.updateDocumentTitle(activeContext);
        }
    }
}

/**
 * The pane holding the focus within a tab: the one remembered as last active if it is still open,
 * otherwise the main pane — the same choice activating the tab would make.
 */
function getFocusedPane(mainContext: NoteContext, panes: NoteContext[]) {
    return panes.find((nc) => nc.ntxId === mainContext.lastActiveNtxId) ?? mainContext;
}

/**
 * Turns the navigation state parsed out of the address into the contexts to open at boot: the main
 * pane, plus the split panes that a tab moved into a window of its own brought along with it.
 */
export function buildNoteContextStatesFromUrl(
    parsed: NoteCommandData,
    mainNtxId: string
): NoteContextState[] {
    const panes = [
        {
            notePath: parsed.notePath,
            hoistedNoteId: parsed.hoistedNoteId,
            viewScope: parsed.viewScope
        },
        ...(parsed.splits ?? [])
    ];
    // a bare boot with nothing in the address lands on root, but a pane torn off empty stays empty
    const notePaths = panes.map((pane) => pane.notePath || (panes.length === 1 ? "root" : null));
    const activeIdx = pickActivePane(notePaths, parsed.activeSplit ?? 0);

    const states: NoteContextState[] = panes.map((pane, idx) => ({
        notePath: notePaths[idx],
        ntxId: idx === 0 ? mainNtxId : NoteContext.generateNtxId(),
        mainNtxId: idx === 0 ? null : mainNtxId,
        active: idx === activeIdx,
        hoistedNoteId: pane.hoistedNoteId || "root",
        viewScope: pane.viewScope || {}
    }));

    // so that leaving the tab and coming back returns to the pane that was focused
    states[0].lastActiveNtxId = states[activeIdx].ntxId;

    return states;
}

/**
 * Which pane opens focused. The index comes off the address bar, so it is clamped into range; and
 * because a pane holding no note never takes the focus anyway (`openContextWithNote` activates only
 * once a note is set), an empty one hands over to the first pane that has one.
 */
function pickActivePane(notePaths: (string | null)[], requested: number) {
    const clamped = Math.min(Math.max(requested, 0), notePaths.length - 1);

    if (notePaths[clamped]) {
        return clamped;
    }

    return Math.max(notePaths.findIndex((notePath) => !!notePath), 0);
}
