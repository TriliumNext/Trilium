import clsx from "clsx";

import appContext, { type CommandListenerData, type EventData, type EventNames, type NoteSwitchedContext } from "../../components/app_context.js";
import Component from "../../components/component.js";
import NoteContext from "../../components/note_context.js";
import splitService from "../../services/resizer.js";
import { isMobile } from "../../services/utils.js";
import NoteSplitPane, { type NoteSplitPart } from "../note_wrapper.js";

/** What `NoteSplitPanes` renders for a pane. */
export interface NoteSplitView {
    pane: NoteSplitPane;
    className: string;
    isShown: boolean;
    /** Whether the window background shows through the pane. */
    isTranslucent: boolean;
}

/** How long, in ms, the panes of the next tab to render wait on mobile after a tab is shown or rendered. */
const NEIGHBOUR_RENDER_DELAY = 1000;

/**
 * Opens, closes and moves the panes of all tabs, and passes events on to them. `NoteSplitPanes`
 * renders them from `views`.
 */
export default class SplitNoteContainer extends Component {

    private createParts: () => NoteSplitPart[];
    /** The panes of all tabs, in the order of their elements. */
    private panes: NoteSplitPane[] = [];
    private neighbourRenderTimer?: ReturnType<typeof setTimeout>;
    /** What to render, replaced by a new array on each change. */
    views: readonly NoteSplitView[] = [];
    /** Called after each change of `views`. Must render them before it returns. */
    onViewsChanged?: () => void;

    /** @param createParts builds the parts of each new pane. */
    constructor(createParts: () => NoteSplitPart[]) {
        super();
        this.createParts = createParts;
    }

    async newNoteContextCreatedEvent({ noteContext }: EventData<"newNoteContextCreated">) {
        const pane = new NoteSplitPane(noteContext, this.createParts(), () => this.updateViews());
        this.panes = [ ...this.panes, pane ];
        this.updateViews();

        void pane.handleEvent("initialRenderComplete", {});

        if (appContext.tabManager.getActiveMainContext() === noteContext.getMainContext()) {
            await this.provideNoteContext(pane, noteContext);
        }

        this.child(pane);

        if (noteContext.mainNtxId && noteContext.ntxId && !isMobile()) {
            splitService.setupNoteSplitResizer([noteContext.mainNtxId,noteContext.ntxId]);
        }
    }

    async openNewNoteSplitEvent({ ntxId, notePath, hoistedNoteId, viewScope }: EventData<"openNewNoteSplit">) {
        const activeContext = appContext.tabManager.getActiveMainContext();
        const mainNtxId = activeContext?.ntxId;
        if (!mainNtxId) {
            console.warn("Missing main note context ID");
            return;
        }

        if (!ntxId) {
            logError("empty ntxId!");

            ntxId = mainNtxId;
        }

        hoistedNoteId = hoistedNoteId || appContext.tabManager.getActiveContext()?.hoistedNoteId;


        const subContexts = activeContext.getSubContexts();
        let noteContext: NoteContext | undefined;
        if (isMobile() && subContexts.length > 1) {
            noteContext = subContexts.find(s => s.ntxId !== ntxId);
        }
        if (!noteContext) {
            noteContext = await appContext.tabManager.openEmptyTab(null, hoistedNoteId, mainNtxId);
            // remove the original position of newly created note context
            const ntxIds = appContext.tabManager.children.map((c) => c.ntxId).filter((id) => id !== noteContext?.ntxId) as string[];

            // insert the note context after the originating note context
            if (!noteContext.ntxId) {
                logError("Failed to create new note context!");
                return;
            }
            ntxIds.splice(ntxIds.indexOf(ntxId) + 1, 0, noteContext.ntxId);

            this.triggerCommand("noteContextReorder", { ntxIdsInOrder: ntxIds });

            this.movePane(noteContext.ntxId, "after", ntxId);

            this.refresh();
        }


        await appContext.tabManager.activateNoteContext(noteContext.ntxId);

        if (notePath) {
            await noteContext.setNote(notePath, { viewScope });
        } else {
            await noteContext.setEmpty();
        }
    }

