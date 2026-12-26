/**
 * @module
 *
 * Notifications on Becca and SQL: generations, marks and private texts, the lookups of erased
 * generations, the erasure of a notification with what belongs to it, and housekeeping. Every row
 * that it writes passes the checks that a receiver applies to the row when sync brings it.
 */
import {
    getNotificationState,
    NOTIFICATION_MARK_KINDS,
    type NotificationErrorCode,
    type NotificationMarkKind,
    type NotificationPrivateTextRow,
    type NotificationRow
} from "@triliumnext/commons";
import { formatTimeKey, isLineText } from "@triliumnext/commons/src/lib/notification_rules.js";

import becca from "../../becca/becca.js";
import BNotification from "../../becca/entities/bnotification.js";
import BNotificationMark from "../../becca/entities/bnotification_mark.js";
import BNotificationPrivateText from "../../becca/entities/bnotification_private_text.js";
import entityChangesService from "../entity_changes.js";
import { getSql } from "../sql/index.js";
import { hash } from "../utils/index.js";
import {
    AHEAD_TOLERANCE_MS,
    checkNotificationRow,
    checkPrivateTextRow,
    classifyRaise,
    formatUtcDateTime,
    getDefaultRaisedAtMs,
    getKeyRange,
    getLastCountedKey,
    getMarkId,
    getMarkIds,
    getNotificationId,
    getReferencedNoteId,
    getRewriteDateMs,
    getTimeOfNotificationId,
    HISTORY_LIMIT,
    isDatedAhead,
    NotificationError,
    parseUtcDateTime,
    pickTrimmed,
    type RaiseOutcome,
    resolveView,
    selectCurrentRows,
    type ViewContext,
    type ViewEntry
} from "./model.js";

/** The characters of the name of an ETAPI token that a view gives at most. */
const ETAPI_TOKEN_NAME_MAX_LENGTH = 200;

/** The row of a new generation without its key and dates, which the store computes. */
export type GenerationInput =
    Omit<NotificationRow, "notificationId" | "utcDateCreated" | "utcDateModified">;

export interface RaiseResult {
    outcome: RaiseOutcome;
    /** The new generation, the stored one for `stored`, and `null` for the other outcomes. */
    notification: BNotification | null;
}

export interface RaiseOptions {
    isCategoryOff?: boolean;
    nowMs?: number;
}

/**
 * Raises a generation by the rules of a raise. A new generation is stored with both dates at
 * `raisedAt`, the older generations of its ID are erased, and the history is trimmed.
 *
 * @throws NotificationError for a row that fails its checks, or a time more than an hour ahead.
 */
export function raise(input: GenerationInput, options: RaiseOptions = {}): RaiseResult {
    const { isCategoryOff = false, nowMs = Date.now() } = options;
    const raisedAtMs = parseUtcDateTime(input.raisedAt);
    if (raisedAtMs === null) {
        throw new NotificationError("invalid-row");
    }
    if (isDatedAhead(raisedAtMs, nowMs)) {
        throw new NotificationError("raised-ahead");
    }

    const row: NotificationRow = {
        notificationId: getNotificationId(input.id, raisedAtMs),
        ...input,
        utcDateCreated: input.raisedAt,
        utcDateModified: input.raisedAt
    };
    throwIfInvalid(checkNotificationRow(toStoredRow(row)));

    return getSql().transactional(() => {
        const outcome = isCategoryOff ? "categoryOff" : classify(input.id, raisedAtMs, nowMs);
        if (outcome !== "new") {
            const stored = outcome === "stored" ? becca.getNotification(row.notificationId) : null;
            return { outcome, notification: stored };
        }

        const notification = new BNotification(row).save();
        const older = getGenerations(input.id)
            .filter((generation) => getTime(generation) < raisedAtMs);
        eraseNotifications(older.map(({ notificationId }) => notificationId), nowMs);
        trimHistory(nowMs);
        return { outcome, notification };
    });
}

