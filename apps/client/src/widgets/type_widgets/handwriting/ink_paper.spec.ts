import { describe, expect, it } from "vitest";

import { PageLayout } from "./ink_document";
import { drawPaper, type PaperScene } from "./ink_paper";

describe("ink paper", () => {
    it("lays the paper out on a page", () => {
        // The page spans 53 to 847 across and starts at the top of a view 900 by 300.
        const paperLines = (paper: PaperScene["paper"], pages = new PageLayout()) => {
            const { ctx, fillRects } = recordingContext();
            drawPaper(ctx, 0, 0, 900, 300, { ...PAGE_SCENE, paper, pages });
            return fillRects;
        };
        const inPaperColor = (paper: PaperScene["paper"], fillStyle: string, alpha: number, pages?: PageLayout) =>
            paperLines(paper, pages).filter((rect) => rect.fillStyle === fillStyle && rect.alpha === alpha);

        // Squares of 32 from the top left corner, in a pale blue: #cce6ff over white, as in RNote.
        // No line lies along an edge.
        const grid = inPaperColor("grid", "rgb(0, 130, 255)", 0.2);
        const columns = [ ...new Set(grid.filter(({ width }) => width === 1).map(({ x }) => x)) ];
        expect(columns).toEqual(Array.from({ length: 24 }, (_, index) => 53 + (index + 1) * 32));
        const rows = grid.filter(({ height }) => height === 1);
        expect(rows.map(({ y }) => y)).toEqual([ 32, 64, 96, 128, 160, 192, 224, 256, 288 ]);
        // The lines run from edge to edge.
        for (const { x, width } of rows) expect([ x, width ]).toEqual([ 53, 794 ]);

        // Dots on 5 mm squares, 42 across the width of A4, as in Xournal++.
        const dots = inPaperColor("dots", "rgb(0, 0, 0)", 0.16);
        const step = 794 / 42;
        expect([ ...new Set(dots.map(({ x }) => x)) ])
            .toEqual(Array.from({ length: 41 }, (_, index) => Math.round(53 + (index + 1) * step)));

        // Rules 32 apart, below a header of 80 pt, as in Xournal++.
        const rules = inPaperColor("ruled", "rgb(0, 0, 0)", 0.16).map(({ y }) => y);
        expect([ ...new Set(rules) ]).toEqual([ 107, 139, 171, 203, 235, 267, 299 ]);

        // A sheet of 400 by 250 is centered on the middle of an A4 sheet, so spans 250 to 650
        // across, and the paper's lines stay inside it and leave its footer.
        const small = new PageLayout([ { width: 400, height: 250 } ]);
        const sheets = paperLines("blank", small).filter(({ width }) => width === 400);
        expect(sheets.map(({ x, y, height }) => [ x, y, height ])).toEqual([ [ 250, 0, 250 ] ]);
        const smallRules = inPaperColor("ruled", "rgb(0, 0, 0)", 0.16, small);
        expect([ ...new Set(smallRules.map(({ y }) => y)) ]).toEqual([ 107, 139 ]);
        for (const { x, width } of smallRules) expect([ x, width ]).toEqual([ 250, 400 ]);
        const smallGrid = inPaperColor("grid", "rgb(0, 130, 255)", 0.2, small).filter(({ width }) => width === 1);
        expect(Math.max(...smallGrid.map(({ x }) => x))).toBe(250 + 12 * 32);
    });

    it("draws isometric paper on triangles with vertical sides", () => {
        const draw = (paper: PaperScene["paper"]) => {
            const recording = recordingContext();
            drawPaper(recording.ctx, 0, 0, 900, 300, { ...PAGE_SCENE, paper });
            return recording;
        };

        // Dots on triangles of 5 mm, as in Xournal++: columns √3/2 of a side apart, a side apart
        // down a column, and every other column half a side lower. No dot lies along an edge.
        const side = 794 / 42;
        const column = side * Math.sqrt(3) / 2;
        const dots = draw("isometric_dots").fillRects
            .filter(({ fillStyle, alpha }) => fillStyle === "rgb(0, 0, 0)" && alpha === 0.16);
        const columns = [ ...new Set(dots.map(({ x }) => x)) ].sort((a, b) => a - b);
        expect(columns).toEqual(roundedSteps(48, 53 + column, column));
        const down = (x: number) => dots
            .filter((dot) => dot.x === x).map(({ y }) => y).sort((a, b) => a - b);
        expect(down(columns[0])).toEqual(roundedSteps(16, side / 2, side));
        expect(down(columns[1])).toEqual(roundedSteps(15, side, side));

        // Triangles with sides of 32 in the grid's blue, as in RNote: vertical lines √3/2 of a side
        // apart, and lines at 30° each way through the corners of the triangles.
        const { fillRects, strokes } = draw("isometric_grid");
        const verticals = fillRects.filter(({ fillStyle, alpha, width }) =>
            fillStyle === "rgb(0, 130, 255)" && alpha === 0.2 && width === 1);
        const gridColumn = 16 * Math.sqrt(3);
        expect(verticals.map(({ x }) => x)).toEqual(roundedSteps(28, 53 + gridColumn, gridColumn));
        for (const { y, height } of verticals) expect([ y, height ]).toEqual([ 0, 300 ]);
        expect(strokes).toHaveLength(1);
        const [ { strokeStyle, alpha, lineWidth, segments } ] = strokes;
        expect([ strokeStyle, alpha, lineWidth ]).toEqual([ "rgb(0, 130, 255)", 0.2, 1 ]);
        const slopes = new Set<number>();
        for (const [ [ x1, y1 ], [ x2, y2 ] ] of segments) {
            const slope = (y2 - y1) / (x2 - x1);
            slopes.add(Math.round(slope * 1e6) / 1e6);
            // Each line crosses the left edge of the page at a multiple of a side, in world units.
            const crossing = (y1 - 0.5) - slope * (x1 - 53 - 0.5);
            expect(Math.abs(crossing / 32 - Math.round(crossing / 32))).toBeLessThan(1e-9);
        }
        expect([ ...slopes ].sort()).toEqual([ -0.57735, 0.57735 ]);
        // Enough lines to cross the whole page in the view each way.
        expect(segments.length).toBeGreaterThan(2 * (300 + 794 / Math.sqrt(3)) / 32 - 2);
    });
});

