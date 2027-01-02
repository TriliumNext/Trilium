import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";

import { fakeFrames } from "../../../test/dom_events";
import {
    closed, defer, lazy, leaf, leaves, mountTree, type NamedInit, open, ROW_HEIGHT, type TreeScene
} from "../../../test/tree_scene";
import type { TreeNode } from "./tree_model";

const QUIETLY = { noAnimation: true, noEvents: true };

describe("the rows in the page", () => {
    it("are those near the view, in lists as tall as all their rows", () => {
        const scene = mountTree([ open("a", ...leaves(1000)), leaf("z") ]);
        // The first drawing is for a view as tall as the window.
        expect(scene.drawn().length).toBeLessThan(45);
        expect(scene.drawn().slice(0, 3)).toEqual([ "a", "n0", "n1" ]);
        expect(scene.layout.contentHeight).toBe(1002 * ROW_HEIGHT);

        // The view shows 11 rows, with 16 spare ones above and below them, and their parents.
        scene.scrollTo(500 * ROW_HEIGHT);
        expect(scene.drawn())
            .toEqual([ "a", ...leaves(43).map((_, index) => `n${483 + index}`) ]);
        expect(scene.layout.contentHeight).toBe(1002 * ROW_HEIGHT);
        expect(scene.scroller.scrollTop).toBe(500 * ROW_HEIGHT);
        expect(scene.isDrawn("z")).toBe(false);

        scene.scrollTo(1002 * ROW_HEIGHT);
        expect(scene.drawn().at(-1)).toBe("z");
        expect(scene.isDrawn("n900")).toBe(false);
    });

    it("stay for a short scroll, and change before the view reaches the last of them", () => {
        const scene = mountTree(leaves(300));
        scene.scrollTo(100 * ROW_HEIGHT);
        const before = scene.drawn();
        for (const row of [ 110, 90 ]) {
            scene.scrollTo(row * ROW_HEIGHT);
            expect(scene.drawn()).toEqual(before);
            // A change of a row draws the same ones too.
            act(() => scene.find("n100").renderTitle());
            expect(scene.drawn()).toEqual(before);
        }
        const kept = scene.itemOf("n100");
        scene.scrollTo(111 * ROW_HEIGHT);
        expect([ scene.drawn().at(0), scene.drawn().at(-1) ]).toEqual([ "n95", "n137" ]);
        expect(scene.itemOf("n100")).toBe(kept);
    });

    it("include the active, the focused and the dragged row, wherever they are", () => {
        const scene = mountTree(leaves(500), {
            drag: { dragStart: () => true, dragEnter: () => true, dragDrop: () => {} }
        });
        scene.list.focus();
        act(() => scene.find("n2").setActive(true, { noFocus: true, scrollIntoView: false }));
        act(() => scene.find("n4").setFocus());
        scene.drag("dragstart", scene.rowOf("n6"));
        scene.scrollTo(300 * ROW_HEIGHT);
        expect(scene.drawn().slice(0, 4)).toEqual([ "n2", "n4", "n6", "n284" ]);
        expect(scene.rowOf("n300").getBoundingClientRect().top).toBe(0);
        expect(scene.list.getAttribute("aria-activedescendant")).toBe(scene.itemOf("n4")?.id);

        scene.drag("dragend", scene.rowOf("n6"));
        scene.scrollTo(200 * ROW_HEIGHT);
        expect(scene.drawn().slice(0, 3)).toEqual([ "n2", "n4", "n184" ]);
    });

    it("include the parent that closed over the active node, where the keyboard is", async () => {
        const scene = mountTree([ open("a", ...leaves(5)), ...leaves(300, "z") ],
            { hasMotion: true });
        const keyboardRow = () => scene.list.querySelector(
            `#${scene.list.getAttribute("aria-activedescendant")}`);
        act(() => scene.find("n3").setActive());
        act(() => void scene.find("a").setExpanded(false));
        expect(keyboardRow()).toBe(scene.itemOf("a"));
        act(() => scene.tree.focusChanged(true));
        expect(scene.rowOf("a").className).toMatch(/fancytree-focused/);
        await scene.animations[0].finish();
        expect(scene.isDrawn("n3")).toBe(false);
        scene.scrollTo(200 * ROW_HEIGHT);
        expect(scene.drawn().slice(0, 2)).toEqual([ "a", "z183" ]);
        expect(keyboardRow()).toBe(scene.itemOf("a"));
        expect(scene.list.querySelectorAll(".fancytree-focused")).toHaveLength(1);

        // With a branch of its own, the tree has neither the node nor one of its parents.
        act(() => scene.tree.filterBranches(({ data }) => data === "z7"));
        expect(keyboardRow()).toBe(scene.itemOf("z7"));
    });

    it("stay selected out of the page, for the commands that use the selection", () => {
        const scene = mountTree([ open("a", ...leaves(300)), leaf("z") ]);
        act(() => scene.tree.filterBranches(({ data }) => data === "a"));
        act(() => scene.find("n2").setSelected());
        scene.scrollTo(200 * ROW_HEIGHT);
        expect(scene.isDrawn("n2")).toBe(false);
        expect(scene.tree.getSelectedNodes(true)).toEqual([ scene.find("n2") ]);
    });

    it("are there at once when a long folder closes above the end of the tree", () => {
        const scene = mountTree([ open("a", ...leaves(300)), ...leaves(40, "z") ]);
        scene.scrollTo(341 * ROW_HEIGHT);
        act(() => void scene.find("a").setExpanded(false));
        // The browser has not reported the new scroll position yet.
        expect(scene.scroller.scrollTop).toBe(31 * ROW_HEIGHT);
        expect(scene.isDrawn("z30")).toBe(true);
        expect(scene.isDrawn("z39")).toBe(true);
    });

    it("fill the view after it grew, and a tree that was not shown before", () => {
        const scene = mountTree(leaves(500), { viewHeight: 0 });
        scene.resize(2000);
        expect(scene.drawn().length).toBeGreaterThan(51);
        scene.resize(4000);
        expect(scene.drawn()).toHaveLength(101 + 16);
    });

    it("have the most common height, as a theme can make a few rows taller", () => {
        const scene = mountTree(leaves(100));
        for (const row of scene.list.querySelectorAll(".fancytree-node")) {
            scene.layout.rowHeights.set(row, 50);
        }
        scene.layout.rowHeights.set(scene.rowOf("n1"), 90);
        scene.resize();
        const rest = 100 - scene.drawn().length;
        expect(scene.list.style.paddingBottom).toBe(`${rest * 50}px`);

        // Rows without a height, as in a page without its stylesheets, do not count.
        for (const row of scene.list.querySelectorAll(".fancytree-node")) {
            scene.layout.rowHeights.set(row, 0);
        }
        scene.resize();
        expect(scene.list.style.paddingBottom).toBe(`${rest * 50}px`);
    });

    it("keep their places in a page with a CSS zoom", async () => {
        const scene = mountTree([ closed("a", ...leaves(300)), leaf("z") ],
            { zoom: 1.5, hasMotion: true });
        act(() => void scene.find("a").setExpanded());
        expect(scene.animations[0].heights).toEqual([ 0, 360 ]);
        await scene.animations[0].finish();
        scene.scrollTo(200 * ROW_HEIGHT);
        scene.resize();
        expect(scene.layout.contentHeight).toBe(302 * ROW_HEIGHT);
        expect(scene.rowOf("n199").getBoundingClientRect().top).toBe(0);
        scene.scroller.style.paddingTop = "50px";
        await scene.run(() => scene.find("n250").scrollIntoView());
        expect(scene.scroller.scrollTop).toBe(252 * ROW_HEIGHT - 300);
    });

    it("are those of the plain list, after any changes", async () => {
        for (let seed = 1; seed <= 12; seed++) await runRandomChanges(seed);
    });
});

