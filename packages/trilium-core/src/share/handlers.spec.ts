import { NOTE_TYPE_IMAGE_ATTACHMENTS } from "@triliumnext/commons";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import becca from "../becca/becca.js";
import BAttribute from "../becca/entities/battribute.js";
import BBranch from "../becca/entities/bbranch.js";
import { getContext } from "../services/context.js";
import { getCrypto } from "../services/encryption/crypto.js";
import { getLog } from "../services/log.js";
import noteService from "../services/notes.js";
import scriptService from "../services/script.js";
import * as scriptTrust from "../services/script_trust.js";
import SearchResult from "../services/search/search_result.js";
import searchService from "../services/search/services/search.js";
import { decodeUtf8, encodeBase64, encodeUtf8 } from "../services/utils/binary.js";
import { buildNote } from "../test/becca_easy_mocking.js";
import { buildShareNote } from "../test/shaca_mocking.js";
import {
    getShareRoute, getShareRoutes, handleShareRequest, isVisibleInShareTree, type ShareReply, type ShareRequest
} from "./handlers.js";
import { SHARE_ROUTE_PATHS, type ShareRoutePath } from "./route_paths.js";
import { getShareProvider } from "./share_provider.js";
import shareRoot from "./share_root.js";
import SAttribute from "./shaca/entities/sattribute.js";
import shaca from "./shaca/shaca.js";

vi.mock("../becca/becca_loader.js", () => ({
    default: {
        load: vi.fn(),
        loaded: Promise.resolve()
    }
}));

