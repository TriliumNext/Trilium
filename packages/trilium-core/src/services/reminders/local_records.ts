/**
 * @module
 *
 * The local records of the reminder code (plan 3.1, 3.8). Each is a device option, written as
 * `lastSyncedPull` is: a statement on the option's row and on the Becca object, with no entity
 * change, so that no client receives it and sync refuses it from a peer. A record is read from
 * the table, which a rolled back transaction leaves right.
 *
 * ```
 * reminderHeldSince    {"<notificationId>": <ms>, ...}
 * reminderPullHolds    "*" | ,"<noteId>","<noteId>"...      appended per batch
 * reminderServerHolds  {"server": "<instanceId>", "version": "...", "notes": {"<noteId>": <endMs>}}
 * reminderPushHolds    one JSON hold per line                appended per batch
 * reminderPushers      ["<instanceId>", ...]
 * reminderAnnounced    ["<notificationId>", ...]
 * ```
 */

import { isPlainObject } from "@triliumnext/commons";

import becca from "../../becca/becca.js";
import { getSql } from "../sql/index.js";

export const HELD_SINCE_RECORD = "reminderHeldSince";
export const PULL_HOLDS_RECORD = "reminderPullHolds";
export const SERVER_HOLDS_RECORD = "reminderServerHolds";
export const PUSH_HOLDS_RECORD = "reminderPushHolds";
export const PUSHERS_RECORD = "reminderPushers";
export const ANNOUNCED_RECORD = "reminderAnnounced";

/** The value of the pull set that makes every note wait. */
const EVERY_NOTE = "*";
/** The most instance IDs kept of the starts that pushed and completed no sync. */
const MAX_PUSHERS = 10;

/** The notes that pulls changed since the last converged sync. */
export interface PullHolds {
    isEveryNote: boolean;
    noteIds: string[];
}

/** The held notes of a sync server's last list, each with its end by the clock of this instance. */
export interface ServerHolds {
    serverInstanceId: string;
    version: string;
    ends: Map<string, number>;
}

/** The hold of the notes of one pushed batch. */
export interface PushHold {
    instanceId: string;
    /** The highest change ID of the batch's records, in the log of the pusher. */
    position: number;
    endMs: number;
    noteIds: string[];
}

/** Since when each card has been held without its reminder, by notification ID. */
export function readHeldSince(): Map<string, number> {
    const entries = new Map<string, number>();
    const parsed = parseJson(readRecord(HELD_SINCE_RECORD));
    if (isPlainObject(parsed)) {
        for (const [ notificationId, sinceMs ] of Object.entries(parsed)) {
            if (typeof sinceMs === "number" && Number.isFinite(sinceMs)) {
                entries.set(notificationId, sinceMs);
            }
        }
    }
    return entries;
}

export function writeHeldSince(entries: Map<string, number>) {
    writeRecord(HELD_SINCE_RECORD, JSON.stringify(Object.fromEntries(entries)));
}

/**
 * The notes that pulls changed since the last converged sync. A value that cannot be read makes
 * every note wait, as nothing tells which notes it named.
 */
export function readPullHolds(): PullHolds {
    const value = readRecord(PULL_HOLDS_RECORD) ?? "";
    const parsed = value === EVERY_NOTE ? null : parseJson(`[${value.replace(/^,/, "")}]`);
    if (!Array.isArray(parsed)) {
        return { isEveryNote: true, noteIds: [] };
    }
    return { isEveryNote: false, noteIds: parsed.filter((noteId) => typeof noteId === "string") };
}

/** Adds notes to the pull set in one statement, which keeps the set exact at any size. */
export function appendPullHolds(noteIds: string[]) {
    if (noteIds.length > 0) {
        appendRecord(PULL_HOLDS_RECORD,
            noteIds.map((noteId) => `,${JSON.stringify(noteId)}`).join(""));
    }
}

/** Empties the pull set. */
export function clearPullHolds() {
    writeRecord(PULL_HOLDS_RECORD, "");
}