    async closeThisNoteSplitCommand({ ntxId }: CommandListenerData<"closeThisNoteSplit">) {
        if (!ntxId) return;
        const contexts = appContext.tabManager.noteContexts;
        const currentIndex = contexts.findIndex((c) => c.ntxId === ntxId);
        if (currentIndex === -1) return;

        // the pane showing a pinned note can't be closed (unpin the tab first). Bail before the
        // demote/reorder below, which would otherwise strip the main context of its pinned state.
        if (contexts[currentIndex].pinned) {
            return;
        }

        // A tab whose only pane is this one has no split to close -- closing it would take the whole
        // tab down. ClosePaneButton hides itself there; the keyboard action can still ask for it.
        if (contexts[currentIndex].getMainContext().getSubContexts().length <= 1) {
            return;
        }

        const isRemoveMainContext = contexts[currentIndex].isMainContext();
        if (isRemoveMainContext && currentIndex + 1 < contexts.length) {
            const ntxIds = contexts.map((c) => c.ntxId).filter((c) => !!c) as string[];
            this.triggerCommand("noteContextReorder", {
                ntxIdsInOrder: ntxIds,
                oldMainNtxId: ntxId,
                newMainNtxId: ntxIds[currentIndex + 1]
            });
        }

        await appContext.tabManager.removeNoteContext(ntxId);
    }

    async moveThisNoteSplitCommand({ ntxId, isMovingLeft }: CommandListenerData<"moveThisNoteSplit">) {
        if (!ntxId) {
            logError("empty ntxId!");
            return;
        }

        const contexts = appContext.tabManager.noteContexts;

        const currentIndex = contexts.findIndex((c) => c.ntxId === ntxId);
        if (currentIndex === -1) {
            logError(`invalid context! ntxId: ${ntxId}`);
            return;
        }

        const leftIndex = isMovingLeft ? currentIndex - 1 : currentIndex;

        // A tab lays its panes out as the main context followed by its sub-contexts, so the right
        // half of the swapped pair is a sub-context whenever the pair sits inside one tab. Anything
        // else is at a tab boundary, where a swap would move a pane into the neighbouring tab.
        // MovePaneButton hides itself in that state; the keyboard actions can still ask for it.
        if (leftIndex < 0 || leftIndex + 1 >= contexts.length || !contexts[leftIndex + 1].mainNtxId) {
            return;
        }

        if (contexts[leftIndex].isEmpty() && contexts[leftIndex + 1].isEmpty()) {
            // no op
            return;
        }

        const ntxIds = contexts.map((c) => c.ntxId).filter((c) => !!c) as string[];
        const newNtxIds = [...ntxIds.slice(0, leftIndex), ntxIds[leftIndex + 1], ntxIds[leftIndex], ...ntxIds.slice(leftIndex + 2)];
        const isChangingMainContext = !contexts[leftIndex].mainNtxId;

        this.triggerCommand("noteContextReorder", {
            ntxIdsInOrder: newNtxIds,
            oldMainNtxId: isChangingMainContext ? ntxIds[leftIndex] : null,
            newMainNtxId: isChangingMainContext ? ntxIds[leftIndex + 1] : null
        });

        this.movePane(ntxIds[leftIndex], "after", ntxIds[leftIndex + 1]);

        // the reorder changes which split is last; the activation below may be a no-op (the moved
        // context can already be active), so it can't be relied on to refresh.
        this.refresh();

        // activate context that now contains the original note
        await appContext.tabManager.activateNoteContext(isMovingLeft ? ntxIds[leftIndex + 1] : ntxIds[leftIndex]);

        splitService.moveNoteSplitResizer(ntxIds[leftIndex]);
    }

    /*
     * Entry points for the split keyboard actions. They dispatch from `appContext`, which finds no
     * matching command on its top-level components and distributes downwards as an event instead, so
     * they cannot reuse the command handlers above -- those only run when a pane button bubbles the
     * command up from the pane it belongs to.
     */
    async closeActiveNoteSplitEvent({ ntxId }: EventData<"closeActiveNoteSplit">) {
        await this.closeThisNoteSplitCommand({ ntxId });
    }

