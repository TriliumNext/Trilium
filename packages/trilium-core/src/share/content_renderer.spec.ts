import { CANVAS_ATTACHMENT_MIME, trimIndentation } from "@triliumnext/commons";
import {
    getChildLinks, getChildLinksLayout, getContentClasses, getHtmlSnippets, getPageHead, getPrevNextLinks, getSiteLogo
} from "@triliumnext/share-theme/model/page";
import ejs from "ejs";
import { t } from "i18next";
import { type HTMLElement, parse } from "node-html-parser";
import { afterEach, describe, expect, it, vi } from "vitest";

import * as iconPackService from "../services/icon_packs.js";
import { getLog } from "../services/log.js";
import options from "../services/options.js";
import { getPlatform } from "../services/platform.js";
import * as sanitize from "../services/sanitizer.js";
import * as utils from "../services/utils/index.js";
import { buildNote } from "../test/becca_easy_mocking.js";
import { buildShareNote, buildShareNotes } from "../test/shaca_mocking.js";
import {
    assetUrlFragment, ensureShareHighlighting, getContent, preparePageContent, renderCode,
    renderNoteContent, renderNoteForExport, renderShareTemplate, type Result
} from "./content_renderer.js";
import SBranch from "./shaca/entities/sbranch.js";
import type SNote from "./shaca/entities/snote.js";
import shaca from "./shaca/shaca.js";
import { getShareProvider } from "./share_provider.js";
import shareRoot from "./share_root.js";

vi.mock("../becca/becca_loader.js", () => ({
    default: {
        load: vi.fn(),
        loaded: Promise.resolve()
    }
}));

