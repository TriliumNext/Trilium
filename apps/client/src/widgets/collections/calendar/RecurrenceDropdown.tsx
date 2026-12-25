import "./RecurrenceDropdown.css";

import type { ComponentChildren } from "preact";

import { t } from "../../../services/i18n";
import { DropdownPanel } from "../../react/Dropdown";
import { useUniqueName } from "../../react/hooks/dom";
import SegmentedChoice from "../../react/SegmentedChoice";
import { EventField, EventFieldControls, EventFieldList } from "./EventField";
import type { ParsedRecurrence } from "./recurrence_model";
import {
    CustomRuleInput,
    EndsControls,
    getFrequencyChoice,
    getRecurrenceTitle,
    IntervalInput,
    type RecurrenceCommit,
    type RuleFieldProps,
    WeekdayToggles
} from "./RecurrenceFields";

/**
 * A dropdown whose button names the rule of `model` and whose panel edits it: fields for the
 * everyday rules, and the RRULE text for any other one (see recurrence_model.ts), with `customHint`
 * under it. `children` are more fields after those of the rule.
 */
export default function RecurrenceDropdown({ model, commit, customHint, disabled, children }: {
    model: ParsedRecurrence;
    commit: RecurrenceCommit;
    customHint: string;
    disabled?: boolean;
    children?: ComponentChildren;
}) {
    // A rule takes several choices, so the panel stays open through them.
    return (
        <DropdownPanel
            className="calendar-recurrence-dropdown"
            text={getRecurrenceTitle(model)}
            title={t("calendar.recurrence.repeats")}
            autoClose="outside"
            disabled={disabled}
        >
            <EventFieldList>
                <FrequencyField model={model} commit={commit} />
                {model.kind === "simple" && <SimpleRuleFields rule={model.rule} commit={commit} />}
                {model.kind === "custom" && (
                    <CustomRuleField value={model.value} commit={commit} hint={customHint} />
                )}
                {children}
            </EventFieldList>
        </DropdownPanel>
    );
}

/**
 * How often the rule repeats. Segmented buttons, since a list opens a menu of its own over the
 * open dropdown.
 */
function FrequencyField({ model, commit }: {
    model: ParsedRecurrence;
    commit: RecurrenceCommit;
}) {
    const { choices, current, onChange } = getFrequencyChoice(model, commit);

    return (
        <EventField name={t("calendar.recurrence.frequency")}>
            <SegmentedChoice options={choices} currentValue={current} onChange={onChange} />
        </EventField>
    );
}

/** The fields of a simple rule, once a frequency is picked. */
function SimpleRuleFields({ rule, commit }: RuleFieldProps) {
    const endsId = useUniqueName("recurrence-ends");

    return (
        <>
            <EventField name={t("calendar.recurrence.repeat_every")}>
                <EventFieldControls>
                    <IntervalInput rule={rule} commit={commit} />
                </EventFieldControls>
            </EventField>

            {rule.frequency === "WEEKLY" && (
                <EventField name={t("calendar.recurrence.on_days")}>
                    <WeekdayToggles rule={rule} commit={commit} />
                </EventField>
            )}

            <EventField name={t("calendar.recurrence.ends")} htmlFor={endsId}>
                <EndsControls id={endsId} rule={rule} commit={commit} />
            </EventField>
        </>
    );
}

/** The RRULE text of a custom rule, with its hint. */
function CustomRuleField({ value, commit, hint }: {
    value: string;
    commit: RecurrenceCommit;
    hint: string;
}) {
    const inputId = useUniqueName("recurrence-custom");

    return (
        <EventField name={t("calendar.recurrence.custom_rule")} htmlFor={inputId}>
            <CustomRuleInput id={inputId} value={value} commit={commit} />
            <p className="calendar-recurrence-hint">{hint}</p>
        </EventField>
    );
}
