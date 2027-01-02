import { describe, expect, it, vi } from "vitest";

import {
    closed, defer, lazy, leaf, makeTree, type NamedInit, open
} from "../../../test/tree_scene";
import { runTreeKey } from "./tree_keys";
import type { Tree, TreeNode, TreeRenderer } from "./tree_model";

const QUIETLY = { noAnimation: true, noEvents: true };

describe("the rows of a tree", () => {
    it("are the nodes whose parents are open, each with its place, without the hidden ones", () => {
        const { tree, find, names } = makeTree([
            open("a", leaf("a1"), { ...leaf("a2"), isHidden: true }, closed("a3", leaf("x"))),
            { ...open("h", leaf("h1")), isHidden: true },
            open("b", open("b1", leaf("b11")))
        ]);
        expect(names()).toEqual([ "a", "a1", "a3", "b", "b1", "b11" ]);

        const places = tree.rows.map(({ row, rowEnd, position, shownChildren }) =>
            [ row, rowEnd, position, shownChildren ]);
        expect(places).toEqual([
            [ 0, 3, 1, 2 ], [ 1, 2, 1, 0 ], [ 2, 3, 2, 0 ],
            [ 3, 6, 2, 1 ], [ 4, 6, 1, 1 ], [ 5, 6, 1, 0 ]
        ]);
        expect([ tree.rootNode.row, tree.rootNode.rowEnd, tree.rootNode.shownChildren ])
            .toEqual([ -1, 6, 2 ]);

        expect(tree.getRelatedRow(find("a3"), 1)?.data).toBe("b");
        expect(tree.getRelatedRow(find("a"), -1)).toBeUndefined();
        expect(tree.getRelatedRow(find("x"), 1)).toBeUndefined();
        expect([ "a1", "a2", "x", "h1", "b11" ].map((name) => find(name).isVisible()))
            .toEqual([ true, false, false, false, true ]);
    });

    it("follow the nodes that open, close, move, appear and go away", async () => {
        const { find, names } = makeTree([ open("a", leaf("a2"), leaf("a1")), leaf("b") ]);
        await find("a").setExpanded(false);
        expect(names()).toEqual([ "a", "b" ]);
        await find("a").setExpanded();
        find("a").sortChildren((x, y) => x.data.localeCompare(y.data));
        expect(names()).toEqual([ "a", "a1", "a2", "b" ]);
        find("a").addChildren([ leaf("a3") ]);
        find("a1").remove();
        expect(names()).toEqual([ "a", "a2", "a3", "b" ]);
    });

    it("know their neighbors, past the hidden siblings", () => {
        const { tree, find } = makeTree([
            open("a", leaf("a1"), { ...leaf("a2"), isHidden: true }, leaf("a3")), leaf("b")
        ]);
        const a1 = find("a1");
        expect(a1.getNextSibling()).toBe(find("a3"));
        expect(find("a3").getPrevSibling()).toBe(a1);
        expect([ a1.getPrevSibling(), find("b").getNextSibling() ]).toEqual([ null, null ]);
        expect([ a1.getIndex(), find("a3").getIndex(), tree.rootNode.getIndex() ])
            .toEqual([ 0, 2, -1 ]);
        expect([ tree.rootNode, find("a"), a1 ].map((node) => node.getLevel()))
            .toEqual([ 0, 1, 2 ]);
        expect(a1.isDescendantOf(find("a"))).toBe(true);
        expect(a1.isDescendantOf(find("b"))).toBe(false);
        expect(a1.isDescendantOf(a1)).toBe(false);
    });

    it("are visited from top to bottom, until an answer ends the visit or skips a branch", () => {
        const { tree, find } = makeTree([ closed("a", leaf("a1"), leaf("a2")), leaf("b") ]);
        const visit = (answers: Record<string, unknown>) => {
            const names: string[] = [];
            const isComplete = tree.visit(({ data }) => {
                names.push(data);
                return answers[data];
            });
            return [ names.join(" "), isComplete ];
        };
        expect(visit({})).toEqual([ "a a1 a2 b", true ]);
        expect(visit({ a: "skip" })).toEqual([ "a b", true ]);
        expect(visit({ a1: false })).toEqual([ "a a1", false ]);

        const names: string[] = [];
        find("a").visit(({ data }) => names.push(data), true);
        expect(names).toEqual([ "a", "a1", "a2" ]);
    });
});

