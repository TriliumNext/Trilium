import { render } from "preact";
import { describe, expect, it } from "vitest";

import { renderInto } from "../../test/render";
import BellIcon from "./BellIcon";

describe("BellIcon", () => {
    it("draws an interior, a body and a clapper on the em box, and an off bell when silent", () => {
        const bell = renderInto(<BellIcon />).querySelector("svg.bell-icon");
        const silent = renderInto(<BellIcon silent />).querySelector("svg.bell-icon.is-silent");
        if (!bell || !silent) {
            throw new Error("The bell was not drawn");
        }

        for (const icon of [ bell, silent ]) {
            expect(icon.getAttribute("viewBox")).toBe("0 0 24 24");
            expect(icon.getAttribute("aria-hidden")).toBe("true");
            expect([ ...icon.children ].map((path) => path.getAttribute("class")))
                .toEqual([ "bell-icon-fill", "bell-icon-body", "bell-icon-clapper" ]);
        }
        for (const part of [ ".bell-icon-fill", ".bell-icon-body" ]) {
            expect(silent.querySelector(part)?.getAttribute("d"))
                .not.toBe(bell.querySelector(part)?.getAttribute("d"));
        }
        expect(silent.querySelector(".bell-icon-clapper")?.getAttribute("d"))
            .toBe(bell.querySelector(".bell-icon-clapper")?.getAttribute("d"));
    });

    it("fills its interior up to a progress above 0, and keeps that level as it clears", () => {
        const container = renderInto(<BellIcon />);
        const getState = () => {
            const icon = container.querySelector("svg.bell-icon");
            const fill = container.querySelector<SVGPathElement>(".bell-icon-fill");
            return {
                hasProgress: icon?.classList.contains("has-progress"),
                level: fill?.style.getPropertyValue("--bell-icon-progress")
            };
        };
        expect(getState()).toEqual({ hasProgress: false, level: "0" });

        render(<BellIcon progress={0} />, container);
        expect(getState()).toEqual({ hasProgress: false, level: "0" });

        render(<BellIcon progress={0.4} />, container);
        expect(getState()).toEqual({ hasProgress: true, level: "0.4" });

        // The fill fades out at the level of the last progress.
        render(<BellIcon progress={-1} />, container);
        expect(getState()).toEqual({ hasProgress: false, level: "0.4" });
    });
});
