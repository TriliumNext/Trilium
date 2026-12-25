/**
 * @module
 *
 * The reminder service (design 7). It keeps candidates by entity events, the cards of the
 * producer and the cards that it vouches for, and runs the commit of each reminder of a note that
 * an event marked, whose time came, or that waited for capacity or for a sync. Listeners only
 * mark: the reading happens from the one timer, a second after the last mark, in slices.
 */

import {
    NOTIFICATION_LIVE_LIMIT,
    NOTIFICATION_NOTICE_ROWS,
    type WebSocketMessage
} from "@triliumnext/commons";
import { parseReminderTag } from "@triliumnext/commons/src/lib/reminders/tags.js";
import { getReminderZone } from "@triliumnext/commons/src/lib/reminders/zone.js";

import becca from "../../becca/becca.js";
import type BNotification from "../../becca/entities/bnotification.js";
import * as cls from "../context.js";
import { getLog } from "../log.js";
import type NotificationService from "../notifications/service.js";
import type { ProducerGate } from "../notifications/service.js";
import * as store from "../notifications/store.js";
import {
    CandidateQueue,
    type CardEntry,
    collectMarkedNotes,
    collectPausableNotes,
    collectReminderNotes,
    createSharedRowTest,
    LabelReach,
    type MarkedRow,
    readCardEntry,
    WakeQueue
} from "./candidates.js";
import { commitReminder, type CommitSettings, type CommitTarget } from "./commit.js";
import { UNRESOLVED_HOLD_MS } from "./decide.js";
import {
    type DefinitionFault,
    readAllDayTime,
    readDefinitionSettings,
    readNoteReminders,
    readStoredOption,
    type ReminderDefinition
} from "./definitions.js";
import type { StoredAttributeRow } from "./hooks.js";
import { createLabelWalkPass, type LabelWalkPass } from "./label_walk.js";
import { ReminderLimits } from "./limits.js";
import {
    buildCapNotice,
    buildFaultNotice,
    CAP_NOTICE_ID,
    FAULT_NOTICE_PREFIX,
    getFaultNoticeId,
    REMINDER_PRODUCER
} from "./payload.js";
import { readSnoozedReminders } from "./status.js";
import ReminderAnnouncements from "./summary.js";
import { isReminderReadRow, type SyncWait, type SyncWaitEvent } from "./sync_wait.js";

/** Marked notes are read after this long without another mark. */
export const MARK_QUIET_MS = 1000;
/** The longest wait of the timer: it reads the wall clock at every tick (design 7.3). */
export const TICK_MAX_MS = 30_000;
/** The longest slice of work before the service yields to the event loop (design 7.7). */
export const SLICE_MS = 15;
/** How long overdue reminders wait for the first sync after a start (design 7.5). */
export const FIRST_SYNC_WAIT_MS = 60_000;
/** The full check of the candidates and the cards (design 7.2). */
export const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
/** A tick that finds the clock moved further than this counts as a wake (design 7.3). */
export const CLOCK_JUMP_MS = 2 * 60 * 1000;
/** The most candidates kept, those that wake first (design 7.2). */
export const CANDIDATE_LIMIT = 500;
/** A read of every note refills the candidates this long before their horizon (design 7.2). */
export const REFILL_LEAD_MS = 10 * 60 * 1000;
/** A commit makes two raises at most: the demotion of a card and the next occurrence. */
const RAISES_PER_COMMIT = 2;
/** A commit that failed is tried again after this long (design 7.8). */
const RETRY_MS = 60_000;
/** The notice of a label that defines no reminder is raised for a label this recent (5.4). */
const FAULT_NOTICE_WINDOW_MS = 10 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

/** What took a reminder away: a change made here, a change of an option, a sync. */
type MarkKind = "local" | "option" | "sync";
/** Why a note is read again: a kind of change, or a change of its cards, which defines nothing. */
type MarkReason = MarkKind | "cards";
/** Of the reasons that mark a note before it is read, the highest counts. */
const MARK_RANK: Record<MarkReason, number> = { cards: 0, local: 1, option: 2, sync: 3 };
/** What a reminder waits for before it is raised, apart from the pace and the parked capacities. */
type Deferral = "sync" | "first-sync" | "category" | "retry";

export interface ReminderServiceDependencies {
    notifications: NotificationService;
    getSyncWait(): SyncWait;
    hasSyncServer(): boolean;
    isCategoryOff(): boolean;
    readHeldSince(): Map<string, number>;
    writeHeldSince(entries: Map<string, number>): void;
    readAnnounced(): Set<string>;
    writeAnnounced(notificationIds: Iterable<string>): void;
    /** Sends a message to every client of this backend. */
    sendToClients(message: WebSocketMessage): void;
    /** The clients connected to this backend. */
    getClientCount(): number;
}

/**
 * Whether the clock is past the time that a timer was armed for, or before the time at which it
 * was armed, by more than two minutes: the computer slept, or the clock was set.
 */
export function isClockJump(nowMs: number, armedAtMs: number, armedForMs: number) {
    return nowMs > armedForMs + CLOCK_JUMP_MS || nowMs < armedAtMs - CLOCK_JUMP_MS;
}

/** A read of every note: the horizon when it began, and its cost, which the log gives. */
interface BuildStats {
    reason: string;
    /** A reminder that came due at or after it was no candidate, so `takeDue()` did not send it. */
    horizonMs: number;
    totalMs: number;
    slices: number;
    longestMs: number;
    notes: number;
    differences: number;
}

