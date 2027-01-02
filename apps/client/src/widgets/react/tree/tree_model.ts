/**
 * The state of a tree, without any DOM: the nodes and their order, what is expanded, selected,
 * active and focused, and which nodes show as rows. `TreeView` draws it.
 *
 * Written from scratch for Trilium. The interface follows Fancytree by Martin Wendt, which the note
 * tree used before: the members of `Tree` and `TreeNode` have the names and the meaning of those in
 * Fancytree, limited to what Trilium needs.
 *
 * Fancytree: https://github.com/mar10/fancytree, Copyright (c) 2008-2023 Martin Wendt, MIT license.
 */

/** A node to add to a tree. */
export interface TreeNodeInit<T> {
    /** Identifies the node among its siblings, so that it keeps its state when they load again. */
    id: string;
    data: T;
    /** What the nodes of the same item share, such as the clones of a note. */
    refKey?: string;
    /**
     * Without a value, a node that stays keeps its state, and a new one is closed. Its children
     * do not load again while it is closed.
     */
    isExpanded?: boolean;
    /** Leaves the node and its children out, unless the tree shows only that branch. */
    isHidden?: boolean;
    /** The children, if they are known already. Otherwise `lazyLoad` loads them. */
    children?: TreeNodeInit<T>[];
}

/** What the row of a node shows. */
export interface TreeNodeContent {
    title: string;
    /** The classes of the icon. */
    icon?: string;
    extraClasses?: string;
    /** Whether the node has children to show, and so an expander. */
    isFolder?: boolean;
}

export interface TreeOptions<T> {
    /** The children of a node that is opened for the first time, or loaded again. */
    lazyLoad(node: TreeNode<T>): TreeNodeInit<T>[] | Promise<TreeNodeInit<T>[]>;
    /** Read when a row is first drawn, and again after {@link TreeNode.renderTitle}. */
    describe(node: TreeNode<T>): TreeNodeContent;
    /** Whether the top-level nodes always stay expanded, and have no expander. */
    hasFixedTopLevel?: boolean;
    /** Whether activating a node expands its parents and scrolls to it. On by default. */
    activeVisible?: boolean;
    /** Returns `false` to keep the node from becoming active. */
    beforeActivate?(node: TreeNode<T>): boolean;
    activate?(node: TreeNode<T>): void;
    /** The node was expanded or collapsed. */
    toggle?(node: TreeNode<T>): void;
    /** The node was selected or deselected. */
    select?(node: TreeNode<T>): void;
}

/** What the model needs from the component that draws it. */
export interface TreeRenderer<T> {
    /** Draws the changes, once for all those of a task. */
    requestDraw(): void;
    /** Moves the children of a node that was just toggled in or out. Settles once they rest. */
    animateToggle(node: TreeNode<T>): Promise<void>;
    /** Settles once the row is in view, or at once for a node without a row. */
    scrollToNode(node: TreeNode<T>, isAnimated: boolean): Promise<void>;
    focus(): void;
    getNodeAt(target: EventTarget | null): TreeNode<T> | null;
}

export interface ActivateOptions {
    noEvents?: boolean;
    noFocus?: boolean;
    scrollIntoView?: boolean;
}

export interface ExpandOptions {
    noAnimation?: boolean;
    noEvents?: boolean;
}

export interface MakeVisibleOptions extends ExpandOptions {
    scrollIntoView?: boolean;
}

/** A load that runs. All its callers wait for the answer to the last request. */
interface PendingLoad {
    /** When that request was made, as `Tree.tick()` counts. */
    requestedAt: number;
    done: Promise<void>;
    resolve(): void;
    reject(reason: unknown): void;
}

/** Why children did not load. All the callers that wait for them get the same error. */
interface LoadFailure {
    error: unknown;
}

/** Returns `false` to end the visit, or `"skip"` to leave out the children of the node. */
type Visitor<T> = (node: TreeNode<T>) => unknown;

