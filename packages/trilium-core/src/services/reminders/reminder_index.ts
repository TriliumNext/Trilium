/**
 * @module
 *
 * The index of the list of reminders (M0 plan 3.4): every reminder of the database with its status
 * and time, kept outside the reminder service. It is built at the first query, and kept current by
 * the rows that the service marks notes for, a reload of Becca, the view of cards and the clock,
 * which make it read again only the notes that they reach. Queries take turns, and a turn works in
 * tasks of about 15 ms, each once no asynchronous transaction holds the connection. The handlers
 * of events only record note IDs, which the next task expands over committed rows.
 */

import { compareText, type WebSocketMessage } from "@triliumnext/commons";
import type { ReminderListStatus } from "@triliumnext/commons/src/lib/reminders/api.js";
import {
    REMINDER_CLASSES,
    type ReminderClassName
} from "@triliumnext/commons/src/lib/reminders/classes.js";
import { getReminderZone, type ReminderZone } from "@triliumnext/commons/src/lib/reminders/zone.js";
import { FNV1A_OFFSET_BASIS, fnv1aUpdate, normalize } from "@triliumnext/commons/src/lib/utils.js";

import becca from "../../becca/becca.js";
import type BNote from "../../becca/entities/bnote.js";
import * as cls from "../context.js";
import { getLog } from "../log.js";
import { getIdHash } from "../notifications/model.js";
import type NotificationService from "../notifications/service.js";
import * as store from "../notifications/store.js";
import { whenDatabaseFree } from "../platform.js";
import { getStackFrames, randomString } from "../utils/index.js";
import {
    addVisibilityReach,
    type CardEntry,
    collectPausableNotes,
    collectReminderNotes,
    createSharedRowTest,
    IndexedWakeQueue,
    LabelReach,
    type MarkedRow,
    readCardEntry,
    readMarkRoot,
    type Taker
} from "./candidates.js";
import { readScheduleFacts } from "./commit.js";
import {
    type DefinitionSettings,
    type KeptLastOccurrence,
    type KeptLastOccurrences,
    readAllDayTime,
    readDefinitionSettings,
    readLocatedReminders,
    readSourceDefinitions,
    type ReminderDefinition,
    type ReminderLocator,
    type ReminderRow,
    walkReminderNote
} from "./definitions.js";
import type { StoredAttributeRow, TouchedChange } from "./hooks.js";
import {
    collectWalkInputs,
    createLabelWalkPass,
    isOnNoGroup,
    type LabelWalkPass,
    listWalkGroups
} from "./label_walk.js";
import { CHECK_INTERVAL_MS, isClockJump, MARK_QUIET_MS, SLICE_MS, TICK_MAX_MS } from "./service.js";
import {
    findShownCard,
    type ReminderListReading,
    readListReading,
    readOffReading,
    type ShownCardValues,
    toTarget
} from "./status.js";
import { isFixedReadName, isReminderReadRow, type SyncWait } from "./sync_wait.js";

/** The message comes this long after the first change that no message answered, at the latest. */
export const MESSAGE_MAX_WAIT_MS = 5000;
/** The first delay of a build after a failure, which doubles up to `RETRY_MAX_MS`. */
export const RETRY_FIRST_MS = 1000;
export const RETRY_MAX_MS = 60_000;
/** The entity changes that one page of the view of cards reads. */
const LOOK_LIMIT = 1000;
const ID_HASH_LENGTH = 12;

const FLAG_END = 1;
const FLAG_LONGHAND = 2;
const FLAG_BOTH = 4;
const FLAG_OFF = 8;

/** One entry of the index: a reminder of the list, or a silent entry, which shows nothing now. */
export interface IndexedReminder {
    /** The notification ID, or the `off:` ID of a reminder whose notifications are off. */
    id: string;
    reminderClass: ReminderClassName;
    noteId: string;
    /** `null` for a silent entry. */
    status: ReminderListStatus | null;
    timeMs: number;
    /** `Infinity` for never. */
    validUntilMs: number;
    /** The description, normalized for the search; `""` without one. */
    searchText: string;
    /** The label that gives the entry: see `LocatedReminder.sourceId`. */
    sourceId: string | null;
    /** The note's source hash at the read that gave the entry, the same on all its entries. */
    sourceHash: number;
    /** The last occurrence of a rule with a count, as the read obtained it; `null` without one. */
    lastOccurrence: number | null;
    /** The edge of the end, the longhand, both notifications and off, as bits. */
    flags: number;
}

/** What the last task of a query reads, at the clock of that task. */
export interface IndexTurn {
    readonly nowMs: number;
    readonly zone: ReminderZone | null;
    readonly allDayTime: number;
    readonly definitionSettings: DefinitionSettings;
    /** The walk pass of the task. */
    readonly pass: LabelWalkPass;
    /** The entries and silent entries of each note. */
    readonly notes: ReadonlyMap<string, readonly IndexedReminder[]>;
    /** Changes with each change of the index, and at every event that arms the message. */
    getRevision(): string;
    /** The `validUntilMs` of the view of cards that the copies were made under, or `null`. */
    getCardsValidUntilMs(): number | null;
    /** The normalized title of a note, `""` where it cannot be read. */
    getTitle(note: BNote): string;
    /**
     * The definitions of entries of a note by their locators, over a walk whose source hash is the
     * one that the note's entries keep.
     */
    readDefinitions(noteId: string, list: ReminderRow[], entries: readonly IndexedReminder[]):
        Map<string, ReminderDefinition>;
    /** The reading of a definition at the clock of the turn. */
    readEntry(definition: ReminderDefinition, isOff: boolean): ReminderListReading | null;
    /** Reads notes whole into the index, at the clock of the turn. */
    readWhole(noteIds: Iterable<string>): void;
}

export interface ReminderIndexDependencies {
    notifications: NotificationService;
    getSyncWait(): SyncWait;
    /** Sends a message to every client of this backend. */
    sendToClients(message: WebSocketMessage): void;
    /** Runs a task once no asynchronous transaction holds the connection, in a context. */
    runTask?<T>(task: () => T): Promise<T>;
    /** Waits for the event loop between two tasks. */
    yieldTask?(): Promise<void>;
}

/** A failure of the index, which the query answers as `internal`. */
export class ReminderIndexFailure extends Error {

    constructor() {
        super("internal");
        this.name = "ReminderIndexFailure";
    }

}

type IndexState = "uninitialized" | "building" | "ready" | "invalid";

/** The synced options that a task reads once. */
interface IndexSettings {
    definitions: DefinitionSettings;
    zone: ReminderZone | null;
    allDayTime: number;
}

