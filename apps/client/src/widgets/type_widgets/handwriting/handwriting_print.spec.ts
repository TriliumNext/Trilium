// @vitest-environment jsdom
// DOMPurify strips valid markup under happy-dom, and the text boxes are sanitized.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ openPdf: vi.fn() }));

vi.mock("./ink_pdf", async (importOriginal) => ({
    ...await importOriginal<typeof import("./ink_pdf")>(),
    openPdf: h.openPdf
}));

import { renderHandwritingPrint } from "./handwriting_print";
import { createImage, createStroke, type PaperStyle, serializeInkDocument, type Stroke } from "./ink_document";

describe("renderHandwritingPrint", () => {
    let container: HTMLElement;

    beforeEach(() => {
        // jsdom has no FontFaceSet, so `document.fonts.ready` would throw without this stub.
        (document as any).fonts = { ready: Promise.resolve() };
        URL.createObjectURL = vi.fn(() => "blob:pdf-page");
        h.openPdf.mockReset();
        container = document.createElement("main");
        document.body.append(container);
    });

    afterEach(() => {
        container.remove();
        for (const style of document.head.querySelectorAll("style")) style.remove();
    });

    /** Renders `content`, firing `load` on each picture as it appears, as jsdom loads none. */
    async function render(content: string) {
        const printing = renderHandwritingPrint(content, container);
        let done = false;
        void printing.finally(() => {
            done = true;
        });
        while (!done) {
            await new Promise((resolve) => setTimeout(resolve));
            for (const image of container.querySelectorAll("image")) image.dispatchEvent(new Event("load"));
        }
        return printing;
    }

    const pageRules = () => [ ...document.head.querySelectorAll("style") ].map((style) => style.textContent);

    it("turns a rotated image around its middle", async () => {
        const url = "api/attachments/abc/image/cat.png";
        await render(serializeInkDocument({
            paper: "blank", layout: "infinite", strokes: [],
            images: [
                createImage({ id: "upright", order: 0, url, x: 0, y: 0, width: 150, height: 100 }),
                createImage({ id: "turned", order: 1, url, x: 200, y: 0, width: 150, height: 100, rotation: Math.PI / 2 })
            ]
        }));
        const images = [ ...container.querySelectorAll("svg.handwriting-print image") ];
        expect(images.map((image) => image.getAttribute("transform"))).toEqual([ null, "rotate(90 275 50)" ]);
    });

    it("shows only the part of a cropped image, turned around its middle", async () => {
        const url = "api/attachments/abc/image/cat.png";
        await render(serializeInkDocument({
            paper: "blank", layout: "infinite", strokes: [],
            images: [ createImage({
                id: "cropped", order: 0, url, x: 200, y: 0, width: 150, height: 100, rotation: Math.PI / 2,
                crop: { x: 0.25, y: 0.5, width: 0.5, height: 0.25 }
            }) ]
        }));
        // A frame of the size of the image shows the part of the whole picture that the crop names.
        const frame = container.querySelector("svg.handwriting-print g > svg");
        expect([ "x", "y", "width", "height", "viewBox", "preserveAspectRatio" ].map((name) => frame?.getAttribute(name)))
            .toEqual([ "200", "0", "150", "100", "0.25 0.5 0.5 0.25", "none" ]);
        expect(frame?.parentElement?.getAttribute("transform")).toBe("rotate(90 275 50)");
        const image = frame?.querySelector("image");
        expect([ "href", "x", "y", "width", "height", "preserveAspectRatio" ].map((name) => image?.getAttribute(name)))
            .toEqual([ url, "0", "0", "1", "1", "none" ]);
    });

    it("turns a rotated text box around its top left corner", async () => {
        await render(serializeInkDocument({
            paper: "blank", layout: "infinite", strokes: [],
            texts: [
                { id: "upright", order: 0, x: 0, y: 0, width: 100, html: "<p>a</p>" },
                { id: "turned", order: 1, x: 200, y: 50, width: 100, rotation: Math.PI / 2, html: "<p>b</p>" }
            ]
        }));
        const texts = [ ...container.querySelectorAll("svg.handwriting-print foreignObject") ];
        expect(texts.map((text) => text.getAttribute("transform"))).toEqual([ null, "rotate(90 200 50)" ]);
    });

    it("draws a canvas without bounds as one page of its content", async () => {
        const content = serializeInkDocument({
            paper: "grid",
            layout: "infinite",
            strokes: [
                stroke("pen", [ 100, 50, 300, 50, 500, 80 ], 4),
                stroke("marker", [ 100, 200, 400, 200, 600, 200 ], 20, { tool: "highlighter", color: "#ff0" })
            ],
            images: [ createImage({ id: "picture", order: 2, url: "api/attachments/abc/image/cat.png", x: -200, y: 0, width: 150, height: 100 }) ],
            texts: [
                { id: "note", order: 3, x: 50, y: 400, width: 200, fontSize: 24, html: "<p>Hello<script>alert(1)</script></p>" },
                { id: "empty", order: 4, x: 5000, y: 5000, width: 200, html: "<p></p>" }
            ]
        });
        // The page is the size of the picture, a CSS pixel per world unit, and names it in `@page`.
        expect(await render(content)).toEqual({ pageSizes: [ { width: 852, height: 440 } ] });
        // The body is on the first page, so the empty elements before the picture print no page of their own.
        expect(pageRules()).toEqual([
            "body { page: handwriting-page-1; }\n@page handwriting-page-1 { size: 852px 440px; margin: 0; }"
        ]);

        const svg = container.querySelector<SVGSVGElement>("svg.handwriting-print");
        expect(container.querySelectorAll("svg")).toHaveLength(1);
        // The bounds of the image, the strokes and the text box with text, with a margin of 16. The
        // empty text box is left out, and jsdom gives the text box the height of its padding.
        expect(svg?.getAttribute("viewBox")).toBe("-216 -16 852 440");
        // The picture is as large as the page, so no viewport can shrink it.
        expect([ svg?.getAttribute("width"), svg?.getAttribute("height") ]).toEqual([ "852", "440" ]);
        expect(svg?.style.getPropertyValue("page")).toBe("handwriting-page-1");

        // The image, the strokes and the text, from the bottom up.
        const image = svg?.querySelector("image");
        expect([ "href", "x", "y", "width", "height" ].map((name) => image?.getAttribute(name)))
            .toEqual([ "api/attachments/abc/image/cat.png", "-200", "0", "150", "100" ]);
        const paths = [ ...svg?.querySelectorAll(":scope > path") ?? [] ];
        // The highlighter's ink is half opaque and keeps the darker of it and what is under it.
        const look = (path: Element) =>
            [ "fill", "fill-opacity", "style" ].map((name) => path.getAttribute(name));
        expect(paths.map(look))
            .toEqual([ [ "#000", null, null ], [ "#ff0", "0.5", "mix-blend-mode: darken" ] ]);
        for (const path of paths) expect(path.getAttribute("d")).toMatch(/^M[-\d.]+ [-\d.]+Q.*Z$/);

        const texts = [ ...svg?.querySelectorAll("foreignObject") ?? [] ];
        expect(texts).toHaveLength(1);
        expect([ "x", "y", "width", "height" ].map((name) => texts[0].getAttribute(name))).toEqual([ "50", "400", "200", "8" ]);
        const textBox = texts[0].querySelector<HTMLElement>(".handwriting-print-text-box.sized");
        expect(textBox?.style.fontSize).toBe("24px");
        expect(textBox?.querySelector(".ck-content")?.innerHTML).toBe("<p>Hello</p>");

        // The grid is drawn as lines in world units under everything else, across the picture, a
        // world unit thick as in the note at 100%, however much the page shrinks it.
        expect(svg?.firstElementChild?.getAttribute("class")).toBe("handwriting-paper");
        const grid = svg?.querySelector(".handwriting-paper > path");
        expect(grid?.getAttribute("stroke-width")).toBe("1");
        expect(grid?.getAttribute("d")).toMatch(/^M-216 0H636M-216 32H636.*M-192 -16V424M-160 -16V424/);
        expect(svg?.querySelector("pattern")).toBeNull();
    });

    it("leaves out blank paper and an empty canvas, and keeps a page within 200 inches", async () => {
        const draw = async (paper: PaperStyle, strokes: Stroke[]) => {
            container.replaceChildren(document.createElement("p"));
            const drawn = await render(serializeInkDocument({ paper, layout: "infinite", strokes }));
            return { drawn, svg: container.querySelector("svg") };
        };

        // A page is rounded down to whole points, 4 CSS pixels each: 50 by 50 is 48 by 48.
        // Near-white ink prints dark on the white page, as a light theme shows it; other ink keeps its color.
        const blank = await draw("blank", [
            stroke("red", [ 0, 0, 10, 10 ], 4, { color: "red" }),
            stroke("white", [ 0, 0, 10, 10 ], 4, { color: "#fff" }),
            stroke("pale", [ 0, 0, 10, 10 ], 4, { color: "#f0f8ff" }),
            stroke("yellow", [ 0, 0, 10, 10 ], 4, { color: "#ffff80" })
        ]);
        expect(blank.drawn).toEqual({ pageSizes: [ { width: 48, height: 48 } ] });
        expect([ blank.svg?.getAttribute("width"), blank.svg?.getAttribute("height") ]).toEqual([ "48", "48" ]);
        expect(blank.svg?.querySelector(".handwriting-paper")).toBeNull();
        expect([ ...blank.svg?.querySelectorAll("path") ?? [] ].map((path) => path.getAttribute("fill")))
            .toEqual([ "red", "#000000", "#00080f", "#ffff80" ]);

        // An empty canvas prints on the chosen paper.
        const empty = await draw("grid", []);
        expect(empty).toEqual({ drawn: { pageSizes: [] }, svg: null });
        expect(container.childElementCount).toBe(0);

        // The stroke and its margin span 38400 by 9600, which shrinks to a page of 200 inches.
        const huge = await draw("blank", [ stroke("long", [ 0, 0, 38360, 9560 ], 4) ]);
        expect(huge.drawn).toEqual({ pageSizes: [ { width: 19200, height: 4800 } ] });
    });

    it("measures a text box only once its images have loaded", async () => {
        const offsetHeight = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
            return this.querySelector("img[data-loaded]") ? 300 : 20;
        });
        try {
            const printing = renderHandwritingPrint(serializeInkDocument({
                paper: "blank", layout: "infinite", strokes: [],
                texts: [ { id: "a", order: 1, x: 0, y: 0, width: 100, html: `<p>Hi</p><img src="x.png">` } ]
            }), container);
            let done = false;
            void printing.finally(() => {
                done = true;
            });
            // Nothing is measured while the image is loading.
            for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve));
            expect(done).toBe(false);

            const image = container.querySelector("img");
            expect(image?.loading).toBe("eager");
            image?.setAttribute("data-loaded", "");
            image?.dispatchEvent(new Event("load"));
            while (!done) {
                await new Promise((resolve) => setTimeout(resolve));
                for (const picture of container.querySelectorAll("image")) picture.dispatchEvent(new Event("load"));
            }
            await printing;
            expect(container.querySelector("foreignObject")?.getAttribute("height")).toBe("300");
        } finally {
            offsetHeight.mockRestore();
        }
    });

    it("prints each sheet of a note laid out in pages as a page of its size", async () => {
        // A sheet of 400 by 300 with a page of a PDF, then A4 sheets: the first spans 197 to 597
        // across and 0 to 300 down, the second 0 to 794 and 324 to 1447, the third from 1471 down.
        const pdf = { pageCount: 3, sizes: [], render: vi.fn(), destroy: vi.fn() };
        const picture = document.createElement("canvas");
        picture.toBlob = (callback) => callback(new Blob([ "png" ]));
        pdf.render.mockResolvedValue({ picture, width: 300, height: 225 });
        h.openPdf.mockResolvedValue(pdf);
        const content = serializeInkDocument({
            paper: "grid",
            layout: "pages",
            sheets: [ { width: 400, height: 300, source: { url: "api/attachments/abc/open", page: 1 } } ],
            strokes: [
                stroke("first", [ 250, 50, 300, 100 ], 4),
                // Across the gap from the second sheet to the third.
                stroke("across", [ 100, 1400, 150, 1500 ], 4)
            ],
            texts: [ { id: "note", order: 2, x: 220, y: 150, width: 100, html: "<p>Hi</p>" } ]
        });

        // The pages end with the last that holds content: no empty page follows, as on screen.
        expect(await render(content)).toEqual({ pageSizes: [
            { width: 400, height: 300 }, { width: 792, height: 1120 }, { width: 792, height: 1120 }
        ] });
        expect(container.querySelector("svg.handwriting-print")).toBeNull();
        const pages = [ ...container.querySelectorAll<SVGSVGElement>("svg.handwriting-print-sheet") ];
        expect(pages.map((page) => page.getAttribute("viewBox"))).toEqual([ "197 0 400 300", "0 324 794 1123", "0 1471 794 1123" ]);
        expect(pages.map((page) => page.style.getPropertyValue("page"))).toEqual([ "handwriting-page-1", "handwriting-page-2", "handwriting-page-3" ]);
        expect(pageRules()).toEqual([ [
            "body { page: handwriting-page-1; }",
            "@page handwriting-page-1 { size: 400px 300px; margin: 0; }",
            "@page handwriting-page-2 { size: 792px 1120px; margin: 0; }",
            "@page handwriting-page-3 { size: 792px 1120px; margin: 0; }"
        ].join("\n") ]);

        // Each page holds the strokes and the text boxes that cross its sheet.
        const strokeCount = (page: SVGSVGElement) => page.querySelectorAll(":scope > path").length;
        expect(pages.map(strokeCount)).toEqual([ 1, 1, 1 ]);
        expect(pages.map((page) => page.querySelectorAll("foreignObject").length)).toEqual([ 1, 0, 0 ]);
        expect(pages[1].querySelector(":scope > path")?.getAttribute("d"))
            .toBe(pages[2].querySelector(":scope > path")?.getAttribute("d"));

        // The page of the PDF lies on its sheet as the surface fits it, over the paper and under the ink.
        expect(h.openPdf).toHaveBeenCalledExactlyOnceWith("api/attachments/abc/open");
        expect(pdf.render).toHaveBeenCalledExactlyOnceWith(1, 800);
        const pdfPage = pages[0].querySelector("image");
        expect([ "href", "x", "y", "width", "height" ].map((name) => pdfPage?.getAttribute(name)))
            .toEqual([ "blob:pdf-page", "197", "0", "400", "300" ]);
        expect([ ...pages[0].children ].map((child) => child.tagName))
            .toEqual([ "g", "image", "path", "foreignObject" ]);
        await vi.waitFor(() => expect(pdf.destroy).toHaveBeenCalled());

        // The paper starts from the corner of each sheet and stays off its edges.
        const grid = (page: SVGSVGElement) => page.querySelector(".handwriting-paper > path")?.getAttribute("d");
        expect(grid(pages[0])).toMatch(/^M197 32H597M197 64H597/);
        expect(grid(pages[1])).toMatch(/^M0 356H794M0 388H794/);
    });

    it("prints no page for ink above the first one, and a sheet whose PDF page cannot be encoded without it", async () => {
        expect(await render(serializeInkDocument({
            paper: "blank", layout: "pages", strokes: [ stroke("above", [ 100, -80, 200, -40 ], 4) ]
        }))).toEqual({ pageSizes: [ { width: 792, height: 1120 } ] });
        expect(container.querySelectorAll("path")).toHaveLength(0);

        const picture = document.createElement("canvas");
        const pdf = { pageCount: 1, sizes: [], render: async () => ({ picture, width: 400, height: 300 }), destroy: vi.fn() };
        h.openPdf.mockResolvedValue(pdf);
        const withPdf = serializeInkDocument({
            paper: "blank", layout: "pages", strokes: [ stroke("ink", [ 250, 50, 300, 100 ], 4) ],
            sheets: [ { width: 400, height: 300, source: { url: "api/attachments/abc/open", page: 0 } } ]
        });
        for (const [ blob, pictures ] of [ [ null, 0 ], [ new Blob([ "png" ]), 1 ] ] as const) {
            picture.toBlob = (callback) => callback(blob);
            expect(await render(withPdf)).toEqual({ pageSizes: [ { width: 400, height: 300 } ] });
            expect(container.querySelectorAll("image")).toHaveLength(pictures);
            expect(container.querySelectorAll("path")).toHaveLength(1);
        }
    });

    it("prints the formulas of a text box as KaTeX shows them", async () => {
        const print = await render(serializeInkDocument({
            paper: "blank", layout: "infinite", strokes: [],
            texts: [ {
                id: "a", order: 1, x: 0, y: 0, width: 100,
                html: "<p>Area: <span class=\"math-tex\">\\(\\pi r^2\\)</span></p>"
            } ]
        }));
        expect(print.pageSizes).toHaveLength(1);
        expect(container.querySelector("foreignObject .katex")).not.toBeNull();
        expect(container.querySelector("foreignObject")?.textContent).not.toContain("\\(");
    });

    it("prints one page of a note laid out in pages without content, and skips a PDF it cannot read", async () => {
        h.openPdf.mockResolvedValue(undefined);
        expect(await render(serializeInkDocument({ paper: "ruled", layout: "pages", strokes: [] })))
            .toEqual({ pageSizes: [ { width: 792, height: 1120 } ] });

        const withPdf = serializeInkDocument({
            paper: "blank", layout: "pages", strokes: [],
            sheets: [ 1, 2 ].map((page) => ({ width: 400, height: 300, source: { url: "api/attachments/abc/open", page } }))
        });
        expect(await render(withPdf)).toEqual({ pageSizes: [ { width: 400, height: 300 }, { width: 400, height: 300 } ] });
        expect(container.querySelectorAll("image")).toHaveLength(0);
        expect(h.openPdf).toHaveBeenCalledTimes(1);
    });
});

function stroke(id: string, points: number[], size: number, look: Partial<Pick<Stroke, "tool" | "color">> = {}) {
    const triples = points.flatMap((value, index) => (index % 2 ? [ value, 0.5 ] : [ value ]));
    return createStroke({ id, order: 0, tool: "pen", color: "auto", size, simulatePressure: false, points: triples, ...look });
}
