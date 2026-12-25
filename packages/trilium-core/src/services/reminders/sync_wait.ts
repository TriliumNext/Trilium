/**
 * @module
 *
 * The wait for a complete sync (plan 3.8, design 7.5). A note that a sync changed raises nothing,
 * and no card of it is vouched for, until that sync is complete. A change counts by the row before
 * it and the row after it, and makes its source notes wait: the owners of both rows of an
 * attribute, the children of both rows of a branch. A note waits when a source note that waits is
 * the note, an ancestor, a note that it takes as `template` or `inherit`, or an ancestor of such a
 * note. A row on which the reminders of every task depend (`createSharedRowTest()`) has the
 * parent of the task states as its source note, for which every note with a state waits.
 *
 * - On a client, the notes of each pulled batch wait until a run converges.
 * - On a sync server, the notes of each pushed batch wait until the pusher completes its push up to
 *   the position of the batch, an hour at most.
 * - A client holds what its server holds, by the list in each answer of a pull. A note that the
 *   list drops waits on the client until a run converges, whatever its end.
 */

import { compareText, REMINDER_GRANT_LABELS, REMINDER_SERVICE_LABELS } from "@triliumnext/commons";
import { REMINDER_CLASSES } from "@triliumnext/commons/src/lib/reminders/classes.js";

import becca from "../../becca/becca.js";
import events from "../events.js";
import { getLog } from "../log.js";
import { getSql } from "../sql/index.js";
import sqlInit from "../sql_init.js";
import { randomString } from "../utils/index.js";
import { createSharedRowTest } from "./candidates.js";
import { NOTIFY_CALLBACKS } from "./class_behavior.js";
import type { ReminderHolds, ReminderHooks, TouchedChange } from "./hooks.js";
import * as records from "./local_records.js";

export type { TouchedChange } from "./hooks.js";

/** What the reminder service hears from the wait. */
export type SyncWaitEvent =
    /** Inside the transaction of a pulled or pushed batch: the changes that count. */
    | { kind: "applied"; changes: TouchedChange[] }
    /** Notes began to wait without a row: a list of the server added holds or dropped some. */
    | { kind: "grew" }
    /** Notes stopped waiting: a run converged, or a client completed its push. */
    | { kind: "released" };

/** The fields of a row that the wait reads. */
interface TouchedRow {
    noteId?: string;
    parentNoteId?: string;
    type?: string;
    name?: string;
}

/** What the wait keeps in memory, read from the local records at its first use. */
interface WaitState {
    pull: { isEveryNote: boolean; noteIds: Set<string> };
    serverList: records.ServerHolds | null;
    pushHolds: records.PushHold[];
    /** The latest end of a push hold of each note. */
    pushEnds: Map<string, number>;
}

const HOUR_MS = 60 * 60 * 1000;
const READ_LABELS = new Set<string>([
    ...REMINDER_GRANT_LABELS, ...REMINDER_SERVICE_LABELS, "archived", "template",
    ...REMINDER_CLASSES.flatMap(({ dateLabels }) => dateLabels),
    ...NOTIFY_CALLBACKS.flatMap(({ labels }) => labels)
]);
const RENAME_LABELS = REMINDER_CLASSES.flatMap(({ renameLabels }) => renameLabels);
const TEMPLATE_RELATIONS = new Set([ "template", "inherit" ]);

/**
 * Whether a row makes its notes wait: a label that the service reads (plan 3.1), with a name that
 * a `calendar:` label gives a date of an event, a `template` or `inherit` relation, or a branch.
 */
export function isReminderReadRow(entityName: string, row: TouchedRow | null): boolean {
    if (!row) {
        return false;
    }
    if (entityName === "branches") {
        return true;
    }
    if (entityName !== "attributes" || typeof row.name !== "string") {
        return false;
    }
    if (row.type === "relation") {
        return TEMPLATE_RELATIONS.has(row.name);
    }
    return row.type === "label" && (READ_LABELS.has(row.name) || isRenamedEventLabel(row.name));
}

/**
 * Whether an attribute has a name that the reader of reminders reads, of the fixed names that
 * `isReminderReadRow()` counts: the `calendar:` aliases that other labels give are left out.
 */
export function isFixedReadName(type: string, name: string) {
    return type === "relation"
        ? TEMPLATE_RELATIONS.has(name)
        : type === "label" && READ_LABELS.has(name);
}

/**
 * The source notes of a change: the owners of both rows of an attribute, the children of both rows
 * of a branch, none when neither row makes a note wait. A shared row also has the parent of the
 * definitions as its source.
 */
