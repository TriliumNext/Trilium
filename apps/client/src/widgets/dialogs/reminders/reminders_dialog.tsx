import "./reminders_dialog.css";

import type {
    ReminderEdge, ReminderNoteAnswer
} from "@triliumnext/commons/src/lib/reminders/api.js";
import { getWallClockNow } from "@triliumnext/commons/src/lib/reminders/local_time.js";
import { useEffect, useRef, useState } from "preact/hooks";

import type FNote from "../../../entities/fnote";
import attributes from "../../../services/attributes";
import froca from "../../../services/froca";
import { t } from "../../../services/i18n";
import server from "../../../services/server";
import ActionButton from "../../react/ActionButton";
import Button from "../../react/Button";
import { useTriliumEvent } from "../../react/hooks/events";
import { useTriliumOption } from "../../react/hooks/options";
import Modal, { type ModalProps } from "../../react/Modal";
import SlidePages from "../../react/SlidePages";
import ReminderForm from "./reminder_form";
import {
    createNewDraft,
    deleteReminder,
    getDraftFault,
    isSameDraft,
    readReminderItems,
    type ReminderFormDraft,
    type ReminderItem,
    saveLonghand,
    saveShorthand
} from "./reminder_items";
import ReminderList from "./reminder_list";

/** The ID of the User Guide page _Reminders_. */
const REMINDERS_HELP_PAGE = "xhLVfLVOrFRw";

/** The props of the modal that the reminders dialog and the reschedule dialog share. */
export const REMINDER_MODAL_PROPS = {
    className: "reminders-dialog",
    size: "md",
    helpPageId: REMINDERS_HELP_PAGE,
    scrollable: true,
    hasMobileHeader: true,
    stackable: true,
    // Above the quick edit popup (999) and below the panels of dropdowns (1200).
    zIndex: 1100
} satisfies Partial<ModalProps>;

/** The views of the dialog, in the order that they slide in. */
const VIEWS = [ "list", "form" ] as const;

/** The reminder that the form edits, `null` for a new one, and whether the list opened it. */
interface FormState {
    item: ReminderItem | null;
    draft: ReminderFormDraft;
    isFromList: boolean;
}

/**
 * The reminders of a note, opened by `showReminderDialog`: their list, and the form that edits one
 * or adds a shorthand, with a slide between the two. A note without reminders opens on the form,
 * and so does a `reminderId` of an item that reads.
 */
