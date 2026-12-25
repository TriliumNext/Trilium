import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import Component from "../../components/component";
import protectedSessionHolder from "../../services/protected_session_holder";
import { buildNote } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import { ParentComponent } from "../react/react_utils";
import ProtectedSessionStatusWidget from "./ProtectedSessionStatusWidget";

afterEach(() => {
    vi.restoreAllMocks();
});

describe("ProtectedSessionStatusWidget", () => {
    it("offers to leave a session that started before it was drawn", () => {
        vi.spyOn(protectedSessionHolder, "isProtectedSessionAvailable").mockReturnValue(true);
        const container = renderInto(
            <ProtectedSessionStatusWidget
                launcherNote={buildNote({ title: "Protected session", type: "launcher" })} />);
        expect(container.querySelector("button")?.classList.contains("bx-check-shield"))
            .toBe(true);
    });

    it("enters the protected session, and leaves it once it has started", async () => {
        const isAvailable = vi.spyOn(protectedSessionHolder, "isProtectedSessionAvailable")
            .mockReturnValue(false);
        const host = new Component();
        const triggerCommand = vi.spyOn(host, "triggerCommand").mockReturnValue(undefined);
        const launcherNote = buildNote({ title: "Protected session", type: "launcher" });
        let container: HTMLElement | undefined;
        act(() => {
            container = renderInto(
                <ParentComponent.Provider value={host}>
                    <ProtectedSessionStatusWidget launcherNote={launcherNote} />
                </ParentComponent.Provider>);
        });
        const click = () => {
            const button = container?.querySelector("button");
            act(() => button?.click());
            return button?.classList.contains("bx-check-shield");
        };

        expect(click()).toBe(false);
        expect(triggerCommand.mock.lastCall?.[0]).toBe("enterProtectedSession");

        isAvailable.mockReturnValue(true);
        await act(async () => { await host.handleEvent("protectedSessionStarted", {}); });
        expect(click()).toBe(true);
        expect(triggerCommand.mock.lastCall?.[0]).toBe("leaveProtectedSession");
        expect(triggerCommand).toHaveBeenCalledTimes(2);
    });
});