describe("the children of a node", () => {
    it("load once when it first opens, with those of the open nodes below it", async () => {
        const source = defer<NamedInit[]>();
        const lazyLoad = vi.fn(({ data }: { data: string }) =>
            (data === "a" ? source.promise : [ leaf("a11") ]));
        const toggle = vi.fn();
        const { find, names } = makeTree([ lazy("a") ], { lazyLoad, toggle });
        const a = find("a");
        expect([ a.isLoaded(), a.isLoading() ]).toEqual([ false, false ]);

        const opened = Promise.all([ a.setExpanded(), a.setExpanded(), a.load() ]);
        expect([ a.isLoading(), a.isExpanded() ]).toEqual([ true, false ]);
        source.resolve([ { ...lazy("a1"), isExpanded: true }, lazy("a2") ]);
        await opened;
        expect([ a.isLoading(), a.isExpanded(), a.isLoaded() ]).toEqual([ false, true, true ]);
        expect(names()).toEqual([ "a", "a1", "a11", "a2" ]);
        expect(lazyLoad.mock.calls.map(([ node ]) => node.data)).toEqual([ "a", "a1" ]);
        expect(toggle).toHaveBeenCalledExactlyOnceWith(a);

        await a.setExpanded(false);
        await a.setExpanded();
        expect(lazyLoad).toHaveBeenCalledTimes(2);
        expect(toggle).toHaveBeenCalledTimes(3);
    });

    it("stay while they load again, and the last load wins", async () => {
        const loads: ReturnType<typeof defer<NamedInit[]>>[] = [];
        let knownChildren: NamedInit[] | undefined;
        const { find, names } = makeTree([ open("a", leaf("a1")) ], {
            lazyLoad: () => {
                if (knownChildren) return knownChildren;
                const load = defer<NamedInit[]>();
                loads.push(load);
                return load.promise;
            }
        });
        const first = find("a").load(true);
        const second = find("a").load(true);
        loads[0].resolve([ leaf("old") ]);
        await loads[0].promise;
        expect(names()).toEqual([ "a", "a1" ]);
        loads[1].resolve([ leaf("new") ]);
        await Promise.all([ first, second ]);
        expect(names()).toEqual([ "a", "new" ]);

        // Children that are there at once win over those that are on their way.
        const third = find("a").load(true);
        knownChildren = [ leaf("known") ];
        await find("a").load(true);
        loads[2].resolve([ leaf("older") ]);
        await third;
        expect(names()).toEqual([ "a", "known" ]);
    });

    it("stay closed when the node was closed before they came", async () => {
        const sources = [ "p", "q" ].map((name) => [ name, defer<NamedInit[]>() ] as const);
        const toggle = vi.fn();
        const { tree, find, names } = makeTree([ open("a", lazy("p"), lazy("q")) ],
            { lazyLoad: ({ data }) => new Map(sources).get(data)?.promise ?? [], toggle });
        tree.filterBranches(({ data }) => data === "p");
        tree.clearFilter();
        const closed = find("q").setExpanded();
        void find("q").setExpanded(false);
        for (const [ name, source ] of sources) source.resolve([ leaf(`${name}1`) ]);
        await closed;
        expect([ find("p").isLoaded(), find("q").isLoaded() ]).toEqual([ true, true ]);
        expect(names()).toEqual([ "a", "p", "q" ]);
        expect(toggle).not.toHaveBeenCalled();
    });

    it("show when the node was closed and opened again before they came", async () => {
        const source = defer<NamedInit[]>();
        const toggle = vi.fn();
        const { find, names } = makeTree([ lazy("a") ], { lazyLoad: () => source.promise, toggle });
        const opened = [ true, false, true ].map((isOpen) => find("a").setExpanded(isOpen));
        source.resolve([ leaf("a1") ]);
        await Promise.all(opened);
        expect(names()).toEqual([ "a", "a1" ]);
        expect(toggle).toHaveBeenCalledOnce();
    });

    it("can load again after a load that failed", async () => {
        const answers = [ Promise.reject(new Error("offline")), Promise.resolve([ leaf("a1") ]) ];
        const { find, names } = makeTree([ lazy("a") ], {
            lazyLoad: () => answers.shift() ?? []
        });
        await expect(find("a").setExpanded()).rejects.toThrow("offline");
        expect([ find("a").isLoading(), find("a").isExpanded() ]).toEqual([ false, false ]);
        await find("a").setExpanded();
        expect(names()).toEqual([ "a", "a1" ]);
    });

    it("are dropped when the node leaves the tree before they come", async () => {
        const source = defer<NamedInit[]>();
        const { tree, find } = makeTree([ lazy("a"), leaf("b") ],
            { lazyLoad: () => source.promise });
        const a = find("a");
        const loaded = a.load();
        a.remove();
        source.resolve([ leaf("a1") ]);
        await loaded;
        expect(a.isLoaded()).toBe(false);
        expect(tree.getNodesByRef("a1")).toEqual([]);
    });

    it("keep their nodes and state when they are replaced, and the others leave the tree", () => {
        const { tree, find, names } = makeTree([
            open("a", closed("a1", leaf("x")), leaf("a2"), leaf("a3"))
        ]);
        const [ a1, a2, a3 ] = [ find("a1"), find("a2"), find("a3") ];
        a1.setActive();
        a2.setSelected();
        a3.setSelected();
        tree.setMark("mark", a3);

        find("a").setChildren([ leaf("a4"), open("a1", leaf("y")), leaf("a2") ]);
        expect(names()).toEqual([ "a", "a4", "a1", "y", "a2" ]);
        expect([ find("a1"), find("a2") ]).toEqual([ a1, a2 ]);
        expect([ a1.isActive(), a2.isSelected(), a3.isSelected() ]).toEqual([ true, true, false ]);
        expect(tree.getSelectedNodes()).toEqual([ a2 ]);
        expect([ a3.parent, tree.marks.size ]).toEqual([ null, 0 ]);
        expect([ "x", "a3", "a1" ].map((name) => tree.getNodesByRef(name).length))
            .toEqual([ 0, 0, 1 ]);

        // A node that closed in the meantime loads its children again, and one can become hidden.
        find("a").setChildren([ lazy("a1"), { ...leaf("a2"), isHidden: true } ]);
        expect(names()).toEqual([ "a", "a1" ]);
        expect([ a1.isLoaded(), tree.getNodesByRef("y") ]).toEqual([ false, [] ]);

        find("a").setChildren([]);
        expect([ tree.getActiveNode(), tree.getFocusNode() ]).toEqual([ null, null ]);
    });
});