export class Tree<T = unknown> {
    /** The parent of the top-level nodes. It has no row. */
    readonly rootNode: TreeNode<T>;
    readonly options: TreeOptions<T> & { activeVisible: boolean };
    activeNode: TreeNode<T> | null = null;
    /**
     * Where the keyboard is, or goes back to. It can differ from the active node, as while
     * selecting.
     */
    focusNode: TreeNode<T> | null = null;
    renderer?: TreeRenderer<T>;
    /** The only branch that shows, as set by {@link filterBranches}. */
    branch: TreeNode<T> | null = null;
    /** The classes that one node at a time has, such as the target of a drop. */
    readonly marks = new Map<string, TreeNode<T>>();

    private readonly nodesByRef = new Map<string, TreeNode<T>[]>();
    private readonly selectedNodes = new Set<TreeNode<T>>();
    /** Goes up with each scroll that is requested, and with one of the user. */
    scrollCount = 0;
    /** The nodes that the last press of each keyboard key opened, as the path of their `id`s. */
    readonly openedByKey = new Map<string, Set<string>>();
    private currentRows: TreeNode<T>[] | null = null;
    private time = 0;
    /** The branch that shows, if it is open only for that. */
    private openedBranch: TreeNode<T> | null = null;
    private isFocused = false;
    private isUpdateEnabled = true;

    constructor(options: TreeOptions<T>) {
        this.options = { activeVisible: true, ...options };
        this.rootNode = new TreeNode<T>(this, null, {
            id: "", data: {} as T, isExpanded: true, children: []
        });
    }

    /** Replaces all the nodes. Those that stay keep their state. */
    reload(source: TreeNodeInit<T>[]) {
        this.rootNode.setChildren(source);
    }

    /** Counts the requests of children and the changes of nodes, to tell which came later. */
    tick() { return ++this.time; }

    getRootNode() { return this.rootNode; }
    getActiveNode() { return this.activeNode; }
    getFocusNode() { return this.focusNode && (this.currentNode ?? null); }

    /**
     * The node whose row has the keyboard: the focused node, or else the active one. For a node in
     * a closed folder, it is the closest parent with a row. If there is none, as outside the only
     * branch that shows, it is the node of the first row.
     */
    get currentNode(): TreeNode<T> | undefined {
        const { rows, focusNode, activeNode } = this;
        for (const start of [ focusNode, activeNode ]) {
            for (let node = start; node; node = node.parent) {
                if (rows[node.row] === node) return node;
            }
        }
        return focusNode || activeNode ? rows[0] : undefined;
    }

    /** The nodes of an item, several if it has clones. */
    getNodesByRef(refKey: string) {
        return [ ...this.nodesByRef.get(refKey) ?? [] ];
    }

    /** The selected nodes from top to bottom, without those below another one if asked for. */
    getSelectedNodes(stopOnParents = false) {
        const nodes: TreeNode<T>[] = [];
        if (!this.selectedNodes.size) return nodes;
        this.visit((node) => {
            if (!node.isSelected()) return true;
            nodes.push(node);
            return stopOnParents ? "skip" : true;
        });
        return nodes;
    }

    visit(visitor: Visitor<T>) {
        return this.rootNode.visit(visitor);
    }

    /** Runs `activate` for the active node again. */
    reactivate() {
        const node = this.activeNode;
        if (!node) return;
        this.activeNode = null;
        node.setActive(true, { noFocus: true });
    }

    hasFocus() { return this.isFocused; }

    /** The node whose row contains an element of the page. */
    getNodeAt(target: EventTarget | null) {
        return this.renderer?.getNodeAt(target) ?? null;
    }

    /** Moves the focus of the page into the tree. */
    setFocus() {
        if (!this.isFocused) this.renderer?.focus();
    }

    /** The focus of the page came into the tree or left it. */
    focusChanged(isFocused: boolean) {
        this.isFocused = isFocused;
        if (isFocused) this.focusNode ??= this.activeNode;
        this.changed();
    }

