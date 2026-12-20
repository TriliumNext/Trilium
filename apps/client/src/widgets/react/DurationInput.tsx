import "./DurationInput.css";

import clsx from "clsx";
import type {
    RefObject, TargetedFocusEvent, TargetedKeyboardEvent, TargetedMouseEvent
} from "preact";
import { useRef, useState } from "preact/hooks";

import { t } from "../../services/i18n";
import { formatShortcut, joinShortcut } from "../../services/keyboard_shortcut_display";
import { isMobile } from "../../services/utils";
import { type DropdownCloseReason, type DropdownHandle, DropdownPanel } from "./Dropdown";
import DurationPicker, {
    DURATION_UNITS, type DurationUnit, getLargestAmount, getUnitName, type MaxAmounts,
    type PickedDuration, withUnit
} from "./DurationPicker";
import FormSelect from "./FormSelect";
import FormTextBox from "./FormTextBox";
import { getTabStops, isInsideOrOwned } from "./open_popups";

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
    /** Disables the amounts above these, and the units without an amount left. */
    maxAmounts?: MaxAmounts;
    disabled?: boolean;
    /** The accessible name of the field, where no `<label>` names it. */
    label?: string;
    /** The id of the number box, or on mobile of the button, for a `<label for>`. */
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
 * A duration in a number box and a list of units, with a button that opens `DurationPicker` in a
 * dropdown. A typed amount outside the range of the unit is set to the nearest amount of the range.
 * In the number box, F4 opens or closes the dropdown, Alt+Down opens it and focuses the picker,
 * Alt+Up closes it, and Page Down and Page Up pick the next and the previous unit, going round past
 * either end. On mobile, the box and the list only show the value, and a tap on the field opens the
 * picker, as a bottom sheet on a phone.
 */
