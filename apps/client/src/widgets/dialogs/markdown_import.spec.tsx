import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import Component from "../../components/component";
import server from "../../services/server";
import toast from "../../services/toast";
import utils from "../../services/utils";
import { renderInto } from "../../test/render";
import { ParentComponent } from "../react/react_utils";
import MarkdownImportDialog from "./markdown_import";

describe("MarkdownImportDialog", () => {
    const addHtmlToEditor = vi.fn();
    let host: Component;
    let container: HTMLElement;
    let post: ReturnType<typeof vi.spyOn>;
    let isElectron: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
        vi.restoreAllMocks();
        addHtmlToEditor.mockClear();
        post = vi.spyOn(server, "post").mockResolvedValue({ htmlContent: "<h2>Title</h2>" });
        isElectron = vi.spyOn(utils, "isElectron").mockReturnValue(false);
        vi.spyOn(toast, "showMessage").mockReturnValue(undefined);
        host = new Component();
        container = renderInto(<ParentComponent.Provider value={host}><MarkdownImportDialog /></ParentComponent.Provider>);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    async function open() {
        await act(async () => {
            await host.handleEventInChildren("showPasteMarkdownDialog", { editorApi: { addHtmlToEditor } } as never);
        });
    }

    const textArea = () => container.querySelector("textarea");

    async function type(text: string) {
        await act(async () => {
            const field = textArea();
            if (!field) throw new Error("expected the dialog to be open");
            field.value = text;
            field.dispatchEvent(new Event("input", { bubbles: true }));
        });
    }

    async function pressEnter(ctrlKey: boolean) {
        const e = new KeyboardEvent("keydown", { key: "Enter", ctrlKey, bubbles: true, cancelable: true });
        await act(async () => void textArea()?.dispatchEvent(e));
        return e.defaultPrevented;
    }

    it("puts the pasted Markdown in the editor as HTML, on the button or on Ctrl+Enter", async () => {
        await open();
        await type("# Title");
        expect(await pressEnter(false)).toBe(false);
        expect(post).not.toHaveBeenCalled();
        expect(await pressEnter(true)).toBe(true);
        await vi.waitFor(() => expect(addHtmlToEditor).toHaveBeenCalledExactlyOnceWith("<h2>Title</h2>"));
        expect(post).toHaveBeenCalledExactlyOnceWith("other/render-markdown", { markdownContent: "# Title" });
        expect(textArea()).toBeNull();

        await act(async () => void container.querySelector(".modal")?.dispatchEvent(new Event("hidden.bs.modal")));
        await open();
        expect(textArea()?.value).toBe("");
        await act(async () => container.querySelector<HTMLButtonElement>(".markdown-import-button")?.click());
        expect(textArea()).toBeNull();
        expect(post).toHaveBeenCalledOnce();
    });

    it("reads the clipboard on desktop, without asking", async () => {
        isElectron.mockReturnValue(true);
        vi.stubGlobal("electronApi", { clipboard: { readText: async () => "*text*" } });
        await open();
        expect(textArea()).toBeNull();
        await vi.waitFor(() => expect(addHtmlToEditor).toHaveBeenCalledOnce());
        expect(post).toHaveBeenCalledExactlyOnceWith("other/render-markdown", { markdownContent: "*text*" });
    });
});
