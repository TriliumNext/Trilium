import { describe, expect, it } from "vitest";

import { PageLayout } from "./ink_document";
import { createPaperLines, drawPaper, type PaperScene } from "./ink_paper";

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

        // Dots where the lines of the grid cross, 32 apart.
        const dots = paperDots(0, 0, 900, 300, { ...PAGE_SCENE, paper: "dots" });
        expect([ ...new Set(dots.map(({ x }) => x)) ]).toEqual(columns);
        expect([ ...new Set(dots.map(({ y }) => y)) ]).toEqual(rows.map(({ y }) => y));
        for (const dot of dots) expect([ dot.fillStyle, dot.alpha ]).toEqual([ "rgb(0, 130, 255)", 0.3 ]);

        // Rules 32 apart, below a header of 80 pt, as in Xournal++.
        const rules = inPaperColor("ruled", "rgb(0, 130, 255)", 0.2).map(({ y }) => y);
        expect([ ...new Set(rules) ]).toEqual([ 107, 139, 171, 203, 235, 267, 299 ]);

        // A sheet of 400 by 250 is centered on the middle of an A4 sheet, so spans 250 to 650
        // across, and the paper's lines stay inside it and leave its footer.
        const small = new PageLayout([ { width: 400, height: 250 } ]);
        const sheets = paperLines("blank", small).filter(({ width }) => width === 400);
        expect(sheets.map(({ x, y, height }) => [ x, y, height ])).toEqual([ [ 250, 0, 250 ] ]);
        const smallRules = inPaperColor("ruled", "rgb(0, 130, 255)", 0.2, small);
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

        // Dots on the corners of the isometric grid's triangles, with sides of 32: columns √3/2 of
        // a side apart, a side apart down a column, and every other column half a side lower. No
        // dot lies along an edge.
        const side = 32;
        const column = side * Math.sqrt(3) / 2;
        const dots = paperDots(0, 0, 900, 300, { ...PAGE_SCENE, paper: "isometric_dots" });
        const columns = [ ...new Set(dots.map(({ x }) => x)) ].sort((a, b) => a - b);
        expect(columns).toEqual(roundedSteps(28, 53 + column, column));
        const down = (x: number) => dots
            .filter((dot) => dot.x === x).map(({ y }) => y).sort((a, b) => a - b);
        expect(down(columns[0])).toEqual(roundedSteps(9, side / 2, side));
        expect(down(columns[1])).toEqual(roundedSteps(9, side, side));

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

    it("grows the dots with the zoom, and fades the paper as its lines and dots crowd together", () => {
        const infinite = (paper: PaperScene["paper"], scale: number, dpr = 1) =>
            ({ ...PAGE_SCENE, paper, layout: "infinite" as const, tx: 0, scale: scale * dpr, dpr });
        const dotsAt = (scale: number, dpr = 1) => paperDots(0, 0, 400 * dpr, 400 * dpr, infinite("dots", scale, dpr));
        const radii = (scale: number, dpr = 1) => [ ...new Set(dotsAt(scale, dpr).map(({ radius }) => radius)) ];
        const alphas = (scale: number) => [ ...new Set(dotsAt(scale).map(({ alpha }) => alpha)) ];

        // A dot is 2 world units across, and stays between 1.5 and 4 pixels of the screen.
        expect(radii(1)).toEqual([ 1 ]);
        expect(radii(1.5)).toEqual([ 1.5 ]);
        expect(radii(4)).toEqual([ 2 ]);
        expect(radii(0.6)).toEqual([ 0.75 ]);
        expect(radii(1.5, 2)).toEqual([ 3 ]);
        // Each dot is centered on its point, and a rectangle draws the part of a dot cut by its edge.
        const fromTwo = paperDots(2, 0, 100, 100, infinite("dots", 2)).map(({ x }) => x);
        expect([ ...new Set(fromTwo) ].sort((a, b) => a - b)).toEqual([ 0, 64 ]);

        // Dots 32 apart are 8 pixels apart at a zoom of 0.25, and so half as strong; at 0.1 they
        // are gone.
        expect(alphas(1)).toEqual([ 0.3 ]);
        expect(alphas(0.5)).toEqual([ 0.3 ]);
        expect(alphas(0.25)).toEqual([ 0.15 ]);
        expect(dotsAt(0.1)).toEqual([]);

        // Lines 32 apart are 8 pixels apart at a zoom of 0.25, and so half as strong.
        const lineAlphas = (paper: PaperScene["paper"], scale: number) => {
            const { ctx, fillRects } = recordingContext();
            drawPaper(ctx, 0, 0, 400, 400, infinite(paper, scale));
            return [ ...new Set(fillRects.slice(1).map(({ alpha }) => alpha)) ];
        };
        expect(lineAlphas("ruled", 1)).toEqual([ 0.2 ]);
        expect(lineAlphas("ruled", 0.25)).toEqual([ 0.1 ]);
        expect(lineAlphas("grid", 0.25)).toEqual([ 0.1 ]);
        expect(lineAlphas("grid", 0.1)).toEqual([]);

        // A paper faded out leaves the context as it was, for the images drawn over it next.
        for (const paper of [ "ruled", "grid", "dots", "isometric_grid", "isometric_dots" ] as const) {
            const { ctx } = recordingContext();
            drawPaper(ctx, 0, 0, 400, 400, infinite(paper, 0.01));
            expect(ctx.globalAlpha, paper).toBe(1);
        }
    });

    it("draws the paper of a canvas without bounds as SVG lines and dots, as the surface draws it at 100%", () => {
        // The world area of the picture, around the origin.
        const area = { minX: -10, minY: -40, maxX: 70, maxY: 70 };
        const paperPath = (paper: PaperScene["paper"]) => createPaperLines(paper, area)?.querySelector("path");
        const segments = (paper: PaperScene["paper"]) => paperPath(paper)?.getAttribute("d")?.match(/M[^M]+/g);
        const at = (columns: number) => Math.round(columns * 16 * Math.sqrt(3) * 100) / 100;

        // Rules through every multiple of 32 across the whole picture, a world unit thick in pale blue.
        const ruled = paperPath("ruled");
        expect([ "fill", "stroke", "stroke-width", "opacity" ].map((name) => ruled?.getAttribute(name)))
            .toEqual([ "none", "rgb(0, 130, 255)", "1", "0.2" ]);
        expect(segments("ruled")).toEqual([ "M-10 -32H70", "M-10 0H70", "M-10 32H70", "M-10 64H70" ]);
        expect(segments("grid")).toEqual([
            "M-10 -32H70", "M-10 0H70", "M-10 32H70", "M-10 64H70", "M0 -40V70", "M32 -40V70", "M64 -40V70"
        ]);

        // Columns of the isometric grid a column apart, and diagonals at 30° each way through the
        // multiples of 32 on the vertical through the origin, which the edges of the picture cut.
        const isometric = segments("isometric_grid") ?? [];
        expect(isometric.slice(0, 3)).toEqual([ "M0 -40V70", `M${at(1)} -40V70`, `M${at(2)} -40V70` ]);
        expect(isometric).toContain("M-10 -5.77L70 40.41");
        expect(isometric).toContain("M-10 5.77L70 -40.41");

        // Dots 2 across where the lines of the grid cross, and on the corners of the triangles.
        const dot = (x: number, y: number) => `M${x - 1} ${y}a1 1 0 1 0 2 0a1 1 0 1 0 -2 0`;
        expect(paperPath("dots")?.getAttribute("opacity")).toBe("0.3");
        expect(segments("dots")?.length).toBe(12);
        expect(segments("dots")?.slice(0, 4)).toEqual([ dot(0, -32), dot(0, 0), dot(0, 32), dot(0, 64) ]);
        expect(segments("isometric_dots")).toEqual(expect.arrayContaining([
            dot(0, 0), dot(at(2), 32), dot(at(1), 16), dot(at(1), -16)
        ]));

        expect(createPaperLines("blank", area)).toBeUndefined();
    });

    it("leaves the dots off an area too large to hold them, and keeps the lines", () => {
        // 32000 units square is about 1M dots, the most drawn.
        const square = (side: number) => ({ minX: 0, minY: 0, maxX: side, maxY: side });
        expect(createPaperLines("dots", square(31000))?.querySelector("path")).not.toBeNull();
        expect(createPaperLines("isometric_dots", square(20000))?.querySelector("path")).not.toBeNull();

        for (const paper of [ "dots", "isometric_dots" ] as const) {
            expect(createPaperLines(paper, square(100000))).toBeUndefined();
        }
        // Lines are not capped.
        expect(createPaperLines("grid", square(100000))?.querySelector("path")).not.toBeNull();
    });

    it("draws the desk and page edges in the theme's colors, or faintly in the text color", () => {
        // The page spans 53 to 847 across from the top of a view 900 by 300, its edge 1 pixel out.
        const rects = (scene: Partial<PaperScene>) => {
            const { ctx, fillRects } = recordingContext();
            drawPaper(ctx, 0, 0, 900, 300, { ...PAGE_SCENE, ...scene });
            return fillRects;
        };
        const look = (rect: { fillStyle: string, alpha: number } | undefined) =>
            rect && [ rect.fillStyle, rect.alpha ];
        const desk = (all: ReturnType<typeof rects>) => all.filter(({ width }) => width === 900)[1];
        const edge = (all: ReturnType<typeof rects>) =>
            all.find(({ x, y }) => x === 52 && y === -1);

        const plain = rects({});
        expect(look(desk(plain))).toEqual([ "rgb(0, 0, 0)", 0.06 ]);
        expect(edge(plain))
            .toMatchObject({ width: 796, height: 1125, fillStyle: "rgb(0, 0, 0)", alpha: 0.18 });

        const themed = rects({ deskColor: "white", edgeColor: "black" });
        expect(look(desk(themed))).toEqual([ "white", 1 ]);
        expect(edge(themed))
            .toMatchObject({ width: 796, height: 1125, fillStyle: "black", alpha: 1 });

        // The theme's paper color draws every pattern opaque.
        const paperLooks = (paper: PaperScene["paper"]) => {
            const { ctx, fillRects, strokes, fills } = recordingContext();
            drawPaper(ctx, 0, 0, 900, 300, { ...PAGE_SCENE, paper, paperColor: "#888" });
            const pattern = [
                ...fillRects.filter(({ width, height }) => width === 1 || height === 1),
                ...strokes.map(({ strokeStyle, alpha }) => ({ fillStyle: strokeStyle, alpha })),
                ...fills
            ];
            expect(pattern.length).toBeGreaterThan(0);
            return new Set(pattern.map(({ fillStyle, alpha }) => `${fillStyle} ${alpha}`));
        };
        for (const paper of [ "ruled", "grid", "isometric_grid", "dots", "isometric_dots" ] as const) {
            expect(paperLooks(paper)).toEqual(new Set([ "#888 1" ]));
        }
    });

    it("draws the paper of a sheet from its corner, off its edges, as drawPaper() draws a page", () => {
        const sheet = { x: 100, y: 1000, width: 200, height: 300 };
        const area = { minX: 100, minY: 1000, maxX: 300, maxY: 1300 };
        const segments = (paper: PaperScene["paper"]) => createPaperLines(paper, area, sheet)
            ?.querySelector("path")?.getAttribute("d")?.match(/M[^M]+/g) ?? [];

        // Rules 32 apart below a header of 80 pt and above a footer of 60 pt, across the sheet.
        expect(segments("ruled")).toEqual([
            "M100 1106.67H300", "M100 1138.67H300", "M100 1170.67H300", "M100 1202.67H300"
        ]);

        // Squares of 32 from the corner of the sheet, without a line along its edges.
        const grid = segments("grid");
        expect(grid.filter((segment) => segment.includes("H"))).toEqual(
            [ 1, 2, 3, 4, 5, 6, 7, 8, 9 ].map((row) => `M100 ${1000 + row * 32}H300`));
        expect(grid.filter((segment) => segment.includes("V"))).toEqual(
            [ 1, 2, 3, 4, 5, 6 ].map((column) => `M${100 + column * 32} 1000V1300`));

        // Dots where those lines cross, none on an edge.
        const centers = (paper: PaperScene["paper"]) => segments(paper).map((segment) => {
            const [ x, y ] = segment.slice(1).split(/[ a]/).map(Number);
            return [ x + 1, y ];
        });
        const dots = centers("dots");
        expect(dots).toHaveLength(54);
        expect(dots[0]).toEqual([ 132, 1032 ]);
        for (const [ x, y ] of [ ...dots, ...centers("isometric_dots") ]) {
            expect(x > 100 && x < 300 && y > 1000 && y < 1300).toBe(true);
        }
        expect(centers("isometric_dots")).toContainEqual([ 127.71, 1016 ]);

        // The diagonals of the isometric grid pass through the corner of the sheet.
        expect(segments("isometric_grid")).toContain(`M100 1000L300 ${Math.round((1000 + 200 / Math.sqrt(3)) * 100) / 100}`);
    });
});

