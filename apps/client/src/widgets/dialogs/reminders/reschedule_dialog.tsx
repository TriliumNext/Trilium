import type {
    ReminderEdge, ReminderRescheduleRequest
} from "@triliumnext/commons/src/lib/reminders/api.js";
import type { EventDates } from "@triliumnext/commons/src/lib/reminders/event_dates.js";
import { parseReminderDates } from "@triliumnext/commons/src/lib/reminders/shorthand.js";
import { useRef, useState } from "preact/hooks";

import { t } from "../../../services/i18n";
import Button from "../../react/Button";
import { useTriliumEvent } from "../../react/hooks/events";
import Modal from "../../react/Modal";
import { closeOpenPopups } from "../../react/open_popups";
import ReminderForm from "./reminder_form";
import {
    createRescheduleDraft,
    getDraftFault,
    getMovedEnd,
    type ReminderFormDraft,
    toRescheduleDates
} from "./reminder_items";
import { REMINDER_MODAL_PROPS } from "./reminders_dialog";

/** The new dates that a reschedule sends. */
export type RescheduleDates = Pick<ReminderRescheduleRequest, "start" | "end">;

/** What `showRescheduleReminderDialog` opens the dialog with: a Dismiss that offers new dates. */
export interface RescheduleDialogOptions {
    /** The start of the reminder: `YYYY-MM-DD [HH:mm]`. */
    start: string;
    /** The end of the reminder as a shorthand writes it; left out without an end. */
    end?: string;
    /** Whether the dates are a calendar entry's, which the new dates move. */
    isEntryDate: boolean;
    /** Sends the new dates, and resolves to whether the dialog closes. */
    onReschedule(dates: RescheduleDates): Promise<boolean>;
    /** Called once, when the dialog closes or another reschedule replaces this one. */
    onClosed(): void;
}

/** A reschedule in the dialog: its options, the dates that it offers and the draft of the form. */
interface RescheduleState {
    options: RescheduleDialogOptions;
    offered: EventDates;
    draft: ReminderFormDraft;
}

/**
 * The dialog that a Dismiss opens to move its reminder: the form of a reminder with the start and
 * the end alone. With an empty end field, the reminder keeps its length, and the placeholder of
 * the field shows the end that the reminder gets.
 */
export default function RescheduleReminderDialog() {
    const [ state, setState ] = useState<RescheduleState | null>(null);
    const [ shown, setShown ] = useState(false);
    const [ isBusy, setIsBusy ] = useState(false);
    const [ fieldChecks, setFieldChecks ] =
        useState<Record<ReminderEdge, boolean>>({ start: true, end: true });
    const areFieldsValid = fieldChecks.start && fieldChecks.end;
    /** The options of the reschedule that the dialog shows, which a request checks when it ends. */
    const shownOptions = useRef<RescheduleDialogOptions | null>(null);

    useTriliumEvent("showRescheduleReminderDialog", (options) => {
        state?.options.onClosed();
        const offered = parseReminderDates(options.start, options.end ?? null);
        if (!offered) {
            shownOptions.current = null;
            setState(null);
            setShown(false);
            options.onClosed();
            return;
        }
        closeOpenPopups();
        shownOptions.current = options;
        setState({ options, offered, draft: createRescheduleDraft(offered) });
        setIsBusy(false);
        setShown(true);
    });

    async function reschedule() {
        if (!state || !areFieldsValid || getDraftFault(state.draft, null)) {
            return;
        }
        const dates = toRescheduleDates(state.draft);
        const offeredStart = toRescheduleDates(createRescheduleDraft(state.offered)).start;
        if (dates.start === offeredStart && dates.end === undefined) {
            setShown(false);
            return;
        }
        const { options } = state;
        setIsBusy(true);
        try {
            const isDone = await options.onReschedule(dates);
            if (isDone && shownOptions.current === options) {
                setShown(false);
            }
        } finally {
            if (shownOptions.current === options) {
                setIsBusy(false);
            }
        }
    }

    const fault = state ? getDraftFault(state.draft, null) : null;
    return (
        <Modal
            {...REMINDER_MODAL_PROPS}
            title={t("reminders.reschedule_title")}
            show={shown}
            onHidden={() => {
                shownOptions.current = null;
                setShown(false);
                state?.options.onClosed();
                setState(null);
            }}
            footer={state && (
                <Button
                    kind="primary"
                    text={t("reminder_dialog.reschedule")}
                    disabled={isBusy || fault !== null || !areFieldsValid}
                    onClick={() => void reschedule()}
                />
            )}
        >
            {state && (
                <ReminderForm
                    item={null}
                    draft={state.draft}
                    fault={fault}
                    isDatesOnly
                    isEntryDate={state.options.isEntryDate}
                    endPlaceholder={getMovedEnd(state.offered, state.draft)}
                    onChange={(draft) => setState((current) => current && { ...current, draft })}
                    onFieldCheck={(edge, isValid) =>
                        setFieldChecks((checks) => ({ ...checks, [edge]: isValid }))}
                />
            )}
        </Modal>
    );
}
