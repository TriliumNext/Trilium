import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import $ from "jquery";

// `link.ts` references the bare global `logError` (normally installed by ws.ts, which setup.ts mocks).
(globalThis as any).logError = (globalThis as any).logError ?? (() => {});

// We re-mock ws.js here (instead of relying on the global setup stub) so we can supply the named
// `logError` export that tree.ts (reached via createLink's note-path resolution) calls. We keep the
// froca-relevant surface (subscribeToMessages / waitForMaxKnownEntityChangeId) intact.
vi.mock("./ws.js", () => {
    const noop = () => {};
    return {
        default: {
            subscribeToMessages: noop,
            waitForMaxKnownEntityChangeId: async () => {},
            logError: noop
        },
        subscribeToMessages: noop,
        logError: noop
    };
});

// Mocks for the heavy / side-effecting collaborators. These avoid pulling in CKEditor / CodeMirror
// (via note_context) and let us assert on the navigation commands link.ts dispatches.
const triggerCommand = vi.fn();
const openTabWithNoteWithHoisting = vi.fn();
const getNoteContextById = vi.fn((_ntxId: string) => ({ noteId: "abcdefghijkl" }));
vi.mock("../components/app_context.js", () => ({
    default: {
        triggerCommand: (...args: unknown[]) => triggerCommand(...args),
        tabManager: {
            openTabWithNoteWithHoisting: (...args: unknown[]) => openTabWithNoteWithHoisting(...args),
            getNoteContextById: (ntxId: string) => getNoteContextById(ntxId)
        }
    }
}));

const showAnchor = vi.fn();
const showBlockReference = vi.fn();
vi.mock("@triliumnext/ckeditor5/src/plugins/block_reference/block_reference_read_only.js", () => ({
    showAnchor: (...args: unknown[]) => showAnchor(...args),
    showBlockReference: (...args: unknown[]) => showBlockReference(...args)
}));

const openInCurrentNoteContext = vi.fn();
vi.mock("../components/note_context.js", () => ({
    openInCurrentNoteContext: (...args: unknown[]) => openInCurrentNoteContext(...args)
}));

const openContextMenu = vi.fn();
vi.mock("../menus/link_context_menu.js", () => ({
    default: {
        openContextMenu: (...args: unknown[]) => openContextMenu(...args)
    }
}));

const showError = vi.fn();
vi.mock("./toast.js", () => ({
    showError: (...args: unknown[]) => showError(...args)
}));

vi.mock("./i18n.js", () => ({
    t: (key: string) => key
}));

import type { CachedTocResponse } from "@triliumnext/commons";

import { buildNote } from "../test/easy-froca";
import froca from "./froca.js";
import treeService from "./tree.js";
import linkService, {
    calculateExtraWindowUrl,
    calculateHash,
    getTocUrl,
    goToLinkExt,
    loadLinkTargetLabel,
    parseNavigationStateFromUrl,
    rememberHeadingTitles,
    setupLinkHandlers
} from "./link.js";
import server from "./server.js";
import utils from "./utils.js";

beforeEach(() => {
    vi.clearAllMocks();
    delete (window as any).electronApi;
});

describe("parseNavigationStateFromUrl", () => {
    it("parses plain searchString", () => {
        const output = parseNavigationStateFromUrl("http://localhost:8080/#?searchString=hello");
        expect(output).toMatchObject({ searchString: "hello" });
    });

    it("parses searchString with hash", () => {
        const output = parseNavigationStateFromUrl("https://github.com/orgs/TriliumNext/discussions/1526#discussioncomment-12656660");
        expect(output).toStrictEqual({});
    });

    it("parses notePath", () => {
        const output = parseNavigationStateFromUrl(`#root/WWaBNf3SSA1b/mQ2tIzLVFKHL`);
        expect(output).toMatchObject({ notePath: "root/WWaBNf3SSA1b/mQ2tIzLVFKHL", noteId: "mQ2tIzLVFKHL" });
    });

    it("parses notePath with spaces", () => {
        const output = parseNavigationStateFromUrl(`  #root/WWaBNf3SSA1b/mQ2tIzLVFKHL`);
        expect(output).toMatchObject({ notePath: "root/WWaBNf3SSA1b/mQ2tIzLVFKHL", noteId: "mQ2tIzLVFKHL" });
    });

    it("parses notePath with extraWindow", () => {
        const output = parseNavigationStateFromUrl(`127.0.0.1:8080/?extraWindow=1#root/QZGqKB7wVZF8?ntxId=0XPvXG`);
        expect(output).toMatchObject({ notePath: "root/QZGqKB7wVZF8", noteId: "QZGqKB7wVZF8" });
    });

    it("parses notePath when extraWindow is not the first query parameter", () => {
        // Standalone carries its environment in the query, so `extraWindow` is not necessarily
        // the parameter right after the `?`.
        const output = parseNavigationStateFromUrl(`127.0.0.1:8080/?safeMode=1&extraWindow=1#root/QZGqKB7wVZF8`);
        expect(output).toMatchObject({ notePath: "root/QZGqKB7wVZF8", noteId: "QZGqKB7wVZF8" });
    });

    it("ignores external URL with internal hash anchor", () => {
        const output = parseNavigationStateFromUrl(`https://en.wikipedia.org/wiki/Bearded_Collie#Health`);
        expect(output).toMatchObject({});
    });

    it("ignores malformed but hash-containing external URL", () => {
        const output = parseNavigationStateFromUrl("https://abc.com/#drop?searchString=firefox");
        expect(output).toStrictEqual({});
    });

    it("ignores non-hash internal path", () => {
        const output = parseNavigationStateFromUrl("/root/abc123");
        expect(output).toStrictEqual({});
    });

    it("returns empty object for undefined / no-hash input", () => {
        expect(parseNavigationStateFromUrl(undefined)).toStrictEqual({});
        expect(parseNavigationStateFromUrl("no-hash-here")).toStrictEqual({});
    });

    it("parses all recognised hash params and warns on unknown ones", () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        const output = parseNavigationStateFromUrl(
            "#root/aaaaaaaaaaaa?ntxId=n1&hoistedNoteId=h1&viewMode=source&attachmentId=att1&bookmark=bm1&popup=1&foo=bar"
        );
        expect(output).toMatchObject({
            notePath: "root/aaaaaaaaaaaa",
            ntxId: "n1",
            hoistedNoteId: "h1",
            openInPopup: true
        });
        expect((output as any).viewScope).toMatchObject({
            viewMode: "source",
            attachmentId: "att1",
            bookmark: "bm1"
        });
        expect(warn).toHaveBeenCalledWith("Unrecognized hash parameter 'foo'.");
        warn.mockRestore();
    });

    it("carries a board reference through, for the column and for the card", () => {
        const column = parseNavigationStateFromUrl("#root/aaaaaaaaaaaa?column=colTodo00001");
        expect((column as any).viewScope).toMatchObject({ column: "colTodo00001" });

        const card = parseNavigationStateFromUrl("#root/aaaaaaaaaaaa?card=card00000001");
        expect((card as any).viewScope).toMatchObject({ card: "card00000001" });
    });

    it("carries a PDF reference through, for the page and for an annotation on it", () => {
        const page = parseNavigationStateFromUrl("#root/aaaaaaaaaaaa?page=5");
        expect((page as any).viewScope).toMatchObject({ page: "5" });

        const heading = parseNavigationStateFromUrl("#root/aaaaaaaaaaaa?page=5&heading=0k3x9aa1h7q2mz.Kp3vXq0aB7.p");
        expect((heading as any).viewScope).toMatchObject({ page: "5", heading: "0k3x9aa1h7q2mz.Kp3vXq0aB7.p" });

        const annotation = parseNavigationStateFromUrl("#root/aaaaaaaaaaaa?page=5&annotation=12R");
        expect((annotation as any).viewScope).toMatchObject({ page: "5", annotation: "12R" });
    });

    it("returns empty object when the note path does not match the id pattern", () => {
        // hash present at index 0, but the path is too short to be a valid note id
        expect(parseNavigationStateFromUrl("#ab")).toStrictEqual({});
    });

    it("parses the app's own address with a query or a slash-less sub-path before the hash", () => {
        const note = { notePath: "root/WWaBNf3SSA1b", noteId: "WWaBNf3SSA1b" };
        const desktop = new URL("https://host/?desktop");
        const mobile = new URL("https://host/?mobile");
        const subPath = new URL("https://host/trilium");

        expect(parseNavigationStateFromUrl("https://host/?desktop#root/WWaBNf3SSA1b", desktop))
            .toMatchObject(note);
        expect(parseNavigationStateFromUrl("https://host/?mobile#root/WWaBNf3SSA1b", mobile))
            .toMatchObject(note);
        expect(parseNavigationStateFromUrl("https://host/trilium#root/WWaBNf3SSA1b", subPath))
            .toMatchObject(note);
        expect(parseNavigationStateFromUrl("https://host/?desktop#?searchString=hello", desktop))
            .toMatchObject({ searchString: "hello" });

        // Another origin or another pathname is an external document, whatever its hash holds.
        expect(parseNavigationStateFromUrl("https://other/?desktop#root/WWaBNf3SSA1b", desktop))
            .toStrictEqual({});
        expect(parseNavigationStateFromUrl("https://host/wiki/Page?x=1#root/WWaBNf3SSA1b", desktop))
            .toStrictEqual({});

        // A different query string, such as the `?print` entry point, is an external document too.
        expect(parseNavigationStateFromUrl("https://host/?print#root/WWaBNf3SSA1b", new URL("https://host/")))
            .toStrictEqual({});
        expect(parseNavigationStateFromUrl("https://host/?print#root/WWaBNf3SSA1b", desktop))
            .toStrictEqual({});
    });

    it("compares against window.location by default", () => {
        const { happyDOM } = window as unknown as { happyDOM: { setURL(url: string): void } };
        const previousUrl = window.location.href;
        happyDOM.setURL("https://host/?desktop");

        try {
            expect(parseNavigationStateFromUrl("https://host/?desktop#root/WWaBNf3SSA1b"))
                .toMatchObject({ notePath: "root/WWaBNf3SSA1b" });
        } finally {
            happyDOM.setURL(previousUrl);
        }
    });
});

