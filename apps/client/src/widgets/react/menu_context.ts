import { createContext } from "preact";
import { useContext } from "preact/hooks";

import { handleRightToLeftPlacement } from "../../services/utils";

/*
 * What a `Menu` shares with its rows, apart from the menu itself so the rows `FormList` draws can
 * join one without `FormList` and `Menu` importing each other.
 */

/** A submenu standing open, and the row it opened from. */
export interface OpenSubmenu {
    /** The id of the row it opened from. */
    id: string;
    anchor: HTMLElement;
    /**
     * Shows the layer without the stylesheet's opening delay and fade: it replaces a submenu that
     * was in view, or a key or a press chose it, so it is not a pointer passing over its row.
     */
    immediate: boolean;
}

/** A row as it registers with its menu, for the keys to find and act on. */
export interface RowEntry {
    level: number;
    element: HTMLElement;
    /** A custom row takes focus in itself instead of running anything. */
    custom: boolean;
    disabled: boolean;
    hasSubmenu: boolean;
    /** Whether typing while its submenu is open filters it. */
    filterable?: boolean;
    /**
     * Stands beside its neighbours in a row of actions, where the arrow towards the end moves on
     * as Down does and the one towards the start moves back as Up does.
     */
    inline?: boolean;
    /** Runs the row, as a press or Enter does, once its submenu, if it has one, is open. */
    select(e: MouseEvent | KeyboardEvent): void;
}

/** The row the keyboard acts on, and the level it stands at. */
export interface ActiveRow {
    level: number;
    id: string;
}

/** What was typed into a filterable submenu, and the row it opened from. */
export interface MenuFilter {
    /** The id of the row the filtered submenu opened from. */
    rowId: string;
    /** The level that row stands at; the submenu is one deeper. */
    level: number;
    text: string;
}

/** What every row of a menu shares, at every level. */
export interface MenuContextValue {
    /** The submenu standing open at each level, the top level's first. */
    open: OpenSubmenu[];
    /**
     * Opens the submenu of the row `id` at `level`, closing whatever stood open at that level and
     * deeper, or without a row only closes them.
     */
    openSubmenu(level: number, id?: string, anchor?: HTMLElement, chosen?: boolean): void;
    /**
     * As {@link openSubmenu}, for the pointer moving onto a row at `level`, except that without a
     * row it also moves the active row out of the submenus it closes. A submenu in view at `level`
     * stays open while the pointer heads for its layer (see {@link isAimingAt}), so the pointer can
     * cross rows on its way into it, and until 300ms after the pointer stops; the pointer back on
     * its row or over its layer keeps it. A pointer moving any other way changes it at once.
     */
    hoverSubmenu(level: number, id?: string, anchor?: HTMLElement): void;
    /** Records that the layer of `submenu` is past the stylesheet's opening delay, and in view. */
    submenuShown(submenu: OpenSubmenu): void;
    active?: ActiveRow;
    setActive(level: number, id: string): void;
    /** The rows by id, as they registered. */
    rows: Map<string, RowEntry>;
    /** Registers a row as it mounts, and with `undefined` takes it back as it unmounts. */
    registerRow(id: string, row: RowEntry | undefined): void;
    /** Whether the keys moved the menu since the pointer last did. */
    keyboardDriven: boolean;
    /** Whether the top level's rows are drawn in reverse, the first row lowest. */
    isReversed: boolean;
    /**
     * Whether the submenus of each level's rows open towards the start, indexed by level. Only the
     * placement follows it; a row's arrow points to the end, as in the operating system's menus.
     */
    dropStart: boolean[];
    /** Records the side the submenus of `level`'s rows open on. */
    setDropStart(level: number, dropStart: boolean): void;
    close(): void;
    /** What is typed into a filterable submenu, while anything is. */
    filter?: MenuFilter;
    /** Sets what is typed into a filterable submenu, or with `undefined` empties it. */
    setFilter(filter: MenuFilter | undefined): void;
    /**
     * Where a row renders its submenu's layer: the top level's element, so the rules scoped to the
     * menu apply, but outside its scroller and any other layer, as a fixed layer escapes a
     * scrolling menu only while no ancestor carries a filter.
     */
    layerHost: HTMLElement | null;
}

export const MenuContext = createContext<MenuContextValue | null>(null);
/**
 * The filterable submenu the rows rendered here stand in, with what is typed into it, which is
 * empty until something is. `undefined` in a submenu that does not filter.
 */
export const MenuFilterContext = createContext<MenuFilter | undefined>(undefined);
/** How deep the rows rendered here stand: 0 at the top level, 1 in its submenus, and so on. */
export const MenuLevelContext = createContext(0);

/** The menu a row stands in, for a row that works only inside one. */
export function useMenu() {
    const menu = useContext(MenuContext);
    if (!menu) throw new Error("A menu row must be rendered inside a Menu.");
    return menu;
}

/**
 * Whether the submenus of a level's rows open towards the start, given `frame`, the level's menu
 * or layer. They open towards the side `preferStart` names, which is where the level itself opened,
 * unless that side has less room than `frame` is wide and the other side has more.
 */
export function shouldDropStart(frame: Pick<DOMRect, "left" | "right" | "width">, viewportWidth: number, rtl: boolean, preferStart: boolean) {
    const roomAtEnd = rtl ? frame.left : viewportWidth - frame.right;
    const roomAtStart = rtl ? viewportWidth - frame.right : frame.left;
    const [ preferred, other ] = preferStart ? [ roomAtStart, roomAtEnd ] : [ roomAtEnd, roomAtStart ];
    return preferred < frame.width && other > preferred ? !preferStart : preferStart;
}

/** Whether the page is right to left, which makes a menu's end side its left. */
export function isRightToLeft() {
    return handleRightToLeftPlacement("right") !== "right";
}

/**
 * Whether the pointer really moved. A menu appearing under a pointer at rest has the browser enter
 * the row there, and Chromium follow with a `pointermove` that goes nowhere; neither is the user
 * turning to the pointer.
 */
export function pointerMoved(e: PointerEvent) {
    return e.movementX !== 0 || e.movementY !== 0;
}

/** A pointer position, in client coordinates. */
export interface Point {
    x: number;
    y: number;
}

/** How far above and below a submenu's layer the pointer still counts as heading for it, in px. */
const AIM_TOLERANCE = 20;

/**
 * Whether the pointer, at the newest position of `trail`, is heading for `layer`: it lies inside
 * the triangle between the oldest position and the corners of the layer's near edge, widened by
 * `AIM_TOLERANCE`. A pointer at rest, or over the layer's width, is heading nowhere.
 */
export function isAimingAt(trail: Point[], layer: Pick<Element, "getBoundingClientRect">) {
    const from = trail.at(0);
    const to = trail.at(-1);
    if (!from || !to || (from.x === to.x && from.y === to.y)) return false;
    const rect = layer.getBoundingClientRect();
    const edge = to.x <= rect.left ? rect.left : to.x >= rect.right ? rect.right : undefined;
    if (edge === undefined) return false;
    const top = { x: edge, y: rect.top - AIM_TOLERANCE };
    const bottom = { x: edge, y: rect.bottom + AIM_TOLERANCE };
    const sides = [ cross(from, top, to), cross(top, bottom, to), cross(bottom, from, to) ];
    return sides.every((side) => side >= 0) || sides.every((side) => side <= 0);
}

/** Which side of the line from `a` to `b` the point `p` lies on, as the sign of the result. */
function cross(a: Point, b: Point, p: Point) {
    return (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
}