/** The dots `drawPaper()` draws over a rectangle, by their centers and radii in device pixels. */
function paperDots(x: number, y: number, width: number, height: number, scene: PaperScene) {
    const { ctx, fills } = recordingContext();
    drawPaper(ctx, x, y, width, height, scene);
    return fills.flatMap(({ arcs, alpha, fillStyle }) => arcs.map((arc) => ({ ...arc, alpha, fillStyle })));
}

const PAGE_SCENE: PaperScene = {
    paper: "blank", layout: "pages", pages: new PageLayout(), pageCount: 1,
    tx: 53, ty: 0, scale: 1, dpr: 1,
    textColor: "rgb(0, 0, 0)", backgroundColor: "rgb(255, 255, 255)", deskColor: undefined,
    edgeColor: undefined
};

/** The `count` positions from `first`, `step` apart, each rounded to a whole pixel. */
function roundedSteps(count: number, first: number, step: number) {
    return Array.from({ length: count }, (_, index) => Math.round(first + index * step));
}

/**
 * A 2D context that records its `fillRect()`, `stroke()` and `fill()` calls, keeps `globalAlpha`
 * across `save()` and `restore()`, and does nothing else.
 */
function recordingContext() {
    const fillRects: { x: number, y: number, width: number, height: number, alpha: number, fillStyle: string }[] = [];
    const strokes: {
        segments: [number, number][][], alpha: number, strokeStyle: string, lineWidth: number
    }[] = [];
    const fills: { arcs: { x: number, y: number, radius: number }[], alpha: number, fillStyle: string }[] = [];
    let segments: [number, number][][] = [];
    let arcs: { x: number, y: number, radius: number }[] = [];
    const target: Record<string | symbol, unknown> = {
        globalAlpha: 1, fillStyle: "", strokeStyle: "", lineWidth: 1
    };
    const saved: unknown[] = [];
    target.save = () => {
        saved.push(target.globalAlpha);
    };
    target.restore = () => {
        if (saved.length) target.globalAlpha = saved.pop();
    };
    target.beginPath = () => {
        segments = [];
        arcs = [];
    };
    target.arc = (x: number, y: number, radius: number) => {
        arcs.push({ x, y, radius });
    };
    target.fill = () => {
        fills.push({ arcs, alpha: target.globalAlpha as number, fillStyle: target.fillStyle as string });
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
    return { ctx, fillRects, strokes, fills };
}