describe("calculateHash", () => {
    it("returns an empty string when there is no note path and no params", () => {
        expect(calculateHash({} as any)).toBe("");
    });

    it("builds a hash from the note path only", () => {
        expect(calculateHash({ notePath: "root/abc" } as any)).toBe("#root/abc");
    });

    it("appends all relevant params and skips root hoisted note and default view mode", () => {
        const hash = calculateHash({
            notePath: "root/abc",
            ntxId: "n1",
            hoistedNoteId: "h1",
            viewScope: { viewMode: "source", attachmentId: "att 1" }
        } as any);
        expect(hash).toBe("#root/abc?ntxId=n1&hoistedNoteId=h1&viewMode=source&attachmentId=att%201");
    });

    it("writes a board reference back into the hash it was read from", () => {
        const hash = calculateHash({
            notePath: "root/abc",
            viewScope: { column: "colTodo00001" }
        } as any);
        expect(hash).toBe("#root/abc?column=colTodo00001");
        // Read back, the path spelled out at the length a note id is checked against.
        const read = `http://localhost:8080/#root/aaaaaaaaaaaa${hash.slice("#root/abc".length)}`;
        expect(parseNavigationStateFromUrl(read))
            .toMatchObject({ viewScope: { column: "colTodo00001" } });

        expect(calculateHash({ notePath: "root/abc", viewScope: { card: "card00000001" } } as any))
            .toBe("#root/abc?card=card00000001");
    });

    it("writes a PDF reference back into the hash it was read from", () => {
        expect(calculateHash({ notePath: "root/abc", viewScope: { page: "5", heading: "h.1" } } as any))
            .toBe("#root/abc?page=5&heading=h.1");
        const hash = calculateHash({
            notePath: "root/abc",
            viewScope: { page: "5", annotation: "12R" }
        } as any);
        expect(hash).toBe("#root/abc?page=5&annotation=12R");
        const read = `http://localhost:8080/#root/aaaaaaaaaaaa${hash.slice("#root/abc".length)}`;
        expect(parseNavigationStateFromUrl(read))
            .toMatchObject({ viewScope: { page: "5", annotation: "12R" } });
    });

    it("omits params that are at their defaults", () => {
        const hash = calculateHash({
            notePath: "root/abc",
            hoistedNoteId: "root",
            viewScope: { viewMode: "default" }
        } as any);
        expect(hash).toBe("#root/abc");
    });

    it("produces only the param string when note path is empty", () => {
        expect(calculateHash({ ntxId: "n1" } as any)).toBe("#?ntxId=n1");
    });
});

describe("searchTerms view scope round-trip", () => {
    it("omits the searchTerms param when the array is empty or undefined", () => {
        expect(calculateHash({ notePath: "root/aaaaaaaaaaaa", viewScope: { searchTerms: [] } } as any)).toBe("#root/aaaaaaaaaaaa");
        expect(calculateHash({ notePath: "root/aaaaaaaaaaaa", viewScope: {} } as any)).toBe("#root/aaaaaaaaaaaa");
        expect(calculateHash({ notePath: "root/aaaaaaaaaaaa" } as any)).toBe("#root/aaaaaaaaaaaa");
    });

    it("emits a searchTerms param when non-empty", () => {
        const hash = calculateHash({ notePath: "root/aaaaaaaaaaaa", viewScope: { searchTerms: ["hello"] } } as any);
        expect(hash).toContain("searchTerms=");
    });

    it("round-trips a single search term", () => {
        const hash = calculateHash({ notePath: "root/aaaaaaaaaaaa", viewScope: { searchTerms: ["hello"] } } as any);
        const { viewScope } = parseNavigationStateFromUrl(hash) as any;
        expect(viewScope.searchTerms).toEqual(["hello"]);
    });

    it("round-trips multiple search terms, preserving order", () => {
        const hash = calculateHash({ notePath: "root/aaaaaaaaaaaa", viewScope: { searchTerms: ["hello", "world", "foo"] } } as any);
        const { viewScope } = parseNavigationStateFromUrl(hash) as any;
        expect(viewScope.searchTerms).toEqual(["hello", "world", "foo"]);
    });

    it("round-trips tokens containing commas, percent signs, quotes and unicode", () => {
        const terms = ["a,b", "100% done", 'she said "hi"', "héllo wörld 日本語"];
        const hash = calculateHash({ notePath: "root/aaaaaaaaaaaa", viewScope: { searchTerms: terms } } as any);
        const { viewScope } = parseNavigationStateFromUrl(hash) as any;
        expect(viewScope.searchTerms).toEqual(terms);
    });

    it("drops malformed encoded search-term entries instead of throwing", () => {
        // Hand-craft a hash whose decoded searchTerms value is "good,%E0%A4%A" -- a well-formed
        // token followed by a truncated (invalid) percent-encoding sequence.
        const hash = `#root/aaaaaaaaaaaa?searchTerms=${encodeURIComponent("good,%E0%A4%A")}`;
        expect(() => parseNavigationStateFromUrl(hash)).not.toThrow();
        const { viewScope } = parseNavigationStateFromUrl(hash) as any;
        expect(viewScope.searchTerms).toEqual(["good"]);
    });

    it("does not touch the legacy #?searchString= branch", () => {
        const output = parseNavigationStateFromUrl("#?searchString=hello&searchTerms=world");
        // searchString short-circuits to its own dedicated return before viewScope is even considered
        expect(output).toStrictEqual({ searchString: "hello" });
    });
});

describe("calculateExtraWindowUrl", () => {
    it("marks the window as extra and appends the target hash", () => {
        const url = calculateExtraWindowUrl({ notePath: "root/abc123" }, new URL("http://localhost:8080/"));
        expect(url).toBe("http://localhost:8080/?extraWindow=1#root/abc123");
    });

    it("keeps the deployment sub-path, so a standalone build under a prefix still resolves", () => {
        const url = calculateExtraWindowUrl({ notePath: "root/abc123" }, new URL("https://notes.test/trilium/"));
        expect(url).toBe("https://notes.test/trilium/?extraWindow=1#root/abc123");
    });

    it("carries the current query string over instead of replacing it", () => {
        // In standalone the query *is* the environment (`?safeMode`, `?startNoteId` — see
        // QUERY_TO_ENV in the standalone platform provider). A window that dropped it would boot
        // with different settings than the one it was torn from, and would apply those to every
        // other window once it inherited the database lock.
        const url = calculateExtraWindowUrl({ notePath: "root/abc123" }, new URL("http://localhost:8080/?safeMode=1"));
        const { searchParams } = new URL(url);
        expect(searchParams.get("safeMode")).toBe("1");
        expect(searchParams.get("extraWindow")).toBe("1");
    });

    it("produces a URL the receiving window can still navigate from", () => {
        const url = calculateExtraWindowUrl(
            { notePath: "root/abc123", hoistedNoteId: "h1" },
            new URL("http://localhost:8080/?safeMode=1")
        );
        expect(parseNavigationStateFromUrl(url)).toMatchObject({
            notePath: "root/abc123",
            noteId: "abc123",
            hoistedNoteId: "h1"
        });
    });

    it("omits the hash when there is no target, as when opening a blank window", () => {
        const url = calculateExtraWindowUrl({ notePath: "", hoistedNoteId: "root" }, new URL("http://localhost:8080/"));
        expect(url).toBe("http://localhost:8080/?extraWindow=1");
    });
});

describe("split panes in the hash", () => {
    const A = "root/aaaaaaaaaaaa";
    const B = "root/bbbbbbbbbbbb";
    const C = "root/cccccccccccc";

    /** Wraps a bare hash in the address a detached window boots from. */
    const asExtraWindowUrl = (hash: string) => `http://localhost:8080/?extraWindow=1${hash}`;

    it("round-trips a tab's panes, keeping their order, hoisting and view scope", () => {
        const hash = calculateHash({
            notePath: A,
            splits: [
                { notePath: B, viewScope: { viewMode: "source" } },
                { notePath: C, hoistedNoteId: "h1" }
            ],
            activeSplit: 1
        });

        // each pane is a hash body of its own, comma-joined and encoded as a single parameter
        expect(hash).toBe(
            `#${A}?splits=root%2Fbbbbbbbbbbbb%3FviewMode%3Dsource%2Croot%2Fcccccccccccc%3FhoistedNoteId%3Dh1&activeSplit=1`
        );

        expect(parseNavigationStateFromUrl(asExtraWindowUrl(hash))).toMatchObject({
            notePath: A,
            activeSplit: 1,
            splits: [
                { notePath: B, hoistedNoteId: null, viewScope: { viewMode: "source" } },
                { notePath: C, hoistedNoteId: "h1", viewScope: { viewMode: "default" } }
            ]
        });
    });

    it("honours splits only when booting a detached window", () => {
        // The same parser backs every link click inside a note. Were splits read there, any note —
        // including an imported or synced one — could rearrange the panes of the window reading it.
        const hash = calculateHash({ notePath: A, splits: [{ notePath: B }] });

        expect(parseNavigationStateFromUrl(`http://localhost:8080/${hash}`)).toMatchObject({
            notePath: A,
            splits: null
        });
    });

    it("keeps the layout of a tab whose first pane held no note", () => {
        const hash = calculateHash({ notePath: null, splits: [{ notePath: B }] });

        expect(hash).toBe("#?splits=root%2Fbbbbbbbbbbbb");
        expect(parseNavigationStateFromUrl(asExtraWindowUrl(hash))).toMatchObject({
            notePath: "",
            noteId: null,
            splits: [{ notePath: B }]
        });

        // without splits an empty note path still means "nothing to navigate to"
        expect(parseNavigationStateFromUrl(asExtraWindowUrl("#"))).toStrictEqual({});
    });

    it("keeps empty panes, drops malformed ones and caps how many it will open", () => {
        const parse = (splits: string) =>
            parseNavigationStateFromUrl(asExtraWindowUrl(`#${A}?splits=${splits}`));

        // an empty entry is a pane that held no note — kept, so the pane count survives
        expect(parse(encodeURIComponent(`${B},,${C}`))).toMatchObject({
            splits: [{ notePath: B }, { notePath: null }, { notePath: C }]
        });

        // a hand-written address shouldn't be able to open a pane on garbage, nor hundreds of them
        expect(parse(encodeURIComponent(`${B},zz,${C}`))).toMatchObject({
            splits: [{ notePath: B }, { notePath: C }]
        });
        expect(parse(encodeURIComponent(Array(20).fill(B).join(",")))).toMatchObject({
            splits: Array(8).fill({ notePath: B })
        });
    });

    it("shrugs off an active index that is not a number, and a parameter carrying no value", () => {
        // Both reach the parser straight off the address bar, where anything at all may be typed.
        expect(parseNavigationStateFromUrl(
            asExtraWindowUrl(`#${A}?splits=${encodeURIComponent(B)}&activeSplit=whichever`)
        )).toMatchObject({ activeSplit: 0, splits: [{ notePath: B }] });

        // `popup` is a flag, so it is written bare — there is no `=` to split on.
        expect(parseNavigationStateFromUrl(`#${A}?popup`)).toMatchObject({ openInPopup: true });
    });

    it("ignores parameters that describe a window rather than a pane", () => {
        const nested = encodeURIComponent(`${B}?ntxId=n1&splits=${encodeURIComponent(C)}`);
        const parsed = parseNavigationStateFromUrl(asExtraWindowUrl(`#${A}?splits=${nested}`));

        expect(parsed).toMatchObject({ splits: [{ notePath: B, viewScope: { viewMode: "default" } }] });
        expect((parsed as any).splits[0]).not.toHaveProperty("ntxId");
    });
});

describe("getNotePathFromUrl", () => {
    it("extracts the note path from a hash url and returns null otherwise", () => {
        expect(linkService.getNotePathFromUrl("https://x.test/#root/abc_123")).toBe("root/abc_123");
        expect(linkService.getNotePathFromUrl("https://x.test/no-hash")).toBeNull();
    });
});

