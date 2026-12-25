import { describe, expect, it } from "vitest";

import {
    buildRowModel, CAP_CHECK_FROM, CAP_MARGIN, carryHeights, CHUNK, computeRowWindow,
    findSurvivingItem, getAnchorRow, getCorrectionStart, getDrawnRows, getFloatStep,
    getHeaderLine, getItemKey, getLastReachableItem, getLastScrolled, getPageItem, getPageScroll,
    getReachableRows, getRevealPosition, getScrollTolerance, getStuckGroup, getVisibleItems,
    hasUserScrolled, HeightIndex, isMovedToRangeEnd, isRowInView, MAX_HEIGHT, OVERSCAN,
    recordScroll, REVEAL_MARGIN, type RowGroup, type RowModel
} from "./row_window";

describe("HeightIndex", () => {
    it("matches a plain sum through random updates, and finds the row at any offset", () => {
        const random = seededRandom(7);
        const count = 1000;
        // Halves of a pixel add up exactly, so the edges of the rows compare exactly.
        const heights = Array.from({ length: count }, () => 1 + Math.floor(random() * 200) / 2);
        const index = new HeightIndex(count);
        index.fill((row) => heights[row]);
        for (let round = 0; round < 300; round++) {
            const row = Math.floor(random() * count);
            heights[row] = 1 + Math.floor(random() * 200) / 2;
            index.set(row, heights[row]);
        }

        let sum = 0;
        for (let row = 0; row < count; row++) {
            expect(index.offsetOf(row)).toBe(sum);
            expect(index.rowAt(sum)).toBe(row);
            expect(index.rowAt(sum + heights[row] - 0.25)).toBe(row);
            sum += heights[row];
        }
        expect(index.total).toBe(sum);
        expect(index.rowAt(-10)).toBe(0);
        expect(index.rowAt(sum + 10)).toBe(count - 1);
        expect(new HeightIndex(0).rowAt(0)).toBe(-1);
    });

    it("lets fill() read the old height of each row", () => {
        const index = new HeightIndex(3);
        index.fill(() => 10);
        index.fill((row) => (row === 1 ? index.heights[row] + 5 : 20));
        expect([ ...index.heights ]).toEqual([ 20, 15, 20 ]);
        expect(index.set(1, 15)).toBe(0);
        expect(index.set(1, 25)).toBe(10);
        expect(index.total).toBe(65);
    });
});

describe("buildRowModel", () => {
    it("numbers the items through the groups, each group after its header", () => {
        const model = buildRowModel(makeGroups([ 2, 0, 3 ]));
        expect(model.rowCount).toBe(8);
        expect(model.itemCount).toBe(5);
        expect([ ...model.rowItem ]).toEqual([ -1, 0, 1, -1, -1, 2, 3, 4 ]);
        expect([ ...model.rowGroup ]).toEqual([ 0, 0, 0, 1, 2, 2, 2, 2 ]);
        expect([ ...model.groupHeaderRow ]).toEqual([ 0, 3, 4 ]);
        expect([ ...model.groupFirstItem ]).toEqual([ 0, 2, 2 ]);
        expect([ ...model.itemRow ]).toEqual([ 1, 2, 5, 6, 7 ]);
        expect(model.itemIndex.get("i3")).toBe(3);
        expect(model.groupIndex.get("g2")).toBe(2);
        expect(getItemKey(model, makeGroups([ 2, 0, 3 ]), 4)).toBe("i4");
    });
});

describe("computeRowWindow", () => {
    it("matches a walk over every height, within the overscan and in whole chunks", () => {
        const random = seededRandom(3);
        const heights = Array.from({ length: 5000 }, () => 30 + Math.floor(random() * 60));
        const index = indexOf(heights);
        const base = 16;
        for (let step = 0; step < 200; step++) {
            const scrollTop = Math.floor(random() * index.total);
            const range = computeRowWindow(index, scrollTop, base, 720, heights.length);
            const first = walkTo(heights, Math.max(0, scrollTop - base - OVERSCAN));
            const last = walkTo(heights, Math.max(0, scrollTop - base + 720 + OVERSCAN));
            expect(range.from).toBe(Math.floor(first / CHUNK) * CHUNK);
            expect(range.until)
                .toBe(Math.min(heights.length, Math.ceil((last + 1) / CHUNK) * CHUNK));
        }
    });

    it("stops at the rows that the cap lets in, and draws nothing without rows", () => {
        const index = indexOf(Array(500).fill(40));
        expect(computeRowWindow(index, 1e9, 0, 720, 300).until).toBe(300);
        expect(computeRowWindow(new HeightIndex(0), 0, 0, 720, 0)).toEqual({ from: 0, until: 0 });
    });
});

