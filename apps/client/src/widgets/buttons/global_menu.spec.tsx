import { Tooltip } from "bootstrap";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Shared, mutable control state for the mocks below. `vi.hoisted` runs before the hoisted `vi.mock`
// factories, so they can safely reference it.
const ctrl = vi.hoisted(() => ({
    standalone: false, mobile: false, theme: "next", setTheme: vi.fn(), itemsLoaded: false
}));

// `isStandalone` is a const in the target, read here as a live getter so each scenario can flip the
// kind of client we are pretending to be.
vi.mock("../../services/utils", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../services/utils")>()),
    get isStandalone() {
        return ctrl.standalone;
    },
    isMobile: () => ctrl.mobile
}));

// The rows are read by their keys.
vi.mock("../../services/i18n", () => ({ t: (key: string) => key }));

vi.mock("../react/hooks/options", async (importOriginal) => {
    const original = await importOriginal<typeof import("../react/hooks/options")>();
    return {
        ...original,
        useTriliumOption: (...args: Parameters<typeof original.useTriliumOption>) => (args[0] === "theme"
            ? [ ctrl.theme, ctrl.setTheme ]
            : original.useTriliumOption(...args))
    };
});

vi.mock("./GlobalMenuItems", async (importOriginal) => {
    ctrl.itemsLoaded = true;
    return await importOriginal<typeof import("./GlobalMenuItems")>();
});

// Import AFTER the mocks (vi.mock is hoisted, but the import must resolve the mocked deps).
import type { UserTheme } from "@triliumnext/commons";

import type Component from "../../components/component";
import server from "../../services/server";
import { ParentComponent } from "../react/react_utils";
import GlobalMenu from "./global_menu";

let container: HTMLDivElement | undefined;

beforeEach(() => {
    ctrl.standalone = false;
    ctrl.mobile = false;
});

afterEach(() => {
    if (container) {
        render(null, container);
        container.remove();
        container = undefined;
    }
    vi.restoreAllMocks();
});

describe("GlobalMenu's rows", () => {
    it("load once the pointer enters the toggle, before the menu opens", async () => {
        vi.useRealTimers();
        container = document.body.appendChild(document.createElement("div"));
        await act(async () => {
            if (container) render(<GlobalMenu isHorizontalLayout />, container);
        });
        await act(async () => { await new Promise((resolve) => setTimeout(resolve)); });
        expect(ctrl.itemsLoaded).toBe(false);

        const toggle = container.querySelector<HTMLButtonElement>("button.global-menu-button");
        expect(toggle).not.toBeNull();
        toggle?.dispatchEvent(new PointerEvent("pointerenter"));
        await vi.waitFor(() => expect(ctrl.itemsLoaded).toBe(true));
    });

    it("shows the logo's tooltip beside a vertical launch bar", async () => {
        vi.useRealTimers();
        container = document.body.appendChild(document.createElement("div"));
        await act(async () => {
            if (container) render(<GlobalMenu isHorizontalLayout={false} />, container);
        });
        const logo = container.querySelector(".global-menu-button svg");
        expect(logo).not.toBeNull();
        await vi.waitFor(() => expect(logo && Tooltip.getInstance(logo)).toBeTruthy());
        act(() => { if (logo) Tooltip.getInstance(logo)?.show(); });
        await vi.waitFor(() => expect(document.querySelector(".tooltip")).not.toBeNull());
        await vi.waitFor(() => expect(document.querySelector(".tooltip")?.getAttribute("data-popper-placement")).toBeTruthy());
        expect(document.querySelector(".tooltip")?.getAttribute("data-popper-placement")).toBe("right");
    });
});

