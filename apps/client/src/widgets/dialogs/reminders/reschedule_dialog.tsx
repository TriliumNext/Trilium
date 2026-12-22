import "./reschedule_dialog.css";

import type { ReminderEdge } from "@triliumnext/commons/src/lib/reminders/api.js";
import type { EventDates } from "@triliumnext/commons/src/lib/reminders/event_dates.js";
import { parseReminderDates } from "@triliumnext/commons/src/lib/reminders/shorthand.js";
import clsx from "clsx";
import { useRef, useState } from "preact/hooks";

import { t } from "../../../services/i18n";
import { isMobile } from "../../../services/utils";
import Button from "../../react/Button";
import { Card, OptionCardSection } from "../../react/Card";
import FormToggle from "../../react/FormToggle";
import { useTriliumEvent } from "../../react/hooks/events";
import Modal from "../../react/Modal";
import { closeOpenPopups } from "../../react/open_popups";
import ReminderForm from "./reminder_form";
import {
    createRescheduleDraft,
    getDraftFault,
    getMovedEnd,
    type ReminderFormDraft,
    type RescheduleDates,
    toRescheduleDates
} from "./reminder_items";
import { REMINDER_MODAL_PROPS } from "./reminders_dialog";

/**
 * What `showRescheduleReminderDialog` opens the dialog with: the card of a reminder that asks for
 * new dates, which Save dismisses.
 */
export interface RescheduleDialogOptions {
    /** The start of the reminder: `YYYY-MM-DD [HH:mm]`. */
    start: string;
    /** The end of the reminder as a shorthand writes it; left out without an end. */
    end?: string;
    /** Whether the dates are a calendar entry's, which the new dates move. */
    isEntryDate: boolean;
    /**
     * Dismisses the card, with the new dates or with `null` for none, and resolves to whether the
     * dialog closes.
     */
    onSave(dates: RescheduleDates | null): Promise<boolean>;
    /** Called once, when the dialog closes or another reschedule replaces this one. */
    onClosed(): void;
}

/** A reschedule in the dialog: its options, the dates that it offers and the draft of the form. */
interface RescheduleState {
    options: RescheduleDialogOptions;
    offered: EventDates;
    draft: ReminderFormDraft;
    /** Whether Save gives the reminder the dates of the draft. */
    isRenewed: boolean;
    /** The key of the form: each request gets fresh fields. */
    requestId: number;
}

/**
 * The dialog that a Dismiss opens for a reminder that asks for new dates: a switch that renews its
 * schedule, and while it is on, the form of a reminder with the start and the end alone. With an
 * empty end field, the reminder keeps its length, and the placeholder of the field shows the end
 * that the reminder gets. Save dismisses the card; closing the dialog leaves it unanswered.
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
    const requestCount = useRef(0);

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
        requestCount.current += 1;
        setState({
            options, offered, draft: createRescheduleDraft(offered), isRenewed: true,
            requestId: requestCount.current
        });
        setIsBusy(false);
        setShown(true);
    });

    async function save() {
        if (!state || (state.isRenewed && (!areFieldsValid || getDraftFault(state.draft, null)))) {
            return;
        }
        const { options } = state;
        setIsBusy(true);
        try {
            const isDone = await options.onSave(state.isRenewed ? getNewDates(state) : null);
            if (isDone && shownOptions.current === options) {
                setShown(false);
            }
        } finally {
            if (shownOptions.current === options) {
                setIsBusy(false);
            }
        }
    }

    const fault = state?.isRenewed ? getDraftFault(state.draft, null) : null;
    const isComplete = !state?.isRenewed || (fault === null && areFieldsValid);
    const isDesktop = !isMobile();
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
                    text={t("reminder_dialog.save")}
                    disabled={isBusy || !isComplete}
                    onClick={() => void save()}
                />
            )}
        >
            {state && (
                <div className={clsx("reschedule-dialog", isDesktop && "reschedule-dialog-desktop")}>
                    <Card>
                        <OptionCardSection
                            name="reschedule-dialog-renew"
                            label={t("reminder_dialog.renew_schedule")}
                        >
                            <FormToggle
                                currentValue={state.isRenewed}
                                onChange={(isRenewed) =>
                                    setState((current) => current && { ...current, isRenewed })}
                            />
                        </OptionCardSection>
                    </Card>
                    {state.isRenewed && (
                        <ReminderForm
                            key={state.requestId}
                            item={null}
                            draft={state.draft}
                            fault={fault}
                            isDatesOnly
                            isEntryDate={state.options.isEntryDate}
                            endPlaceholder={getMovedEnd(state.offered, state.draft)}
                            onChange={(draft) =>
                                setState((current) => current && { ...current, draft })}
                            onFieldCheck={(edge, isValid) =>
                                setFieldChecks((checks) => ({ ...checks, [edge]: isValid }))}
                        />
                    )}
                </div>
            )}
        </Modal>
    );
}

/** The dates of the draft, or `null` for the dates that the dialog offered, which move nothing. */
function getNewDates({ offered, draft }: RescheduleState): RescheduleDates | null {
    const dates = toRescheduleDates(draft);
    const offeredStart = toRescheduleDates(createRescheduleDraft(offered)).start;
    return dates.start === offeredStart && dates.end === undefined ? null : dates;
}