    /** Shows only the branch of the first node that matches, opened. */
    filterBranches(isMatch: (node: TreeNode<T>) => boolean) {
        let match: TreeNode<T> | null = null;
        this.visit((node) => {
            if (isMatch(node)) match = node;
            return !match;
        });
        this.showBranch(match);
    }

    /** Shows all the nodes again. */
    clearFilter() {
        this.showBranch(null);
    }

    private showBranch(branch: TreeNode<T> | null) {
        const previous = this.branch;
        const quietly = { noAnimation: true, noEvents: true };
        if (previous !== branch) {
            void this.openedBranch?.setExpanded(false, quietly);
            this.branch = branch;
            this.openedBranch = null;
            previous?.renderTitle();
            branch?.renderTitle();
            this.structureChanged();
        }
        if (branch && !branch.expanded && !branch.isOpening()) {
            this.openedBranch = branch;
            branch.reportIfFails(branch.setExpanded(true, quietly));
        }
    }

    /** Whether the node is open only because no other branch shows. */
    isOpenedBranch(node: TreeNode<T>) { return this.openedBranch === node; }

    /** Somebody opens or closes the node, which then stays so, whatever shows. */
    releaseBranch(node: TreeNode<T>) {
        if (this.openedBranch === node) this.openedBranch = null;
    }

    /** Puts a class on the row of `node`, and takes it off the row that has it. */
    setMark(className: string, node: TreeNode<T> | null) {
        if ((this.marks.get(className) ?? null) === node) return;
        if (node) {
            this.marks.set(className, node);
        } else {
            this.marks.delete(className);
        }
        this.changed();
    }

    /** The nodes that show, from top to bottom. */
    get rows(): readonly TreeNode<T>[] {
        this.currentRows ??= this.collectRows();
        return this.currentRows;
    }

    private collectRows() {
        const rows: TreeNode<T>[] = [];
        const add = (siblings: readonly TreeNode<T>[], parent: TreeNode<T>) => {
            let count = 0;
            for (const node of siblings) {
                if (node.isHidden && node !== this.branch) continue;
                node.row = rows.length;
                node.position = ++count;
                rows.push(node);
                if (node.expanded && node.children) add(node.children, node);
                node.rowEnd = rows.length;
            }
            parent.shownChildren = count;
        };

        const top = this.branch?.parent ?? this.rootNode;
        add(this.branch ? [ this.branch ] : top.children ?? [], top);
        // The parents of the branch are drawn around it, each as the only child that shows.
        for (let node: TreeNode<T> | null = top; node; node = node.parent) {
            node.row = -1;
            node.rowEnd = rows.length;
            if (this.branch) node.position = node.shownChildren = 1;
        }
        return rows;
    }

    /** The node on the next row, or on the previous one. */
    getRelatedRow(node: TreeNode<T>, step: 1 | -1) {
        const { rows } = this;
        return rows[node.row] === node ? rows[node.row + step] : undefined;
    }

    /**
     * Turns the drawing off while many nodes change, and on again. Returns whether it was on.
     */
    enableUpdate(isEnabled = true) {
        const wasEnabled = this.isUpdateEnabled;
        this.isUpdateEnabled = isEnabled;
        if (isEnabled) this.changed();
        return wasEnabled;
    }

    /** A row looks different. */
    changed() {
        if (this.isUpdateEnabled) this.renderer?.requestDraw();
    }

    /** Rows appeared, went away or moved. */
    structureChanged() {
        this.currentRows = null;
        this.changed();
    }

    /** Whether other nodes show the same item. */
    hasClones(node: TreeNode<T>) {
        return !!node.refKey && (this.nodesByRef.get(node.refKey)?.length ?? 0) > 1;
    }

    addNode(node: TreeNode<T>) {
        if (!node.refKey) return;
        const nodes = this.nodesByRef.get(node.refKey);
        if (nodes) {
            nodes.push(node);
        } else {
            this.nodesByRef.set(node.refKey, [ node ]);
        }
    }

