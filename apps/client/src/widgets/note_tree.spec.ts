import $ from "jquery";
import { afterEach, describe, expect, it, vi } from "vitest";

import appContext from "../components/app_context.js";
import type { EventData } from "../components/app_context.js";
import type TabManager from "../components/tab_manager.js";
import FBranch from "../entities/fbranch.js";
import branchService from "../services/branches.js";
import froca from "../services/froca.js";
import frocaUpdater from "../services/froca_updater.js";
import hoistedNoteService from "../services/hoisted_note.js";
import keyboardActionsService from "../services/keyboard_actions.js";
import LoadResults from "../services/load_results.js";
import noteCreateService from "../services/note_create.js";
import options from "../services/options.js";
import protectedSessionHolder from "../services/protected_session_holder.js";
import server from "../services/server.js";
import type { EntityChange } from "../server_types.js";
import treeService from "../services/tree.js";
import ws from "../services/ws.js";
import { buildNote } from "../test/easy-froca.js";
import { formatDateTime } from "../utils/formatters.js";
import NoteTreeWidget, { publishDropMarkerShift } from "./fancytree_note_tree.js";

vi.mock("../services/import.js", () => ({ uploadFiles: vi.fn() }));
vi.mock("../plugins/plugins.js", () => ({ whenPluginsListed: () => Promise.resolve() }));
vi.mock("../services/i18n.js", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../services/i18n.js")>()),
    t: (key: string, values?: object) => (values ? `${key} ${JSON.stringify(values)}` : key)
}));

type EnhanceTitle = (event: Event, data: unknown) => Promise<void>;

describe("fancytree scrollIntoView patch", () => {
    it("resolves instead of crashing for a node without rendered markup (#10407)", async () => {
        const $tree = $("<div>").appendTo(document.body);

        try {
            $tree.fancytree({
                source: [
                    {
                        title: "parent",
                        key: "parent",
                        expanded: true,
                        children: [{ title: "child", key: "child" }]
                    }
                ]
            });

            const tree: Fancytree.Fancytree = $tree.fancytree("getTree");

            // The rendered node scrolls normally.
            await tree.getNodeByKey("child").scrollIntoView();

            // Simulate a batchUpdate() window: rendering is suspended while nodes are
            // recreated (as entitiesReloadedEvent does via node.load(true) during a sync).
            tree.enableUpdate(false);
            const parent = tree.getNodeByKey("parent");
            parent.removeChildren();
            parent.addChildren({ title: "recreated child", key: "recreated" });
            // node.load() restores the expanded flag the same way after a forced reload
            await parent.setExpanded(true, { noAnimation: true, noEvents: true });

            const recreated = tree.getNodeByKey("recreated");
            expect(recreated.span).toBeFalsy(); // no markup was created,
            expect(recreated.isVisible()).toBe(true); // yet fancytree considers the node visible

            // Without the patch both of these threw
            // "TypeError: Cannot read properties of undefined (reading 'top')".
            await recreated.scrollIntoView();
            await recreated.setActive(true, { noEvents: true, noFocus: true });

            tree.enableUpdate(true);
            expect(recreated.span).toBeTruthy(); // re-enabling updates renders the node
        } finally {
            $tree.remove();
        }
    });
});

