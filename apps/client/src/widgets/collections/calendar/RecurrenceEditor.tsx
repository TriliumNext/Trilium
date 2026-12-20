import "./RecurrenceEditor.css";

import { RECURRENCE_EXCEPTION_LABEL } from "@triliumnext/commons/src/lib/reminders/event_dates.js";
import { useState } from "preact/hooks";

import FNote from "../../../entities/fnote";
import attributes from "../../../services/attributes";
import { dayjs } from "../../../services/dayjs";
import { t } from "../../../services/i18n";
import { formatDateTime } from "../../../utils/formatters";
import Chip from "../../react/Chip";
import { DropdownPanel } from "../../react/Dropdown";
import FormCheckbox from "../../react/FormCheckbox";
import { useUniqueName } from "../../react/hooks/dom";
import { useTriliumEvent } from "../../react/hooks/events";
import { useNoteLabel } from "../../react/hooks/note";
import SegmentedChoice from "../../react/SegmentedChoice";
import { restoreOccurrence } from "./api";
import { EventField, EventFieldControls, EventFieldList } from "./EventField";
import { useEventLabel } from "./hooks";
import type { ParsedRecurrence } from "./recurrence_model";
import {
    CustomRuleInput,
    EndsControls,
    getFrequencyChoice,
    getRecurrenceTitle,
    IntervalInput,
    type RecurrenceCommit,
    type RuleFieldProps,
    useRecurrenceModel,
    WeekdayToggles
} from "./RecurrenceFields";
import { readRecurrenceExceptions } from "./utils";

/**
 * Edits how the event repeats, through the note's `#recurrence` label — or whatever label a
 * `#calendar:recurrence` renaming points at instead (see useEventLabel) — structured fields for
 * the everyday rules, the raw RRULE string for one saying more than they can (see
 * recurrence_model.ts for where that line runs). Renders a dropdown whose button names the rule;
 * the rule's fields open inside it.
 */
export default function RecurrenceEditor({ note }: { note: FNote }) {
    const [ storedValue, setStoredValue ] = useEventLabel(note, "recurrence");
    const [ model, commit ] = useRecurrenceModel(storedValue, setStoredValue);

    // One row in the popover, the whole rule behind it: the button says what the rule amounts to,
    // and opening it lays the rule out to edit. Kept open through the edits (`autoClose: "outside"`)
    // — a rule is several choices, and the menu going down after the first would make it three
    // trips. Portaled to the body because the popover clips what overflows it (see EventPopover.css).
    return (
        <DropdownPanel
            className="calendar-recurrence-dropdown"
            text={getRecurrenceTitle(model)}
            title={t("calendar.recurrence.repeats")}
            autoClose="outside"
        >
            <EventFieldList>
                <FrequencyField model={model} commit={commit} />
                {model.kind === "simple" && <SimpleRuleFields rule={model.rule} commit={commit} />}
                {model.kind === "simple" && model.rule.frequency === "YEARLY" && (
                    <YearCountField note={note} />
                )}
                {model.kind === "custom" && <CustomRuleField value={model.value} commit={commit} />}
                {model.kind !== "none" && <SkippedDatesField note={note} />}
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

/** The `#calendar:titleTemplate` the year count writes: the title, then the whole years since `#startDate`. */
export const YEAR_COUNT_TEMPLATE = "${title} (${years})";

/**
 * Shows the years since `#startDate` on each occurrence of a yearly event by writing
 * {@link YEAR_COUNT_TEMPLATE}. Locked when another template applies, the note's own or an inherited
 * one, so the checkbox never overwrites a template or fails to remove one.
 */
function YearCountField({ note }: { note: FNote }) {
    const [ template, setTemplate ] = useNoteLabel(note, "calendar:titleTemplate");
    const ownsCount = note.getOwnedLabelValue("calendar:titleTemplate") === YEAR_COUNT_TEMPLATE;
    const locked = !!template && !ownsCount;

    return (
        <div className="calendar-recurrence-years">
            <FormCheckbox
                label={t("calendar.recurrence.count_years")}
                hint={locked ? t("calendar.recurrence.count_years_locked") : undefined}
                currentValue={template === YEAR_COUNT_TEMPLATE}
                disabled={locked}
                onChange={(checked) => setTemplate(checked ? YEAR_COUNT_TEMPLATE : null)}
            />
        </div>
    );
}

/**
 * Lists the dates of `#recurrenceException` as chips that restore their occurrence. An inherited
 * exception cannot be removed here. Renders nothing while no date is skipped.
 */
function SkippedDatesField({ note }: { note: FNote }) {
    // `useNoteLabel()` keeps one value, which two removals in a row leave the same.
    const [ , setRevision ] = useState(0);
    useTriliumEvent("entitiesReloaded", ({ loadResults }) => {
        if (loadResults.getAttributeRows().some((attr) => attr.type === "label"
            && attr.name === RECURRENCE_EXCEPTION_LABEL && attributes.isAffecting(attr, note))) {
            setRevision((revision) => revision + 1);
        }
    });
    const dates = readRecurrenceExceptions(note);
    if (!dates.length) return null;

    const ownedDates = new Set(note.getOwnedLabels("recurrenceException")
        .map(({ value }) => value.trim()));
    return (
        <EventField name={t("calendar.recurrence.skipped_dates")}>
            <div className="calendar-recurrence-skipped">
                {dates.map((date) => (
                    <Chip
                        key={date}
                        removeButtonText={t("calendar.recurrence.restore_occurrence")}
                        disabled={!ownedDates.has(date)}
                        onRemove={() => void restoreOccurrence(note, date)}
                    >
                        <span className="bx bx-calendar-x" aria-hidden="true" />
                        {formatDateTime(dayjs(date).toDate(), "medium", "none")}
                    </Chip>
                ))}
            </div>
        </EventField>
    );
}

/** The RRULE text of a custom rule, with its hint. */
function CustomRuleField({ value, commit }: { value: string; commit: RecurrenceCommit }) {
    const inputId = useUniqueName("recurrence-custom");

    return (
        <EventField name={t("calendar.recurrence.custom_rule")} htmlFor={inputId}>
            <CustomRuleInput id={inputId} value={value} commit={commit} />
            <p className="calendar-recurrence-hint">{t("calendar.recurrence.custom_hint")}</p>
        </EventField>
    );
}
