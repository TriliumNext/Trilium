import clsx from "clsx";
import { type ComponentChildren, createContext } from "preact";
import { useContext } from "preact/hooks";

import FNote from "../../entities/fnote";
import type { ContextMenuEvent } from "../../menus/context_menu";
import type { ShowLauncherContextMenuOptions } from "../../menus/launcher_button_context_menu";
import { isMobile } from "../../services/utils";
import ActionButton, { ActionButtonProps } from "../react/ActionButton";
import Dropdown, { DropdownPanel, type DropdownPanelProps } from "../react/Dropdown";
import { useNoteLabel, useNoteProperty } from "../react/hooks/note";
import Icon from "../react/Icon";

// Hoisted so the reference is stable across renders — an inline object would change identity
// every render and defeat Dropdown's tooltip-config memoization, recreating the tooltip each time.
const DROPDOWN_TITLE_OPTIONS = { animation: false } as const;

export const LaunchBarContext = createContext<{
    isHorizontalLayout: boolean;
}>({
    isHorizontalLayout: false
});

export interface LauncherNoteProps {
    /** The corresponding {@link FNote} of type {@code launcher} in the hidden subtree of this launcher. Generally this launcher note holds information about the launcher via labels and relations, but also the title and the icon of the launcher. Not to be confused with the target note, which is specific to some launchers. */
    launcherNote: FNote;
}

/**
 * Builds the default right-click handler that shows the launch-bar icon context menu (with the
 * "Remove from launch bar" entry). Used by widgets that render a raw element rather than going
 * through {@link LaunchBarActionButton} / {@link LaunchBarDropdownButton}. `parentNoteId` is the
 * launch bar section that shows the button, see `ShowLauncherContextMenuOptions`.
 */
export function launcherContextMenuHandler(
    launcherNote: FNote | null | undefined,
    parentNoteId?: string
) {
    if (!launcherNote) return undefined;
    return (e: MouseEvent) => showLauncherContextMenu(launcherNote, e, { parentNoteId });
}

export function LaunchBarActionButton({ className, launcherNote, onContextMenu, ...props }: Omit<ActionButtonProps, "noIconActionClass" | "titlePosition"> & { launcherNote?: FNote }) {
    const { isHorizontalLayout } = useContext(LaunchBarContext);

    return (
        <ActionButton
            className={clsx("button-widget launcher-button", className)}
            noIconActionClass
            titlePosition={getTitlePosition(isHorizontalLayout)}
            onContextMenu={onContextMenu ?? launcherContextMenuHandler(launcherNote)}
            {...props}
        />
    );
}

type LaunchBarDropdownButtonProps = Pick<
    DropdownPanelProps, "title" | "children" | "onShown" | "ready" | "autoClose" | "dropdownRef"
        | "buttonProps" | "filterable" | "keepOrder" | "dropdownContainerClassName"
        | "keepOpenSelector" | "dropdownContainerRef" | "onHidden" | "onPlaced"
> & {
    launcherNote?: FNote,
    /** The launch bar section that shows the button. See `ShowLauncherContextMenuOptions`. */
    parentNoteId?: string,
    /** Opens a {@link DropdownPanel} rather than a menu, for content other than `FormList` rows. */
    panel?: boolean
} & (
    | { icon: string, text?: undefined }
    | {
        icon?: undefined,
        /** Shown in place of the icon, by a launcher that draws a state over it. */
        text: ComponentChildren
    }
);

export function LaunchBarDropdownButton({
    children, icon, text, launcherNote, parentNoteId, buttonProps, panel, ...props
}: LaunchBarDropdownButtonProps) {
    const { isHorizontalLayout } = useContext(LaunchBarContext);
    const titlePosition = getTitlePosition(isHorizontalLayout);

    const resolvedButtonProps = launcherNote && !buttonProps?.onContextMenu
        ? { ...buttonProps, onContextMenu: launcherContextMenuHandler(launcherNote, parentNoteId) }
        : buttonProps;
    const Component = panel ? DropdownPanel : Dropdown;

    return (
        <Component
            className="right-dropdown-widget"
            buttonClassName="right-dropdown-button launcher-button"
            hideToggleArrow
            text={text ?? <Icon icon={icon} />}
            titlePosition={titlePosition}
            titleOptions={DROPDOWN_TITLE_OPTIONS}
            placement={titlePosition}
            mobileBackdrop
            buttonProps={resolvedButtonProps}
            {...props}
        >{children}</Component>
    );
}

export function useLauncherIconAndTitle(note: FNote) {
    const title = useNoteProperty(note, "title");

    // React to changes.
    useNoteLabel(note, "iconClass");
    useNoteLabel(note, "workspaceIconClass");

    return {
        icon: note.getIcon(),
        title: title ?? ""
    };
}

/** The side of a launcher its tooltips and popups open on. */
export function useLaunchBarTitlePosition() {
    const { isHorizontalLayout } = useContext(LaunchBarContext);
    return getTitlePosition(isHorizontalLayout);
}

/**
 * Shows the launch bar menu of `launcherNote`, as `launcher_button_context_menu` does, which it
 * imports on the first right-click. The browser's own menu is prevented before the import.
 */
export async function showLauncherContextMenu<T extends string>(
    launcherNote: FNote | null | undefined,
    e: ContextMenuEvent,
    options?: ShowLauncherContextMenuOptions<T>
) {
    e.preventDefault();
    const menu = await import("../../menus/launcher_button_context_menu");
    await menu.showLauncherContextMenu(launcherNote, e, options);
}

/** Beside a vertical bar, above the bottom bar of a phone and below the top bar of a desktop. */
function getTitlePosition(isHorizontalLayout: boolean) {
    if (!isHorizontalLayout) return "right";
    return isMobile() ? "top" : "bottom";
}
