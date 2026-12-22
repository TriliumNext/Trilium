import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { buildNote } from "../test/easy-froca";
import type NoteTreeWidget from "../widgets/note_tree";
import type { ContextMenuOptions, MenuItem } from "./context_menu";
import LauncherContextMenu from "./launcher_context_menu";

const mocks = vi.hoisted(() => ({
    show: vi.fn(),
    confirm: vi.fn(async (_message: string) => true),
    post: vi.fn(),
    getNotePath: vi.fn(() => "root/_lbRoot/launcher")
}));

vi.mock("./context_menu", () => ({ default: { show: mocks.show } }));
vi.mock("../services/dialog", () => ({ default: { confirm: mocks.confirm } }));
vi.mock("../services/server", () => ({ default: { post: mocks.post } }));
vi.mock("../services/tree", () => ({ default: { getNotePath: mocks.getNotePath } }));
vi.mock("../services/i18n", () => ({ t: (key: string) => key }));

type Item = MenuItem<string>;

beforeEach(() => {
    vi.clearAllMocks();
});

/** A fancytree node of `noteId` under `parentNoteId`, with a tree widget that records commands. */
function setUp(noteId: string | undefined, parentNoteId: string) {
    const node = {
        title: "Launcher",
        data: { noteId },
        getParent: () => ({ data: { noteId: parentNoteId } })
    } as unknown as Fancytree.FancytreeNode;
    const treeWidget = {
        triggerCommand: vi.fn(),
        getSelectedOrActiveBranchIds: vi.fn(() => [ "branch" ]),
        getSelectedOrActiveNoteIds: vi.fn(() => [ "note" ])
    };
    const menu = new LauncherContextMenu(treeWidget as unknown as NoteTreeWidget, node);
    return { menu, node, treeWidget };
}

/** The menu rows as `[command, enabled]`, separators as `"-"`. */
function describeItems(items: Item[]) {
    return items.map((item) => ("kind" in item ? "-" : [ item.command, item.enabled ]));
}

describe("LauncherContextMenu.getMenuItems", () => {
    it("offers to add launchers on the visible and available roots", async () => {
        buildNote({
            id: "_lbRoot",
            title: "Launch bar",
            children: [ { id: "_lbVisibleLaunchers", title: "Visible" } ]
        });
        buildNote({
            id: "_lbMobileRoot",
            title: "Mobile launch bar",
            children: [ { id: "_lbMobileAvailableLaunchers", title: "Available" } ]
        });

        for (const [ noteId, parentNoteId ] of [
            [ "_lbVisibleLaunchers", "_lbRoot" ],
            [ "_lbMobileAvailableLaunchers", "_lbMobileRoot" ]
        ]) {
            const { menu } = setUp(noteId, parentNoteId);
            // A fixed launch bar note can be reset but neither duplicated nor deleted.
            expect(describeItems(await menu.getMenuItems() as Item[])).toEqual([
                [ "addNoteLauncher", undefined ],
                [ "addScriptLauncher", undefined ],
                [ "addWidgetLauncher", undefined ],
                [ "addSpacerLauncher", undefined ],
                "-",
                [ "duplicateSubtree", false ],
                [ "deleteNotes", false ],
                "-",
                [ "resetLauncher", true ]
            ]);
        }
    });

    it("moves a launcher between the visible and available launchers", async () => {
        buildNote({
            id: "_lbAvailableLaunchers",
            title: "Available",
            children: [ { id: "userLauncher", title: "User launcher", type: "launcher" } ]
        });
        buildNote({
            id: "_lbMobileVisibleLaunchers",
            title: "Mobile visible",
            children: [ { id: "_lbMobileBackInHistory", title: "Back", type: "launcher" } ]
        });

        // A launcher the user made can be deleted, so it has nothing to reset to.
        const available = setUp("userLauncher", "_lbAvailableLaunchers").menu;
        expect(describeItems(await available.getMenuItems() as Item[])).toEqual([
            [ "moveLauncherToVisible", true ],
            "-",
            [ "duplicateSubtree", true ],
            [ "deleteNotes", true ],
            "-",
            [ "resetLauncher", false ]
        ]);

        const visible = setUp("_lbMobileBackInHistory", "_lbMobileVisibleLaunchers").menu;
        expect(describeItems(await visible.getMenuItems() as Item[])).toEqual([
            [ "moveLauncherToAvailable", true ],
            "-",
            [ "duplicateSubtree", true ],
            [ "deleteNotes", false ],
            "-",
            [ "resetLauncher", true ]
        ]);
    });

    it("treats the user's own launch bar like the system one, which an admin can delete once it is replaced", async () => {
        const { currentUser } = window.glob;
        onTestFinished(() => {
            delete window.glob.launchBarUserId;
            window.glob.currentUser = currentUser;
        });
        buildNote({
            id: "lbRoot_alice1",
            title: "Launch bar",
            children: [ {
                id: "lbVisibleLaunchers_alice1",
                title: "Visible",
                children: [ { id: "lbCalendar_alice1", title: "Calendar", type: "launcher" } ]
            } ]
        });
        buildNote({ id: "_hidden", title: "Hidden", children: [ { id: "_lbRoot", title: "Launch bar" } ] });
        const describeMenu = async (noteId: string, parentNoteId: string) =>
            describeItems(await setUp(noteId, parentNoteId).menu.getMenuItems() as Item[]);

        expect(await describeMenu("lbCalendar_alice1", "lbVisibleLaunchers_alice1")).toEqual([
            [ "moveLauncherToAvailable", true ],
            "-",
            [ "duplicateSubtree", true ],
            [ "deleteNotes", false ],
            "-",
            [ "resetLauncher", true ]
        ]);
        expect((await describeMenu("lbVisibleLaunchers_alice1", "lbRoot_alice1"))[0]).toEqual([ "addNoteLauncher", undefined ]);

        for (const [ launchBarUserId, isAdmin, canBeDeleted ] of [
            [ undefined, true, false ], [ "alice1", false, false ], [ "alice1", true, true ]
        ] as const) {
            window.glob.launchBarUserId = launchBarUserId;
            window.glob.currentUser = { userId: "alice1", username: "alice", isAdmin, avatarHue: 0 } as typeof currentUser;
            expect(await describeMenu("_lbRoot", "_hidden")).toContainEqual([ "deleteNotes", canBeDeleted ]);
        }
    });

    it("offers only deletion outside the launcher sections", async () => {
        buildNote({
            id: "_hidden",
            title: "Hidden",
            children: [ { id: "_options", title: "Options" } ]
        });

        // A fixed note outside the launch bar has nothing to reset to.
        const fixed = setUp("_options", "_hidden").menu;
        expect(describeItems(await fixed.getMenuItems() as Item[])).toEqual([
            [ "duplicateSubtree", false ],
            [ "deleteNotes", false ],
            "-",
            [ "resetLauncher", false ]
        ]);

        const noNote = setUp(undefined, "_hidden").menu;
        expect(describeItems(await noNote.getMenuItems() as Item[])).toEqual([
            [ "duplicateSubtree", false ],
            [ "deleteNotes", true ],
            "-",
            [ "resetLauncher", false ]
        ]);
    });
});

