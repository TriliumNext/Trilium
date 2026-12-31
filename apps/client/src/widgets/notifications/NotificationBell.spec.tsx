import type { TriliumNotification } from "@triliumnext/commons";
import { Modal } from "bootstrap";
import { createRef, type RefObject } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

const launcherMenu = vi.hoisted(() => ({ show: vi.fn() }));

vi.mock("../../services/notification_core_channels", () =>
    import("../../test/fake_notification_host"));
vi.mock("../../services/i18n", () => ({
    t: (key: string, values?: { count?: number }) =>
        (values?.count === undefined ? key : `${key}:${values.count}`)
}));
vi.mock("./NotificationPanel", () => ({
    default: ({ contentRef }: { contentRef?: RefObject<HTMLDivElement | null> }) => (
        <div ref={contentRef} className="notification-panel-content" tabIndex={-1}>Panel</div>
    )
}));
vi.mock("../../menus/launcher_button_context_menu", () => ({
    showLauncherContextMenu: launcherMenu.show
}));
// Wraps the real icon in a spy, so a spec can read the props that the bell passes to it.
vi.mock("./BellIcon", async (importOriginal) => ({
    default: vi.fn((await importOriginal<typeof import("./BellIcon")>()).default)
}));
vi.mock("../react/LazyComponent", async (importOriginal) => {
    const lazy = await importOriginal<typeof import("../react/LazyComponent")>();
    return { ...lazy, preloadLazyModule: vi.fn(lazy.preloadLazyModule) };
});

import appContext from "../../components/app_context";
import Component from "../../components/component";
import contextMenu, { type MenuCommandItem } from "../../menus/context_menu";
import { buildNote } from "../../test/easy-froca";
import { fakeHost } from "../../test/fake_notification_host";
import { renderInto } from "../../test/render";
import { LaunchBarContext } from "../launch_bar/launch_bar_widgets";
import { type DropdownHandle, DropdownPanel, preloadDropdownPopups } from "../react/Dropdown";
import { setBootstrapModal } from "../react/modal_focustrap";
import { registerOpenPopup } from "../react/open_popups";
import { ParentComponent } from "../react/react_utils";
import { preloadLazyModule } from "../react/LazyComponent";
import BellIcon from "./BellIcon";
import NotificationBell, { NotificationLauncher } from "./NotificationBell";
import { shakeBell } from "./panel_channel";

function withStates(...states: TriliumNotification["state"][]) {
    return states.map((state, index): TriliumNotification => ({
        notificationId: `bellHash0000${index.toString(36).padStart(9, "0")}`,
        id: `bell-${index}`,
        raisedAt: "2026-11-27 10:00:00.000Z",
        updatedAt: "2026-11-27 10:00:00.000Z",
        revision: "r",
        category: "general",
        type: "standard",
        attentionLevel: "medium",
        state,
        producer: "trilium:test"
    }));
}

async function renderBell(parent: Component | null = null) {
    let container: HTMLElement | undefined;
    await act(async () => {
        container = renderInto(
            <ParentComponent.Provider value={parent}>
                <NotificationBell />
            </ParentComponent.Provider>
        );
    });
    const button = container?.querySelector<HTMLButtonElement>("button.notification-bell-button");
    if (!button) {
        throw new Error("The bell was not rendered");
    }
    return button;
}

/** Sends the command of the keyboard action to the widgets under `parent`. */
async function sendToggleCommand(parent: Component) {
    await act(async () => {
        parent.handleEvent("toggleNotificationPanel", {});
    });
}

const getPanelContent = () => document.querySelector(".notification-panel-content");

afterEach(() => {
    fakeHost.reset();
    vi.restoreAllMocks();
});

