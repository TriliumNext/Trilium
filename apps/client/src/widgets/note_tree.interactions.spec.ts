import $ from "jquery";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import appContext from "../components/app_context.js";
import type { ContextMenuCommandData, EventData } from "../components/app_context.js";
import type TabManager from "../components/tab_manager.js";
import FBranch from "../entities/fbranch.js";
import branchService from "../services/branches.js";
import froca from "../services/froca.js";
import hoistedNoteService from "../services/hoisted_note.js";
import keyboardActionsService from "../services/keyboard_actions.js";
import linkService from "../services/link.js";
import LoadResults from "../services/load_results.js";
import options from "../services/options.js";
import server from "../services/server.js";
import toastService from "../services/toast.js";
import ws from "../services/ws.js";
import type { EntityChange } from "../server_types.js";
import { buildNote } from "../test/easy-froca.js";
import { defer } from "../test/tree_scene.jsx";
import type NoteTreeWidget from "./note_tree.js";
import { loadNoteTree, type NoteTreeNode, type NoteTreeView } from "./note_tree_view.js";

const menus = vi.hoisted(() => ({ tree: vi.fn(), launcher: vi.fn(), show: vi.fn() }));

vi.mock("../plugins/plugins.js", () => ({ whenPluginsListed: () => Promise.resolve() }));
vi.mock("../services/i18n.js", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../services/i18n.js")>()),
    t: (key: string, values?: object) => (values ? `${key} ${JSON.stringify(values)}` : key)
}));
vi.mock("../menus/tree_context_menu.js", () => ({
    default: class {
        constructor(...args: unknown[]) { menus.tree(...args); }
        show = menus.show;
    }
}));
vi.mock("../menus/launcher_context_menu.js", () => ({
    default: class {
        constructor(...args: unknown[]) { menus.launcher(...args); }
        show = menus.show;
    }
}));
vi.mock("./note_tree_settings.jsx", () => ({ default: () => "settings-panel" }));

type Node = NoteTreeNode;
type NoteDefinition = Parameters<typeof buildNote>[0];

interface TreeInternals {
    tree: NoteTreeView & { focusNode: Node | null };
    autoCollapseTimeoutId?: number;
    focusTree(): void;
    getKeyTarget(): JQuery;
    startDrag(node: Node, dataTransfer: unknown): Node[];
    getDropPlaces(node: Node, dataTransfer: unknown): unknown;
    dropOn(node: Node, place: string, dataTransfer: unknown): Promise<void>;
}

interface TreeSetup {
    /** The path of the note that the tree's context shows. */
    notePath?: string;
    hoistedNoteId?: string;
    /** The notes under root, beside `_hidden`. */
    notes?: NoteDefinition[];
    /** The notes that show their children from the start. */
    expanded?: string[];
}

const DEFAULT_NOTES: NoteDefinition[] = [
    {
        id: "a",
        title: "A",
        children: [
            { id: "a1", title: "A1" }, { id: "a2", title: "A2" },
            { id: "a3", title: "A3" }, { id: "a4", title: "A4" }
        ]
    },
    { id: "b", title: "B", children: [ { id: "b1", title: "B1" } ] },
    { id: "c", title: "C" }
];

/** The names of the options that are on. */
const enabledOptions = new Set<string>();
const widgets: NoteTreeWidget[] = [];
const openTab = vi.fn();
const setNote = vi.fn();
let noteContext: {
    ntxId: string; notePath: string; notePathArray: string[]; hoistedNoteId: string;
    viewScope?: object; setNote: typeof setNote;
};

beforeEach(() => {
    vi.clearAllMocks();
    enabledOptions.clear();
    enabledOptions.add("treeScrollFollowNavigation");
    vi.spyOn(options, "is").mockImplementation((name) => enabledOptions.has(name));
    vi.spyOn(server, "put").mockResolvedValue(undefined);
    vi.spyOn(froca, "loadSubTree").mockImplementation(async (noteId) => froca.notes[noteId]);
});

afterEach(() => {
    for (const widget of widgets.splice(0)) {
        widget.cleanup();
        clearTimeout(internalsOf(widget).autoCollapseTimeoutId);
        widget.$widget.remove();
    }
    vi.useRealTimers();
    vi.restoreAllMocks();
    window.glob.device = false;
});

describe("clicking a note", () => {
    it("opens the note in the context of the tree, once", async () => {
        const widget = await renderTree();
        clickTitle(nodeOf(widget, "a2"));

        expect(widget.getActiveNode()?.data.noteId).toBe("a2");
        expect(setNote).toHaveBeenCalledExactlyOnceWith("root/a/a2", {});

        // A click on the active note opens it again, for the mobile view of a single column.
        clickTitle(nodeOf(widget, "a2"));
        expect(setNote).toHaveBeenCalledTimes(2);
        expect(setNote).toHaveBeenLastCalledWith("root/a/a2", {});
    });

    it("keeps the view of a contextual help", async () => {
        const widget = await renderTree();
        noteContext.viewScope = { viewMode: "contextual-help" };
        clickTitle(nodeOf(widget, "c"));
        expect(setNote).toHaveBeenCalledExactlyOnceWith("root/c", {
            viewScope: { viewMode: "contextual-help" }
        });
    });

    it("opens a new tab with Ctrl or the middle button, which Shift activates", async () => {
        const widget = await renderTree();
        clickTitle(nodeOf(widget, "a2"), { ctrlKey: true });
        expect(openTab).toHaveBeenLastCalledWith("root/a/a2",
            { activate: false, placement: "afterCurrent" });
        clickTitle(nodeOf(widget, "a3"), { ctrlKey: true, shiftKey: true });
        expect(openTab).toHaveBeenLastCalledWith("root/a/a3",
            { activate: true, placement: "afterCurrent" });

        const title = titleOf(nodeOf(widget, "c"));
        const press = mouse("mousedown", { button: 1 });
        title.dispatchEvent(press);
        expect(openTab).toHaveBeenLastCalledWith("root/c",
            { activate: false, placement: "afterCurrent" });
        expect(press.defaultPrevented).toBe(true);
        title.dispatchEvent(mouse("mousedown", { button: 1, shiftKey: true }));
        expect(openTab).toHaveBeenLastCalledWith("root/c",
            { activate: true, placement: "afterCurrent" });

        // The release would paste in the editor on Linux.
        const release = mouse("mouseup", { button: 1 });
        const leftRelease = mouse("mouseup", { button: 0 });
        title.dispatchEvent(release);
        title.dispatchEvent(leftRelease);
        expect([ release.defaultPrevented, leftRelease.defaultPrevented ]).toEqual([ true, false ]);

        expect(widget.getActiveNode()?.data.noteId).toBe("a1");
        expect(openTab).toHaveBeenCalledTimes(4);
        expect(setNote).not.toHaveBeenCalled();
    });

    it("selects one note with Alt, and the siblings up to it with Shift, in both directions",
        async () => {
            const widget = await renderTree({ notePath: "root/a/a2" });
            clickTitle(nodeOf(widget, "c"), { altKey: true });
            expect(selectedNoteIds(widget)).toEqual([ "c" ]);
            clickTitle(nodeOf(widget, "c"), { altKey: true });
            expect(selectedNoteIds(widget)).toEqual([]);
            clickTitle(nodeOf(widget, "c"), { altKey: true });

            clickTitle(nodeOf(widget, "a4"), { shiftKey: true });
            expect(selectedNoteIds(widget)).toEqual([ "a2", "a3", "a4" ]);
            clickTitle(nodeOf(widget, "a1"), { shiftKey: true });
            expect(selectedNoteIds(widget)).toEqual([ "a1", "a2" ]);
            expect(setNote).not.toHaveBeenCalled();

            // A note of another parent has no range to the active one, so the click activates it.
            clickTitle(nodeOf(widget, "b"), { shiftKey: true });
            expect(selectedNoteIds(widget)).toEqual([]);
            expect(widget.getActiveNode()?.data.noteId).toBe("b");

            // Opening a note drops the selection.
            clickTitle(nodeOf(widget, "a3"));
            expect(selectedNoteIds(widget)).toEqual([]);
        });

    it("offers bulk actions on the icon of a selected note, and opens another note's", async () => {
        const widget = await renderTree();
        const triggerCommand = vi.spyOn(widget, "triggerCommand").mockReturnValue(undefined);
        const [ selected, other ] = [ nodeOf(widget, "a2"), nodeOf(widget, "a3") ];
        selected.setSelected(true);
        nodeOf(widget, "c").setSelected(true);
        expect(iconOf(selected).title).not.toBe("");

        iconOf(selected).dispatchEvent(mouse("click"));
        expect(triggerCommand).toHaveBeenCalledExactlyOnceWith("openBulkActionsDialog", {
            selectedOrActiveNoteIds: [ "a2", "c" ]
        });
        expect(setNote).not.toHaveBeenCalled();

        iconOf(other).dispatchEvent(mouse("click"));
        expect(triggerCommand).toHaveBeenCalledTimes(1);
        expect(setNote).toHaveBeenCalledWith("root/a/a3", {});
        expect(iconOf(selected).title).toBe("");
    });

    it("does not cross between the visible tree and the hidden subtree", async () => {
        const widget = await renderTree();
        nodeOf(widget, "_hidden").setActive();
        expect(widget.getActiveNode()?.data.noteId).toBe("a1");
        nodeOf(widget, "root").setActive();
        expect(widget.getActiveNode()?.data.noteId).toBe("root");

        nodeOf(widget, "a1").setActive();
        noteContext.hoistedNoteId = "_hidden";
        nodeOf(widget, "root").setActive();
        expect(widget.getActiveNode()?.data.noteId).toBe("a1");
        nodeOf(widget, "_hidden").setActive();
        expect(widget.getActiveNode()?.data.noteId).toBe("_hidden");
    });

    it("never selects the hidden subtree while the root is hoisted", async () => {
        const widget = await renderTree();
        nodeOf(widget, "_hidden").setSelected(true);
        expect(nodeOf(widget, "_hidden").isSelected()).toBe(false);

        noteContext.hoistedNoteId = "_hidden";
        await widget.filterHoistedBranch(true);
        nodeOf(widget, "_hidden").setSelected(true);
        expect(selectedNoteIds(widget)).toEqual([ "_hidden" ]);
        expect(widget.getSelectedOrActiveNoteIds(nodeOf(widget, "_hidden"))).toEqual([ "_hidden" ]);
        noteContext.hoistedNoteId = "root";
        expect(widget.getSelectedOrActiveNoteIds(nodeOf(widget, "_hidden"))).toEqual([]);
    });

    it("suspends the scroll to the clicked note when the tree does not follow navigation",
        async () => {
            const widget = await renderTree();
            const { tree } = internalsOf(widget);
            nodeOf(widget, "a2").setActive();
            expect(tree.options.activeVisible).toBe(true);

            enabledOptions.delete("treeScrollFollowNavigation");
            vi.useFakeTimers({ toFake: [ "setTimeout", "clearTimeout" ] });
            nodeOf(widget, "a3").setActive();
            expect(tree.options.activeVisible).toBe(false);
            vi.advanceTimersByTime(1);
            expect(tree.options.activeVisible).toBe(true);
        });
});

