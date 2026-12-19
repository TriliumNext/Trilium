import "./RecurrenceCardSection.css";

import type { ComponentChildren } from "preact";

import { t } from "../../../services/i18n";
import { OptionCardSection } from "../../react/Card";
import FormSelect from "../../react/FormSelect";
import type { ParsedRecurrence } from "./recurrence_model";
import {
    CustomRuleInput,
    EndsControls,
    getFrequencyChoice,
    IntervalInput,
    type RecurrenceCommit,
    useRecurrenceModel,
    WeekdayToggles
} from "./RecurrenceFields";

interface RecurrenceCardSectionProps {
    /** The rule, `null` for none. */
    value: string | null;
    onChange(value: string | null): void;
    /** A message about the rule, shown after the list. */
    error?: ComponentChildren;
}

/**
 * The _Repeats_ row of a card: a list of the frequencies, with the fields of the rule in rows
 * nested under it.
 */
export default function RecurrenceCardSection({
    value, onChange, error
}: RecurrenceCardSectionProps) {
    const [ model, commit ] = useRecurrenceModel(value, onChange);
    const { choices, current, onChange: onPick } = getFrequencyChoice(model, commit);

    return (
        <OptionCardSection
            name="recurrence-frequency"
            label={t("calendar.recurrence.repeats")}
            error={error}
            subSectionsVisible={model.kind !== "none"}
            subSections={<RuleSections model={model} commit={commit} />}
        >
            <FormSelect
                values={choices}
                keyProperty="value"
                titleProperty="label"
                currentValue={current}
                onChange={onPick}
            />
        </OptionCardSection>
    );
}

/** The rows under _Repeats_: the fields of a simple rule, or the text of a custom one. */
function RuleSections({ model, commit }: { model: ParsedRecurrence; commit: RecurrenceCommit }) {
    if (model.kind === "custom") {
        return (
            <OptionCardSection
                name="recurrence-custom"
                label={t("calendar.recurrence.custom_rule")}
                description={t("calendar.recurrence.custom_hint")}
                stacked
            >
                <CustomRuleInput value={model.value} commit={commit} />
            </OptionCardSection>
        );
    }
    if (model.kind !== "simple") {
        return null;
    }

    // The interval and the end stay beside their label, and go under it only where they don't fit.
    const { rule } = model;
    return (
        <>
            <OptionCardSection
                className="calendar-recurrence-row"
                name="recurrence-interval"
                label={t("calendar.recurrence.repeat_every")}
                inline
            >
                <IntervalInput rule={rule} commit={commit} />
            </OptionCardSection>
            {rule.frequency === "WEEKLY" && (
                <OptionCardSection label={t("calendar.recurrence.on_days")} stacked>
                    <WeekdayToggles rule={rule} commit={commit} />
                </OptionCardSection>
            )}
            <OptionCardSection
                className="calendar-recurrence-row"
                name="recurrence-ends"
                label={t("calendar.recurrence.ends")}
                inline
            >
                <EndsControls rule={rule} commit={commit} />
            </OptionCardSection>
        </>
    );
}
