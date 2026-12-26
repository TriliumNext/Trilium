import type { ElectronApi } from "@triliumnext/commons";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import Component from "../components/component";
import froca from "../services/froca";
import { buildNote } from "../test/easy-froca";
import { renderInto } from "../test/render";
import { ParentComponent } from "./react/react_utils";
import TabHistoryNavigationButtons from "./TabHistoryNavigationButtons";

const platform = vi.hoisted(() => ({ isElectron: false }));

vi.mock("../services/i18n", () => ({ t: (key: string) => key }));
vi.mock("../services/utils", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../services/utils")>()),
    isElectron: () => platform.isElectron
}));

describe("TabHistoryNavigationButtons", () => {
    beforeEach(() => {
        platform.isElectron = false;
        for (const id of [ "_lbBackInHistory", "_lbForwardInHistory" ]) {
            buildNote({ id, title: id, type: "launcher" });
        }
    });

    afterEach(() => {
        Reflect.deleteProperty(window, "electronApi");
        vi.restoreAllMocks();
    });

    it("go through the history, always enabled in a browser, which does not tell its state",
        async () => {
            const { back, forward, triggerCommand } = await renderButtons();
            expect([ back()?.disabled, forward()?.disabled ]).toEqual([ false, false ]);
            act(() => back()?.click());
            act(() => forward()?.click());
            expect(triggerCommand.mock.calls.map(([ name ]) => name))
                .toEqual([ "backInNoteHistory", "forwardInNoteHistory" ]);
        });

    it("follow the history of the window on desktop, until they are gone", async () => {
        platform.isElectron = true;
        const listeners = new Set<() => void>();
        let index = 0;
        const removeDidNavigateListeners = vi.fn(() => listeners.clear());
        window.electronApi = {
            navigation: {
                navigationCanGoBack: () => index > 0,
                navigationCanGoForward: () => index < 1,
                onDidNavigate: (listener: () => void) => listeners.add(listener),
                onDidNavigateInPage: (listener: () => void) => listeners.add(listener),
                removeDidNavigateListeners
            }
        } as unknown as ElectronApi;
        const { back, forward, unmount } = await renderButtons();
        expect([ back()?.disabled, forward()?.disabled ]).toEqual([ true, false ]);

        index = 1;
        act(() => { for (const listener of listeners) listener(); });
        expect([ back()?.disabled, forward()?.disabled ]).toEqual([ false, true ]);
        unmount();
        expect(removeDidNavigateListeners).toHaveBeenCalledOnce();
    });

    it("leave out a button that the launch bar already shows", async () => {
        buildNote({ id: "_lbVisibleLaunchers", title: "Visible", children: [
            { id: "_lbBackInHistory", title: "Back", type: "launcher" }
        ] });
        expect(froca.notes._lbBackInHistory.getParentNoteIds()).toContain("_lbVisibleLaunchers");
        const { back, forward } = await renderButtons();
        expect(back()).toBeNull();
        expect(forward()).not.toBeNull();
    });
});

async function renderButtons() {
    const parent = new Component();
    const triggerCommand = vi.spyOn(parent, "triggerCommand").mockReturnValue(undefined);
    const container = renderInto(null);
    await act(async () => render(
        <ParentComponent.Provider value={parent}>
            <TabHistoryNavigationButtons />
        </ParentComponent.Provider>,
        container
    ));
    const button = (icon: string) => () =>
        container.querySelector<HTMLButtonElement>(`button.${icon}`);
    return {
        triggerCommand,
        back: button("bx-left-arrow-alt"),
        forward: button("bx-right-arrow-alt"),
        unmount: () => act(() => render(null, container))
    };
}
