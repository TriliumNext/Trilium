import { afterEach, describe, expect, it, vi } from "vitest";

import type Component from "../components/component";
import type NoteContext from "../components/note_context";
import type FBranch from "../entities/fbranch";
import type FNote from "../entities/fnote";
import attributes from "../services/attributes";
import { executeBulkActions } from "../services/bulk_action";
import clipboard from "../services/clipboard";
import { copyNoteLinkWithToast, copyTextWithToast } from "../services/clipboard_ext";
import dialogService from "../services/dialog";
import froca from "../services/froca";
import noteCreateService from "../services/note_create";
import noteTypesService from "../services/note_types";
import server from "../services/server";
import toastService from "../services/toast";
import treeService from "../services/tree";
import utils from "../services/utils";
import { buildNote } from "../test/easy-froca";
import { showImageCompressionDialog } from "../widgets/dialogs/image_compression/image_compression_dialog";
import type NoteTreeWidget from "../widgets/note_tree";
import contextMenu, { type MenuCommandItem, type MenuItem } from "./context_menu";
import NoteColorPicker from "./custom-items/NoteColorPicker";
import TreeContextMenu, {
    buildTreeContextMenuItems, getDuplicateItems, handleTreeContextMenuSelect, type TreeCommandNames, type TreeContextMenuContext
} from "./tree_context_menu";

const appContextMock = vi.hoisted(() => ({
    tabManager: {
        getActiveContext: vi.fn((): unknown => undefined),
        openTabWithNoteWithHoisting: vi.fn()
    },
    triggerCommand: vi.fn()
}));

vi.mock("../services/clipboard", () => ({ default: { getContents: vi.fn(() => null) } }));
vi.mock("../components/app_context", () => ({ default: appContextMock }));
vi.mock("../services/bulk_action", () => ({ executeBulkActions: vi.fn() }));
vi.mock("../services/clipboard_ext", () => ({ copyTextWithToast: vi.fn(), copyNoteLinkWithToast: vi.fn() }));
vi.mock("../widgets/dialogs/image_compression/image_compression_dialog", () => ({ showImageCompressionDialog: vi.fn() }));
vi.mock("./custom-items/NoteColorPicker", () => ({ default: vi.fn(() => null) }));
vi.mock("../services/i18n", () => ({
    t: (key: string, options?: { count?: number }) =>
        (options?.count === undefined ? key : `${key} ${options.count}`),
    translationsInitializedPromise: Promise.resolve()
}));

