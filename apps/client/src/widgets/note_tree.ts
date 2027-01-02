import "./note_tree.css";

import { isReminderGrantLabel } from "@triliumnext/commons/src/lib/builtin_attributes.js";
import {
    GEO_LOCATION_ATTRIBUTE, MAP_POSITION_ATTRIBUTE
} from "@triliumnext/commons/src/lib/notes.js";
import { hasReminderFlag } from "@triliumnext/commons/src/lib/reminders/classes.js";
import { h } from "preact";

import appContext, { type CommandListenerData, type EventData } from "../components/app_context.js";
import type NoteContext from "../components/note_context.js";
import type { SetNoteOpts } from "../components/note_context.js";
import type FBranch from "../entities/fbranch.js";
import type FNote from "../entities/fnote.js";
import type { TreeCommandNames } from "../menus/tree_context_menu.js";
import branchService from "../services/branches.js";
import froca from "../services/froca.js";
import hoistedNoteService from "../services/hoisted_note.js";
import { t } from "../services/i18n.js";
import keyboardActionsService from "../services/keyboard_actions.js";
import linkService from "../services/link.js";
import type LoadResults from "../services/load_results.js";
import type { AttributeRow, BranchRow } from "../services/load_results.js";
import noteCreateService from "../services/note_create.js";
import options from "../services/options.js";
import { whenPluginsListed } from "../plugins/plugins.js";
import server from "../services/server.js";
import shortcutService from "../services/shortcuts.js";
import toastService from "../services/toast.js";
import treeService from "../services/tree.js";
import utils from "../services/utils.js";
import ws from "../services/ws.js";
import NoteContextAwareWidget from "./note_context_aware_widget.js";
import type { NoteTreeNode, NoteTreeView } from "./note_tree_view.js";
import { disposeReactWidget, renderReactWidgetAtElement } from "./react/react_utils.jsx";
import type { DropPlace } from "./react/tree/tree_drag.jsx";

const TPL = /*html*/`
<div class="tree-wrapper">
    <div class="tree scroll-edge-fade"></div>

    <div class="tree-actions">
        <button class="tree-floating-button bx bx-layer-minus collapse-tree-button"
                title="${t("note_tree.collapse-title")}"
                data-trigger-command="collapseTree"></button>

        <button class="tree-floating-button bx bx-crosshair scroll-to-active-note-button"
                title="${t("note_tree.scroll-active-title")}"
                data-trigger-command="scrollToActiveNote"></button>

        <button class="tree-floating-button bx bxs-tree tree-settings-button"
                title="${t("note_tree.tree-settings-title")}"></button>
    </div>
</div>
`;

const MAX_SEARCH_RESULTS_IN_TREE = 100;

// TODO: Fix once we remove Node.js API from public
type Timeout = NodeJS.Timeout | string | number | undefined;

// TODO: Deduplicate with server special_notes
type LauncherType = "launcher" | "note" | "script" | "customWidget" | "spacer";

// TODO: Deduplicate with the server
interface CreateLauncherResponse {
    success: boolean;
    message: string;
    note: {
        noteId: string;
    };
}

interface ExpandedSubtreeResponse {
    branchIds: string[];
}

interface RefreshContext {
    noteIdsToUpdate: Set<string>;
    noteIdsToReload: Set<string>;
}

/** Entity changes below the given threshold will be processed without batching to avoid performance degradation. */
const BATCH_UPDATE_THRESHOLD = 10;

/** How often a read-only database, whose reminder service does not run, reads the icons again. */
const READ_ONLY_REMINDER_REFRESH_MS = 60_000;

/**
 * The note tree: the notes that it shows, and what its clicks, keys, drags and commands do. The
 * subclasses draw it, each with its own component, which takes new nodes as `NodeInit`.
 */