describe("the markup", () => {
    it("has the elements and the classes that Fancytree gives a row", async () => {
        const source = defer<NamedInit[]>();
        const scene = mountTree([
            open("a", closed("a1", leaf("x")), lazy("a2"), leaf("a3")), leaf("b")
        ], {
            options: {
                hasFixedTopLevel: true,
                lazyLoad: () => source.promise,
                describe: ({ data, children }) => ({
                    title: data, icon: "bx bx-note", extraClasses: "type-text",
                    isFolder: children?.length !== 0
                })
            }
        });
        const { list, classesOf } = scene;
        expect(list.className)
            .toBe("tn-tree ui-fancytree fancytree-container fancytree-plain");
        expect(classesOf("a")).toEqual([
            "fancytree-node", "fancytree-expanded", "fancytree-folder", "fancytree-has-children",
            "type-text", "fancytree-exp-e", "fancytree-ico-ef"
        ]);
        expect(classesOf("a1")).toEqual([
            "fancytree-node", "fancytree-folder", "fancytree-has-children", "type-text",
            "fancytree-exp-c", "fancytree-ico-cf"
        ]);
        expect(classesOf("a2")).toEqual([
            "fancytree-node", "fancytree-folder", "fancytree-has-children", "fancytree-lazy",
            "type-text", "fancytree-exp-cd", "fancytree-ico-cf"
        ]);
        expect(classesOf("a3")).toEqual([
            "fancytree-node", "fancytree-lastsib", "type-text", "fancytree-exp-nl",
            "fancytree-ico-c"
        ]);
        expect(scene.itemOf("a3")?.className).toBe("fancytree-lastsib");
        expect(scene.rowOf("a1").innerHTML).toBe(
            `<span role="button" class="fancytree-expander"></span>`
            + `<span role="presentation" class="fancytree-custom-icon bx bx-note"></span>`
            + `<span id="${scene.titleOf("a1").id}" class="fancytree-title">a1</span>`);
        // The top level is always open, so it has no expander.
        expect(scene.rowOf("a").querySelector(".fancytree-expander")).toBeNull();

        act(() => scene.find("a1").setActive());
        act(() => scene.find("a3").setSelected());
        act(() => scene.tree.setMark("fancytree-menu-target", scene.find("b")));
        act(() => void scene.find("a2").load());
        expect(classesOf("a1")).toEqual(expect.arrayContaining(
            [ "fancytree-active", "fancytree-focused" ]));
        expect(classesOf("a3")).toContain("fancytree-selected");
        expect(classesOf("b")).toContain("fancytree-menu-target");
        expect(classesOf("a2")).toContain("fancytree-loading");
        await scene.run(() => source.resolve([]));
        expect(classesOf("a2")).not.toContain("fancytree-loading");
        expect(classesOf("a2")).toContain("fancytree-exp-n");
    });

    it("marks the clones of a node, and those of the active one", () => {
        const scene = mountTree([
            { ...leaf("a"), refKey: "same" }, { ...leaf("b"), refKey: "same" }, leaf("c")
        ]);
        expect(scene.classesOf("a")).toContain("fancytree-clone");
        expect(scene.classesOf("a")).not.toContain("fancytree-active-clone");
        expect(scene.classesOf("c")).not.toContain("fancytree-clone");
        act(() => scene.find("b").setActive());
        expect(scene.classesOf("a")).toContain("fancytree-active-clone");
    });

    it("draws the parents of the only branch that shows around it, with hidden rows", () => {
        const scene = mountTree([ leaf("b"), open("a", leaf("a1"), closed("a2", leaf("x"))) ],
            { renderRowEnd: (node) => node === node.tree.branch && <button /> });
        act(() => scene.tree.filterBranches(({ data }) => data === "a2"));
        expect(scene.drawn()).toEqual([ "a2", "x" ]);
        expect(scene.titleOf("a").textContent).toBe("a");
        expect([ "posinset", "setsize" ].map((name) =>
            scene.itemOf("a")?.getAttribute(`aria-${name}`))).toEqual([ "1", "1" ]);
        expect(scene.list.querySelectorAll("button")).toHaveLength(1);
        expect(scene.list.classList.contains("fancytree-ext-filter-hide")).toBe(true);
        expect(scene.classesOf("a")).toContain("fancytree-submatch");
        expect(scene.classesOf("a")).not.toContain("fancytree-match");
        expect(scene.classesOf("a2")).toEqual(expect.arrayContaining(
            [ "fancytree-match", "fancytree-submatch" ]));
        expect(scene.classesOf("x")).not.toContain("fancytree-submatch");
        expect(scene.rowOf("a2").getBoundingClientRect().top).toBe(0);

        act(() => scene.tree.clearFilter());
        expect(scene.drawn()).toEqual([ "b", "a", "a1", "a2" ]);
        expect(scene.list.querySelectorAll("button")).toHaveLength(0);
        expect(scene.list.classList.contains("fancytree-ext-filter-hide")).toBe(false);
    });

    it("tells assistive technology the place and the state of each row", () => {
        const scene = mountTree([ open("a", leaf("a1"), closed("a2", leaf("x"))), leaf("b") ]);
        const { list, itemOf } = scene;
        const attributes = (name: string) => [
            "role", "aria-level", "aria-posinset", "aria-setsize", "aria-expanded", "aria-selected"
        ].map((attribute) => itemOf(name)?.getAttribute(attribute));
        expect(attributes("a")).toEqual([ "treeitem", "1", "1", "2", "true", "false" ]);
        expect(attributes("a1")).toEqual([ "treeitem", "2", "1", "2", null, "false" ]);
        expect(attributes("a2")).toEqual([ "treeitem", "2", "2", "2", "false", "false" ]);
        expect(itemOf("a2")?.getAttribute("aria-labelledby")).toBe(scene.titleOf("a2").id);
        expect(itemOf("a")?.querySelector("ul")?.getAttribute("role")).toBe("group");
        expect([ list.getAttribute("role"), list.tabIndex ]).toEqual([ "tree", 0 ]);
        expect(list.hasAttribute("aria-activedescendant")).toBe(false);
        act(() => scene.find("a1").setActive(true, { noFocus: true }));
        expect(list.getAttribute("aria-activedescendant")).toBe(itemOf("a1")?.id);
        act(() => scene.find("b").setFocus());
        expect(list.getAttribute("aria-activedescendant")).toBe(itemOf("b")?.id);
    });

    it("takes the title, the end of a row and the tooltip of its icon from the host", () => {
        const renderTitle = vi.fn(({ data }: TreeNode<string>) => <b>{data}</b>);
        const scene = mountTree(leaves(3), {
            renderTitle,
            renderRowEnd: ({ data }) => <button>{data}</button>,
            getIconTitle: (node) => (node.isSelected() ? "Selected" : undefined)
        });
        expect(scene.titleOf("n1").innerHTML).toBe("<b>n1</b>");
        expect(scene.rowOf("n1").lastElementChild?.outerHTML).toBe("<button>n1</button>");
        const icon = scene.partOf("n1", " > .fancytree-custom-icon");
        expect(icon.title).toBe("");

        // A row is drawn again when its content or the tooltip changes, and the others are not.
        renderTitle.mockClear();
        act(() => scene.find("n1").setSelected());
        act(() => scene.find("n2").renderTitle());
        act(() => scene.find("n0").setActive());
        expect(icon.title).toBe("Selected");
        expect(renderTitle.mock.calls.map(([ { data } ]) => data)).toEqual([ "n1", "n2" ]);
    });

    it("gives a title a tooltip only while it is cut off", () => {
        const scene = mountTree(leaves(2));
        const title = scene.titleOf("n1");
        let width = 200;
        Object.defineProperties(title, {
            scrollWidth: { get: () => width }, clientWidth: { value: 100 }
        });
        title.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
        expect(title.title).toBe("n1");
        width = 100;
        title.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
        expect(title.title).toBe("");
    });
});