describe("buildTreeContextMenuItems", () => {
    /** The menu for a child note, with the note type data the insert submenus read stubbed. */
    function setUp(target?: "mobile") {
        vi.spyOn(noteTypesService, "loadNoteTypeData")
            .mockResolvedValue({ builtInTemplateNotes: [], userTemplateNotes: [], newTemplates: new Set() });
        const parent = buildNote({ title: "Parent", children: [ { title: "Child" } ] });
        const child = froca.notes[parent.children[0] ?? ""];
        const [ branch ] = child?.getParentBranches() ?? [];
        if (!child || !branch) throw new Error("expected the child and its branch");

        const build = () => buildTreeContextMenuItems({
            note: child, branch, notePath: `${parent.noteId}/${child.noteId}`, component: {} as Component, target
        });
        return { child, build };
    }

    async function actionRow(build: () => Promise<MenuItem<TreeCommandNames>[]>) {
        const items = await build();
        type ActionRow = Extract<MenuItem<TreeCommandNames>, { kind: "actions" }>;
        const row = items.find((item): item is ActionRow => "kind" in item && item.kind === "actions");
        return row?.items ?? [];
    }

    it("offers the paste actions only while something is cut or copied", async () => {
        const { build } = setUp();
        const actions = async () => (await actionRow(build)).map((item) => item.command);

        vi.mocked(clipboard.getContents).mockReturnValue(null);
        expect(await actions()).toStrictEqual([ "cutNotesToClipboard", "copyNotesToClipboard", "deleteNotes" ]);

        vi.mocked(clipboard.getContents).mockReturnValue({ noteIds: [ "a" ], mode: "cut" });
        expect(await actions()).toStrictEqual([
            "cutNotesToClipboard", "copyNotesToClipboard", "pasteNotesFromClipboard", "pasteNotesAfterFromClipboard",
            "deleteNotes"
        ]);
    });

    it("tells that the paste actions paste clones after Copy, and nothing after Cut", async () => {
        const { build } = setUp();
        const pasteTooltips = async () => (await actionRow(build))
            .filter((item) => item.command?.startsWith("paste"))
            .map((item) => item.tooltip);

        vi.mocked(clipboard.getContents).mockReturnValue({ noteIds: [ "a" ], mode: "cut" });
        expect(await pasteTooltips()).toStrictEqual([ undefined, undefined ]);

        vi.mocked(clipboard.getContents).mockReturnValue({ noteIds: [ "a", "b" ], mode: "copy" });
        expect(await pasteTooltips()).toStrictEqual([
            "tree-context-menu.paste-into-tooltip 2", "tree-context-menu.paste-after-tooltip 2"
        ]);
    });

    it("folds the places to open the note in into one split row, quick edit standing on its own", async () => {
        const { build } = setUp();
        const items = await build();
        const separator = items.findIndex((item) => "kind" in item && item.kind === "separator");
        const [ open, quickEdit ] = items.slice(separator + 1);
        if (!open || "kind" in open || !quickEdit || "kind" in quickEdit) throw new Error("expected two rows after the actions");

        expect(open.command).toBe("openInTab");
        expect(open.items?.map((item) => "command" in item && item.command))
            .toStrictEqual([ "openInTab", "openNoteInSplit", "openNoteInWindow" ]);
        expect(quickEdit.command).toBe("openNoteInPopup");
    });

    it("lists the current tab, a new tab and a new split as rows of their own on mobile, without a new window", async () => {
        const { build } = setUp("mobile");
        const items = await build();
        const separator = items.findIndex((item) => "kind" in item && item.kind === "separator");
        const rows = items.slice(separator + 1, separator + 5);

        expect(rows.map((item) => !("kind" in item) && [ item.command, item.items ])).toStrictEqual([
            [ "openNote", undefined ],
            [ "openInTab", undefined ],
            [ "openNoteInSplit", undefined ],
            [ "openNoteInPopup", undefined ]
        ]);
    });

    it("ends with the Reminders submenu, Search in subtree and Advanced", async () => {
        const { child, build } = setUp();
        const [ reminders, search, advanced ] = (await build()).slice(-3);
        if (!reminders || "kind" in reminders) throw new Error("expected the reminders submenu");

        expect([ reminders.title, reminders.uiIcon, reminders.enabled ])
            .toStrictEqual([ "tree-context-menu.reminders", "bx bx-alarm", true ]);
        const [ set, list ] = (reminders.items ?? []) as MenuCommandItem<TreeCommandNames>[];
        expect([ set?.title, set?.uiIcon, set?.enabled ])
            .toStrictEqual([ "reminder_dialog.set_reminder", "bx bx-alarm", true ]);
        expect([ list?.title, list?.uiIcon, list?.enabled ])
            .toStrictEqual([ "tree-context-menu.reminders-in-subtree", "bx bx-alarm-exclamation", true ]);
        set?.handler?.(set, {} as MouseEvent);
        expect(appContextMock.triggerCommand)
            .toHaveBeenCalledWith("showReminderDialog", { noteId: child.noteId });
        list?.handler?.(list, {} as MouseEvent);
        expect(appContextMock.triggerCommand)
            .toHaveBeenCalledWith("showReminderList", { ancestorNoteId: child.noteId });
        expect(search && "command" in search && search.command).toBe("searchInSubtree");
        expect(advanced && "uiIcon" in advanced && advanced.uiIcon).toBe("bx bxs-wrench");

        // Advanced ends with the two copies of an address, then a separator and the recent changes.
        const advancedItems = advanced && "items" in advanced ? advanced.items ?? [] : [];
        expect(advancedItems.slice(-4).map((item) => ("kind" in item ? item.kind : "command" in item && item.command)))
            .toStrictEqual([ "copyNoteLink", "copyNotePathToClipboard", "separator", "recentChangesInSubtree" ]);
    });

    it("offers no reminder for several selected notes, an options or a help page, and no list "
        + "of the subtree of a saved search", async () => {
        const { child } = setUp();
        const [ branch ] = child.getParentBranches();
        if (!branch) throw new Error("expected the branch of the child");
        type Context = Parameters<typeof buildTreeContextMenuItems>[0];
        const enabledStates = async (context: Partial<Context>) => {
            const items = await buildTreeContextMenuItems({
                note: child, branch, notePath: child.noteId, component: {} as Component, ...context
            });
            const submenu = items.find((item): item is MenuCommandItem<TreeCommandNames> =>
                !("kind" in item) && item.title === "tree-context-menu.reminders");
            const itemStates = submenu?.items?.map((item) => "enabled" in item && item.enabled);
            return [ submenu?.enabled, itemStates ];
        };

        expect(await enabledStates({ selectedOrActiveNoteIds: [ child.noteId, "other" ] }))
            .toStrictEqual([ false, [ false, false ] ]);
        const help = buildNote({ id: "_help_reminders", title: "Help" });
        expect(await enabledStates({ note: help })).toStrictEqual([ false, [ false, false ] ]);
        const search = buildNote({ title: "Search", type: "search" });
        expect(await enabledStates({ note: search })).toStrictEqual([ true, [ true, false ] ]);
    });

    it("protects or unprotects the subtree after Archive, as the note stands, with both in its submenu", async () => {
        const { child, build } = setUp();

        async function protection() {
            const items = await build();
            const archive = items.findIndex((item) => "uiIcon" in item && item.uiIcon === "bx bx-archive");
            const row = items[archive + 1];
            if (!row || "kind" in row) throw new Error("expected a row after Archive");
            return [ row.command, row.items?.map((item) => "command" in item && item.command) ];
        }

        const both = [ "protectSubtree", "unprotectSubtree" ];
        expect(await protection()).toStrictEqual([ "protectSubtree", both ]);
        child.isProtected = true;
        expect(await protection()).toStrictEqual([ "unprotectSubtree", both ]);
    });

    it("offers Access... only on a note whose access can be managed", async () => {
        const { child, build } = setUp();
        const hasAccess = async () => (await build()).some((item) => "command" in item && item.command === "showNoteAccess");

        const manageable = vi.spyOn(child, "isAccessManageable").mockReturnValue(false);
        expect(await hasAccess()).toBe(false);
        manageable.mockReturnValue(true);
        expect(await hasAccess()).toBe(true);
    });
});