export function getTouchedNotes(
    entityName: string, before: TouchedRow | null, after: TouchedRow | null,
    getSharedSource = createSharedRowTest()
): string[] {
    const isCounted = isReminderReadRow(entityName, before) || isReminderReadRow(entityName, after);
    const noteIds = new Set<string>();
    for (const row of [ before, after ]) {
        if (isCounted && row?.noteId) {
            noteIds.add(row.noteId);
        }
        const sharedSource = getSharedSource(entityName, row);
        if (sharedSource) {
            noteIds.add(sharedSource);
        }
    }
    return [ ...noteIds ];
}

/** The wait of one instance. It reads its records at its first use. */
export class SyncWait {

    private state: WaitState | null = null;
    private readonly listeners = new Set<(event: SyncWaitEvent) => void>();
    private readonly rowListeners = new Set<(changes: TouchedChange[]) => void>();
    /** Names this memory of the push holds, so that a version names a list of one process. */
    private listStamp: string | null = null;
    /** Grows with each change of the push holds. */
    private listGeneration = 0;
    /** The ends of every hold that counts by its end, sorted, built at need. */
    private ends: number[] | null = null;

    /** Whether a note waits for a complete sync, by the walk upward from the note. */
    isNoteWaiting(noteId: string, nowMs: number): boolean {
        const state = this.load();
        if (state.pull.isEveryNote) {
            return true;
        }
        if (state.pull.noteIds.size === 0 && !state.serverList?.ends.size
            && state.pushEnds.size === 0) {
            return false;
        }

        const pending = [ noteId ];
        const visited = new Set<string>();
        for (let index = 0; index < pending.length; index++) {
            const id = pending[index];
            if (visited.has(id)) {
                continue;
            }
            visited.add(id);
            if (isSourceWaiting(state, id, nowMs)) {
                return true;
            }

            const note = becca.notes[id];
            for (const parent of note?.getParentNotes() ?? []) {
                pending.push(parent.noteId);
            }
            for (const relation of note?.getOwnedRelations() ?? []) {
                if (TEMPLATE_RELATIONS.has(relation.name)) {
                    pending.push(relation.value);
                }
            }
            for (const { labels, shared } of note ? NOTIFY_CALLBACKS : []) {
                if (labels.some((name) => note.hasOwnedLabel(name))) {
                    pending.push(shared.parentNoteId);
                }
            }
        }
        return false;
    }

    /** The earliest end ahead of a hold that counts by its end, or `null`. */
    getNextEndMs(nowMs: number): number | null {
        const ends = this.ends ??= this.collectEnds();
        let low = 0;
        let high = ends.length;
        while (low < high) {
            const middle = (low + high) >> 1;
            if (ends[middle] <= nowMs) {
                low = middle + 1;
            } else {
                high = middle;
            }
        }
        return low < ends.length ? ends[low] : null;
    }

    /**
     * Calls the listener at each change of the wait: inside the transaction for `applied` and
     * `grew`, after the write for `released`.
     *
     * @returns a function that ends the subscription.
     */
    subscribe(listener: (event: SyncWaitEvent) => void): () => void {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    }

    /**
     * Calls the listener with every change (`TouchedChange`) that a pulled or pushed batch
     * applied, both rows of each, inside the transaction of the batch and before the wait picks
     * the changes that count. The holds and `applied` do not depend on it.
     *
     * @returns a function that ends the subscription.
     */
    subscribeRows(listener: (changes: TouchedChange[]) => void): () => void {
        this.rowListeners.add(listener);
        return () => {
            this.rowListeners.delete(listener);
        };
    }

    /**
     * Saves the source notes of a pulled batch in the pull set, in one statement. A database that
     * is not initialized saves none: its first converged sync comes before its reminders.
     */
    takePullBatch(changes: TouchedChange[]) {
        this.emitRows(changes);
        const { counting, noteIds } = getCounting(changes);
        if (counting.length === 0) {
            return;
        }

        const { pull } = this.load();
        if (!pull.isEveryNote && sqlInit.isDbInitialized()) {
            const added = noteIds.filter((noteId) => !pull.noteIds.has(noteId));
            records.appendPullHolds(added);
            for (const noteId of added) {
                pull.noteIds.add(noteId);
            }
        }
        this.emit({ kind: "applied", changes: counting });
    }