    async moveActiveNoteSplitLeftEvent({ ntxId }: EventData<"moveActiveNoteSplitLeft">) {
        await this.moveThisNoteSplitCommand({ ntxId, isMovingLeft: true });
    }

    async moveActiveNoteSplitRightEvent({ ntxId }: EventData<"moveActiveNoteSplitRight">) {
        await this.moveThisNoteSplitCommand({ ntxId, isMovingLeft: false });
    }

    activeContextChangedEvent() {
        this.refresh();
        this.renderNeighbourTabsLater();
    }

    noteSwitchedAndActivatedEvent() {
        this.refresh();
    }

    noteContextRemovedEvent({ ntxIds }: EventData<"noteContextRemoved">) {
        const removedPanes = this.panes.filter((pane) => pane.ntxId && ntxIds.includes(pane.ntxId));
        this.panes = this.panes.filter((pane) => !removedPanes.includes(pane));
        // Closing a pane that is not active activates none, so nothing else refreshes here.
        this.refresh();
        for (const pane of removedPanes) {
            this.removeChild(pane);
            recursiveCleanup(pane);
        }

        splitService.delNoteSplitResizer(ntxIds);
    }

    contextsReopenedEvent({ ntxId, mainNtxId, afterNtxId }: EventData<"contextsReopened">) {
        if (ntxId !== undefined && afterNtxId !== undefined) {
            this.movePane(ntxId, "after", afterNtxId);
        } else if (mainNtxId) {
            const contexts = appContext.tabManager.noteContexts;
            const nextIndex = contexts.findIndex(c => c.ntxId === mainNtxId);
            const beforeNtxId = (nextIndex !== -1 && nextIndex + 1 < contexts.length) ? contexts[nextIndex + 1].ntxId : null;

            this.movePane(mainNtxId, "before", beforeNtxId);
        }

        this.refresh();
    }

    /** Reads again which panes the active tab shows, and which of them is active. */
    refresh() {
        const activeNtxId = appContext.tabManager.getActiveMainContext()?.ntxId;
        for (const pane of this.panes) {
            const { ntxId, mainNtxId } = pane.ownContext;
            pane.isShown = !!activeNtxId && [ ntxId, mainNtxId ].includes(activeNtxId);
            pane.isActive = !!pane.noteContext?.isActive();
        }
        this.updateViews();
    }

    /** Builds `views` again, and has them rendered if any of them differs. */
    private updateViews() {
        const lastShown = this.panes.findLast((pane) => pane.isShown);
        const views = this.panes.map((pane): NoteSplitView => ({
            pane,
            className: clsx(
                "note-split component",
                pane.isShown ? "visible" : "hidden-ext",
                pane.isActive && "active",
                pane === lastShown && "last-visible",
                ...pane.noteClasses
            ),
            isShown: pane.isShown,
            isTranslucent: pane.noteClasses.has("bgfx")
        }));
        const isUnchanged = views.length === this.views.length
            && views.every(({ pane, className }, index) =>
                pane === this.views[index].pane && className === this.views[index].className);
        if (isUnchanged) return;

        this.views = views;
        this.onViewsChanged?.();
    }

    private findPane(ntxId: string | null | undefined) {
        return ntxId ? this.panes.find((pane) => pane.ntxId === ntxId) : undefined;
    }

    /**
     * Moves a pane next to another one, for the next `refresh()` to render. Does nothing if either
     * is not open.
     */
    private movePane(ntxId: string, side: "before" | "after", targetNtxId: string | null) {
        const pane = this.findPane(ntxId);
        const target = this.findPane(targetNtxId);
        if (!pane || !target || pane === target) return;

        const panes = this.panes.filter((other) => other !== pane);
        panes.splice(panes.indexOf(target) + (side === "after" ? 1 : 0), 0, pane);
        this.panes = panes;
    }