    /** Forgets a node that left the tree. */
    removeNode(node: TreeNode<T>) {
        this.selectedNodes.delete(node);
        if (this.activeNode === node) this.activeNode = null;
        if (this.focusNode === node) this.focusNode = null;
        if (this.branch === node) this.showBranch(null);
        for (const [ className, marked ] of this.marks) {
            if (marked === node) this.marks.delete(className);
        }

        if (!node.refKey) return;
        const nodes = this.nodesByRef.get(node.refKey)?.filter((other) => other !== node);
        if (nodes?.length) {
            this.nodesByRef.set(node.refKey, nodes);
        } else {
            this.nodesByRef.delete(node.refKey);
        }
    }

    isNodeSelected(node: TreeNode<T>) { return this.selectedNodes.has(node); }

    selectNode(node: TreeNode<T>, isSelected: boolean) {
        if (isSelected) {
            this.selectedNodes.add(node);
        } else {
            this.selectedNodes.delete(node);
        }
        this.changed();
    }
}

let lastKey = 0;

export class TreeNode<T = unknown> {
    /** Identifies the node in its tree. */
    readonly key = String(++lastKey);
    readonly id: string;
    readonly refKey?: string;
    data: T;
    expanded: boolean;
    isHidden: boolean;
    /** `undefined` until they are loaded. */
    children: TreeNode<T>[] | undefined;
    /** Raised when the content changed, for the component to draw it again. */
    version = 0;

    // The place of the node, as `Tree.rows` last found it.
    /** The row of the node, or -1 for a parent of the only branch that shows. */
    row = -1;
    /** The row after the last one of the branch. */
    rowEnd = -1;
    /** The place among the siblings that show, from 1. */
    position = 0;
    /** How many children show while the node is expanded. */
    shownChildren = 0;

    private content: TreeNodeContent | undefined;
    /** How the node opens once its children are loaded, as the last call asked for. */
    private opening: ExpandOptions | undefined;
    private pendingLoad: PendingLoad | undefined;
    // When the current children were requested, and when the node opened or closed. The answer to
    // an earlier request, also of a parent, does not change them.
    private childrenTime = 0;
    private expandedTime = 0;
    /** When one of the children was last added, removed or moved. */
    private editedTime = 0;
    /** When a parent was last asked whose answer says nothing of the children. */
    private outdatedTime = 0;
    /** Whether the last answer for a parent left out if the node is open. */
    private keepsState: boolean;
    /** The last load that failed. */
    private failure: LoadFailure | undefined;

    constructor(
        readonly tree: Tree<T>, public parent: TreeNode<T> | null, init: TreeNodeInit<T>
    ) {
        this.id = init.id;
        this.refKey = init.refKey;
        this.data = init.data;
        this.expanded = !!init.isExpanded;
        this.keepsState = init.isExpanded === undefined;
        this.isHidden = !!init.isHidden;
        this.children = init.children?.map((child) => new TreeNode(tree, this, child));
        if (parent) tree.addNode(this);
    }

    // What the row shows

    get title() { return this.getContent().title; }
    get icon() { return this.getContent().icon; }
    get extraClasses() { return this.getContent().extraClasses ?? ""; }
    isFolder() { return !!this.getContent().isFolder; }

    private getContent() {
        this.content ??= this.tree.options.describe(this);
        return this.content;
    }

    /** Draws the title and the icon again with their current content. */
    renderTitle() {
        this.content = undefined;
        this.version++;
        this.tree.changed();
    }

    // The state

    isActive() { return this.tree.activeNode === this; }
    isSelected() { return this.tree.isNodeSelected(this); }
    isExpanded() { return this.expanded; }
    isLoaded() { return !!this.children; }
    isLoading() { return !!this.pendingLoad; }
    /** Whether the node opens once its children are loaded. */
    isOpening() { return !!this.opening; }
    hasFocus() { return this.tree.hasFocus() && this.tree.focusNode === this; }

