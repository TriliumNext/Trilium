import {
    _getModelData as getModelData, _setModelData as setModelData, type ClassicEditor, CodeBlock,
    Essentials, LinkEditing, LinkUI, Paragraph
} from "ckeditor5";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createTestEditor } from "../../../test/editor-kit.js";
import AutoLink from "./autolink.js";

const ALLOWED_PROTOCOLS = [ "http", "https", "ftp", "mailto", "file", "gemini", "obsidian", "tel",
    "view-source" ];

describe("AutoLink", () => {
    let editor: ClassicEditor;

    beforeEach(async () => {
        editor = await createTestEditor([ Essentials, Paragraph, CodeBlock, LinkEditing, LinkUI, AutoLink ], {
            link: { defaultProtocol: "https://", allowedProtocols: ALLOWED_PROTOCOLS }
        });
    });

    it("links a URL of every allowed scheme on a typed space, leaving trailing punctuation out", () => {
        for (const url of [ "gemini://example.org/page", "obsidian://open?vault=notes",
            "tel:+40123456", "file:///home/user/notes.txt", "view-source:https://example.org",
            "mailto:someone@example.org" ]) {
            setModelData(editor.model, `<paragraph>See ${url}[]</paragraph>`);
            editor.execute("insertText", { text: " " });
            expect(getModelData(editor.model)).toBe(`<paragraph>See ${link(url)} []</paragraph>`);
        }

        setModelData(editor.model, "<paragraph>gemini://example.org.[]</paragraph>");
        editor.execute("insertText", { text: " " });
        expect(getModelData(editor.model)).toBe(`<paragraph>${link("gemini://example.org")}. []</paragraph>`);
    });

    it("keeps upstream's web URL handling", () => {
        setModelData(editor.model, "<paragraph>www.example.org[]</paragraph>");
        editor.execute("insertText", { text: " " });
        expect(getModelData(editor.model)).toBe(
            `<paragraph><$text linkHref="https://www.example.org">www.example.org</$text> []</paragraph>`);

        setModelData(editor.model, "<paragraph>https://example.org/a[]</paragraph>");
        editor.execute("insertText", { text: " " });
        expect(getModelData(editor.model)).toBe(`<paragraph>${link("https://example.org/a")} []</paragraph>`);
    });

    it("links on enter and shift+enter", () => {
        setModelData(editor.model, "<paragraph>gemini://example.org[]</paragraph>");
        editor.execute("enter");
        expect(getModelData(editor.model)).toBe(
            `<paragraph>${link("gemini://example.org")}</paragraph><paragraph>[]</paragraph>`);

        setModelData(editor.model, "<paragraph>obsidian://open[]</paragraph>");
        editor.execute("shiftEnter");
        expect(getModelData(editor.model)).toBe(
            `<paragraph>${link("obsidian://open")}<softBreak></softBreak>[]</paragraph>`);
    });

    it("links a URL pasted over selected text", () => {
        setModelData(editor.model, "<paragraph>[capsule]</paragraph>");
        const dataTransfer = { getData: () => "gemini://example.org" };
        editor.plugins.get("ClipboardPipeline").fire("inputTransformation", {
            content: editor.data.htmlProcessor.toView("gemini://example.org"),
            dataTransfer,
            method: "paste"
        });
        expect(getModelData(editor.model)).toBe(
            `<paragraph>[<$text linkHref="gemini://example.org">capsule</$text>]</paragraph>`);
    });

    it("leaves schemes without a target, unknown schemes, lookalikes and code blocks alone", () => {
        for (const text of [ "gemini://", "xgemini://example.org", "spotify:track", "Note:taken" ]) {
            setModelData(editor.model, `<paragraph>${text}[]</paragraph>`);
            editor.execute("insertText", { text: " " });
            expect(getModelData(editor.model)).toBe(`<paragraph>${text} []</paragraph>`);
        }

        const codeBlock = `<codeBlock language="plaintext">gemini://example.org`;
        setModelData(editor.model, `${codeBlock}[]</codeBlock>`);
        editor.execute("insertText", { text: " " });
        expect(getModelData(editor.model)).toBe(`${codeBlock} []</codeBlock>`);
    });

    it("undoes the link on backspace", () => {
        setModelData(editor.model, "<paragraph>gemini://example.org[]</paragraph>");
        editor.execute("insertText", { text: " " });
        editor.editing.view.document.fire("delete", {
            direction: "backward", unit: "codePoint", sequence: 1, preventDefault: vi.fn()
        });
        expect(getModelData(editor.model)).toBe("<paragraph>gemini://example.org []</paragraph>");
    });
});

function link(url: string) {
    return `<$text linkHref="${url}">${url}</$text>`;
}
