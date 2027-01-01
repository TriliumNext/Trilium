import "./DurationInput.css";

import clsx from "clsx";
import type { RefObject, TargetedKeyboardEvent, TargetedMouseEvent } from "preact";
import { useRef, useState } from "preact/hooks";

import { t } from "../../services/i18n";
import { formatShortcut, joinShortcut } from "../../services/keyboard_shortcut_display";
import { isMobile } from "../../services/utils";
import { DropdownPanel } from "./Dropdown";
import DurationPicker, {
    DURATION_UNITS, type DurationUnit, getLargestAmount, getMaxAmount, getUnitName,
    type MaxAmounts, type PickedDuration
} from "./DurationPicker";
import FormSelect from "./FormSelect";
import FormTextBox from "./FormTextBox";
import { PickerDialog, usePickerDropdown } from "./PickerInput";

export interface DurationInputProps {
    /** The duration. An amount outside the range of its unit shows as it is. */
    value: PickedDuration;
    /** Receives each change: a typed amount, a unit, or a pick in the picker. */
    onChange(value: PickedDuration): void;
    /**
     * The units of the list and of the picker, in the order of `DURATION_UNITS`. All of them by
     * default.
     */
    units?: readonly DurationUnit[];
    /**
     * The largest amounts of the number box, which can be above the ranges of the picker. A unit
     * without an amount left is disabled. The other units take the ranges of the picker.
     */
    maxAmounts?: MaxAmounts;
    disabled?: boolean;
    /** The accessible name of the field, where no `<label>` names it. */
    label?: string;
    /** The id of the number box, for a `<label for>`. */
    id?: string;
    inputRef?: RefObject<HTMLInputElement | null>;
}

/** What the number box shows while the user types: the text, and the amount read from it. */
interface AmountEdit {
    text: string;
    amount: number;
}

/** The gap, in pixels, between the field and the tip of the dropdown's arrow. */
const ARROW_GAP = 3;
/** The width of the field's focus outline: `.input-group:focus-within` in theme-next/forms.css. */
const FOCUS_OUTLINE_WIDTH = 3;

/**
 * A duration in a number box and a list of units, with `DurationPicker` in a dropdown that opens
 * when the box takes the focus. A typed amount is set between 1 and the largest amount of the unit.
 * In the number box, F4 opens or closes the dropdown, Alt+Down focuses the picker, Alt+Up closes
 * it, and Page Down and Page Up pick the next and the previous unit, going round past either end.
 * On mobile, the box and the list only show the value, and a tap on the field opens the picker, as
 * a bottom sheet on a phone.
 */
