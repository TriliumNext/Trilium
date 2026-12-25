import { type ComponentProps, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import FNote from "../../../entities/fnote";
import { buildNote } from "../../../test/easy-froca";
import type IsolatedFrame from "../../react/IsolatedFrame";
import { IconPackPreview, loadIconPackFont, parseManifest, resolveGlyph } from "./IconPackPreview";

vi.mock("../../../services/i18n", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../../services/i18n")>()),
    t: (key: string, options?: Record<string, unknown>) =>
        [ key, ...Object.values(options ?? {}) ].join("|")
}));

// happy-dom loads no document into a frame without a source.
vi.mock("../../react/IsolatedFrame", () => ({
    default: ({ bodyClassName, css, children }: ComponentProps<typeof IsolatedFrame>) => (
        <div data-frame-css={css}>
            <div className={bodyClassName ?? ""} data-frame-body>{children}</div>
        </div>
    )
}));

// U+E964 is the code point used across the escape-form assertions below.
const E964 = String.fromCodePoint(0xe964);

describe("resolveGlyph", () => {
    it("converts escape-string glyphs to their code point and leaves real characters untouched", () => {
        // Manifests may store the glyph as a literal escape string (CSS-style, any case), not a real char.
        expect(resolveGlyph("\\e964")).toBe(E964);
        expect(resolveGlyph("\\ue964")).toBe(E964);
        expect(resolveGlyph("\\uE964")).toBe(E964);

        // A real glyph character (boxicons-style) is returned as-is.
        const realGlyph = String.fromCodePoint(0xea3f);
        expect(resolveGlyph(realGlyph)).toBe(realGlyph);

        // Non-escape strings must not be mistaken for escapes.
        expect(resolveGlyph("")).toBe("");
        expect(resolveGlyph("bx-sushi")).toBe("bx-sushi");
        expect(resolveGlyph("\\zzzz")).toBe("\\zzzz");

        // An out-of-range code point (regex allows 6 hex digits) is left as-is, not passed to
        // String.fromCodePoint (which throws RangeError above U+10FFFF).
        expect(resolveGlyph("\\110000")).toBe("\\110000");
        expect(resolveGlyph("\\10ffff")).toBe(String.fromCodePoint(0x10ffff));
    });
});