/** The `seq` of the copies of the view of cards, the narrowest bounds of their stamps. */
interface CardsStamp {
    seq: number;
    validFromMs: number;
    validUntilMs: number | null;
    /** The highest entity change that the pages read. */
    changeId: number;
}

/** A copy of every ID that runs over tasks: the clock it started at and the end of that view. */
interface Recopy {
    fromMs: number;
    untilMs: number | null;
}

/** A cyclic group of the walk: its members, and the notes that the walk can read for them. */
interface GroupRecord {
    members: string[];
    inputs: Set<string>;
}

/** A relation that gives a note to another, by the owner of the relation. */
interface TakerRow {
    ownerId: string;
    isInheritable: boolean;
}

export class ReminderIndex {

    private state: IndexState = "uninitialized";
    private readonly deps: Required<ReminderIndexDependencies>;
    private readonly byNote = new Map<string, IndexedReminder[]>();
    private readonly stale = new IndexedWakeQueue();
    private readonly marked = new Set<string>();
    private readonly pendingReach = new Map<string, { passes: boolean; isBranch: boolean }>();
    private readonly cardMarks = new Map<string, Set<string>>();
    private readonly verify = new Set<string>();
    private isFullReadRunning = false;
    private readonly cards = new Map<string, ShownCardValues | null>();
    private readonly ownerById = new Map<string, string>();
    private readonly idsByHash = new Map<string, string>();
    private cardsStamp: CardsStamp | null = null;
    private cardsPaging: { fromChangeId: number; targetChangeId: number; seq: number } | null =
        null;
    /** The IDs to copy, each with whether a change named it, which marks it whatever its copy. */
    private readonly cardsToCopy = new Map<string, boolean>();
    private recopy: Recopy | null = null;
    private takers = new Map<string, TakerRow[]>();
    private isTakersStale = true;
    private readonly groups = new Map<string, GroupRecord>();
    private readonly groupsByInput = new Map<string, Set<string>>();
    private readonly groupsByMember = new Map<string, Set<string>>();
    private searchNotes = new Set<string>();
    private readonly typeChecks = new Set<string>();
    /** The titles that a search has read, `null` for a protected note, whose title is not kept. */
    private readonly titles = new Map<string, { title: string; normalized: string } | null>();
    private readonly token = randomString(8);
    private revisionCount = 0;
    private lastReadClockMs = -Infinity;
    private lastFullReadMs = -Infinity;
    private isEveryNoteMarked = false;
    /** Whether a changed definition of a task state marks the notes that depend on it. */
    private isPausableMarked = false;
    private isReloadPending = false;
    /** The notes that had entries when a failure took them. */
    private readonly failedNotes = new Set<string>();
    private retryDelayMs = 0;
    private retryAtMs = 0;
    private retryTimer: ReturnType<typeof setTimeout> | null = null;
    private tickTimer: ReturnType<typeof setTimeout> | null = null;
    private tickArmedMs = 0;
    private tickAtMs = 0;
    private messageTimer: ReturnType<typeof setTimeout> | null = null;
    private messageFirstMs: number | null = null;
    /** The highest entity change at the last look at a change of the notifications. */
    private heardChangeId = 0;
    private isBackgroundQueued = false;
    private unsubscribers: (() => void)[] = [];
    private tail: Promise<unknown> = Promise.resolve();
    private pass: LabelWalkPass = createLabelWalkPass();
    private settings: IndexSettings = readSettings();
    private wholeReads: string[] = [];
    private readonly markedWalk = new SetWalk(this.marked);
    private readonly verifyWalk = new SetWalk(this.verify);

    constructor(dependencies: ReminderIndexDependencies) {
        this.deps = {
            runTask: (task) => whenDatabaseFree(() => cls.init(task)),
            yieldTask: () => new Promise((resolve) => setTimeout(resolve, 0)),
            ...dependencies
        };
    }

    getState() {
        return this.state;
    }

    /**
     * Runs a query's turn: after the turns before it, the index reads in tasks what is left, and
     * `select` builds the page in the last task, at its clock.
     *
     * @throws ReminderIndexFailure on an index that failed; a refusal of `select` as it comes.
     */
    query<T>(select: (turn: IndexTurn) => T): Promise<T> {
        if (this.state === "invalid") {
            return Promise.reject(new ReminderIndexFailure());
        }
        if (this.state === "uninitialized") {
            this.beginBuild();
        }
        return this.enqueue(async () => {
            if (this.state === "invalid") {
                throw new ReminderIndexFailure();
            }
            return await this.runTurn(select) as T;
        });
    }

    /** Empties the index, ends its subscriptions and clears its timers. */
    stop() {
        this.state = "uninitialized";
        for (const unsubscribe of this.unsubscribers) {
            unsubscribe();
        }
        this.unsubscribers = [];
        for (const timer of [ this.retryTimer, this.tickTimer, this.messageTimer ]) {
            if (timer !== null) {
                clearTimeout(timer);
            }
        }
        this.retryTimer = this.tickTimer = this.messageTimer = null;
        this.messageFirstMs = null;
        this.byNote.clear();
        this.stale.clear();
        this.marked.clear();
        this.pendingReach.clear();
        this.cardMarks.clear();
        this.verify.clear();
        this.cards.clear();
        this.ownerById.clear();
        this.idsByHash.clear();
        this.cardsStamp = null;
        this.cardsPaging = null;
        this.cardsToCopy.clear();
        this.groups.clear();
        this.groupsByInput.clear();
        this.groupsByMember.clear();
        this.titles.clear();
        this.failedNotes.clear();
        this.retryDelayMs = 0;
        this.isBackgroundQueued = false;
    }

    /** A local write of an attribute, with the row before it and the row after it. */
    onAttributeWrite(before: StoredAttributeRow | null, after: StoredAttributeRow | null) {
        this.takeRows("attributes", [ before, after ]);
    }

    /** A local creation, change or deletion of a branch, a note or an option. */
    onEntityEvent(
        event: "created" | "changed" | "deleted", entityName: string,
        entity: MarkedRow & { name?: string }
    ) {
        if (entityName === "branches" || entityName === "note_reordering") {
            this.takeRows(entityName, [ entity ]);
        } else if (entityName === "notes" && event === "deleted") {
            this.onNoteDeleted(entity.noteId);
        } else if (entityName === "notes" && event === "changed") {
            this.onNoteRowChange(entity);
        } else if (entityName === "options") {
            this.onOptionChange(entity.name);
        }
    }

    /** A note or an option that sync changed, by its row. */
    onSyncedChange(entityName: string, row: MarkedRow & { name?: string }) {
        if (entityName === "notes") {
            this.onNoteRowChange(row);
        } else if (entityName === "options") {
            this.onOptionChange(row.name);
        }
    }

