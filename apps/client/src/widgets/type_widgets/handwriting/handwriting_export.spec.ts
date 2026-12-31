// @vitest-environment jsdom
// DOMPurify strips valid markup under happy-dom, and the text boxes are sanitized.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderHandwritingExport } from "./handwriting_export";
import { createImage, createStroke, serializeInkDocument } from "./ink_document";

const h = vi.hoisted(() => ({ openPdf: vi.fn() }));
vi.mock("./ink_pdf", async (importOriginal) => ({
    ...await importOriginal<typeof import("./ink_pdf")>(), openPdf: h.openPdf
}));

describe("renderHandwritingExport", () => {
    beforeEach(() => {
        // jsdom has no FontFaceSet, so `document.fonts.ready` would throw without this stub.
        (document as any).fonts = { ready: Promise.resolve() };
        vi.stubGlobal("fetch", vi.fn(async () => ({ blob: async () => new Blob([ "png" ], { type: "image/png" }) })));
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    /** Exports `content`, firing `load` on each picture as it appears, as jsdom loads none. */
    async function render(content: string) {
        const exporting = renderHandwritingExport(content);
        let done = false;
        void exporting.finally(() => {
            done = true;
        });
        while (!done) {
            await new Promise((resolve) => setTimeout(resolve));
            for (const image of document.querySelectorAll(".handwriting-export image")) {
                image.dispatchEvent(new Event("load"));
            }
        }
        const svg = await exporting;
        return svg ? new DOMParser().parseFromString(svg, "image/svg+xml").documentElement : undefined;
    }

    it("stacks the pages one under another on white paper, leaving nothing in the app's page", async () => {
        const picture = await render(serializeInkDocument({
            paper: "ruled", layout: "pages",
            strokes: [ stroke("first", [ 50, 50, 100, 100 ]), stroke("second", [ 100, 1400, 150, 1500 ]) ]
        }));

        const pages = [ ...picture?.children ?? [] ].filter((child) => child.localName === "svg");
        expect(pages.map((page) => [ page.getAttribute("y"), page.getAttribute("height") ]))
            .toEqual([ [ "0", "1120" ], [ "1136", "1120" ] ]);
        expect([ "xmlns", "width", "height", "viewBox" ].map((name) => picture?.getAttribute(name)))
            .toEqual([ "http://www.w3.org/2000/svg", "792", "2256", "0 0 792 2256" ]);
        expect(pages.map((page) => page.firstElementChild?.getAttribute("fill"))).toEqual([ "#fff", "#fff" ]);

        expect(document.querySelector(".handwriting-export")).toBeNull();
        expect(document.head.querySelector("style")?.textContent ?? "").not.toContain("@page");
    });

    it("carries its pictures inside it, and has none for an empty canvas", async () => {
        const picture = await render(serializeInkDocument({
            paper: "blank", layout: "infinite", strokes: [],
            images: [ createImage({
                id: "cat", order: 0, url: "api/attachments/abc/image/cat.png", x: 0, y: 0, width: 150, height: 100
            }) ]
        }));
        expect(fetch).toHaveBeenCalledWith("api/attachments/abc/image/cat.png");
        expect(picture?.querySelector("image")?.getAttribute("href")).toBe("data:image/png;base64,cG5n");

        expect(await render(serializeInkDocument({ paper: "blank", layout: "infinite", strokes: [] })))
            .toBeUndefined();

        // A picture that a text box holds as data is inside the export as it is.
        vi.mocked(fetch).mockClear();
        const data = "data:image/gif;base64,R0lGODlhAQABAAAAACw=";
        const complete = vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
        const withText = await render(serializeInkDocument({
            paper: "blank", layout: "infinite", strokes: [],
            texts: [ { id: "t", order: 0, x: 0, y: 0, width: 100, html: `<p>Hi<img src="${data}"></p>` } ]
        }));
        complete.mockRestore();
        expect(withText?.querySelector("foreignObject img")?.getAttribute("src")).toBe(data);
        expect(fetch).not.toHaveBeenCalled();
    });

    it("carries the page of a PDF inside it, and frees the picture it was drawn on", async () => {
        const picture = document.createElement("canvas");
        picture.toBlob = (callback) => callback(new Blob([ "png" ]));
        h.openPdf.mockResolvedValue({
            pageCount: 1, sizes: [], render: async () => ({ picture, width: 400, height: 300 }),
            destroy: vi.fn()
        });
        URL.createObjectURL = vi.fn(() => "blob:pdf-page");
        URL.revokeObjectURL = vi.fn();
        const exported = await render(serializeInkDocument({
            paper: "blank", layout: "pages", strokes: [],
            sheets: [ {
                width: 400, height: 300, source: { url: "api/attachments/abc/open", page: 0 }
            } ]
        }));
        expect(fetch).toHaveBeenCalledExactlyOnceWith("blob:pdf-page");
        expect(exported?.querySelector("image")?.getAttribute("href"))
            .toBe("data:image/png;base64,cG5n");
        expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith("blob:pdf-page");
    });

    it("exports the rest of a note when one of its pictures cannot be read", async () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        vi.mocked(fetch).mockRejectedValueOnce(new Error("offline"));
        const picture = await render(serializeInkDocument({
            paper: "blank", layout: "infinite", strokes: [], images: [ "gone", "cat" ].map(
                (id, order) => createImage({
                    id, order, url: `api/attachments/${id}/image/x.png`,
                    x: 0, y: order * 200, width: 150, height: 100
                }))
        }));
        expect([ ...picture?.querySelectorAll("image") ?? [] ]
            .map((image) => image.getAttribute("href")))
            .toEqual([ "api/attachments/gone/image/x.png", "data:image/png;base64,cG5n" ]);
        expect(warn).toHaveBeenCalledOnce();
        warn.mockRestore();
    });

    it("writes the styles that the app gives its text boxes into the picture", async () => {
        const style = document.createElement("style");
        style.textContent = ".handwriting-print-text-box p { color: rgb(1, 2, 3); }";
        document.head.append(style);
        const picture = await render(serializeInkDocument({
            paper: "blank", layout: "infinite", strokes: [],
            texts: [ { id: "t", order: 0, x: 0, y: 0, width: 100, html: "<p>Hi</p>" } ]
        }));
        style.remove();
        const paragraph = picture?.querySelector("foreignObject p");
        expect(paragraph?.textContent).toBe("Hi");
        expect(paragraph?.getAttribute("style")).toContain("color: rgb(1, 2, 3)");
    });
});

function stroke(id: string, points: number[]) {
    const triples = points.flatMap((value, index) => (index % 2 ? [ value, 0.5 ] : [ value ]));
    return createStroke({
        id, order: 0, tool: "pen", color: "auto", size: 4, simulatePressure: false, points: triples
    });
}