describe("the buttons and menus of the tree", () => {
    it("shows the buttons that fit the note", async () => {
        const widget = await renderTree({
            notes: [
                {
                    id: "workspace", title: "Workspace", "#workspace": "",
                    children: [ { id: "inWorkspace", title: "In it" } ]
                },
                { id: "search", title: "Search", type: "search" },
                { id: "launcher", title: "Launcher", type: "launcher" },
                { id: "_optionsSample", title: "Options" },
                { id: "_help_sample", title: "Help" },
                {
                    id: "full", title: "Full", "#subtreeHidden": "",
                    children: [ { id: "f1", title: "F1" }, { id: "f2", title: "F2" } ]
                },
                { id: "empty", title: "Empty", "#subtreeHidden": "" },
                { id: "folder", title: "Folder", children: [ { id: "inFolder", title: "In it" } ] }
            ],
            notePath: "root/workspace"
        });
        const buttons = (noteId: string) => [ ...rowOf(nodeOf(widget, noteId))
            .querySelectorAll(".tree-item-button") ].map((button) =>
            [ ...button.classList ].find((name) => name.endsWith("-button")
                && name !== "tree-item-button"));
        const badge = (noteId: string) =>
            rowOf(nodeOf(widget, noteId)).querySelector(".subtree-hidden-badge")?.textContent;

        expect(buttons("workspace")).toEqual([ "enter-workspace-button", "add-note-button" ]);
        expect(buttons("search")).toEqual([ "refresh-search-button" ]);
        for (const noteId of [ "launcher", "_optionsSample", "_help_sample", "full", "empty" ]) {
            expect(buttons(noteId), noteId).toEqual([]);
        }
        expect([ "full", "empty", "folder" ].map(badge)).toEqual([ "2", undefined, undefined ]);
        // The root is hoisted, but there is nothing to go back to.
        expect(buttons("root")).toEqual([ "add-note-button" ]);

        noteContext.hoistedNoteId = "workspace";
        nodeOf(widget, "workspace").renderTitle();
        expect(buttons("workspace")).toEqual([ "add-note-button", "unhoist-button" ]);
    });

    it("hoists, unhoists and refreshes a search, without opening the note", async () => {
        const widget = await renderTree({ notes: [
            { id: "workspace", title: "Workspace", "#workspace": "" },
            { id: "search", title: "Search", type: "search" }
        ], notePath: "root/workspace" });
        const triggerCommand = vi.spyOn(widget, "triggerCommand").mockReturnValue(undefined);
        const unhoist = vi.spyOn(hoistedNoteService, "unhoist").mockResolvedValue(undefined);
        const loadSearchNote = vi.spyOn(froca, "loadSearchNote").mockResolvedValue(undefined);
        const showMessage = vi.spyOn(toastService, "showMessage").mockReturnValue(undefined);
        const press = (noteId: string, selector: string, button = 0) => {
            const el = rowOf(nodeOf(widget, noteId)).querySelector(selector);
            expect(el).not.toBeNull();
            el?.dispatchEvent(mouse("mousedown", { button }));
            el?.dispatchEvent(mouse("click", { button }));
        };

        press("workspace", ".enter-workspace-button", 2);
        expect(triggerCommand).not.toHaveBeenCalled();
        press("workspace", ".enter-workspace-button");
        expect(triggerCommand).toHaveBeenCalledExactlyOnceWith("hoistNote",
            { noteId: "workspace" });

        press("search", ".refresh-search-button");
        await vi.waitFor(() => expect(loadSearchNote).toHaveBeenCalledWith("search"));
        await vi.waitFor(() => expect(showMessage)
            .toHaveBeenCalledWith("note_tree.saved-search-note-refreshed"));
        await vi.waitFor(() => expect(nodeOf(widget, "search").isExpanded()).toBe(true));

        // The server service reports a request that fails.
        showMessage.mockClear();
        loadSearchNote.mockClear();
        loadSearchNote.mockRejectedValueOnce(new Error("offline"));
        press("search", ".refresh-search-button");
        await vi.waitFor(() => expect(loadSearchNote).toHaveBeenCalledOnce());
        await new Promise((resume) => setTimeout(resume));
        expect(showMessage).not.toHaveBeenCalled();

        noteContext.hoistedNoteId = "workspace";
        nodeOf(widget, "workspace").renderTitle();
        press("workspace", ".unhoist-button");
        expect(unhoist).toHaveBeenCalledOnce();
        expect(setNote).not.toHaveBeenCalled();
    });

    it("marks clones, shared notes, archived, colored and styled notes", async () => {
        buildNote({ id: "_share", title: "Shared" });
        const widget = await renderTree({ notes: [
            { id: "p1", title: "P1", children: [ { id: "clone", title: "Clone" } ] },
            { id: "p2", title: "P2" },
            {
                id: "styled", title: "Styled", "#archived": "", "#cssClass": "mine",
                "#color": "#ff0000", "#shareAlias": "my-alias"
            }
        ], notePath: "root/p1", expanded: [ "p1" ] });
        addBranch("p2_clone", "clone", "p2");
        addBranch("_share_styled", "styled", "_share");
        for (const noteId of [ "p1", "p2", "styled" ]) {
            await widget.updateNode(nodeOf(widget, noteId));
        }
        await nodeOf(widget, "p1").load(true);

        const clone = nodeOf(widget, "clone");
        expect(clone.extraClasses.split(" ")).toContain("multiple-parents");
        const cloneIcon = rowOf(clone).querySelector(".fancytree-title .clone-indicator");
        expect(cloneIcon?.getAttribute("title")).toContain("P2");
        expect(rowOf(clone).querySelector(".shared-indicator")).toBeNull();

        const { extraClasses: styled } = nodeOf(widget, "styled");
        const row = rowOf(nodeOf(widget, "styled"));
        expect(styled.split(" ")).toEqual(expect.arrayContaining(
            [ "shared", "mine", "type-text", "archived", "tinted" ]));
        expect(styled).not.toContain("multiple-parents");
        expect(row.querySelector(".fancytree-title .shared-indicator")?.getAttribute("title"))
            .toMatch(/share\/my-alias/);
        expect(row.querySelector(".clone-indicator")).toBeNull();
        const plain = nodeOf(widget, "p2").extraClasses.split(" ");
        expect(plain).toEqual(expect.not.arrayContaining([ "shared", "archived", "tinted" ]));
    });

    it("opens the menu of the note or of the launcher, and with Ctrl a popup", async () => {
        const widget = await renderTree({ notes: [
            ...DEFAULT_NOTES, { id: "launcher", title: "Launcher", type: "launcher" }
        ] });
        const triggerCommand = vi.spyOn(appContext, "triggerCommand").mockReturnValue(undefined);
        const rightClick = (noteId: string, init: MouseEventInit = {}) => {
            const event = mouse("contextmenu", { button: 2, ...init });
            titleOf(nodeOf(widget, noteId)).dispatchEvent(event);
            expect(event.defaultPrevented).toBe(true);
        };

        rightClick("c");
        await vi.waitFor(() => expect(menus.show).toHaveBeenCalledOnce());
        expect(menus.tree).toHaveBeenCalledExactlyOnceWith(widget, nodeOf(widget, "c"));

        rightClick("launcher");
        await vi.waitFor(() => expect(menus.show).toHaveBeenCalledTimes(2));
        expect(menus.launcher).toHaveBeenCalledExactlyOnceWith(widget, nodeOf(widget, "launcher"));
        expect(menus.tree).toHaveBeenCalledOnce();

        expect(triggerCommand).not.toHaveBeenCalled();
        rightClick("a1", { ctrlKey: true });
        expect(triggerCommand).toHaveBeenCalledExactlyOnceWith("openInPopup",
            { noteIdOrPath: "root/a/a1" });
    });

    it("marks the note whose menu is open, one at a time", async () => {
        const widget = await renderTree();
        const markedNoteIds = () => [ "a1", "a2" ].filter((noteId) =>
            rowOf(nodeOf(widget, noteId)).classList.contains("fancytree-menu-target"));
        widget.markMenuTarget(nodeOf(widget, "a1"));
        expect(markedNoteIds()).toEqual([ "a1" ]);
        widget.markMenuTarget(nodeOf(widget, "a2"));
        expect(markedNoteIds()).toEqual([ "a2" ]);
        widget.markMenuTarget(null);
        expect(markedNoteIds()).toEqual([]);
    });

    it("opens the menu after a long press on mobile, unless the finger moves", async () => {
        window.glob.device = "mobile";
        const widget = await renderTree();
        const showContextMenu = vi.spyOn(widget, "showContextMenu").mockReturnValue(undefined);
        const title = titleOf(nodeOf(widget, "c"));
        const touch = (type: string) => title.dispatchEvent(new Event(type, { bubbles: true }));
        vi.useFakeTimers({ toFake: [ "setTimeout", "clearTimeout" ] });

        for (const end of [ "touchmove", "touchend" ]) {
            touch("touchstart");
            vi.advanceTimersByTime(200);
            touch(end);
            vi.advanceTimersByTime(1000);
            expect(showContextMenu, end).not.toHaveBeenCalled();
        }
        touch("touchstart");
        vi.advanceTimersByTime(300);
        expect(showContextMenu).toHaveBeenCalledOnce();
    });

    it("runs a keyboard action on the active note, with the selected ones", async () => {
        vi.spyOn(keyboardActionsService, "getActionsForScope").mockResolvedValue([
            { actionName: "deleteNotes", effectiveShortcuts: [ "Delete" ] },
            { actionName: "moveNoteUp", effectiveShortcuts: undefined }
        ] as unknown as Awaited<ReturnType<typeof keyboardActionsService.getActionsForScope>>);
        const widget = await renderTree();
        const triggerCommand = vi.spyOn(widget, "triggerCommand").mockReturnValue(undefined);
        nodeOf(widget, "c").setSelected(true);
        const press = (key: string) => internalsOf(widget).getKeyTarget()[0].dispatchEvent(
            new KeyboardEvent("keydown", { key, code: key, bubbles: true, cancelable: true }));

        press("F9");
        expect(triggerCommand).not.toHaveBeenCalled();
        press("Delete");
        expect(triggerCommand).toHaveBeenCalledExactlyOnceWith("deleteNotes", {
            node: nodeOf(widget, "a1"),
            notePath: "root/a/a1",
            noteId: "a1",
            selectedOrActiveBranchIds: [ "a_a1", "root_c" ],
            selectedOrActiveNoteIds: [ "a1", "c" ]
        });
    });

    it("runs no keyboard action on an active note that does not show", async () => {
        vi.spyOn(keyboardActionsService, "getActionsForScope").mockResolvedValue([
            { actionName: "deleteNotes", effectiveShortcuts: [ "Delete" ] },
            { actionName: "cutNotesToClipboard", effectiveShortcuts: [ "F8" ] }
        ] as unknown as Awaited<ReturnType<typeof keyboardActionsService.getActionsForScope>>);
        const widget = await renderTree();
        await widget.filterHoistedBranch(true);
        const { tree } = internalsOf(widget);
        tree.focusNode = nodeOf(widget, "a1");
        const triggerCommand = vi.spyOn(widget, "triggerCommand").mockReturnValue(undefined);
        /** The note and the branches that each key acts on. */
        const press = () => [ "Delete", "F8" ].map((key) => {
            triggerCommand.mockClear();
            internalsOf(widget).getKeyTarget()[0].dispatchEvent(
                new KeyboardEvent("keydown", { key, code: key, bubbles: true, cancelable: true }));
            const data = triggerCommand.mock.calls[0]?.[1] as ContextMenuCommandData | undefined;
            return data && [ data.node?.data.noteId, data.selectedOrActiveBranchIds ];
        });
        const inBoth = (target: unknown) => [ target, target ];

        // A note goes along with its selected parent, so it is no target of its own.
        nodeOf(widget, "a").setSelected(true);
        expect(press()).toEqual(inBoth([ "a1", [ "root_a" ] ]));
        widget.clearSelectedNodes();

        // The closed folder of the active note takes its place.
        await nodeOf(widget, "a").setExpanded(false, { noAnimation: true });
        expect(widget.getActiveNode()?.data.noteId).toBe("a1");
        expect(press()).toEqual(inBoth([ "a", [ "root_a" ] ]));
        // A click with Alt moves the keyboard to another note.
        tree.focusNode = nodeOf(widget, "c");
        expect(press()).toEqual(inBoth([ "c", [ "root_c" ] ]));
        tree.focusNode = nodeOf(widget, "a1");
        await nodeOf(widget, "a").setExpanded(true, { noAnimation: true });
        expect(press()).toEqual(inBoth([ "a1", [ "a_a1" ] ]));

        // Beside a hoisted note, no folder shows. Only the new tree has a row for the keyboard.
        noteContext.hoistedNoteId = "b";
        await widget.hoistedNoteChangedEvent({ ntxId: "tab", noteId: "b" });
        for (const target of press()) {
            expect([ undefined, [ "b", [ "root_b" ] ] ]).toContainEqual(target);
        }
    });

    it("runs a keyboard action only on the selected notes that show", async () => {
        vi.spyOn(keyboardActionsService, "getActionsForScope").mockResolvedValue([
            { actionName: "deleteNotes", effectiveShortcuts: [ "Delete" ] }
        ] as unknown as Awaited<ReturnType<typeof keyboardActionsService.getActionsForScope>>);
        const moveAfterBranch = vi.spyOn(branchService, "moveAfterBranch").mockResolvedValue(true);
        const widget = await renderTree({ notes: [
            ...DEFAULT_NOTES, { id: "d", title: "D" }, { id: "e", title: "E" }
        ] });
        const { tree } = internalsOf(widget);
        const triggerCommand = vi.spyOn(widget, "triggerCommand").mockReturnValue(undefined);
        /** The targets of Delete, and what a command that moves a single note does. */
        const press = async () => {
            triggerCommand.mockClear();
            moveAfterBranch.mockClear();
            internalsOf(widget).getKeyTarget()[0].dispatchEvent(new KeyboardEvent("keydown",
                { key: "Delete", code: "Delete", bubbles: true, cancelable: true }));
            const data = triggerCommand.mock.calls[0]?.[1] as ContextMenuCommandData;
            await widget.moveNoteDownCommand(data);
            return [ data.selectedOrActiveBranchIds, ...moveAfterBranch.mock.calls ];
        };
        const close = (isClosed: boolean) =>
            nodeOf(widget, "a").setExpanded(!isClosed, { noAnimation: true });

        tree.focusNode = nodeOf(widget, "a1");
        for (const noteId of [ "a1", "c" ]) nodeOf(widget, noteId).setSelected(true);
        expect(await press()).toEqual([ [ "a_a1", "root_c" ], [ [ "a_a1" ], "a_a2" ] ]);
        await close(true);
        expect(await press()).toEqual([ [ "root_c" ], [ [ "root_c" ], "root_d" ] ]);
        // Of several notes, a command for a single one takes the one with the keyboard.
        nodeOf(widget, "d").setSelected(true);
        tree.focusNode = nodeOf(widget, "d");
        expect(await press()).toEqual([ [ "root_c", "root_d" ], [ [ "root_d" ], "root_e" ] ]);
        nodeOf(widget, "d").setSelected(false);

        // It is still selected when the folder opens again, until the selection ends.
        tree.focusNode = nodeOf(widget, "a1");
        await close(false);
        expect(selectedNoteIds(widget)).toEqual([ "a1", "c" ]);
        await close(true);
        expect(selectedNoteIds(widget)).toEqual([ "c" ]);
        widget.clearSelectedNodes();
        await close(false);
        expect(selectedNoteIds(widget)).toEqual([]);
    });

    it("toggles the settings with their button, and closes them with the note", async () => {
        const widget = await renderTree();
        const { settingsContainer } = widget as unknown as { settingsContainer: HTMLElement };
        const button = widget.$widget.find(".tree-settings-button");
        const isShown = () => settingsContainer.textContent === "settings-panel";

        // A second click that beats the import of the panel leaves it closed.
        button.trigger("click");
        button.trigger("click");
        await vi.dynamicImportSettled();
        expect(isShown()).toBe(false);

        button.trigger("click");
        await vi.waitFor(() => expect(isShown()).toBe(true));
        button.trigger("click");
        expect(isShown()).toBe(false);
        button.trigger("click");
        await vi.waitFor(() => expect(isShown()).toBe(true));
        await widget.refresh();
        expect(isShown()).toBe(false);
    });
});