    /** A note that sync deleted. */
    onSyncedDeletion(entityName: string, entityId: string) {
        if (entityName === "notes") {
            this.onNoteDeleted(entityId);
        }
    }

    /** A protected session opened or ended: titles become readable, or not. */
    onProtectedSession(isOpen: boolean) {
        if (!this.isListening()) {
            return;
        }
        if (!isOpen) {
            this.titles.clear();
        }
        this.armMessage();
    }

    /** `becca_loader.reload()` loaded Becca again: the next task reads everything again. */
    onBeccaReloaded() {
        if (!this.isListening()) {
            return;
        }
        this.isReloadPending = true;
        this.titles.clear();
        this.onMark();
    }

    private onNoteDeleted(noteId: string | undefined) {
        if (!this.isListening() || !noteId) {
            return;
        }
        this.titles.delete(noteId);
        this.addPending(noteId, true, false);
        this.onMark();
    }

    /**
     * A note's row changed. It marks no note, and arms the message for what an answer can have
     * read of the row: the title, by a search, and whether the note is a saved search.
     */
    private onNoteRowChange(row: MarkedRow) {
        const noteId = row.noteId;
        if (!this.isListening() || !noteId) {
            return;
        }
        const isTypeChanged = (becca.notes[noteId]?.type === "search")
            !== this.searchNotes.has(noteId);
        if (isTypeChanged) {
            this.typeChecks.add(noteId);
        }
        if (isTypeChanged || this.isReadTitleChanged(noteId)) {
            this.titles.delete(noteId);
            this.armMessage();
        }
    }

    /** Whether a search has read another title of a note, or the one of a protected note. */
    private isReadTitleChanged(noteId: string) {
        const read = this.titles.get(noteId);
        if (!read) {
            return read === null;
        }
        const note = becca.notes[noteId];
        return !note || note.isProtected || note.title !== read.title;
    }

    /** A change of the notifications. It arms the message when it names a card of a reminder. */
    private onNotificationsChanged() {
        const maxId = store.getMaxEntityChangeId();
        const isHistoryCut = maxId < this.heardChangeId;
        const changes = store.getChangesSince(this.heardChangeId, LOOK_LIMIT);
        this.heardChangeId = maxId;
        // A history that went back, and more changes than a look reads, can hide a card.
        if (isHistoryCut || changes.length === LOOK_LIMIT
            || changes.some(({ entityName, entityId }) =>
                entityName === "notifications" && this.findCard(entityId) !== null)) {
            this.armMessage();
        }
    }

    private onOptionChange(name: string | undefined) {
        if (!this.isListening()) {
            return;
        }
        if (name === "reminderTimeZone" || name === "reminderAllDayTime") {
            this.isEveryNoteMarked = true;
            this.onMark();
        } else if (name === "notificationDisabledCategories") {
            this.armMessage();
        }
    }

    /** Records the notes of rows for the next task; a relation row makes the takers stale. */
    private takeRows(
        entityName: string, rows: (MarkedRow | null)[], getSharedSource = createSharedRowTest()
    ) {
        if (!this.isListening()) {
            return;
        }
        let isMarked = false;
        for (const row of rows) {
            if (getSharedSource(entityName, row) !== null) {
                this.isPausableMarked = true;
                isMarked = true;
            }
            if (!row?.noteId) {
                continue;
            }
            if (entityName === "attributes") {
                for (const member of this.getGroupMembersFed(row.noteId)) {
                    this.addPending(member, true, false);
                    isMarked = true;
                }
                if (row.type === "relation" && isTemplateRelationName(row.name)) {
                    this.isTakersStale = true;
                    isMarked = true;
                }
            }
            const root = isReminderReadRow(entityName, row) ? readMarkRoot(entityName, row) : null;
            if (root) {
                this.addPending(root.noteId, root.passes, root.isBranch);
                isMarked = true;
            }
        }
        if (isMarked) {
            this.onMark();
        }
    }

    private addPending(noteId: string, passes: boolean, isBranch: boolean) {
        const known = this.pendingReach.get(noteId);
        this.pendingReach.set(noteId, {
            passes: passes || !!known?.passes, isBranch: isBranch || !!known?.isBranch
        });
    }

    private onMark() {
        this.armMessage();
        if (this.state === "invalid" && this.retryDelayMs < RETRY_MAX_MS) {
            this.scheduleRetry(Math.min(this.retryAtMs, Date.now() + MARK_QUIET_MS));
        }
    }

    private isListening() {
        return this.state !== "uninitialized";
    }

    private beginBuild() {
        this.state = "building";
        if (this.unsubscribers.length === 0) {
            this.heardChangeId = store.getMaxEntityChangeId();
            this.unsubscribers.push(
                this.deps.getSyncWait().subscribeRows((changes) => this.onSyncedRows(changes)),
                this.deps.notifications.subscribeToChanges(() => this.onNotificationsChanged()));
        }
        this.cardsStamp = null;
        this.cardsPaging = null;
        this.cardsToCopy.clear();
        this.isTakersStale = true;
        this.searchNotes = readSearchNotes();
        this.typeChecks.clear();
        this.isEveryNoteMarked = true;
    }

    private onSyncedRows(changes: TouchedChange[]) {
        const getSharedSource = createSharedRowTest();
        for (const { entityName, before, after } of changes) {
            this.takeRows(entityName, [ before, after ], getSharedSource);
        }
    }

    private enqueue<T>(work: () => Promise<T>): Promise<T> {
        const result = this.tail.then(work);
        this.tail = result.then(() => undefined, () => undefined);
        return result;
    }

    private async runTurn<T>(select: ((turn: IndexTurn) => T) | null): Promise<T | undefined> {
        for (;;) {
            const step = await this.deps.runTask(() => this.runTurnTask(select));
            if (step.isDone) {
                return step.value;
            }
            await this.deps.yieldTask();
        }
    }

    /** One task of a turn: the reads up to the slice, then the page when no work is left. */
    private runTurnTask<T>(
        select: ((turn: IndexTurn) => T) | null
    ): { isDone: boolean; value?: T } {
        const nowMs = Date.now();
        const budgetEnd = performance.now() + SLICE_MS;
        let isDone: boolean;
        try {
            isDone = this.prepareTask(nowMs, budgetEnd) && this.readWork(nowMs, budgetEnd);
            this.recordGroups();
            if (isDone && this.state === "building") {
                this.finishBuild(nowMs);
            }
        } catch (e) {
            this.fail(e);
            throw new ReminderIndexFailure();
        }
        if (!isDone || !select) {
            return { isDone };
        }
        try {
            return { isDone, value: select(this.makeTurn(nowMs)) };
        } finally {
            this.recordGroups();
        }
    }