describe("getDrawnRows", () => {
    it("adds up to the height of the reachable rows for every shape of window", () => {
        const cases: { sizes: number[]; range: [ number, number ]; reachable?: number }[] = [
            { sizes: [ 100 ], range: [ 25, 50 ] },
            { sizes: [ 10, 10, 10 ], range: [ 11, 22 ] },
            { sizes: [ 10, 10, 10 ], range: [ 0, 33 ] },
            { sizes: [ 5, 30, 2, 40 ], range: [ 25, 50 ] },
            { sizes: Array(60).fill(1), range: [ 50, 75 ] },
            { sizes: [ 100 ], range: [ 75, 90 ], reachable: 90 },
            { sizes: [ 4, 4 ], range: [ 0, 0 ] }
        ];
        for (const { sizes, range, reachable } of cases) {
            const model = buildRowModel(makeGroups(sizes));
            const index = indexOf(Array.from({ length: model.rowCount },
                (_, row) => (model.rowItem[row] < 0 ? 50 : 40 + (row % 3) * 5.5)));
            const reachableRows = reachable ?? model.rowCount;
            const drawn = getDrawnRows(model, index, { from: range[0], until: range[1] },
                reachableRows);

            let height = drawn.top + drawn.bottom;
            for (const part of drawn.groups) {
                height += index.heights[model.groupHeaderRow[part.group]] + part.before
                    + index.offsetOf(part.until) - index.offsetOf(part.from) + part.after;
                expect(part.from).toBeLessThanOrEqual(part.until);
            }
            expect(height).toBeCloseTo(index.offsetOf(reachableRows), 6);
        }
    });

    it("draws every group with a row in the window, each with its header", () => {
        const model = buildRowModel(makeGroups([ 10, 10, 10 ]));
        const index = indexOf(Array(model.rowCount).fill(40));
        // Rows 11 to 20: the header of the second group to its ninth item.
        const drawn = getDrawnRows(model, index, { from: 11, until: 21 }, model.rowCount);
        expect(drawn.groups.map((part) => [ part.group, part.from, part.until ]))
            .toEqual([ [ 1, 12, 21 ] ]);
        expect(drawn.groups[0].after).toBe(40);
        expect(drawn.top).toBe(11 * 40);
    });
});

describe("the anchor", () => {
    // One group: a header of 50 px, then items of 40 px, the second one tall when asked.
    function single(secondItem = 40) {
        const model = buildRowModel(makeGroups([ 40 ]));
        const heights = rowHeights(model, 50, (item) => (item === 1 ? secondItem : 40));
        return { model, index: indexOf(heights) };
    }

    it("is the first row seen whole below the stuck header, with 1 px of slack", () => {
        const { model, index } = single();
        // The row of item 1 is at 90 px: at the header's edge, 1 px under it, and 5 px under it.
        expect(getAnchorRow(model, index, 40, 720)).toBe(2);
        expect(getAnchorRow(model, index, 41, 720)).toBe(2);
        expect(getAnchorRow(model, index, 45, 720)).toBe(3);
    });

    it("is a row taller than the view that covers the header's edge, and the last row", () => {
        const tall = single(1200);
        expect(getAnchorRow(tall.model, tall.index, 200, 720)).toBe(2);
        const { model, index } = single();
        expect(getAnchorRow(model, index, index.total - 10, 720)).toBe(model.rowCount - 1);
    });

    it("is the header of the next group when it is the first row below the stuck one", () => {
        const model = buildRowModel(makeGroups([ 3, 3 ]));
        const index = indexOf(rowHeights(model, 50, () => 40));
        // The first group ends at 170 px, where the second header starts.
        expect(getAnchorRow(model, index, 120, 720)).toBe(4);
    });

    it("is not hidden by a header that the next group has pushed most of the way out", () => {
        // A header of 80 px over one item, ending at 120 px, then a header of 50 px. The second
        // header starts 4 px below the top: item 1 is whole below it.
        const model = buildRowModel(makeGroups([ 1, 5 ]));
        const index = indexOf([ 80, 40, 50, 40, 40, 40, 40, 40 ]);
        expect(getHeaderLine(model, index, 116)).toBe(120);
        expect(getAnchorRow(model, index, 116, 720)).toBe(2);
        expect(findFirstItem(model, getAnchorRow(model, index, 116, 720))).toBe(1);
    });
});

