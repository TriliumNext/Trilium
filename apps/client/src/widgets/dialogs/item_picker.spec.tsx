import { Modal, type Tooltip } from "bootstrap";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import Component from "../../components/component";
import DialogBelow from "../react/Modal";
import { suspendModalFocusTraps } from "../react/modal_focustrap";
import { registerOpenPopup } from "../react/open_popups";
import { ParentComponent } from "../react/react_utils";
import ItemPickerDialog, {
    type ItemPickerOptions, ItemPickerPopup, type PickerItem
} from "./item_picker";

const mocks = vi.hoisted(() => ({
    /** Every tooltip `useStaticTooltip` attached, so a test can ask one for its title. */
    tooltips: [] as { element: Element, config: Partial<Tooltip.Options> }[],
    /** Restores the focus traps that `suspendModalFocusTraps()` suspended. */
    restoreFocusTraps: vi.fn()
}));

// i18next is never initialised under test, so the built-in title and placeholder are undefined.
vi.mock("../../services/i18n", () => ({
    t: (key: string) => key
}));

vi.mock("../react/modal_focustrap", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../react/modal_focustrap")>()),
    suspendModalFocusTraps: vi.fn(() => mocks.restoreFocusTraps)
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

/** The states of a task, one of which has everything that an item can show. */
const CHOICES: PickerItem[] = [
    {
        key: "done", caption: "Done", icon: "bx bx-check-circle", iconClassName: "color-green",
        detail: "Ends the series\nDismisses two notifications"
    },
    { key: "doing", caption: "Doing", isCurrent: true }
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
        // Takes the focus trap of a dialog left open off the page.
        const modal = dialog();
        if (modal) {
            Modal.getInstance(modal)?.dispose();
        }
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

    it("closes the open popups", async () => {
        // An open popup, such as the panel of the bell where Snooze was pressed on a phone.
        const closePopup = vi.fn();
        const unregister = registerOpenPopup(closePopup);
        await open({ items: GROUPS });
        unregister();

        expect(closePopup).toHaveBeenCalledOnce();
        expect(captions()).toEqual([ "Apple", "Apricot", "Hammer", "Plane" ]);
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
        const isPrevented = async (key: string) => {
            const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
            await act(async () => {
                item("Plane")?.dispatchEvent(e);
            });
            return e.defaultPrevented;
        };
        // Space would also scroll the dialog.
        for (const key of [ "Enter", " " ]) {
            await open({ items: GROUPS });
            expect(await isPrevented("a")).toBe(false);
            expect(await isPrevented(key)).toBe(true);
            await close();
        }

        expect(picked).toEqual([ GROUPS[1].items[1], GROUPS[1].items[1] ]);

        // The press that opened the picker is still held.
        await open({ items: GROUPS });
        for (const key of [ "Enter", " " ]) {
            const held = new KeyboardEvent("keydown",
                { key, repeat: true, bubbles: true, cancelable: true });
            await act(async () => {
                item("Apple")?.dispatchEvent(held);
            });
            expect(held.defaultPrevented).toBe(true);
        }
        expect(picked).toHaveLength(2);
        expect(captionsIn(dialog())).toContain("Apple");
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

    it("shows each item as a button with a second line for its detail, an icon in its own color "
        + "and a check on the current one", async () => {
        await open({ isSearchable: false, items: CHOICES });

        const done = item("Done");
        const doing = item("Doing");
        expect([ done, doing ].map((choice) => choice?.getAttribute("role")))
            .toEqual([ "button", "button" ]);
        expect([ ...done?.querySelectorAll(".item-picker-detail") ?? [] ]
            .map(({ textContent }) => textContent))
            .toEqual([ "Ends the series", "Dismisses two notifications" ]);
        expect(doing?.querySelector(".item-picker-detail")).toBeNull();
        expect(done?.querySelector(".bx-check-circle")?.classList).toContain("color-green");

        expect(done?.getAttribute("aria-current")).toBeNull();
        expect(done?.querySelector(".item-picker-check")).toBeNull();
        expect(doing?.getAttribute("aria-current")).toBe("true");
        expect(doing?.querySelector(".item-picker-check")).not.toBeNull();
        // No search folds the rows, so their texts can take several lines.
        expect([ done, doing ].map((choice) => choice?.classList.contains("item-picker-wrapping")))
            .toEqual([ true, true ]);
        await close();

        await open({ items: CHOICES });
        expect([ item("Done"), item("Doing") ]
            .map((choice) => choice?.classList.contains("item-picker-wrapping")))
            .toEqual([ true, false ]);
    });

    it("shows no detail for an empty one, or for data of a script under its name", async () => {
        const items = [
            { key: "one", caption: "One", detail: { hours: 2 } },
            { key: "two", caption: "Two", detail: "" }
        ];
        await open({ items: items as unknown as PickerItem[] });
        expect(captions()).toEqual([ "One", "Two" ]);
        expect(dialog()?.querySelector(".item-picker-detail")).toBeNull();
    });

    it("shows a description and a notice above the items, described by both", async () => {
        await open({
            title: "Mark as", description: "Pay the rent", notice: "The choices changed.",
            items: CHOICES
        });

        expect(describedBy(dialog())).toEqual([ "Pay the rent", "The choices changed." ]);
        const picker = dialog()?.querySelector(".item-picker");
        expect([ ...picker?.children ?? [] ].slice(0, 2).map(({ textContent }) => textContent))
            .toEqual([ "Pay the rent", "The choices changed." ]);
        expect(picker?.querySelector("[hidden]")).toBeNull();
        await close();

        await open({ items: CHOICES });
        expect(dialog()?.hasAttribute("aria-describedby")).toBe(false);
        expect(dialog()?.querySelector(".item-picker-description, .item-picker-notice")).toBeNull();
    });

    describe("searching", () => {
        /** Folded rather than unmounted, so the list collapses over what was filtered out. */
        it("folds away everything that does not match", async () => {
            await open({ items: GROUPS });

            await type("app");

            expect(standing()).toEqual([ "Apple" ]);
            expect(item("Hammer")?.className).toContain("item-picker-folded");
            // Out of reach for the keyboard and for assistive technology too.
            expect([ item("Apple"), item("Hammer") ].map((element) =>
                [ element?.tabIndex, element?.getAttribute("aria-hidden") ]))
                .toEqual([ [ 0, "false" ], [ -1, "true" ] ]);
            // The arrow keys of a dropdown move between these.
            expect([ ...dialog()?.querySelectorAll("[data-list-item]") ?? [] ])
                .toEqual([ item("Apple") ]);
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

        it("reads the captions alone, and not the details", async () => {
            await open({ items: CHOICES });

            await type("series");
            expect(standing()).toEqual([]);

            await type("don");
            expect(standing()).toEqual([ "Done" ]);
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

    it("shows a request that comes while it is open, and answers the one before", async () => {
        await open({ items: GROUPS });
        await shown();
        await type("ham");
        await open({ items: CHOICES });
        expect(picked).toEqual([ null ]);
        expect(standing()).toEqual([ "Done", "Doing" ]);
        expect(document.activeElement).toBe(searchField());

        await act(async () => { item("Doing")?.click(); });
        await close();
        expect(picked).toEqual([ null, CHOICES[1] ]);
    });

    it("shows the last request that comes while it closes, once it has closed", async () => {
        const leave: [ string, () => void, PickerItem | null ][] = [
            [ "a pick", () => item("Hammer")?.click(), GROUPS[1].items[0] ],
            [ "its X", () => dialog()?.querySelector<HTMLElement>(".btn-close")?.click(), null ]
        ];
        for (const [ name, press, answer ] of leave) {
            picked.length = 0;
            await open({ items: GROUPS });
            await settle();
            expect(isOpen(), name).toBe(true);

            // One comes before the dialog starts to close, and one while it fades.
            await act(async () => {
                press();
                await request({ title: "Dropped", items: GROUPS });
            });
            await open({ title: "Last", items: CHOICES });
            expect(picked, name).toEqual([ null ]);
            await settle();
            expect(picked, name).toEqual([ null, answer ]);
            await settle();
            expect(isOpen(), name).toBe(true);
            expect(dialog()?.querySelector(".modal-title")?.textContent, name).toBe("Last");
            expect(captions(), name).toEqual([ "Done", "Doing" ]);
            expect(document.activeElement, name).toBe(searchField());

            await act(async () => { item("Doing")?.click(); });
            await settle();
            expect(picked, name).toEqual([ null, answer, CHOICES[1] ]);
            expect(isOpen(), name).toBe(false);
            expect(document.querySelector(".modal-backdrop"), name).toBeNull();
        }
    });

    it("opens again for a request that its answer makes at once", async () => {
        const onAnswer = vi.fn(() => void request({ items: CHOICES }));
        await act(async () => {
            await host.handleEvent("showItemPickerDialog",
                { items: GROUPS, callback: onAnswer } as never);
        });
        await settle();
        await act(async () => { item("Hammer")?.click(); });
        await settle();
        await settle();

        expect(onAnswer).toHaveBeenCalledExactlyOnceWith(GROUPS[1].items[0]);
        expect(isOpen()).toBe(true);
        expect(captions()).toEqual([ "Done", "Doing" ]);
        expect(picked).toEqual([]);
    });

    it("gives the focus back to the button of a dialog below it, however it closes", async () => {
        const { suspendModalFocusTraps: suspend } = await vi.importActual<
            typeof import("../react/modal_focustrap")
        >("../react/modal_focustrap");
        vi.mocked(suspendModalFocusTraps).mockImplementation(suspend);
        const below = document.createElement("div");
        document.body.append(below);
        onTestFinished(() => {
            const modal = below.querySelector(".modal");
            if (modal) {
                Modal.getInstance(modal)?.dispose();
            }
            render(null, below);
            below.remove();
            vi.mocked(suspendModalFocusTraps).mockImplementation(() => mocks.restoreFocusTraps);
        });
        await act(async () => render(
            <DialogBelow className="dialog-below" size="lg" title="Languages" show
                onHidden={() => {}}>
                <button className="opener" />
            </DialogBelow>, below));
        await settle();
        const opener = below.querySelector<HTMLElement>(".opener");

        const leave: [ string, () => void ][] = [
            [ "a pick", () => item("Hammer")?.click() ],
            [ "its X", () => dialog()?.querySelector<HTMLElement>(".btn-close")?.click() ]
        ];
        for (const [ name, press ] of leave) {
            opener?.focus();
            await open({ items: GROUPS });
            await settle();
            expect(document.activeElement, name).toBe(searchField());
            await act(async () => press());
            await settle();
            expect(isOpen(), name).toBe(false);
            expect(document.activeElement, name).toBe(opener);
        }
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

    async function open(options: ItemPickerOptions) {
        await act(async () => {
            await request(options);
            await Promise.resolve();
        });
    }

    function request(options: ItemPickerOptions) {
        return host.handleEvent("showItemPickerDialog", {
            ...options,
            callback: (item: PickerItem | null) => picked.push(item)
        } as never);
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

    /** Lets Bootstrap end the transitions of the dialog, which then sends its events itself. */
    async function settle() {
        await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    }

    function isOpen() {
        return dialog()?.classList.contains("show") && !!dialog()?.querySelector(".item-picker");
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

    function captions() {
        return captionsIn(dialog());
    }

    function standing() {
        return standingIn(dialog());
    }

    function item(caption: string) {
        return itemIn(dialog(), caption);
    }

    function headings() {
        return headingsIn(dialog());
    }

    // #endregion
});

describe("ItemPickerPopup", () => {
    let container: HTMLElement;
    let anchor: HTMLButtonElement;

    beforeEach(() => {
        container = document.createElement("div");
        anchor = document.createElement("button");
        document.body.append(container, anchor);
        // Floating UI reads the viewport from the root element's client size; happy-dom lays out
        // nothing.
        vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(1000);
        vi.spyOn(document.documentElement, "clientHeight", "get").mockReturnValue(800);
        vi.spyOn(anchor, "getBoundingClientRect")
            .mockReturnValue(DOMRect.fromRect({ x: 100, y: 50, width: 80, height: 30 }));
    });

    afterEach(() => {
        act(() => render(null, container));
        container.remove();
        anchor.remove();
        vi.restoreAllMocks();
    });

    it("offers the items in a dropdown below its anchor, its arrow pointing at it, and focuses "
        + "the first item of a list without search", async () => {
        const popup = await openPopup({ title: "Snooze for", items: GROUPS, isSearchable: false });

        expect(popup.classList).toContain("dropdown-menu");
        expect(popup.dataset.placement).toBe("bottom");
        expect(popup.querySelector(":scope > .tn-floating-arrow")).not.toBeNull();
        expect(popup.getAttribute("role")).toBe("dialog");
        expect(popup.getAttribute("aria-label")).toBe("Snooze for");
        expect(popup.classList.contains("item-picker-searchable")).toBe(false);
        expect(popup.classList.contains("item-picker-detailed")).toBe(false);
        expect(popup.querySelector("input")).toBeNull();
        expect(headingsIn(popup)).toEqual([ "Fruit", "Tools" ]);
        expect(captionsIn(popup)).toEqual([ "Apple", "Apricot", "Hammer", "Plane" ]);
        expect(document.activeElement).toBe(itemIn(popup, "Apple"));
    });

    it("moves between its rows with Down and Up", async () => {
        const popup = await openPopup({ items: GROUPS, isSearchable: false });
        const press = async (key: string) => {
            await act(async () => {
                document.activeElement?.dispatchEvent(new KeyboardEvent("keydown",
                    { key, bubbles: true, cancelable: true }));
            });
            return captionOf(document.activeElement as HTMLElement);
        };
        expect(await press("ArrowDown")).toBe("Apricot");
        expect(await press("ArrowDown")).toBe("Hammer");
        expect(await press("ArrowUp")).toBe("Apricot");
        expect(popup.contains(document.activeElement)).toBe(true);
    });

    it("closes with the item picked, giving the focus back to its anchor", async () => {
        const onClose = vi.fn();
        const popup = await openPopup({ items: GROUPS, isSearchable: false }, onClose);

        await act(async () => itemIn(popup, "Hammer")?.click());

        expect(onClose).toHaveBeenCalledExactlyOnceWith(GROUPS[1].items[0]);
        expect(document.activeElement).toBe(anchor);
    });

    it("closes with nothing on Escape or a press outside it, leaving a press on its anchor to "
        + "the anchor", async () => {
        const onClose = vi.fn();
        const popup = await openPopup({ items: GROUPS, isSearchable: false }, onClose);
        const pressOn = (target: Element) =>
            target.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));

        pressOn(anchor);
        pressOn(popup);
        expect(onClose).not.toHaveBeenCalled();

        popup.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        expect(onClose).toHaveBeenCalledExactlyOnceWith(null);

        pressOn(document.body);
        expect(onClose.mock.calls).toEqual([ [ null ], [ null ] ]);
    });

    it("suspends the focus traps of the modals under it while it is open", async () => {
        vi.mocked(suspendModalFocusTraps).mockClear();
        mocks.restoreFocusTraps.mockClear();
        await openPopup({ items: GROUPS, isSearchable: false });
        expect(suspendModalFocusTraps).toHaveBeenCalledExactlyOnceWith();
        expect(mocks.restoreFocusTraps).not.toHaveBeenCalled();

        act(() => render(null, container));
        expect(mocks.restoreFocusTraps).toHaveBeenCalledOnce();
    });

    it("shows a notice, and gives a description to assistive technology alone", async () => {
        const popup = await openPopup({
            title: "Mark as", description: "Pay the rent", notice: "The choices changed.",
            items: CHOICES, isSearchable: false
        });

        expect(describedBy(popup)).toEqual([ "Pay the rent", "The choices changed." ]);
        expect(popup.querySelector(".item-picker-description")?.hasAttribute("hidden")).toBe(true);
        expect(popup.querySelector(".item-picker-notice")?.hasAttribute("hidden")).toBe(false);
        expect(popup.classList).toContain("item-picker-detailed");
        expect(document.activeElement).toBe(itemIn(popup, "Done"));
    });

    it("is searchable by default, with the filter of the dialog", async () => {
        const popup = await openPopup({ items: GROUPS });
        const field = popup.querySelector<HTMLInputElement>(".settings-search-input");

        expect(popup.classList).toContain("item-picker-searchable");
        expect(field).not.toBeNull();
        expect(document.activeElement).toBe(field);

        await act(async () => {
            if (field) {
                field.value = "app";
                field.dispatchEvent(new Event("input", { bubbles: true }));
            }
        });
        await vi.waitFor(() => expect(standingIn(popup)).toEqual([ "Apple" ]));
    });

    /** Renders the popup and waits for it to be placed, which is when it shows. */
    async function openPopup(options: ItemPickerOptions, onClose = vi.fn()) {
        await act(async () => {
            render(<ItemPickerPopup anchor={anchor} options={options} onClose={onClose} />,
                container);
        });
        const popup = document.querySelector<HTMLElement>(".tn-popup.item-picker-popup");
        if (!popup) {
            throw new Error("The popup was not rendered.");
        }
        await vi.waitFor(() => expect(popup.style.visibility).toBe("visible"));
        return popup;
    }
});

/** The texts that describe `root` to assistive technology, in their order. */
function describedBy(root: Element | null) {
    return (root?.getAttribute("aria-describedby")?.split(" ") ?? [])
        .map((id) => document.getElementById(id)?.textContent);
}

function itemsIn(root: Element | null) {
    return [ ...(root?.querySelectorAll<HTMLElement>(".item-picker-item") ?? []) ];
}

function captionsIn(root: Element | null) {
    return itemsIn(root).map(captionOf);
}

/** The items still unfolded, which are the ones that can be picked. */
function standingIn(root: Element | null) {
    return itemsIn(root)
        .filter((element) => !element.className.includes("item-picker-folded"))
        .map(captionOf);
}

function itemIn(root: Element | null, caption: string) {
    return itemsIn(root).find((element) => captionOf(element) === caption);
}

function captionOf(element: HTMLElement) {
    return element.querySelector(".item-picker-caption")?.textContent;
}

function headingsIn(root: Element | null) {
    return [ ...(root?.querySelectorAll(".tn-card-heading") ?? []) ]
        .map((element) => element.textContent);
}