/** The last list of a sync server, or `null` without one. */
export function readServerHolds(): ServerHolds | null {
    const parsed = parseJson(readRecord(SERVER_HOLDS_RECORD));
    if (!isPlainObject(parsed) || typeof parsed.server !== "string"
        || typeof parsed.version !== "string" || !isPlainObject(parsed.notes)) {
        return null;
    }

    const ends = new Map<string, number>();
    for (const [ noteId, endMs ] of Object.entries(parsed.notes)) {
        if (typeof endMs !== "number") {
            return null;
        }
        ends.set(noteId, endMs);
    }
    return { serverInstanceId: parsed.server, version: parsed.version, ends };
}

export function writeServerHolds(holds: ServerHolds | null) {
    writeRecord(SERVER_HOLDS_RECORD, holds ? JSON.stringify({
        server: holds.serverInstanceId,
        version: holds.version,
        notes: Object.fromEntries(holds.ends)
    }) : "");
}

/** The holds of pushed batches, a line that cannot be read left out. */
export function readPushHolds(): PushHold[] {
    const holds: PushHold[] = [];
    for (const line of (readRecord(PUSH_HOLDS_RECORD) ?? "").split("\n")) {
        const hold = parseJson(line);
        if (isPushHold(hold)) {
            holds.push(hold);
        }
    }
    return holds;
}

/** Adds the hold of one pushed batch in one statement. */
export function appendPushHold(hold: PushHold) {
    appendRecord(PUSH_HOLDS_RECORD, `\n${JSON.stringify(hold)}`);
}

export function writePushHolds(holds: PushHold[]) {
    writeRecord(PUSH_HOLDS_RECORD, holds.map((hold) => JSON.stringify(hold)).join("\n"));
}

/** The instance IDs under which this device pushed since its last completion, oldest first. */
export function readPushers(): string[] {
    const parsed = parseJson(readRecord(PUSHERS_RECORD));
    return Array.isArray(parsed)
        ? parsed.filter((instanceId) => typeof instanceId === "string")
        : [];
}

/** Adds an instance ID to the pushers, of which the record keeps the last ones. */
export function addPusher(instanceId: string) {
    const known = readPushers();
    if (!known.includes(instanceId)) {
        writeRecord(PUSHERS_RECORD, JSON.stringify([ ...known, instanceId ].slice(-MAX_PUSHERS)));
    }
}

/** Empties the pushers, once a completion named each of them. */
export function clearPushers() {
    writeRecord(PUSHERS_RECORD, "[]");
}

/** The generations that this instance announced by an alert or a summary (plan 3.10). */
export function readAnnounced(): Set<string> {
    const parsed = parseJson(readRecord(ANNOUNCED_RECORD));
    return new Set(Array.isArray(parsed)
        ? parsed.filter((notificationId) => typeof notificationId === "string")
        : []);
}

export function writeAnnounced(notificationIds: Iterable<string>) {
    writeRecord(ANNOUNCED_RECORD, JSON.stringify([ ...notificationIds ]));
}

function readRecord(name: string): string | null {
    return getSql().getValue<string | null>("SELECT value FROM options WHERE name = ?", [ name ])
        ?? null;
}

function writeRecord(name: string, value: string) {
    requireRow(name);
    getSql().execute("UPDATE options SET value = ? WHERE name = ?", [ value, name ]);
    const option = becca.getOption(name);
    if (option) {
        option.value = value;
    }
}

function appendRecord(name: string, suffix: string) {
    requireRow(name);
    getSql().execute("UPDATE options SET value = value || ? WHERE name = ?", [ suffix, name ]);
    const option = becca.getOption(name);
    if (option) {
        option.value += suffix;
    }
}

/** @throws when the option does not exist, so that the write of the caller fails. */
function requireRow(name: string) {
    if (!getSql().getValue("SELECT 1 FROM options WHERE name = ?", [ name ])) {
        throw new Error(`The local record '${name}' does not exist.`);
    }
}

function parseJson(text: string | null): unknown {
    try {
        return text ? JSON.parse(text) : null;
    } catch {
        return null;
    }
}

function isPushHold(value: unknown): value is PushHold {
    return isPlainObject(value)
        && typeof value.instanceId === "string"
        && typeof value.position === "number"
        && typeof value.endMs === "number"
        && Array.isArray(value.noteIds)
        && value.noteIds.every((noteId) => typeof noteId === "string");
}