describe("the stuck header", () => {
    it("is the next group's once that group's header reaches the top", () => {
        const model = buildRowModel(makeGroups([ 3, 3 ]));
        const index = indexOf(rowHeights(model, 50, () => 40));
        // The first group ends at 170 px, where the second header starts.
        expect(getStuckGroup(model, index, 169.5)).toBe(0);
        expect(getStuckGroup(model, index, 170)).toBe(1);
        // Above the timeline, the first group's; past its end, the last group's.
        expect(getStuckGroup(model, index, -100)).toBe(0);
        expect(getStuckGroup(model, index, index.total + 100)).toBe(1);
    });
});

describe("the items in view", () => {
    const model = buildRowModel(makeGroups([ 20, 20, 20 ]));
    const index = indexOf(rowHeights(model, 50, () => 40));

    it("are those between the stuck header and the bottom edge, at the top, middle and end", () => {
        expect(getVisibleItems(model, index, 0, 400, model.rowCount))
            .toEqual({ firstItem: 0, lastItem: 8 });
        // 1000 px down, the header of the second group covers 1000 to 1050 px, and 10 px of
        // item 23 show below it.
        expect(getVisibleItems(model, index, 1000, 400, model.rowCount))
            .toEqual({ firstItem: 23, lastItem: 32 });
        expect(getVisibleItems(model, index, index.total - 400, 400, model.rowCount))
            .toEqual({ firstItem: 51, lastItem: 59 });
    });

    it("stop at the cap", () => {
        // 40 rows fit: item 37 is the last, at 1,580 to 1,620 px, and the notice follows it.
        expect(getVisibleItems(model, index, 1300, 400, 40))
            .toEqual({ firstItem: 31, lastItem: 37 });
    });

    it("are none while the timeline is above or below the view", () => {
        // 900 px of content above the timeline, at the top; and 900 px after it, at the end.
        expect(getVisibleItems(model, index, -900, 720, model.rowCount)).toBeNull();
        expect(getVisibleItems(model, index, index.total + 180, 720, model.rowCount)).toBeNull();
        expect(getVisibleItems(model, index, -650, 720, model.rowCount))
            .toEqual({ firstItem: 0, lastItem: 0 });
    });

    it("start below a header that the next group has pushed most of the way out", () => {
        // A header of 140 px over one item, ending at 180 px, then a header of 50 px. The second
        // header starts 4 px below the top: items 1 to 9 show in a view of 400 px.
        const groups = buildRowModel(makeGroups([ 1, 20 ]));
        const heights = indexOf([ 140, 40, ...rowHeights(groups, 50, () => 40).slice(2) ]);
        expect(getVisibleItems(groups, heights, 176, 400, groups.rowCount))
            .toEqual({ firstItem: 1, lastItem: 9 });
        expect(isRowInView(groups, heights, 3, 176, 400)).toBe(true);
    });
});

describe("revealing a span", () => {
    it("scrolls by the least distance clear of the header and the bottom edge", () => {
        // A row of 50 px at 18 px, under a header of 50 px; then one 10 px past the bottom edge.
        expect(getRevealPosition(1018, 1068, 1000, 720, 50)).toBe(1018 - 50 - REVEAL_MARGIN);
        expect(getRevealPosition(1710, 1760, 1000, 720, 50)).toBe(1760 - 720 + REVEAL_MARGIN);
        expect(getRevealPosition(1100, 1150, 1000, 720, 50)).toBeNull();
    });

    it("makes a span taller than the band fill it, and leaves one that fills it", () => {
        expect(getRevealPosition(1100, 2300, 1000, 720, 50)).toBe(1100 - 50 - REVEAL_MARGIN);
        expect(getRevealPosition(0, 1000, 600, 720, 50)).toBe(1000 - 720 + REVEAL_MARGIN);
        expect(getRevealPosition(500, 2000, 600, 720, 50)).toBeNull();
    });
});