describe("dragging", () => {
    it("carries the dragged notes as JSON and as links, and refuses system notes", async () => {
        const widget = await renderTree({ notes: [
            ...DEFAULT_NOTES, { id: "_optionsSample", title: "Options" },
            { id: "_lbVisibleLaunchers", title: "Launchers" }
        ] });
        vi.spyOn(linkService, "createLink").mockImplementation(async (noteId) =>
            $(`<a href="#${noteId}">`));
        const setData = vi.fn();
        const drag = (noteId: string) => internalsOf(widget)
            .startDrag(nodeOf(widget, noteId), { setData });

        for (const noteId of [ "root", "_optionsSample", "_lbVisibleLaunchers" ]) {
            expect(drag(noteId), noteId).toEqual([]);
        }
        expect(setData).not.toHaveBeenCalled();

        expect(drag("c")).toEqual([ nodeOf(widget, "c") ]);
        const c = { noteId: "c", branchId: "root_c", title: "C" };
        expect(setData).toHaveBeenLastCalledWith("text", JSON.stringify([ c ]));
        await vi.waitFor(() => expect(setData)
            .toHaveBeenLastCalledWith("text/html", `<a href="#c"></a>`));

        nodeOf(widget, "c").setSelected(true);
        expect(drag("a2")).toEqual([ nodeOf(widget, "a2"), nodeOf(widget, "c") ]);
        expect(setData).toHaveBeenLastCalledWith("text", JSON.stringify(
            [ { noteId: "a2", branchId: "a_a2", title: "A2" }, c ]));
        await vi.waitFor(() => expect(setData).toHaveBeenLastCalledWith("text/html",
            `<ul><li><a href="#a2"></a></li><li><a href="#c"></a></li></ul>`));
    });

    it("carries a note together with its dragged parent, not beside it", async () => {
        const widget = await renderTree();
        vi.spyOn(linkService, "createLink").mockImplementation(async () => $("<a>"));
        const drag = (noteId: string) => internalsOf(widget)
            .startDrag(nodeOf(widget, noteId), { setData: () => {} })
            .map(({ data }) => data.noteId);
        for (const noteId of [ "a", "a1", "c" ]) nodeOf(widget, noteId).setSelected(true);
        for (const start of [ "a", "a1", "a2", "c" ]) {
            expect(drag(start), start).toEqual([ "a", "c" ]);
        }
        nodeOf(widget, "a").setSelected(false);
        expect(drag("a")).toEqual([ "a", "c" ]);
        expect(drag("c")).toEqual([ "a1", "c" ]);
    });

    it("accepts a drop before, after or into a note, as its kind allows", async () => {
        const widget = await renderTree({
            notes: [
                { id: "plain", title: "Plain" },
                { id: "hoisted", title: "Hoisted" },
                { id: "search", title: "Search", type: "search" },
                { id: "launcher", title: "Launcher", type: "launcher" },
                { id: "_lbRoot", title: "Launch bar" },
                { id: "_lbVisibleLaunchers", title: "Visible" },
                { id: "_optionsSample", title: "Options" },
                { id: "_help_sample", title: "Help" }
            ],
            notePath: "root/plain"
        });
        noteContext.hoistedNoteId = "hoisted";
        const enter = (noteId: string) => internalsOf(widget)
            .getDropPlaces(nodeOf(widget, noteId), { types: [ "text" ] });

        expect(enter("plain")).toBe(true);
        expect(enter("hoisted")).toEqual([ "over" ]);
        expect(enter("launcher")).toEqual([ "before", "after" ]);
        expect(enter("_lbVisibleLaunchers")).toEqual([ "over" ]);
        for (const noteId of [ "search", "_lbRoot", "_optionsSample", "_help_sample" ]) {
            expect(enter(noteId), noteId).toBe(false);
        }
    });

    it("moves the dropped notes, and refuses the places where a note cannot go", async () => {
        const widget = await renderTree({ notes: [
            ...DEFAULT_NOTES, { id: "search", title: "Search", type: "search" }
        ] });
        const moveBefore = vi.spyOn(branchService, "moveBeforeBranch").mockResolvedValue(true);
        const moveInto = vi.spyOn(branchService, "moveToParentNote").mockResolvedValue(true);
        const showError = vi.spyOn(toastService, "showError").mockReturnValue(undefined);
        const logError = vi.fn();
        vi.stubGlobal("logError", logError);
        const drop = (noteId: string, place: string, text: string) => internalsOf(widget)
            .dropOn(nodeOf(widget, noteId), place, { files: [], getData: () => text });
        const moved = JSON.stringify([ { noteId: "x", branchId: "p_x" }, { noteId: "y" } ]);

        await drop("a2", "before", moved);
        expect(moveBefore).toHaveBeenCalledExactlyOnceWith([ "p_x" ], "a_a2");
        await drop("a2", "over", moved);
        expect(moveInto).toHaveBeenCalledExactlyOnceWith([ "p_x" ], "a_a2",
            widget.componentId, "root/a/a2");
        await expect(drop("a2", "beside", moved)).rejects.toThrow("beside");
        expect(showError).not.toHaveBeenCalled();

        await drop("search", "over", moved);
        await drop("root", "before", moved);
        await drop("a2", "before", JSON.stringify([ { noteId: "_help_page", branchId: "h" } ]));
        expect(showError.mock.calls).toEqual(Array(3).fill([ "note_tree.dropping-not-allowed" ]));
        await drop("a2", "before", "not a note");
        expect(logError).toHaveBeenCalledOnce();
        expect(moveBefore).toHaveBeenCalledOnce();
        expect(moveInto).toHaveBeenCalledOnce();
        vi.unstubAllGlobals();
    });
});