    /**
     * Delays the panes of a background tab until the tab is first shown, for tabs restored at
     * startup and for tabs the user opens in the background. Until then a pane gets no
     * `setNoteContext` and no `noteSwitched`, so its widgets have no note and load nothing. After
     * the first showing, every `noteSwitched` is passed on.
     */
    async handleEventInChildren<T extends EventNames>(name: T, data: EventData<T>) {
        if (["noteSwitched", "noteSwitchedAndActivated"].includes(name)) {
            // this event is propagated only to the widgets of a particular tab
            const noteSwitchedContext = data as NoteSwitchedContext;
            if (!noteSwitchedContext?.noteContext.ntxId) {
                return Promise.resolve();
            }
            const pane = this.findPane(noteSwitchedContext.noteContext.ntxId);

            if (!pane) {
                return Promise.resolve();
            }

            if (pane.hasBeenAlreadyShown || name === "noteSwitchedAndActivated" || appContext.tabManager.getActiveMainContext() === noteSwitchedContext.noteContext.getMainContext()) {
                pane.hasBeenAlreadyShown = true;
                await this.provideNoteContext(pane, noteSwitchedContext.noteContext);

                // Promise.all (not a bare array) so that awaiting triggerEvent("noteSwitched")
                // genuinely waits for the tab's widgets to process the switch.
                return Promise.all([ pane.handleEvent("noteSwitched", noteSwitchedContext), this.refreshNotShown(noteSwitchedContext) ]);
            }
            return Promise.resolve();

        }

        if (name === "activeContextChanged") {
            return this.refreshNotShown(data as EventData<"activeContextChanged">);
        }
        return super.handleEventInChildren(name, data);

    }

    refreshNotShown(data: NoteSwitchedContext | EventData<"activeContextChanged">) {
        const promises: (Promise<unknown> | null | undefined)[] = [];

        for (const subContext of data.noteContext.getMainContext().getSubContexts()) {
            const pane = this.findPane(subContext.ntxId);
            if (pane && !pane.hasBeenAlreadyShown) {
                pane.hasBeenAlreadyShown = true;

                promises.push(this.provideNoteContext(pane, subContext)
                    .then(() => pane.handleEvent("activeContextChanged", { noteContext: subContext })));
            }
        }

        this.refresh();

        return Promise.all(promises);
    }

    /**
     * On mobile, renders the panes of the tabs before and after the active one while they stay hidden,
     * one tab per delay, so that a swipe to either slides in a rendered note.
     */
    private renderNeighbourTabsLater() {
        if (!isMobile()) return;

        clearTimeout(this.neighbourRenderTimer);
        const renderNext = async () => {
            const timer = this.neighbourRenderTimer;
            const neighbourTabs = await getNeighbourTabs();
            if (this.neighbourRenderTimer !== timer) return;

            const tab = neighbourTabs.find((neighbour) => neighbour.getSubContexts()
                .some((subContext) => subContext.ntxId && !this.findPane(subContext.ntxId)?.hasBeenAlreadyShown));
            if (!tab) return;

            void this.refreshNotShown({ noteContext: tab }).then(() => {
                if (this.neighbourRenderTimer === timer) {
                    this.neighbourRenderTimer = setTimeout(() => void renderNext(), NEIGHBOUR_RENDER_DELAY);
                }
            });
        };
        this.neighbourRenderTimer = setTimeout(() => void renderNext(), NEIGHBOUR_RENDER_DELAY);
    }

    /** Sends `setNoteContext` to the pane, unless the pane has already received it. */
    private async provideNoteContext(pane: NoteSplitPane, noteContext: NoteContext) {
        if (pane.hasNoteContext) {
            return;
        }

        pane.hasNoteContext = true;
        await pane.handleEvent("setNoteContext", { noteContext });
    }
}

function recursiveCleanup(widget: Component) {
    for (const child of widget.children) {
        recursiveCleanup(child);
    }
    if ("cleanup" in widget && typeof widget.cleanup === "function") {
        widget.cleanup();
    }
}

/** The tabs before and after the active one, which a swipe on mobile leads to. */
async function getNeighbourTabs() {
    const { getTabToward } = await import("../mobile_widgets/tab_swipe.js");
    return [ getTabToward("next"), getTabToward("previous") ].filter((tab) => !!tab);
}