    /**
     * Holds the source notes of a pushed batch for an hour, or until the pusher completes its push
     * at or past `position`. Holds whose hour ended are left out of the record then.
     */
    takePushBatch(instanceId: string, position: number, changes: TouchedChange[],
        nowMs = Date.now()) {
        this.emitRows(changes);
        const { counting, noteIds } = getCounting(changes);
        if (counting.length === 0) {
            return;
        }

        const state = this.load();
        const hold: records.PushHold = { instanceId, position, endMs: nowMs + HOUR_MS, noteIds };
        const live = state.pushHolds.filter(({ endMs }) => endMs > nowMs);
        if (live.length < state.pushHolds.length) {
            records.writePushHolds([ ...live, hold ]);
        } else {
            records.appendPushHold(hold);
        }
        this.setPushHolds(state, [ ...live, hold ]);
        this.emit({ kind: "applied", changes: counting });
    }

    /**
     * The held notes for the answer of a pull: the holds of the other instances, each note with
     * the time that its hold has left. The notes are left out for the version that the asker holds.
     */
    getHeldList(askingInstanceId: string | undefined, version: string | undefined,
        nowMs = Date.now()): ReminderHolds {
        const state = this.load();
        const live = state.pushHolds.filter(({ endMs }) => endMs > nowMs);
        if (live.length < state.pushHolds.length) {
            this.setPushHolds(state, live);
        }

        this.listStamp ??= randomString(8);
        const current = `${this.listStamp}.${this.listGeneration}`;
        if (version === current) {
            return { version: current };
        }
        const ends = new Map<string, number>();
        for (const hold of live) {
            if (hold.instanceId !== askingInstanceId) {
                for (const noteId of hold.noteIds) {
                    ends.set(noteId, Math.max(ends.get(noteId) ?? 0, hold.endMs));
                }
            }
        }
        const notes = [ ...ends ].sort(([ a ], [ b ]) => compareText(a, b));
        return {
            version: current,
            notes: notes.map(([ noteId, endMs ]) => [ noteId, endMs - nowMs ])
        };
    }

    /** The version of the list that this client holds from a server, or `null`. */
    getHeldListVersion(serverInstanceId: string): string | null {
        const { serverList } = this.load();
        return serverList?.serverInstanceId === serverInstanceId ? serverList.version : null;
    }

    /**
     * Takes the list of an answer of a pull, before the rows of the answer. A note that the record
     * names and the list leaves out joins the pull set, whatever its end, in one transaction with
     * the record. A list without notes confirms the version that the client holds.
     */
    takeHeldList(serverInstanceId: string, holds: ReminderHolds, nowMs = Date.now()) {
        if (!holds.notes) {
            return;
        }

        const state = this.load();
        const ends = new Map<string, number>();
        for (const [ noteId, leftMs ] of holds.notes) {
            if (typeof noteId === "string" && Number.isFinite(leftMs)) {
                ends.set(noteId, nowMs + Math.min(Math.max(leftMs, 0), HOUR_MS));
            }
        }
        const old = state.serverList;
        const dropped = [ ...old?.ends.keys() ?? [] ].filter((noteId) =>
            !ends.has(noteId) && !state.pull.noteIds.has(noteId));
        const isGrown = dropped.length > 0 || [ ...ends.keys() ].some((noteId) =>
            !((old?.ends.get(noteId) ?? 0) > nowMs));
        const serverList = { serverInstanceId, version: holds.version, ends };

        getSql().transactional(() => {
            records.writeServerHolds(serverList);
            if (!state.pull.isEveryNote) {
                records.appendPullHolds(dropped);
            }
        });
        state.serverList = serverList;
        for (const noteId of state.pull.isEveryNote ? [] : dropped) {
            state.pull.noteIds.add(noteId);
        }
        this.ends = null;
        if (isGrown) {
            this.emit({ kind: "grew" });
        }
    }

    /** Releases the holds of a client's pushed batches at or below its position. */
    releasePush(instanceId: string, lastSyncedPush: number, nowMs = Date.now()) {
        const state = this.load();
        const isReleased = (hold: records.PushHold) =>
            hold.instanceId === instanceId && hold.position <= lastSyncedPush;
        const kept = state.pushHolds.filter((hold) => hold.endMs > nowMs && !isReleased(hold));
        if (kept.length === state.pushHolds.length) {
            return;
        }

        const hasReleased = state.pushHolds.some((hold) =>
            hold.endMs > nowMs && isReleased(hold));
        records.writePushHolds(kept);
        this.setPushHolds(state, kept);
        if (hasReleased) {
            this.emit({ kind: "released" });
        }
    }