describe("the children of a note", () => {
    it("loads them on expand and saves the expanded state", async () => {
        const widget = await renderTree();
        const node = nodeOf(widget, "b");
        expect(node.isLoaded()).toBe(false);
        const expander = rowOf(node).querySelector(".fancytree-expander");
        expander?.dispatchEvent(mouse("click"));
        await vi.waitFor(() => expect(widget.getNodesByNoteId("b1")).toHaveLength(1));
        await vi.waitFor(() => expect(server.put)
            .toHaveBeenCalledExactlyOnceWith("branches/root_b/expanded/1"));
        expect(froca.getBranch("root_b")?.isExpanded).toBe(true);

        rowOf(node).querySelector(".fancytree-expander")?.dispatchEvent(mouse("click"));
        await vi.waitFor(() => expect(server.put)
            .toHaveBeenLastCalledWith("branches/root_b/expanded/0"));
        expect(froca.getBranch("root_b")?.isExpanded).toBe(false);
    });

    it("saves nothing for a virtual branch, and reports a missing one", async () => {
        const widget = await renderTree();
        const logError = vi.fn();
        vi.stubGlobal("logError", logError);
        widget.setExpanded("virt-search-c", true);
        expect(logError).not.toHaveBeenCalled();
        widget.setExpanded("missing", true);
        expect(logError).toHaveBeenCalledOnce();
        expect(server.put).not.toHaveBeenCalled();
        vi.unstubAllGlobals();
    });

    it("shows at most 100 results of a search, and none for a search inside itself", async () => {
        const widget = await renderTree({ notes: [
            { id: "search", title: "Search", type: "search" }, { id: "found", title: "Found" }
        ], notePath: "root/found", expanded: [ "search" ] });
        // A search runs only once the user opens it.
        expect(nodeOf(widget, "search").isExpanded()).toBe(false);
        vi.spyOn(froca, "loadSearchNote").mockImplementation(async () => {
            for (let i = 0; i < 101; i++) {
                buildNote({ id: `result${i}`, title: `Result ${i}` });
                addBranch(`virt-search-${i}`, `result${i}`, "search", i);
            }
        });
        const search = nodeOf(widget, "search");
        await search.load();
        expect(search.getChildren()).toHaveLength(100);
        expect(search.getChildren()?.[0].data.noteId).toBe("result0");

        // The search finds a folder that holds the search note itself.
        buildNote({ id: "found", title: "Found" });
        addBranch("found_search", "search", "found");
        const found = addBranch("virt-found", "found", "search");
        found.isExpanded = true;
        search.addChildren([ widget.prepareNode(found) ?? {} ]);
        vi.mocked(froca.loadSearchNote).mockClear();
        const nested = widget.getNodesByNoteId("search")
            .find((node) => node.getParent()?.data.noteId === "found");
        await nested?.load();
        expect(nested?.isLoaded()).toBe(true);
        expect(nested?.getChildren() ?? []).toEqual([]);
        expect(froca.loadSearchNote).not.toHaveBeenCalled();
    });

    it("shows the last results of a search in all its places, as froca has them", async () => {
        const widget = await renderTree({ notes: [
            { id: "search", title: "Search", type: "search" }, { id: "older", title: "Older" },
            { id: "newer", title: "Newer" }, { id: "folder", title: "Folder" }
        ], notePath: "root/newer", expanded: [] });
        addBranch("folder_search", "search", "folder");
        await widget.reloadTreeFromCache();
        await nodeOf(widget, "folder").load();
        vi.spyOn(appContext, "triggerEvent").mockReturnValue(undefined);
        const answers = [ "older", "newer" ].map((noteId) => ({
            ...defer<object>(),
            results: { searchResultNoteIds: [ noteId ], highlightedTokens: [], error: null }
        }));
        const requests = [ ...answers ];
        vi.spyOn(server, "get").mockImplementation((() => requests.shift()?.promise) as never);

        const clones = widget.getNodesByNoteId("search");
        expect(clones).toHaveLength(2);
        const loads = clones.map((node) => node.load(true));
        await vi.waitFor(() => expect(server.get).toHaveBeenCalledTimes(2));
        for (const { resolve, results } of answers.toReversed()) {
            resolve(results);
            await new Promise((resume) => setTimeout(resume));
        }
        await Promise.all(loads);
        expect(froca.notes.search.getChildNoteIds()).toEqual([ "newer" ]);
        expect(clones.map(childNoteIds)).toEqual([ [ "newer" ], [ "newer" ] ]);
    });

    it("leaves out archived notes while the option hides them, until it is toggled", async () => {
        enabledOptions.add("hideArchivedNotes_main");
        const widget = await renderTree({ notes: [
            { id: "current", title: "Current" }, { id: "old", title: "Old", "#archived": "" }
        ], notePath: "root/current" });
        const toggle = vi.spyOn(options, "toggle").mockImplementation(async (name) => {
            enabledOptions.delete(name);
        });
        expect(rootNoteIds(widget)).toEqual([ "current", "_hidden" ]);

        await widget.toggleArchivedNotes();
        expect(toggle).toHaveBeenCalledWith("hideArchivedNotes_main");
        expect(rootNoteIds(widget)).toEqual([ "current", "old", "_hidden" ]);
        expect(widget.getActiveNode()?.data.noteId).toBe("current");
    });

    it("skips a branch whose note is not loaded", async () => {
        const widget = await renderTree();
        const branch = addBranch("root_ghost", "ghost", "root");
        vi.spyOn(console, "warn").mockReturnValue(undefined);
        expect(widget.prepareNode(branch)).toBeNull();
        await nodeOf(widget, "root").load(true);
        expect(rootNoteIds(widget)).toEqual([ "a", "b", "c", "_hidden" ]);
    });

    it("collapses a folder too whose notes are still loading", async () => {
        const widget = await renderTree();
        const put = vi.mocked(server.put).mockResolvedValue(
            { branchIds: [ "none_root", "root_a", "root_b" ] });
        for (const comesFirst of [ true, false ]) {
            const notes = defer<void>();
            vi.mocked(froca.loadSubTree).mockImplementation(async (noteId) => {
                if (noteId === "b") await notes.promise;
                return froca.notes[noteId];
            });
            put.mockClear();
            await nodeOf(widget, "b").setExpanded(false, { noAnimation: true, noEvents: true });
            await nodeOf(widget, "root").load(true);
            void nodeOf(widget, "b").setExpanded();
            expect(nodeOf(widget, "b").isLoaded()).toBe(false);

            const collapsed = widget.collapseTree();
            if (comesFirst) notes.resolve();
            await collapsed;
            notes.resolve();
            await new Promise((resume) => setTimeout(resume, 10));
            expect(nodeOf(widget, "b").isExpanded()).toBe(false);
            expect(put.mock.calls.map(([ url ]) => url))
                .toEqual([ "branches/none_root/expanded-subtree/0" ]);
        }
    });

    it("expands or collapses a whole subtree", async () => {
        const widget = await renderTree();
        const put = vi.mocked(server.put).mockResolvedValue({ branchIds: [ "root_b" ] });
        const node = nodeOf(widget, "b");

        widget.expandSubtreeCommand(commandOn(node));
        await vi.waitFor(() => expect(node.isExpanded()).toBe(true));
        expect(put).toHaveBeenLastCalledWith("branches/root_b/expanded-subtree/1");
        expect(froca.getBranch("root_b")?.isExpanded).toBe(true);
        expect(widget.getNodesByNoteId("b1")).toHaveLength(1);

        widget.collapseSubtreeCommand(commandOn(node));
        // It closes once the server has saved that it is closed.
        expect(node.isExpanded()).toBe(true);
        await vi.waitFor(() => expect(node.isExpanded()).toBe(false));
        expect(put).toHaveBeenLastCalledWith("branches/root_b/expanded-subtree/0");
        expect(froca.getBranch("root_b")?.isExpanded).toBe(false);

        // Without a note, the button collapses the hoisted note, which itself stays expanded.
        widget.collapseTreeEvent();
        await vi.waitFor(() => expect(put)
            .toHaveBeenLastCalledWith("branches/none_root/expanded-subtree/0"));
        expect(nodeOf(widget, "root").isExpanded()).toBe(true);
    });
});