describe("buildTreeContextMenuItems on system notes", () => {
    async function enabledState(parentId: string, childId: string) {
        vi.spyOn(noteTypesService, "loadNoteTypeData")
            .mockResolvedValue({ builtInTemplateNotes: [], userTemplateNotes: [], newTemplates: new Set() });
        buildNote({ id: parentId, title: "Parent", children: [ { id: childId, title: "Child" } ] });
        const child = froca.notes[childId];
        const [ branch ] = child?.getParentBranches() ?? [];
        if (!child || !branch) throw new Error("expected the child and its branch");

        const items = await buildTreeContextMenuItems({
            note: child, branch, notePath: `${parentId}/${childId}`, component: {} as Component
        });
        // The clipboard rows sit in an `actions` group of their own.
        const rows = items.flatMap((item) => ("kind" in item && item.kind === "actions" ? item.items : [ item ]));
        const enabled = (command: TreeCommandNames) => {
            const item = rows.find((row) => "command" in row && row.command === command);
            if (!item || "kind" in item) throw new Error(`expected a ${command} row`);
            return item.enabled;
        };
        return {
            exportNote: rows.find((row): row is MenuCommandItem<TreeCommandNames> => "uiIcon" in row && row.uiIcon === "bx bx-export")?.enabled,
            importIntoNote: enabled("importIntoNote"),
            branchCommands: (
                [ "cutNotesToClipboard", "copyNotesToClipboard", "moveNotesTo", "cloneNotesTo" ] as const
            ).map(enabled)
        };
    }

    it("exports a help page, which cannot be imported into, and neither for an options page", async () => {
        expect(await enabledState("_helpParent", "_helpPage")).toMatchObject({ exportNote: true, importIntoNote: false });
        expect(await enabledState("_optionsParent", "_optionsPage")).toMatchObject({ exportNote: false, importIntoNote: false });
    });

    it("puts nothing into a virtual note and moves no virtual branch, whatever its ID", async () => {
        vi.spyOn(noteTypesService, "loadNoteTypeData")
            .mockResolvedValue({ builtInTemplateNotes: [], userTemplateNotes: [], newTemplates: new Set() });
        vi.spyOn(clipboard, "getContents").mockReturnValue({ mode: "copy", noteIds: [ "other" ] });
        buildNote({ id: "vGrand", title: "Grand", children: [ { id: "vParent", title: "Virtual", children: [ { id: "vChild", title: "Child" } ] } ] });
        const virtual = froca.notes["vParent"];
        if (!virtual) throw new Error("expected the virtual note");
        virtual.isVirtual = true;

        const enabledFor = async (noteId: string, parentId: string) => {
            const note = froca.notes[noteId];
            const branch = note?.getParentBranches().find((candidate) => candidate.parentNoteId === parentId);
            if (!note || !branch) throw new Error("expected the note and its branch");
            const items = await buildTreeContextMenuItems({
                note, branch, notePath: `${parentId}/${noteId}`, component: {} as Component
            });
            const rows = items.flatMap((item) => ("kind" in item && item.kind === "actions" ? item.items : [ item ]));
            return Object.fromEntries(rows.flatMap((row) => ("command" in row && row.command ? [ [ row.command, row.enabled ] ] : [])));
        };

        expect(await enabledFor("vParent", "vGrand")).toMatchObject({
            insertChildNote: false, pasteNotesFromClipboard: false,
            cutNotesToClipboard: false, copyNotesToClipboard: false, moveNotesTo: false, cloneNotesTo: false, deleteNotes: false
        });
        expect(await enabledFor("vChild", "vParent")).toMatchObject({
            insertNoteAfter: false, pasteNotesAfterFromClipboard: false,
            cutNotesToClipboard: false, moveNotesTo: false, deleteNotes: false,
            insertChildNote: true, copyNotesToClipboard: true, cloneNotesTo: true
        });
    });

    it("does not cut, clone or move a help page, which is virtual, but does an options page", async () => {
        expect((await enabledState("_helpParent", "_helpPage")).branchCommands).toStrictEqual([ false, false, false, false ]);
        expect((await enabledState("_optionsParent", "_optionsPage")).branchCommands).toStrictEqual([ true, true, true, true ]);
    });
});