const PAGE_SCENE: PaperScene = {
    paper: "blank", layout: "pages", pages: new PageLayout(), pageCount: 1,
    tx: 53, ty: 0, scale: 1, dpr: 1,
    textColor: "rgb(0, 0, 0)", backgroundColor: "rgb(255, 255, 255)", deskColor: undefined
};

/** The `count` positions from `first`, `step` apart, each rounded to a whole pixel. */
function roundedSteps(count: number, first: number, step: number) {
    return Array.from({ length: count }, (_, index) => Math.round(first + index * step));
}

/** A 2D context that records its `fillRect()` and `stroke()` calls and does nothing else. */
function recordingContext() {
    const fillRects: { x: number, y: number, width: number, height: number, alpha: number, fillStyle: string }[] = [];
    const strokes: {
        segments: [number, number][][], alpha: number, strokeStyle: string, lineWidth: number
    }[] = [];
    let segments: [number, number][][] = [];
    const target: Record<string | symbol, unknown> = {
        globalAlpha: 1, fillStyle: "", strokeStyle: "", lineWidth: 1
    };
    target.beginPath = () => {
        segments = [];
    };
    target.moveTo = (x: number, y: number) => {
        segments.push([ [ x, y ] ]);
    };
    target.lineTo = (x: number, y: number) => {
        segments.at(-1)?.push([ x, y ]);
    };
    target.stroke = () => {
        strokes.push({
            segments, alpha: target.globalAlpha as number,
            strokeStyle: target.strokeStyle as string, lineWidth: target.lineWidth as number
        });
    };
    target.fillRect = (x: number, y: number, width: number, height: number) => {
        fillRects.push({
            x, y, width, height, alpha: target.globalAlpha as number, fillStyle: target.fillStyle as string
        });
    };
    const ctx = new Proxy(target, {
        get: (object, key) => (key in object ? object[key] : (object[key] = () => {}))
    }) as unknown as CanvasRenderingContext2D;
    return { ctx, fillRects, strokes };
}