describe("LauncherContextMenu.show", () => {
    it("shows the items at the pointer, routing a pick to the tree widget", async () => {
        buildNote({
            id: "_lbAvailableLaunchers",
            title: "Available",
            children: [ { id: "picked", title: "Picked", type: "launcher" } ]
        });
        const { menu, node, treeWidget } = setUp("picked", "_lbAvailableLaunchers");

        await menu.show({ pageX: 12, pageY: 34 } as PointerEvent);
        const options = mocks.show.mock.lastCall?.[0] as ContextMenuOptions<string>;
        expect(options).toMatchObject({ x: 12, y: 34 });
        expect(describeItems(options.items)).toEqual(describeItems(await menu.getMenuItems() as Item[]));

        options.selectMenuItemHandler({ title: "", command: "duplicateSubtree" }, new MouseEvent("click"));
        await vi.waitFor(() => expect(treeWidget.triggerCommand).toHaveBeenCalledExactlyOnceWith(
            "duplicateSubtree", {
                node,
                notePath: "root/_lbRoot/launcher",
                selectedOrActiveBranchIds: [ "branch" ],
                selectedOrActiveNoteIds: [ "note" ]
            }
        ));
        expect(mocks.getNotePath).toHaveBeenCalledWith(node);
        expect(treeWidget.getSelectedOrActiveBranchIds).toHaveBeenCalledWith(node);
        expect(treeWidget.getSelectedOrActiveNoteIds).toHaveBeenCalledWith(node);

        // A touch event without coordinates opens the menu at the origin.
        await menu.show({} as JQuery.TouchStartEvent);
        expect(mocks.show.mock.lastCall?.[0]).toMatchObject({ x: 0, y: 0 });
    });
});

describe("LauncherContextMenu.selectMenuItemHandler", () => {
    it("resets a launcher only once confirmed, and ignores an item without a command", async () => {
        const { menu, treeWidget } = setUp("_lbBackInHistory", "_lbVisibleLaunchers");
        type Picked = Parameters<LauncherContextMenu["selectMenuItemHandler"]>[0];
        const reset: Picked = { title: "", command: "resetLauncher" };

        await menu.selectMenuItemHandler(reset);
        expect(mocks.confirm).toHaveBeenCalledOnce();
        expect(mocks.post).toHaveBeenCalledExactlyOnceWith("special-notes/launchers/_lbBackInHistory/reset");

        mocks.confirm.mockResolvedValueOnce(false);
        await menu.selectMenuItemHandler(reset);
        expect(mocks.confirm).toHaveBeenCalledTimes(2);
        expect(mocks.post).toHaveBeenCalledOnce();

        await menu.selectMenuItemHandler({ title: "" });
        expect(mocks.confirm).toHaveBeenCalledTimes(2);
        expect(treeWidget.triggerCommand).not.toHaveBeenCalled();
    });
});
