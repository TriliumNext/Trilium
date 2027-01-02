import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import appContext from "../components/app_context.js";
import type TabManager from "../components/tab_manager.js";
import FBranch from "../entities/fbranch.js";
import FNote from "../entities/fnote.js";
import branchService from "../services/branches.js";
import froca from "../services/froca.js";
import keyboardActionsService from "../services/keyboard_actions.js";
import LoadResults from "../services/load_results.js";
import protectedSessionHolder from "../services/protected_session_holder.js";
import server from "../services/server.js";
import toastService from "../services/toast.js";
import { buildNote } from "../test/easy-froca.js";
import { addDragProperties, defer } from "../test/tree_scene.jsx";
import { loadNoteTree } from "./note_tree_view.js";
import PreactNoteTreeWidget from "./preact_note_tree.js";
import { TREE_CLIPBOARD_TYPE } from "./react/hooks/drag.js";
import type { Tree } from "./react/tree/tree_model.js";

const features = vi.hoisted(() => ({ isEnabled: vi.fn((_id: string) => true) }));

vi.mock("../services/experimental_features.js", () => ({
    isExperimentalFeatureEnabled: features.isEnabled
}));
vi.mock("../plugins/plugins.js", () => ({ whenPluginsListed: () => Promise.resolve() }));
vi.mock("../services/i18n.js", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../services/i18n.js")>()),
    t: (key: string, values?: object) => (values ? `${key} ${JSON.stringify(values)}` : key)
}));

type NoteDefinition = Parameters<typeof buildNote>[0];