describe("the mouse and the keyboard", () => {
    const click = (element: Element, type = "click", init: MouseEventInit = {}) =>
        act(() => { element.dispatchEvent(new MouseEvent(type, { bubbles: true, ...init })); });

    it("opens a node by its expander or a double click, and activates it by its row", () => {
        const scene = mountTree([ closed("a", leaf("a1")), leaf("b") ]);
        const expander = scene.partOf("a", " > .fancytree-expander");
        click(expander);
        expect(scene.drawn()).toEqual([ "a", "a1", "b" ]);
        expect(scene.tree.getActiveNode()).toBeNull();
        click(expander, "dblclick");
        expect(scene.find("a").isExpanded()).toBe(true);
        click(scene.titleOf("a"), "dblclick");
        expect(scene.drawn()).toEqual([ "a", "b" ]);
        click(scene.titleOf("b"), "dblclick");
        expect(scene.find("b").isExpanded()).toBe(false);

        click(scene.partOf("b", " > .fancytree-custom-icon"));
        expect(scene.tree.getActiveNode()?.data).toBe("b");
        click(scene.list);
        expect(scene.tree.getActiveNode()?.data).toBe("b");
    });

    it("hands the clicks on a title and an icon to the host", () => {
        const onNodeClick = vi.fn();
        const scene = mountTree([ closed("a", leaf("a1")) ], { onNodeClick });
        click(scene.titleOf("a"));
        click(scene.partOf("a", " > .fancytree-custom-icon"));
        click(scene.partOf("a", " > .fancytree-expander"));
        expect(onNodeClick.mock.calls.map(([ node, target ]) => [ node.data, target ]))
            .toEqual([ [ "a", "title" ], [ "a", "icon" ] ]);
        expect(scene.tree.getActiveNode()).toBeNull();
    });

    it("moves the keyboard to the pressed row, except with the middle button", () => {
        const scene = mountTree(leaves(3));
        click(scene.titleOf("n1"), "mousedown");
        expect(document.activeElement).toBe(scene.list);
        expect(scene.find("n1").hasFocus()).toBe(true);
        expect(scene.list.classList.contains("fancytree-treefocus")).toBe(true);
        click(scene.titleOf("n2"), "mousedown", { button: 1 });
        expect(scene.find("n1").hasFocus()).toBe(true);

        // The list stays the active element while another window has the focus.
        act(() => { scene.list.dispatchEvent(new FocusEvent("focusout", { bubbles: true })); });
        expect(scene.find("n1").hasFocus()).toBe(true);
        act(() => scene.list.blur());
        expect(scene.find("n1").hasFocus()).toBe(false);
        expect(scene.list.classList.contains("fancytree-treefocus")).toBe(false);
        expect(scene.classesOf("n1")).not.toContain("fancytree-focused");
    });

    it("leaves keys with a modifier, unknown ones and those of a field to the others", () => {
        const scene = mountTree(leaves(3), { renderRowEnd: () => <input /> });
        act(() => scene.find("n0").setActive());
        expect(scene.press("ArrowDown").defaultPrevented).toBe(true);
        expect(scene.tree.getActiveNode()?.data).toBe("n1");
        for (const modifier of [ "ctrlKey", "altKey", "metaKey", "shiftKey" ]) {
            expect(scene.press("ArrowDown", { [modifier]: true }).defaultPrevented).toBe(false);
        }
        expect(scene.press("F2").defaultPrevented).toBe(false);
        const event = new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true });
        scene.partOf("n1", " > input").dispatchEvent(event);
        expect(scene.tree.getActiveNode()?.data).toBe("n1");
    });

    it("finds the node of an element until the tree leaves the page", () => {
        const scene = mountTree(leaves(3));
        const title = scene.titleOf("n1");
        expect(scene.tree.getNodeAt(title)).toBe(scene.find("n1"));
        expect(scene.tree.getNodeAt(scene.list)).toBeNull();
        expect(scene.tree.getNodeAt(null)).toBeNull();
        scene.unmount();
        expect(scene.tree.getNodeAt(title)).toBeNull();
        scene.find("n1").renderTitle();
    });
});

