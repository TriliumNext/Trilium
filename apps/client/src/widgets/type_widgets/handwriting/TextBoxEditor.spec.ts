import { TEXT_BOX_BLOCK_TOOLBAR, TEXT_BOX_TOOLBAR } from "@triliumnext/ckeditor5";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createSlashCommandList } from "../text/mention_list_view";
import TextBoxEditor, { buildConfig } from "./TextBoxEditor";

const optionsState = vi.hoisted(() => ({ map: {} as Record<string, string | undefined> }));
vi.mock("../../../services/options", () => ({
    default: { get: (name: string) => optionsState.map[name] }
}));
// As the real wrapper does, the stand-in reports the empty content it sets before it is ready.
const fakeEditor = vi.hoisted(() => ({
    setData: vi.fn(),
    clearStack: vi.fn(),
    editable: undefined as HTMLElement | undefined,
    commands: { get: (name: string) => ({ clearStack: () => fakeEditor.clearStack(name) }) },
    ui: { getEditableElement: () => fakeEditor.editable },
    type: undefined as ((html?: string) => void) | undefined
}));
vi.mock("../../react/CKEditor", async () => {
    const { useEffect } = await import("preact/hooks");
    return {
        default: ({ onChange, onInitialized }: { onChange(html?: string): void, onInitialized(editor: unknown): void }) => {
            useEffect(() => {
                onChange("");
                onInitialized(fakeEditor);
                // What the content is set to comes back as a change, as in the real editor.
                fakeEditor.setData.mockImplementation((html = "") => onChange(html));
                fakeEditor.type = onChange;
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
    afterEach(() => {
        fakeEditor.editable?.remove();
        fakeEditor.editable = undefined;
        vi.clearAllMocks();
    });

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

        act(() => fakeEditor.type?.("<p>Typed</p>"));
        expect(onChange).toHaveBeenLastCalledWith("<p>Typed</p>");
        // A box that is emptied has no content to report.
        act(() => fakeEditor.type?.());
        expect(onChange).toHaveBeenLastCalledWith("");
        expect(onChange).toHaveBeenCalledTimes(2);

        // Without a box, the hidden editor changes nothing, and leaves the focus where it is.
        const elsewhere = document.createElement("input");
        document.body.append(elsewhere);
        elsewhere.focus();
        act(() => render(h(TextBoxEditor, { edited: undefined, onReady: () => {}, onChange }), host));
        act(() => fakeEditor.type?.("<p>Late</p>"));
        expect(onChange).toHaveBeenCalledTimes(2);
        expect(document.activeElement).toBe(elsewhere);
        elsewhere.remove();
        act(() => render(null, host));
    });

    it("moves to another box without the undo steps of the last, and lets go of the focus", () => {
        const host = document.createElement("div");
        const show = (edited?: { key: string, html: string }) => act(() => render(
            h(TextBoxEditor, { edited, onReady: () => {}, onChange: () => {} }), host));
        const editable = document.createElement("input");
        fakeEditor.editable = editable;
        document.body.append(editable);

        show({ key: "a", html: "<p>A</p>" });
        fakeEditor.setData.mockClear();
        fakeEditor.clearStack.mockClear();
        // What is typed in a box comes back as its content, and does not replace itself.
        show({ key: "a", html: "<p>A typed</p>" });
        expect(fakeEditor.setData).not.toHaveBeenCalled();
        show({ key: "b", html: "<p>B</p>" });
        expect(fakeEditor.setData).toHaveBeenCalledExactlyOnceWith("<p>B</p>");
        expect(fakeEditor.clearStack.mock.calls).toEqual([ [ "undo" ], [ "redo" ] ]);

        editable.focus();
        expect(document.activeElement).toBe(editable);
        show();
        expect(document.activeElement).not.toBe(editable);
        act(() => render(null, host));
    });
});
