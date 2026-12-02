// @vitest-environment jsdom
// DOMPurify strips valid markup under happy-dom, and the text boxes are sanitized.
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { renderHandwritingPrint } from "./handwriting_print";
import { createImage, createStroke, type PaperStyle, serializeInkDocument } from "./ink_document";

describe("renderHandwritingPrint", () => {
    let container: HTMLElement;

    beforeEach(() => {
        // happy-dom has no FontFaceSet, so `document.fonts.ready` would throw without this stub.
        (document as any).fonts = { ready: Promise.resolve() };
        container = document.createElement("main");
        document.body.append(container);
    });

    afterEach(() => container.remove());

    it("draws a canvas without bounds as one picture of its content", async () => {
        const content = serializeInkDocument({
            paper: "grid",
            layout: "infinite",
            strokes: [
                createStroke({ id: "pen", order: 0, tool: "pen", color: "auto", size: 4, simulatePressure: false, points: [ 100, 50, 0.5, 300, 50, 0.5, 500, 80, 0.5 ] }),
                createStroke({ id: "marker", order: 1, tool: "highlighter", color: "#ff0", size: 20, simulatePressure: false, points: [ 100, 200, 0.5, 400, 200, 0.5, 600, 200, 0.5 ] })
            ],
            images: [ createImage({ id: "picture", order: 2, url: "api/attachments/abc/image/cat.png", x: -200, y: 0, width: 150, height: 100 }) ],
            texts: [
                { id: "note", order: 3, x: 50, y: 400, width: 200, fontSize: 24, html: "<p>Hello<script>alert(1)</script></p>" },
                { id: "empty", order: 4, x: 5000, y: 5000, width: 200, html: "<p></p>" }
            ]
        });
        const printing = renderHandwritingPrint(content, container);
        await loadImages();
        // The page is the size of the picture, a CSS pixel per world unit.
        expect(await printing).toEqual({ pageSize: { width: 852, height: 440 } });

        const svg = container.querySelector("svg.handwriting-print");
        expect(svg).not.toBeNull();
        // The bounds of the image, the strokes and the text box with text, with a margin of 16. The
        // empty text box is left out, and happy-dom gives the text box the height of its padding.
        expect(svg?.getAttribute("viewBox")).toBe("-216 -16 852 440");
        // The picture is as large as the page, so no viewport can shrink it.
        expect([ svg?.getAttribute("width"), svg?.getAttribute("height") ]).toEqual([ "852", "440" ]);

        // The image, the strokes and the text, from the bottom up.
        const image = svg?.querySelector("image");
        expect([ "href", "x", "y", "width", "height" ].map((name) => image?.getAttribute(name)))
            .toEqual([ "api/attachments/abc/image/cat.png", "-200", "0", "150", "100" ]);
        const paths = [ ...svg?.querySelectorAll("g:not(.handwriting-paper) > path") ?? [] ];
        expect(paths.map((path) => [ path.getAttribute("fill"), path.getAttribute("fill-opacity") ]))
            .toEqual([ [ "#000", null ], [ "#ff0", "0.35" ] ]);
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

    it("leaves out blank paper and an empty canvas, and does not draw a note laid out in pages", async () => {
        const stroke = createStroke({ id: "pen", order: 0, tool: "pen", color: "red", size: 4, simulatePressure: false, points: [ 0, 0, 0.5, 10, 10, 0.5 ] });
        const draw = async (paper: PaperStyle, layout: "infinite" | "pages", strokes = [ stroke ]) => {
            container.replaceChildren(document.createElement("p"));
            const drawn = await renderHandwritingPrint(serializeInkDocument({ paper, layout, strokes }), container);
            return { drawn, svg: container.querySelector("svg") };
        };

        // A page is rounded down to whole points, 4 CSS pixels each: 50 by 50 is 48 by 48.
        const blank = await draw("blank", "infinite");
        expect(blank.drawn).toEqual({ pageSize: { width: 48, height: 48 } });
        expect([ blank.svg?.getAttribute("width"), blank.svg?.getAttribute("height") ]).toEqual([ "48", "48" ]);
        expect(blank.svg?.querySelector(".handwriting-paper")).toBeNull();
        expect(blank.svg?.querySelector("path")?.getAttribute("fill")).toBe("red");

        const empty = await draw("grid", "infinite", []);
        expect(empty).toEqual({ drawn: {}, svg: null });
        expect(container.childElementCount).toBe(0);

        // A canvas longer than 200 inches prints on a page of that length, the picture shrunk to fit it.
        // The stroke and its margin span 38400 by 9600.
        const long = createStroke({ id: "long", order: 0, tool: "pen", color: "red", size: 4, simulatePressure: false, points: [ 0, 0, 0.5, 38360, 9560, 0.5 ] });
        const huge = await draw("blank", "infinite", [ long ]);
        expect(huge.drawn).toEqual({ pageSize: { width: 19200, height: 4800 } });

        const pages = await draw("grid", "pages");
        expect(pages).toEqual({ drawn: false, svg: null });
        expect(container.querySelector("p")).not.toBeNull();
    });
});

/** Fires `load` on the pictures once they are in the page, as happy-dom loads none. */
async function loadImages() {
    await new Promise((resolve) => setTimeout(resolve));
    for (const image of document.querySelectorAll("svg.handwriting-print image")) {
        image.dispatchEvent(new Event("load"));
    }
}
