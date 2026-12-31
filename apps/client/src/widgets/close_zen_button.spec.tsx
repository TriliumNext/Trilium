import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";

import Component from "../components/component";
import { renderInto } from "../test/render";
import CloseZenModeButton, { LeaveFullScreenButton } from "./close_zen_button";
import { ParentComponent } from "./react/react_utils";

describe("CloseZenModeButton", () => {
    it("shows its button only while zen mode is on", async () => {
        const parent = new Component();
        const triggerCommand = vi.spyOn(parent, "triggerCommand").mockResolvedValue(undefined);
        const container = renderInto(
            <ParentComponent.Provider value={parent}>
                <CloseZenModeButton />
            </ParentComponent.Provider>
        );
        expect(container.querySelector(".close-zen-container.hidden-ext")).not.toBeNull();
        expect(container.querySelector("button")).toBeNull();

        const setZenMode = (isEnabled: boolean) => act(async () => {
            await parent.handleEvent("zenModeChanged", { isEnabled });
        });
        await setZenMode(true);
        expect(container.querySelector(".hidden-ext")).toBeNull();
        container.querySelector("button")?.click();
        expect(triggerCommand).toHaveBeenCalledWith("toggleZenMode", expect.anything());

        await setZenMode(false);
        expect(container.querySelector("button")).toBeNull();
    });
});

describe("LeaveFullScreenButton", () => {
    it("renders a tab bar button that toggles full screen", () => {
        const parent = new Component();
        const triggerCommand = vi.spyOn(parent, "triggerCommand").mockResolvedValue(undefined);
        const container = renderInto(
            <ParentComponent.Provider value={parent}>
                <LeaveFullScreenButton />
            </ParentComponent.Provider>
        );

        const button = container.querySelector<HTMLButtonElement>(".leave-full-screen-button");
        expect(button).not.toBeNull();
        expect(button?.classList.contains("toggle-button")).toBe(true);
        expect(button?.classList.contains("bx-exit-fullscreen")).toBe(true);

        button?.click();
        expect(triggerCommand).toHaveBeenCalledWith("toggleFullscreen", expect.anything());
    });
});
