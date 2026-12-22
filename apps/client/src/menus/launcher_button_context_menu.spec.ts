import type { ToggleInParentResponse } from "@triliumnext/commons";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import FBranch from "../entities/fbranch";
import type FNote from "../entities/fnote";
import { getBuiltinLabelSelectOptions } from "../services/attributes";
import froca from "../services/froca";
import { buildNote } from "../test/easy-froca";
import type { ContextMenuEvent, ContextMenuOptions, MenuCommandItem, MenuItem } from "./context_menu";
import {
    BOOKMARK_OPEN_MODES, canRemoveFromLaunchBar, showLauncherContextMenu
} from "./launcher_button_context_menu";

const mocks = vi.hoisted(() => ({
    show: vi.fn(),
    put: vi.fn(async (_url: string): Promise<ToggleInParentResponse> => ({ success: true })),
    moveToParentNote: vi.fn(),
    showError: vi.fn(),
    setBooleanWithInheritance: vi.fn(),
    setLabelValueWithInheritance: vi.fn(),
    triggerCommand: vi.fn(),
    isMobile: vi.fn(() => false),
    getOption: vi.fn((_name: string) => "vertical"),
    saveOption: vi.fn()
}));

vi.mock("./context_menu", () => ({ default: { show: mocks.show } }));
vi.mock("../components/app_context", () => ({ default: { triggerCommand: mocks.triggerCommand } }));
vi.mock("../services/server", () => ({ default: { put: mocks.put } }));
vi.mock("../services/toast", () => ({ default: { showError: mocks.showError } }));
vi.mock("../services/branches", () => ({ default: { moveToParentNote: mocks.moveToParentNote } }));
vi.mock("../services/attributes", async (importOriginal) => ({
    ...await importOriginal<typeof import("../services/attributes")>(),
    setBooleanWithInheritance: mocks.setBooleanWithInheritance,
    setLabelValueWithInheritance: mocks.setLabelValueWithInheritance
}));
vi.mock("../services/options", () => ({ default: { get: mocks.getOption, save: mocks.saveOption } }));
vi.mock("../services/utils", async (importOriginal) => ({
    ...await importOriginal<typeof import("../services/utils")>(),
    isMobile: mocks.isMobile
}));
vi.mock("../services/i18n", () => ({ t: (key: string) => key }));

const OPEN_MODE = "launcher_button_context_menu.open_mode";
const SHOW_AS_FOLDER = "launcher_button_context_menu.show_as_folder";
const REMOVE_FROM_LAUNCH_BAR = "launcher_button_context_menu.remove_from_launch_bar";
const event = { pageX: 0, pageY: 0, preventDefault: () => {} } as ContextMenuEvent;

beforeEach(() => {
    vi.clearAllMocks();
});

/** The items of the menu of `note`'s button, in the launch bar section `parentNoteId`. */
async function open(note: FNote, parentNoteId?: string) {
    await showLauncherContextMenu(note, event, { parentNoteId });
    const { items } = mocks.show.mock.lastCall?.[0] as ContextMenuOptions<string>;
    return items;
}

function itemTitled(items: MenuItem<string>[], title: string) {
    return items.find((item): item is MenuCommandItem<string> => (
        "title" in item && item.title === title
    ));
}

