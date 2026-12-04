import { TEXT_BOX_BLOCK_TOOLBAR, TEXT_BOX_TOOLBAR } from "@triliumnext/ckeditor5";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";

import { createSlashCommandList } from "../text/mention_list_view";
import TextBoxEditor, { buildConfig } from "./TextBoxEditor";

const optionsState = vi.hoisted(() => ({ map: {} as Record<string, string | undefined> }));
vi.mock("../../../services/options", () => ({
    default: { get: (name: string) => optionsState.map[name] }
}));
// As the real wrapper does, the stand-in reports the empty content it sets before it is ready.
const fakeEditor = vi.hoisted(() => ({
    setData: vi.fn(),
    commands: { get: () => undefined },
    ui: { getEditableElement: () => undefined }
}));
vi.mock("../../react/CKEditor", async () => {
    const { useEffect } = await import("preact/hooks");
    return {
        default: ({ onChange, onInitialized }: { onChange(html: string): void, onInitialized(editor: unknown): void }) => {
            useEffect(() => {
                onChange("");
                onInitialized(fakeEditor);
            }, []);
            return null;
        }
    };
});
vi.mock("../../react/hooks/options", () => ({ useTriliumOption: () => [ "en" ] }));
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

    it("keeps the text of the first box it opens, as its editor starts empty", () => {
        const host = document.createElement("div");
        const onChange = vi.fn();
        act(() => render(h(TextBoxEditor, { edited: { key: "a", html: "<p>Kept</p>" }, onReady: () => {}, onChange }), host));
        expect(onChange).not.toHaveBeenCalled();
        expect(fakeEditor.setData).toHaveBeenLastCalledWith("<p>Kept</p>");
        act(() => render(null, host));
    });
});
