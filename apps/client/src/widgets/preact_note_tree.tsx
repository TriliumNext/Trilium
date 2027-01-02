import "./preact_note_tree.css";

import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";

import appContext from "../components/app_context.js";
import type FBranch from "../entities/fbranch.js";
import type FNote from "../entities/fnote.js";
import froca from "../services/froca.js";
import { t } from "../services/i18n.js";
import type { NoteReminderStatus } from "../services/reminders.js";
import { buildShareLink } from "../services/share_link.js";
import treeService from "../services/tree.js";
import NoteTreeWidget, { hasReminder, loadReminders } from "./note_tree.js";
import type { NoteNodeData } from "./note_tree_view.js";
import { TREE_CLIPBOARD_TYPE } from "./react/hooks/drag.js";
import { disposeReactWidget, renderReactWidgetAtElement } from "./react/react_utils.jsx";
import { Tree, type TreeNode, type TreeNodeInit } from "./react/tree/tree_model.js";
import TreeView from "./react/tree/TreeView.jsx";

type NoteNode = TreeNode<NoteNodeData>;

/** The note tree as `TreeView` draws it, for the `preact-note-tree` experimental feature. */
export default class PreactNoteTreeWidget extends NoteTreeWidget<TreeNodeInit<NoteNodeData>> {
    protected readonly tree = new Tree<NoteNodeData>({
        hasFixedTopLevel: true,
        lazyLoad: (node) => this.loadChildren(node),
        describe: (node) => this.describeRow(node),
        beforeActivate: (node) => this.canActivate(node),
        activate: (node) => void this.openNote(node),
        toggle: (node) => this.setExpanded(node.data.branchId, node.isExpanded()),
        select: (node) => this.checkSelection(node)
    });
    /** The last reminder status read for each note, which a new sign shows until its own read. */
    private readonly reminderStatuses = new Map<string, NoteReminderStatus>();

    doRender() {
        super.doRender();
        this.$widget.addClass("note-tree");
    }

    protected buildTree() {
        const root = this.prepareRootNode();
        if (root) this.tree.reload([ root ]);

        renderReactWidgetAtElement(this, (
            <TreeView
                tree={this.tree}
                renderTitle={(node) => this.renderTitle(node)}
                renderRowEnd={(node) => this.renderRowEnd(node)}
                getIconTitle={(node) =>
                    (node.isSelected() ? t("tree-context-menu.apply-bulk-actions") : undefined)}
                onNodeClick={(node, target, event) => {
                    if (this.handleClick(node, target, event)) node.setActive();
                }}
                drag={{
                    dragStart: (node, data) => {
                        data.setData(TREE_CLIPBOARD_TYPE, node.data.noteId);
                        return this.startDrag(node, data) as NoteNode[];
                    },
                    dragEnter: (node, data) => this.getDropPlaces(node, data),
                    dragDrop: (node, place, data) => void this.dropOn(node, place, data)
                }}
            />
        ), this.$tree[0]);
    }

    cleanup() {
        super.cleanup();
        disposeReactWidget(this.$tree[0]);
    }

    protected getNodeAt({ target }: { target: EventTarget | null }) {
        return this.tree.getNodeAt(target);
    }

    protected getKeyTarget() {
        return this.$tree.children(".fancytree-container");
    }

    protected focusTree() {
        this.tree.setFocus();
    }

    markMenuTarget(node: NoteNode | null) {
        this.tree.setMark("fancytree-menu-target", node);
    }

    prepareNode(branch: FBranch, forceLazy = false): TreeNodeInit<NoteNodeData> | null {
        const note = branch.getNoteFromCache();
        if (!note) {
            console.warn(`Branch '${branch.branchId}' has no child note '${branch.noteId}'`);
            return null;
        }

        // A saved search runs only once the user opens it, and then stays open.
        const isExpanded = note.type === "search" ? undefined : !!branch.isExpanded;
        return {
            id: branch.branchId,
            refKey: note.noteId,
            data: new LiveNodeData(note, branch),
            isExpanded,
            isHidden: note.noteId === "_hidden",
            children: isExpanded && !forceLazy && note.isFolder()
                ? this.prepareChildren(note) : undefined
        };
    }

    /** What the row of a node shows, read from froca only for the rows that are drawn. */
    private describeRow({ data }: NoteNode) {
        const note = froca.getNoteFromCache(data.noteId);
        const branch = froca.getBranch(data.branchId, true);
        if (!note || !branch) return { title: "" };
        return {
            title: this.getTitleHtml(note, branch),
            icon: note.getIcon(),
            extraClasses: this.getExtraClasses(note),
            isFolder: note.isFolder()
        };
    }

    /** Reads the reminders with the next drawing of the rows. */
    protected refreshReminderIcons(noteIds: string[] | null) {
        if (noteIds) {
            for (const node of noteIds.flatMap((noteId) => this.tree.getNodesByRef(noteId))) {
                node.renderTitle();
            }
        } else {
            this.tree.visit((node) => node.renderTitle());
        }
    }

