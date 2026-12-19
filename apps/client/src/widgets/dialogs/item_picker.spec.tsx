import type { Tooltip } from "bootstrap";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import Component from "../../components/component";
import { ParentComponent } from "../react/react_utils";
import ItemPickerDialog, { type ItemPickerDialogOptions, type PickerItem } from "./item_picker";

const mocks = vi.hoisted(() => ({
    /** Every tooltip `useStaticTooltip` attached, so a test can ask one for its title. */
    tooltips: [] as { element: Element, config: Partial<Tooltip.Options> }[]
}));

// i18next is never initialised under test, so the built-in title and placeholder are undefined.
vi.mock("../../services/i18n", () => ({
    t: (key: string) => key
}));

// Attaches from an effect with the real hook's dependencies, so an element that is not rendered
// yet when the effect runs gets no tooltip, as in the app.
vi.mock("../react/hooks/tooltip", async (importOriginal) => {
    const { useEffect } = await import("preact/hooks");
    return {
        ...(await importOriginal<typeof import("../react/hooks/tooltip")>()),
        useStaticTooltip: (ref: { current: Element | null }, config?: Partial<Tooltip.Options>) => {
            useEffect(() => {
                if (ref.current && config) {
                    mocks.tooltips.push({ element: ref.current, config });
                }
            }, [ ref, config ]);
        }
    };
});

const GROUPS = [
    {
        key: "fruit",
        groupHeader: "Fruit",
        items: [
            { key: "apple", caption: "Apple", icon: "bx bx-leaf" },
            { key: "apricot", caption: "Apricot" }
        ]
    },
    {
        key: "tools",
        groupHeader: "Tools",
        items: [
            { key: "hammer", caption: "Hammer" },
            { key: "plane", caption: "Plane" }
        ]
    }
];

