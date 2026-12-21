import "./composer_toggle.css";

import { clsx } from "clsx";

import type { DropdownProps } from "../../react/Dropdown";
import Icon from "../../react/Icon";

/**
 * The props of a dropdown whose toggle is a chip of the bar that adds tasks: the theme's combo box,
 * made compact as in the AI chat, with `icon`, the picked value as `label`, if any, and an arrow.
 */
export function getComposerToggleProps({ icon, iconClassName, label, title, className }: {
    icon: string;
    iconClassName?: string;
    label?: string;
    title: string;
    className?: string;
}) {
    return {
        buttonClassName: clsx("task-composer-toggle", className),
        buttonProps: { "aria-label": label ? undefined : title },
        text: <>
            <Icon icon={icon} className={iconClassName} />
            {label && <span className="task-composer-toggle-label">{label}</span>}
        </>,
        title,
        titlePosition: "top"
    } satisfies DropdownProps;
}
