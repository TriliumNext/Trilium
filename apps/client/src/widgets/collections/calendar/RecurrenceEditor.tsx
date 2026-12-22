import "./RecurrenceEditor.css";

import { RECURRENCE_EXCEPTION_LABEL } from "@triliumnext/commons/src/lib/reminders/event_dates.js";
import { useState } from "preact/hooks";

import FNote from "../../../entities/fnote";
import attributes from "../../../services/attributes";
import { dayjs } from "../../../services/dayjs";
import { t } from "../../../services/i18n";
import { formatDateTime } from "../../../utils/formatters";
import Chip from "../../react/Chip";
import FormCheckbox from "../../react/FormCheckbox";
import { useTriliumEvent } from "../../react/hooks/events";
import { useNoteLabel } from "../../react/hooks/note";
import { restoreOccurrence } from "./api";
import { EventField } from "./EventField";
import { useEventLabel } from "./hooks";
import RecurrenceDropdown from "./RecurrenceDropdown";
import { useRecurrenceModel } from "./RecurrenceFields";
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

    return (
        <RecurrenceDropdown
            model={model}
            commit={commit}
            customHint={t("calendar.recurrence.custom_hint")}
        >
            {model.kind === "simple" && model.rule.frequency === "YEARLY" && (
                <YearCountField note={note} />
            )}
            {model.kind !== "none" && <SkippedDatesField note={note} />}
        </RecurrenceDropdown>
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