describe("commands on a note", () => {
    it("moves a note up and down among its siblings, not in a sorted parent", async () => {
        const widget = await renderTree({ notes: [
            ...DEFAULT_NOTES,
            {
                id: "sorted", title: "Sorted", "#sorted": "",
                children: [ { id: "s1", title: "S1" }, { id: "s2", title: "S2" } ]
            }
        ], expanded: [ "a", "sorted" ] });
        const before = vi.spyOn(branchService, "moveBeforeBranch").mockResolvedValue(true);
        const after = vi.spyOn(branchService, "moveAfterBranch").mockResolvedValue(true);
        const up = (id: string) => widget.moveNoteUpCommand(commandOn(nodeOf(widget, id)));
        const down = (id: string) => widget.moveNoteDownCommand(commandOn(nodeOf(widget, id)));

        await up("a2");
        expect(before).toHaveBeenCalledExactlyOnceWith([ "a_a2" ], "a_a1");
        await down("a2");
        expect(after).toHaveBeenCalledExactlyOnceWith([ "a_a2" ], "a_a3");
        for (const noteId of [ "a1", "s2", "root" ]) await up(noteId);
        for (const noteId of [ "a4", "s1", "root" ]) await down(noteId);
        expect(before).toHaveBeenCalledOnce();
        expect(after).toHaveBeenCalledOnce();
    });

    it("moves a note out of its parent, or into the note above it", async () => {
        const widget = await renderTree();
        const up = vi.spyOn(branchService, "moveNodeUpInHierarchy").mockResolvedValue(undefined);
        const into = vi.spyOn(branchService, "moveToParentNote").mockResolvedValue(true);

        widget.moveNoteUpInHierarchyCommand(commandOn(nodeOf(widget, "a2")));
        expect(up).toHaveBeenCalledExactlyOnceWith(nodeOf(widget, "a2"));

        widget.moveNoteDownInHierarchyCommand(commandOn(nodeOf(widget, "a1")));
        expect(into).not.toHaveBeenCalled();
        widget.moveNoteDownInHierarchyCommand(commandOn(nodeOf(widget, "a2")));
        expect(into).toHaveBeenCalledExactlyOnceWith([ "a_a2" ], "a_a1",
            widget.componentId, "root/a/a1");
    });

    it("grows and shrinks the selection from the keyboard", async () => {
        const widget = await renderTree({ notePath: "root/a/a2" });
        const { tree } = internalsOf(widget);
        const focus = (noteId: string) => { tree.focusNode = nodeOf(widget, noteId); };

        focus("a2");
        widget.addNoteBelowToSelectionCommand();
        expect(selectedNoteIds(widget)).toEqual([ "a2", "a3" ]);
        focus("a3");
        widget.addNoteBelowToSelectionCommand();
        expect(selectedNoteIds(widget)).toEqual([ "a2", "a3", "a4" ]);

        // The way back drops the note it leaves.
        focus("a4");
        widget.addNoteAboveToSelectionCommand();
        expect(selectedNoteIds(widget)).toEqual([ "a2", "a3" ]);
        focus("a3");
        widget.addNoteAboveToSelectionCommand();
        focus("a2");
        widget.addNoteAboveToSelectionCommand();
        expect(selectedNoteIds(widget)).toEqual([ "a1", "a2" ]);
        focus("a1");
        widget.addNoteBelowToSelectionCommand();
        expect(selectedNoteIds(widget)).toEqual([ "a2" ]);
        expect(setNote).not.toHaveBeenCalled();
    });

    it("goes past the open note as it selects the notes above or below", async () => {
        const widget = await renderTree({ notePath: "root/a/a2" });
        const { tree } = internalsOf(widget);
        // A click with Alt puts the keyboard on a note beside the open one.
        tree.focusNode = nodeOf(widget, "a3");
        widget.addNoteAboveToSelectionCommand();
        expect(widget.getFocusedNode()?.data.noteId).toBe("a2");
        widget.addNoteAboveToSelectionCommand();
        expect(selectedNoteIds(widget)).toEqual([ "a1", "a2" ]);

        widget.clearSelectedNodes();
        nodeOf(widget, "a2").setActive(true, { noEvents: true });
        tree.focusNode = nodeOf(widget, "a1");
        widget.addNoteBelowToSelectionCommand();
        expect(widget.getFocusedNode()?.data.noteId).toBe("a2");
        widget.addNoteBelowToSelectionCommand();
        expect(selectedNoteIds(widget)).toEqual([ "a2", "a3" ]);
    });

    it("selects the note itself at either end of its siblings", async () => {
        const widget = await renderTree();
        widget.addNoteAboveToSelectionCommand();
        expect(selectedNoteIds(widget)).toEqual([]);
        internalsOf(widget).tree.focusNode = nodeOf(widget, "a1");
        widget.addNoteAboveToSelectionCommand();
        expect(selectedNoteIds(widget)).toEqual([ "a1" ]);

        widget.clearSelectedNodes();
        nodeOf(widget, "a4").setActive(true, { noEvents: true });
        internalsOf(widget).tree.focusNode = nodeOf(widget, "a4");
        widget.addNoteBelowToSelectionCommand();
        expect(selectedNoteIds(widget)).toEqual([ "a4" ]);
        expect(widget.getActiveNode()?.data.noteId).toBe("a4");
    });

    it("applies a command without a note to the selected ones, or to the active one", async () => {
        const widget = await renderTree();
        const targets = () => widget.getSelectedOrActiveNodes().map(({ data }) => data.noteId);
        expect(targets()).toEqual([ "a1" ]);
        nodeOf(widget, "c").setSelected(true);
        expect(targets()).toEqual([ "c" ]);
        widget.clearSelectedNodes();
        nodeOf(widget, "a1").setActive(false, { noEvents: true });
        expect(targets()).toEqual([]);
    });

    it("selects all the notes of a parent", async () => {
        const widget = await renderTree();
        widget.selectAllNotesInParentCommand(commandOn(nodeOf(widget, "a3")));
        expect(selectedNoteIds(widget)).toEqual([ "a1", "a2", "a3", "a4" ]);
    });

    it("selects no note beside the hoisted one, as its siblings do not show", async () => {
        const widget = await renderTree({ notePath: "root/b", hoistedNoteId: "b" });
        await widget.filterHoistedBranch(true);
        const select = [
            () => widget.addNoteAboveToSelectionCommand(),
            () => widget.addNoteBelowToSelectionCommand(),
            () => widget.selectAllNotesInParentCommand(commandOn(nodeOf(widget, "b")))
        ];
        for (const run of select) {
            internalsOf(widget).tree.focusNode = nodeOf(widget, "b");
            run();
            // Without the filter of the widget, as they show again once the note is unhoisted.
            expect(internalsOf(widget).tree.getSelectedNodes()).toEqual([ nodeOf(widget, "b") ]);
            expect(widget.getActiveNode()?.data.noteId).toBe("b");
            widget.clearSelectedNodes();
        }
    });

    it("moves desktop and mobile launchers to the lists of their own launch bar", async () => {
        const widget = await renderTree();
        const move = vi.spyOn(branchService, "moveToParentNote").mockResolvedValue(true);
        const command = { selectedOrActiveBranchIds: [ "_lbA", "_lbMobileB", "custom" ] };

        widget.moveLauncherToVisibleCommand(command);
        expect(move.mock.calls.map((args) => args.slice(0, 2))).toEqual([
            [ [ "_lbA", "custom" ], "_lbRoot__lbVisibleLaunchers" ],
            [ [ "_lbMobileB" ], "_lbMobileRoot__lbMobileVisibleLaunchers" ]
        ]);
        move.mockClear();
        widget.moveLauncherToAvailableCommand(command);
        expect(move.mock.calls.map((args) => args.slice(0, 2))).toEqual([
            [ [ "_lbA", "custom" ], "_lbRoot__lbAvailableLaunchers" ],
            [ [ "_lbMobileB" ], "_lbMobileRoot__lbMobileAvailableLaunchers" ]
        ]);
    });

    it("creates a launcher of each type and opens it", async () => {
        const widget = await renderTree();
        const post = vi.spyOn(server, "post")
            .mockResolvedValue({ success: true, note: { noteId: "created" } });
        const target = commandOn(nodeOf(widget, "c"));
        // Froca learns of the new note with the changes that the server sends.
        let receiveChanges = () => {};
        vi.spyOn(ws, "waitForMaxKnownEntityChangeId")
            .mockReturnValue(new Promise((resolve) => { receiveChanges = resolve; }));

        widget.addNoteLauncherCommand(target);
        widget.addScriptLauncherCommand(target);
        widget.addWidgetLauncherCommand(target);
        widget.addSpacerLauncherCommand(target);
        expect(post.mock.calls.map(([ url ]) => url)).toEqual(
            [ "note", "script", "customWidget", "spacer" ]
                .map((type) => `special-notes/launchers/c/${type}`));
        await vi.waitFor(() =>
            expect(ws.waitForMaxKnownEntityChangeId).toHaveBeenCalledTimes(4));
        await Promise.resolve();
        expect(setNote).not.toHaveBeenCalled();
        receiveChanges();
        await vi.waitFor(() => expect(setNote).toHaveBeenCalledTimes(4));
        expect(setNote).toHaveBeenLastCalledWith("created", {});
    });

    it("scrolls to the active note of the active tab, expanding its parents", async () => {
        const widget = await renderTree();
        noteContext.notePath = "root/b/b1";
        await widget.scrollToActiveNoteEvent();
        expect(nodeOf(widget, "b").isExpanded()).toBe(true);
        expect(widget.getActiveNode()?.data.noteId).toBe("b1");
        // Only the tree moves: the note is already open.
        expect(setNote).not.toHaveBeenCalled();

        // A tab without a note gives the tree nothing to show, nor the focus.
        const focusTree = vi.spyOn(internalsOf(widget), "focusTree");
        noteContext.notePath = "";
        await widget.scrollToActiveNoteEvent();
        expect(widget.getActiveNode()?.data.noteId).toBe("b1");
        expect(focusTree).not.toHaveBeenCalled();
        noteContext.notePath = "root/c";
        await widget.scrollToActiveNoteEvent();
        expect(focusTree).toHaveBeenCalled();
        expect(widget.getActiveNode()?.data.noteId).toBe("c");
    });
});

