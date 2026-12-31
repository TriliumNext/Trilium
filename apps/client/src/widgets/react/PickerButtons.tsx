import "./PickerButtons.css";

import clsx from "clsx";
import type { ComponentChildren } from "preact";
import { useRef, useState } from "preact/hooks";

import { t } from "../../services/i18n";
import { useCapturedKeys } from "../launch_bar/CalendarViews";
import ActionButton from "./ActionButton";
import Button from "./Button";
import { isRightToLeft } from "./menu_context";
import ScrollableLabel from "./ScrollableLabel";

/** A button of the row that picks a value, such as today or no date. */
export interface PickerPreset {
    key: string;
    text: string;
    title?: string;
    /** Whether the picker shows this value as picked. */
    isPressed: boolean;
    isDisabled?: boolean;
    onClick(): void;
}

export interface PickerButtonsProps {
    /** The values to pick from, on a line that scrolls sideways when they do not fit. */
    presets: PickerPreset[];
    /** Adds a round Cancel button after the presets, which calls this. */
    onCancel?(): void;
    /** Adds a round Done button at the end of the row, which calls this. */
    onDone?(): void;
    /** Called for Up on a button, to move the focus into the picker above the row. */
    onUp?(): void;
    /** Whether the wheel scrolls the presets. Off by default, so that it scrolls the page. */
    enableScrollWheel?: boolean;
    className?: string;
    /** Shown after the presets, on their line. */
    children?: ComponentChildren;
}

/**
 * The row of buttons below a picker (`DatePicker`, `TimePicker`): the presets at its start and the
 * round Cancel and Done buttons at its end, or either of them alone in its center. The row is one
 * tab stop: Left and Right move the focus across the enabled buttons, and Up calls `onUp`. The keys
 * are captured at the window, because Bootstrap captures Up at the document for anything in a
 * `.dropdown-menu`.
 */
export default function PickerButtons({
    presets, onCancel, onDone, onUp, enableScrollWheel, className, children
}: PickerButtonsProps) {
    const rowRef = useRef<HTMLDivElement>(null);
    const [ focusedKey, setFocusedKey ] = useState<string>();
    const hasPresetLine = presets.length > 0 || !!children;
    const roundButtons = [
        { key: "cancel", icon: "bx bx-x", text: t("common.cancel"), onClick: onCancel },
        { key: "done", icon: "bx bx-check", text: t("date_picker.done"), onClick: onDone }
    ].filter(({ onClick }) => onClick);
    const enabledKeys = [ ...presets.filter(({ isDisabled }) => !isDisabled), ...roundButtons ]
        .map(({ key }) => key);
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
        const button = rowRef.current?.querySelector<HTMLElement>(`[data-picker-button="${key}"]`);
        button?.focus();
        // Browsers do not scroll to a focused button that is partly in view.
        button?.scrollIntoView({ block: "nearest" });
    }

    if (!hasPresetLine && roundButtons.length === 0) return null;

    return (
        <div
            ref={rowRef} className={clsx("picker-buttons", className)} role="group"
            data-menu-keys={onUp ? "ArrowUp" : undefined}
        >
            {hasPresetLine && (
                <ScrollableLabel className="picker-presets" isScrolledByWheel={enableScrollWheel}>
                    {presets.map(({ key, text, title, isPressed, isDisabled, onClick }) => (
                        <Button
                            key={key} text={text} title={title} kind="lowProfile"
                            className={isPressed ? "active" : undefined}
                            aria-pressed={isPressed} disabled={isDisabled}
                            tabIndex={key === tabStop ? 0 : -1}
                            data-picker-button={key}
                            onClick={onClick}
                        />
                    ))}
                    {children}
                </ScrollableLabel>
            )}
            {roundButtons.map(({ key, icon, text, onClick }) => (
                <ActionButton
                    key={key} className="picker-round-button" icon={icon} text={text}
                    noTooltipOnTouch
                    tabIndex={key === tabStop ? 0 : -1}
                    data-picker-button={key}
                    onClick={onClick}
                />
            ))}
        </div>
    );
}
