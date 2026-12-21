import "./reminder_badges.css";

import { t } from "../../../services/i18n";
import { formatDateTime } from "../../../utils/formatters";
import { Badge } from "../../react/Badge";

interface ReminderStateBadgesProps {
    /** Whether the label of the reminder does not read. */
    isInvalid?: boolean;
    isExpired: boolean;
    /** The end of a snooze that has not ended, or `null`. */
    snoozedUntilMs: number | null;
    isDismissed: boolean;
    /** The reminder zone, in which the end of a snooze is written. */
    zone: string | undefined;
}

/**
 * The badges of the state of a reminder that the reminders dialog and the list of reminders show:
 * _Not valid_, _Expired_, _Snoozed_ with the end of the snooze, and _Dismissed_.
 */
export default function ReminderStateBadges({
    isInvalid, isExpired, snoozedUntilMs, isDismissed, zone
}: ReminderStateBadgesProps) {
    return (
        <>
            {isInvalid && (
                <Badge
                    outline
                    className="reminder-badge-invalid"
                    text={t("reminder_dialog.invalid")}
                    tooltip={t("reminder_dialog.invalid_hint")}
                />
            )}
            {isExpired && (
                <Badge
                    outline
                    className="reminder-badge-expired"
                    text={t("reminder_dialog.expired")}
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