describe("NoteTreeWidget", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    /** Renders the widget shallowly — fancytree init (which needs a live froca tree) is stubbed out. */
    async function renderWidget() {
        const widget = new NoteTreeWidget();
        vi.spyOn(widget, "initTree").mockImplementation(() => {});
        widget.doRender();
        // Let doRender's init promise chain settle against the stub above.
        await new Promise((resolve) => setTimeout(resolve));
        return widget;
    }

    it("shows the shortcuts of its buttons, as it renders after the startup", async () => {
        const updateDisplayedShortcuts = vi.spyOn(keyboardActionsService, "updateDisplayedShortcuts")
            .mockImplementation(() => {});
        const widget = await renderWidget();

        const [ $container ] = updateDisplayedShortcuts.mock.calls[0] ?? [];
        expect($container?.find("[data-trigger-command=collapseTree]")).toHaveLength(1);
        expect($container?.find("[data-trigger-command=scrollToActiveNote]")).toHaveLength(1);
        expect(widget.$widget.has($container?.get(0) ?? "")).toHaveLength(1);
    });

    it("creates new notes in the tree's own note context (not the active tab's)", async () => {
        const widget = await renderWidget();
        const noteContext = { ntxId: "popup-ctx" };
        (widget as { noteContext?: unknown }).noteContext = noteContext;

        const fakeNode = { data: { isProtected: true } };
        vi.spyOn($.ui.fancytree, "getNode").mockReturnValue(fakeNode as unknown as Fancytree.FancytreeNode);
        vi.spyOn(treeService, "getNotePath").mockReturnValue("root/parent");
        const createNote = vi.spyOn(noteCreateService, "createNote").mockResolvedValue(undefined as never);

        const button = document.createElement("div");
        button.className = "add-note-button";
        widget.$widget.find(".tree").append(button);
        button.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));

        expect(createNote).toHaveBeenCalledWith("root/parent", {
            isProtected: true,
            noteContext
        });
    });

    it("opens a new launcher in the tree's own note context, keeping the dialog that holds the tree open", async () => {
        const widget = await renderWidget();
        const treeContext = { ntxId: "_tree-popup", setNote: vi.fn() };
        const activeContext = { ntxId: "tab", setNote: vi.fn() };
        (widget as { noteContext?: unknown }).noteContext = treeContext;
        vi.spyOn(server, "post").mockResolvedValue({ success: true, note: { noteId: "newLauncher" } });
        vi.spyOn(ws, "waitForMaxKnownEntityChangeId").mockResolvedValue(undefined);

        const tabManager = appContext.tabManager;
        appContext.tabManager = { getActiveContext: () => activeContext } as unknown as TabManager;
        try {
            await widget.createLauncherNote({ data: { noteId: "_lbVisibleLaunchers" } } as unknown as Fancytree.FancytreeNode, "note");
        } finally {
            appContext.tabManager = tabManager;
        }

        expect(treeContext.setNote).toHaveBeenCalledWith("newLauncher", { keepActiveDialog: true });
        expect(activeContext.setNote).not.toHaveBeenCalled();
    });

    it("refresh() consults hoisting with the tree's own hoistedNoteId for hidden-subtree paths", async () => {
        const widget = await renderWidget();
        (widget as { noteContext?: unknown }).noteContext = {
            notePath: "root/_hidden/_taskStates",
            hoistedNoteId: "_taskStates"
        };

        // Neutralise the parts of refresh() that need a live fancytree.
        vi.spyOn(widget, "isEnabled").mockReturnValue(false);
        vi.spyOn(widget, "activityDetected").mockImplementation(() => {});
        vi.spyOn(widget, "getActiveNode").mockReturnValue(null);
        vi.spyOn(widget, "getNodeFromPath").mockResolvedValue(undefined);
        vi.spyOn(widget, "filterHoistedBranch").mockResolvedValue(undefined);
        const isHoisted = vi.spyOn(hoistedNoteService, "isHoistedInHiddenSubtree").mockResolvedValue(false);

        await widget.refresh();

        // The popup's own hoisted note is passed explicitly — not the active tab's.
        expect(isHoisted).toHaveBeenCalledWith("_taskStates");
    });

    it("brings the first active note into view at once, and later ones with the scroll animation", async () => {
        const widget = await renderWidget();
        (widget as { noteContext?: unknown }).noteContext = { notePath: "root/child", hoistedNoteId: "root" };
        vi.spyOn(options, "is").mockImplementation((name) => name === "treeScrollFollowNavigation");
        vi.spyOn(widget, "activityDetected").mockImplementation(() => {});
        vi.spyOn(widget, "filterHoistedBranch").mockResolvedValue(undefined);
        const calls: string[] = [];
        const node = {
            isVisible: () => true,
            scrollIntoView: vi.fn((effects: boolean) => { calls.push(`scrollIntoView ${effects}`); }),
            setActive: vi.fn(() => { calls.push("setActive"); })
        };
        vi.spyOn(widget, "getNodeFromPath").mockResolvedValue(node as unknown as Fancytree.FancytreeNode);
        const getActiveNode = vi.spyOn(widget, "getActiveNode").mockReturnValue(null);

        await widget.refresh();
        expect(calls).toEqual([ "scrollIntoView false", "setActive" ]);

        calls.length = 0;
        getActiveNode.mockReturnValue({
            hasFocus: () => false, setActive: () => {}, setFocus: () => {}
        } as unknown as Fancytree.FancytreeNode);
        await widget.refresh();
        expect(calls).toEqual([ "setActive" ]);
    });

    it("animates the folders only while motion is on", async () => {
        const is = vi.spyOn(options, "is").mockReturnValue(false);
        expect((await captureEnhanceTitle()).treeOptions?.toggleEffect).toBe(false);
        // Fancytree has an effect of its own for an option without a value.
        is.mockImplementation((name) => name === "motionEnabled");
        expect((await captureEnhanceTitle()).treeOptions?.toggleEffect).toBeUndefined();
    });

    it("shows a tooltip only for a title that sticks out of the tree", async () => {
        const widget = await renderWidget();
        const tree = widget.$widget.appendTo(document.body).find(".tree")[0];
        const title = document.createElement("span");
        title.className = "fancytree-title";
        title.textContent = "C";
        tree.append(title);
        const place = (el: HTMLElement, offset: number, size: number) => {
            vi.spyOn(el, "getBoundingClientRect").mockReturnValue(
                { top: offset, left: offset, width: size, height: size } as DOMRect);
            vi.spyOn(el, "getClientRects").mockReturnValue([ {} ] as unknown as DOMRectList);
            vi.spyOn(el, "offsetWidth", "get").mockReturnValue(size);
            vi.spyOn(el, "offsetHeight", "get").mockReturnValue(size);
            el.style.width = el.style.height = `${size}px`;
        };
        const tooltipFor = (offset: number, size: number) => {
            place(title, offset, size);
            title.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
            return title.title;
        };
        try {
            place(tree, 0, 100);
            expect(tooltipFor(10, 200)).toBe("C");
            expect(tooltipFor(10, 20)).toBe("");
        } finally {
            widget.$widget.remove();
        }
    });

    it("follows the display density option, also when it changes", async () => {
        options.set("treeDensity", "dense");
        const widget = await renderWidget();
        vi.spyOn(widget, "activityDetected").mockImplementation(() => {});
        expect(widget.$widget.hasClass("dense")).toBe(true);

        options.set("treeDensity", "relaxed");
        await widget.entitiesReloadedEvent({
            loadResults: {
                isOptionReloaded: (name: string) => name === "treeDensity",
                isEmptyForTree: () => true
            }
        } as unknown as EventData<"entitiesReloaded">);
        expect(widget.$widget.hasClass("dense")).toBe(false);
    });

    describe("the title of a protected note", () => {
        function prepareProtectedNode(isUnlocked: boolean) {
            vi.spyOn(protectedSessionHolder, "isProtectedSessionAvailable").mockReturnValue(isUnlocked);
            const parent = buildNote({ title: "Parent", children: [ { title: "R&D" } ] });
            const childNoteId = parent.children[0];
            const branch = froca.getBranch(`${parent.noteId}_${childNoteId}`);
            if (!branch) {
                throw new Error("fixture missing");
            }
            froca.notes[childNoteId].isProtected = true;
            branch.prefix = "Prefix";

            return new NoteTreeWidget().prepareNode(branch);
        }

        it("reads Protected while the protected session is locked", () => {
            const label = `<span class="protected-title">protected_session.locked_note_title</span>`;
            expect(prepareProtectedNode(false)?.title).toBe(`Prefix - ${label}`);
        });

        it("reads the note's own title inside the protected session", () => {
            expect(prepareProtectedNode(true)?.title).toBe("Prefix - R&amp;D");
        });
    });

    describe("restoring the active node after an entity reload", () => {
        async function reload(follow: boolean) {
            const widget = await renderWidget();
            vi.spyOn(options, "is").mockImplementation((name) => name === "treeScrollFollowNavigation" && follow);
            vi.spyOn(widget, "activityDetected").mockImplementation(() => {});
            vi.spyOn(widget, "getActiveNode").mockReturnValue({ hasFocus: () => false } as Fancytree.FancytreeNode);
            vi.spyOn(treeService, "getNotePath").mockReturnValue("root/parent/child");

            const tree = { options: { activeVisible: true } };
            (widget as unknown as { tree: unknown }).tree = tree;
            let activeVisibleOnActivation: boolean | undefined;
            const node = {
                data: { noteId: "child" },
                setActive: vi.fn(() => {
                    activeVisibleOnActivation = tree.options.activeVisible;
                })
            };
            const getNodeFromPath = vi.spyOn(widget, "getNodeFromPath")
                .mockResolvedValue(node as unknown as Fancytree.FancytreeNode);

            await widget.entitiesReloadedEvent({
                loadResults: {
                    isOptionReloaded: () => false,
                    isEmptyForTree: () => false,
                    getAttributeRows: () => [],
                    getBranchRows: () => [],
                    getNoteIds: () => [],
                    getNoteReorderings: () => []
                }
            } as unknown as EventData<"entitiesReloaded">);

            return { getNodeFromPath, node, activeVisibleOnActivation };
        }

        it("keeps collapsed ancestors collapsed when the tree does not follow the active note (#12220)", async () => {
            const { getNodeFromPath, node, activeVisibleOnActivation } = await reload(false);
            expect(getNodeFromPath).toHaveBeenCalledWith("root/parent/child", false, false);
            expect(node.setActive).toHaveBeenCalled();
            expect(activeVisibleOnActivation).toBe(false);
        });

        /** Renders a real fancytree over `root → Parent → Child` and `root → Other`, with Child active. */
        async function renderTreeWithActiveChild(expandedRootChildren: Parameters<typeof buildNote>[0][] = []) {
            vi.spyOn(options, "is").mockImplementation((name) => name === "treeScrollFollowNavigation");
            vi.spyOn(server, "put").mockResolvedValue(undefined);
            vi.spyOn(appContext, "tabManager", "get")
                .mockReturnValue({ getActiveContext: () => null } as unknown as TabManager);
            vi.spyOn(froca, "loadSubTree").mockImplementation(async (noteId) => froca.notes[noteId]);
            const root = buildNote({
                id: "root",
                title: "root",
                children: [
                    { id: "parent", title: "Parent", children: [{ id: "child", title: "Child" }] },
                    { id: "other", title: "Other" },
                    ...expandedRootChildren
                ]
            });
            froca.branches.none_root = new FBranch(froca, {
                branchId: "none_root", noteId: "root", parentNoteId: "none", notePosition: 0, fromSearchNote: false
            });
            const parentBranch = froca.getBranch("root_parent");
            if (parentBranch) parentBranch.isExpanded = true;
            for (const { id } of expandedRootChildren) {
                const branch = froca.getBranch(`root_${id}`);
                if (branch) branch.isExpanded = true;
            }

            const widget = await renderWidget();
            vi.mocked(widget.initTree).mockRestore();
            vi.spyOn(widget, "activityDetected").mockImplementation(() => {});
            (widget as { noteContext?: unknown }).noteContext = {
                notePath: "root/parent/child", hoistedNoteId: "root"
            };
            widget.$widget.appendTo(document.body);
            widget.initTree();
            // happy-dom does not match jQuery UI's `:ui-fancytree` pseudo, so `$.ui.fancytree.getTree()` returns null.
            const internals = widget as unknown as { tree: Fancytree.Fancytree; $tree: JQuery };
            internals.tree = internals.$tree.fancytree("getTree");

            const childNode = await widget.getNodeFromPath("root/parent/child");
            expect(childNode?.data.noteId).toBe("child");
            await childNode?.setActive(true, { noEvents: true, noFocus: true });

            return { widget, root, parentBranch };
        }

        function addBranch(branchId: string, noteId: string, parentNoteId: string) {
            froca.branches[branchId] = new FBranch(froca, {
                branchId, noteId, parentNoteId, notePosition: 10, fromSearchNote: false
            });
            froca.getNoteFromCache(parentNoteId)?.addChild(noteId, branchId, false);
            froca.getNoteFromCache(noteId)?.addParent(parentNoteId, branchId, false);
            return { entityName: "branches", entityId: branchId, entity: { branchId, noteId, parentNoteId, notePosition: 10 } };
        }

        it("keeps a collapsed ancestor of the active note collapsed when a note is created elsewhere (#6641)", async () => {
            const { widget, parentBranch } = await renderTreeWithActiveChild();
            await widget.getNodesByNoteId("parent")[0].setExpanded(false, { noAnimation: true });
            expect(parentBranch?.isExpanded).toBe(false);

            // The note created under root reaches the tree before the note context switches to it.
            buildNote({ id: "newNote", title: "New note" });
            const loadResults = new LoadResults([addBranch("root_newNote", "newNote", "root") as unknown as EntityChange]);
            loadResults.addBranch("root_newNote", "none");
            loadResults.addNote("newNote");
            await widget.entitiesReloadedEvent({ loadResults });

            expect(widget.getNodesByNoteId("newNote")).toHaveLength(1);
            expect(widget.getNodesByNoteId("parent")[0].isExpanded()).toBe(false);
            expect(parentBranch?.isExpanded).toBe(false);
        });

        it("updates a note whose type and content one request changed, as converting a document does", async () => {
            const { widget } = await renderTreeWithActiveChild();
            const other = froca.notes.other;
            other.blobId = "documentBlob";
            const getIcon = () =>
                (widget.getNodesByNoteId("other")[0] as Fancytree.FancytreeNode).icon;
            const before = getIcon();

            let loadResults: LoadResults | undefined;
            vi.spyOn(appContext, "triggerEvent").mockImplementation(async (name, data) => {
                if (name === "entitiesReloaded") {
                    loadResults = (data as EventData<"entitiesReloaded">).loadResults;
                }
                return [];
            });
            await frocaUpdater.processEntityChanges([ {
                entityName: "notes", entityId: "other", componentId: "client", hash: "h",
                isSynced: false, isErased: false,
                entity: {
                    ...other, type: "file", mime: "application/pdf", blobId: "textBlob"
                }
            } as unknown as EntityChange ]);
            expect(loadResults).toBeDefined();
            if (loadResults) {
                await widget.entitiesReloadedEvent({ loadResults });
            }

            const after = getIcon();
            expect(after).not.toBe(before);
            expect(after).toBe(other.getIcon());
        });

        it("reveals the active note under its new parent when it is moved and the tree follows it", async () => {
            const { widget } = await renderTreeWithActiveChild();

            const parent = froca.notes.parent;
            const child = froca.notes.child;
            parent.children = [];
            parent.childToBranch = {};
            child.parents = [];
            child.parentToBranch = {};
            delete froca.branches.parent_child;
            const deleted = { entityName: "branches", entityId: "parent_child", entity: {
                branchId: "parent_child", noteId: "child", parentNoteId: "parent", isDeleted: true
            } };
            const added = addBranch("other_child", "child", "other");
            const loadResults = new LoadResults([deleted, added] as unknown as EntityChange[]);
            loadResults.addBranch("parent_child", "none");
            loadResults.addBranch("other_child", "none");
            await widget.entitiesReloadedEvent({ loadResults });

            const otherNode = widget.getNodesByNoteId("other")[0];
            expect(otherNode.isExpanded()).toBe(true);
            expect(widget.getActiveNode()?.getParent()).toBe(otherNode);
        });

        it("loads no subtree on startup for an expanded note that shows no children (#12711)", async () => {
            const { widget } = await renderTreeWithActiveChild([
                { id: "leafExpanded", title: "Leaf" },
                {
                    id: "hiddenExpanded",
                    title: "Hidden",
                    "#subtreeHidden": "",
                    children: [ { id: "hiddenChild", title: "Hidden child" } ]
                }
            ]);
            const loadSubTree = vi.mocked(froca.loadSubTree);

            const loadedNoteIds = loadSubTree.mock.calls.map(([ noteId ]) => noteId);
            expect(loadedNoteIds).not.toContain("leafExpanded");
            expect(loadedNoteIds).not.toContain("hiddenExpanded");

            // The spotlight still opens the hidden parent to show the active note inside it.
            const hiddenChild = await widget.getNodeFromPath("root/hiddenExpanded/hiddenChild", true);
            expect(hiddenChild?.data.noteId).toBe("hiddenChild");
            expect(widget.getNodesByNoteId("hiddenExpanded")[0].isExpanded()).toBe(true);
        });
    });

    describe("the reminder icon", () => {
        /** 08:00 UTC on 20 December, the time of the notifications in the mocked responses. */
        const TIME_MS = Date.UTC(2026, 11, 20, 8, 0);
        const TIME = "2026-12-20 08:00:00.000Z";

        afterEach(() => {
            document.body.replaceChildren();
        });

        it("follows a title with a reminder, with a class and a tooltip per status", async () => {
            const statuses = [ "scheduled", "due", "snoozed", "dismissed" ];
            for (const status of statuses) {
                buildNote({ id: `${status}Note`, title: status, "#reminder": "2026-12-20 10:00" });
            }
            buildNote({ id: "offNote", title: "Off", "#reminder": "off" });
            buildNote({ id: "plainNote", title: "Plain" });
            const until = "2026-12-20 08:30:00.000Z";
            const post = vi.spyOn(server, "postWithSilentErrors").mockResolvedValue({
                scheduledNote: { status: "scheduled", time: TIME },
                dueNote: { status: "due", time: TIME },
                snoozedNote: { status: "snoozed", time: TIME, until },
                dismissedNote: { status: "dismissed", time: TIME }
            });
            const { enhanceTitle } = await captureEnhanceTitle();

            const noteIds = [ ...statuses.map((status) => `${status}Note`), "offNote" ];
            const nodes = [ ...noteIds, "plainNote" ].map(createTitledNode);
            await Promise.all(nodes.map((node) =>
                enhanceTitle(new Event("render"), { node, noteId: node.data.noteId })));

            expect(post).toHaveBeenCalledExactlyOnceWith("reminders/status", { noteIds });
            const icons = nodes.map(({ span }) =>
                span.querySelector(".fancytree-title .reminder-indicator"));
            const classes = "note-indicator-icon reminder-indicator";
            expect(icons.map((icon) => icon?.className)).toEqual([
                `${classes} reminder-scheduled`, `${classes} reminder-due`,
                `${classes} reminder-snoozed`, `${classes} reminder-dismissed`,
                undefined, undefined ]);
            const time = formatDateTime(TIME_MS, "medium", "short");
            const untilTime = formatDateTime(TIME_MS + 30 * 60_000, "medium", "short");
            const tooltip = "note_tree.reminder-indicator-tooltip";
            expect(icons.map((icon) => icon?.getAttribute("title"))).toEqual([
                `${tooltip} {"time":"${time}"}`,
                `${tooltip} {"time":"${time}"}`,
                `${tooltip}-snoozed {"time":"${time}","until":"${untilTime}"}`,
                `${tooltip}-dismissed {"time":"${time}"}`,
                undefined,
                undefined
            ]);
        });

        it("adds the icon with the row, with the last status read until its own read", async () => {
            buildNote({ id: "remindedNote", title: "Reminded", "#reminder": "2026-12-20 10:00" });
            const post = vi.spyOn(server, "postWithSilentErrors")
                .mockResolvedValue({ remindedNote: { status: "scheduled", time: TIME } });
            const { enhanceTitle } = await captureEnhanceTitle();
            const classes = "note-indicator-icon reminder-indicator";
            const render = (node: ReturnType<typeof createTitledNode>) =>
                enhanceTitle(new Event("render"), { node, noteId: node.data.noteId });

            // Before the first read, the icon waits hidden.
            const first = createTitledNode("remindedNote");
            const firstRead = render(first);
            expect(reminderIconOf(first)?.className).toBe(`${classes} reminder-pending`);
            await firstRead;
            expect(reminderIconOf(first)?.className).toBe(`${classes} reminder-scheduled`);

            // A new render shows the last status at once, and switches it when its read answers.
            post.mockResolvedValue({ remindedNote: { status: "due", time: TIME } });
            const second = createTitledNode("remindedNote");
            const secondRead = render(second);
            const icon = reminderIconOf(second);
            expect(icon?.className).toBe(`${classes} reminder-scheduled`);
            await secondRead;
            expect(reminderIconOf(second)).toBe(icon);
            expect(icon?.className).toBe(`${classes} reminder-due`);

            // A failed read leaves the icon as it is.
            post.mockRejectedValue(new Error("offline"));
            const failed = createTitledNode("remindedNote");
            await render(failed);
            expect(reminderIconOf(failed)?.className).toBe(`${classes} reminder-due`);

            // A read without a status removes the icon, and the next render waits hidden again.
            post.mockResolvedValue({});
            const ended = createTitledNode("remindedNote");
            await render(ended);
            expect(reminderIconOf(ended)).toBeNull();
            post.mockReturnValue(new Promise(() => {}));
            const next = createTitledNode("remindedNote");
            void render(next);
            expect(reminderIconOf(next)?.className).toBe(`${classes} reminder-pending`);
        });

        it("reads the status of a shown icon again in place, for a changed status", async () => {
            buildNote({ id: "remindedNote", title: "Reminded", "#reminder": "2026-12-20 10:00" });
            const post = vi.spyOn(server, "postWithSilentErrors")
                .mockResolvedValue({ remindedNote: { status: "scheduled", time: TIME } });
            const { widget, enhanceTitle } = await captureEnhanceTitle();
            const reminded = createTitledNode("remindedNote");
            await enhanceTitle(new Event("render"), { node: reminded, noteId: "remindedNote" });
            const icon = reminderIconOf(reminded);
            vi.spyOn(widget, "getNodesByNoteId")
                .mockReturnValue([ reminded as unknown as Fancytree.FancytreeNode ]);
            (widget as unknown as { tree: unknown }).tree = {
                visit: (visitor: (node: unknown) => void) => visitor(reminded)
            };

            post.mockResolvedValue({ remindedNote: { status: "due", time: TIME } });
            widget.reminderStatusChangedEvent({ noteIds: [ "remindedNote" ] });
            await vi.waitFor(() => expect(icon?.className).toContain("reminder-due"));
            post.mockResolvedValue({ remindedNote: { status: "dismissed", time: TIME } });
            widget.reminderStatusChangedEvent({ noteIds: null });
            await vi.waitFor(() => expect(icon?.className).toContain("reminder-dismissed"));

            expect(reminderIconOf(reminded)).toBe(icon);
            expect(reminded.renderTitle).not.toHaveBeenCalled();
        });

        it("follows a task that notifies when it is due, in the words of its class", async () => {
            buildNote({ id: "taskNote", title: "Task", "#due": "", "#dueDate": "2026-12-20" });
            const status = { class: "due", time: TIME };
            const post = vi.spyOn(server, "postWithSilentErrors")
                .mockResolvedValue({ taskNote: { ...status, status: "scheduled" } });
            const { widget, enhanceTitle } = await captureEnhanceTitle();
            const task = createTitledNode("taskNote");
            vi.spyOn(widget, "getNodesByNoteId")
                .mockReturnValue([ task as unknown as Fancytree.FancytreeNode ]);
            (widget as unknown as { tree: unknown }).tree = {};
            await enhanceTitle(new Event("render"), { node: task, noteId: "taskNote" });
            const time = formatDateTime(TIME_MS, "medium", "short");
            const until = formatDateTime(TIME_MS + 30 * 60_000, "medium", "short");
            const tooltip = "reminder_classes.due.tree_tooltip";
            expect(reminderIconOf(task)?.title).toBe(`${tooltip} {"time":"${time}"}`);

            const refresh = async (statuses: object) => {
                post.mockResolvedValue(statuses);
                const reads = post.mock.calls.length;
                widget.reminderStatusChangedEvent({ noteIds: [ "taskNote" ] });
                await vi.waitFor(() => expect(post.mock.calls.length).toBeGreaterThan(reads));
                await new Promise((resolve) => setTimeout(resolve));
            };
            await refresh({ taskNote: {
                ...status, status: "snoozed", until: "2026-12-20 08:30:00.000Z"
            } });
            expect(reminderIconOf(task)?.title)
                .toBe(`${tooltip}_snoozed {"time":"${time}","until":"${until}"}`);
            await refresh({ taskNote: { ...status, status: "dismissed" } });
            expect(reminderIconOf(task)?.title).toBe(`${tooltip}_dismissed {"time":"${time}"}`);

            // A state that closes the task takes the icon, and one that opens it draws the title
            // again, also where the definition of the state changed and no label of the task.
            await refresh({});
            expect(reminderIconOf(task)).toBeNull();
            expect(task.renderTitle).not.toHaveBeenCalled();
            widget.reminderStatusChangedEvent({ noteIds: [ "taskNote" ] });
            expect(task.renderTitle).toHaveBeenCalledOnce();
        });

        it("reads the icons again every minute on a read-only database, until cleaned up",
            async () => {
                vi.useFakeTimers({ toFake: [ "setInterval", "clearInterval" ] });
                try {
                    const is = vi.spyOn(options, "is")
                        .mockImplementation((name) => name === "databaseReadonly");
                    const readOnly = await renderWidget();
                    is.mockReturnValue(false);
                    const writable = await renderWidget();
                    const refreshes = [ readOnly, writable ].map((widget) => vi.spyOn(
                        widget as unknown as { refreshReminderIcons(): void },
                        "refreshReminderIcons").mockImplementation(() => {}));

                    vi.advanceTimersByTime(120_000);
                    expect(refreshes.map((refresh) => refresh.mock.calls.length)).toEqual([ 2, 0 ]);
                    readOnly.cleanup();
                    vi.advanceTimersByTime(60_000);
                    expect(refreshes[0]).toHaveBeenCalledTimes(2);
                } finally {
                    vi.useRealTimers();
                }
            });

        it("renders again what a changed reminder label, zone or status affects", async () => {
            buildNote({ id: "eventNote", title: "Event", "#reminder": "" });
            buildNote({ id: "taskNote", title: "Task", "#due": "" });
            buildNote({ id: "plainNote", title: "Plain" });
            const widget = await renderWidget();
            vi.spyOn(widget, "activityDetected").mockImplementation(() => {});
            vi.spyOn(widget, "getActiveNode").mockReturnValue(null);
            vi.spyOn(widget, "filterHoistedBranch").mockResolvedValue(undefined);
            const nodes = new Map<string, ReturnType<typeof createTitledNode>>();
            const nodeOf = (noteId: string) => {
                const node = nodes.get(noteId) ?? createTitledNode(noteId);
                nodes.set(noteId, node);
                return node;
            };
            vi.spyOn(widget, "getNodesByNoteId").mockImplementation((noteId) =>
                [ nodeOf(noteId) as unknown as Fancytree.FancytreeNode ]);
            const updateNode = vi.spyOn(widget, "updateNode").mockResolvedValue(undefined);
            // A status reported before the tree is built renders nothing.
            widget.reminderStatusChangedEvent({ noteIds: [ "eventNote" ] });
            widget.reminderStatusChangedEvent({ noteIds: null });
            expect(nodeOf("eventNote").renderTitle).not.toHaveBeenCalled();

            const label = (noteId: string, name: string, isInheritable = false) =>
                ({ type: "label", noteId, name, isInheritable });
            const reloadLabels = (rows: ReturnType<typeof label>[]) =>
                widget.entitiesReloadedEvent({
                    loadResults: {
                        isOptionReloaded: () => false,
                        isEmptyForTree: () => false,
                        getAttributeRows: () => rows,
                        getBranchRows: () => [],
                        getNoteIds: () => [],
                        getNoteReorderings: () => []
                    }
                } as unknown as EventData<"entitiesReloaded">);
            // A deleted `#reminder`, a date of a reminder note, an inheritable `#reminder`, and a
            // date of a note without a reminder.
            await reloadLabels([ label("deletedNote", "reminder"), label("eventNote", "startTime"),
                label("calendarNote", "reminder", true), label("plainNote", "startTime") ]);
            expect(updateNode.mock.calls.map(([ node ]) => node.data.noteId))
                .toEqual([ "deletedNote", "eventNote", "calendarNote" ]);
            expect(nodeOf("calendarNote").load).toHaveBeenCalledWith(true);
            expect(nodeOf("eventNote").load).not.toHaveBeenCalled();
            // The same for a `#due`, whose task any label can change, such as its state.
            updateNode.mockClear();
            await reloadLabels([ label("deletedTask", "due:priority"),
                label("taskNote", "taskState"), label("taskList", "due", true),
                label("plainNote", "dueDate") ]);
            expect(updateNode.mock.calls.map(([ node ]) => node.data.noteId))
                .toEqual([ "deletedTask", "taskNote", "taskList" ]);
            expect(nodeOf("taskList").load).toHaveBeenCalledWith(true);

            // A date of a template reaches the notes that use it, and their children through an
            // inheritable relation.
            buildNote({ id: "meetingTemplate", title: "Meeting" });
            buildNote({
                id: "examNote", title: "Exam", "#reminder": "", "~template": "meetingTemplate"
            });
            buildNote({
                id: "courseNote", title: "Course", "~inherit(inheritable)": "meetingTemplate"
            });
            buildNote({ id: "lectureNote", title: "Lecture", "~template": "examNote" });
            buildNote({ id: "linkNote", title: "Link", "~imageLink": "meetingTemplate" });
            for (const noteId of [ "examNote", "courseNote", "lectureNote", "linkNote" ]) {
                const note = froca.getNoteFromCache(noteId);
                for (const relation of note?.getOwnedAttributes("relation") ?? []) {
                    froca.getNoteFromCache(relation.value)?.targetRelations
                        .push(relation.attributeId);
                }
            }
            updateNode.mockClear();
            await reloadLabels([ label("meetingTemplate", "startTime") ]);
            expect(updateNode.mock.calls.map(([ node ]) => node.data.noteId).sort())
                .toEqual([ "courseNote", "examNote", "lectureNote", "meetingTemplate" ]);
            expect(nodeOf("courseNote").load).toHaveBeenCalledWith(true);
            expect(nodeOf("lectureNote").load).not.toHaveBeenCalled();

            (widget as unknown as { tree: unknown }).tree = {
                visit: (visitor: (node: unknown) => void) => {
                    for (const noteId of [ "eventNote", "taskNote", "plainNote" ]) {
                        visitor(nodeOf(noteId));
                    }
                }
            };
            await widget.entitiesReloadedEvent({
                loadResults: {
                    isOptionReloaded: (name: string) => name === "reminderTimeZone",
                    isEmptyForTree: () => true
                }
            } as unknown as EventData<"entitiesReloaded">);
            expect(nodeOf("eventNote").renderTitle).toHaveBeenCalledOnce();
            expect(nodeOf("taskNote").renderTitle).toHaveBeenCalledOnce();
            expect(nodeOf("plainNote").renderTitle).not.toHaveBeenCalled();

            // The notes that the reminder service names, and every reminder note after a
            // reconnect.
            widget.reminderStatusChangedEvent({ noteIds: [ "plainNote" ] });
            expect(nodeOf("plainNote").renderTitle).toHaveBeenCalledOnce();
            expect(nodeOf("eventNote").renderTitle).toHaveBeenCalledOnce();
            widget.reminderStatusChangedEvent({ noteIds: null });
            expect(nodeOf("eventNote").renderTitle).toHaveBeenCalledTimes(2);
            expect(nodeOf("plainNote").renderTitle).toHaveBeenCalledOnce();
        });
    });
});

