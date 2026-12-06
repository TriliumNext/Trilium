import {
    _getModelData as getModelData, _setModelData as setModelData, AutoLink, ClassicEditor,
    CodeBlock, Essentials, Link, Paragraph
} from "ckeditor5";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createTestEditor } from "../../test/editor-kit.js";
import GeminiAutoLink from "./gemini_autolink.js";

describe("GeminiAutoLink", () => {
    let editor: ClassicEditor;

    beforeEach(async () => {
        editor = await createTestEditor([
            Essentials, Paragraph, CodeBlock, Link, AutoLink, GeminiAutoLink
        ]);
    });

    it("links a gemini URL on a typed space, leaving trailing punctuation out", () => {
        setModelData(editor.model, "<paragraph>See gemini://example.org/page[]</paragraph>");
        editor.execute("insertText", { text: " " });
        expect(getModelData(editor.model))
            .toBe(`<paragraph>See ${link("gemini://example.org/page")} []</paragraph>`);

        setModelData(editor.model, "<paragraph>gemini://example.org.[]</paragraph>");
        editor.execute("insertText", { text: " " });
        expect(getModelData(editor.model))
            .toBe(`<paragraph>${link("gemini://example.org")}. []</paragraph>`);
    });

    it("links a gemini URL on enter and shift+enter", () => {
        setModelData(editor.model, "<paragraph>gemini://example.org[]</paragraph>");
        editor.execute("enter");
        expect(getModelData(editor.model)).toBe(
            `<paragraph>${link("gemini://example.org")}</paragraph><paragraph>[]</paragraph>`);

        setModelData(editor.model, "<paragraph>gemini://example.org[]</paragraph>");
        editor.execute("shiftEnter");
        expect(getModelData(editor.model)).toBe(
            `<paragraph>${link("gemini://example.org")}<softBreak></softBreak>[]</paragraph>`);

        setModelData(editor.model, "<paragraph>gemini://example.org/page.[]</paragraph>");
        editor.execute("enter");
        expect(getModelData(editor.model)).toBe(
            `<paragraph>${link("gemini://example.org/page")}.</paragraph>`
            + "<paragraph>[]</paragraph>");
    });

    it("keeps a link that covers part of the URL", () => {
        const otherLink = `<$text linkHref="gemini://other">example.org</$text>`;
        setModelData(editor.model, `<paragraph>gemini://${otherLink}[]</paragraph>`);
        editor.execute("enter");
        const data = getModelData(editor.model);
        expect(data).toContain(otherLink);
        expect(data).not.toContain(`linkHref="gemini://example.org"`);
    });

    it("leaves a URL without a host, other schemes' lookalikes and code blocks alone", () => {
        for (const text of ["gemini://", "xgemini://example.org"]) {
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
