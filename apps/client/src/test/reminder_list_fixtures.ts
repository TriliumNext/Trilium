import type { ReminderListItem, ReminderListPageInfo } from "../services/reminder_list";

/** A notification ID of the list from a short name, such as `a` → `trilium:reminders:a000…`. */
export function reminderId(name: string) {
    return `trilium:reminders:${name.padEnd(20, "0")}`;
}

/** An upcoming entry of the note `note1` at `time`, a UTC time such as `2027-03-16T07:00`. */
export function listItem(
    name: string, time: string, overrides: Partial<ReminderListItem> = {}
): ReminderListItem {
    const noteId = overrides.noteId ?? "note1";
    return {
        id: reminderId(name),
        noteId,
        status: "upcoming",
        timeMs: Date.parse(`${time}Z`),
        occurrence: time,
        snoozedUntilMs: null,
        hasBothNotifications: false,
        otherEdge: null,
        reminder: {
            noteId, notifyBefore: "start", definition: `reminder:${noteId}@${time}`,
            startDate: time.substring(0, 10)
        },
        ...overrides
    };
}

/** A page of the list read at `evaluatedAt`, a UTC time, that ends the list in its direction. */
export function listPage(
    entries: ReminderListItem[], evaluatedAt: string, overrides: Partial<ReminderListPageInfo> = {}
): ReminderListPageInfo {
    const evaluatedAtMs = Date.parse(`${evaluatedAt}Z`);
    return {
        entries,
        hasMore: false,
        anchorMs: evaluatedAtMs,
        anchor: new Date(evaluatedAtMs).toISOString().replace("T", " "),
        counts: { upcoming: entries.length, overdue: 0, dismissed: 0, off: 0 },
        revision: "1",
        validUntilMs: null,
        evaluatedAtMs,
        receivedAtMs: performance.now(),
        zone: "Europe/Bucharest",
        isCategoryOff: false,
        ancestorNoteId: "root",
        ...overrides
    };
}