describe("PreactNoteTreeWidget", () => {
    const originalTabManager = appContext.tabManager;
    const widgets: PreactNoteTreeWidget[] = [];

    beforeEach(() => {
        addDragProperties();
        appContext.tabManager = {
            getActiveContext: () => null, getActiveContextNotePath: () => null,
            getNoteContexts: () => []
        } as unknown as TabManager;
        vi.spyOn(server, "put").mockResolvedValue(undefined);
        vi.spyOn(keyboardActionsService, "getActionsForScope").mockResolvedValue([
            { actionName: "deleteNotes", effectiveShortcuts: [ "Delete" ] }
        ] as unknown as Awaited<ReturnType<typeof keyboardActionsService.getActionsForScope>>);
        vi.spyOn(froca, "loadSubTree").mockImplementation(async (noteId) => froca.notes[noteId]);
    });

    afterEach(() => {
        for (const widget of widgets.splice(0)) {
            act(() => widget.cleanup());
            widget.$widget.remove();
        }
        appContext.tabManager = originalTabManager;
        vi.restoreAllMocks();
    });

    async function renderTree(notes: NoteDefinition[]) {
        buildNote({ id: "root", title: "root", children: notes });
        froca.branches.none_root = new FBranch(froca, {
            branchId: "none_root", noteId: "root", parentNoteId: "none", notePosition: 0,
            isExpanded: true, fromSearchNote: false
        });
        const widget = new PreactNoteTreeWidget();
        widgets.push(widget);
        await act(async () => {
            widget.render().appendTo(document.body);
            await widget.firstRender;
        });
        const nodeOf = (noteId: string) => {
            const [ node ] = widget.getNodesByNoteId(noteId);
            if (!node) throw new Error(`The tree has no node for ${noteId}.`);
            return node;
        };
        const rowOf = (noteId: string) => {
            const { key } = nodeOf(noteId);
            return document.querySelector<HTMLElement>(`#tree-node-${key} > .fancytree-node`);
        };
        return { widget, nodeOf, rowOf,
            titleOf: (noteId: string) => rowOf(noteId)?.querySelector(".fancytree-title") };
    }

    it("is the note tree while its experimental feature is on", async () => {
        expect((await loadNoteTree()).default).toBe(PreactNoteTreeWidget);
        features.isEnabled.mockReturnValueOnce(false);
        expect((await loadNoteTree()).default).not.toBe(PreactNoteTreeWidget);
        expect(features.isEnabled).toHaveBeenLastCalledWith("preact-note-tree");
    });

    it("shows the prefix and the title as text, and no title of a locked note", async () => {
        vi.spyOn(protectedSessionHolder, "isProtectedSessionAvailable").mockReturnValue(false);
        const { widget, nodeOf, titleOf } = await renderTree([
            { id: "plain", title: "<b>R&D</b>" }, { id: "secret", title: "R&D" }
        ]);
        froca.notes.secret.isProtected = true;
        for (const noteId of [ "plain", "secret" ]) {
            const branch = froca.getBranch(`root_${noteId}`);
            if (branch) branch.prefix = "Pre";
            await act(async () => { await widget.updateNode(nodeOf(noteId)); });
        }
        expect(titleOf("plain")?.textContent).toBe("Pre - <b>R&D</b>");
        // The title and the prefix in one text node keep the kerning between them.
        expect(titleOf("plain")?.childNodes).toHaveLength(1);
        expect(nodeOf("plain").title).toBe("Pre - &lt;b&gt;R&amp;D&lt;&#x2F;b&gt;");
        expect(titleOf("secret")?.innerHTML).toBe("Pre - "
            + `<span class="protected-title">protected_session.locked_note_title</span>`);

        vi.mocked(protectedSessionHolder.isProtectedSessionAvailable).mockReturnValue(true);
        await act(async () => { await widget.updateNode(nodeOf("secret")); });
        expect(titleOf("secret")?.textContent).toBe("Pre - R&D");
    });

    it("reads a note as it is now, and only for the rows in the page", async () => {
        const getIcon = vi.spyOn(FNote.prototype, "getIcon");
        const { nodeOf } = await renderTree(Array.from({ length: 500 }, (_, index) => ({
            id: `many${index}`, title: `Note ${index}`
        })));
        expect(document.querySelectorAll(".fancytree-title").length).toBeLessThan(60);
        expect(getIcon).toHaveBeenCalled();
        expect(getIcon.mock.calls.length).toBeLessThan(60);

        const { data } = nodeOf("many400");
        const read = () => [ data.noteType, data.isProtected, data.subtreeHidden ];
        expect(read()).toEqual([ "text", false, false ]);
        froca.notes.many400.type = "book";
        froca.notes.many400.isProtected = true;
        expect(read()).toEqual([ "book", true, false ]);
        delete froca.notes.many400;
        expect(read()).toEqual([ "text", false, false ]);
    });

    it("leaves the children of a node for later where the caller asks for it", async () => {
        const { widget } = await renderTree([
            { id: "folder", title: "Folder", children: [ { id: "child", title: "Child" } ] }
        ]);
        const branch = froca.getBranch("root_folder", true);
        if (!branch) throw new Error("The folder has no branch.");
        branch.isExpanded = true;
        expect(widget.prepareNode(branch)?.children).toHaveLength(1);
        expect(widget.prepareNode(branch, true)?.children).toBeUndefined();
    });

    it("renders before the tab manager exists, and leaves the page with its element", async () => {
        const { tabManager } = appContext;
        appContext.tabManager = undefined as unknown as TabManager;
        const { widget, titleOf } = await renderTree([ { id: "early", title: "Early" } ]);
        expect(titleOf("early")?.textContent).toBe("Early");
        appContext.tabManager = tabManager;

        act(() => widget.cleanup());
        expect(widget.$widget.find(".tree").children()).toHaveLength(0);
    });

    it("saves nothing for a folder that a second click closes before its notes come", async () => {
        const { nodeOf, rowOf } = await renderTree([
            { id: "folder", title: "Folder", children: [ { id: "child", title: "Child" } ] },
            { id: "other", title: "Other", children: [ { id: "second", title: "Second" } ] }
        ]);
        const notes = defer<void>();
        vi.mocked(froca.loadSubTree).mockImplementation(async (noteId) => {
            await notes.promise;
            return froca.notes[noteId];
        });
        const click = () => act(() => { rowOf("folder")?.querySelector(".fancytree-expander")
            ?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
        const press = (key: string, repeat = false) => act(() => {
            document.querySelector(".fancytree-container")?.dispatchEvent(
                new KeyboardEvent("keydown", { key, repeat, bubbles: true }));
        });
        click();
        click();
        // The Left key does the same while the Right key is still held down.
        act(() => nodeOf("folder").setFocus());
        expect(nodeOf("folder").hasFocus()).toBe(true);
        press("ArrowRight");
        press("ArrowLeft");
        press("ArrowRight", true);
        // Another key opens another folder meanwhile.
        act(() => nodeOf("other").setFocus());
        press("+");
        act(() => nodeOf("folder").setFocus());
        press("ArrowRight", true);
        await act(async () => {
            notes.resolve();
            await Promise.all([ "folder", "other" ].map((noteId) => nodeOf(noteId).load()));
        });
        expect([ nodeOf("folder").isLoaded(), nodeOf("folder").isExpanded() ])
            .toEqual([ true, false ]);
        expect(server.put).toHaveBeenCalledExactlyOnceWith("branches/root_other/expanded/1");
        click();
        expect(server.put).toHaveBeenLastCalledWith("branches/root_folder/expanded/1");
    });

    it("keeps a folder closed that Left closed, although the tree is built again", async () => {
        const { widget, nodeOf } = await renderTree([
            { id: "outer", title: "Outer", children: [
                { id: "inner", title: "Inner", children: [ { id: "child", title: "Child" } ] }
            ] }
        ]);
        const run = (change: () => unknown) => act(async () => {
            void change();
            await new Promise((resume) => setTimeout(resume, 5));
        });
        const press = (key: string, repeat = false) => run(() =>
            document.querySelector(".fancytree-container")?.dispatchEvent(
                new KeyboardEvent("keydown", { key, repeat, bubbles: true })));
        await run(() => nodeOf("outer").setExpanded());
        const inner = nodeOf("inner"), notes = defer<FNote>();
        vi.mocked(froca.loadSubTree).mockReturnValueOnce(notes.promise);
        act(() => inner.setFocus());
        await press("ArrowRight");
        for (let i = 0; i < 3; i++) await press("ArrowLeft");
        expect([ nodeOf("outer").isExpanded(), nodeOf("outer").hasFocus() ])
            .toEqual([ false, true ]);
        await run(() => widget.reloadTreeFromCache());
        await run(() => notes.resolve(froca.notes.inner));
        act(() => nodeOf("outer").setFocus());
        vi.mocked(server.put).mockClear();

        // The Right key is still held down. It opens the outer folder and goes into it.
        for (let i = 0; i < 4; i++) await press("ArrowRight", true);
        expect(nodeOf("inner")).not.toBe(inner);
        expect([ nodeOf("inner").hasFocus(), nodeOf("inner").isExpanded() ])
            .toEqual([ true, false ]);
        const saved = () => vi.mocked(server.put).mock.calls.map(([ url ]) => url);
        expect(saved()).toEqual([ "branches/root_outer/expanded/1" ]);
        await press("ArrowRight");
        expect(saved()).toEqual(
            [ "branches/root_outer/expanded/1", "branches/outer_inner/expanded/1" ]);
    });

    it("asks once for a folder that opens while the one around it loads again", async () => {
        const { nodeOf, rowOf } = await renderTree([ { id: "outer", title: "Outer", children: [
            { id: "inner", title: "Inner", children: [ { id: "child", title: "Child" } ] }
        ] } ]);
        await act(async () => { await nodeOf("outer").setExpanded(); });
        vi.mocked(server.put).mockClear();
        const loadSubTree = vi.mocked(froca.loadSubTree);
        const press = (key: string) => document.querySelector(".fancytree-container")
            ?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
        const click = () => rowOf("inner")?.querySelector(".fancytree-expander")
            ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        for (const { open, close, isSaved } of [
            { open: () => press("ArrowRight"), close: () => press("ArrowLeft"), isSaved: false },
            { open: click, close: click, isSaved: false },
            { open: () => press("ArrowRight"), isSaved: true }
        ]) {
            act(() => nodeOf("inner").setFocus());
            const answers = [ defer<FNote>(), defer<FNote>() ];
            loadSubTree.mockClear();
            for (const { promise } of answers) loadSubTree.mockReturnValueOnce(promise);
            act(() => { void nodeOf("outer").load(true); });
            act(() => { open(); });
            for (const [ index, noteId ] of [ "outer", "inner" ].entries()) {
                await act(async () => {
                    if (index) close?.();
                    answers[index].resolve(froca.notes[noteId]);
                    await new Promise((resume) => setTimeout(resume, 5));
                });
                expect(loadSubTree.mock.calls).toEqual([ [ "outer" ], [ "inner" ] ]);
            }
            expect([ nodeOf("inner").isExpanded(), nodeOf("inner").isLoaded() ])
                .toEqual([ isSaved, true ]);
            expect(vi.mocked(server.put).mock.calls)
                .toEqual(isSaved ? [ [ "branches/outer_inner/expanded/1" ] ] : []);
            // The next answer for the folder takes the notes away again.
            await act(async () => { await nodeOf("outer").load(true); });
        }
    });

    it("leaves the target of a command to the user while its folder loads again", async () => {
        const { widget, nodeOf } = await renderTree([ { id: "folder", title: "Folder", children: [
            { id: "search", title: "Search", type: "search" }, { id: "result", title: "Result" }
        ] } ]);
        vi.spyOn(froca, "loadSearchNote").mockImplementation(async (noteId) => {
            froca.notes[noteId].addChild("result", `virt-${noteId}-result`, false);
            froca.branches[`virt-${noteId}-result`] = new FBranch(froca, {
                branchId: `virt-${noteId}-result`, noteId: "result", parentNoteId: noteId,
                notePosition: 10, isExpanded: false, fromSearchNote: true
            });
        });
        vi.spyOn(froca, "getNotes").mockResolvedValue([]);
        await act(async () => { await nodeOf("folder").setExpanded(); });
        const notes = defer<void>();
        vi.mocked(froca.loadSubTree).mockImplementation(async (noteId) => {
            await notes.promise;
            return froca.notes[noteId];
        });
        const reloaded = nodeOf("folder").load(true);
        await act(async () => { await nodeOf("search").setExpanded(); });
        const result = nodeOf("search").getChildren()?.[0];
        if (!result) throw new Error("The search has no result.");
        act(() => { result.setActive(); });
        result.setSelected();

        const triggerCommand = vi.spyOn(widget, "triggerCommand").mockReturnValue(undefined);
        /** The branches that Delete gets. */
        const pressDelete = () => {
            triggerCommand.mockClear();
            document.querySelector(".fancytree-container")?.dispatchEvent(new KeyboardEvent(
                "keydown", { key: "Delete", code: "Delete", bubbles: true, cancelable: true }));
            return triggerCommand.mock.calls.map(([ , data ]) =>
                (data as { selectedOrActiveBranchIds?: string[] }).selectedOrActiveBranchIds);
        };
        expect(pressDelete()).toEqual([ [ "virt-search-result" ] ]);
        await act(async () => {
            notes.resolve();
            await reloaded;
        });
        expect(pressDelete()).toEqual([ [ "virt-search-result" ] ]);
        expect(nodeOf("search").isExpanded()).toBe(true);
    });

    it("keeps an open saved search and the target of a command when its folder loads again",
        async () => {
            const { widget, nodeOf, rowOf } = await renderTree([ { id: "folder", title: "Folder",
                children: [
                    { id: "search", title: "Search", type: "search" },
                    { id: "result", title: "Result" }, { id: "other", title: "Other",
                        children: [ { id: "inner", title: "Inner" } ] }
                ]
            } ]);
            const { tree } = widget as unknown as { tree: Tree };
            let results = [ "result", "other" ];
            const get = vi.spyOn(server, "get").mockImplementation(async (url) => {
                if (url !== "search-note/search") throw new Error(`Unexpected request: ${url}`);
                return { searchResultNoteIds: results, highlightedTokens: [] };
            });
            await act(async () => { await nodeOf("folder").setExpanded(); });
            expect(get).not.toHaveBeenCalled();
            await act(async () => { await nodeOf("search").setExpanded(); });
            const resultOf = (noteId: string) => nodeOf("search").getChildren()
                ?.find(({ data }) => data.noteId === noteId);
            await act(async () => { await resultOf("other")?.setExpanded(); });
            const result = resultOf("result");
            act(() => { result?.setActive(); });
            result?.setSelected();

            const triggerCommand = vi.spyOn(widget, "triggerCommand").mockReturnValue(undefined);
            /** The branches that Delete gets. */
            const pressDelete = () => {
                triggerCommand.mockClear();
                document.querySelector(".fancytree-container")?.dispatchEvent(new KeyboardEvent(
                    "keydown", { key: "Delete", code: "Delete", bubbles: true, cancelable: true }));
                return triggerCommand.mock.calls.map(([ , data ]) =>
                    (data as { selectedOrActiveBranchIds?: string[] }).selectedOrActiveBranchIds);
            };
            const reload = async () => {
                get.mockClear();
                await act(async () => {
                    await nodeOf("folder").load(true);
                    await vi.waitFor(() =>
                        expect(tree.getNodesByRef("search")[0].isLoading()).toBe(false));
                });
                expect(get).toHaveBeenCalledOnce();
            };
            await reload();
            expect(nodeOf("search").isExpanded()).toBe(true);
            expect(pressDelete()).toEqual([ [ "virt-search-result" ] ]);
            expect([ resultOf("result"), result?.hasFocus() ]).toEqual([ result, true ]);
            // So does a folder among the results.
            expect(resultOf("other")?.isExpanded()).toBe(true);
            await act(async () => {
                const other = resultOf("other");
                if (other) await widget.updateNode(other);
            });
            expect(resultOf("other")?.isExpanded()).toBe(true);

            // The search fails. Its button runs it again.
            const report = vi.spyOn(console, "error").mockReturnValue();
            results = [ "other" ];
            get.mockRejectedValueOnce(new Error("offline"));
            await reload();
            expect(report).toHaveBeenCalledOnce();
            expect(pressDelete()).toEqual([ [ "virt-search-result" ] ]);
            expect(resultOf("result")).toBe(result);

            get.mockClear();
            await act(async () => {
                rowOf("search")?.querySelector(".refresh-search-button")
                    ?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
                await vi.waitFor(() =>
                    expect(tree.getNodesByRef("search")[0].isLoading()).toBe(false));
            });
            expect(get).toHaveBeenCalledOnce();
            expect([ resultOf("result"), result?.isSelected(), pressDelete() ])
                .toEqual([ undefined, false, [] ]);
            expect(report).toHaveBeenCalledOnce();
        });

    it("shows the first results of a saved search whose folder loads again meanwhile", async () => {
        const report = vi.spyOn(console, "error").mockReturnValue();
        for (const order of [ [ "folder", "search" ], [ "search", "folder" ] ]) {
            report.mockClear();
            const { nodeOf } = await renderTree([ { id: "folder", title: "Folder", children: [
                { id: "search", title: "Search", type: "search" }, { id: "result", title: "Result" }
            ] } ]);
            await act(async () => { await nodeOf("folder").setExpanded(); });
            const searches: ReturnType<typeof defer<object>>[] = [];
            vi.spyOn(server, "get").mockImplementation((url) => {
                if (url !== "search-note/search") throw new Error(`Unexpected request: ${url}`);
                searches.push(defer());
                return searches[searches.length - 1].promise as Promise<never>;
            });
            const folder = defer<FNote>();
            vi.mocked(froca.loadSubTree).mockReturnValueOnce(folder.promise);
            const settle = () => new Promise<void>((resume) => setTimeout(resume, 5));
            const readState = () => [ searches.length, nodeOf("search").isExpanded(),
                nodeOf("search").getChildren()?.map(({ data }) => data.noteId) ];

            const opened = nodeOf("search").setExpanded();
            const reloaded = nodeOf("folder").load(true);
            await act(settle);
            for (const name of order) {
                await act(async () => {
                    if (name === "folder") folder.resolve(froca.notes.folder);
                    else searches[0].resolve(
                        { searchResultNoteIds: [ "result" ], highlightedTokens: [] });
                    await settle();
                });
                if (name === "folder" && order[0] === name) {
                    expect(readState()).toEqual([ 1, false, undefined ]);
                }
            }
            await act(async () => { await Promise.all([ opened, reloaded ]); });
            // The search runs again behind its results, which stay if that fails.
            expect(readState(), `${order}`).toEqual([ 2, true, [ "result" ] ]);
            expect(report).not.toHaveBeenCalled();
            await act(async () => {
                searches[1].reject(new Error("offline"));
                await settle();
            });
            expect(readState()).toEqual([ 2, true, [ "result" ] ]);
            expect(report).toHaveBeenCalledOnce();
            for (const widget of widgets.splice(0)) {
                act(() => widget.cleanup());
                widget.$widget.remove();
            }
        }
    });

    it("keeps the results of a saved search, whenever its folder loads after them", async () => {
        vi.spyOn(console, "error").mockReturnValue();
        vi.spyOn(toastService, "showMessage").mockReturnValue(undefined);
        const { nodeOf, rowOf } = await renderTree([ { id: "folder", title: "Folder", children: [
            { id: "search", title: "Search", type: "search" }, { id: "result", title: "Result" }
        ] } ]);
        /** Faster than a timer, for the many runs below. */
        const run = (change: () => unknown) => act(async () => {
            void change();
            for (let i = 0; i < 100; i++) await Promise.resolve();
        });
        await run(() => nodeOf("folder").setExpanded());
        const get = vi.spyOn(server, "get");
        for (const [ selector, type ] of [
            [ ".fancytree-expander", "click" ], [ ".refresh-search-button", "mousedown" ]
        ]) {
            // The answers can meet at each step between the results and the open row.
            for (let delay = 0; delay < 40; delay++) {
                const searches = [ defer<object>(), defer<object>() ];
                get.mockReset();
                for (const { promise } of searches) {
                    get.mockReturnValueOnce(promise as Promise<never>);
                }
                await run(() => rowOf("search")?.querySelector(selector)
                    ?.dispatchEvent(new MouseEvent(type, { bubbles: true })));
                const folder = defer<FNote>();
                vi.mocked(froca.loadSubTree).mockReturnValueOnce(folder.promise);
                await run(() => nodeOf("folder").load(true));
                await run(async () => {
                    searches[0].resolve(
                        { searchResultNoteIds: [ "result" ], highlightedTokens: [] });
                    for (let i = 0; i < delay; i++) await Promise.resolve();
                    folder.resolve(froca.notes.folder);
                });
                await run(() => searches[1].reject(new Error("offline")));
                const search = nodeOf("search");
                expect([ get.mock.calls.length, search.isExpanded(),
                    search.getChildren()?.map(({ data }) => data.noteId) ], `${type} ${delay}`)
                    .toEqual([ 2, true, [ "result" ] ]);
                expect(rowOf("search")?.className).not.toContain("fancytree-loading");

                await run(() => search.setExpanded(false));
                await run(() => nodeOf("folder").load(true));
                expect(search.isLoaded()).toBe(false);
            }
        }
    });

    it("shows the results of the refresh button first when the folder loads again", async () => {
        const report = vi.spyOn(console, "error").mockReturnValue();
        const showMessage = vi.spyOn(toastService, "showMessage").mockReturnValue(undefined);
        for (const state of [ "new", "closed", "open" ]) {
            for (const isFolderFirst of [ true, false ]) {
                vi.clearAllMocks();
                const { nodeOf, rowOf } = await renderTree([
                    { id: "folder", title: "Folder", children: [
                        { id: "search", title: "Search", type: "search" },
                        { id: "old", title: "Old" }, { id: "result", title: "Result" }
                    ] }
                ]);
                const settle = () => new Promise<void>((resume) => setTimeout(resume, 5));
                const run = (change: () => unknown) => act(async () => {
                    void change();
                    await settle();
                });
                const listResults = (...noteIds: string[]) =>
                    ({ searchResultNoteIds: noteIds, highlightedTokens: [] });
                const get = vi.spyOn(server, "get").mockResolvedValue(listResults("old"));
                await run(() => nodeOf("folder").setExpanded());
                if (state !== "new") await run(() => nodeOf("search").setExpanded());
                if (state === "closed") await run(() => nodeOf("search").setExpanded(false));
                const readState = () => [ get.mock.calls.length, nodeOf("search").isExpanded(),
                    nodeOf("search").getChildren()?.map(({ data }) => data.noteId) ];

                const searches = [ defer<object>(), defer<object>() ];
                get.mockReset();
                for (const { promise } of searches) {
                    get.mockReturnValueOnce(promise as Promise<never>);
                }
                const folder = defer<FNote>();
                vi.mocked(froca.loadSubTree).mockReturnValueOnce(folder.promise);
                const steps = [
                    () => rowOf("search")?.querySelector(".refresh-search-button")
                        ?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })),
                    () => nodeOf("folder").load(true)
                ];
                // The button is pressed before the folder loads again, or meanwhile.
                for (const step of isFolderFirst ? steps.reverse() : steps) await run(step);
                await run(() => folder.resolve(froca.notes.folder));
                expect(showMessage).not.toHaveBeenCalled();
                await run(() => searches[0].resolve(listResults("result")));
                const shown = [ isFolderFirst ? 1 : 2, true, [ "result" ] ];
                expect(readState(), `${state} ${isFolderFirst}`).toEqual(shown);
                expect(showMessage).toHaveBeenCalledOnce();

                if (!isFolderFirst) {
                    await run(() => searches[1].reject(new Error("offline")));
                    expect(report).toHaveBeenCalledOnce();
                    expect(readState()).toEqual(shown);
                }
                for (const widget of widgets.splice(0)) {
                    act(() => widget.cleanup());
                    widget.$widget.remove();
                }
            }
        }
    });

    it("reports a search once that fails for the refresh button and for its folder", async () => {
        const report = vi.spyOn(console, "error").mockReturnValue();
        const showMessage = vi.spyOn(toastService, "showMessage").mockReturnValue(undefined);
        const { nodeOf, rowOf } = await renderTree([ { id: "folder", title: "Folder", children: [
            { id: "search", title: "Search", type: "search" }, { id: "result", title: "Result" }
        ] } ]);
        const settle = () => new Promise<void>((resume) => setTimeout(resume, 5));
        const get = vi.spyOn(server, "get").mockResolvedValue(
            { searchResultNoteIds: [ "result" ], highlightedTokens: [] });
        const steps: Record<string, () => unknown> = {
            folder: () => nodeOf("folder").load(true),
            button: () => rowOf("search")?.querySelector(".refresh-search-button")
                ?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }))
        };
        await act(async () => { await nodeOf("folder").setExpanded(); });
        await act(async () => { await nodeOf("search").setExpanded(); });
        for (const order of [
            [ "button" ], [ "folder" ], [ "button", "folder" ], [ "folder", "button" ]
        ]) {
            report.mockClear();
            const search = defer<object>();
            get.mockReturnValue(search.promise as Promise<never>);
            for (const step of order) {
                await act(async () => {
                    void steps[step]();
                    await settle();
                });
            }
            await act(async () => {
                search.reject(new Error("offline"));
                await settle();
            });
            expect(report, `${order}`).toHaveBeenCalledOnce();
            expect(showMessage).not.toHaveBeenCalled();
            expect(nodeOf("search").getChildren()).toHaveLength(1);
            expect(rowOf("search")?.className).not.toContain("fancytree-loading");
        }
    });

    /** Presses the refresh button of a search, does the steps, and then answers the request. */
    async function refreshSearch(steps: string[], { isOpen = true, results = [ "b" ] } = {}) {
        const { widget, nodeOf, rowOf } = await renderTree([
            { id: "folder", title: "Folder", children: [
                { id: "search", title: "Search", type: "search" },
                { id: "a", title: "A" }, { id: "b", title: "B" }
            ] }
        ]);
        const listResults = (noteIds: string[]) =>
            ({ searchResultNoteIds: noteIds, highlightedTokens: [] });
        const get = vi.spyOn(server, "get").mockResolvedValue(listResults([ "a", "b" ]));
        const run = (change: () => unknown) => act(async () => {
            void change();
            await new Promise((resume) => setTimeout(resume, 5));
        });
        const click = () => rowOf("search")?.querySelector(".fancytree-expander")
            ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        await run(() => nodeOf("folder").setExpanded());
        if (isOpen) await run(click);
        const search = nodeOf("search");
        const first = defer<object>();
        get.mockClear();
        get.mockReturnValueOnce(first.promise as Promise<never>);
        const press = () => rowOf("search")?.querySelector(".refresh-search-button")
            ?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
        await run(press);

        const folder = defer<FNote>();
        const changes: Record<string, () => unknown> = {
            click,
            press,
            reload: () => nodeOf("folder").load(true),
            "reload late": () => {
                vi.mocked(froca.loadSubTree).mockReturnValueOnce(folder.promise);
                return nodeOf("folder").load(true);
            },
            reorder: () => {
                const loadResults = new LoadResults([]);
                loadResults.addNoteReordering("search", "other");
                return widget.entitiesReloadedEvent({ loadResults });
            },
            remove: () => {
                const other = Object.assign(Object.create(FNote.prototype), froca.notes.folder,
                    { children: [ "a", "b" ] });
                vi.mocked(froca.loadSubTree).mockResolvedValueOnce(other);
                return nodeOf("folder").load(true);
            }
        };
        for (const step of steps) await run(changes[step]);
        await run(() => first.resolve(listResults(results)));
        const answerFolder = () => folder.resolve(froca.notes.folder);
        return { search, rowOf, get, run, click, answerFolder };
    }

    it("runs a search again that was reordered only if it is open", async () => {
        vi.spyOn(toastService, "showMessage").mockReturnValue(undefined);
        for (const steps of [ [ "reorder", "reload", "click" ], [ "reload", "reorder", "click" ],
            [ "click", "reorder", "reload" ], [ "reload late", "reorder", "click" ],
            [ "reload late", "click", "reorder" ], [ "reorder", "click" ],
            [ "click", "reorder" ] ]) {
            const { search, rowOf, get, run, click, answerFolder } = await refreshSearch(steps);
            for (const change of [ () => {}, answerFolder ]) {
                await run(change);
                expect(get, `${steps}`).toHaveBeenCalledOnce();
                expect([ search.isExpanded(), search.isLoaded() ]).toEqual([ false, false ]);
                expect(rowOf("search")?.className).not.toContain("fancytree-loading");
            }
            await run(click);
            expect(get).toHaveBeenCalledTimes(2);
            expect(search.getChildren()).toHaveLength(2);
            for (const widget of widgets.splice(0)) {
                act(() => widget.cleanup());
                widget.$widget.remove();
            }
        }
        const { search, get } = await refreshSearch([ "reorder", "reload" ]);
        expect(get).toHaveBeenCalledTimes(2);
        expect([ search.isExpanded(), search.getChildren()?.length ]).toEqual([ true, 2 ]);
    });

    it("says that a search was refreshed only if the tree has the results", async () => {
        const showMessage = vi.spyOn(toastService, "showMessage").mockReturnValue(undefined);
        for (const { steps, count, ...options } of [
            { steps: [ "reload", "click" ], isOpen: false },
            { steps: [ "click", "reload" ], isOpen: false },
            { steps: [ "reload", "click" ] },
            { steps: [ "remove" ], isOpen: false },
            { steps: [ "remove" ] },
            // The results stay for the next time that the search opens.
            { steps: [ "click" ], isOpen: false, count: 1 },
            { steps: [ "click" ], count: 1 },
            { steps: [], isOpen: false, results: [], count: 0 },
            // The search runs twice, and finds two notes then.
            { steps: [ "reload" ], count: 2 },
            { steps: [ "press" ], count: 2 },
            { steps: [ "press" ], isOpen: false, count: 2 },
            { steps: [ "reload", "click", "press" ], isOpen: false, count: 2 }
        ]) {
            showMessage.mockClear();
            const { search } = await refreshSearch(steps, options);
            const message = JSON.stringify([ steps, options ]);
            expect(showMessage, message).toHaveBeenCalledTimes(count === undefined ? 0 : 1);
            if (count !== undefined) expect(search.getChildren(), message).toHaveLength(count);
            for (const widget of widgets.splice(0)) {
                act(() => widget.cleanup());
                widget.$widget.remove();
            }
        }
    });

    it("does not run a saved search again that was closed before its results came", async () => {
        for (const order of [ [ "click", "folder" ], [ "folder", "click" ] ]) {
            const { nodeOf, rowOf } = await renderTree([
                { id: "folder", title: "Folder", children: [
                    { id: "search", title: "Search", type: "search" },
                    { id: "result", title: "Result" }
                ] }
            ]);
            await act(async () => { await nodeOf("folder").setExpanded(); });
            const first = defer<object>();
            const results = { searchResultNoteIds: [ "result" ], highlightedTokens: [] };
            const get = vi.spyOn(server, "get").mockResolvedValue(results)
                .mockReturnValueOnce(first.promise as Promise<never>);
            get.mockClear();
            const folder = defer<FNote>();
            vi.mocked(froca.loadSubTree).mockReturnValueOnce(folder.promise);
            const settle = () => new Promise<void>((resume) => setTimeout(resume, 5));
            const steps: Record<string, () => unknown> = {
                click: () => rowOf("search")?.querySelector(".fancytree-expander")
                    ?.dispatchEvent(new MouseEvent("click", { bubbles: true })),
                folder: () => folder.resolve(froca.notes.folder),
                refresh: () => void nodeOf("folder").load(true),
                results: () => first.resolve(results)
            };
            for (const step of [ "click", "refresh", ...order, "results" ]) {
                await act(async () => {
                    steps[step]();
                    await settle();
                });
            }
            expect(get, `${order}`).toHaveBeenCalledOnce();
            expect(nodeOf("search").isExpanded()).toBe(false);
            expect(rowOf("search")?.className).not.toContain("fancytree-loading");

            // It runs again once the user opens it.
            await act(async () => {
                steps.click();
                await settle();
            });
            expect(get).toHaveBeenCalledTimes(2);
            expect(nodeOf("search").isExpanded()).toBe(true);
            expect(nodeOf("search").getChildren()).toHaveLength(1);
            for (const widget of widgets.splice(0)) {
                act(() => widget.cleanup());
                widget.$widget.remove();
            }
        }
    });

    it("keeps a new note that comes while an older answer for its folder is on its way",
        async () => {
            const { nodeOf, widget } = await renderTree([
                { id: "folder", title: "Folder", children: [ { id: "old", title: "Old" } ] }
            ]);
            await act(async () => { await nodeOf("folder").setExpanded(); });
            // The first answer is from before the new note.
            const older: FNote = Object.assign(Object.create(FNote.prototype), froca.notes.folder,
                { children: [ "old" ] });
            const [ first, second ] = [ defer<FNote>(), defer<FNote>() ];
            vi.mocked(froca.loadSubTree).mockReturnValueOnce(first.promise)
                .mockReturnValue(second.promise);
            const reloaded = nodeOf("folder").load(true);
            buildNote({ id: "new", title: "New" });
            froca.branches.folder_new = new FBranch(froca, {
                branchId: "folder_new", noteId: "new", parentNoteId: "folder", notePosition: 20,
                isExpanded: false, fromSearchNote: false
            });
            froca.notes.folder.addChild("new", "folder_new", false);
            const loadResults = new LoadResults([]);
            loadResults.addBranch("folder_new", "other");
            vi.spyOn(loadResults, "getBranchRows").mockReturnValue([ {
                branchId: "folder_new", noteId: "new", parentNoteId: "folder", componentId: "other"
            } ]);
            await act(async () => { await widget.entitiesReloadedEvent({ loadResults }); });
            const added = nodeOf("new");
            added.setSelected();
            await act(async () => {
                first.resolve(older);
                await new Promise((resume) => setTimeout(resume));
            });
            expect(nodeOf("new")).toBe(added);
            await act(async () => {
                second.resolve(froca.notes.folder);
                await reloaded;
            });
            expect([ nodeOf("new"), added.isSelected() ]).toEqual([ added, true ]);
        });

    it("saves a folder as open that a click opens after it was hoisted for a moment",
        async () => {
            const { widget, nodeOf, rowOf } = await renderTree([
                { id: "folder", title: "Folder", children: [ { id: "child", title: "Child" } ] }
            ]);
            const notes = defer<void>();
            vi.mocked(froca.loadSubTree).mockImplementation(async (noteId) => {
                await notes.promise;
                return froca.notes[noteId];
            });
            const { tree } = widget as unknown as { tree: Tree<{ noteId: string }> };
            act(() => tree.filterBranches(({ data }) => data.noteId === "folder"));
            act(() => tree.clearFilter());
            act(() => { rowOf("folder")?.querySelector(".fancytree-expander")
                ?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
            await act(async () => {
                notes.resolve();
                await nodeOf("folder").load();
            });
            expect(nodeOf("folder").isExpanded()).toBe(true);
            expect(server.put).toHaveBeenCalledExactlyOnceWith("branches/root_folder/expanded/1");
            act(() => widget.reloadTreeFromCache());
            expect(nodeOf("folder").isExpanded()).toBe(true);
        });

    it("fills a drag with the dragged notes, and the mark of a drag from the tree", async () => {
        const { rowOf } = await renderTree([ { id: "a", title: "A" } ]);
        const data = new DataTransfer();
        data.setDragImage = () => {};
        const event = new MouseEvent("dragstart", { bubbles: true, cancelable: true });
        Object.defineProperty(event, "dataTransfer", { value: data });
        act(() => { rowOf("a")?.dispatchEvent(event); });
        expect(data.getData(TREE_CLIPBOARD_TYPE)).toBe("a");
        expect(JSON.parse(data.getData("text"))).toEqual([
            expect.objectContaining({ noteId: "a", branchId: "root_a" }) ]);
    });

    it("moves the selected notes alike, whichever of them the drag starts on", async () => {
        const moveBeforeBranch = vi.spyOn(branchService, "moveBeforeBranch")
            .mockResolvedValue(true);
        const { nodeOf, rowOf } = await renderTree(
            [ "a", "b", "c" ].map((id) => ({ id, title: id })));
        for (const noteId of [ "a", "c" ]) act(() => nodeOf(noteId).setSelected());
        const row = rowOf("b");
        if (row) row.getBoundingClientRect = () => new DOMRect(0, 0, 200, 40);

        for (const start of [ "a", "c" ]) {
            const data = new DataTransfer();
            data.setDragImage = () => {};
            for (const type of [ "dragstart", "dragover", "drop" ]) {
                const noteId = type === "dragstart" ? start : "b";
                const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientY: 2 });
                Object.defineProperty(event, "dataTransfer", { value: data });
                act(() => { rowOf(noteId)?.dispatchEvent(event); });
            }
            expect(moveBeforeBranch, start)
                .toHaveBeenCalledExactlyOnceWith([ "root_a", "root_c" ], "root_b");
            moveBeforeBranch.mockClear();
        }
    });

    it("moves a folder with the notes in it, whichever of them the drag starts on", async () => {
        const moveToParentNote = vi.spyOn(branchService, "moveToParentNote")
            .mockResolvedValue(true);
        const { nodeOf, rowOf } = await renderTree([
            { id: "a", title: "A", children: [ { id: "a1", title: "A1" } ] },
            { id: "c", title: "C" }
        ]);
        await act(async () => { await nodeOf("a").setExpanded(); });
        for (const noteId of [ "a", "a1" ]) act(() => nodeOf(noteId).setSelected());
        const row = rowOf("c");
        if (row) row.getBoundingClientRect = () => new DOMRect(0, 0, 200, 40);
        for (const start of [ "a", "a1" ]) {
            const data = new DataTransfer();
            data.setDragImage = () => {};
            for (const type of [ "dragstart", "dragover", "drop" ]) {
                const event = new MouseEvent(type,
                    { bubbles: true, cancelable: true, clientY: 20 });
                Object.defineProperty(event, "dataTransfer", { value: data });
                act(() => { rowOf(type === "dragstart" ? start : "c")?.dispatchEvent(event); });
            }
            expect(moveToParentNote.mock.calls.map((args) => args.slice(0, 2)), start)
                .toEqual([ [ [ "root_a" ], "root_c" ] ]);
            moveToParentNote.mockClear();
        }
    });

    it("includes selected notes out of the page in the commands", async () => {
        const { widget, nodeOf, rowOf } = await renderTree(Array.from({ length: 200 },
            (_, index) => ({ id: `n${index}`, title: `N${index}` })));
        for (const noteId of [ "n1", "n150" ]) act(() => nodeOf(noteId).setSelected());
        expect([ !!rowOf("n1"), !!rowOf("n150") ]).toEqual([ true, false ]);
        expect(widget.getSelectedOrActiveNoteIds(nodeOf("n1"))).toEqual([ "n1", "n150" ]);
    });

    it("keeps the selection and the active note when the tree is built again", async () => {
        const { widget, nodeOf } = await renderTree([
            { id: "a", title: "A" }, { id: "b", title: "B" }
        ]);
        nodeOf("a").setSelected();
        nodeOf("b").setActive(true, { noEvents: true });
        await act(async () => { await widget.reloadTreeFromCache(); });
        expect(nodeOf("a").isSelected()).toBe(true);
        expect(widget.getActiveNode()).toBe(nodeOf("b"));
    });

    it("drops the selection in a closed folder when the tree is built again", async () => {
        const { widget, nodeOf } = await renderTree([
            { id: "folder", title: "Folder", children: [ { id: "a", title: "A" } ] },
            { id: "b", title: "B" }
        ]);
        await act(async () => { await nodeOf("folder").setExpanded(); });
        for (const noteId of [ "a", "b" ]) nodeOf(noteId).setSelected();
        await act(async () => { await nodeOf("folder").setExpanded(false); });
        await act(async () => { await widget.reloadTreeFromCache(); });
        await act(async () => { await nodeOf("folder").setExpanded(); });
        expect([ "a", "b" ].map((noteId) => nodeOf(noteId).isSelected())).toEqual([ false, true ]);
    });

    describe("the reminder sign", () => {
        const TIME = "2026-12-20 08:00:00.000Z";
        const reminded = { id: "reminded", title: "Reminded", "#reminder": "2026-12-20 10:00" };

        /** Answers the next reads of the status. */
        function setStatus(status?: string) {
            return vi.spyOn(server, "postWithSilentErrors")
                .mockResolvedValue(status ? { reminded: { status, time: TIME } } : {});
        }

        it("shows once a status is known, and follows it", async () => {
            const post = setStatus("scheduled");
            const { widget, titleOf } = await renderTree([ reminded, { id: "b", title: "B" } ]);
            const signOf = () => titleOf("reminded")?.querySelector(".reminder-indicator");
            const refresh = (noteIds: string[] | null) =>
                act(async () => { widget.reminderStatusChangedEvent({ noteIds }); });
            await vi.waitFor(() => expect(signOf()?.className)
                .toBe("note-indicator-icon reminder-indicator reminder-scheduled"));
            expect(signOf()?.getAttribute("title")).toContain("reminder-indicator-tooltip");
            expect(post).toHaveBeenCalledExactlyOnceWith(
                "reminders/status", { noteIds: [ "reminded" ] });
            expect(titleOf("b")?.querySelector(".reminder-indicator")).toBeNull();

            const sign = signOf();
            setStatus("due");
            await refresh([ "reminded" ]);
            await vi.waitFor(() => expect(sign?.className).toContain("reminder-due"));
            setStatus("dismissed");
            await refresh(null);
            await vi.waitFor(() => expect(sign?.className).toContain("reminder-dismissed"));
            expect(signOf()).toBe(sign);

            // A failed read leaves the sign as it is, and an answer without a status removes it.
            const failed = vi.spyOn(server, "postWithSilentErrors")
                .mockRejectedValue(new Error("offline"));
            failed.mockClear();
            await refresh([ "reminded" ]);
            await vi.waitFor(() => expect(failed).toHaveBeenCalled());
            expect(signOf()?.className).toContain("reminder-dismissed");
            setStatus(undefined);
            await refresh([ "reminded" ]);
            await vi.waitFor(() => expect(signOf()).toBeFalsy());
        });

        it("shows the last status at once in a row that comes back into the page", async () => {
            setStatus("scheduled");
            const { nodeOf, titleOf } = await renderTree([
                { id: "folder", title: "Folder", children: [ reminded ] }
            ]);
            const sign = () => titleOf("reminded")?.querySelector(".reminder-indicator");
            const toggle = (isExpanded: boolean) => act(async () => {
                await nodeOf("folder").setExpanded(isExpanded, { noAnimation: true });
            });
            /** Takes the row out of the page and back, and answers its read with no status. */
            const showAgain = async () => {
                await toggle(false);
                const { promise, resolve } = defer<object>();
                const post = vi.spyOn(server, "postWithSilentErrors").mockReturnValue(promise);
                post.mockClear();
                await toggle(true);
                await vi.waitFor(() => expect(post).toHaveBeenCalled());
                const firstSign = sign()?.className;
                await act(async () => resolve({}));
                await vi.waitFor(() => expect(sign()).toBeFalsy());
                return firstSign;
            };
            await toggle(true);
            await vi.waitFor(() => expect(sign()).toBeTruthy());
            expect(await showAgain()).toContain("reminder-scheduled");
            expect(await showAgain()).toBeUndefined();
        });
    });
});