describe("a node that opens or closes", () => {
    const hasMotion = true;

    it("slides its list open, over the rows below, and then lets go of its height", async () => {
        const scene = mountTree([ closed("a", ...leaves(5)), leaf("z") ], { hasMotion });
        const { animations } = scene;
        let isSettled = false;
        act(() => void scene.find("a").setExpanded().then(() => { isSettled = true; }));
        expect(animations.map(({ heights }) => heights)).toEqual([ [ 0, 200 ] ]);
        expect(scene.itemOf("a")?.className).toBe("fancytree-animating");
        expect(scene.rowOf("z").getBoundingClientRect().top).toBe(ROW_HEIGHT);

        await animations[0].finish();
        expect([ isSettled, animations[0].isCanceled ]).toEqual([ true, true ]);
        expect(scene.itemOf("a")?.className).toBe("");
        expect(scene.rowOf("z").getBoundingClientRect().top).toBe(6 * ROW_HEIGHT);
    });

    it("keeps its rows while the list closes", async () => {
        const scene = mountTree([ open("a", ...leaves(5)), leaf("z") ], { hasMotion });
        const { animations } = scene;
        const row = scene.itemOf("n3");
        act(() => void scene.find("a").setExpanded(false));
        expect(animations[0].heights).toEqual([ 200, 0 ]);
        expect(scene.itemOf("n3")).toBe(row);
        expect(scene.tree.rows).toHaveLength(2);
        await animations[0].finish();
        expect(scene.drawn()).toEqual([ "a", "z" ]);
    });

    it("turns back from where it is when it is toggled midway", async () => {
        const scene = mountTree([ closed("a", ...leaves(5)), leaf("z") ], { hasMotion });
        const { animations } = scene;
        act(() => void scene.find("a").setExpanded());
        animations[0].moveTo(120);
        act(() => void scene.find("a").setExpanded(false));
        expect(animations[0].isCanceled).toBe(true);
        expect(animations[1].heights).toEqual([ 120, 0 ]);
        await scene.settle();
        expect(scene.isDrawn("n4")).toBe(true);
        animations[1].moveTo(50);
        act(() => void scene.find("a").setExpanded());
        expect(animations[2].heights).toEqual([ 50, 200 ]);
        await animations[2].finish();
        expect(scene.drawn()).toEqual([ "a", ...scene.names().slice(1, -1), "z" ]);
        expect(scene.itemOf("a")?.className).toBe("");
    });

    it("moves a list only as far as the view reaches, with the rows that come into view", () => {
        const scene = mountTree(
            [ ...leaves(100, "y"), closed("a", ...leaves(5000)), ...leaves(300, "z") ],
            { hasMotion });
        scene.scrollTo(100 * ROW_HEIGHT);
        act(() => void scene.find("a").setExpanded());
        // From the lower edge of its row, which is the first in view, to that of the view.
        expect(scene.animations[0].heights).toEqual([ 0, 360 ]);
        expect(scene.isDrawn("n20")).toBe(true);
        expect(scene.isDrawn("z8")).toBe(true);
        expect(scene.drawn().length).toBeLessThan(60);
    });

    it("does not slide out of view, without motion, nor for `noAnimation`", async () => {
        const scene = mountTree([ closed("a", leaf("a1")), ...leaves(100) ], { hasMotion });
        await scene.run(() => scene.find("a").setExpanded(true, { noAnimation: true }));
        document.body.classList.add("motion-disabled");
        await scene.run(() => scene.find("a").setExpanded(false));
        document.body.classList.remove("motion-disabled");
        // The row is still in the page, above the view.
        scene.scrollTo(5 * ROW_HEIGHT);
        expect(scene.isDrawn("a")).toBe(true);
        await scene.run(() => scene.find("a").setExpanded());
        expect(scene.animations).toEqual([]);
        expect(scene.find("a").isExpanded()).toBe(true);
    });
});