describe("the drop marker's distance from the row boundary", () => {
    const shift = () => document.body.style.getPropertyValue("--tree-drop-marker-shift");

    const indent = () => document.body.style.getPropertyValue("--tree-drop-marker-indent");

    /** A row of `rowHeight` around a title of `titleHeight` starting at `titleLeft`. */
    function nodeWithRow(rowHeight: number, titleHeight: number, titleLeft = 0, children: Fancytree.FancytreeNode[] = [], expanded = false) {
        const row = document.createElement("span");
        const title = document.createElement("span");
        title.className = "fancytree-title";
        row.appendChild(title);

        vi.spyOn(row, "getBoundingClientRect").mockReturnValue({ height: rowHeight } as DOMRect);
        vi.spyOn(title, "getBoundingClientRect").mockReturnValue({ height: titleHeight, left: titleLeft } as DOMRect);

        return { span: row, children, isExpanded: () => expanded } as unknown as Fancytree.FancytreeNode;
    }

    it("lines up the marker below an expanded note with its first child", () => {
        const child = nodeWithRow(34, 18, 44);

        // The drop lands before the first child, so the line starts where that child's title does.
        publishDropMarkerShift(nodeWithRow(34, 18, 24, [ child ], true));
        expect(indent()).toBe("20px");

        publishDropMarkerShift(nodeWithRow(34, 18, 24, [ child ], false));
        expect(indent()).toBe("0px");
    });

    it("is half the room the row leaves around its title", () => {
        // dnd5 anchors on the title's edge, which is that far from the boundary the note lands on.
        publishDropMarkerShift(nodeWithRow(34, 18));
        expect(shift()).toBe("8px");

        // A larger tree font fills more of its row, so the two edges are closer together.
        publishDropMarkerShift(nodeWithRow(48, 40));
        expect(shift()).toBe("4px");
    });

    it("leaves the last measurement standing for a node that has no markup", () => {
        publishDropMarkerShift(nodeWithRow(34, 18));
        // A node can be dragged over before fancytree has rendered it; measuring nothing would put
        // the line back on the title's edge rather than on the boundary.
        publishDropMarkerShift({ span: undefined } as unknown as Fancytree.FancytreeNode);

        expect(shift()).toBe("8px");
    });
});