describe("createLink", () => {
    it("returns a [missing note] span when the note path is empty", async () => {
        const $el = await linkService.createLink("   ");
        expect($el.is("span")).toBe(true);
        expect($el.text()).toBe("[missing note]");
    });

    it("renders an anchor with the resolved title, prefixing bare paths with root/", async () => {
        const note = buildNote({ title: "My note" });
        const $el = await linkService.createLink(note.noteId);
        const $a = $el.find("a");
        expect($a.attr("href")).toBe(`#root/${note.noteId}`);
        expect($a.text()).toBe("My note");
        // default options: tooltip enabled, not a reference link
        expect($a.hasClass("no-tooltip-preview")).toBe(false);
        expect($a.hasClass("reference-link")).toBe(false);
    });

    it("honours showTooltip=false, referenceLink and showNoteIcon", async () => {
        const note = buildNote({ title: "Icon note", "#iconClass": "bx bx-star" });
        const $el = await linkService.createLink(`root/${note.noteId}`, {
            showTooltip: false,
            referenceLink: true,
            showNoteIcon: true
        });
        const $a = $el.find("a");
        expect($a.hasClass("no-tooltip-preview")).toBe(true);
        expect($a.hasClass("reference-link")).toBe(true);
        // an icon span is prepended
        expect($el.children("span.bx").length).toBeGreaterThan(0);
    });

    it("uses an explicit title without consulting the tree", async () => {
        const note = buildNote({ title: "Real title" });
        const $el = await linkService.createLink(`root/${note.noteId}`, { title: "Override" });
        expect($el.find("a").text()).toBe("Override");
    });

    it("appends a .note-link-suffix span right after the link when titleSuffix is set", async () => {
        const note = buildNote({ title: "Base" });
        const $el = await linkService.createLink(`root/${note.noteId}`, { titleSuffix: "— dropped" });
        const $suffix = $el.children("span.note-link-suffix");
        expect($suffix.length).toBe(1);
        expect($suffix.text()).toBe("— dropped");
        expect($suffix.prev().is("a")).toBe(true);
    });

    it("auto-converts image notes to an <img> element", async () => {
        const note = buildNote({ title: "Pic", type: "image" });
        const $el = await linkService.createLink(`root/${note.noteId}`, { autoConvertToImage: true, title: "Pic" });
        expect($el.is("img")).toBe(true);
        expect($el.attr("alt")).toBe("Pic");
        expect($el.attr("src")).toContain(`api/images/${note.noteId}/Pic?`);
    });

    it("returns a [missing note] span when no note id can be resolved", async () => {
        // a trailing empty path segment yields an empty noteId
        const $el = await linkService.createLink("/");
        expect($el.text()).toBe("[missing note]");
    });

    it("renders the note path breadcrumb when showNotePath is set for a nested note", async () => {
        // Build a real tree rooted at "root" so tree resolution can walk the parents.
        const root = buildNote({
            id: "root",
            title: "Root",
            children: [{ title: "Parent", children: [{ title: "Child" }] }]
        });
        const parentId = root.children[0];
        const parent = froca.getNoteFromCache(parentId)!;
        const childId = parent.children[0];
        const $el = await linkService.createLink(`root/${parentId}/${childId}`, { showNotePath: true });
        // a <small> breadcrumb should be appended alongside the anchor
        expect($el.find("small").length).toBe(1);
        expect($el.find("a").length).toBeGreaterThanOrEqual(1);
    });

    it("renders the home breadcrumb when showNotePath is set for the root note", async () => {
        buildNote({ id: "root", title: "Root" });
        const $el = await linkService.createLink("root", { showNotePath: true });
        expect($el.find("a").length).toBe(1);
        // root path => single ⌂ segment => a <small> with the home glyph
        expect($el.find("small").length).toBe(1);
    });

    it("resolves an attachment title when viewing attachments", async () => {
        const note = buildNote({ title: "Has attachment" });
        froca.getAttachment = vi.fn(async () => ({ title: "Attachment title" }) as any);
        const $el = await linkService.createLink(`root/${note.noteId}`, {
            viewScope: { viewMode: "attachments", attachmentId: "att-1" }
        });
        expect($el.find("a").text()).toBe("Attachment title");
        expect(froca.getAttachment).toHaveBeenCalledWith("att-1");
    });

    it("falls back to [missing attachment] when the attachment is absent", async () => {
        const note = buildNote({ title: "No attachment" });
        froca.getAttachment = vi.fn(async () => null as any);
        const $el = await linkService.createLink(`root/${note.noteId}`, {
            viewScope: { viewMode: "attachments", attachmentId: "att-missing" }
        });
        expect($el.find("a").text()).toBe("[missing attachment]");
    });

    it("uses a source-mode icon when showing the icon for a source view", async () => {
        const note = buildNote({ title: "Source view" });
        const $el = await linkService.createLink(`root/${note.noteId}`, {
            showNoteIcon: true,
            viewScope: { viewMode: "source" }
        });
        expect($el.find("span.tn-icon.bx.bx-code-curly").length).toBe(1);
    });

    it("uses an attachments-mode icon when showing the icon for an attachments view", async () => {
        const note = buildNote({ title: "Attachments view" });
        froca.getAttachment = vi.fn(async () => ({ title: "Att" }) as any);
        const $el = await linkService.createLink(`root/${note.noteId}`, {
            showNoteIcon: true,
            viewScope: { viewMode: "attachments", attachmentId: "att-x" }
        });
        expect($el.find("span.tn-icon.bx.bx-file").length).toBe(1);
    });

    it("renders no icon for a view mode without a dedicated icon", async () => {
        const note = buildNote({ title: "Help view" });
        const $el = await linkService.createLink(`root/${note.noteId}`, {
            showNoteIcon: true,
            title: "Help view",
            viewScope: { viewMode: "contextual-help" }
        });
        // contextual-help has no icon mapping => no icon span prepended
        expect($el.children("span.bx").length).toBe(0);
    });

    it("does not auto-convert image notes when not viewing in default mode", async () => {
        const note = buildNote({ title: "Pic2", type: "image" });
        const $el = await linkService.createLink(`root/${note.noteId}`, {
            autoConvertToImage: true,
            title: "Pic2",
            viewScope: { viewMode: "source" }
        });
        expect($el.is("img")).toBe(false);
    });

    it("auto-converts image notes with an empty title", async () => {
        const note = buildNote({ title: "", type: "canvas" });
        const $el = await linkService.createLink(`root/${note.noteId}`, {
            autoConvertToImage: true,
            title: ""
        });
        expect($el.is("img")).toBe(true);
        expect($el.attr("alt")).toBe("");
        expect($el.attr("src")).toContain(`api/images/${note.noteId}/?`);
    });

    it("falls back to an empty breadcrumb when the note path cannot be resolved", async () => {
        const note = buildNote({ title: "Unresolvable" });
        const spy = vi.spyOn(treeService, "resolveNotePathToSegments").mockResolvedValue(null);
        const $el = await linkService.createLink(`root/${note.noteId}`, { showNotePath: true });
        // resolve returned null => empty segments => getNotePathTitleComponents("") still yields a stub
        expect($el.find("a").length).toBe(1);
        expect(spy).toHaveBeenCalled();
        spy.mockRestore();
    });

    it("does not render an icon span when the note has no icon", async () => {
        const note = buildNote({ title: "No icon" });
        // Force getIcon to return a falsy value so the icon branch is skipped.
        note.getIcon = (() => "") as typeof note.getIcon;
        const $el = await linkService.createLink(`root/${note.noteId}`, { showNoteIcon: true });
        expect($el.children("span.bx").length).toBe(0);
        expect($el.find("a").length).toBe(1);
    });

    it("does not auto-convert non-image notes to an <img>", async () => {
        const note = buildNote({ title: "Plain", type: "text" });
        const $el = await linkService.createLink(`root/${note.noteId}`, { autoConvertToImage: true });
        expect($el.is("img")).toBe(false);
        expect($el.find("a").length).toBe(1);
    });
});