describe("the scroll to a row", () => {
    /** The distance of a row from the upper edge of the view, and of its end from the lower one. */
    function edgesOf(scene: TreeScene, name: string) {
        const { top, bottom } = scene.rowOf(name).getBoundingClientRect();
        return [ top, scene.scroller.clientHeight - bottom ];
    }

    it("moves the tree only as far as needed, and keeps the row off the edges", async () => {
        const scene = mountTree(leaves(200));
        const show = (name: string) => scene.run(() => scene.find(name).scrollIntoView());
        await show("n50");
        expect(edgesOf(scene, "n50")).toEqual([ 260, 100 ]);
        const { scrollTop } = scene.scroller;
        await show("n47");
        expect(scene.scroller.scrollTop).toBe(scrollTop);
        await show("n10");
        expect(edgesOf(scene, "n10")).toEqual([ 100, 260 ]);
        await show("n0");
        expect(scene.scroller.scrollTop).toBe(0);
        await show("n199");
        expect(edgesOf(scene, "n199")).toEqual([ 360, 0 ]);

        // A view that is too low for the distance has the row in its middle.
        scene.resize(100);
        await show("n20");
        expect(edgesOf(scene, "n20")).toEqual([ 30, 30 ]);

        // The lower distance is that of the content of the row from the padding of the tree.
        scene.resize(400);
        scene.scroller.style.paddingBottom = "20px";
        for (const row of scene.list.querySelectorAll<HTMLElement>(".fancytree-node")) {
            row.style.paddingTop = row.style.paddingBottom = "3px";
        }
        scene.resize();
        await show("n80");
        expect(edgesOf(scene, "n80")).toEqual([ 246, 114 ]);
    });

    it("reaches a row that was just added below the others", async () => {
        const scene = mountTree([ closed("a", ...leaves(300)), leaf("z") ]);
        await scene.run(async () => {
            void scene.find("a").setExpanded(true, QUIETLY);
            await scene.find("n299").scrollIntoView();
        });
        expect(edgesOf(scene, "n299")).toEqual([ 320, 40 ]);
    });

    it("waits for a tree that does not show yet", async () => {
        const scene = mountTree(leaves(200), { viewHeight: 0 });
        await scene.run(() => scene.find("n100").scrollIntoView());
        expect(scene.scroller.scrollTop).toBe(0);
        scene.resize(400);
        expect(edgesOf(scene, "n100")).toEqual([ 260, 100 ]);
    });

    it("glides there, of a long way only the last part, until something else scrolls", async () => {
        const frames = fakeFrames();
        const scene = mountTree(leaves(500), { hasMotion: true });
        let isSettled = false;
        const glideTo = (name: string) => {
            isSettled = false;
            act(() => void scene.find(name).scrollIntoView(true).then(() => { isSettled = true; }));
        };
        /** Runs the glide to its end, and returns the scroll position after each frame. */
        const runFrames = (limit = 100) => {
            const positions: number[] = [];
            while (frames.isPending && positions.length < limit) {
                frames.step();
                positions.push(scene.scroller.scrollTop);
            }
            return positions;
        };

        glideTo("n300");
        const target = 301 * ROW_HEIGHT - 300;
        const positions = runFrames();
        expect(positions[0]).toBeGreaterThanOrEqual(target - 400);
        expect(positions).toEqual(positions.toSorted((a, b) => a - b));
        expect(positions.at(-1)).toBe(target);
        expect(positions.length).toBeLessThan(30);
        await scene.settle();
        expect(isSettled).toBe(true);

        // A new target on the way, as under a held key, takes over its speed.
        scene.scrollTo(0);
        glideTo("n30");
        const start = runFrames(4);
        glideTo("n32");
        const next = runFrames(1);
        expect(next[0] - start[3]).toBeGreaterThan(0.8 * (start[3] - start[2]));
        runFrames();
        expect(edgesOf(scene, "n32")).toEqual([ 260, 100 ]);
        scene.scrollTo(target);

        // The wheel and a scroll by something else end it where it is.
        for (const interrupt of [
            () => scene.scroller.dispatchEvent(new WheelEvent("wheel")),
            () => { scene.scroller.scrollTop += 30; }
        ]) {
            glideTo("n100");
            runFrames(5);
            const { scrollTop } = scene.scroller;
            act(() => void interrupt());
            runFrames();
            expect(Math.abs(scene.scroller.scrollTop - scrollTop)).toBeLessThanOrEqual(30);
            await scene.settle();
            expect(isSettled).toBe(true);
            scene.scrollTo(target);
        }

        document.body.classList.add("motion-disabled");
        glideTo("n100");
        expect(frames.isPending).toBe(false);
        expect(edgesOf(scene, "n100")).toEqual([ 100, 260 ]);
    });
});