/** The settings that one slice reads once. */
interface SliceSettings {
    definitions: { zone: string; allDayTime: string };
    commit: CommitSettings;
    isCategoryOff: boolean;
}

export default class ReminderService {

    private readonly deps: ReminderServiceDependencies;
    private readonly queue: CandidateQueue;
    private readonly limits = new ReminderLimits();
    private readonly vouched = new Set<string>();
    private readonly cards = new Map<string, CardEntry>();
    private readonly cardsByNote = new Map<string, Map<string, CardEntry>>();
    /** Of each note, the IDs that the last read found with their keys, for cards and states. */
    private readonly found = new Map<string, Map<string, string>>();
    private readonly marked = new Map<string, MarkReason>();
    /** The notes that `markPausableNotes()` marked, whose status the clients read again. */
    private readonly pausableMarks = new Set<string>();
    /** What marked them since the last slice, `null` for nothing. */
    private pausableMarkedBy: MarkKind | null = null;
    private lastMarkMs = -Infinity;
    /** Notes to read at the next slice. */
    private readonly pending = new Set<string>();
    /** Notes whose reminder status the slice can have changed, which `finishSlice()` sends. */
    private readonly changedNotes = new Set<string>();
    /** Notes whose hold without a reminder can end at their read: a sync converged. */
    private readonly converged = new Set<string>();
    private readonly deferred: Record<Deferral, Set<string>> = {
        sync: new Set(), "first-sync": new Set(), category: new Set(), retry: new Set()
    };
    /** The notes whose writes wait for the pace and need no slot, by the earliest due time. */
    private readonly paced = new WakeQueue();
    /** What took away the reminder of each card whose withdrawal waits for the pace or a retry. */
    private readonly takenAwayBy = new Map<string, MarkKind>();
    /** The notes that hold the notice of a label that defines no reminder. */
    private readonly faultNotices = new Set<string>();
    private retryAtMs = 0;
    /** The ID whose commit runs, during which the listeners hear of its writes. */
    private committingId: string | null = null;
    private readonly erasedUpTo = new Map<string, number>();
    private heldSince = new Map<string, number>();
    private isHeldSinceChanged = false;
    private storedCount = 0;
    /** The end of a hold that the timer was armed for, while reminders wait for a sync. */
    private waitEndMs: number | null = null;
    private isStarted = false;
    private startedAtMs = 0;
    private isFirstSyncPending = false;
    /** Whether the read after a start or a wake sends the summary once it ends (design 7.5). */
    private isSummaryOwed = false;
    private nextCheckMs = 0;
    private build: BuildStats | null = null;
    /** When the last read of every note ended. */
    private lastBuildEndMs = -Infinity;
    private timer: ReturnType<typeof setTimeout> | null = null;
    /** When the timer was armed, and the time that it was armed for. */
    private timerArmedMs = 0;
    private timerAtMs = 0;
    private unsubscribers: (() => void)[] = [];
    private readonly announcements: ReminderAnnouncements;

    /** `candidateLimit` is the most candidates kept, which specs set lower. */
    constructor(dependencies: ReminderServiceDependencies, candidateLimit = CANDIDATE_LIMIT) {
        this.deps = dependencies;
        this.queue = new CandidateQueue(candidateLimit);
        this.announcements = new ReminderAnnouncements(dependencies);
    }

    /** The check that the notification service asks before an alert and a channel send. */
    getGate(): ProducerGate {
        return {
            isHeld: (notification) => this.isHeld(notification),
            isAnnounced: (notification) => this.isAnnounced(notification),
            onAlerted: (notification) => this.onAlerted(notification),
            onAlertPending: (notification) => this.onAlertPending(notification),
            onAlertDropped: (notification) => this.onAlertDropped(notification)
        };
    }

    /** Whether a generation is a card that the service does not vouch for. */
    isHeld(notification: Pick<BNotification, "notificationId" | "tag">) {
        return !!parseReminderTag(notification.tag ?? "")
            && !this.vouched.has(notification.notificationId);
    }

    /**
     * Whether this instance announced a generation, by its alert or by a summary, or a core
     * channel of the backend shows it now.
     */
    isAnnounced(notification: Pick<BNotification, "notificationId">) {
        return this.announcements.has(notification.notificationId);
    }

    /** Records the alert of a generation, so that no summary announces it again. */
    onAlerted(notification: Pick<BNotification, "notificationId">) {
        this.announcements.commit([ notification.notificationId ]);
    }

    /** Reserves a generation while a core channel of the backend shows its alert. */
    onAlertPending(notification: Pick<BNotification, "notificationId">) {
        this.announcements.reserve([ notification.notificationId ]);
    }

    /** Frees a generation whose alert a core channel of the backend did not show. */
    onAlertDropped(notification: Pick<BNotification, "notificationId">) {
        this.announcements.free([ notification.notificationId ]);
    }

    /**
     * Sends the summary of the reminders that wait unannounced to every client, as a client asks
     * once its list has loaded and after a reconnect. While the read after a start or a wake runs,
     * the end of that read sends it instead.
     */
    requestSummary(nowMs = Date.now()) {
        if (this.isStarted && !this.isSummaryOwed) {
            this.announceSummary(nowMs);
        }
    }

    getCandidateCount() {
        return this.queue.size;
    }

    getSlotCount() {
        return this.limits.getSlotCount();
    }

