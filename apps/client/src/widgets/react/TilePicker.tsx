import "./TilePicker.css";

import clsx from "clsx";
import type { ComponentChildren } from "preact";
import type { CSSProperties } from "preact/compat";

import { handleRightToLeftPlacement } from "../../services/utils";

export interface Tile<T> {
    value: T;
    label: string;
    /** What the tile shows above its label, such as a drawing of the value. */
    preview: ComponentChildren;
}

interface TilePickerProps<T> {
    /** Names the whole picker for assistive technology. */
    label: string;
    tiles: Tile<T>[];
    /** The value of the selected tile, or `undefined` for none. */
    value: T | undefined;
    onChange(value: T): void;
    /** How many tiles a row holds. */
    columns?: number;
    className?: string;
}

/**
 * A grid of tiles, each a preview above a label, of which one is selected. Inside a `Menu`, wrap
 * it in `FormListCustomItem`: the menu's keys enter at the selected tile, the arrows move across
 * the grid and leave it at its first and last rows, and a pick closes the menu.
 *
 * The arrows, Home and End move the focus without picking; Enter, Space or a click picks.
 */
export default function TilePicker<T>({ label, tiles, value, onChange, columns = 3, className }: TilePickerProps<T>) {
    const selectedIndex = tiles.findIndex((tile) => tile.value === value);
    const tabStop = Math.max(selectedIndex, 0);
    const lastRow = Math.floor((tiles.length - 1) / columns);

    return (
        <div
            className={clsx("tile-picker", className)}
            style={{ "--tile-picker-columns": columns } as CSSProperties}
            role="listbox"
            aria-label={label}
            onKeyDown={(e) => onTilePickerKeyDown(e, columns)}
        >
            {tiles.map((tile, index) => {
                const row = Math.floor(index / columns);
                const menuKeys = [ row > 0 && "ArrowUp", row < lastRow && "ArrowDown" ].filter(Boolean).join(" ");
                return (
                    <div
                        key={String(tile.value)}
                        className="tile-picker-tile"
                        role="option"
                        aria-selected={index === selectedIndex}
                        tabIndex={index === tabStop ? 0 : -1}
                        data-menu-keys={menuKeys || undefined}
                        onClick={() => onChange(tile.value)}
                    >
                        <div className="tile-picker-preview">{tile.preview}</div>
                        <span>{tile.label}</span>
                    </div>
                );
            })}
        </div>
    );
}

/** Moves the focus between the tiles: across a row, to the same column of the next or previous one, or to either end. */
function onTilePickerKeyDown(e: KeyboardEvent, columns: number) {
    const tiles = [ ...(e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>("[role='option']") ];
    const index = tiles.indexOf(e.target as HTMLElement);
    if (index < 0) return;

    const last = tiles.length - 1;
    const forward = handleRightToLeftPlacement("right") === "right" ? "ArrowRight" : "ArrowLeft";
    const backward = forward === "ArrowRight" ? "ArrowLeft" : "ArrowRight";
    let target: number;
    switch (e.key) {
        case forward: target = Math.min(index + 1, last); break;
        case backward: target = Math.max(index - 1, 0); break;
        case "ArrowDown":
            if (Math.floor(index / columns) === Math.floor(last / columns)) return;
            target = Math.min(index + columns, last);
            break;
        case "ArrowUp":
            if (index < columns) return;
            target = index - columns;
            break;
        case "Home": target = 0; break;
        case "End": target = last; break;
        case "Enter":
        case " ":
            e.preventDefault();
            tiles[index]?.click();
            return;
        default: return;
    }
    e.preventDefault();
    tiles[target]?.focus();
}