describe("the state of a tree", () => {
    it("activates a node, opens its parents and scrolls to it", async () => {
        const calls: string[] = [];
        const { tree, find, names } = makeTree([ closed("a", closed("a1", leaf("a11"))) ], {
            beforeActivate: ({ data }) => {
                calls.push(`before ${data}`);
                return data !== "a1";
            },
            activate: ({ data }) => calls.push(`activate ${data}`)
        });
        const renderer = draw(tree);

        find("a1").setActive();
        expect(tree.getActiveNode()).toBeNull();
        find("a11").setActive();
        expect(calls).toEqual([ "before a1", "before a11", "activate a11" ]);
        expect([ tree.getActiveNode(), tree.getFocusNode() ])
            .toEqual([ find("a11"), find("a11") ]);
        expect(names()).toEqual([ "a", "a1", "a11" ]);
        expect(renderer.focus).toHaveBeenCalledOnce();
        await vi.waitFor(() => expect(renderer.scrollToNode)
            .toHaveBeenCalledExactlyOnceWith(find("a11"), true));
        // Only the outermost of the parents had a row to slide its children from.
        expect(renderer.animateToggle).toHaveBeenCalledExactlyOnceWith(find("a"));

        // Nothing changes for the active node, until `reactivate()` opens it again.
        find("a11").setActive();
        expect(calls).toHaveLength(3);
        tree.reactivate();
        expect(calls.slice(3)).toEqual([ "before a11", "activate a11" ]);
        find("a11").setActive(false);
        expect(tree.getActiveNode()).toBeNull();
        tree.reactivate();
        expect(calls).toHaveLength(5);
    });

    it("leaves out what the options of an activation turn off", async () => {
        const activate = vi.fn();
        const { tree, find, names } = makeTree([ closed("a", leaf("a1")), leaf("b") ],
            { activate, beforeActivate: () => false });
        const renderer = draw(tree);
        find("b").setActive(true, { noEvents: true, noFocus: true, scrollIntoView: false });
        expect(tree.getActiveNode()).toBe(find("b"));
        expect(tree.getFocusNode()).toBeNull();
        expect(activate).not.toHaveBeenCalled();

        tree.options.activeVisible = false;
        find("a1").setActive(true, { noEvents: true, noFocus: true });
        await Promise.resolve();
        expect(names()).toEqual([ "a", "b" ]);
        expect(renderer.scrollToNode).not.toHaveBeenCalled();
        expect(renderer.focus).not.toHaveBeenCalled();
    });

    it("keeps the keyboard on its node while the focus is away, and then on the active one", () => {
        const { tree, find } = makeTree([ leaf("a"), leaf("b"), leaf("c") ]);
        draw(tree);
        tree.focusChanged(true);
        find("a").setFocus();
        find("b").setActive(true, { noFocus: true });
        expect(tree.getFocusNode()).toBe(find("a"));
        expect([ find("a").hasFocus(), find("b").hasFocus() ]).toEqual([ true, false ]);

        tree.focusChanged(false);
        expect(find("a").hasFocus()).toBe(false);
        tree.focusChanged(true);
        expect(find("a").hasFocus()).toBe(true);

        // Another note opened in the meantime.
        tree.focusChanged(false);
        find("c").setActive(true, { noFocus: true });
        tree.focusChanged(true);
        expect(find("c").hasFocus()).toBe(true);
        find("a").setFocus(false);
        expect(tree.getFocusNode()).toBe(find("c"));
        find("c").setFocus(false);
        expect(tree.getFocusNode()).toBeNull();
    });

    it("opens the parents of a node that gets the keyboard", () => {
        const { find, names } = makeTree([ closed("a", leaf("a1")) ]);
        find("a1").setFocus();
        expect(names()).toEqual([ "a", "a1" ]);
    });

    it("selects nodes, and reports them from top to bottom", () => {
        const select = vi.fn();
        const { tree, find } = makeTree([ closed("a", leaf("a1")), leaf("b") ], { select });
        for (const name of [ "b", "a1", "a", "a" ]) find(name).setSelected();
        expect(select.mock.calls.map(([ node ]) => node.data)).toEqual([ "b", "a1", "a" ]);
        const namesOf = (nodes: TreeNode<string>[]) => nodes.map(({ data }) => data);
        expect(namesOf(tree.getSelectedNodes())).toEqual([ "a", "a1", "b" ]);
        expect(namesOf(tree.getSelectedNodes(true))).toEqual([ "a", "b" ]);

        find("a").setSelected(false);
        expect(select).toHaveBeenCalledTimes(4);
        find("b").remove();
        expect(namesOf(tree.getSelectedNodes(true))).toEqual([ "a1" ]);
    });

    it("knows the nodes of an item, such as the clones of a note", () => {
        const { tree, find } = makeTree([
            { ...leaf("a"), refKey: "same" }, { ...leaf("b"), refKey: "same" }, leaf("c")
        ]);
        expect(tree.getNodesByRef("same")).toEqual([ find("a"), find("b") ]);
        expect([ "a", "b", "c" ].map((name) => tree.hasClones(find(name))))
            .toEqual([ true, true, false ]);
        find("a").remove();
        expect(tree.hasClones(find("b"))).toBe(false);
        expect(tree.getNodesByRef("same")).toEqual([ find("b") ]);
    });

    it("keeps the top level open for `hasFixedTopLevel`", async () => {
        const { find, names } = makeTree([ open("a", open("a1", leaf("x"))) ],
            { hasFixedTopLevel: true });
        await find("a").setExpanded(false);
        await find("a1").setExpanded(false);
        expect(names()).toEqual([ "a", "a1" ]);
    });
});

