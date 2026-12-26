import { render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";

import { renderInto } from "../../test/render";
import { ReminderDurationInput } from "./ReminderFields";

describe("ReminderDurationInput", () => {
    it("keeps the unit picked, unless the duration is no whole number of it", () => {
        const onChange = vi.fn();
        const container = renderInto(null);
        const show = (days: number, minutes: number) => act(() => render(
            <ReminderDurationInput
                duration={{ days, minutes }} limit={7 * 24 * 60} label="Lead time"
                onChange={onChange}
            />, container));
        const unit = () => container.querySelector<HTMLSelectElement>(".duration-input-unit");
        const shown = () => [
            container.querySelector<HTMLInputElement>(".duration-input-amount")?.value,
            unit()?.value
        ];
        const pick = (value: string) => act(() => {
            const select = unit();
            if (!select) return;
            select.value = value;
            select.dispatchEvent(new Event("change", { bubbles: true }));
        });

        show(0, 120);
        expect(shown()).toEqual([ "2", "hours" ]);
        pick("minutes");
        expect(onChange).toHaveBeenLastCalledWith({ days: 0, minutes: 2 });
        show(0, 120);
        expect(shown()).toEqual([ "120", "minutes" ]);

        pick("hours");
        show(0, 180);
        expect(shown()).toEqual([ "3", "hours" ]);
        show(0, 90);
        expect(shown()).toEqual([ "90", "minutes" ]);
        show(2, 0);
        expect(shown()).toEqual([ "2", "days" ]);
    });
});
