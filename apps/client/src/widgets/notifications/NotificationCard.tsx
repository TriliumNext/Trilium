import "./NotificationCard.css";

import type {
    NotificationAction, ShownNotification, TransientNotification, TriliumNotification
} from "@triliumnext/commons";
import {
    isBuiltInNotificationProducer, isEtapiNotificationProducer
} from "@triliumnext/commons/src/lib/notifications.js";
import clsx from "clsx";
import type { ComponentChild, ComponentChildren } from "preact";
import { useRef, useState } from "preact/hooks";
import { Trans } from "react-i18next";

import contextMenu, { type MenuItem } from "../../menus/context_menu";
import { copyTextWithToast } from "../../services/clipboard_ext";
import { dayjs } from "../../services/dayjs";
import froca from "../../services/froca";
import { t } from "../../services/i18n";
import type { FrontendNotificationPort } from "../../services/notification_core_channels";
import {
    getActionCaption, getNotificationIcon, getNotificationMessage, getNotificationText,
    getReferencedNoteId, markBidiControls
} from "../../services/notification_display";
import { formatDateTime } from "../../utils/formatters";
import { useItemPickerHost } from "../dialogs/item_picker";
import ActionButton from "../react/ActionButton";
import Button from "../react/Button";
import { useNote, useNoteIcon, useNoteProperty } from "../react/hooks/note";
import { useNotificationPort } from "../react/hooks/notifications";
import Icon from "../react/Icon";
import NoteLink from "../react/NoteLink";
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
    /** Called after a click on the card opened its link or its note. */
    onOpened?: () => void;
}

/**
 * One notification of the panel: its icon, title, time, description and progress, its actions,
 * its info line, and the dot of an unread one, which marks it read. Its context menu copies its
 * message, and removes a standard notification or dismisses a persistent one anyway, which the
 * card asks to confirm. A persistent one without a handler on this client offers that at once.
 */