describe("focusing the tree", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("keeps a focus asked for before the tree is built, and focuses it once it is", async () => {
        const widget = new NoteTreeWidget();
        vi.spyOn(widget, "initTree").mockImplementation(() => {});
        widget.doRender();
        await new Promise((resolve) => setTimeout(resolve));
        await widget.focusTreeEvent();

        const focus = vi.fn();
        const setFocus = vi.fn();
        vi.mocked(widget.initTree).mockRestore();
        vi.spyOn(widget, "prepareRootNode").mockReturnValue({ key: "root" } as never);
        vi.spyOn($.fn, "fancytree").mockImplementation(function (this: JQuery) {
            return this;
        } as never);
        vi.spyOn($.ui.fancytree, "getTree").mockReturnValue({ $container: { focus }, setFocus } as never);
        widget.initTree();

        expect(focus).toHaveBeenCalledTimes(1);
        expect(setFocus).toHaveBeenCalledWith(true);
    });
});

describe("rendering before the tabs exist", () => {
    const originalTabManager = appContext.tabManager;

    afterEach(() => {
        appContext.tabManager = originalTabManager;
        vi.restoreAllMocks();
    });

    it("settles its first render once Fancytree has built the tree", async () => {
        const widget = new NoteTreeWidget();
        vi.spyOn(widget, "prepareRootNode").mockReturnValue({ key: "root" } as never);
        const fancytree = vi.spyOn($.fn, "fancytree").mockImplementation(function (this: JQuery) {
            return this;
        } as never);
        vi.spyOn($.ui.fancytree, "getTree").mockReturnValue({} as never);
        let buildsAtSettle: number | undefined;
        void widget.firstRender.then(() => { buildsAtSettle = fancytree.mock.calls.length; });

        await new Promise((resolve) => setTimeout(resolve));
        expect(buildsAtSettle).toBeUndefined();
        widget.doRender();
        await widget.firstRender;
        expect(buildsAtSettle).toBe(1);
    });

    it("renders a note's title while the tab manager is not created yet", async () => {
        buildNote({ id: "early", title: "Early" });
        const { enhanceTitle } = await captureEnhanceTitle();

        appContext.tabManager = undefined as unknown as TabManager;
        const span = document.createElement("span");
        span.innerHTML = `<span class="fancytree-title">Early</span>`;
        const node = { data: { noteId: "early" }, span, extraClasses: "" };
        await expect(enhanceTitle(new Event("render"), { node, noteId: "early" }))
            .resolves.toBeUndefined();
    });
});

