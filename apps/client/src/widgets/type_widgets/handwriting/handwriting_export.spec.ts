// @vitest-environment jsdom
// DOMPurify strips valid markup under happy-dom, and the text boxes are sanitized.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderHandwritingExport } from "./handwriting_export";
import { createImage, createStroke, serializeInkDocument } from "./ink_document";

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
    async function render(content: string, options?: Parameters<typeof renderHandwritingExport>[1]) {
        const exporting = renderHandwritingExport(content, options);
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
    });

    it("leaves the paper clear and gives the ink a color for each color scheme with a themed ink", async () => {
        const picture = await render(serializeInkDocument({
            paper: "blank", layout: "infinite", strokes: [ stroke("first", [ 50, 50, 100, 100 ]) ]
        }), { themedInk: { light: "#111111", dark: "#eeeeee" } });

        expect(picture?.querySelector("rect")).toBeNull();
        const path = picture?.querySelector("path");
        const style = picture?.querySelector("style")?.textContent ?? "";
        expect(path?.getAttribute("fill")).toBe("#111111");
        expect(style.split("prefers-color-scheme: dark")[1]).toContain(`.${path?.getAttribute("class")} { fill: #eeeeee; }`);
    });
});

function stroke(id: string, points: number[]) {
    const triples = points.flatMap((value, index) => (index % 2 ? [ value, 0.5 ] : [ value ]));
    return createStroke({
        id, order: 0, tool: "pen", color: "auto", size: 4, simulatePressure: false, points: triples
    });
}
