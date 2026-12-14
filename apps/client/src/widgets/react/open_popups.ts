/** The functions that close the popups and menus open now; see {@link closeOpenPopups}. */
const openPopups = new Set<() => void>();

/** Registers `close` for {@link closeOpenPopups} until the returned function runs. */
export function registerOpenPopup(close: () => void) {
    openPopups.add(close);
    return () => {
        openPopups.delete(close);
    };
}

/**
 * Closes every open popup and the context menu, for something that takes over the screen, such as
 * a dialog opened by a keyboard shortcut.
 */
export function closeOpenPopups() {
    for (const close of [ ...openPopups ]) close();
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