describe("goToLinkExt", () => {
    function leftClick(extra: Record<string, unknown> = {}) {
        return { type: "click", which: 1, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...extra } as any;
    }

    function editableTextLink() {
        const split = $("<div data-ntx-id='ntx1'>"
            + "<div class='ck-content note-detail-editable-text-editor'>"
            + "<h2 data-trilium-block-id='h'>Intro</h2></div></div>").appendTo(document.body);
        const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);

        return {
            openSpy,
            follow(evt: ReturnType<typeof leftClick>, href: string) {
                goToLinkExt(evt, href, $("<a>").attr("href", href).appendTo(split.children()));
            },
            cleanup() {
                openSpy.mockRestore();
                split.remove();
            }
        };
    }

    it("returns true immediately for data: links without navigating", () => {
        expect(goToLinkExt(null, "data:text/plain;base64,AAAA")).toBe(true);
        expect(triggerCommand).not.toHaveBeenCalled();
    });

    it("opens an internal note path in the current context on a plain left click", () => {
        const result = goToLinkExt(leftClick(), "#root/aaaaaaaaaaaa");
        expect(result).toBe(true);
        expect(openInCurrentNoteContext).toHaveBeenCalled();
    });

    it("opens in a popup when the url requests it", () => {
        goToLinkExt(leftClick(), "#root/aaaaaaaaaaaa?popup=1");
        expect(triggerCommand).toHaveBeenCalledWith("openInPopup", { noteIdOrPath: "root/aaaaaaaaaaaa", viewScope: { viewMode: "default" } });
    });

    it("passes the attachment view scope along when opening in a popup", () => {
        goToLinkExt(leftClick(), "#root/aaaaaaaaaaaa?popup=1&viewMode=attachments&attachmentId=bbbbbbbbbbbb");
        expect(triggerCommand).toHaveBeenCalledWith("openInPopup", {
            noteIdOrPath: "root/aaaaaaaaaaaa",
            viewScope: { viewMode: "attachments", attachmentId: "bbbbbbbbbbbb" }
        });
    });

    it("opens in a new window on shift+left-click", () => {
        goToLinkExt(leftClick({ shiftKey: true }), "#root/aaaaaaaaaaaa");
        expect(triggerCommand).toHaveBeenCalledWith("openInWindow", expect.objectContaining({ notePath: "root/aaaaaaaaaaaa" }));
    });

    it("opens in a new tab on a middle click", () => {
        const evt = { type: "auxclick", which: 2, preventDefault: vi.fn(), stopPropagation: vi.fn() } as any;
        goToLinkExt(evt, "#root/aaaaaaaaaaaa");
        expect(openTabWithNoteWithHoisting).toHaveBeenCalled();
    });

    it("activates the new tab on ctrl+shift+left-click", () => {
        const evt = leftClick();
        const spy = vi.spyOn(utils, "isCtrlKey").mockReturnValue(true);
        goToLinkExt({ ...evt, shiftKey: true }, "#root/aaaaaaaaaaaa");
        expect(openTabWithNoteWithHoisting).toHaveBeenCalledWith(
            "root/aaaaaaaaaaaa",
            expect.objectContaining({ activate: true })
        );
        spy.mockRestore();
    });

    it("opens http(s) external links in a new browser window when clicked outside CKEditor", () => {
        const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);
        goToLinkExt(leftClick(), "https://example.com");
        expect(openSpy).toHaveBeenCalledWith("https://example.com", "_blank", "noopener,noreferrer");
        openSpy.mockRestore();
    });

    it("opens api/ links in a new browser window", () => {
        const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);
        goToLinkExt(leftClick(), "api/something");
        expect(openSpy).toHaveBeenCalledWith("api/something", "_blank", "noopener,noreferrer");
        openSpy.mockRestore();
    });

    it("dispatches an allowed custom protocol via electron shell.openExternal", () => {
        const openExternal = vi.fn();
        (window as any).electronApi = { shell: { openExternal, openFileUrl: vi.fn() } };
        goToLinkExt(leftClick(), "mailto:test@example.com");
        expect(openExternal).toHaveBeenCalledWith("mailto:test@example.com");
    });

    it("routes file: links through openFileUrl and reports failures", async () => {
        const openFileUrl = vi.fn(async () => "boom");
        (window as any).electronApi = { shell: { openExternal: vi.fn(), openFileUrl } };
        goToLinkExt(leftClick(), "file:///C:/x.txt");
        expect(openFileUrl).toHaveBeenCalledWith("file:///C:/x.txt");
        // allow the rejected/returned-error promise chain to settle
        await new Promise((r) => setTimeout(r, 0));
        expect(showError).toHaveBeenCalled();
    });

    it("reports an error when openFileUrl rejects", async () => {
        const openFileUrl = vi.fn(async () => { throw new Error("nope"); });
        (window as any).electronApi = { shell: { openExternal: vi.fn(), openFileUrl } };
        goToLinkExt(leftClick(), "file:///C:/y.txt");
        await new Promise((r) => setTimeout(r, 0));
        expect(showError).toHaveBeenCalled();
    });

    it("does not report an error when openFileUrl succeeds", async () => {
        const openFileUrl = vi.fn(async () => "");
        (window as any).electronApi = { shell: { openExternal: vi.fn(), openFileUrl } };
        goToLinkExt(leftClick(), "file:///C:/ok.txt");
        await new Promise((r) => setTimeout(r, 0));
        expect(openFileUrl).toHaveBeenCalledWith("file:///C:/ok.txt");
        expect(showError).not.toHaveBeenCalled();
    });

    it("falls back to window.open for custom protocols when not running under electron", () => {
        const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);
        goToLinkExt(leftClick(), "mailto:x@example.com");
        expect(openSpy).toHaveBeenCalledWith("mailto:x@example.com", "_blank", "noopener,noreferrer");
        openSpy.mockRestore();
    });

    it("scrolls to an in-page anchor for non-root hash links, and flashes its block", async () => {
        const content = document.createElement("div");
        content.className = "ck-content";
        content.innerHTML = "<p id=\"fn1\">note</p><p><a id=\"a&quot;b\"></a>held</p>";
        document.body.appendChild(content);

        // One at a time: concurrent imports of a mocked module can each resolve differently.
        for (const name of [ "fn1", "a\"b" ]) {
            const $link = $("<a>").attr("href", `#${name}`);
            content.appendChild($link[0]);
            expect(goToLinkExt(leftClick(), `#${name}`, $link)).toBe(true);
            await vi.waitFor(() => expect(showAnchor).toHaveBeenLastCalledWith(content, name));
        }
        expect(showAnchor).toHaveBeenCalledTimes(2);
        expect(openInCurrentNoteContext).not.toHaveBeenCalled();
        document.body.removeChild(content);
    });

    it("jumps to an anchor of an editable text note on a ctrl+click or a double click only", async () => {
        const $content = $("<div class='ck-content note-detail-editable-text-editor'>"
            + "<p><a id='top'></a>text</p><p id='fn1'>note</p></div>").appendTo(document.body);
        const $anchorLink = $("<a href='#top'>").appendTo($content);
        const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

        // The text editor shows the link toolbar, whose first button jumps.
        goToLinkExt(leftClick(), "#top", $anchorLink);
        await flush();
        expect(showAnchor).not.toHaveBeenCalled();

        goToLinkExt(leftClick({ ctrlKey: true }), "#top", $anchorLink);
        await vi.waitFor(() => expect(showAnchor).toHaveBeenCalledExactlyOnceWith(
            $content[0], "top"));
        goToLinkExt(leftClick({ type: "dblclick" }), "#top", $anchorLink);
        await vi.waitFor(() => expect(showAnchor).toHaveBeenCalledTimes(2));

        // A footnote has no toolbar, so a click on its link still jumps.
        const $footnoteLink = $("<a href='#fn1'>")
            .appendTo($("<span class='footnote-reference'>").appendTo($content));
        goToLinkExt(leftClick(), "#fn1", $footnoteLink);
        await vi.waitFor(() => expect(showAnchor).toHaveBeenLastCalledWith($content[0], "fn1"));
        $content.remove();
    });

    it("follows a link to blocks of the note it is in within the page", async () => {
        const split = $("<div data-ntx-id='ntx1'><div class='ck-content'>"
            + "<h2 data-trilium-block-id='h'>Intro</h2></div></div>").appendTo(document.body);
        const content = split.find(".ck-content")[0];
        const click = (href: string, $link = $("<a>").appendTo(content), extra = {}) => {
            goToLinkExt(leftClick(extra), href, $link);
        };

        click("#root/abcdefghijkl?block=h");
        await vi.waitFor(() => expect(showBlockReference).toHaveBeenCalledExactlyOnceWith(
            content, "h"));
        expect(getNoteContextById).toHaveBeenCalledWith("ntx1");
        expect(openInCurrentNoteContext).not.toHaveBeenCalled();

        // Another note, a broken range, content outside a note context, or a modifier navigates.
        click("#root/bcdefghijklm?block=h");
        click("#root/abcdefghijkl?block=h:gone");
        click("#root/abcdefghijkl?block=h", $("<a>"));
        click("#root/abcdefghijkl?block=h", $("<a>").appendTo($("<div class='ck-content'>")));
        click("#root/abcdefghijkl?block=h", undefined, { shiftKey: true });
        expect(openInCurrentNoteContext).toHaveBeenCalledTimes(4);
        expect(triggerCommand).toHaveBeenCalledOnce();
        // So does a link that asks for a popup or a new tab.
        click("#root/abcdefghijkl?block=h&popup");
        click("#root/abcdefghijkl?block=h", $("<a target='_blank'>").appendTo(content));
        expect(triggerCommand).toHaveBeenLastCalledWith("openInPopup", expect.anything());
        expect(openTabWithNoteWithHoisting).toHaveBeenCalledOnce();
        expect(showBlockReference).toHaveBeenCalledOnce();
        split.remove();
    });

    it("tells a jump to a heading of the note a link is in from a jump to other blocks", async () => {
        const split = $("<div data-ntx-id='ntx1'><div class='ck-content'>"
            + "<h2 data-trilium-block-id='h'>Intro</h2><p data-trilium-block-id='p'>Text</p>"
            + "</div></div>").appendTo(document.body);
        const $link = $("<a>").appendTo(split.children());
        const jump = (noteId: string, block: string) => linkService.getBlockJump($link, noteId, block);

        expect([ "h", "p", "h:p" ].map((block) => jump("abcdefghijkl", block)?.isHeading))
            .toStrictEqual([ true, false, false ]);
        expect(jump("bcdefghijklm", "h")).toBeNull();
        expect(jump("abcdefghijkl", "gone")).toBeNull();
        expect(linkService.getBlockJump($("<a>"), "abcdefghijkl", "h")).toBeNull();

        jump("abcdefghijkl", "p")?.show();
        await vi.waitFor(() => expect(showBlockReference).toHaveBeenCalledExactlyOnceWith(
            split.children()[0], "p"));
        split.remove();
    });

    it("jumps in the embed that shows the note of a link, else in the note of the split", async () => {
        const split = $("<div data-ntx-id='ntx1'><div class='ck-content'>"
            + "<h2 data-trilium-block-id='intro'>Host intro</h2>"
            + "<figure class='include-note' data-note-id='embeddedNote'><div class='ck-content'>"
            + "<h2 data-trilium-block-id='intro'>Embedded intro</h2></div>"
            + "<figcaption><a class='in-caption'></a></figcaption></figure>"
            + "</div></div>").appendTo(document.body);
        const page = split.children()[0];
        const embed = split.find("figure")[0];
        const inEmbed = $("<a>").appendTo(split.find("figure > .ck-content"));
        const inPage = $("<a>").appendTo(page);
        const inCaption = split.find(".in-caption");

        const embedJump = linkService.getBlockJump(inEmbed, "embeddedNote", "intro");
        expect(embedJump?.isHeading).toBe(true);
        embedJump?.show();
        await vi.waitFor(() => expect(showBlockReference).toHaveBeenLastCalledWith(embed, "intro"));
        // A link in the embed to the note around it jumps in that note, past the embed.
        linkService.getBlockJump(inEmbed, "abcdefghijkl", "intro")?.show();
        await vi.waitFor(() => expect(showBlockReference).toHaveBeenLastCalledWith(page, "intro"));
        // The caption and the rest of the page do not show the embedded note.
        expect(linkService.getBlockJump(inCaption, "embeddedNote", "intro")).toBeNull();
        expect(linkService.getBlockJump(inPage, "embeddedNote", "intro")).toBeNull();
        split.remove();
    });

    it("leaves a jump of the link toolbar's preview button to the editor", () => {
        const $preview = $("<a class='ck-link-toolbar__preview' target='_blank'>");
        const handled = leftClick({ isDefaultPrevented: () => true });
        expect(goToLinkExt(handled, "#root/aaaaaaaaaaaa?block=h", $preview)).toBe(true);
        expect(handled.preventDefault).not.toHaveBeenCalled();
        // A double click is two clicks of the button.
        goToLinkExt(leftClick({ type: "dblclick" }), "#root/aaaaaaaaaaaa", $preview);
        expect(openInCurrentNoteContext).not.toHaveBeenCalled();
        expect(openTabWithNoteWithHoisting).not.toHaveBeenCalled();
        // A native event, as the canvas hands over, is read the same way.
        const native = new MouseEvent("click", { cancelable: true });
        native.preventDefault();
        expect(goToLinkExt(native, "#intro", $preview)).toBe(true);
        expect(openInCurrentNoteContext).not.toHaveBeenCalled();
    });

    it("does nothing for an unhandled external link without a protocol match", () => {
        const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);
        // not http, not api/, not an allowed protocol -> no navigation
        goToLinkExt(leftClick(), "weirdscheme:foo", null);
        expect(openSpy).not.toHaveBeenCalled();
        openSpy.mockRestore();
    });

    it("does not open in-editor links on a plain left click", () => {
        const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);
        const $editor = $("<div contenteditable='true'>");
        const $link = $("<a>").attr("href", "https://example.com");
        $editor.append($link);
        goToLinkExt(leftClick(), "https://example.com", $link);
        // inside a contenteditable, a plain left click should not open the link
        expect(openSpy).not.toHaveBeenCalled();
        openSpy.mockRestore();
    });

    it("leaves a plain left click on a note link in an editable text note to the link toolbar", () => {
        const $editor = $("<div class='ck-content note-detail-editable-text-editor'>");
        const $link = $("<a href='#root/aaaaaaaaaaaa'>").appendTo($editor);

        goToLinkExt(leftClick(), "#root/aaaaaaaaaaaa", $link);
        goToLinkExt(leftClick(), "#root/aaaaaaaaaaaa?popup=1", $link);
        expect(openInCurrentNoteContext).not.toHaveBeenCalled();
        expect(triggerCommand).not.toHaveBeenCalled();
    });

    it("follows a link in the read-only content of an embed on a click, as in a read-only note", () => {
        const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);
        const $editor = $("<div class='ck-content note-detail-editable-text-editor'"
            + " contenteditable='true'><figure class='include-note' contenteditable='false'>"
            + "<div class='include-note-content'>"
            + "<div class='ck-content'><a class='text' href='#root/aaaaaaaaaaaa'></a></div>"
            // A collection or a diagram has no content element of its own.
            + "<a class='card' href='#root/bbbbbbbbbbbb'></a>"
            + "<a class='web' href='https://example.com'></a>"
            + "<div class='ck-content note-detail-editable-text-editor' contenteditable='true'>"
            + "<a class='edited' href='#root/cccccccccccc'></a></div>"
            + "</div></figure></div>").appendTo(document.body);
        const click = (selector: string) => {
            const $link = $editor.find(selector);
            goToLinkExt(leftClick(), $link.attr("href"), $link);
        };

        for (const selector of [ "a.text", "a.card", "a.web" ]) {
            click(selector);
        }
        expect(openInCurrentNoteContext.mock.calls.map(([ , notePath ]) => notePath))
            .toStrictEqual([ "root/aaaaaaaaaaaa", "root/bbbbbbbbbbbb" ]);
        expect(openSpy).toHaveBeenCalledExactlyOnceWith(
            "https://example.com", "_blank", "noopener,noreferrer");

        // The text of an included note being edited is edited too.
        click("a.edited");
        expect(openInCurrentNoteContext).toHaveBeenCalledTimes(2);
        openSpy.mockRestore();
        $editor.remove();
    });

    it("follows a link in an editable text note on a double click", async () => {
        const { follow, openSpy, cleanup } = editableTextLink();

        follow(leftClick({ type: "dblclick" }), "#root/aaaaaaaaaaaa");
        follow(leftClick({ type: "dblclick" }), "https://example.com");
        expect(openInCurrentNoteContext).toHaveBeenCalledTimes(1);
        expect(openInCurrentNoteContext).toHaveBeenLastCalledWith(
            expect.anything(), "root/aaaaaaaaaaaa", expect.anything());
        expect(openSpy).toHaveBeenCalledTimes(1);
        expect(openTabWithNoteWithHoisting).not.toHaveBeenCalled();

        // A link to blocks of the note it is in jumps to them.
        follow(leftClick({ type: "dblclick" }), "#root/abcdefghijkl?block=h");
        await vi.waitFor(() => expect(showBlockReference).toHaveBeenCalledOnce());
        expect(openInCurrentNoteContext).toHaveBeenCalledTimes(1);

        // Shift and the middle button still open the note elsewhere.
        follow(leftClick({ ctrlKey: true, shiftKey: true }), "#root/aaaaaaaaaaaa");
        follow({ ...leftClick(), type: "auxclick", which: 2 }, "#root/aaaaaaaaaaaa");
        follow(leftClick({ shiftKey: true }), "#root/aaaaaaaaaaaa");
        expect(openTabWithNoteWithHoisting).toHaveBeenNthCalledWith(1,
            "root/aaaaaaaaaaaa", expect.objectContaining({ activate: true }));
        expect(openTabWithNoteWithHoisting).toHaveBeenCalledTimes(2);
        expect(triggerCommand).toHaveBeenCalledExactlyOnceWith("openInWindow", expect.anything());
        cleanup();
    });

    it("opens a link in an editable text note in a new tab on a ctrl+click", async () => {
        const { follow, openSpy, cleanup } = editableTextLink();

        // A Ctrl+click opens a note link in a new tab and an external link in a new window.
        follow(leftClick({ ctrlKey: true }), "#root/aaaaaaaaaaaa");
        expect(openTabWithNoteWithHoisting).toHaveBeenCalledExactlyOnceWith(
            "root/aaaaaaaaaaaa", expect.objectContaining({ activate: false, placement: "afterCurrent" }));
        expect(openInCurrentNoteContext).not.toHaveBeenCalled();

        vi.clearAllMocks();
        follow(leftClick({ ctrlKey: true }), "https://example.com");
        expect(openSpy).toHaveBeenCalledExactlyOnceWith("https://example.com", "_blank");
        expect(openTabWithNoteWithHoisting).not.toHaveBeenCalled();

        // A link to blocks of the note it is in opens the note in a new tab,
        // keeping the target block in its view scope.
        vi.clearAllMocks();
        follow(leftClick({ ctrlKey: true }), "#root/abcdefghijkl?block=h");
        expect(openTabWithNoteWithHoisting).toHaveBeenCalledExactlyOnceWith(
            "root/abcdefghijkl", expect.objectContaining({
                activate: false,
                placement: "afterCurrent",
                viewScope: expect.objectContaining({ block: "h" })
            }));
        expect(showBlockReference).not.toHaveBeenCalled();
        expect(openInCurrentNoteContext).not.toHaveBeenCalled();

        // A Ctrl+double click is one gesture: only its first click opens a tab.
        vi.clearAllMocks();
        follow(leftClick({ ctrlKey: true, detail: 1 }), "#root/aaaaaaaaaaaa");
        follow(leftClick({ ctrlKey: true, detail: 2 }), "#root/aaaaaaaaaaaa");
        follow(leftClick({ type: "dblclick", ctrlKey: true, detail: 2 }), "#root/aaaaaaaaaaaa");
        expect(openTabWithNoteWithHoisting).toHaveBeenCalledExactlyOnceWith(
            "root/aaaaaaaaaaaa", expect.objectContaining({ activate: false, placement: "afterCurrent" }));
        expect(openInCurrentNoteContext).not.toHaveBeenCalled();

        vi.clearAllMocks();
        follow(leftClick({ ctrlKey: true, detail: 1 }), "https://example.com");
        follow(leftClick({ ctrlKey: true, detail: 2 }), "https://example.com");
        follow(leftClick({ type: "dblclick", ctrlKey: true, detail: 2 }), "https://example.com");
        expect(openSpy).toHaveBeenCalledExactlyOnceWith("https://example.com", "_blank");
        cleanup();
    });

    it("opens a note in place from the preview button of the link toolbar", () => {
        const $preview = $("<a class='ck-link-toolbar__preview' target='_blank'>");
        goToLinkExt(leftClick(), "#root/aaaaaaaaaaaa", $preview);
        expect(openInCurrentNoteContext).toHaveBeenCalledOnce();
        expect(openTabWithNoteWithHoisting).not.toHaveBeenCalled();

        goToLinkExt(leftClick({ ctrlKey: true }), "#root/aaaaaaaaaaaa", $preview);
        expect(openTabWithNoteWithHoisting).toHaveBeenCalledOnce();
    });

    it("does nothing when there is neither a note path nor an href", () => {
        const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);
        expect(goToLinkExt(leftClick(), undefined)).toBe(true);
        expect(openSpy).not.toHaveBeenCalled();
        expect(openInCurrentNoteContext).not.toHaveBeenCalled();
        openSpy.mockRestore();
    });

    it("does not navigate to an internal note on a non-left, non-middle click", () => {
        const evt = { type: "click", which: 3, preventDefault: vi.fn(), stopPropagation: vi.fn() } as any;
        goToLinkExt(evt, "#root/aaaaaaaaaaaa");
        expect(openInCurrentNoteContext).not.toHaveBeenCalled();
        expect(openTabWithNoteWithHoisting).not.toHaveBeenCalled();
        expect(triggerCommand).not.toHaveBeenCalled();
    });

    it("opens nothing on a right click on a target=_blank link, leaving it to the context menu", () => {
        const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);
        // Browsers fire auxclick for the right button as well as the middle one.
        const rightClick = () => ({ type: "auxclick", which: 3, preventDefault: vi.fn(), stopPropagation: vi.fn() }) as any;

        goToLinkExt(rightClick(), "https://example.com", $("<a>").attr({ href: "https://example.com", target: "_blank" }));
        goToLinkExt(rightClick(), "#root/aaaaaaaaaaaa", $("<a>").attr({ href: "#root/aaaaaaaaaaaa", target: "_blank" }));
        expect(openSpy).not.toHaveBeenCalled();
        expect(openTabWithNoteWithHoisting).not.toHaveBeenCalled();

        // A left click on the same link still opens it in a new tab.
        goToLinkExt(leftClick(), "#root/aaaaaaaaaaaa", $("<a>").attr({ href: "#root/aaaaaaaaaaaa", target: "_blank" }));
        expect(openTabWithNoteWithHoisting).toHaveBeenCalledWith("root/aaaaaaaaaaaa", expect.objectContaining({ activate: true }));
        openSpy.mockRestore();
    });

    it("does not handle a non-root hash anchor that does not resolve to an element", () => {
        const $link = $("<a>").attr("href", "#missing-anchor");
        // no .ck-content ancestor containing #missing-anchor => handleAnchor returns false
        const result = goToLinkExt(leftClick(), "#missing-anchor", $link);
        expect(result).toBe(true);
    });

    it("reports a string (non-Error) failure from openFileUrl rejection", async () => {
        const openFileUrl = vi.fn(async () => { throw "raw string failure"; });
        (window as any).electronApi = { shell: { openExternal: vi.fn(), openFileUrl } };
        goToLinkExt(leftClick(), "file:///C:/z.txt");
        await new Promise((r) => setTimeout(r, 0));
        expect(showError).toHaveBeenCalled();
    });
});

