import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import LoadResults, { type AttributeRow } from "../services/load_results.js";
import server from "../services/server.js";
import shortcuts from "../services/shortcuts.js";
import { buildNote } from "../test/easy-froca.js";
import appContext from "./app_context.js";
import ShortcutComponent from "./shortcut_component.js";
import type TabManager from "./tab_manager.js";

describe("ShortcutComponent", () => {
    const { tabManager } = appContext;
    const setNote = vi.fn();
    let initialRows: AttributeRow[];

    beforeEach(() => {
        initialRows = [];
        vi.spyOn(server, "get").mockImplementation(async (url) =>
            (url === "keyboard-shortcuts-for-notes" ? initialRows : undefined));
        appContext.tabManager = { getActiveContext: () => ({ setNote }) } as unknown as TabManager;
    });

    afterEach(() => {
        for (const id of [ "attr1", "attr2", "attr3" ]) shortcuts.removeGlobalShortcut(id);
        appContext.tabManager = tabManager;
        setNote.mockClear();
        vi.restoreAllMocks();
    });

    it("opens the note of a pressed shortcut in the active tab", async () => {
        initialRows = [ shortcutRow("attr1", "first", "F6"), shortcutRow("attr2", "second", "F7") ];
        new ShortcutComponent();
        await vi.waitFor(() => {
            press("F7");
            expect(setNote).toHaveBeenLastCalledWith("second");
        });
        press("F6");
        expect(setNote).toHaveBeenLastCalledWith("first");
    });

    it("follows changed and deleted labels, but leaves those of launchers alone", async () => {
        buildNote({ id: "target", title: "Target" });
        buildNote({ id: "launcher", title: "Launcher", type: "launcher" });
        const component = new ShortcutComponent();
        const reload = (...rows: AttributeRow[]) => {
            const loadResults = new LoadResults(rows.map((entity) => ({
                entityName: "attributes", entityId: entity.attributeId, entity
            })) as unknown as ConstructorParameters<typeof LoadResults>[0]);
            for (const { attributeId } of rows) loadResults.addAttribute(attributeId, "server");
            return component.entitiesReloadedEvent({ loadResults });
        };

        await reload(
            shortcutRow("attr1", "target", "F6"),
            shortcutRow("attr2", "launcher", "F7"),
            { ...shortcutRow("attr3", "target", "F8"), name: "color" }
        );
        press("F7");
        press("F8");
        expect(setNote).not.toHaveBeenCalled();
        press("F6");
        expect(setNote).toHaveBeenCalledExactlyOnceWith("target");

        // A changed label drops the shortcut it had.
        await reload(shortcutRow("attr1", "target", "F9"));
        press("F6");
        expect(setNote).toHaveBeenCalledOnce();
        press("F9");
        expect(setNote).toHaveBeenCalledTimes(2);

        await reload({ ...shortcutRow("attr1", "target", "F9"), isDeleted: true });
        press("F9");
        expect(setNote).toHaveBeenCalledTimes(2);
    });
});

function shortcutRow(attributeId: string, noteId: string, value: string): AttributeRow {
    return {
        attributeId, noteId, value, type: "label", name: "keyboardShortcut", componentId: "server"
    };
}

function press(key: string) {
    document.dispatchEvent(new KeyboardEvent("keydown", { key, code: key, bubbles: true }));
}
