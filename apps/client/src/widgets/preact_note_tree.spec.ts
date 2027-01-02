import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import appContext from "../components/app_context.js";
import type TabManager from "../components/tab_manager.js";
import FBranch from "../entities/fbranch.js";
import FNote from "../entities/fnote.js";
import froca from "../services/froca.js";
import protectedSessionHolder from "../services/protected_session_holder.js";
import server from "../services/server.js";
import { buildNote } from "../test/easy-froca.js";
import { addDragProperties, defer } from "../test/tree_scene.jsx";
import { loadNoteTree } from "./note_tree_view.js";
import PreactNoteTreeWidget from "./preact_note_tree.js";
import { TREE_CLIPBOARD_TYPE } from "./react/hooks/drag.js";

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
