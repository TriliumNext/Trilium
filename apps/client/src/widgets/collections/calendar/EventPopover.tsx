import "./EventPopover.css";

import clsx from "clsx";
import { ComponentChildren } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";

import FNote from "../../../entities/fnote";
import { dayjs } from "../../../services/dayjs";
import { t } from "../../../services/i18n";
import { isMobile } from "../../../services/utils";
import { formatDateTime } from "../../../utils/formatters";
import {
    announceEmbeddedNoteClosing, EmbeddedNoteActions, EmbeddedNoteScope, MaximizeAction,
    NoteColorAction, OpenNoteActions, useEmbeddedNoteContext, useFollowLinksWithin
} from "../../EmbeddedNotePane";
import TitleRow from "../../layout/TitleRow";
import NoteDetail from "../../NoteDetail";
import PromotedAttributes from "../../PromotedAttributes";
import ActionButton from "../../react/ActionButton";
import Dropdown from "../../react/Dropdown";
import { FormListItem } from "../../react/FormList";
import { useNote, useNoteColorClass } from "../../react/hooks/note";
import { useLegacyComponentElement } from "../../react/hooks/legacy";
import Modal from "../../react/Modal";
import Popover from "../../react/Popover";
import { canSplitSeries, removeFromCalendar, skipOccurrence, splitSeries } from "./api";
import EventDatesEditor from "./EventDatesEditor";
import { EventFieldList, EventRow } from "./EventField";
import { useEventLabel, useEventLabelOmissions } from "./hooks";
import RecurrenceEditor from "./RecurrenceEditor";
import ReminderEditor from "./ReminderEditor";
import { AnchorPoint, eventAnchorRect } from "./selection";

/**
 * The whole of an event: the note's title, its own fields — when it happens, how it repeats — its
 * promoted attributes and its content, each edited exactly as it is anywhere else (the
 * embedded-note arrangement the geo map's pane makes; see EmbeddedNotePane).
 *
 * Where that stands depends on the screen it stands on. A desktop gets a popover beside the chip
 * that was clicked, so the grid never reflows and the event is read where it was found; a phone
 * gets the sheet the app raises every dialog as, a card anchored beside a chip being wider than the
 * screen it would be anchored on. The same contents either way, and the same note context behind
 * them — only the shell differs, as the icon picker's does (see IconPickerButton).
 *
 * One surface for the selection rather than one per event: clicking another chip is a note switch
 * within a standing surface — the editors hear it and save.
 */
export default function EventPopover({ noteId, occurrence, anchor, container, parentNote, isEditable, onClose, onFollowLink }: {
    noteId: string;
    /** The occurrence of a recurring event that was selected (see `occurrenceKey()`). */
    occurrence?: string;
    /** Where the chip was clicked — which of the event's segments to stand by, and the anchor of
     *  last resort where none can be found on the grid. Of no interest to the sheet, which is
     *  anchored to nothing. */
    anchor: AnchorPoint | null;
    /** The calendar the chips are read out of (see {@link eventAnchorRect}). */
    container: HTMLElement | null;
    /** The calendar's own note, which is how the tree is told what the calendar holds a note by. */
    parentNote: FNote;
    /** The calendar may not be edited, which leaves the surface the ways of opening a note and no
     *  more — a calendar root's day notes are not events to be recoloured or taken off it. */
    isEditable: boolean;
    onClose(): void;
    /** Offered a link's note; answers whether the calendar took the navigation over (see
     *  {@link useFollowLinksWithin} and followLink in index.tsx). */
    onFollowLink(noteId: string): boolean;
}) {
    const note = useNote(noteId);
    const { noteContext, component, ntxId } = useEmbeddedNoteContext(note ?? undefined, POPOVER_NTX_ID_PREFIX);

    /**
     * Whether the card has been grown to the window (see the maximize in {@link EventDetails}, and
     * `maximized` in Popover for what it does to the card). A state of the standing card and not a
     * surface of its own, so that growing it neither saves nor reloads anything: the note's editor
     * is the same editor either side of it, mid-edit and all.
     *
     * Kept across a switch from one event to another, a reader who asked for the room being taken
     * to have meant the asking rather than the event they happened to ask it on.
     */
    const [ maximized, setMaximized ] = useState(false);

    /**
     * Lets the surface go, having given whatever is being edited in it the chance to save — the
     * geo pane's bargain (see its closePane): announced first, while the editors are still
     * mounted, and not waited on. Every way out leads through here.
     */
    const close = useCallback(() => {
        void announceEmbeddedNoteClosing(component, ntxId);
        onClose();
    }, [ component, ntxId, onClose ]);

    if (!note) {
        return null;
    }

    // The scope stands outside the shell rather than within it, so that a sheet's title — which is
    // the note's own title row, handed to the dialog rather than drawn inside its body — reads the
    // note out of the context like everything else does.
    return (
        <EmbeddedNoteScope component={component} noteContext={noteContext}>
            {isMobile() ? (
                <EventSheet note={note} occurrence={occurrence} parentNote={parentNote} isEditable={isEditable} onClose={close} onFollowLink={onFollowLink} />
            ) : (
                <EventPopoverShell
                    note={note}
                    occurrence={occurrence}
                    anchorRect={() => eventAnchorRect(container, noteId, occurrence, anchor)}
                    updateKey={`${noteId}|${occurrence ?? ""}`}
                    parentNote={parentNote}
                    isEditable={isEditable}
                    maximized={maximized}
                    setMaximized={setMaximized}
                    onClose={close}
                    onFollowLink={onFollowLink}
                />
            )}
        </EmbeddedNoteScope>
    );
}