describe("Page Down and Page Up", () => {
    // Groups of 3 and 200 items of 40 px under headers of 50 px, the second item `tall` px. With
    // `isDeep`, 300,000 items before them put the list at 12 million px.
    function list(tall = 40, isDeep = false) {
        const first = isDeep ? 300_000 : 0;
        const model = buildRowModel(makeGroups(isDeep ? [ first, 3, 200 ] : [ 3, 200 ]));
        const heights = rowHeights(model, 50, (item) => (item === first + 1 ? tall : 40));
        return { model, index: indexOf(heights), first };
    }

    it("pages from the part of the active row in view, at least to the next item", () => {
        const { model, index } = list();
        // Item 0 at 50 to 90 px, at a view top of 20 px: a page from 70 px lands on item 16.
        expect(getPageItem(model, index, 0, 20, 720, 1)).toBe(16);
        expect(getPageItem(model, index, 4, 0, 720, -1)).toBe(0);
        // A view shorter than the header still moves to the next item.
        expect(getPageItem(model, index, 0, 0, 30, 1)).toBe(1);
    });

    it("pages through a row taller than the view, then moves on, in both directions", () => {
        for (const isDeep of [ false, true ]) {
            const { model, index, first } = list(1200, isDeep);
            const start = Math.max(0, index.offsetOf(model.itemRow[first]) - 50 - REVEAL_MARGIN);
            const down = pressPages(model, index, first, start, [ 1, 1, 1, 1 ]);
            expect(down.slice(0, 3).map((press) => press.item))
                .toEqual([ first + 1, first + 1, first + 2 ]);
            expect(down[3].item).toBeGreaterThan(first + 2);
            expect(isIncreasing(down.map((press) => press.position))).toBe(true);

            const up = pressPages(model, index, down[3].item, down[3].position, [ -1, -1, -1 ]);
            expect(up.slice(0, 2).map((press) => press.item)).toEqual([ first + 1, first + 1 ]);
            expect(up[2].item).toBeLessThan(first + 1);
            expect(isIncreasing(up.map((press) => -press.position))).toBe(true);
        }
    });

    it("keeps paging in a row that grew between two presses", () => {
        // 700 px fits under a page: the first press reveals the row, the second pages in it.
        const { model, index } = list(700);
        const [ first ] = pressPages(model, index, 0, 0, [ 1 ]);
        index.set(model.itemRow[1], 1200);
        const [ second ] = pressPages(model, index, first.item, first.position, [ 1 ]);
        expect(first.item).toBe(1);
        expect(second.item).toBe(1);
        expect(second.position - first.position).toBe(536);
    });

    it("scrolls inside a tall row only while its far edge is out of the band", () => {
        const { model, index } = list(2000);
        const top = index.offsetOf(model.itemRow[1]);
        expect(getPageScroll(model, index, 1, top - 53, 720, 1)).toBe(670);
        expect(getPageScroll(model, index, 1, top + 2000 - 720 + 3, 720, 1)).toBe(0);
        expect(getPageScroll(model, index, 1, top + 200, 720, -1)).toBe(-(200 + 53));
        expect(getPageScroll(model, index, 0, 0, 720, 1)).toBe(0);
    });
});