describe("Remove from launch bar", () => {
    /** A note dropped onto the launch bar that is also bookmarked. */
    function bookmarkedLauncher() {
        buildNote({
            id: "_lbVisibleLaunchers",
            title: "Visible Launchers",
            children: [ { id: "dropped", title: "Dropped" } ]
        });
        const note = froca.notes["dropped"];
        froca.branches["_lbBookmarks_dropped"] = new FBranch(froca, {
            branchId: "_lbBookmarks_dropped",
            noteId: "dropped",
            parentNoteId: "_lbBookmarks",
            notePosition: 0,
            fromSearchNote: false
        });
        note.addParent("_lbBookmarks", "_lbBookmarks_dropped", false);
        return note;
    }

    async function remove(note: FNote, parentNoteId?: string) {
        const event = { pageX: 0, pageY: 0, preventDefault: () => {} } as ContextMenuEvent;
        await showLauncherContextMenu(note, event, { parentNoteId });
        const { items, selectMenuItemHandler } = mocks.show.mock.lastCall?.[0] ?? {};
        const removeTitle = "launcher_button_context_menu.remove_from_launch_bar";
        const removeItem = (items as MenuItem<string>[])
            .find((item) => "title" in item && item.title === removeTitle);
        expect(removeItem).toBeDefined();
        selectMenuItemHandler(removeItem);
    }

    it("removes a bookmark and a launcher from the user's own launch bar", async () => {
        window.glob.launchBarUserId = "alice1";
        onTestFinished(() => { delete window.glob.launchBarUserId; });
        buildNote({
            id: "lbBookmarks_alice1",
            title: "Bookmarks",
            children: [ { id: "ownBookmark", title: "Bookmark" } ]
        });
        buildNote({
            id: "lbVisibleLaunchers_alice1",
            title: "Visible Launchers",
            children: [ { id: "lbCalendar_alice1", title: "Calendar", type: "launcher" } ]
        });

        await remove(froca.notes["ownBookmark"]);
        await vi.waitFor(() => expect(mocks.put).toHaveBeenCalledExactlyOnceWith(
            "notes/ownBookmark/toggle-in-parent/lbBookmarks_alice1/false"
        ));

        await remove(froca.notes["lbCalendar_alice1"]);
        await vi.waitFor(() => expect(mocks.moveToParentNote).toHaveBeenCalledExactlyOnceWith(
            [ "lbVisibleLaunchers_alice1_lbCalendar_alice1" ],
            "lbRoot_alice1_lbAvailableLaunchers_alice1"
        ));
    });

    it("removes the placement of the button that was clicked", async () => {
        const note = bookmarkedLauncher();

        // A dropped note is a clone, so the clone goes instead of moving to the available launchers.
        await remove(note, "_lbVisibleLaunchers");
        await vi.waitFor(() => expect(mocks.put).toHaveBeenCalledExactlyOnceWith(
            "notes/dropped/toggle-in-parent/_lbVisibleLaunchers/false"
        ));

        // A bookmark button names no section, so the bookmark goes.
        await remove(note);
        await vi.waitFor(() => expect(mocks.put).toHaveBeenLastCalledWith(
            "notes/dropped/toggle-in-parent/_lbBookmarks/false"
        ));
        expect(mocks.put).toHaveBeenCalledTimes(2);
        expect(mocks.moveToParentNote).not.toHaveBeenCalled();
    });

    it("moves a launcher or a note placed only there to the available launchers", async () => {
        buildNote({
            id: "_lbVisibleLaunchers",
            title: "Visible Launchers",
            children: [
                { id: "launcher", title: "Launcher", type: "launcher" },
                { id: "onlyHere", title: "Only here" }
            ]
        });

        await remove(froca.notes["launcher"], "_lbVisibleLaunchers");
        await vi.waitFor(() => expect(mocks.moveToParentNote).toHaveBeenCalledExactlyOnceWith(
            [ "_lbVisibleLaunchers_launcher" ], "_lbRoot__lbAvailableLaunchers"
        ));
        expect(mocks.put).not.toHaveBeenCalled();

        // The server refuses to remove the last placement of a note.
        mocks.put.mockResolvedValueOnce({ success: false, message: "would delete the note" });
        await remove(froca.notes["onlyHere"], "_lbVisibleLaunchers");
        await vi.waitFor(() => expect(mocks.moveToParentNote).toHaveBeenLastCalledWith(
            [ "_lbVisibleLaunchers_onlyHere" ], "_lbRoot__lbAvailableLaunchers"
        ));
        expect(mocks.put).toHaveBeenCalledExactlyOnceWith(
            "notes/onlyHere/toggle-in-parent/_lbVisibleLaunchers/false"
        );
        expect(mocks.showError).not.toHaveBeenCalled();
    });

    it("moves a mobile launcher to the mobile available launchers", async () => {
        buildNote({
            id: "_lbMobileVisibleLaunchers",
            title: "Mobile visible launchers",
            children: [ { id: "mobileLauncher", title: "Mobile launcher", type: "launcher" } ]
        });

        // Without a section, the launcher's visible placement is the one removed.
        await remove(froca.notes["mobileLauncher"]);
        await vi.waitFor(() => expect(mocks.moveToParentNote).toHaveBeenCalledExactlyOnceWith(
            [ "_lbMobileVisibleLaunchers_mobileLauncher" ], "_lbMobileRoot__lbMobileAvailableLaunchers"
        ));
    });

    it("reports a bookmark the server refuses to remove", async () => {
        buildNote({
            id: "_lbBookmarks",
            title: "Bookmarks",
            children: [ { id: "bookmark", title: "Bookmark" } ]
        });

        mocks.put.mockResolvedValueOnce({ success: false, message: "cannot unbookmark" });
        await remove(froca.notes["bookmark"]);
        await vi.waitFor(() => expect(mocks.showError).toHaveBeenCalledExactlyOnceWith("cannot unbookmark"));

        // A refusal with an empty message shows nothing.
        mocks.put.mockResolvedValueOnce({ success: false, message: "" });
        await remove(froca.notes["bookmark"]);
        await vi.waitFor(() => expect(mocks.put).toHaveBeenCalledTimes(2));
        expect(mocks.showError).toHaveBeenCalledOnce();
        expect(mocks.moveToParentNote).not.toHaveBeenCalled();
    });

    it("does nothing once the placement is gone before the pick", async () => {
        buildNote({
            id: "_lbVisibleLaunchers",
            title: "Visible Launchers",
            children: [ { id: "gone", title: "Gone", type: "launcher" } ]
        });
        const note = froca.notes["gone"];

        await showLauncherContextMenu(note, event, { parentNoteId: "_lbVisibleLaunchers" });
        const { items, selectMenuItemHandler } = mocks.show.mock.lastCall?.[0] as ContextMenuOptions<string>;
        const removeItem = itemTitled(items, REMOVE_FROM_LAUNCH_BAR);
        expect(removeItem).toBeDefined();
        delete note.parentToBranch["_lbVisibleLaunchers"];
        expect(canRemoveFromLaunchBar(note, "_lbVisibleLaunchers")).toBe(false);

        selectMenuItemHandler({ title: "", command: removeItem?.command }, new MouseEvent("click"));
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(mocks.put).not.toHaveBeenCalled();
        expect(mocks.moveToParentNote).not.toHaveBeenCalled();
    });

    it("is offered only for a note placed on the launch bar", async () => {
        const note = buildNote({ title: "Elsewhere" });
        expect(canRemoveFromLaunchBar(null)).toBe(false);
        expect(canRemoveFromLaunchBar(undefined, "_lbVisibleLaunchers")).toBe(false);
        expect(canRemoveFromLaunchBar(note)).toBe(false);

        const items = await open(note);
        expect(itemTitled(items, REMOVE_FROM_LAUNCH_BAR)).toBeUndefined();
    });
});