describe("a tree that shows one branch", () => {
    const nodes = () => [ open("a", closed("a1", leaf("x")), leaf("a2")), leaf("b") ];

    it("lists only the rows of the branch, opened, and closes it again with the filter", () => {
        const { tree, find, names } = makeTree(nodes());
        tree.filterBranches(({ data }) => data.startsWith("a1"));
        expect(tree.branch).toBe(find("a1"));
        expect(names()).toEqual([ "a1", "x" ]);
        expect([ find("a"), tree.rootNode ].map(({ row, rowEnd }) => [ row, rowEnd ]))
            .toEqual([ [ -1, 2 ], [ -1, 2 ] ]);
        expect([ "a", "a1", "x", "a2" ].map((name) => find(name).isVisible()))
            .toEqual([ false, true, true, false ]);

        tree.clearFilter();
        expect(names()).toEqual([ "a", "a1", "a2", "b" ]);

        // A branch that was open stays open.
        tree.filterBranches(({ data }) => data === "a");
        tree.clearFilter();
        expect(find("a").isExpanded()).toBe(true);
    });

    it("opens a branch that closed in the meantime when the same filter runs again", () => {
        const { tree, find, names } = makeTree(nodes());
        const filter = () => tree.filterBranches(({ data }) => data === "a1");
        filter();
        void find("a1").setExpanded(false, QUIETLY);
        filter();
        expect(names()).toEqual([ "a1", "x" ]);
        filter();
        tree.clearFilter();
        expect(names()).toEqual([ "a", "a1", "a2", "b" ]);
    });

    it("does not open the parents around the branch for a node in it", async () => {
        const toggle = vi.fn();
        const nodes = [ closed("a", closed("a1", leaf("x"))) ];
        const { tree, find, names } = makeTree(nodes, { toggle });
        tree.filterBranches(({ data }) => data === "a1");
        await find("x").makeVisible();
        expect(toggle).not.toHaveBeenCalled();
        tree.clearFilter();
        expect(names()).toEqual([ "a" ]);
    });

    it("shows a hidden branch, and everything again once the branch is gone", () => {
        const { tree, find, names } = makeTree([
            leaf("a"), { ...closed("h", leaf("h1")), isHidden: true }
        ]);
        tree.filterBranches(({ data }) => data === "h");
        expect(names()).toEqual([ "h", "h1" ]);
        find("h").remove();
        expect([ tree.branch, names() ]).toEqual([ null, [ "a" ] ]);
        tree.filterBranches(() => false);
        expect(names()).toEqual([ "a" ]);
    });
});

