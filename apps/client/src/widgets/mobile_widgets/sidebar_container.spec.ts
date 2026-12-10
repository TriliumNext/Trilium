import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const eInkMode = vi.hoisted(() => ({ enabled: false }));

vi.mock("../../services/options.js", () => ({
    default: { is: (name: string) => name === "eInkMode" && eInkMode.enabled }
}));
vi.mock("../../services/utils.js", async (importOriginal) => ({
    ...await importOriginal<typeof import("../../services/utils.js")>(),
    isTreeStacked: () => true,
    onTreeStackedChange: () => () => {}
}));

import SidebarNavigation from "./sidebar_container";

describe("SidebarNavigation", () => {
    let navigation: SidebarNavigation | undefined;

    beforeEach(() => {
        vi.stubGlobal("glob", { isRtl: false });
    });

    afterEach(() => {
        navigation?.dispose();
        navigation = undefined;
        eInkMode.enabled = false;
        vi.unstubAllGlobals();
        document.body.innerHTML = "";
    });

    function swipeFromLeftEdge() {
        const sidebar = document.createElement("div");
        document.body.append(sidebar);
        const setActiveScreen = vi.fn();
        navigation = new SidebarNavigation(sidebar, setActiveScreen);
        for (const [ type, x ] of [ [ "touchstart", 5 ], [ "touchmove", 40 ], [ "touchmove", 300 ] ] as const) {
            const event = new Event(type, { bubbles: true, cancelable: true });
            Object.defineProperty(event, "touches", { value: [ { clientX: x, clientY: 400 } ] });
            document.body.dispatchEvent(event);
        }
        document.body.dispatchEvent(new Event("touchend", { bubbles: true }));
        return setActiveScreen;
    }

    it("opens the tree with a swipe from the edge, except in E-ink mode", () => {
        expect(swipeFromLeftEdge()).toHaveBeenCalledExactlyOnceWith("tree");
        navigation?.dispose();

        // A palm resting on the edge of an e-paper tablet moves like a swipe.
        eInkMode.enabled = true;
        expect(swipeFromLeftEdge()).not.toHaveBeenCalled();
    });
});
