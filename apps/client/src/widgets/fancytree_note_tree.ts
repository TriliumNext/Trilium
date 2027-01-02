import "jquery.fancytree";
import "jquery.fancytree/dist/modules/jquery.fancytree.dnd5.js";
import "jquery.fancytree/dist/modules/jquery.fancytree.clones.js";
import "jquery.fancytree/dist/modules/jquery.fancytree.filter.js";
import "../stylesheets/tree.css";

import appContext from "../components/app_context.js";
import type FBranch from "../entities/fbranch.js";
import type FNote from "../entities/fnote.js";
import froca from "../services/froca.js";
import { t } from "../services/i18n.js";
import options from "../services/options.js";
import type { NoteReminderStatus } from "../services/reminders.js";
import { buildShareLink } from "../services/share_link.js";
import treeService from "../services/tree.js";
import utils from "../services/utils.js";
import NoteTreeWidget, { firstChildBelow, hasReminder, loadReminders } from "./note_tree.js";

const STYLE = /*html*/`
<style>
.tree-wrapper {
    flex-grow: 1;
    flex-shrink: 1;
    flex-basis: 60%;
    font-family: var(--tree-font-family);
    font-size: var(--tree-font-size);
    position: relative;
    min-height: 0;
}

.tree {
    height: 100%;
    overflow: auto;
    padding-bottom: 35px;
    padding-top: 5px;
}

.tree-actions {
    background-color: var(--launcher-pane-background-color);
    z-index: 100;
    position: absolute;
    bottom: 0;
    display: flex;
    align-items: flex-end;
    justify-content: flex-end;
    inset-inline-end: 17px;
    border-radius: 7px;
    border: 1px solid var(--main-border-color);
}

button.tree-floating-button {
    margin: 1px;
    font-size: 1.5em;
    padding: 5px;
    max-height: 34px;
    color: var(--launcher-pane-text-color);
    background-color: var(--button-background-color);
    border-radius: var(--button-border-radius);
    border: 1px solid transparent;
}

button.tree-floating-button:hover {
    border: 1px solid var(--button-border-color);
}

.collapse-tree-button {
    inset-inline-end: 100px;
}

.scroll-to-active-note-button {
    inset-inline-end: 55px;
}

.tree-settings-button {
    inset-inline-end: 10px;
}

.tree .hidden-node-is-hidden {
    display: none;
}
</style>
`;

// this has to be hanged on the actual elements to effectively intercept and stop click event
const cancelClickPropagation: (e: Event) => void = (e) => e.stopPropagation();