describe("following the note context", () => {
    it("activates the note of the context and keeps the focus of the tree", async () => {
        const widget = await renderTree();
        const previous = nodeOf(widget, "a1");
        vi.spyOn(previous, "hasFocus").mockReturnValue(true);
        noteContext.notePath = "root/b/b1";
        await widget.refresh();

        expect(widget.getActiveNode()?.data.noteId).toBe("b1");
        expect(nodeOf(widget, "b").isExpanded()).toBe(true);
        expect(previous.isActive()).toBe(false);
        expect(widget.getFocusedNode()?.data.noteId).toBe("b1");
        expect(setNote).not.toHaveBeenCalled();

        // Without the focus in the tree, as while typing in the note, the tree takes none.
        nodeOf(widget, "b1").setFocus(false);
        noteContext.notePath = "root/c";
        await widget.refresh();
        expect(widget.getActiveNode()?.data.noteId).toBe("c");
        expect(widget.getFocusedNode()).toBeNull();
    });

    it("leaves the parents collapsed when the tree does not follow navigation", async () => {
        const widget = await renderTree();
        enabledOptions.delete("treeScrollFollowNavigation");
        noteContext.notePath = "root/b/b1";
        await widget.refresh();
        expect(widget.getActiveNode()?.data.noteId).toBe("b1");
        expect(nodeOf(widget, "b").isExpanded()).toBe(false);
        await vi.waitFor(() =>
            expect(internalsOf(widget).tree.options.activeVisible).toBe(true));
    });

    it("shows a note of a hidden subtree only while it is open", async () => {
        const widget = await renderTree({ notes: [
            {
                id: "collection", title: "Collection", "#subtreeHidden": "",
                children: [ { id: "item1", title: "I1" }, { id: "item2", title: "I2" } ]
            },
            {
                id: "other", title: "Other", "#subtreeHidden": "",
                children: [ { id: "otherItem", title: "O1" } ]
            },
            { id: "c", title: "C" }
        ], notePath: "root/c" });
        expect(widget.getNodesByNoteId("item1")).toHaveLength(0);

        noteContext.notePath = "root/collection/item1";
        await widget.refresh();
        expect(nodeOf(widget, "item1").isActive()).toBe(true);
        expect(nodeOf(widget, "item1").extraClasses).toContain("spotlighted-node");
        expect(rowOf(nodeOf(widget, "item1")).querySelector(".add-note-button")).toBeNull();
        expect(widget.getNodesByNoteId("item2")).toHaveLength(0);
        // Another hidden subtree keeps its notes out while this one shows its open note.
        await nodeOf(widget, "other").load(true);
        expect(widget.getNodesByNoteId("otherItem")).toHaveLength(0);

        noteContext.notePath = "root/c";
        await widget.refresh();
        expect(widget.getNodesByNoteId("item1")).toHaveLength(0);
        expect(nodeOf(widget, "c").isActive()).toBe(true);
    });

    it("reports a path without a node, except for an image of a note", async () => {
        const widget = await renderTree({ notes: [
            { id: "text", title: "Text", children: [
                { id: "archived", title: "Archived", "#archived": "" },
                { id: "picture", title: "Picture", type: "image", "#archived": "" }
            ] },
            { id: "collection", title: "Collection", "#subtreeHidden": "", children: [
                { id: "archivedItem", title: "Item", "#archived": "" }
            ] }
        ], notePath: "root/text" });
        enabledOptions.add("hideArchivedNotes_main");
        // The shared mock of `ws` has no `logError` on its default export.
        const logError = vi.fn();
        Object.assign(ws, { logError });

        expect(await widget.getNodeFromPath("root/text/picture")).toBeUndefined();
        expect(await widget.getNodeFromPath("root/text/archived", false, false)).toBeUndefined();
        expect(logError).not.toHaveBeenCalled();
        expect(await widget.expandToNote("root/text/archived")).toBeUndefined();
        expect(logError).toHaveBeenCalledOnce();
        expect(logError.mock.calls[0][0]).toContain("noteId=archived");

        // Nor does the open note of a hidden subtree get a node while it is archived.
        const hidden = "root/collection/archivedItem";
        expect(await widget.getNodeFromPath(hidden, false, false)).toBeUndefined();
        expect(logError).toHaveBeenCalledOnce();
        expect(await widget.getNodeFromPath(hidden)).toBeUndefined();
        expect(logError).toHaveBeenCalledTimes(2);
        expect(logError.mock.calls[1][0]).toContain("noteId=archivedItem");
    });

    it("shows only the hoisted note, expanded, and everything again once unhoisted", async () => {
        const widget = await renderTree({ notePath: "root/b" });
        const hidden = () => [ "a", "b", "_hidden" ]
            .filter((noteId) => isHidden(nodeOf(widget, noteId)));
        await widget.filterHoistedBranch(true);
        expect(hidden()).toEqual([ "_hidden" ]);

        noteContext.hoistedNoteId = "b";
        await widget.hoistedNoteChangedEvent({ ntxId: "another", noteId: "b" });
        expect(hidden()).toEqual([ "_hidden" ]);
        // The filter scrolls the tree to its top, so a new hoisting reveals the active note.
        const reveal = vi.spyOn(nodeOf(widget, "b"), "makeVisible");
        await widget.hoistedNoteChangedEvent({ ntxId: "tab", noteId: "b" });
        expect(reveal).toHaveBeenCalledOnce();
        await widget.filterHoistedBranch(true);
        expect(reveal).toHaveBeenCalledOnce();
        expect(hidden()).toEqual([ "a", "_hidden" ]);
        expect(server.put).toHaveBeenCalledWith("branches/root_b/expanded/1");

        // Nor does a clone of the hoisted note elsewhere show, also in a rebuilt tree.
        addBranch("a_b", "b", "a");
        await widget.reloadTreeFromCache();
        const clones = widget.getNodesByNoteId("b")
            .map((node) => [ node.getParent()?.data.noteId, isHidden(node) ]);
        expect(clones).toHaveLength(2);
        expect(clones).toContainEqual([ "a", true ]);
        expect(clones).toContainEqual([ "root", false ]);

        noteContext.hoistedNoteId = "_hidden";
        await widget.hoistedNoteChangedEvent({ ntxId: "tab", noteId: "_hidden" });
        expect(hidden()).toEqual([ "a", "b" ]);

        noteContext.hoistedNoteId = "root";
        await widget.hoistedNoteChangedEvent({ ntxId: "tab", noteId: "root" });
        expect(hidden()).toEqual([ "_hidden" ]);
    });

    it("deselects the notes that do not show in a hoisted note", async () => {
        const widget = await renderTree({ notePath: "root/b/b1", expanded: [ "a", "b" ] });
        // A clone of a selected note is in the hoisted one.
        addBranch("b_c", "c", "b");
        // The ID of another note starts with the one of the hoisted note.
        buildNote({ id: "beside", title: "Beside" });
        addBranch("root_beside", "beside", "root");
        await widget.reloadTreeFromCache();
        const select = (branchId: string) => {
            const node = widget.getNodesByNoteId(froca.branches[branchId].noteId)
                .find(({ data }) => data.branchId === branchId);
            if (!node) throw new Error(`The tree has no node for ${branchId}.`);
            node.setSelected(true);
        };
        const hoist = async (noteId: string) => {
            noteContext.hoistedNoteId = noteId;
            await widget.hoistedNoteChangedEvent({ ntxId: "tab", noteId });
        };
        for (const branchId of [ "a_a2", "root_c", "b_c", "root_beside" ]) select(branchId);

        await hoist("b");
        expect(widget.getSelectedOrActiveBranchIds(nodeOf(widget, "b1")))
            .toEqual([ "b_b1", "b_c" ]);
        vi.spyOn(linkService, "createLink").mockResolvedValue($("<a>"));
        const setData = vi.fn();
        internalsOf(widget).startDrag(nodeOf(widget, "b1"), { setData });
        expect(JSON.parse(setData.mock.calls[0][1]).map(
            ({ branchId }: { branchId: string }) => branchId)).toEqual([ "b_b1", "b_c" ]);

        // All that is selected in the hoisted note shows with the other notes too.
        await hoist("root");
        expect(widget.getSelectedNodes().map(({ data }) => data.branchId)).toEqual([ "b_c" ]);

        // The hoisted note shows as well.
        select("root_b");
        await hoist("b");
        expect(widget.getSelectedNodes().map(({ data }) => data.branchId))
            .toEqual([ "root_b", "b_c" ]);

        await hoist("_hidden");
        nodeOf(widget, "_inHidden").setSelected(true);
        expect(selectedNoteIds(widget)).toEqual([ "_inHidden" ]);
        await hoist("root");
        expect(internalsOf(widget).tree.getSelectedNodes()).toEqual([]);
    });

    it("ends on the last hoisted note, also when an earlier one is found after it", async () => {
        const widget = await renderTree({ expanded: [ "a", "b" ] });
        await widget.filterHoistedBranch(true);
        const findNode = widget.getNodeFromPath.bind(widget);
        let search = defer<void>();
        vi.spyOn(widget, "getNodeFromPath").mockImplementation(async (notePath, ...rest) => {
            if (notePath === "root/b") await search.promise;
            return findNode(notePath, ...rest);
        });
        const hoist = (noteId: string) => {
            noteContext.hoistedNoteId = noteId;
            return widget.hoistedNoteChangedEvent({ ntxId: "tab", noteId });
        };
        const shown = () => [ "a", "a2", "b", "b1", "c" ]
            .filter((noteId) => !isHidden(nodeOf(widget, noteId)));

        const earlier = hoist("b");
        await hoist("a");
        nodeOf(widget, "a2").setSelected(true);
        search.resolve();
        await earlier;
        for (const filter of [ undefined, () => widget.filterHoistedBranch() ]) {
            await filter?.();
            expect(shown()).toEqual([ "a", "a2" ]);
            expect(widget.getSelectedOrActiveBranchIds(nodeOf(widget, "a2"))).toEqual([ "a_a2" ]);
        }

        // The tab changed in the meantime, or its hoisted note, and the next refresh filters.
        for (const change of [
            () => { noteContext.hoistedNoteId = "a"; },
            () => {
                noteContext = { ...noteContext, hoistedNoteId: "root" };
                (widget as { noteContext?: unknown }).noteContext = noteContext;
            }
        ]) {
            search = defer<void>();
            const late = hoist("b");
            change();
            search.resolve();
            await late;
            expect(shown()).toEqual([ "a", "a2" ]);
        }
        await widget.filterHoistedBranch();
        expect(shown()).toEqual([ "a", "a2", "b", "b1", "c" ]);
    });

    it("finds a hoisted note that moves, or that is in a folder not opened yet", async () => {
        const widget = await renderTree({ notePath: "root/c", expanded: [] });
        const hoist = async (noteId: string) => {
            noteContext.hoistedNoteId = noteId;
            await widget.hoistedNoteChangedEvent({ ntxId: "tab", noteId });
        };
        await hoist("b1");
        expect([ "b1", "c" ].map((noteId) => isHidden(nodeOf(widget, noteId))))
            .toEqual([ false, true ]);

        // The search for the old path ends after the one for the new path.
        const findNode = widget.getNodeFromPath.bind(widget);
        const search = defer<void>();
        vi.spyOn(widget, "getNodeFromPath").mockImplementation(async (notePath, ...rest) => {
            if (notePath === "root/b") await search.promise;
            return findNode(notePath, ...rest);
        });
        const earlier = hoist("b");
        await vi.waitFor(() => expect(widget.getNodeFromPath).toHaveBeenCalledWith("root/b"));
        const { b, c } = froca.notes;
        c.addChild("b", "c_b", false);
        b.parents = [ "c" ];
        b.parentToBranch = { c: addBranch("c_b", "b", "c").branchId };
        await nodeOf(widget, "c").load(true);
        await hoist("b");
        search.resolve();
        await earlier;
        const places = widget.getNodesByNoteId("b")
            .map((node) => [ node.getParent()?.data.noteId, isHidden(node) ]);
        expect(places).toContainEqual([ "c", false ]);
    });

    it("keeps a hoisted folder open that is closed among all notes", async () => {
        const widget = await renderTree({ notePath: "root/b/b1", expanded: [ "b" ] });
        await widget.filterHoistedBranch(true);
        froca.branches.root_b.isExpanded = false;
        await nodeOf(widget, "b").setExpanded(false, { noAnimation: true, noEvents: true });
        const isShown = () => !isHidden(nodeOf(widget, "b1")) && nodeOf(widget, "b").isExpanded();
        const hoist = (noteId: string) => {
            noteContext.hoistedNoteId = noteId;
            return widget.hoistedNoteChangedEvent({ ntxId: "tab", noteId });
        };

        // The path to a note below it is found after it was hoisted.
        const findNode = widget.getNodeFromPath.bind(widget);
        const search = defer<void>();
        const getNodeFromPath = vi.spyOn(widget, "getNodeFromPath")
            .mockImplementation(async (notePath, ...rest) => {
                if (notePath === "root/b/b1") await search.promise;
                return findNode(notePath, ...rest);
            });
        const earlier = hoist("b1");
        await vi.waitFor(() => expect(getNodeFromPath).toHaveBeenCalled());
        await hoist("b");
        expect(isShown()).toBe(true);
        search.resolve();
        await earlier;
        expect(isShown()).toBe(true);

        // A refresh of the tab looks for the active note below it.
        await widget.refresh();
        expect(isShown()).toBe(true);
    });

    it("waits for the filter of the last call", async () => {
        const widget = await renderTree();
        await widget.filterHoistedBranch(true);
        const findNode = widget.getNodeFromPath.bind(widget);
        const search = defer<void>();
        vi.spyOn(widget, "getNodeFromPath").mockImplementation(async (notePath, ...rest) => {
            if (notePath === "root/b") await search.promise;
            return findNode(notePath, ...rest);
        });
        const onFiltered = vi.fn();
        const calls = [ "c", "b" ].map((noteId) => {
            noteContext.hoistedNoteId = noteId;
            return widget.filterHoistedBranch(true).then(onFiltered);
        });
        await new Promise((resume) => setTimeout(resume, 10));
        expect(onFiltered).not.toHaveBeenCalled();
        search.resolve();
        await calls[0];
        expect(widget.getNodeFromPath).not.toHaveBeenCalledWith("root/c");
        expect(isHidden(nodeOf(widget, "c"))).toBe(true);
        expect(isHidden(nodeOf(widget, "b"))).toBe(false);
    });

    it("filters a rebuilt tree once, also when a refresh comes in between", async () => {
        const widget = await renderTree({ notePath: "root/b/b1", hoistedNoteId: "b" });
        await widget.filterHoistedBranch(true);
        const filter = vi.spyOn(internalsOf(widget).tree, "filterBranches");
        const forced = widget.filterHoistedBranch(true);
        void widget.filterHoistedBranch();
        await forced;
        expect(filter).toHaveBeenCalledOnce();
        await widget.filterHoistedBranch();
        expect(filter).toHaveBeenCalledOnce();
    });

    it("rebuilds the tree after a reload of froca, on the same active note", async () => {
        const widget = await renderTree();
        froca.notes.c.title = "Renamed";
        await widget.frocaReloadedEvent();
        await vi.waitFor(() => expect(nodeOf(widget, "c").title).toBe("Renamed"));
        await vi.waitFor(() => expect(widget.getActiveNode()?.data.noteId).toBe("a1"));
        expect(isHidden(nodeOf(widget, "_hidden"))).toBe(true);
        expect(setNote).not.toHaveBeenCalled();

        // A tree without an active note, as beside an empty tab, gets none.
        nodeOf(widget, "a1").setActive(false, { noEvents: true });
        froca.notes.c.title = "Renamed again";
        await widget.reloadTreeFromCache();
        expect(nodeOf(widget, "c").title).toBe("Renamed again");
        expect(widget.getActiveNode()).toBeNull();
    });
});