describe("GlobalMenu", () => {
    const popup = () => document.querySelector<HTMLElement>(".tn-popup:not([data-closing])");
    /** The keys of the rows at the top of the menu, or of the submenu page open over it. */
    const rows = (scope: Element | null | undefined) => [ ...scope?.querySelectorAll(":scope > li.dropdown-item, :scope > .dropdown-item") ?? [] ]
        .map((row) => row.textContent?.trim());

    let userThemes: UserTheme[] = [];

    /** Opens the menu, then the submenu whose title is `titleKey`. */
    async function openSubmenu(titleKey: string) {
        await act(async () => {
            if (container) render(<GlobalMenu isHorizontalLayout />, container);
        });
        const toggle = container?.querySelector<HTMLButtonElement>("button.global-menu-button");
        await act(async () => toggle?.click());
        await vi.waitFor(() => expect(popup()?.querySelector("li.dropdown-submenu")).toBeTruthy());
        const topLevelScroll = popup()?.querySelector(".tn-menu-scroll");
        const topLevel = rows(topLevelScroll);

        const submenuRow = [ ...popup()?.querySelectorAll<HTMLElement>("li.dropdown-submenu") ?? [] ]
            .find((row) => row.textContent?.includes(titleKey));
        // A phone opens a submenu as a page over the menu; a desktop beside it, on hover.
        const opened = () => popup()?.querySelector(":scope > .tn-menu-page .tn-menu-scroll")
            ?? popup()?.querySelector(":scope > div.dropdown-submenu > .dropdown-menu .tn-menu-scroll");
        await act(async () => {
            if (ctrl.mobile) submenuRow?.click();
            else submenuRow?.dispatchEvent(new PointerEvent("pointerenter"));
        });
        await vi.waitFor(() => expect(opened()).toBeTruthy());
        return { topLevel, topLevelScroll, submenuRow, submenu: opened() };
    }

    async function openAdvanced() {
        const { topLevel, submenu } = await openSubmenu("global_menu.advanced");
        return { topLevel, advanced: rows(submenu) };
    }

    /** Opens the theme submenu once the custom themes have loaded into it. */
    async function openThemes() {
        const opened = await openSubmenu("global_menu.theme");
        const items = () => [ ...opened.submenu?.querySelectorAll<HTMLElement>(":scope > li") ?? [] ];
        await vi.waitFor(() => expect(items().length).toBe(6 + userThemes.length));
        const row = (text: string) => items().find((item) => item.textContent?.trim() === text);
        return {
            ...opened,
            entries: items().map((item) => item.textContent?.trim()),
            checked: items().filter((item) => item.getAttribute("aria-checked") === "true")
                .map((item) => item.textContent?.trim()),
            row,
            click: (text: string) => act(async () => row(text)?.click())
        };
    }

    beforeEach(() => {
        vi.useRealTimers();
        container = document.body.appendChild(document.createElement("div"));
        // Without slides, a submenu's page goes as soon as it closes.
        document.body.classList.add("motion-disabled");

        ctrl.theme = "next";
        ctrl.setTheme.mockReset();
        userThemes = [ { val: "solarized", title: "Solarized", noteId: "solarizedNote", icon: "bx bx-paint" } ];
        const get = server.get.bind(server);
        vi.spyOn(server, "get").mockImplementation((async (url: string) => (url === "options/user-themes"
            ? userThemes
            : get(url))) as typeof server.get);
    });

    afterEach(() => {
        document.body.classList.remove("motion-disabled");
    });

    it("puts the theme submenu right above Advanced", async () => {
        const { topLevelScroll, submenuRow } = await openSubmenu("global_menu.theme");

        expect(submenuRow?.querySelector(".bx-palette")).not.toBeNull();
        const rowsInOrder = [ ...topLevelScroll?.querySelectorAll(":scope > li") ?? [] ];
        const next = submenuRow ? rowsInOrder[rowsInOrder.indexOf(submenuRow) + 1] : undefined;
        expect(next?.textContent?.trim()).toBe("global_menu.advanced");
    });

    it("lists the color schemes, then Modern and the custom themes, with the active ones checked", async () => {
        ctrl.theme = "next-dark";
        const { entries, checked, row, click } = await openThemes();

        expect(entries).toEqual([
            "theme.color_scheme",
            "theme.color_scheme_system", "theme.color_scheme_light", "theme.color_scheme_dark",
            "global_menu.theme",
            "theme.modern_themes", "Solarized"
        ]);
        expect(checked).toEqual([ "theme.color_scheme_dark", "theme.modern_themes" ]);
        expect(row("theme.color_scheme_dark")?.querySelector(".menu-trailing-icon.bx-check")).not.toBeNull();
        expect(row("theme.modern_themes")?.querySelector(".menu-trailing-icon.bx-check")).not.toBeNull();
        expect(row("Solarized")?.querySelector(".menu-trailing-icon")).toBeNull();
        expect(row("Solarized")?.querySelector(".tn-icon.bx-paint")).not.toBeNull();

        await click("theme.color_scheme_light");
        expect(ctrl.setTheme).toHaveBeenCalledWith("next-light");
    });

    it("leaves the legacy theme out, and keeps its color scheme when switching to Modern", async () => {
        ctrl.theme = "dark";
        const { entries, checked, click } = await openThemes();

        expect(entries).not.toContain("theme.legacy_themes");
        expect(checked).toEqual([ "theme.color_scheme_dark" ]);

        await click("theme.modern_themes");
        expect(ctrl.setTheme).toHaveBeenCalledWith("next-dark");
    });

    it("disables the color schemes while a custom theme is active", async () => {
        ctrl.theme = "solarized";
        const { checked, row } = await openThemes();

        expect(checked).toEqual([ "Solarized" ]);
        for (const scheme of [ "theme.color_scheme_system", "theme.color_scheme_light", "theme.color_scheme_dark" ]) {
            expect(row(scheme)?.getAttribute("aria-disabled")).toBe("true");
        }
    });

    it("keeps the shared notes and space usage views in Advanced", async () => {
        const { topLevel, advanced } = await openAdvanced();

        expect(topLevel.some((row) => row?.startsWith("global_menu.open_new_window"))).toBe(true);
        expect(topLevel.some((row) => row?.startsWith("global_menu.show_shared_notes_subtree"))).toBe(false);
        expect(topLevel.some((row) => row?.startsWith("global_menu.show_space_usage"))).toBe(false);
        expect(advanced.slice(0, 2).map((row) => row?.split(/\s/)[0])).toEqual([ "global_menu.show_shared_notes_subtree", "global_menu.show_space_usage" ]);
    });

    it("leaves the backend log and the SQL console out of a member's Advanced", async () => {
        const adminKeys = [ "global_menu.show_backend_log", "global_menu.open_sql_console", "global_menu.open_sql_console_history" ];
        const shownKeys = async () => {
            const { advanced } = await openAdvanced();
            render(null, container ?? document.body);
            expect(advanced.some((row) => row?.startsWith("global_menu.reload_frontend"))).toBe(true);
            return adminKeys.filter((key) => advanced.some((row) => row?.split(/\s/)[0] === key));
        };

        try {
            for (const isAdmin of [ true, false ]) {
                window.glob = { ...window.glob, currentUser: { userId: "u", username: "u", isAdmin, avatarHue: 0 } };
                expect(await shownKeys()).toEqual(isAdmin ? adminKeys : []);
            }
        } finally {
            window.glob = { ...window.glob, currentUser: undefined };
        }
        expect(await shownKeys()).toEqual(adminKeys);
    });

    it("moves what a phone rarely needs into Advanced, and leaves out what it cannot use", async () => {
        ctrl.mobile = true;
        const { topLevel, advanced } = await openAdvanced();

        for (const key of [ "global_menu.open_new_window", "global_menu.show-cheatsheet", "global_menu.show_shared_notes_subtree",
            "global_menu.show_space_usage", "global_menu.switch_to_desktop_version" ]) {
            expect(topLevel.some((row) => row?.startsWith(key))).toBe(false);
        }
        expect(advanced.some((row) => row?.startsWith("global_menu.show_shared_notes_subtree"))).toBe(true);
        expect(advanced.some((row) => row?.startsWith("global_menu.show_space_usage"))).toBe(true);
        expect(advanced.at(-1)).toBe("global_menu.switch_to_desktop_version");
        expect([ ...topLevel, ...advanced ].some((row) => row?.startsWith("global_menu.open_new_window"))).toBe(false);
        expect([ ...topLevel, ...advanced ].some((row) => row?.startsWith("global_menu.show-cheatsheet"))).toBe(false);
        expect(popup()?.querySelector(".bx-palette")).toBeNull();
    });

    it("opens the list of reminders after Deleted notes: a row on desktop, a card on a phone",
        async () => {
            const desktop = await openSubmenu("global_menu.advanced");
            const deleted = desktop.topLevel.indexOf("global_menu.show_deleted_notes");
            expect(deleted).toBeGreaterThanOrEqual(0);
            expect(desktop.topLevel[deleted + 1]?.split(/\s/)[0]).toBe("global_menu.reminders");
            const row = [ ...desktop.topLevelScroll?.querySelectorAll(":scope > li") ?? [] ]
                .find((item) => item.textContent?.trim().startsWith("global_menu.reminders"));
            expect(row?.querySelector(".bx-alarm-exclamation")).not.toBeNull();
            render(null, container ?? document.body);

            ctrl.mobile = true;
            const phone = await openSubmenu("global_menu.advanced");
            const cards = [ ...phone.topLevelScroll?.querySelectorAll(
                ":scope > .tn-menu-actions > .tn-menu-action") ?? [] ];
            expect(cards.map((card) => card.textContent?.trim())).toEqual([
                "global_menu.search_notes", "recent_changes.title",
                "global_menu.show_deleted_notes", "global_menu.reminders"
            ]);
            expect(cards[3]?.querySelector(".bx-alarm-exclamation")).not.toBeNull();
            expect(phone.topLevel.some((item) => item?.startsWith("global_menu.reminders")))
                .toBe(false);
        });

    it("opens a phone's menu on a strip of search and the history views, and pairs fullscreen with Zen mode", async () => {
        const stripOf = (scope: Element | null | undefined) => [ ...scope?.querySelectorAll(":scope > .tn-menu-actions > .tn-menu-action") ?? [] ]
            .map((tile) => tile.textContent?.trim());
        const pairsOf = (scope: Element | null | undefined) => [ ...scope?.querySelectorAll(":scope > .form-list-row") ?? [] ]
            .map((row) => [ ...row.querySelectorAll(":scope > .form-list-col") ].map((col) => col.textContent?.trim()));
        const movedKeys = [ "global_menu.search_notes", "recent_changes.title", "global_menu.show_deleted_notes",
            "global_menu.toggle_fullscreen", "global_menu.toggle-zen-mode" ];

        const desktop = await openSubmenu("global_menu.advanced");
        expect(stripOf(desktop.topLevelScroll)).toEqual([]);
        expect(pairsOf(desktop.topLevelScroll)).toEqual([]);
        expect(desktop.topLevel).toContain("global_menu.show_deleted_notes");
        expect(desktop.topLevel).toContain("global_menu.toggle_fullscreen");
        expect(desktop.topLevel.some((row) => row?.startsWith("global_menu.toggle-zen-mode"))).toBe(true);
        render(null, container ?? document.body);

        ctrl.mobile = true;
        const phone = await openSubmenu("global_menu.advanced");
        const strip = phone.topLevelScroll?.firstElementChild;
        expect(strip?.classList.contains("tn-menu-actions-cards")).toBe(true);
        expect(stripOf(phone.topLevelScroll)).toEqual([ "global_menu.search_notes",
            "recent_changes.title", "global_menu.show_deleted_notes", "global_menu.reminders" ]);
        expect(pairsOf(phone.topLevelScroll)).toEqual([ [ "global_menu.fullscreen", "global_menu.toggle-zen-mode" ] ]);
        for (const key of movedKeys) {
            expect(phone.topLevel.some((row) => row?.startsWith(key))).toBe(false);
        }
    });

    describe("the signed-in user", () => {
        const triggerCommand = vi.fn();

        afterEach(() => {
            window.glob = { ...window.glob, currentUser: undefined };
            triggerCommand.mockReset();
        });

        async function openMenu() {
            await act(async () => {
                if (container) render(
                    <ParentComponent.Provider value={{ triggerCommand } as unknown as Component}>
                        <GlobalMenu isHorizontalLayout />
                    </ParentComponent.Provider>, container);
            });
            await act(async () => container?.querySelector<HTMLButtonElement>("button.global-menu-button")?.click());
            await vi.waitFor(() => expect(popup()).not.toBeNull());
            return popup()?.querySelector(".tn-menu-scroll");
        }

        it("heads the menu with the user's avatar, name and role, and logs out from there", async () => {
            window.glob = { ...window.glob, currentUser: { userId: "alice", username: "alice", isAdmin: false, avatarHue: 120 } };
            const scroll = await openMenu();
            await vi.waitFor(() => expect(scroll?.querySelector(".user-avatar")).not.toBeNull());

            const account = scroll?.firstElementChild;
            expect(account?.querySelector(".global-menu-account")).not.toBeNull();
            const avatar = account?.querySelector<HTMLElement>(".user-avatar");
            expect(avatar?.textContent).toBe("AL");
            expect(avatar?.style.getPropertyValue("--user-avatar-hue")).toBe("120");
            expect(account?.querySelector(".global-menu-account-name")?.textContent).toBe("alice");
            expect(account?.querySelector(".global-menu-account-role")?.textContent).toBe("users.role_user");

            // The account row carries the way out, so the menu has no second one.
            expect(rows(scroll)).not.toContain("global_menu.logout");
            // Icon buttons, which the keys reach as the row's way in.
            expect(account?.querySelectorAll("button")).toHaveLength(2);
            const logout = account?.querySelector<HTMLButtonElement>("button.icon-action.bx-log-out");
            expect(logout).not.toBeNull();
            expect(logout?.textContent).toBe("");
            expect(logout?.getAttribute("tabindex")).toBe("0");
            await act(async () => logout?.click());
            expect(triggerCommand).toHaveBeenCalledWith("logout");
        });

        it("offers to change the user's own password, which for the primary admin is on the Password page", async () => {
            for (const [ isPrimaryAdmin, command ] of [
                [ false, [ "showChangePasswordDialog" ] ],
                [ true, [ "showOptions", { section: "_optionsPassword" } ] ]
            ] as const) {
                window.glob = { ...window.glob, currentUser: { userId: "olivia", username: "olivia", isAdmin: true, isPrimaryAdmin, avatarHue: 120 } };
                const button = (await openMenu())?.querySelector<HTMLButtonElement>(".global-menu-account button.bx-key");
                expect(button).toBeTruthy();
                await act(async () => button?.click());
                expect(triggerCommand).toHaveBeenLastCalledWith(...command);
                render(null, container ?? document.body);
            }
        });

        it("stays open when the account row is clicked anywhere but its button", async () => {
            window.glob = { ...window.glob, currentUser: { userId: "alice", username: "alice", isAdmin: false, avatarHue: 120 } };
            const scroll = await openMenu();
            await vi.waitFor(() => expect(scroll?.querySelector(".user-avatar")).not.toBeNull());

            for (const selector of [ ".global-menu-account", ".user-avatar", ".global-menu-account-name", ".global-menu-account-role" ]) {
                const target = scroll?.querySelector<HTMLElement>(selector);
                expect(target, selector).not.toBeNull();
                await act(async () => target?.click());
                expect(popup(), selector).not.toBeNull();
            }
        });

        it("names an admin's role, and shows no account row on a single-user instance", async () => {
            window.glob = { ...window.glob, currentUser: { userId: "admin", username: "admin", isAdmin: true, avatarHue: 210 } };
            expect((await openMenu())?.querySelector(".global-menu-account-role")?.textContent).toBe("users.role_admin");
            render(null, container ?? document.body);

            window.glob = { ...window.glob, currentUser: undefined };
            const scroll = await openMenu();
            expect(scroll?.querySelector(".global-menu-account")).toBeNull();
            expect(rows(scroll)).toContain("global_menu.logout");
        });
    });
});