/** The note tree as Fancytree draws it. */
export default class FancytreeNoteTreeWidget
    extends NoteTreeWidget<Fancytree.FancytreeNewNode> {

    protected tree!: Fancytree.Fancytree;
    private menuTarget?: HTMLElement;
    /** The last reminder status read for each note, which a new icon shows until its own read. */
    private readonly reminderStatuses = new Map<string, NoteReminderStatus>();

    doRender() {
        super.doRender();
        this.$widget.prepend(STYLE);
        this.setupNoteTitleTooltip();
    }

    setupNoteTitleTooltip() {
        // the following will dynamically set tree item's tooltip if the whole item's text is not currently visible
        // if the whole text is visible then no tooltip is show since that's unnecessarily distracting
        // see https://github.com/zadam/trilium/pull/1120 for discussion

        // code inspired by https://gist.github.com/jtsternberg/c272d7de5b967cec2d3d
        const isEnclosing = ($container: JQuery<HTMLElement>, $sub: JQuery<HTMLElement>) => {
            const conOffset = $container.offset();
            const conDistanceFromTop = (conOffset?.top ?? 0) + ($container.outerHeight(true) ?? 0);
            const conDistanceFromLeft = (conOffset?.left ?? 0) + ($container.outerWidth(true) ?? 0);

            const subOffset = $sub.offset();
            const subDistanceFromTop = (subOffset?.top ?? 0) + ($sub.outerHeight(true) ?? 0);
            const subDistanceFromLeft = (subOffset?.left ?? 0) + ($sub.outerWidth(true) ?? 0);

            return conDistanceFromTop > subDistanceFromTop
                && (conOffset?.top ?? 0) < (subOffset?.top ?? 0)
                && conDistanceFromLeft > subDistanceFromLeft
                && (conOffset?.left ?? 0) < (subOffset?.left ?? 0);
        };

        this.$tree.on("mouseenter", "span.fancytree-title", (e) => {
            e.currentTarget.title = isEnclosing(this.$tree, $(e.currentTarget)) ? "" : e.currentTarget.innerText;
        });
    }

    protected buildTree() {
        const treeData = [this.prepareRootNode()];

        this.$tree.fancytree({
            titlesTabbable: true,
            keyboard: true,
            toggleEffect: options.is("motionEnabled") ? undefined : false,
            extensions: ["dnd5", "clones", "filter"],
            source: treeData,
            scrollOfs: {
                top: 100,
                bottom: 100
            },
            scrollParent: this.$tree,
            minExpandLevel: 2, // root can't be collapsed
            click: (event, data): boolean =>
                this.handleClick(data.node, data.targetType, event),
            beforeActivate: (event, data) => this.canActivate(data.node),
            activate: (event, data) => this.openNote(data.node),
            expand: (event, data) => this.setExpanded(data.node.data.branchId, true),
            collapse: (event, data) => this.setExpanded(data.node.data.branchId, false),
            filter: {
                counter: false,
                mode: "hide",
                autoExpand: true
            },
            dnd5: {
                autoExpandMS: 600,
                preventLazyParents: false,
                dragStart: (node, data) => this.startDrag(node, data.dataTransfer).length > 0,
                dragEnter: (node, data) => {
                    publishDropMarkerShift(node);
                    return this.getDropPlaces(node, data.dataTransfer);
                },
                // This function MUST be defined to enable dropping of items on the tree.
                // data.hitMode is 'before', 'after', or 'over'.
                dragDrop: (node, data) => this.dropOn(node, data.hitMode, data.dataTransfer)
            },
            lazyLoad: (event, data) => {
                data.result = this.loadChildren(data.node);
            },
            clones: {
                highlightActiveClones: true
            },
            enhanceTitle: buildEnhanceTitle(this.reminderStatuses),
            // this is done to automatically lazy load all expanded notes after tree load
            loadChildren: (event, data) => {
                data.node.visit((subNode) => {
                    // Load all lazy/unloaded expanded folders (which triggers `loadChildren` recursively).
                    // A branch can stay expanded on a note that no longer shows children.
                    if (subNode.isFolder() && subNode.isUndefined() && subNode.isExpanded()) {
                        subNode.load();
                    }
                });
            },
            select: (event, { node }) => {
                this.checkSelection(node);

                $(node.span)
                    .find(".fancytree-custom-icon")
                    .attr("title", node.isSelected() ? "Apply bulk actions on selected notes" : "");
            }
        });

        this.tree = $.ui.fancytree.getTree(this.$tree);
    }

    protected getNodeAt(event: { target: EventTarget | null }) {
        return $.ui.fancytree.getNode(event as unknown as Event);
    }

    protected getKeyTarget() {
        return $(this.tree.$container);
    }

    protected focusTree() {
        this.tree.$container.focus();
        this.tree.setFocus(true);
    }

    prepareNode(branch: FBranch, forceLazy = false) {
        const note = branch.getNoteFromCache();

        if (!note) {
            console.warn(`Branch '${branch.branchId}' has no child note '${branch.noteId}'`);
            return null;
        }

        const isFolder = note.isFolder();

        const node: Fancytree.FancytreeNewNode = {
            noteId: note.noteId,
            parentNoteId: branch.parentNoteId,
            branchId: branch.branchId,
            isProtected: note.isProtected,
            noteType: note.type,
            title: this.getTitleHtml(note, branch),
            extraClasses: this.getExtraClasses(note),
            icon: note.getIcon(),
            refKey: note.noteId,
            lazy: true,
            folder: isFolder,
            expanded: !!branch.isExpanded && note.type !== "search",
            subtreeHidden: note.isLabelTruthy("subtreeHidden"),
            key: utils.randomString(12) // this should prevent some "duplicate key" errors
        };

        if (isFolder && node.expanded && !forceLazy) {
            node.children = this.prepareChildren(note);
        }

        return node;
    }

    protected describeNode(node: Fancytree.FancytreeNode, note: FNote, branch: FBranch) {
        node.data.isProtected = note.isProtected;
        node.data.noteType = note.type;
        node.folder = note.isFolder();
        node.icon = note.getIcon();
        node.extraClasses = this.getExtraClasses(note);
        node.title = this.getTitleHtml(note, branch);
    }

    /** Hides `_hidden` by CSS, as the filter of Fancytree cannot leave out a child of the root. */
    protected toggleHiddenNode(isShown: boolean) {
        const [ hiddenNode ] = this.getNodesByNoteId("_hidden") as Fancytree.FancytreeNode[];
        if (hiddenNode?.li) {
            $(hiddenNode.li).toggleClass("hidden-node-is-hidden", !isShown);
        }
    }

    markMenuTarget(node: Fancytree.FancytreeNode | null) {
        this.menuTarget?.classList.remove("fancytree-menu-target");
        this.menuTarget = node?.span;
        this.menuTarget?.classList.add("fancytree-menu-target");
    }

    /** Without `noteIds`, reads the notes that a `#reminder` or a `#due` reaches. */
    protected refreshReminderIcons(noteIds: string[] | null) {
        if (!this.tree) {
            return;
        }
        if (noteIds) {
            for (const node of noteIds.flatMap((noteId) => this.getNodesByNoteId(noteId))) {
                this.refreshReminderIcon(node as Fancytree.FancytreeNode);
            }
            return;
        }
        this.tree.visit((node) => {
            if (hasReminder(froca.getNoteFromCache(node.data.noteId))) {
                this.refreshReminderIcon(node);
            }
        });
    }

    /** Reads the status of the node's reminder icon again, or renders a title without one. */
    private refreshReminderIcon(node: Fancytree.FancytreeNode) {
        const indicator = node.span?.querySelector<HTMLElement>(
            ".fancytree-title .reminder-indicator");
        if (indicator) {
            void readReminderStatus(node.data.noteId, indicator, this.reminderStatuses);
        } else {
            node.renderTitle();
        }
    }
}