    /** Reads the cards and every note with reminders, in slices, and arms the timer. */
    start(nowMs = Date.now()) {
        if (this.isStarted) {
            return;
        }
        this.isStarted = true;
        this.heldSince = this.deps.readHeldSince();
        this.announcements.load();
        this.unsubscribers.push(
            this.deps.getSyncWait().subscribe((event) => this.onSyncWait(event)),
            this.deps.notifications.subscribeToChanges(() => this.onNotificationsChanged()));
        this.indexCards();
        this.countSlots(nowMs);
        // A card erased while the service was stopped holds nothing any more.
        for (const id of [ ...this.heldSince.keys() ]) {
            if (!this.cards.has(id)) {
                this.setHeldSince(id, null);
            }
        }
        this.readAfterStart(nowMs, "start");
    }

    /** Reads every note with reminders again, overdue ones after the first sync (design 7.5). */
    wake(nowMs = Date.now()) {
        this.readAfterStart(nowMs, "wake");
    }

    /** Stops the timer and the listeners, and forgets what the service kept in memory. */
    stop() {
        this.isStarted = false;
        this.isSummaryOwed = false;
        if (this.timer !== null) {
            clearTimeout(this.timer);
            this.timer = null;
        }
        for (const unsubscribe of this.unsubscribers) {
            unsubscribe();
        }
        this.unsubscribers = [];
        this.queue.clear();
        this.limits.clear();
        this.vouched.clear();
        this.cards.clear();
        this.cardsByNote.clear();
        this.found.clear();
        this.marked.clear();
        this.pausableMarks.clear();
        this.pausableMarkedBy = null;
        this.pending.clear();
        this.converged.clear();
        for (const notes of Object.values(this.deferred)) {
            notes.clear();
        }
        this.paced.clear();
        this.takenAwayBy.clear();
        this.faultNotices.clear();
        this.erasedUpTo.clear();
        this.build = null;
        this.lastBuildEndMs = -Infinity;
    }

    /** A local write of an attribute, with the row before it and the row after it. */
    onLocalAttributeWrite(before: StoredAttributeRow | null, after: StoredAttributeRow | null) {
        this.markRows("attributes", [ before, after ], "local");
    }

    /** A local change of a branch, of an order, of a note or of an option, from its event. */
    onLocalEntityChange(entityName: string, entity: MarkedRow) {
        if (entityName === "branches" || entityName === "note_reordering") {
            this.markRows(entityName, [ entity ], "local");
        } else if (entityName === "notes" && entity.noteId) {
            this.markNotes([ entity.noteId ], "local");
        } else if (entityName === "options") {
            this.onOptionChange(entity.name);
        }
    }

    /** A note that sync deleted, or an option that sync changed. */
    onSyncedEntityChange(entityName: string, entity: { noteId?: string; name?: string }) {
        if (entityName === "notes" && entity.noteId) {
            this.markNotes([ entity.noteId ], "sync");
        } else if (entityName === "options") {
            this.onOptionChange(entity.name);
        }
    }

    /** A sync run converged: overdue reminders and holds without their reminder can end. */
    onSyncConverged() {
        if (!this.isStarted) {
            return;
        }
        this.endFirstSyncWait();
        for (const card of this.cards.values()) {
            if (this.heldSince.has(card.id)) {
                this.converged.add(card.noteId);
                this.pending.add(card.noteId);
            }
        }
        this.arm(0);
    }

    /** A protected session opened: the cards of protected notes can get their private text. */
    onProtectedSessionOpened() {
        if (!this.isStarted) {
            return;
        }
        for (const card of this.cards.values()) {
            if (becca.getNote(card.noteId)?.isProtected) {
                this.pending.add(card.noteId);
            }
        }
        this.arm(0);
    }

    /** Runs everything that is due now without the timer, as specs and the harness do. */
    runDue(nowMs = Date.now()) {
        while (this.runSlice(nowMs, Infinity)) {
            // A slice ends with pending notes only when a capacity woke more of them.
        }
        this.arm();
    }

    private onSyncWait(event: SyncWaitEvent) {
        if (event.kind === "applied") {
            const getSharedSource = createSharedRowTest();
            for (const { entityName, before, after } of event.changes) {
                this.markRows(entityName, [ before, after ], "sync", getSharedSource);
            }
        } else if (event.kind === "grew") {
            const nowMs = Date.now();
            for (const card of this.cards.values()) {
                if (this.deps.getSyncWait().isNoteWaiting(card.noteId, nowMs)) {
                    this.vouched.delete(card.notificationId);
                    this.deferred.sync.add(card.noteId);
                }
            }
            this.arm();
        } else {
            this.moveDeferred("sync");
            this.arm(0);
        }
    }

    private onOptionChange(name: string | undefined) {
        if (name === "reminderTimeZone" || name === "reminderAllDayTime") {
            this.markNotes(this.getAllNotes(), "option");
        } else if (name === "notificationDisabledCategories") {
            this.moveDeferred("category");
            this.arm(0);
        }
    }

    /**
     * After a committed change of notifications: the cards that others wrote are read again. The
     * card of the running commit is not, as `commit()` takes it into the index itself.
     */
    private onNotificationsChanged() {
        const before = new Map(this.cards);
        const storedBefore = this.storedCount;
        this.indexCards();

        const changed = new Set<string>();
        for (const [ id, card ] of [ ...before, ...this.cards ]) {
            const isChanged = before.get(id)?.notificationId !== this.cards.get(id)?.notificationId;
            if (isChanged && id !== this.committingId) {
                changed.add(card.noteId);
            }
            if (!this.cards.has(id)) {
                this.setHeldSince(id, null);
            }
        }
        if (this.storedCount < storedBefore) {
            this.wakeParkedAtStore();
            this.arm(0);
        }
        this.markNotes([ ...changed ], "cards");
    }