describe("Launch bar management", () => {
    function titles(items: MenuItem<string>[]) {
        return items.map((item) => ("title" in item ? item.title : item.kind));
    }

    it("opens the launch bar configuration and switches the orientation on desktop", async () => {
        await showLauncherContextMenu(null, { preventDefault: () => {} } as ContextMenuEvent);
        const options = mocks.show.mock.lastCall?.[0] as ContextMenuOptions<string>;
        expect(options).toMatchObject({ x: 0, y: 0 });
        // Without widget items, no separator follows the shared segment.
        expect(titles(options.items)).toEqual([
            "launcher_button_context_menu.configure_launch_bar",
            "launcher_button_context_menu.launch_bar_orientation"
        ]);
        const [ configure, orientation ] = options.items;
        if ("kind" in configure || "kind" in orientation) throw new Error("expected two command items");
        expect(configure.uiIcon).toBe("bx bx-sidebar");

        configure.handler?.(configure, new MouseEvent("click"));
        expect(mocks.triggerCommand).toHaveBeenCalledExactlyOnceWith("showLaunchBarSubtree");

        const rows = (orientation.items ?? []).filter((row): row is MenuCommandItem<string> => "title" in row);
        expect(rows.map(({ title, checked }) => [ title, checked ])).toEqual([
            [ "theme.layout-vertical-title", true ],
            [ "theme.layout-horizontal-title", false ]
        ]);
        const [ vertical, horizontal ] = rows;
        await vertical.handler?.(vertical, new MouseEvent("click"));
        expect(mocks.saveOption).not.toHaveBeenCalled();
        await horizontal.handler?.(horizontal, new MouseEvent("click"));
        await vi.waitFor(() => expect(mocks.saveOption).toHaveBeenCalledExactlyOnceWith(
            "layoutOrientation", "horizontal"
        ));
    });

    it("offers only the configuration on mobile", async () => {
        mocks.isMobile.mockReturnValue(true);
        try {
            await showLauncherContextMenu(null, event);
            const { items } = mocks.show.mock.lastCall?.[0] as ContextMenuOptions<string>;
            expect(items).toMatchObject([
                { title: "launcher_button_context_menu.configure_launch_bar", uiIcon: "bx bx-mobile" }
            ]);
        } finally {
            mocks.isMobile.mockReturnValue(false);
        }
    });

    it("forwards a pick of an extra item to onCommand", async () => {
        const onCommand = vi.fn();
        const extraItems = [ { title: "Open in new tab", command: "openInNewTab" } ];
        await showLauncherContextMenu(null, event, { extraItems, onCommand });
        const { items, selectMenuItemHandler } = mocks.show.mock.lastCall?.[0] as ContextMenuOptions<string>;
        expect(titles(items).slice(-2)).toEqual([ "separator", "Open in new tab" ]);

        selectMenuItemHandler({ title: "", command: "openInNewTab" }, new MouseEvent("click"));
        expect(onCommand).toHaveBeenCalledExactlyOnceWith("openInNewTab");

        // Without a router, a pick of an extra item is ignored.
        await showLauncherContextMenu(null, event, { extraItems });
        const { selectMenuItemHandler: unrouted } = mocks.show.mock.lastCall?.[0] as ContextMenuOptions<string>;
        expect(() => unrouted({ title: "", command: "openInNewTab" }, new MouseEvent("click"))).not.toThrow();
    });
});

