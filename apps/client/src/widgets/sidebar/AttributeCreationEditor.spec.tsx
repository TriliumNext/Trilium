import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Attribute } from "../../services/attribute_parser";
import server from "../../services/server";
import { buildNote } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import AttributeCreationEditor from "./AttributeCreationEditor";

vi.mock("../../services/i18n", async (importOriginal) => ({
    ...await importOriginal<typeof import("../../services/i18n")>(),
    t: (key: string) => key
}));
let pickTarget: (noteId: string) => void;
vi.mock("../react/NoteAutocomplete", () => ({
    default: ({ noteIdChanged }: { noteIdChanged: (noteId: string) => void }) => {
        pickTarget = noteIdChanged;
        return <input className="target-stub" />;
    }
}));

describe("AttributeCreationEditor", () => {
    beforeEach(() => {
        vi.spyOn(server, "get").mockResolvedValue([]);
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    function mount(attribute: Attribute) {
        const onCommit = vi.fn();
        const onRevert = vi.fn();
        const note = buildNote({
            title: "Task", "#label:summary": "promoted,single,textarea",
            "#label:done": "promoted,single,boolean",
            "#label:phase": "promoted,single,select,options=Todo;Done"
        });
        let container = document.body;
        act(() => {
            container = renderInto(
                <AttributeCreationEditor
                    note={note} attribute={attribute} onCommit={onCommit} onRevert={onRevert}
                />
            );
        });
        const find = (selector: string) => {
            const found = container.querySelector<HTMLInputElement>(selector);
            if (!found) throw new Error(`No element "${selector}"`);
            return found;
        };
        const name = () => find(".attribute-creation-name input");
        const type = (field: HTMLInputElement, value: string) => act(async () => {
            field.value = value;
            field.dispatchEvent(new Event("input", { bubbles: true }));
        });
        const press = (field: HTMLElement, key: string, init: KeyboardEventInit = {}) =>
            act(async () => {
                field.dispatchEvent(new KeyboardEvent("keydown", {
                    key, bubbles: true, cancelable: true, ...init
                }));
            });
        return { container, onCommit, onRevert, find, name, type, press };
    }

    it("switches the kind by the prefix typed, dropping the value of the other kind", async () => {
        const attribute: Attribute = { type: "label", name: "", value: "" };
        const { container, find, name, type } = mount(attribute);
        expect(document.activeElement).toBe(name());
        await type(find(".attribute-creation-value input"), "text");
        expect(attribute.value).toBe("text");

        await type(name(), "~au thor");
        expect(attribute).toEqual({ type: "relation", name: "author", value: "" });
        expect(name().value).toBe("author");
        act(() => pickTarget("someNote"));
        expect(attribute.value).toBe("someNote");

        // The kind it already has keeps the value.
        await type(name(), "~author");
        expect(attribute.value).toBe("someNote");
        await type(name(), "#author");
        expect(attribute).toEqual({ type: "label", name: "author", value: "" });
        expect(container.querySelector(".target-stub")).toBeNull();
    });

    it("leaves the characters being composed alone until the composition ends", async () => {
        const attribute: Attribute = { type: "label", name: "", value: "" };
        const { name, type } = mount(attribute);
        act(() => { name().dispatchEvent(new CompositionEvent("compositionstart")); });
        await type(name(), "ni hao");
        expect(name().value).toBe("ni hao");
        expect(attribute.name).toBe("");
        act(() => {
            name().dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
        });
        expect(attribute.name).toBe("nihao");
        expect(name().value).toBe("nihao");
    });

    it("walks from the name to the value on Enter, and commits there", async () => {
        const label = mount({ type: "label", name: "mood", value: "" });
        await label.press(label.name(), "s");
        expect(document.activeElement).toBe(label.name());
        await label.press(label.name(), "Enter");
        const value = label.find(".attribute-creation-value input");
        expect(document.activeElement).toBe(value);
        await label.press(value, "s");
        expect(label.onCommit).not.toHaveBeenCalled();
        await label.press(value, "Enter");
        expect(label.onCommit).toHaveBeenCalledTimes(1);

        // Enter is a new line in a long text, and picks a note in the search.
        const text = mount({ type: "label", name: "summary", value: "" });
        const area = text.find(".attribute-creation-value textarea");
        await text.press(area, "Enter");
        expect(text.onCommit).not.toHaveBeenCalled();
        await text.press(area, "Enter", { ctrlKey: true });
        expect(text.onCommit).toHaveBeenCalledTimes(1);

        const relation = mount({ type: "relation", name: "author", value: "" });
        await relation.press(relation.find(".target-stub"), "Enter");
        expect(relation.onCommit).not.toHaveBeenCalled();
        await relation.press(relation.find(".target-stub"), "Escape");
        expect(relation.onRevert).toHaveBeenCalledTimes(1);
    });

    it("offers a flag as a switch, whose press waits for the name", async () => {
        const attribute: Attribute = { type: "label", name: "done", value: "" };
        const { find, onCommit } = mount(attribute);
        const flag = find(".attribute-creation-value .tn-checkbox input[type=checkbox]");
        await act(async () => flag.click());
        expect(attribute.value).toBe("true");
        expect(onCommit).not.toHaveBeenCalled();
    });

    it("names the choice of no value in the dropdown of a label with choices", () => {
        const { container } = mount({ type: "label", name: "phase", value: "" });
        const choices = [ ...container.querySelectorAll<HTMLOptionElement>("select option") ];
        expect(choices.map((choice) => choice.value)).toEqual([ "", "Todo", "Done" ]);
        expect(choices.map((choice) => choice.text))
            .toEqual([ "promoted_attributes.unset-field-placeholder", "Todo", "Done" ]);
    });
});