describe("getReferenceLinkTitle / getReferenceLinkTitleSync", () => {
    it("getReferenceLinkTitle returns [missing note] when there is no note id", async () => {
        expect(await linkService.getReferenceLinkTitle("https://example.com")).toBe("[missing note]");
    });

    it("getReferenceLinkTitle returns [missing note] when the note is not found", async () => {
        const orig = froca.getNote;
        froca.getNote = vi.fn(async () => null) as typeof froca.getNote;
        expect(await linkService.getReferenceLinkTitle("#root/aaaaaaaaaaaa")).toBe("[missing note]");
        froca.getNote = orig;
    });

    it("getReferenceLinkTitle returns the note title", async () => {
        const note = buildNote({ title: "Referenced" });
        expect(await linkService.getReferenceLinkTitle(`#root/${note.noteId}`)).toBe("Referenced");
    });

    it("getReferenceLinkTitle resolves an attachment among those of the linked note", async () => {
        const note = buildNote({ title: "WithAtt" });
        note.attachments = [];
        const getAttachmentOfNote = vi.spyOn(froca, "getAttachmentOfNote")
            .mockResolvedValue({ title: "Att" } as any);
        const title = await linkService.getReferenceLinkTitle(
            `#root/${note.noteId}?viewMode=attachments&attachmentId=a1`
        );
        expect(title).toBe("Att");
        expect(getAttachmentOfNote).toHaveBeenCalledWith(note.noteId, "a1");
        getAttachmentOfNote.mockRestore();
    });

    it("getReferenceLinkTitle returns [missing attachment] when attachment not found", async () => {
        const note = buildNote({ title: "WithAtt2" });
        const getAttachmentOfNote = vi.spyOn(froca, "getAttachmentOfNote").mockResolvedValue(null);
        const title = await linkService.getReferenceLinkTitle(
            `#root/${note.noteId}?viewMode=attachments&attachmentId=a2`
        );
        expect(title).toBe("[missing attachment]");
        getAttachmentOfNote.mockRestore();
    });

    it("getReferenceLinkTitleSync covers missing note, attachments and bookmark variants", () => {
        expect(linkService.getReferenceLinkTitleSync("https://example.com")).toBe("[missing note]");

        const note = buildNote({ title: "SyncNote" });
        // plain title
        expect(linkService.getReferenceLinkTitleSync(`#root/${note.noteId}`)).toBe("SyncNote");

        // bookmark suffix
        expect(linkService.getReferenceLinkTitleSync(`#root/${note.noteId}?bookmark=Heading`)).toBe("SyncNote - Heading");

        // attachments without loaded attachments => loading placeholder
        const note2 = buildNote({ title: "SyncNote2" });
        (note2 as any).attachments = undefined;
        expect(linkService.getReferenceLinkTitleSync(`#root/${note2.noteId}?viewMode=attachments&attachmentId=a1`)).toBe("[loading title...]");

        // attachments loaded but not matching
        (note2 as any).attachments = [{ attachmentId: "other", title: "Other" }];
        expect(linkService.getReferenceLinkTitleSync(`#root/${note2.noteId}?viewMode=attachments&attachmentId=a1`)).toBe("[missing attachment]");

        // attachments loaded and matching
        (note2 as any).attachments = [{ attachmentId: "a1", title: "Matched" }];
        expect(linkService.getReferenceLinkTitleSync(`#root/${note2.noteId}?viewMode=attachments&attachmentId=a1`)).toBe("Matched");
    });

    it("names the card a board reference points at, rather than the board", async () => {
        const board = buildNote({ title: "Board" });
        const card = buildNote({ title: "Card" });
        const href = `#root/${board.noteId}?card=${card.noteId}`;

        expect(await linkService.getReferenceLinkTitle(href)).toBe("Card");
        expect(linkService.getReferenceLinkTitleSync(href)).toBe("Card");
    });

    it("names the board a column reference points at, and the column after it", async () => {
        const board = buildNote({ title: "Board" });
        const href = `#root/${board.noteId}?column=colTodo00001&columnTitle=To%20Do`;

        // The link body is the board, so the column shows only where a suffix can be drawn.
        expect(await linkService.getReferenceLinkTitle(href)).toBe("Board");
        expect(linkService.getReferenceLinkTitleSync(href)).toBe("Board: To Do");
    });

    it("names the PDF a reference points at, and the page or the annotation after it", async () => {
        const pdf = buildNote({ title: "Paper" });
        const href = `#root/${pdf.noteId}?page=5&annotation=12R`;

        expect(await linkService.getReferenceLinkTitle(href)).toBe("Paper");
        expect(linkService.getReferenceLinkTitleSync(href)).toBe("Paper - pdf.annotation_reference");
        expect(linkService.getReferenceLinkTitleSync(`#root/${pdf.noteId}?page=5`))
            .toBe("Paper - pdf.page_reference");
    });

    it("getReferenceLinkTitleSync returns the stored title or [missing note] when the note is not in cache", () => {
        const getNoteFromCache = vi.spyOn(froca, "getNoteFromCache").mockReturnValue(undefined);
        const unknownTitle = linkService.getReferenceLinkTitleSync("#root/aaaaaaaaaaaa");
        const storedTitle = linkService.getReferenceLinkTitleSync("#root/aaaaaaaaaaaa", "Stored");
        getNoteFromCache.mockRestore();

        expect(unknownTitle).toBe("[missing note]");
        expect(storedTitle).toBe("Stored");
    });
});

