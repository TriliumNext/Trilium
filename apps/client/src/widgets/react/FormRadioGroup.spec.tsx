import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";

import { renderInto } from "../../test/render";
import FormRadioGroup, { FormInlineRadioGroup } from "./FormRadioGroup";

describe.each([
    [ "FormRadioGroup", FormRadioGroup ], [ "FormInlineRadioGroup", FormInlineRadioGroup ]
])("%s", (_name, Group) => {
    it("checks the current value, reports the picked one, and skips the values left out", () => {
        const onChange = vi.fn();
        const container = renderInto(
            <Group
                name="side" currentValue="left" onChange={onChange}
                values={[
                    { value: "left", label: "Left" },
                    false,
                    { value: "right", label: "Right", inlineDescription: "beside the note" }
                ]}
            />
        );
        const inputs = [ ...container.querySelectorAll("input") ];
        expect(inputs.map(({ value, checked }) => [ value, checked ]))
            .toEqual([ [ "left", true ], [ "right", false ] ]);
        expect([ ...container.querySelectorAll("label") ].map((label) => label.textContent))
            .toEqual([ "Left", "Right - beside the note" ]);

        act(() => inputs[1].click());
        expect(onChange).toHaveBeenCalledExactlyOnceWith("right");
    });
});