    private markRows(
        entityName: string, rows: (MarkedRow | null)[], kind: MarkKind,
        getSharedSource = createSharedRowTest()
    ) {
        const reach = new LabelReach();
        for (const row of rows) {
            collectMarkedNotes(entityName, row, isReminderReadRow, reach);
        }
        this.markNotes([ ...reach.noteIds ], kind);
        if (rows.some((row) => getSharedSource(entityName, row) !== null)) {
            this.markPausableNotes(kind);
        }
    }

    /**
     * Marks every note whose reminders a changed definition of a task state can hold back or let
     * go, once between two slices: a definition is written row by row. A synced row marks them
     * again after a local one, since it turns an erasure into a hold.
     */
    private markPausableNotes(kind: MarkKind) {
        const known = this.pausableMarkedBy;
        if (!this.isStarted || (known !== null && MARK_RANK[known] >= MARK_RANK[kind])) {
            return;
        }
        this.pausableMarkedBy = kind;
        const noteIds = collectPausableNotes();
        for (const noteId of noteIds) {
            this.pausableMarks.add(noteId);
        }
        this.markNotes(noteIds, kind);
    }

    /** Marks notes for reading, and takes the vouching from their cards at once (design 6.6). */
    private markNotes(noteIds: string[], reason: MarkReason) {
        if (!this.isStarted || noteIds.length === 0) {
            return;
        }
        for (const noteId of noteIds) {
            const known = this.marked.get(noteId);
            this.marked.set(noteId,
                known !== undefined && MARK_RANK[known] > MARK_RANK[reason] ? known : reason);
            for (const card of this.cardsByNote.get(noteId)?.values() ?? []) {
                this.vouched.delete(card.notificationId);
            }
        }
        this.lastMarkMs = Date.now();
        this.arm();
    }

    /** A read of every note, which also stands for the full check of six hours. */
    private readAfterStart(nowMs: number, reason: string) {
        this.isFirstSyncPending = this.deps.hasSyncServer();
        this.isSummaryOwed = true;
        this.startedAtMs = nowMs;
        this.nextCheckMs = nowMs + CHECK_INTERVAL_MS;
        this.readAll(reason);
    }

    private readAll(reason: string) {
        this.build = {
            reason, horizonMs: this.queue.getHorizonMs(),
            totalMs: 0, slices: 0, longestMs: 0, notes: 0, differences: 0
        };
        this.queue.beginRead();
        for (const noteId of this.getAllNotes()) {
            this.pending.add(noteId);
        }
        this.arm(0);
    }

    /** Every note that can have reminders, a card, a candidate or a found reminder. */
    private getAllNotes() {
        const noteIds = collectReminderNotes();
        for (const noteId of [ ...this.cardsByNote.keys(), ...this.found.keys() ]) {
            noteIds.add(noteId);
        }
        for (const candidate of this.queue.getAll()) {
            noteIds.add(candidate.noteId);
        }
        return [ ...noteIds ];
    }

    /** Arms the one timer for the earliest work, 30 seconds at the latest (design 7.3). */
    private arm(delayMs?: number) {
        if (!this.isStarted) {
            return;
        }
        const nowMs = Date.now();
        const atMs = delayMs === undefined ? this.getNextWorkMs(nowMs) : nowMs + delayMs;
        if (this.timer !== null) {
            clearTimeout(this.timer);
        }
        const timerDelayMs = Math.max(0, Math.min(atMs, nowMs + TICK_MAX_MS) - nowMs);
        this.timerArmedMs = nowMs;
        this.timerAtMs = nowMs + timerDelayMs;
        this.timer = setTimeout(() => this.onTimer(), timerDelayMs);
    }

    private getNextWorkMs(nowMs: number) {
        const times = [ this.nextCheckMs, this.getRefillMs() ];
        const head = this.queue.peek();
        if (head) {
            times.push(head.nextWakeMs);
        }
        if (this.marked.size > 0) {
            times.push(this.lastMarkMs + MARK_QUIET_MS);
        }
        if (this.pending.size > 0) {
            times.push(nowMs);
        }
        if (this.isFirstSyncPending) {
            times.push(this.startedAtMs + FIRST_SYNC_WAIT_MS);
        }
        this.waitEndMs = this.deferred.sync.size > 0
            ? this.deps.getSyncWait().getNextEndMs(nowMs)
            : null;
        if (this.waitEndMs !== null) {
            times.push(this.waitEndMs);
        }
        // A raise parked at the cap is woken only while a slot is free.
        if (this.paced.size > 0 || (this.limits.hasParked("cap") && this.limits.hasFreeSlot())) {
            times.push(this.getNextRaiseMs(nowMs));
        }
        if (this.deferred.retry.size > 0) {
            times.push(this.retryAtMs);
        }
        for (const { endMs } of this.getHoldEnds()) {
            times.push(endMs);
        }
        return Math.min(...times);
    }

    /**
     * When a read of every note refills the candidates: ten minutes before their horizon, ten
     * minutes after the last such read at the earliest, and at the horizon at the latest.
     */
    private getRefillMs() {
        if (this.build) {
            return Infinity;
        }
        const horizonMs = this.queue.getHorizonMs();
        return Math.min(horizonMs,
            Math.max(horizonMs - REFILL_LEAD_MS, this.lastBuildEndMs + REFILL_LEAD_MS));
    }