describe("the labels of links to PDF headings", () => {
    const headings = [ { id: "h1", title: "Methods", level: 1 }, { id: "h2.Kp3vXq0aB7", title: "Summary", level: 1 } ];

    function answerToc(...responses: CachedTocResponse[]) {
        const get = vi.spyOn(server, "get");
        for (const response of responses) {
            get.mockResolvedValueOnce(response);
        }
        return get;
    }

    async function label(href: string) {
        const $el = $("<span>");
        await linkService.loadReferenceLinkTitle($el, href);
        return $el;
    }

    it("shows the heading title from the ToC cache, and remembers a cache of the current blob", async () => {
        const pdf = buildNote({ title: "Paper" });
        pdf.blobId = "blobA";
        const get = answerToc({ status: "ready", blobId: "blobA", headings });
        const href = `#root/${pdf.noteId}?page=3&heading=h2.Kp3vXq0aB7`;

        const $first = await label(href);
        const $second = await label(href);

        expect($first.text()).toBe("PaperSummary");
        expect($first.find("small span").hasClass("bx-heading")).toBe(true);
        expect($second.text()).toBe("PaperSummary");
        expect(get).toHaveBeenCalledExactlyOnceWith(`notes/${pdf.noteId}/toc`, undefined, false,
            { silentBadRequest: true, silentNotFound: true });
        expect(linkService.getReferenceLinkTitleSync(href)).toBe("Paper - Summary");
        get.mockRestore();
    });

    it("shows the page while no cache names the heading, and asks again for the next label", async () => {
        const pdf = buildNote({ title: "Paper" });
        const get = answerToc({ status: "missing", pendingToc: { format: "pdf" } },
            { status: "ready", blobId: pdf.blobId, headings });
        const href = `#root/${pdf.noteId}?page=12&heading=h1`;

        expect((await label(href)).text()).toBe("Paperpdf.page_reference");
        expect(linkService.getReferenceLinkTitleSync(href)).toBe("Paper - pdf.page_reference");
        expect((await label(href)).text()).toBe("PaperMethods");
        expect(get).toHaveBeenCalledTimes(2);
        get.mockRestore();
    });

    it("shows the page for a document whose cache is unavailable, and asks again later",
        async () => {
        const pdf = buildNote({ title: "Paper" });
        const get = answerToc(
            { status: "unavailable" }, { status: "ready", blobId: pdf.blobId, headings });
        const href = `#root/${pdf.noteId}?page=12&heading=h1`;

        expect((await label(href)).text()).toBe("Paperpdf.page_reference");
        expect((await label(href)).text()).toBe("PaperMethods");
        expect(get).toHaveBeenCalledTimes(2);
        get.mockRestore();
    });

    it("shows the title from a stale cache without remembering it", async () => {
        const pdf = buildNote({ title: "Paper" });
        const get = answerToc({ status: "stale", blobId: "older", headings },
            { status: "stale", blobId: "older", headings });
        const href = `#root/${pdf.noteId}?page=12&heading=h1`;

        expect((await label(href)).text()).toBe("PaperMethods");
        expect((await label(href)).text()).toBe("PaperMethods");
        expect(get).toHaveBeenCalledTimes(2);
        expect(linkService.getReferenceLinkTitleSync(href)).toBe("Paper - pdf.page_reference");
        get.mockRestore();
    });

    it("shows the page for an id the cache does not hold, such as one made under the other protection", async () => {
        const pdf = buildNote({ title: "Paper" });
        rememberHeadingTitles(`notes/${pdf.noteId}/toc`, pdf.blobId, headings);
        const get = vi.spyOn(server, "get");

        expect((await label(`#root/${pdf.noteId}?page=4&heading=h2.Kp3vXq0aB7.p`)).text())
            .toBe("Paperpdf.page_reference");
        expect(get).not.toHaveBeenCalled();
        get.mockRestore();
    });

    it("shows the page for a heading that the ToC cache it reads does not list", async () => {
        const pdf = buildNote({ title: "Paper" });
        const get = answerToc({ status: "ready", blobId: pdf.blobId, headings });

        const $small = (await label(`#root/${pdf.noteId}?page=4&heading=gone`)).find("small");

        expect([ $small.length, $small.text() ]).toStrictEqual([ 1, "pdf.page_reference" ]);
        expect($small.find("span").hasClass("bx-file")).toBe(true);
        expect(get).toHaveBeenCalledOnce();
        get.mockRestore();
    });

    it("shows the note title alone for a document heading before a list built a cache", async () => {
        const docx = buildNote({ title: "Report" });
        const get = answerToc({ status: "missing" },
            { status: "ready", blobId: docx.blobId, headings });
        const href = `#root/${docx.noteId}?heading=h2.Kp3vXq0aB7`;

        expect((await label(href)).text()).toBe("Report");
        expect(linkService.getReferenceLinkTitleSync(href)).toBe("Report");
        expect((await label(href)).text()).toBe("ReportSummary");
        expect(linkService.getReferenceLinkTitleSync(href)).toBe("Report - Summary");
        get.mockRestore();
    });

    it("shares one read between labels, and shows the page when the read fails", async () => {
        const pdf = buildNote({ title: "Paper" });
        const get = vi.spyOn(server, "get").mockRejectedValueOnce(new Error("offline"));
        const href = `#root/${pdf.noteId}?page=2&heading=h1`;

        const labels = await Promise.all([ label(href), label(href) ]);

        expect(labels.map(($el) => $el.text())).toStrictEqual([ "Paperpdf.page_reference", "Paperpdf.page_reference" ]);
        expect(get).toHaveBeenCalledOnce();
        get.mockRestore();
    });

    it("reads the ToC cache of an attachment for a link to its heading", async () => {
        const owner = buildNote({ title: "Owner" });
        vi.spyOn(froca, "getAttachmentOfNote").mockImplementation(async (_noteId, attachmentId) =>
            (attachmentId === "att1" ? { attachmentId: "att1", blobId: "attBlob", title: "Book.pdf" } : null) as any);
        const get = answerToc({ status: "ready", blobId: "attBlob", headings });

        const $el = await label(`#root/${owner.noteId}?viewMode=attachments&attachmentId=att1&page=3&heading=h1`);
        const $missing = await label(`#root/${owner.noteId}?viewMode=attachments&attachmentId=gone&page=3&heading=h1`);

        expect($el.text()).toContain("Methods");
        expect(get).toHaveBeenCalledExactlyOnceWith("attachments/att1/toc", undefined, false,
            { silentBadRequest: true, silentNotFound: true });
        expect($missing.find("small").text()).toBe("pdf.page_reference");
        vi.restoreAllMocks();
    });

    it("gives the label that the Markdown chips show", async () => {
        const pdf = buildNote({ title: "Paper" });
        rememberHeadingTitles(getTocUrl("notes", pdf.noteId), pdf.blobId, headings);

        expect(await loadLinkTargetLabel(pdf, { heading: "h1", page: "3" }))
            .toStrictEqual({ text: "Methods", icon: "bx bx-heading", isBroken: false });
        expect(await loadLinkTargetLabel(pdf, { page: "3", annotation: "12R" })).toStrictEqual({
            text: "pdf.annotation_reference", icon: "bx bx-comment-detail", isBroken: false
        });
        expect(await loadLinkTargetLabel(pdf, {})).toBeNull();
    });

    it("names the most specific place a link points at, in every label", async () => {
        const note = buildNote({
            title: "Doc", content: "<p data-trilium-block-id=\"b1\">First block</p>"
        });
        rememberHeadingTitles(getTocUrl("notes", note.noteId), note.blobId, headings);
        const cases: [ Record<string, string>, string ][] = [
            [ { block: "b1", bookmark: "Intro", page: "3" }, "First block" ],
            [ { heading: "h1", bookmark: "Intro", page: "3" }, "Methods" ],
            [ { heading: "gone", bookmark: "Intro", page: "3" }, "Intro" ],
            [ { heading: "gone", page: "3" }, "pdf.page_reference" ]
        ];

        for (const [ params, text ] of cases) {
            const href = `#root/${note.noteId}?${new URLSearchParams(params)}`;
            const $small = (await label(href)).find("small");
            expect([ $small.length, $small.text() ]).toStrictEqual([ 1, text ]);
            expect(linkService.getReferenceLinkTitleSync(href)).toBe(`Doc - ${text}`);
        }
    });

    it("keeps the titles of the last documents it read", () => {
        const pdfs = Array.from({ length: 21 }, (_, index) => buildNote({ title: `Paper ${index}` }));
        for (const pdf of pdfs) {
            rememberHeadingTitles(`notes/${pdf.noteId}/toc`, pdf.blobId, headings);
        }
        rememberHeadingTitles(`notes/${pdfs[20].noteId}/toc`, pdfs[20].blobId, headings);

        expect(linkService.getReferenceLinkTitleSync(`#root/${pdfs[0].noteId}?page=1&heading=h1`))
            .toBe("Paper 0 - pdf.page_reference");
        expect(linkService.getReferenceLinkTitleSync(`#root/${pdfs[1].noteId}?page=1&heading=h1`))
            .toBe("Paper 1 - Methods");
    });
});