function buildEnhanceTitle(reminderStatuses: Map<string, NoteReminderStatus>) {
    const createChildTemplate = document.createElement("span");
    createChildTemplate.className = "tree-item-button tn-icon add-note-button bx bx-plus";
    createChildTemplate.title = t("note_tree.create-child-note");

    return async function enhanceTitle(event: Event,
        data: {
            node: Fancytree.FancytreeNode;
            noteId: string;
        }) {
        const node = data.node;

        if (!node.data.noteId) {
            // if there's "non-note" node, then don't enhance
            // this can happen for e.g. "Load error!" node
            return;
        }

        const note = froca.getNoteFromCache(node.data.noteId);
        if (!note) return;

        // The tree can be built before `desktop.ts` creates the tab manager, which restores the tabs.
        const activeNoteContext = appContext.tabManager?.getActiveContext();

        const $span = $(node.span);

        $span.find(".tree-item-button").remove();
        $span.find(".note-indicator-icon").remove();

        const isHoistedNote = activeNoteContext && activeNoteContext.hoistedNoteId === note.noteId && note.noteId !== "root";

        if (note.hasLabel("workspace") && !isHoistedNote) {
            const $enterWorkspaceButton = $(`<span class="tree-item-button tn-icon enter-workspace-button bx bx-door-open" title="${t("note_tree.hoist-this-note-workspace")}"></span>`).on(
                "click",
                cancelClickPropagation
            );

            $span.append($enterWorkspaceButton);
        }

        if (note.type === "search") {
            const $refreshSearchButton = $(`<span class="tree-item-button tn-icon refresh-search-button bx bx-refresh" title="${t("note_tree.refresh-saved-search-results")}"></span>`).on(
                "click",
                cancelClickPropagation
            );

            $span.append($refreshSearchButton);
        }

        // TODO: Deduplicate with server's notes.ts#getAndValidateParent
        const isSubtreeHidden = note.isLabelTruthy("subtreeHidden");
        if (!["search", "launcher"].includes(note.type)
            && !note.isOptions()
            && !note.isLaunchBarConfig()
            && !note.noteId.startsWith("_help")
            && !isSubtreeHidden
            && !node.extraClasses.includes("spotlighted-node")
        ) {
            const createChildItem = createChildTemplate.cloneNode();
            createChildItem.addEventListener("click", cancelClickPropagation);
            node.span.append(createChildItem);
        }

        if (isHoistedNote) {
            const $unhoistButton = $(`<span class="tree-item-button tn-icon unhoist-button bx bx-door-open" title="${t("note_tree.unhoist")}"></span>`).on("click", cancelClickPropagation);

            $span.append($unhoistButton);
        }

        // Add clone indicator with tooltip if note has multiple parents
        const realParents = note.getRealParentNotes();
        if (realParents.length > 1) {
            const tooltipText = treeService.getCloneIndicatorTooltip(realParents);

            const $cloneIndicator = $(`<span class="note-indicator-icon clone-indicator"></span>`);
            $cloneIndicator.attr("title", tooltipText);
            $span.find(".fancytree-title").append($cloneIndicator);
        }

        // Add shared indicator with tooltip if note is shared
        if (note.isShared()) {
            const shareId = note.getOwnedLabelValue("shareAlias") || note.noteId;
            // Pass no sync host to preserve this tooltip's prior local-origin behavior; the helper
            // still substitutes the loopback origin for the trilium-app:// desktop renderer (#10589).
            const shareUrl = buildShareLink(shareId, undefined);
            const tooltipText = t("note_tree.shared-indicator-tooltip-with-url", { url: shareUrl });

            const $sharedIndicator = $(`<span class="note-indicator-icon shared-indicator"></span>`);
            $sharedIndicator.attr("title", tooltipText);
            $span.find(".fancytree-title").append($sharedIndicator);
        }

        // Add a badge with the number of items if it hides children.
        const count = note.getChildNoteIds().length;
        if (isSubtreeHidden && count > 0) {
            const $badge = $(`<span class="note-indicator-icon subtree-hidden-badge">${count}</span>`);
            $badge.attr("title", t("note_tree.subtree-hidden-tooltip", { count }));
            $span.append($badge);
        }

        if (hasReminder(note)) {
            await addReminderIndicator(node, reminderStatuses);
        }
    };
}