    private renderTitle({ data, version }: NoteNode): ComponentChildren {
        const note = froca.getNoteFromCache(data.noteId);
        const branch = froca.getBranch(data.branchId, true);
        if (!note) return null;

        const prefix = branch?.prefix ? `${branch.prefix} - ` : "";
        const realParents = note.getRealParentNotes();
        return (
            <>
                {note.isContentAvailable() ? prefix + note.title : (
                    <>
                        {prefix}
                        <span className="protected-title">
                            {t("protected_session.locked_note_title")}
                        </span>
                    </>
                )}
                {realParents.length > 1 && (
                    <span
                        className="note-indicator-icon clone-indicator"
                        title={treeService.getCloneIndicatorTooltip(realParents)}
                    />
                )}
                {note.isShared() && (
                    <span
                        className="note-indicator-icon shared-indicator"
                        title={t("note_tree.shared-indicator-tooltip-with-url", {
                            // Without a sync host, the link is to this instance.
                            url: buildShareLink(
                                note.getOwnedLabelValue("shareAlias") || note.noteId, undefined)
                        })}
                    />
                )}
                {hasReminder(note) && (
                    <ReminderSign
                        noteId={note.noteId} version={version} statuses={this.reminderStatuses}
                    />
                )}
            </>
        );
    }

    private renderRowEnd({ data, extraClasses }: NoteNode): ComponentChildren {
        const note = froca.getNoteFromCache(data.noteId);
        if (!note) return null;

        // The first drawing can come before `desktop.ts` creates the tab manager.
        const hoistedNoteId = appContext.tabManager?.getActiveContext()?.hoistedNoteId;
        const isHoisted = note.noteId === hoistedNoteId && note.noteId !== "root";
        const childCount = note.isLabelTruthy("subtreeHidden") ? note.getChildNoteIds().length : 0;
        return (
            <>
                {note.hasLabel("workspace") && !isHoisted && (
                    <RowButton
                        className="enter-workspace-button bx bx-door-open"
                        title={t("note_tree.hoist-this-note-workspace")}
                    />
                )}
                {note.type === "search" && (
                    <RowButton
                        className="refresh-search-button bx bx-refresh"
                        title={t("note_tree.refresh-saved-search-results")}
                    />
                )}
                {canHaveNewChildren(note) && !extraClasses.includes("spotlighted-node") && (
                    <RowButton
                        className="add-note-button bx bx-plus"
                        title={t("note_tree.create-child-note")}
                    />
                )}
                {isHoisted && (
                    <RowButton
                        className="unhoist-button bx bx-door-open" title={t("note_tree.unhoist")}
                    />
                )}
                {childCount > 0 && (
                    <span
                        className="note-indicator-icon subtree-hidden-badge"
                        title={t("note_tree.subtree-hidden-tooltip", { count: childCount })}
                    >
                        {childCount}
                    </span>
                )}
            </>
        );
    }
}

/** Reads the values from the note itself, so they are never out of date. */
class LiveNodeData implements NoteNodeData {
    readonly noteId: string;
    readonly branchId: string;
    readonly parentNoteId: string;

    constructor(note: FNote, branch: FBranch) {
        this.noteId = note.noteId;
        this.branchId = branch.branchId;
        this.parentNoteId = branch.parentNoteId;
    }

    private get note() { return froca.getNoteFromCache(this.noteId); }
    get noteType() { return this.note?.type ?? "text"; }
    get isProtected() { return !!this.note?.isProtected; }
    get subtreeHidden() { return !!this.note?.isLabelTruthy("subtreeHidden"); }
}

// TODO: Deduplicate with server's notes.ts#getAndValidateParent
function canHaveNewChildren(note: FNote) {
    return ![ "search", "launcher" ].includes(note.type)
        && !note.isOptions()
        && !note.isLaunchBarConfig()
        && !note.noteId.startsWith("_help")
        && !note.isLabelTruthy("subtreeHidden");
}

/** A button at the end of a row. `NoteTreeWidget` runs its action on `mousedown`. */
function RowButton({ className, title }: { className: string; title: string }) {
    return (
        <span
            className={`tree-item-button tn-icon ${className}`}
            title={title}
            onClick={(event) => event.stopPropagation()}
        />
    );
}

interface ReminderSignProps {
    noteId: string;
    /** Reads the status again when it changes. */
    version: number;
    statuses: Map<string, NoteReminderStatus>;
}

/** The sign of a note with a reminder. It stays hidden until a status is known. */
function ReminderSign({ noteId, version, statuses }: ReminderSignProps) {
    const [ status, setStatus ] = useState(statuses.get(noteId));

    useEffect(() => {
        let isCurrent = true;
        void readReminderStatus(noteId).then((newStatus) => {
            if (newStatus) {
                statuses.set(noteId, newStatus);
            } else {
                statuses.delete(noteId);
            }
            if (isCurrent) setStatus(newStatus ?? undefined);
        }, () => {
            // A failed read leaves the sign as it is.
        });
        return () => {
            isCurrent = false;
        };
    }, [ noteId, version, statuses ]);

    return status ? (
        <span
            className={`note-indicator-icon reminder-indicator reminder-${status.status}`}
            title={status.tooltip}
        />
    ) : null;
}

async function readReminderStatus(noteId: string) {
    const { getReminderStatus } = await loadReminders();
    return getReminderStatus(noteId);
}
