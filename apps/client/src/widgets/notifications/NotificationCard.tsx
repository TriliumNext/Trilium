import "./NotificationCard.css";

import type {
    NotificationAction, NotificationRendition, ShownNotification, TransientNotification,
    TriliumNotification
} from "@triliumnext/commons";
import {
    isBuiltInNotificationProducer, isEtapiNotificationProducer
} from "@triliumnext/commons/src/lib/notifications.js";
import clsx from "clsx";
import type { ComponentChild, ComponentChildren, TargetedKeyboardEvent } from "preact";
import { memo } from "preact/compat";
import { useRef, useState } from "preact/hooks";
import { Trans } from "react-i18next";

import contextMenu, { type MenuItem } from "../../menus/context_menu";
import { copyTextWithToast } from "../../services/clipboard_ext";
import { dayjs } from "../../services/dayjs";
import froca from "../../services/froca";
import { t } from "../../services/i18n";
import {
    getActionCaption, getBaseRendition, getNotificationMessage, getReferencedNoteId,
    markBidiControls, renderNotification, withPrivateTextHint
} from "../../services/notification_display";
import { formatDateTime } from "../../utils/formatters";
import { useItemPickerHost } from "../dialogs/item_picker";
import ActionButton from "../react/ActionButton";
import Button from "../react/Button";
import { useLostFocus, useUniqueName } from "../react/hooks/dom";
import { useNote, useNoteIcon, useNoteProperty } from "../react/hooks/note";
import { useNotificationPort } from "../react/hooks/notifications";
import Icon from "../react/Icon";
import { isRightToLeft } from "../react/menu_context";
import NoteLink from "../react/NoteLink";
import { getTabStops } from "../react/open_popups";
import ProgressBar from "../react/ProgressBar";
import { joinElements } from "../react/react_utils";
import { pressNotification } from "./panel_channel";

const SCRIPT_PRODUCER_PREFIX = "script:";
/** A card starts to shake after a random delay of up to this many milliseconds. */
const MAX_SHAKE_DELAY_MS = 150;

interface NotificationCardProps {
    notification: TriliumNotification;
    /** The time that the relative time of the card counts from. */
    nowMs: number;
    /** The card shakes and its buttons settle into place each time this count grows. */
    shakes?: number;
    /** Called after a click on the card, or Enter, opened its link or its note. */
    onOpened?: () => void;
}

/**
 * One notification of the panel: its icon, title, time, description and progress, its actions,
 * its info line, and the dot of an unread one, which marks it read. Its context menu copies its
 * message, and removes a standard notification or dismisses a persistent one anyway, which the
 * card asks to confirm. A persistent one without a handler on this client offers that at once.
 * Space marks it read, and Delete removes a standard one or settles the buttons of a persistent
 * one, which has to be answered. For the other keys, see `useCardRoot()`.
 *
 * A card is drawn again only for a new value of its props, of the data of its note or of a signal
 * that it reads.
 */
export default memo(NotificationCard);

