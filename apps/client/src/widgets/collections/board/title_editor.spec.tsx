import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import { renderInto } from "../../../test/render";
import type { NoteAutocompleteProps } from "../../react/NoteAutocomplete";
import { TitleEditor } from "./editing";

const picker = vi.hoisted(() => ({ props: undefined as unknown }));
vi.mock("../../react/NoteAutocomplete", () => ({
    default: (props: unknown) => {
        picker.props = props;
        return <input className="note-picker" />;
    }
}));
vi.mock("../../react/IconPickerButton", () => ({
    IconPickerButton: () => <button className="icon-button" />
}));
vi.mock("../../../services/i18n", () => ({
    t: (key: string) => key,
    translationsInitializedPromise: Promise.resolve(),
    getCurrentLanguage: () => "en"
}));

type EditorProps = Parameters<typeof TitleEditor>[0];

describe("TitleEditor", () => {
    afterEach(() => {
        picker.props = undefined;
    });

    it("stays open on a title Enter could not save, with nothing to hand focus back to", () => {
        const { editor, save, dismiss } = open({ currentValue: "Old" });
        save.mockReturnValue(false);

        fill(editor, "Taken");
        press(editor, "Enter");
        expect(save).toHaveBeenCalledExactlyOnceWith("Taken", undefined);
        expect(dismiss).not.toHaveBeenCalled();

        save.mockReturnValue(undefined);
        fill(editor, "Free");
        press(editor, "Enter");
        expect(save).toHaveBeenLastCalledWith("Free", undefined);
        expect(dismiss).toHaveBeenCalledOnce();
    });

    it("keeps a refused title when it creates one after another, and empties a saved one", () => {
        const { editor, save, dismiss } = open({ saveAndContinue: true });
        save.mockReturnValue(false);

        fill(editor, "Taken");
        press(editor, "Enter");
        expect(save).toHaveBeenLastCalledWith("Taken", false);
        expect(editor.value).toBe("Taken");
        expect(document.activeElement).toBe(editor);

        save.mockReturnValue(undefined);
        press(editor, "Enter");
        expect(save).toHaveBeenCalledTimes(2);
        expect(editor.value).toBe("");
        expect(dismiss).not.toHaveBeenCalled();
    });

    it("takes the focus back for a title that leaving the field could not save", () => {
        const { editor, save, dismiss } = open({ currentValue: "Old" });
        save.mockReturnValue(false);
        fill(editor, "Taken");
        act(() => editor.blur());
        expect(save).toHaveBeenCalledExactlyOnceWith("Taken", undefined);
        expect(document.activeElement).toBe(editor);
        expect(dismiss).not.toHaveBeenCalled();
    });

    it("saves once where the caller puts what it made in the place of the field", () => {
        const { editor, save } = open({ saveAndContinue: true, handsOver: true });
        fill(editor, "Card");
        press(editor, "Enter");
        press(editor, "Enter");
        expect(save).toHaveBeenCalledExactlyOnceWith("Card", false);
        expect(editor.value).toBe("Card");
    });

    it("hands over the text it drops when a field for several titles loses the focus", () => {
        const abandon = vi.fn();
        const { editor, save, dismiss } = open({ saveAndContinue: true, abandon });
        fill(editor, "Half");
        act(() => editor.blur());
        expect(abandon).toHaveBeenCalledExactlyOnceWith("Half");
        expect(dismiss).toHaveBeenCalledOnce();
        expect(save).not.toHaveBeenCalled();
    });

    it("saves at the start with Shift+Enter only where there are two ends to choose from", () => {
        for (const openPlacements of [ undefined, vi.fn() ]) {
            const { editor, save } = open({ saveAndContinue: true, openPlacements });
            fill(editor, "Card");
            press(editor, "Enter", { shiftKey: true });
            expect(save).toHaveBeenCalledExactlyOnceWith("Card", !!openPlacements);
        }
    });

    it("discards the title on Escape in the icon button, and on no other key", () => {
        const { container, editor, save, dismiss } = open({
            currentValue: "Old",
            icon: { current: "bx bx-note", onSelect: () => {} }
        });
        const button = container.querySelector<HTMLElement>(".icon-button");
        if (!button) throw new Error("expected the icon button");

        fill(editor, "New");
        press(editor, "Tab", { shiftKey: true });
        expect(document.activeElement).toBe(button);
        press(button, "ArrowDown");
        expect(dismiss).not.toHaveBeenCalled();

        press(button, "Escape");
        expect(dismiss).toHaveBeenCalledOnce();
        expect(save).not.toHaveBeenCalled();
    });

    it("closes on the note picked for a relation, unless the note is refused", () => {
        const { save, dismiss } = open({ mode: "relation", currentValue: "current" });
        const props = picker.props as NoteAutocompleteProps;
        expect(props.noteId).toBe("current");

        save.mockReturnValue(false);
        props.noteIdChanged?.("taken");
        expect(save).toHaveBeenLastCalledWith("taken", undefined);
        expect(dismiss).not.toHaveBeenCalled();

        save.mockReturnValue(undefined);
        props.noteIdChanged?.("free");
        expect(save).toHaveBeenLastCalledWith("free", undefined);
        expect(dismiss).toHaveBeenCalledOnce();
    });

    it("leaves the relation as it was on Escape, on blur and for no note", () => {
        const { save, dismiss } = open({ mode: "relation" });
        const props = picker.props as NoteAutocompleteProps;

        props.onKeyDown?.(new KeyboardEvent("keydown", { key: "a" }));
        expect(dismiss).not.toHaveBeenCalled();
        props.onKeyDown?.(new KeyboardEvent("keydown", { key: "Escape" }));
        expect(dismiss).toHaveBeenCalledTimes(1);
        props.onBlur?.("typed");
        expect(dismiss).toHaveBeenCalledTimes(2);
        props.noteIdChanged?.("");
        expect(dismiss).toHaveBeenCalledTimes(3);
        expect(save).not.toHaveBeenCalled();
    });
});

/** Opens an editor from the page itself, so that no element gets the focus back. */
function open(props: Partial<EditorProps>) {
    (document.activeElement as HTMLElement | null)?.blur();
    const save = vi.fn<EditorProps["save"]>();
    const dismiss = vi.fn();
    let container: HTMLElement | undefined;
    act(() => {
        container = renderInto(<TitleEditor save={save} dismiss={dismiss} {...props} />);
    });
    const editor = container?.querySelector("input");
    if (!container || !editor) throw new Error("expected the editor");
    return { container, editor, save, dismiss };
}

function fill(editor: HTMLInputElement, value: string) {
    act(() => {
        editor.value = value;
        editor.dispatchEvent(new Event("input", { bubbles: true }));
    });
}

function press(target: HTMLElement, key: string, init: KeyboardEventInit = {}) {
    act(() => {
        target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, ...init }));
    });
}
