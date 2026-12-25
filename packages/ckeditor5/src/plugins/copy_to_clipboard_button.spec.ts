import {
    _setModelData as setModelData, ClassicEditor, Code, Essentials, Paragraph
} from "ckeditor5";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createTestEditor } from "../../test/editor-kit.js";
import { registerTestCleanup } from "../../test/globals-test-kit.js";
import CopyToClipboardButton, { CopyToClipboardCommand } from "./copy_to_clipboard_button.js";

describe("CopyToClipboardButton", () => {
    let editor: ClassicEditor;

    beforeEach(async () => {
        editor = await createTestEditor([Essentials, Paragraph, Code, CopyToClipboardButton]);
    });

    it("loads the plugin and registers the command and toolbar button", () => {
        expect(editor.plugins.get(CopyToClipboardButton)).toBeInstanceOf(CopyToClipboardButton);
        expect(editor.commands.get("copyToClipboard")).toBeDefined();
        expect(editor.ui.componentFactory.has("copyToClipboard")).toBe(true);
    });

    // No dictionary is configured here, so `t()` renders the message id, which is the English
    // label. The label doubles as the tooltip and as the icon-only button's accessible name.
    it("creates a button labelled for the tooltip and for screen readers", () => {
        const button = editor.ui.componentFactory.create("copyToClipboard") as { label: string; tooltip: boolean };
        expect(button.label).toBe("Copy to clipboard");
        expect(button.tooltip).toBe(true);
    });

    it("wires the button to execute the copyToClipboard command", () => {
        const button = editor.ui.componentFactory.create("copyToClipboard") as { fire(name: string): void };
        const spy = vi.spyOn(editor, "execute");
        button.fire("execute");
        expect(spy).toHaveBeenCalledWith("copyToClipboard");
    });
});

describe("CopyToClipboardCommand - inline code", () => {
    let editor: ClassicEditor;

    beforeEach(async () => {
        editor = await createTestEditor([Essentials, Paragraph, Code, CopyToClipboardButton]);
    });

    it("copies inline code text when cursor is inside a code-attributed text node", async () => {
        const writeSpy = vi.fn().mockResolvedValue(undefined);
        Object.defineProperty(navigator, "clipboard", {
            value: { writeText: writeSpy },
            writable: true,
            configurable: true
        });
        const warnSpy = vi.spyOn(console, "warn");
        registerTestCleanup(() => warnSpy.mockRestore());

        // Place cursor inside inline code: `foo` with code attribute
        setModelData(editor.model, buildInlineCode("foo[]bar"));
        editor.execute("copyToClipboard");

        await Promise.resolve();

        expect(writeSpy).toHaveBeenCalledWith("foobar");
        expect(warnSpy).not.toHaveBeenCalled();
    });

    it("warns when there is no code block or inline code at cursor", () => {
        const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

        setModelData(editor.model, "<paragraph>plain text[]</paragraph>");
        editor.execute("copyToClipboard");

        expect(warnSpy).toHaveBeenCalledWith("No code block or inline code found to copy from.");

        warnSpy.mockRestore();
    });

    it("uses the config clipboard.copy callback for inline code", () => {
        const copyCallback = vi.fn();

        return (async () => {
            editor = await createTestEditor([Essentials, Paragraph, Code, CopyToClipboardButton], {
                clipboard: {
                    copy: copyCallback
                }
            } as unknown as Parameters<typeof createTestEditor>[1]);

            setModelData(editor.model, buildInlineCode("inline[]code"));
            editor.execute("copyToClipboard");

            expect(copyCallback).toHaveBeenCalledWith("inlinecode");
        })();
    });

    it("copies from nodeBefore when cursor is at the end of inline code", async () => {
        const writeSpy = vi.fn().mockResolvedValue(undefined);
        Object.defineProperty(navigator, "clipboard", {
            value: { writeText: writeSpy },
            writable: true,
            configurable: true
        });

        // Put cursor right after inline code (nodeAfter is plain text, nodeBefore has code attr)
        setModelData(editor.model,
            "<paragraph><$text code=\"true\">mycode</$text>[]plain</paragraph>");
        editor.execute("copyToClipboard");

        await Promise.resolve();

        expect(writeSpy).toHaveBeenCalledWith("mycode");
    });

    it("copies from nodeAfter when cursor is at the start of the paragraph before inline code", async () => {
        const writeSpy = vi.fn().mockResolvedValue(undefined);
        Object.defineProperty(navigator, "clipboard", {
            value: { writeText: writeSpy },
            writable: true,
            configurable: true
        });

        // Put cursor at the very start of the paragraph: position.textNode=null,
        // position.nodeBefore=null, position.nodeAfter=the code text node.
        setModelData(editor.model,
            "<paragraph>[]<$text code=\"true\">aftercode</$text></paragraph>");
        editor.execute("copyToClipboard");

        await Promise.resolve();

        expect(writeSpy).toHaveBeenCalledWith("aftercode");
    });

    it("handles navigator.clipboard.writeText rejection gracefully", async () => {
        const writeError = new Error("Clipboard denied");
        const writeSpy = vi.fn().mockRejectedValue(writeError);
        Object.defineProperty(navigator, "clipboard", {
            value: { writeText: writeSpy },
            writable: true,
            configurable: true
        });
        const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

        setModelData(editor.model, buildInlineCode("fail[]text"));
        editor.execute("copyToClipboard");

        // Let the rejected promise propagate
        await new Promise(resolve => setTimeout(resolve, 0));

        expect(errorSpy)
            .toHaveBeenCalledWith(expect.stringContaining("Failed to copy"), writeError);

        errorSpy.mockRestore();
    });
});

describe("CopyToClipboardCommand - executeCallback caching", () => {
    let editor: ClassicEditor;

    it("re-uses the executeCallback set on first execute for subsequent calls", () => {
        const copyCallback = vi.fn();

        return (async () => {
            editor = await createTestEditor([Essentials, Paragraph, Code, CopyToClipboardButton], {
                clipboard: {
                    copy: copyCallback
                }
            } as unknown as Parameters<typeof createTestEditor>[1]);

            setModelData(editor.model, buildInlineCode("fi[]rst"));
            editor.execute("copyToClipboard");
            expect(copyCallback).toHaveBeenCalledTimes(1);
            expect(copyCallback).toHaveBeenCalledWith("first");

            setModelData(editor.model, buildInlineCode("sec[]ond"));
            editor.execute("copyToClipboard");
            expect(copyCallback).toHaveBeenCalledTimes(2);
            expect(copyCallback).toHaveBeenLastCalledWith("second");
        })();
    });
});

/** A paragraph that is all inline code, as model data. */
function buildInlineCode(text: string) {
    return `<paragraph><$text code="true">${text}</$text></paragraph>`;
}
