import { describe, expect, it } from "vitest";

import { renderInto } from "../../test/render";
import BellIcon from "./BellIcon";

describe("BellIcon", () => {
    it("draws a body and a clapper on the font's em box, and a bell that is off when silent", () => {
        const bell = renderInto(<BellIcon />).querySelector("svg.bell-icon");
        const silent = renderInto(<BellIcon silent />).querySelector("svg.bell-icon.is-silent");
        if (!bell || !silent) {
            throw new Error("The bell was not drawn");
        }

        for (const icon of [ bell, silent ]) {
            expect(icon.getAttribute("viewBox")).toBe("0 0 24 24");
            expect(icon.getAttribute("aria-hidden")).toBe("true");
            expect([ ...icon.children ].map((path) => path.getAttribute("class")))
                .toEqual([ "bell-icon-body", "bell-icon-clapper" ]);
        }
        expect(silent.querySelector(".bell-icon-body")?.getAttribute("d"))
            .not.toBe(bell.querySelector(".bell-icon-body")?.getAttribute("d"));
        expect(silent.querySelector(".bell-icon-clapper")?.getAttribute("d"))
            .toBe(bell.querySelector(".bell-icon-clapper")?.getAttribute("d"));
    });
});