    /** Whether the node has a row, in view or not. */
    isVisible() {
        const { branch, rootNode } = this.tree;
        for (let node: TreeNode<T> = this; ; node = node.parent) {
            if (node === (branch ?? rootNode)) return true;
            if (node.isHidden || !node.parent?.expanded) return false;
        }
    }

    // The neighbors

    getParent() { return this.parent; }
    getChildren() { return this.children; }
    getIndex() { return this.parent?.children?.indexOf(this) ?? -1; }
    getNextSibling() { return this.getSibling(1); }
    getPrevSibling() { return this.getSibling(-1); }

    private getSibling(step: 1 | -1) {
        const siblings = this.parent?.children ?? [];
        let index = siblings.indexOf(this) + step;
        while (siblings[index]?.isHidden) index += step;
        return siblings[index] ?? null;
    }

    /** From 1 for the top-level nodes. */
    getLevel() {
        let level = 0;
        for (let node = this.parent; node; node = node.parent) level++;
        return level;
    }

    isDescendantOf(other: TreeNode<T>) {
        for (let node = this.parent; node; node = node.parent) {
            if (node === other) return true;
        }
        return false;
    }

    /** Calls `visitor` for the nodes below this one that are loaded, from top to bottom. */
    visit(visitor: Visitor<T>, includeSelf = false): boolean {
        if (includeSelf) {
            const answer = visitor(this);
            if (answer === false) return false;
            if (answer === "skip") return true;
        }
        return (this.children ?? []).every((child) => child.visit(visitor, true));
    }

    // Changes of the state

    setActive(isActive = true, options: ActivateOptions = {}) {
        const { tree } = this;
        const { noEvents = false, noFocus = false, scrollIntoView = true } = options;
        if (this.isActive() === isActive) return;
        if (!isActive) {
            tree.activeNode = null;
            tree.changed();
            return;
        }
        if (!noEvents && tree.options.beforeActivate?.(this) === false) return;

        tree.activeNode = this;
        if (!tree.hasFocus()) tree.focusNode = null;
        tree.changed();
        if (tree.options.activeVisible) void this.makeVisible({ scrollIntoView });
        if (!noFocus) this.setFocus();
        if (!noEvents) tree.options.activate?.(this);
    }

    /** Moves the keyboard to the node, and the focus of the page into the tree. */
    setFocus(isFocused = true) {
        const { tree } = this;
        if (!isFocused) {
            if (tree.focusNode === this) tree.focusNode = null;
        } else {
            tree.focusNode = this;
            void this.makeVisible({ scrollIntoView: false });
            tree.setFocus();
        }
        tree.changed();
    }

    setSelected(isSelected = true) {
        if (this.isSelected() === isSelected) return;
        this.tree.selectNode(this, isSelected);
        this.tree.options.select?.(this);
    }

    /** Settles once the children are loaded and have stopped moving. */
    async setExpanded(isExpanded = true, options: ExpandOptions = {}) {
        const { tree } = this;
        if (!isExpanded && tree.options.hasFixedTopLevel && this.getLevel() === 1) return;
        if (!options.noEvents) tree.releaseBranch(this);
        // A node that was about to open counts as closed from now on.
        if (!isExpanded && this.opening) this.expandedTime = tree.tick();
        this.opening = isExpanded ? options : undefined;
        // An answer for a parent can take the children away again before the node opens.
        while (this.opening && this.parent && !this.children) await this.load();
        // While its children load, the node can close again or leave the tree. Of several calls,
        // the first one opens it, as the last one asked for.
        if (isExpanded && (!this.opening || !this.parent)) return;
        const { noAnimation, noEvents } = this.opening ?? options;
        this.opening = undefined;
        if (this.expanded === isExpanded) return;

        this.expanded = isExpanded;
        this.expandedTime = tree.tick();
        tree.structureChanged();
        if (!noEvents) tree.options.toggle?.(this);
        if (!noAnimation && this.isVisible()) await tree.renderer?.animateToggle(this);
    }