/** The event beside its chip, as a desktop shows it — or grown to the window, which is the same
 *  card and the same standing editors (see {@link maximized} in Popover). */
function EventPopoverShell({ note, occurrence, anchorRect, updateKey, parentNote, isEditable, maximized, setMaximized, onClose, onFollowLink }: {
    note: FNote;
    occurrence?: string;
    anchorRect(): DOMRect;
    updateKey: string;
    parentNote: FNote;
    isEditable: boolean;
    maximized: boolean;
    setMaximized(maximized: boolean): void;
    onClose(): void;
    onFollowLink(noteId: string): boolean;
}) {
    // The event's own colour — the one its chip is drawn in — which the card is tinted by (see the
    // `.calendar-event-popover.with-hue` rules in theme-next-{light,dark}.css). Only the hue is
    // taken and only where the note states one, so an uncoloured event keeps the plain card.
    const colorClass = useNoteColorClass(note);

    // Escape closes the card whether it stands beside its chip or fills the window, as a press
    // outside it does and as every dialog in the app answers the key. Being grown is a way the card
    // is drawn rather than a mode to be let out of, and the maximize is its own way back down.
    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === "Escape") onClose();
        };
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, [ onClose ]);

    return (
        <Popover
            className={clsx("calendar-event-popover", colorClass)}
            placement={glob.isRtl ? "left-start" : "right-start"}
            getAnchorRect={anchorRect}
            updateKey={updateKey}
            // A press on another chip is not a dismissal but a switch: the click behind it re-points
            // this popover at that event (see onEventClick), which would otherwise have to tear the
            // popover down on the press and build it again on the click.
            // Named by the attribute eventDidMount stamps on every chip rather than by a
            // FullCalendar class: v7 emits hashed class names, so `.fc-event` no longer exists.
            keepOpenSelector="[data-event-note-id]"
            maximized={maximized}
            onDismiss={onClose}
        >
            <EventDetails
                note={note} occurrence={occurrence} parentNote={parentNote} isEditable={isEditable}
                maximized={maximized} setMaximized={setMaximized}
                onClose={onClose} onFollowLink={onFollowLink}
            />
        </Popover>
    );
}

/**
 * The event as a phone shows it: the sheet the app raises its dialogs as, rising from the foot of
 * the screen (see `body.mobile .modal-dialog` in style.css).
 *
 * Dressed as the quick editor is, that being the app's own way of showing a whole note over
 * whatever raised it — the note's title row heading the dialog rather than standing inside it, at
 * the height it stands there (see the shared rules in TitleRow.css). It rises to what a dialog
 * may take rather than to the whole page, as the quick editor does: a page-high sheet squares off
 * the corners the app rounds every dialog by, and gains nothing for it.
 *
 * Escape and the backdrop are the dialog's own to answer.
 */
