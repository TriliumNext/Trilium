import "./DurationPicker.css";

import { useMemo } from "preact/hooks";

import { t } from "../../services/i18n";
import PickerColumn from "./PickerColumn";

/** A unit of the duration picker. */
export type DurationUnit = "minutes" | "hours" | "days" | "months";

/** A duration as a whole number of one unit, from 1 to the largest amount of the unit. */
export interface PickedDuration {
    amount: number;
    unit: DurationUnit;
}

/** The units, in the order of their column. */
export const DURATION_UNITS: readonly DurationUnit[] = [ "minutes", "hours", "days", "months" ];

const MAX_AMOUNTS: Record<DurationUnit, number> = { minutes: 60, hours: 23, days: 31, months: 12 };

export interface DurationPickerProps {
    value: PickedDuration;
    /** Receives the duration that a column moved to. */
    onChange(value: PickedDuration): void;
    /**
     * Whether a notch of the wheel moves a column. Off by default, so that the wheel scrolls the
     * page. Turn it on where the picker is shown in a popup.
     */
    enableScrollWheel?: boolean;
}

/**
 * Picks a duration in two columns: the amount, and its unit. The amounts run from 1 to 60 minutes,
 * 23 hours, 31 days or 12 months. A new unit keeps the amount, or sets the largest amount of the
 * unit when the amount is larger.
 */
export default function DurationPicker({
    value, onChange, enableScrollWheel
}: DurationPickerProps) {
    const { amount, unit } = withUnit(value, value.unit);
    const maxAmount = getMaxAmount(unit);
    const amounts = useMemo(() => getAmounts(maxAmount), [ maxAmount ]);
    const sizerNames = useMemo(getAllUnitNames, []);

    return (
        <div className="duration-picker" role="group" aria-label={t("duration_picker.duration")}>
            <PickerColumn
                // Remounted for a new unit, so that the column shows its new range at once.
                key={unit}
                className="duration-picker-amount"
                label={t("duration_picker.amount")}
                values={amounts}
                value={amount - 1}
                enableScrollWheel={enableScrollWheel}
                onChange={(index) => {
                    if (index !== undefined) {
                        onChange({ amount: index + 1, unit });
                    }
                }}
            />
            <div className="duration-picker-units">
                <PickerColumn
                    className="duration-picker-unit"
                    label={t("duration_picker.unit")}
                    values={DURATION_UNITS.map((candidate) => getUnitName(candidate, amount))}
                    value={DURATION_UNITS.indexOf(unit)}
                    enableScrollWheel={enableScrollWheel}
                    onChange={(index) => {
                        if (index !== undefined) {
                            onChange(withUnit({ amount, unit }, DURATION_UNITS[index]));
                        }
                    }}
                />
                {/* Every name of every unit, so that the column is as wide as the longest. */}
                <div className="duration-picker-sizer" aria-hidden="true">
                    {sizerNames.map((name) => <span key={name}>{name}</span>)}
                </div>
            </div>
        </div>
    );
}

/** `duration` in `unit`: the same amount, within the amounts of `unit`. */
export function withUnit({ amount }: PickedDuration, unit: DurationUnit): PickedDuration {
    return { amount: Math.min(Math.max(amount, 1), getMaxAmount(unit)), unit };
}

/** The largest amount of `unit`. */
export function getMaxAmount(unit: DurationUnit) {
    return MAX_AMOUNTS[unit];
}

/** The name of `unit` after `amount`, such as "minutes" after 10. */
export function getUnitName(unit: DurationUnit, amount: number) {
    return t(`duration_picker.${unit}`, { count: amount });
}

/** The labels of the amounts from 1 to `maxAmount`. */
function getAmounts(maxAmount: number) {
    return Array.from({ length: maxAmount }, (_, index) => String(index + 1));
}

/** The names of the units after each of their amounts, once each. */
function getAllUnitNames() {
    const names = new Set<string>();
    for (const unit of DURATION_UNITS) {
        for (let amount = 1; amount <= getMaxAmount(unit); amount++) {
            names.add(getUnitName(unit, amount));
        }
    }
    return [ ...names ];
}