describe("the drawing of a tree", () => {
    it("is asked for by each change, except while it is turned off", () => {
        const { tree, find } = makeTree([ leaf("a"), leaf("b") ]);
        const { requestDraw } = draw(tree);
        const changes: (() => void)[] = [
            () => find("a").renderTitle(), () => find("a").setSelected(),
            () => tree.setMark("mark", find("a")), () => tree.focusChanged(true),
            () => find("b").setActive(true, { noFocus: true }), () => find("a").remove()
        ];
        for (const [ index, change ] of changes.entries()) {
            requestDraw.mockClear();
            change();
            expect(requestDraw, `change ${index}`).toHaveBeenCalled();
        }

        requestDraw.mockClear();
        expect(tree.enableUpdate(false)).toBe(true);
        find("b").renderTitle();
        expect(requestDraw).not.toHaveBeenCalled();
        expect(tree.enableUpdate()).toBe(false);
        expect(requestDraw).toHaveBeenCalledOnce();
    });

    it("describes a row when it is first read, and again after renderTitle()", () => {
        const describe = vi.fn(({ data }: { data: string }) => ({ title: data.toUpperCase() }));
        const { find } = makeTree([ leaf("a"), leaf("b") ], { describe });
        expect(describe).not.toHaveBeenCalled();
        const a = find("a");
        expect([ a.title, a.icon, a.extraClasses, a.isFolder() ])
            .toEqual([ "A", undefined, "", false ]);
        expect(describe).toHaveBeenCalledTimes(1);

        const { version } = a;
        a.data = "c";
        expect(a.title).toBe("A");
        a.renderTitle();
        expect(a.title).toBe("C");
        expect(a.version).toBeGreaterThan(version);
    });

    it("has each mark on one node at a time", () => {
        const { tree, find } = makeTree([ leaf("a"), leaf("b") ]);
        const { requestDraw } = draw(tree);
        tree.setMark("target", find("a"));
        tree.setMark("target", find("b"));
        expect([ ...tree.marks ]).toEqual([ [ "target", find("b") ] ]);
        requestDraw.mockClear();
        tree.setMark("target", find("b"));
        expect(requestDraw).not.toHaveBeenCalled();
        tree.setMark("target", null);
        expect(tree.marks.size).toBe(0);
    });
});