describe("getDuplicateItems", () => {
    it("offers the note-only copy as soon as one of the notes has children", () => {
        const leaf = buildNote({ title: "Leaf" });
        const parent = buildNote({ title: "Parent", children: [ { title: "Child" } ] });

        expect(getDuplicateItems([ leaf ])).toBeNull();

        const items = getDuplicateItems([ leaf, parent ]);
        expect(items?.map((item) => "command" in item && item.command))
            .toStrictEqual([ "duplicateSubtree", "duplicateNote" ]);
    });
});

describe("handleTreeContextMenuSelect", () => {
    it("reveals the note only for the commands that open one", async () => {
        const parent = buildNote({ title: "Parent", children: [ { title: "Child" } ] });
        const child = froca.notes[parent.children[0] ?? ""];
        const [ branch ] = child?.getParentBranches() ?? [];
        if (!child || !branch) throw new Error("expected the child and its branch");
        vi.spyOn(noteCreateService, "createNote").mockResolvedValue({ note: null, branch: undefined });

        async function reveals(command: TreeCommandNames) {
            const onRevealNote = vi.fn();
            const triggerCommand = vi.fn();
            await handleTreeContextMenuSelect({ title: command, command }, {
                note: child, branch, notePath: `${parent.noteId}/${child.noteId}`,
                component: { triggerCommand } as unknown as Component,
                onRevealNote
            });
            return onRevealNote.mock.calls.length > 0;
        }

        for (const command of [ "insertChildNote", "duplicateSubtree", "openNoteInSplit", "searchInSubtree" ] as const) {
            expect(await reveals(command), command).toBe(true);
        }
        for (const command of [ "copyNotesToClipboard", "cutNotesToClipboard", "deleteNotes", "toggleNoteHoisting", "moveNotesTo" ] as const) {
            expect(await reveals(command), command).toBe(false);
        }
    });

    it("opens the note in the tab the menu was opened from", async () => {
        const parent = buildNote({ title: "Parent", children: [ { title: "Child" } ] });
        const child = froca.notes[parent.children[0] ?? ""];
        const [ branch ] = child?.getParentBranches() ?? [];
        if (!child || !branch) throw new Error("expected the child and its branch");
        const setNote = vi.fn();

        await handleTreeContextMenuSelect({ title: "openNote", command: "openNote" }, {
            note: child, branch, notePath: `${parent.noteId}/${child.noteId}`,
            component: { triggerCommand: vi.fn() } as unknown as Component,
            noteContext: { setNote } as unknown as NoteContext
        });
        expect(setNote).toHaveBeenCalledWith(`${parent.noteId}/${child.noteId}`);
    });
});

type CommandRow = MenuCommandItem<TreeCommandNames>;

/** A child note under a parent, with the context the menu is built for. */
function family(childDef: Partial<Parameters<typeof buildNote>[0]> = {}, parentDef: Partial<Parameters<typeof buildNote>[0]> = {}) {
    const parent = buildNote({ title: "Parent", ...parentDef, children: [ { title: "Child", ...childDef } ] });
    const child = froca.notes[parent.children[0] ?? ""];
    const [ branch ] = child?.getParentBranches() ?? [];
    if (!child || !branch) throw new Error("expected the child and its branch");
    const notePath = `${parent.noteId}/${child.noteId}`;
    return { parent, child, note: child, branch, notePath };
}

/** Every command row of the menu, the action row and the submenus included. */
function flatten(items: MenuItem<TreeCommandNames>[]): CommandRow[] {
    return items.flatMap((item): CommandRow[] => {
        if ("kind" in item) {
            return item.kind === "actions" ? item.items : [];
        }
        return [ item, ...flatten(item.items ?? []) ];
    });
}

function rowWith(items: MenuItem<TreeCommandNames>[], predicate: (row: CommandRow) => boolean) {
    const row = flatten(items).find(predicate);
    if (!row) throw new Error("expected a matching row");
    return row;
}

const byCommand = (command: TreeCommandNames) => (row: CommandRow) => row.command === command;
const byIcon = (icon: string) => (row: CommandRow) => row.uiIcon === icon;

function stubNoteTypes() {
    const load = vi.spyOn(noteTypesService, "loadNoteTypeData")
        .mockResolvedValue({ builtInTemplateNotes: [], userTemplateNotes: [], newTemplates: new Set() });
    vi.spyOn(noteTypesService, "buildNoteTypeItems")
        .mockImplementation((_data, command) => [ { title: `${command}-types`, command } ]);
    return load;
}

const fakeEvent = {} as MouseEvent;

afterEach(() => {
    appContextMock.tabManager.getActiveContext.mockReturnValue(undefined);
    vi.mocked(clipboard.getContents).mockReturnValue(null);
});