describe("ItemPickerDialog", () => {
    let container: HTMLElement;
    let host: Component;
    let picked: (PickerItem | null)[];

    beforeEach(() => {
        vi.useFakeTimers();
        picked = [];
        container = document.createElement("div");
        document.body.appendChild(container);
        host = new Component();

        act(() => {
            render(
                <ParentComponent.Provider value={host}>
                    <ItemPickerDialog />
                </ParentComponent.Provider>,
                container);
        });
    });

    afterEach(() => {
        vi.useRealTimers();
        render(null, container);
        container.remove();
    });

    it("draws a card for each group, with an item for each of its entries", async () => {
        await open({ title: "Pick one", items: GROUPS });

        expect(headings()).toEqual([ "Fruit", "Tools" ]);
        expect(captions()).toEqual([ "Apple", "Apricot", "Hammer", "Plane" ]);
        expect(dialog()?.querySelector(".modal-title")?.textContent).toContain("Pick one");
        // Only some entries carry an icon.
        expect(item("Apple")?.querySelector(".bx-leaf")).not.toBeNull();
    });

    /** A plain list becomes one group with no heading. */
    it("takes a list of items as readily as groups of them", async () => {
        await open({ items: [ { key: "one", caption: "One" }, { key: "two", caption: "Two" } ] });

        expect(captions()).toEqual([ "One", "Two" ]);
        expect(headings()).toEqual([]);
    });

    it("answers with what was picked, and closes", async () => {
        await open({ items: GROUPS });

        await act(async () => { item("Hammer")?.click(); });
        await close();

        expect(picked).toEqual([ GROUPS[1].items[0] ]);
    });

    it("answers with nothing where the reader backed out", async () => {
        await open({ items: GROUPS });
        await close();

        expect(picked).toEqual([ null ]);
    });

    it("picks with the keyboard as well as with a press", async () => {
        await open({ items: GROUPS });

        await act(async () => {
            item("Plane")?.dispatchEvent(
                new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
        });
        await close();

        expect(picked).toEqual([ GROUPS[1].items[1] ]);
    });

    it("shows the tooltip of an item that has one", async () => {
        await open({ items: [
            { key: "one", caption: "One", tooltip: "<strong>First</strong>" },
            { key: "two", caption: "Two" }
        ] });

        const one = item("One");
        const config = mocks.tooltips.find(({ element, config: candidate }) =>
            one && element.contains(one)
            && typeof candidate.selector === "string" && one.matches(candidate.selector))?.config;
        expect(config).toBeDefined();
        expect(item("Two")?.matches(String(config?.selector))).toBe(false);

        const title = config?.title;
        expect(typeof title === "function" && one ? title.call(one) : undefined)
            .toBe("<strong>First</strong>");
        expect(config?.html).toBe(true);
    });

    describe("searching", () => {
        /** Folded rather than unmounted, so the list collapses over what was filtered out. */
        it("folds away everything that does not match", async () => {
            await open({ items: GROUPS });

            await type("app");

            expect(standing()).toEqual([ "Apple" ]);
            expect(item("Hammer")?.className).toContain("item-picker-folded");
            // Still rendered, so the collapse can be animated.
            expect(captions()).toEqual([ "Apple", "Apricot", "Hammer", "Plane" ]);
        });

        it("marks what was typed wherever it stands in the caption", async () => {
            await open({ items: GROUPS });

            await type("mm");

            const marked = item("Hammer")?.querySelectorAll("mark");
            expect([ ...marked ?? [] ].map((mark) => mark.textContent)).toEqual([ "mm" ]);
            // What the query does not match keeps its plain caption.
            expect(item("Hammer")?.textContent).toBe("Hammer");
        });

        it("shows a whole group asked for by its own name", async () => {
            await open({ items: GROUPS });

            await type("tools");

            expect(standing()).toEqual([ "Hammer", "Plane" ]);
        });

        it("leaves everything standing once the field is emptied again", async () => {
            await open({ items: GROUPS });

            await type("app");
            expect(standing()).toEqual([ "Apple" ]);

            await type("");
            expect(standing()).toEqual([ "Apple", "Apricot", "Hammer", "Plane" ]);
            expect(item("Apple")?.querySelectorAll("mark").length).toBe(0);
        });

        /** The settings search field, clear button and all. */
        it("is searched through the app's own search field", async () => {
            await open({ items: GROUPS });

            await shown();
            expect(document.activeElement).toBe(searchField());
            expect(dialog()?.querySelector(".settings-search-icon")).not.toBeNull();
            expect(dialog()?.querySelector(".settings-search-clear")).toBeNull();

            await type("app");
            expect(standing()).toEqual([ "Apple" ]);

            const clear = dialog()?.querySelector<HTMLElement>(".settings-search-clear");
            expect(clear).not.toBeNull();
            await act(async () => { clear?.click(); await Promise.resolve(); });
            await act(async () => { vi.advanceTimersByTime(300); await Promise.resolve(); });

            expect(standing()).toEqual([ "Apple", "Apricot", "Hammer", "Plane" ]);
        });

        /**
         * The empty state is rendered over the list and shown by CSS once every item is folded,
         * which is the condition asserted here.
         */
        it("leaves nothing standing when nothing matches at all", async () => {
            await open({ items: GROUPS });

            await type("zzz");

            expect(standing()).toEqual([]);
            const empty = dialog()?.querySelector(".item-picker-empty");
            expect(empty?.previousElementSibling?.className).toContain("item-picker-groups");
        });
    });

    /** The class keeps a searchable picker at one height while its list folds. */
    it("leaves the search field out when it is not searchable, and focuses the first item instead, "
        + "until a searchable picker opens again", async () => {
        await open({ items: GROUPS, isSearchable: false });

        expect(searchField()).toBeNull();
        expect(captions()).toEqual([ "Apple", "Apricot", "Hammer", "Plane" ]);
        expect(dialog()?.classList.contains("item-picker-searchable")).toBe(false);
        await shown();
        expect(document.activeElement).toBe(item("Apple"));

        await act(async () => { item("Plane")?.click(); });
        await close();
        expect(picked).toEqual([ GROUPS[1].items[1] ]);

        await open({ items: GROUPS });
        expect(searchField()).not.toBeNull();
        expect(dialog()?.classList.contains("item-picker-searchable")).toBe(true);
    });

    // #region The dialog, and what the test does to it

    async function open(options: Omit<ItemPickerDialogOptions, "callback">) {
        await act(async () => {
            await host.handleEvent("showItemPickerDialog", {
                ...options,
                callback: (item: PickerItem | null) => picked.push(item)
            } as never);
            await Promise.resolve();
        });
    }

    /** Bootstrap fires this once the dialog has opened; the test sends it instead. */
    async function shown() {
        await act(async () => {
            dialog()?.dispatchEvent(new Event("shown.bs.modal", { bubbles: true }));
            await Promise.resolve();
        });
    }

    /** Bootstrap fires this when the dialog closes; the test sends it instead. */
    async function close() {
        await act(async () => {
            dialog()?.dispatchEvent(new Event("hidden.bs.modal", { bubbles: true }));
            await Promise.resolve();
        });
    }

    async function type(query: string) {
        const field = searchField();
        await act(async () => {
            if (field) {
                field.value = query;
                field.dispatchEvent(new Event("input", { bubbles: true }));
            }
            await Promise.resolve();
        });

        // The debounce settles before the list is filtered.
        await act(async () => { vi.advanceTimersByTime(300); await Promise.resolve(); });
    }

    function dialog() {
        return document.querySelector<HTMLElement>(".modal.item-picker-dialog");
    }

    function searchField() {
        return dialog()?.querySelector<HTMLInputElement>(".settings-search-input") ?? null;
    }

    function items() {
        return [ ...(dialog()?.querySelectorAll<HTMLElement>(".item-picker-item") ?? []) ];
    }

    function captions() {
        return items().map((element) => element.textContent);
    }

    /** The items still unfolded, which are the ones that can be picked. */
    function standing() {
        return items()
            .filter((element) => !element.className.includes("item-picker-folded"))
            .map((element) => element.textContent);
    }

    function item(caption: string) {
        return items().find((element) => element.textContent === caption);
    }

    function headings() {
        return [ ...(dialog()?.querySelectorAll(".tn-card-heading") ?? []) ]
            .map((element) => element.textContent);
    }

    // #endregion
});