describe("Show as a folder", () => {
    function pick(items: MenuItem<string>[]) {
        const item = itemTitled(items, SHOW_AS_FOLDER);
        expect(item).toBeDefined();
        item?.handler?.(item, new MouseEvent("click"));
    }

    it("toggles #bookmarkFolder on a bookmark or a dropped note, in a group above the removal", async () => {
        buildNote({
            id: "_lbBookmarks",
            title: "Bookmarks",
            children: [ { id: "folder", title: "Folder", "#bookmarkFolder": "" } ]
        });
        buildNote({
            id: "_lbVisibleLaunchers",
            title: "Visible Launchers",
            children: [ { id: "dropped", title: "Dropped" } ]
        });

        const bookmarkItems = await open(froca.notes["folder"]);
        expect(bookmarkItems.slice(-5)).toMatchObject([
            { kind: "separator" },
            { title: OPEN_MODE },
            { title: SHOW_AS_FOLDER, checked: true },
            { kind: "separator" },
            { title: REMOVE_FROM_LAUNCH_BAR }
        ]);
        pick(bookmarkItems);
        expect(mocks.setBooleanWithInheritance).toHaveBeenLastCalledWith(
            froca.notes["folder"], "bookmarkFolder", false
        );

        const droppedItems = await open(froca.notes["dropped"], "_lbVisibleLaunchers");
        expect(droppedItems.slice(-3)).toMatchObject([
            { title: SHOW_AS_FOLDER, checked: false },
            { kind: "separator" },
            { title: REMOVE_FROM_LAUNCH_BAR }
        ]);
        pick(droppedItems);
        expect(mocks.setBooleanWithInheritance).toHaveBeenLastCalledWith(
            froca.notes["dropped"], "bookmarkFolder", true
        );
    });

    it("is not offered for a launcher", async () => {
        buildNote({
            id: "_lbVisibleLaunchers",
            title: "Visible Launchers",
            children: [ { id: "launcher", title: "Launcher", type: "launcher" } ]
        });

        const items = await open(froca.notes["launcher"], "_lbVisibleLaunchers");
        expect(itemTitled(items, SHOW_AS_FOLDER)).toBeUndefined();
        expect(items.at(-1)).toMatchObject({ title: REMOVE_FROM_LAUNCH_BAR });
    });
});