describe("buildTreeContextMenuItems by note state", () => {
    it("on the root, inserts only children and acts on nothing that needs a parent", async () => {
        const load = stubNoteTypes();
        const root = buildNote({ id: "root", title: "Root" });
        const items = await buildTreeContextMenuItems({
            note: root, branch: { branchId: "none_root", parentNoteId: "none" } as FBranch, notePath: "root", component: {} as Component
        });

        expect(load).toHaveBeenCalledTimes(1);
        expect(rowWith(items, byCommand("insertNoteAfter"))).toMatchObject({ items: null, enabled: false });
        expect(rowWith(items, byCommand("insertChildNote"))).toMatchObject({ items: [ { title: "insertChildNote-types" } ], enabled: true });
        for (const command of [ "cutNotesToClipboard", "moveNotesTo", "editBranchPrefix", "convertNoteToAttachment" ] as const) {
            expect(rowWith(items, byCommand(command)).enabled, command).toBe(false);
        }
        expect(rowWith(items, byIcon("bx bx-show")).enabled).toBe(false);
    });

    it("on a search note, offers no child note types, and none at all under a search parent", async () => {
        const load = stubNoteTypes();
        const underText = await buildTreeContextMenuItems({ ...family({ type: "search" }), component: {} as Component });
        expect(rowWith(underText, byCommand("insertNoteAfter"))).toMatchObject({ items: [ { title: "insertNoteAfter-types" } ], enabled: true });
        expect(rowWith(underText, byCommand("insertChildNote"))).toMatchObject({ items: null, enabled: false });
        expect(rowWith(underText, byIcon("bx bx-export")).enabled).toBe(false);
        for (const command of [ "toggleNoteHoisting", "importIntoNote", "searchInSubtree", "sortChildNotes" ] as const) {
            expect(rowWith(underText, byCommand(command)).enabled, command).toBe(false);
        }

        load.mockClear();
        const underSearch = await buildTreeContextMenuItems({ ...family({ type: "search" }, { type: "search" }), component: {} as Component });
        expect(load).not.toHaveBeenCalled();
        expect(rowWith(underSearch, byCommand("insertNoteAfter"))).toMatchObject({ items: null, enabled: false });
        for (const command of [ "cutNotesToClipboard", "deleteNotes", "moveNotesTo", "duplicateSubtree" ] as const) {
            expect(rowWith(underSearch, byCommand(command)).enabled, command).toBe(false);
        }
    });

    it("offers to unhoist the hoisted note instead of hoisting it, and neither on a hoisted root", async () => {
        stubNoteTypes();
        const { child, branch, notePath } = family();
        appContextMock.tabManager.getActiveContext.mockReturnValue({ hoistedNoteId: child.noteId });
        const hoisted = await buildTreeContextMenuItems({ note: child, branch, notePath, component: {} as Component });
        expect(flatten(hoisted).filter(byCommand("toggleNoteHoisting")).map((row) => row.uiIcon)).toStrictEqual([ "bx bx-door-open" ]);
        expect(rowWith(hoisted, byCommand("cutNotesToClipboard")).enabled).toBe(false);

        const root = buildNote({ id: "root", title: "Root" });
        appContextMock.tabManager.getActiveContext.mockReturnValue({ hoistedNoteId: "root" });
        const hoistedRoot = await buildTreeContextMenuItems({
            note: root, branch: { branchId: "none_root", parentNoteId: "none" } as FBranch, notePath: "root", component: {} as Component
        });
        expect(flatten(hoistedRoot).filter(byCommand("toggleNoteHoisting"))).toStrictEqual([]);
    });

    it("disables the single-note actions and the archive toggle on a mixed multi-selection", async () => {
        stubNoteTypes();
        const { child, branch, notePath } = family({ type: "image", mime: "image/png" });
        const archived = buildNote({ title: "Archived", "#archived": "" });
        const items = await buildTreeContextMenuItems({
            note: child, branch, notePath, component: {} as Component,
            selectedOrActiveNoteIds: [ child.noteId, archived.noteId ],
            selectedNotes: [ child, archived ]
        });

        for (const command of [ "openInTab", "protectSubtree", "insertChildNote", "sortChildNotes", "recentChangesInSubtree" ] as const) {
            expect(rowWith(items, byCommand(command)).enabled, command).toBe(false);
        }
        expect(rowWith(items, byIcon("bx bx-archive")).enabled).toBe(false);
        expect(rowWith(items, byIcon("bx bx-collapse-alt")).enabled).toBe(false);
        expect(rowWith(items, byCommand("convertNoteToAttachment")).enabled).toBe(true);
        expect(items.some((item) => "kind" in item && item.kind === "custom")).toBe(false);
    });

    it("archives or unarchives one note by its label and several by a bulk action", async () => {
        stubNoteTypes();
        const addLabel = vi.spyOn(attributes, "addLabel").mockResolvedValue(undefined);
        const removeLabel = vi.spyOn(attributes, "removeOwnedLabelByName").mockResolvedValue(true);
        const plain = family();
        const archived = family({ "#archived": "" });
        const other = buildNote({ title: "Other" });
        const otherArchived = buildNote({ title: "Other archived", "#archived": "" });

        async function archive(ctx: ReturnType<typeof family>, selectedNotes?: FNote[]) {
            const items = await buildTreeContextMenuItems({ ...ctx, selectedNotes, component: {} as Component });
            const row = rowWith(items, (r) => r.uiIcon?.startsWith("bx bx-archive") ?? false);
            row.handler?.(row, fakeEvent);
            return row.uiIcon;
        }

        expect(await archive(plain)).toBe("bx bx-archive");
        expect(addLabel).toHaveBeenCalledWith(plain.child.noteId, "archived");
        expect(await archive(archived)).toBe("bx bx-archive-out");
        expect(removeLabel).toHaveBeenCalledWith(archived.child, "archived");

        await archive(plain, [ plain.child, other ]);
        expect(executeBulkActions).toHaveBeenLastCalledWith([ plain.child.noteId, other.noteId ], [ { name: "addLabel", labelName: "archived" } ]);
        await archive(archived, [ archived.child, otherArchived ]);
        expect(executeBulkActions).toHaveBeenLastCalledWith([ archived.child.noteId, otherArchived.noteId ], [ { name: "deleteLabel", labelName: "archived" } ]);

        addLabel.mockClear();
        vi.mocked(executeBulkActions).mockClear();
        await archive(plain, []);
        expect(addLabel).not.toHaveBeenCalled();
        expect(executeBulkActions).not.toHaveBeenCalled();
    });

    it("renders the color picker for the note and opens image compression for it", async () => {
        stubNoteTypes();
        const { child, branch, notePath } = family();
        const items = await buildTreeContextMenuItems({ note: child, branch, notePath, component: {} as Component });

        const picker = items.find((item) => "kind" in item && item.kind === "custom");
        if (!picker || !("componentFn" in picker)) throw new Error("expected the color picker");
        picker.componentFn();
        expect(NoteColorPicker).toHaveBeenCalledWith({ note: child });

        const compress = rowWith(items, byIcon("bx bx-collapse-alt"));
        expect(compress.enabled).toBe(true);
        compress.handler?.(compress, fakeEvent);
        expect(showImageCompressionDialog).toHaveBeenCalledWith({ type: "note", noteId: child.noteId });
    });

    it("shows a hidden subtree back, and hides a shown one, without expand or collapse while hidden", async () => {
        stubNoteTypes();
        const setBoolean = vi.spyOn(attributes, "setBooleanWithInheritance").mockResolvedValue(undefined);

        const hidden = family({ "#subtreeHidden": "true" });
        const hiddenItems = await buildTreeContextMenuItems({ ...hidden, component: {} as Component });
        const show = rowWith(hiddenItems, byIcon("bx bx-show"));
        expect(show.title).toBe("tree-context-menu.show-subtree");
        expect(flatten(hiddenItems).some((row) => row.command === "expandSubtree" || row.command === "collapseSubtree")).toBe(false);
        expect(rowWith(hiddenItems, byCommand("insertChildNote")).enabled).toBe(false);
        await show.handler?.(show, fakeEvent);
        expect(setBoolean).toHaveBeenLastCalledWith(hidden.child, "subtreeHidden", false);

        const shown = family();
        const hide = rowWith(await buildTreeContextMenuItems({ ...shown, component: {} as Component }), byIcon("bx bx-show"));
        expect(hide.title).toBe("tree-context-menu.hide-subtree");
        await hide.handler?.(hide, fakeEvent);
        expect(setBoolean).toHaveBeenLastCalledWith(shown.child, "subtreeHidden", true);
    });
});

