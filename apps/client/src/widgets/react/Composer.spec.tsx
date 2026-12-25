import { describe, expect, it, vi } from "vitest";

import { renderInto } from "../../test/render";
import { ComposerSubmitButton, getComposerToggleProps } from "./Composer";
import Dropdown from "./Dropdown";

describe("getComposerToggleProps", () => {
    it("draws the icon and the label, and names a toggle without a label by its title", () => {
        const renderToggle = (props: Parameters<typeof getComposerToggleProps>[0]) =>
            renderInto(<Dropdown {...getComposerToggleProps(props)} />)
                .querySelector("button.composer-toggle.dropdown-toggle");

        const labeled = renderToggle({ icon: "bx bx-bell", label: "Today", title: "Reminder", className: "past" });
        expect(labeled?.querySelector(".bx-bell + .composer-toggle-label")?.textContent).toBe("Today");
        expect(labeled?.classList.contains("past")).toBe(true);
        expect(labeled?.hasAttribute("aria-label")).toBe(false);

        const bare = renderToggle({ icon: "bx bx-bell", title: "Reminder" });
        expect(bare?.querySelector(".bx-bell")).not.toBeNull();
        expect(bare?.querySelector(".composer-toggle-label")).toBeNull();
        expect(bare?.getAttribute("aria-label")).toBe("Reminder");
    });
});

describe("ComposerSubmitButton", () => {
    it("submits, or stops with its own icon and color", () => {
        const onClick = vi.fn();
        const submit = renderInto(<ComposerSubmitButton text="Send" onClick={onClick} />)
            .querySelector<HTMLButtonElement>("button.composer-submit");
        expect(submit?.classList.contains("bx-up-arrow-alt")).toBe(true);
        expect(submit?.classList.contains("composer-stop")).toBe(false);
        submit?.click();
        expect(onClick).toHaveBeenCalledOnce();

        const stop = renderInto(<ComposerSubmitButton text="Stop" isStop />).querySelector("button.composer-submit.composer-stop");
        expect(stop?.classList.contains("bx-stop")).toBe(true);
    });
});
