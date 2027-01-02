import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";

import {
    closed, defer, lazy, leaf, leaves, mountTree, type NamedInit, open, ROW_HEIGHT,
    type SceneOptions, type TreeScene
} from "../../../test/tree_scene";
import type { DropPlace, TreeDragOptions } from "./tree_drag";

const MARKS = {
    before: [ "fancytree-drop-target", "fancytree-drop-before" ],
    after: [ "fancytree-drop-target", "fancytree-drop-after" ],
    over: [ "fancytree-drop-target", "fancytree-drop-accept" ]
};

describe("dragging the nodes of a tree", () => {
    it("drops a node before, after or into another one, by the place of the pointer", () => {
        for (const [ offset, place ] of [
            [ 2, "before" ], [ 10, "before" ], [ 11, "over" ], [ 29, "over" ], [ 31, "after" ]
        ] as const) {
            const { scene, dragStart, dragEnter, dragDrop } = mountDrag(leaves(5));
            const data = new DataTransfer();
            const onPageDrag = vi.fn();
            for (const type of [ "dragover", "drop" ]) {
                document.body.addEventListener(type, onPageDrag, { once: true });
            }
            expect(scene.drag("dragstart", scene.titleOf("n0"), { data }).defaultPrevented)
                .toBe(false);
            expect(dragStart).toHaveBeenCalledExactlyOnceWith(scene.find("n0"), data);

            const over = hover(scene, "n3", offset, { data });
            expect(over.defaultPrevented).toBe(true);
            expect(marksOf(scene, "n3"), `${offset} px`).toEqual(MARKS[place]);
            hover(scene, "n3", offset, { data });
            expect(dragEnter).toHaveBeenCalledExactlyOnceWith(scene.find("n3"), data);

            expect(scene.drag("drop", scene.titleOf("n3"), { data }).defaultPrevented).toBe(true);
            expect(dragDrop).toHaveBeenCalledExactlyOnceWith(scene.find("n3"), place, data);
            expect([ marksOf(scene, "n3"), getMarker(scene) ]).toEqual([ [], null ]);
            // The drop zones of the page leave it to the tree.
            expect(onPageDrag).not.toHaveBeenCalled();
            for (const type of [ "dragover", "drop" ]) {
                document.body.removeEventListener(type, onPageDrag);
            }
        }
    });

    it("has a place before or after a row for each half where it takes no drop", () => {
        const { scene } = mountDrag(leaves(5), { dragEnter: () => [ "before", "after" ] });
        scene.drag("dragstart", scene.rowOf("n0"));
        hover(scene, "n3", 20);
        expect(marksOf(scene, "n3")).toEqual(MARKS.before);
        hover(scene, "n3", 21);
        expect(marksOf(scene, "n3")).toEqual(MARKS.after);
    });

    it("refuses what the host refuses, the node itself and the places that change nothing", () => {
        const nodes = [ open("a", leaf("a1"), leaf("a2"), leaf("a3")), leaf("b"), leaf("c") ];
        const { scene, dragEnter, dragDrop } = mountDrag(nodes, {
            dragEnter: ({ data }) => data !== "c"
        });
        const isRefused = (name: string, offset: number) => {
            const isPrevented = hover(scene, name, offset).defaultPrevented;
            expect(!!getMarker(scene)).toBe(isPrevented);
            expect(marksOf(scene, name).length > 0).toBe(isPrevented);
            return !isPrevented;
        };

        scene.drag("dragstart", scene.rowOf("a2"));
        expect([ 2, 20, 38 ].map((offset) => isRefused("a2", offset)))
            .toEqual([ true, true, true ]);
        // Before the next sibling, and after the previous one.
        expect([ 2, 20, 38 ].map((offset) => isRefused("a3", offset)))
            .toEqual([ true, false, false ]);
        expect([ 2, 20, 38 ].map((offset) => isRefused("a1", offset)))
            .toEqual([ false, false, true ]);
        expect(isRefused("a", 20)).toBe(false);
        expect(isRefused("c", 20)).toBe(true);
        scene.drag("drop", scene.rowOf("c"));
        expect(dragDrop).not.toHaveBeenCalled();
        scene.drag("dragend", scene.rowOf("a2"));

        // The last child of a node is there already, and a node does not go into its own branch.
        scene.drag("dragstart", scene.rowOf("a3"));
        expect(isRefused("a", 20)).toBe(true);
        scene.drag("dragend", scene.rowOf("a3"));
        scene.drag("dragstart", scene.rowOf("a"));
        dragEnter.mockClear();
        expect(isRefused("a1", 20)).toBe(true);
        expect(dragEnter).not.toHaveBeenCalled();
    });

    it("moves several nodes, whichever of them the drag starts on", () => {
        const nodes = [
            open("a", leaf("a1"), leaf("a2"), leaf("a3"), leaf("a4")), open("b", leaf("b1"))
        ];
        /** The rows and the offsets that take the drop. */
        const accepted = (names: string[], start: string) => {
            const { scene } = mountDrag(nodes, { dragStart: () => names.map(scene.find) });
            scene.drag("dragstart", scene.rowOf(start));
            return [ "a", "a1", "a2", "a3", "a4", "b1" ].map((name) => [ 2, 20, 38 ]
                .filter((offset) => hover(scene, name, offset).defaultPrevented));
        };
        const all = [ 2, 20, 38 ];
        for (const [ names, places ] of [
            [ [ "a1", "a3" ], [ all, [], all, [], all, all ] ],
            // Already below a1 and above a4.
            [ [ "a2", "a3" ], [ all, [ 2, 20 ], [], [], [ 20, 38 ], all ] ],
            // In another order, the same places change something.
            [ [ "a3", "a2" ], [ all, all, [], [], all, all ] ],
            // Already the first ones of a, where a drop after an open node goes.
            [ [ "a1", "a2" ], [ [ 2, 20 ], [], [], [ 20, 38 ], all, all ] ],
            [ [ "a1" ], [ [ 2, 20 ], [], [ 20, 38 ], all, all, all ] ],
            [ [ "a2", "a1" ], [ all, [], [], all, all, all ] ],
            // Already the last ones of a.
            [ [ "a3", "a4" ], [ [ 2, 38 ], all, [ 2, 20 ], [], [], all ] ],
            // A node does not go into its own branch.
            [ [ "b", "a1" ], [ all, [], all, all, all, [] ] ]
        ] as [string[], number[][]][]) {
            for (const start of names) {
                expect(accepted(names, start), `${names.join()} from ${start}`).toEqual(places);
            }
        }
    });

    it("looks at the siblings once for each event, however many nodes move", () => {
        const names = leaves(1000).map(({ id }) => id);
        const hidden = { ...leaf("hidden"), isHidden: true };
        const { scene } = mountDrag(
            [ open("a", ...leaves(10), hidden, ...leaves(1000).slice(10)) ],
            { dragStart: () => names.map(scene.find) });
        const { children } = scene.find("a");
        if (!children) throw new Error("The node has no children.");
        scene.drag("dragstart", scene.rowOf("n0"));
        const indexOf = vi.spyOn(children, "indexOf");
        // They are the children of `a` already, in the same order.
        expect(hover(scene, "a", 20).defaultPrevented).toBe(false);
        expect(indexOf.mock.calls.length).toBeLessThan(5);

        names.reverse();
        scene.drag("dragstart", scene.rowOf("n0"));
        expect(hover(scene, "a", 20).defaultPrevented).toBe(true);
    });

    it("goes into an open previous sibling as its first child", () => {
        const { scene, dragDrop } = mountDrag([ open("a", leaf("a1")), leaf("b") ]);
        scene.drag("dragstart", scene.rowOf("b"));
        expect(hover(scene, "a", 38).defaultPrevented).toBe(true);
        scene.drag("drop", scene.rowOf("a"));
        expect(dragDrop).toHaveBeenCalledWith(scene.find("a"), "after", expect.anything());

        // Below a closed node, and an open one without children, is where it is already.
        for (const sibling of [ closed("a", leaf("a1")), open("a") ]) {
            const { scene } = mountDrag([ sibling, leaf("b") ]);
            scene.drag("dragstart", scene.rowOf("b"));
            expect(hover(scene, "a", 38).defaultPrevented).toBe(false);
        }
    });

    it("drops only where the last event showed it, as the rows can move before the drop", () => {
        const sort = (...order: string[]) => ({ tree }: TreeScene) => tree.rootNode
            .sortChildren((x, y) => order.indexOf(x.data) - order.indexOf(y.data));
        const cases: [string, number, (scene: TreeScene) => unknown, boolean][] = [
            [ "nothing moved", 20, () => {}, true ],
            [ "another row is there", 20, sort("c", "a", "p"), false ],
            [ "the lowest row is there", 38, sort("p", "a", "c"), false ],
            [ "the node is gone", 20, ({ find }) => find("p").remove(), false ],
            [ "the node is gone, but still drawn", 20, ({ tree, find }) => {
                tree.enableUpdate(false);
                find("p").remove();
            }, false ],
            [ "the dragged node is there now", 38, sort("c", "p", "a"), false ],
            [ "the row moved by a part of its height", 20,
                ({ scroller }) => { scroller.scrollTop = 15; }, false ]
        ];
        for (const [ name, offset, change, isDropped ] of cases) {
            const { scene, dragDrop } = mountDrag(
                [ leaf("a"), leaf("p"), leaf("c"), ...leaves(20) ]);
            const onPageDrop = vi.fn();
            document.body.addEventListener("drop", onPageDrop, { once: true });
            scene.drag("dragstart", scene.rowOf("a"));
            const title = scene.titleOf("p");
            expect(hover(scene, "p", offset).defaultPrevented).toBe(true);
            act(() => { change(scene); });
            // The browser sends the drop to the element that the drag was over.
            const drop = scene.drag("drop", title.isConnected ? title : scene.rowOf("c"));
            expect(dragDrop.mock.calls.length, name).toBe(isDropped ? 1 : 0);
            // Otherwise, the page or the browser takes the drop.
            expect([ drop.defaultPrevented, onPageDrop.mock.calls.length ]).toEqual([ true, 0 ]);
            expect(getMarker(scene)).toBeNull();
            document.body.removeEventListener("drop", onPageDrop);
            scene.unmount();
        }
    });

    it("drops nothing after a node that opened since the tree showed the place", async () => {
        for (const hasEvent of [ false, true ]) {
            for (const isLoaded of [ false, true ]) {
                const load = defer<NamedInit[]>();
                const { scene, dragDrop } = mountDrag(
                    [ leaf("a"), isLoaded ? closed("p", leaf("p1")) : lazy("p"), leaf("c") ], {},
                    { lazyLoad: () => load.promise });
                scene.drag("dragstart", scene.rowOf("a"));
                for (const time of [ 0, 700 ]) hover(scene, "p", 20, { time: isLoaded ? 0 : time });
                expect(hover(scene, "p", 38, { time: 710 }).defaultPrevented).toBe(true);
                const start = getMarker(scene)?.style.insetInlineStart;
                await scene.run(() => (isLoaded
                    ? scene.find("p").setExpanded() : load.resolve([ leaf("p1") ])));
                expect(scene.find("p").isExpanded()).toBe(true);

                // With another event, the tree shows the place inside the node.
                if (hasEvent) {
                    hover(scene, "p", 38, { time: 720 });
                    expect(getMarker(scene)?.style.insetInlineStart).not.toBe(start);
                }
                expect(scene.drag("drop", scene.rowOf("p")).defaultPrevented).toBe(true);
                expect(dragDrop.mock.calls.map(([ node, place ]) => [ node.data, place ]))
                    .toEqual(hasEvent ? [ [ "p", "after" ] ] : []);
                scene.unmount();
            }
        }

        // The places before and in the node stay the same.
        for (const [ offset, place ] of [ [ 2, "before" ], [ 20, "over" ] ] as const) {
            const { scene, dragDrop } = mountDrag([ closed("p", leaf("p1")), leaf("c") ]);
            scene.drag("dragstart", scene.rowOf("c"));
            hover(scene, "p", offset);
            await scene.run(() => scene.find("p").setExpanded());
            scene.drag("drop", scene.rowOf("p"));
            expect(dragDrop).toHaveBeenCalledExactlyOnceWith(
                scene.find("p"), place, expect.anything());
            scene.unmount();
        }
    });

    it("opens a node that the drag rests on only once, also if that fails", async () => {
        const report = vi.spyOn(console, "error").mockReturnValue();
        const lazyLoad = vi.fn(async (): Promise<NamedInit[]> => { throw new Error("offline"); });
        const { scene } = mountDrag([ leaf("a"), lazy("p"), lazy("q") ], {}, { lazyLoad });
        scene.drag("dragstart", scene.rowOf("a"));
        const rest = async (name: string, ...times: number[]) => {
            for (const time of times) {
                await scene.run(() => hover(scene, name, 20, { time }));
            }
            return [ lazyLoad.mock.calls.length, report.mock.calls.length ];
        };
        expect(await rest("p", 100, 710, 800, 890, 980, 2000)).toEqual([ 1, 1 ]);
        // After the drag left the middle of the node, or the node.
        hover(scene, "p", 2, { time: 2100 });
        expect(await rest("p", 2200, 2690)).toEqual([ 1, 1 ]);
        expect(await rest("p", 2801, 2900)).toEqual([ 2, 2 ]);
        expect(await rest("q", 3000, 3601, 3700)).toEqual([ 3, 3 ]);
        expect(await rest("p", 4000, 4601, 4700)).toEqual([ 4, 4 ]);
    });

    it("goes over the row that is under the pointer after the tree scrolled", () => {
        const { scene } = mountDrag(leaves(50));
        scene.drag("dragstart", scene.rowOf("n0"));
        // The tree scrolls by 5 px near its edges, which brings the next row there.
        scene.drag("dragover", scene.titleOf("n9"), { y: 398 });
        expect(scene.scroller.scrollTop).toBe(5);
        expect([ marksOf(scene, "n9"), marksOf(scene, "n10") ]).toEqual([ [], MARKS.before ]);
        scene.scrollTo(400);
        scene.drag("dragover", scene.titleOf("n10"), { y: 2 });
        expect(scene.scroller.scrollTop).toBe(395);
        expect([ marksOf(scene, "n9"), marksOf(scene, "n10") ]).toEqual([ MARKS.after, [] ]);
    });

    it("leaves a node in its place for a host that refuses the drag", () => {
        const { scene } = mountDrag(leaves(500), { dragStart: () => [] });
        expect(scene.drag("dragstart", scene.rowOf("n0")).defaultPrevented).toBe(true);
        scene.scrollTo(300 * ROW_HEIGHT);
        expect(scene.isDrawn("n0")).toBe(false);
    });

    it("takes drags from elsewhere, such as files, everywhere that the host allows", () => {
        const { scene, dragStart, dragDrop } = mountDrag(leaves(3));
        expect(hover(scene, "n0", 20).defaultPrevented).toBe(true);
        scene.drag("drop", scene.rowOf("n0"));
        expect(dragStart).not.toHaveBeenCalled();
        expect(dragDrop).toHaveBeenCalledWith(scene.find("n0"), "over", expect.anything());

        // Also where the last drag of the tree itself started.
        scene.drag("dragstart", scene.rowOf("n0"));
        scene.drag("dragend", scene.rowOf("n0"));
        expect(hover(scene, "n0", 20).defaultPrevented).toBe(true);
    });

    it("shows where the drop goes with a line, which starts at the title of its neighbor", () => {
        const { scene } = mountDrag([ open("a", leaf("a1")), leaf("b"), leaf("c") ]);
        const line = (name: string, offset: number) => {
            hover(scene, name, offset);
            const marker = getMarker(scene);
            return [ marker?.className, marker?.style.top, marker?.style.insetInlineStart ];
        };
        scene.drag("dragstart", scene.rowOf("c"));
        expect(line("b", 2)).toEqual([ "fancytree-drop-before", "80px", "20px" ]);
        expect(line("a1", 38)).toEqual([ "fancytree-drop-after", "80px", "30px" ]);
        expect(line("b", 20)).toEqual([ "fancytree-drop-over", "100px", "20px" ]);
        // Below an open node, it is the place of its first child.
        expect(line("a", 38)).toEqual([ "fancytree-drop-after", "40px", "30px" ]);
        expect(getMarker(scene)?.parentElement).toBe(scene.scroller);
    });

    it("places the line in a page with a CSS zoom", () => {
        const scene = mountTree(leaves(3), {
            zoom: 2,
            drag: { dragStart: (node) => [ node ], dragEnter: () => true, dragDrop: () => {} }
        });
        hover(scene, "n1", 78);
        const marker = getMarker(scene);
        expect([ marker?.style.top, marker?.style.insetInlineStart ]).toEqual([ "80px", "20px" ]);
    });

    it("finds the row beside the pointer, in the indent of a list", () => {
        const { scene } = mountDrag([ open("a", leaf("a1")), leaf("b") ]);
        const elementFromPoint = vi.spyOn(document, "elementFromPoint")
            .mockReturnValue(scene.titleOf("a1"));
        scene.drag("dragover", scene.list, { y: 60 });
        expect(marksOf(scene, "a1")).toEqual(MARKS.over);
        expect(elementFromPoint).toHaveBeenCalledWith(150, 60);
        elementFromPoint.mockReturnValue(null);
        expect(scene.drag("dragover", scene.list, { y: 300 }).defaultPrevented).toBe(false);
        expect([ marksOf(scene, "a1"), getMarker(scene) ]).toEqual([ [], null ]);
    });

    it("lets go of the drop once the drag leaves the tree", () => {
        const { scene } = mountDrag(leaves(3));
        hover(scene, "n1", 20);
        scene.drag("dragleave", scene.titleOf("n1"), { next: scene.rowOf("n2") });
        expect(marksOf(scene, "n1")).toEqual(MARKS.over);
        scene.drag("dragleave", scene.titleOf("n1"), { next: document.body });
        expect([ marksOf(scene, "n1"), getMarker(scene) ]).toEqual([ [], null ]);
    });

    it("opens a closed node that the drag rests on", async () => {
        const source = defer<NamedInit[]>();
        const lazyLoad = vi.fn(() => source.promise);
        const nodes = [ leaf("a"), closed("b", leaf("b1")), lazy("c"), leaf("d") ];
        const { scene } = mountDrag(nodes, {}, { lazyLoad });
        scene.drag("dragstart", scene.rowOf("a"));
        hover(scene, "b", 20, { time: 1000 });
        hover(scene, "b", 20, { time: 1600 });
        expect(scene.find("b").isExpanded()).toBe(false);
        // Between the rows, the time starts again.
        hover(scene, "b", 2, { time: 1601 });
        hover(scene, "b", 20, { time: 2201 });
        expect(scene.find("b").isExpanded()).toBe(false);
        hover(scene, "b", 20, { time: 2202 });
        expect(scene.find("b").isExpanded()).toBe(true);

        for (const time of [ 3000, 3700, 3800 ]) hover(scene, "c", 20, { time });
        expect(lazyLoad).toHaveBeenCalledOnce();
        await scene.run(() => source.resolve([ leaf("c1") ]));
        expect(scene.names()).toEqual([ "a", "b", "b1", "c", "c1", "d" ]);
        hover(scene, "d", 20, { time: 4000 });
        hover(scene, "d", 20, { time: 5000 });
        expect(scene.find("d").isExpanded()).toBe(false);
    });

    it("scrolls the tree near its edges", () => {
        const { scene } = mountDrag(leaves(100));
        scene.scrollTo(200);
        const scrollAt = (y: number) => {
            const { scrollTop } = scene.scroller;
            scene.drag("dragover", scene.rowOf("n8"), { y });
            return scene.scroller.scrollTop - scrollTop;
        };
        expect([ 381, 380, 20, 19 ].map(scrollAt)).toEqual([ 5, 0, 0, -5 ]);
    });

    it("keeps the dragged row in the page until the drag ends, or the tree goes away", () => {
        const { scene } = mountDrag(leaves(500));
        scene.drag("dragstart", scene.rowOf("n0"));
        scene.scrollTo(300 * ROW_HEIGHT);
        expect(scene.isDrawn("n0")).toBe(true);
        scene.drag("dragend", scene.rowOf("n0"));
        scene.scrollTo(200 * ROW_HEIGHT);
        expect(scene.isDrawn("n0")).toBe(false);
    });

    it("is off without the option", () => {
        const scene = mountTree(leaves(3));
        expect(scene.rowOf("n0").getAttribute("draggable")).not.toBe("true");
        expect(hover(scene, "n1", 20).defaultPrevented).toBe(false);
        expect(marksOf(scene, "n1")).toEqual([]);
        expect(mountDrag(leaves(1)).scene.rowOf("n0").getAttribute("draggable")).toBe("true");
    });
});