describe("the keys of a tree", () => {
    /** Presses keys one after the other, and returns the active node after each. */
    function press(tree: Tree<string>, ...keys: string[]) {
        return keys.map((key) => {
            expect(runTreeKey(tree, key), key).toBe(true);
            return tree.getActiveNode()?.data;
        });
    }

    it("move through the rows", () => {
        const { tree } = makeTree([ open("a", leaf("a1")), leaf("b"), closed("c", leaf("c1")) ]);
        expect(press(tree, "ArrowDown", "ArrowDown", "ArrowDown", "ArrowDown", "ArrowUp"))
            .toEqual([ "a1", "b", "c", "c", "b" ]);
        expect(press(tree, "Home", "ArrowUp", "End")).toEqual([ "a", "a", "c" ]);
    });

    it("open and close a node, and go to its children and its parent", async () => {
        const { tree, find } = makeTree([ open("a", closed("a1", leaf("x")), leaf("a2")) ]);
        find("a1").setActive();
        expect(press(tree, "ArrowRight")).toEqual([ "a1" ]);
        expect(find("a1").isExpanded()).toBe(true);
        expect(press(tree, "ArrowRight", "ArrowRight", "ArrowLeft")).toEqual([ "x", "x", "a1" ]);
        expect(press(tree, "ArrowLeft")).toEqual([ "a1" ]);
        expect(find("a1").isExpanded()).toBe(false);
        expect(press(tree, "+")).toEqual([ "a1" ]);
        expect(find("a1").isExpanded()).toBe(true);
        expect(press(tree, "-", "Backspace")).toEqual([ "a1", "a" ]);
        expect(find("a1").isExpanded()).toBe(false);
        expect(press(tree, "Backspace")).toEqual([ "a" ]);
    });

    it("go from an open node without children to its parent", () => {
        const { tree, find } = makeTree([ open("a", open("a1"), leaf("a2")) ]);
        find("a1").setActive();
        expect(press(tree, "ArrowRight", "ArrowLeft")).toEqual([ "a1", "a" ]);
    });

    it("do not open a leaf, nor leave the branch that shows", () => {
        const lazyLoad = vi.fn(() => []);
        const { tree, find } = makeTree([ open("a", open("a1", leaf("x"))) ], { lazyLoad });
        tree.filterBranches(({ data }) => data === "a1");
        find("x").setActive();
        press(tree, "ArrowRight", "=");
        expect(find("x").isExpanded()).toBe(false);
        expect(lazyLoad).not.toHaveBeenCalled();
        expect(press(tree, "Backspace", "Backspace", "ArrowUp", "Home"))
            .toEqual([ "a1", "a1", "a1", "a1" ]);
    });

    it("start from the parent that closed over their node, which stays active", () => {
        const { tree, find } = makeTree(
            [ leaf("first"), open("a", open("a1", leaf("x"))), leaf("b") ]);
        find("x").setActive();
        void find("a").setExpanded(false);
        expect(tree.getActiveNode()).toBe(find("x"));
        expect(tree.getFocusNode()).toBe(find("a"));
        expect(press(tree, "ArrowDown")).toEqual([ "b" ]);

        // Open again, the keys are back on the node.
        find("x").setFocus();
        void find("a").setExpanded(false);
        void find("a").setExpanded();
        expect(tree.getFocusNode()).toBe(find("x"));
    });

    it("start in the branch that shows, not on a node outside it", () => {
        const { tree, find } = makeTree([ leaf("x"), open("b", leaf("b1"), leaf("b2")) ]);
        const hoist = () => tree.filterBranches(({ data }) => data === "b");
        find("b1").setActive();
        find("x").setFocus();
        hoist();
        expect(press(tree, "Enter", "ArrowDown")).toEqual([ "b1", "b2" ]);

        tree.clearFilter();
        find("x").setActive();
        hoist();
        expect(press(tree, "ArrowDown")).toEqual([ "b1" ]);
    });

    it("start from the focused node, which Enter and the space bar activate", () => {
        const { tree, find } = makeTree([ leaf("a"), leaf("b"), leaf("c") ]);
        find("a").setActive();
        find("b").setFocus();
        expect(press(tree, "Enter")).toEqual([ "b" ]);
        find("c").setFocus();
        expect(press(tree, " ")).toEqual([ "c" ]);
        find("a").setFocus();
        expect(press(tree, "ArrowDown")).toEqual([ "b" ]);
        // Without a focused node, from the active one.
        find("b").setFocus(false);
        expect(press(tree, "ArrowDown")).toEqual([ "c" ]);
        expect(runTreeKey(tree, "Escape")).toBe(false);
        expect(runTreeKey(makeTree([]).tree, "ArrowDown")).toBe(false);
    });
});

/** Gives the tree a renderer that records its calls. */
function draw(tree: Tree<string>) {
    const renderer = {
        requestDraw: vi.fn<TreeRenderer<string>["requestDraw"]>(),
        animateToggle: vi.fn<TreeRenderer<string>["animateToggle"]>(async () => {}),
        scrollToNode: vi.fn<TreeRenderer<string>["scrollToNode"]>(async () => {}),
        focus: vi.fn<TreeRenderer<string>["focus"]>(),
        getNodeAt: () => null
    };
    tree.renderer = renderer;
    return renderer;
}
