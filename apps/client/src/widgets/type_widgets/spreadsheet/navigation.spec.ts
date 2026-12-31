import { Direction } from "@univerjs/core";
import type { FUniver } from "@univerjs/presets";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it } from "vitest";

import useClampEdgeNavigation, {
    isOutOfBoundsMove, type SelectionBounds, toNavigationDirection
} from "./navigation";

describe("useClampEdgeNavigation", () => {
    const MOVE = "sheet.command.move-selection";
    const host = document.createElement("div");

    afterEach(() => act(() => render(null, host)));

    it("cancels the arrow keys at the edges of the active sheet only", () => {
        // The selection covers the rows 0 to 1 and the columns 3 to 4 of a sheet of 2 by 10.
        const { execute } = mount({ row: 0, lastRow: 1, column: 3, lastColumn: 4 });
        const move = (direction: Direction) => execute(MOVE, { direction });

        expect([ Direction.UP, Direction.DOWN, Direction.LEFT, Direction.RIGHT ].map(move))
            .toEqual([ true, true, false, false ]);
        // Other commands, a move without a direction and the range selector of a formula go on.
        expect(execute("sheet.command.move-selection-enter-tab", { direction: Direction.UP }))
            .toBe(false);
        expect(execute(MOVE, undefined)).toBe(false);
        expect(execute(MOVE, { direction: Direction.UP, extra: "formula-editor" })).toBe(false);
    });

    it("lets a move without a selection go on, and stops listening with the sheet", () => {
        const { execute, listeners } = mount(null);
        expect(execute(MOVE, { direction: Direction.UP })).toBe(false);
        expect(listeners.size).toBe(1);

        act(() => render(null, host));
        expect(listeners.size).toBe(0);
    });

    interface CommandEvent { id: string; params: unknown; cancel?: boolean }

    function mount(
        range: { row: number; lastRow: number; column: number; lastColumn: number } | null
    ) {
        const listeners = new Set<(event: CommandEvent) => void>();
        const worksheet = {
            getActiveRange: () => range && {
                getRow: () => range.row,
                getLastRow: () => range.lastRow,
                getColumn: () => range.column,
                getLastColumn: () => range.lastColumn
            },
            getMaxRows: () => 2,
            getMaxColumns: () => 10
        };
        const univerAPI = {
            Event: { BeforeCommandExecute: "BeforeCommandExecute" },
            addEvent: (name: string, listener: (event: CommandEvent) => void) => {
                expect(name).toBe("BeforeCommandExecute");
                listeners.add(listener);
                return { dispose: () => listeners.delete(listener) };
            },
            getActiveWorkbook: () => ({ getActiveSheet: () => worksheet })
        };
        const apiRef = { current: univerAPI as unknown as FUniver };
        function Probe() {
            useClampEdgeNavigation(apiRef);
            return null;
        }
        act(() => render(h(Probe, {}), host));
        return {
            listeners,
            /** Announces a command as Univer does, and returns whether the hook canceled it. */
            execute(id: string, params: unknown) {
                const event: CommandEvent = { id, params };
                for (const listener of listeners) listener(event);
                return !!event.cancel;
            }
        };
    }
});

describe("isOutOfBoundsMove", () => {
    // A 10x10 sheet (rows/columns 0..9) with the selection on a single, interior cell.
    function boundsAt(row: number, column: number, overrides: Partial<SelectionBounds> = {}): SelectionBounds {
        return {
            startRow: row,
            endRow: row,
            startColumn: column,
            endColumn: column,
            maxRows: 10,
            maxColumns: 10,
            ...overrides
        };
    }

    it("clamps at each of the four edges (the reported wrap-around)", () => {
        expect(isOutOfBoundsMove("up", boundsAt(0, 3))).toBe(true);
        expect(isOutOfBoundsMove("down", boundsAt(9, 3))).toBe(true);
        expect(isOutOfBoundsMove("left", boundsAt(3, 0))).toBe(true);
        expect(isOutOfBoundsMove("right", boundsAt(3, 9))).toBe(true);
    });

    it("allows moves that stay within the sheet", () => {
        const interior = boundsAt(5, 5);
        expect(isOutOfBoundsMove("up", interior)).toBe(false);
        expect(isOutOfBoundsMove("down", interior)).toBe(false);
        expect(isOutOfBoundsMove("left", interior)).toBe(false);
        expect(isOutOfBoundsMove("right", interior)).toBe(false);
    });

    it("allows a move toward the opposite edge from the boundary", () => {
        // Sitting on the first row only blocks Up — Down/Left/Right must still move.
        expect(isOutOfBoundsMove("down", boundsAt(0, 3))).toBe(false);
        // Sitting in the last column only blocks Right.
        expect(isOutOfBoundsMove("left", boundsAt(3, 9))).toBe(false);
    });

    it("uses the leading edge of a multi-cell selection", () => {
        // A range spanning rows 0..2: Up is blocked (top row is 0) but Down is free
        // (bottom row 2 is not the last row).
        const topRange = boundsAt(0, 0, { endRow: 2, endColumn: 2 });
        expect(isOutOfBoundsMove("up", topRange)).toBe(true);
        expect(isOutOfBoundsMove("down", topRange)).toBe(false);

        // A range whose bottom row touches the last row blocks Down.
        const bottomRange = boundsAt(7, 0, { endRow: 9, endColumn: 2 });
        expect(isOutOfBoundsMove("down", bottomRange)).toBe(true);
        expect(isOutOfBoundsMove("up", bottomRange)).toBe(false);
    });
});

describe("toNavigationDirection", () => {
    it("maps each Univer arrow direction to its lowercase string", () => {
        expect(toNavigationDirection(Direction.UP)).toBe("up");
        expect(toNavigationDirection(Direction.DOWN)).toBe("down");
        expect(toNavigationDirection(Direction.LEFT)).toBe("left");
        expect(toNavigationDirection(Direction.RIGHT)).toBe("right");
    });

    it("returns undefined for any non-arrow direction", () => {
        // Univer's Direction enum carries non-arrow members (and future values); anything
        // outside the four arrows isn't a cell move, so it must not clamp.
        expect(toNavigationDirection(99 as Direction)).toBeUndefined();
    });
});
