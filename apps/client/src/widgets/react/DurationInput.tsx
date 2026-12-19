import "./DurationInput.css";

import type { RefObject, TargetedFocusEvent, TargetedKeyboardEvent } from "preact";
import { useRef, useState } from "preact/hooks";

import { t } from "../../services/i18n";
import { formatShortcut, joinShortcut } from "../../services/keyboard_shortcut_display";
import { type DropdownCloseReason, type DropdownHandle, DropdownPanel } from "./Dropdown";
import DurationPicker, {
    DURATION_UNITS, getMaxAmount, getUnitName, type PickedDuration, withUnit
} from "./DurationPicker";
import FormSelect from "./FormSelect";
import FormTextBox from "./FormTextBox";
import { getTabStops, isInsideOrOwned } from "./open_popups";

export interface DurationInputProps {
    value: PickedDuration;
    /** Receives each change: a typed amount, a unit, or a pick in the picker. */
    onChange(value: PickedDuration): void;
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
 * A duration in a number box and a list of units, with a button that opens `DurationPicker` in a
 * dropdown. A typed amount outside the range of the unit is set to the nearest amount of the range.
 * In the number box, F4 opens or closes the dropdown, Alt+Down opens it and focuses the picker, and
 * Alt+Up closes it.
 */
export default function DurationInput({ value, onChange, id, inputRef }: DurationInputProps) {
    const frameRef = useRef<HTMLDivElement>(null);
    const popupRef = useRef<HTMLDivElement>(null);
    const ownInputRef = useRef<HTMLInputElement>(null);
    const boxRef = inputRef ?? ownInputRef;
    const dropdownRef = useRef<DropdownHandle | null>(null);
    const isOpenRef = useRef(false);
    const isFocusRequested = useRef(false);
    const [ edit, setEdit ] = useState<AmountEdit | null>(null);
    const openLabel = t("duration_picker.open_picker");

    function focusPicker() {
        isFocusRequested.current = false;
        popupRef.current?.querySelector<HTMLElement>("[role='spinbutton']")?.focus();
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
        } else {
            return;
        }
        e.preventDefault();
        e.stopPropagation();
    }

    /** Closes the dropdown once the focus has left the field and the dropdown. */
    function onFocusOut(e: TargetedFocusEvent<HTMLElement>) {
        const frame = frameRef.current;
        // A window that loses the focus keeps it in the field.
        if (!frame || isInsideOrOwned(frame, e.relatedTarget) || !document.hasFocus()) return;
        dropdownRef.current?.hide();
    }

    /** Focuses the number box on Tab at the end of the dropdown, or on Shift+Tab at its start. */
    function onPopupKeyDown(e: TargetedKeyboardEvent<HTMLDivElement>) {
        if (e.key !== "Tab" || e.defaultPrevented) return;
        const stops = getTabStops(e.currentTarget);
        if (e.target !== (e.shiftKey ? stops[0] : stops.at(-1))) return;
        e.preventDefault();
        boxRef.current?.focus();
    }

    function onHidden(reason: DropdownCloseReason) {
        isOpenRef.current = false;
        if (reason !== "handle" && reason !== "outside") {
            boxRef.current?.focus();
        }
    }

    return (
        <div ref={frameRef} className="input-group duration-input" onFocusOut={onFocusOut}>
            <FormTextBox
                id={id}
                inputRef={boxRef}
                className="duration-input-amount"
                type="number"
                min={1}
                max={getMaxAmount(value.unit)}
                step={1}
                allowEmpty
                currentValue={edit?.amount === value.amount ? edit.text : String(value.amount)}
                aria-label={t("duration_picker.amount")}
                onChange={(text) => {
                    const amount = parseInt(text, 10);
                    const isAmount = Number.isFinite(amount);
                    setEdit({ text, amount: isAmount ? amount : value.amount });
                    if (isAmount && amount !== value.amount) {
                        onChange({ ...value, amount });
                    }
                }}
                onBlur={() => setEdit(null)}
                onKeyDown={onKeyDown}
            />
            <FormSelect
                className="duration-input-unit"
                values={DURATION_UNITS.map((unit) => ({
                    unit, name: getUnitName(unit, value.amount)
                }))}
                keyProperty="unit"
                titleProperty="name"
                currentValue={value.unit}
                aria-label={t("duration_picker.unit")}
                onChange={(picked) => {
                    const unit = DURATION_UNITS.find((candidate) => candidate === picked);
                    if (unit) {
                        onChange(withUnit(value, unit));
                    }
                }}
            />
            <DropdownPanel
                dropdownRef={dropdownRef}
                anchorRef={frameRef}
                hasPopup="dialog"
                placement="bottom"
                hasArrow
                offset={FOCUS_OUTLINE_WIDTH + ARROW_GAP}
                autoClose="outside"
                icon="bx-chevron-down"
                title={`${openLabel} (${joinShortcut(formatShortcut("F4"))})`}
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
                    <DurationPicker value={value} onChange={onChange} enableScrollWheel />
                </div>
            </DropdownPanel>
        </div>
    );
}
