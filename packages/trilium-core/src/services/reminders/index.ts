/**
 * @module
 *
 * The reminder code. The rules that attributes and sync call work from `initializeCore()` on,
 * whether the reminder service runs or not.
 */

import {
    compareRecords, parseActivationRecord, RECORD_LABEL, recordRemoval
} from "./activation.js";
import reminderHooks, { type StoredAttributeRow } from "./hooks.js";
import { compareStates, parseReminderState, STATE_LABEL } from "./state.js";

/** Fills the rules that attributes and sync call. `initializeCore()` calls it. */
export function initReminders() {
    reminderHooks.recordRemoval = recordRemoval;
    reminderHooks.mergeServiceLabel = mergeServiceLabel;
}

/**
 * Which of two rows of a state label or of an activation record wins by its value (plan 3.4): a
 * value that counts wins over one that does not, and two that count go by the order of their
 * label. `null` for two equal values, two that do not count, and any other label.
 */
export function mergeServiceLabel(
    local: StoredAttributeRow,
    incoming: StoredAttributeRow
): "local" | "incoming" | null {
    if (local.type !== "label" || incoming.type !== "label" || local.name !== incoming.name) {
        return null;
    }

    let order = 0;
    if (local.name === STATE_LABEL) {
        order = compareValues(local.value, incoming.value, parseReminderState, compareStates);
    } else if (local.name === RECORD_LABEL) {
        order = compareValues(local.value, incoming.value, parseActivationRecord, compareRecords);
    }
    return order > 0 ? "local" : order < 0 ? "incoming" : null;
}

function compareValues<T>(
    a: string | undefined,
    b: string | undefined,
    parse: (value: string) => T | null,
    compare: (a: T, b: T) => number
) {
    const parsedA = parse(a ?? "");
    const parsedB = parse(b ?? "");
    if (!parsedA || !parsedB) {
        return Number(!!parsedA) - Number(!!parsedB);
    }
    return compare(parsedA, parsedB);
}
