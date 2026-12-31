import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    setArchivedOnNotes: vi.fn(async () => {}),
    getNotePathTitleComponents: vi.fn(async (): Promise<string[]> => [])
}));

vi.mock("../services/note_set", async (importOriginal) => ({
    ...await importOriginal<typeof import("../services/note_set")>(),
    setArchivedOnNotes: mocks.setArchivedOnNotes
}));
vi.mock("../services/tree", () => ({
    default: { getNotePathTitleComponents: mocks.getNotePathTitleComponents },
    NOTE_PATH_TITLE_SEPARATOR: " › "
}));

import { buildNote } from "../test/easy-froca";
import type { MenuCommandItem } from "./context_menu";
import {
    getArchiveMenuItems, notePathMenuItem, splitMenuItem, submenuItem
} from "./context_menu_utils";

describe("getArchiveMenuItems", () => {
    it("archives or unarchives notes that agree, and offers nothing where they differ", () => {
        const archived = buildNote({ title: "Archived", "#archived": "" });
        const active = buildNote({ title: "Active" });

        const [ archive ] = getArchiveMenuItems([ active ]) as MenuCommandItem<never>[];
        expect(archive.uiIcon).toBe("bx bx-archive");
        archive.handler?.({} as never, {} as never);
        expect(mocks.setArchivedOnNotes).toHaveBeenLastCalledWith([ active ], true);

        const [ unarchive ] = getArchiveMenuItems([ archived ]) as MenuCommandItem<never>[];
        expect(unarchive.uiIcon).toBe("bx bx-archive-out");
        unarchive.handler?.({} as never, {} as never);
        expect(mocks.setArchivedOnNotes).toHaveBeenLastCalledWith([ archived ], false);

        expect(getArchiveMenuItems([ archived, active ])).toEqual([]);
    });
});

describe("notePathMenuItem", () => {
    it("shows the note's icon and escaped title, with its ancestors as trailing text", async () => {
        const note = buildNote({ id: "pathChild", title: "Child", "#iconClass": "bx bx-star" });
        mocks.getNotePathTitleComponents.mockResolvedValueOnce([ "Root", "Parent", "<b>Child" ]);
        const handler = vi.fn();

        const row = await notePathMenuItem("root/parent/pathChild", handler);

        expect(mocks.getNotePathTitleComponents).toHaveBeenCalledWith("root/parent/pathChild");
        expect(row).toEqual({
            title: "&lt;b&gt;Child",
            trailingText: "Root › Parent",
            uiIcon: note.getIcon(),
            handler
        });
        expect(row.uiIcon).toContain("bx-star");
    });

    it("leaves the icon and trailing text out for an uncached note without ancestors", async () => {
        mocks.getNotePathTitleComponents.mockResolvedValueOnce([]);
        const handler = vi.fn();

        expect(await notePathMenuItem("missingNote", handler)).toEqual({
            title: "",
            trailingText: undefined,
            uiIcon: undefined,
            handler
        });
    });
});

describe("submenuItem", () => {
    it("opens its items, and is enabled while any of their commands is", () => {
        const on = { title: "On" };
        const off = { title: "Off", enabled: false };
        const separator = { kind: "separator" as const };

        expect(submenuItem({ title: "Group", uiIcon: "bx bx-folder" }, [off, separator, on]))
            .toEqual({
                title: "Group",
                uiIcon: "bx bx-folder",
                enabled: true,
                items: [off, separator, on]
            });
        expect(submenuItem({ title: "Group" }, [off, separator]).enabled).toBe(false);
    });

    it("counts the commands of a row of actions as its own", () => {
        const off = { kind: "actions" as const, items: [ { title: "Off", enabled: false } ] };
        const on = { kind: "actions" as const, items: [ { title: "On" } ] };

        expect(submenuItem({ title: "Group" }, [off, on]).enabled).toBe(true);
        expect(submenuItem({ title: "Group" }, [off]).enabled).toBe(false);
    });
});

describe("splitMenuItem", () => {
    it("runs its primary item, showing its shortcut, and lists it first in the submenu", () => {
        const primary = {
            title: "Copy",
            uiIcon: "bx bx-copy",
            shortcut: "Ctrl+C",
            handler: vi.fn()
        };
        const variant = { title: "Copy as Markdown", handler: vi.fn() };

        const row = splitMenuItem(primary, [variant]);

        expect(row).toMatchObject({
            title: "Copy",
            uiIcon: "bx bx-copy",
            shortcut: "Ctrl+C",
            enabled: true
        });
        expect(row.items).toEqual([primary, variant]);
        expect(row.handler).toBe(primary.handler);

        const configurable = splitMenuItem(
            { title: "Copy", keyboardShortcut: "copyNotesToClipboard" }, [variant]);
        expect(configurable.keyboardShortcut).toBe("copyNotesToClipboard");
    });

    it("only opens its submenu while the primary item is disabled", () => {
        const primary = { title: "Copy", enabled: false, handler: vi.fn() };

        const row = splitMenuItem(primary, [{ title: "Copy as Markdown" }]);
        expect(row.enabled).toBe(true);
        expect(row.handler).toBeUndefined();

        expect(splitMenuItem(primary, [{ title: "Copy as Markdown", enabled: false }]).enabled)
            .toBe(false);
    });
});