/**
 * Changes a tree and scrolls it at random, and compares the page after each step with the rows of
 * a plain list: every row in view is there, in its place, and the tree is as tall as all the rows.
 * The keyboard is on one of these rows, wherever the focused and the active node are.
 */
async function runRandomChanges(seed: number) {
    const random = makeRandom(seed);
    const pick = <T,>(items: readonly T[]) => items[Math.floor(random() * items.length)];
    let count = 0;
    const makeNodes = (depth: number, size = Math.floor(random() * 12)): NamedInit[] =>
        Array.from({ length: size }, () => {
            const children = depth > 0 ? makeNodes(depth - 1) : [];
            const name = `r${count++}`;
            return {
                ...leaf(name), children, isExpanded: random() < 0.5, isHidden: random() < 0.05
            };
        });
    const scene = mountTree(makeNodes(3, 12));
    const { tree, scroller } = scene;
    const steps: string[] = [];

    const changes: Record<string, () => unknown> = {
        scroll: () => scene.scrollTo(random() * scroller.scrollHeight),
        "scroll a little": () => scene.scrollTo(scroller.scrollTop + (random() - 0.5) * 300),
        resize: () => scene.resize(50 + Math.floor(random() * 700)),
        toggle: () => {
            const node = pick(tree.rows);
            return node?.setExpanded(!node.isExpanded(), QUIETLY);
        },
        activate: () => pick(tree.rows)?.setActive(true, { scrollIntoView: random() < 0.5 }),
        focus: () => pick(tree.rows)?.setFocus(),
        remove: () => pick(tree.rows)?.remove(),
        replace: () => pick(tree.rows)?.setChildren(makeNodes(1)),
        sort: () => pick(tree.rows)?.sortChildren(() => random() - 0.5),
        "show a branch": () => {
            const branch = pick(tree.rows);
            tree.filterBranches((node) => node === branch);
        },
        "show all": () => tree.clearFilter()
    };
    for (let step = 0; step < 60; step++) {
        const name = pick(Object.keys(changes));
        steps.push(name);
        await scene.run(changes[name]);
        checkPage(scene, `seed ${seed}: ${steps.join(", ")}`);
        scene.layout.correctScroll();
        checkPage(scene, `seed ${seed}, after the next frame: ${steps.join(", ")}`);
    }
    scene.unmount();
    scroller.remove();
}