export default function RemindersDialog() {
    const [ shown, setShown ] = useState(false);
    const [ note, setNote ] = useState<FNote | null>(null);
    const [ form, setForm ] = useState<FormState | null>(null);
    const [ isBusy, setIsBusy ] = useState(false);
    // Kept apart from `form`: a date field keeps its text across forms and reports only changes.
    const [ fieldChecks, setFieldChecks ] =
        useState<Record<ReminderEdge, boolean>>({ start: true, end: true });
    const areFieldsValid = fieldChecks.start && fieldChecks.end;
    const [ zone ] = useTriliumOption("reminderTimeZone");
    const { items, answers } = useNoteReminders(note, shown);
    // The last form shown, drawn again while it slides out on the way back to the list.
    const lastForm = useRef<FormState | null>(null);
    if (form) {
        lastForm.current = form;
    }

    useTriliumEvent("showReminderDialog", async ({ noteId, reminderId }) => {
        const target = await froca.getNote(noteId);
        if (!target) {
            return;
        }
        const items = readReminderItems(target);
        const item = items.find(({ id }) => id === reminderId);
        setNote(target);
        if (item?.draft) {
            setForm({ item, draft: item.draft, isFromList: false });
        } else {
            setForm(items.length > 0 ? null : {
                item: null, draft: createNewDraft(getWallClockNow(zone)), isFromList: false
            });
        }
        setShown(true);
    });

    const openForm = (item: ReminderItem | null) => setForm({
        item, draft: item?.draft ?? createNewDraft(getWallClockNow(zone)), isFromList: true
    });
    const backToList = () => setForm(null);
    // Back to the list for a form that the list opened; else the dialog closes.
    const closeForm = () => {
        if (form?.isFromList) {
            setForm(null);
        } else {
            setShown(false);
        }
    };

    async function save() {
        if (!note || !form || !areFieldsValid || getDraftFault(form.draft, form.item)) {
            return;
        }
        if (form.item?.draft && isSameDraft(form.draft, form.item.draft)) {
            closeForm();
            return;
        }
        await run(() => form.item?.isLonghand
            ? saveLonghand(note, form.item, form.draft)
            : saveShorthand(note, form.item, form.draft), closeForm);
    }

    async function remove(item: ReminderItem) {
        if (note) {
            await run(() => deleteReminder(note, item), () => setForm(null));
        }
    }

    /** Runs a write, then `onDone`. A failed request shows its error, and the view stays. */
    async function run(write: () => Promise<unknown>, onDone: () => void) {
        setIsBusy(true);
        try {
            await write();
            onDone();
        } catch {
            // `server` shows the error of the failed request.
        } finally {
            setIsBusy(false);
        }
    }

    const fault = form ? getDraftFault(form.draft, form.item) : null;
    const editedItem = form?.item ?? null;
    return (
        <Modal
            {...REMINDER_MODAL_PROPS}
            title={<DialogTitle form={form} onBack={backToList} />}
            onBack={form?.isFromList ? backToList : undefined}
            show={shown}
            onHidden={() => setShown(false)}
            footerAlignment={editedItem ? "between" : "right"}
            footer={form && <>
                {editedItem && (
                    <Button
                        icon="bx-trash"
                        text={t("reminder_dialog.delete")}
                        disabled={isBusy}
                        onClick={() => void remove(editedItem)}
                    />
                )}
                <Button
                    kind="primary"
                    text={editedItem ? t("reminder_dialog.save") : t("reminder_dialog.create")}
                    disabled={isBusy || fault !== null || !areFieldsValid}
                    onClick={() => void save()}
                />
            </>}
        >
            {note && (
                <SlidePages current={form ? "form" : "list"} order={VIEWS} inFlow>
                    {(view) => {
                        if (view === "list") {
                            return (
                                <ReminderList
                                    items={items}
                                    answers={answers}
                                    now={getWallClockNow(zone)}
                                    zone={zone}
                                    isBusy={isBusy}
                                    onAdd={() => openForm(null)}
                                    onEdit={openForm}
                                    onDelete={(item) => void remove(item)}
                                />
                            );
                        }
                        const pageForm = form ?? lastForm.current;
                        return pageForm && (
                            <ReminderForm
                                item={pageForm.item}
                                draft={pageForm.draft}
                                fault={getDraftFault(pageForm.draft, pageForm.item)}
                                onChange={(draft) => {
                                    // Changes in the form that slides out are ignored.
                                    if (form) {
                                        setForm({ ...form, draft });
                                    }
                                }}
                                onFieldCheck={(edge, isValid) =>
                                    setFieldChecks((checks) => ({ ...checks, [edge]: isValid }))}
                            />
                        );
                    }}
                </SlidePages>
            )}
        </Modal>
    );
}

/**
 * The title of the view, with a button back to the list for a form that the list opened. The
 * button is taller than the title, so it stands in a box of no height, which keeps the header as
 * tall as in the list.
 */
function DialogTitle({ form, onBack }: { form: FormState | null; onBack(): void }) {
    let title = t("reminder_dialog.title");
    if (form) {
        title = form.item ? t("reminder_dialog.edit_title") : t("reminder_dialog.new_title");
    }

    return (
        <h5 className="modal-title reminders-dialog-title">
            {form?.isFromList && (
                <span className="reminders-dialog-back">
                    <ActionButton
                        icon="bx bx-left-arrow-alt"
                        text={t("reminder_dialog.back")}
                        onClick={onBack}
                    />
                </span>
            )}
            {title}
        </h5>
    );
}

/**
 * The reminders of `note`, read again when a label that reaches it changes, and the answers of
 * their notifications, asked for while the dialog is shown.
 */
function useNoteReminders(note: FNote | null, isShown: boolean) {
    const [ revision, setRevision ] = useState(0);
    const [ answers, setAnswers ] = useState<ReminderNoteAnswer[]>([]);
    useTriliumEvent("entitiesReloaded", ({ loadResults }) => {
        const rows = loadResults.getAttributeRows();
        if (note && rows.some((row) => attributes.isAffecting(row, note))) {
            setRevision((value) => value + 1);
        }
    });

    useEffect(() => {
        if (!note || !isShown) {
            return;
        }
        let isCurrent = true;
        server.getWithSilentErrors<ReminderNoteAnswer[]>(`reminders/note/${note.noteId}/answers`)
            .then((loaded) => isCurrent && setAnswers(loaded))
            .catch(() => isCurrent && setAnswers([]));
        return () => {
            isCurrent = false;
        };
    }, [ note, isShown, revision ]);

    return { items: note ? readReminderItems(note) : [], answers };
}