    private onTimer() {
        this.timer = null;
        cls.init(() => {
            const nowMs = Date.now();
            if (isClockJump(nowMs, this.timerArmedMs, this.timerAtMs)) {
                getLog().info("Reminders: a tick found the clock moved by more than two minutes: "
                    + "wake.");
                this.wake(nowMs);
            }
            const hasMore = this.runSlice(nowMs, SLICE_MS);
            this.arm(hasMore ? 0 : undefined);
        });
    }

    /**
     * Gathers what is due, and reads pending notes until the slice is used up.
     *
     * @returns whether notes are left for another slice.
     */
    private runSlice(nowMs: number, sliceMs: number) {
        if (!this.isStarted) {
            return false;
        }
        this.gatherDue(nowMs);

        const startedMs = performance.now();
        let elapsedMs = 0;
        const settings = this.readSettings();
        const pass = createLabelWalkPass();
        for (const noteId of this.pending) {
            this.pending.delete(noteId);
            this.readNote(noteId, nowMs, settings, pass);
            elapsedMs = performance.now() - startedMs;
            if (elapsedMs >= sliceMs) {
                break;
            }
        }
        this.finishSlice(nowMs, elapsedMs);
        this.updateCapNotice(nowMs);
        this.payOwedSummary(nowMs);
        return this.pending.size > 0;
    }

    /**
     * Sends the summary that a start or a wake owes once overdue reminders no longer wait for the
     * first sync and no note waits to be read.
     */
    private payOwedSummary(nowMs: number) {
        if (!this.isSummaryOwed || this.isFirstSyncPending || this.pending.size > 0
            || this.marked.size > 0) {
            return;
        }
        this.isSummaryOwed = false;
        this.announceSummary(nowMs);
    }

    /**
     * Sends the summary if a client is connected or a core channel of the backend presents alerts.
     * Without either, the first client requests it.
     */
    private announceSummary(nowMs: number) {
        if (this.deps.getClientCount() === 0 && !this.deps.notifications.hasAlertPresenter()) {
            return;
        }
        try {
            this.announcements.announce(nowMs);
        } catch {
            getLog().error("Reminders: the summary could not be sent: internal.");
        }
    }

    private gatherDue(nowMs: number) {
        if (this.isFirstSyncPending && nowMs >= this.startedAtMs + FIRST_SYNC_WAIT_MS) {
            this.endFirstSyncWait();
        }
        if (nowMs >= this.nextCheckMs) {
            this.nextCheckMs = nowMs + CHECK_INTERVAL_MS;
            this.readAll("check");
        } else if (nowMs >= this.getRefillMs()) {
            // A refill reads every note, so it counts as the check of six hours.
            this.nextCheckMs = nowMs + CHECK_INTERVAL_MS;
            this.readAll("refill");
        }
        // What waited is read before what comes due now, so the pace goes to it first.
        this.wakePaced(nowMs);
        // A due time or the end of a snooze changes the status, also when no card can be raised.
        for (const candidate of this.queue.takeDue(nowMs)) {
            this.pending.add(candidate.noteId);
            this.changedNotes.add(candidate.noteId);
        }
        if (this.marked.size > 0 && nowMs >= this.lastMarkMs + MARK_QUIET_MS) {
            for (const noteId of this.marked.keys()) {
                this.pending.add(noteId);
            }
            this.pausableMarkedBy = null;
        }
        if (nowMs >= this.retryAtMs) {
            this.moveDeferred("retry");
        }
        if (this.waitEndMs !== null && nowMs >= this.waitEndMs) {
            this.moveDeferred("sync");
        }
        for (const { noteId, endMs } of this.getHoldEnds()) {
            if (nowMs >= endMs) {
                this.pending.add(noteId);
            }
        }
    }

    /** Reads a note, and runs the commit for each of its notification IDs. */
    private readNote(noteId: string, nowMs: number, settings: SliceSettings, pass: LabelWalkPass) {
        const reason = this.marked.get(noteId) ?? null;
        this.marked.delete(noteId);
        const canEndUnresolved = !this.deps.hasSyncServer() || this.converged.has(noteId);
        for (const notes of Object.values(this.deferred)) {
            notes.delete(noteId);
        }
        this.paced.delete(noteId);

        const isNoteWaiting = this.deps.getSyncWait().isNoteWaiting(noteId, nowMs);
        if (isNoteWaiting) {
            // Its cards stay held until the wait ends, and then it is read again.
            this.deferred.sync.add(noteId);
        }
        const read = readNoteReminders(noteId, settings.definitions, pass);
        if (read.skipped === "unread") {
            getLog().info(`Reminders: note ${noteId} is in a group of templates past its `
                + "limits: groupTooLarge.");
        }
        const targets = this.getTargets(noteId, read.reminders, reason);
        const candidatesBefore = this.queue.getOfNote(noteId);
        for (const { notificationId } of candidatesBefore) {
            this.queue.delete(notificationId);
        }

        const found = new Map<string, string>();
        let isChanged = false;
        let isDueUnsent = false;
        for (const target of targets) {
            const { isWritten, hasState, isOver, currentDueMs } = this.commit(target, nowMs,
                settings, { canEndUnresolved, isNoteWaiting });
            isChanged = isWritten || isChanged;
            isDueUnsent ||= currentDueMs !== null
                && currentDueMs >= (this.build?.horizonMs ?? Infinity);
            // A reminder that is over is kept only for its card: its state decides no raise.
            if (target.definition && (this.cards.has(target.id) || (hasState && !isOver))) {
                found.set(target.id, target.key);
            }
        }
        if (found.size > 0) {
            this.found.set(noteId, found);
        } else {
            this.found.delete(noteId);
        }
        // A changed definition writes nothing to a note without a card, so no write tells of it.
        const isPausable = this.pausableMarks.delete(noteId);
        if (isChanged || isDueUnsent || isPausable) {
            this.changedNotes.add(noteId);
        }
        // A withdrawal that waits for the pace or a retry keeps the converged sync that allowed it.
        if (!this.isWriteWaiting(noteId)) {
            this.converged.delete(noteId);
        }
        this.updateFaultNotice(noteId, read.faults, nowMs);

        if (this.build) {
            this.build.notes++;
            // Only candidates before the horizon were kept, so a later one is no difference.
            const horizonMs = this.queue.getHorizonMs();
            const keptAfter = this.queue.getOfNote(noteId)
                .filter(({ nextWakeMs }) => nextWakeMs < horizonMs);
            const isDifferent = isChanged || keptAfter.length !== candidatesBefore.length;
            this.build.differences += Number(isDifferent);
        }
    }