describe("content_renderer", () => {
    it("Reports protected notes not being renderable", () => {
        const note = buildShareNote({ isProtected: true });
        const result = getContent(note);
        expect(result.content).toStrictEqual("<p>Protected note cannot be displayed</p>");
    });

    it("prints none of a collection's own content, which a type switch leaves behind", () => {
        const note = buildShareNote({
            type: "book", mime: "", content: "<script>alert(1)</script><p>Was a code note</p>"
        });
        expect(getContent(note)).toMatchObject({ isEmpty: true, content: "" });
    });

    describe("Text note", () => {
        it("parses simple note", () => {
            const content = trimIndentation`\
                <figure class="image image-style-align-right image_resized" style="width:29.84%;">
                    <img style="aspect-ratio:150/150;" src="api/attachments/TnyuBzEXJZln/image/Trilium Demo_icon-color.svg" width="150" height="150">
                </figure>
                <p>
                    <strong>
                        Welcome to Trilium Notes!
                    </strong>
                </p>`;
            const note = buildShareNote({ content });
            const result = getContent(note);
            expect(result.content).toStrictEqual(content);
        });

        it("renders embedded notes", () => {
            buildShareNotes([
                { id: "subnote1", content: `<p>Foo</p><div>Bar</div>` },
                { id: "subnote2", content: `<strong>Baz</strong>` }
            ]);
            const note = buildShareNote({
                id: "note1",
                content: trimIndentation`\
                    <p>Before</p>
                    <section class="include-note" data-note-id="subnote1" data-box-size="small">&nbsp;</section>
                    <section class="include-note" data-note-id="subnote2" data-box-size="small">&nbsp;</section>
                    <p>After</p>
                `
            });
            // A box size saved by an older version reads as the size it became, at its height.
            const result = getContent(note);
            expect(result.content).toStrictEqual(trimIndentation`\
                <p>Before</p>
                <section class="include-note" data-note-id="subnote1" data-box-size="resizable" style="--include-note-height:10em"><p>Foo</p><div>Bar</div></section>
                <section class="include-note" data-note-id="subnote2" data-box-size="resizable" style="--include-note-height:10em"><strong>Baz</strong></section>
                <p>After</p>
            `);
        });

        it("keeps the caption of an embed under its content", () => {
            buildShareNotes([ { id: "subnote1", content: `<p>Foo</p>` } ]);
            const note = buildShareNote({
                id: "note1",
                content: `<figure class="include-note" data-note-id="subnote1"`
                    + ` data-box-size="resizable"><figcaption>A <strong>caption</strong></figcaption>`
                    + `</figure>`
            });

            expect(getContent(note).content).toStrictEqual(
                `<figure class="include-note" data-note-id="subnote1" data-box-size="resizable">`
                + `<p>Foo</p><figcaption>A <strong>caption</strong></figcaption></figure>`
            );
        });

        it("renders a Tiny embed as a link, without the content it shows", () => {
            buildShareNotes([
                { id: "tinyNote1", title: "Tiny note", content: "<p>Not rendered</p>" }
            ]);
            const note = buildShareNote({
                content: `<figure class="include-note" data-note-id="tinyNote1"`
                    + ` data-box-size="tiny"><figcaption>Tiny caption</figcaption></figure>`
                    + `<figure class="include-note" data-attachment-id="tinyPic1"`
                    + ` data-box-size="tiny"></figure>`,
                attachments: [
                    { id: "tinyPic1", role: "image", mime: "image/png", title: "my photo.png" }
                ]
            });
            const tinyNote = shaca.getNote("tinyNote1");
            if (!tinyNote) throw new Error("Expected the embedded note.");
            const getNoteContent = vi.spyOn(tinyNote, "getContent");

            const content = getContent(note).content as string;

            expect(getNoteContent).not.toHaveBeenCalled();
            expect(content).not.toContain("include-note");
            expect(content).not.toContain("Not rendered");
            expect(content).not.toContain("Tiny caption");
            expect(content).not.toContain("<img");
            expect(content).toContain("reference-link");
            expect(content).toContain("Tiny note");
            expect(content).toContain(`href="api/attachments/tinyPic1/download"`);
        });

        it("keeps a Compact audio file as an embed, where other Compact content is a link", () => {
            buildShareNotes([
                { id: "songNote1", title: "Song", type: "file", mime: "audio/mpeg", content: "" }
            ]);
            const embed = (attribute: string) =>
                `<figure class="include-note" ${attribute} data-box-size="compact"></figure>`;
            const note = buildShareNote({
                content: embed(`data-note-id="songNote1"`) + embed(`data-attachment-id="songAtt1"`)
                    + embed(`data-attachment-id="pdfAtt1"`),
                attachments: [
                    { id: "songAtt1", role: "file", mime: "audio/mpeg", title: "song.mp3" },
                    { id: "pdfAtt1", role: "file", mime: "application/pdf", title: "report.pdf" }
                ]
            });

            const content = String(getContent(note).content);
            expect(parse(content).querySelectorAll("figure.include-note").map((figure) =>
                figure.getAttribute("data-note-id") ?? figure.getAttribute("data-attachment-id")))
                .toEqual([ "songNote1", "songAtt1" ]);
            expect(content).toContain(`href="api/attachments/pdfAtt1/download"`);
        });

        it("renders only the first level of nested embeds on the share view (nested embed becomes a reference link)", () => {
            buildShareNote({ id: "nestC2", title: "Note C", content: "<p>C body</p>" });
            buildShareNote({
                id: "nestB2",
                title: "Note B",
                content: `<p>B body</p><section class="include-note" data-note-id="nestC2" data-box-size="medium">&nbsp;</section>`
            });
            const noteA = buildShareNote({
                id: "nestA2",
                content: `<p>A body</p><section class="include-note" data-note-id="nestB2" data-box-size="medium">&nbsp;</section>`
            });
            const result = getContent(noteA);
            if (typeof result.content !== "string") throw new Error("expected string content");
            // First level (B) expanded; second level (C) replaced with a reference link, not expanded.
            expect(result.content).toContain("B body");
            expect(result.content).not.toContain("C body");
            expect(result.content).toContain("reference-link");
            expect(result.content).toContain("Note C");
        });

        it("expands nested embeds recursively when exporting (expandNestedEmbeds)", () => {
            buildShareNote({ id: "expC", title: "Note C", content: "<p>C body</p>" });
            buildShareNote({
                id: "expB",
                content: `<p>B body</p><section class="include-note" data-note-id="expC" data-box-size="medium">&nbsp;</section>`
            });
            const noteA = buildShareNote({
                id: "expA",
                content: `<p>A body</p><section class="include-note" data-note-id="expB" data-box-size="medium">&nbsp;</section>`
            });
            const result = getContent(noteA, { expandNestedEmbeds: true });
            if (typeof result.content !== "string") throw new Error("expected string content");
            expect(result.content).toContain("B body");
            expect(result.content).toContain("C body");
            expect(result.content).not.toContain("reference-link");
        });

        it("expands a note shared across sibling branches in each branch when exporting (not a false cycle)", () => {
            buildShareNote({ id: "dagD", title: "Note D", content: "<p>D body</p>" });
            buildShareNote({ id: "dagB", content: `<p>B body</p><section class="include-note" data-note-id="dagD" data-box-size="medium">&nbsp;</section>` });
            buildShareNote({ id: "dagC", content: `<p>C body</p><section class="include-note" data-note-id="dagD" data-box-size="medium">&nbsp;</section>` });
            const noteA = buildShareNote({
                id: "dagA",
                content: `<section class="include-note" data-note-id="dagB" data-box-size="medium">&nbsp;</section><section class="include-note" data-note-id="dagC" data-box-size="medium">&nbsp;</section>`
            });
            const result = getContent(noteA, { expandNestedEmbeds: true });
            if (typeof result.content !== "string") throw new Error("expected string content");
            // Diamond A→{B,C}→D: D is not a cycle, so it expands in both branches.
            expect((result.content.match(/D body/g) ?? []).length).toBe(2);
            expect(result.content).not.toContain("reference-link");
        });

        it("does not loop on a circular embed chain when expanding recursively", () => {
            buildShareNote({
                id: "cycB",
                content: `<p>B body</p><section class="include-note" data-note-id="cycA" data-box-size="medium">&nbsp;</section>`
            });
            const noteA = buildShareNote({
                id: "cycA",
                content: `<p>A body</p><section class="include-note" data-note-id="cycB" data-box-size="medium">&nbsp;</section>`
            });
            const result = getContent(noteA, { expandNestedEmbeds: true });
            if (typeof result.content !== "string") throw new Error("expected string content");
            // A expands B; B's re-embed of A is broken by the cycle guard (reference link), no hang.
            expect(result.content).toContain("A body");
            expect(result.content).toContain("B body");
            expect(result.content).toContain("reference-link");
        });

        it("renders only the referenced blocks of an embedded note, or a broken reference", () => {
            const blockEmbed = (block: string) => `<figure class="include-note"`
                + ` data-note-id="blkSrc" data-block="${block}" data-box-size="medium"></figure>`;
            buildShareNote({
                id: "blkSrc",
                content: `<p>Intro</p><ol><li>One</li><li data-trilium-block-id="b1">Two</li>`
                    + `<li data-trilium-block-id="b2">Three</li><li>Four</li></ol><p>Outro</p>`
            });
            const note = buildShareNote({ content: blockEmbed("b2:b1") + blockEmbed("b1:gone") });

            const content = getContent(note).content as string;

            expect(content).toContain(`<ol start="2"><li data-trilium-block-id="b1">Two</li>`
                + `<li data-trilium-block-id="b2">Three</li></ol>`);
            expect(content).not.toMatch(/Intro|One|Four|Outro/);
            expect(content).toContain(`<p class="block-reference-broken">`);
        });

        it("embeds blocks of the note itself, and links to blocks one level down", () => {
            const note = buildShareNote({
                id: "blkSelf",
                title: "Self",
                content: `<p data-trilium-block-id="top">Top</p>`
                    + `<figure class="include-note" data-note-id="blkSelf" data-block="top"`
                    + ` data-box-size="medium"></figure>`
            });

            const content = getContent(note).content as string;
            const nested = getContent(note, { embedsAsReferenceLinks: true }).content as string;

            expect(content.match(/Top/g)).toHaveLength(2);
            expect(nested).toContain(`href="./blkSelf?block=top"`);
            expect(nested).not.toContain("include-note");
        });

        it("replaces an embed of a shareCredentials-protected note with a placeholder when the caller lacks access", () => {
            buildShareNote({
                id: "credSecret",
                title: "Quarterly figures",
                content: "<p>secret body</p>",
                "#shareCredentials": "viewer:secretpass"
            });
            const host = buildShareNote({
                id: "credHost",
                content: `<p>public</p><section class="include-note" data-note-id="credSecret" data-box-size="medium">&nbsp;</section>`
            });

            const denied = getContent(host, { canAccessEmbed: (note) => note.getCredentials().length === 0 });
            if (typeof denied.content !== "string") throw new Error("expected string content");
            expect(denied.content).toContain("public");
            expect(denied.content).not.toContain("secret body");
            // The title is withheld as well: an embedded note need not be visible in the share tree.
            expect(denied.content).not.toContain("Quarterly figures");
            expect(denied.content).toContain("include-note-forbidden");

            const allowed = getContent(host, { canAccessEmbed: () => true });
            if (typeof allowed.content !== "string") throw new Error("expected string content");
            expect(allowed.content).toContain("secret body");
        });

        it("applies the embed access check at every nesting level and to the reference-link fallback", () => {
            buildShareNote({
                id: "credDeep",
                title: "Deep secret",
                content: "<p>deep body</p>",
                "#shareCredentials": "viewer:secretpass"
            });
            buildShareNote({
                id: "credMiddle",
                content: `<p>middle body</p><section class="include-note" data-note-id="credDeep" data-box-size="medium">&nbsp;</section>`
            });
            const host = buildShareNote({
                id: "credOuter",
                content: `<section class="include-note" data-note-id="credMiddle" data-box-size="medium">&nbsp;</section>`
            });
            const canAccessEmbed = (note: SNote) => note.getCredentials().length === 0;

            // Live share view: the second level would degrade to a reference link, which must not
            // leak the protected note's title either.
            const shareView = getContent(host, { canAccessEmbed });
            if (typeof shareView.content !== "string") throw new Error("expected string content");
            expect(shareView.content).toContain("middle body");
            expect(shareView.content).not.toContain("deep body");
            expect(shareView.content).not.toContain("Deep secret");
            expect(shareView.content).not.toContain("reference-link");

            // Recursive expansion carries the check down with it.
            const expanded = getContent(host, { expandNestedEmbeds: true, canAccessEmbed });
            if (typeof expanded.content !== "string") throw new Error("expected string content");
            expect(expanded.content).toContain("middle body");
            expect(expanded.content).not.toContain("deep body");
        });

        it("carries the share route's credential check into the rendered page (renderNoteContent)", () => {
            buildShareNote({
                id: "credPageSecret",
                title: "Page secret",
                content: "<p>page secret body</p>",
                "#shareCredentials": "viewer:secretpass"
            });
            const shareRootNote = buildShareNote({
                id: shareRoot.SHARE_ROOT_NOTE_ID,
                children: [{
                    id: "credPageHost",
                    content: `<p>page host body</p><section class="include-note" data-note-id="credPageSecret" data-box-size="medium">&nbsp;</section>`
                }]
            });
            const host = shareRootNote.getChildNotes()[0];

            const page = renderNoteContent(host, (note) => note.getCredentials().length === 0);
            if (typeof page !== "string") throw new Error("expected string content");
            expect(page).toContain("page host body");
            expect(page).not.toContain("page secret body");
        });

        it("gives a referenced heading a table of contents anchor, as any other heading", () => {
            const shareRootNote = buildShareNote({
                id: shareRoot.SHARE_ROOT_NOTE_ID,
                children: [{
                    id: "tocBlockHost",
                    content: `<h2>Plain</h2><p>a</p>`
                        + `<h3 data-trilium-block-id="b1">Referenced</h3><p>b</p>`
                }]
            });

            const page = renderNoteContent(shareRootNote.getChildNotes()[0]);

            expect(page).toContain(`<h3 data-trilium-block-id="b1" id="referenced">Referenced`
                + `<a class="toc-anchor"`);
            expect(page).toContain(`href="#referenced"`);

            const toc = parse(String(page)).querySelector("#toc");
            expect(toc?.querySelectorAll(":scope > li > a").map((link) => link.text.trim()))
                .toStrictEqual([ "Plain" ]);
            expect(toc?.querySelector("li li a")?.getAttribute("href")).toBe("#referenced");
        });

        it("links a page to the pages before and after it in the site", () => {
            const shareRootNote = buildShareNote({
                id: shareRoot.SHARE_ROOT_NOTE_ID,
                children: [{
                    id: "navSite",
                    title: "Site",
                    children: [
                        { id: "navFirst", title: "First", content: "<p>1</p>" },
                        { id: "navSecond", title: "Second", content: "<p>2</p>" }
                    ]
                }]
            });

            const page = parse(String(renderNoteContent(
                shareRootNote.getChildNotes()[0].getChildNotes()[0])));

            expect(page.querySelector(".navigation .previous")?.getAttribute("href")).toBe("./navSite");
            expect(page.querySelector(".navigation .next .navigation-label")?.text)
                .toBe(t("share_theme.next"));
            expect(page.querySelector(".navigation .next .navigation-title")?.text).toBe("Second");
            expect(page.querySelector("nav.navigation")?.getAttribute("aria-label"))
                .toBe(t("share_theme.page-navigation"));
        });

        it("anchors a heading spanning lines and lists it in the table of contents", () => {
            const shareRootNote = buildShareNote({
                id: shareRoot.SHARE_ROOT_NOTE_ID,
                children: [{
                    id: "multilineHeadings",
                    content: `<h2>First</h2><p>a</p><h2>Spans\n    two lines</h2><p>b</p>`
                }]
            });

            const page = parse(String(renderNoteContent(shareRootNote.getChildNotes()[0])));

            expect(page.querySelector("#content h2:last-of-type")?.id)
                .toBe("spans-two-lines");
            expect(page.querySelectorAll("#toc a").map((link) => [
                link.getAttribute("href"), link.text.trim()
            ])).toStrictEqual([
                [ "#first", "First" ],
                [ "#spans-two-lines", "Spans two lines" ]
            ]);
        });

        it("keeps an empty table of contents pane, and none in the tree, for fewer than two headings", () => {
            const shareRootNote = buildShareNote({
                id: shareRoot.SHARE_ROOT_NOTE_ID,
                children: [{ id: "oneHeading", content: `<h2>Only</h2><p>a</p>` }]
            });

            const page = parse(String(renderNoteContent(shareRootNote.getChildNotes()[0])));

            expect(page.querySelector("#toc-pane")?.innerHTML).toBe("");
            expect(page.querySelector(".tree-toc") === null).toBe(true);
        });

        it("lists the table of contents in the tree below the page, or above it for the site's page", () => {
            const shareRootNote = buildShareNote({
                id: shareRoot.SHARE_ROOT_NOTE_ID,
                children: [{
                    id: "tocSite",
                    title: "Site",
                    content: `<h2>Site one</h2><p>a</p><h2>Site two</h2><p>b</p>`,
                    children: [{
                        id: "tocPage",
                        title: "Page",
                        content: `<h2>One</h2><p>a</p><h3>Two</h3><p>b</p>`
                    }]
                }]
            });
            const site = shareRootNote.getChildNotes()[0];
            const tocLinks = (page: ReturnType<typeof parse>, toc: string) => page
                .querySelectorAll(`${toc} a`).map((link) => link.getAttribute("href"));

            const page = parse(String(renderNoteContent(site.getChildNotes()[0])));
            const pageToc = "#menu li[data-note-id=\"tocPage\"] > .tree-toc";
            expect(tocLinks(page, pageToc)).toStrictEqual([ "#one", "#two" ]);
            expect(tocLinks(page, `${pageToc} .tree-toc-children`)).toStrictEqual([ "#two" ]);
            expect(page.querySelectorAll(".tree-toc")).toHaveLength(1);
            expect(page.querySelector("#toc-pane-toggle-button") === null).toBe(true);

            const sitePage = parse(String(renderNoteContent(site)));
            expect(tocLinks(sitePage, "#navigation > .tree-toc"))
                .toStrictEqual([ "#site-one", "#site-two" ]);
            expect(sitePage.querySelector("#navigation > .tree-toc > #tree-toc-title")?.text)
                .toBe(t("share_theme.on-this-page"));
            expect(sitePage.querySelectorAll(".tree-toc")).toHaveLength(1);
        });

        it("links the table of contents to a heading's own ID, URL-encoded", () => {
            const shareRootNote = buildShareNote({
                id: shareRoot.SHARE_ROOT_NOTE_ID,
                children: [{
                    id: "encodedHeadings",
                    content: `<h2 id="part%20one">Part one</h2><p>a</p><h2>Two</h2><p>b</p>`
                }]
            });

            const page = parse(String(renderNoteContent(shareRootNote.getChildNotes()[0])));

            expect(page.querySelectorAll("#toc a").map((link) => link.getAttribute("href")))
                .toStrictEqual([ "#part%2520one", "#two" ]);
        });

        it("prints only the OpenGraph tags that have a value, with an absolute image", () => {
            const shareRootNote = buildShareNote({
                id: shareRoot.SHARE_ROOT_NOTE_ID,
                children: [
                    { id: "plainSite", title: "Plain", content: "<p>a</p>" },
                    {
                        "id": "previewSite",
                        "title": "Preview",
                        "content": "<p>b</p>",
                        "#shareOpenGraphURL": "https://example.com/share/previewSite",
                        "~shareOpenGraphImage": "plainSite"
                    }
                ]
            });
            const [ plainSite, previewSite ] = shareRootNote.getChildNotes();
            const metaTags = (note: SNote) => parse(String(renderNoteContent(note)))
                .querySelectorAll("head meta[content]")
                .map((meta) => [ meta.getAttribute("property") ?? meta.getAttribute("name"),
                    meta.getAttribute("content") ])
                .filter(([ name ]) => name !== "viewport");

            expect(metaTags(plainSite).filter(([ , content ]) => !content)).toStrictEqual([]);
            expect(metaTags(plainSite)).toStrictEqual([
                [ "og:type", "website" ],
                [ "og:title", "Plain" ],
                [ "twitter:card", "summary" ],
                [ "twitter:title", "Plain" ]
            ]);
            expect(metaTags(previewSite)).toEqual(expect.arrayContaining([
                [ "og:url", "https://example.com/share/previewSite" ],
                [ "og:image", "https://example.com/share/api/images/plainSite/image.png" ],
                [ "twitter:card", "summary_large_image" ]
            ]));
        });

        it("declares the display language on the page and the note's own on its content", () => {
            const getOption = options.getOptionOrNull.bind(options);
            vi.spyOn(options, "getOptionOrNull").mockImplementation((name) =>
                (name === "locale" ? "de" : getOption(name)));
            const shareRootNote = buildShareNote({
                id: shareRoot.SHARE_ROOT_NOTE_ID,
                children: [ { "id": "hebrewPage", "content": "<p>שלום</p>", "#language": "he" } ]
            });

            const page = parse(String(renderNoteContent(shareRootNote.getChildNotes()[0])));
            vi.restoreAllMocks();

            const language = (selector: string) => [ "lang", "dir" ]
                .map((name) => page.querySelector(selector)?.getAttribute(name));
            expect(language("html")).toStrictEqual([ "de", "ltr" ]);
            expect(language("#content")).toStrictEqual([ "he", "rtl" ]);

            const time = page.querySelector(".updated time");
            expect(time).toBeTruthy();
            expect(time?.text).toBe(new Intl.DateTimeFormat("de", { dateStyle: "long" })
                .format(new Date(time?.getAttribute("datetime") ?? "")));
        });

        it("shows a subpage list only when there are subpages", () => {
            const shareRootNote = buildShareNote({
                id: shareRoot.SHARE_ROOT_NOTE_ID,
                children: [
                    { id: "emptyBook", type: "book", content: "" },
                    {
                        id: "fullBook",
                        type: "book",
                        content: "",
                        children: [ { id: "bookChild", title: "Child", content: "" } ]
                    }
                ]
            });
            const [ emptyBook, fullBook ] = shareRootNote.getChildNotes()
                .map((note) => parse(String(renderNoteContent(note))));

            expect(emptyBook.querySelector("#childLinks") === null).toBe(true);
            expect(emptyBook.querySelector("#content")?.classList.contains("no-content")).toBe(true);
            expect(fullBook.querySelectorAll("#childLinks .child-link-title").map((link) => link.text))
                .toStrictEqual([ "Child" ]);
            expect(fullBook.querySelector("#childLinks")?.classList.contains("grid")).toBe(true);
        });

        it("describes each subpage by its icon and the start of its text, or else its own subpages", () => {
            const shareRootNote = buildShareNote({
                id: shareRoot.SHARE_ROOT_NOTE_ID,
                children: [{
                    id: "listParent",
                    content: "<p>Parent</p>",
                    children: [
                        {
                            "id": "readable",
                            "title": "Readable",
                            "#iconClass": "bx bx-rocket",
                            "content": "<h2>Heading</h2><p>First &amp; <b>bold</b>.</p><p>Second.</p>",
                            "children": [ { id: "hiddenByExcerpt", content: "" } ]
                        },
                        {
                            id: "folder",
                            content: "",
                            children: [
                                { id: "first", title: "First", content: "" },
                                { "id": "second", "title": "Second", "content": "", "#iconClass": "bx bx-star" }
                            ]
                        },
                        { id: "locked", content: "<p>Secret</p>", isProtected: true },
                        {
                            "id": "guarded",
                            "content": "<p>Guarded</p>",
                            "#shareCredentials": "u:p",
                            "#shareDescription": "Guarded description"
                        },
                        { id: "drawing", type: "canvas", content: "{}" },
                        { id: "bytes", content: Buffer.from("<p>Bytes</p>") }
                    ]
                }]
            });

            const page = parse(String(renderNoteContent(shareRootNote.getChildNotes()[0],
                (note) => note.getCredentials().length === 0)));
            const items = page.querySelectorAll("#childLinks > ul > li").map((item) => ({
                icon: item.querySelector(".tn-icon")?.classList.contains("bx-rocket"),
                excerpt: item.querySelector(".child-link-excerpt")?.text,
                children: item.querySelectorAll(".child-link-children a.reference-link").map((link) =>
                    [ link.getAttribute("href"), link.text, link.querySelector(".tn-icon")?.classList.contains("bx-star") ])
            }));

            expect(page.querySelector("#childLinks")?.classList.contains("grid")).toBe(true);
            expect(items).toStrictEqual([
                { icon: true, excerpt: "First & bold.\nSecond.", children: [] },
                {
                    icon: false,
                    excerpt: undefined,
                    children: [ [ "./first", "First", false ], [ "./second", "Second", true ] ]
                },
                { icon: false, excerpt: undefined, children: [] },
                { icon: false, excerpt: undefined, children: [] },
                { icon: false, excerpt: undefined, children: [] },
                { icon: false, excerpt: undefined, children: [] }
            ]);
        });

        it("keeps the alt text of an image on the page", () => {
            const shareRootNote = buildShareNote({
                id: shareRoot.SHARE_ROOT_NOTE_ID,
                children: [{
                    id: "altPage",
                    content: `<p><img src="chart.png" alt="Chart"></p><p><img src="plain.png"></p>`
                }]
            });

            const page = String(renderNoteContent(shareRootNote.getChildNotes()[0]));

            expect(page).not.toMatch(/<img[^>]*\salt=[^>]*\salt=/);
            expect(page).toContain(`<img src="chart.png" alt="Chart" loading="lazy">`);
            expect(page).toMatch(/<img src="plain.png" alt="[^"]+" loading="lazy">/);
        });

        it("replaces a missing note or attachment, or an unknown kind, with a public message", () => {
            const note = buildShareNote({
                id: "missingRefHost",
                content: `<p>host</p>`
                    + `<section class="include-note" data-note-id="ghostNote"`
                    + ` data-box-size="medium">&nbsp;</section>`
                    + `<figure class="include-note" data-attachment-id="ghostAtt"`
                    + ` data-trilium-block-id="b1"></figure>`
                    + `<section data-trilium-embed="note-card" data-note-id="ghostNote"`
                    + ` data-trilium-block-id="b2"><p>Fallback</p>`
                    + `<section data-trilium-embed="nested"><p>Inner</p></section></section>`
            });

            const content = getContent(note).content;

            const message = t("content_renderer.content-not-available");
            expect(content).toBe(`<p>host</p>`
                + `<div class="include-note-unavailable">${message}</div>`
                + `<div class="include-note-unavailable" data-trilium-block-id="b1">${message}</div>`
                + `<div class="include-note-unavailable" data-trilium-block-id="b2">${message}</div>`);
        });

        it("renders an embedded large code note without hanging or re-parsing it as HTML (#9717)", async () => {
            await ensureShareHighlighting();
            // ~2 MiB of angle-bracket-heavy code that previously exploded node-html-parser.
            const codeLine = `const x: Array<Map<string, List<number>>> = a < b && c > d; // <div>\n`;
            const bigCode = codeLine.repeat(Math.ceil((2 * 1024 * 1024) / codeLine.length));
            buildShareNote({ id: "bigcode", type: "code", mime: "application/javascript", content: bigCode });
            const note = buildShareNote({
                id: "host",
                content: `<p>Before</p><section class="include-note" data-note-id="bigcode" data-box-size="medium">&nbsp;</section><p>After</p>`
            });

            const start = Date.now();
            const result = getContent(note);
            const elapsed = Date.now() - start;

            // Generous budget: the pre-fix path was effectively unbounded, and CI runs this
            // under V8 coverage with several forked workers, where 2s was at the noise floor.
            expect(elapsed).toBeLessThan(15_000);
            if (typeof result.content !== "string") throw new Error("expected string content");
            // The code is escaped, not re-parsed into markup.
            expect(result.content).toContain("&lt;Map&lt;string");
            expect(result.content).toContain("<p>Before</p>");
            expect(result.content).toContain("<p>After</p>");
        });

        it("shows a code block as the app does, in the elements it is saved in", async () => {
            await ensureShareHighlighting();
            mockOptions({
                codeBlockWordWrap: "false", codeBlockLineNumbers: "true", codeBlockTabWidth: "4"
            });
            try {
                const result = getContent(buildShareNote({
                    content: `<pre data-trilium-block-id="b1" style="color:red;">`
                        + `<code class="language-text-plain">a\n\t&lt;b&gt;</code></pre>`
                }));
                expect(result.content).toBe(`<pre data-trilium-block-id="b1"`
                    + ` style="color:red;--code-preview-digits: 1"`
                    + ` class="code-preview code-block-preview"`
                    + ` data-code-theme-l="vs-code-light" data-code-theme-d="vs-code-dark">`
                    + `<code class="language-text-plain code-preview-content" style="tab-size:4">`
                    + `<span class="code-preview-line">a</span>\n`
                    + `<span class="code-preview-line">\t&lt;b&gt;</span></code></pre>`);
            } finally {
                vi.restoreAllMocks();
            }
        });

        it("shows the lines of a code block as its `<pre>` sets, else by the options", async () => {
            await ensureShareHighlighting();
            const getView = (attributes: string) => {
                const [ code ] = getCodeBlocks(getContent(buildShareNote({
                    content: `<pre${attributes}><code>x</code></pre>`
                })));
                const classes = code.parentNode?.classList;
                return {
                    isWrapped: classes?.contains("code-preview-wrap"),
                    hasLineNumbers: !classes?.contains("code-preview-no-line-numbers"),
                    style: code.getAttribute("style")
                };
            };
            const attributes = (isWrapped: boolean, hasLineNumbers: boolean) =>
                ` data-code-wrap-lines="${isWrapped}" data-code-line-numbers="${hasLineNumbers}"`
                + ` data-code-tab-width="2"`;

            for (const isOn of [ true, false ]) {
                mockOptions({
                    codeBlockWordWrap: String(isOn), codeBlockLineNumbers: String(isOn),
                    codeBlockTabWidth: "8"
                });
                try {
                    expect(getView("")).toEqual({
                        isWrapped: isOn, hasLineNumbers: isOn, style: "tab-size:8"
                    });
                    expect(getView(attributes(!isOn, !isOn))).toEqual({
                        isWrapped: !isOn, hasLineNumbers: !isOn, style: "tab-size:2"
                    });
                } finally {
                    vi.restoreAllMocks();
                }
            }

            mockOptions({
                codeBlockWordWrap: null, codeBlockLineNumbers: null, codeBlockTabWidth: null
            });
            try {
                expect(getView("")).toEqual({
                    isWrapped: false, hasLineNumbers: false, style: undefined
                });
            } finally {
                vi.restoreAllMocks();
            }
        });

        it("colors a code block in its language, or in the one its code reads as", async () => {
            await ensureShareHighlighting();
            const source = `<t t-name="x"></t>`;
            const html = "&lt;t t-name=&quot;x&quot;&gt;&lt;/t&gt;";
            // `text-x-cobol` is not enabled by default, and Trilium never saves `xml`.
            const languages = [
                "text-x-python", "text-plain", "text-x-cobol", "text-x-trilium-auto", "xml"
            ];
            const blocks = getCodeBlocks(getContent(buildShareNote({
                content: [
                    ...languages.map((name) =>
                        `<pre><code class="language-${name}">${html}</code></pre>`),
                    `<pre><code>${html}</code></pre>`,
                    `<pre><code>Just words.</code></pre>`
                ].join("")
            })));

            expect(blocks.map((code) => code.text))
                .toEqual([ ...Array.from({ length: 6 }, () => source), "Just words." ]);
            const [ python, plain, cobol, ...detected ] = blocks.map(getColoredTokens);
            expect(python).toContain(`"x"`);
            expect(python).not.toContain("t-name");
            expect([ plain, cobol ]).toEqual([ [], [] ]);
            const xml = expect.arrayContaining([ "t-name", `"x"` ]);
            expect(detected).toEqual([ xml, xml, xml, [] ]);
        });

        it("keeps the links and icons in code that no language colors", async () => {
            await ensureShareHighlighting();
            const html = `a <a href="https://example.com/">b</a><br>c`;
            const languages = [ "text-plain", "text-x-cobol", "text-x-python" ];
            const note = buildShareNote({
                content: languages.map((name) =>
                    `<pre><code class="language-${name}">${html}</code></pre>`).join("")
                    + `<pre><code class="language-text-plain">a<br>b</code></pre>`
            });
            mockOptions({ codeBlockLineNumbers: "true" });
            let blocks: HTMLElement[];
            try {
                blocks = getCodeBlocks(getContent(note));
            } finally {
                vi.restoreAllMocks();
            }
            const [ plain, cobol, python, lines ] = blocks;

            for (const code of [ plain, cobol ]) {
                expect(code.innerHTML).toBe(html);
                expect(code.parentNode?.getAttribute("class"))
                    .toBe("code-preview code-preview-no-line-numbers code-block-preview");
            }
            expect(python.querySelector("a") === null).toBe(true);
            expect(python.text).toBe("a b\nc");
            // A line break is no content to keep.
            expect(lines.querySelectorAll(".code-preview-line").map((line) => line.text))
                .toEqual([ "a", "b" ]);
        });

        it("renders an embedded code note with CodeMirror, in its own language", async () => {
            await ensureShareHighlighting();
            buildShareNotes([
                {
                    id: "pycode", type: "code", mime: "text/x-python",
                    content: `x = "<t t-name='x'>"`
                }
            ]);
            const note = buildShareNote({
                content: '<section class="include-note" data-note-id="pycode" '
                    + 'data-box-size="medium">&nbsp;</section>'
            });

            const result = getContent(note);
            if (typeof result.content !== "string") throw new Error("expected string content");
            const code = parse(result.content, { blockTextElements: {} })
                .querySelector("pre.code-preview > code.code-preview-content");
            expect(code?.text).toBe(`x = "<t t-name='x'>"`);
            expect(code?.querySelectorAll("span:not(.code-preview-line)")
                .map((token) => token.getAttribute("class")))
                .toEqual(expect.arrayContaining([ expect.stringMatching(/^l\d+ d\d+$/) ]));
            expect(code?.parentNode?.classList.contains("code-block-preview")).toBe(false);
        });

        it("numbers the lines of a code embed as it sets, else by the option", async () => {
            await ensureShareHighlighting();
            buildShareNotes([
                { id: "pylines", type: "code", mime: "text/x-python", content: "x = 1" }
            ]);
            const hasLineNumbers = (attributes: string) => {
                const result = getContent(buildShareNote({
                    content: `<section class="include-note" data-note-id="pylines"${attributes}>`
                        + "&nbsp;</section>"
                }));
                if (typeof result.content !== "string") throw new Error("expected string content");
                const preview = parse(result.content).querySelector("pre.code-preview");
                if (!preview) throw new Error("expected a code preview");
                return !preview.classList.contains("code-preview-no-line-numbers");
            };

            expect(hasLineNumbers("")).toBe(true);
            expect(hasLineNumbers(' data-code-line-numbers="true"')).toBe(true);
            expect(hasLineNumbers(' data-code-line-numbers="false"')).toBe(false);
            mockOptions({ codeLineNumbersEnabled: "false" });
            try {
                expect(hasLineNumbers("")).toBe(false);
                expect(hasLineNumbers(' data-code-line-numbers="true"')).toBe(true);
            } finally {
                vi.restoreAllMocks();
            }
        });

        it("renders a picture as an image, a drawing as its picture, others as a download", () => {
            const embed = (id: string) =>
                `<section class="include-note" data-attachment-id="${id}">&nbsp;</section>`;
            const drawing = {
                role: "file", mime: CANVAS_ATTACHMENT_MIME, title: "Canvas.excalidraw"
            };
            const picture = (id: string) =>
                ({ id: `${id}Picture`, role: "image", mime: "image/svg+xml", title: `${id}.svg` });
            const note = buildShareNote({
                content: embed("embedPic1") + embed("embedPdf1") + embed("embedGone")
                    + embed("embedDraw1") + embed("embedDraw2") + embed("embedDraw3"),
                attachments: [
                    { id: "embedPic1", role: "image", mime: "image/png", title: "my photo.png" },
                    { id: "embedPdf1", role: "file", mime: "application/pdf", title: "report.pdf" },
                    { id: "embedDraw1", ...drawing },
                    picture("embedDraw1"),
                    { id: "embedDraw2", ...drawing },
                    { id: "embedDraw3", ...drawing },
                    picture("embedDraw3")
                ]
            });
            const setDrawingContent = (id: string, content: object) => {
                const attachment = shaca.getAttachment(id);
                if (!attachment) throw new Error(`No attachment ${id}`);
                attachment.getContent = () => JSON.stringify(content);
            };
            // The picture of a drawing saved with a frame shows the frame, 900 pixels wide here.
            setDrawingContent("embedDraw1", {
                elements: [], frame: { x: 10, y: 20, width: 600, height: 300, scale: 1.5 }
            });
            setDrawingContent("embedDraw3", { elements: [] });

            const content = getContent(note).content as string;

            const src = "api/attachments/embedPic1/image/my%20photo.png";
            expect(content).toContain(`<section class="include-note" data-attachment-id="embedPic1">`
                + `<img src="${src}" alt="my photo.png"></section>`);
            expect(content).toContain(
                `<section class="include-note" data-attachment-id="embedDraw1">`
                + `<div class="canvas-drawing-box" style="--canvas-drawing-natural-width:900px">`
                + `<img class="canvas-drawing-picture" `
                + `src="api/attachments/embedDraw1Picture/image/embedDraw1.svg" `
                + `alt="Canvas.excalidraw"></div></section>`);
            expect(content).toContain(
                `<section class="include-note" data-attachment-id="embedDraw2">`
                + `<a class="reference-link attachment-link role-file" `
                + `href="api/attachments/embedDraw2/download">`);
            expect(content).toContain(
                `<section class="include-note" data-attachment-id="embedDraw3">`
                + `<img src="api/attachments/embedDraw3Picture/image/embedDraw3.svg" `
                + `alt="Canvas.excalidraw"></section>`);
            expect(content).toContain(`<section class="include-note" data-attachment-id="embedPdf1">`
                + `<a class="reference-link attachment-link role-file"`);
            expect(content).toContain(`href="api/attachments/embedPdf1/download"`);
            expect(content).toContain("report.pdf");
            expect(content).not.toContain("embedGone");
        });

        it("plays an embedded video or audio file, and an included video note", () => {
            const embed = (attribute: string) =>
                `<figure class="include-note" ${attribute}>&nbsp;</figure>`;
            buildShareNote({
                id: "clipNote1", type: "file", mime: "video/webm", title: "Clip", content: ""
            });
            const note = buildShareNote({
                content: embed(`data-attachment-id="mediaVid1"`)
                    + embed(`data-attachment-id="mediaAud1"`)
                    + embed(`data-note-id="clipNote1"`),
                attachments: [
                    { id: "mediaVid1", role: "file", mime: "video/mp4", title: "a \"clip\".mp4" },
                    { id: "mediaAud1", role: "file", mime: "audio/mpeg", title: "song.mp3" }
                ]
            });

            const html = getContent(note).content as string;
            const document = parse(html);

            const players = document.querySelectorAll(".include-note > .media-player")
                .map((player) => [
                    player.tagName, player.getAttribute("src"), player.getAttribute("aria-label"),
                    player.hasAttribute("controls"), player.getAttribute("preload"),
                    player.hasAttribute("playsinline")
                ]);
            expect(players).toEqual([
                [ "VIDEO", "api/attachments/mediaVid1/download", "a \"clip\".mp4", true,
                    "metadata", true ],
                [ "AUDIO", "api/attachments/mediaAud1/download", "song.mp3", true,
                    "metadata", false ],
                [ "VIDEO", "api/notes/clipNote1/view", "Clip", true, "metadata", true ]
            ]);
        });

        it("shows an Expandable embed closed, under its title, with the caption after it", () => {
            buildShareNote({ id: "foldNote1", title: "Folded <note>", content: "<h2>Inside</h2>" });
            const note = buildShareNote({
                content: `<figure class="include-note" data-attachment-id="foldVid1"`
                    + ` data-box-size="expandable">&nbsp;<figcaption>A clip</figcaption></figure>`
                    + `<figure class="include-note" data-note-id="foldNote1"`
                    + ` data-box-size="expandable">&nbsp;</figure>`
                    + `<figure class="include-note" data-note-id="foldNote1">&nbsp;</figure>`,
                attachments: [
                    { id: "foldVid1", role: "file", mime: "video/mp4", title: "clip.mp4" }
                ]
            });

            const document = parse(getContent(note).content as string);

            const [ video, folded, open ] = document.querySelectorAll("figure.include-note");
            expect(video.childNodes.map((child) => (child as HTMLElement).tagName))
                .toEqual([ "DETAILS", "FIGCAPTION" ]);
            const summary = (details: HTMLElement) => {
                const element = details.querySelector("details.include-note-expandable > summary");
                return [
                    element?.querySelectorAll(".tn-icon").map((icon) => icon.getAttribute("class")),
                    element?.text
                ];
            };
            expect(summary(video)).toEqual([
                [ "tn-icon bx bx-chevron-right", "tn-icon bx bx-video" ], "clip.mp4"
            ]);
            expect(video.querySelector("details > video.media-player") !== null).toBe(true);
            expect(video.querySelector("details")?.hasAttribute("open")).toBe(false);
            expect(summary(folded)).toEqual([
                [ "tn-icon bx bx-chevron-right", "tn-icon bx bx-note" ], "Folded <note>"
            ]);
            expect(folded.querySelector("details > h2")?.text).toBe("Inside");
            expect(open.querySelector("details") === null).toBe(true);
            expect(open.querySelector("h2")?.text).toBe("Inside");

            const page = preparePageContent(document.toString(), {
                imageAlt: "", headingLinkLabel: ""
            });
            expect(page.headings.map(({ slug }) => slug)).toEqual([ "inside-1" ]);
            const pageDocument = parse(page.content);
            expect(pageDocument.querySelectorAll("h2").map((heading) => [
                heading.id, heading.querySelector(".toc-anchor") !== null
            ])).toEqual([ [ "inside", false ], [ "inside-1", true ] ]);
        });

        it("shows all of a drawing whose frame cannot be read, and logs it", () => {
            const drawing = (id: string) => [
                { id, role: "file", mime: CANVAS_ATTACHMENT_MIME, title: "Canvas.excalidraw" },
                { id: `${id}Picture`, role: "image", mime: "image/svg+xml", title: `${id}.svg` }
            ];
            const ids = [ "brokenDraw1", "emptyDraw1" ];
            const note = buildShareNote({
                content: ids.map((id) =>
                    `<section class="include-note" data-attachment-id="${id}">&nbsp;</section>`)
                    .join(""),
                attachments: ids.flatMap(drawing)
            });
            const setDrawingContent = (id: string, content: string | undefined) => {
                const attachment = shaca.getAttachment(id);
                if (!attachment) throw new Error(`No attachment ${id}`);
                attachment.getContent = () => content;
            };
            setDrawingContent("brokenDraw1", "{ not JSON");
            setDrawingContent("emptyDraw1", undefined);
            const logError = vi.spyOn(getLog(), "error").mockImplementation(() => {});

            try {
                const content = getContent(note).content as string;

                expect(content).not.toContain("canvas-drawing-box");
                for (const id of ids) {
                    expect(content)
                        .toContain(`<img src="api/attachments/${id}Picture/image/${id}.svg"`);
                }
                expect(logError.mock.calls.map(([ message ]) => String(message).split(":")[0]))
                    .toEqual(ids.map((id) =>
                        `Cannot read the frame of the canvas drawing '${id}'`));
            } finally {
                vi.restoreAllMocks();
            }
        });

        describe("Reference links", () => {
            it("handles attachment link", () => {
                const content = trimIndentation`\
                    <h1>Test</h1>
                    <p>
                        <a class="reference-link" href="#root/iwTmeWnqBG5Q?viewMode=attachments&amp;attachmentId=q14s2Id7V6pp">
                            5863845791835102555.mp4
                        </a>
                        &nbsp;
                    </p>
                `;
                const note = buildShareNote({
                    content,
                    attachments: [ { id: "q14s2Id7V6pp", title: "5863845791835102555.mp4" } ]
                });
                const result = getContent(note);
                expect(result.content).toStrictEqual(trimIndentation`\
                    <h1>Test</h1>
                    <p>
                        <a class="reference-link attachment-link role-file" href="api/attachments/q14s2Id7V6pp/download"><span><span class="tn-icon bx bx-download"></span>5863845791835102555.mp4</span></a>
                        &nbsp;
                    </p>
                `);
            });

            it("handles protected notes", () => {
                buildShareNote({
                    id: "MSkxxCFbBsYP",
                    title: "Foo",
                    isProtected: true
                });
                const note = buildShareNote({
                    id: "note",
                    content: trimIndentation`\
                        <p>
                            <a class="reference-link" href="#root/zaIItd4TM5Ly/MSkxxCFbBsYP">
                                Foo
                            </a>
                        </p>
                    `
                });
                const result = getContent(note);
                expect(result.content).toStrictEqual(trimIndentation`\
                    <p>
                        <a class="reference-link type-text" href="./MSkxxCFbBsYP">[protected]</a>
                    </p>
                `);
            });

            it("handles missing notes", () => {
                const note = buildShareNote({
                    id: "note",
                    content: trimIndentation`\
                        <p>
                            <a class="reference-link" href="#root/zaIItd4TM5Ly/AsKxyCFbBsYp">
                                Foo
                            </a>
                        </p>
                    `
                });
                const result = getContent(note);
                const content = (result.content as string).replaceAll(/\s/g, "");
                expect(content).toStrictEqual("<p>Foo</p>");
            });

            it("shows a link to a heading of the note it is in as the text of the heading", () => {
                const note = buildShareNote({
                    id: "headingLink1",
                    content: `<h2 data-trilium-block-id="h">Lists &amp;\n  <em>more</em>`
                        + `<a class="reference-link" href="#root/headingLink1?block=h">Intro</a></h2>`
                        + `<p><a class="reference-link" href="#root/headingLink1?block=h">a</a>`
                        + `<a class="reference-link" href="#root/headingLink1?block=p">b</a>`
                        + `<a class="reference-link" href="#root/headingLink1?block=gone">c</a>`
                        + `<a class="reference-link" href="#root/headingLink1">d</a></p>`
                        + `<p data-trilium-block-id="p">Text</p>`
                });

                const content = getContent(note).content as string;

                expect(content).toContain(`<a class="reference-link type-text"`
                    + ` href="./headingLink1?block=h"><span>Lists &amp; more</span></a>`);
                // A link to another block, to one that is gone or to the whole note shows the note.
                expect(content.match(/<span class="tn-icon bx bx-note"><\/span>/g)).toHaveLength(3);
            });

            it("names a heading without text, inside an included note too", () => {
                buildShareNote({
                    id: "includedHead",
                    title: "Included",
                    content: `<h2 data-trilium-block-id="i">Inner heading</h2>`
                        + `<p><a class="reference-link" href="#root/includedHead?block=i">x</a></p>`
                });
                const note = buildShareNote({
                    id: "emptyHeading",
                    content: `<h2 data-trilium-block-id="e"> </h2>`
                        + `<p><a class="reference-link" href="#root/emptyHeading?block=e">x</a></p>`
                        + `<section class="include-note" data-note-id="includedHead"></section>`
                });

                const links = parse(String(getContent(note).content)).querySelectorAll("a");
                expect(links.map((link) => link.innerHTML)).toStrictEqual([
                    `<span>${t("content_renderer.untitled-block")}</span>`,
                    "<span>Inner heading</span>"
                ]);
            });

            it("does not treat an external URL's query string as a note ID", () => {
                const target = buildShareNote({ id: "extIdTarget1", title: "Target" });
                const href = `https://example.com/${target.noteId}?x=1`;
                const note = buildShareNote({
                    id: "note",
                    content: `<p><a class="reference-link" href="${href}">text</a></p>`
                });
                const result = getContent(note);
                expect(result.content).toStrictEqual("<p>text</p>");
            });

            it("properly escapes note title", () => {
                buildShareNote({
                    id: "MSkxxCFbBsYP",
                    title: "The quick <strong>brown</strong> fox"
                });
                const note = buildShareNote({
                    id: "note",
                    content: trimIndentation`\
                        <p>
                            <a class="reference-link" href="#root/zaIItd4TM5Ly/MSkxxCFbBsYP">
                            Hi
                            </a>
                        </p>
                    `
                });
                const result = getContent(note);
                expect(result.content).toStrictEqual(trimIndentation`\
                    <p>
                        <a class="reference-link type-text" href="./MSkxxCFbBsYP"><span><span class="tn-icon bx bx-note"></span>The quick &lt;strong&gt;brown&lt;/strong&gt; fox</span></a>
                    </p>
                `);
            });

            it("keeps a reference link whose target has a shareAlias or shareExternalLink", () => {
                buildShareNote({ id: "aliasTarget01", title: "Linux", "#shareAlias": "linux" });
                buildShareNote({
                    id: "extTarget0001",
                    title: "Ext",
                    "#shareExternalLink": "https://example.com/some/page"
                });
                const note = buildShareNote({
                    id: "note",
                    content: trimIndentation`\
                        <p>
                            <a class="reference-link" href="#root/zaIItd4TM5Ly/aliasTarget01">
                                Old title
                            </a>
                            <a class="reference-link" href="#root/extTarget0001?viewMode=source">
                                Old
                            </a>
                        </p>
                    `
                });
                const result = getContent(note);
                const links = parse(String(result.content)).querySelectorAll("a.reference-link");
                expect(links).toHaveLength(2);

                const [ aliasLink, externalLink ] = links;
                expect(aliasLink.getAttribute("href")).toBe("./linux");
                expect(aliasLink.classList.contains("type-text")).toBe(true);
                expect(aliasLink.querySelector("span.tn-icon")).not.toBeNull();
                expect(aliasLink.text).toBe("Linux");

                expect(externalLink.getAttribute("href")).toBe("https://example.com/some/page");
                expect(externalLink.getAttribute("target")).toBe("_blank");
                expect(externalLink.getAttribute("rel")).toBe("noopener noreferrer");
                expect(externalLink.text).toBe("Ext");
            });

            it("keeps the blocks that a link points at, inside an included note too", () => {
                buildShareNote({ id: "blockTarget1", title: "Target" });
                buildShareNote({
                    id: "extBlocks001",
                    title: "Ext",
                    "#shareExternalLink": "https://example.com/page"
                });
                buildShareNote({
                    id: "includedNote",
                    content: "<p><a class=\"reference-link\" href=\"#root/blockTarget1?block=c\">"
                        + "Old</a></p>"
                });
                const note = buildShareNote({
                    id: "note",
                    content: "<p><a href=\"#root/x/blockTarget1?block=a:b%20c\">range</a>"
                        + "<a href=\"#root/extBlocks001?block=a\">ext</a>"
                        + "<a href=\"#root/blockTarget1?viewMode=source\">plain</a></p>"
                        + "<section class=\"include-note\" data-note-id=\"includedNote\"></section>"
                });

                const links = parse(String(getContent(note).content)).querySelectorAll("a");
                expect(links.map((link) => [ link.getAttribute("href"), link.text ])).toEqual([
                    [ "./blockTarget1?block=a:b%20c", "range" ],
                    [ "https://example.com/page", "ext" ],
                    [ "./blockTarget1", "plain" ],
                    [ "./blockTarget1?block=c", "Target" ]
                ]);
            });

            it("links a note with either external link label out, as the navigation does", () => {
                buildShareNote({
                    "id": "legacyExt0001",
                    "title": "Legacy",
                    "#shareExternal": "https://example.com/legacy"
                });
                buildShareNote({
                    "id": "spacedExt0001",
                    "title": "Spaced",
                    "#shareExternalLink": "   ",
                    "#shareExternal": " https://example.com/spaced "
                });
                const note = buildShareNote({
                    id: "note",
                    content: `<p><a href="#root/legacyExt0001">Legacy</a>`
                        + ` <a href="#root/spacedExt0001">Spaced</a></p>`
                });

                const links = parse(String(getContent(note).content)).querySelectorAll("a");

                expect(links.map((link) => link.getAttribute("href")))
                    .toStrictEqual([ "https://example.com/legacy", "https://example.com/spaced" ]);
                for (const link of links) {
                    expect(link.getAttribute("target")).toBe("_blank");
                    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
                }
            });

            it("shows the title of an attachment as text", () => {
                const href = "#root/note?viewMode=attachments&amp;attachmentId=markupTitle1";
                const note = buildShareNote({
                    id: "note",
                    content: `<p><a href="${href}">report</a></p>`
                        + `<p><a class="reference-link" href="${href}">report</a></p>`,
                    attachments: [ {
                        id: "markupTitle1", title: "Q&A <img src=x onerror=alert(1)>.pdf"
                    } ]
                });

                const document = parse(getContent(note).content as string);

                const links = document.querySelectorAll("a.attachment-link");
                expect(links.map((link) => ({
                    text: link.text, images: link.querySelectorAll("img").length
                }))).toEqual([
                    { text: "Q&A <img src=x onerror=alert(1)>.pdf", images: 0 },
                    { text: "Q&A <img src=x onerror=alert(1)>.pdf", images: 0 }
                ]);
            });

            it("replaces a reference link to a missing attachment with its text", () => {
                buildShareNote({ id: "attachOwner01", title: "Owner" });
                const href = "#root/attachOwner01?viewMode=attachments&amp;attachmentId=missing01";
                const note = buildShareNote({
                    id: "note",
                    content: `<p><a class="reference-link" href="${href}">clip.mp4</a></p>`
                });
                const result = getContent(note);
                expect(result.content).toStrictEqual("<p>clip.mp4</p>");
            });
        });
    });

    describe("Blocks and links", () => {
        it("shows a shared excerpt of a rule or an empty paragraph alone, as a note of one", () => {
            buildShareNote({
                id: "ruleSource01",
                content: `<p>Before</p><hr data-trilium-block-id="rule">`
                    + `<p data-trilium-block-id="gap">&nbsp;</p><p>After</p>`
            });
            const excerpt = (block: string) => `<figure class="include-note"`
                + ` data-note-id="ruleSource01" data-block="${block}"></figure>`;
            const host = buildShareNote({ content: excerpt("rule") + excerpt("gap") });

            const [ rule, gap ] = parse(String(getContent(host).content))
                .querySelectorAll("figure.include-note");
            expect(rule.innerHTML).toBe(`<hr data-trilium-block-id="rule">`);
            expect(gap.innerHTML).toBe(`<p data-trilium-block-id="gap">&nbsp;</p>`);

            const loneRule = `<hr data-trilium-block-id="r">`;
            expect(getContent(buildShareNote({ content: loneRule })))
                .toMatchObject({ isEmpty: false, content: loneRule });
            expect(getContent(buildShareNote({ content: "<p>&nbsp;</p><hr>" })).isEmpty).toBe(true);
            const page = parse(String(renderNoteContent(buildSitePage({ content: loneRule }))));
            expect(page.querySelector("#content hr[data-trilium-block-id]") !== null).toBe(true);
        });

        it("keeps the block ID of an embed shown as a link or as a placeholder", () => {
            buildShareNote({ id: "asLinkNote01", title: "Compact", content: "<p>x</p>" });
            buildShareNote({ id: "lockedNote01", content: "<p>y</p>", "#shareCredentials": "a:b" });
            const embed = (attributes: string, blockId: string) => `<figure class="include-note"`
                + ` ${attributes} data-trilium-block-id="${blockId}"></figure>`;
            const note = buildShareNote({
                content: embed(`data-note-id="asLinkNote01" data-box-size="compact"`, "asLink")
                    + embed(`data-note-id="lockedNote01"`, "locked")
                    + embed(`data-attachment-id="asLinkFile01" data-box-size="compact"`, "file"),
                attachments: [
                    { id: "asLinkFile01", role: "file", mime: "application/pdf", title: "a.pdf" }
                ]
            });

            const document = parse(String(getContent(note, {
                canAccessEmbed: (embedded) => embedded.getCredentials().length === 0
            }).content));
            expect([ "asLink", "locked", "file" ].map((id) =>
                document.querySelector(`[data-trilium-block-id="${id}"]`)?.tagName))
                .toEqual([ "A", "P", "A" ]);
        });

        it("links a bookmark of another note as a fragment of its page", () => {
            buildShareNote({ id: "markTarget01", title: "Target" });
            const note = buildShareNote({
                content: `<p><a href="#root/markTarget01?bookmark=Set%20up">a</a>`
                    + `<a class="reference-link" href="#root/markTarget01?block=b&amp;bookmark=c">`
                    + `b</a></p>`
            });

            const links = parse(String(getContent(note).content)).querySelectorAll("a");
            expect(links.map((link) => link.getAttribute("href")))
                .toEqual([ "./markTarget01#Set%20up", "./markTarget01?block=b#c" ]);
        });

        it("labels a link to a heading of another note with the heading, read once a page", () => {
            const target = buildShareNote({
                id: "headTarget01",
                title: "Manual",
                content: `<h2 data-trilium-block-id="h">Install</h2>`
                    + `<p data-trilium-block-id="p">Text</p>`
            });
            buildShareNote({
                id: "headLocked01",
                title: "Locked",
                content: `<h2 data-trilium-block-id="h">Secret</h2>`,
                "#shareCredentials": "a:b"
            });
            const readTarget = vi.spyOn(target, "getContent");
            const links = [ "headTarget01?block=h", "headTarget01?block=h", "headTarget01?block=p",
                "headLocked01?block=h" ].map((target) =>
                `<a class="reference-link" href="#root/${target}">x</a>`);
            const note = buildShareNote({ content: `<p>${links.join("")}</p>` });

            const content = getContent(note, {
                canAccessEmbed: (linked) => linked.getCredentials().length === 0
            }).content;
            expect(parse(String(content)).querySelectorAll("a").map((anchor) => anchor.text))
                .toEqual([ "Manual - Install", "Manual - Install", "Manual", "Locked" ]);
            expect(readTarget).toHaveBeenCalledTimes(1);
        });

        it("labels a link to a heading in the static export, which reads notes from becca", () => {
            buildNote({
                id: "exportHeading",
                title: "Manual",
                content: `<h2 data-trilium-block-id="h">Install</h2>`
            });
            const host = buildNote({
                id: "exportLinker",
                content: `<p><a class="reference-link" href="#root/exportHeading?block=h">x</a></p>`
            });

            expect(parse(String(getContent(host).content)).querySelector("a")?.text)
                .toBe("Manual - Install");
        });
    });

    describe("Markdown note", () => {
        it("renders each Markdown MIME type as Markdown, and an excerpt of it", () => {
            for (const mime of [ "text/x-markdown", "text/markdown", "text/x-gfm" ]) {
                const id = `md${mime.replace(/\W/g, "")}`;
                const note = buildShareNote({
                    id,
                    type: "code",
                    mime,
                    content: `Intro\n\n<p data-trilium-block-id="kept">Kept</p>\n\nOutro\n`
                });
                expect(String(getContent(note).content)).toContain("<p>Intro</p>");

                const host = buildShareNote({
                    content: `<figure class="include-note" data-note-id="${id}" data-block="kept"`
                        + ` data-box-size="full"></figure>`
                });
                const excerpt = parse(String(getContent(host).content)).querySelector("figure");
                expect(excerpt?.innerHTML).toBe(`<p data-trilium-block-id="kept">Kept</p>`);
            }
        });

        it("renders the embeds and reference links of a Markdown note as a text note does", () => {
            buildShareNote({
                id: "mdGuide0001",
                title: "Guide",
                type: "code",
                mime: "text/x-markdown",
                content: `<h2 data-trilium-block-id="setup">Set up</h2>\n\n`
                    + `<p data-trilium-block-id="step">Install it.</p>\n\nOutro\n`
            });
            buildShareNote({ id: "mdIncluded1", content: "<p>Included body</p>" });
            const excerpt = `<figure class="include-note" data-note-id="mdGuide0001"`
                + ` data-block="step" data-box-size="full"></figure>`;
            const markdownHost = buildShareNote({
                type: "code",
                mime: "text/x-markdown",
                content: `${excerpt}\n\n<figure class="include-note" data-note-id="mdIncluded1"`
                    + ` data-box-size="full"></figure>\n\n`
                    + `See [[mdGuide0001?block=setup]], [[mdGuide0001]] and [[mdMissing01]], `
                    + `<a class="reference-link" href="./mdGuide0001?block=setup">x</a>.\n`
            });
            const textHost = buildShareNote({ content: excerpt });
            vi.spyOn(getLog(), "error").mockImplementation(() => {});

            try {
                const markdown = parse(String(getContent(markdownHost).content));
                const [ markdownExcerpt, included ] = markdown.querySelectorAll("figure");
                expect(markdownExcerpt.innerHTML)
                    .toBe(`<p data-trilium-block-id="step">Install it.</p>`);
                const text = parse(String(getContent(textHost).content));
                expect(text.querySelector("figure")?.innerHTML).toBe(markdownExcerpt.innerHTML);
                expect(included.text).toBe("Included body");
                const paragraph = markdown.querySelectorAll("p").at(-1);
                expect(paragraph?.querySelectorAll("a").map((link) =>
                    [ link.getAttribute("href"), link.text ])).toEqual([
                    [ "./mdGuide0001?block=setup", "Guide - Set up" ],
                    [ "./mdGuide0001", "Guide" ],
                    [ "./mdGuide0001?block=setup", "Guide - Set up" ]
                ]);
                expect(paragraph?.text)
                    .toBe("See Guide - Set up, Guide and mdMissing01, Guide - Set up.");
            } finally {
                vi.restoreAllMocks();
            }
        });
    });

    describe("Link previews", () => {
        const FAVICON = "data:image/png;base64,AAA";

        it("renders a card, showing the stored favicon beside the site name", () => {
            const note = buildShareNote({
                content: `<section class="link-embed" data-url="https://example.com/page" data-embed-type="opengraph"`
                    + ` data-title="A title" data-description="A description" data-site-name="Example"`
                    + ` data-favicon="${FAVICON}" data-image="data:image/jpeg;base64,BBB"></section>`
            });

            const content = String(getContent(note).content);
            expect(content).toContain(`<div class="link-embed-card-url">`
                + `<img class="link-embed-mention-favicon" src="${FAVICON}" alt="" loading="lazy" draggable="false" width="16" height="16">`
                + `<span>Example</span></div>`);
        });

        it("shows the site name alone when the site has no favicon", () => {
            const note = buildShareNote({
                content: `<section class="link-embed" data-url="https://example.com/page" data-embed-type="opengraph" data-title="A title"></section>`
            });

            const content = String(getContent(note).content);
            expect(content).toContain(`<div class="link-embed-card-url"><span>example.com</span></div>`);
        });

        it("renders a video as a click-to-play facade, without contacting YouTube", () => {
            const note = buildShareNote({
                content: `<section class="link-embed" data-url="https://www.youtube.com/watch?v=dQw4w9WgXcQ"`
                    + ` data-embed-type="youtube" data-title="A video" data-image="data:image/jpeg;base64,BBB"></section>`
            });

            const content = String(getContent(note).content);
            // A visitor who merely reads the page sends nothing to YouTube: no iframe, just the
            // thumbnail already stored in the note. The theme's script swaps in the player on click.
            expect(content).not.toContain("<iframe");
            expect(content).not.toContain("youtube-nocookie.com");
            expect(content).toContain(`<button type="button" class="link-embed-video-facade" data-video-id="dQw4w9WgXcQ"`);
            expect(content).toContain(`<img class="link-embed-video-thumbnail" src="data:image/jpeg;base64,BBB"`);
        });

        it("renders a video or audio file as a facade that loads nothing, in its box", () => {
            const note = buildShareNote({
                content: `<section class="link-embed" data-url="https://example.com/clip.mp4"`
                    + ` data-embed-type="video" data-aspect-ratio="4/3" data-box-size="medium"></section>`
                    + `<section class="link-embed" data-url="https://example.com/song.mp3"`
                    + ` data-embed-type="audio"></section>`
            });

            const content = String(getContent(note).content);
            expect(content).not.toMatch(/<(video|audio)\b/);
            expect(content).toContain(`<button type="button" class="link-embed-video-facade"`
                + ` data-media-url="https://example.com/clip.mp4"`);
            expect(content).toContain(`<button type="button" class="link-embed-audio-facade"`
                + ` data-media-url="https://example.com/song.mp3"`);
            const sections = parse(content).querySelectorAll("section");
            expect(sections.map((section) => [ section.getAttribute("data-box-size"), section.getAttribute("style") ]))
                .toEqual([ [ "resizable", `--video-aspect-ratio:${4 / 3}` ], [ "compact", undefined ] ]);
        });

        it("renders a video at Compact as a mention: its title row alone, no player", () => {
            const note = buildShareNote({
                content: `<section class="link-embed" data-url="https://example.com/clip.mp4"`
                    + ` data-embed-type="video" data-box-size="compact"></section>`
                    + `<section class="link-embed" data-url="https://example.com/song.mp3"`
                    + ` data-embed-type="audio" data-box-size="compact"></section>`
            });

            const sections = parse(String(getContent(note).content)).querySelectorAll("section");
            expect(sections.map((section) => [
                section.getAttribute("data-box-size"),
                section.querySelector("a.link-embed-mention") !== null,
                section.querySelector(".link-embed-audio-facade") !== null
            ])).toEqual([ [ "compact", true, false ], [ "compact", false, true ] ]);
        });

        it("gives a video the box size and the shape that the app draws it with", () => {
            const video = `<section class="link-embed" data-url="https://www.youtube.com/watch?v=dQw4w9WgXcQ"`
                + ` data-embed-type="youtube"`;
            const note = buildShareNote({
                content: `<p>Videos</p>`
                    + `${video} data-aspect-ratio="9/16" data-box-size="resizable" style="--include-note-width:11.3em;"></section>`
                    + `${video}></section>`
                    + `${video} data-aspect-ratio="9/16"></section>`
            });

            const sections = parse(String(getContent(note).content)).querySelectorAll("section");
            expect(sections.map((section) => [ section.getAttribute("data-box-size"), section.getAttribute("style") ]))
                .toEqual([
                    [ "resizable", "--include-note-width:11.3em;--video-aspect-ratio:0.5625" ],
                    [ "full", undefined ],
                    [ "full", "--video-aspect-ratio:0.5625" ]
                ]);
        });

        it("places a video saved with a caption by the figure that holds both", () => {
            const video = `<section class="link-embed"`
                + ` data-url="https://www.youtube.com/watch?v=dQw4w9WgXcQ"`
                + ` data-embed-type="youtube"`;
            const captioned = (section: string) => `<figure class="captioned-content-embed">`
                + `${section}&nbsp;</section><figcaption>A caption</figcaption></figure>`;
            const note = buildShareNote({
                content: captioned(`${video} style="--include-note-width:30em;"`
                    + ` data-box-size="resizable" data-position="wrap-right">`)
                    + captioned(`${video}>`)
            });

            const figures = parse(String(getContent(note).content)).querySelectorAll("figure");
            const box = (element: ReturnType<typeof parse> | null | undefined) => [
                "style", "data-box-size", "data-position"
            ].map((name) => element?.getAttribute(name));
            expect(figures.map((figure) => [
                box(figure), box(figure.querySelector("section.link-embed"))
            ])).toEqual([
                [
                    [ "--include-note-width:30em;", "resizable", "wrap-right" ],
                    [ undefined, undefined, undefined ]
                ],
                [ [ undefined, "full", undefined ], [ undefined, undefined, undefined ] ]
            ]);
            expect(figures[0]?.querySelector(".link-embed-video-facade")).not.toBeNull();
            expect(figures[0]?.querySelector("figcaption")?.textContent).toBe("A caption");
        });

        it("neuters a hostile scheme in the stored URL, on a page served to anyone", () => {
            // `data-*` values pass through the save-time sanitizer verbatim, so a note that arrives
            // by import, ETAPI or sync can carry `data-url="javascript:…"`. It must not become a
            // live link on the public share page.
            const note = buildShareNote({
                content: `<section class="link-embed" data-url="javascript:alert(document.cookie)" data-embed-type="opengraph" data-title="Evil"></section>`
                    + `<p><span class="link-mention" data-url="javascript:alert(1)" data-title="Evil"></span></p>`
            });

            const content = String(getContent(note).content);
            // The element keeps its inert data-url attribute — nothing reads it on the shared page —
            // but no href points at the payload.
            expect(content).not.toContain(`href="javascript:`);
            expect(content).toContain(`<a class="link-embed-card" href="about:blank"`);
            expect(content).toContain(`<a class="link-embed-mention" href="about:blank"`);
        });

        it("keeps a stored attachment reference, which is served from this instance", () => {
            const note = buildShareNote({
                content: `<section class="link-embed" data-url="https://example.com/page" data-embed-type="opengraph"`
                    + ` data-title="A title" data-image="api/attachments/abc123/image/preview.png"></section>`
            });

            const content = String(getContent(note).content);
            expect(content).toContain(`<img class="link-embed-card-image" src="api/attachments/abc123/image/preview.png"`);
        });

        it("drops a remote favicon/image rather than have every visitor fetch it", () => {
            // Same route in as the hostile `data-url` above: `data-*` survives the sanitizer, so a
            // note from import, ETAPI or sync can name any URL here. An <img> needs no click, so
            // leaving it in place would announce every visitor to whoever it points at — and the
            // metadata pipeline only ever stores an inline image or an attachment, so a remote URL
            // is illegitimate by construction.
            const note = buildShareNote({
                content: `<section class="link-embed" data-url="https://example.com/page" data-embed-type="opengraph"`
                    + ` data-title="A title" data-favicon="http://169.254.169.254/latest/meta-data/"`
                    + ` data-image="https://tracker.test/pixel.gif"></section>`
                    + `<section class="link-embed" data-url="https://www.youtube.com/watch?v=dQw4w9WgXcQ"`
                    + ` data-embed-type="youtube" data-image="https://tracker.test/thumb.jpg"></section>`
                    + `<p><span class="link-mention" data-url="https://example.com/page" data-title="A title"`
                    + ` data-favicon="https://tracker.test/favicon.ico"></span></p>`
            });

            const content = String(getContent(note).content);
            // As with the hostile data-url above, the element keeps its inert attribute — no browser
            // fetches a `data-favicon` — but nothing reaches an `src`, which is what would be fetched.
            expect(content).not.toContain(`src="http://169.254.169.254`);
            expect(content).not.toContain(`src="https://tracker.test`);
            // Each sink degrades to what it already shows for a preview that has no such picture:
            // the card keeps a placeholder in the hole its cover would fill, the favicon simply goes.
            expect(content).not.toContain(`class="link-embed-mention-favicon"`);
            expect(content).toContain(`<a class="link-embed-mention" href="https://example.com/page" target="_blank" rel="noopener noreferrer">`
                + `<span class="link-embed-mention-title">A title</span></a>`);
            expect(content).toContain(`<div class="link-embed-card-image-placeholder">`);
            expect(content).not.toContain(`class="link-embed-video-thumbnail"`);
        });

        it("renders an inline mention with the same favicon markup", () => {
            const note = buildShareNote({
                content: `<p><span class="link-mention" data-url="https://example.com/page" data-title="A title" data-favicon="${FAVICON}"></span></p>`
            });

            const content = String(getContent(note).content);
            expect(content).toContain(`<img class="link-embed-mention-favicon" src="${FAVICON}" alt="" loading="lazy" draggable="false" width="16" height="16">`);
            expect(content).toContain(`<span class="link-embed-mention-title">A title</span>`);
        });
    });

    describe("Mermaid note", () => {
        it("shows the saved image and keeps the source for the share theme to draw", () => {
            const note = buildShareNote({
                id: "mermaidNote",
                type: "mermaid",
                mime: "text/vnd.mermaid",
                content: "graph TD; A-->B[<script>]"
            });
            const result = getContent(note);
            const root = parse(String(result.content));
            const container = root.querySelector("div.share-note-view > div.mermaid-note");

            expect(result.isAppView).toBe(true);
            expect(root.querySelector("div.share-note-view")?.getAttribute("data-note-id"))
                .toBe("mermaidNote");
            expect(container?.querySelector("img.mermaid-note-image")?.getAttribute("src"))
                .toMatch(/^api\/images\/mermaidNote\//);
            expect(container?.querySelector("details pre.mermaid-note-source")?.textContent)
                .toBe("graph TD; A-->B[<script>]");
            // The only script is the payload the app's view reads, which the browser never runs.
            const scripts = root.querySelectorAll("script");
            expect(scripts.map((script) => script.getAttribute("type"))).toEqual([ "application/json" ]);
            expect(JSON.parse(scripts[0].textContent).notes.map((row: { noteId: string }) => row.noteId))
                .toContain("mermaidNote");
        });
    });

    describe("Web view note", () => {
        const SANDBOX = "allow-same-origin allow-scripts allow-popups";

        /**
         * Renders a web view note and reads back the element the share page ends up with, so a test
         * can assert the whole of it — every attribute the browser sees, and nothing besides.
         */
        function renderWebViewNote(src?: string) {
            const note = buildShareNote({
                type: "webView",
                content: "",
                ...(src !== undefined ? { "#webViewSrc": src } : {})
            });
            const root = parse(String(getContent(note).content));
            return { root, frame: root.querySelector("iframe") };
        }

        it("renders a frame carrying the source URL, and nothing else", () => {
            const { root, frame } = renderWebViewNote("https://example.com/page");
            expect(root.childNodes.length).toBe(1);
            expect(frame?.rawTagName).toBe("iframe");
            expect(frame?.attributes).toStrictEqual({
                class: "webview",
                src: "https://example.com/page",
                sandbox: SANDBOX
            });
            expect(frame?.innerHTML).toBe("");
        });

        it("renders nothing at all when the note carries no source", () => {
            const { root, frame } = renderWebViewNote();
            expect(frame).toBeNull();
            expect(root.childNodes.length).toBe(0);
        });

        it("loads an absolute http(s) source URL, normalising only its scheme and host", () => {
            for (const [src, expected] of [
                ["https://example.com/page", "https://example.com/page"],
                ["http://example.com/a?b=1&c=2", "http://example.com/a?b=1&c=2"],
                ["HTTPS://Example.com/Page", "https://example.com/Page"]
            ]) {
                expect(renderWebViewNote(src).frame?.getAttribute("src")).toBe(expected);
            }
        });

        it("loads a source rooted at the site serving the page, unchanged", () => {
            // The user guide points its API reference pages at the Redoc and TypeDoc output the
            // docs build writes beside them, which is only ever reachable as a rooted path.
            for (const src of [
                "/rest-api/etapi/",
                "/script-api/frontend/interfaces/FNote.html"
            ]) {
                expect(renderWebViewNote(src).frame?.getAttribute("src")).toBe(src);
            }
        });

        it("renders nothing for a source URL a frame has no business loading", () => {
            // A web view frames a website or a page of this site, and the setup form only ever
            // writes an absolute URL. Anything else reaches the label by another route — a
            // hand-edited attribute, an import, ETAPI, a sync — and either cannot be framed at all
            // or leaves the site while looking rooted at it: the URL parser folds a backslash, and
            // strips a tab, into the second slash that starts an authority.
            for (const src of [
                "//example.com/protocol-relative",
                "/\\example.com/backslash",
                "/\t/example.com",
                "//[invalid-host",
                "./a",
                "relative/path",
                "mailto:a@b.com",
                "ftp://example.com/file",
                "javascript:alert(1)",
                "JaVaScRiPt:alert(1)",
                "data:text/html,<script>alert(1)</script>",
                "vbscript:msgbox",
                "not a url at all"
            ]) {
                const { root, frame } = renderWebViewNote(src);
                expect(frame).toBeNull();
                expect(root.childNodes.length).toBe(0);
            }
        });

        it("never lets a source URL add attributes of its own to the frame", () => {
            // Whatever the URL carries, it can only ever be read back as the frame's source: an
            // attribute value cannot end early and leave the rest of itself to be read as markup.
            for (const src of [
                `https://example.com/?a=" onload="alert(1)" data-x="`,
                `https://example.com/#" onload="alert(1)" data-x="`
            ]) {
                expect(Object.keys(renderWebViewNote(src).frame?.attributes ?? {})).toStrictEqual([
                    "class", "src", "sandbox"
                ]);
            }
        });
    });

    describe("renderCode", () => {
        it("identifies empty content", () => {
            const emptyResult: Result = {
                header: "",
                content: "   "
            };
            renderCode(emptyResult);
            expect(emptyResult.isEmpty).toBeTruthy();
        });

        it("identifies unsupported content type", () => {
            const emptyResult: Result = {
                header: "",
                content: Buffer.from("Hello world")
            };
            renderCode(emptyResult);
            expect(emptyResult.isEmpty).toBeTruthy();
        });

        it("escapes the code until ensureShareHighlighting() loads CodeMirror", async () => {
            // A fresh copy of the module, which no test has loaded CodeMirror into.
            vi.resetModules();
            const { renderCode: renderUnloaded, getContent: getUnloadedContent } =
                await import("./content_renderer.js");

            const result: Result = { header: "", content: "\tHello\nworld" };
            renderUnloaded(result);
            expect(result.isEmpty).toBeFalsy();
            expect(result.content).toBe("<pre><code>\tHello\nworld</code></pre>");

            const markup: Result = {
                header: "",
                content: `const x: Array<Map<string, number>> = a < b && c > d; // <div>`
            };
            renderUnloaded(markup, "application/typescript");
            expect(markup.content).toBe("<pre><code>"
                + "const x: Array&lt;Map&lt;string, number&gt;&gt; = a &lt; b &amp;&amp; c &gt; d; "
                + "// &lt;div&gt;</code></pre>");

            const block = `<pre><code class="language-text-x-python">x = 1</code></pre>`;
            expect(getUnloadedContent(buildShareNote({ content: block })).content).toBe(block);
        });

        it("renders a code note as CodeMirror shows it, with line numbers", async () => {
            await ensureShareHighlighting();
            const render = (content: string, mime?: string) => {
                const result: Result = { header: "", content };
                renderCode(result, mime);
                return parse(String(result.content), { blockTextElements: {} })
                    .querySelector("pre");
            };

            const python = render("def x():\n    return \"<a>\"", "text/x-python");
            expect(python?.getAttribute("class")).toBe("code-preview code-preview-wrap");
            expect([ "l", "d" ].map((key) => python?.getAttribute(`data-code-theme-${key}`)))
                .toEqual([ "vs-code-light", "vs-code-dark" ]);
            expect(python?.querySelectorAll(".code-preview-line").map((line) => line.text))
                .toEqual([ "def x():", "    return \"<a>\"" ]);
            expect(python?.querySelector(".code-preview-line span")?.getAttribute("class"))
                .toMatch(/^l\d+ d\d+$/);
            expect(python?.innerHTML).toContain("&lt;a&gt;");

            // No MIME type, and a language that is not enabled.
            for (const plain of [ render("x = 1"), render("x = 1", "text/x-cobol") ]) {
                expect(plain?.querySelectorAll(".code-preview-line span").length).toBe(0);
            }

            const long = render(new Array(600).fill("x = 1").join("\n"), "text/x-python");
            const lines = long?.querySelectorAll(".code-preview-line") ?? [];
            expect(lines.map((line) => line.querySelectorAll("span").length > 0))
                .toEqual(Array.from({ length: 600 }, (_, index) => index < 500));
        });

        it("wraps the lines by the `#wrapLines` label of the note, else by the option", async () => {
            await ensureShareHighlighting();
            const isWrapped = (note?: SNote) => {
                const result: Result = { header: "", content: "x" };
                renderCode(result, "text/plain", note);
                return String(result.content)
                    .startsWith(`<pre class="code-preview code-preview-wrap"`);
            };
            const labeled = (value: string) => buildShareNote({ type: "code", "#wrapLines": value });

            expect(isWrapped()).toBe(true);
            expect(isWrapped(labeled("false"))).toBe(false);
            expect(isWrapped(labeled(""))).toBe(true);
            mockOptions({ codeLineWrapEnabled: "false" });
            try {
                expect(isWrapped()).toBe(false);
                expect(isWrapped(labeled("true"))).toBe(true);
            } finally {
                vi.restoreAllMocks();
            }
        });
    });

    describe("ensureShareHighlighting", () => {
        it("ends with the last list of languages, however long an earlier one loads", async () => {
            const getOption = vi.spyOn(options, "getOptionOrNull");
            const load = (value: string) => {
                getOption.mockReturnValue(value);
                return ensureShareHighlighting();
            };
            try {
                // The second list waits for the first, which fails, and the third for the second,
                // which takes longer to load, as no other test loads Haxe.
                const failed = load("{");
                const slow = load(JSON.stringify([ "text/x-python", "text/x-haxe" ]));
                await failed;
                await Promise.all([ slow, load(JSON.stringify([ "text/x-go" ])) ]);

                const [ python ] = getCodeBlocks(getContent(buildShareNote({
                    content: `<pre><code class="language-text-x-python">x = 1</code></pre>`
                })));
                expect(python.parentNode?.classList.contains("code-block-preview")).toBe(true);
                expect(getColoredTokens(python)).toEqual([]);
            } finally {
                vi.restoreAllMocks();
                await ensureShareHighlighting();
            }
        });

        it("loads once per option value and drops a disabled language", async () => {
            const getOption = vi.spyOn(options, "getOptionOrNull");
            const pythonBlock = () => buildShareNote({
                content: `<pre><code class="language-text-x-python">def x(): pass</code></pre>`
            });
            const pythonNote = () => {
                const result: Result = { header: "", content: "def x(): pass" };
                renderCode(result, "text/x-python");
                return String(result.content);
            };
            const highlightedToken = /<span class="l\d+ d\d+">/;

            getOption.mockReturnValue(JSON.stringify([ "text/x-python" ]));
            const first = ensureShareHighlighting();
            expect(ensureShareHighlighting()).toBe(first);
            await first;
            expect(getContent(pythonBlock()).content).toMatch(highlightedToken);
            expect(pythonNote()).toMatch(highlightedToken);

            getOption.mockReturnValue(JSON.stringify([ "text/x-go" ]));
            const second = ensureShareHighlighting();
            expect(second).not.toBe(first);
            await second;
            for (const html of [ String(getContent(pythonBlock()).content), pythonNote() ]) {
                expect(html).toContain("code-preview-line");
                expect(html).not.toMatch(highlightedToken);
            }

            getOption.mockRestore();
            await ensureShareHighlighting();
        });
    });

    describe("Share index", () => {
        it("points each index entry at the child's shareId, whatever characters it carries", () => {
            buildShareNote({
                id: shareRoot.SHARE_ROOT_NOTE_ID,
                children: [
                    { "id": "child1", "title": "Child", "#shareAlias": `my alias"x` }
                ]
            });
            const note = buildShareNote({
                "id": "indexNote",
                "content": "<p>Index</p>",
                "#shareIndex": ""
            });

            const result = getContent(note);
            const anchor = parse(String(result.content)).querySelector("#index a");

            expect(anchor?.getAttribute("href")).toBe(`./my alias"x`);
            expect(Object.keys(anchor?.attributes ?? {}).sort()).toEqual([ "class", "href" ]);
        });

        it("points an entry with either external link label at that link, in a new tab", () => {
            buildShareNote({
                id: shareRoot.SHARE_ROOT_NOTE_ID,
                children: [
                    { "id": "legacyExternal", "#shareExternal": "https://example.com/legacy" },
                    { "id": "documentedExternal", "#shareExternalLink": " https://example.com/doc " }
                ]
            });
            const note = buildShareNote({ "id": "indexNote2", "content": "<p>Index</p>", "#shareIndex": "" });

            const anchors = parse(String(getContent(note).content)).querySelectorAll("#index a");

            expect(anchors.map((anchor) => anchor.getAttribute("href")))
                .toStrictEqual([ "https://example.com/legacy", "https://example.com/doc" ]);
            for (const anchor of anchors) {
                expect(anchor.getAttribute("target")).toBe("_blank");
                expect(anchor.getAttribute("rel")).toBe("noopener noreferrer");
            }
        });
    });
    describe("preparePageContent", () => {
        it("anchors every heading and lists it with its level, text and unique slug", () => {
            const { content, headings } = prepare(trimIndentation`
                <h1>Intro</h1>
                <p>Text</p>
                <h2 class="x">Q&amp;A <strong>now</strong></h2>
                <h3>Spans
                two lines</h3>
                <h2>Intro</h2>
            `);

            expect(headings).toStrictEqual([
                { level: 1, text: "Intro", html: "Intro", slug: "intro", href: "#intro" },
                {
                    level: 2, text: "Q&A now", html: "Q&amp;A <strong>now</strong>",
                    slug: "q-amp-a-now", href: "#q-amp-a-now"
                },
                {
                    level: 3, text: "Spans two lines", html: "Spans two lines",
                    slug: "spans-two-lines", href: "#spans-two-lines"
                },
                { level: 2, text: "Intro", html: "Intro", slug: "intro-1", href: "#intro-1" }
            ]);
            expect(content).toContain(
                `<h2 class="x" id="q-amp-a-now">Q&amp;A <strong>now</strong>`
                + `<a class="toc-anchor" href="#q-amp-a-now" aria-label="Link &quot;here&quot;">`
                + `<span class="tn-icon bx bx-link" aria-hidden="true"></span></a></h2>`);
            expect(content).toContain(`<p>Text</p>`);
            expect(parse(content).querySelectorAll(".toc-anchor")).toHaveLength(4);
        });

        it("keeps a heading's own ID, linked URL-encoded, and gives no other heading an ID in use", () => {
            const { content, headings } = prepare(trimIndentation`
                <h2 id="footnote-label" class="sr-only">Footnotes</h2>
                <p><a id="footnotes">Bookmark</a> <sup><a aria-describedby="footnote-label">1</a></sup></p>
                <h2>Footnotes</h2>
                <h3 id="part%20one">Part one</h3>
            `);

            expect(headings).toStrictEqual([
                { level: 2, text: "Footnotes", html: "Footnotes", slug: "footnote-label", href: "#footnote-label" },
                { level: 2, text: "Footnotes", html: "Footnotes", slug: "footnotes-1", href: "#footnotes-1" },
                { level: 3, text: "Part one", html: "Part one", slug: "part%20one", href: "#part%2520one" }
            ]);
            expect(content).toContain(
                `<h2 id="footnote-label" class="sr-only">Footnotes`
                + `<a class="toc-anchor" href="#footnote-label"`);
            expect(content).toContain(`<h2 id="footnotes-1">Footnotes<a class="toc-anchor" href="#footnotes-1"`);
            expect(content).toContain(`<h3 id="part%20one">Part one<a class="toc-anchor" href="#part%2520one"`);
        });

        it("keeps the inline formatting of a heading for the table of contents, and nothing unsafe", () => {
            const { headings } = prepare(trimIndentation`
                <h2>Call <code class="x" style="color:red">fetchNote()</code> <em>first</em></h2>
                <h2><a href="javascript:alert(1)">Link</a> <img src=x onerror="alert(1)"><span class="tn-icon bx bx-star"></span>x</h2>
                <h2>Before<script>alert(1)</script><style>h2{}</style> <b onclick="alert(1)">after</b></h2>
                <h2><iframe src="https://example.com"></iframe>&lt;script&gt; as text</h2>
            `);

            expect(headings.map(({ html }) => html)).toStrictEqual([
                // An allowed tag loses its attributes.
                "Call <code>fetchNote()</code> <em>first</em>",
                // Any other element is unwrapped to its text, a link included: it would nest in the entry's.
                "Link x",
                // A script or a style goes with its content.
                "Before <b>after</b>",
                "&lt;script&gt; as text"
            ]);
            expect(headings[0].text).toBe("Call fetchNote() first");
        });

        it("gives an image without alt text the generic one and lazy loading, keeping its own", () => {
            const { content } = prepare(trimIndentation`
                <p><img src="a.png"></p>
                <p><img src="b.png" alt="Chart" loading="eager"></p>
                <p><img src="c.png" alt=""></p>
            `);

            expect(content).toContain(`<img src="a.png" alt="Image" loading="lazy">`);
            expect(content).toContain(`<img src="b.png" alt="Chart" loading="eager">`);
            const decorative = parse(content).querySelector(`img[src="c.png"]`);
            expect(decorative?.getAttribute("alt")).toBe("");
            expect(decorative?.getAttribute("loading")).toBe("lazy");
        });

        it("returns content without headings or images as it is", () => {
            const html = `<p>No <b>headings</b> here &amp; there</p>`;
            expect(prepare(html)).toStrictEqual({ content: html, headings: [] });
        });

        function prepare(html: string) {
            return preparePageContent(html, { imageAlt: "Image", headingLinkLabel: `Link "here"` });
        }
    });

    describe("Content width", () => {
        it("marks a page with #fullContentWidth, inherited or its own, for the full width", () => {
            const shareRootNote = buildShareNote({
                id: shareRoot.SHARE_ROOT_NOTE_ID,
                children: [
                    { id: "cappedPage", content: "<p>a</p>" },
                    { "id": "widePage", "content": "<p>b</p>", "#fullContentWidth": "" },
                    { "id": "narrowPage", "content": "<p>c</p>", "#fullContentWidth": "false" }
                ]
            });
            const contentClasses = (note: SNote) => parse(String(renderNoteContent(note)))
                .querySelector("#content")?.classList.value ?? [];

            const [ capped, wide, narrow ] = shareRootNote.getChildNotes().map(contentClasses);
            expect(capped).toContain("ck-content");
            expect(capped).not.toContain("full-content-width");
            expect(wide).toContain("full-content-width");
            expect(narrow).not.toContain("full-content-width");
        });
    });

    describe("Site logo", () => {
        it("shows the site root's note icon, or the ~shareLogo image when there is one", () => {
            const shareRootNote = buildShareNote({
                id: shareRoot.SHARE_ROOT_NOTE_ID,
                children: [
                    { "id": "iconSite", "title": "Icon", "content": "<p>a</p>", "#iconClass": "bx bx-book" },
                    { "id": "imageSite", "title": "Image", "content": "<p>b</p>", "~shareLogo": "iconSite" }
                ]
            });
            const [ iconSite, imageSite ] = shareRootNote.getChildNotes();
            const logoOf = (note: SNote) => parse(String(renderNoteContent(note))).querySelector("#header-logo");

            const iconLogo = logoOf(iconSite);
            expect(iconLogo?.querySelector("img") === null).toBe(true);
            expect(iconLogo?.querySelector(".tn-icon")?.classList.contains("bx-book")).toBe(true);

            const imageLogo = logoOf(imageSite);
            expect(imageLogo?.querySelector(".tn-icon") === null).toBe(true);
            expect(imageLogo?.querySelector("img")?.getAttribute("src")).toBe("api/images/iconSite/image.png");
        });
    });

    describe("Navigation tree", () => {
        it("links each page of the site, expanding the way to the page shown", () => {
            const shareRootNote = buildShareNote({
                id: shareRoot.SHARE_ROOT_NOTE_ID,
                children: [{
                    id: "treeSite",
                    title: "Site",
                    children: [
                        {
                            id: "treeSection",
                            title: "Section",
                            children: [ { id: "treeShown", title: "Shown", content: "<p>x</p>" } ]
                        },
                        { "id": "treeExternal", "title": "External", "#shareExternal": "https://example.com/page" }
                    ]
                }]
            });
            const shown = shareRootNote.getChildNotes()[0].getChildNotes()[0].getChildNotes()[0];

            const menu = parse(String(renderNoteContent(shown))).querySelector("#menu");
            const anchors = menu?.querySelectorAll("a") ?? [];

            expect(anchors.map((anchor) => anchor.getAttribute("href")))
                .toStrictEqual([ "./treeSection", "./treeShown", "https://example.com/page" ]);
            expect(Object.keys(anchors[0].attributes).sort()).toEqual([ "class", "href" ]);
            expect(anchors[1].classList.contains("active")).toBe(true);
            expect(anchors[1].parentNode?.classList.contains("active")).toBe(true);
            expect(anchors[2].getAttribute("target")).toBe("_blank");
            expect(anchors[2].getAttribute("rel")).toBe("noopener noreferrer");

            // A page with subpages opens from its link; the button beside the link expands it.
            const toggles = menu?.querySelectorAll(".collapse-button") ?? [];
            expect(toggles.length).toBe(1);
            expect(anchors[0].querySelector(".collapse-button") === null).toBe(true);
            expect(toggles[0].parentNode === anchors[0].parentNode).toBe(true);
            const toggleAttributes = [ "type", "aria-expanded", "aria-label" ]
                .map((name) => toggles[0].getAttribute(name));
            expect(toggleAttributes).toStrictEqual([ "button", "true", "Subpages of Section" ]);
            expect(menu?.querySelectorAll("li").map((item) => item.getAttribute("data-note-id")))
                .toStrictEqual([ "treeSection", "treeShown", "treeExternal" ]);
            expect(menu?.querySelectorAll("li.expanded").map((item) => item.querySelector("a")?.text.trim()))
                .toStrictEqual([ "Section", "Shown" ]);
        });
    });
    describe("Subpage list template", () => {
        it("sets a working target and rel on external subpage links only", () => {
            buildShareNote({
                id: "pageParent",
                content: "<p>Parent</p>",
                children: [
                    {
                        "id": "pageExternal",
                        "title": "External",
                        "#shareExternal": "https://example.com/page"
                    },
                    {
                        "id": "pageBothLabels",
                        "title": "Both labels",
                        "#shareExternal": "",
                        "#shareExternalLink": "https://example.com/other"
                    },
                    { id: "pageInternal", title: "Internal" },
                    {
                        "id": "pageTwoUrls",
                        "title": "Two URLs",
                        "#shareExternal": "https://example.com/legacy",
                        "#shareExternalLink": "https://example.com/documented"
                    },
                    {
                        "id": "pageWhitespaceWithLegacy",
                        "title": "Whitespace with legacy",
                        "#shareExternal": "https://example.com/legacy2",
                        "#shareExternalLink": "   "
                    },
                    {
                        "id": "pageWhitespaceOnly",
                        "title": "Whitespace only",
                        "#shareExternalLink": "   "
                    }
                ]
            });
            const anchors = renderPageAnchors("pageParent");

            const bothLabels = anchors.find((a) => a.textContent.trim() === "Both labels");
            expect(bothLabels?.getAttribute("href")).toBe("https://example.com/other");
            expect(bothLabels?.getAttribute("target")).toBe("_blank");

            const external = anchors.find((a) => a.textContent.trim() === "External");
            expect(external?.getAttribute("href")).toBe("https://example.com/page");
            expect(external?.getAttribute("target")).toBe("_blank");
            expect(external?.getAttribute("rel")).toBe("noopener noreferrer");
            expect(Object.keys(external?.attributes ?? {}).sort())
                .toEqual([ "class", "href", "rel", "target" ]);

            const internal = anchors.find((a) => a.textContent.trim() === "Internal");
            expect(internal?.getAttribute("href")).toBe("./pageInternal");
            expect(Object.keys(internal?.attributes ?? {}).sort()).toEqual([ "class", "href" ]);

            const twoUrls = anchors.find((a) => a.textContent.trim() === "Two URLs");
            expect(twoUrls?.getAttribute("href")).toBe("https://example.com/documented");

            const whitespaceWithLegacy = anchors
                .find((a) => a.textContent.trim() === "Whitespace with legacy");
            expect(whitespaceWithLegacy?.getAttribute("href")).toBe("https://example.com/legacy2");

            const whitespaceOnly = anchors.find((a) => a.textContent.trim() === "Whitespace only");
            expect(whitespaceOnly?.getAttribute("href")).toBe("./pageWhitespaceOnly");
            expect(Object.keys(whitespaceOnly?.attributes ?? {}).sort())
                .toEqual([ "class", "href" ]);
        });

        it("leaves notes hidden from the tree out of a book's subpage list", () => {
            buildShareNote({
                id: "bookParent",
                type: "book",
                content: "",
                children: [
                    { id: "bookVisible", title: "Visible" },
                    { "id": "bookHidden", "title": "Hidden", "#shareHiddenFromTree": "" }
                ]
            });

            const titles = renderPageAnchors("bookParent").map((a) => a.textContent.trim());
            expect(titles).toEqual([ "Visible" ]);
        });

        function renderPageAnchors(noteId: string) {
            const note = shaca.getNote(noteId);
            const { header, content, isEmpty } = getContent(note);

            const html = renderShareTemplate("page", {
                note,
                header,
                content,
                isEmpty,
                assetPath: "assets",
                assetUrlFragment: "assets",
                showLoginInShareTheme: false,
                t: (key: string) => key,
                isDev: false,
                utils,
                sanitizeUrl: sanitize.sanitizeUrl,
                subRoot: { note },
                rootNoteId: noteId,
                cssToLoad: [],
                jsToLoad: [],
                logoUrl: "",
                ancestors: [],
                isStatic: false,
                faviconUrl: "",
                iconPackCss: "",
                iconPackSupportedPrefixes: [],
                fontPreloads: [],
                head: getPageHead(note, note),
                snippets: getHtmlSnippets(note),
                logo: getSiteLogo(note, { sanitizeUrl: sanitize.sanitizeUrl, image: null }),
                prevNext: getPrevNextLinks(note, note),
                navigation: [],
                childLinks: getChildLinks(note, { sanitizeUrl: sanitize.sanitizeUrl }),
                childLinksLayout: getChildLinksLayout(note, note.getLabelValue("viewType")),
                contentClasses: getContentClasses(note, isEmpty),
                language: { page: { lang: "en", dir: "ltr" }, content: null },
                lastUpdated: null,
                showTitle: true,
                titleIcon: null,
                headings: [],
                toc: [],
                isPageInNavigation: false
            });

            return parse(html).querySelectorAll("#childLinks a");
        }
    });

    describe("renderShareTemplate", () => {
        afterEach(() => {
            vi.restoreAllMocks();
        });

        it("compiles a template once per text, passing include data down nested includes", () => {
            const templates: Record<string, string> = {
                outer: `<%= title %>:<%- include("item", { depth: 1 }) %>`,
                item: `[<%= depth %><% if (depth < 3) { %><%- include("item", { depth: depth + 1 }) %><% } %>]`
            };
            vi.spyOn(getShareProvider(), "readTemplate").mockImplementation((name) => templates[name]);
            const compile = vi.spyOn(ejs, "compile");

            expect(renderShareTemplate("outer", { title: "T" })).toBe("T:[1[2[3]]]");
            expect(renderShareTemplate("outer", { title: "U" })).toBe("U:[1[2[3]]]");
            expect(compile).toHaveBeenCalledTimes(2);

            templates.item = `(<%= title %>)`;
            expect(renderShareTemplate("outer", { title: "V" })).toBe("V:(V)");
            expect(compile).toHaveBeenCalledTimes(3);
        });
    });
});

describe("content_renderer pages", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("renders the share root as the page of its own site, in English without a locale", () => {
        mockOptions({ locale: null });
        const root = buildShareNote({
            id: shareRoot.SHARE_ROOT_NOTE_ID,
            title: "Everything shared",
            content: "<p>Index</p>"
        });

        const page = parse(String(renderNoteContent(root)));

        expect(page.querySelector("html")?.getAttribute("lang")).toBe("en");
        expect(page.querySelector("body")?.getAttribute("data-ancestor-note-id"))
            .toBe(shareRoot.SHARE_ROOT_NOTE_ID);
        expect(page.querySelector("#header-logo")?.text.trim()).toBe("Everything shared");
        expect(page.querySelector("#site-logo")?.text.trim()).toBe("Everything shared");
        expect(page.querySelector("#content p")?.text).toBe("Index");
    });

    it("loads a page's own stylesheets, scripts and icon, without the default stylesheet", () => {
        const page = parse(String(renderNoteContent(buildSitePage({
            "id": "assetsPage",
            "content": "<p>x</p>",
            "#shareOmitDefaultCss": "",
            "~shareCss": "pageCss",
            "~shareJs": "pageJs",
            "~shareFavicon": "pageIcon"
        }))));

        const urls = (selector: string, attribute: string) =>
            page.querySelectorAll(selector).map((element) => element.getAttribute(attribute));
        expect(urls("link[rel=stylesheet]", "href")).toStrictEqual([ "api/notes/pageCss/download" ]);
        expect(urls("script[src]", "src"))
            .toStrictEqual([ "assets/tree.js", "assets/scripts.js", "api/notes/pageJs/download" ]);
        // The tree is restored before the first paint; the rest of the theme and the page's own
        // scripts wait.
        expect(urls("script[src]", "blocking")).toStrictEqual([ "render", undefined, undefined ]);
        expect(urls("link[rel='shortcut icon']", "href"))
            .toStrictEqual([ "api/notes/pageIcon/download" ]);
    });

    it("styles the icon packs whose manifest is shared, serving their fonts from the share", () => {
        buildShareNote({ id: "sharedPackManifest", content: "{}" });
        const builtinPacks = iconPackService.getIconPacks();
        vi.spyOn(iconPackService, "getIconPacks").mockReturnValue([
            ...builtinPacks,
            customIconPack("shared", "sharedPackManifest"),
            customIconPack("private", "privatePackManifest")
        ]);

        const page = parse(String(renderNoteContent(buildSitePage({ content: "<p>x</p>" }))));
        const css = page.querySelector("#trilium-icon-packs")?.text ?? "";

        expect(css).toContain("api/attachments/sharedFont/download");
        expect(css).not.toContain("privateFont");
    });

    it("preloads the fonts of the icon packs the page's own icons use", () => {
        buildShareNote({ id: "usedPackManifest", content: "{}" });
        buildShareNote({ id: "unusedPackManifest", content: "{}" });
        const builtinPacks = iconPackService.getIconPacks();
        vi.spyOn(iconPackService, "getIconPacks").mockReturnValue([
            ...builtinPacks,
            customIconPack("used", "usedPackManifest"),
            customIconPack("unused", "unusedPackManifest")
        ]);

        const page = parse(String(renderNoteContent(buildSitePage({
            "content": "<p>x</p>",
            "#iconClass": "used used-star"
        }))));
        const preloads = page.querySelectorAll("link[rel=preload]").map((tag) => [
            tag.getAttribute("href"), tag.getAttribute("as"), tag.getAttribute("type"),
            tag.hasAttribute("crossorigin")
        ]);

        expect(preloads).toStrictEqual([
            [ "assets/fonts/boxicons.woff2", "font", "font/woff2", true ],
            [ "api/attachments/usedFont/download", "font", "font/woff2", true ]
        ]);
    });

    it("renders a page with its ~shareTemplate and the template's child notes", () => {
        vi.spyOn(getShareProvider(), "isScriptingEnabled").mockReturnValue(true);
        const setDevMode = mockDevMode();
        buildShareNote({
            id: "pageTemplate",
            type: "code",
            mime: "application/x-ejs",
            content: `<main><%= note.title %> <%= assetPath %><%- include("part") %></main>`,
            children: [
                { title: "part", type: "code", mime: "application/x-ejs", content: "<i>part</i>" }
            ]
        });
        const page = buildSitePage({
            "title": "Page",
            "content": "",
            "~shareTemplate": "pageTemplate"
        });

        setDevMode(true);
        expect(renderNoteContent(page))
            .toBe(`<main>Page ${assetUrlFragment}/src<i>part</i></main>`);
        setDevMode(false);
        expect(renderNoteContent(page)).toBe(`<main>Page ../${assetUrlFragment}<i>part</i></main>`);
    });

    it("falls back to the default page when a ~shareTemplate is no template or fails", () => {
        vi.spyOn(getShareProvider(), "isScriptingEnabled").mockReturnValue(true);
        const logError = vi.spyOn(getLog(), "error").mockImplementation(() => {});
        const template = (
            id: string, content: string | Buffer, part?: string | Buffer, partType = "code"
        ) => {
            buildShareNote({
                id,
                type: "code",
                mime: "application/x-ejs",
                content,
                children: part === undefined ? [] : [
                    { title: "part", type: partType, mime: "application/x-ejs", content: part }
                ]
            });
        };
        buildShareNote({ id: "textTemplate", content: "<main>text</main>" });
        template("binaryTemplate", Buffer.from("<main>binary</main>"));
        template("missingPartTemplate", `<%- include("missing") %>`);
        template("textPartTemplate", `<%- include("part") %>`, "<i>part</i>", "text");
        template("binaryPartTemplate", `<%- include("part") %>`, Buffer.from("<i>part</i>"));

        for (const templateId of [ "textTemplate", "binaryTemplate", "missingPartTemplate",
            "textPartTemplate", "binaryPartTemplate" ]) {
            const page = buildSitePage({ "content": "<p>x</p>", "~shareTemplate": templateId });
            expect(parse(String(renderNoteContent(page))).querySelector("#content p")?.text)
                .toBe("x");
        }
        expect(logError.mock.calls.map(([ message ]) => String(message))).toStrictEqual([
            expect.stringContaining("Unable to find child note: missing."),
            expect.stringContaining("Incorrect child note type."),
            expect.stringContaining("Invalid template content type.")
        ]);
    });

    it("renders each note type as the page shows it", async () => {
        await ensureShareHighlighting();
        const render = (definition: Parameters<typeof buildShareNote>[0]) =>
            getContent(buildShareNote(definition));

        buildShareNote({ id: "otherNote", title: "Other" });
        const markdown = render({
            type: "code",
            mime: "text/x-markdown",
            content: "# Notes\n\nSee [[otherNote]].\n\n```python\nx = 'a'\n```\n\n"
                + "```mermaid\ngraph TD;\n```\n\n```text-x-trilium-auto\nx = 'a'\n```\n"
        });
        const markdownPage = parse(String(markdown.content), { blockTextElements: {} });
        expect(markdownPage.querySelector("p a")?.getAttribute("href")).toBe("./otherNote");
        const [ python, mermaid, auto ] = getCodeBlocks(markdown);
        expect(getColoredTokens(python)).toContain("'a'");
        expect(mermaid.classList.contains("code-preview-content")).toBe(false);
        expect(auto.classList.contains("code-preview-content")).toBe(true);
        expect(getColoredTokens(auto)).toEqual([]);
        expect(render({ type: "code", mime: "text/x-markdown", content: "  " }).isEmpty).toBe(true);

        for (const type of [ "image", "canvas", "mindMap" ]) {
            const image = render({ id: `${type}Note`, type, title: "A picture", content: "" });
            expect(image.isAppView).toBe(true);
            expect(parse(String(image.content))
                .querySelector(`.share-note-view[data-note-id=${type}Note] > img`)?.getAttribute("src"))
                .toMatch(new RegExp(`^api/images/${type}Note/A%20picture\\?`));
        }
        // A plugin note is the picture that its plugin saved of it, or cannot be displayed without one.
        const drawn = render({
            id: "sheetMusic", type: "plugin", mime: "text/vnd.abc", title: "A tune", content: "X:1",
            attachments: [ { id: "sheetPicture", role: "image", mime: "image/svg+xml", title: "plugin-export.svg" } ]
        });
        expect(drawn.isAppView).toBe(true);
        expect(parse(String(drawn.content))
            .querySelector(".share-note-view[data-note-id=sheetMusic] > img")?.getAttribute("src"))
            .toMatch(/^api\/images\/sheetMusic\/A%20tune\?/);
        expect(render({ type: "plugin", mime: "application/x-hello-world", content: "x" }).content)
            .toBe(`<p>${t("content_renderer.note-cannot-be-displayed")}</p>`);
        const file = (id: string, mime: string) =>
            render({ id, type: "file", mime, content: "" }).content;
        expect(file("pdfNote", "application/pdf"))
            .toBe(`<iframe class="pdf-view" src="api/notes/pdfNote/view"></iframe>`);
        expect(file("zipNote", "application/zip"))
            .toContain(`location.href='api/notes/zipNote/download'`);
        expect(file("audioNote", "audio/ogg")).toMatch(
            /^<audio class="media-player" src="api\/notes\/audioNote\/view" controls /);
        expect(render({ type: "spreadsheet", content: "" }).isEmpty).toBe(true);
        const spreadsheet = render({ id: "sheetNote", type: "spreadsheet", content: "{}" });
        expect(spreadsheet.isAppView).toBe(true);
        expect(parse(String(spreadsheet.content))
            .querySelector(".share-note-view[data-note-id=sheetNote] > p")?.textContent)
            .toBe("Empty spreadsheet.");
        const relationMap = render({ id: "relationMapNote", type: "relationMap", content: "{}" });
        expect(relationMap.isAppView).toBe(true);
        expect(parse(String(relationMap.content))
            .querySelector(".share-note-view[data-note-id=relationMapNote]")?.innerHTML).toBe("");
        const renderNote = render({ id: "renderNote", type: "render", content: "" });
        expect(renderNote.isAppView).toBe(true);
        expect(parse(String(renderNote.content))
            .querySelector(".share-note-view[data-note-id=renderNote]")?.innerHTML).toBe("");
        expect(render({ type: "launcher", content: "" }).content)
            .toBe(`<p>${t("content_renderer.note-cannot-be-displayed")}</p>`);
    });

    it("titles full-height content with its icon in a row of its own, and other pages with a heading", () => {
        const appPage = parse(String(renderNoteContent(buildSitePage({
            type: "image", title: "A <picture>", content: "", "#iconClass": "bx bx-rocket"
        }))));
        expect(appPage.querySelector("#content > #title-row > .tn-icon")?.classList.contains("bx-rocket"))
            .toBe(true);
        expect(appPage.querySelector("#title-row > h1#title")?.textContent).toBe("A <picture>");

        const pdfPage = parse(String(renderNoteContent(buildSitePage({
            type: "file", mime: "application/pdf", title: "Manual", content: ""
        }))));
        expect(pdfPage.querySelector("#content")?.classList.contains("full-height")).toBe(true);
        expect(pdfPage.querySelector("#content")?.classList.contains("app-view")).toBe(false);
        expect(pdfPage.querySelector("#title-row > h1#title")?.textContent).toBe("Manual");

        const textPage = parse(String(renderNoteContent(buildSitePage({ content: "<p>a</p>" }))));
        expect(textPage.querySelector("#title-row") === null).toBe(true);
        expect(textPage.querySelector("#content > h1#title") === null).toBe(false);
    });

    it("embeds in a hosted view neither the credentials nor the notes the visitor has not presented them for", () => {
        const board = buildSitePage({
            id: "lockedBoard", type: "book", content: "", "#viewType": "board", "#shareCredentials": "user:secret",
            children: [
                { id: "openCard", title: "Open", content: "<p>Open</p>" },
                { id: "lockedCard", title: "Locked", content: "<p>Locked</p>", "#shareCredentials": "other:secret" }
            ]
        });
        const setDevMode = mockDevMode();
        const readPayload = () => {
            const content = renderNoteContent(board, (note) => note.noteId !== "lockedCard");
            const page = parse(String(content));
            return JSON.parse(page.querySelector("script.share-froca")?.textContent ?? "{}");
        };
        const payload = readPayload();
        expect(payload.notes.map((note: { noteId: string }) => note.noteId)).toEqual([ "lockedBoard", "openCard" ]);
        expect(payload.attributes.map((attribute: { name: string }) => attribute.name)).toEqual([ "viewType" ]);
        expect("exportBasePath" in payload).toBe(false);
        expect(payload.assetPath).toBe(`../${assetUrlFragment}`);
        setDevMode(true);
        expect(readPayload().assetPath).toBe(`../${assetUrlFragment}/src`);
    });

    it("lists the subpages of a collection whose template makes it a list", () => {
        buildNote({ id: "_template_testList", title: "List template", "#viewType": "list" });
        const list = buildSitePage({
            id: "templateList", type: "book", content: "", "~template": "_template_testList",
            children: [ { id: "listItem", title: "Item", content: "<p>Item</p>" } ]
        });
        expect(parse(String(renderNoteContent(list))).querySelector("#childLinks")?.classList.value)
            .toStrictEqual([ "list" ]);
    });

    it("counts a board's cards in the tree in place of listing them, its template hiding them", () => {
        buildNote({
            id: "_template_testBoard", title: "Board template", "#subtreeHidden": "", "#iconClass": "bx bx-columns"
        });
        const board = buildSitePage({
            id: "hidingBoard",
            title: "Board",
            content: "<p>Board</p>",
            "~template": "_template_testBoard",
            children: [
                { id: "boardCard1", title: "Card 1", content: "<p>1</p>" },
                { id: "boardCard2", title: "Card 2", content: "<p>2</p>" }
            ]
        });
        const page = parse(String(renderNoteContent(board)));
        const entry = page.querySelector("#menu li[data-note-id=hidingBoard]");
        expect(entry?.querySelector(".tree-item-hidden-count")?.textContent).toBe("2");
        expect(entry?.querySelector(".tree-item-hidden-count")?.getAttribute("title"))
            .toBe("2 subpages that are hidden from the tree");
        expect(entry?.querySelector("li") === null).toBe(true);
        expect(entry?.querySelector(".tree-item-row a > .tn-icon")?.classList.contains("bx-columns")).toBe(true);

        const card = parse(String(renderNoteContent(shaca.getNote("boardCard1"))));
        expect(card.querySelectorAll("#menu li[data-note-id=hidingBoard] li").map((item) =>
            item.getAttribute("data-note-id"))).toEqual([ "boardCard1" ]);

        const shown = buildSitePage({
            id: "showingBoard", content: "<p>Board</p>", "#subtreeHidden": "false", "#iconClass": "bx bx-rocket",
            "~template": "_template_testBoard",
            children: [ { id: "shownCard", title: "Card", content: "<p>Card</p>" } ]
        });
        const shownPage = parse(String(renderNoteContent(shown)));
        expect(shownPage.querySelector("#menu .tree-item-hidden-count") === null).toBe(true);
        expect(shownPage.querySelector("#menu li[data-note-id=shownCard]") === null).toBe(false);
        expect(shownPage.querySelector("#menu li[data-note-id=showingBoard] > .tree-item-row a > .tn-icon")
            ?.classList.contains("bx-rocket")).toBe(true);
    });

    it("leaves content that is not text as it is, and empty text as empty", () => {
        const binary = Buffer.from("<p>x</p>");
        for (const type of [ "text", "mermaid", "code" ]) {
            const note = buildShareNote({ type, mime: "text/plain", content: binary });
            expect(getContent(note).content)
                .toBe(binary);
        }
        const markdown = buildShareNote({ type: "code", mime: "text/x-markdown", content: binary });
        expect(getContent(markdown)).toMatchObject({ content: binary, isEmpty: true });
        expect(getContent(buildShareNote({ content: "" })).isEmpty).toBe(true);

        const page = buildSitePage({ type: "code", mime: "text/plain", content: binary });
        expect(parse(String(renderNoteContent(page))).querySelector("#content")?.classList
            .contains("no-content")).toBe(true);
    });

    it("leaves markup it cannot resolve, footnotes and embeds of binary notes as they are", () => {
        buildShareNote({
            id: "binaryEmbed", type: "code", mime: "text/plain", content: Buffer.from("x")
        });
        const result = getContent(buildShareNote({
            content: `<p><span class="link-mention">mention</span>`
                + `<a href="#fn1" id="fnref1">1</a> <a class="reference-link">Gone</a></p>`
                + `<section class="link-embed">embed</section>`
                + `<section class="include-note">no target</section>`
                + `<section class="include-note" data-note-id="binaryEmbed">binary</section>`
                + `<pre><code class="language-mermaid">graph TD;</code></pre>`
        }));

        const document = parse(String(result.content), { blockTextElements: {} });
        expect(document.querySelector(".link-mention")?.text).toBe("mention");
        expect(document.querySelector(".link-embed")?.text).toBe("embed");
        expect(document.querySelectorAll(".include-note").map((section) => section.text))
            .toStrictEqual([ "no target", "binary" ]);
        expect(document.querySelector("#fnref1")?.getAttribute("href")).toBe("#fn1");
        expect(document.querySelector("p")?.text).toBe("mention1 Gone");
        expect(document.querySelector("code")?.classList.contains("code-preview-content"))
            .toBe(false);
    });

    it("keeps links to a bookmark of the note itself", () => {
        const result = getContent(buildShareNote({
            content: `<h3><a id="schema-note"></a>Note</h3><p>See <a href="#schema-note">Note</a>.</p>`
        }));

        const document = parse(String(result.content));
        expect(document.querySelector("#schema-note")?.tagName).toBe("A");
        expect(document.querySelector("p a")?.getAttribute("href")).toBe("#schema-note");
    });

    it("logs a languages option it cannot read and reads it again for the next page", async () => {
        const logError = vi.spyOn(getLog(), "error").mockImplementation(() => {});
        mockOptions({ codeNotesMimeTypes: "not json" });

        await ensureShareHighlighting();
        await ensureShareHighlighting();

        expect(logError).toHaveBeenCalledTimes(2);
        expect(String(logError.mock.calls[0][0])).toContain("Unable to load the languages");

        vi.restoreAllMocks();
        mockOptions({ codeNotesMimeTypes: null });
        await expect(ensureShareHighlighting()).resolves.toBeUndefined();
    });

    it("exports a page with assets relative to the export, a JavaScript note as its script", () => {
        vi.spyOn(getLog(), "error").mockImplementation(() => {});
        const site = buildNote({
            id: "exportSite",
            title: "Site",
            content: "",
            children: [
                {
                    "id": "exportPage",
                    "title": "Page",
                    "content": `<p><a href="#root/exportSite/exportOther">Other</a> `
                        + `<a href="#root/exportPage?viewScope=x&attachmentId=missingFile">`
                        + `File</a></p>`,
                    "~shareJs": "exportJs"
                },
                { id: "exportOther", title: "Other", content: "" },
                {
                    id: "exportScript",
                    type: "code",
                    mime: "application/javascript;env=frontend",
                    content: "alert(1)"
                }
            ]
        });
        const [ pageNote, , script ] = site.getChildNotes();
        const branch = pageNote.getParentBranches()[0];
        const [ boxicons ] = iconPackService.getIconPacks();

        const page = parse(String(renderNoteForExport(pageNote, branch, "../", [], [ boxicons ])));

        expect(page.querySelectorAll("link[rel=stylesheet]").map((tag) => tag.getAttribute("href")))
            .toStrictEqual([ "../assets/scripts.css" ]);
        expect(page.querySelectorAll("script[src]").map((tag) => tag.getAttribute("src")))
            .toStrictEqual([
                "../assets/tree.js", "../assets/scripts.js", "api/notes/exportJs/download"
            ]);
        expect(page.querySelector("#trilium-icon-packs")?.text)
            .toContain("../assets/icon-pack-bx.");
        expect(page.querySelectorAll("link[rel=preload]").map((tag) => tag.getAttribute("href")))
            .toStrictEqual([ "../assets/icon-pack-bx.woff2" ]);
        const [ other, file ] = page.querySelectorAll("#content a");
        expect(other.getAttribute("href")).toBe("./exportOther");
        expect(file.hasAttribute("href")).toBe(false);

        expect(renderNoteForExport(script, branch, "../", [], [])).toBe("alert(1)");
        script.isProtected = true;
        expect(renderNoteForExport(script, branch, "../", [], []))
            .toBe(`console.log("Protected note cannot be exported.");`);
    });

    it("exports an embed behind credentials only with the notes that have them", () => {
        const embed = (noteId: string) => `<section class="include-note" data-note-id="${noteId}">&nbsp;</section>`;
        const site = buildNote({
            id: "credSite",
            title: "Site",
            content: "",
            "#shareCredentials": "site:password",
            children: [ {
                id: "credPage", title: "Page",
                content: [ "credOpen", "credSame", "credOther", "credExported" ].map(embed).join("")
            } ]
        });
        buildNote({ id: "credOther", title: "Other", content: "", "#shareCredentials": "other:password" });
        buildShareNotes([
            { id: "credOpen", content: "<p>Open body</p>" },
            { id: "credSame", content: "<p>Same body</p>", "#shareCredentials": "site:password" },
            { id: "credOther", title: "Other", content: "<p>Other body</p>", "#shareCredentials": "other:password" },
            { id: "credExported", content: "<p>Exported body</p>", "#shareCredentials": "other:password" }
        ]);

        const [ page ] = site.getChildNotes();
        const getLink = (noteId: string) => (noteId === "credExported" ? "./exported.html" : null);
        const content = parse(String(renderNoteForExport(page, page.getParentBranches()[0], "../",
            [ "credSite" ], [], getLink))).querySelector("#content");

        expect(content?.text).toContain("Open body");
        expect(content?.text).toContain("Same body");
        expect(content?.text).toContain("Exported body");
        expect(content?.text).not.toContain("Other");
        expect(content?.querySelectorAll(".include-note-forbidden").length).toBe(1);
    });

    it("finds the site of a page whose first parent is below the page itself", () => {
        buildShareNote({
            id: shareRoot.SHARE_ROOT_NOTE_ID,
            children: [ { id: "cycleSite", title: "Cycle site", children: [
                { id: "cycleChild", title: "Cycle child", content: "", children: [ { id: "cycleInner", content: "" } ] }
            ] } ]
        });
        const child = shaca.getNote("cycleChild");
        new SBranch([ "cycle", "cycleChild", "cycleInner", "", "", false ]);
        child.parentBranches.reverse();

        // The page model follows parents on its own, so the cycle ends before it reads them.
        const getParentNotes = vi.spyOn(child, "getParentNotes")
            .mockReturnValue([ shaca.getNote("cycleSite") ]);
        const page = parse(String(renderNoteContent(child)));
        expect(page.querySelector("body")?.getAttribute("data-ancestor-note-id")).toBe("cycleSite");
        getParentNotes.mockRestore();

        // A note without a way to the share root is a site of its own.
        const lone = String(renderNoteContent(buildShareNote({ id: "loneNote", content: "" })));
        expect(lone).toContain(`data-ancestor-note-id="loneNote"`);
    });

    it("hosts an exported collection with the app's view, linking the exported notes", () => {
        const site = buildNote({
            id: "hostSite",
            title: "Site",
            content: "",
            children: [ {
                id: "hostCalendar",
                title: "Calendar",
                type: "book",
                content: "",
                "#viewType": "calendar",
                children: [
                    { id: "hostEvent", title: "Event", content: "" },
                    { id: "hostLeftOut", title: "Left out", content: "" }
                ]
            } ]
        });
        const [ calendar ] = site.getChildNotes();
        const branch = calendar.getParentBranches()[0];
        const getLink = (noteId: string) =>
            (noteId === "hostLeftOut" ? null : `../pages/${noteId}.html`);

        const page = parse(String(renderNoteForExport(calendar, branch, "../", [], [], getLink)));
        const payload = JSON.parse(page.querySelector("#content .share-froca")?.text ?? "{}");
        expect(page.querySelector("#content .share-collection")?.getAttribute("data-note-id"))
            .toBe("hostCalendar");
        expect(payload.links).toStrictEqual({
            hostCalendar: "../pages/hostCalendar.html",
            hostEvent: "../pages/hostEvent.html"
        });
        expect(payload.branches.map((row: { noteId: string }) => row.noteId))
            .toStrictEqual([ "hostEvent" ]);
        expect(payload.assetPath).toBe("../assets");
        expect(payload.exportBasePath).toBe("../");

        // Without the export's links, a page keeps the content rendered for it.
        const staticPage = parse(String(renderNoteForExport(calendar, branch, "../", [], [])));
        expect(staticPage.querySelector("#content .share-collection") === null).toBe(true);
    });
});