describe("collapsing after inactivity", () => {
    async function wait(
        minutes: number, databaseReadonly = false, autoCollapse = true, notePath = "root/a/a1"
    ) {
        const widget = await renderTree({ expanded: [ "a", "b" ], notePath });
        if (autoCollapse) enabledOptions.add("autoCollapseNoteTree");
        if (databaseReadonly) enabledOptions.add("databaseReadonly");
        const showMessage = vi.spyOn(toastService, "showMessage").mockReturnValue(undefined);
        vi.useFakeTimers({ toFake: [ "setTimeout", "clearTimeout" ] });
        widget.activityDetected();
        vi.advanceTimersByTime(6 * 60_000);
        // An activity starts the wait again.
        widget.activityDetected();
        vi.advanceTimersByTime(minutes * 60_000);
        vi.useRealTimers();
        return {
            a: nodeOf(widget, "a").isExpanded(), b: nodeOf(widget, "b").isExpanded(),
            messages: showMessage.mock.calls.map(([ message ]) => message)
        };
    }

    it("collapses the notes that no tab shows, ten minutes after the last activity", async () => {
        expect(await wait(9)).toEqual({ a: true, b: true, messages: [] });
        expect(await wait(10)).toEqual({
            a: true, b: false, messages: [ "note_tree.auto-collapsing-notes-after-inactivity" ]
        });
    });

    it("tells of all the collapsed notes in one message", async () => {
        expect(await wait(10, false, true, "root/c")).toEqual({
            a: false, b: false, messages: [ "note_tree.auto-collapsing-notes-after-inactivity" ]
        });
    });

    it("collapses nothing without the option or on a read-only database", async () => {
        const unchanged = { a: true, b: true, messages: [] };
        expect(await wait(10, false, false)).toEqual(unchanged);
        expect(await wait(10, true)).toEqual(unchanged);
    });
});

describe("changes of entities", () => {
    function attributeChange(attribute: object) {
        const loadResults = new LoadResults([
            { entityName: "attributes", entityId: "attr", entity: attribute } as EntityChange
        ]);
        loadResults.addAttribute("attr", "other");
        return loadResults;
    }

    function branchChanges(...branches: { branchId: string; componentId?: string }[]) {
        const loadResults = new LoadResults(branches.map((entity) => ({
            entityName: "branches", entityId: entity.branchId, entity
        }) as unknown as EntityChange));
        for (const { branchId, componentId } of branches) {
            loadResults.addBranch(branchId, componentId ?? "none");
        }
        return loadResults;
    }

    function removeFromFroca(branchId: string, noteId: string, parentNoteId: string) {
        const parent = froca.notes[parentNoteId];
        parent.children = parent.children.filter((id) => id !== noteId);
        delete parent.childToBranch[noteId];
        const child = froca.notes[noteId];
        child.parents = child.parents.filter((id) => id !== parentNoteId);
        delete child.parentToBranch[parentNoteId];
        delete froca.branches[branchId];
        return { branchId, noteId, parentNoteId, isDeleted: true };
    }

    it("updates or reloads the notes that a changed attribute reaches", async () => {
        const widget = await renderTree({ notePath: "root/c" });
        const reached = async (attribute: object) => {
            const updateNode = vi.spyOn(widget, "updateNode");
            const reloads = [ "root", "a", "a1", "b" ].filter((id) =>
                widget.getNodesByNoteId(id).length).map((id) => [ id,
                vi.spyOn(nodeOf(widget, id), "load") ] as const);
            await widget.entitiesReloadedEvent({
                loadResults: attributeChange({ attributeId: "attr", ...attribute })
            });
            const loaded = reloads.filter(([ , load ]) =>
                load.mock.calls.some(([ force ]) => force)).map(([ id ]) => id);
            // The restored active note updates its ancestors too, so only the reached ones count.
            const updated = updateNode.mock.calls.map(([ node ]) => node.data.noteId);
            updateNode.mockRestore();
            for (const [ , load ] of reloads) load.mockRestore();
            return { loaded, a1Updated: updated.includes("a1") };
        };
        const label = { type: "label", noteId: "a1", value: "" };

        expect(await reached({ ...label, name: "iconClass" }))
            .toEqual({ loaded: [], a1Updated: true });
        expect(await reached({ ...label, name: "unrelated" }))
            .toEqual({ loaded: [], a1Updated: false });
        expect(await reached({ ...label, type: "relation", name: "unrelated" }))
            .toEqual({ loaded: [], a1Updated: false });
        expect(await reached({ ...label, name: "color", isInheritable: true }))
            .toEqual({ loaded: [ "a1" ], a1Updated: true });
        for (const name of [ "archived", "subtreeHidden" ]) {
            expect((await reached({ ...label, name })).loaded, name).toEqual([ "a" ]);
        }
        for (const name of [ "template", "inherit" ]) {
            expect((await reached({ ...label, type: "relation", name })).loaded, name)
                .toEqual([ "a1" ]);
        }
        const imageLink = { type: "relation", name: "imageLink", noteId: "a" };
        expect((await reached({ ...imageLink, value: "a1" })).loaded).toEqual([ "a" ]);
        expect((await reached({ ...imageLink, value: "c" })).loaded).toEqual([]);
    });

    it("hides a note that became archived", async () => {
        enabledOptions.add("hideArchivedNotes_main");
        const widget = await renderTree({ notePath: "root/c" });
        const isArchived = vi.spyOn(froca.notes.a2, "hasLabel")
            .mockImplementation((name) => name === "archived");
        await widget.entitiesReloadedEvent({ loadResults: attributeChange(
            { attributeId: "attr", type: "label", name: "archived", noteId: "a2" }) });
        expect(isArchived).toHaveBeenCalled();
        expect(childNoteIds(nodeOf(widget, "a"))).toEqual([ "a1", "a3", "a4" ]);
    });

    it("leaves the row of a note alone while only its content changes", async () => {
        const widget = await renderTree({ notePath: "root/c" });
        const isUpdated = async (loadResults: LoadResults) => {
            const updateNode = vi.spyOn(widget, "updateNode");
            await widget.entitiesReloadedEvent({ loadResults });
            const updated = updateNode.mock.calls.map(([ node ]) => node.data.noteId);
            updateNode.mockRestore();
            return updated.includes("a1");
        };
        const typed = new LoadResults([]);
        typed.addNote("a1", "editor");
        typed.addNoteContent("a1", "editor");
        expect(await isUpdated(typed)).toBe(false);

        const alsoRenamed = new LoadResults([]);
        alsoRenamed.addNote("a1", "editor");
        alsoRenamed.addNote("a1", "title");
        alsoRenamed.addNoteContent("a1", "editor");
        expect(await isUpdated(alsoRenamed)).toBe(true);
    });

    it("takes the focus back after a change only where the tree had it", async () => {
        const widget = await renderTree();
        const rename = async (title: string) => {
            froca.notes.c.title = title;
            const loadResults = new LoadResults([]);
            loadResults.addNote("c", "none");
            await widget.entitiesReloadedEvent({ loadResults });
            expect(nodeOf(widget, "c").title).toBe(title);
        };
        const input = document.createElement("input");
        document.body.append(input);
        input.focus();
        await rename("While typing");
        expect(document.activeElement).toBe(input);

        nodeOf(widget, "a1").setFocus(true);
        input.focus();
        vi.spyOn(nodeOf(widget, "a1"), "hasFocus").mockReturnValue(true);
        await rename("While in the tree");
        // A note activated by a click or a key still reveals itself.
        expect(internalsOf(widget).tree.options.activeVisible).toBe(true);
        expect(internalsOf(widget).getKeyTarget()[0].contains(document.activeElement)).toBe(true);
        input.remove();
    });

    it("follows the active note to its new parent, among other notes moved with it", async () => {
        const widget = await renderTree({ expanded: [ "a", "b" ] });
        const deleted = [
            removeFromFroca("root_c", "c", "root"), removeFromFroca("a_a1", "a1", "a")
        ];
        addBranch("a_c", "c", "a");
        addBranch("b_a1", "a1", "b");
        await widget.entitiesReloadedEvent({ loadResults: branchChanges(
            ...deleted,
            { branchId: "a_c", noteId: "c", parentNoteId: "a" } as never,
            { branchId: "b_a1", noteId: "a1", parentNoteId: "b" } as never
        ) });
        expect(childNoteIds(nodeOf(widget, "a"))).toEqual([ "a2", "a3", "a4", "c" ]);
        expect(childNoteIds(nodeOf(widget, "b"))).toEqual([ "b1", "a1" ]);
        expect(widget.getActiveNode()).toBe(nodeOf(widget, "a1"));
        expect(setNote).not.toHaveBeenCalled();
    });

    it("leaves a note created in a folder that was never opened for its first expand", async () => {
        const widget = await renderTree();
        buildNote({ id: "b2", title: "B2" });
        addBranch("b_b2", "b2", "b");
        const created = { branchId: "b_b2", noteId: "b2", parentNoteId: "b" } as never;
        await widget.entitiesReloadedEvent({ loadResults: branchChanges(created) });
        expect(nodeOf(widget, "b").isLoaded()).toBe(false);
        await nodeOf(widget, "b").load();
        expect(childNoteIds(nodeOf(widget, "b"))).toEqual([ "b1", "b2" ]);

        // Once it is in the tree, the same branch adds no second node and reloads nothing.
        const load = vi.spyOn(nodeOf(widget, "b2"), "load");
        await widget.entitiesReloadedEvent({ loadResults: branchChanges({
            branchId: "b_b2", noteId: "b2", parentNoteId: "b",
            isExpanded: nodeOf(widget, "b2").isExpanded()
        } as never) });
        expect(childNoteIds(nodeOf(widget, "b"))).toEqual([ "b1", "b2" ]);
        expect(load).not.toHaveBeenCalled();
    });

    it("activates the next, the previous, then the parent note after a deletion", async () => {
        const widget = await renderTree({ notePath: "root/a/a3" });
        const remove = async (noteId: string) => {
            await widget.entitiesReloadedEvent({ loadResults: branchChanges(
                removeFromFroca(`a_${noteId}`, noteId, "a")) });
            expect(widget.getNodesByNoteId(noteId)).toHaveLength(0);
            return widget.getActiveNode()?.data.noteId;
        };

        expect(await remove("a3")).toBe("a4");
        expect(await remove("a4")).toBe("a2");
        // The deletion of another note leaves the active one.
        expect(await remove("a1")).toBe("a2");
        expect(await remove("a2")).toBe("a");
        expect(nodeOf(widget, "a").isFolder()).toBe(false);
        expect(setNote).not.toHaveBeenCalled();
    });

    it("never activates the hidden subtree after a deletion", async () => {
        const widget = await renderTree({ notePath: "root/c" });
        await widget.entitiesReloadedEvent({ loadResults: branchChanges(
            removeFromFroca("root_c", "c", "root")) });
        expect(widget.getActiveNode()?.data.noteId).toBe("b");
    });

    it("sorts the children after a new order", async () => {
        const widget = await renderTree();
        for (const [ index, noteId ] of [ "a3", "a1", "a4", "a2" ].entries()) {
            const branch = froca.getBranch(`a_${noteId}`);
            if (branch) branch.notePosition = index * 10;
        }
        vi.spyOn(console, "log").mockReturnValue(undefined);
        const loadResults = new LoadResults([]);
        loadResults.addNoteReordering("a", "none");
        await widget.entitiesReloadedEvent({ loadResults });
        expect(childNoteIds(nodeOf(widget, "a"))).toEqual([ "a3", "a1", "a4", "a2" ]);
    });

    it("adds a new branch in its place, and reloads one whose expanded state changed", async () => {
        const widget = await renderTree();
        buildNote({ id: "between", title: "Between", children: [ { id: "deep", title: "Deep" } ] });
        const branch = addBranch("a_between", "between", "a", 15);
        branch.isExpanded = true;
        await widget.entitiesReloadedEvent({ loadResults: branchChanges(
            { branchId: "a_between", noteId: "between", parentNoteId: "a" } as never) });
        expect(childNoteIds(nodeOf(widget, "a"))).toEqual([ "a1", "a2", "between", "a3", "a4" ]);
        expect(childNoteIds(nodeOf(widget, "between"))).toEqual([ "deep" ]);

        // Another client collapses a note: the tree follows the branch.
        branch.isExpanded = false;
        await widget.entitiesReloadedEvent({ loadResults: branchChanges({
            branchId: "a_between", noteId: "between", parentNoteId: "a", isExpanded: false
        } as never) });
        expect(nodeOf(widget, "between").isExpanded()).toBe(false);

        // Another client expands a note whose children this tree has not loaded.
        const other = froca.getBranch("root_b", true);
        if (other) other.isExpanded = true;
        await widget.entitiesReloadedEvent({ loadResults: branchChanges({
            branchId: "root_b", noteId: "b", parentNoteId: "root", isExpanded: true
        } as never) });
        expect(nodeOf(widget, "b").isExpanded()).toBe(true);
        expect(nodeOf(widget, "b").isLoaded()).toBe(true);
        expect(childNoteIds(nodeOf(widget, "b"))).toEqual([ "b1" ]);
    });

    it("tells the user that a note moved into a hidden subtree, for moves from this tree",
        async () => {
            const widget = await renderTree({ notes: [
                { id: "collection", title: "Collection", type: "book", "#subtreeHidden": "" },
                { id: "folder", title: "Folder", "#subtreeHidden": "" },
                { id: "c", title: "C" }
            ], notePath: "root/c" });
            const toast = vi.spyOn(toastService, "showPersistent").mockReturnValue(undefined);
            const move = async (parentNoteId: string, componentId: string) => {
                const noteId = `moved-${parentNoteId}-${componentId}`;
                buildNote({ id: noteId, title: "Moved" });
                const branchId = `${parentNoteId}_${noteId}`;
                addBranch(branchId, noteId, parentNoteId);
                await widget.entitiesReloadedEvent({ loadResults: branchChanges(
                    { branchId, noteId, parentNoteId, componentId } as never) });
                expect(widget.getNodesByNoteId(noteId)).toHaveLength(0);
            };

            await move("collection", "elsewhere");
            expect(toast).not.toHaveBeenCalled();
            expect(setNote).not.toHaveBeenCalled();
            await move("collection", widget.componentId);
            // The moved note has no row, so its new parent opens in its place.
            expect(setNote).toHaveBeenCalledExactlyOnceWith("root/collection", {});
            await move("folder", widget.componentId);
            expect(toast.mock.calls.map(([ { message } ]) => message)).toEqual([
                "note_tree.subtree-hidden-moved-description-collection",
                "note_tree.subtree-hidden-moved-description-other"
            ]);
            expect(toast.mock.calls[0][0].title).toContain(`"title":"Collection"`);
            const badge = rowOf(nodeOf(widget, "collection"))
                .querySelector(".subtree-hidden-badge");
            expect(badge?.textContent).toBe("2");
        });

    it("reloads a note that is shared, for the sign on its descendants", async () => {
        buildNote({ id: "_share", title: "Shared" });
        const widget = await renderTree();
        expect(nodeOf(widget, "a1").extraClasses).not.toContain("shared");
        addBranch("_share_a", "a", "_share");
        await widget.entitiesReloadedEvent({ loadResults: branchChanges(
            { branchId: "_share_a", noteId: "a", parentNoteId: "_share" } as never) });
        for (const noteId of [ "a", "a1" ]) {
            expect(nodeOf(widget, noteId).extraClasses.split(" ")).toContain("shared");
        }
    });

    it("applies many changes in one render, and few without suspending it", async () => {
        const widget = await renderTree();
        const enableUpdate = vi.spyOn(internalsOf(widget).tree, "enableUpdate");
        const rename = async (noteIds: string[]) => {
            const loadResults = new LoadResults([]);
            for (const noteId of noteIds) {
                froca.notes[noteId].title = `New ${noteId}`;
                loadResults.addNote(noteId, "none");
            }
            await widget.entitiesReloadedEvent({ loadResults } as EventData<"entitiesReloaded">);
        };
        await rename([ "a1" ]);
        expect(nodeOf(widget, "a1").title).toBe("New a1");
        expect(enableUpdate).not.toHaveBeenCalled();

        for (const noteId of [ "x1", "x2", "x3" ]) buildNote({ id: noteId, title: noteId });
        await rename([ "a", "a1", "a2", "a3", "a4", "b", "c", "x1", "x2", "x3" ]);
        expect(enableUpdate.mock.calls[0]).toEqual([ false ]);
        expect(enableUpdate).toHaveBeenLastCalledWith(true);
        expect(titleOf(nodeOf(widget, "c")).textContent).toBe("New c");
    });
});