    /** The IDs of a note: what it gives now, what the last read found, and its cards. */
    private getTargets(
        noteId: string, reminders: ReminderDefinition[], reason: MarkReason | null
    ): CommitTarget[] {
        const found = this.found.get(noteId) ?? new Map<string, string>();
        const targets = new Map<string, CommitTarget>();
        // Cards alone show no change of a definition, so the read holds what it finds missing.
        const removedBy = reason === "cards" ? "sync" : reason;
        const add = (id: string, key: string, definition: ReminderDefinition | null) => {
            if (!targets.has(id)) {
                // A sync that changed the note since then outranks the change made here.
                const takenAwayBy = reason === "sync" ? undefined : this.takenAwayBy.get(id);
                targets.set(id, {
                    noteId, id, key, definition, wasFound: found.has(id) || !!takenAwayBy,
                    removedBy: takenAwayBy ?? removedBy
                });
            }
        };
        for (const definition of reminders) {
            add(definition.notificationId, definition.key, definition);
        }
        for (const [ id, key ] of found) {
            add(id, key, null);
        }
        for (const card of this.cardsByNote.get(noteId)?.values() ?? []) {
            add(card.id, card.key, null);
        }
        return [ ...targets.values() ];
    }

    /** Runs the commit of one ID and keeps what it leaves in memory. Returns whether it wrote. */
    private commit(
        target: CommitTarget,
        nowMs: number,
        settings: SliceSettings,
        { canEndUnresolved, isNoteWaiting }: { canEndUnresolved: boolean; isNoteWaiting: boolean }
    ) {
        const { id, noteId } = target;
        this.committingId = id;
        const result = commitReminder(target, {
            nowMs,
            notifications: this.deps.notifications,
            settings: settings.commit,
            capacity: {
                isCategoryOff: settings.isCategoryOff,
                hasFreeSlot: this.limits.hasFreeSlot(),
                isStoreFull: this.storedCount >= NOTIFICATION_LIVE_LIMIT,
                isParkedAtStore: this.limits.hasParked("store"),
                paceLeft: this.getRaisesLeft(nowMs)
            },
            holdsSlot: this.limits.hasSlot(id),
            isNoteWaiting,
            isFirstSyncPending: this.isFirstSyncPending,
            heldSinceMs: this.heldSince.get(id) ?? null,
            canEndUnresolved,
            erasedUpToMs: this.erasedUpTo.get(id) ?? null
        });
        this.committingId = null;
        const { decision, refusal } = result;
        const isWritten = decision.writes.length > 0 && !refusal;
        this.limits.drawPace(nowMs, result.raises);
        if (result.erasedUpToMs !== null) {
            this.erasedUpTo.set(id, result.erasedUpToMs);
        }
        if (result.nextWakeMs !== null) {
            this.queue.set({ notificationId: id, noteId, nextWakeMs: result.nextWakeMs });
        }

        this.vouch(result.live);
        this.setHeldSince(id, refusal ? this.heldSince.get(id) ?? null : decision.heldSinceMs);
        if (isWritten) {
            const storedBefore = this.storedCount;
            this.refreshCard(id);
            if (this.storedCount < storedBefore) {
                this.wakeParkedAtStore();
            }
        }
        this.limits.setSlot(id, result.holdsSlot);

        this.limits.unpark(id);
        const block = refusal === "full" ? "store"
            : refusal === "categoryOff" ? "category"
                : refusal ? "retry" : decision.blocked;
        if (block === "cap" || block === "store") {
            this.limits.park(block, { notificationId: id, noteId, dueMs: result.dueMs });
        } else if (block === "pace" && decision.needsSlot) {
            // A raise that needs a slot waits at the cap, for a slot and the pace together.
            this.limits.park("cap", { notificationId: id, noteId, dueMs: result.dueMs });
        } else if (block === "pace") {
            const dueMs = Math.min(result.dueMs, this.paced.get(noteId)?.nextWakeMs ?? Infinity);
            this.paced.set({ notificationId: noteId, noteId, nextWakeMs: dueMs });
        } else if (block) {
            this.deferred[block].add(noteId);
            this.retryAtMs = block === "retry" ? nowMs + RETRY_MS : this.retryAtMs;
        }
        if (target.wasFound && target.removedBy && (block === "pace" || block === "retry")) {
            this.takenAwayBy.set(id, target.removedBy);
        } else {
            this.takenAwayBy.delete(id);
        }
        return {
            isWritten, hasState: result.hasState, isOver: result.isOver,
            currentDueMs: result.currentDueMs
        };
    }

