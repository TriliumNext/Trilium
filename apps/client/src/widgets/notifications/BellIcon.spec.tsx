import { render } from "preact";
import { act } from "preact/test-utils";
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

    it("runs a segment on its body while a progress is indeterminate, beside a known one", () => {
        const container = renderInto(<BellIcon progress={0.4} />);
        const icon = container.querySelector("svg.bell-icon");
        if (!icon) {
            throw new Error("The bell was not drawn");
        }
        const getParts = () => [ ...icon.children ].map((part) => part.getAttribute("class"));
        expect(getParts()).toEqual([ "bell-icon-fill", "bell-icon-body", "bell-icon-clapper" ]);

        for (const silent of [ false, true ]) {
            render(<BellIcon silent={silent} progress={0.4} hasIndeterminateProgress />, container);
            expect(icon.classList).toContain("has-progress");
            expect(getParts()).toEqual([
                "bell-icon-fill", "bell-icon-body", null, "bell-icon-segment", "bell-icon-clapper"
            ]);
            // The segment shows only where the body is.
            const [ , body, clip, segment ] = icon.children;
            expect(clip.tagName).toBe("clipPath");
            expect(clip.firstElementChild?.getAttribute("d")).toBe(body.getAttribute("d"));
            expect(segment.getAttribute("clip-path")).toBe(`url(#${clip.id})`);
        }
        const other = renderInto(<BellIcon hasIndeterminateProgress />).querySelector("svg");
        expect(other?.children[2]?.id).not.toBe(icon.children[2]?.id);

        render(<BellIcon progress={0.4} />, container);
        expect(getParts()).toEqual([ "bell-icon-fill", "bell-icon-body", "bell-icon-clapper" ]);
    });

    it("shakes once each time its count of shakes grows after it mounts", () => {
        const container = renderInto(<BellIcon shakes={2} />);
        const icon = container.querySelector("svg.bell-icon");
        const clapper = container.querySelector(".bell-icon-clapper");
        if (!icon || !clapper) {
            throw new Error("The bell was not drawn");
        }
        expect(icon.classList).not.toContain("is-shaking");

        render(<BellIcon shakes={3} />, container);
        expect(icon.classList).toContain("is-shaking");

        // The shake ends with the animation of its parts.
        act(() => {
            clapper.dispatchEvent(new Event("animationend", { bubbles: true }));
        });
        expect(icon.classList).not.toContain("is-shaking");
        render(<BellIcon shakes={3} />, container);
        expect(icon.classList).not.toContain("is-shaking");
    });
});