describe("NotificationBell", () => {
    it("counts pending notifications, and shows a dot while only unread ones remain", async () => {
        fakeHost.setFeed({ notifications: withStates("pending", "pending", "seen", "read") });
        const bell = await renderBell();

        expect(bell.querySelector(".notification-bell-count")?.textContent).toBe("2");
        expect(bell.querySelector(".notification-bell-dot")).toBeNull();
        expect(bell.getAttribute("aria-label")).toBe("notifications.bell-label-pending:2");

        await act(async () => fakeHost.setFeed({ notifications: withStates("seen", "read") }));
        expect(bell.querySelector(".notification-bell-count")).toBeNull();
        expect(bell.querySelector(".notification-bell-dot")).not.toBeNull();
        expect(bell.getAttribute("aria-label")).toBe("notifications.title");

        await act(async () => fakeHost.setFeed({ notifications: withStates("read") }));
        expect(bell.querySelector(".notification-bell-dot")).toBeNull();
    });

    it("counts from the first page until the load is done, and caps the number", async () => {
        fakeHost.setFeed({ isComplete: false, pendingCount: 150, unreadCount: 400 });
        const bell = await renderBell();

        expect(bell.querySelector(".notification-bell-count")?.textContent).toBe("99+");
    });

    it("shows a bell that is off on a silent device", async () => {
        const icon = (await renderBell()).querySelector("svg.bell-icon");
        expect(icon).not.toBeNull();
        expect(icon?.classList).not.toContain("is-silent");

        fakeHost.setFeed({ isSilent: true });
        const silentIcon = (await renderBell()).querySelector("svg.bell-icon");
        expect(silentIcon?.classList).toContain("is-silent");
    });

    it("passes the highest progress to its icon, and whether one has no known end", async () => {
        const getIconProps = () => vi.mocked(BellIcon).mock.lastCall?.[0];
        await renderBell();
        expect(getIconProps()).toMatchObject({ progress: -1, hasIndeterminateProgress: false });

        await act(async () => fakeHost.setFeed({
            notifications: withStates("read")
                .map((notification) => ({ ...notification, progress: 0.5 })),
            transients: [ {
                id: "import", type: "transient", producer: "client",
                createdAt: "2026-11-27 10:00:00.000Z", progress: -1
            } ]
        }));
        expect(getIconProps()).toMatchObject({ progress: 0.5, hasIndeterminateProgress: true });
    });

    it("shakes its icon each time the channel shakes the bell", async () => {
        const icon = (await renderBell()).querySelector("svg.bell-icon");
        expect(icon).not.toBeNull();
        expect(icon?.classList).not.toContain("is-shaking");

        await act(async () => shakeBell());
        expect(icon?.classList).toContain("is-shaking");
    });

    it("starts to load the panel as the pointer or the focus reaches it", async () => {
        const bell = await renderBell();
        const preload = vi.mocked(preloadLazyModule);
        preload.mockClear();

        bell.dispatchEvent(new PointerEvent("pointerenter"));
        bell.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
        expect(preload).toHaveBeenCalledTimes(2);
        const [ [ load ], [ loadAgain ] ] = preload.mock.calls;
        expect(loadAgain).toBe(load);
        expect(await load()).toBe(await import("./NotificationPanel"));
    });

    it("loads the panel when it first opens", async () => {
        const bell = await renderBell();
        await act(async () => bell.click());

        await vi.waitFor(() => expect(
            document.querySelector(".notification-panel .notification-panel-content")
        ).not.toBeNull());
        expect(bell.getAttribute("aria-expanded")).toBe("true");
    });

    it("toggles the panel on the keyboard action, and moves the focus into it", async () => {
        const parent = new Component();
        const bell = await renderBell(parent);
        const closeOther = vi.fn();
        const unregisterOther = registerOpenPopup(closeOther);

        await sendToggleCommand(parent);
        expect(bell.getAttribute("aria-expanded")).toBe("true");
        expect(closeOther).toHaveBeenCalledOnce();
        await vi.waitFor(() => {
            expect(getPanelContent()).not.toBeNull();
            expect(document.activeElement).toBe(getPanelContent());
        });

        await sendToggleCommand(parent);
        expect(bell.getAttribute("aria-expanded")).toBe("false");
        expect(document.activeElement).toBe(bell);
        unregisterOther();
    });

    it("takes the focus from a dropdown open over a dialog, and gives it back", async () => {
        await preloadDropdownPopups();
        setBootstrapModal(Modal);
        const parent = new Component();
        const bell = await renderBell(parent);
        const picker = createRef<DropdownHandle>();
        const dialog = renderInto(
            <div className="modal" tabIndex={-1}>
                <div className="modal-dialog">
                    <DropdownPanel dropdownRef={picker}>Picker</DropdownPanel>
                </div>
            </div>
        ).querySelector<HTMLElement>(".modal");
        if (!dialog) {
            throw new Error("The dialog was not rendered");
        }
        const modal = new Modal(dialog, { backdrop: false });
        modal.show();
        await act(async () => picker.current?.show());
        const pickerToggle = dialog.querySelector("button");
        expect(pickerToggle?.getAttribute("aria-expanded")).toBe("true");

        await sendToggleCommand(parent);
        await vi.waitFor(() => expect(
            document.querySelector<HTMLElement>(".notification-panel")?.style.visibility
        ).toBe("visible"));
        expect(pickerToggle?.getAttribute("aria-expanded")).toBe("false");
        expect(document.activeElement).toBe(getPanelContent());

        await sendToggleCommand(parent);
        expect(bell.getAttribute("aria-expanded")).toBe("false");
        expect(dialog.contains(document.activeElement)).toBe(true);
        modal.dispose();
    });

    it("leaves the focus alone when a click opens the panel", async () => {
        const parent = new Component();
        const bell = await renderBell(parent);
        // An earlier opening by the action does not count for the click.
        await sendToggleCommand(parent);
        await sendToggleCommand(parent);
        bell.blur();

        await act(async () => bell.click());
        await vi.waitFor(() => expect(
            document.querySelector<HTMLElement>(".notification-panel")?.style.visibility
        ).toBe("visible"));
        expect(getPanelContent()).not.toBeNull();
        expect(document.activeElement).toBe(document.body);
    });

    it("ignores the keyboard action while the bell is hidden, as in Zen mode", async () => {
        const parent = new Component();
        const bell = await renderBell(parent);
        const container = bell.closest<HTMLElement>(".notification-bell")?.parentElement;
        if (!container) {
            throw new Error("The bell has no container");
        }

        container.style.display = "none";
        await sendToggleCommand(parent);
        expect(bell.getAttribute("aria-expanded")).toBe("false");

        container.style.display = "";
        await sendToggleCommand(parent);
        expect(bell.getAttribute("aria-expanded")).toBe("true");
    });

    it("opens the notification settings from its context menu, and closes", async () => {
        const bell = await renderBell();
        await act(async () => bell.click());
        await vi.waitFor(() => expect(bell.getAttribute("aria-expanded")).toBe("true"));
        const show = vi.spyOn(contextMenu, "show").mockResolvedValue();
        const trigger = vi.spyOn(appContext, "triggerCommand").mockReturnValue(undefined);
        const rightClick = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
        await act(async () => {
            bell.dispatchEvent(rightClick);
        });

        expect(rightClick.defaultPrevented).toBe(true);
        const items = (show.mock.lastCall?.[0].items ?? []) as MenuCommandItem<never>[];
        expect(items.map(({ title }) => title)).toEqual([ "notifications.settings" ]);
        await act(async () => items[0].handler?.(items[0], new MouseEvent("click")));
        expect(trigger).toHaveBeenCalledExactlyOnceWith("showOptions",
            { section: "_optionsNotifications" });
        expect(bell.getAttribute("aria-expanded")).toBe("false");
    });

    it("stays open while the context menu of a card is used", async () => {
        const bell = await renderBell();
        await act(async () => bell.click());
        await vi.waitFor(() => expect(
            document.querySelector(".notification-panel .notification-panel-content")
        ).not.toBeNull());
        const menu = document.createElement("div");
        menu.id = "context-menu-container";
        document.body.append(menu);
        try {
            await act(async () => {
                menu.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
            });
            expect(bell.getAttribute("aria-expanded")).toBe("true");

            // The menu takes Escape first, and the panel stays.
            document.body.classList.add("context-menu-shown");
            await act(async () => {
                menu.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
            });
            expect(bell.getAttribute("aria-expanded")).toBe("true");
            document.body.classList.remove("context-menu-shown");

            await act(async () => {
                document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
            });
            expect(bell.getAttribute("aria-expanded")).toBe("false");
        } finally {
            menu.remove();
            document.body.classList.remove("context-menu-shown");
        }
    });
});

