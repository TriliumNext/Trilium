import { beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";

import type Component from "../../components/component";
import type FNote from "../../entities/fnote";
import contextMenu, { type MenuCommandItem, type MenuItem } from "../../menus/context_menu";
import NoteColorPicker from "../../menus/custom-items/NoteColorPicker";
import link_context_menu from "../../menus/link_context_menu";
import attributes from "../../services/attributes";
import branches from "../../services/branches";
import { copyNoteLinkWithToast, copyTextWithToast } from "../../services/clipboard_ext";
import froca from "../../services/froca";
import options from "../../services/options";
import { buildNote } from "../../test/easy-froca";
import { showEmptyAreaContextMenu, showNoteContextMenu } from "./breadcrumb_context_menu";

const appContextMock = vi.hoisted(() => ({
    tabManager: { getActiveContext: vi.fn((): unknown => undefined) }
}));

vi.mock("../../components/app_context", () => ({ default: appContextMock }));
vi.mock("../../menus/custom-items/NoteColorPicker", () => ({ default: vi.fn(() => null) }));
vi.mock("../../services/clipboard_ext", () => ({ copyTextWithToast: vi.fn(), copyNoteLinkWithToast: vi.fn() }));
vi.mock("../../services/i18n", () => ({
    t: (key: string) => key,
    translationsInitializedPromise: Promise.resolve()
}));

const triggerCommand = vi.fn();
const triggerEvent = vi.fn();
const parentComponent = { triggerCommand, triggerEvent } as unknown as Component;
const event = new MouseEvent("contextmenu");
let show: MockInstance<typeof contextMenu.show>;

beforeEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
    show = vi.spyOn(contextMenu, "show").mockResolvedValue(undefined);
    appContextMock.tabManager.getActiveContext.mockReturnValue({ hoistedNoteId: "root" });
});

const shownItems = () => (show.mock.lastCall?.[0].items ?? []) as MenuItem<unknown>[];

function item(title: string) {
    const found = shownItems().find((candidate): candidate is MenuCommandItem<unknown> =>
        "title" in candidate && candidate.title === title);
    if (!found) throw new Error(`no menu item ${title}`);
    return found;
}

function press(title: string) {
    const pressed = item(title);
    return pressed.handler?.(pressed, {} as never);
}