    /**
     * Keeps the vouching of the card that stays. A card that the service starts to vouch for is
     * released to the alert and the channels (design 6.6): a stored card that was held, and a card
     * that the commit raised, which the forwarder found held while the commit wrote it.
     */
    private vouch(live: { notificationId: string; isVouched: boolean } | null) {
        if (!live) {
            return;
        }
        const wasVouched = this.vouched.has(live.notificationId);
        if (!live.isVouched) {
            this.vouched.delete(live.notificationId);
            return;
        }
        this.vouched.add(live.notificationId);
        if (!wasVouched) {
            this.deps.notifications.releaseHeld([ live.notificationId ]);
        }
    }

    private setHeldSince(id: string, heldSinceMs: number | null) {
        if ((this.heldSince.get(id) ?? null) === heldSinceMs) {
            return;
        }
        if (heldSinceMs === null) {
            this.heldSince.delete(id);
        } else {
            this.heldSince.set(id, heldSinceMs);
        }
        this.isHeldSinceChanged = true;
    }

    /**
     * The end of each hold, where no sync server is set. Leaves out a note whose write waits for
     * the pace or a retry, since it is read again at the time of the pace or the retry.
     */
    private getHoldEnds() {
        const ends: { noteId: string; endMs: number }[] = [];
        if (this.deps.hasSyncServer()) {
            return ends;
        }
        for (const [ id, sinceMs ] of this.heldSince) {
            const card = this.cards.get(id);
            if (card && !this.isWriteWaiting(card.noteId)) {
                ends.push({ noteId: card.noteId, endMs: sinceMs + UNRESOLVED_HOLD_MS });
            }
        }
        return ends;
    }

    /** Whether a write of the note waits for the pace or a retry. */
    private isWriteWaiting(noteId: string) {
        return this.paced.get(noteId) !== null || this.deferred.retry.has(noteId);
    }

    /**
     * Raises the notice of a label that defines no reminder, at the date of a label written in
     * the last ten minutes, and erases it once the note has no such label (design 5.4).
     */
    private updateFaultNotice(noteId: string, faults: DefinitionFault[], nowMs: number) {
        if (faults.length === 0) {
            if (this.faultNotices.delete(noteId)) {
                this.deps.notifications.dismissById(getFaultNoticeId(noteId));
            }
            return;
        }

        let newest: { code: DefinitionFault["code"]; writtenAtMs: number } | null = null;
        for (const { code, writtenAtMs } of faults) {
            const isRecent = writtenAtMs !== null && writtenAtMs > nowMs - FAULT_NOTICE_WINDOW_MS
                && writtenAtMs < nowMs + HOUR_MS;
            if (isRecent && writtenAtMs > (newest?.writtenAtMs ?? -Infinity)) {
                newest = { code, writtenAtMs };
            }
        }
        if (newest) {
            this.raiseNotice(buildFaultNotice(noteId, newest.code, newest.writtenAtMs), nowMs);
            this.faultNotices.add(noteId);
            getLog().info(
                `Reminders: a reminder of note ${noteId} cannot be read: ${newest.code}.`);
        }
    }

    private raiseNotice(input: ReturnType<typeof buildCapNotice>, nowMs: number) {
        // The store refuses it then, and tells every window of each refusal.
        if (this.storedCount >= NOTIFICATION_LIVE_LIMIT + NOTIFICATION_NOTICE_ROWS) {
            return;
        }
        try {
            const { outcome } = this.deps.notifications.create(input, REMINDER_PRODUCER,
                { whenOverBudget: "refuse", whenStored: "return", nowMs });
            this.limits.drawPace(nowMs, Number(outcome === "new"));
        } catch {
            getLog().error("Reminders: a notice could not be raised: internal.");
        }
    }

    /** Wakes the reminders parked at the store's limit, the earliest due first, as many as fit. */
    private wakeParkedAtStore() {
        const room = NOTIFICATION_LIVE_LIMIT - this.storedCount;
        for (const { noteId } of this.limits.takeParked("store", room)) {
            this.pending.add(noteId);
        }
    }

    /**
     * Wakes the notes that wait for the pace, the earliest due first, as many as it allows: first
     * the writes that need no slot, then the raises parked at the cap, as many as slots are free.
     */
    private wakePaced(nowMs: number) {
        const raisesLeft = this.getRaisesLeft(nowMs);
        if (raisesLeft < RAISES_PER_COMMIT) {
            return;
        }
        const woken = this.paced.take(raisesLeft);
        const forSlots = this.limits.takeParked("cap",
            Math.min(raisesLeft - woken.length, this.limits.getFreeSlots()));
        for (const { noteId } of [ ...woken, ...forSlots ]) {
            this.pending.add(noteId);
        }
    }

    /**
     * How many raises the service can start now: by its pace, and by the budget of the producer,
     * from which the entries of the answers draw too.
     */
    private getRaisesLeft(nowMs: number) {
        return Math.min(this.limits.getPaceLeft(nowMs),
            this.deps.notifications.getBudgetLeft(REMINDER_PRODUCER, nowMs));
    }

