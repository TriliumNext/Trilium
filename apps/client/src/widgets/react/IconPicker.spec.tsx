import { type FunctionComponent, render } from "preact";
import { act } from "preact/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Hoisted: a module in the import chain reads the device once as it loads (see ActionButton), which
// happens before a plain `const` here would have been initialized.
const isMobileMock = vi.hoisted(() => vi.fn(() => false));
// The button asks the device what it is at render time; mock it so both halves of the split can be
// rendered here, whichever machine the tests are run on.
vi.mock("../../services/utils", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../services/utils")>()),
    isMobile: () => isMobileMock(),
    isDesktop: () => !isMobileMock()
}));

// Raising the picker's dialog for real would need Bootstrap; what is asked of it is the point here.
const openDialogMock = vi.hoisted(() => vi.fn(async (dialog: JQuery<HTMLElement>, _closeActDialog?: boolean) => dialog));
vi.mock("../../services/dialog", () => ({ openDialog: openDialogMock }));

// The grid asks the server for every icon, and for which icons the tree already uses, to lead with
// those. Anything else asked of the server here is a module loading beside the picker, and wants a
// list back.
const iconUsageMock = vi.hoisted(() => ({} as Record<string, number>));
const iconRegistryMock = vi.hoisted(() => ({ sources: [] as { prefix: string, name: string, icon: string, icons: { id: string, terms?: string[] }[] }[] }));
vi.mock("../../services/server", () => ({
    default: {
        get: async (url: string) => {
            if (url === "other/icon-usage") return { iconClassToCountMap: iconUsageMock };
            if (url === "other/icon-registry") return iconRegistryMock;
            return [];
        }
    }
}));

// i18next is never initialised under test, so `t` echoes the key and the name it is given.
vi.mock("../../services/i18n", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../services/i18n")>()),
    t: (key: string, params?: { name?: string }) => (
        params?.name === undefined ? key : `${key}: ${params.name}`)
}));

// The grid is virtualized; a stub tells how many rows of icons it was handed.
vi.mock("react-window", () => ({
    Grid: ({ rowCount, columnCount, cellComponent: Cell, cellProps }: {
        rowCount: number; columnCount: number;
        cellComponent: FunctionComponent<Record<string, unknown>>;
        cellProps: Record<string, unknown>;
    }) => (
        <div className="icon-grid-stub" data-rows={rowCount}>
            {Array.from({ length: rowCount * columnCount }, (_, i) => (
                <Cell
                    key={i} rowIndex={Math.floor(i / columnCount)} columnIndex={i % columnCount}
                    style={{ left: i }} {...cellProps}
                />
            ))}
        </div>
    )
}));

import { renderInto } from "../../test/render";
import { preloadDropdownPopups } from "./Dropdown";
import IconPicker from "./IconPicker";
import { IconPickerButton } from "./IconPickerButton";
import { loadTooltips } from "./hooks/tooltip";

