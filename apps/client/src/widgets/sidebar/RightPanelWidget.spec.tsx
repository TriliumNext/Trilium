import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import options from "../../services/options";
import server from "../../services/server";
import { FilterProvider } from "../react/filter";
import { OutlineResults, OutlineResultsContext } from "./outline_filter";
import RightPanelWidget, { CollapsibleWidgets } from "./RightPanelWidget";

describe("RightPanelWidget", () => {
    let container: HTMLElement;

    beforeEach(() => {
        // Both widgets below are remembered as collapsed, which only one of them is free to honour.
        options.set("rightPaneCollapsedItems", JSON.stringify([ "solitary", "shared" ]));
        server.put = vi.fn(async () => ({})) as typeof server.put;
        container = document.createElement("div");
        document.body.appendChild(container);
    });

    afterEach(() => {
        render(null, container);
        container.remove();
    });

    it("offers no collapsing when it is the only widget of its tab, remembered collapse and all", async () => {
        await act(async () => render(
            <CollapsibleWidgets.Provider value={false}>
                <RightPanelWidget id="solitary" title="Attributes">the body</RightPanelWidget>
            </CollapsibleWidgets.Provider>, container));

        expect(container.querySelector(".card-header > .icon-action")).toBeNull();
        expect(container.querySelector(".card")?.className).toContain("not-collapsible");
        // Expanded despite being remembered as collapsed: with no chevron there is no way back.
        expect(container.querySelector(".card-body")?.textContent).toBe("the body");

        // And its header is not something to press.
        await act(async () => container.querySelector<HTMLElement>(".card-header")?.click());
        expect(container.querySelector(".card-body")).not.toBeNull();
    });

    it("collapses, and expands again, on a press of its header when it shares its tab", async () => {
        await act(async () => render(
            <CollapsibleWidgets.Provider value={true}>
                <RightPanelWidget id="shared" title="Table of Contents">the body</RightPanelWidget>
            </CollapsibleWidgets.Provider>, container));

        // Starts collapsed, as it was remembered.
        expect(container.querySelector(".card")?.className).toContain("collapsed");
        expect(container.querySelector(".card-body")).toBeNull();
        expect(container.querySelector(".card-header > .icon-action")).not.toBeNull();

        await act(async () => container.querySelector<HTMLElement>(".card-header")?.click());
        expect(container.querySelector(".card")?.className).not.toContain("collapsed");
        expect(container.querySelector(".card-body")?.textContent).toBe("the body");

        await act(async () => container.querySelector<HTMLElement>(".card-header")?.click());
        expect(container.querySelector(".card-body")).toBeNull();
    });

    it("hides the body of a widget kept mounted when collapsed, state and all", async () => {
        await act(async () => render(
            <CollapsibleWidgets.Provider value={true}>
                <RightPanelWidget id="shared" title="Chat" keepMounted><input /></RightPanelWidget>
            </CollapsibleWidgets.Provider>, container));
        const body = () => container.querySelector<HTMLElement>(".card-body");
        const input = container.querySelector("input");
        expect(input).not.toBeNull();
        expect(body()?.style.display).toBe("none");

        await act(async () => container.querySelector<HTMLElement>(".card-header")?.click());
        expect(body()?.style.display).toBe("");
        expect(container.querySelector("input")).toBe(input);
    });
});

describe("RightPanelWidget while filtering", () => {
    let container: HTMLElement;
    let store: OutlineResults;

    beforeEach(() => {
        options.set("rightPaneCollapsedItems", JSON.stringify([ "closed" ]));
        server.put = vi.fn(async () => ({})) as typeof server.put;
        store = new OutlineResults();
        container = document.createElement("div");
        document.body.appendChild(container);
    });

    afterEach(() => {
        render(null, container);
        container.remove();
    });

    async function renderCards(query: string) {
        await act(async () => render(
            <FilterProvider query={query}>
                <OutlineResultsContext.Provider value={store}>
                    <RightPanelWidget id="closed" title="Closed">closed body</RightPanelWidget>
                    <RightPanelWidget id="open" title="Open">open body</RightPanelWidget>
                </OutlineResultsContext.Provider>
            </FilterProvider>, container));
    }
    const card = (id: string) => container.querySelector(`#${id}`);
    const isFilteredOut = (id: string) => !!card(id)?.classList.contains("right-pane-filtered-out");

    it("leaves a collapsed card as it is, and hides an open one without results", async () => {
        await renderCards("budget");
        expect(card("closed")?.className).toContain("collapsed");
        expect(card("closed")?.querySelector(".card-header > .icon-action")).not.toBeNull();
        expect(isFilteredOut("closed")).toBe(false);
        // An open card whose section has not reported is hidden.
        expect(isFilteredOut("open")).toBe(true);

        await act(async () => store.report("open", {}, { status: "ready", count: 0 }));
        expect(isFilteredOut("open")).toBe(true);
        await act(async () => store.report("closed", {}, { status: "ready", count: 0 }));
        expect(isFilteredOut("closed")).toBe(false);

        await renderCards("");
        expect(isFilteredOut("open")).toBe(false);
        expect(server.put).not.toHaveBeenCalled();
    });

    it("keeps a card opened under the current filter, and saves the opening", async () => {
        await renderCards("budget");

        await act(async () => {
            container.querySelector<HTMLElement>("#closed .card-header")?.click();
        });
        expect(card("closed")?.className).not.toContain("collapsed");
        expect(isFilteredOut("closed")).toBe(false);
        expect(card("closed")?.querySelector(".no-items")).not.toBeNull();
        expect(server.put).toHaveBeenCalledWith(
            "options", { rightPaneCollapsedItems: JSON.stringify([]) });

        await renderCards("budge");
        expect(isFilteredOut("closed")).toBe(true);
    });
});