function NotificationCard({ notification, nowMs, shakes, onOpened }: NotificationCardProps) {
    const port = useNotificationPort();
    const [ isConfirmingDismissal, setConfirmingDismissal ] = useState(false);
    // The card shakes until it has shown every shake since it mounted.
    const [ shownShakes, setShownShakes ] = useState(shakes);
    const [ shakeDelayMs, setShakeDelayMs ] = useState(drawShakeDelay);
    const isShaking = shakes !== shownShakes;
    /** How often Delete was pressed on a persistent notification. */
    const [ refusals, setRefusals ] = useState(0);
    const isPersistent = notification.type === "persistent";
    const isWithoutHandler = isPersistent && !port.hasHandler(notification);

    const markRead = () => void port.setState([ notification ], "read");
    // The store reports a failure, so the card ignores the rejection.
    const remove = () => void port.dismiss([ notification ], "user").catch(() => {});
    // The clock of the backend that raised it can run ahead of the one of this device.
    const timeMs = Math.max(nowMs, parseUtcDateTime(notification.raisedAt).getTime());
    const rendition = useCardRendition(notification, timeMs);
    const { titleId, leadId, rootProps } = useCardRoot(notification, rendition, {
        onOpened,
        onMarkRead: notification.state === "read" ? undefined : markRead,
        onDelete: isPersistent ? () => setRefusals((count) => count + 1) : remove
    });

    return (
        <div
            {...rootProps}
            className={clsx(
                "notification-card", `is-${notification.state}`,
                `attention-${notification.attentionLevel}`, isShaking && "is-shaking"
            )}
            style={isShaking
                ? { "--notification-card-shake-delay": `${shakeDelayMs}ms` }
                : undefined}
            data-notification-id={notification.notificationId}
            onContextMenu={(e) => openCardMenu(e, notification, remove,
                () => setConfirmingDismissal(true))}
            onAnimationEnd={(e) => {
                if (e.animationName === "notification-card-shake") {
                    setShownShakes(shakes);
                    setShakeDelayMs(drawShakeDelay());
                }
            }}
        >
            <CardMain
                notification={notification}
                rendition={rendition}
                titleId={titleId}
                leadId={leadId}
                time={<RaisedAt raisedAt={notification.raisedAt} nowMs={timeMs} />}
                settles={(shakes ?? 0) + refusals}
                onOpened={onOpened}
            >
                {isConfirmingDismissal
                    ? <DismissalConfirmation
                        onConfirm={() => void port.dismiss([ notification ], "force")
                            .catch(() => {})}
                        onCancel={() => setConfirmingDismissal(false)}
                    />
                    : isWithoutHandler && (
                        <Button
                            className="notification-card-dismiss-anyway"
                            text={t("notifications.dismiss-anyway")}
                            kind="lowProfile"
                            size="small"
                            onClick={() => setConfirmingDismissal(true)}
                        />
                    )}
            </CardMain>
            <ReadDot isRead={notification.state === "read"} onMarkRead={markRead} />
        </div>
    );
}

/** A transient notification, pinned above the cards: an operation that is still running. */
export function TransientNotificationCard({ notification, nowMs }: {
    notification: TransientNotification;
    nowMs: number;
}) {
    const rendition = useCardRendition(notification, nowMs);
    const { titleId, leadId, rootProps } = useCardRoot(notification, rendition);

    return (
        <div
            {...rootProps}
            className="notification-card is-transient"
            data-transient-id={notification.id}
        >
            <CardMain
                notification={notification}
                rendition={rendition}
                titleId={titleId}
                leadId={leadId}
            />
            <span className="notification-read-dot-slot" />
        </div>
    );
}

/** Focuses a card, and scrolls to it only when its outline shows, not after a click. */
export function focusCard(card: HTMLElement) {
    card.focus({ preventScroll: true });
    if (card.matches(":focus-visible")) {
        card.scrollIntoView({ block: "nearest" });
    }
}

/**
 * What a card shows of a notification at `nowMs`: its text, icon and progress, after the render
 * hooks.
 */
function useCardRendition(notification: ShownNotification, nowMs: number): NotificationRendition {
    const note = useNote(getReferencedNoteId(notification), true);
    const noteTitle = useNoteProperty(note, "title");
    const noteIcon = useNoteIcon(note);
    const { base, isPrivateTextHidden } =
        getBaseRendition(notification, { scope: "session", noteTitle, noteIcon });
    const withHint = (rendition: NotificationRendition) => ({
        ...rendition,
        description: withPrivateTextHint(rendition.description, isPrivateTextHidden)
    });
    // The hooks get the hint to add to, and it stays after one that removes the description.
    return withHint(renderNotification(notification, withHint(base),
        { scope: "session", isLive: true, nowMs }));
}

interface CardKeyActions {
    onOpened?: () => void;
    onMarkRead?: () => void;
    onDelete?: () => void;
}

/**
 * The IDs for the title of a card and for the first line of its description, which name and
 * describe the card, and the props of its root element, which takes the focus as an item of the
 * panel's list. Enter runs the default action of the notification, Space and Delete call
 * `onMarkRead` and `onDelete`, and Left and Right move between the card and its controls. The card
 * takes the focus when the control that has it goes away.
 */