describe("the scroll record", () => {
    const at = (reported: number, lastScrolled = reported, rangeEnd = 1e7) =>
        ({ reported, lastScrolled, rangeEnd });

    it("starts each correction from the asked position, not from the rounded one", () => {
        const record = recordScroll(100.4, 100, 1e7);
        expect(hasUserScrolled(record, at(100))).toBe(false);
        expect(getCorrectionStart(record, at(100)))
            .toEqual({ position: 100.4, isAfterClamp: false });
        const next = recordScroll(100.4 + 14.48, 115, 1e7);
        expect(getCorrectionStart(next, at(115)).position).toBeCloseTo(114.88, 6);
    });

    it("records a position outside the range as the one the browser took", () => {
        expect(recordScroll(1200, 1000, 1000)).toEqual({ asked: 1000, seen: 1000 });
        expect(recordScroll(-5, 0, 1000)).toEqual({ asked: 0, seen: 0 });
        expect(hasUserScrolled(null, at(0))).toBe(true);
    });

    it("takes a position further than the tolerance for a scroll of the user", () => {
        const record = recordScroll(500_000, 500_000, 1e7);
        expect(hasUserScrolled(record, at(500_000.99))).toBe(false);
        expect(hasUserScrolled(record, at(500_001))).toBe(true);
        expect(getCorrectionStart(record, at(501_000)))
            .toEqual({ position: 501_000, isAfterClamp: false });
        for (const [ position, step ] of [ [ 6_000_000, 0.5 ], [ 12_000_000, 1 ] ]) {
            const far = recordScroll(position, position, 2e7);
            expect(hasUserScrolled(far, at(position + 3 * step))).toBe(false);
            expect(hasUserScrolled(far, at(position + 5 * step))).toBe(true);
        }
    });

    it("starts from the position before the browser moved it to the end of a shorter range", () => {
        // The view at 5,000 px, the end of the range; a row above it shrinks by 362 px.
        const current = recordScroll(5000, 5000, 5000);
        expect(hasUserScrolled(current, at(4638, 5000, 4638))).toBe(false);
        expect(getCorrectionStart(current, at(4638, 5000, 4638)))
            .toEqual({ position: 5000, isAfterClamp: true });

        // After a scroll of the user to the end, with a record of an earlier position.
        const stale = recordScroll(3000, 3000, 5000);
        expect(hasUserScrolled(stale, at(4638, 5000, 4638))).toBe(true);
        expect(getCorrectionStart(stale, at(4638, 5000, 4638)))
            .toEqual({ position: 5000, isAfterClamp: true });

        // 50 px above the end: the browser moves the view, and the correction starts above it.
        const above = recordScroll(4950, 4950, 5000);
        expect(getCorrectionStart(above, at(4638, 4950, 4638)))
            .toEqual({ position: 4950, isAfterClamp: true });
    });

    it("keeps the position before the move when the scroll event of the move comes first", () => {
        expect(getLastScrolled(5000, 4638, 4638)).toBe(5000);
        expect(getLastScrolled(5000, 4000, 4638)).toBe(4000);
        expect(getLastScrolled(4000, 4638, 4638)).toBe(4638);
    });

    it("takes a range that the timeline shortened as its own, so later growth is no scroll", () => {
        const record = recordScroll(5000, 5000, 5000);
        const clamped = at(4638, 5000, 4638);
        expect(isMovedToRangeEnd(clamped)).toBe(true);
        expect(isMovedToRangeEnd(at(4000, 5000, 4638))).toBe(false);
        // Rows grow afterwards: the range is longer again, and the view did not move.
        expect(hasUserScrolled(record, at(4638, 5000, 5200))).toBe(true);
        const taken = recordScroll(4638, 4638, 4638);
        expect(hasUserScrolled(taken, at(4638, 4638, 5200))).toBe(false);
    });
});

describe("the tolerance", () => {
    it("is 5 float steps and at least 1 px, on each side of each power of two", () => {
        expect(getFloatStep(1_000_000)).toBe(0.0625);
        expect(getScrollTolerance(2_097_151)).toBe(1);
        expect(getScrollTolerance(2_097_152)).toBe(1.25);
        expect(getScrollTolerance(4_194_303)).toBe(1.25);
        expect(getScrollTolerance(4_194_304)).toBe(2.5);
        expect(getScrollTolerance(8_388_607)).toBe(2.5);
        expect(getScrollTolerance(8_388_608)).toBe(5);
        expect(getScrollTolerance(0)).toBe(1);
    });
});

describe("the cap", () => {
    it("lets in every row of a short timeline, and the rows before the cap of a tall one", () => {
        const model = buildRowModel(makeGroups([ 300_000 ]));
        const index = indexOf(rowHeights(model, 50, () => 100));
        expect(getReachableRows(indexOf(Array(100).fill(40)), 1000)).toBe(100);
        expect(getReachableRows(index, null)).toBe(model.rowCount);

        // 30 million px: the cap is 16 million px, or the limit less the margin under a zoom.
        expect(getReachableRows(index, 33_554_428)).toBe(index.rowAt(MAX_HEIGHT));
        expect(getReachableRows(index, 8_947_848)).toBe(index.rowAt(8_947_848 - CAP_MARGIN));
        expect(getLastReachableItem(model, index.rowAt(MAX_HEIGHT)))
            .toBe(model.rowItem[index.rowAt(MAX_HEIGHT) - 1]);
    });

    it("lets in other rows when the heights change", () => {
        const model = buildRowModel(makeGroups([ 100_000 ]));
        const index = indexOf(rowHeights(model, 50, () => 100));
        expect(index.total).toBeGreaterThan(CAP_CHECK_FROM);
        const before = getReachableRows(index, 8_000_000);
        index.fill((row) => (row === 0 ? 50 : 60));
        expect(getReachableRows(index, 8_000_000)).toBe(model.rowCount);
        index.fill((row) => (row === 0 ? 50 : 150));
        expect(getReachableRows(index, 8_000_000)).toBeLessThan(before);
    });

    it("finds the last item before a group header at the cap", () => {
        const model = buildRowModel(makeGroups([ 2, 2 ]));
        expect(getLastReachableItem(model, 4)).toBe(1);
        expect(getLastReachableItem(model, 0)).toBe(-1);
    });
});

