import "./NotificationBell.css";

import type { RefObject } from "preact";
import { useRef, useState } from "preact/hooks";

import appContext from "../../components/app_context";
import contextMenu, { type MenuCommandItem } from "../../menus/context_menu";
import { t } from "../../services/i18n";
import {
    LaunchBarDropdownButton, type LauncherNoteProps, showLauncherContextMenu
} from "../launch_bar/launch_bar_widgets";
import { Badge } from "../react/Badge";
import { type DropdownHandle, DropdownPanel } from "../react/Dropdown";
import { useTriliumEvent } from "../react/hooks/events";
import {
    useBellShakes, useNotificationCount, useNotificationProgress, useNotificationSilent
} from "../react/hooks/notifications";
import { preloadLazyModule } from "../react/LazyComponent";
import { closeOpenPopups } from "../react/open_popups";
import BellIcon from "./BellIcon";

const loadPanel = () => import("./NotificationPanel");
const preloadPanel = () => preloadLazyModule(loadPanel);
const PRELOAD_PANEL_PROPS = { onPointerEnter: preloadPanel, onFocus: preloadPanel };
/** A larger count shows as this number and a plus. */
const MAX_SHOWN_COUNT = 99;

/**
 * The bell of the tab bar. Its badge counts the pending notifications, and a dot without a number
 * shows that unread ones remain. The panel loads when it first opens. The context menu of the bell
 * opens the notification settings.
 */
export default function NotificationBell() {
    const bell = useBell(showBellMenu);

    return (
        <DropdownPanel
            {...bell.dropdownProps}
            className="notification-bell"
            buttonClassName="toggle-button notification-bell-button"
            iconAction
            noSelectButtonStyle
            hideToggleArrow
            placement="bottom-end"
            text={<>{bell.icon}{bell.marks}</>}
        >
            {bell.panel}
        </DropdownPanel>
    );
}

/**
 * The bell as a launcher, for the launch bar of a phone, which has no tab bar. On a phone the panel
 * opens above the bar. Its context menu is the menu of the launch bar, with the notification
 * settings added.
 */
export function NotificationLauncher({ launcherNote }: LauncherNoteProps) {
    const bell = useBell((e, settingsItem) => void showLauncherContextMenu(launcherNote, e, {
        extraItems: [ settingsItem ]
    }));

    return (
        <LaunchBarDropdownButton
            {...bell.dropdownProps}
            panel
            launcherNote={launcherNote}
            text={(
                <span className="notification-bell-glyph">
                    {bell.icon}
                    {bell.marks}
                </span>
            )}
        >
            {bell.panel}
        </LaunchBarDropdownButton>
    );
}

/**
 * The state that both bells show, and the props of the dropdown that opens their panel. The
 * keyboard action `toggleNotificationPanel` opens the panel with the focus in it, or closes it.
 *
 * @param showMenu shows the context menu of the bell with the item that opens the settings.
 */
function useBell(showMenu: (e: MouseEvent, settingsItem: MenuCommandItem<never>) => void) {
    const { pending, unread } = useNotificationCount();
    const { progress, hasIndeterminateProgress } = useNotificationProgress();
    const shakes = useBellShakes();
    const [ isSilent ] = useNotificationSilent();
    const bellRef = useRef<HTMLDivElement>(null);
    const dropdownRef = useRef<DropdownHandle>(null);
    const contentRef = useRef<HTMLDivElement>(null);
    const isOpen = useRef(false);
    /** Whether the panel takes the focus once it is placed. */
    const takesFocus = useRef(false);
    const [ panel, setPanel ] = useState<Awaited<ReturnType<typeof loadPanel>>>();
    const label = pending > 0
        ? t("notifications.bell-label-pending", { count: pending })
        : t("notifications.title");

    useTriliumEvent("toggleNotificationPanel", () => {
        // Zen mode hides the bell that the panel is placed beside.
        if (!bellRef.current?.checkVisibility()) {
            return;
        }
        const wasOpen = isOpen.current;
        // Before the panel opens, since a popup that closes turns the focus trap of its dialog on.
        closeOpenPopups();
        if (wasOpen) {
            dropdownRef.current?.hide();
            return;
        }
        takesFocus.current = true;
        dropdownRef.current?.show();
    });

    return {
        icon: (
            <BellIcon
                silent={isSilent}
                progress={progress}
                hasIndeterminateProgress={hasIndeterminateProgress}
                shakes={shakes}
            />
        ),
        marks: <BellMark pending={pending} unread={unread} />,
        panel: panel && <panel.default dropdownRef={dropdownRef} contentRef={contentRef} />,
        dropdownProps: {
            title: label,
            dropdownContainerClassName: "notification-panel",
            autoClose: "outside" as const,
            keepOpenSelector: "#context-menu-container",
            onShown: () => {
                isOpen.current = true;
                void loadPanel().then(setPanel);
            },
            onPlaced: () => {
                if (takesFocus.current) {
                    contentRef.current?.focus();
                }
            },
            onHidden: () => {
                isOpen.current = false;
                takesFocus.current = false;
            },
            ready: !!panel,
            dropdownRef,
            dropdownContainerRef: bellRef,
            buttonProps: {
                ...PRELOAD_PANEL_PROPS,
                "aria-label": label,
                onContextMenu: (e: MouseEvent) => showMenu(e, getSettingsItem(dropdownRef))
            }
        }
    };
}

/** The count of pending notifications, or a dot while only unread ones remain. */
function BellMark({ pending, unread }: { pending: number; unread: number }) {
    if (pending > 0) {
        const text = pending > MAX_SHOWN_COUNT ? `${MAX_SHOWN_COUNT}+` : String(pending);
        return <Badge className="notification-bell-count" text={text} />;
    }
    return unread > 0 ? <span className="notification-bell-dot" /> : null;
}

/** Shows the context menu of the bell of the tab bar. */
function showBellMenu(e: MouseEvent, settingsItem: MenuCommandItem<never>) {
    e.preventDefault();
    void contextMenu.show({
        x: e.pageX,
        y: e.pageY,
        items: [ settingsItem ],
        selectMenuItemHandler: () => {}
    });
}

/** The menu item that closes the panel and opens the notification settings. */
function getSettingsItem(dropdownRef: RefObject<DropdownHandle | null>): MenuCommandItem<never> {
    return {
        title: t("notifications.settings"),
        uiIcon: "bx bx-cog",
        handler: () => {
            dropdownRef.current?.hide();
            void appContext.triggerCommand("showOptions", { section: "_optionsNotifications" });
        }
    };
}
