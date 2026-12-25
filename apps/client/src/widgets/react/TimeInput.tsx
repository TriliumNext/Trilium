import "./TimeInput.css";

import type { RefObject } from "preact";
import { useRef } from "preact/hooks";

import { t } from "../../services/i18n";
import {
    formatTime, getDateTextFormat, getTimeValueLimits, isTimeValue, parseTime, parseTimeText,
    readTimeValue
} from "../../utils/date_text";
import { formatTimeText, getTimePlaceholder } from "../../utils/formatters";
import type { focusTimeColumns } from "../launch_bar/CalendarTime";
import PickerInput, {
    fail, type FieldCheck, type FieldCommit, type FieldEditor, type FieldKind, pass,
    type PickerFieldProps, useInputHandle, usePickerDropdown, usePickerField
} from "./PickerInput";
import type TimePicker from "./TimePicker";

export interface TimeInputProps extends PickerFieldProps {
    /**
     * The time as `HH:mm`, which can have seconds that the field drops. Empty for no time. A new
     * value ends an edit. To end an edit and show the same value, call `cancel()` on the handle.
     */
    value: string | null | undefined;
    /**
     * Receives the new time as `HH:mm`, or `null` for an emptied field. The host gives it back as
     * `value` in the same update.
     */
    onChange(value: string | null): void;
    /** The first time that the field accepts, as `HH:mm`. The columns disable earlier times. */
    minTime?: string;
    /** The last time that the field accepts, as `HH:mm`. The columns disable later times. */
    maxTime?: string;
    /** Receives the methods that a host calls: the check, the commit, the cancel. */
    timeInputRef?: RefObject<TimeInputHandle | null>;
}

/** The methods that a host calls. */
export interface TimeInputHandle {
    /** Returns what `commit()` would return, and changes nothing. */
    check(): FieldCommit;
    /** Commits the edit, as Enter does, and returns the result. */
    commit(): FieldCommit;
    /** Ends the edit without a report, as Escape does. */
    cancel(): void;
    /** Focuses the text field, which opens its dropdown. */
    focus(): void;
}

/** The time of the examples in the messages: 2:30 PM. */
const EXAMPLE_TIME = "14:30";

/**
 * A text field for a time of the day, with the time columns of the month calendar in a dropdown
 * that opens when the field takes the focus. It reads AM and PM in any of their names, and a time
 * without them on the 24-hour clock: `01:32 AM` and `17:50` are both times. A commit (Enter,
 * _Done_, the focus leaving the field and its dropdown, or `commit()`) reports a valid edit as
 * `HH:mm` and writes it in the format of the formatting locale; text that is not a time stays, with
 * a message under the field. A time picked in the columns and _No time_ wait for _Done_, and
 * _Cancel_ and Escape take them back. On mobile, the field takes no typing, only the picks of the
 * dropdown.
 */
export default function TimeInput(props: TimeInputProps) {
    const rootRef = useRef<HTMLDivElement>(null);
    const field = usePickerField(props, TIME_FIELD);
    useInputHandle(props.timeInputRef, () => {
        const { check, commit, cancel, focus } = field;
        return { check, commit, cancel, focus };
    });
    const dropdown = usePickerDropdown(field, rootRef, {
        load: loadPickerModule,
        focus: (module, popup) => module.focusTimeColumns(popup, { preventScroll: true })
    });
    const Picker = dropdown.module?.TimePicker;

    return (
        <PickerInput
            kindClassName="time-input"
            props={props}
            field={field}
            dropdown={dropdown}
            rootRef={rootRef}
            hasDropdown
            icon="bx-time"
            openLabel={t("time_input.open_picker")}
            chooseLabel={t("time_input.choose_time")}
            placeholder={getTimePlaceholder()}
            example={formatTimeText(EXAMPLE_TIME)}
        >
            {Picker && (
                <Picker
                    time={field.draft}
                    onTimeChange={(time) => {
                        field.rememberPicks();
                        field.pickTime(time);
                    }}
                    isTimeRequired={!!props.isRequired}
                    onClear={props.isRequired ? undefined : () => {
                        field.rememberPicks();
                        field.clear();
                    }}
                    onCancel={dropdown.undo}
                    onDone={() => {
                        field.confirmTime();
                        dropdown.finish();
                    }}
                    minTime={props.minTime}
                    maxTime={props.maxTime}
                    enableScrollWheel
                />
            )}
        </PickerInput>
    );
}

/** The code of the picker, which a field loads when it is first used. */
interface PickerModule {
    TimePicker: typeof TimePicker;
    focusTimeColumns: typeof focusTimeColumns;
}

let pickerModule: Promise<PickerModule> | undefined;

function loadPickerModule() {
    pickerModule ??= Promise.all([ import("./TimePicker"), import("../launch_bar/CalendarTime") ])
        .then(([ picker, columns ]) => ({
            TimePicker: picker.default,
            focusTimeColumns: columns.focusTimeColumns
        }));
    return pickerModule;
}

type TimePicks = ReturnType<typeof createTimePicks>;

/** How a time field reads, writes and checks its text. Its draft is the time, as `HH:mm`. */
const TIME_FIELD: FieldKind<TimeInputProps, string | undefined, TimePicks> = {
    noDraft: undefined,
    getRequiredMessage: () => t("time_input.time_required"),
    getValueText(value) {
        const time = readTimeValue(value);
        return time ? formatTimeText(time) : value;
    },
    getValueDraft: (value) => readTimeValue(value),
    getPickText: (time) => (time ? formatTimeText(time) : ""),
    getTypedDraft: (text, draft) => parseTimeText(text, getDateTextFormat()) ?? draft,
    checkText(text, props) {
        const time = parseTimeText(text, getDateTextFormat());
        if (!time) return failInvalid();
        return checkLimits(time, props) ?? pass(time);
    },
    checkValue(value, props) {
        const time = readTimeValue(value);
        if (!time) return failInvalid();
        return checkLimits(time, props) ?? pass(value);
    },
    createPicks: createTimePicks
};

/** The picks of a time field: a time, and the time that _Done_ confirms. */
function createTimePicks(editor: FieldEditor<TimeInputProps, string | undefined>) {
    return {
        /** Sets the time, or empties the field with `undefined`, as the columns do. */
        pickTime(time: string | undefined) {
            if (!editor.isLocked() && (time === undefined || isTimeValue(time))) {
                editor.setPick(time);
            }
        },
        /**
         * Gives an empty required field the time that the columns show: the first that the limits
         * allow. The columns of an optional field show no time for it.
         */
        confirmTime() {
            const { isRequired, minTime, maxTime } = editor.getProps();
            if (editor.isLocked() || !isRequired || editor.getText().trim()) return;
            editor.setPick(formatTime(getTimeValueLimits(minTime, maxTime).min));
        }
    };
}

/** The failure of `time` outside the limits, or `undefined` for a time inside them. */
function checkLimits(time: string, { minTime, maxTime }: TimeInputProps): FieldCheck | undefined {
    const limits = getTimeValueLimits(minTime, maxTime);
    const minutes = parseTime(time);
    if (minutes < limits.min) {
        return fail(t("time_input.before_min", { time: formatTimeText(formatTime(limits.min)) }));
    }
    if (minutes > limits.max) {
        return fail(t("time_input.after_max", { time: formatTimeText(formatTime(limits.max)) }));
    }
    return undefined;
}

function failInvalid() {
    return fail(t("time_input.invalid", { example: formatTimeText(EXAMPLE_TIME) }));
}