function EventSheet({ note, occurrence, parentNote, isEditable, onClose, onFollowLink }: {
    note: FNote;
    occurrence?: string;
    parentNote: FNote;
    isEditable: boolean;
    onClose(): void;
    onFollowLink(noteId: string): boolean;
}) {
    // Marked on the dialog itself rather than on its body, so that what heads it is inside the
    // marked element too (see {@link useLegacyComponentElement}).
    const modalRef = useRef<HTMLDivElement>(null);
    useLegacyComponentElement(modalRef);

    // Tinted by the event's own colour as the card beside a chip is, and by the same means the
    // quick editor is (see the `.with-hue` rules in theme-next-{light,dark}.css) — a sheet being
    // opaque, it takes the dialog's colours rather than the card's.
    const colorClass = useNoteColorClass(note);

    // A link to another event switches the sheet, the calendar behind it turning to the event's
    // date for when the sheet comes down (see the shared hook).
    useFollowLinksWithin(modalRef, onFollowLink);

    /*
     * Closing is asked of the dialog rather than done to it: what is inside says it is finished —
     * the event taken off the calendar, above all — and the dialog puts itself away, telling the
     * host once it is down. Ceasing to draw a dialog that is still up leaves Bootstrap's backdrop
     * behind, that being laid over the body rather than within the dialog, and a phone left with a
     * page it cannot press is the worst of the ways this could go wrong.
     */
    const [ shown, setShown ] = useState(true);

    return (
        <Modal
            className={clsx("calendar-event-sheet", colorClass)}
            portal
            size="lg"
            title={<TitleRow />}
            modalRef={modalRef}
            show={shown}
            onHidden={onClose}
        >
            <EventDetailsBody note={note} occurrence={occurrence} isEditable={isEditable}>
                <EventActions
                    note={note} occurrence={occurrence} parentNote={parentNote}
                    isEditable={isEditable} onClose={() => setShown(false)}
                />
            </EventDetailsBody>
        </Modal>
    );
}

/** The start of the ntxId of the popover's own note context. */
const POPOVER_NTX_ID_PREFIX = "_calendar-event-popover";

/** The popover's contents: what heads it, and the event under that. */
function EventDetails({ note, occurrence, parentNote, isEditable, maximized, setMaximized, onClose, onFollowLink }: {
    note: FNote;
    occurrence?: string;
    parentNote: FNote;
    isEditable: boolean;
    maximized: boolean;
    setMaximized(maximized: boolean): void;
    onClose(): void;
    onFollowLink(noteId: string): boolean;
}) {
    // The popover stands for its component in the DOM, which is how the text editor finds its
    // host — without this it resolves the widget enclosing the calendar instead (see the geo pane).
    // A sheet marks its dialog instead, what heads it being the dialog's own.
    const innerRef = useRef<HTMLDivElement>(null);
    useLegacyComponentElement(innerRef);

    // A link to another event switches this popover, the calendar turning to the event's date and
    // the popover re-anchoring to its chip (see the shared hook and followLink in index.tsx).
    useFollowLinksWithin(innerRef, onFollowLink);

    return (
        <div className="calendar-event-popover-inner" ref={innerRef}>
            {/* The toolbar heads the card with the title, so it stays in view while the body
                scrolls. */}
            <div className="calendar-event-popover-header">
                <div className="calendar-event-popover-title">
                    <TitleRow compact />
                    {/* A sheet is offered no maximize: it already has the whole screen to grow into. */}
                    <MaximizeAction
                        icon={maximized ? "bx bx-collapse-alt" : "bx bx-expand-alt"}
                        text={maximized ? t("calendar.restore_details") : t("calendar.expand_details")}
                        onClick={() => setMaximized(!maximized)}
                    />
                    <ActionButton
                        icon="bx bx-x"
                        text={t("calendar.close_details")}
                        onClick={onClose}
                    />
                </div>
                <EventActions
                    note={note} occurrence={occurrence} parentNote={parentNote}
                    isEditable={isEditable} onClose={onClose}
                />
            </div>

            <EventDetailsBody note={note} occurrence={occurrence} isEditable={isEditable} maximized={maximized} />
        </div>
    );
}

/**
 * The event's fields, the note's promoted attributes and the note, shared by the popover and the
 * phone sheet. The popover renders {@link EventActions} in its header; the sheet passes them as
 * `children`, which render above the fields.
 */