    /** Expands the parents, and scrolls to the node if nothing else scrolled in the meantime. */
    async makeVisible({ scrollIntoView = true, ...options }: MakeVisibleOptions = {}) {
        const { tree } = this;
        const collapsed: TreeNode<T>[] = [];
        const top = tree.branch?.parent;
        if (scrollIntoView) tree.scrollCount++;
        const { scrollCount } = tree;
        for (let node = this.parent; node && node !== top; node = node.parent) {
            if (!node.expanded) collapsed.push(node);
        }
        if (collapsed.length) {
            await Promise.all(collapsed.map((node) => node.setExpanded(true, options)));
        }
        if (scrollIntoView && scrollCount === tree.scrollCount) {
            await this.scrollIntoView(!options.noAnimation);
        }
    }

    async scrollIntoView(isAnimated = false) {
        this.tree.scrollCount++;
        await this.tree.renderer?.scrollToNode(this, isAnimated);
    }

    // Changes of the children

    /**
     * Loads the children if they are not, or again with `forceReload`. They stay until the new ones
     * are there, and a later load, also of a parent, takes the place of one that still runs.
     */
    load(forceReload = false): Promise<void> {
        if (!forceReload && this.children) return Promise.resolve();
        if (!forceReload && this.pendingLoad) return this.pendingLoad.done;

        const source = this.tree.options.lazyLoad(this);
        if (Array.isArray(source)) {
            this.setChildren(source);
            return Promise.resolve();
        }
        const requestedAt = this.tree.tick();
        this.pendingLoad ??= createPendingLoad();
        this.pendingLoad.requestedAt = requestedAt;
        void this.receiveChildren(source, requestedAt);
        this.tree.changed();
        return this.pendingLoad.done;
    }

    private async receiveChildren(source: Promise<TreeNodeInit<T>[]>, requestedAt: number) {
        let children: TreeNodeInit<T>[] = [];
        let failure: LoadFailure | undefined;
        try {
            children = await source;
        } catch (error) {
            failure = { error };
        }
        if (this.pendingLoad?.requestedAt !== requestedAt) return;

        // While its children load, the node can leave the tree, or close and load them later.
        const isEdited = this.editedTime > requestedAt;
        const isOutdated = this.outdatedTime > (failure ? this.childrenTime : requestedAt);
        const isUnused = this.keepsState && !this.opening && !this.expanded
            && (isEdited || isOutdated);
        if (isUnused) this.dropChildren();
        if (failure || !this.parent || isUnused) {
            this.endLoad(failure);
        } else if (isEdited) {
            // The answer does not know of a later change, so it is out of date.
            void this.load(true);
        } else {
            this.setChildren(children, requestedAt);
            if (isOutdated) this.reportIfFails(this.load(true));
        }
    }

    /** Handles the errors of a load or a change that no caller waits for. */
    reportIfFails(change: Promise<unknown>) {
        change.catch((error) => {
            // `endLoad()` reports a failed load once, whoever waits for it.
            if (this.failure && this.failure.error === error) return;
            console.error("A tree node did not change.", error);
        });
    }

    /** Ends a load that was requested up to this time, as a later answer is there. */
    private endLoadUntil(time: number) {
        if (this.pendingLoad && this.pendingLoad.requestedAt <= time) this.endLoad();
    }

    /** Lets the callers of {@link load} go on. After a failure, the node does not open. */
    private endLoad(failure?: LoadFailure) {
        const { pendingLoad } = this;
        this.pendingLoad = undefined;
        this.tree.changed();
        if (failure) {
            console.error("The children of a tree node did not load.", failure.error);
            this.opening = undefined;
            this.failure = failure;
            pendingLoad?.reject(failure.error);
        } else {
            pendingLoad?.resolve();
        }
    }