function useCardRoot(
    notification: ShownNotification,
    { description }: NotificationRendition,
    { onOpened, onMarkRead, onDelete }: CardKeyActions = {}
) {
    const port = useNotificationPort();
    const titleId = useUniqueName("notification-title");
    const leadId = useUniqueName("notification-lead");
    const ref = useRef<HTMLDivElement>(null);
    const card = ref.current;
    useLostFocus(card?.contains(document.activeElement) ? card : undefined, focusCard);

    function onKeyDown(e: TargetedKeyboardEvent<HTMLDivElement>) {
        const isArrow = e.key === "ArrowLeft" || e.key === "ArrowRight";
        // Enter and Space on a control inside the card press that control.
        const isPress = (e.key === "Enter" || e.key === " ") && e.target === e.currentTarget;
        if ((!isArrow && !isPress && e.key !== "Delete") || e.defaultPrevented
                || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) {
            return;
        }

        e.preventDefault();
        e.stopPropagation();
        if (isArrow) {
            moveFocus(e.currentTarget, (e.key === "ArrowRight") === isRightToLeft() ? -1 : 1);
            return;
        }
        // Delete moves the focus to the next card, which the same held key must not remove.
        if (e.repeat) {
            return;
        }
        if (e.key === "Delete") {
            onDelete?.();
        } else if (e.key === " ") {
            onMarkRead?.();
        } else if (port.hasDefaultAction(notification)) {
            void runDefaultAction(notification, onOpened);
        }
    }

    return {
        titleId,
        leadId,
        rootProps: {
            ref,
            role: "article",
            tabIndex: 0,
            "data-list-item": "",
            "aria-labelledby": titleId,
            "aria-describedby": description ? leadId : undefined,
            onKeyDown
        } as const
    };
}

/** Moves the focus one step forward (1) or back (-1) between a card and its controls. */
function moveFocus(card: HTMLElement, step: number) {
    const stops = [ card, ...getTabStops(card) ];
    const index = stops.findIndex((stop) => stop === document.activeElement);
    stops[index + step]?.focus();
}

/** Runs the handler of a notification or opens its place, as a click on its card does. */
async function runDefaultAction(notification: ShownNotification, onOpened?: () => void) {
    if ((await pressNotification(notification, null)).outcome === "opened") {
        onOpened?.();
    }
}

interface CardMainProps {
    notification: ShownNotification;
    rendition: NotificationRendition;
    titleId: string;
    leadId: string;
    time?: ComponentChildren;
    /** The buttons settle into place each time this count grows. */
    settles?: number;
    onOpened?: () => void;
    /** Shown after the actions. */
    children?: ComponentChildren;
}

/** What a stored and a transient card share. A click on it runs its handler or opens its place. */
function CardMain({
    notification, rendition, titleId, leadId, time, settles, onOpened, children
}: CardMainProps) {
    const canClick = useNotificationPort().hasDefaultAction(notification);

    function click(e: MouseEvent) {
        // Leaves a click on a link, a button or the confirmation inside the card to that element.
        if ((e.target as Element | null)?.closest("a, button, .notification-card-confirmation")) {
            return;
        }
        e.preventDefault();
        void runDefaultAction(notification, onOpened);
    }

    return (
        <div
            className={clsx("notification-card-main", canClick && "is-clickable")}
            onClick={canClick ? click : undefined}
        >
            <Icon className="notification-card-icon" icon={rendition.icon} />
            <div className="notification-card-body">
                <div className="notification-card-heading">
                    <span
                        id={titleId}
                        className={clsx("notification-card-title", rendition.titleClass)}
                    >
                        {markBidiControls(rendition.title)}
                    </span>
                    {time}
                </div>
                <CardDescription rendition={rendition} leadId={leadId} />
                <NotificationProgress
                    progress={rendition.progress}
                    label={rendition.progressLabel}
                />
                <NotificationActions notification={notification} settles={settles}>
                    {children}
                </NotificationActions>
                <NotificationInfo notification={notification} />
            </div>
        </div>
    );
}