    /**
     * Reads what the changes left at the clock of a task: a clock set back, the full read of six
     * hours, a reload, the takers, the types, the view of cards and the rows heard. Returns
     * whether the view of cards is complete, before which no note is read.
     */
    private prepareTask(nowMs: number, budgetEnd: number) {
        this.pass = createLabelWalkPass();
        this.settings = readSettings();
        this.wholeReads = [];
        if (nowMs < this.lastReadClockMs) {
            this.isEveryNoteMarked = true;
            this.armMessage();
        }
        this.lastReadClockMs = nowMs;
        if (this.state === "ready" && this.isFullReadDue(nowMs)) {
            this.startFullRead();
        }
        if (this.isReloadPending) {
            this.isReloadPending = false;
            this.isTakersStale = true;
            this.searchNotes = readSearchNotes();
            this.cardsStamp = null;
            this.isEveryNoteMarked = true;
        }
        if (this.isTakersStale) {
            this.readTakers();
        }
        const isCardsDone = this.refreshCards(nowMs, budgetEnd);
        this.expandPendingReach();
        if (this.isPausableMarked) {
            this.isPausableMarked = false;
            for (const noteId of collectPausableNotes(this.takersOf)) {
                this.marked.add(noteId);
            }
        }
        if (this.isEveryNoteMarked) {
            this.isEveryNoteMarked = false;
            for (const noteId of [ ...this.byNote.keys(), ...this.failedNotes,
                ...collectReminderNotes(this.takersOf) ]) {
                this.marked.add(noteId);
            }
        }
        return isCardsDone;
    }

    /** Reads marked notes, then notes that changes of cards name, then stale notes. */
    private readWork(nowMs: number, budgetEnd: number) {
        for (let isFirst = true; ; isFirst = false) {
            const work = this.findWork(nowMs);
            if (!work) {
                return true;
            }
            if (!isFirst && performance.now() >= budgetEnd) {
                return false;
            }
            this.readNote(work.noteId, work.isWhole, nowMs);
        }
    }

    private findWork(nowMs: number): { noteId: string; isWhole: boolean } | null {
        const marked = this.markedWalk.next();
        if (marked !== undefined) {
            return { noteId: marked, isWhole: true };
        }
        const [ cardMark ] = this.cardMarks;
        if (cardMark) {
            // A change of cards names IDs; one without an entry can give a definition an entry.
            const [ noteId, ids ] = cardMark;
            const entries = this.byNote.get(noteId) ?? [];
            const isOwn = [ ...ids ].every((id) => entries.some((entry) => entry.id === id));
            return { noteId, isWhole: !isOwn };
        }
        const head = this.stale.peek();
        return head && head.timeMs <= nowMs ? { noteId: head.id, isWhole: false } : null;
    }

    /**
     * Reads a note: whole, or by its entries while its source hash is the one that they keep. A
     * read that throws leaves the note without entries.
     *
     * @returns whether an entry of the note changed.
     */
    private readNote(noteId: string, isWhole: boolean, nowMs: number) {
        this.marked.delete(noteId);
        this.cardMarks.delete(noteId);
        this.verify.delete(noteId);
        const old = this.byNote.get(noteId) ?? [];
        try {
            const list = walkReminderNote(noteId, this.pass);
            if (typeof list === "string") {
                return this.setEntries(noteId, [], nowMs);
            }
            const sourceHash = getSourceHash(list);
            const isSameSource = old.length > 0 && old[0].sourceHash === sourceHash;
            if (!isWhole && isSameSource) {
                const entries = this.readByEntries(noteId, list, old, sourceHash, nowMs);
                if (entries) {
                    return this.setEntries(noteId, entries, nowMs);
                }
            }
            this.wholeReads.push(noteId);
            return this.setEntries(noteId,
                this.readWholeNote(noteId, list, old, isSameSource, sourceHash, nowMs), nowMs);
        } catch (e) {
            getLog().error(`Reminders: the list could not read note ${noteId}: internal.`
                + getStackFrames(e));
            return this.setEntries(noteId, [], nowMs);
        }
    }

    private readWholeNote(
        noteId: string, list: ReminderRow[], old: IndexedReminder[], isSameSource: boolean,
        sourceHash: number, nowMs: number
    ) {
        const { reminders, off } = readLocatedReminders(noteId, list, this.settings.definitions,
            { pass: this.pass, kept: toKept(old, isSameSource) });
        const entries: IndexedReminder[] = [];
        for (const { definition, sourceId } of reminders) {
            const reading = this.readEntryAt(definition, false, nowMs);
            if (reading) {
                entries.push(toIndexed(definition, definition.notificationId, sourceId, reading,
                    sourceHash, false));
            }
        }
        for (const { id, definition, sourceId } of off) {
            const reading = this.readEntryAt(definition, true, nowMs);
            if (reading) {
                entries.push(toIndexed(definition, id, sourceId, reading, sourceHash, true));
            }
        }
        return entries;
    }

    /** The entries of a note read by their locators, or `null` when a source changed. */
    private readByEntries(
        noteId: string, list: ReminderRow[], old: IndexedReminder[], sourceHash: number,
        nowMs: number
    ): IndexedReminder[] | null {
        const definitions = readSourceDefinitions(noteId, list, this.settings.definitions,
            old.map(toLocator), { pass: this.pass, kept: toKept(old, true) });
        const entries: IndexedReminder[] = [];
        for (const entry of old) {
            const definition = definitions.get(entry.id);
            if (!definition) {
                return null;
            }
            const isOff = (entry.flags & FLAG_OFF) !== 0;
            const reading = this.readEntryAt(definition, isOff, nowMs);
            if (reading) {
                entries.push(toIndexed(definition, entry.id, entry.sourceId, reading, sourceHash,
                    isOff));
            }
        }
        return entries;
    }

    private readEntryAt(definition: ReminderDefinition, isOff: boolean, nowMs: number) {
        const { zone, allDayTime } = this.settings;
        if (!zone) {
            return null;
        }
        const context = { zone, allDayTime, nowMs };
        if (isOff) {
            return readOffReading(definition, context);
        }
        const facts = readScheduleFacts(toTarget(definition), context);
        return readListReading(definition, facts, this.cards.get(definition.notificationId) ?? null,
            context);
    }

