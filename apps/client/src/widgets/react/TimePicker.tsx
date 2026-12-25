import "../launch_bar/CalendarWidget.css";
import "./TimePicker.css";

import { useRef, useState } from "preact/hooks";

import { t } from "../../services/i18n";
import { formatTime, getTimeValueLimits, isTimeValue, parseTime } from "../../utils/date_text";
import CalendarTime, { focusTimeColumns } from "../launch_bar/CalendarTime";
import PickerButtons, { type PickerPreset } from "./PickerButtons";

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
    /** Adds a _No time_ button, which calls this. It is pressed while there is no `time`. */
    onClear?(): void;
    /** Adds a round Cancel button with an X, which calls this. */
    onCancel?(): void;
    /** Adds a round Done button with a check mark, which calls this. */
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
    /** Counts the presses of _No time_, each of which resets the columns. */
    const [ clearCount, setClearCount ] = useState(0);
    const limits = getTimeValueLimits(minTime, maxTime);
    const minutes = time && isTimeValue(time) ? parseTime(time) : undefined;
    const presets: PickerPreset[] = [];
    if (onClear) {
        presets.push({
            key: "clear", text: t("date_picker.no_time"), isPressed: minutes === undefined,
            onClick: () => {
                setClearCount((count) => count + 1);
                onClear();
            }
        });
    }

    return (
        <div ref={rootRef} className="calendar-dropdown-widget time-picker">
            <CalendarTime
                time={minutes}
                onChange={(next) => {
                    onTimeChange(next === undefined ? undefined : formatTime(next));
                }}
                limits={limits}
                isRequired={isTimeRequired}
                enableScrollWheel={enableScrollWheel}
                timeKey={String(clearCount)}
            />
            <PickerButtons
                presets={presets} onCancel={onCancel} onDone={onDone}
                onUp={() => focusTimeColumns(rootRef.current)} enableScrollWheel={enableScrollWheel}
            />
        </div>
    );
}