/** The description of a card, with its first line in an element that a render hook can style. */
function CardDescription({ rendition, leadId }: {
    rendition: NotificationRendition;
    leadId: string;
}) {
    if (!rendition.description) {
        return null;
    }

    const text = markBidiControls(rendition.description);
    const [ lead ] = text.split("\n", 1);
    return (
        <div className={clsx("notification-card-description", rendition.descriptionClass)}>
            <span id={leadId} className="notification-card-description-lead">{lead}</span>
            {text.slice(lead.length)}
        </div>
    );
}

function RaisedAt({ raisedAt, nowMs }: { raisedAt: string; nowMs: number }) {
    const date = parseUtcDateTime(raisedAt);
    return (
        <span className="notification-card-time" title={formatDateTime(date)}>
            {dayjs(date).from(nowMs)}
        </span>
    );
}

/** A bar for a progress from 0 to 1, or a moving one for a negative progress. */
function NotificationProgress({ progress, label }: { progress?: number; label?: string }) {
    if (progress === undefined) {
        return null;
    }

    return (
        <div className="notification-card-progress">
            <ProgressBar
                className={clsx(progress < 0 && "is-indeterminate")}
                value={Math.max(0, progress)}
                max={1}
            />
            {label && <span>{markBidiControls(label)}</span>}
        </div>
    );
}

/** The buttons of the actions that a handler on this client runs, and what the card adds. */
function NotificationActions({ notification, settles, children }: {
    notification: ShownNotification;
    settles?: number;
    children?: ComponentChildren;
}) {
    const actions = useNotificationPort().getActions(notification);
    if (actions.length === 0 && !children) {
        return null;
    }

    // Two actions can share an ID, so a button is named by its place.
    return (
        <ActionRow settles={settles}>
            {actions.map((action, index) => (
                <NotificationActionButton
                    key={`${index}:${action.id}`}
                    notification={notification}
                    action={action}
                    index={index}
                />
            ))}
            {children}
        </ActionRow>
    );
}

/** The row of the buttons of a card. The buttons settle into place each time `settles` grows. */
function ActionRow({ settles, children }: { settles?: number; children: ComponentChildren }) {
    // The animation runs until the row has shown every count since it mounted.
    const [ shownSettles, setShownSettles ] = useState(settles);

    return (
        <div
            className={clsx("notification-card-actions", settles !== shownSettles && "is-settling")}
            onAnimationEnd={(e) => {
                if (e.animationName === "notification-card-settle") {
                    setShownSettles(settles);
                }
            }}
        >
            {children}
        </div>
    );
}

interface NotificationActionButtonProps {
    notification: ShownNotification;
    action: NotificationAction;
    /** The place of the action among the actions of the notification. */
    index: number;
}

/**
 * The button of an action, which the handler receives as `actionButton`. While the button is
 * mounted, the handler can show an item picker beside it with `pickItemForAction()`.
 */
function NotificationActionButton({ notification, action, index }: NotificationActionButtonProps) {
    const buttonRef = useRef<HTMLButtonElement>(null);
    const picker = useItemPickerHost(buttonRef);

    return (
        <>
            <Button
                buttonRef={buttonRef}
                className={clsx(picker.isOpen && "is-picker-open")}
                text={markBidiControls(getActionCaption(action, index))}
                icon={action.icon}
                kind="lowProfile"
                size="small"
                aria-expanded={picker.isOpen || undefined}
                onClick={(e) => {
                    if (picker.isOpen) {
                        picker.close();
                    } else {
                        void pressNotification(notification, { index, id: action.id },
                            { actionButton: e.currentTarget });
                    }
                }}
            />
            {picker.popup}
        </>
    );
}

/**
 * The date and time and the category of a stored notification, and the source of one that is not
 * built in, separated by bullets.
 */
function NotificationInfo({ notification }: { notification: ShownNotification }) {
    const parts: ComponentChild[] = [];
    if (notification.type !== "transient") {
        parts.push(
            <span className="notification-card-date">
                <Icon icon="bx bx-time" />
                {formatDateTime(parseUtcDateTime(notification.raisedAt))}
            </span>,
            <span
                className="notification-card-category"
                title={t("notifications.category-tooltip")}
            >
                {t(`notification_settings.categories.${notification.category}`)}
            </span>
        );
    }
    if (!isBuiltInNotificationProducer(notification.producer)) {
        parts.push(<NotificationSource notification={notification} />);
    }
    if (parts.length === 0) {
        return null;
    }

    return <div className="notification-card-info">{joinElements(parts, " • ")}</div>;
}

