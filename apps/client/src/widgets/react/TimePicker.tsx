import "../launch_bar/CalendarWidget.css";
import "./TimePicker.css";

import { useRef } from "preact/hooks";

import { t } from "../../services/i18n";
import { formatTime, getTimeValueLimits, isTimeValue, parseTime } from "../../utils/date_text";
import CalendarTime, { focusTimeColumns } from "../launch_bar/CalendarTime";
import PickerButtons, { type PickerButton } from "./PickerButtons";

export interface TimePickerProps {
    /**
     * The time shown, as `HH:mm`. Without it, the columns show `minTime`, or else midnight, and
     * with `isTimeRequired` off "--".
     */
    time: string | undefined;
    /**
     * Receives the time that a column moved to, as `HH:mm`, within the limits, or `undefined` when
     * the time is cleared.
     */
    onTimeChange(time: string | undefined): void;
    /**
     * Whether the columns always show a time. On by default. Off: the hours and the minutes have a
     * "--" entry for no time, the time is picked once both have a value, and a button after the
     * columns clears it.
     */
    isTimeRequired?: boolean;
    /** Adds a Clear button, which calls this. */
    onClear?(): void;
    /** Adds a Cancel button, which calls this. */
    onCancel?(): void;
    /** Adds a Done button, which calls this. */
    onDone?(): void;
    /** The first time that the columns offer, as `HH:mm`. The times before it are disabled. */
    minTime?: string;
    /** The last time that the columns offer, as `HH:mm`. */
    maxTime?: string;
    /**
     * Whether a notch of the wheel moves a column. Off by default, so that the wheel scrolls the
     * page. Turn it on where the picker is shown in a popup.
     */
    enableScrollWheel?: boolean;
}

/**
 * The time columns of the month calendar: the hours, the minutes, and AM or PM on a 12-hour
 * clock, above the buttons of the picker. Up on a button moves the focus to the hours.
 */
export default function TimePicker({
    time, onTimeChange, isTimeRequired, onClear, onCancel, onDone, minTime, maxTime,
    enableScrollWheel
}: TimePickerProps) {
    const rootRef = useRef<HTMLDivElement>(null);
    const limits = getTimeValueLimits(minTime, maxTime);
    const buttons: PickerButton[] = [];
    if (onClear) buttons.push({ key: "clear", text: t("date_picker.clear"), onClick: onClear });
    if (onCancel) buttons.push({ key: "cancel", text: t("common.cancel"), onClick: onCancel });
    if (onDone) {
        buttons.push({
            key: "done", text: t("date_picker.done"), isPrimary: true, onClick: onDone
        });
    }

    return (
        <div ref={rootRef} className="calendar-dropdown-widget time-picker">
            <CalendarTime
                time={time && isTimeValue(time) ? parseTime(time) : undefined}
                onChange={(minutes) => {
                    onTimeChange(minutes === undefined ? undefined : formatTime(minutes));
                }}
                limits={limits}
                isRequired={isTimeRequired}
                enableScrollWheel={enableScrollWheel}
            />
            {buttons.length > 0 && (
                <PickerButtons buttons={buttons} onUp={() => focusTimeColumns(rootRef.current)} />
            )}
        </div>
    );
}
