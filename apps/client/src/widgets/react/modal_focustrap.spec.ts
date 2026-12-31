import { Modal } from "bootstrap";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { renderInto } from "../../test/render";
import { setBootstrapModal, suspendModalFocusTraps } from "./modal_focustrap";

beforeEach(() => {
    setBootstrapModal(Modal);
});

afterEach(() => {
    for (const element of document.querySelectorAll(".modal")) {
        Modal.getInstance(element)?.dispose();
    }
});

describe("suspendModalFocusTraps", () => {
    it("lets the focus leave a dialog until the trap is restored", () => {
        const { modal } = showModal();
        const outside = createInput(document.body);
        outside.focus();
        expect(modal.contains(document.activeElement)).toBe(true);

        const restore = suspendModalFocusTraps();
        outside.focus();
        expect(document.activeElement).toBe(outside);

        restore();
        // The focus goes back to the dialog at once.
        expect(document.activeElement).toBe(modal);
        outside.focus();
        expect(modal.contains(document.activeElement)).toBe(true);
        outside.remove();
    });

    it("leaves the focus where it is in the dialog when the trap is restored", () => {
        const { modal, input } = showModal();
        const restore = suspendModalFocusTraps();
        input.focus();
        restore();
        expect(document.activeElement).toBe(input);

        // A later restore with the focus outside still brings it back.
        const outside = createInput(document.body);
        const restoreAgain = suspendModalFocusTraps();
        outside.focus();
        restoreAgain();
        expect(document.activeElement).toBe(modal);
        outside.remove();
    });

    it("keeps the trap of the dialog given", () => {
        const { modal } = showModal();
        const outside = createInput(document.body);
        const restore = suspendModalFocusTraps(modal);
        outside.focus();
        expect(modal.contains(document.activeElement)).toBe(true);
        restore();
        outside.remove();
    });
});

/** Shows a dialog with a text field, whose focus trap Bootstrap turns on. */
function showModal() {
    const modal = document.createElement("div");
    modal.className = "modal";
    modal.tabIndex = -1;
    const dialog = document.createElement("div");
    dialog.className = "modal-dialog";
    modal.append(dialog);
    renderInto(null).append(modal);
    const input = createInput(dialog);
    new Modal(modal, { backdrop: false }).show();
    return { modal, input };
}

function createInput(parent: HTMLElement) {
    const input = document.createElement("input");
    parent.append(input);
    return input;
}