/** The outcome of a raise of the generation by the rules of a raise, its category left out. */
export function classify(id: string, raisedAtMs: number, nowMs = Date.now()): RaiseOutcome {
    return classifyRaise({
        isCategoryOff: false,
        raisedAtMs,
        nowMs,
        storedTimes: getGenerations(id).map(getTime),
        erasedTimes: getErasedTimes(id)
    });
}

/** The newest time of a stored or erased generation of the ID that is not dated ahead. */
export function getNewestKnownTime(id: string, nowMs = Date.now()): number | null {
    const times = [ ...getGenerations(id).map(getTime), ...getErasedTimes(id) ]
        .filter((timeMs) => !isDatedAhead(timeMs, nowMs));
    return times.length === 0 ? null : Math.max(...times);
}

/** Whether the note is held and plain, held and protected, or not held by this instance. */
export function getNoteProtection(noteId: string): "plain" | "protected" | "missing" {
    const note = becca.getNote(noteId);
    if (!note) {
        return "missing";
    }
    return note.isProtected ? "protected" : "plain";
}

export function getViewContext(nowMs = Date.now()): ViewContext {
    return {
        nowMs,
        getMarkKinds,
        isCovered: (notificationId) => isCovered(notificationId, nowMs),
        isNoteSensitive: (noteId) => getNoteProtection(noteId) !== "plain"
    };
}

export function getNotification(notificationId: string) {
    return becca.getNotification(notificationId);
}

export function getPrivateText(notificationId: string) {
    return becca.getNotificationPrivateText(notificationId);
}

export function getMark(markId: string) {
    return becca.getNotificationMark(markId);
}

export function hasMark(notificationId: string, kind: NotificationMarkKind) {
    return !!becca.getNotificationMark(getMarkId(notificationId, kind));
}

/** Every stored generation, whatever the view shows. */
export function getStoredNotifications() {
    return Object.values(becca.notifications);
}

/** The stored generations that refer to the note, by `noteId` or by their link. */
export function getNotificationsAbout(noteId: string) {
    return getStoredNotifications().filter((notification) =>
        getReferencedNoteId(notification.noteId, notification.content) === noteId);
}

/**
 * An opaque token of the stored row and its sealed private text, without the dates. It is never
 * computed over opened text, since every client receives it.
 */
export function getRevision(notification: BNotification) {
    const { notificationId, id, raisedAt, tag, noteId, category, type, attentionLevel } =
        notification;
    const { isSensitive, producer, content } = notification;
    const privateContent = becca.getNotificationPrivateText(notificationId)?.content ?? null;
    return hash(JSON.stringify([
        notificationId, id, raisedAt, tag, noteId, category, type, attentionLevel, isSensitive,
        producer, content, privateContent
    ]));
}

/** The earliest time of a stored or erased generation that is dated ahead at `nowMs`, or `null`. */
export function getEarliestTimeAhead(nowMs = Date.now()): number | null {
    let earliestMs: number | null = null;
    const times = [ ...getStoredNotifications().map(getTime), ...getErasedTimesAhead(nowMs) ];
    for (const timeMs of times) {
        if (isDatedAhead(timeMs, nowMs) && (earliestMs === null || timeMs < earliestMs)) {
            earliestMs = timeMs;
        }
    }
    return earliestMs;
}

export function transactional<T>(fn: () => T): T {
    return getSql().transactional(fn);
}

/** The newest entity change of this database. */
export function getMaxEntityChangeId() {
    return entityChangesService.getMaxEntityChangeId();
}

/** The names and the IDs of at most `limit` entity changes after `changeId`, oldest first. */
export function getChangesSince(changeId: number, limit: number) {
    return getSql().getRows<{ id: number; entityName: string; entityId: string }>(/*sql*/`
        SELECT id, entityName, entityId FROM entity_changes WHERE id > ? ORDER BY id LIMIT ?`,
    [ changeId, limit ]);
}

/**
 * The name of an ETAPI token: the one in Becca, else the one of its row, which stays after the
 * token is deleted. Sync checks no row of a token, so a name counts only as a line of text, and is
 * cut to 200 characters.
 *
 * @returns `null` for a token that this database never had, and for a name that is no such text.
 */
