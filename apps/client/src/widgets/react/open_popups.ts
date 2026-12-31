import type { RefObject } from "preact";
import { useEffect, useRef } from "preact/hooks";

/** What {@link isInsideOrOwned} needs of an open popup. */
interface PopupLayer {
    /** Whether `target` is in the popup or in a popup opened inside it. */
    contains(target: Node): boolean;
    /** The element that the popup is placed beside, if it is placed beside an element. */
    getAnchor(): Element | undefined;
}

interface OpenPopup {
    close(): void;
    layer?: PopupLayer;
}

/** The popups and menus open now. */
const openPopups = new Set<OpenPopup>();

/**
 * Registers `close` for {@link closeOpenPopups}, and `layer` for {@link isInsideOrOwned}, until the
 * returned function runs.
 */
export function registerOpenPopup(close: () => void, layer?: PopupLayer) {
    const popup = { close, layer };
    openPopups.add(popup);
    return () => {
        openPopups.delete(popup);
    };
}

/**
 * Closes every open popup and the context menu, for something that takes over the screen, such as
 * a dialog opened by a keyboard shortcut.
 */
export function closeOpenPopups() {
    for (const { close } of [ ...openPopups ]) close();
}

/**
 * Whether `target` is in `root`, or in an open popup placed beside an element of `root`, or in a
 * popup opened from such a popup. A popup that another editor opened is outside. A `target` of
 * `null`, as a `focusout` without `relatedTarget` gives, is the element that the current pointer
 * press started on, and outside when no press is in progress.
 */
export function isInsideOrOwned(root: Element, target: EventTarget | null) {
    const node = target ?? pressTarget;
    return node instanceof Node && isOwnedBy(root, node, [ ...openPopups ]);
}

/** The elements that act when they are clicked, enabled or not. */
export const ACTING_ELEMENTS = "button, a[href], input, select, textarea, [tabindex], "
    + "[role='button'], [role='option'], [role='menuitem'], [role='checkbox'], [role='radio'], "
    + "[role='switch']";

/**
 * The elements of `root` that Tab stops on, in order, for a popup that moves the focus inside
 * itself with Tab.
 */
export function getTabStops(root: HTMLElement) {
    const candidates = root.querySelectorAll<HTMLElement>(
        "a[href], button, input, select, textarea, [tabindex]");
    return [ ...candidates ].filter((element) => element.tabIndex >= 0
        && !element.matches(":disabled") && !element.closest("[inert]"));
}

/**
 * Calls `listener` for a pointer press outside the element of `ref` and the popups it owns, and
 * for a press in a frame outside them, for a host whose own `focusout` can come too early or not
 * at all.
 */
export function usePressOutside(ref: RefObject<Element | null>, listener: () => void) {
    const latest = useRef(listener);
    latest.current = listener;
    useEffect(() => {
        const check = (target: EventTarget | null) => {
            const root = ref.current;
            if (root && !isInsideOrOwned(root, target)) latest.current();
        };
        // Captured, so a host that stops its own presses, as the note tree does, cannot hide them.
        const onPointerDown = (e: PointerEvent) => check(e.target);
        window.addEventListener("pointerdown", onPointerDown, true);
        const stopFramePress = onFramePress(check);
        return () => {
            window.removeEventListener("pointerdown", onPointerDown, true);
            stopFramePress();
        };
    }, [ ref ]);
}

/**
 * Calls `listener` with the frame that a press inside an iframe or an Electron `<webview>` moved
 * the focus to. The page hears no `pointerdown` for such a press, only the window's `blur`.
 * Returns the function that stops listening.
 *
 * The check waits for the next task: Firefox fires the `blur` before the frame becomes
 * `document.activeElement`.
 */
export function onFramePress(listener: (frame: Element) => void) {
    let pendingCheck: ReturnType<typeof setTimeout> | undefined;
    const onBlur = () => {
        clearTimeout(pendingCheck);
        pendingCheck = setTimeout(() => {
            const frame = document.activeElement;
            if (frame?.matches("iframe, webview")) listener(frame);
        });
    };
    window.addEventListener("blur", onBlur);
    return () => {
        clearTimeout(pendingCheck);
        window.removeEventListener("blur", onBlur);
    };
}

/** Whether `node` is in `root`, or in one of `popups` placed beside an element that `root` owns. */
function isOwnedBy(root: Element, node: Node, popups: OpenPopup[]): boolean {
    if (root.contains(node)) return true;
    for (const popup of popups) {
        const anchor = popup.layer?.getAnchor();
        if (!anchor || !popup.layer?.contains(node)) continue;
        // Each popup is checked once, so the search ends whatever the anchors are.
        if (isOwnedBy(root, anchor, popups.filter((other) => other !== popup))) return true;
    }
    return false;
}

/** The element that the pointer press in progress started on, for {@link isInsideOrOwned}. */
let pressTarget: EventTarget | null = null;

// A tap moves the focus at its `mousedown`, which comes after its `pointerup`.
for (const type of [ "pointerdown", "mousedown" ]) {
    window.addEventListener(type, (e) => {
        pressTarget = e.target;
    }, true);
}
// A press can end without a `pointerup` here: in the system's context menu or in another window.
// The window's `blur` is not captured: an element's `blur` comes before its `focusout`.
for (const type of [ "pointerup", "mouseup", "pointercancel", "contextmenu" ]) {
    window.addEventListener(type, () => {
        pressTarget = null;
    }, true);
}
window.addEventListener("blur", () => {
    pressTarget = null;
});