describe("loadReferenceLinkTitle", () => {
    it("warns and bails when there is no href", async () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        const $el = $("<span>");
        await linkService.loadReferenceLinkTitle($el);
        expect(warn).toHaveBeenCalled();
        warn.mockRestore();
    });

    it("warns when the href has no note id", async () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        const $el = $("<a>").attr("href", "https://example.com");
        await linkService.loadReferenceLinkTitle($el);
        expect(warn).toHaveBeenCalledWith("Missing note ID.");
        warn.mockRestore();
    });

    it("gives an href with no note id the same [missing note] the title resolvers do", async () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        // Exactly what the editing downcast hands over: an empty <span> that this call is the only
        // thing ever to fill. An href that is not a hash note URL — an attachment image URL like
        // this one, an external link, imported HTML — must still leave something in it, or the
        // reference link renders as a blank widget while the stored HTML says "[missing note]".
        const $el = $("<span>");

        await linkService.loadReferenceLinkTitle($el, "api/attachments/bc1EIIdlPLKV/image/favicon.ico");

        expect($el.text()).toBe("[missing note]");
        warn.mockRestore();
    });

    it("sets text, color class, bookmark and icon for a resolved note", async () => {
        const note = buildNote({ title: "Loaded", "#color": "red", "#iconClass": "bx bx-star" });
        const $a = $("<a>").attr("href", `#root/${note.noteId}?bookmark=Sec`);
        const $el = $("<span>").append($a);
        await linkService.loadReferenceLinkTitle($el, `#root/${note.noteId}?bookmark=Sec`);
        // the title becomes the note title, and the bookmark small is appended
        expect($el.text()).toContain("Loaded");
        expect($el.find("small").length).toBe(1);
        // the bookmark <small> carries the bookmark glyph and the bookmark text
        expect($el.find("small span.bx.bx-bookmark").length).toBe(1);
        expect($el.find("small").text()).toContain("Sec");
        // the color class produced by note.getColorClass() is applied to $el (source line 431)
        const colorClass = note.getColorClass();
        expect(colorClass).not.toBe("");
        expect($el.hasClass(colorClass)).toBe(true);
        // an icon span is prepended (source lines 444-449); getIcon() yields the iconClass labels
        const $iconSpan = $el.children("span").first();
        expect($iconSpan.length).toBe(1);
        expect($iconSpan.hasClass("bx-star")).toBe(true);
    });

    it("draws a card reference from the card's own icon and colour", async () => {
        const board = buildNote({ title: "Board" });
        const card = buildNote({ title: "Card", "#color": "green", "#iconClass": "bx bx-task" });
        const href = `#root/${board.noteId}?card=${card.noteId}`;
        const $el = $("<span>");

        await linkService.loadReferenceLinkTitle($el, href);

        expect($el.text()).toBe("Card");
        expect($el.hasClass(card.getColorClass())).toBe(true);
        expect($el.children("span").first().hasClass("bx-task")).toBe(true);
    });

    it("appends the column a reference names, tinted with its own colour", async () => {
        const board = buildNote({ title: "Board" });
        const href = `#root/${board.noteId}?column=colTodo00001&columnTitle=To%20Do`
            + "&columnIcon=bx%20bx-star&columnColor=%23ff8800";
        const $el = $("<span>");

        await linkService.loadReferenceLinkTitle($el, href);

        expect($el.text()).toContain("Board:");
        const $column = $el.find("small");
        expect($column.text()).toBe(" To Do");
        expect($column.children("span").hasClass("bx-star")).toBe(true);
        expect($column.hasClass("color-FF8800")).toBe(true);
    });

    it("appends the page a PDF reference points at, or says it is an annotation on it", async () => {
        const pdf = buildNote({ title: "Paper" });
        const $page = $("<span>");
        const $annotation = $("<span>");

        await linkService.loadReferenceLinkTitle($page, `#root/${pdf.noteId}?page=5`);
        await linkService.loadReferenceLinkTitle($annotation, `#root/${pdf.noteId}?page=5&annotation=12R`);

        expect($page.text()).toBe("Paperpdf.page_reference");
        expect($page.find("small span").hasClass("bx-file")).toBe(true);
        expect($annotation.text()).toBe("Paperpdf.annotation_reference");
        expect($annotation.find("small span").hasClass("bx-comment-detail")).toBe(true);
    });

    it("falls back to a column glyph for a reference carrying no icon of its own", async () => {
        const board = buildNote({ title: "Board" });
        const $el = $("<span>");

        await linkService.loadReferenceLinkTitle($el,
            `#root/${board.noteId}?column=colTodo00001&columnTitle=To%20Do`);

        expect($el.find("small span").hasClass("bx-columns")).toBe(true);
    });

    it("uses the element's own href and finds the inner anchor when none is passed", async () => {
        const note = buildNote({ title: "Inner" });
        const $a = $("<a>").attr("href", `#root/${note.noteId}`);
        const $el = $("<span>").append($a);
        await linkService.loadReferenceLinkTitle($el);
        expect($el.text()).toContain("Inner");
    });

    it("renders a missing note with the title stored in the content, an X icon and in red", async () => {
        const getNote = vi.spyOn(froca, "getNote").mockResolvedValue(null);
        const $stored = $("<span>");
        const $unknown = $("<span>");

        await linkService.loadReferenceLinkTitle($stored, "#root/aaaaaaaaaaaa?bookmark=Sec", undefined,
            "Deleted note");
        await linkService.loadReferenceLinkTitle($unknown, "#root/aaaaaaaaaaaa");
        getNote.mockRestore();

        expect($stored.text()).toBe("Deleted note");
        expect($stored.is(".reference-link-missing.no-link-navigation")).toBe(true);
        expect($stored.children("span").first().is(".tn-icon.bx.bx-x")).toBe(true);
        expect($stored.find("small").length).toBe(0);
        expect($unknown.text()).toBe("[missing note]");
        expect($unknown.hasClass("reference-link-missing")).toBe(true);
    });

    it("does not prepend an icon when the resolved note has no icon", async () => {
        const note = buildNote({ title: "NoIconRef" });
        note.getIcon = (() => "") as typeof note.getIcon;
        const $a = $("<a>").attr("href", `#root/${note.noteId}`);
        const $el = $("<span>").append($a);
        await linkService.loadReferenceLinkTitle($el, `#root/${note.noteId}`);
        expect($el.text()).toContain("NoIconRef");
        expect($el.children("span").length).toBe(0);
    });

    it("gives the source view icon the tn-icon class that the link CSS targets", async () => {
        const note = buildNote({ title: "SourceRef" });
        const href = `#root/${note.noteId}?viewMode=source`;
        const $el = $("<span>").append($("<a>").attr("href", href));
        await linkService.loadReferenceLinkTitle($el, href);
        expect($el.children("span.tn-icon.bx-code-curly").length).toBe(1);
    });
});