export function getEtapiTokenName(etapiTokenId: string): string | null {
    const name: unknown = becca.getEtapiToken(etapiTokenId)?.name
        ?? getSql().getValue<unknown>("SELECT name FROM etapi_tokens WHERE etapiTokenId = ?",
            [ etapiTokenId ]);
    if (typeof name !== "string") {
        return null;
    }

    const shown = name.substring(0, ETAPI_TOKEN_NAME_MAX_LENGTH);
    return shown !== "" && isLineText(shown) ? shown : null;
}

/** The `raisedAt` of a raise of `id` that has none: see `getDefaultRaisedAtMs()`. */
export function getDefaultRaisedAt(id: string, nowMs = Date.now()) {
    const knownTimes = [ ...getGenerations(id).map(getTime), ...getErasedTimes(id) ];
    return formatUtcDateTime(getDefaultRaisedAtMs(nowMs, knownTimes));
}

/** Rewrites the row of a generation, dated now or one millisecond after its stored date. */
export function rewrite(
    notification: BNotification,
    changes: Partial<Pick<NotificationRow, "content" | "isSensitive">>,
    nowMs = Date.now()
) {
    const storedMs = toTimeMs(notification.utcDateModified);
    const row: NotificationRow = {
        ...notification.getPojo(),
        ...changes,
        utcDateModified: formatUtcDateTime(getRewriteDateMs(nowMs, storedMs))
    };
    throwIfInvalid(checkNotificationRow(toStoredRow(row)));

    notification.updateFromRow(row);
    return notification.save();
}

/**
 * Writes a mark unless the generation has it.
 *
 * @returns whether it wrote one: a mark is written only for a stored generation.
 */
export function writeMark(notificationId: string, kind: NotificationMarkKind, nowMs = Date.now()) {
    const markId = getMarkId(notificationId, kind);
    if (!becca.getNotification(notificationId) || becca.getNotificationMark(markId)) {
        return false;
    }

    new BNotificationMark({
        markId,
        notificationId,
        kind,
        utcDateCreated: formatUtcDateTime(nowMs)
    }).save();
    return true;
}

export function getMarkKinds(notificationId: string): NotificationMarkKind[] {
    return NOTIFICATION_MARK_KINDS.filter((kind) =>
        becca.getNotificationMark(getMarkId(notificationId, kind)));
}

/**
 * Writes the sealed private text of a stored generation, which replaces the stored one.
 *
 * @returns the private text, or `null` when the generation is not stored.
 * @throws NotificationError for content that fails its checks.
 */
export function writePrivateText(notificationId: string, content: string, nowMs = Date.now()) {
    if (!becca.getNotification(notificationId)) {
        return null;
    }

    const now = formatUtcDateTime(nowMs);
    const stored = becca.getNotificationPrivateText(notificationId);
    const row: NotificationPrivateTextRow = stored
        ? {
            notificationId,
            content,
            utcDateCreated: stored.utcDateCreated,
            utcDateModified: formatUtcDateTime(
                getRewriteDateMs(nowMs, toTimeMs(stored.utcDateModified)))
        }
        : { notificationId, content, utcDateCreated: now, utcDateModified: now };
    throwIfInvalid(checkPrivateTextRow(row));

    if (!stored) {
        return new BNotificationPrivateText(row).save();
    }
    stored.updateFromRow(row);
    return stored.save();
}

/**
 * Erases stored generations: deletes each row, marks its entity change as erased, and deletes
 * its marks and its private text together with their entity changes.
 */
