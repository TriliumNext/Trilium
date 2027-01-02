import { describe, expect, it, vi } from "vitest";

import {
    closed, defer, lazy, leaf, makeRandom, makeTree, type NamedInit, open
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

    it("are those of the last request, also with a request for the children of a parent",
        async () => {
            const loads = new Map<string, ReturnType<typeof defer<NamedInit[]>>>();
            const { tree, find, names } = makeTree([ open("p", open("a", leaf("a1"))) ], {
                lazyLoad: ({ data }) => {
                    const load = defer<NamedInit[]>();
                    loads.set(data, load);
                    return load.promise;
                }
            });
            /** Asks for the children of the two, and answers in the other order. */
            const loadBoth = async (first: string, second: string, answers: object) => {
                const requests = [ first, second ].map((name) => find(name).load(true));
                for (const name of [ second, first ]) {
                    loads.get(name)?.resolve(Reflect.get(answers, name));
                    await loads.get(name)?.promise;
                    await new Promise((resume) => setTimeout(resume));
                    for (const added of tree.getNodesByRef("a2")) added.setSelected();
                }
                await Promise.all(requests);
            };

            const older = [ leaf("a1") ], newer = [ leaf("a1"), leaf("a2") ];
            await loadBoth("a", "p", { a: older, p: [ open("a", ...newer) ] });
            expect(names()).toEqual([ "p", "a", "a1", "a2" ]);
            expect(find("a2").isSelected()).toBe(true);
            expect([ "p", "a" ].map((name) => find(name).isLoading())).toEqual([ false, false ]);
            await loadBoth("a", "p", { a: older, p: [ open("a") ] });
            expect(names()).toEqual([ "p", "a" ]);

            await loadBoth("p", "a", { a: newer, p: [ open("a", ...older), leaf("b") ] });
            expect(names()).toEqual([ "p", "a", "a1", "a2", "b" ]);
            expect(find("a2").isSelected()).toBe(true);

            // The answer for the parent comes first, but was asked for first too. The children stay
            // until the other one comes, and a node without any has the older ones until then.
            const a2 = find("a2");
            for (const [ parent, children, shown ] of [
                [ open("a", ...older), [ a2.id, "a3" ], [ "a1", "a2" ] ],
                [ lazy("a"), [ a2.id, "a4" ], [] ]
            ] as [NamedInit, string[], string[]][]) {
                const requests = [ "p", "a" ].map((name) => find(name).load(true));
                loads.get("p")?.resolve([ parent ]);
                await requests[0];
                expect(find("a").isLoading()).toBe(true);
                expect(names()).toEqual([ "p", "a", ...shown ]);
                expect(find("a2")).toBe(a2);
                loads.get("a")?.resolve(children.map(leaf));
                await requests[1];
                expect(find("a").children?.map(({ data }) => data)).toEqual(children);
                expect(find("a2")).toBe(a2);
            }
            find("p").setChildren([ lazy("a") ]);
            const requests = [ "p", "a" ].map((name) => find(name).load(true));
            loads.get("p")?.resolve([ open("a", ...older) ]);
            await requests[0];
            expect(names()).toEqual([ "p", "a", "a1" ]);
            loads.get("a")?.resolve(newer);
            await requests[1];
            expect(names()).toEqual([ "p", "a", "a1", "a2" ]);
        });

    it("are asked for only once when a node opens while its parent loads", async () => {
        const { find, names, requests, answer } = makeLoads(
            [ open("top", open("p", lazy("a"))) ]);
        for (const isClosed of [ false, true ]) {
            void find("p").load(true);
            const opened = find("a").setExpanded();
            await answer(0, [ lazy("a") ]);
            expect([ requests(), find("a").isOpening() ]).toEqual([ "a", true ]);
            if (isClosed) void find("a").setExpanded(false);
            await answer(0, [ leaf("a1") ]);
            await opened;
            expect([ names(), requests() ])
                .toEqual([ isClosed ? [ "top", "p", "a" ] : [ "top", "p", "a", "a1" ], "" ]);
            find("p").setChildren([ lazy("a") ]);
            expect(find("a").isLoaded()).toBe(false);
        }

        // The answer for the parent is newer, but a later one is still to come.
        const opened = find("a").setExpanded();
        for (const name of [ "p", "top" ]) void find(name).load(true);
        await answer(1, [ lazy("a") ]);
        expect(requests()).toBe("a top");
        await answer(0, [ leaf("a1") ]);
        await opened;
        expect([ names(), requests() ]).toEqual([ [ "top", "p", "a", "a1" ], "top" ]);
    });

    it("come with a state that is older than what happened to the node since", async () => {
        const loads = new Map<string, ReturnType<typeof defer<NamedInit[]>>>();
        const { find, names } = makeTree([ open("p", lazy("a"), closed("b", leaf("b1"))) ], {
            lazyLoad: ({ data }) => {
                const load = defer<NamedInit[]>();
                loads.set(data, load);
                return load.promise;
            }
        });
        const answer = async (name: string, children: NamedInit[]) => {
            loads.get(name)?.resolve(children);
            await new Promise((resume) => setTimeout(resume));
        };
        const closedNodes = () => [ lazy("a"), lazy("b") ];

        // `a` loads and opens, and `b` opens with the children that it has.
        void find("p").load(true);
        void find("a").setExpanded();
        await answer("a", [ leaf("a1") ]);
        await find("b").setExpanded();
        const [ a1, b1 ] = [ find("a1"), find("b1") ];
        for (const node of [ a1, b1 ]) node.setSelected();
        await answer("p", closedNodes());
        expect(names()).toEqual([ "p", "a", "a1", "b", "b1" ]);
        expect([ find("a1"), find("b1") ]).toEqual([ a1, b1 ]);
        // The children of `b` are older than the answer, so they load again.
        expect([ find("a").isLoading(), find("b").isLoading() ]).toEqual([ false, true ]);
        await answer("b", [ leaf("b1"), leaf("b2") ]);
        expect(names()).toEqual([ "p", "a", "a1", "b", "b1", "b2" ]);
        expect([ a1.isSelected(), b1.isSelected() ]).toEqual([ true, true ]);

        // `a` closes after the request, in which it is open.
        void find("p").load(true);
        await find("a").setExpanded(false);
        await answer("p", [ open("a", leaf("a2")), open("b") ]);
        expect(names()).toEqual([ "p", "a", "b" ]);
        expect(find("a").getChildren()).toEqual([ find("a2") ]);

        // A later answer counts again.
        await find("a").setExpanded();
        void find("p").load(true);
        await answer("p", closedNodes());
        expect(names()).toEqual([ "p", "a", "b" ]);
    });

    it("stay in a closed node until a newer answer for one of its parents comes", async () => {
        const loads = new Map<string, ReturnType<typeof defer<NamedInit[]>>>();
        const { find } = makeTree([ open("g", open("p", closed("a", open("a1", leaf("x"))))) ], {
            lazyLoad: ({ data }) => {
                const load = defer<NamedInit[]>();
                loads.set(data, load);
                return load.promise;
            }
        });
        const answer = async (name: string, children: NamedInit[]) => {
            loads.get(name)?.resolve(children);
            await new Promise((resume) => setTimeout(resume));
        };
        const a1 = find("a1");
        for (const name of [ "p", "g" ]) void find(name).load(true);
        await a1.setExpanded(false);
        await answer("p", [ lazy("a") ]);
        expect(find("a").children).toEqual([ a1 ]);
        await answer("g", [ open("p", open("a", open("a1", leaf("x")))) ]);
        expect(find("a1")).toBe(a1);
        expect([ find("a").isExpanded(), a1.isExpanded() ]).toEqual([ true, false ]);
        // Without a newer one, they go, and load again once the node opens.
        void find("a").load(true);
        find("p").setChildren([ lazy("a") ]);
        expect([ find("a").isLoaded(), find("a").isLoading() ]).toEqual([ false, false ]);
    });

    it("stay in a node whose parent does not know that it is open, and load again", async () => {
        const answers: Record<string, NamedInit[]> = {
            p: [ { ...lazy("s"), isExpanded: undefined } ], s: [ leaf("s1"), leaf("s2") ]
        };
        const lazyLoad = vi.fn(async ({ data }: TreeNode<string>) => answers[data]);
        const { tree, find, names } = makeTree([ { ...lazy("p"), isExpanded: true } ],
            { lazyLoad });
        await find("p").load();
        expect([ names(), lazyLoad.mock.calls.length ]).toEqual([ [ "p", "s" ], 1 ]);
        // While it is closed, its children load only once it opens.
        await find("p").load(true);
        expect([ find("s").isLoaded(), lazyLoad.mock.calls.length ]).toEqual([ false, 2 ]);

        await find("s").setExpanded();
        const [ s1, s2 ] = [ find("s1"), find("s2") ];
        s1.setActive();
        for (const node of [ s1, s2 ]) node.setSelected();
        answers.s = [ leaf("s0"), leaf("s1") ];
        lazyLoad.mockClear();
        await find("p").load(true);
        expect(names()).toEqual([ "p", "s", "s1", "s2" ]);
        await find("s").load();
        await vi.waitFor(() => expect(names()).toEqual([ "p", "s", "s0", "s1" ]));
        expect([ find("s1"), tree.activeNode ]).toEqual([ s1, s1 ]);
        expect(tree.getSelectedNodes()).toEqual([ s1 ]);
        expect(lazyLoad.mock.calls.map(([ { data } ]) => data)).toEqual([ "p", "s" ]);

        // Once it is closed, its children go, and load again when it opens.
        await find("s").setExpanded(false);
        await find("p").load(true);
        expect([ names(), find("s").isLoaded() ]).toEqual([ [ "p", "s" ], false ]);
        answers.s = [ leaf("s3") ];
        await find("s").setExpanded();
        expect(names()).toEqual([ "p", "s", "s3" ]);
    });

    it("open a node first and then load again, if an answer for its parent says nothing of it",
        async () => {
            const { find, names, requests, answer } = makeLoads([ open("p", lazy("s")) ]);
            const unknown = { ...lazy("s"), isExpanded: undefined };

            /** Opens the node again, and asks for the children of its parent. */
            const restart = () => {
                find("p").setChildren([]);
                find("p").setChildren([ lazy("s") ]);
                const done = find("s").setExpanded();
                done.catch(() => {});
                void find("p").load(true);
                return done;
            };

            const opened = restart();
            await answer(1, [ unknown ]);
            expect([ names(), requests() ]).toEqual([ [ "p", "s" ], "s" ]);
            await answer(0, [ leaf("s1") ]);
            await opened;
            expect([ names(), requests() ]).toEqual([ [ "p", "s", "s1" ], "s" ]);
            await answer(0, [ leaf("s2") ]);
            expect([ names(), requests() ]).toEqual([ [ "p", "s", "s2" ], "" ]);

            // They stay if the second load fails.
            const report = vi.spyOn(console, "error").mockReturnValue();
            const reopened = restart();
            await answer(1, [ unknown ]);
            await answer(0, [ leaf("s1") ]);
            await reopened;
            await answer(0);
            expect([ names(), requests() ]).toEqual([ [ "p", "s", "s1" ], "" ]);
            expect(report).toHaveBeenCalledOnce();
            // An error of something else is reported as well.
            find("s").reportIfFails(Promise.reject(new Error("other")));
            await vi.waitFor(() => expect(report).toHaveBeenCalledTimes(2));

            // Both answers come at once, before the node goes on and opens.
            for (const isClosed of [ false, true ]) {
                void restart();
                void answer(0, [ leaf("s1") ]);
                const answered = answer(0, [ unknown ]);
                if (isClosed) void find("s").setExpanded(false);
                await answered;
                expect(requests()).toBe(isClosed ? "" : "s");
                if (!isClosed) await answer(0);
                expect([ names(), find("s").isLoaded() ])
                    .toEqual(isClosed ? [ [ "p", "s" ], false ] : [ [ "p", "s", "s1" ], true ]);
            }
            report.mockRestore();

            // A later request of the node itself knows all that the answer does.
            void restart();
            void find("s").load(true);
            await answer(1, [ unknown ]);
            await answer(1, [ leaf("s3") ]);
            expect([ names(), requests() ]).toEqual([ [ "p", "s", "s3" ], "s" ]);
            await answer(0, []);
            expect([ names(), requests() ]).toEqual([ [ "p", "s", "s3" ], "" ]);

            // The one that fails is the one that the user waits for.
            const failed = restart();
            await answer(1, [ unknown ]);
            await answer(0);
            await expect(failed).rejects.toThrow("offline");
            expect([ names(), requests(), find("s").isLoading() ])
                .toEqual([ [ "p", "s" ], "", false ]);

            // It closes meanwhile, and opens again with the same request or later.
            for (const isOpenAgain of [ true, false ]) {
                void restart();
                await answer(1, [ unknown ]);
                void find("s").setExpanded(false);
                if (isOpenAgain) void find("s").setExpanded();
                await answer(0, [ leaf("s1") ]);
                expect([ names(), requests(), find("s").isLoading() ]).toEqual(isOpenAgain
                    ? [ [ "p", "s", "s1" ], "s", true ] : [ [ "p", "s" ], "", false ]);
                if (!isOpenAgain) void find("s").setExpanded();
                expect(requests()).toBe("s");
                await answer(0, [ leaf("s2") ]);
                expect([ names(), requests() ]).toEqual([ [ "p", "s", "s2" ], "" ]);
            }

            // An open node shows the children on their way first, too. If it closes, all go, also
            // if they changed meanwhile.
            for (const [ isClosed, isSorted ] of [ [ false ], [ true ], [ true, true ] ]) {
                if (isSorted) {
                    void find("s").setExpanded();
                    await answer(0, [ leaf("s2") ]);
                }
                void find("s").load(true);
                if (isSorted) find("s").sortChildren(() => 0);
                void find("p").load(true);
                await answer(1, [ unknown ]);
                expect([ names(), requests() ]).toEqual([ [ "p", "s", "s2" ], "s" ]);
                const s2 = find("s2");
                if (isClosed) void find("s").setExpanded(false);
                await answer(0, [ leaf("s1"), leaf("s2") ]);
                if (isClosed) {
                    expect([ names(), requests(), find("s").isLoaded(), s2.parent ])
                        .toEqual([ [ "p", "s" ], "", false, null ]);
                } else {
                    expect([ names(), requests() ]).toEqual([ [ "p", "s", "s1", "s2" ], "s" ]);
                    await answer(0, [ leaf("s2") ]);
                    expect([ names(), find("s2") ]).toEqual([ [ "p", "s", "s2" ], s2 ]);
                }
            }

            // An answer that knows the node takes the place of the older request.
            void restart();
            await answer(1, [ lazy("s") ]);
            expect(requests()).toBe("s s");
            void restart();
            await answer(3, [ closed("s", leaf("s4")) ]);
            expect(names()).toEqual([ "p", "s", "s4" ]);
        });

    it("do not load again while a node is closed, if an answer for its parent says nothing of it",
        async () => {
            const report = vi.spyOn(console, "error").mockReturnValue();
            const unknown = { ...lazy("s"), isExpanded: undefined };
            const { find, names, requests, answer } = makeLoads([ open("top",
                open("p", { ...unknown, children: [ leaf("s1") ] }, closed("f", leaf("f1")))) ]);
            const reload = (...nodes: string[]) => {
                for (const name of nodes) void find(name).load(true).catch(() => {});
            };
            const change = (name: string) => find(name).sortChildren(() => 0);
            for (const isParentLate of [ false, true ]) {
                reload("s", ...isParentLate ? [ "p" ] : []);
                change("s");
                await answer(0, [ leaf("s2") ]);
                expect([ requests(), find("s").isLoaded() ])
                    .toEqual([ isParentLate ? "p" : "", false ]);
                if (isParentLate) await answer(0, [ unknown, closed("f", leaf("f1")) ]);
                void find("s").setExpanded();
                await answer(0, [ leaf("s2") ]);
                expect([ names(), requests() ]).toEqual([ [ "top", "p", "s", "s2", "f" ], "" ]);
                void find("s").setExpanded(false);
            }

            // One that loaded again while it was open keeps the older children if that fails,
            // unless the parent loaded after them.
            for (const isParentLate of [ false, true ]) {
                void find("s").setExpanded();
                reload("s", ...isParentLate ? [ "p" ] : []);
                change("s");
                await answer(0, [ leaf("s3") ]);
                expect(requests()).toBe(isParentLate ? "p s" : "s");
                void find("s").setExpanded(false);
                if (isParentLate) await answer(0, [ unknown, closed("f", leaf("f1")) ]);
                await answer(0);
                expect([ requests(), find("s").isLoaded() ]).toEqual([ "", !isParentLate ]);
            }
            find("s").setChildren([ leaf("s1") ]);
            void find("s").setExpanded();
            reload("p");
            await answer(0, [ unknown, closed("f", leaf("f1")) ]);
            void find("s").setExpanded(false);
            await answer(0);
            expect([ requests(), find("s").isLoaded() ]).toEqual([ "", false ]);
            report.mockRestore();

            // A folder whose parent knows it loads again, as somebody can wait for its children.
            reload("f", "p");
            change("f");
            await answer(0, [ leaf("f2") ]);
            expect(requests()).toBe("p f");
            await answer(1, [ leaf("f3") ]);
            expect(find("f").getChildren()?.map(({ data }) => data)).toEqual([ "f3" ]);
            await answer(0, [ unknown, lazy("f") ]);
            reload("f", "p", "top");
            await answer(1, [ unknown, lazy("f") ]);
            await answer(0, [ leaf("f4") ]);
            expect(requests()).toBe("top");
        });

    it("stay when a load fails that nobody waits for, which is reported once", async () => {
        const report = vi.spyOn(console, "error").mockReturnValue();
        const inits = (): NamedInit[] =>
            [ { ...lazy("s"), isExpanded: undefined }, { ...lazy("x"), isExpanded: true } ];
        let isOnline = false;
        const { find, names } = makeTree([ open("p", open("s", leaf("s1"), leaf("s2"))) ], {
            lazyLoad: async ({ data }) => {
                if (data === "p") return inits();
                if (!isOnline) throw new Error(`offline ${data}`);
                return [ leaf(`${data}2`) ];
            }
        });
        find("s2").setSelected();
        const s2 = find("s2");
        await find("p").load(true);
        await vi.waitFor(() => expect(report).toHaveBeenCalledTimes(2));
        expect(report.mock.calls.map(([ , error ]) => String(error)))
            .toEqual([ "Error: offline s", "Error: offline x" ]);
        expect(names()).toEqual([ "p", "s", "s1", "s2", "x" ]);
        expect([ s2.isSelected(), find("s").isLoading(), find("x").isLoading() ])
            .toEqual([ true, false, false ]);

        // So does one of the only branch that shows.
        const alone = makeTree([ lazy("only") ], { lazyLoad: find("s").tree.options.lazyLoad });
        alone.tree.filterBranches(() => true);
        await vi.waitFor(() => expect(report).toHaveBeenCalledTimes(3));
        expect(alone.names()).toEqual([ "only" ]);

        isOnline = true;
        await find("s").load(true);
        expect([ names(), find("s2") ]).toEqual([ [ "p", "s", "s2", "x" ], s2 ]);
        expect(report).toHaveBeenCalledTimes(3);
        report.mockRestore();
    });

    it("keep what changed after the request, and are asked for once more", async () => {
        const loads: [string, ReturnType<typeof defer<NamedInit[]>>][] = [];
        const { find, names } = makeTree([ open("p", open("a", leaf("a1"), leaf("a2"))) ], {
            lazyLoad: ({ data }) => {
                const load = defer<NamedInit[]>();
                loads.push([ data, load ]);
                return load.promise;
            }
        });
        const requests = () => loads.map(([ name ]) => name).join(" ");
        const answer = async (...children: NamedInit[]) => {
            loads.shift()?.[1].resolve(children);
            await new Promise((resume) => setTimeout(resume));
        };
        const sort = (sign: number) =>
            find("a").sortChildren((x, y) => sign * x.data.localeCompare(y.data));
        const edit = () => {
            find("a").addChildren([ leaf("a0") ]);
            find("a2").remove();
            sort(1);
            find("a0").setSelected();
            return find("a0");
        };
        // Each kind of change alone.
        for (const [ change, shown ] of [
            [ () => find("a").addChildren([ leaf("a3") ]), [ "a1", "a2", "a3" ] ],
            [ () => find("a2").remove(), [ "a1" ] ], [ () => sort(-1), [ "a2", "a1" ] ]
        ] as const) {
            find("a").setChildren([ leaf("a1"), leaf("a2") ]);
            void find("a").load(true);
            change();
            await answer(leaf("a1"), leaf("a2"));
            expect(names()).toEqual([ "p", "a", ...shown ]);
            await answer(leaf("a1"), leaf("a2"));
            expect(requests()).toBe("");
        }

        const settled = vi.fn();
        void find("a").load(true).then(settled);
        const added = edit();
        await answer(leaf("a1"), leaf("a2"));
        expect(names()).toEqual([ "p", "a", "a0", "a1" ]);
        expect([ requests(), settled.mock.calls.length ]).toEqual([ "a", 0 ]);
        await answer(leaf("a0"), leaf("a1"), leaf("a3"));
        expect(names()).toEqual([ "p", "a", "a0", "a1", "a3" ]);
        expect([ find("a0"), added.isSelected(), requests() ]).toEqual([ added, true, "" ]);
        expect(settled).toHaveBeenCalledOnce();

        // The same with an older answer for the parent, in which the folder is open.
        find("a").setChildren([ leaf("a1"), leaf("a2") ]);
        void find("p").load(true);
        const other = edit();
        await answer(open("a", leaf("a1"), leaf("a2")), leaf("b"));
        expect(names()).toEqual([ "p", "a", "a0", "a1", "b" ]);
        expect(requests()).toBe("a");
        await answer(leaf("a0"), leaf("a1"), leaf("a4"));
        expect(names()).toEqual([ "p", "a", "a0", "a1", "a4", "b" ]);
        expect([ find("a0"), other.isSelected() ]).toEqual([ other, true ]);

        // A request that fails, and one for a node that left the tree, are not repeated.
        const failed = find("a").load(true);
        find("a4").remove();
        loads.shift()?.[1].reject(new Error("offline"));
        await expect(failed).rejects.toThrow("offline");
        void find("a").load(true);
        find("a1").remove();
        find("a").remove();
        await answer(leaf("a1"));
        expect(requests()).toBe("");
    });

    it("open their node with the answer to the last request, while an older one is out",
        async () => {
            const loads: ReturnType<typeof defer<NamedInit[]>>[] = [];
            const toggle = vi.fn();
            const { find, names } = makeTree([ lazy("a") ], {
                lazyLoad: () => {
                    loads.push(defer());
                    return loads[loads.length - 1].promise;
                },
                toggle
            });
            const a = find("a");
            const readState = () => [
                a.isLoaded(), a.isExpanded(), a.isOpening(), a.isLoading(), toggle.mock.calls.length
            ];
            /** Opens the node and loads it again. The answer to the second request comes first. */
            const openTwice = () => {
                loads.length = 0;
                find("a").tree.rootNode.setChildren([ lazy("a") ]);
                return [ a.setExpanded(), a.load(true) ];
            };

            const opened = openTwice();
            expect(readState()).toEqual([ false, false, true, true, 0 ]);
            loads[1].resolve([ leaf("a1") ]);
            await Promise.all(opened);
            expect(readState()).toEqual([ true, true, false, false, 1 ]);
            loads[0].resolve([ leaf("old") ]);
            await new Promise((resume) => setTimeout(resume));
            expect(names()).toEqual([ "a", "a1" ]);

            const failed = Promise.allSettled(openTwice());
            loads[1].reject(new Error("offline"));
            expect((await failed).map(({ status }) => status)).toEqual([ "rejected", "rejected" ]);
            loads[0].resolve([ leaf("old") ]);
            await new Promise((resume) => setTimeout(resume));
            expect(readState()).toEqual([ false, false, false, false, 1 ]);

            // It can be tried again, and a node without children opens too.
            const retried = a.setExpanded();
            loads[2].resolve([]);
            await retried;
            expect(readState()).toEqual([ true, true, false, false, 2 ]);
        });

    it("open their node when an answer for the parent takes them away at the same time",
        async () => {
            const answers: Record<string, NamedInit[][]> = {
                a: [ [ leaf("a1") ], [ leaf("a2") ] ], p: [ [ lazy("a") ] ]
            };
            const { find, names } = makeTree([ open("p", lazy("a")) ], {
                lazyLoad: ({ data }) => Promise.resolve(answers[data].shift() ?? [])
            });
            await Promise.all([ find("a").setExpanded(), find("p").load(true) ]);
            await new Promise((resume) => setTimeout(resume));
            expect(names()).toEqual([ "p", "a", "a2" ]);
        });

    it("do not open their node again with an older answer, once it was closed", async () => {
        const settle = () => new Promise((resume) => setTimeout(resume));
        for (const order of [ [ "p", "a" ], [ "a", "p" ] ]) {
            const loads: Record<string, ReturnType<typeof defer<NamedInit[]>>> = {};
            const toggle = vi.fn();
            const { find, names } = makeTree([ open("p", lazy("a")) ], {
                lazyLoad: ({ data }) => (loads[data] = defer()).promise, toggle
            });
            const a = find("a");
            void a.setExpanded();
            void find("p").load(true);
            void a.setExpanded(false);
            expect([ a.isExpanded(), a.isOpening() ]).toEqual([ false, false ]);
            for (const name of order) {
                loads[name].resolve(name === "a" ? [ leaf("a1") ] : [ open("a", leaf("a1")) ]);
                await settle();
                expect(names(), `${order}`).toEqual([ "p", "a" ]);
            }
            expect(toggle).not.toHaveBeenCalled();

            // It opens when the user asks for it, or with an answer to a later request.
            await a.setExpanded();
            expect([ names(), toggle.mock.calls.length ]).toEqual([ [ "p", "a", "a1" ], 1 ]);
            await a.setExpanded(false);
            void find("p").load(true);
            loads.p.resolve([ open("a", leaf("a1")) ]);
            await settle();
            expect(names()).toEqual([ "p", "a", "a1" ]);
        }
    });

    it("open their node as the last call asked for, and report it", async () => {
        const quietly = { noEvents: true };
        for (const [ calls, count ] of [
            [ [ quietly, {} ], 1 ], [ [ {}, quietly ], 0 ], [ [ {}, {} ], 1 ]
        ] as const) {
            const load = defer<NamedInit[]>();
            const toggle = vi.fn();
            const { find } = makeTree([ lazy("a") ], { lazyLoad: () => load.promise, toggle });
            const opened = calls.map((options) => find("a").setExpanded(true, options));
            load.resolve([ leaf("a1") ]);
            await Promise.all(opened);
            expect(find("a").isExpanded()).toBe(true);
            expect(toggle).toHaveBeenCalledTimes(count);
        }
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
        const toggle = vi.fn();
        const { tree, find } = makeTree([ lazy("a"), leaf("b") ],
            { lazyLoad: () => source.promise, toggle });
        const a = find("a");
        const opened = a.setExpanded();
        a.remove();
        source.resolve([ leaf("a1") ]);
        await opened;
        expect([ a.isLoaded(), a.isExpanded() ]).toEqual([ false, false ]);
        expect(toggle).not.toHaveBeenCalled();
        expect(tree.getNodesByRef("a1")).toEqual([]);
    });

    it("open their node when its parent loads again before they come", async () => {
        const source = defer<NamedInit[]>();
        const toggle = vi.fn();
        const { find, names } = makeTree([ open("a", lazy("a1")) ],
            { lazyLoad: () => source.promise, toggle });
        const opened = find("a1").setExpanded();
        find("a1").renderTitle();
        find("a").setChildren([ lazy("a1"), leaf("a2") ]);
        source.resolve([ leaf("x") ]);
        await opened;
        expect(names()).toEqual([ "a", "a1", "x", "a2" ]);
        expect(toggle).toHaveBeenCalledOnce();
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

        // An open node that is no folder any more has none.
        const last = makeTree([ open("b", leaf("b1")) ], {
            lazyLoad: () => new Promise(() => {}),
            describe: ({ data }) => ({ title: data, isFolder: data !== "b" })
        });
        last.tree.rootNode.setChildren([ { ...lazy("b"), isExpanded: true } ]);
        expect(last.names()).toEqual([ "b" ]);
        expect(last.find("b").isLoading()).toBe(false);
    });
});