    /** Empties the pull set, at the end of a converged run. */
    releasePulls() {
        const { pull } = this.load();
        if (!pull.isEveryNote && pull.noteIds.size === 0) {
            return;
        }

        records.clearPullHolds();
        pull.isEveryNote = false;
        pull.noteIds.clear();
        this.emit({ kind: "released" });
    }

    private load(): WaitState {
        if (!this.state) {
            const pull = records.readPullHolds();
            const pushHolds = records.readPushHolds();
            this.state = {
                pull: { isEveryNote: pull.isEveryNote, noteIds: new Set(pull.noteIds) },
                serverList: records.readServerHolds(),
                pushHolds,
                pushEnds: new Map()
            };
            this.setPushHolds(this.state, pushHolds);
        }
        return this.state;
    }

    private setPushHolds(state: WaitState, pushHolds: records.PushHold[]) {
        state.pushHolds = pushHolds;
        state.pushEnds.clear();
        for (const { noteIds, endMs } of pushHolds) {
            for (const noteId of noteIds) {
                state.pushEnds.set(noteId, Math.max(state.pushEnds.get(noteId) ?? 0, endMs));
            }
        }
        this.listGeneration++;
        this.ends = null;
    }

    private collectEnds() {
        const { serverList, pushEnds } = this.load();
        return [ ...serverList?.ends.values() ?? [], ...pushEnds.values() ].sort((a, b) => a - b);
    }

    private emit(event: SyncWaitEvent) {
        for (const listener of [ ...this.listeners ]) {
            try {
                listener(event);
            } catch {
                getLog().error("A listener of the wait of reminders failed: internal.");
            }
        }
    }

    private emitRows(changes: TouchedChange[]) {
        if (changes.length === 0) {
            return;
        }
        for (const listener of [ ...this.rowListeners ]) {
            try {
                listener(changes);
            } catch {
                getLog().error("A listener of the synced rows of reminders failed: internal.");
            }
        }
    }

}

let current = new SyncWait();

/** The wait of this process. */
export function getSyncWait() {
    return current;
}

/** Puts another wait in place, as a spec does for each instance that it runs in one process. */
export function setSyncWait(wait: SyncWait) {
    current = wait;
}

/** The rules of the wait that sync calls through `hooks.ts`. */
export const SYNC_WAIT_RULES: Pick<ReminderHooks, "takePullBatch" | "takePushBatch"
    | "getHeldList" | "getHeldListVersion" | "takeHeldList" | "releasePush"> = {
    takePullBatch: (changes) => getSyncWait().takePullBatch(changes),
    takePushBatch: (instanceId, position, changes) =>
        getSyncWait().takePushBatch(instanceId, position, changes),
    getHeldList: (askingInstanceId, version) =>
        getSyncWait().getHeldList(askingInstanceId, version),
    getHeldListVersion: (serverInstanceId) => getSyncWait().getHeldListVersion(serverInstanceId),
    takeHeldList: (serverInstanceId, holds) => getSyncWait().takeHeldList(serverInstanceId, holds),
    releasePush: (instanceId, lastSyncedPush) =>
        getSyncWait().releasePush(instanceId, lastSyncedPush)
};

let isSubscribed = false;

/** Makes a converged run empty the pull set of the wait of this process. Subscribes once. */
export function subscribeSyncWait() {
    if (!isSubscribed) {
        isSubscribed = true;
        events.subscribe(events.SYNC_CONVERGED, () => getSyncWait().releasePulls());
    }
}

function isSourceWaiting(state: WaitState, noteId: string, nowMs: number) {
    return state.pull.noteIds.has(noteId)
        || (state.serverList?.ends.get(noteId) ?? 0) > nowMs
        || (state.pushEnds.get(noteId) ?? 0) > nowMs;
}

/** The changes that make notes wait, with their source notes. */
function getCounting(changes: TouchedChange[]) {
    const counting: TouchedChange[] = [];
    const noteIds = new Set<string>();
    const getSharedSource = createSharedRowTest();
    for (const change of changes) {
        const touched = getTouchedNotes(change.entityName, change.before, change.after,
            getSharedSource);
        if (touched.length > 0) {
            counting.push(change);
            for (const noteId of touched) {
                noteIds.add(noteId);
            }
        }
    }
    return { counting, noteIds: [ ...noteIds ] };
}

/** Whether a `calendar:` label names the label as a date of an event. */
function isRenamedEventLabel(name: string) {
    return RENAME_LABELS.some((label) => becca.findAttributes("label", label)
        .some((attribute) => attribute.value === name));
}