describe("Open mode", () => {
    /** The rows of the _Open mode_ submenu of `note`'s button, as their titles and checks. */
    async function openModes(note: FNote, parentNoteId?: string) {
        const rows = itemTitled(await open(note, parentNoteId), OPEN_MODE)?.items ?? [];
        return rows.filter((row): row is MenuCommandItem<string> => "title" in row);
    }

    it("lists the modes above Folder, checking the one the note opens in", async () => {
        buildNote({
            id: "_lbBookmarks",
            title: "Bookmarks",
            children: [
                { id: "split", title: "Split", "#bookmarkOpenMode": "newSplit" },
                { id: "typo", title: "Typo", "#bookmarkOpenMode": "newtab" }
            ]
        });
        buildNote({
            id: "_lbVisibleLaunchers",
            title: "Visible Launchers",
            children: [ { id: "dropped", title: "Dropped" } ]
        });

        const items = await open(froca.notes["split"]);
        expect(items.slice(-5)).toMatchObject([
            { kind: "separator" },
            { title: OPEN_MODE },
            { title: SHOW_AS_FOLDER },
            { kind: "separator" },
            { title: REMOVE_FROM_LAUNCH_BAR }
        ]);

        const modes = await openModes(froca.notes["split"]);
        expect(modes.map(({ title, checked }) => [ title, checked ])).toEqual([
            [ "launcher_button_context_menu.open_mode_current_tab", false ],
            [ "launcher_button_context_menu.open_mode_new_tab", false ],
            [ "launcher_button_context_menu.open_mode_new_split", true ],
            [ "launcher_button_context_menu.open_mode_new_window", false ],
            [ "launcher_button_context_menu.open_mode_quick_edit", false ]
        ]);
        // A row with an icon of its own shows its check at the trailing edge.
        expect(modes.filter((mode) => mode.uiIcon)).toHaveLength(5);
        expect(BOOKMARK_OPEN_MODES.map((mode) => mode.value))
            .toEqual(getBuiltinLabelSelectOptions("bookmarkOpenMode"));

        modes[1].handler?.(modes[1], new MouseEvent("click"));
        expect(mocks.setLabelValueWithInheritance).toHaveBeenCalledExactlyOnceWith(
            froca.notes["split"], "bookmarkOpenMode", "newTab", "currentTab", false
        );

        // A note without the label, or with a value nothing knows, opens in the current tab.
        const typoModes = await openModes(froca.notes["typo"]);
        const droppedModes = await openModes(froca.notes["dropped"], "_lbVisibleLaunchers");
        for (const rows of [ typoModes, droppedModes ]) {
            expect(rows.map((row) => row.checked)).toEqual([ true, false, false, false, false ]);
        }
    });

    it("sets a folder's mode inheritable, checking the mode its notes follow", async () => {
        buildNote({
            id: "_lbBookmarks",
            title: "Bookmarks",
            children: [
                { id: "shared", title: "Shared", "#bookmarkFolder": "",
                    "#bookmarkOpenMode(inheritable)": "newWindow" },
                // Its own row opens in a new tab, its notes in the current one.
                { id: "own", title: "Own", "#bookmarkFolder": "", "#bookmarkOpenMode": "newTab" }
            ]
        });

        const shared = await openModes(froca.notes["shared"]);
        expect(shared.map((row) => row.checked)).toEqual([ false, false, false, true, false ]);
        const own = await openModes(froca.notes["own"]);
        expect(own.map((row) => row.checked)).toEqual([ true, false, false, false, false ]);

        own[2].handler?.(own[2], new MouseEvent("click"));
        expect(mocks.setLabelValueWithInheritance).toHaveBeenCalledExactlyOnceWith(
            froca.notes["own"], "bookmarkOpenMode", "newSplit", "currentTab", true
        );
    });

    it("is not offered for a launcher", async () => {
        buildNote({
            id: "_lbVisibleLaunchers",
            title: "Visible Launchers",
            children: [ { id: "launcher", title: "Launcher", type: "launcher" } ]
        });

        const launcherItems = await open(froca.notes["launcher"], "_lbVisibleLaunchers");
        expect(itemTitled(launcherItems, OPEN_MODE)).toBeUndefined();
    });
});
