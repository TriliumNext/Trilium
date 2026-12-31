import { act } from "preact/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";

import Component from "../../components/component";
import type { Suggestion } from "../../services/note_autocomplete";
import { renderInto } from "../../test/render";
import { ParentComponent } from "../react/react_utils";
import NotePickerDialog from "./note_picker";

vi.mock("../react/NoteAutocomplete", () => ({
    default: ({ onChange }: { onChange(suggestion: Suggestion): void }) => (
        <button type="button" className="pick" onClick={() => onChange({ notePath: "root/parent/picked" })} />
    )
}));

describe("NotePickerDialog", () => {
    let host: Component;
    let container: HTMLElement;

    beforeEach(() => {
        host = new Component();
        container = renderInto(<ParentComponent.Provider value={host}><NotePickerDialog /></ParentComponent.Provider>);
    });

    async function ask(callback: (noteId: string | null) => void) {
        await act(async () => {
            void host.handleEventInChildren("showNotePickerDialog", { okLabel: "Link", callback });
        });
    }

    const close = () => act(async () => {
        container.querySelector(".modal")?.dispatchEvent(new Event("hidden.bs.modal"));
    });
    const okButton = () => container.querySelector<HTMLButtonElement>(".modal-footer .btn-primary");

    it("answers with the ID of the picked note, and forgets it for the next question", async () => {
        const first = vi.fn();
        await ask(first);
        expect(okButton()?.textContent).toContain("Link");
        expect(okButton()?.disabled).toBe(true);
        await act(async () => container.querySelector<HTMLButtonElement>(".pick")?.click());
        expect(okButton()?.disabled).toBe(false);
        await act(async () => {
            container.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
        });
        await close();
        expect(first).toHaveBeenCalledExactlyOnceWith("picked");

        const second = vi.fn();
        await ask(second);
        expect(okButton()?.disabled).toBe(true);
        await close();
        expect(second).toHaveBeenCalledExactlyOnceWith(null);
    });
});