function checkPage(scene: TreeScene, message: string) {
    const { tree, scroller, layout } = scene;
    const expected = listRows(tree.branch ? [ tree.branch ] : tree.rootNode.children ?? [],
        tree.branch).map(({ data }) => data);
    expect(scene.names(), message).toEqual(expected);
    expect(layout.contentHeight, message).toBe(expected.length * ROW_HEIGHT);

    const drawn: string[] = [];
    for (const [ element, { top, height } ] of layout.placeAll()) {
        if (!element.matches(".fancytree-node") || !height) continue;
        const name = element.querySelector(".fancytree-title")?.textContent ?? "";
        expect(top, `${message}: ${name}`).toBe(expected.indexOf(name) * ROW_HEIGHT);
        drawn.push(name);
    }
    const { scrollTop, clientHeight } = scroller;
    const inView = expected.filter((_, row) => (row + 1) * ROW_HEIGHT > scrollTop
        && row * ROW_HEIGHT < scrollTop + clientHeight);
    expect(drawn, message).toEqual(expect.arrayContaining(inView));
    expect(drawn.length, message).toBeLessThan(75);

    const keyboardRow = scene.list.getAttribute("aria-activedescendant");
    const isExpected = expected.length > 0 && !!(tree.focusNode ?? tree.activeNode);
    expect(!!keyboardRow, message).toBe(isExpected);
    if (!keyboardRow) return;
    const title = scene.list.querySelector(`#${keyboardRow} > .fancytree-node .fancytree-title`);
    expect(drawn, message).toContain(title?.textContent);
}

/** The rows by their definition, one node after the other. */
function listRows(nodes: TreeNode<string>[], branch: TreeNode<string> | null) {
    return nodes.flatMap((node): TreeNode<string>[] => {
        if (node.isHidden && node !== branch) return [];
        return [ node, ...node.isExpanded() ? listRows(node.children ?? [], branch) : [] ];
    });
}

/** Mulberry32, so that a failure can run again with its seed. */
function makeRandom(seed: number) {
    let state = seed;
    return () => {
        state = (state + 0x6D2B79F5) | 0;
        let t = Math.imul(state ^ (state >>> 15), 1 | state);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
