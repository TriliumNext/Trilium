import { describe, expect, it, vi } from "vitest";

import MobileScreenSwitcherExecutor from "./mobile_screen_switcher.js";

describe("MobileScreenSwitcherExecutor", () => {
    it("tells of a screen once, until another one is shown", () => {
        const switcher = new MobileScreenSwitcherExecutor();
        const triggerEvent = vi.spyOn(switcher, "triggerEvent").mockReturnValue(null);

        for (const screen of [ "tree", "tree", "detail", "tree" ] as const) {
            switcher.setActiveScreenCommand({ screen });
        }

        expect(triggerEvent.mock.calls).toEqual([
            [ "activeScreenChanged", { activeScreen: "tree" } ],
            [ "activeScreenChanged", { activeScreen: "detail" } ],
            [ "activeScreenChanged", { activeScreen: "tree" } ]
        ]);
    });
});