function EventDetailsBody({ note, occurrence, isEditable, maximized, children }: {
    note: FNote;
    occurrence?: string;
    isEditable: boolean;
    children?: ComponentChildren;
    /** The card fills the window, so what it holds is laid out for a note's width rather than a
     *  card's (see `tn-embedded-note-pane-wide` in EmbeddedNotePane.css). Never a sheet's, which is
     *  a phone's whole screen and still only one field wide. */
    maximized?: boolean;
}) {
    // The labels the body's own fields already speak for, so the promoted grid does not repeat
    // them: the dates the calendar draws the event by and the recurrence — under the stock names
    // and whatever names the note draws them by instead (see useEventLabelOmissions).
    const eventLabels = useEventLabelOmissions(note);

    return (
        <div className={clsx("calendar-event-popover-body tn-embedded-note-pane", maximized && "tn-embedded-note-pane-wide")}>
                {children}

                {occurrence && <OccurrenceNotice note={note} occurrence={occurrence} isEditable={isEditable} />}

                {/* The event's own fields — when it happens, how it repeats — which are ways of
                    changing it, so they go where the calendar may be edited: a calendar root's day
                    notes are days, and a day neither moves nor recurs. */}
                {isEditable && (
                    <EventFieldList>
                        {/* The repeats field is handed to the dates editor to stand beside its
                            all-day switch, the two being the one line of shape-of-the-event
                            switches (see EventDatesEditor). */}
                        <EventDatesEditor note={note} repeats={<RecurrenceEditor note={note} />} />
                        {/* The key resets the state of the row when another event opens. */}
                        <ReminderEditor key={note.noteId} note={note} />
                    </EventFieldList>
                )}

                <PromotedAttributes omit={eventLabels} />
                <NoteDetail />
        </div>
    );
}

/**
 * The event's toolbar: `OpenNoteActions`, then the editing actions, which are omitted when the
 * calendar is read-only.
 */
function EventActions({ note, occurrence, parentNote, isEditable, onClose }: {
    note: FNote;
    occurrence?: string;
    parentNote: FNote;
    isEditable: boolean;
    onClose(): void;
}) {
    const [ recurrence ] = useEventLabel(note, "recurrence");
    // Removing clears `#startDate` but keeps the note in the collection's `noteIds`, so the effect in
    // index.tsx that clears the selection of a missing note does not close the popover.
    const removeSeries = () => void removeFromCalendar(note, parentNote)
        .then((removed) => removed && onClose());

    return (
        <EmbeddedNoteActions>
            <OpenNoteActions note={note} />

            {isEditable && <>
                {/* Named for the chip it dresses, the colour it sets being worn everywhere
                    the note shows (see NoteColorPicker). */}
                <NoteColorAction note={note} title={t("calendar_view.event_color")} />

                {occurrence && recurrence && canSplitSeries(note, occurrence) && (
                    <ActionButton
                        icon="bx bx-cut"
                        text={t("calendar_view.split_series")}
                        onClick={() => void splitSeries(note, occurrence, parentNote).then(onClose)}
                    />
                )}

                {occurrence && recurrence ? (
                    <Dropdown
                        buttonClassName="tn-embedded-note-remove"
                        icon="bx-trash"
                        title={t("calendar_view.remove_from_calendar")}
                        iconAction
                        menuArrow
                        hideToggleArrow
                    >
                        <FormListItem
                            icon="bx bx-calendar-x"
                            onClick={() => void skipOccurrence(note, occurrence).then(onClose)}
                        >
                            {t("calendar_view.skip_occurrence")}
                        </FormListItem>
                        <FormListItem icon="bx bx-trash" onClick={removeSeries}>
                            {t("calendar_view.remove_series_from_calendar")}
                        </FormListItem>
                    </Dropdown>
                ) : (
                    <ActionButton
                        className="tn-embedded-note-remove"
                        icon="bx bx-trash"
                        text={t("calendar_view.remove_from_calendar")}
                        // Whether the note goes with its event is asked before anything happens,
                        // the two being different wishes.
                        onClick={removeSeries}
                    />
                )}
            </>}
        </EmbeddedNoteActions>
    );
}

/**
 * Names the occurrence of a recurring event that was clicked, since the dates editor below shows
 * the start of the whole series. Renders nothing once the note no longer repeats.
 */
function OccurrenceNotice({ note, occurrence, isEditable }: {
    note: FNote;
    occurrence: string;
    isEditable: boolean;
}) {
    const [ recurrence ] = useEventLabel(note, "recurrence");
    if (!recurrence) return null;

    return (
        <div className="calendar-event-occurrence">
            <EventRow icon="bx-calendar-event" title={t("calendar.occurrence.title")}>
                <span>{t("calendar.occurrence.date", { date: formatDateTime(dayjs(occurrence).toDate(), "full", "none") })}</span>
            </EventRow>
            {isEditable && <p className="calendar-event-occurrence-hint">{t("calendar.occurrence.series_hint")}</p>}
        </div>
    );
}