describe("drags onto the tree", () => {
    const target = { data: { noteId: "target", noteType: "text" } };

    afterEach(() => {
        vi.restoreAllMocks();
    });

    /** The fancytree drag-and-drop handlers the widget registers, with no live tree behind them. */
    async function getDndHandlers() {
        const widget = new NoteTreeWidget();
        let treeOptions: Fancytree.FancytreeOptions | undefined;
        vi.spyOn(widget, "prepareRootNode").mockReturnValue({ key: "root" } as never);
        vi.spyOn($.fn, "fancytree").mockImplementation(function (this: JQuery, opts: unknown) {
            treeOptions = opts as Fancytree.FancytreeOptions;
            return this;
        } as never);
        vi.spyOn($.ui.fancytree, "getTree").mockReturnValue({} as never);

        widget.doRender();
        // Let doRender's init promise chain settle against the stubs above.
        await new Promise((resolve) => setTimeout(resolve));
        widget.initTree();

        return treeOptions?.dnd5 as {
            dragEnter(node: unknown, data: unknown): unknown;
            dragDrop(node: unknown, data: unknown): Promise<void>;
        };
    }

    it("tags dropped files \"auto\", so the importer can recognize an archive", async () => {
        const file = new File(["zip bytes"], "MyVault.zip");
        const dnd = await getDndHandlers();
        await dnd.dragDrop(target, {
            hitMode: "over",
            dataTransfer: { files: [ file ], getData: () => "" }
        });

        const { uploadFiles } = await import("../services/import.js");
        expect(uploadFiles).toHaveBeenCalledWith("notes", "target", [file], expect.objectContaining({ format: "auto" }));
    });

    it("refuses content dragged out of a text note, which carries no notes", async () => {
        vi.spyOn(hoistedNoteService, "getHoistedNoteId").mockReturnValue("root");
        const dnd = await getDndHandlers();
        const dragOf = (...types: string[]) => ({ dataTransfer: { types } });

        const editorTypes = [ "text/plain", "text/html", "application/ckeditor5-dragging-uid" ];
        expect(dnd.dragEnter(target, dragOf(...editorTypes))).toBe(false);
        expect(dnd.dragEnter(target, dragOf("text/plain", "text/html"))).toBe(true);
    });

    it("drops below an expanded note as its first child, not as its next sibling", async () => {
        vi.spyOn(hoistedNoteService, "getHoistedNoteId").mockReturnValue("root");
        const moveBefore = vi.spyOn(branchService, "moveBeforeBranch").mockResolvedValue(true);
        const moveAfter = vi.spyOn(branchService, "moveAfterBranch").mockResolvedValue(true);
        const dnd = await getDndHandlers();

        const grandparent = { data: { noteId: "grandparent", noteType: "text" } };
        const firstChild = { data: { noteId: "first", branchId: "parent_first", noteType: "text" } };
        const parentNode = (expanded: boolean) => ({
            data: { noteId: "parent", branchId: "grandparent_parent", noteType: "text" },
            children: [ firstChild ],
            isExpanded: () => expanded,
            getParent: () => grandparent
        });
        const dropAfter = (node: unknown) => dnd.dragDrop(node, {
            hitMode: "after",
            dataTransfer: { files: [], getData: () => JSON.stringify([ { noteId: "moved", branchId: "x_moved" } ]) }
        });

        await dropAfter(parentNode(true));
        expect(moveBefore).toHaveBeenCalledWith([ "x_moved" ], "parent_first");
        expect(moveAfter).not.toHaveBeenCalled();

        moveBefore.mockClear();
        await dropAfter(parentNode(false));
        expect(moveAfter).toHaveBeenCalledWith([ "x_moved" ], "grandparent_parent");
        expect(moveBefore).not.toHaveBeenCalled();
    });
});