export default function DurationInput({
    value, onChange, units = DURATION_UNITS, maxAmounts, disabled, label, id, inputRef
}: DurationInputProps) {
    const frameRef = useRef<HTMLDivElement>(null);
    const ownInputRef = useRef<HTMLInputElement>(null);
    const boxRef = inputRef ?? ownInputRef;
    const [ edit, setEdit ] = useState<AmountEdit | null>(null);
    const isMobileForm = isMobile();
    const openLabel = t("duration_picker.open_picker");
    const buttonTitle = `${openLabel} (${joinShortcut(formatShortcut("F4"))})`;
    const dropdown = usePickerDropdown({ focus: () => boxRef.current?.focus() }, frameRef, {
        focus: (_module, popup) =>
            popup.querySelector<HTMLElement>("[role='spinbutton']")?.focus()
    });

    /** A duration in `unit`, with `amount` set within the amounts of the number box. */
    function limitDuration(amount: number, unit: DurationUnit): PickedDuration {
        const largest = Math.max(maxAmounts?.[unit] ?? getMaxAmount(unit), 1);
        return { amount: Math.min(Math.max(amount, 1), largest), unit };
    }

    /** Reports a typed amount, set within the amounts of the number box. */
    function typeAmount(text: string) {
        const typed = parseInt(text, 10);
        if (!Number.isFinite(typed)) {
            setEdit({ text, amount: value.amount });
            return;
        }
        const { amount } = limitDuration(typed, value.unit);
        setEdit({ text: amount === typed ? text : String(amount), amount });
        if (amount !== value.amount) {
            onChange({ ...value, amount });
        }
    }

    /**
     * Reports the next unit that has an amount to pick, or the previous one for a `step` of -1,
     * going round past either end.
     */
    function cycleUnit(step: 1 | -1) {
        const from = units.indexOf(value.unit);
        for (let distance = 1; distance < units.length; distance++) {
            const unit = units[(from + step * distance + units.length) % units.length];
            if (getLargestAmount(unit, maxAmounts) >= 1) {
                onChange(limitDuration(value.amount, unit));
                return;
            }
        }
    }

    function onKeyDown(e: TargetedKeyboardEvent<HTMLInputElement>) {
        if (!handleKey(e)) return;
        e.preventDefault();
        e.stopPropagation();
    }

    /** Handles a key in the number box, and returns whether the key goes no further. */
    function handleKey(e: KeyboardEvent) {
        // Down without Alt steps the number.
        const isStep = e.key === "ArrowDown" && !e.altKey;
        if (!isStep && dropdown.handleKey(e)) return true;
        if (e.key === "Enter") {
            // The key goes on to the host, which can submit a form.
            dropdown.close(false);
            return false;
        }
        const isPlain = !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey;
        if (!isPlain || (e.key !== "PageDown" && e.key !== "PageUp")) return false;
        cycleUnit(e.key === "PageDown" ? 1 : -1);
        return true;
    }

    /** Closes the picker at a press on the list of units, which would open over it. */
    function onFrameMouseDown(e: TargetedMouseEvent<HTMLDivElement>) {
        if (e.target instanceof HTMLSelectElement) {
            dropdown.close(false);
        }
    }

    /** Opens the picker for a tap on the list of the mobile form. */
    function onFrameClick(e: TargetedMouseEvent<HTMLDivElement>) {
        // The list is inert, so a tap on it lands on the frame.
        if (e.target === e.currentTarget) {
            dropdown.open(false);
        }
    }

    return (
        <div
            ref={frameRef}
            className={clsx("input-group duration-input", isMobileForm && "duration-input-mobile")}
            onFocusOut={dropdown.onFocusOut}
            onMouseDown={onFrameMouseDown}
            onClick={isMobileForm && !disabled ? onFrameClick : undefined}
        >
            <FormTextBox
                id={id}
                inputRef={boxRef}
                className="duration-input-amount"
                type="number"
                step={1}
                allowEmpty
                // On mobile, the picker edits the field, so that no keyboard shows over it.
                readOnly={isMobileForm}
                disabled={disabled}
                currentValue={edit?.amount === value.amount ? edit.text : String(value.amount)}
                aria-label={label ?? t("duration_picker.amount")}
                onChange={typeAmount}
                onBlur={() => setEdit(null)}
                onFocus={dropdown.onFieldFocus}
                // A box that has the focus already gets no `focus` event.
                onClick={() => dropdown.open(false)}
                onKeyDown={onKeyDown}
            />
            <FormSelect
                className="duration-input-unit"
                values={units.map((unit) => ({
                    unit,
                    name: getUnitName(unit, value.amount),
                    isDisabled: getLargestAmount(unit, maxAmounts) < 1
                }))}
                keyProperty="unit"
                titleProperty="name"
                disabledProperty="isDisabled"
                currentValue={value.unit}
                disabled={disabled}
                inert={isMobileForm}
                aria-label={t("duration_picker.unit")}
                onChange={(picked) => {
                    const unit = units.find((candidate) => candidate === picked);
                    if (unit) {
                        onChange(limitDuration(value.amount, unit));
                    }
                }}
            />
            <DropdownPanel
                dropdownRef={dropdown.ref}
                anchorRef={frameRef}
                hasPopup="dialog"
                placement="bottom"
                hasArrow
                offset={FOCUS_OUTLINE_WIDTH + ARROW_GAP}
                autoClose="outside"
                mobileBottomSheet
                disabled={disabled}
                icon="bx-chevron-down"
                title={isMobileForm ? undefined : buttonTitle}
                bareButton
                noSelectButtonStyle
                hideToggleArrow
                buttonClassName="input-group-text duration-input-button"
                buttonProps={{
                    tabIndex: -1,
                    "aria-label": openLabel,
                    // The focus stays in the number box.
                    onMouseDown: (e) => e.preventDefault()
                }}
                dropdownContainerClassName="duration-input-popup"
                onShown={dropdown.onShown}
                onHidden={dropdown.onHidden}
                onPlaced={dropdown.onPlaced}
            >
                <PickerDialog label={t("duration_picker.choose_duration")} dropdown={dropdown}>
                    <DurationPicker
                        value={value} onChange={onChange} units={units} maxAmounts={maxAmounts}
                        enableScrollWheel
                    />
                </PickerDialog>
            </DropdownPanel>
        </div>
    );
}
