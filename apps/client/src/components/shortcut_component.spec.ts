import { beforeEach, describe, expect, it, vi } from "vitest";

import server from "../services/server.js";
import shortcutService from "../services/shortcuts.js";
import { buildNote } from "../test/easy-froca.js";
import type { EventData } from "./app_context.js";
import ShortcutComponent from "./shortcut_component.js";

describe("ShortcutComponent", () => {
    const bind = vi.spyOn(shortcutService, "bindGlobalShortcut").mockImplementation(() => {});
    const remove = vi.spyOn(shortcutService, "removeGlobalShortcut").mockImplementation(() => {});

    beforeEach(() => {
        bind.mockClear();
        remove.mockClear();
    });

    it("binds a changed shortcut only when the server lists it for the user", async () => {
        const note = buildNote({ title: "note" });
        const launcher = buildNote({ title: "launcher", type: "launcher" });
        const label = (attributeId: string, noteId: string, isDeleted = false) => ({
            attributeId, noteId, type: "label", name: "keyboardShortcut", value: `ctrl+${attributeId}`, isDeleted
        });
        const get = vi.spyOn(server, "get").mockResolvedValue([ label("own", note.noteId) ]);
        const component = new ShortcutComponent();
        await vi.waitFor(() => expect(bind.mock.calls.map(([ keys ]) => keys)).toEqual([ "ctrl+own" ]));
        bind.mockClear();
        get.mockClear();

        const reload = (...rows: object[]) => component.entitiesReloadedEvent({
            loadResults: { getAttributeRows: () => rows }
        } as unknown as EventData<"entitiesReloaded">);
        await reload(label("launcher", launcher.noteId), { ...label("other", note.noteId), name: "color" });
        expect(get).not.toHaveBeenCalled();

        await reload(label("own", note.noteId), label("foreign", note.noteId), label("gone", note.noteId, true));
        expect(bind.mock.calls.map(([ keys ]) => keys)).toEqual([ "ctrl+own" ]);
        expect(remove.mock.calls.flat().sort()).toEqual([ "foreign", "gone" ]);
    });
});