/**
 * Adds the reminder icon after the title of a node whose note has a reminder, in the render of the
 * row, since a later insertion costs a restyle of its own. Until its read answers, the icon shows
 * the last status read for the note, or stays hidden.
 */
async function addReminderIndicator(
    node: Fancytree.FancytreeNode, statuses: Map<string, NoteReminderStatus>
) {
    const { noteId } = node.data;
    const indicator = document.createElement("span");
    showReminderStatus(indicator, statuses.get(noteId));
    node.span.querySelector(".fancytree-title")?.append(indicator);
    await readReminderStatus(noteId, indicator, statuses);
}

/**
 * Reads the status of the note's reminders into its icon and into `statuses`. A note without a
 * status loses the icon; a failed read leaves the icon as it is.
 */
async function readReminderStatus(
    noteId: string, indicator: HTMLElement, statuses: Map<string, NoteReminderStatus>
) {
    const { getReminderStatus } = await loadReminders();
    let status: NoteReminderStatus | null;
    try {
        status = await getReminderStatus(noteId);
    } catch {
        return;
    }
    if (!status) {
        statuses.delete(noteId);
        indicator.remove();
        return;
    }
    statuses.set(noteId, status);
    showReminderStatus(indicator, status);
}

/** Gives the icon the class and the tooltip of `status`; without a status, the icon is hidden. */
function showReminderStatus(indicator: HTMLElement, status: NoteReminderStatus | undefined) {
    const state = status?.status ?? "pending";
    indicator.className = `note-indicator-icon reminder-indicator reminder-${state}`;
    if (status) {
        indicator.title = status.tooltip;
    }
}

