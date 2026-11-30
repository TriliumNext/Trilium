import { TEXT_BOX_BLOCK_TOOLBAR, TEXT_BOX_TOOLBAR } from "@triliumnext/ckeditor5";
import { describe, expect, it, vi } from "vitest";

import { createSlashCommandList } from "../text/mention_list_view";
import { buildConfig } from "./TextBoxEditor";

const optionsState = vi.hoisted(() => ({ map: {} as Record<string, string | undefined> }));
vi.mock("../../../services/options", () => ({
    default: { get: (name: string) => optionsState.map[name] }
}));
vi.mock("../../../services/i18n", () => ({
    t: (key: string) => key,
    getAvailableLocales: () => [],
    translationsInitializedPromise: Promise.resolve()
}));

describe("TextBoxEditor", () => {
    it("formats over a selection, inserts from the block toolbar, and has the slash commands text notes have", () => {
        optionsState.map.textNoteSlashCommandsEnabled = "true";
        const config = buildConfig();
        expect(config.toolbar).toEqual({ items: TEXT_BOX_TOOLBAR });
        expect(config.blockToolbar).toBe(TEXT_BOX_BLOCK_TOOLBAR);
        expect(config.slashCommand).toEqual({
            removeCommands: [ "bulletedList", "numberedList" ], list: createSlashCommandList
        });
        expect(config.removePlugins).toBeUndefined();

        optionsState.map.textNoteSlashCommandsEnabled = "false";
        const disabled = buildConfig();
        expect(disabled.removePlugins).toBeUndefined();
        expect(disabled.slashCommand).toEqual({ removeCommands: [ "bulletedList", "numberedList" ] });
    });
});