describe("NotificationLauncher", () => {
    async function renderLauncher(parent: Component | null = null) {
        const launcherNote = buildNote({
            id: "_lbMobileNotifications",
            title: "Notifications",
            type: "launcher",
            "#launcherType": "builtinWidget",
            "#builtinWidget": "notifications"
        });
        let container: HTMLElement | undefined;
        await act(async () => {
            container = renderInto(
                <ParentComponent.Provider value={parent}>
                    <LaunchBarContext.Provider value={{ isHorizontalLayout: true }}>
                        <NotificationLauncher launcherNote={launcherNote} />
                    </LaunchBarContext.Provider>
                </ParentComponent.Provider>
            );
        });
        const button = container?.querySelector<HTMLButtonElement>(
            ".right-dropdown-widget > button.right-dropdown-button.launcher-button"
        );
        if (!button) {
            throw new Error("The launcher was not rendered");
        }
        return button;
    }

    it("shows the bell's state, and offers its settings in the launch bar's menu", async () => {
        fakeHost.setFeed({ notifications: withStates("pending", "seen") });
        const launcher = await renderLauncher();

        const glyph = launcher.querySelector(".notification-bell-glyph");
        expect(glyph?.querySelector("svg.bell-icon:not(.is-silent)")).not.toBeNull();
        expect(glyph?.querySelector(".notification-bell-count")?.textContent).toBe("1");
        expect(launcher.getAttribute("aria-label")).toBe("notifications.bell-label-pending:1");

        const rightClick = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
        await act(async () => {
            launcher.dispatchEvent(rightClick);
        });
        await vi.waitFor(() => expect(launcherMenu.show).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({ noteId: "_lbMobileNotifications" }),
            rightClick,
            { extraItems: [ expect.objectContaining({ title: "notifications.settings" }) ] }
        ));
        const trigger = vi.spyOn(appContext, "triggerCommand").mockReturnValue(undefined);
        const [ settings ] = launcherMenu.show.mock.lastCall?.[2].extraItems ?? [];
        settings?.handler(settings, new MouseEvent("click"));
        expect(trigger).toHaveBeenCalledExactlyOnceWith("showOptions",
            { section: "_optionsNotifications" });

        fakeHost.setFeed({ isSilent: true });
        const silent = await renderLauncher();
        expect(silent.querySelector(".notification-bell-glyph svg.bell-icon.is-silent"))
            .not.toBeNull();
    });

    it("opens the panel in a popup that a phone's stylesheet pins above the bar", async () => {
        const launcher = await renderLauncher();
        await act(async () => launcher.click());

        const popup = ".tn-dropdown-portal.right-dropdown-widget > .notification-panel";
        await vi.waitFor(() => expect(
            document.querySelector(`${popup} .notification-panel-content`)
        ).not.toBeNull());
        expect(launcher.getAttribute("aria-expanded")).toBe("true");
    });

    it("toggles the panel on the keyboard action, and moves the focus into it", async () => {
        const parent = new Component();
        const launcher = await renderLauncher(parent);

        await sendToggleCommand(parent);
        expect(launcher.getAttribute("aria-expanded")).toBe("true");
        await vi.waitFor(() => {
            expect(getPanelContent()).not.toBeNull();
            expect(document.activeElement).toBe(getPanelContent());
        });

        await sendToggleCommand(parent);
        expect(launcher.getAttribute("aria-expanded")).toBe("false");
    });
});
