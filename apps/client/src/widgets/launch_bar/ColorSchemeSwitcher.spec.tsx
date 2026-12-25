import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import Component from "../../components/component";
import options from "../../services/options";
import server from "../../services/server";
import { buildNote } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import { getTooltipInstance } from "../react/hooks/tooltip";
import { ParentComponent } from "../react/react_utils";
import ColorSchemeSwitcher from "./ColorSchemeSwitcher";

vi.mock("../../services/i18n", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../services/i18n")>()),
    t: (key: string) => key
}));

describe("ColorSchemeSwitcher", () => {
    let put: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
        put = vi.spyOn(server, "put").mockResolvedValue(undefined);
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    function renderWith(theme: string) {
        options.set("theme", theme);
        const launcherNote = buildNote({ title: "Color scheme", type: "launcher" });
        let container: HTMLElement | undefined;
        act(() => {
            container = renderInto(
                <ParentComponent.Provider value={new Component()}>
                    <ColorSchemeSwitcher launcherNote={launcherNote} />
                </ParentComponent.Provider>);
        });
        const button = container?.querySelector("button");
        if (!button) throw new Error("The switcher has no button.");
        return button;
    }

    /** The translation keys in the tooltip of `button`. */
    function tooltipOf(button: Element) {
        const { _config: { title } } = getTooltipInstance(button) as unknown as
            { _config: { title: string | (() => string) } };
        return (typeof title === "function" ? title() : title)
            .match(/(?<=color_scheme_switcher_)\w+/g);
    }

    it("cycles through the color schemes of the theme, with an icon for each", async () => {
        const button = renderWith("next");
        const icons = [ button.className ];
        for (const theme of [ "next-light", "next-dark", "next" ]) {
            await act(async () => button.click());
            expect(put).toHaveBeenLastCalledWith("options", { theme });
            icons.push(button.className);
        }
        expect([ "bx-brightness-half", "bx-sun", "bx-moon", "bx-brightness-half" ]
            .map((icon, i) => icons[i].includes(icon))).toEqual([ true, true, true, true ]);
        expect(icons[0]).not.toContain("unsupported");
        expect(tooltipOf(button)).toEqual([ "system", "hint" ]);
    });

    it("changes nothing for a custom theme", async () => {
        const button = renderWith("my-theme");
        expect(button.classList.contains("unsupported")).toBe(true);
        expect(tooltipOf(button)).toEqual([ "unsupported" ]);
        await act(async () => button.click());
        expect(put).not.toHaveBeenCalled();
        expect(options.get("theme")).toBe("my-theme");
    });
});