describe("handleTreeContextMenuSelect commands", () => {
    function select(command: TreeCommandNames | undefined, ctx: Partial<TreeContextMenuContext> = {}) {
        const triggerCommand = vi.fn();
        const base = family();
        const done = handleTreeContextMenuSelect({ title: "row", command }, {
            ...base, component: { triggerCommand } as unknown as Component, ...ctx
        });
        return { triggerCommand, done, ...base };
    }

    it("opens the note in the active tab, a new tab, the last split, a window or a popup", async () => {
        const setNote = vi.fn();
        appContextMock.tabManager.getActiveContext.mockReturnValue({
            setNote, hoistedNoteId: "hoisted", getSubContexts: () => [ { ntxId: "first" }, { ntxId: "last" } ]
        });

        const open = select("openNote");
        await open.done;
        expect(setNote).toHaveBeenCalledWith(open.notePath);

        const tab = select("openInTab");
        await tab.done;
        expect(appContextMock.tabManager.openTabWithNoteWithHoisting).toHaveBeenCalledWith(tab.notePath, { placement: "afterCurrent" });

        const split = select("openNoteInSplit");
        await split.done;
        expect(split.triggerCommand).toHaveBeenCalledWith("openNewNoteSplit", { ntxId: "last", notePath: split.notePath });

        const inWindow = select("openNoteInWindow");
        await inWindow.done;
        expect(appContextMock.triggerCommand).toHaveBeenCalledWith("openInWindow", { notePath: inWindow.notePath, hoistedNoteId: "hoisted" });

        const popup = select("openNoteInPopup");
        await popup.done;
        expect(appContextMock.triggerCommand).toHaveBeenCalledWith("openInPopup", { noteIdOrPath: popup.notePath });
    });

    it("does without an active tab: nothing to open the note in, and a split with no target", async () => {
        await expect(select("openNote").done).resolves.toBeUndefined();

        const split = select("openNoteInSplit");
        await split.done;
        expect(split.triggerCommand).toHaveBeenCalledWith("openNewNoteSplit", { ntxId: undefined, notePath: split.notePath });

        const inWindow = select("openNoteInWindow");
        await inWindow.done;
        expect(appContextMock.triggerCommand).toHaveBeenLastCalledWith("openInWindow", { notePath: inWindow.notePath, hoistedNoteId: undefined });
    });

    it("inserts a note after the target in its parent, protected as the parent is", async () => {
        const createNote = vi.spyOn(noteCreateService, "createNote").mockResolvedValue({ note: null, branch: undefined });
        const base = family();
        base.parent.isProtected = true;
        await handleTreeContextMenuSelect({ title: "row", command: "insertNoteAfter", type: "code", mime: "text/plain" }, {
            ...base, component: {} as Component
        });
        expect(createNote).toHaveBeenLastCalledWith(base.parent.noteId, expect.objectContaining({
            target: "after", targetBranchId: base.branch.branchId, type: "code", mime: "text/plain", isProtected: true
        }));

        vi.spyOn(froca, "getNote").mockResolvedValueOnce(null);
        await handleTreeContextMenuSelect({ title: "row", command: "insertNoteAfter" }, {
            ...base, notePath: base.child.noteId, component: {} as Component
        });
        expect(createNote).toHaveBeenLastCalledWith("", expect.objectContaining({ isProtected: false }));
    });

    it("converts the eligible notes to attachments once confirmed, counting those that came back", async () => {
        const confirm = vi.spyOn(dialogService, "confirm").mockResolvedValue(false);
        const post = vi.spyOn(server, "post");
        const showMessage = vi.spyOn(toastService, "showMessage").mockImplementation(() => {});
        const first = family({ type: "image", mime: "image/png" });
        const second = family({ type: "image", mime: "image/png" });
        const text = buildNote({ title: "Text" });
        const selectedOrActiveNoteIds = [ first.child.noteId, text.noteId, second.child.noteId ];

        await select("convertNoteToAttachment", { selectedOrActiveNoteIds }).done;
        expect(post).not.toHaveBeenCalled();
        expect(showMessage).not.toHaveBeenCalled();

        confirm.mockResolvedValue(true);
        post.mockResolvedValueOnce({ attachment: { attachmentId: "a" } }).mockResolvedValueOnce({});
        await select("convertNoteToAttachment", { selectedOrActiveNoteIds }).done;
        expect(post.mock.calls.map(([ url ]) => url)).toStrictEqual([
            `notes/${first.child.noteId}/convert-to-attachment`, `notes/${second.child.noteId}/convert-to-attachment`
        ]);
        expect(showMessage).toHaveBeenCalledWith("tree-context-menu.converted-to-attachments 1");
    });

    it("copies the note path as a link, forwards the other commands and ignores a row without one", async () => {
        const copy = select("copyNotePathToClipboard");
        await copy.done;
        expect(copyTextWithToast).toHaveBeenCalledWith(`#${copy.notePath}`);
        expect(copy.triggerCommand).not.toHaveBeenCalled();

        const copyLink = select("copyNoteLink");
        await copyLink.done;
        expect(copyNoteLinkWithToast).toHaveBeenCalledWith(copyLink.notePath);
        expect(copyLink.triggerCommand).not.toHaveBeenCalled();

        const sort = select("sortChildNotes");
        await sort.done;
        expect(sort.triggerCommand).toHaveBeenCalledWith("sortChildNotes", {
            node: undefined, notePath: sort.notePath, noteId: sort.child.noteId, branchId: sort.branch.branchId,
            selectedOrActiveBranchIds: [ sort.branch.branchId ], selectedOrActiveNoteIds: [ sort.child.noteId ]
        });

        const none = select(undefined);
        await none.done;
        expect(none.triggerCommand).not.toHaveBeenCalled();
    });
});