let sitePageCount = 0;

/** Builds a page in a site of the share root, as the share routes find it. */
function buildSitePage(page: Parameters<typeof buildShareNote>[0]) {
    const pageId = page.id ?? `sitePage${++sitePageCount}`;
    buildShareNote({
        id: shareRoot.SHARE_ROOT_NOTE_ID,
        children: [ { id: `${pageId}Site`, title: "Site", children: [ { ...page, id: pageId } ] } ]
    });
    return shaca.getNote(pageId);
}

/** The `<code>` of each code block of `result`, a rendered note. */
function getCodeBlocks(result: Result) {
    return parse(String(result.content), { blockTextElements: {} }).querySelectorAll("pre > code");
}

/** The tokens of `code`, a code block, that have a color of their own. */
function getColoredTokens(code: HTMLElement) {
    return code.querySelectorAll("span:not(.code-preview-line)").map((token) => token.text);
}

/** Answers the given options with the given values and every other option as it is. */
function mockOptions(values: Record<string, string | null>) {
    const getOptionOrNull = options.getOptionOrNull.bind(options);
    vi.spyOn(options, "getOptionOrNull").mockImplementation((name) =>
        (name in values ? values[name] : getOptionOrNull(name)));
}

/** Returns a switch between development and production for `utils.isDev()`. */
function mockDevMode() {
    const platform = getPlatform();
    const getEnv = platform.getEnv.bind(platform);
    let isDev = false;
    vi.spyOn(platform, "getEnv").mockImplementation((key) =>
        (key === "TRILIUM_ENV" ? (isDev ? "dev" : "production") : getEnv(key)));
    return (value: boolean) => {
        isDev = value;
    };
}

function customIconPack(name: string, manifestNoteId: string): iconPackService.ProcessedIconPack {
    return {
        prefix: name,
        manifest: { icons: {} },
        manifestNoteId,
        fontMime: "font/woff2",
        fontAttachmentId: `${name}Font`,
        title: name,
        icon: `${name} ${name}-icon`,
        builtin: false
    };
}