function internalsOf(widget: NoteTreeWidget) {
    return widget as unknown as TreeInternals;
}

/** Renders the tree over the given notes, with the note of `notePath` active. */
async function renderTree({ notePath = "root/a/a1", hoistedNoteId = "root", notes = DEFAULT_NOTES,
    expanded = [ "a" ] }: TreeSetup = {}) {
    noteContext = {
        ntxId: "tab", notePath, hoistedNoteId, setNote,
        get notePathArray() { return this.notePath.split("/"); }
    };
    vi.spyOn(appContext, "tabManager", "get").mockReturnValue({
        getActiveContext: () => noteContext,
        getActiveContextNotePath: () => noteContext.notePath,
        getNoteContexts: () => [ noteContext ],
        openTabWithNoteWithHoisting: openTab
    } as unknown as TabManager);

    buildNote({ id: "root", title: "root", children: [
        ...notes,
        { id: "_hidden", title: "Hidden", children: [ { id: "_inHidden", title: "In hidden" } ] }
    ] });
    froca.branches.none_root = new FBranch(froca, {
        branchId: "none_root", noteId: "root", parentNoteId: "none", notePosition: 0,
        isExpanded: true, fromSearchNote: false
    });
    for (const noteId of expanded) {
        const branch = froca.getBranch(`root_${noteId}`, true);
        if (branch) branch.isExpanded = true;
    }

    const { default: NoteTree } = await loadNoteTree();
    if ($.ui?.fancytree && !vi.isMockFunction($.ui.fancytree.getTree)) {
        // happy-dom does not match the `:ui-fancytree` pseudo-class that `getTree()` searches for.
        vi.spyOn($.ui.fancytree, "getTree")
            .mockImplementation(($el) => ($el as JQuery).fancytree("getTree"));
    }
    const widget = new NoteTree();
    widgets.push(widget);
    (widget as { noteContext?: unknown }).noteContext = noteContext;
    widget.render().appendTo(document.body);
    await widget.firstRender;
    const node = await widget.getNodeFromPath(notePath);
    await node?.setActive(true, { noEvents: true, noFocus: true });
    vi.mocked(server.put).mockClear();
    return widget;
}

/** The first node of the note, which must be in the tree. */
function nodeOf(widget: NoteTreeWidget, noteId: string): Node {
    const [ node ] = widget.getNodesByNoteId(noteId);
    if (!node) throw new Error(`The tree has no node for ${noteId}.`);
    return node;
}

/** The row of a node, which Fancytree keeps on the node, or nothing for a node without one. */
function findRow(node: Node) {
    return "span" in node ? node.span as HTMLElement | undefined
        : document.querySelector<HTMLElement>(`#tree-node-${node.key} > .fancytree-node`);
}

function rowOf(node: Node) {
    const row = findRow(node);
    if (!row) throw new Error(`The node of ${node.data.noteId} is not rendered.`);
    return row;
}

/** Whether the tree leaves the row out, or hides it by a class of its own. */
function isHidden(node: Node) {
    const row = findRow(node);
    return !row || [ row, row.parentElement ].some((element) =>
        element?.classList.contains("fancytree-hide")
        || element?.classList.contains("hidden-node-is-hidden"));
}

function childNoteIds(node: Node) {
    return (node.getChildren() ?? []).map((child) => child.data.noteId);
}

function rootNoteIds(widget: NoteTreeWidget) {
    return childNoteIds(nodeOf(widget, "root"));
}

function selectedNoteIds(widget: NoteTreeWidget) {
    return widget.getSelectedNodes().map((node) => node.data.noteId);
}

function addBranch(branchId: string, noteId: string, parentNoteId: string, notePosition = 100) {
    const branch = new FBranch(froca, {
        branchId, noteId, parentNoteId, notePosition, fromSearchNote: false
    });
    froca.branches[branchId] = branch;
    froca.getNoteFromCache(parentNoteId)?.addChild(noteId, branchId, false);
    froca.getNoteFromCache(noteId)?.addParent(parentNoteId, branchId, false);
    return branch;
}

function commandOn(node: Node): ContextMenuCommandData {
    return { node, selectedOrActiveBranchIds: [] };
}

function mouse(type: string, init: MouseEventInit = {}) {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, ...init });
    // happy-dom does not derive the legacy `which` from `button`.
    Object.defineProperty(event, "which", { value: (init.button ?? 0) + 1 });
    return event;
}

function titleOf(node: Node) {
    const title = rowOf(node).querySelector<HTMLElement>(".fancytree-title");
    if (!title) throw new Error(`The node of ${node.data.noteId} has no title.`);
    return title;
}

function iconOf(node: Node) {
    const icon = rowOf(node).querySelector<HTMLElement>(".fancytree-custom-icon");
    if (!icon) throw new Error(`The node of ${node.data.noteId} has no icon.`);
    return icon;
}

function clickTitle(node: Node, init: MouseEventInit = {}) {
    titleOf(node).dispatchEvent(mouse("click", init));
}