export default function NotificationCard({
    notification, nowMs, shakes, onOpened
}: NotificationCardProps) {
    const port = useNotificationPort();
    const [ isConfirmingDismissal, setConfirmingDismissal ] = useState(false);
    // The card shakes until it has shown every shake since it mounted.
    const [ shownShakes, setShownShakes ] = useState(shakes);
    const [ shakeDelayMs, setShakeDelayMs ] = useState(drawShakeDelay);
    const isShaking = shakes !== shownShakes;
    const isWithoutHandler = notification.type === "persistent" && !port.hasHandler(notification);

    return (
        <div
            className={clsx(
                "notification-card", `is-${notification.state}`,
                `attention-${notification.attentionLevel}`, isShaking && "is-shaking"
            )}
            style={isShaking
                ? { "--notification-card-shake-delay": `${shakeDelayMs}ms` }
                : undefined}
            data-notification-id={notification.notificationId}
            onContextMenu={(e) => openCardMenu(e, notification, port,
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
                time={<RaisedAt raisedAt={notification.raisedAt} nowMs={nowMs} />}
                shakes={shakes}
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
            <ReadDot notification={notification} />
        </div>
    );
}

/** A transient notification, pinned above the cards: an operation that is still running. */
export function TransientNotificationCard({ notification }: {
    notification: TransientNotification;
}) {
    return (
        <div className="notification-card is-transient" data-transient-id={notification.id}>
            <CardMain notification={notification} />
            <span className="notification-read-dot-slot" />
        </div>
    );
}

interface CardMainProps {
    notification: ShownNotification;
    time?: ComponentChildren;
    /** The buttons settle into place each time this count grows. */
    shakes?: number;
    onOpened?: () => void;
    /** Shown after the actions. */
    children?: ComponentChildren;
}

/** What a stored and a transient card share: a click on it runs its handler or opens its place. */
function CardMain({ notification, time, shakes, onOpened, children }: CardMainProps) {
    const port = useNotificationPort();
    const note = useNote(getReferencedNoteId(notification), true);
    const noteTitle = useNoteProperty(note, "title");
    const noteIcon = useNoteIcon(note);
    const { title, description } = getNotificationText(notification, noteTitle);
    const canClick = port.hasDefaultAction(notification);

    async function click(e: Event) {
        // Leaves a click on a link, a button or the confirmation inside the card to that element.
        if ((e.target as Element | null)?.closest("a, button, .notification-card-confirmation")) {
            return;
        }
        e.preventDefault();
        if ((await pressNotification(notification, null)).outcome === "opened") {
            onOpened?.();
        }
    }

    return (
        <div
            className={clsx("notification-card-main", canClick && "is-clickable")}
            role={canClick ? "button" : undefined}
            tabIndex={canClick ? 0 : undefined}
            onClick={canClick ? click : undefined}
            onKeyDown={canClick ? (e) => {
                if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                    void click(e);
                }
            } : undefined}
        >
            <Icon
                className="notification-card-icon"
                icon={getNotificationIcon(notification, noteIcon)}
            />
            <div className="notification-card-body">
                <div className="notification-card-heading">
                    <span className="notification-card-title">{markBidiControls(title)}</span>
                    {time}
                </div>
                {description && (
                    <div className="notification-card-description">
                        {markBidiControls(description)}
                    </div>
                )}
                <NotificationProgress notification={notification} />
                <NotificationActions notification={notification} shakes={shakes}>
                    {children}
                </NotificationActions>
                <NotificationInfo notification={notification} />
            </div>
        </div>
    );
}

function RaisedAt({ raisedAt, nowMs }: { raisedAt: string; nowMs: number }) {
    const date = parseUtcDateTime(raisedAt);
    // A raise dated after `nowMs` by a backend clock that runs ahead shows as just now.
    const fromMs = Math.max(nowMs, date.getTime());
    return (
        <span className="notification-card-time" title={formatDateTime(date)}>
            {dayjs(date).from(fromMs)}
        </span>
    );
}

/** A bar for a progress from 0 to 1, or a moving one for a negative progress. */
function NotificationProgress({ notification }: { notification: ShownNotification }) {
    const { progress, progressLabel } = notification;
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
            {progressLabel && <span>{markBidiControls(progressLabel)}</span>}
        </div>
    );
}

/** The buttons of the actions that a handler on this client runs, and what the card adds. */
function NotificationActions({ notification, shakes, children }: {
    notification: ShownNotification;
    shakes?: number;
    children?: ComponentChildren;
}) {
    const actions = useNotificationPort().getActions(notification);
    if (actions.length === 0 && !children) {
        return null;
    }

    // Two actions can share an ID, so a button is named by its place.
    return (
        <ActionRow shakes={shakes}>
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

/** The row of the buttons of a card. The buttons settle into place each time `shakes` grows. */
function ActionRow({ shakes, children }: { shakes?: number; children: ComponentChildren }) {
    // The buttons settle until they have shown every shake since the row mounted.
    const [ shownShakes, setShownShakes ] = useState(shakes);

    return (
        <div
            className={clsx("notification-card-actions", shakes !== shownShakes && "is-settling")}
            onAnimationEnd={(e) => {
                if (e.animationName === "notification-card-settle") {
                    setShownShakes(shakes);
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
                onClick={(e) => void pressNotification(notification, { index, id: action.id },
                    { actionButton: e.currentTarget })}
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
function ReadDot({ notification }: { notification: TriliumNotification }) {
    const port = useNotificationPort();
    if (notification.state === "read") {
        return <span className="notification-read-dot-slot" />;
    }

    return (
        <ActionButton
            className="notification-read-dot"
            icon="bx bx-check"
            text={t("notifications.mark-read")}
            titlePosition="left"
            onClick={() => void port.setState([ notification ], "read")}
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
    port: FrontendNotificationPort,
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
            handler: () => void port.dismiss([ notification ], "user").catch(() => {})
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