/**
 * Tells the drop marker how far it sits from the boundary between two rows, in pixels.
 *
 * dnd5 anchors the marker on the target *title* — its bottom edge for "after", its top edge for
 * "before" — and those are half the row's spare height either side of the boundary the note
 * actually lands on. Left alone, dropping between two notes draws the line in one of two places
 * depending on which of them the pointer is over.
 *
 * Measured rather than written down: the distance is the row height less the title's line box, and
 * both follow whichever family and size the tree font names.
 */
export function publishDropMarkerShift(node: Fancytree.FancytreeNode) {
    const row = node.span;
    const title = row?.querySelector(".fancytree-title");
    if (!row || !title) {
        return;
    }

    const shift = (row.getBoundingClientRect().height - title.getBoundingClientRect().height) / 2;
    // On the body, since the marker is parented there and custom properties inherit; it is also
    // created lazily, so it cannot be relied on to exist when the first note is dragged over.
    document.body.style.setProperty("--tree-drop-marker-shift", `${shift}px`);

    // A drop "after" an expanded note lands before its first child, so the line starts at that
    // child's indent, as it does when the pointer is over the child itself.
    const child = firstChildBelow(node) as Fancytree.FancytreeNode | undefined;
    const childTitle = child?.span?.querySelector(".fancytree-title");
    const indent = childTitle ? childTitle.getBoundingClientRect().left - title.getBoundingClientRect().left : 0;
    document.body.style.setProperty("--tree-drop-marker-indent", `${indent}px`);
}

type ScrollIntoViewFn = (this: Fancytree.FancytreeNode, effects?: boolean | object, options?: object) => JQueryPromise<unknown>;

/**
 * jquery.fancytree's `FancytreeNode.scrollIntoView()` reads `$(this.span).offset().top`, which throws
 * "Cannot read properties of undefined (reading 'top')" for a node that has no DOM markup — e.g. nodes
 * recreated by `load(true)` while rendering is suspended by `batchUpdate()` during a large sync update.
 * Its `isVisible()` guard only checks the ancestors' expanded flags, not the actual markup, and the
 * exception then aborts the whole tab activation (see #10407). Skip the scroll instead, mirroring the
 * library's own early return for invisible nodes; the node gets rendered (and styled as active) by the
 * full `tree.render()` that re-enabling updates triggers anyway.
 */
function patchScrollIntoViewCrash() {
    const { _FancytreeNodeClass } = $.ui.fancytree as Fancytree.FancytreeStatic & {
        _FancytreeNodeClass: { prototype: Fancytree.FancytreeNode };
    };
    const originalScrollIntoView = _FancytreeNodeClass.prototype.scrollIntoView as ScrollIntoViewFn;

    _FancytreeNodeClass.prototype.scrollIntoView = function (this: Fancytree.FancytreeNode, effects?: boolean | object, options?: object) {
        if (!this.span) {
            return $.Deferred().resolveWith(this).promise();
        }

        return originalScrollIntoView.call(this, effects, options);
    };
}

patchScrollIntoViewCrash();
