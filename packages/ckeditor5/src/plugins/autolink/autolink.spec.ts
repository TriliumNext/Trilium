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

        setModelData(editor.model, "<paragraph>plain text[]</paragraph>");
        editor.execute("enter");
        expect(getModelData(editor.model)).toBe(
            "<paragraph>plain text</paragraph><paragraph>[]</paragraph>");
    });

    it("links a URL pasted over selected text", () => {
        setModelData(editor.model, "<paragraph>[capsule]</paragraph>");
        paste("gemini://example.org");
        expect(getModelData(editor.model)).toBe(
            `<paragraph>[<$text linkHref="gemini://example.org">capsule</$text>]</paragraph>`);
    });

    it("extends the link pasted over selected text to the whole links the selection touches", () => {
        setModelData(editor.model, `<paragraph>${link("gemini://a.org", "fi[rst")} and ${
            link("gemini://b.org", "sec]ond")}</paragraph>`);
        paste("gemini://c.org");
        expect(getModelData(editor.model)).toBe(
            `<paragraph>[${link("gemini://c.org", "first and second")}]</paragraph>`);
    });

    it("leaves pastes alone unless a lone URL is pasted over selected text", () => {
        const passedOn = vi.fn();
        editor.plugins.get("ClipboardPipeline").on("inputTransformation", (evt) => {
            passedOn();
            evt.stop();
        });
        const cases: [ string, string, string ][] = [
            [ "[capsule]", "gemini://example.org", "drop" ],
            [ "[capsule]", "", "paste" ],
            [ "[capsule]", "not a link", "paste" ],
            [ "caps[]ule", "gemini://example.org", "paste" ]
        ];
        for (const [ data, text, method ] of cases) {
            setModelData(editor.model, `<paragraph>${data}</paragraph>`);
            paste(text, method);
            expect(getModelData(editor.model)).toBe(`<paragraph>${data}</paragraph>`);
        }

        editor.commands.get("link")?.forceDisabled("spec");
        setModelData(editor.model, "<paragraph>[capsule]</paragraph>");
        paste("gemini://example.org");
        expect(getModelData(editor.model)).toBe("<paragraph>[capsule]</paragraph>");
        expect(passedOn).toHaveBeenCalledTimes(cases.length + 1);
    });

    it("leaves URLs that are already linked alone", () => {
        setModelData(editor.model,
            `<paragraph>${link("gemini://b.org", "gemini://a.org")}[]</paragraph>`);
        editor.model.change((writer) => {
            writer.setSelectionAttribute("linkHref", "gemini://b.org");
        });
        editor.execute("insertText", { text: " " });
        expect(getModelData(editor.model)).toBe(
            `<paragraph>${link("gemini://b.org", "gemini://a.org ")}[]</paragraph>`);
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

    function paste(text: string, method = "paste") {
        editor.plugins.get("ClipboardPipeline").fire("inputTransformation", {
            content: editor.data.htmlProcessor.toView(text),
            dataTransfer: { getData: () => text },
            method
        });
    }
});

describe("AutoLink without a link configuration or the enter commands", () => {
    it("links web URLs only, and only those with a protocol", async () => {
        const editor = await createTestEditor([ Paragraph, AutoLink ]);
        expect(editor.commands.get("enter")).toBeUndefined();
        expect(editor.commands.get("shiftEnter")).toBeUndefined();

        setModelData(editor.model, "<paragraph>https://example.org[]</paragraph>");
        editor.execute("insertText", { text: " " });
        expect(getModelData(editor.model)).toBe(
            `<paragraph>${link("https://example.org")} []</paragraph>`);

        for (const text of [ "www.example.org", "gemini://example.org" ]) {
            setModelData(editor.model, `<paragraph>${text}[]</paragraph>`);
            editor.execute("insertText", { text: " " });
            expect(getModelData(editor.model)).toBe(`<paragraph>${text} []</paragraph>`);
        }
    });
});

function link(url: string, text = url) {
    return `<$text linkHref="${url}">${text}</$text>`;
}