/** Mounts a tree that drags single nodes and accepts every drag, unless `handlers` change that. */
function mountDrag(
    nodes: NamedInit[], handlers: Partial<TreeDragOptions<string>> = {},
    options: SceneOptions["options"] = {}
) {
    const dragStart = vi.fn(handlers.dragStart ?? ((node) => [ node ]));
    const dragEnter = vi.fn(handlers.dragEnter ?? ((): boolean | DropPlace[] => true));
    const dragDrop = vi.fn(handlers.dragDrop ?? (() => {}));
    const scene = mountTree(nodes, { drag: { dragStart, dragEnter, dragDrop }, options });
    return { scene, dragStart, dragEnter, dragDrop };
}

/** Moves the drag over a row, `offset` px below its upper edge. */
function hover(
    scene: TreeScene, name: string, offset: number,
    init: { data?: DataTransfer; time?: number } = {}
) {
    const title = scene.titleOf(name);
    const y = title.getBoundingClientRect().top + offset;
    return scene.drag("dragover", title, { y, ...init });
}

function marksOf(scene: TreeScene, name: string) {
    return scene.classesOf(name).filter((className) => className.startsWith("fancytree-drop"));
}

function getMarker({ scroller }: TreeScene) {
    return scroller.querySelector<HTMLElement>("#fancytree-drop-marker");
}
