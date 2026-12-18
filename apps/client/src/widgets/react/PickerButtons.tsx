import "./PickerButtons.css";

import clsx from "clsx";
import type { ComponentChildren } from "preact";
import { useRef, useState } from "preact/hooks";

import { useCapturedKeys } from "../launch_bar/CalendarViews";
import Button from "./Button";
import { isRightToLeft } from "./menu_context";

/** A button of the row below a picker. */
export interface PickerButton {
    key: string;
    text: string;
    title?: string;
    isPressed?: boolean;
    isDisabled?: boolean;
    isPrimary?: boolean;
    onClick(): void;
}

export interface PickerButtonsProps {
    buttons: PickerButton[];
    /** Called for Up on a button, to move the focus into the picker above the row. */
    onUp?(): void;
    className?: string;
    /** Shown before the buttons. */
    children?: ComponentChildren;
}

/**
 * The row of low-profile buttons below a picker (`DatePicker`, `TimePicker`). The row is one tab
 * stop: Left and Right move the focus across the enabled buttons, and Up calls `onUp`. The keys
 * are captured at the window, because Bootstrap captures Up at the document for anything in a
 * `.dropdown-menu`.
 */
export default function PickerButtons({ buttons, onUp, className, children }: PickerButtonsProps) {
    const rowRef = useRef<HTMLDivElement>(null);
    const [ focusedKey, setFocusedKey ] = useState<string>();
    const enabledKeys = buttons.filter((button) => !button.isDisabled).map(({ key }) => key);
    const tabStop = focusedKey && enabledKeys.includes(focusedKey) ? focusedKey : enabledKeys[0];

    useCapturedKeys((e) => {
        const target = e.target instanceof HTMLElement ? e.target : null;
        if (!target || !rowRef.current?.contains(target)) return;
        const count = enabledKeys.length;
        const index = enabledKeys.indexOf(target.dataset.pickerButton ?? "");
        const forward = isRightToLeft() ? "ArrowLeft" : "ArrowRight";
        const back = isRightToLeft() ? "ArrowRight" : "ArrowLeft";
        if (e.key === forward) focusButton(enabledKeys[(index + 1) % count]);
        else if (e.key === back) focusButton(enabledKeys[(index - 1 + count) % count]);
        else if (e.key === "ArrowUp" && onUp) onUp();
        else return;
        e.preventDefault();
        e.stopPropagation();
    });

    function focusButton(key: string | undefined) {
        if (!key) return;
        setFocusedKey(key);
        rowRef.current?.querySelector<HTMLElement>(`[data-picker-button="${key}"]`)?.focus();
    }

    return (
        <div
            ref={rowRef} className={clsx("picker-buttons", className)} role="group"
            data-menu-keys={onUp ? "ArrowUp" : undefined}
        >
            {children}
            {buttons.map((button) => (
                <Button
                    key={button.key} text={button.text} title={button.title}
                    kind={button.isPrimary ? "primary" : "lowProfile"}
                    className={button.isPressed ? "active" : undefined}
                    aria-pressed={button.isPressed} disabled={button.isDisabled}
                    tabIndex={button.key === tabStop ? 0 : -1}
                    data-picker-button={button.key}
                    onClick={button.onClick}
                />
            ))}
        </div>
    );
}

/** Focuses the tab stop of the row of buttons in `root`. */
export function focusPickerButtons(root: HTMLElement | null) {
    root?.querySelector<HTMLElement>(".picker-buttons [tabindex='0']")?.focus();
}