describe("share handlers", () => {
    beforeEach(() => {
        shaca.reset();
        // Marked loaded so shacaLoader.ensureLoad() leaves the tree each test builds by hand alone,
        // rather than replacing it with whatever the database holds.
        shaca.loaded = true;
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("addresses the share root by trailing slash and redirects the bare path to it", () => {
        expect(request("/share/", { path: "/share" })).toMatchObject({ status: 302, redirect: "../share/" });
        expect(request("/share/", { path: "/share/" })).toMatchObject({ status: 404 });

        buildShareTree([ {
            id: "landingNote",
            title: "Landing",
            content: "<p>Landing</p>",
            "#shareRoot": "",
            children: [ { id: "child", title: "Child", content: "<p>Child</p>" } ]
        } ]);
        expect(shaca.shareRootNote?.noteId).toBe("landingNote");

        const reply = request("/share/", { path: "/share/" });
        expect(reply.status).toBe(200);
        expect(String(reply.body)).toContain("Landing");
    });

    it("renders a shared note as HTML and serves its raw content when asked", () => {
        buildShareTree([ { id: "plainNote", title: "Plain", content: "<p>Hello</p>", "#shareAlias": "my-alias" } ]);
        shaca.aliasToNote["my-alias"] = shaca.getNote("plainNote");

        const rendered = request("/share/:shareId", { params: { shareId: "my-alias" } });
        expect(rendered.status).toBe(200);
        expect(rendered.headers["Content-Type"]).toBe("text/html; charset=utf-8");
        expect(String(rendered.body)).toContain("Hello");

        const raw = request("/share/:shareId", { params: { shareId: "plainNote" }, query: { raw: "" } });
        expect(raw.status).toBe(200);
        expect(raw.headers["Content-Type"]).toBe("text/html");
        expect(raw.body).toBe("<p>Hello</p>");
    });

    it("sends a note opened by its ID to its alias or its external link", () => {
        buildShareTree([
            { "id": "aliasedNote", "content": "<p>Aliased</p>", "#shareAlias": "nice-name" },
            { "id": "externalNote", "content": "", "#shareExternalLink": "https://example.com/" },
            { "id": "lockedAlias", "content": "", "#shareAlias": "secret-name", "#shareCredentials": "root:hunter2" },
            { id: "plainPage", content: "<p>Plain</p>" }
        ]);
        shaca.aliasToNote["nice-name"] = shaca.getNote("aliasedNote");
        shaca.aliasToNote["secret-name"] = shaca.getNote("lockedAlias");
        const page = (shareId: string, query: ShareRequest["query"] = {}) =>
            request("/share/:shareId", { params: { shareId }, query });

        expect(page("aliasedNote")).toMatchObject({ status: 302, redirect: "./nice-name" });
        expect(page("externalNote")).toMatchObject({ status: 302, redirect: "https://example.com/" });
        expect(page("lockedAlias")).toMatchObject({ status: 401 });
        expect(page("lockedAlias").redirect).toBeUndefined();
        expect(page("nice-name").status).toBe(200);
        expect(page("plainPage").status).toBe(200);
        expect(page("aliasedNote", { raw: "" })).toMatchObject({ status: 200, body: "<p>Aliased</p>" });
    });

    it("refuses a protected note's bytes on every route that streams them (GHSA-xmv9-3v98-7gq8)", () => {
        buildShareTree([
            { id: "lockedUp", content: "<p>classified body</p>", isProtected: true },
            { id: "openNote", content: "<p>public body</p>" }
        ]);

        for (const path of [
            "/share/api/notes/:noteId/download",
            "/share/api/notes/:noteId/view",
            "/share/api/images/:noteId/:filename"
        ] as const) {
            const refused = request(path, { params: { noteId: "lockedUp", filename: "x.png" } });
            expect(refused.status, path).toBe(404);
            expect(String(refused.body), path).not.toContain("classified");

            // The same route on an unprotected sibling does serve the bytes, so the 404 above is
            // the protection refusing it rather than the route being unreachable. The image route
            // is the exception: a text note is not an image, which it answers 400 to.
            const served = request(path, { params: { noteId: "openNote", filename: "x.png" } });
            expect(served.status, path).toBe(path.includes("/images/") ? 400 : 200);
            if (served.status === 200) {
                expect(String(served.body), path).toContain("public body");
            }
        }

        // `?raw` would otherwise stream the same bytes the routes above refuse.
        const raw = request("/share/:shareId", { params: { shareId: "lockedUp" }, query: { raw: "" } });
        expect(raw.status).toBe(404);
        expect(String(raw.body)).not.toContain("classified");

        expect(request("/share/:shareId", { params: { shareId: "openNote" }, query: { raw: "" } }).body).toBe("<p>public body</p>");
    });

    it("refuses a protected note's JSON, which carries its label values (GHSA-gmf6-2wph-f898)", () => {
        buildShareTree([
            { id: "lockedUp", content: "", isProtected: true, "#projectSecret": "TOPSECRET-123" },
            { id: "openNote", content: "", "#projectSecret": "PUBLIC-456" }
        ]);

        const refused = request("/share/api/notes/:noteId", { params: { noteId: "lockedUp" } });
        expect(refused.status).toBe(404);
        expect(String(refused.body)).not.toContain("TOPSECRET");

        const served = request("/share/api/notes/:noteId", { params: { noteId: "openNote" } });
        expect(served.status).toBe(200);
        expect(String(served.body)).toContain("PUBLIC-456");
    });

    it("lists only the children visible in the tree in a note's JSON", () => {
        buildShareTree([ {
            id: "jsonParent",
            content: "<p>Parent</p>",
            children: [
                { id: "jsonVisible", content: "<p>Visible</p>" },
                { "id": "jsonHidden", "content": "<p>Hidden</p>", "#shareHiddenFromTree": "" }
            ]
        } ]);

        const reply = request("/share/api/notes/:noteId", { params: { noteId: "jsonParent" } });
        expect(reply.status).toBe(200);
        expect(JSON.parse(String(reply.body))).toMatchObject({ childNoteIds: [ "jsonVisible" ] });
    });

    it("asks for credentials until matching HTTP Basic ones arrive", () => {
        buildShareTree([ { id: "lockedNote", content: "<p>classified</p>", "#shareCredentials": "root:hunter2" } ]);

        const anonymous = request("/share/api/notes/:noteId", { params: { noteId: "lockedNote" } });
        expect(anonymous.status).toBe(401);
        expect(anonymous.headers["WWW-Authenticate"]).toContain("Basic realm=");
        expect(anonymous.body).toBeUndefined();

        const wrong = request("/share/api/notes/:noteId", {
            params: { noteId: "lockedNote" },
            headers: { authorization: `Basic ${encodeBase64("root:nope")}` }
        });
        expect(wrong.status).toBe(401);

        const right = request("/share/api/notes/:noteId", {
            params: { noteId: "lockedNote" },
            headers: { authorization: `Basic ${encodeBase64("root:hunter2")}` }
        });
        expect(right.status).toBe(200);
        expect(JSON.parse(String(right.body)).noteId).toBe("lockedNote");
    });

    it("reports a guess once per request, for credentials no shared note accepts", () => {
        becca.reset();
        buildNote({
            id: "root",
            title: "root",
            children: [
                { "id": "lockedNote", "title": "Locked", "#shareCredentials": "root:hunter2" },
                { "id": "otherShare", "title": "Other", "#shareCredentials": "guest:welcome" }
            ]
        });
        const embed = (noteId: string) => `<section class="include-note" data-note-id="${noteId}">&nbsp;</section>`;
        buildShareTree([
            { id: "openNote", content: "<p>open</p>" },
            { id: "embeddingNote", content: embed("lockedNote") + embed("lockedSibling") },
            { "id": "lockedNote", "content": "<p>classified</p>", "#shareCredentials": "root:hunter2" },
            { "id": "lockedSibling", "content": "<p>classified</p>", "#shareCredentials": "root:hunter2" }
        ]);
        const guesses = (shareId: string, authorization?: string) => {
            const onCredentialGuess = vi.fn();
            const { status } = request("/share/:shareId", {
                params: { shareId },
                headers: authorization === undefined ? {} : { authorization },
                onCredentialGuess
            });
            return [ status, onCredentialGuess.mock.calls.length ];
        };
        const basic = (credentials: string) => `Basic ${encodeBase64(credentials)}`;

        expect(guesses("lockedNote")).toEqual([ 401, 0 ]);
        expect(guesses("lockedNote", basic("root:nope"))).toEqual([ 401, 1 ]);
        expect(guesses("lockedNote", "Basic %%%")).toEqual([ 401, 1 ]);
        // The page answers 200 and leaves out both embedded notes the credentials cannot read.
        expect(guesses("embeddingNote", basic("root:nope"))).toEqual([ 200, 1 ]);
        expect(guesses("lockedNote", basic("guest:welcome"))).toEqual([ 401, 0 ]);
        expect(guesses("embeddingNote", basic("guest:welcome"))).toEqual([ 200, 0 ]);
        // The password of another user's note is a guess, unless only admins can edit that note.
        becca.getNoteOrThrow("otherShare").ownerId = "alice";
        expect(guesses("lockedNote", basic("guest:welcome"))).toEqual([ 401, 0 ]);
        vi.spyOn(scriptTrust, "canOnlyAdminsEdit").mockReturnValue(false);
        expect(guesses("lockedNote", basic("guest:welcome"))).toEqual([ 401, 1 ]);
        expect(guesses("lockedNote", basic("root:hunter2"))).toEqual([ 200, 0 ]);
        expect(guesses("openNote", basic("root:nope"))).toEqual([ 200, 0 ]);
    });

    it("asks for credentials a note inherits from notes outside the share (GHSA-xh3r-3xw2-w23p)", () => {
        becca.reset();
        buildNote({
            id: "root",
            title: "root",
            children: [
                { id: "_hidden", title: "Hidden", children: [ {
                    id: "_share",
                    title: "Shared Notes",
                    children: [
                        { "id": "templated", "title": "Templated", "~template": "credentialTemplate" },
                        { "id": "inheriting", "title": "Inheriting", "~inherit": "credentialSource" },
                        { id: "cloned", title: "Cloned" }
                    ]
                } ] },
                { "id": "credentialTemplate", "title": "Template", "#shareCredentials": "root:hunter2" },
                { "id": "credentialSource", "title": "Source", "#shareCredentials": "root:hunter2" },
                { id: "privateParent", title: "Private parent" }
            ]
        });
        new BAttribute({
            noteId: "privateParent", type: "label", name: "shareCredentials", value: "root:hunter2", isInheritable: true
        });
        new BBranch({ branchId: "privateParent_cloned", noteId: "cloned", parentNoteId: "privateParent" });
        buildShareTree([
            { "id": "templated", "content": "<p>classified</p>", "~template": "credentialTemplate" },
            { "id": "inheriting", "content": "<p>classified</p>", "~inherit": "credentialSource" },
            { id: "cloned", content: "<p>classified</p>" }
        ]);

        const statuses = (headers: Record<string, string>) => Object.fromEntries(
            [ "templated", "inheriting", "cloned" ].map((noteId) => [
                noteId, request("/share/api/notes/:noteId", { params: { noteId }, headers }).status
            ])
        );
        expect(statuses({})).toEqual({ templated: 401, inheriting: 401, cloned: 401 });
        expect(statuses({ authorization: `Basic ${encodeBase64("root:hunter2")}` }))
            .toEqual({ templated: 200, inheriting: 200, cloned: 200 });
    });

    it("hides a note that inherits #shareHiddenFromTree from notes outside the share", () => {
        becca.reset();
        buildNote({
            id: "root",
            title: "root",
            children: [
                { id: "_hidden", title: "Hidden", children: [ {
                    id: "_share",
                    title: "Shared Notes",
                    children: [ {
                        id: "docs",
                        title: "Docs",
                        children: [
                            { id: "shown", title: "Shown" },
                            { "id": "templated", "title": "Templated", "~template": "hidingTemplate" },
                            { "id": "inheriting", "title": "Inheriting", "~inherit": "hidingSource" },
                            { id: "cloned", title: "Cloned" }
                        ]
                    } ]
                } ] },
                { "id": "hidingTemplate", "title": "Template", "#shareHiddenFromTree": "" },
                { "id": "hidingSource", "title": "Source", "#shareHiddenFromTree": "" },
                { id: "privateParent", title: "Private parent" }
            ]
        });
        new BAttribute({
            noteId: "privateParent", type: "label", name: "shareHiddenFromTree", value: "", isInheritable: true
        });
        new BBranch({ branchId: "privateParent_cloned", noteId: "cloned", parentNoteId: "privateParent" });
        const hiddenIds = [ "templated", "inheriting", "cloned" ];
        buildShareTree([ {
            id: "docs",
            content: "",
            children: [
                { "id": "shown", "content": "", "#projectShown": "" },
                { "id": "templated", "content": "", "~template": "hidingTemplate", "#projectTemplated": "" },
                { "id": "inheriting", "content": "", "~inherit": "hidingSource", "#projectInheriting": "" },
                { "id": "cloned", "content": "", "#projectCloned": "" }
            ]
        } ]);

        expect(readJson("/share/api/notes/:noteId", { params: { noteId: "docs" } }).childNoteIds)
            .toEqual([ "shown" ]);
        expect(hiddenIds.filter((noteId) => isVisibleInShareTree("docs", [ "docs", noteId ])))
            .toEqual([]);
        expect(readJson("/share/api/attribute-names", { query: { type: "label", query: "project" } }))
            .toEqual([ "projectShown" ]);
        // The notes stay readable by their URL.
        expect(hiddenIds.map((noteId) => request("/share/api/notes/:noteId", { params: { noteId } }).status))
            .toEqual([ 200, 200, 200 ]);
    });

    it("sanitizes an SVG note and locks it down with a content security policy", () => {
        buildShareTree([ {
            id: "svgNote",
            type: "image",
            mime: "image/svg+xml",
            content: `<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`
        } ]);

        const reply = request("/share/api/images/:noteId/:filename", { params: { noteId: "svgNote", filename: "x.svg" } });
        expect(reply.status).toBe(200);
        expect(reply.headers["Content-Type"]).toBe("image/svg+xml");
        expect(reply.headers["Content-Security-Policy"]).toContain("default-src 'none'");
        expect(String(reply.body)).not.toContain("<script>");
    });

    it("marks a note that opts out of robot indexing, and only that note", () => {
        buildShareTree([
            { id: "indexedNote", content: "<p>a</p>" },
            { id: "unindexedNote", content: "<p>b</p>", "#shareDisallowRobotIndexing": "true" }
        ]);

        expect(request("/share/:shareId", { params: { shareId: "unindexedNote" } }).headers["X-Robots-Tag"]).toBe("noindex");
        expect(request("/share/:shareId", { params: { shareId: "indexedNote" } }).headers).not.toHaveProperty("X-Robots-Tag");
    });

    it("answers 404 for an unknown note and refuses the share index while it is disabled", () => {
        const missing = request("/share/:shareId", { params: { shareId: "nothingHere" } });
        expect(missing.status).toBe(404);
        expect(String(missing.body)).toContain("<html");

        buildShareTree([]);
        shaca.shareIndexEnabled = false;
        expect(request("/share/api/notes/:noteId", { params: { noteId: shareRoot.SHARE_ROOT_NOTE_ID } }).status).toBe(403);
    });

    it("declares one handler per published route path", () => {
        for (const path of SHARE_ROUTE_PATHS) {
            expect(typeof getShareRoute(path).handle, path).toBe("function");
        }

        const routes = getShareRoutes();
        expect(routes.map((route) => route.path)).toEqual([ ...SHARE_ROUTE_PATHS ]);
        for (const route of routes) {
            expect(route.handle, route.path).toBe(getShareRoute(route.path).handle);
        }
    });

    it("answers 503 until the share provider is ready and lets unexpected errors through", () => {
        buildShareTree([ { id: "readyNote", content: "<p>Ready</p>" } ]);
        const isReady = vi.spyOn(getShareProvider(), "isReady").mockReturnValue(false);
        const reply = request("/share/:shareId", { params: { shareId: "readyNote" } });
        expect(reply.status).toBe(503);
        expect(String(reply.body)).toContain("still initializing");
        isReady.mockRestore();
        expect(request("/share/:shareId", { params: { shareId: "readyNote" } }).status).toBe(200);

        const failing = {
            path: "/share/" as const,
            handle: (): ShareReply => {
                throw new Error("unexpected failure");
            }
        };
        expect(() => handleShareRequest(failing, buildRequest("/share/"))).toThrow("unexpected failure");
    });

    it("answers 404 when a route's id parameter is missing", () => {
        buildShareTree([]);

        expect(String(request("/share/:shareId").body)).toContain("<html");
        for (const path of [
            "/share/:shareId",
            "/share/api/notes/:noteId",
            "/share/api/notes/:noteId/download",
            "/share/api/notes/:noteId/view",
            "/share/api/images/:noteId/:filename",
            "/share/api/attachments/:attachmentId/image/:filename",
            "/share/api/attachments/:attachmentId/download",
            "/share/api/notes/:noteId/attachments",
            "/share/api/notes/:noteId/blob",
            "/share/api/attachments/:attachmentId/all",
            "/share/api/attachments/:attachmentId/blob",
            "/share/api/note-map/:noteId/:mapType",
            "/share/api/relation-map/:noteId",
            "/share/api/script/bundle/:noteId"
        ] as const) {
            expect(request(path).status, path).toBe(404);
        }
    });

    it("sandboxes a note viewed inline unless it is a PDF", () => {
        buildShareTree([
            { id: "htmlFile", type: "file", mime: "text/html", content: "<script>alert(1)</script>" },
            { id: "pdfFile", type: "file", mime: "application/pdf", content: "%PDF" }
        ]);
        const view = (noteId: string) => request("/share/api/notes/:noteId/view", { params: { noteId } });

        const html = view("htmlFile");
        expect(html).toMatchObject({ status: 200, body: "<script>alert(1)</script>" });
        expect(html.headers).toMatchObject({
            "Content-Type": "text/html",
            "Content-Security-Policy": "sandbox",
            "X-Content-Type-Options": "nosniff"
        });

        const pdf = view("pdfFile");
        expect(pdf).toMatchObject({ status: 200, body: "%PDF" });
        expect(pdf.headers).not.toHaveProperty("Content-Security-Policy");
    });

    it("answers a range of a viewed note or a downloaded attachment, for media players", () => {
        buildShareTree([
            {
                id: "clipNote", type: "file", mime: "video/mp4", content: "0123456789",
                attachments: [ { id: "clipAttachment", role: "file", mime: "audio/mpeg" } ]
            }
        ]);
        stubAttachmentContent("clipAttachment", encodeUtf8("abcdef"));
        const view = (range?: string) => request("/share/api/notes/:noteId/view", {
            params: { noteId: "clipNote" }, headers: range ? { range } : {}
        });
        const download = (range: string) => request("/share/api/attachments/:attachmentId/download", {
            params: { attachmentId: "clipAttachment" }, headers: { range }
        });

        const whole = view();
        expect(whole).toMatchObject({ status: 200, body: "0123456789" });
        expect(whole.headers).toMatchObject({ "Accept-Ranges": "bytes", "Content-Type": "video/mp4" });
        expect(whole.headers).not.toHaveProperty("Content-Range");

        const slice = view("bytes=2-4");
        expect(slice.status).toBe(206);
        expect(decodeUtf8(slice.body as Uint8Array)).toBe("234");
        expect(slice.headers).toMatchObject({ "Content-Range": "bytes 2-4/10" });

        const tail = download("bytes=4-");
        expect(tail.status).toBe(206);
        expect(decodeUtf8(tail.body as Uint8Array)).toBe("ef");
        expect(tail.headers).toMatchObject({
            "Content-Range": "bytes 4-5/6", "Content-Type": "audio/mpeg"
        });

        expect(download("bytes=9-")).toMatchObject({
            status: 416, headers: { "Content-Range": "bytes */6" }
        });

        stubAttachmentContent("clipAttachment", undefined);
        expect(download("bytes=0-")).toMatchObject({ status: 200, body: undefined });
    });

    it("locks a raw SVG note down with a content security policy, but not raw HTML", () => {
        buildShareTree([
            { id: "rawSvg", type: "image", mime: "image/svg+xml", content: "<svg/>", "#shareRaw": "" },
            { id: "rawHtml", content: "<p>Raw</p>", "#shareRaw": "" }
        ]);

        const svg = request("/share/:shareId", { params: { shareId: "rawSvg" } });
        expect(svg.headers).toMatchObject({
            "Content-Type": "image/svg+xml",
            "X-Content-Type-Options": "nosniff"
        });
        expect(svg.headers["Content-Security-Policy"]).toContain("default-src 'none'");
        expect(svg.body).toBe("<svg/>");

        const html = request("/share/:shareId", { params: { shareId: "rawHtml" } });
        expect(html.headers["Content-Type"]).toBe("text/html");
        expect(html.headers).not.toHaveProperty("Content-Security-Policy");
        expect(html.body).toBe("<p>Raw</p>");
    });

    it("keeps the scripts of a page that others than admins can edit away from the session", () => {
        buildShareTree([
            { id: "memberHtml", content: "<p>Raw</p>", "#shareRaw": "" },
            { "id": "memberPage", "content": "<p>host</p>", "~shareHtml": "memberSnippet" },
            { id: "memberSnippet", type: "code", mime: "text/html", content: "<meta name=snippet>" }
        ]);
        vi.spyOn(scriptTrust, "canOnlyAdminsEdit").mockReturnValue(false);
        for (const shareId of [ "memberHtml", "memberPage" ]) {
            expect(request("/share/:shareId", { params: { shareId } }).headers["Content-Security-Policy"], shareId)
                .toMatch(/^sandbox allow-scripts (?!.*allow-same-origin)/);
        }
    });

    it("withholds an included note behind credentials until the request presents them", () => {
        buildShareTree([
            {
                id: "hostNote",
                content: `<section class="include-note" data-note-id="lockedEmbed">&nbsp;</section>`
            },
            { "id": "lockedEmbed", "content": "<p>embedded secret</p>", "#shareCredentials": "root:hunter2" }
        ]);

        const anonymous = String(request("/share/:shareId", { params: { shareId: "hostNote" } }).body);
        expect(anonymous).toContain("include-note-forbidden");
        expect(anonymous).not.toContain("embedded secret");

        const authorized = String(request("/share/:shareId", {
            params: { shareId: "hostNote" },
            headers: { authorization: `Basic ${encodeBase64("root:hunter2")}` }
        }).body);
        expect(authorized).toContain("embedded secret");
        expect(authorized).not.toContain("include-note-forbidden");
    });

    it("leaves out the ~shareHtml snippets and ~shareTemplate the request cannot read", () => {
        vi.spyOn(getShareProvider(), "isScriptingEnabled").mockReturnValue(true);
        const logError = vi.spyOn(getLog(), "error").mockImplementation(() => {});
        const html = { type: "code", mime: "text/html" };
        const ejs = { type: "code", mime: "application/x-ejs" };
        const locked = { "#shareCredentials": "root:hunter2" };
        buildShareTree([
            { "id": "snippetHost", "content": "<p>host</p>", "~shareHtml": "lockedSnippet" },
            { ...html, ...locked, id: "lockedSnippet", content: "<meta name=snippet-secret>" },
            { "id": "protectedHost", "content": "<p>host</p>", "~shareHtml": "protectedSnippet" },
            { ...html, id: "protectedSnippet", content: "ciphertext", isProtected: true },
            { "id": "templateHost", "content": "<p>host</p>", "~shareTemplate": "lockedTemplate" },
            { ...ejs, ...locked, id: "lockedTemplate", content: "<main>template secret</main>" },
            { "id": "partHost", "content": "<p>host</p>", "~shareTemplate": "partTemplate" },
            {
                ...ejs,
                id: "partTemplate",
                content: `<main><%- include("part") %></main>`,
                children: [ { ...ejs, ...locked, title: "part", content: "<i>part secret</i>" } ]
            }
        ]);
        const page = (shareId: string, authorization?: string) => String(request(
            "/share/:shareId",
            { params: { shareId }, headers: authorization ? { authorization } : {} }
        ).body);
        const authorization = `Basic ${encodeBase64("root:hunter2")}`;

        expect(page("snippetHost")).not.toContain("snippet-secret");
        expect(page("snippetHost", authorization)).toContain("snippet-secret");
        expect(page("protectedHost")).not.toContain("ciphertext");

        for (const [ shareId, secret, authorized ] of [
            [ "templateHost", "template secret", "<main>template secret</main>" ],
            [ "partHost", "part secret", "<main><i>part secret</i></main>" ]
        ]) {
            const anonymous = page(shareId);
            expect(anonymous).not.toContain(secret);
            expect(anonymous).toContain("<p>host</p>");
            expect(page(shareId, authorization)).toBe(authorized);
        }
        expect(logError.mock.calls.map(([ message ]) => String(message))).toStrictEqual([
            expect.stringContaining("Unable to read child note: part.")
        ]);
    });

    it("refuses credentials that are not Basic or that the decoder rejects", () => {
        buildShareTree([
            { "id": "lockedNote", "content": "<p>classified</p>", "#shareCredentials": "root:hunter2" }
        ]);
        const valid = `Basic ${encodeBase64("root:hunter2")}`;
        const fetchNote = (authorization: string) => request("/share/api/notes/:noteId", {
            params: { noteId: "lockedNote" },
            headers: { authorization }
        }).status;

        expect(fetchNote(`Bearer ${encodeBase64("root:hunter2")}`)).toBe(401);

        vi.spyOn(getCrypto(), "base64Decode").mockImplementationOnce(() => {
            throw new Error("invalid base64");
        });
        expect(fetchNote(valid)).toBe(401);
        expect(fetchNote(valid)).toBe(200);
    });

    it("serves the SVG a canvas, mermaid, mind map or handwriting note renders to, sanitized", () => {
        buildShareTree([
            {
                id: "canvasNote",
                type: "canvas",
                mime: "application/json",
                content: "{}",
                attachments: [
                    { id: "canvasExport", title: NOTE_TYPE_IMAGE_ATTACHMENTS.canvas, mime: "image/svg+xml" }
                ]
            },
            {
                id: "mermaidNote",
                type: "mermaid",
                mime: "text/mermaid",
                content: JSON.stringify({ svg: `<svg id="legacy"><script>alert(1)</script></svg>` })
            },
            { id: "mindMapNote", type: "mindMap", mime: "application/json", content: "not json" },
            {
                id: "handwritingNote",
                type: "code",
                mime: "application/vnd.triliumnotes.handwriting+json",
                content: "{\"version\":1,\"strokes\":[]}",
                attachments: [
                    { id: "handwritingExport", title: NOTE_TYPE_IMAGE_ATTACHMENTS.handwriting, mime: "image/svg+xml" }
                ]
            },
            {
                id: "pluginNote",
                type: "plugin",
                mime: "text/vnd.abc",
                content: "X:1",
                attachments: [
                    { id: "pluginExport", title: NOTE_TYPE_IMAGE_ATTACHMENTS.plugin, mime: "image/svg+xml" }
                ]
            },
            {
                id: "binaryExport",
                type: "canvas",
                mime: "application/json",
                content: JSON.stringify({ svg: `<svg id="fallback"/>` }),
                attachments: [ { id: "binaryAttachment", title: NOTE_TYPE_IMAGE_ATTACHMENTS.canvas } ]
            }
        ]);
        stubAttachmentContent("canvasExport", `<svg id="export" onload="alert(1)"/>`);
        stubAttachmentContent("binaryAttachment", encodeUtf8("<svg id=\"binary\"/>"));
        stubAttachmentContent("handwritingExport", `<svg id="ink"/>`);
        stubAttachmentContent("pluginExport", `<svg id="sheet"/>`);
        const image = (noteId: string) => request("/share/api/images/:noteId/:filename", {
            params: { noteId, filename: "x.svg" }
        });

        const canvas = image("canvasNote");
        expect(canvas.status).toBe(200);
        expect(canvas.headers).toMatchObject({
            "Content-Type": "image/svg+xml",
            "X-Content-Type-Options": "nosniff"
        });
        expect(canvas.headers["Content-Security-Policy"]).toContain("default-src 'none'");
        expect(canvas.body).toBe(`<svg id="export"/>`);

        // Before attachments existed, the SVG lived under the `svg` key of the note's own JSON.
        expect(image("mermaidNote").body).toBe(`<svg id="legacy"></svg>`);
        expect(image("binaryExport").body).toBe(`<svg id="fallback"/>`);
        expect(image("mindMapNote").body).toBe("<svg/>");
        expect(image("handwritingNote").body).toBe(`<svg id="ink"/>`);
        expect(image("pluginNote").body).toBe(`<svg id="sheet"/>`);

        for (const content of [ "", "5", "{}", "{\"svg\":1}", "{\"svg\":\"\"}" ]) {
            const legacyNote = shaca.getNote("mindMapNote");
            legacyNote.getContent = () => content;
            expect(image("mindMapNote").body, content).toBe("<svg/>");
        }
    });

    it("serves an image attachment and downloads any attachment, behind its owner's checks", () => {
        buildShareTree([
            {
                "id": "attachmentOwner",
                "content": "<p>Owner</p>",
                "#shareDisallowRobotIndexing": "true",
                "attachments": [
                    { id: "pngAttachment", role: "image", mime: "image/png", title: "picture.png" },
                    { id: "svgAttachment", role: "image", mime: "image/svg+xml", title: "drawing.svg" },
                    { id: "fileAttachment", role: "file", mime: "application/pdf", title: "report.pdf" }
                ]
            },
            {
                id: "protectedOwner",
                content: "<p>Secret</p>",
                isProtected: true,
                attachments: [ { id: "protectedAttachment", role: "image", mime: "image/png" } ]
            },
            {
                "id": "lockedOwner",
                "content": "<p>Locked</p>",
                "#shareCredentials": "root:hunter2",
                "attachments": [ { id: "lockedAttachment", role: "image", mime: "image/png" } ]
            }
        ]);
        const pngBytes = new Uint8Array([ 0x89, 0x50, 0x4e, 0x47 ]);
        stubAttachmentContent("pngAttachment", pngBytes);
        stubAttachmentContent("svgAttachment", encodeUtf8(`<svg><script>alert(1)</script></svg>`));
        stubAttachmentContent("fileAttachment", "%PDF");
        for (const attachmentId of [ "protectedAttachment", "lockedAttachment" ]) {
            stubAttachmentContent(attachmentId, "attachment bytes");
        }
        const image = (attachmentId: string) => request(
            "/share/api/attachments/:attachmentId/image/:filename",
            { params: { attachmentId, filename: "x" } }
        );
        const download = (attachmentId: string) => request(
            "/share/api/attachments/:attachmentId/download",
            { params: { attachmentId } }
        );

        const png = image("pngAttachment");
        expect(png).toMatchObject({ status: 200, body: pngBytes });
        expect(png.headers).toEqual({
            "X-Robots-Tag": "noindex",
            "Content-Type": "image/png",
            "Content-Security-Policy": "sandbox",
            "X-Content-Type-Options": "nosniff"
        });

        const svg = image("svgAttachment");
        expect(svg.body).toBe("<svg></svg>");
        expect(svg.headers).toMatchObject({ "X-Robots-Tag": "noindex", "Content-Type": "image/svg+xml" });
        expect(svg.headers["Content-Security-Policy"]).toContain("default-src 'none'");

        stubAttachmentContent("svgAttachment", undefined);
        expect(image("svgAttachment")).toMatchObject({ status: 200, body: "" });

        expect(image("fileAttachment").status).toBe(400);
        const pdf = download("fileAttachment");
        expect(pdf).toMatchObject({ status: 200, body: "%PDF" });
        expect(pdf.headers).toMatchObject({
            "X-Robots-Tag": "noindex",
            "Content-Type": "application/pdf",
            "Cache-Control": "no-cache, no-store, must-revalidate"
        });
        expect(pdf.headers["Content-Disposition"]).toContain("report.pdf");

        for (const route of [ image, download ]) {
            const missing = route("noSuchAttachment");
            expect(missing.status).toBe(404);
            expect(String(missing.body)).toContain("noSuchAttachment");

            const protectedReply = route("protectedAttachment");
            expect(protectedReply.status).toBe(404);
            expect(String(protectedReply.body)).not.toContain("attachment bytes");

            expect(route("lockedAttachment").status).toBe(401);
        }
    });

    it("searches the share tree and returns only the results the caller can see", () => {
        buildShareTree([
            {
                id: "docs",
                title: "Docs",
                content: "",
                children: [
                    { id: "visible", title: "Visible", content: "" },
                    { "id": "labelHidden", "title": "Label hidden", "content": "", "#shareHiddenFromTree": "" },
                    { id: "branchHidden", title: "Branch hidden", content: "" },
                    { "id": "locked", "title": "Locked", "content": "", "#shareCredentials": "root:hunter2" },
                    { id: "protectedNote", title: "Protected", content: "", isProtected: true }
                ]
            },
            { id: "outside", title: "Outside", content: "" }
        ]);
        shaca.shareIndexEnabled = true;
        shaca.getBranchFromChildAndParent("branchHidden", "docs").isHidden = true;

        const visible = new SearchResult([ "root", "_share", "docs", "visible" ]);
        visible.score = 7;
        visible.contentSnippet = "plain snippet";
        visible.highlightedContentSnippet = "<b>plain</b> snippet";
        const results = [
            visible,
            ...[ "labelHidden", "branchHidden", "locked", "protectedNote" ]
                .map((noteId) => new SearchResult([ "root", "_share", "docs", noteId ])),
            new SearchResult([ "root", "notShared" ]),
            new SearchResult([ "root", "outside" ]),
            new SearchResult([ "root", "_share", "visible" ]),
            new SearchResult([ "root", "_share", "notShared", "visible" ])
        ];
        // The spies replace the search service on its shared default export, which handlers.ts
        // already holds; a vi.mock() of the module would not reach that instance.
        const findResults = vi.spyOn(searchService, "findResultsWithQuery").mockReturnValue(results);
        const buildDetails = vi.spyOn(searchService, "buildSearchResultDetails").mockReturnValue([]);
        const search = (query: ShareRequest["query"], authorization?: string) => request(
            "/share/api/notes",
            { query, headers: authorization ? { authorization } : {} }
        );
        const titles = (reply: ShareReply) => {
            const { results: found } = JSON.parse(String(reply.body)) as { results: { title: string }[] };
            return found.map((result) => result.title);
        };

        const anonymous = search({ search: "anything" });
        expect(anonymous.status).toBe(200);
        expect(JSON.parse(String(anonymous.body))).toEqual({
            results: [ {
                id: "visible",
                noteId: "visible",
                title: "Visible",
                score: 7,
                path: "Docs / Visible",
                snippet: "plain snippet",
                highlightedSnippet: "<b>plain</b> snippet"
            } ]
        });
        expect(findResults.mock.lastCall?.[1]).toMatchObject({ ancestorNoteId: "_share", allowRegex: false });
        expect(buildDetails.mock.lastCall?.[0]).toEqual([ visible ]);

        const authorized = search({ search: "anything" }, `Basic ${encodeBase64("root:hunter2")}`);
        expect(titles(authorized)).toEqual([ "Visible", "Locked" ]);

        const scoped = JSON.parse(String(search({ search: "anything", ancestorNoteId: "docs" }).body));
        expect(scoped.results[0].path).toBe("Visible");

        expect(search({ search: "anything", ancestorNoteId: [ "docs", "outside" ] }).status).toBe(400);
        expect(search({}).status).toBe(400);
        expect(search({ search: "   " }).status).toBe(400);
        expect(search({ search: [ "a", "b" ] }).status).toBe(400);
    });

    it("filters a shared collection to the matches the caller can see, with the tokens to highlight", () => {
        buildShareTree([ {
            id: "board",
            title: "Board",
            content: "",
            children: [
                { id: "seen", title: "Seen", content: "" },
                { "id": "guarded", "title": "Guarded", "content": "", "#shareCredentials": "root:hunter2" },
                { id: "secret", title: "Secret", content: "", isProtected: true }
            ]
        } ]);
        vi.spyOn(searchService, "findResultsWithQuery").mockImplementation((_query, context) => {
            context.highlightedTokens.push("seen");
            return [ "seen", "guarded", "secret", "unshared" ]
                .map((noteId) => new SearchResult([ "root", "_share", "board", noteId ]));
        });
        const filter = (query: ShareRequest["query"], authorization?: string) => request(
            "/share/api/search", { query, headers: authorization ? { authorization } : {} });

        const reply = filter({ searchString: "seen", ancestorNoteId: "board" });
        expect(reply.status).toBe(200);
        expect(JSON.parse(String(reply.body))).toMatchObject({
            searchResultNoteIds: [ "seen" ],
            highlightedTokens: [ expect.objectContaining({ token: "seen" }) ],
            error: null
        });
        const authorized = filter({ searchString: "seen", ancestorNoteId: "board" },
            `Basic ${encodeBase64("root:hunter2")}`);
        expect(JSON.parse(String(authorized.body)).searchResultNoteIds).toEqual([ "seen", "guarded" ]);

        const lastContext = () => vi.mocked(searchService.findResultsWithQuery).mock.lastCall?.[1];
        const includesArchived = () => lastContext()?.includeArchivedNotes;
        expect(lastContext()?.allowRegex).toBe(false);
        expect(includesArchived()).toBe(true);
        filter({ searchString: "seen", ancestorNoteId: "board", includeArchivedNotes: "false" });
        expect(includesArchived()).toBe(false);

        expect(filter({ ancestorNoteId: "board" }).status).toBe(400);
        expect(filter({ searchString: "seen" }).status).toBe(400);
        expect(filter({ searchString: "seen", ancestorNoteId: "missing" }).status).toBe(404);
    });

    it("completes attribute names only from the notes the caller can read in the tree", () => {
        buildShareTree([
            { "id": "open", "title": "Open", "content": "", "#projectPhase": "", "~projectOwner": "open" },
            { "id": "guarded", "title": "Guarded", "content": "", "#projectBudget": "",
                "#shareCredentials": "root:hunter2" },
            { "id": "secret", "title": "Secret", "content": "", "#projectSecret": "", "isProtected": true },
            { "id": "hidden", "title": "Hidden", "content": "", "#shareHiddenFromTree": "", "#projectHidden": "",
                "children": [ { "id": "belowHidden", "title": "Below", "content": "", "#projectDraft": "" } ] }
        ]);
        const names = (query: ShareRequest["query"], authorization?: string) => {
            const reply = request("/share/api/attribute-names",
                { query, headers: authorization ? { authorization } : {} });
            return reply.status === 200 ? JSON.parse(String(reply.body)) as string[] : reply.status;
        };

        // A note the share does not hold names nothing, whatever the database holds.
        buildNote({ id: "unshared", title: "Unshared", "#projectPayroll": "" });
        expect(names({ type: "label", query: "PROJECT" })).toEqual([ "projectPhase" ]);
        expect(names({ type: "label", query: "project" }, `Basic ${encodeBase64("root:hunter2")}`))
            .toEqual([ "projectBudget", "projectPhase" ]);
        expect(names({ type: "relation", query: "project" })).toEqual([ "projectOwner" ]);
        // The built-in names are the app's own, so a visitor is offered them too.
        expect(names({ type: "label", query: "shareAlias" })).toEqual([ "shareAlias" ]);

        expect(names({ type: "attribute", query: "project" })).toBe(400);
        expect(names({ type: "label" })).toBe(400);
    });

    it("lists the children of the share root only while the index is enabled", () => {
        const probe = { id: "probe", title: "Probe", content: "" };
        buildShareTree([ probe, { id: "unlisted", title: "Unlisted", content: "" } ]);
        new SAttribute([ "probeRelation", "probe", "relation", "probe", shareRoot.SHARE_ROOT_NOTE_ID, false, 0 ]);
        const listTree = (noteIds: string) =>
            String(request("/share/api/tree", { query: { noteIds } }).body);

        // A page can name the share root through a relation as well.
        for (const noteIds of [ shareRoot.SHARE_ROOT_NOTE_ID, "probe" ]) {
            expect(listTree(noteIds)).not.toContain("unlisted");
        }
        expect(listTree("probe")).toContain("Probe");

        shaca.shareIndexEnabled = true;
        expect(listTree(shareRoot.SHARE_ROOT_NOTE_ID)).toContain("unlisted");
    });

    it("reads the notes, attachments and blobs of only the readable notes for an app view", () => {
        buildShareTree([
            {
                id: "viewParent",
                title: "Parent",
                content: "<p>Parent body</p>",
                children: [ { id: "viewChild", title: "Child", content: "" } ],
                attachments: [
                    { id: "firstAttachment", role: "file", mime: "text/plain", title: "a.txt" },
                    { id: "secondAttachment", role: "file", mime: "text/plain", title: "b.txt" }
                ]
            },
            { "id": "viewLocked", "content": "", "#shareCredentials": "root:hunter2" }
        ]);
        stubAttachmentContent("firstAttachment", "first text");
        const noteIds = "viewParent,viewLocked,noSuchNote";

        const tree = readJson("/share/api/tree", { query: { noteIds } });
        expect(tree.notes.map((note: { noteId: string }) => note.noteId))
            .toEqual([ "viewParent", "viewChild" ]);
        expect(tree.branches)
            .toMatchObject([ { noteId: "viewChild", parentNoteId: "viewParent" } ]);
        expect(readJson("/share/api/tree").notes).toEqual([]);

        const attachments = readJson("/share/api/notes/:noteId/attachments",
            { params: { noteId: "viewParent" } });
        expect(attachments).toMatchObject([
            { attachmentId: "firstAttachment", ownerId: "viewParent", contentLength: 0 },
            { attachmentId: "secondAttachment", ownerId: "viewParent", title: "b.txt" }
        ]);
        expect(readJson("/share/api/attachments/:attachmentId/all",
            { params: { attachmentId: "secondAttachment" } })).toEqual(attachments);

        expect(readJson("/share/api/notes/:noteId/blob", { params: { noteId: "viewParent" } }))
            .toMatchObject({ content: "<p>Parent body</p>", contentLength: 18 });
        expect(readJson("/share/api/attachments/:attachmentId/blob",
            { params: { attachmentId: "firstAttachment" } }))
            .toMatchObject({ content: "first text", contentLength: 10 });
        const lockedBlob = request("/share/api/notes/:noteId/blob",
            { params: { noteId: "viewLocked" } });
        expect(lockedBlob.status).toBe(401);
    });

    it("draws a note map, a relation map and a script bundle of only the readable notes", () => {
        const frontendMime = "application/javascript;env=frontend";
        buildShareTree([
            {
                id: "mapRoot",
                type: "noteMap",
                content: "",
                children: [
                    { id: "mapReadable", content: "" },
                    { "id": "mapLocked", "content": "", "#shareCredentials": "root:hunter2" },
                    {
                        "id": "mapHidden", "content": "", "#shareHiddenFromTree": "",
                        "children": [ { id: "mapBelowHidden", content: "" } ]
                    }
                ]
            },
            {
                id: "relationMap",
                type: "relationMap",
                content: JSON.stringify({ notes: [ { noteId: "mapLocked" }, {} ] })
            },
            { id: "scriptNote", type: "code", mime: frontendMime, content: "run()" }
        ]);
        buildNote({
            id: "mapRoot",
            type: "noteMap",
            "~seeAlso": "mapReadable",
            "~private": "mapLocked",
            children: [
                { id: "mapReadable" }, { id: "mapLocked" }, { id: "mapUnshared" },
                { id: "mapHidden", children: [ { id: "mapBelowHidden" } ] }
            ]
        });
        buildNote({ id: "relationMap", type: "relationMap" });
        buildNote({ id: "scriptNote", type: "code", mime: frontendMime });
        const noteMap = (mapType: string, query: ShareRequest["query"] = {}) =>
            request("/share/api/note-map/:noteId/:mapType",
                { params: { noteId: "mapRoot", mapType }, query });

        const tree = JSON.parse(String(noteMap("tree").body));
        expect(tree.notes.map(([ noteId ]: [ string ]) => noteId).sort())
            .toEqual([ "mapReadable", "mapRoot" ]);
        expect(tree.links).toHaveLength(1);
        // Counted from the notes the caller can read and the share tree lists, so a count reveals
        // no locked, unshared or hidden note.
        expect(tree.noteIdToDescendantCountMap).toEqual({ mapRoot: 1, mapReadable: 0 });
        const linkMap = noteMap("link",
            { excludeRelation: "imageLink", includeRelation: [ "author" ] });
        expect(JSON.parse(String(linkMap.body)).links).toEqual([]);
        // The link map of the root follows its relations to the notes the caller can read only.
        const rootLinks = JSON.parse(String(noteMap("rootLinks", { depth: "1" }).body));
        expect(rootLinks.notes.map(([ noteId ]: [ string ]) => noteId).sort())
            .toEqual([ "mapReadable", "mapRoot" ]);
        // Counted from the notes the caller can read: the hidden note and its child, not the locked
        // or unshared ones.
        expect(rootLinks.noteIdToDescendantCountMap).toEqual({ mapRoot: 3, mapReadable: 0 });
        expect(noteMap("bogus").status).toBe(404);

        expect(readJson("/share/api/relation-map/:noteId", { params: { noteId: "relationMap" } })
            .noteTitles).toEqual({});

        const scriptBundle = vi.spyOn(scriptService, "getScriptBundleForFrontend");
        const bundle = () => request("/share/api/script/bundle/:noteId",
            { params: { noteId: "scriptNote" } });
        const bundleOf = (allNoteIds: string[]) =>
            ({ script: "run()", html: "", allNoteIds }) as never;
        scriptBundle.mockReturnValue(bundleOf([ "scriptNote" ]));
        expect(JSON.parse(String(bundle().body))).toMatchObject({ script: "run()" });
        scriptBundle.mockReturnValue(bundleOf([ "scriptNote", "mapLocked" ]));
        expect(bundle().status).toBe(404);
        becca.reset();
        expect(JSON.parse(String(bundle().body)))
            .toEqual({ message: "Note 'scriptNote' has no script to run." });
    });

    it("answers a search only from the notes the caller can read, wherever the query walks", () => {
        becca.reset();
        buildNote({
            id: "root",
            title: "root",
            children: [
                { id: "_hidden", title: "Hidden", children: [ {
                    id: "_share",
                    title: "Shared Notes",
                    children: [
                        { id: "publicPage", title: "Public page",
                            children: [ { id: "sharedChild", title: "Shared child" } ] },
                        { "id": "guardedPage", "title": "Guarded", "#shareCredentials": "root:hunter2" }
                    ]
                } ] },
                { id: "personal", title: "Personal" },
                { "id": "privateTemplate", "title": "Template", "#template": "", "#codename": "zanzibar" }
            ]
        });
        const secret = getContext().init(() => noteService.createNewNote({
            parentNoteId: "personal", title: "Bank login", content: "password=Tr0ub4dor", type: "text"
        }).note);
        new BAttribute({ noteId: secret.noteId, type: "label", name: "pin", value: "1234" });
        new BAttribute({ noteId: "publicPage", type: "relation", name: "ref", value: secret.noteId });
        new BAttribute({ noteId: "publicPage", type: "relation", name: "template", value: "privateTemplate" });
        new BBranch({ branchId: "personal_sharedChild", noteId: "sharedChild", parentNoteId: "personal" });
        buildShareTree([
            { id: "publicPage", title: "Public page", content: "",
                children: [ { id: "sharedChild", title: "Shared child", content: "" } ] },
            { "id": "guardedPage", "title": "Guarded", "content": "", "#shareCredentials": "root:hunter2" }
        ]);
        // createNewNote() emits an entity event that marks shaca unloaded.
        shaca.loaded = true;
        vi.spyOn(searchService, "buildSearchResultDetails").mockReturnValue([]);

        const notes = (search: string) => (readJson("/share/api/notes",
            { query: { ancestorNoteId: "publicPage", search } }).results as { noteId: string }[])
            .map((result) => result.noteId);
        const filter = (searchString: string) => readJson("/share/api/search",
            { query: { ancestorNoteId: "publicPage", searchString } }).searchResultNoteIds as string[];
        const fromRoot = "note.parents.parents.parents.children.children";
        const queries = [
            `${fromRoot}.title = "Bank login"`,
            `${fromRoot}.content *=* "Tr0ub4dor"`,
            `${fromRoot}.labels.pin = "1234"`,
            `note.children.parents.title = "Personal"`,
            `note.parents.children.title = "Guarded"`,
            `note.links.title = "Bank login"`,
            `~ref.content *=* "Tr0ub4dor"`,
            `#codename`,
            `#codename = "zanzibar"`,
            `#codename *=* "zan"`
        ];

        // The share root lists every share, so a query reads it only while the index is enabled.
        const throughRoot = `note.parents.title = "Shared Notes"`;
        expect([ notes(throughRoot), filter(throughRoot) ]).toEqual([ [], [] ]);
        shaca.shareIndexEnabled = true;
        for (const readable of [ throughRoot, `note.children.title = "Shared child"` ]) {
            expect([ notes(readable), filter(readable) ]).toEqual([ [ "publicPage" ], [ "publicPage" ] ]);
        }
        expect(Object.fromEntries(queries.map((query) => [ query, [ notes(query), filter(query) ] ])))
            .toEqual(Object.fromEntries(queries.map((query) => [ query, [ [], [] ] ])));
    });

    it("reads a search string without running it, answering its error", () => {
        const lint = (query: ShareRequest["query"]) => request("/share/api/search/lint", { query });
        vi.spyOn(searchService, "validateSearchQuery").mockImplementation((query) =>
            (query === "#" ? "Misplaced or incomplete expression" : null));

        expect(JSON.parse(String(lint({ searchString: "#" }).body))).toEqual({ error: "Misplaced or incomplete expression" });
        expect(JSON.parse(String(lint({ searchString: "title" }).body))).toEqual({ error: null });
        expect(lint({}).status).toBe(400);
    });
});

function stubAttachmentContent(attachmentId: string, content: string | Uint8Array | undefined) {
    const attachment = shaca.getAttachment(attachmentId);
    attachment.getContent = () => content;
}

/** Builds the `_share` subtree the renderer walks up to, and returns its root. */
function buildShareTree(children: Parameters<typeof buildShareNote>[0][]) {
    return buildShareNote({ id: shareRoot.SHARE_ROOT_NOTE_ID, title: "Shared Notes", content: "", children });
}

function request(path: ShareRoutePath, overrides: RequestOverrides = {}) {
    return handleShareRequest(getShareRoute(path), buildRequest(path, overrides));
}

function readJson(path: ShareRoutePath, overrides: RequestOverrides = {}) {
    return JSON.parse(String(request(path, overrides).body));
}

type RequestOverrides = Partial<ShareRequest> & { headers?: Record<string, string> };

function buildRequest(path: ShareRoutePath, overrides: RequestOverrides = {}): ShareRequest {
    const { headers = {}, ...rest } = overrides;

    return {
        path: `/share/${path}`,
        params: {},
        query: {},
        getHeader: (name: string) => headers[name.toLowerCase()],
        ...rest
    };
}