describe("IconPickerButton", () => {
    beforeEach(() => {
        // Opening builds the grid, which reads the installed packs off the page.
        glob.iconPacks = [];
    });

    /** Renders the button as the given device would see it. */
    function renderButton(mobile: boolean) {
        isMobileMock.mockReturnValue(mobile);
        return renderInto(
            <IconPickerButton icon="bx bx-star" title="Change this icon" onSelect={() => {}} />
        );
    }

    it("hangs the picker under the button on a desktop, and gives it a screen of its own on a phone", async () => {
        const desktop = renderButton(false);

        // The button stands where it was put; what it opens is a menu, which is neither built nor
        // handed to the page until it is opened.
        expect(desktop.querySelector(".note-icon-widget button.note-icon")).toBeTruthy();
        expect(document.body.querySelector(".modal.icon-switcher")).toBeNull();
        expect(document.body.querySelector(".dropdown-menu")).toBeNull();

        const mobile = renderButton(true);

        // A menu at the width of the picker is wider than a phone, so what opens there is the modal
        // the note's own icon is picked through, which the stylesheet gives the whole screen to.
        const mobileButton = mobile.querySelector<HTMLElement>(".note-icon-widget button.note-icon");
        expect(mobileButton).toBeTruthy();
        // The modal comes with the picker's module, which loads once the button is about to be
        // pressed, and is rendered from the first press.
        // Long enough for a modal that came with the button to have rendered.
        await act(async () => { await new Promise((resolve) => setTimeout(resolve, 200)); });
        expect(document.body.querySelector(".modal.icon-switcher")).toBeNull();
        act(() => { mobileButton?.dispatchEvent(new PointerEvent("pointerenter")); });
        act(() => { mobileButton?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
        await vi.waitFor(() => expect(document.body.querySelector(".modal.icon-switcher")).toBeTruthy());
        expect(document.body.querySelector(".dropdown-menu")).toBeNull();

    });

    /**
     * The button heads a note, and a title row is often a dialog's own header — the geo map's marker
     * sheet, the quick editor. A picker that closed the active dialog closed the one it was rendered
     * inside, taking itself down with it and leaving the backdrop over an empty page.
     */
    it("opens the picker on a phone without closing the dialog it stands in", async () => {
        const mobile = renderButton(true);
        openDialogMock.mockClear();

        const button = mobile.querySelector<HTMLElement>(".note-icon-widget button.note-icon");
        expect(button).toBeTruthy();
        act(() => {
            button?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        });

        await vi.waitFor(() => expect(openDialogMock).toHaveBeenCalledOnce());
        // The `closeActDialog` argument, which is what stands a dialog down to make room.
        expect(openDialogMock.mock.calls[0][1]).toBe(false);
    });
});

describe("IconPicker", () => {
    it("lists the icons the server returns, which `/bootstrap` leaves out", async () => {
        glob.iconPacks = [ { prefix: "bx", name: "Boxicons", icon: "bx bx-box" } ];
        iconRegistryMock.sources = [ {
            prefix: "bx", name: "Boxicons", icon: "bx bx-box",
            icons: [ { id: "bx bx-star", terms: [ "star" ] }, { id: "bx bx-heart", terms: [ "heart" ] } ]
        } ];

        const picker = renderInto(<IconPicker columnCount={1} onSelect={() => {}} />);
        expect(picker.querySelector(".no-results")).not.toBeNull();
        await vi.waitFor(() => expect(picker.querySelector(".icon-grid-stub")?.getAttribute("data-rows")).toBe("2"));
        iconRegistryMock.sources = [];
    });

    it("finds an icon whose terms are written with capitals, whatever the case of the search", async () => {
        glob.iconPacks = [ { prefix: "sh", name: "selfh.st", icon: "sh sh-proxmox" } ];
        iconRegistryMock.sources = [ {
            prefix: "sh", name: "selfh.st", icon: "sh sh-proxmox",
            icons: [ { id: "sh sh-proxmox", terms: [ "Proxmox" ] }, { id: "sh sh-plex", terms: [ "Plex" ] } ]
        } ];

        const picker = renderInto(<IconPicker columnCount={1} onSelect={() => {}} />);
        await vi.waitFor(() => expect(picker.querySelector(".icon-grid-stub")?.getAttribute("data-rows")).toBe("2"));

        for (const query of [ "proxmox", "PROX" ]) {
            const input = picker.querySelector<HTMLInputElement>("input[name=icon-search]");
            await act(() => {
                if (input) input.value = query;
                input?.dispatchEvent(new Event("input", { bubbles: true }));
            });
            await vi.waitFor(() => expect(picker.querySelector(".icon-grid-stub")?.getAttribute("data-rows")).toBe("1"));
        }
        iconRegistryMock.sources = [];
    });

    it("picks the icon pressed, narrows the icons to one pack, and offers the way back",
        async () => {
        await preloadDropdownPopups();
        glob.iconPacks = [
            { prefix: "bx", name: "Boxicons", icon: "bx bx-box" },
            { prefix: "sh", name: "selfh.st", icon: "sh sh-plex" }
        ];
        iconRegistryMock.sources = [
            { ...glob.iconPacks[0], icons: [
                { id: "bx bx-star", terms: [ "star" ] }, { id: "bx bx-heart", terms: [ "heart" ] }
            ] },
            { ...glob.iconPacks[1], icons: [ { id: "sh sh-plex", terms: [ "Plex" ] } ] }
        ];
        const onSelect = vi.fn();
        const onReset = vi.fn();

        for (const mobile of [ false, true ]) {
            onReset.mockClear();
            isMobileMock.mockReturnValue(mobile);
            const picker = renderInto(
                <IconPicker
                    columnCount={2} onSelect={onSelect} onReset={onReset} resetText="None"
                />);
            const icons = () => [ ...picker.querySelectorAll(".icon-list .tn-icon") ]
                .map((icon) => icon.className);
            await vi.waitFor(() => expect(icons()).toHaveLength(3));

            onSelect.mockClear();
            act(() => picker.querySelector<HTMLElement>(".bx-heart")?.click());
            act(() => picker.querySelector<HTMLElement>(".icon-grid-stub")?.click());
            expect(onSelect.mock.calls).toEqual([ [ "bx bx-heart" ] ]);

            const toggle = picker.querySelector<HTMLElement>(".filter-row .dropdown-toggle, " +
                ".filter-row .dropdown button");
            /** Presses the row of the menu at `index`, opening the menu before. */
            const pressRow = async (index: number) => {
                act(() => {
                    toggle?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
                    toggle?.click();
                });
                const rows = await vi.waitFor(() => {
                    const items = document
                        .querySelectorAll<HTMLElement>(".tn-popup .dropdown-item");
                    expect(items.length).toBeGreaterThan(2);
                    return [ ...items ];
                });
                await act(async () => rows.at(index)?.click());
            };

            await pressRow(-1);
            expect(icons()).toEqual([ "sh sh-plex tn-icon" ]);
            // The rows of the default pack and of every pack come before the others.
            await pressRow(-2);
            expect(icons()).toEqual([ "bx bx-star tn-icon", "bx bx-heart tn-icon" ]);
            await pressRow(-3);
            expect(icons()).toHaveLength(3);

            if (mobile) {
                await pressRow(0);
            } else {
                act(() => picker.querySelector<HTMLElement>(".filter-row .bx-reset")?.click());
            }
            expect(onReset, String(mobile)).toHaveBeenCalledOnce();
        }
        isMobileMock.mockReturnValue(false);
        iconRegistryMock.sources = [];
    });

    it("leads with the icons used most, and names each in a tooltip", async () => {
        glob.iconPacks = [ { prefix: "bx", name: "Boxicons", icon: "bx bx-box" } ];
        iconRegistryMock.sources = [ {
            ...glob.iconPacks[0], icons: [
                { id: "bx bx-star", terms: [ "star" ] },
                { id: "bx bx-plain" },
                { id: "bx bx-heart", terms: [ "heart", "love" ] }
            ]
        } ];
        Object.assign(iconUsageMock, { "bx bx-heart": 5, "bx bx-plain": 2 });
        await loadTooltips();

        const picker = renderInto(<IconPicker columnCount={3} onSelect={() => {}} />);
        const icons = () => [ ...picker.querySelectorAll<HTMLElement>(".icon-list .tn-icon") ];
        await vi.waitFor(() => expect(icons()).toHaveLength(3));
        expect(icons().map((icon) => icon.title)).toEqual(
            [ "heart", "bx bx-plain", "star" ].map((name) => `note_icon.icon_tooltip: ${name}`));

        act(() => { icons()[0].dispatchEvent(new MouseEvent("mouseover", { bubbles: true })); });
        await vi.waitFor(() => expect(document.querySelector(".tooltip-inner")?.textContent)
            .toBe("note_icon.icon_tooltip: heart"));

        act(() => render(null, picker));
        expect(document.querySelector(".tooltip")).toBeNull();
        for (const icon of Object.keys(iconUsageMock)) delete iconUsageMock[icon];
        iconRegistryMock.sources = [];
    });

    it("offers the default icon as the way back, unless the host names another", async () => {
        await preloadDropdownPopups();
        const labels = async (props: { resetText?: string }) => {
            isMobileMock.mockReturnValue(true);
            const picker = renderInto(
                <IconPicker columnCount={1} onSelect={() => {}} onReset={() => {}} {...props} />);
            act(() => picker.querySelector<HTMLElement>(".filter-row button")?.click());
            const row = await vi.waitFor(() => {
                const found = document.querySelector(".tn-popup .dropdown-item");
                if (!found) throw new Error("The menu is not open yet.");
                return found.textContent?.trim();
            });
            act(() => render(null, picker));
            isMobileMock.mockReturnValue(false);
            return row;
        };
        expect(await labels({})).toBe("note_icon.reset-default");
        expect(await labels({ resetText: "None" })).toBe("None");
    });

    it("gives an icon more room on a phone, for a finger to press", async () => {
        const sizeOn = async (mobile: boolean) => {
            isMobileMock.mockReturnValue(mobile);
            vi.resetModules();
            return (await import("./IconPicker")).ICON_SIZE;
        };
        const onPhone = await sizeOn(true);
        expect(onPhone).toBeGreaterThan(await sizeOn(false));
    });

    it("draws the compact grid smaller than the one a note's icon is picked from", () => {
        glob.iconPacks = [];

        const regular = renderInto(<IconPicker columnCount={9} onSelect={() => {}} />);
        const compact = renderInto(<IconPicker columnCount={9} compact onSelect={() => {}} />);

        const regularList = regular.querySelector<HTMLElement>(".icon-picker:not(.compact) .icon-list");
        const compactList = compact.querySelector<HTMLElement>(".icon-picker.compact .icon-list");
        expect(regularList).toBeTruthy();
        expect(compactList).toBeTruthy();

        // Nine columns of the compact cell, plus 10px and the inset the stylesheet sets.
        expect(compactList?.style.width).toBe("calc(370px + var(--icon-list-inset))");
        // Eight rows and a quarter, the quarter being what tells the reader there is more below.
        expect(compactList?.style.height).toBe("330px");

        // The regular grid keeps the height the stylesheet gives it, which follows the screen.
        expect(regularList?.style.width).toBe("calc(442px + var(--icon-list-inset))");
        expect(regularList?.style.height).toBe("");
    });
});