describe("a tree that loads from a server", () => {
    it("shows what the server has, after any order of requests, answers and clicks", async () => {
        for (let seed = 1; seed <= 400; seed++) await runRandomLoads(seed);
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

    it("scrolls only to the last node, also when the parents of an earlier one are open later",
        async () => {
            const { tree, find } = makeTree(
                [ closed("a", leaf("a1")), leaf("b"), leaf("c"), closed("d", leaf("d1")) ]);
            const renderer = draw(tree);
            const later: Record<string, () => unknown> = {
                b: () => find("b").setActive(), c: () => find("c").scrollIntoView(),
                // Its parent opens at the same time.
                d1: () => find("d1").setActive(),
                // Neither the keyboard nor an activation without a scroll takes its place.
                a1: () => {
                    find("b").setFocus();
                    find("c").setActive(true, { scrollIntoView: false });
                }
            };
            for (const [ target, scroll ] of Object.entries(later)) {
                await find("a").setExpanded(false, QUIETLY);
                renderer.scrollToNode.mockClear();
                const slide = defer<void>();
                renderer.animateToggle.mockReturnValue(slide.promise);
                void find("a1").makeVisible();
                void scroll();
                slide.resolve();
                await new Promise((resume) => setTimeout(resume));
                expect(renderer.scrollToNode.mock.calls.map(([ { data } ]) => data), target)
                    .toEqual([ target ]);
            }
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

    it("leaves a branch open that somebody opened, before, while or after it was alone",
        async () => {
            const isBranch = ({ data }: TreeNode<string>) => data === "a";
            const steps: Record<string, (tree: Tree<string>, a: TreeNode<string>) => void> = {
                before: (tree, a) => {
                    void a.setExpanded();
                    tree.filterBranches(isBranch);
                    tree.clearFilter();
                },
                while: (tree, a) => {
                    tree.filterBranches(isBranch);
                    void a.setExpanded(false);
                    void a.setExpanded();
                    tree.clearFilter();
                },
                after: (tree, a) => {
                    tree.filterBranches(isBranch);
                    tree.clearFilter();
                    void a.setExpanded();
                }
            };
            for (const [ name, run ] of Object.entries(steps)) {
                const load = defer<NamedInit[]>();
                const toggle = vi.fn();
                const { tree, find } = makeTree([ lazy("a"), leaf("b") ],
                    { lazyLoad: () => load.promise, toggle });
                run(tree, find("a"));
                load.resolve([ leaf("a1") ]);
                await new Promise((resume) => setTimeout(resume));
                expect([ find("a").isExpanded(), toggle.mock.calls.length ], name)
                    .toEqual([ true, 1 ]);
            }

            // The same while its children are there.
            const toggle = vi.fn();
            const { tree, find } = makeTree([ closed("a", leaf("a1")) ], { toggle });
            tree.filterBranches(isBranch);
            for (const isOpen of [ false, true ]) await find("a").setExpanded(isOpen);
            tree.clearFilter();
            expect([ find("a").isExpanded(), toggle.mock.calls.length ]).toEqual([ true, 2 ]);
        });

    it("keeps its branch open with its nodes, although it is closed among the others", () => {
        const load = defer<NamedInit[]>();
        const { tree, find, names } = makeTree([ closed("a", leaf("a1")), leaf("b") ],
            { lazyLoad: () => load.promise });
        tree.filterBranches(({ data }) => data === "a");
        const a1 = find("a1");
        a1.setSelected();
        tree.rootNode.setChildren([ lazy("a"), leaf("b") ]);
        expect(names()).toEqual([ "a", "a1" ]);
        expect([ find("a1"), a1.isSelected() ]).toEqual([ a1, true ]);
        tree.clearFilter();
        expect(names()).toEqual([ "a", "b" ]);
        // From now on, it is like any other node.
        tree.rootNode.setChildren([ open("a", leaf("a1")), leaf("b") ]);
        expect(names()).toEqual([ "a", "a1", "b" ]);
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

    it("close a node that is still loading, and open it only once", async () => {
        const load = defer<NamedInit[]>();
        const toggle = vi.fn();
        const { tree, find } = makeTree([ open("a", lazy("a1")) ],
            { lazyLoad: () => load.promise, toggle });
        find("a1").setActive();
        expect(press(tree, "ArrowRight", "ArrowLeft")).toEqual([ "a1", "a1" ]);
        expect(press(tree, "ArrowRight", "ArrowRight", "ArrowLeft", "ArrowLeft"))
            .toEqual([ "a1", "a1", "a1", "a" ]);
        load.resolve([ leaf("x") ]);
        await find("a1").load();
        expect([ find("a1").isLoaded(), find("a1").isExpanded() ]).toEqual([ true, false ]);
        expect(toggle).not.toHaveBeenCalled();
    });

    it("open a node only once while held down, also if its parent loads again", async () => {
        // The clones of a folder share the IDs in it.
        const clone = (name: string) =>
            ({ ...open(name, { ...lazy(`${name}1`), id: "inner" }), id: "clone" });
        const { tree, find } = makeTree([ open("x", clone("a")), open("y", clone("b")) ],
            { lazyLoad: () => new Promise(() => {}) });
        find("a1").setActive();
        press(tree, "ArrowRight", "ArrowLeft");
        const { key } = find("a1");
        find("x").setChildren([]);
        find("x").setChildren([ clone("a") ]);
        expect(find("a1").key).not.toBe(key);
        for (const [ name, isOpening ] of [ [ "a1", false ], [ "b1", true ] ] as const) {
            find(name).setActive();
            runTreeKey(tree, "ArrowRight", true);
            expect(find(name).isOpening(), name).toBe(isOpening);
        }
        find("a1").setActive();
        press(tree, "ArrowRight");
        expect(find("a1").isOpening()).toBe(true);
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

    it("go past the active node, without activating it again", () => {
        const activate = vi.fn();
        const { tree, find } = makeTree([ leaf("a"), leaf("b"), leaf("c") ], { activate });
        const { scrollToNode } = draw(tree);
        for (const [ start, key, end ] of [ [ "a", "ArrowDown", "c" ], [ "c", "ArrowUp", "a" ] ]) {
            find("b").setActive(true, { noEvents: true });
            // As after a click with Alt.
            find(start).setFocus();
            scrollToNode.mockClear();
            expect(press(tree, key)).toEqual([ "b" ]);
            expect(tree.getFocusNode()).toBe(find("b"));
            expect(scrollToNode).toHaveBeenCalledExactlyOnceWith(find("b"), true);
            expect(activate).not.toHaveBeenCalled();
            expect(press(tree, key)).toEqual([ end ]);
            activate.mockClear();
        }
    });
});

/** Gives the tree a renderer that records its calls. */
/** A folder as the server has it. */
interface Folder {
    name: string;
    isExpanded: boolean;
    /** Whether the answers leave out that it is open, as for a saved search. */
    isSearch: boolean;
    children: Folder[];
}

/** A tree whose requests wait for an answer. */
function makeLoads(inits: NamedInit[]) {
    const loads: [string, ReturnType<typeof defer<NamedInit[]>>][] = [];
    const { find, names } = makeTree(inits, {
        lazyLoad: ({ data }) => {
            loads.push([ data, defer() ]);
            return loads[loads.length - 1][1].promise;
        }
    });
    return {
        find, names,
        requests: () => loads.map(([ name ]) => name).join(" "),
        /** Answers the request at `index`, or fails without children. */
        answer: async (index: number, children?: NamedInit[]) => {
            const [ [ , load ] ] = loads.splice(index, 1);
            if (children) load.resolve(children);
            else load.reject(new Error("offline"));
            await new Promise((resume) => setTimeout(resume));
        }
    };
}

/**
 * Opens, closes and loads the folders of a tree at random, while the folders on the server change.
 * Each answer has the state at the time of its request, and the answers come in any order.
 */
async function runRandomLoads(seed: number) {
    const random = makeRandom(seed);
    const pick = <T,>(items: readonly T[]): T | undefined =>
        items[Math.floor(random() * items.length)];
    let count = 0;
    const makeFolder = (depth: number): Folder => ({
        name: `f${count++}`, isExpanded: random() < 0.4, isSearch: random() < 0.15,
        children: depth > 0 ? Array.from({ length: 1 + Math.floor(random() * 3) },
            () => makeFolder(depth - 1)) : []
    });
    const top: Folder = { ...makeFolder(3), isExpanded: true, isSearch: false };
    const findFolder = (name: string, folder = top): Folder | undefined => (folder.name === name
        ? folder : folder.children.map((child) => findFolder(name, child)).find(Boolean));
    const toInit = ({ name, isExpanded, isSearch, children }: Folder): NamedInit => (isSearch
        ? { ...lazy(name), isExpanded: undefined }
        : { ...lazy(name), isExpanded, children: isExpanded ? children.map(toInit) : undefined });
    const answers: (() => void)[] = [];
    /** The answers, each with the time of its request. */
    const states: {
        node: TreeNode<string>; time: number; inits: NamedInit[]; isAnswered?: boolean;
    }[] = [];
    let time = 0;
    /** What the user asked for last, and when it was done. */
    const wishes = new Map<TreeNode<string>, { isOpen: boolean; time: number }>();
    /** The branches that were the only one. What others do with them meanwhile does not count. */
    const shownAlone = new Set<TreeNode<string>>();
    /**
     * The nodes that loaded their folder again after it changed. If one leaves the tree, an older
     * answer for a parent can bring its folder back as it was before.
     */
    const reloaded = new Map<string, TreeNode<string>>();
    let isAsked = false;
    /** The folders that the tree asked for by itself although nothing needed it. */
    const unasked: string[] = [];
    const isNeeded = (node: TreeNode<string>) => {
        const last = states.findLast((state) => state.node === node);
        if (last && !last.isAnswered) {
            // Only the answer to a later request for a parent takes the place of one on its way.
            return states.some((state) => state.isAnswered && state.time > last.time
                && node.isDescendantOf(state.node));
        }
        // A search runs again only while it is open, and after it showed its results.
        return !findFolder(node.data)?.isSearch || node.isOpening() && !last
            || node.isLoaded() && (node.isExpanded() || node.isOpening());
    };
    const { tree } = makeTree([ toInit(top) ], {
        hasFixedTopLevel: true,
        describe: ({ data }) => ({ title: data, isFolder: true }),
        lazyLoad: (node) => {
            const folder = findFolder(node.data);
            const inits = folder?.children.map(toInit) ?? [];
            if (!isAsked && !isNeeded(node)) unasked.push(node.data);
            const state: typeof states[number] = { node, time: ++time, inits };
            states.push(state);
            const answer = defer<NamedInit[]>();
            answers.push(() => {
                state.isAnswered = true;
                answer.resolve(inits);
            });
            return answer.promise;
        },
        toggle: (node) => {
            const folder = findFolder(node.data);
            if (folder) folder.isExpanded = node.isExpanded();
            wishes.set(node, { isOpen: node.isExpanded(), time: ++time });
        }
    });
    const steps: string[] = [];
    const nodes = () => {
        const all: TreeNode<string>[] = [];
        tree.visit((node) => { all.push(node); });
        return all;
    };
    /** Faster than a timer, of which a run has thousands. */
    const runPromises = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
    /** What the last request for the node or a parent says, if it is later than that. */
    const findLaterState = (node: TreeNode<string>, { time: start } = { time: 0 }) => {
        const findInit = (inits: NamedInit[]): NamedInit | undefined => inits
            .map((init) => (init.id === node.data ? init : findInit(init.children ?? [])))
            .find(Boolean);
        return states.filter((state) => state.time > start && node.isDescendantOf(state.node))
            .map(({ inits }) => findInit(inits)?.isExpanded)
            .findLast((isExpanded) => isExpanded !== undefined);
    };
    const changes: Record<string, () => string | undefined> = {
        click: () => {
            const node = pick(tree.rows.slice(1));
            if (!node) return;
            const isOpen = !node.isExpanded() && !node.isOpening();
            wishes.set(node, { isOpen, time: ++time });
            void node.setExpanded(isOpen);
            return `${node.data} ${isOpen}`;
        },
        "another client opens or closes": () => {
            const node = pick(nodes());
            const folder = node && node.parent !== tree.rootNode && findFolder(node.data);
            if (!folder) return;
            folder.isExpanded = !folder.isExpanded;
            void node.parent?.load(true);
            return `${folder.name} ${folder.isExpanded}`;
        },
        load: () => {
            const node = pick(nodes());
            void node?.load(true);
            return node?.data;
        },
        refresh: () => {
            const node = pick(tree.rows.slice(1));
            if (!node) return;
            if (!node.isExpanded()) wishes.set(node, { isOpen: true, time: ++time });
            void node.load(true);
            void node.setExpanded();
            return node.data;
        },
        "add or remove": () => {
            const node = pick(nodes());
            const folder = node && findFolder(node.data);
            if (!folder) return;
            if (random() < 0.6) folder.children.push(makeFolder(0));
            else folder.children.splice(Math.floor(random() * folder.children.length), 1);
            void node.load(true);
            reloaded.set(folder.name, node);
            return folder.name;
        },
        "add or remove here": () => {
            const node = pick(nodes().filter((candidate) => candidate.isLoaded()));
            const folder = node && findFolder(node.data);
            if (!folder) return;
            const child = pick(node.children ?? []);
            if (random() < 0.6) {
                const added = makeFolder(0);
                folder.children.push(added);
                node.addChildren([ toInit(added) ]);
            } else if (child) {
                folder.children = folder.children.filter(({ name }) => name !== child.data);
                child.remove();
            }
            reloaded.set(folder.name, node);
            return folder.name;
        },
        answer: () => {
            const index = Math.floor(random() * answers.length);
            answers.splice(index, 1)[0]?.();
            return String(index);
        },
        "show a branch": () => {
            const branch = pick(nodes());
            if (branch) shownAlone.add(branch);
            tree.filterBranches((node) => node === branch);
            return branch?.data;
        },
        "show all": () => {
            tree.clearFilter();
            return "";
        }
    };
    for (let step = 0; step < 40; step++) {
        const name = pick([ ...Object.keys(changes), "click", "answer", "answer" ]) ?? "";
        isAsked = true;
        steps.push(`${name} ${changes[name]()}`);
        isAsked = false;
        // Two things can happen before the promises go on.
        if (random() < 0.7) await runPromises();
    }
    tree.clearFilter();
    await runPromises();
    while (answers.length) {
        steps.push(`answer ${changes.answer()}`);
        await runPromises();
    }

    const message = `seed ${seed}: ${steps.join(", ")}`;
    expect(unasked, message).toEqual([]);
    for (const node of nodes()) {
        expect([ node.isLoading(), node.isOpening() ], message).toEqual([ false, false ]);
        const folder = findFolder(node.data);
        if (!folder) continue;
        const isOpen = node.isExpanded();
        const wish = wishes.get(node);
        const laterState = findLaterState(node, wish);
        const expected = laterState ?? wish?.isOpen
            ?? (folder.isSearch ? isOpen : folder.isExpanded);
        if (laterState === undefined || !shownAlone.has(node)) {
            expect(isOpen, `${node.data}, ${message}`).toBe(expected);
        }
        if (node.isLoaded() && (reloaded.get(node.data) ?? node) === node) {
            expect(node.children?.map(({ data }) => data), `${node.data}, ${message}`)
                .toEqual(folder.children.map(({ name }) => name));
        }
    }
}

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