export function eraseNotifications(notificationIds: string[], nowMs = Date.now()) {
    const notifications = notificationIds
        .map((notificationId) => becca.getNotification(notificationId))
        .filter((notification) => notification !== null);

    const sql = getSql();
    sql.transactional(() => {
        const utcDateChanged = formatUtcDateTime(nowMs);
        for (const notification of notifications) {
            sql.execute("DELETE FROM notifications WHERE notificationId = ?",
                [ notification.notificationId ]);
            entityChangesService.putEntityChangeWithForcedChange({
                entityName: "notifications",
                entityId: notification.notificationId,
                hash: notification.generateHash(),
                isErased: true,
                isSynced: true,
                utcDateChanged
            });
        }

        const erasedIds = notifications.map(({ notificationId }) => notificationId);
        deleteParts(erasedIds);
        for (const notificationId of erasedIds) {
            becca.removeNotification(notificationId);
        }
    });
}

/**
 * Deletes the marks and the private texts of notifications, with their entity changes, from the
 * database only. `eraseEntity()` of sync calls it; becca drops them on `ENTITY_DELETE_SYNCED`.
 */
export function deleteParts(notificationIds: string[]) {
    const sql = getSql();
    const markIds = notificationIds.flatMap(getMarkIds);
    sql.executeMany(/*sql*/`DELETE FROM notification_marks WHERE markId IN (???)`, markIds);
    sql.executeMany(/*sql*/`DELETE FROM entity_changes
        WHERE entityName = 'notification_marks' AND entityId IN (???)`, markIds);
    sql.executeMany(/*sql*/`DELETE FROM notification_private_texts
        WHERE notificationId IN (???)`, notificationIds);
    sql.executeMany(/*sql*/`DELETE FROM entity_changes
        WHERE entityName = 'notification_private_texts' AND entityId IN (???)`, notificationIds);
}

/** Whether the generation is erased in this database. */
export function isErased(notificationId: string) {
    return !!getSql().getValue(/*sql*/`SELECT 1 FROM entity_changes
        WHERE entityName = 'notifications' AND entityId = ? AND isErased = 1`, [ notificationId ]);
}

/**
 * Whether a newer generation of the same ID is erased, by an erasure that is not dated ahead.
 * The keys of the generations of an ID share their first 12 characters and sort by time.
 */
export function isCovered(notificationId: string, nowMs = Date.now()) {
    return !!getSql().getValue(/*sql*/`SELECT 1 FROM entity_changes
        WHERE entityName = 'notifications' AND isErased = 1 AND entityId > ? AND entityId <= ?
        LIMIT 1`, [ notificationId, getLastCountedKey(notificationId, nowMs) ]);
}

/** The times of the erased generations of an ID. */
export function getErasedTimes(id: string) {
    return getSql().getColumn<string>(/*sql*/`SELECT entityId FROM entity_changes
        WHERE entityName = 'notifications' AND isErased = 1 AND entityId >= ? AND entityId <= ?`,
    getKeyRange(id)).map(getTimeOfNotificationId);
}

/** The stored generations of an ID. */
export function getGenerations(id: string) {
    return becca.getNotificationGenerations(id);
}

/** The notifications that this instance shows, newest first: see `resolveView()`. */
export function getView(nowMs = Date.now()): ViewEntry<BNotification>[] {
    return resolveView(getStoredNotifications(), getViewContext(nowMs));
}

/**
 * Erases the generations that a newer or an erased generation covers and those whose note is
 * deleted, trims the history, and deletes what is left of erased notifications. A generation
 * dated ahead is left out.
 */
export function runHousekeeping(nowMs = Date.now()) {
    getSql().transactional(() => {
        const current = selectCurrentRows(getStoredNotifications(), getViewContext(nowMs));
        const shownIds = new Set(current.map(({ notificationId }) => notificationId));
        const covered = getStoredNotifications()
            .filter((notification) => !shownIds.has(notification.notificationId)
                && !isDatedAhead(getTime(notification), nowMs));
        const aboutDeletedNotes = current.filter((notification) =>
            isNoteDeleted(getReferencedNoteId(notification.noteId, notification.content)));
        eraseNotifications([ ...covered, ...aboutDeletedNotes ]
            .map(({ notificationId }) => notificationId), nowMs);

        trimHistory(nowMs);
        deletePartsOfErased();
    });
}