    /** Replaces the entries of a note; returns whether one of them changed. */
    private setEntries(noteId: string, entries: IndexedReminder[], nowMs: number) {
        const old = this.byNote.get(noteId) ?? [];
        const isChanged = old.length !== entries.length
            || old.some((entry, index) => !isSameEntry(entry, entries[index]));
        if (entries.length > 0) {
            this.byNote.set(noteId, entries);
        } else {
            this.byNote.delete(noteId);
            this.titles.delete(noteId);
        }
        let earliest = Math.min(Infinity, ...entries.map(({ validUntilMs }) => validUntilMs));
        if (Number.isFinite(earliest)) {
            // A validity at the clock would read the note again in the same task.
            earliest = Math.max(earliest, nowMs + 1);
            this.stale.set(noteId, earliest);
        } else {
            this.stale.delete(noteId);
        }
        if (isChanged) {
            this.bumpRevision();
        }
        return isChanged;
    }

    private finishBuild(nowMs: number) {
        const isRecovery = this.retryDelayMs > 0;
        this.state = "ready";
        this.lastFullReadMs = nowMs;
        this.isFullReadRunning = false;
        this.verify.clear();
        this.failedNotes.clear();
        this.armTick();
        if (isRecovery) {
            this.retryDelayMs = 0;
            this.scheduleMessage();
        }
    }

    /** Makes the index `invalid`: the entries go, the subscriptions stay, a timer rebuilds it. */
    private fail(error: unknown) {
        getLog().error(`Reminders: the list of reminders failed: internal.${
            getStackFrames(error)}`);
        const isFirst = this.retryDelayMs === 0;
        this.state = "invalid";
        for (const noteId of this.byNote.keys()) {
            this.failedNotes.add(noteId);
        }
        this.byNote.clear();
        this.stale.clear();
        this.marked.clear();
        this.cardMarks.clear();
        this.verify.clear();
        this.titles.clear();
        this.isFullReadRunning = false;
        if (this.tickTimer !== null) {
            clearTimeout(this.tickTimer);
            this.tickTimer = null;
        }
        this.retryDelayMs = isFirst
            ? RETRY_FIRST_MS
            : Math.min(this.retryDelayMs * 2, RETRY_MAX_MS);
        if (isFirst) {
            this.scheduleMessage();
        }
        this.scheduleRetry(Date.now() + this.retryDelayMs);
    }

    private scheduleRetry(atMs: number) {
        this.retryAtMs = atMs;
        if (this.retryTimer !== null) {
            clearTimeout(this.retryTimer);
        }
        this.retryTimer = setTimeout(() => {
            this.retryTimer = null;
            /* v8 ignore next 3 -- only this timer leaves `invalid`, and `stop()` clears it */
            if (this.state !== "invalid") {
                return;
            }
            this.beginBuild();
            this.enqueue(() => this.runTurn(null)).catch(() => {
                // The failure has made the index `invalid` and armed the next build.
            });
        }, Math.max(0, atMs - Date.now()));
    }

    private bumpRevision() {
        this.revisionCount++;
    }

    private getRevision() {
        return `${this.token}.${this.revisionCount}`;
    }

    /** Arms the message, and changes the revision: an answer can change by the same event. */
    private armMessage() {
        this.bumpRevision();
        if (this.state === "building" || this.state === "ready") {
            this.scheduleMessage();
        }
    }

    /** The message comes a second after the last trigger, five after the first at the latest. */
    private scheduleMessage() {
        const nowMs = Date.now();
        this.messageFirstMs ??= nowMs;
        const atMs = Math.min(nowMs + MARK_QUIET_MS, this.messageFirstMs + MESSAGE_MAX_WAIT_MS);
        if (this.messageTimer !== null) {
            clearTimeout(this.messageTimer);
        }
        this.messageTimer = setTimeout(() => {
            this.messageTimer = null;
            this.messageFirstMs = null;
            this.deps.sendToClients({
                type: "reminder-list-changed", revision: this.getRevision()
            });
        }, Math.max(0, atMs - nowMs));
    }

    /** The tick watches the clock and starts the full read on an index that no query reaches. */
    private armTick() {
        /* v8 ignore next 3 -- `finishBuild()` follows `beginBuild()`, which no tick precedes */
        if (this.tickTimer !== null) {
            clearTimeout(this.tickTimer);
        }
        const nowMs = Date.now();
        this.tickArmedMs = nowMs;
        this.tickAtMs = nowMs + TICK_MAX_MS;
        this.tickTimer = setTimeout(() => this.onTick(), TICK_MAX_MS);
    }

    private onTick() {
        this.tickTimer = null;
        /* v8 ignore next 3 -- `fail()` and `stop()` clear the tick of a ready index */
        if (this.state !== "ready") {
            return;
        }
        const nowMs = Date.now();
        if (isClockJump(nowMs, this.tickArmedMs, this.tickAtMs)) {
            this.armMessage();
        }
        if (nowMs < this.lastReadClockMs || this.isFullReadDue(nowMs)) {
            this.scheduleBackground();
        }
        this.armTick();
    }

    private isFullReadDue(nowMs: number) {
        return !this.isFullReadRunning
            && (nowMs >= this.lastFullReadMs + CHECK_INTERVAL_MS || nowMs < this.lastFullReadMs);
    }

    /** Reads the takers again and every note in background tasks, which no turn waits for. */
    private startFullRead() {
        this.isFullReadRunning = true;
        this.readTakers();
        for (const noteId of [ ...this.byNote.keys(), ...collectReminderNotes(this.takersOf) ]) {
            this.verify.add(noteId);
        }
        this.scheduleBackground();
    }

    /** One background task after the event loop, between the turns. */
    private scheduleBackground() {
        if (this.isBackgroundQueued) {
            return;
        }
        this.isBackgroundQueued = true;
        void this.deps.yieldTask().then(() => this.enqueue(async () => {
            this.isBackgroundQueued = false;
            if (this.state !== "ready") {
                return;
            }
            await this.deps.runTask(() => this.runBackgroundTask());
            if (this.verify.size > 0) {
                this.scheduleBackground();
            }
        })).catch(() => {
            // A failure of a background task has made the index `invalid`.
        });
    }

    private runBackgroundTask() {
        const nowMs = Date.now();
        const budgetEnd = performance.now() + SLICE_MS;
        try {
            if (!this.prepareTask(nowMs, budgetEnd)) {
                return;
            }
            for (let isFirst = true; isFirst || performance.now() < budgetEnd; isFirst = false) {
                const noteId = this.verifyWalk.next();
                if (noteId === undefined) {
                    break;
                }
                if (this.readNote(noteId, true, nowMs)) {
                    this.armMessage();
                }
            }
            if (this.verify.size === 0 && this.isFullReadRunning) {
                this.isFullReadRunning = false;
                this.lastFullReadMs = nowMs;
            }
            this.recordGroups();
        } catch (e) {
            this.fail(e);
            throw new ReminderIndexFailure();
        }
    }

