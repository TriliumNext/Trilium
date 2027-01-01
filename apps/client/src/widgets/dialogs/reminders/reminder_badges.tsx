import "./reminder_badges.css";

import {
    getReminderClass, type ReminderClassName
} from "@triliumnext/commons/src/lib/reminders/classes.js";
import clsx from "clsx";

import { t } from "../../../services/i18n";
import { REMINDER_CLASS_CAPTIONS } from "../../../services/reminder_classes";
import { formatDateTime } from "../../../utils/formatters";
import { Badge } from "../../react/Badge";

interface ReminderStateBadgesProps {
    reminderClass: ReminderClassName;
    /** Whether the label of the reminder does not read. */
    isInvalid?: boolean;
    isExpired: boolean;
    /** Whether the closed task of the reminder keeps it back. */
    isSuppressed?: boolean;
    /** The end of a snooze that has not ended, or `null`. */
    snoozedUntilMs: number | null;
    isDismissed: boolean;
    /** The reminder zone, in which the end of a snooze is written. */
    zone: string | undefined;
}

/**
 * The badges of the state of a reminder that the reminders dialog and the list of reminders show:
 * _Not valid_, _Expired_, _Task closed_, _Snoozed_ with the end of the snooze, and _Dismissed_.
 */
export default function ReminderStateBadges({
    reminderClass, isInvalid, isExpired, isSuppressed, snoozedUntilMs, isDismissed, zone
}: ReminderStateBadgesProps) {
    return (
        <>
            {isInvalid && (
                <Badge
                    outline
                    className="reminder-badge-invalid"
                    text={t("reminder_dialog.invalid")}
                    tooltip={t("reminder_dialog.invalid_hint", { label: `#${reminderClass}` })}
                />
            )}
            {isExpired && (
                <Badge
                    outline
                    className="reminder-badge-expired"
                    text={t("reminder_dialog.expired")}
                />
            )}
            {isSuppressed && (
                <Badge
                    outline
                    className="reminder-badge-suppressed"
                    text={t("reminder_classes.task_closed")}
                    tooltip={REMINDER_CLASS_CAPTIONS[reminderClass].taskClosedHint()}
                />
            )}
            {snoozedUntilMs !== null && (
                <Badge
                    outline
                    className="reminder-badge-snoozed"
                    text={t("reminder_dialog.snoozed")}
                    tooltip={t("reminder_dialog.snoozed_until", {
                        time: formatDateTime(snoozedUntilMs, "medium", "short",
                            { timeZone: zone || undefined })
                    })}
                />
            )}
            {isDismissed && (
                <Badge
                    outline
                    className="reminder-badge-dismissed"
                    text={t("reminder_dialog.dismissed")}
                />
            )}
        </>
    );
}

/** The badge with the name of a class of reminders, for every class but the default one. */
export function ReminderClassBadge({ reminderClass, className }: {
    reminderClass: ReminderClassName | undefined;
    className?: string;
}) {
    if (!reminderClass || getReminderClass(reminderClass).isDefault) {
        return null;
    }
    const { icon, name } = REMINDER_CLASS_CAPTIONS[reminderClass];
    return (
        <Badge
            outline
            className={clsx("reminder-badge-class", className)}
            icon={icon}
            text={name()}
        />
    );
}