    /**
     * Replaces the children. A child that stays keeps its node and the state of it, and also what
     * is newer than `requestedAt`: whether it is open, and its own children.
     */
    setChildren(inits: TreeNodeInit<T>[], requestedAt = this.tree.tick()) {
        this.childrenTime = requestedAt;
        this.endLoadUntil(requestedAt);
        const previous = new Map(this.children?.map((child) => [ child.id, child ]));
        this.children = inits.map((init) => {
            const child = previous.get(init.id);
            if (!child) return new TreeNode(this.tree, this, init);
            previous.delete(init.id);
            child.update(init, requestedAt);
            return child;
        });
        for (const child of previous.values()) child.leaveTree();
        this.tree.structureChanged();

        for (const child of this.children) {
            if (!child.expanded || child.children || !child.isFolder()) continue;
            child.reportIfFails(child.load());
        }
    }

    private update(init: TreeNodeInit<T>, requestedAt: number) {
        this.data = init.data;
        this.isHidden = !!init.isHidden;
        this.keepsState = init.isExpanded === undefined;
        if (this.expandedTime < requestedAt && !this.tree.isOpenedBranch(this)) {
            this.expanded = init.isExpanded ?? this.expanded;
        }
        this.renderTitle();
        // The children stay if they are newer, or until the answer to a newer request comes.
        const { pendingLoad } = this;
        const isLoadNewer = !!pendingLoad && pendingLoad.requestedAt > requestedAt;
        if (this.childrenTime > requestedAt) return;
        if (this.keepsState) this.outdatedTime = requestedAt;
        if (this.children && isLoadNewer) return;
        const isEdited = this.editedTime > requestedAt;
        // `setExpanded()` goes on only some promises after the children came.
        const isOpen = this.expanded || !!this.opening && !!this.children;
        if (init.children && !isEdited) {
            this.setChildren(init.children, requestedAt);
        } else if (this.keepsState && pendingLoad) {
            // The children on their way show first, and then load again.
            return;
        } else if (isOpen && (isEdited || !init.isExpanded)) {
            // The answer has older children, or none, as for a node that was closed then.
            this.reportIfFails(this.load(true));
        } else if (!this.awaitsAnswerAfter(requestedAt)) {
            this.dropChildren();
            // A node that is opening asks for its children again.
            this.endLoadUntil(requestedAt);
        }
    }

    /** Lets the node load its children again the next time that it opens. */
    private dropChildren() {
        for (const child of this.children ?? []) child.leaveTree();
        this.children = undefined;
    }

    /** Whether the answer to a request after `time` is still to come, for the node or a parent. */
    private awaitsAnswerAfter(time: number) {
        for (let node: TreeNode<T> | null = this; node; node = node.parent) {
            if (node.pendingLoad && node.pendingLoad.requestedAt > time) return true;
        }
        return false;
    }

    addChildren(inits: TreeNodeInit<T>[]) {
        this.children = [
            ...this.children ?? [], ...inits.map((init) => new TreeNode(this.tree, this, init))
        ];
        this.childrenEdited();
    }

    sortChildren(compare: (a: TreeNode<T>, b: TreeNode<T>) => number) {
        this.children?.sort(compare);
        this.childrenEdited();
    }

    remove() {
        const { parent } = this;
        if (!parent) return;
        parent.children = parent.children?.filter((child) => child !== this);
        this.leaveTree();
        parent.childrenEdited();
    }

    private childrenEdited() {
        this.editedTime = this.tree.tick();
        this.tree.structureChanged();
    }

    private leaveTree() {
        this.parent = null;
        this.tree.removeNode(this);
        for (const child of this.children ?? []) child.leaveTree();
    }
}

function createPendingLoad(): PendingLoad {
    const load = { requestedAt: 0, resolve: () => {}, reject: (_reason: unknown) => {} };
    const done = new Promise<void>((resolve, reject) => Object.assign(load, { resolve, reject }));
    return Object.assign(load, { done });
}