export default abstract class NoteTreeWidget<NodeInit extends object = object>
    extends NoteContextAwareWidget {

    /** The element that scrolls. */
    protected $tree!: JQuery<HTMLElement>;
    protected $treeActions!: JQuery<HTMLElement>;
    private settingsContainer = document.createElement("div");
    private isSettingsShown = false;
    private treeName: "main";
    private autoCollapseTimeoutId?: Timeout;
    private lastFilteredHoistedNotePath?: string | null;
    /** Whether the filter has to run again although the hoisted note is the same. */
    private isFilterDue = false;
    /** The last call of {@link filterBranch}. */
    private filtering?: Promise<void>;
    private filterCount = 0;
    private spotlightedNotePath?: string | null;
    private spotlightedNode: NoteTreeNode | null = null;
    /** The last press of the refresh button of each saved search. */
    private readonly searchRefreshes = new WeakMap<NoteTreeNode, JQuery.MouseDownEvent>();
    private reminderRefreshTimer?: Timeout;
    private isBuilt = false;
    /** Set while a focus asked for before the tree was built waits for it. */
    private focusesOnBuild = false;
    private settleFirstRender!: () => void;
    /** Settles once `initTree()` has rendered the first nodes. */
    readonly firstRender = new Promise<void>((resolve) => {
        this.settleFirstRender = resolve;
    });

    constructor() {
        super();

        this.treeName = "main"; // legacy value
    }

    protected abstract readonly tree: NoteTreeView;

    /** Draws the tree with the loaded notes in `$tree`. */
    protected abstract buildTree(): void;
    /** The node whose row is the target of an event. */
    protected abstract getNodeAt(event: { target: EventTarget | null }): NoteTreeNode | null;
    /** The element that receives the keys. */
    protected abstract getKeyTarget(): JQuery<HTMLElement>;
    /** Moves the focus of the page to the tree. */
    protected abstract focusTree(): void;
    /** Describes the node of a branch. With `forceLazy`, its children load once it is expanded. */
    abstract prepareNode(branch: FBranch, forceLazy?: boolean): NodeInit | null;
    /** Reads again the reminders of some notes, or of all of them with `null`. */
    protected abstract refreshReminderIcons(noteIds: string[] | null): void;
    /** Marks the node whose menu is open, or none with `null`. */
    abstract markMenuTarget(node: NoteTreeNode | null): void;

    /** For a component whose nodes keep the title, the icon and the classes of their note. */
    protected describeNode(node: NoteTreeNode, note: FNote, branch: FBranch) {}
    /** For a component that does not leave `_hidden` out by itself while the root is hoisted. */
    protected toggleHiddenNode(isShown: boolean) {}

    doRender() {
        this.$widget = $(TPL);
        this.$tree = this.$widget.find(".tree");
        this.$treeActions = this.$widget.find(".tree-actions");

        this.$tree.on("mousedown", (e: JQuery.MouseDownEvent) => {
            const target = e.target as HTMLElement;
            if (e.button !== 0) return;

            if (target.classList.contains("unhoist-button")) {
                hoistedNoteService.unhoist();
            } else if (target.classList.contains("refresh-search-button")) {
                this.refreshSearch(e);
            } else if (target.classList.contains("add-note-button")) {
                const node = this.getNodeAt(e);
                if (!node) return;
                const parentNotePath = treeService.getNotePath(node);
                noteCreateService.createNote(parentNotePath, {
                    isProtected: node.data.isProtected,
                    // Activate in this tree's own context — in popup dialogs (e.g. the task states
                    // tree popup) it is not the tab manager's active context.
                    noteContext: this.noteContext
                });
            } else if (target.classList.contains("enter-workspace-button")) {
                const noteId = this.getNodeAt(e)?.data.noteId;
                if (noteId) this.triggerCommand("hoistNote", { noteId });
            }
        });

        // The tree itself has no action for a middle click.
        this.$tree.on("mousedown", ".fancytree-title", (e) => {
            if (e.which === 2) {
                const node = this.getNodeAt(e);
                const notePath = node && treeService.getNotePath(node);

                if (notePath) {
                    e.stopPropagation();
                    e.preventDefault();

                    appContext.tabManager.openTabWithNoteWithHoisting(notePath, {
                        activate: !!e.shiftKey,
                        placement: "afterCurrent"
                    });
                }
            }
        });
        this.$tree.on("mouseup", ".fancytree-title", (e) => {
            // Prevent middle click from pasting in the editor.
            if (e.which === 2) {
                e.stopPropagation();
                e.preventDefault();
            }
        });

        this.$widget.find(".tree-settings-button").on("click", () => {
            this.toggleSettings(!this.isSettingsShown);
        });

        // note tree starts initializing already during render which is atypical
        Promise.all([options.initializedPromise, froca.initializedPromise, whenPluginsListed()]).then(() => {
            this.applyDensity();
            this.initTree();
            this.settleFirstRender();
            if (options.is("databaseReadonly")) {
                this.reminderRefreshTimer = setInterval(() => this.refreshReminderIcons(null),
                    READ_ONLY_REMINDER_REFRESH_MS);
            }
        });

        // The tree renders when its pane first opens, after the startup has done this for the layout.
        keyboardActionsService.updateDisplayedShortcuts(this.$treeActions);
    }

    get hideArchivedNotes() {
        return options.is(`hideArchivedNotes_${this.treeName}`);
    }

    async toggleArchivedNotes() {
        await options.toggle(`hideArchivedNotes_${this.treeName}`);
        await this.reloadTreeFromCache();
    }

    get autoCollapseNoteTree() {
        return options.is("autoCollapseNoteTree");
    }

    get treeScrollFollowNavigation() {
        return options.is("treeScrollFollowNavigation");
    }

    /** Makes the rows compact while the `treeDensity` option is `dense`. */
    private applyDensity() {
        this.$widget.toggleClass("dense", options.get("treeDensity") === "dense");
    }

    private toggleSettings(isShown: boolean) {
        if (isShown === this.isSettingsShown) {
            return;
        }

        this.isSettingsShown = isShown;
        if (!isShown) {
            disposeReactWidget(this.settingsContainer);
            return;
        }

        void import("./note_tree_settings.jsx").then(({ default: TreeSettings }) => {
            if (!this.isSettingsShown) return;
            renderReactWidgetAtElement(this, h(TreeSettings, {
                anchor: this.$treeActions[0],
                onHideArchivedNotesChange: () => this.reloadTreeFromCache(),
                onClose: () => this.toggleSettings(false)
            }), this.settingsContainer);
        });
    }

    cleanup() {
        this.toggleSettings(false);
        clearInterval(this.reminderRefreshTimer);
    }

    /** Builds the tree from the loaded notes, and binds its menus and its shortcuts. */
    initTree() {
        this.buildTree();
        this.isBuilt = true;

        const isMobile = utils.isMobile();

        if (isMobile) {
            let showTimeout: Timeout;

            this.$tree.on("touchstart", ".fancytree-node", (e) => {
                showTimeout = setTimeout(() => {
                    this.showContextMenu(e);
                }, 300);
            });

            this.$tree.on("touchmove", ".fancytree-node", (e) => {
                clearTimeout(showTimeout);
            });

            this.$tree.on("touchend", ".fancytree-node", (e) => {
                clearTimeout(showTimeout);
            });
        } else {
            this.$tree.on("contextmenu", ".fancytree-node", (e) => {
                const node = this.getNodeAt(e);
                if (!utils.isCtrlKey(e)) {
                    this.showContextMenu(e);
                } else if (node) {
                    const notePath = treeService.getNotePath(node);
                    appContext.triggerCommand("openInPopup", { noteIdOrPath: notePath });
                }
                return false; // blocks default browser right click menu
            });

            this.getHotKeys().then((hotKeys) => {
                for (const key in hotKeys) {
                    const handler = hotKeys[key];

                    shortcutService.bindElShortcut(this.getKeyTarget(), key, () => {
                        const node = this.getShortcutNode();
                        return node && handler(node, {} as JQuery.KeyDownEvent);
                        // return false from the handler will stop default handling.
                    });
                }
            });
        }

        if (this.focusesOnBuild) {
            this.focusesOnBuild = false;
            void this.focusTreeEvent();
        }
    }

    /**
     * Handles a click on a row. Returns whether the component does what it does by default, such as
     * to activate the node, or to expand or collapse it.
     */
    protected handleClick(
        node: NoteTreeNode, targetType: string | undefined, event: MouseEvent | JQueryEventObject
    ): boolean {
        this.activityDetected();

        const ctrlKey = utils.isCtrlKey(event);

        if (node.isSelected() && targetType === "icon") {
            this.triggerCommand("openBulkActionsDialog", {
                selectedOrActiveNoteIds: this.getSelectedOrActiveNoteIds(node)
            });

            return false;
        } else if (targetType === "title" || targetType === "icon") {
            if (event.shiftKey && !ctrlKey) {
                const activeNode = this.getActiveNode();

                if (!activeNode || activeNode.getParent() !== node.getParent()) {
                    return true;
                }

                this.clearSelectedNodes();

                function selectInBetween(first: NoteTreeNode, second: NoteTreeNode) {
                    let next: NoteTreeNode | null = first;
                    for (let i = 0; next && next !== second && i < 10000; i++) {
                        next.setSelected(true);
                        next = next.getNextSibling();
                    }

                    second.setSelected();
                }

                if (activeNode.getIndex() < node.getIndex()) {
                    selectInBetween(activeNode, node);
                } else {
                    selectInBetween(node, activeNode);
                }

                node.setFocus(true);
            } else if (ctrlKey) {
                const notePath = treeService.getNotePath(node);
                appContext.tabManager.openTabWithNoteWithHoisting(notePath, {
                    activate: !!event.shiftKey,
                    placement: "afterCurrent"
                });
            } else if (event.altKey) {
                node.setSelected(!node.isSelected());
                node.setFocus(true);
            } else if (node.isActive()) {
                // this is important for single column mobile view, otherwise it's not possible to see again previously displayed note
                this.tree.reactivate();
            } else {
                node.setActive();
            }

            return false;
        }

        return true;
    }

    /** Whether a node can become active. */
    protected canActivate(node: NoteTreeNode) {
        // `_hidden` stays in the tree, so that we can switch to it without reloading the whole
        // tree, but it only shows while it is hoisted. So we need to prevent activating it, e.g. by
        // keyboard.

        if (hoistedNoteService.getHoistedNoteId() === "_hidden") {
            // if we're hoisted in hidden subtree, we want to avoid crossing to "visible" tree,
            // which could happen via UP key from hidden root

            if (node.data.noteId === "root") return false;
        } else {
            // we're not hoisted to hidden subtree, the only way to cross is via DOWN key to the hidden root
            if (node.data.noteId === "_hidden") return false;
        }

        // Synchronously disable the tree's `activeVisible` before it checks it on activation,
        // preventing the automatic makeVisible/scrollIntoView call on direct tree interaction.
        // Restored after the current task via setTimeout so only this activation is affected.
        if (!this.treeScrollFollowNavigation) {
            const { options } = this.tree;
            const prevActiveVisible = options.activeVisible;
            options.activeVisible = false;
            setTimeout(() => {
                options.activeVisible = prevActiveVisible;
            }, 0);
        }

        return true;
    }

    /** Opens the note of a node that became active. */
    protected async openNote(node: NoteTreeNode) {
        this.clearSelectedNodes();

        const notePath = treeService.getNotePath(node);

        const { noteContext, opts } = this.getNavigationTarget();
        if (noteContext?.viewScope?.viewMode === "contextual-help") {
            opts.viewScope = noteContext.viewScope;
        }
        await noteContext?.setNote(notePath, opts);
    }

    /**
     * Fills in the notes that are dragged from a node. Returns their nodes, or none if the note of
     * this one cannot move.
     */
    protected startDrag(node: NoteTreeNode, dataTransfer: DataTransfer): NoteTreeNode[] {
        if (node.data.noteId === "root" || utils.isLaunchBarConfig(node.data.noteId) || node.data.noteId.startsWith("_options")) {
            return [];
        }

        const nodes = this.getSelectedOrActiveNodes(node);
        const notes = nodes.map((node) => ({
            noteId: node.data.noteId,
            branchId: node.data.branchId,
            title: node.title
        }));

        if (notes.length === 1) {
            linkService.createLink(notes[0].noteId, { referenceLink: true, autoConvertToImage: true }).then(($link) => dataTransfer.setData("text/html", $link[0].outerHTML));
        } else {
            Promise.all(notes.map((note) => linkService.createLink(note.noteId, { referenceLink: true, autoConvertToImage: true }))).then((links) => {
                const $list = $("<ul>").append(...links.map(($link) => $("<li>").append($link)));

                dataTransfer.setData("text/html", $list[0].outerHTML);
            });
        }

        dataTransfer.setData("text", JSON.stringify(notes));
        return nodes;
    }

    /** Where a drop can go at a node: nowhere with `false`, everywhere with `true`. */
    protected getDropPlaces(node: NoteTreeNode, dataTransfer: DataTransfer): boolean | DropPlace[] {
        // Content dragged out of a text note lists no notes, and its editor deletes
        // the content once a drop accepts it as a move.
        if (dataTransfer.types.includes("application/ckeditor5-dragging-uid")) {
            return false;
        } else if (node.data.noteType === "search") {
            return false;
        } else if (node.data.noteId === "_lbRoot") {
            return false;
        } else if (node.data.noteId.startsWith("_options") || node.data.noteId.startsWith("_help")) {
            return false;
        } else if (node.data.noteId === hoistedNoteService.getHoistedNoteId()) {
            // The hoisted note is the tree root, so it has no visible siblings to drop before/after.
            // Only allow dropping into it to avoid the easy-to-hit "dropping not allowed" strips.
            return ["over"];
        } else if (node.data.noteType === "launcher") {
            return ["before", "after"];
        } else if (["_lbAvailableLaunchers", "_lbVisibleLaunchers"].includes(node.data.noteId)) {
            return ["over"];
        }
        return true;
    }

    /** Moves the dropped notes, or imports the dropped files. */
    protected async dropOn(node: NoteTreeNode, place: DropPlace, dataTransfer: DataTransfer) {
        if (
            (place === "over" && node.data.noteType === "search") ||
            (["after", "before"].includes(place) && (node.data.noteId === hoistedNoteService.getHoistedNoteId() || node.getParent()?.data.noteType === "search"))
        ) {
            toastService.showError(t("note_tree.dropping-not-allowed"));

            return;
        }

        if (dataTransfer && dataTransfer.files && dataTransfer.files.length > 0) {
            const files = [...dataTransfer.files]; // chrome has issue that dataTransfer.files empties after async operation

            const importService = await import("../services/import.js");

            importService.uploadFiles("notes", node.data.noteId, files, {
                // Nothing was chosen here the way the import dialog makes a user choose, so
                // let the importer recognize an archive it knows (an Obsidian vault).
                format: "auto",
                safeImport: true,
                shrinkImages: true,
                textImportedAsText: true,
                codeImportedAsCode: true,
                explodeArchives: true,
                replaceUnderscoresWithSpaces: true
            });
        } else {
            const jsonStr = dataTransfer.getData("text");
            let notes: BranchRow[];

            try {
                notes = JSON.parse(jsonStr);
            } catch (e) {
                logError(`Cannot parse JSON '${jsonStr}' into notes for drop`);
                return;
            }

            // Help pages are virtual notes, which the server never moves.
            if (notes.some((note) => note.noteId?.startsWith("_help"))) {
                toastService.showError(t("note_tree.dropping-not-allowed"));
                return;
            }

            const selectedBranchIds = notes
                .map((note) => note.branchId)
                .filter((branchId) => branchId) as string[];

            // The marker for "after" an expanded note sits above its first child, so the
            // drop goes there rather than to the note's next sibling.
            const firstChild = place === "after" ? firstChildBelow(node) : undefined;

            if (firstChild) {
                branchService.moveBeforeBranch(selectedBranchIds, firstChild.data.branchId);
            } else if (place === "before") {
                branchService.moveBeforeBranch(selectedBranchIds, node.data.branchId);
            } else if (place === "after") {
                branchService.moveAfterBranch(selectedBranchIds, node.data.branchId);
            } else if (place === "over") {
                branchService.moveToParentNote(selectedBranchIds, node.data.branchId, this.componentId, treeService.getNotePath(node));
            } else {
                throw new Error(`Unknown hitMode '${place}'`);
            }
        }
    }

    /** The children of a node that is expanded for the first time, or loaded again. */
    protected loadChildren(node: NoteTreeNode): NodeInit[] | Promise<NodeInit[]> {
        const { noteId, noteType } = node.data;

        if (noteType === "search") {
            const parent = node.getParent();
            const notePath = parent ? treeService.getNotePath(parent) : "";

            // this is a search cycle (search note is a descendant of its own search result)
            if (notePath.includes(noteId)) {
                return [];
            }

            return froca
                .loadSearchNote(noteId)
                .then(() => {
                    const note = froca.getNoteFromCache(noteId);
                    if (!note) return [];

                    let childNoteIds = note.getChildNoteIds();

                    if (note.type === "search" && childNoteIds.length > MAX_SEARCH_RESULTS_IN_TREE) {
                        childNoteIds = childNoteIds.slice(0, MAX_SEARCH_RESULTS_IN_TREE);
                    }

                    return froca.getNotes(childNoteIds);
                })
                .then(() => {
                    const note = froca.getNoteFromCache(noteId);
                    if (!note) return [];

                    return this.prepareChildren(note);
                });
        }

        return froca.loadSubTree(noteId).then((note) => this.prepareChildren(note));
    }

    /** Deselects `_hidden` while it does not show, as it could be deleted by mistake. */
    protected checkSelection(node: NoteTreeNode) {
        if (hoistedNoteService.getHoistedNoteId() === "root" && node.data.noteId === "_hidden" && node.isSelected()) {
            node.setSelected(false);
        }
    }

    showContextMenu(e: PointerEvent | JQuery.TouchStartEvent | JQuery.ContextMenuEvent) {
        const node = this.getNodeAt(e);
        if (!node) return;
        const note = froca.getNoteFromCache(node.data.noteId);

        if (note?.isLaunchBarConfig()) {
            import("../menus/launcher_context_menu.js").then(({ default: LauncherContextMenu }) => {
                const launcherContextMenu = new LauncherContextMenu(this, node);
                launcherContextMenu.show(e);
            });
        } else {
            import("../menus/tree_context_menu.js").then(({ default: TreeContextMenu }) => {
                const treeContextMenu = new TreeContextMenu(this, node);
                treeContextMenu.show(e);
            });
        }
    }

    prepareRootNode() {
        const branch = froca.getBranch("none_root");
        return branch && this.prepareNode(branch);
    }

    prepareChildren(parentNote: FNote) {
        utils.assertArguments(parentNote);

        const noteList: NodeInit[] = [];

        const hideArchivedNotes = this.hideArchivedNotes;

        let childBranches = parentNote.getFilteredChildBranches();

        if (parentNote.type === "search" && childBranches.length > MAX_SEARCH_RESULTS_IN_TREE) {
            childBranches = childBranches.slice(0, MAX_SEARCH_RESULTS_IN_TREE);
        }

        if (parentNote.isLabelTruthy("subtreeHidden")) {
            // If we have a spotlighted note path, show only the child that leads to it
            if (this.spotlightedNotePath) {
                const spotlightPathSegments = this.spotlightedNotePath.split('/');
                const parentIndex = spotlightPathSegments.indexOf(parentNote.noteId);

                if (parentIndex >= 0 && parentIndex < spotlightPathSegments.length - 1) {
                    const nextNoteIdInPath = spotlightPathSegments[parentIndex + 1];
                    childBranches = childBranches.filter(branch => branch.noteId === nextNoteIdInPath);
                } else {
                    childBranches = [];
                }
            } else {
                childBranches = [];
            }
        }

        for (const branch of childBranches) {
            if (hideArchivedNotes) {
                const note = branch.getNoteFromCache();

                if (!note || note.hasLabel("archived")) {
                    continue;
                }
            }

            const node = this.prepareNode(branch);
            if (node) {
                noteList.push(node);
            }
        }

        return noteList;
    }

    async updateNode(node: NoteTreeNode) {
        const note = froca.getNoteFromCache(node.data.noteId);
        const branch = froca.getBranch(node.data.branchId);

        if (!note) {
            console.log(`Node update not possible because note '${node.data.noteId}' was not found.`);
            return;
        } else if (!branch) {
            console.log(`Node update not possible because branch '${node.data.branchId}' was not found.`);
            return;
        }

        this.describeNode(node, note, branch);

        // A hoisted note is open even if it is saved as closed.
        if (!this.isHoisted(node) && node.isExpanded() !== branch.isExpanded) {
            await node.setExpanded(branch.isExpanded, { noEvents: true, noAnimation: true });
        }

        node.renderTitle();
    }

    getTitleHtml(note: FNote, branch: FBranch) {
        const title = note.isContentAvailable()
            ? utils.escapeHtml(note.title)
            : `<span class="protected-title">${t("protected_session.locked_note_title")}</span>`;

        return branch.prefix ? `${utils.escapeHtml(branch.prefix)} - ${title}` : title;
    }

    getExtraClasses(note: FNote) {
        utils.assertArguments(note);

        const extraClasses: string[] = [];

        if (note.isProtected) {
            extraClasses.push("protected");
        }

        if (note.isShared()) {
            extraClasses.push("shared");
        }

        if (note.getRealParentNotes().length > 1) {
            extraClasses.push("multiple-parents");
        }

        const cssClass = note.getCssClass();

        if (cssClass) {
            extraClasses.push(cssClass);
        }

        extraClasses.push(utils.getNoteTypeClass(note.type));

        if (note.mime) {
            // some notes should not have mime type (e.g. render)
            extraClasses.push(utils.getMimeTypeClass(note.mime));
        }

        if (note.hasLabel("archived")) {
            extraClasses.push("archived");
        }

        const colorClass = note.getColorClass();

        if (colorClass) {
            extraClasses.push(...["tinted", colorClass]);
        }

        if (this.spotlightedNotePath && this.spotlightedNotePath.endsWith(`/${note.noteId}`)) {
            extraClasses.push("spotlighted-node");
        }

        return extraClasses.join(" ");
    }

    /** The selected notes that show. Those in a closed folder count again when it opens. */
    getSelectedNodes(stopOnParents = false) {
        return this.tree.getSelectedNodes(stopOnParents).filter((node) => this.isShown(node));
    }

    getSelectedOrActiveNodes(node: NoteTreeNode | null = null) {
        let nodes = this.getSelectedNodes(true);

        // the node you start dragging should be included even if not selected
        if (node) {
            nodes = this.getHighestNodes([ ...nodes, node ]);
        }

        const activeNode = this.getActiveNode();
        if (nodes.length === 0 && activeNode) {
            nodes.push(activeNode);
        }

        // hidden subtree is hackily hidden via CSS when hoisted to root
        // make sure it's never selected for e.g. deletion in such a case
        return nodes.filter((node) => hoistedNoteService.getHoistedNoteId() !== "root" || node.data.noteId !== "_hidden");
    }

    /** Leaves out the nodes below another one, as they go along with it. From top to bottom. */
    private getHighestNodes(nodes: NoteTreeNode[]) {
        const keys = new Set(nodes.map(({ key }) => key));
        const highest: NoteTreeNode[] = [];
        this.tree.getRootNode().visit((node) => {
            if (!keys.has(node.key)) return true;
            highest.push(node);
            return "skip";
        });
        return highest;
    }

    async setExpandedStatusForSubtree(node: NoteTreeNode | null, isExpanded: boolean) {
        if (!node) {
            const hoistedNoteId = hoistedNoteService.getHoistedNoteId();

            node = this.getNodesByNoteId(hoistedNoteId)[0];
        }

        if (!isExpanded) {
            // A closed folder can be about to open, once its notes are loaded.
            node.visit((child) => {
                if (child.isExpanded()) return;
                void child.setExpanded(false, { noEvents: true, noAnimation: true });
            }, true);
        }

        const { branchIds } = await server.put<ExpandedSubtreeResponse>(`branches/${node.data.branchId}/expanded-subtree/${isExpanded ? 1 : 0}`);

        froca.getBranches(branchIds, true).forEach((branch) => (branch.isExpanded = !!isExpanded));

        await this.batchUpdate(async () => {
            await node.load(true);

            if (node.data.noteId !== hoistedNoteService.getHoistedNoteId()) {
                // hoisted note should always be expanded
                await node.setExpanded(isExpanded, { noEvents: true, noAnimation: true });
            }
        });

        await this.filterHoistedBranch(true);

        // don't activate the active note, see discussion in https://github.com/zadam/trilium/issues/3664
    }

    async expandTree(node: NoteTreeNode | null = null) {
        await this.setExpandedStatusForSubtree(node, true);
    }

    async collapseTree(node: NoteTreeNode | null = null) {
        await this.setExpandedStatusForSubtree(node, false);
    }

    collapseTreeEvent() {
        this.collapseTree();
    }

    getActiveNode() {
        return this.tree.getActiveNode();
    }

    /**
     * focused & not active node can happen during multiselection where the node is selected
     * but not activated (its content is not displayed in the detail)
     */
    getFocusedNode() {
        return this.tree.getFocusNode();
    }

    clearSelectedNodes() {
        for (const selectedNode of this.tree.getSelectedNodes()) {
            selectedNode.setSelected(false);
        }
    }

    async scrollToActiveNoteEvent() {
        const activeContext = appContext.tabManager.getActiveContext();

        if (activeContext && activeContext.notePath) {
            this.focusTree();

            const node = await this.expandToNote(activeContext.notePath);

            if (node) {
                await node.makeVisible({ scrollIntoView: true });
                node.setActive(true, { noEvents: true, noFocus: false });
            }
        }
    }

    async focusTreeEvent() {
        // The tree is built once froca has the notes; `initTree()` focuses it then.
        if (!this.isBuilt) {
            this.focusesOnBuild = true;
            return;
        }

        this.focusTree();
    }

    async getNodeFromPath(notePath: string, expand = false, logErrors = true) {
        utils.assertArguments(notePath);
        let parentNode = this.getNodesByNoteId("root")[0];

        let resolvedNotePathSegments = await treeService.resolveNotePathToSegments(notePath, this.hoistedNoteId, logErrors);

        if (!resolvedNotePathSegments) {
            if (logErrors) {
                logError("Could not find run path for notePath:", notePath);
            }

            return;
        }

        resolvedNotePathSegments = resolvedNotePathSegments.slice(1);

        for (const childNoteId of resolvedNotePathSegments) {
            // we expand only after hoisted note since before then nodes are not actually present in the tree
            if (parentNode) {
                if (!parentNode.isLoaded()) {
                    await parentNode.load();
                }

                if (expand) {
                    if (!parentNode.isExpanded()) {
                        await parentNode.setExpanded(true, { noAnimation: true });
                    }

                    // although the previous line should set the expanded status, it seems to happen asynchronously,
                    // so we need to make sure it is set properly before calling updateNode which uses this flag
                    const branch = froca.getBranch(parentNode.data.branchId);
                    if (branch) {
                        branch.isExpanded = true;
                    }
                }

                await this.updateNode(parentNode);

                let foundChildNode = this.findChildNode(parentNode, childNoteId);

                if (!foundChildNode) {
                    // note might be recently created, so we'll force reload and try again
                    await parentNode.load(true);

                    foundChildNode = this.findChildNode(parentNode, childNoteId);

                    if (!foundChildNode) {
                        const childNote = await froca.getNote(childNoteId);

                        if (childNote?.type === "image") return;

                        // The child note can be part of a note with #subtreeHidden, case in which we need to "spotlight" it.
                        const parentNote = froca.getNoteFromCache(parentNode.data.noteId);
                        if (parentNote?.isLabelTruthy("subtreeHidden")) {
                            // Enable spotlight mode and reload the parent to show only the path to this note
                            this.spotlightedNotePath = notePath;
                            await parentNode.load(true);

                            // Try to find the child again after reload
                            foundChildNode = this.findChildNode(parentNode, childNoteId);
                            this.spotlightedNode = foundChildNode ?? null;

                            if (!foundChildNode) {
                                if (logErrors || !childNote) {
                                    ws.logError(
                                        `Can't find node for child node of noteId=${childNoteId} for parent of noteId=${parentNode.data.noteId} and hoistedNoteId=${hoistedNoteService.getHoistedNoteId()}, requested path is ${notePath}`
                                    );
                                    return;
                                }
                                return;
                            }

                            parentNode = foundChildNode;
                            continue;
                        }

                        // besides real errors, this can be also caused by hiding of e.g. included images
                        // these are real notes with real notePath, user can display them in a detail,
                        // but they don't have a node in the tree
                        if (logErrors || !childNote) {
                            ws.logError(
                                `Can't find node for child node of noteId=${childNoteId} for parent of noteId=${parentNode.data.noteId} and hoistedNoteId=${hoistedNoteService.getHoistedNoteId()}, requested path is ${notePath}`
                            );
                            return;
                        }

                        return;
                    }
                }

                parentNode = foundChildNode;
            }
        }

        return parentNode;
    }

    findChildNode(parentNode: NoteTreeNode, childNoteId: string) {
        return parentNode.getChildren()?.find((childNode) => childNode.data.noteId === childNoteId);
    }

    async expandToNote(notePath: string, logErrors = true) {
        return this.getNodeFromPath(notePath, true, logErrors);
    }

    getNodesByBranch(branch: BranchRow) {
        utils.assertArguments(branch);

        if (!branch.noteId) {
            return [];
        }

        return this.getNodesByNoteId(branch.noteId).filter((node) => node.data.branchId === branch.branchId);
    }

    getNodesByNoteId(noteId: string) {
        utils.assertArguments(noteId);

        // Fancytree returns null for a note without nodes.
        return this.tree.getNodesByRef(noteId) ?? [];
    }

    isEnabled() {
        return !!this.noteContext;
    }

    async refresh() {
        this.toggleInt(this.isEnabled());
        this.toggleSettings(false);

        this.activityDetected();

        const oldActiveNode = this.getActiveNode();

        const newActiveNode =
            this.noteContext?.notePath &&
            // Pass this tree's own hoisted note (e.g. a popup hoisted into the hidden subtree) rather
            // than the active tab's — otherwise a hidden-subtree note never gets an active node here.
            (!treeService.isNotePathInHiddenSubtree(this.noteContext.notePath) || (await hoistedNoteService.isHoistedInHiddenSubtree(this.hoistedNoteId))) &&
            (await this.getNodeFromPath(this.noteContext.notePath));

        if (this.spotlightedNode && newActiveNode !== this.spotlightedNode) {
            // Can get removed when switching to another note in a spotlighted subtree.
            if (this.spotlightedNode.parent) {
                this.spotlightedNode.remove();
            }
            this.spotlightedNode = null;
            this.spotlightedNotePath = null;
        }

        if (newActiveNode !== oldActiveNode) {
            let oldActiveNodeFocused = false;

            if (oldActiveNode) {
                oldActiveNodeFocused = oldActiveNode.hasFocus();
                oldActiveNode.setActive(false);
                oldActiveNode.setFocus(false);
            }

            if (newActiveNode) {
                if (this.treeScrollFollowNavigation && !newActiveNode.isVisible() && this.noteContext?.notePath) {
                    await this.expandToNote(this.noteContext.notePath);
                }

                if (!this.treeScrollFollowNavigation) {
                    this.tree.options.activeVisible = false;
                    setTimeout(() => {
                        this.tree.options.activeVisible = true;
                    }, 0);
                } else if (!oldActiveNode) {
                    // `setActive()` scrolls with an animation, which on the tree's first activation
                    // slides the freshly painted tree down from its top. Scrolling at once, in the
                    // same task, leaves it nothing to animate.
                    void newActiveNode.scrollIntoView(false);
                }

                newActiveNode.setActive(true, {
                    noEvents: true,
                    noFocus: !oldActiveNodeFocused,
                    scrollIntoView: this.treeScrollFollowNavigation,
                });
            }
        }

        this.filterHoistedBranch(false);
    }

    async refreshSearch(e: JQuery.MouseDownEvent) {
        const activeNode = this.getNodeAt(e);
        if (!activeNode) return;
        this.searchRefreshes.set(activeNode, e);

        try {
            // The tree has to know from the beginning that the search opens.
            await Promise.all([
                activeNode.load(true),
                activeNode.setExpanded(true, { noAnimation: true })
            ]);
        } catch {
            // The tree reports the error, and `server.ts` tells the user about a failed request.
            return;
        }
        // Another press waits for the same results.
        if (this.searchRefreshes.get(activeNode) !== e) return;
        // The search can leave the tree, or close and load its results later.
        if (!activeNode.isLoaded() || !activeNode.getParent()) return;

        toastService.showMessage(t("note_tree.saved-search-note-refreshed"));
    }

    async batchUpdate(cb: () => Promise<void>) {
        try {
            // disable rendering during update for increased performance
            this.tree.enableUpdate(false);

            await cb();
        } finally {
            this.tree.enableUpdate(true);
        }
    }

    activityDetected() {
        if (this.autoCollapseTimeoutId) {
            clearTimeout(this.autoCollapseTimeoutId);
        }

        this.autoCollapseTimeoutId = setTimeout(() => {
            if (!this.autoCollapseNoteTree) {
                return;
            }

            /*
             * We're collapsing notes after a period of inactivity to "cleanup" the tree - users rarely
             * collapse the notes and the tree becomes unusuably large.
             * Some context: https://github.com/zadam/trilium/issues/1192
             */

            const noteIdsToKeepExpanded = new Set(
                appContext.tabManager
                    .getNoteContexts()
                    .map((nc) => nc.notePathArray)
                    .flat()
            );

            let noneCollapsedYet = true;

            if (!options.is("databaseReadonly")) {
                // can't change expanded notes when database is readonly
                this.tree.getRootNode().visit((node) => {
                    if (node.isExpanded() && !noteIdsToKeepExpanded.has(node.data.noteId)) {
                        node.setExpanded(false);

                        if (noneCollapsedYet) {
                            toastService.showMessage(t("note_tree.auto-collapsing-notes-after-inactivity"));
                            noneCollapsedYet = false;
                        }
                    }
                }, false);
            }

            this.filterHoistedBranch(true);
        }, 600 * 1000);
    }

    async entitiesReloadedEvent({ loadResults }: EventData<"entitiesReloaded">) {
        this.activityDetected();

        if (loadResults.isOptionReloaded("treeDensity")) {
            this.applyDensity();
        }

        if (loadResults.isOptionReloaded("reminderTimeZone")
            || loadResults.isOptionReloaded("reminderAllDayTime")) {
            this.refreshReminderIcons(null);
        }

        if (loadResults.isEmptyForTree()) {
            return;
        }

        const activeNode = this.getActiveNode();
        const activeNodeFocused = !!activeNode?.hasFocus();
        const activeNotePath = activeNode ? treeService.getNotePath(activeNode) : null;

        const refreshCtx: RefreshContext = {
            noteIdsToUpdate: new Set(),
            noteIdsToReload: new Set()
        };

        this.#processAttributeRows(loadResults.getAttributeRows(), refreshCtx);

        const branchRows = loadResults.getBranchRows();
        const { movedActiveNode, parentsOfAddedNodes } = await this.#processBranchRows(branchRows, refreshCtx);

        for (const noteId of loadResults.getNoteIds()) {
            const contentReloaded = loadResults.isNoteContentReloaded(noteId);
            if (contentReloaded && !loadResults.isNoteReloaded(noteId, contentReloaded.componentId)
                    && !loadResults.hasNotePropertiesChanged(noteId)) {
                // Only the note content was reloaded, not the note itself. This would cause a redundant update on every few seconds while editing a note.
                continue;
            }

            refreshCtx.noteIdsToUpdate.add(noteId);
        }

        const hasNotesToUpdateOrReload = refreshCtx.noteIdsToUpdate.size + refreshCtx.noteIdsToReload.size > 0;
        const hasNoteReorderingChange = loadResults.getNoteReorderings().length > 0;
        if (hasNotesToUpdateOrReload || hasNoteReorderingChange) {
            await this.#executeTreeUpdates(refreshCtx, loadResults);
        }

        await this.#setActiveNode(activeNotePath, activeNodeFocused, movedActiveNode, parentsOfAddedNodes);

        if (refreshCtx.noteIdsToReload.size > 0 || refreshCtx.noteIdsToUpdate.size > 0) {
            // workaround for https://github.com/mar10/fancytree/issues/1054
            this.filterHoistedBranch(true);
        }
    }

    #processAttributeRows(attributeRows: AttributeRow[], refreshCtx: RefreshContext) {
        for (const attrRow of attributeRows) {
            // `geolocation`, `mapPosition` and `startDate` decide the icon of a note that has none
            // of its own (see getNoteIcon).
            const dirtyingLabels = ["iconClass", "cssClass", "workspace", "workspaceIconClass",
                "color", GEO_LOCATION_ATTRIBUTE, MAP_POSITION_ATTRIBUTE, "startDate"];

            if (attrRow.type === "label" && dirtyingLabels.includes(attrRow.name ?? "") && attrRow.noteId) {
                if (attrRow.isInheritable) {
                    refreshCtx.noteIdsToReload.add(attrRow.noteId);
                } else {
                    refreshCtx.noteIdsToUpdate.add(attrRow.noteId);
                }
            } else if (attrRow.type === "label" && (attrRow.name === "archived" || attrRow.name === "subtreeHidden") && attrRow.noteId) {
                const note = froca.getNoteFromCache(attrRow.noteId);

                if (note) {
                    // change of archived status can mean the note should not be displayed in the tree at all
                    // depending on the value of this.hideArchivedNotes
                    for (const parentNote of note.getParentNotes()) {
                        refreshCtx.noteIdsToReload.add(parentNote.noteId);
                    }
                }
            } else if (attrRow.type === "relation" && (attrRow.name === "template" || attrRow.name === "inherit") && attrRow.noteId) {
                // missing handling of things inherited from template
                refreshCtx.noteIdsToReload.add(attrRow.noteId);
            } else if (attrRow.type === "relation" && attrRow.name === "imageLink" && attrRow.noteId) {
                const note = froca.getNoteFromCache(attrRow.noteId);

                if (note && note.getChildNoteIds().includes(attrRow.value ?? "")) {
                    // there's a new /deleted imageLink between note and its image child - which can show/hide
                    // the image (if there is an imageLink relation between parent and child,
                    // then it is assumed to be "contained" in the note and thus does not have to be displayed in the tree)
                    refreshCtx.noteIdsToReload.add(attrRow.noteId);
                }
            } else if (attrRow.type === "label" && attrRow.noteId) {
                addReminderRefreshes(attrRow.noteId, attrRow, refreshCtx);
            }
        }
    }

    /** Reads again the reminder status of the notes whose status can have changed. */
    reminderStatusChangedEvent({ noteIds }: EventData<"reminderStatusChanged">) {
        this.refreshReminderIcons(noteIds);
    }

    async #processBranchRows(branchRows: BranchRow[], refreshCtx: RefreshContext) {
        const allBranchesDeleted = branchRows.every((branchRow) => !!branchRow.isDeleted);

        // activeNode is supposed to be moved when we find out activeNode is deleted but not all branches are deleted. save it for fixing activeNodePath after all nodes loaded.
        let movedActiveNode: NoteTreeNode | null = null;
        const parentsOfAddedNodes: NoteTreeNode[] = [];

        for (const branchRow of branchRows) {
            if (branchRow.noteId) {
                if (branchRow.parentNoteId === "_share") {
                    // all shared notes have a sign in the tree, even the descendants of shared notes
                    refreshCtx.noteIdsToReload.add(branchRow.noteId);
                } else {
                    // adding noteId itself to update all potential clones
                    refreshCtx.noteIdsToUpdate.add(branchRow.noteId);
                }
            }

            if (branchRow.isDeleted) {
                for (const node of this.getNodesByBranch(branchRow)) {
                    if (node.isActive()) {
                        if (allBranchesDeleted) {
                            // `_hidden` stays in the tree under root, hidden only by CSS.
                            const newActiveNode = [
                                node.getNextSibling(), node.getPrevSibling(), node.getParent()
                            ].find((candidate) => candidate && candidate.data.noteId !== "_hidden");

                            if (newActiveNode) {
                                newActiveNode.setActive(true, { noEvents: true, noFocus: true });
                            }
                        } else {
                            movedActiveNode = node;
                        }
                    }

                    if (node.getParent()) {
                        node.remove();
                    }

                    if (branchRow.parentNoteId) {
                        refreshCtx.noteIdsToUpdate.add(branchRow.parentNoteId);
                    }
                }
            } else if (branchRow.parentNoteId) {
                for (const parentNode of this.getNodesByNoteId(branchRow.parentNoteId)) {
                    parentsOfAddedNodes.push(parentNode);

                    if (!branchRow.noteId || (parentNode.isFolder() && !parentNode.isLoaded())) {
                        continue;
                    }

                    const note = await froca.getNote(branchRow.noteId);
                    const frocaBranch = branchRow.branchId ? froca.getBranch(branchRow.branchId) : null;
                    const foundNode = (parentNode.getChildren() || []).find((child) => child.data.noteId === branchRow.noteId);
                    if (foundNode) {
                        // the branch already exists in the tree
                        if (branchRow.isExpanded !== foundNode.isExpanded() && frocaBranch) {
                            refreshCtx.noteIdsToReload.add(frocaBranch.noteId);
                        }
                    } else if (frocaBranch) {
                        // make sure it's loaded
                        // we're forcing lazy since it's not clear if the whole required subtree is in froca
                        if (!parentNode.data.subtreeHidden) {
                            const newNode = this.prepareNode(frocaBranch, true);
                            if (newNode) {
                                parentNode.addChildren([newNode]);
                            }

                            if (frocaBranch?.isExpanded && note && note.hasChildren()) {
                                refreshCtx.noteIdsToReload.add(frocaBranch.noteId);
                            }

                            this.sortChildren(parentNode);
                        } else if (branchRow.componentId === this.componentId) {
                            // Display the toast and focus to parent note only if we know for sure that the operation comes from the tree.
                            const parentNote = froca.getNoteFromCache(parentNode.data.noteId || "");
                            toastService.showPersistent({
                                id: `subtree-hidden-moved`,
                                title: t("note_tree.subtree-hidden-moved-title", { title: parentNote?.title }),
                                message: parentNote?.type === "book"
                                    ? t("note_tree.subtree-hidden-moved-description-collection")
                                    : t("note_tree.subtree-hidden-moved-description-other"),
                                icon: "bx bx-hide",
                                timeout: 5_000,
                            });
                            parentNode.setActive(true);
                        }

                        // this might be a first child which would force an icon change
                        // also update the count if the subtree is hidden.
                        if (branchRow.parentNoteId) {
                            refreshCtx.noteIdsToUpdate.add(branchRow.parentNoteId);
                        }
                    }
                }
            }
        }

        return {
            movedActiveNode,
            parentsOfAddedNodes
        };
    }

    async #executeTreeUpdates(refreshCtx: RefreshContext, loadResults: LoadResults) {
        const performUpdates = async () => {
            for (const noteId of refreshCtx.noteIdsToReload) {
                for (const node of this.getNodesByNoteId(noteId)) {
                    await node.load(true);

                    refreshCtx.noteIdsToUpdate.add(noteId);
                }
            }

            for (const parentNoteId of loadResults.getNoteReorderings()) {
                for (const node of this.getNodesByNoteId(parentNoteId)) {
                    console.log("Reordering ", node);
                    if (node.isLoaded()) {
                        this.sortChildren(node);
                    }
                }
            }
        };

        if (refreshCtx.noteIdsToReload.size + refreshCtx.noteIdsToUpdate.size >= BATCH_UPDATE_THRESHOLD) {
            /**
             * Batch updates are used for large number of updates to prevent multiple re-renders, however in the context of small updates (such as changing a note title)
             * it can cause up to 400ms of delay for ~8k notes which is not acceptable. Therefore we use batching only for larger number of updates.
             * Without batching, the updates would take a couple of milliseconds.
             * We still keep the batching for potential cases where there are many updates, for example in a sync.
             */
            await this.batchUpdate(performUpdates);
        } else {
            await performUpdates();
        }

        // for some reason, node update cannot be in the batchUpdate() block (node is not re-rendered)
        for (const noteId of refreshCtx.noteIdsToUpdate) {
            for (const node of this.getNodesByNoteId(noteId)) {
                await this.updateNode(node);
            }
        }
    }

    async #setActiveNode(activeNotePath: string | null, activeNodeFocused: boolean, movedActiveNode: NoteTreeNode | null, parentsOfAddedNodes: NoteTreeNode[]) {
        if (movedActiveNode) {
            for (const parentNode of parentsOfAddedNodes) {
                const foundNode = (parentNode.getChildren() || []).find((child) => child.data.noteId === movedActiveNode.data.noteId);
                if (foundNode) {
                    activeNotePath = treeService.getNotePath(foundNode);
                    break;
                }
            }
        }

        if (!activeNotePath) {
            return;
        }

        // An active note that stayed in place keeps its ancestors as the user left them;
        // only a moved one is revealed under its new parent.
        const follow = this.treeScrollFollowNavigation && !!movedActiveNode;
        let node: NoteTreeNode | null | undefined = await this.getNodeFromPath(activeNotePath, follow, false);

        if (node && node.data.noteId !== treeService.getNoteIdFromUrl(activeNotePath)) {
            // if the active note has been moved elsewhere then it won't be found by the path,
            // so we switch to the alternative of trying to find it by noteId
            const noteId = treeService.getNoteIdFromUrl(activeNotePath);

            if (noteId) {
                const notesById = this.getNodesByNoteId(noteId);

                // if there are multiple clones, then we'd rather not activate anyone
                node = notesById.length === 1 ? notesById[0] : null;
            }
        }

        if (!node) {
            return;
        }

        if (activeNodeFocused) {
            // needed by Firefox: https://github.com/zadam/trilium/issues/1865
            this.focusTree();
        }

        // `activeVisible` expands the ancestors of a node that becomes active.
        const prevActiveVisible = this.tree.options.activeVisible;
        this.tree.options.activeVisible = follow;
        try {
            await node.setActive(true, { noEvents: true, noFocus: !activeNodeFocused });
        } finally {
            this.tree.options.activeVisible = prevActiveVisible;
        }
    }

    sortChildren(node: NoteTreeNode) {
        node.sortChildren((nodeA, nodeB) => {
            const branchA = froca.branches[nodeA.data.branchId];
            const branchB = froca.branches[nodeB.data.branchId];

            if (!branchA || !branchB) {
                return 0;
            }

            return branchA.notePosition - branchB.notePosition;
        });
    }

    setExpanded(branchId: string, isExpanded: boolean) {
        utils.assertArguments(branchId);

        const branch = froca.getBranch(branchId, true);

        if (!branch) {
            if (branchId && branchId.startsWith("virt")) {
                // in case of virtual branches there's nothing to update
                return;
            }
            logError(`Cannot find branch=${branchId}`);
            return;

        }

        branch.isExpanded = isExpanded;

        server.put(`branches/${branchId}/expanded/${isExpanded ? 1 : 0}`);
    }

    async reloadTreeFromCache() {
        const activeNode = this.getActiveNode();

        const activeNotePath = activeNode !== null ? treeService.getNotePath(activeNode) : null;

        const rootNode = this.prepareRootNode();

        await this.batchUpdate(async () => {
            await this.tree.reload([rootNode]);
        });

        await this.filterHoistedBranch(true);

        if (activeNotePath) {
            const node = await this.getNodeFromPath(activeNotePath, true);

            if (node) {
                await node.setActive(true, { noEvents: true, noFocus: true });
            }
        }
    }

    async hoistedNoteChangedEvent({ ntxId }: EventData<"hoistedNoteChanged">) {
        if (this.isNoteContext(ntxId)) {
            await this.filterHoistedBranch(true);
        }
    }

    async filterHoistedBranch(forceUpdate = false) {
        if (!this.noteContext) {
            return;
        }

        this.isFilterDue ||= forceUpdate;
        this.filtering = this.filterBranch(this.noteContext);
        await this.filtering;
    }

    /** Settles once the tree is filtered, by this call or by a later one that overtakes it. */
    private async filterBranch(noteContext: NoteContext): Promise<void> {
        const { hoistedNoteId } = noteContext;
        const count = ++this.filterCount;
        const hoistedNotePath = await treeService.resolveNotePath(hoistedNoteId);
        const isChanged = () => this.lastFilteredHoistedNotePath !== hoistedNotePath;
        const isLast = () => count === this.filterCount;

        if (hoistedNotePath && isLast() && (this.isFilterDue || isChanged())) {
            await this.getNodeFromPath(hoistedNotePath);
        }

        if (!isLast()) return this.filtering;
        // The tab or its hoisted note changed, and the refresh that follows filters for it.
        if (noteContext !== this.noteContext || hoistedNoteId !== noteContext.hoistedNoteId) return;

        const hoistChanged = isChanged();
        if (!this.isFilterDue && !hoistChanged) {
            // Hoisting did not change, so skip the expensive re-filter (avoids flickering on
            // simple note changes with large subtrees). The hidden-node class must still be
            // reapplied — the <li> may have been recreated by a lazy reload (e.g. via
            // `getNodeFromPath` → `parentNode.load(true)` after an import into root).
            this.toggleHiddenNode(hoistedNoteId !== "root");
            return;
        }

        this.isFilterDue = false;
        this.lastFilteredHoistedNotePath = hoistedNotePath;

        if (hoistedNoteId === "root") {
            this.tree.clearFilter();
            this.toggleHiddenNode(false); // show everything but the hidden subtree
        } else {
            // hack when hoisted note is cloned then it could be filtered multiple times while we want only 1
            this.tree.filterBranches(
                (node) =>
                    node.data.noteId === hoistedNoteId && // optimization to not having always resolve the node path
                    treeService.getNotePath(node) === hoistedNotePath
            );

            this.toggleHiddenNode(true); // hoisting will handle hidden note visibility

            // Automatically expand the hoisted note by default
            const node = this.getActiveNode();
            if (node && node.data.noteId === hoistedNoteId) {
                this.setExpanded(node.data.branchId, true);
            }
        }

        // Re-applying the filter (clearFilter / filterBranches) rebuilds the visible node set and
        // resets the tree's scroll position to the top. When the hoisted note actually changed —
        // e.g. switching between tabs belonging to different workspaces — bring the active note
        // back into view so the tree doesn't jump to the top. We deliberately skip this when the
        // hoist is unchanged (frequent forceUpdate re-filters during editing/sync) to avoid
        // yanking the tree away from wherever the user scrolled.
        if (hoistChanged) {
            // Commands and drags use all selected notes, so those outside lose their selection.
            for (const node of this.tree.getSelectedNodes()) {
                if (!this.isInHoistedNote(node)) node.setSelected(false);
            }
            this.getActiveNode()?.makeVisible({ scrollIntoView: true });
        }
    }

    /** Whether the node is the hoisted one or below it. In the whole tree, `_hidden` is out. */
    private isInHoistedNote(node: NoteTreeNode) {
        const hoistedNotePath = this.lastFilteredHoistedNotePath;
        if (!hoistedNotePath) return true;
        const notePath = treeService.getNotePath(node);
        return hoistedNotePath === "root"
            ? !treeService.isNotePathInHiddenSubtree(notePath)
            : `${notePath}/`.startsWith(`${hoistedNotePath}/`);
    }

    private isShown(node: NoteTreeNode) {
        return node.isVisible() && this.isInHoistedNote(node);
    }

    /**
     * The node that a shortcut acts on, beside the selected ones: the active node. If it does not
     * show, as in a closed folder, it is one of the selected nodes, the focused one if possible.
     * Without a selection, it is the focused node or its closest parent that shows.
     */
    private getShortcutNode() {
        const activeNode = this.getActiveNode();
        if (!activeNode || this.isShown(activeNode)) return activeNode;
        const focusedNode = this.getFocusedNode();
        const selectedNodes = this.getSelectedNodes(true);
        if (selectedNodes.length) {
            return selectedNodes.find((node) => node === focusedNode) ?? selectedNodes[0];
        }
        let node: NoteTreeNode | null = focusedNode ?? activeNode;
        while (node && !this.isShown(node)) node = node.getParent();
        return node;
    }

    async frocaReloadedEvent() {
        this.reloadTreeFromCache();
    }

    async getHotKeys() {
        const actions = await keyboardActionsService.getActionsForScope("note-tree");
        const hotKeyMap: Record<string, (node: NoteTreeNode, e: JQuery.KeyDownEvent) => boolean> = {};

        for (const action of actions) {
            for (const shortcut of action.effectiveShortcuts ?? []) {
                hotKeyMap[shortcutService.normalizeShortcut(shortcut)] = (node) => {
                    const notePath = treeService.getNotePath(node);

                    this.triggerCommand(action.actionName, {
                        node,
                        notePath,
                        noteId: node.data.noteId,
                        selectedOrActiveBranchIds: this.getSelectedOrActiveBranchIds(node),
                        selectedOrActiveNoteIds: this.getSelectedOrActiveNoteIds(node)
                    });

                    return false;
                };
            }
        }

        return hotKeyMap;
    }

    getSelectedOrActiveBranchIds(node: NoteTreeNode) {
        const nodes = this.getSelectedOrActiveNodes(node);

        return nodes.map((node) => node.data.branchId);
    }

    getSelectedOrActiveNoteIds(node: NoteTreeNode): string[] {
        const nodes = this.getSelectedOrActiveNodes(node);

        return nodes.map((node) => node.data.noteId);
    }

    canBeMovedUpOrDown(node: NoteTreeNode) {
        if (node.data.noteId === "root") {
            return false;
        }

        const parentNote = froca.getNoteFromCache(node.getParent()?.data.noteId ?? "");

        return !parentNote?.hasLabel("sorted");
    }

    async moveNoteUpCommand({ node }: CommandListenerData<"moveNoteUp">) {
        if (!node || !this.canBeMovedUpOrDown(node)) {
            return;
        }

        const beforeNode = node.getPrevSibling();

        if (beforeNode !== null) {
            await branchService.moveBeforeBranch([node.data.branchId], beforeNode.data.branchId);
            node.makeVisible({ scrollIntoView: true });
        }
    }

    async moveNoteDownCommand({ node }: CommandListenerData<"moveNoteDown">) {
        if (!node || !this.canBeMovedUpOrDown(node)) {
            return;
        }

        const afterNode = node.getNextSibling();

        if (afterNode !== null) {
            await branchService.moveAfterBranch([node.data.branchId], afterNode.data.branchId);
            node.makeVisible({ scrollIntoView: true });
        }
    }

    moveNoteUpInHierarchyCommand({ node }: CommandListenerData<"moveNoteUpInHierarchy">) {
        if (!node) return;
        branchService.moveNodeUpInHierarchy(node);
    }

    moveNoteDownInHierarchyCommand({ node }: CommandListenerData<"moveNoteDownInHierarchy">) {
        if (!node) return;
        const toNode = node.getPrevSibling();

        if (toNode !== null) {
            branchService.moveToParentNote([node.data.branchId], toNode.data.branchId, this.componentId, treeService.getNotePath(toNode));
        }
    }

    addNoteAboveToSelectionCommand() {
        const node = this.getFocusedNode();

        if (!node) {
            return;
        }

        if (node.isActive()) {
            node.setSelected(true);
        }

        const prevSibling = this.isHoisted(node) ? null : node.getPrevSibling();

        if (prevSibling) {
            prevSibling.setActive(true, { noEvents: true });
            // `setActive()` leaves the keyboard where it is if the sibling is the active node.
            prevSibling.setFocus();

            if (prevSibling.isSelected()) {
                node.setSelected(false);
            }

            prevSibling.setSelected(true);
        }
    }

    addNoteBelowToSelectionCommand() {
        const node = this.getFocusedNode();

        if (!node) {
            return;
        }

        if (node.isActive()) {
            node.setSelected(true);
        }

        const nextSibling = this.isHoisted(node) ? null : node.getNextSibling();

        if (nextSibling) {
            nextSibling.setActive(true, { noEvents: true });
            nextSibling.setFocus();

            if (nextSibling.isSelected()) {
                node.setSelected(false);
            }

            nextSibling.setSelected(true);
        }
    }

    expandSubtreeCommand({ node }: CommandListenerData<"expandSubtree">) {
        this.expandTree(node);
    }

    collapseSubtreeCommand({ node }: CommandListenerData<"collapseSubtree">) {
        this.collapseTree(node);
    }

    selectAllNotesInParentCommand({ node }: CommandListenerData<"selectAllNotesInParent">) {
        if (!node) return;
        const siblings = this.isHoisted(node) ? [ node ] : node.getParent()?.getChildren() ?? [];
        for (const sibling of siblings) {
            sibling.setSelected(true);
        }
    }

    /** Whether the tree shows only the node with its children, and so none of its siblings. */
    private isHoisted(node: NoteTreeNode) {
        return node.data.noteId === this.noteContext?.hoistedNoteId;
    }

    editNoteTitleCommand() {
        appContext.triggerCommand("focusOnTitle");
    }

    moveLauncherToVisibleCommand({ selectedOrActiveBranchIds }: CommandListenerData<"moveLauncherToVisible">) {
        this.#moveLaunchers(selectedOrActiveBranchIds, "_lbVisibleLaunchers", "_lbMobileVisibleLaunchers");
    }

    moveLauncherToAvailableCommand({ selectedOrActiveBranchIds }: CommandListenerData<"moveLauncherToAvailable">) {
        this.#moveLaunchers(selectedOrActiveBranchIds, "_lbAvailableLaunchers", "_lbMobileAvailableLaunchers");
    }

    #moveLaunchers(selectedOrActiveBranchIds: string[], desktopParent: string, mobileParent: string) {
        const desktopLaunchersToMove = selectedOrActiveBranchIds.filter((branchId) => !branchId.startsWith("_lbMobile"));
        if (desktopLaunchersToMove) {
            branchService.moveToParentNote(desktopLaunchersToMove, `_lbRoot_${  desktopParent}`, this.componentId);
        }

        const mobileLaunchersToMove = selectedOrActiveBranchIds.filter((branchId) => branchId.startsWith("_lbMobile"));
        if (mobileLaunchersToMove) {
            branchService.moveToParentNote(mobileLaunchersToMove, `_lbMobileRoot_${mobileParent}`, this.componentId);
        }
    }

    addNoteLauncherCommand({ node }: CommandListenerData<"addNoteLauncher">) {
        if (!node) return;
        this.createLauncherNote(node, "note");
    }

    addScriptLauncherCommand({ node }: CommandListenerData<"addScriptLauncher">) {
        if (!node) return;
        this.createLauncherNote(node, "script");
    }

    addWidgetLauncherCommand({ node }: CommandListenerData<"addWidgetLauncher">) {
        if (!node) return;
        this.createLauncherNote(node, "customWidget");
    }

    addSpacerLauncherCommand({ node }: CommandListenerData<"addSpacerLauncher">) {
        if (!node) return;
        this.createLauncherNote(node, "spacer");
    }

    async createLauncherNote(node: NoteTreeNode, launcherType: LauncherType) {
        const resp = await server.post<CreateLauncherResponse>(`special-notes/launchers/${node.data.noteId}/${launcherType}`);

        if (!resp.success) {
            toastService.showError(resp.message);
        }

        await ws.waitForMaxKnownEntityChangeId();

        const { noteContext, opts } = this.getNavigationTarget();
        await noteContext?.setNote(resp.note.noteId, opts);
    }

    /** Returns the tree's own note context (or the active one), with `keepActiveDialog` set when they differ. */
    private getNavigationTarget() {
        const activeContext = appContext.tabManager.getActiveContext();
        const noteContext = this.noteContext ?? activeContext;
        const opts: SetNoteOpts = {};
        if (noteContext && noteContext !== activeContext) {
            opts.keepActiveDialog = true;
        }
        return { noteContext, opts };
    }

}

