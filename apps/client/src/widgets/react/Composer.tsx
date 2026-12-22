import "./Composer.css";

import clsx from "clsx";

import ActionButton, { type ActionButtonProps } from "./ActionButton";
import type { DropdownProps } from "./Dropdown";
import Icon from "./Icon";

/**
 * The props of a dropdown whose toggle sits in a composer, a bar with the `composer-card` class such
 * as the AI chat's: the theme's combo box made compact, with `icon`, `label`, if any, and an arrow.
 * Without a label, `title` names the toggle.
 */
export function getComposerToggleProps({
    icon, iconClassName, label, labelClassName, title, className
}: {
    icon?: string;
    iconClassName?: string;
    label?: string;
    labelClassName?: string;
    title?: string;
    className?: string;
}) {
    return {
        buttonClassName: clsx("composer-toggle", className),
        buttonProps: { "aria-label": label ? undefined : title },
        text: <>
            {icon && <Icon icon={icon} className={iconClassName} />}
            {label && <span className={clsx("composer-toggle-label", labelClassName)}>{label}</span>}
        </>,
        title,
        titlePosition: "top"
    } satisfies DropdownProps;
}

/** The round button that submits a composer or, with `isStop`, stops what it has started. */
export function ComposerSubmitButton({ isStop, className, ...props }: Omit<ActionButtonProps, "icon"> & {
    isStop?: boolean;
}) {
    return (
        <ActionButton
            {...props}
            icon={isStop ? "bx bx-stop" : "bx bx-up-arrow-alt"}
            className={clsx("composer-submit", isStop && "composer-stop", className)}
        />
    );
}