describe("showNoteContextMenu", () => {
    let handleLink: MockInstance<typeof link_context_menu.handleLinkContextMenuItem>;

    beforeEach(() => {
        vi.spyOn(link_context_menu, "getItems").mockReturnValue([]);
        handleLink = vi.spyOn(link_context_menu, "handleLinkContextMenuItem").mockReturnValue(false);
    });

    /** Opens the menu of a child note and returns the note and its branch. */
    async function open(child: Partial<Parameters<typeof buildNote>[0]> = {}, parentType: FNote["type"] = "text") {
        const parent = buildNote({
            id: "parent", title: "Parent", type: parentType, children: [ { id: "child", title: "Child", ...child } ]
        });
        const [ branch ] = parent.getChildBranches();
        await showNoteContextMenu(event, `root/parent/${branch.noteId}`, parentComponent);
        return { note: froca.notes[branch.noteId], branchId: branch.branchId };
    }

    const LIMITED = [ "hoist-note", "move-to", "clone-to", "duplicate", "delete",
        "recent-changes-in-subtree", "search-in-subtree" ];
    const disabled = () => LIMITED.filter((name) => !item(`tree-context-menu.${name}`).enabled);
    const hasColorPicker = () => shownItems().some((candidate) => "kind" in candidate && candidate.kind === "custom");

    it("shows no menu for a path without a parent, or whose branch is missing", async () => {
        vi.stubGlobal("logError", vi.fn());
        await showNoteContextMenu(event, "root", parentComponent);
        buildNote({ id: "stranger", title: "Stranger" });
        buildNote({ id: "elsewhere", title: "Elsewhere" });
        await showNoteContextMenu(event, "root/elsewhere/stranger", parentComponent);
        expect(show).not.toHaveBeenCalled();
        vi.unstubAllGlobals();
    });

    it("disables what does not apply to the note", async () => {
        await open();
        expect(disabled()).toEqual([]);
        expect(hasColorPicker()).toBe(true);

        appContextMock.tabManager.getActiveContext.mockReturnValue({ hoistedNoteId: "child" });
        await open();
        expect(disabled()).toEqual([ "move-to", "clone-to", "duplicate", "delete" ]);
        appContextMock.tabManager.getActiveContext.mockReturnValue({ hoistedNoteId: "root" });

        await open({ type: "search" });
        expect(disabled()).toEqual([ "hoist-note", "search-in-subtree" ]);

        await open({}, "search");
        expect(disabled()).toEqual([ "move-to", "duplicate", "delete" ]);

        for (const id of [ "_optionsAppearance", "_helpIntro" ]) {
            await open({ id });
            expect(disabled()).toEqual([ "duplicate", "delete", "recent-changes-in-subtree" ]);
            expect(hasColorPicker()).toBe(false);
        }
    });

    it("archives a note, and unarchives an archived one", async () => {
        const addLabel = vi.spyOn(attributes, "addLabel").mockResolvedValue(undefined as never);
        const removeLabel = vi.spyOn(attributes, "removeOwnedLabelByName").mockReturnValue(true as never);
        await open();
        press("tree-context-menu.archive");
        expect(addLabel).toHaveBeenCalledExactlyOnceWith("child", "archived");
        expect(removeLabel).not.toHaveBeenCalled();

        const { note } = await open({ id: "archivedChild", "#archived": "" });
        press("tree-context-menu.unarchive");
        expect(removeLabel).toHaveBeenCalledExactlyOnceWith(note, "archived");
        expect(addLabel).toHaveBeenCalledOnce();
    });

    it("deletes and colors the note, and lists the changes under it", async () => {
        const deleteNotes = vi.spyOn(branches, "deleteNotes").mockResolvedValue(true);
        const { note, branchId } = await open();
        press("tree-context-menu.delete");
        expect(deleteNotes).toHaveBeenCalledExactlyOnceWith([ branchId ]);
        press("tree-context-menu.recent-changes-in-subtree");
        expect(triggerCommand).toHaveBeenCalledExactlyOnceWith("showRecentChanges", { ancestorNoteId: "child" });

        for (const menuItem of shownItems()) {
            if ("kind" in menuItem && menuItem.kind === "custom") menuItem.componentFn();
        }
        expect(NoteColorPicker).toHaveBeenCalledExactlyOnceWith({ note });
    });

    it("sends the commands that are not of a link to the parent component", async () => {
        const { branchId } = await open();
        const select = (command?: string) =>
            show.mock.lastCall?.[0].selectMenuItemHandler({ title: "", command } as never, {} as never);

        select();
        handleLink.mockReturnValue(true);
        select("openNoteInNewTab");
        expect(handleLink).toHaveBeenLastCalledWith("openNoteInNewTab", event, "root/parent/child");
        expect(triggerCommand).not.toHaveBeenCalled();

        handleLink.mockReturnValue(false);
        select("moveNotesTo");
        expect(triggerCommand).toHaveBeenCalledExactlyOnceWith("moveNotesTo", {
            noteId: "child",
            notePath: "root/parent/child",
            selectedOrActiveBranchIds: [ branchId ],
            selectedOrActiveNoteIds: [ "child" ]
        });
    });
});

describe("showEmptyAreaContextMenu", () => {
    it("switches the hiding of archived notes and reloads the tree after saving", async () => {
        const save = vi.spyOn(options, "save").mockResolvedValue(undefined);
        const get = vi.spyOn(options, "get");
        for (const [ current, next ] of [ [ "true", "false" ], [ "false", "true" ] ]) {
            get.mockReturnValue(current);
            showEmptyAreaContextMenu(event, parentComponent, "root/n1");
            expect(item("breadcrumb.empty_hide_archived_notes").checked).toBe(current === "true");
            await press("breadcrumb.empty_hide_archived_notes");
            expect(save).toHaveBeenLastCalledWith("hideArchivedNotes_main", next);
            expect(triggerEvent).toHaveBeenLastCalledWith("frocaReloaded", {});
        }
        expect(save.mock.invocationCallOrder[0]).toBeLessThan(triggerEvent.mock.invocationCallOrder[0]);
    });

    it("copies the link and the path of the note", () => {
        vi.spyOn(options, "get").mockReturnValue("false");
        showEmptyAreaContextMenu(event, parentComponent, "root/n1");
        expect(item("tree-context-menu.copy-link-to-note").enabled).toBe(true);
        press("tree-context-menu.copy-link-to-note");
        expect(copyNoteLinkWithToast).toHaveBeenCalledExactlyOnceWith("root/n1");
        press("tree-context-menu.copy-note-path-to-clipboard");
        expect(copyTextWithToast).toHaveBeenCalledExactlyOnceWith("#root/n1");

        showEmptyAreaContextMenu(event, parentComponent, null);
        expect(item("tree-context-menu.copy-link-to-note").enabled).toBe(false);
        press("tree-context-menu.copy-link-to-note");
        expect(copyNoteLinkWithToast).toHaveBeenCalledOnce();
    });
});
