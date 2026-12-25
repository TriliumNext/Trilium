import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";

import { renderInto } from "../../test/render";
import FormToggle from "./FormToggle";

describe("FormToggle", () => {
    it("offers the state it can switch to, and reports it", () => {
        const onChange = vi.fn();
        const toggle = (currentValue: boolean) => {
            const container = renderInto(
                <FormToggle
                    currentValue={currentValue} onChange={onChange}
                    switchOnName="Lock" switchOnTooltip="Locks the note"
                    switchOffName="Unlock" switchOffTooltip="Unlocks the note"
                />
            );
            act(() => {
                container.querySelector("input")?.dispatchEvent(
                    new Event("input", { bubbles: true, cancelable: true }));
            });
            return [
                container.querySelector(".switch-name")?.textContent,
                container.querySelector<HTMLElement>(".switch-button")?.title,
                container.querySelector("input")?.checked
            ];
        };
        expect(toggle(false)).toEqual([ "Lock", "Locks the note", false ]);
        expect(toggle(true)).toEqual([ "Unlock", "Unlocks the note", true ]);
        expect(onChange.mock.calls).toEqual([ [ true ], [ false ] ]);
    });

    it("has a help button for a switch with a help page", () => {
        const helpButtons = (helpPage?: string) => renderInto(
            <FormToggle currentValue onChange={vi.fn()} {...(helpPage ? { helpPage } : {})} />
        ).querySelectorAll(".switch-help-button");
        expect(helpButtons("abc123")).toHaveLength(1);
        expect(helpButtons()).toHaveLength(0);
    });
});
