import "./reminders_dialog.css";

import type { ReminderNoteAnswer } from "@triliumnext/commons/src/lib/reminders/api.js";
import {
    DEFAULT_REMINDER_CLASS, type ReminderClassName
} from "@triliumnext/commons/src/lib/reminders/classes.js";
import { getWallClockNow } from "@triliumnext/commons/src/lib/reminders/local_time.js";
import { useEffect, useRef, useState } from "preact/hooks";

import type FNote from "../../../entities/fnote";
import froca from "../../../services/froca";
import { t } from "../../../services/i18n";
import { REMINDER_CLASS_CAPTIONS } from "../../../services/reminder_classes";
import server from "../../../services/server";
import ActionButton from "../../react/ActionButton";
import Button from "../../react/Button";
import { useTriliumEvent } from "../../react/hooks/events";
import { useAttributeRevision } from "../../react/hooks/note";
import { useTriliumOption } from "../../react/hooks/options";
import Modal, { type ModalProps } from "../../react/Modal";
import SlidePages from "../../react/SlidePages";
import ReminderForm, { useFieldChecks } from "./reminder_form";
import {
    createNewDraft,
    deleteReminder,
    getDraftFault,
    getDraftStart,
    isSameDraft,
    type NewDraft,
    readReminderItems,
    type ReminderItem,
    saveLonghand,
    saveShorthand,
    switchDraftClass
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
interface FormState extends NewDraft {
    item: ReminderItem | null;
    reminderClass: ReminderClassName;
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
    const { areFieldsValid, onFieldCheck } = useFieldChecks(form?.reminderClass);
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
            setForm(createForm(item, zone, false));
        } else {
            setForm(items.length > 0 ? null : createForm(null, zone, false));
        }
        setShown(true);
    });

    const openForm = (item: ReminderItem | null) => setForm(createForm(item, zone, true));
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
        if (!note || !form || !areFieldsValid || getFormFault(form)) {
            return;
        }
        if (form.item?.draft && isSameDraft(form.draft, form.item.draft)) {
            closeForm();
            return;
        }
        await run(() => form.item?.isLonghand
            ? saveLonghand(note, form.item, form.draft)
            : saveShorthand(note, form.item, form.draft, form.reminderClass), closeForm);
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

    const fault = form ? getFormFault(form) : null;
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
                        // Without a form, a change comes from the one that slides out.
                        const changeForm = (getChanges: (form: FormState) => Partial<FormState>) =>
                            setForm((current) => current && { ...current, ...getChanges(current) });
                        return pageForm && (
                            <ReminderForm
                                item={pageForm.item}
                                reminderClass={pageForm.reminderClass}
                                onClassChange={pageForm.item ? undefined : (reminderClass) =>
                                    changeForm((current) => ({
                                        reminderClass,
                                        ...switchDraftClass(
                                            current, reminderClass, getWallClockNow(zone))
                                    }))}
                                draft={pageForm.draft}
                                fault={getFormFault(pageForm)}
                                onChange={(draft) => changeForm(() => ({ draft }))}
                                onFieldCheck={onFieldCheck}
                            />
                        );
                    }}
                </SlidePages>
            )}
        </Modal>
    );
}

/** The form of an item, or of a new reminder of the default class without one. */
function createForm(item: ReminderItem | null, zone: string, isFromList: boolean): FormState {
    const draft = item?.draft ?? createNewDraft(getWallClockNow(zone));
    return {
        item,
        reminderClass: item?.reminderClass ?? DEFAULT_REMINDER_CLASS.name,
        draft,
        newStart: getDraftStart(draft),
        isFromList
    };
}

function getFormFault({ draft, item, reminderClass }: FormState) {
    return getDraftFault(draft, item, reminderClass);
}

/**
 * The title of the view, with a button back to the list for a form that the list opened. The
 * button is taller than the title, so it stands in a box of no height, which keeps the header as
 * tall as in the list.
 */
function DialogTitle({ form, onBack }: { form: FormState | null; onBack(): void }) {
    let title = t("reminder_dialog.title");
    if (form) {
        const { editTitle, newTitle } = REMINDER_CLASS_CAPTIONS[form.reminderClass];
        title = form.item ? editTitle() : newTitle();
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
 * their notifications, asked for while the dialog is shown, also when the reminder service reports
 * a change of the note: a new definition of a task state changes no label of the task.
 */
function useNoteReminders(note: FNote | null, isShown: boolean) {
    const revision = useAttributeRevision(note);
    const [ statusRevision, setStatusRevision ] = useState(0);
    const [ answers, setAnswers ] = useState<ReminderNoteAnswer[]>([]);
    useTriliumEvent("reminderStatusChanged", ({ noteIds }) => {
        if (note && (noteIds === null || noteIds.includes(note.noteId))) {
            setStatusRevision((count) => count + 1);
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
    }, [ note, isShown, revision, statusRevision ]);

    return { items: note ? readReminderItems(note) : [], answers };
}
