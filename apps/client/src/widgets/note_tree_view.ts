import type { NoteType } from "@triliumnext/commons";

import { isExperimentalFeatureEnabled } from "../services/experimental_features.js";
import type NoteTreeWidget from "./note_tree.js";

/** What a node of the note tree keeps about its note and its branch. */
export interface NoteNodeData {
    readonly noteId: string;
    readonly branchId: string;
    readonly parentNoteId: string;
    readonly noteType: NoteType;
    readonly isProtected: boolean;
    readonly subtreeHidden: boolean;
}

/**
 * A node of the note tree: the members that the nodes of Fancytree and of `Tree` share. Commands,
 * menus and services take it, so they do not depend on the component that draws the tree.
 */
export interface NoteTreeNode {
    readonly key: string;
    /** HTML, with the prefix of the branch. */
    readonly title: string;
    readonly extraClasses: string;
    readonly data: NoteNodeData;
    readonly parent: NoteTreeNode | null;
    readonly children?: NoteTreeNode[];

    isActive(): boolean;
    isExpanded(): boolean;
    isFolder(): boolean;
    isLoaded(): boolean;
    isSelected(): boolean;
    /** Whether all the parents are expanded. */
    isVisible(): boolean;
    hasFocus(): boolean;

    getChildren(): NoteTreeNode[] | undefined;
    getIndex(): number;
    getNextSibling(): NoteTreeNode | null;
    /** The root of the tree, which has no note, is the parent of the topmost node. */
    getParent(): NoteTreeNode | null;
    getPrevSibling(): NoteTreeNode | null;

    addChildren(children: object[]): unknown;
    load(forceReload?: boolean): PromiseLike<unknown>;
    makeVisible(options?: object): PromiseLike<unknown>;
    remove(): void;
    renderTitle(): void;
    scrollIntoView(isAnimated?: boolean): PromiseLike<unknown>;
    setActive(isActive?: boolean, options?: object): unknown;
    setExpanded(isExpanded?: boolean, options?: object): PromiseLike<unknown>;
    setFocus(isFocused?: boolean): void;
    setSelected(isSelected?: boolean): void;
    sortChildren(compare: (a: NoteTreeNode, b: NoteTreeNode) => number): void;
    visit(visitor: (node: NoteTreeNode) => unknown, includeSelf?: boolean): boolean;
}

/** The members that Fancytree and `Tree` share. */
export interface NoteTreeView {
    options: { activeVisible?: boolean };

    clearFilter(): void;
    enableUpdate(isEnabled: boolean): unknown;
    filterBranches(filter: (node: NoteTreeNode) => boolean): unknown;
    getActiveNode(): NoteTreeNode | null;
    getFocusNode(): NoteTreeNode | null;
    /** The nodes of a note, several if it has clones. */
    getNodesByRef(noteId: string): NoteTreeNode[] | null;
    getRootNode(): NoteTreeNode;
    getSelectedNodes(stopOnParents?: boolean): NoteTreeNode[];
    reactivate(): void;
    reload(source: (object | null | undefined)[]): unknown;
}

export type NoteTreeWidgetClass = new () => NoteTreeWidget;

/** Loads the widget of the note tree: the new one while its experimental feature is on. */
export function loadNoteTree(): Promise<{ default: NoteTreeWidgetClass }> {
    return isExperimentalFeatureEnabled("preact-note-tree")
        ? import("./preact_note_tree.js")
        : import("./fancytree_note_tree.js");
}