export default function DurationInput({
    value, onChange, units = DURATION_UNITS, maxAmounts, disabled, label, id, inputRef
}: DurationInputProps) {
    const frameRef = useRef<HTMLDivElement>(null);
    const popupRef = useRef<HTMLDivElement>(null);
    const ownInputRef = useRef<HTMLInputElement>(null);
    const boxRef = inputRef ?? ownInputRef;
    const dropdownRef = useRef<DropdownHandle | null>(null);
    const isOpenRef = useRef(false);
    const isFocusRequested = useRef(false);
    const [ edit, setEdit ] = useState<AmountEdit | null>(null);
    const isMobileForm = isMobile();
    const openLabel = t("duration_picker.open_picker");
    const buttonTitle = isMobileForm
        ? undefined
        : `${openLabel} (${joinShortcut(formatShortcut("F4"))})`;

    function focusPicker() {
        isFocusRequested.current = false;
        popupRef.current?.querySelector<HTMLElement>("[role='spinbutton']")?.focus();
    }

    /** Focuses the number box, or on mobile the button. */
    function focusField() {
        if (isMobileForm) {
            frameRef.current?.querySelector<HTMLElement>(".duration-input-button")?.focus();
        } else {
            boxRef.current?.focus();
        }
    }

    /** Reports a typed amount, set within the amounts of the unit that can be picked. */
    function typeAmount(text: string) {
        const typed = parseInt(text, 10);
        if (!Number.isFinite(typed)) {
            setEdit({ text, amount: value.amount });
            return;
        }
        const largest = Math.max(getLargestAmount(value.unit, maxAmounts), 1);
        const amount = Math.min(Math.max(typed, 1), largest);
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
                onChange(withUnit(value, unit, maxAmounts));
                return;
            }
        }
    }

    function onKeyDown(e: TargetedKeyboardEvent<HTMLInputElement>) {
        const isPlain = !e.ctrlKey && !e.metaKey && !e.shiftKey;
        if (e.key === "F4" && isPlain && !e.altKey) {
            dropdownRef.current?.toggle();
        } else if (e.key === "ArrowDown" && isPlain && e.altKey) {
            if (isOpenRef.current) {
                focusPicker();
            } else {
                isFocusRequested.current = true;
                dropdownRef.current?.show();
            }
        } else if (e.key === "ArrowUp" && isPlain && e.altKey) {
            dropdownRef.current?.hide();
        } else if ((e.key === "PageDown" || e.key === "PageUp") && isPlain && !e.altKey) {
            cycleUnit(e.key === "PageDown" ? 1 : -1);
        } else {
            return;
        }
        e.preventDefault();
        e.stopPropagation();
    }

    /** Opens the picker for a tap on the box or the list of the mobile form. */
    function onFrameClick(e: TargetedMouseEvent<HTMLDivElement>) {
        // The box and the list are inert, so a tap on them lands on the frame.
        if (e.target === e.currentTarget) {
            dropdownRef.current?.show();
        }
    }

    /** Closes the dropdown once the focus has left the field and the dropdown. */
    function onFocusOut(e: TargetedFocusEvent<HTMLElement>) {
        const frame = frameRef.current;
        // A window that loses the focus keeps it in the field.
        if (!frame || isInsideOrOwned(frame, e.relatedTarget) || !document.hasFocus()) return;
        dropdownRef.current?.hide();
    }

    /** Focuses the field on Tab at the end of the dropdown, or on Shift+Tab at its start. */
    function onPopupKeyDown(e: TargetedKeyboardEvent<HTMLDivElement>) {
        if (e.key !== "Tab" || e.defaultPrevented) return;
        const stops = getTabStops(e.currentTarget);
        if (e.target !== (e.shiftKey ? stops[0] : stops.at(-1))) return;
        e.preventDefault();
        focusField();
    }

    function onHidden(reason: DropdownCloseReason) {
        isOpenRef.current = false;
        if (reason !== "handle" && reason !== "outside") {
            boxRef.current?.focus();
        }
    }

    return (
        <div
            ref={frameRef}
            className={clsx("input-group duration-input", isMobileForm && "duration-input-mobile")}
            onFocusOut={onFocusOut}
            onClick={isMobileForm && !disabled ? onFrameClick : undefined}
        >
            <FormTextBox
                id={isMobileForm ? undefined : id}
                inputRef={boxRef}
                className="duration-input-amount"
                type="number"
                step={1}
                allowEmpty
                inert={isMobileForm}
                disabled={disabled}
                currentValue={edit?.amount === value.amount ? edit.text : String(value.amount)}
                aria-label={label ?? t("duration_picker.amount")}
                onChange={typeAmount}
                onBlur={() => setEdit(null)}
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
                        onChange(withUnit(value, unit, maxAmounts));
                    }
                }}
            />
            <DropdownPanel
                id={isMobileForm ? id : undefined}
                dropdownRef={dropdownRef}
                anchorRef={frameRef}
                hasPopup="dialog"
                placement="bottom"
                hasArrow
                offset={FOCUS_OUTLINE_WIDTH + ARROW_GAP}
                autoClose="outside"
                mobileBottomSheet
                disabled={disabled}
                icon="bx-chevron-down"
                title={buttonTitle}
                bareButton
                noSelectButtonStyle
                hideToggleArrow
                buttonClassName="input-group-text duration-input-button"
                buttonProps={isMobileForm ? { "aria-label": label ?? openLabel } : {
                    tabIndex: -1,
                    "aria-label": openLabel,
                    // The focus stays in the number box.
                    onMouseDown: (e) => e.preventDefault()
                }}
                dropdownContainerClassName="duration-input-popup"
                onShown={() => {
                    isOpenRef.current = true;
                }}
                onHidden={onHidden}
                onPlaced={() => {
                    if (isFocusRequested.current) {
                        focusPicker();
                    }
                }}
            >
                <div
                    ref={popupRef}
                    role="dialog"
                    className="duration-input-dialog"
                    aria-label={t("duration_picker.choose_duration")}
                    onFocusOut={onFocusOut}
                    onKeyDown={onPopupKeyDown}
                >
                    <DurationPicker
                        value={value} onChange={onChange} units={units} maxAmounts={maxAmounts}
                        enableScrollWheel
                    />
                </div>
            </DropdownPanel>
        </div>
    );
}