/** Names what raised a notification that is not built in: a script note, a token, or a client. */
function NotificationSource({ notification }: { notification: ShownNotification }) {
    return <span className="notification-card-source">{renderSource(notification)}</span>;
}

/**
 * The translated text with a link to the note of a `script:<noteId>` producer as its `<script>`
 * element, or `null` for another producer.
 */
export function renderScriptProducerText(i18nKey: string, producer: string) {
    if (!producer.startsWith(SCRIPT_PRODUCER_PREFIX)) {
        return null;
    }
    return (
        <Trans
            i18nKey={i18nKey}
            components={{
                script: <NoteLink
                    notePath={producer.substring(SCRIPT_PRODUCER_PREFIX.length)}
                    noPreview
                /> as React.ReactElement
            }}
        />
    );
}

function renderSource(notification: ShownNotification): ComponentChild {
    const { producer } = notification;
    const scriptText = renderScriptProducerText("notifications.source-script", producer);
    if (scriptText) {
        return scriptText;
    }
    if (!isEtapiNotificationProducer(producer)) {
        return t("notifications.source-client");
    }

    // Only the name gets its bidi controls marked: a translation can contain its own.
    const name = notification.etapiTokenName;
    return name
        ? t("notifications.source-etapi", { name: markBidiControls(name) })
        : t("notifications.source-etapi-unnamed");
}

/** The dot of an unread notification: a check on hover, focus or press, which marks it read. */
function ReadDot({ isRead, onMarkRead }: { isRead: boolean; onMarkRead: () => void }) {
    if (isRead) {
        return <span className="notification-read-dot-slot" />;
    }

    return (
        <ActionButton
            className="notification-read-dot"
            icon="bx bx-check"
            text={t("notifications.mark-read")}
            titlePosition="left"
            onClick={onMarkRead}
        />
    );
}

/** Asks before a persistent notification is dismissed without its handler. */
function DismissalConfirmation({ onConfirm, onCancel }: {
    onConfirm: () => void;
    onCancel: () => void;
}) {
    return (
        <div className="notification-card-confirmation" role="group">
            <span>{t("notifications.dismiss-anyway-confirm")}</span>
            <Button
                text={t("notifications.dismiss")} size="small" kind="primary" onClick={onConfirm}
            />
            <Button text={t("confirm.cancel")} size="small" onClick={onCancel} />
        </div>
    );
}

/**
 * "Copy notification message", then "Remove" for a standard notification or "Dismiss anyway" for a
 * persistent one.
 */
function openCardMenu(
    e: MouseEvent,
    notification: TriliumNotification,
    remove: () => void,
    confirmDismissal: () => void
) {
    e.preventDefault();
    e.stopPropagation();

    const noteId = getReferencedNoteId(notification);
    const noteTitle = noteId ? froca.getNoteFromCache(noteId)?.title : undefined;
    const copyItem: MenuItem<never> = {
        title: t("notifications.copy-message"),
        uiIcon: "bx bx-copy",
        handler: () => void copyTextWithToast(getNotificationMessage(notification, noteTitle))
    };
    const item: MenuItem<never> = notification.type === "persistent"
        ? {
            title: t("notifications.dismiss-anyway"),
            uiIcon: "bx bx-x-circle",
            handler: confirmDismissal
        }
        : {
            title: t("notifications.remove"),
            uiIcon: "bx bx-trash",
            handler: remove
        };
    contextMenu.show({
        x: e.pageX,
        y: e.pageY,
        items: [ copyItem, { kind: "separator" }, item ],
        selectMenuItemHandler: () => {}
    });
}

/** Parses a UTC date and time as the backend writes it, such as `2026-11-27 10:00:00.000Z`. */
function parseUtcDateTime(value: string) {
    return new Date(value.replace(" ", "T"));
}

/** A random delay for the start of a shake, in milliseconds. */
function drawShakeDelay() {
    return Math.round(Math.random() * MAX_SHAKE_DELAY_MS);
}
