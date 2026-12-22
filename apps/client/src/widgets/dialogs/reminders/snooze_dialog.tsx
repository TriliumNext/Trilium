import "./snooze_dialog.css";

import {
    parseReminderDuration,
    reminderDurationToMinutes
} from "@triliumnext/commons/src/lib/reminders/durations.js";
import {
    addMonths,
    getWallClockNow,
    MINUTES_PER_DAY
} from "@triliumnext/commons/src/lib/reminders/local_time.js";
import { useRef, useState } from "preact/hooks";

import { t } from "../../../services/i18n";
import options from "../../../services/options";
import { isMobile } from "../../../services/utils";
import { UNIT_MINUTES as EXACT_UNIT_MINUTES } from "../../collections/reminder_model";
import Button from "../../react/Button";
import DurationInput from "../../react/DurationInput";
import DurationPicker, {
    DURATION_UNITS, type DurationUnit, getMaxAmount, type PickedDuration
} from "../../react/DurationPicker";
import { useTriliumEvent } from "../../react/hooks/events";
import Modal from "../../react/Modal";
import { closeOpenPopups } from "../../react/open_popups";

/** What `showSnoozeReminderDialog` opens the dialog with. */
export interface SnoozeDialogOptions {
    /** The duration that the dialog shows first, as a reminder writes it, such as `15m`. */
    duration: string;
    /** Called once with the duration to snooze for, or with `null` for a dialog closed without. */
    callback(duration: string | null): void;
}

/** The duration that the dialog shows for a duration that does not read. */
const DEFAULT_DURATION: PickedDuration = { amount: 10, unit: "minutes" };

/** The length of each unit in minutes, a month at its mean length. */
const UNIT_MINUTES: Record<DurationUnit, number> = {
    ...EXACT_UNIT_MINUTES,
    months: (365.2425 / 12) * MINUTES_PER_DAY
};

/** The units that a duration can fill exactly, the largest first. A month has no fixed length. */
const EXACT_UNITS: readonly DurationUnit[] = [ "days", "hours", "minutes" ];

/** The letter of each unit in a reminder's duration. */
const UNIT_LETTERS: Record<Exclude<DurationUnit, "months">, string> = {
    minutes: "m",
    hours: "h",
    days: "d"
};

/**
 * The dialog for a snooze of the user's own duration, which _Custom_ of the snooze picker opens:
 * the duration field on desktop, and the duration picker itself on mobile.
 */
export default function SnoozeReminderDialog() {
    const [ request, setRequest ] = useState<SnoozeDialogOptions | null>(null);
    const [ shown, setShown ] = useState(false);
    const [ duration, setDuration ] = useState(DEFAULT_DURATION);
    const inputRef = useRef<HTMLInputElement>(null);
    /** The duration to snooze for, reported once the dialog has closed. */
    const answer = useRef<string | null>(null);

    useTriliumEvent("showSnoozeReminderDialog", (next) => {
        request?.callback(null);
        // The notification panel (1200) is above the dialog.
        closeOpenPopups();
        answer.current = null;
        setRequest(next);
        setDuration(toPickedDuration(next.duration));
        setShown(true);
    });

    return (
        <Modal
            className="snooze-reminder-dialog"
            title={t("reminders.snooze_title")}
            size="sm"
            stackable
            // Above the quick edit popup (999) and below the panels of dropdowns (1200).
            zIndex={1100}
            show={shown}
            onShown={() => {
                inputRef.current?.focus();
                inputRef.current?.select();
            }}
            onSubmit={() => {
                answer.current = toSnoozeDuration(duration, getToday());
                setShown(false);
            }}
            onHidden={() => {
                setShown(false);
                request?.callback(answer.current);
                setRequest(null);
            }}
            footer={<>
                <Button text={t("modal.cancel")} onClick={() => setShown(false)} />
                <Button text={t("reminders.snooze")} kind="primary" keyboardShortcut="Enter" />
            </>}
        >
            {isMobile() ? (
                <DurationPicker value={duration} onChange={setDuration} enableScrollWheel />
            ) : (
                <DurationInput value={duration} onChange={setDuration} inputRef={inputRef} />
            )}
        </Modal>
    );
}

/**
 * The amount and the unit that show `text`, a duration as a reminder writes it: the largest unit
 * that the duration fills exactly, or else the nearest amount of the first unit, from minutes up,
 * whose range is long enough.
 */
export function toPickedDuration(text: string): PickedDuration {
    const duration = parseReminderDuration(text, "snooze");
    if (!duration) {
        return DEFAULT_DURATION;
    }

    const total = reminderDurationToMinutes(duration);
    const isInRange = (unit: DurationUnit) => total <= getMaxAmount(unit) * UNIT_MINUTES[unit];
    const exact = EXACT_UNITS.find((unit) => isInRange(unit) && total % UNIT_MINUTES[unit] === 0);
    if (exact) {
        return { amount: total / UNIT_MINUTES[exact], unit: exact };
    }
    const unit = DURATION_UNITS.find(isInRange) ?? "months";
    return { amount: Math.min(Math.round(total / UNIT_MINUTES[unit]), getMaxAmount(unit)), unit };
}

/**
 * The duration that a snooze for `duration` sends. A number of months is sent as the days from
 * `today` to the same day of the month that many months later.
 */
export function toSnoozeDuration({ amount, unit }: PickedDuration, today: number): string {
    if (unit === "months") {
        return `${addMonths(today, amount) - today}d`;
    }
    return `${amount}${UNIT_LETTERS[unit]}`;
}

/** Today on the clock of the reminder zone, as a day. */
function getToday() {
    return Math.floor(getWallClockNow(options.get("reminderTimeZone")) / MINUTES_PER_DAY);
}
