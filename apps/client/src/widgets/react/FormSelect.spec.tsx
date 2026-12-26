import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";

import { renderInto } from "../../test/render";
import FormSelect, { FormSelectWithGroups } from "./FormSelect";

interface Language {
    id: string;
    name?: string;
    isMissing?: boolean;
}

const ENGLISH: Language = { id: "en", name: "English" };
const FRENCH: Language = { id: "fr", name: "French", isMissing: true };
const UNNAMED: Language = { id: "xx" };

describe("FormSelect", () => {
    it("names each option by its title, else by its key, and reports the key picked", () => {
        const onChange = vi.fn();
        const select = selectOf(renderInto(
            <FormSelect
                values={[ ENGLISH, FRENCH, UNNAMED ]} keyProperty="id" titleProperty="name"
                disabledProperty="isMissing" currentValue="fr" onChange={onChange}
            />
        ));
        expect(describeOptions(select)).toEqual([ "en: English", "fr: French -", "xx: xx" ]);
        expect(select.value).toBe("fr");

        act(() => {
            select.value = "xx";
            select.dispatchEvent(new Event("input", { bubbles: true }));
            select.dispatchEvent(new Event("change", { bubbles: true }));
        });
        expect(onChange).toHaveBeenLastCalledWith("xx");
    });

    it("shows its keys without a title property", () => {
        const select = selectOf(renderInto(
            <FormSelect values={[ ENGLISH ]} keyProperty="id" onChange={vi.fn()} />));
        expect(describeOptions(select)).toEqual([ "en: en" ]);
    });
});

describe("FormSelectWithGroups", () => {
    it("shows the options of a group under its title, next to the ones without a group", () => {
        const select = selectOf(renderInto(
            <FormSelectWithGroups<Language>
                values={[ UNNAMED, { title: "Common", items: [ ENGLISH, FRENCH ] } ]}
                keyProperty="id" titleProperty="name" currentValue="en" onChange={vi.fn()}
            />
        ));
        expect([ ...select.children ].map((child) => child.tagName)).toEqual([
            "OPTION", "OPTGROUP"
        ]);
        const group = select.querySelector("optgroup");
        expect(group?.label).toBe("Common");
        expect(group && describeOptions(group)).toEqual([ "en: English", "fr: French" ]);
        expect(select.value).toBe("en");
    });
});

function selectOf(container: HTMLElement) {
    const select = container.querySelector("select");
    if (!select) throw new Error("The select did not render.");
    return select;
}

/** The key and the text of each option, a disabled one with a `-`. */
function describeOptions(container: Element) {
    return [ ...container.querySelectorAll("option") ].map((option) =>
        `${option.value}: ${option.textContent}${option.disabled ? " -" : ""}`);
}