    private readTakers() {
        const takers = new Map<string, TakerRow[]>();
        for (const name of [ "template", "inherit" ]) {
            for (const relation of becca.findAttributes("relation", name)) {
                const list = takers.get(relation.value) ?? [];
                list.push({ ownerId: relation.noteId, isInheritable: relation.isInheritable });
                takers.set(relation.value, list);
            }
        }
        this.takers = takers;
        this.isTakersStale = false;
    }

    private readonly takersOf = (note: BNote): Taker[] => {
        const takers: Taker[] = [];
        for (const { ownerId, isInheritable } of this.takers.get(note.noteId) ?? []) {
            const owner = becca.notes[ownerId];
            /* v8 ignore next 3 -- the takers are relations in Becca; a deletion makes them stale */
            if (!owner) {
                continue;
            }
            takers.push({ owner, isInheritable });
        }
        return takers;
    };

    /**
     * Expands the notes of the rows heard into marks: the reach of their labels, the descendants
     * of a branch's note, and the children of a note that became a saved search or stopped
     * being one. A note that Becca no longer holds is marked with the takers that it had.
     */
    private expandPendingReach() {
        const reach = new LabelReach(this.takersOf);
        for (const noteId of this.typeChecks) {
            const note = becca.notes[noteId];
            const isSearch = note?.type === "search";
            if (isSearch === this.searchNotes.has(noteId)) {
                continue;
            }
            if (isSearch) {
                this.searchNotes.add(noteId);
            } else {
                this.searchNotes.delete(noteId);
            }
            this.marked.add(noteId);
            for (const child of note?.children ?? []) {
                reach.add(child, true);
            }
        }
        this.typeChecks.clear();

        const visible = new Set<string>();
        for (const [ noteId, { passes, isBranch } ] of this.pendingReach) {
            const note = becca.notes[noteId];
            if (!note) {
                this.marked.add(noteId);
                for (const { ownerId } of this.takers.get(noteId) ?? []) {
                    const owner = becca.notes[ownerId];
                    /* v8 ignore next 3 -- the takers are the relations in Becca */
                    if (!owner) {
                        continue;
                    }
                    reach.add(owner, true);
                }
                continue;
            }
            reach.add(note, passes);
            if (isBranch) {
                addVisibilityReach(note, visible);
            }
        }
        this.pendingReach.clear();
        for (const noteId of [ ...reach.noteIds, ...visible ]) {
            this.marked.add(noteId);
        }
    }

    /**
     * Brings the copies of the view of cards up to date before any note is read: the IDs that the
     * entity changes since the last read name, and every ID when the view changed by time. A copy
     * of every ID that takes several tasks starts again only when the clock leaves its view.
     * Returns whether the copies are complete.
     */
    private refreshCards(nowMs: number, budgetEnd: number) {
        const stamp = this.deps.notifications.getViewStamp({ nowMs });
        if (!this.cardsStamp) {
            this.readAllCards(nowMs, stamp.seq, stamp.validUntilMs);
            return true;
        }
        const cardsStamp = this.cardsStamp;
        let isSeqChanged = false;
        if (!this.cardsPaging && stamp.seq !== cardsStamp.seq) {
            isSeqChanged = true;
            const maxId = store.getMaxEntityChangeId();
            if (maxId < cardsStamp.changeId) {
                // A history that went back: every ID, without the changes.
                for (const id of this.cards.keys()) {
                    this.gatherCard(id, this.ownerById.get(id));
                }
                for (const row of store.getStoredNotifications()) {
                    const entry = readCardEntry(row);
                    if (entry) {
                        this.setOwner(entry.id, entry.noteId);
                        this.gatherCard(entry.id, entry.noteId);
                    }
                }
                cardsStamp.changeId = maxId;
                cardsStamp.seq = stamp.seq;
            } else {
                this.cardsPaging = {
                    fromChangeId: cardsStamp.changeId, targetChangeId: maxId, seq: stamp.seq
                };
            }
        }
        const isOutOfBounds = nowMs < cardsStamp.validFromMs
            || (cardsStamp.validUntilMs !== null && nowMs >= cardsStamp.validUntilMs);
        if ((isOutOfBounds || this.recopy) && !isInView(this.recopy, nowMs)) {
            this.recopy = { fromMs: nowMs, untilMs: stamp.validUntilMs };
            for (const id of this.cards.keys()) {
                if (!this.cardsToCopy.has(id)) {
                    this.cardsToCopy.set(id, false);
                }
            }
        }
        while (this.cardsPaging) {
            if (performance.now() >= budgetEnd) {
                return false;
            }
            this.readChangePage();
        }
        const isCopying = this.cardsToCopy.size > 0;
        for (const [ id, isNamed ] of this.cardsToCopy) {
            if (performance.now() >= budgetEnd) {
                return false;
            }
            this.copyCard(id, nowMs, isNamed);
            this.cardsToCopy.delete(id);
        }
        if (this.recopy) {
            cardsStamp.validFromMs = this.recopy.fromMs;
            cardsStamp.validUntilMs = minOf(this.recopy.untilMs, stamp.validUntilMs);
            this.recopy = null;
        } else if (isCopying || isSeqChanged) {
            cardsStamp.validFromMs = isCopying
                ? Math.max(cardsStamp.validFromMs, nowMs)
                : cardsStamp.validFromMs;
            cardsStamp.validUntilMs = minOf(cardsStamp.validUntilMs, stamp.validUntilMs);
        }
        return true;
    }

    /** Reads every stored generation of the producer: the owners and a copy of each ID. */
    private readAllCards(nowMs: number, seq: number, validUntilMs: number | null) {
        const changeId = store.getMaxEntityChangeId();
        this.cards.clear();
        this.ownerById.clear();
        this.idsByHash.clear();
        this.cardsPaging = null;
        this.cardsToCopy.clear();
        this.recopy = null;
        for (const row of store.getStoredNotifications()) {
            const entry = readCardEntry(row);
            if (entry) {
                this.setOwner(entry.id, entry.noteId);
            }
        }
        for (const id of this.ownerById.keys()) {
            this.cards.set(id, toShownValues(id, nowMs));
        }
        this.cardsStamp = { seq, validFromMs: nowMs, validUntilMs, changeId };
    }