/** Whether a label that defines a reminder of any class reaches the note. */
export function hasReminder(note: FNote | null | undefined) {
    return !!note && hasReminderFlag((name) => note.hasLabel(name));
}

let remindersLoad: Promise<typeof import("../services/reminders.js")> | undefined;

/**
 * Loads the reminder service once for all rows, as each `import()` of a built app searches the
 * document for its preloads. A failed load is tried again on the next call.
 */
export function loadReminders() {
    remindersLoad ??= import("../services/reminders.js").catch((err: unknown) => {
        remindersLoad = undefined;
        throw err;
    });
    return remindersLoad;
}

/**
 * Adds the notes whose reminder icon a changed label of `noteId` can change: the note and the notes
 * that take its labels through a `template` or `inherit` relation. That is the case for
 * `#reminder`, `#due` and their parameters, or any label while one of these notes has a reminder.
 * A note whose children take the label is reloaded, the others are updated.
 */
function addReminderRefreshes(
    noteId: string, { name, isInheritable }: AttributeRow, refreshCtx: RefreshContext
) {
    const reach = getLabelReach(noteId, !!isInheritable);
    if (!(name && isReminderGrantLabel(name))
        && ![ ...reach.keys() ].some((id) => hasReminder(froca.getNoteFromCache(id)))) {
        return;
    }
    for (const [ id, reachesChildren ] of reach) {
        (reachesChildren ? refreshCtx.noteIdsToReload : refreshCtx.noteIdsToUpdate).add(id);
    }
}

/**
 * The notes that take the labels of `noteId`, the note included, each with whether its children
 * take them too: through an inheritable label, or an inheritable `template` or `inherit` relation.
 */
function getLabelReach(noteId: string, isInheritable: boolean) {
    const reach = new Map([ [ noteId, isInheritable ] ]);
    const queue = [ noteId ];
    for (let current = queue.pop(); current; current = queue.pop()) {
        for (const relation of froca.getNoteFromCache(current)?.getTargetRelations() ?? []) {
            if (relation.name !== "template" && relation.name !== "inherit") {
                continue;
            }
            if (!reach.has(relation.noteId)) {
                queue.push(relation.noteId);
            }
            reach.set(relation.noteId,
                !!reach.get(relation.noteId) || isInheritable || relation.isInheritable);
        }
    }
    return reach;
}

/** The child that a drop "after" `node` goes before, which is its first child while it is expanded. */
export function firstChildBelow(node: NoteTreeNode) {
    return node.isExpanded() ? node.children?.[0] : undefined;
}