    /** When the pace and the budget both allow the raises of one commit. */
    private getNextRaiseMs(nowMs: number) {
        const waitMs = this.deps.notifications
            .getBudgetWait(REMINDER_PRODUCER, nowMs, RAISES_PER_COMMIT);
        return Math.max(this.limits.getNextPaceMs(nowMs, RAISES_PER_COMMIT), nowMs + waitMs);
    }

    private moveDeferred(deferral: Deferral) {
        for (const noteId of this.deferred[deferral]) {
            this.pending.add(noteId);
        }
        this.deferred[deferral].clear();
    }

    private endFirstSyncWait() {
        if (this.isFirstSyncPending) {
            this.isFirstSyncPending = false;
            this.moveDeferred("first-sync");
        }
    }

    /**
     * Sends the notes whose reminder status the slice can have changed, and writes the record of
     * holds and the log line of a finished build.
     */
    private finishSlice(nowMs: number, elapsedMs: number) {
        if (this.changedNotes.size > 0) {
            this.deps.sendToClients({
                type: "reminder-status-changed", noteIds: [ ...this.changedNotes ]
            });
            this.changedNotes.clear();
        }
        // A failed write keeps the flag, so the next slice writes the record again.
        if (this.isHeldSinceChanged) {
            try {
                this.deps.writeHeldSince(this.heldSince);
                this.isHeldSinceChanged = false;
            } catch {
                getLog().error("Reminders: the record of holds could not be written: internal.");
            }
        }

        const build = this.build;
        if (!build) {
            return;
        }
        build.slices++;
        build.totalMs += elapsedMs;
        build.longestMs = Math.max(build.longestMs, elapsedMs);
        if (this.pending.size === 0) {
            this.queue.endRead();
            this.lastBuildEndMs = nowMs;
            getLog().info(`Reminders: read ${build.notes} notes at ${build.reason} in `
                + `${Math.round(build.totalMs)} ms of work, ${build.slices} slices, the longest `
                + `${Math.round(build.longestMs)} ms; ${this.queue.size} candidates`
                + (build.reason === "check" ? `; ${build.differences} differences: checked.`
                    : "."));
            this.build = null;
        }
    }

    /**
     * Raises the notice at the cap while more reminders wait there than slots are free, or while
     * some wait for a row of the store. It stays as it is while notes are left to read or the first
     * sync is pending, since the reminders that wait are not all counted then.
     */
    private updateCapNotice(nowMs: number) {
        if (this.pending.size > 0 || this.isFirstSyncPending) {
            return;
        }
        const isShown = store.getGenerations(CAP_NOTICE_ID).length > 0;
        const isWaiting = this.limits.getParkedCount("cap") > this.limits.getFreeSlots()
            || this.limits.hasParked("store");
        if (isWaiting && !isShown) {
            this.raiseNotice(buildCapNotice(nowMs), nowMs);
        } else if (!isWaiting && isShown) {
            this.deps.notifications.dismissById(CAP_NOTICE_ID);
        }
    }

    /** The newest generation of each ID of the producer that is a card, from the store. */
    private indexCards() {
        this.cards.clear();
        this.cardsByNote.clear();
        this.faultNotices.clear();
        const stored = store.getStoredNotifications();
        this.storedCount = stored.length;
        for (const row of stored) {
            this.indexCard(row);
        }
    }

    /**
     * Gives the live cards and the snoozes their slots before the first note is read, since the
     * read raises overdue reminders while a slot is free. The read of a note corrects its slots.
     */
    private countSlots(nowMs: number) {
        for (const { id, isLive } of this.cards.values()) {
            this.limits.setSlot(id, isLive);
        }
        const { zone, allDayTime } = this.readSettings().commit;
        if (zone) {
            for (const { definition } of readSnoozedReminders({ zone, allDayTime, nowMs })) {
                this.limits.setSlot(definition.notificationId, true);
            }
        }
    }

    /** Takes the newest generation of an ID that a commit wrote into the index. */
    private refreshCard(id: string) {
        const known = this.cards.get(id);
        if (known) {
            this.cards.delete(id);
            this.cardsByNote.get(known.noteId)?.delete(id);
        }
        for (const row of store.getGenerations(id)) {
            this.indexCard(row);
        }
        this.storedCount = store.getStoredNotifications().length;
    }

    private indexCard(row: BNotification) {
        if (row.noteId && row.id.startsWith(FAULT_NOTICE_PREFIX)) {
            this.faultNotices.add(row.noteId);
        }
        const card = readCardEntry(row);
        const known = this.cards.get(row.id);
        if (!card || (known && known.notificationId > card.notificationId)) {
            return;
        }
        this.cards.set(card.id, card);
        let cards = this.cardsByNote.get(card.noteId);
        if (!cards) {
            cards = new Map();
            this.cardsByNote.set(card.noteId, cards);
        }
        cards.set(card.id, card);
    }

    private readSettings(): SliceSettings {
        const definitions = readDefinitionSettings();
        // An empty or unknown locale formats in English (payload.ts).
        const locale = readStoredOption("formattingLocale") || readStoredOption("locale");
        return {
            definitions,
            commit: {
                zone: getReminderZone(definitions.zone),
                allDayTime: readAllDayTime(definitions.allDayTime),
                text: { locale, zone: definitions.zone }
            },
            isCategoryOff: this.deps.isCategoryOff()
        };
    }

}