    /** Reads one page of entity changes and gathers the IDs of the notifications that it names. */
    private readChangePage() {
        const paging = this.cardsPaging;
        /* v8 ignore next 3 -- called only while a paging runs */
        if (!paging || !this.cardsStamp) {
            return;
        }
        const rows = store.getChangesSince(paging.fromChangeId, LOOK_LIMIT);
        let isPast = false;
        for (const row of rows) {
            if (row.id > paging.targetChangeId) {
                isPast = true;
                break;
            }
            paging.fromChangeId = row.id;
            if (row.entityName === "notifications") {
                this.gatherChange(row.entityId);
            }
        }
        if (isPast || rows.length < LOOK_LIMIT || paging.fromChangeId >= paging.targetChangeId) {
            this.cardsStamp.changeId = paging.targetChangeId;
            this.cardsStamp.seq = paging.seq;
            this.cardsPaging = null;
        }
    }

    /** Gathers the card that an entity change of a generation names, if any. */
    private gatherChange(notificationId: string) {
        const card = this.findCard(notificationId);
        if (card) {
            this.setOwner(card.id, card.noteId);
            this.gatherCard(card.id, card.noteId);
        }
    }

    /** The card of a generation: by its row, or by the hash that starts its key once it is gone. */
    private findCard(notificationId: string): Pick<CardEntry, "id" | "noteId"> | null {
        const row = store.getNotification(notificationId);
        const entry = row ? readCardEntry(row) : null;
        if (entry) {
            return entry;
        }
        const id = this.idsByHash.get(notificationId.substring(0, ID_HASH_LENGTH)) ?? "";
        const noteId = this.ownerById.get(id);
        return noteId ? { id, noteId } : null;
    }

    /** Puts an ID that a change named into `cardMarks` under its note, and copies it later. */
    private gatherCard(id: string, noteId: string | undefined) {
        /* v8 ignore next 3 -- `setOwner()` gives every copied ID its note */
        if (noteId) {
            this.addCardMark(noteId, id);
        }
        this.cardsToCopy.set(id, true);
    }

    /** Makes the copy of an ID at the clock of the task; a copy that changed marks its note. */
    private copyCard(id: string, nowMs: number, isNamed: boolean) {
        const copy = toShownValues(id, nowMs);
        const owner = copy?.noteId ?? this.ownerById.get(id);
        if ((isNamed || !isSameCopy(this.cards.get(id) ?? null, copy)) && owner) {
            this.addCardMark(owner, id);
        }
        const hasCard = store.getGenerations(id).some((row) => readCardEntry(row) !== null);
        if (hasCard) {
            this.cards.set(id, copy);
        } else {
            this.cards.delete(id);
            this.ownerById.delete(id);
            this.idsByHash.delete(getIdHash(id));
        }
    }

    private setOwner(id: string, noteId: string) {
        this.ownerById.set(id, noteId);
        this.idsByHash.set(getIdHash(id), id);
    }

    private addCardMark(noteId: string, id: string) {
        let ids = this.cardMarks.get(noteId);
        if (!ids) {
            ids = new Set();
            this.cardMarks.set(noteId, ids);
        }
        ids.add(id);
    }

    /** Records every cyclic group that the walk of the task met, and drops those that went. */
    private recordGroups() {
        for (const members of listWalkGroups(this.pass)) {
            const key = [ ...members ].sort(compareText).join(" ");
            this.dropGroup(key);
            const inputs = collectWalkInputs(members);
            this.groups.set(key, { members, inputs });
            for (const input of inputs) {
                addToSetMap(this.groupsByInput, input, key);
            }
            for (const member of members) {
                addToSetMap(this.groupsByMember, member, key);
            }
        }
        for (const noteId of this.wholeReads) {
            if (isOnNoGroup(this.pass, noteId)) {
                for (const key of [ ...this.groupsByMember.get(noteId) ?? [] ]) {
                    this.dropGroup(key);
                }
            }
        }
        this.wholeReads = [];
    }

    private dropGroup(key: string) {
        const group = this.groups.get(key);
        if (!group) {
            return;
        }
        this.groups.delete(key);
        for (const input of group.inputs) {
            removeFromSetMap(this.groupsByInput, input, key);
        }
        for (const member of group.members) {
            removeFromSetMap(this.groupsByMember, member, key);
        }
    }

    /** The members of every cyclic group that a note feeds. */
    private getGroupMembersFed(noteId: string) {
        const members: string[] = [];
        for (const key of this.groupsByInput.get(noteId) ?? []) {
            /* v8 ignore next -- `recordGroups()` and `dropGroup()` keep both maps together */
            members.push(...this.groups.get(key)?.members ?? []);
        }
        return members;
    }

    /** The normalized title of a note, `""` for one that is protected without a session. */
    private getTitle(note: BNote) {
        const { noteId, title, isProtected } = note;
        const known = this.titles.get(noteId);
        if (!isProtected && known?.title === title) {
            return known.normalized;
        }
        const normalized = note.isContentAvailable() ? normalize(title) : "";
        /* v8 ignore next 3 -- the list reads the titles of the notes in `turn.notes` */
        if (this.byNote.has(noteId)) {
            this.titles.set(noteId, isProtected ? null : { title, normalized });
        }
        return normalized;
    }

    private makeTurn(nowMs: number): IndexTurn {
        return {
            nowMs,
            zone: this.settings.zone,
            allDayTime: this.settings.allDayTime,
            definitionSettings: this.settings.definitions,
            pass: this.pass,
            notes: this.byNote,
            getRevision: () => this.getRevision(),
            getCardsValidUntilMs: () => this.cardsStamp?.validUntilMs ?? null,
            getTitle: (note) => this.getTitle(note),
            /* v8 ignore next 3 -- the list reads the definitions of the notes in `turn.notes` */
            readDefinitions: (noteId, list, entries) => readSourceDefinitions(noteId, list,
                this.settings.definitions, entries.map(toLocator),
                { pass: this.pass, kept: toKept(this.byNote.get(noteId) ?? entries, true) }),
            readEntry: (definition, isOff) => this.readEntryAt(definition, isOff, nowMs),
            readWhole: (noteIds) => {
                for (const noteId of noteIds) {
                    this.readNote(noteId, true, nowMs);
                }
            }
        };
    }

}

/**
 * Goes through a set of notes that leave it once they are read. It keeps one iterator, as each new
 * one first steps over every note that has left. A note that stays comes again after the others.
 */
class SetWalk {

    private iterator: Iterator<string>;

    constructor(private readonly noteIds: Set<string>) {
        this.iterator = noteIds.values();
    }

    /** The next note, or `undefined` for an empty set. */
    next(): string | undefined {
        let step = this.iterator.next();
        if (step.done) {
            this.iterator = this.noteIds.values();
            step = this.iterator.next();
        }
        return step.done ? undefined : step.value;
    }

}