describe("IconPackPreview", () => {
    let container: HTMLElement;

    beforeEach(() => {
        container = document.createElement("div");
        document.body.append(container);
        vi.useFakeTimers();
    });

    afterEach(() => {
        act(() => render(null, container));
        container.remove();
        vi.useRealTimers();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it("draws each glyph with the class to use in its tooltip, under the count", async () => {
        await show(packNote({ "#iconPack": "mat" }), manifest(2));
        const cells = [ ...body()?.querySelectorAll(".ip-cell") ?? [] ];
        expect(cells.map(({ textContent }) => textContent)).toEqual([ E964, E964 ]);
        expect(cells[0].getAttribute("title")).toBe("icon_pack.tooltip|mat icon0|\\e964|a, b");
        expect(body()?.querySelector(".ip-count")?.textContent).toBe("icon_pack.count|2");
        expect(body()?.className).toBe("interactive");
    });

    it("names the class of a disabled pack too, and only the icon without a prefix", async () => {
        const tooltip = () => body()?.querySelector(".ip-cell")?.getAttribute("title");
        await show(packNote({ "#disabled:iconPack": "off" }), manifest(1));
        expect(tooltip()).toContain("|off icon0|");
        act(() => render(null, container));
        await show(packNote(), manifest(1));
        expect(tooltip()).toContain("|icon0|");
    });

    it("draws a sample without tooltips in a tile, which still counts every icon", async () => {
        await show(packNote({ "#iconPack": "mat" }), manifest(251), false);
        const cells = body()?.querySelectorAll(".ip-cell") ?? [];
        expect(cells).toHaveLength(250);
        expect(cells[0].hasAttribute("title")).toBe(false);
        expect(body()?.querySelector(".ip-count")?.textContent).toBe("icon_pack.count|251");
        expect(body()?.className).toBe("");
    });

    it("tells an unreadable manifest from one without icons, and stays blank before", async () => {
        const note = packNote();
        await show(note, "");
        expect(container.querySelector(".icon-pack-preview")?.childElementCount).toBe(0);
        act(() => render(null, container));
        await show(note, "{ not json");
        expect(container.textContent).toContain("icon_pack.invalid_manifest");
        act(() => render(null, container));
        await show(note, manifest(0));
        expect(container.textContent).toContain("icon_pack.no_icons");
    });

    it("follows the manifest once the typing pauses", async () => {
        const note = packNote();
        await show(note, manifest(1));
        await show(note, manifest(2));
        await act(async () => { vi.advanceTimersByTime(1000); });
        await show(note, manifest(3));
        await act(async () => { vi.advanceTimersByTime(1499); });
        expect(body()?.querySelectorAll(".ip-cell")).toHaveLength(1);
        await act(async () => { vi.advanceTimersByTime(1); });
        expect(body()?.querySelectorAll(".ip-cell")).toHaveLength(3);
    });

    it("draws the glyphs in the font of the pack, and releases its URL at the end", async () => {
        stubFont();
        const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
        await show(fontNote(), manifest(1));
        expect(styles()).toContain('src: url("blob:font") format("woff2")');
        expect(revoke).not.toHaveBeenCalled();

        act(() => render(null, container));
        expect(revoke).toHaveBeenCalledExactlyOnceWith("blob:font");
    });

    it("releases a font that arrives after the preview is gone", async () => {
        let answer: ((response: Response) => void) | undefined;
        stubFont();
        vi.stubGlobal("fetch", () => new Promise((resolve) => { answer = resolve; }));
        const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
        await show(fontNote(), manifest(1));
        act(() => render(null, container));
        await act(async () => answer?.(FONT_RESPONSE));
        await vi.waitFor(() => expect(revoke).toHaveBeenCalledExactlyOnceWith("blob:font"));
    });

    it("still draws the icons when the font cannot be fetched", async () => {
        stubFont();
        vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
        await show(fontNote(), manifest(1));
        expect(body()?.querySelectorAll(".ip-cell")).toHaveLength(1);
        expect(styles()).not.toContain("@font-face");
    });

    const FONT_RESPONSE = { ok: true, blob: async () => new Blob([ "font" ]) } as Response;

    function stubFont() {
        vi.stubGlobal("fetch", vi.fn(async () => FONT_RESPONSE));
        vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:font");
    }

    function packNote(labels: Record<`#${string}`, string> = {}) {
        const note = buildNote({ title: "Pack", type: "file", ...labels });
        note.getAttachmentsByRole = async () => [];
        return note;
    }

    function fontNote() {
        const note = packNote();
        note.getAttachmentsByRole = async () => [
            { mime: "font/woff2", attachmentId: "woff2Id" }
        ] as Awaited<ReturnType<FNote["getAttachmentsByRole"]>>;
        return note;
    }

    function manifest(count: number) {
        return JSON.stringify({ icons: Object.fromEntries(Array.from({ length: count },
            (_, index) => [ `icon${index}`, { glyph: "\\e964", terms: [ "a", "b" ] } ])) });
    }

    async function show(note: FNote, content: string, interactive?: boolean) {
        await act(async () => {
            render(<IconPackPreview note={note} content={content} interactive={interactive} />,
                container);
        });
        // The font loads while the first render settles.
        await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    }

    /** The body of the isolated frame that the glyphs are drawn in. */
    function body() {
        return container.querySelector("[data-frame-body]");
    }

    function styles() {
        return container.querySelector("[data-frame-css]")?.getAttribute("data-frame-css") ?? "";
    }
});

describe("loadIconPackFont", () => {
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    /** A note whose `file`-role attachments are the given (mime, attachmentId) pairs. */
    function fakeNote(attachments: { mime: string; attachmentId: string }[]) {
        return { getAttachmentsByRole: () => Promise.resolve(attachments) } as unknown as FNote;
    }

    function stubFetch(response: Partial<Response>) {
        const fetchMock = vi.fn(() => Promise.resolve(response as Response));
        vi.stubGlobal("fetch", fetchMock);
        vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:font");
        return fetchMock;
    }

    it("downloads the preferred font attachment and returns it as a blob URL", async () => {
        // woff2 wins over woff and ttf regardless of the order the attachments come back in.
        const fetchMock = stubFetch({ ok: true, blob: () => Promise.resolve(new Blob([ "font" ])) });
        const note = fakeNote([
            { mime: "font/ttf", attachmentId: "ttfId" },
            { mime: "font/woff2", attachmentId: "woff2Id" },
            { mime: "font/woff", attachmentId: "woffId" }
        ]);

        expect(await loadIconPackFont(note)).toEqual({ url: "blob:font", format: "woff2" });
        // The bytes must be fetched from the host document — the preview's iframe reaches no backend
        // in standalone — and the URL resolved against its base so Electron's protocol is covered.
        expect(fetchMock).toHaveBeenCalledWith(new URL("api/attachments/download/woff2Id", document.baseURI).href);
    });

    it("falls back to the next best mime and yields null when there is no font or the download fails", async () => {
        stubFetch({ ok: true, blob: () => Promise.resolve(new Blob([ "font" ])) });
        expect(await loadIconPackFont(fakeNote([
            { mime: "application/pdf", attachmentId: "pdfId" },
            { mime: "font/woff", attachmentId: "woffId" }
        ]))).toEqual({ url: "blob:font", format: "woff" });

        expect(await loadIconPackFont(fakeNote([ { mime: "application/pdf", attachmentId: "pdfId" } ]))).toBeNull();
        expect(await loadIconPackFont(fakeNote([]))).toBeNull();

        // A failed download (e.g. the attachment vanished) must not produce a broken @font-face.
        stubFetch({ ok: false, status: 404 });
        expect(await loadIconPackFont(fakeNote([ { mime: "font/woff2", attachmentId: "woff2Id" } ]))).toBeNull();
    });
});

describe("parseManifest", () => {
    it("parses icons, resolving glyphs and defaulting missing or ill-typed fields", () => {
        const result = parseManifest(JSON.stringify({
            icons: {
                mat_2k_plus: { glyph: "\\e964", terms: [ "2k", "plus" ] },
                mat_bare: { glyph: String.fromCodePoint(0xea3f) },   // no terms
                mat_bad: { terms: [ "x", 5 ] }                       // no glyph, non-string term dropped
            }
        }));

        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.icons).toEqual([
            { id: "mat_2k_plus", glyph: E964, terms: [ "2k", "plus" ] },
            { id: "mat_bare", glyph: String.fromCodePoint(0xea3f), terms: [] },
            { id: "mat_bad", glyph: "", terms: [ "x" ] }
        ]);
    });

    it("treats blank content as an empty pack and rejects malformed input", () => {
        expect(parseManifest("")).toEqual({ ok: true, icons: [] });
        expect(parseManifest("   ")).toEqual({ ok: true, icons: [] });
        expect(parseManifest(JSON.stringify({ icons: {} }))).toEqual({ ok: true, icons: [] });

        // Invalid JSON, or valid JSON without a usable `icons` object.
        expect(parseManifest("{ not json")).toEqual({ ok: false });
        expect(parseManifest(JSON.stringify({ icons: "nope" }))).toEqual({ ok: false });
        expect(parseManifest(JSON.stringify({ foo: 1 }))).toEqual({ ok: false });
    });
});