describe("setupLinkHandlers", () => {
    beforeAll(() => setupLinkHandlers());

    it("leaves the links of a printed note as they are", () => {
        const device = glob.device;
        const on = vi.spyOn($.fn, "on");
        glob.device = "print";
        try {
            setupLinkHandlers();
            expect(on).not.toHaveBeenCalled();
        } finally {
            glob.device = device;
            on.mockRestore();
        }
    });

    it("prevents default paste on middle mouse button down on an anchor", () => {
        const $a = $("<a href='#root/aaaaaaaaaaaa'>link</a>");
        $("body").append($a);
        const preventDefault = vi.fn();
        $a.trigger($.Event("mousedown", { which: 2, preventDefault }));
        expect(preventDefault).toHaveBeenCalled();
        $a.remove();
    });

    it("invokes the delegated goToLink handler on a click", () => {
        const $a = $("<a href='#root/aaaaaaaaaaaa'>link</a>");
        $("body").append($a);
        $a.trigger($.Event("click", { which: 1 }));
        // goToLink -> goToLinkExt should attempt to open the note in the current context
        expect(openInCurrentNoteContext).toHaveBeenCalled();
        $a.remove();
    });

    it("leaves navigation to content that handles its own clicks (no-link-navigation)", () => {
        // A media player inside a collection card: the card is itself a link (it wires its own click straight
        // to goToLink), so pressing play in the player must not also open the note.
        const $card = $("<div class='block-link' data-href='#root/aaaaaaaaaaaa'></div>");
        $card.append("<div class='no-link-navigation'><button class='play'></button></div>");
        $("body").append($card);

        const clickOn = (el: HTMLElement | undefined) =>
            linkService.goToLink($.Event("click", { which: 1, target: el }) as unknown as JQuery.ClickEvent);

        clickOn($card.find(".play")[0]);
        expect(openInCurrentNoteContext).not.toHaveBeenCalled();

        // A click on the card outside that content still navigates.
        clickOn($card[0]);
        expect(openInCurrentNoteContext).toHaveBeenCalled();
        $card.remove();
    });

    it("opens the link context menu on contextmenu of an internal link", async () => {
        const $a = $("<a href='#root/aaaaaaaaaaaa'>link</a>");
        $("body").append($a);
        $a.trigger($.Event("contextmenu", { button: 2 }));
        // The menu module is imported on the first right-click.
        await vi.waitFor(() => expect(openContextMenu).toHaveBeenCalled());
        $a.remove();
    });

    it("skips the context menu when the link opts out via data-no-context-menu", () => {
        const $a = $("<a href='#root/aaaaaaaaaaaa' data-no-context-menu='1'>link</a>");
        $("body").append($a);
        $a.trigger($.Event("contextmenu", { button: 2 }));
        expect(openContextMenu).not.toHaveBeenCalled();
        $a.remove();
    });

    it("leaves a link in the text being edited to the menu of its toolbar", async () => {
        const $editor = $(`<div class="ck-content note-detail-editable-text-editor">`
            + `<p><a href='#root/aaaaaaaaaaaa'>link</a></p>`
            + `<figure class="include-note"><a href='#root/bbbbbbbbbbbb'>title</a></figure></div>`);
        $("body").append($editor);
        const rightClick = (selector: string) => {
            const event = $.Event("contextmenu", { button: 2 });
            $editor.find(selector).trigger(event);
            return event.isDefaultPrevented();
        };

        expect(rightClick("p a")).toBe(false);
        expect(openContextMenu).not.toHaveBeenCalled();

        // A link in an included note is not one of the text.
        expect(rightClick("figure a")).toBe(true);
        await vi.waitFor(() => expect(openContextMenu).toHaveBeenCalledOnce());
        $editor.remove();
    });

    it("does nothing on context menu when the link has no resolvable note path", () => {
        const $a = $("<a href='https://example.com'>ext</a>");
        $("body").append($a);
        $a.trigger($.Event("contextmenu", { button: 2 }));
        expect(openContextMenu).not.toHaveBeenCalled();
        $a.remove();
    });

    it("opens a popup on ctrl+right-click of an internal link", () => {
        const spy = vi.spyOn(utils, "isCtrlKey").mockReturnValue(true);
        const $a = $("<a href='#root/aaaaaaaaaaaa'>link</a>");
        $("body").append($a);
        $a.trigger($.Event("contextmenu", { button: 2 }));
        expect(triggerCommand).toHaveBeenCalledWith("openInPopup", { noteIdOrPath: "root/aaaaaaaaaaaa", viewScope: { viewMode: "default" } });
        spy.mockRestore();
        $a.remove();
    });

    it("falls back to data-href when an anchor has no href (click handler)", () => {
        const $a = $("<a data-href='#root/aaaaaaaaaaaa'>link</a>");
        $("body").append($a);
        $a.trigger($.Event("click", { which: 1 }));
        expect(openInCurrentNoteContext).toHaveBeenCalled();
        $a.remove();
    });

    it("falls back to data-href when an anchor has no href (context menu handler)", async () => {
        const $a = $("<a data-href='#root/aaaaaaaaaaaa'>link</a>");
        $("body").append($a);
        $a.trigger($.Event("contextmenu", { button: 2 }));
        await vi.waitFor(() => expect(openContextMenu).toHaveBeenCalled());
        $a.remove();
    });

    it("marks the document while Ctrl is held, for the pointer over a link being edited", () => {
        const isMarked = () => document.documentElement.classList.contains("follow-link-key-held");
        // A widget that keeps its keys from the editor stops them on the way down.
        const widget = $("<input>").appendTo("body")[0];
        widget.addEventListener("keydown", (e) => e.stopPropagation(), { capture: true });
        const press = (type: string, init: KeyboardEventInit) =>
            widget.dispatchEvent(new KeyboardEvent(type, { bubbles: true, ...init }));

        press("keydown", { key: "Control", ctrlKey: true });
        expect(isMarked()).toBe(true);
        press("keyup", { key: "a", ctrlKey: true });
        expect(isMarked()).toBe(true);
        press("keyup", { key: "Control" });
        expect(isMarked()).toBe(false);

        // Leaving the window while the key is held drops its keyup.
        press("keydown", { key: "Control", ctrlKey: true });
        expect(isMarked()).toBe(true);
        window.dispatchEvent(new Event("blur"));
        expect(isMarked()).toBe(false);
        widget.remove();
    });

    it("does not prevent default on a left mouse button down", () => {
        const $a = $("<a href='#root/aaaaaaaaaaaa'>link</a>");
        $("body").append($a);
        const preventDefault = vi.fn();
        $a.trigger($.Event("mousedown", { which: 1, preventDefault }));
        expect(preventDefault).not.toHaveBeenCalled();
        $a.remove();
    });
});

describe("block references", () => {
    const content = "<p data-trilium-block-id=\"b1\">First block</p>"
        + "<p data-trilium-block-id=\"b2\">Second</p>";

    it("parses and writes the block parameter, keeping the colon of a range", () => {
        expect(parseNavigationStateFromUrl("#root/a1b2/c3d4?block=b1:b%202").viewScope)
            .toMatchObject({ block: "b1:b 2" });
        expect(calculateHash({ notePath: "root/c3d4", viewScope: { block: "b1:b 2" } }))
            .toBe("#root/c3d4?block=b1:b%202");
    });

    it("labels a reference by the text of its blocks, or as broken", async () => {
        const note = buildNote({ title: "Source", content });
        const $el = $("<span>");
        const $broken = $("<span>");

        const href = `#root/${note.noteId}?block=b1:b2`;
        const brokenHref = `#root/${note.noteId}?block=gone`;

        expect(linkService.getReferenceLinkTitleSync(href)).toBe("Source");
        await linkService.loadReferenceLinkTitle($el, href);
        await linkService.loadReferenceLinkTitle($broken, brokenHref);

        expect($el.find("small span.bx.bx-paragraph")).toHaveLength(1);
        expect($el.find("small").text()).toBe("First block … Second");
        expect($el.find("small").hasClass("block-reference-broken")).toBe(false);
        expect($broken.find("small").text()).toBe("block_reference.broken");
        expect($broken.find("small").hasClass("block-reference-broken")).toBe(true);
        expect(linkService.getReferenceLinkTitleSync(href)).toBe("Source - First block … Second");
        expect(linkService.getReferenceLinkTitleSync(brokenHref)).toBe("Source");
    });

    it("labels a reference to the blocks of the note it is in by their text alone", async () => {
        const note = buildNote({ title: "Source", content });
        const $own = $("<span>");
        const $broken = $("<span>");
        const $elsewhere = $("<span>");

        const href = `#root/${note.noteId}?block=b1`;
        const brokenHref = `#root/${note.noteId}?block=gone`;
        await linkService.loadReferenceLinkTitle($own, href, note.noteId);
        await linkService.loadReferenceLinkTitle($broken, brokenHref, note.noteId);
        await linkService.loadReferenceLinkTitle($elsewhere, href, "otherNote");

        expect($own.text()).toBe("First block");
        expect($own.children("span.tn-icon.bx.bx-paragraph")).toHaveLength(1);
        expect($own.find("small")).toHaveLength(0);
        expect($own.hasClass("block-reference-broken")).toBe(false);
        expect($broken.text()).toBe("block_reference.broken");
        expect($broken.hasClass("block-reference-broken")).toBe(true);
        expect($elsewhere.text()).toBe("SourceFirst block");
        expect($elsewhere.find("small").text()).toBe("First block");
    });

    it("labels a reference to blocks of the content it is in from that content", async () => {
        const note = buildNote({
            title: "Source", content: "<h2 data-trilium-block-id=\"h\">Saved</h2>" + content
        });
        const live = document.createElement("div");
        live.innerHTML = "<h2 data-trilium-block-id=\"h\">Live heading</h2>" + content;
        const href = (block: string) => `#root/${note.noteId}?block=${block}`;
        const $heading = $("<span>");
        const $paragraph = $("<span>");
        const $saved = $("<span>");

        await linkService.loadReferenceLinkTitle($heading, href("h"), undefined, undefined, live);
        await linkService.loadReferenceLinkTitle($paragraph, href("b1"), undefined, undefined, live);
        await linkService.loadReferenceLinkTitle($saved, href("h"), note.noteId);

        // A heading reads as its text alone, without an icon.
        expect($heading.html()).toBe("Live heading");
        expect($paragraph.text()).toBe("First block");
        expect($paragraph.children("span.tn-icon.bx.bx-paragraph")).toHaveLength(1);
        expect($saved.html()).toBe("Saved");
        expect(linkService.getReferenceLinkTitleSync(href("h"), "Stored", live))
            .toBe("Live heading");
        expect(linkService.getReferenceLinkTitleSync(href("gone"), "Stored", live))
            .toBe("block_reference.broken");

        // The editor of an excerpt holds only some blocks, and the others are read from the note.
        // In an editor of the whole note, a block missing from it is gone, whatever the note saved.
        const partial = document.createElement("div");
        partial.innerHTML = content;
        const $excerpt = $("<span>");
        const $whole = $("<span>");
        await linkService.loadReferenceLinkTitle(
            $excerpt, href("h"), undefined, undefined, partial, true);
        await linkService.loadReferenceLinkTitle($whole, href("h"), undefined, undefined, partial);
        expect([ $excerpt, $whole ].map(($el) => [
            $el.text(), $el.hasClass("block-reference-broken")
        ])).toStrictEqual([ [ "Saved", false ], [ "block_reference.broken", true ] ]);
        expect([ true, false ].map((isExcerpt) =>
            linkService.getReferenceLinkTitleSync(href("h"), "Stored", partial, isExcerpt)))
            .toStrictEqual([ "Saved", "block_reference.broken" ]);
    });

    it("adds no label to a reference to the blocks of a note that cannot be read", async () => {
        const note = buildNote({ title: "Code", type: "code", content });
        const $el = $("<span>");

        await linkService.loadReferenceLinkTitle($el, `#root/${note.noteId}?block=b1`);

        expect($el.find("small")).toHaveLength(0);

        // In the note itself, the unreadable content leaves the plain title.
        const $own = $("<span>");
        await linkService.loadReferenceLinkTitle($own, `#root/${note.noteId}?block=b1`, note.noteId);
        expect($own.text()).toBe("Code");
        expect($own.hasClass("block-reference-broken")).toBe(false);

        // An excerpt missing the block cannot read it from the note, so it stays broken.
        const $excerpt = $("<span>");
        await linkService.loadReferenceLinkTitle(
            $excerpt, `#root/${note.noteId}?block=gone`, undefined, undefined,
            document.createElement("div"), true);
        expect($excerpt.hasClass("block-reference-broken")).toBe(true);
    });
});