let current: ReminderIndex | null = null;
let createIndex: (() => ReminderIndex) | null = null;

/** The index of this backend, created at the first query with the factory that is set. */
export function getReminderIndex(): ReminderIndex {
    if (!current) {
        /* v8 ignore next 3 -- `initializeCore()` sets the factory before any query */
        if (!createIndex) {
            throw new Error("The reminder index has no factory.");
        }
        current = createIndex();
    }
    return current;
}

/** The index that exists, or `null` before the first query. */
export function findReminderIndex() {
    return current;
}

/** Puts another index in place, as the harness does for each instance. */
export function setReminderIndex(replacement: ReminderIndex | null) {
    current = replacement;
}

/** Sets how the first query creates the index of this backend. `initReminders()` sets it. */
export function setReminderIndexFactory(factory: () => ReminderIndex) {
    createIndex = factory;
}

/**
 * A hash of the rows of a note's walk that its reminders depend on: the name, the type, the
 * owner, the ID, the value and the date of each row whose name the reader reads, in the order of
 * the walk. The `calendar:` aliases count only as the walk's own labels give them.
 */
export function getSourceHash(list: ReminderRow[]): number {
    const aliases = new Set<string>();
    for (const { attribute } of list) {
        if (attribute.type === "label" && CALENDAR_ALIASES.has(attribute.name) && attribute.value) {
            aliases.add(attribute.value);
        }
    }
    let hash = FNV1A_OFFSET_BASIS;
    for (const { attribute, sinceMs } of list) {
        const { type, name } = attribute;
        if (!isFixedReadName(type, name) && !(type === "label" && aliases.has(name))) {
            continue;
        }
        hash = fnv1aUpdate(hash, `${type}\u0000${name}\u0000${attribute.noteId}\u0000`
            + `${attribute.attributeId}\u0000${attribute.value}\u0000${sinceMs}\u0001`);
    }
    return hash;
}

/** Whether an index entry has a flag: the edge of the end, the longhand, both, or off. */
export function hasFlag(entry: Pick<IndexedReminder, "flags">,
    flag: "end" | "longhand" | "both" | "off") {
    const bits = { end: FLAG_END, longhand: FLAG_LONGHAND, both: FLAG_BOTH, off: FLAG_OFF };
    return (entry.flags & bits[flag]) !== 0;
}

const CALENDAR_ALIASES = new Set(REMINDER_CLASSES.flatMap(({ renameLabels }) => renameLabels));

function readSettings(): IndexSettings {
    const definitions = readDefinitionSettings();
    return {
        definitions,
        zone: getReminderZone(definitions.zone),
        allDayTime: readAllDayTime(definitions.allDayTime)
    };
}

function isTemplateRelationName(name: string | undefined) {
    return name === "template" || name === "inherit";
}

function readSearchNotes() {
    const noteIds = new Set<string>();
    for (const note of Object.values(becca.notes)) {
        if (note.type === "search") {
            noteIds.add(note.noteId);
        }
    }
    return noteIds;
}

function toIndexed(
    definition: ReminderDefinition, id: string, sourceId: string | null,
    reading: ReminderListReading, sourceHash: number, isOff: boolean
): IndexedReminder {
    const { schedule } = definition;
    const isBoth = definition.hasStartNotification && definition.hasEndNotification;
    return {
        id,
        reminderClass: definition.reminderClass,
        noteId: definition.noteId,
        status: reading.status,
        timeMs: reading.timeMs,
        validUntilMs: reading.validUntilMs ?? Infinity,
        searchText: normalize(definition.description?.trim() ?? ""),
        sourceId,
        sourceHash,
        lastOccurrence: schedule.rule && schedule.rule.count !== null
            ? schedule.lastOccurrence
            : null,
        flags: (definition.edge === "end" ? FLAG_END : 0)
            | (definition.shorthandAttributeId === null ? FLAG_LONGHAND : 0)
            | (isBoth ? FLAG_BOTH : 0)
            | (isOff ? FLAG_OFF : 0)
    };
}

function toLocator(entry: IndexedReminder): ReminderLocator {
    return {
        id: entry.id,
        reminderClass: entry.reminderClass,
        sourceId: entry.sourceId,
        isLonghand: (entry.flags & FLAG_LONGHAND) !== 0,
        isOff: (entry.flags & FLAG_OFF) !== 0
    };
}

function toKept(entries: readonly IndexedReminder[], isSameSource: boolean): KeptLastOccurrences {
    const kept: KeptLastOccurrence[] = [];
    for (const entry of entries) {
        if (entry.lastOccurrence !== null) {
            kept.push({
                id: entry.id, reminderClass: entry.reminderClass, sourceId: entry.sourceId,
                isLonghand: (entry.flags & FLAG_LONGHAND) !== 0,
                lastOccurrence: entry.lastOccurrence
            });
        }
    }
    return { isSameSource, entries: kept };
}

function isSameEntry(a: IndexedReminder, b: IndexedReminder) {
    return a.id === b.id && a.status === b.status && a.timeMs === b.timeMs
        && a.validUntilMs === b.validUntilMs && a.searchText === b.searchText
        && a.sourceId === b.sourceId && a.sourceHash === b.sourceHash && a.flags === b.flags
        && a.lastOccurrence === b.lastOccurrence;
}

function toShownValues(id: string, nowMs: number): ShownCardValues | null {
    const shown = findShownCard(id, nowMs);
    return shown
        ? { notificationId: shown.row.notificationId, noteId: shown.noteId,
            raisedAtMs: shown.raisedAtMs, tag: shown.tag }
        : null;
}

function isSameCopy(a: ShownCardValues | null, b: ShownCardValues | null) {
    if (!a || !b) {
        return a === b;
    }
    return a.notificationId === b.notificationId && a.noteId === b.noteId
        && JSON.stringify(a.tag) === JSON.stringify(b.tag);
}

/** Whether the clock is in the view that a copy of every ID started in. */
function isInView(recopy: Recopy | null, nowMs: number) {
    return !!recopy && nowMs >= recopy.fromMs
        && (recopy.untilMs === null || nowMs < recopy.untilMs);
}

function minOf(a: number | null, b: number | null) {
    if (a === null) {
        return b;
    }
    return b === null ? a : Math.min(a, b);
}

function addToSetMap(map: Map<string, Set<string>>, key: string, value: string) {
    let set = map.get(key);
    if (!set) {
        set = new Set();
        map.set(key, set);
    }
    set.add(value);
}

function removeFromSetMap(map: Map<string, Set<string>>, key: string, value: string) {
    const set = map.get(key);
    set?.delete(value);
    if (set?.size === 0) {
        map.delete(key);
    }
}
