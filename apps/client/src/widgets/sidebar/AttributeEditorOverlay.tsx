import "./AttributeEditorOverlay.css";

import clsx from "clsx";
import type { ComponentChildren, RefObject } from "preact";
import { useLayoutEffect } from "preact/hooks";

import { isIMEComposing } from "../../services/shortcuts";
import { AUTOCOMPLETE_DROPDOWN_SELECTOR } from "../react/FormAutocomplete";
import { useGrowsUpwards } from "../react/grows_upwards";
import { isInsideOrOwned } from "../react/open_popups";

interface AttributeEditorOverlayProps {
    /** The host's own ref to the overlay element, through which it reaches the fields within. */
    overlayRef: RefObject<HTMLSpanElement | null>;
    /** Names the host's kind of overlay, for the styles of its own it adds to the shell's. */
    className?: string;
    children: ComponentChildren;
    /** Close keeping the edits; leaving the overlay is what asks for it. */
    onCommit(): void;
    /** Close dropping the edits; escape is what asks for it. */
    onRevert(): void;
    /** Receives the keys the shell leaves alone — everything but escape. Enter above all, which
     *  means something different per field (commit, next field, the note search's pick), so the
     *  host is the one to read it. */
    onKeyDown?(e: KeyboardEvent): void;
}

/**
 * The shell of an editor that opens over an attribute row rather than in it — the turn the table's
 * cell editor takes (see columns.css): a row is one line of a hand-wide pane, which a field with room
 * to type in outgrows at once. The shell is the standing-over alone — the surface, the anchoring, and
 * when the edit is over — while what is edited on it is the host's: a value in its row, an attribute
 * being created. The row underneath stops clipping and comes forward meanwhile (see AttributeList.css).
 *
 * Leaving the overlay is what ends the edit and keeps it, matching the attributes editor's
 * save-on-blur; escape closes it dropping them instead. Near the foot of the pane the overlay is
 * anchored by its foot, what it outgrows the row by rising over what has been read already.
 */
export default function AttributeEditorOverlay({ overlayRef, className, children, onCommit, onRevert, onKeyDown }: AttributeEditorOverlayProps) {
    const growsUpwards = useGrowsUpwards(overlayRef);

    // A layout effect, so that the listeners are removed before the field: removing the field that
    // has the focus fires a `focusout`, which would end the edit a second time.
    useLayoutEffect(() => {
        const editor = overlayRef.current;
        if (!editor) return;

        const onFocusOut = (e: FocusEvent) => {
            if (!isOutside(editor, e.relatedTarget)) return;

            // Nothing in the page took the focus over, and either the editor still holds it or the
            // window itself has lost it — which is what opening a native picker's dialog does. The
            // row has not been left, and committing here would close the editor under the dialog.
            if (!e.relatedTarget && (!document.hasFocus() || editor.contains(document.activeElement))) {
                return;
            }

            onCommit();
        };

        // With the focus outside the overlay, as after a press on a part of a field's popup that
        // takes no focus, no `focusout` ends the edit. Captured on the document, so that it runs
        // after the popup's listener on the window, which closes the popup and commits the field.
        const onPointerDown = (e: PointerEvent) => {
            if (!editor.contains(document.activeElement) && isOutside(editor, e.target)) onCommit();
        };

        editor.addEventListener("focusout", onFocusOut);
        document.addEventListener("pointerdown", onPointerDown, true);
        return () => {
            editor.removeEventListener("focusout", onFocusOut);
            document.removeEventListener("pointerdown", onPointerDown, true);
        };
    }, [ overlayRef, onCommit ]);

    return (
        <span
            ref={overlayRef}
            className={clsx("attribute-editor-overlay", className, growsUpwards && "grows-upwards")}
            // Keep the press from reaching the row, which would open the popup over the edit.
            onClick={(e) => e.stopPropagation()}
            onMouseDown={(e) => {
                // The buttons beside a field (a colour's reset) take no focus of their own: letting
                // the press blur the field would commit and unmount the editor before the click
                // could land on them.
                if (e.target instanceof Element && !e.target.closest("input, textarea, select")) {
                    e.preventDefault();
                }
            }}
            onKeyDown={(e) => {
                const isComposing = isIMEComposing(e);
                if (e.key === "Escape") {
                    // Stopped while composing too, as an Escape that leaves the overlay closes a peeked pane.
                    e.stopPropagation();
                    if (!isComposing) onRevert();
                } else if (!isComposing) {
                    onKeyDown?.(e);
                }
            }}
        >
            {children}
        </span>
    );
}

/**
 * The floating UI of the fields that `isInsideOrOwned()` does not know: the dropdowns of the note
 * search, and the note type chooser that creating a note from it opens.
 */
const FIELD_LAYER_SELECTOR =
    `${AUTOCOMPLETE_DROPDOWN_SELECTOR}, .note-autocomplete-menu, .modal, .modal-backdrop`;

/** Whether `target` is outside the overlay, the popups its fields opened and their floating UI. */
function isOutside(editor: Element, target: EventTarget | null) {
    return !isInsideOrOwned(editor, target)
        && !(target instanceof Element && target.closest(FIELD_LAYER_SELECTOR));
}