describe("TreeContextMenu", () => {
    function fancytree(noteId: string, branchId: string, extraClasses = "") {
        return { data: { noteId, branchId }, span: document.createElement("span"), extraClasses } as unknown as Fancytree.FancytreeNode;
    }

    function treeWidget(selectedNodes: Fancytree.FancytreeNode[] = []) {
        return {
            triggerCommand: vi.fn(),
            noteContext: undefined,
            getSelectedNodes: () => selectedNodes,
            getSelectedOrActiveBranchIds: (node: Fancytree.FancytreeNode) => [ node.data.branchId ],
            getSelectedOrActiveNoteIds: (node: Fancytree.FancytreeNode) => [ node.data.noteId ]
        };
    }

    it("shows the menu at the pointer, marks the node it is for and forwards selections to the tree", async () => {
        stubNoteTypes();
        const show = vi.spyOn(contextMenu, "show").mockResolvedValue(undefined);
        vi.spyOn(treeService, "getNotePath").mockReturnValue("path");
        const { child, branch } = family();
        const widget = treeWidget();
        const node = fancytree(child.noteId, branch.branchId, "spotlighted-node");

        await new TreeContextMenu(widget as unknown as NoteTreeWidget, node).show({ pageX: 10, pageY: 20 } as PointerEvent);
        const options = show.mock.lastCall?.[0];
        if (!options || !("x" in options)) throw new Error("expected the menu to be shown at a point");
        expect([ options.x, options.y ]).toStrictEqual([ 10, 20 ]);
        expect(rowWith(options.items as MenuItem<TreeCommandNames>[], byCommand("insertChildNote")).enabled).toBe(false);
        expect(node.span.classList.contains("fancytree-menu-target")).toBe(true);

        await options.selectMenuItemHandler?.({ title: "row", command: "sortChildNotes" } as never, fakeEvent);
        expect(widget.triggerCommand).toHaveBeenCalledWith("sortChildNotes", expect.objectContaining({ node, notePath: "path" }));
        options.onHide?.();
        expect(node.span.classList.contains("fancytree-menu-target")).toBe(false);

        const other = fancytree(child.noteId, branch.branchId);
        node.span.classList.add("fancytree-menu-target");
        await new TreeContextMenu(widget as unknown as NoteTreeWidget, other).show({} as PointerEvent);
        const second = show.mock.lastCall?.[0];
        expect(second && "x" in second && [ second.x, second.y ]).toStrictEqual([ 0, 0 ]);
        expect(node.span.classList.contains("fancytree-menu-target")).toBe(false);
        expect(other.span.classList.contains("fancytree-menu-target")).toBe(true);
    });

    it("adds the target to the selected notes, as the color picker for one note shows", async () => {
        stubNoteTypes();
        const show = vi.spyOn(contextMenu, "show").mockResolvedValue(undefined);
        const { child, branch } = family();
        const selected = family();
        const hasPicker = () => (show.mock.lastCall?.[0].items ?? []).some((item) => "kind" in item && item.kind === "custom");

        const node = fancytree(child.noteId, branch.branchId);
        await new TreeContextMenu(treeWidget([ node ]) as unknown as NoteTreeWidget, node).show({} as PointerEvent);
        expect(hasPicker()).toBe(true);

        const selectedNode = fancytree(selected.child.noteId, selected.branch.branchId);
        await new TreeContextMenu(treeWidget([ selectedNode ]) as unknown as NoteTreeWidget, node).show({} as PointerEvent);
        expect(hasPicker()).toBe(false);
    });

    it("does nothing for a node whose note or branch is gone", async () => {
        const show = vi.spyOn(contextMenu, "show").mockResolvedValue(undefined);
        const { child, branch } = family();
        const widget = treeWidget();

        await new TreeContextMenu(widget as unknown as NoteTreeWidget, fancytree("", branch.branchId)).show({} as PointerEvent);
        vi.spyOn(froca, "getBranch").mockReturnValueOnce(undefined);
        await new TreeContextMenu(widget as unknown as NoteTreeWidget, fancytree(child.noteId, "gone")).show({} as PointerEvent);
        await new TreeContextMenu(widget as unknown as NoteTreeWidget, fancytree("", branch.branchId))
            .selectMenuItemHandler({ title: "row", command: "sortChildNotes" });

        expect(show).not.toHaveBeenCalled();
        expect(widget.triggerCommand).not.toHaveBeenCalled();
    });

    it("switches to the detail screen for a command that shows a note, on mobile only", async () => {
        vi.spyOn(noteCreateService, "createNote").mockResolvedValue({ note: null, branch: undefined });
        const isMobile = vi.spyOn(utils, "isMobile");
        const { child, branch } = family();
        const node = fancytree(child.noteId, branch.branchId);

        isMobile.mockReturnValue(false);
        const desktop = treeWidget();
        await new TreeContextMenu(desktop as unknown as NoteTreeWidget, node).selectMenuItemHandler({ title: "row", command: "insertChildNote" });
        expect(desktop.triggerCommand).not.toHaveBeenCalled();

        isMobile.mockReturnValue(true);
        const mobile = treeWidget();
        await new TreeContextMenu(mobile as unknown as NoteTreeWidget, node).selectMenuItemHandler({ title: "row", command: "insertChildNote" });
        expect(mobile.triggerCommand).toHaveBeenCalledWith("setActiveScreen", { screen: "detail" });
    });
});
