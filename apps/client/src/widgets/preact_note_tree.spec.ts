import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import appContext from "../components/app_context.js";
import type TabManager from "../components/tab_manager.js";
import FBranch from "../entities/fbranch.js";
import FNote from "../entities/fnote.js";
import branchService from "../services/branches.js";
import froca from "../services/froca.js";
import keyboardActionsService from "../services/keyboard_actions.js";
import protectedSessionHolder from "../services/protected_session_holder.js";
import server from "../services/server.js";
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
            { id: "folder", title: "Folder", children: [ { id: "child", title: "Child" } ] }
        ]);
        const notes = defer<void>();
        vi.mocked(froca.loadSubTree).mockImplementation(async (noteId) => {
            await notes.promise;
            return froca.notes[noteId];
        });
        const click = () => act(() => { rowOf("folder")?.querySelector(".fancytree-expander")
            ?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
        click();
        click();
        await act(async () => {
            notes.resolve();
            await nodeOf("folder").load();
        });
        expect([ nodeOf("folder").isLoaded(), nodeOf("folder").isExpanded() ])
            .toEqual([ true, false ]);
        expect(server.put).not.toHaveBeenCalled();
        click();
        expect(server.put).toHaveBeenCalledExactlyOnceWith("branches/root_folder/expanded/1");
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