describe("a change of the data", () => {
    it("gives each row the height measured for its key, and the estimate to the others", () => {
        const oldGroups = makeGroups([ 3 ]);
        const oldModel = buildRowModel(oldGroups);
        const oldIndex = indexOf([ 60, 41, 42, 43 ]);
        const measured = Uint8Array.from([ 1, 1, 0, 1 ]);

        // "x" arrives first, "i1" moves to a new group, "i2" was never measured.
        const groups: RowGroup[] = [
            { key: "g0", items: [ { key: "x" }, { key: "i0" } ] },
            { key: "h", items: [ { key: "i2" }, { key: "i1" } ] }
        ];
        const model = buildRowModel(groups);
        const old = { model: oldModel, groups: oldGroups, index: oldIndex, measured };
        const result = carryHeights(old, model, groups, 44, 50);
        expect([ ...result.index.heights ]).toEqual([ 60, 44, 41, 50, 43, 44 ]);
        expect([ ...result.measured ]).toEqual([ 1, 0, 1, 0, 1, 0 ]);
    });

    it("hands the place of a removed item to the next one left, or else to the one before", () => {
        const oldGroups = makeGroups([ 2, 2 ]);
        const oldModel = buildRowModel(oldGroups);
        const without = (...keys: string[]) => buildRowModel([
            { key: "g", items: [ "i0", "i1", "i2", "i3" ].filter((key) => !keys.includes(key))
                .map((key) => ({ key })) }
        ]);
        expect(findSurvivingItem(oldModel, oldGroups, "i1", without("i1"))).toBe("i2");
        expect(findSurvivingItem(oldModel, oldGroups, "i1", without("i1", "i2"))).toBe("i3");
        expect(findSurvivingItem(oldModel, oldGroups, "i3", without("i3"))).toBe("i2");
        expect(findSurvivingItem(oldModel, oldGroups, "i0", without("i0", "i1", "i2", "i3")))
            .toBeNull();
    });
});

/** Groups of the given sizes, keyed `g<n>`, with items keyed `i<n>` through the groups. */
function makeGroups(sizes: number[]): RowGroup[] {
    let item = 0;
    return sizes.map((size, group) => ({
        key: `g${group}`,
        items: Array.from({ length: size }, () => ({ key: `i${item++}` }))
    }));
}

function indexOf(heights: readonly number[]) {
    const index = new HeightIndex(heights.length);
    index.fill((row) => heights[row]);
    return index;
}

function rowHeights(model: RowModel, header: number, itemHeight: (item: number) => number) {
    return Array.from({ length: model.rowCount },
        (_, row) => (model.rowItem[row] < 0 ? header : itemHeight(model.rowItem[row])));
}

/** The row that covers `offset`, by a walk over every height. */
function walkTo(heights: readonly number[], offset: number) {
    let sum = 0;
    for (const [ row, height ] of heights.entries()) {
        sum += height;
        if (sum > offset) return row;
    }
    return heights.length - 1;
}

function findFirstItem(model: RowModel, row: number) {
    let at = row;
    while (model.rowItem[at] < 0) at++;
    return model.rowItem[at];
}

/**
 * Presses Page Down (1) or Page Up (-1) as the timeline does: scrolls inside a tall row, or moves
 * to the item of the page and reveals it. The scroller starts at `position`, with a view of 720 px.
 */
function pressPages(model: RowModel, index: HeightIndex, item: number, position: number,
    directions: (1 | -1)[]) {
    let active = item;
    let scrollTop = position;
    const presses: { item: number; position: number }[] = [];
    for (const direction of directions) {
        const distance = getPageScroll(model, index, active, scrollTop, 720, direction);
        if (distance !== 0) {
            scrollTop += distance;
        } else {
            active = Math.max(0, Math.min(model.itemCount - 1,
                getPageItem(model, index, active, scrollTop, 720, direction)));
            const row = model.itemRow[active];
            const top = index.offsetOf(row);
            const reveal = getRevealPosition(top, top + index.heights[row], scrollTop, 720,
                index.heights[model.groupHeaderRow[model.rowGroup[row]]]);
            scrollTop = Math.max(0, reveal ?? scrollTop);
        }
        presses.push({ item: active, position: scrollTop });
    }
    return presses;
}

function isIncreasing(values: number[]) {
    return values.every((value, at) => at === 0 || value >= values[at - 1]);
}

/** A small deterministic random number generator, so a failing case can be run again. */
function seededRandom(seed: number) {
    let state = seed;
    return () => {
        state = (state * 1103515245 + 12345) % 2147483648;
        return state / 2147483648;
    };
}