/** The `enhanceTitle` option that the widget passes to Fancytree, which is stubbed out. */
async function captureEnhanceTitle() {
    const widget = new NoteTreeWidget();
    let treeOptions: Fancytree.FancytreeOptions | undefined;
    vi.spyOn(widget, "prepareRootNode").mockReturnValue({ key: "root" } as never);
    vi.spyOn($.fn, "fancytree").mockImplementation(function (this: JQuery, opts: unknown) {
        treeOptions = opts as Fancytree.FancytreeOptions;
        return this;
    } as never);
    vi.spyOn($.ui.fancytree, "getTree").mockReturnValue({} as never);
    widget.doRender();
    await new Promise((resolve) => setTimeout(resolve));
    widget.initTree();

    const enhanceTitle = treeOptions?.enhanceTitle as EnhanceTitle | undefined;
    if (!enhanceTitle) {
        throw new Error("The tree passes no enhanceTitle option.");
    }
    return { widget, enhanceTitle, treeOptions };
}

/** A node in the page with the markup that Fancytree renders before `enhanceTitle`. */
function createTitledNode(noteId: string) {
    const span = document.createElement("span");
    span.innerHTML = `<span class="fancytree-title">${noteId}</span>`;
    document.body.append(span);
    return { data: { noteId }, span, extraClasses: "", renderTitle: vi.fn(), load: vi.fn() };
}

function reminderIconOf({ span }: { span: HTMLElement }) {
    return span.querySelector<HTMLElement>(".fancytree-title .reminder-indicator");
}