/** Erases the surplus of the history: see `pickTrimmed()`. */
function trimHistory(nowMs: number) {
    const stored = getStoredNotifications();
    // The current rows cost a query for each one, and only the standard ones are trimmed.
    if (stored.filter(({ type }) => type === "standard").length <= HISTORY_LIMIT) {
        return;
    }
    const entries = selectCurrentRows(stored, getViewContext(nowMs))
        .map((row) => ({
            notificationId: row.notificationId,
            type: row.type,
            attentionLevel: row.attentionLevel,
            raisedAtMs: getTime(row),
            state: getNotificationState(getMarkKinds(row.notificationId))
        }));
    eraseNotifications(pickTrimmed(entries, nowMs), nowMs);
}

function deletePartsOfErased() {
    const notificationIds = getSql().getColumn<string>(/*sql*/`
        SELECT notificationId FROM notification_marks
        UNION
        SELECT notificationId FROM notification_private_texts`)
        .filter(isErased);

    deleteParts(notificationIds);
    for (const notificationId of notificationIds) {
        becca.removeNotification(notificationId);
    }
}

/** What the last look at the erased generations found. */
let erasedAhead: {
    /** The map of Becca at that look, which a load of Becca replaces. */
    source: Record<string, BNotification>;
    /** The newest entity change that it read. */
    changeId: number;
    /** The earliest clock for which `times` holds every erased generation dated ahead. */
    fromMs: number;
    times: number[];
} | null = null;

/**
 * The times of the erased generations that are dated ahead at `nowMs`, and of those that were up to
 * an hour before it. They stay in memory, and a look reads the entity changes since the last one.
 * It reads all of them after a load of Becca, and after the clock was set back by more than an
 * hour, which puts passed times ahead again.
 */
function getErasedTimesAhead(nowMs: number): number[] {
    const source = becca.notifications;
    const changeId = getMaxEntityChangeId();
    const last = erasedAhead?.source === source && erasedAhead.changeId <= changeId
        && erasedAhead.fromMs <= nowMs ? erasedAhead : null;
    const fromMs = Math.max(last?.fromMs ?? -Infinity, nowMs - AHEAD_TOLERANCE_MS);
    let times = (last?.times ?? []).filter((timeMs) => isDatedAhead(timeMs, fromMs));
    if (last?.changeId !== changeId) {
        // The last nine characters of a key are its time in base 36, which sorts as the time does.
        const added = getSql().getColumn<string>(/*sql*/`SELECT entityId FROM entity_changes
            WHERE entityName = 'notifications' AND isErased = 1 AND id > ?
                AND substr(entityId, 13) > ?`,
        [ last?.changeId ?? 0, formatTimeKey(fromMs + AHEAD_TOLERANCE_MS) ]);
        times = [ ...times, ...added.map(getTimeOfNotificationId) ];
    }
    erasedAhead = { source, changeId, fromMs, times };
    return times;
}

/** Whether the note is marked as deleted or erased. A note that this database lacks is not. */
function isNoteDeleted(noteId: string | null) {
    return !!getSql().getValue(/*sql*/`SELECT
        EXISTS(SELECT 1 FROM notes WHERE noteId = ? AND isDeleted = 1)
        OR EXISTS(SELECT 1 FROM entity_changes
            WHERE entityName = 'notes' AND entityId = ? AND isErased = 1)`, [ noteId, noteId ]);
}

function getTime(notification: { notificationId: string }) {
    return getTimeOfNotificationId(notification.notificationId);
}

/** Parses a date of a stored row, which is always in the stored form. */
function toTimeMs(utcDateTime: string) {
    return Date.parse(utcDateTime.replace(" ", "T"));
}

/** The row as the database stores it, for the checks that a receiver applies to it. */
function toStoredRow(row: NotificationRow) {
    return { ...row, isSensitive: row.isSensitive ? 1 : 0 };
}

function throwIfInvalid(code: NotificationErrorCode | null) {
    if (code) {
        throw new NotificationError(code);
    }
}
