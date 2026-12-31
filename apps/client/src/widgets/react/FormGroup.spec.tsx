import { describe, expect, it } from "vitest";

import { renderInto } from "../../test/render";
import FormGroup, { FormMultiGroup } from "./FormGroup";

describe("FormGroup", () => {
    it("labels its control, and marks the group while the control is disabled", () => {
        const group = (disabled: boolean) => renderInto(
            <FormGroup name="title" label="Title" className="mine" disabled={disabled}>
                <input />
            </FormGroup>
        ).querySelector(".form-group.mine");

        const enabled = group(false);
        const input = enabled?.querySelector("input");
        expect(input?.id).toBeTruthy();
        expect(enabled?.querySelector("label")?.htmlFor).toBe(input?.id);
        expect(enabled?.classList.contains("disabled")).toBe(false);
        expect(group(true)?.classList.contains("disabled")).toBe(true);
    });

    it("draws the error and the description only when they are given", () => {
        const notes = (props: { error?: string; description?: string }) => [
            ...renderInto(<FormGroup name="title" {...props}><input /></FormGroup>)
                .querySelectorAll(".form-text")
        ].map((note) => [ note.textContent, note.classList.contains("text-danger") ]);
        expect(notes({})).toEqual([]);
        expect(notes({ error: "Taken", description: "Unique" }))
            .toEqual([ [ "Taken", true ], [ "Unique", false ] ]);
    });
});

describe("FormMultiGroup", () => {
    it("holds several controls under one label", () => {
        const container = renderInto(
            <FormMultiGroup label="Range"><input /><input /></FormMultiGroup>);
        expect(container.querySelector(".form-group > label")?.textContent).toBe("Range");
        expect(container.querySelectorAll(".form-group > input")).toHaveLength(2);
        const unnamed = renderInto(<FormMultiGroup label=""><input /></FormMultiGroup>);
        expect(unnamed.querySelector(".form-group > input")).not.toBeNull();
        expect(unnamed.querySelector("label")).toBeNull();
    });
});
