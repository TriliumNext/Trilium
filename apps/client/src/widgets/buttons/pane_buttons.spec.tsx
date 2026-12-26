import type { VNode } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";

import appContext from "../../components/app_context";
import type NoteContext from "../../components/note_context";
import type TabManager from "../../components/tab_manager";
import options from "../../services/options";
import { renderInto } from "../../test/render";
import BasicWidget from "../basic_widget";
import { NoteContextContext, ParentComponent } from "../react/react_utils";
import ClosePaneButton from "./close_pane_button";
import CreatePaneButton from "./create_pane_button";
import MovePaneButton from "./move_pane_button";
import RightPaneToggle from "./right_pane_toggle";

vi.mock("../../services/i18n", () => ({ t: (key: string) => key }));

/** The panes of the tab row, with the splits after their main pane. */
let panes: NoteContext[];
let host: BasicWidget;
let triggerCommand: MockInstance<BasicWidget["triggerCommand"]>;

beforeEach(() => {
    panes = [ pane("main"), pane("split", "main"), pane("last", "main"), pane("lone") ];
    vi.spyOn(appContext, "tabManager", "get").mockReturnValue(
        { get noteContexts() { return panes; } } as unknown as TabManager);
    host = new BasicWidget();
    host.$widget = $("<div>");
    triggerCommand = vi.spyOn(host, "triggerCommand").mockReturnValue(undefined);
});

afterEach(() => {
    document.body.replaceChildren();
    vi.restoreAllMocks();
});

describe("the buttons of a pane", () => {
    it("close a pane of a split tab, unless it is pinned or the only one", async () => {
        const isShownIn = async (ntxId: string) =>
            isShown(await renderIn(ntxId, <ClosePaneButton />));
        expect(await isShownIn("main")).toBe(true);
        expect(await isShownIn("split")).toBe(true);
        expect(await isShownIn("lone")).toBe(false);
        contextOf("main").pinned = true;
        expect(await isShownIn("main")).toBe(false);
        expect(await isShownIn("split")).toBe(true);
    });

    it("follow the panes that open, close or become pinned", async () => {
        const close = await renderIn("main", <ClosePaneButton />);
        const moveRight = await renderIn("split", <MovePaneButton direction="right" />);
        expect([ isShown(close), isShown(moveRight) ]).toEqual([ true, true ]);

        panes = panes.filter(({ ntxId }) => ntxId !== "last");
        await emit("noteContextRemoved");
        expect([ isShown(close), isShown(moveRight) ]).toEqual([ true, false ]);
        panes = panes.filter(({ ntxId }) => ntxId !== "split");
        await emit("noteContextRemoved");
        expect(isShown(close)).toBe(false);

        panes = [ contextOf("main"), pane("split", "main"), pane("new", "main") ];
        await emit("newNoteContextCreated");
        expect([ isShown(close), isShown(moveRight) ]).toEqual([ true, true ]);
        contextOf("main").pinned = true;
        await emit("tabPinStateChanged");
        expect(isShown(close)).toBe(false);
    });

    it("move a pane only within its tab", async () => {
        const directionsOf = async (ntxId: string) => [
            isShown(await renderIn(ntxId, <MovePaneButton direction="left" />)),
            isShown(await renderIn(ntxId, <MovePaneButton direction="right" />))
        ];
        expect(await directionsOf("main")).toEqual([ false, true ]);
        expect(await directionsOf("split")).toEqual([ true, true ]);
        expect(await directionsOf("last")).toEqual([ true, false ]);
        expect(await directionsOf("lone")).toEqual([ false, false ]);
    });

    it("act on the pane they are in, without activating it when they close or split it",
        async () => {
            const activate = vi.fn();
            const click = async (button: VNode) => {
                const element = await renderIn("split", button, activate);
                act(() => element.click());
                return triggerCommand.mock.lastCall;
            };
            expect(await click(<ClosePaneButton />))
                .toEqual([ "closeThisNoteSplit", { ntxId: "split" } ]);
            expect(await click(<CreatePaneButton />))
                .toEqual([ "openNewNoteSplit", { ntxId: "split" } ]);
            expect(activate).not.toHaveBeenCalled();

            expect(await click(<MovePaneButton direction="left" />))
                .toEqual([ "moveThisNoteSplit", { ntxId: "split", isMovingLeft: true } ]);
            expect(await click(<MovePaneButton direction="right" />))
                .toEqual([ "moveThisNoteSplit", { ntxId: "split", isMovingLeft: false } ]);
            expect(activate).toHaveBeenCalledTimes(2);
        });
});

describe("the toggle of the right pane", () => {
    it("tells whether the pane shows, from the option and then from each toggle", async () => {
        try {
            for (const isVisible of [ true, false ]) {
                options.load({ rightPaneVisible: String(isVisible) });
                const button = await renderIn("main", <RightPaneToggle />);
                const isCollapse = () => button.classList.contains("action-collapse");
                expect(isCollapse()).toBe(isVisible);
                act(() => button.click());
                expect(triggerCommand)
                    .toHaveBeenLastCalledWith("toggleRightPane", { ntxId: "main" });
                await act(async () => { await host.handleEvent("toggleRightPane", {}); });
                expect(isCollapse()).toBe(!isVisible);
                expect(button.classList.contains("action-expand")).toBe(isVisible);
            }
        } finally {
            options.load({});
        }
    });
});

function pane(ntxId: string, mainNtxId: string | null = null) {
    return { ntxId, mainNtxId, pinned: false } as unknown as NoteContext;
}

function contextOf(id: string) {
    const context = panes.find(({ ntxId }) => ntxId === id);
    if (!context) throw new Error(`No pane ${id}.`);
    return context;
}

/** Renders `button` in the pane `ntxId`, whose clicks call `onClick`. */
async function renderIn(ntxId: string, button: VNode, onClick = () => {}) {
    let container: HTMLElement | undefined;
    await act(async () => {
        container = renderInto(
            <ParentComponent.Provider value={host}>
                <NoteContextContext.Provider value={contextOf(ntxId)}>
                    {button}
                </NoteContextContext.Provider>
            </ParentComponent.Provider>
        );
    });
    // The pane is found from the element of the parent widget.
    const split = $("<div>").attr("data-ntx-id", ntxId).appendTo(document.body);
    split.append(host.$widget);
    container?.addEventListener("click", onClick);
    const element = container?.querySelector("button");
    if (!element) throw new Error("The button is not rendered.");
    return element;
}

function isShown(button: HTMLElement) {
    return !button.classList.contains("hidden-ext");
}

function emit(name: "noteContextRemoved" | "newNoteContextCreated" | "tabPinStateChanged") {
    return act(async () => { await host.handleEvent(name, {} as never); });
}
