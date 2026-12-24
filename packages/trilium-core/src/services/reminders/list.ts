/**
 * @module
 *
 * The list of reminders (M0 plan 3.5): the query of `POST /api/reminders/list` over the index. In
 * the last task of its turn, at that task's clock, the query takes the subtree, the search and the
 * period, counts every entry in one pass and keeps its page in a heap of `limit` entries. Then it
 * builds the entries of the page from their sources, and reads again a note whose entries differ
 * from the index before it answers.
 */

import { compareText, isPlainObject } from "@triliumnext/commons";
import {
    parseReminderDefinition,
    type ReminderListEntry,
    type ReminderListPage,
    type ReminderListStatus,
    readReminderSearch
} from "@triliumnext/commons/src/lib/reminders/api.js";
import { formatLocalDateTime } from "@triliumnext/commons/src/lib/reminders/local_time.js";

import becca from "../../becca/becca.js";
import type BNote from "../../becca/entities/bnote.js";
import { captureActor } from "../context.js";
import hoistedNoteService from "../hoisted_note.js";
import { getLog } from "../log.js";
import {
    formatUtcDateTime, getNotificationId, parseUtcDateTime
} from "../notifications/model.js";
import { canReadNotification, getReader, type Reader } from "../notifications/recipients.js";
import { type DateRange, parseDatePeriod } from "../search/services/date_range.js";
import { ReminderApiError, toReminderInfo } from "./api.js";
import { type ReminderDefinition, walkReminderNote } from "./definitions.js";
import { isReminderCategoryOff } from "./index.js";
import {
    getReminderIndex,
    getSourceHash,
    hasFlag,
    type IndexedReminder,
    type IndexTurn
} from "./reminder_index.js";
import { isReminderCardId, type ReminderListReading } from "./status.js";

/** The entries of a page without `limit`, and the most that a request takes. */
export const LIST_LIMIT_DEFAULT = 100;
export const LIST_LIMIT_MAX = 500;
const STATUSES: ReminderListStatus[] = [ "upcoming", "overdue", "dismissed", "off" ];
/** The passes that a page repairs before a difference answers `internal`. */
const MAX_REPAIRS = 2;

/** A request of the list, checked, with its subtree resolved. */
export interface ReminderListQuery {
    /** `null` for every status. */
    statuses: Set<ReminderListStatus> | null;
    words: string[];
    ancestorNoteId: string;
    isBackward: boolean;
    cursor: { timeMs: number; id: string } | null;
    anchorMs: number | null;
    /** The period whose start is the anchor, in place of `anchorMs`. */
    anchorPeriod: DateRange | null;
    anchorId: string | null;
    period: DateRange | null;
    limit: number;
}

/** The entries that a pass selects, before the page builds them. */
interface Selection {
    entries: IndexedReminder[];
    hasMore: boolean;
    anchorMs: number;
    counts: Record<ReminderListStatus, number>;
    validUntilMs: number;
}

/**
 * The page of the list that a request asks for. The hoisted note is read before the first wait,
 * while the context of the route holds it.
 *
 * @throws ReminderApiError `invalid-input` for a body of another form, `note-not-found` for an
 *     ancestor that Becca lacks when the turn comes.
 */
export async function queryReminderList(body: unknown): Promise<ReminderListPage> {
    const query = readListQuery(body, hoistedNoteService.getHoistedNoteId());
    const runAsCaller = captureActor();
    // The turn reads the index for the instance, so what the caller can see is read apart.
    return await getReminderIndex().query((turn) => {
        const page = selectPage(turn, query, runAsCaller(() => becca.notes));
        return { ...page, entries: withoutCardsOfOthers(page.entries, runAsCaller(getReader)) };
    });
}

/** Leaves out the card of an entry that waits for the answer of another user. */
function withoutCardsOfOthers(entries: ReminderListEntry[], reader: Reader | null) {
    return entries.map((entry) => {
        const { card, ...rest } = entry;
        return card && !canReadNotification(findNotificationId(card), reader) ? rest : entry;
    });
}

function findNotificationId({ id, raisedAt }: NonNullable<ReminderListEntry["card"]>) {
    /* v8 ignore next -- a card has the date of its stored notification */
    return getNotificationId(id, parseUtcDateTime(raisedAt) ?? 0);
}

/** A request of the list, checked; `invalid-input` for a field of another form. */
export function readListQuery(body: unknown, hoistedNoteId: string): ReminderListQuery {
    const fields = body ?? {};
    if (!isPlainObject(fields)) {
        throw new ReminderApiError("invalid-input");
    }
    const { statuses, search, ancestorNoteId, ignoreHoistedNote, direction, cursor, anchor,
        anchorId, period, limit } = fields;

    if (statuses !== undefined && !(Array.isArray(statuses)
        && statuses.every((status) => STATUSES.includes(status as ReminderListStatus)))) {
        throw new ReminderApiError("invalid-input");
    }
    const words = search === undefined
        ? []
        : typeof search === "string" ? readReminderSearch(search) : null;
    const isOptionalText = (value: unknown) => value === undefined || typeof value === "string";
    if (!words || !isOptionalText(ancestorNoteId)
        || !(ignoreHoistedNote === undefined || typeof ignoreHoistedNote === "boolean")
        || !(direction === undefined || direction === "forward" || direction === "backward")) {
        throw new ReminderApiError("invalid-input");
    }
    const checkedLimit = limit === undefined ? LIST_LIMIT_DEFAULT : limit;
    if (typeof checkedLimit !== "number" || !Number.isInteger(checkedLimit)
        || checkedLimit < 1 || checkedLimit > LIST_LIMIT_MAX) {
        throw new ReminderApiError("invalid-input");
    }

    const anchorMs = parseListTime(anchor);
    const anchorPeriod = readPeriod(anchor);
    const periodRange = readPeriod(period);
    if ((anchor !== undefined && anchorMs === null && anchorPeriod === null)
        || (anchorId !== undefined && (anchorMs === null || !isListEntryId(anchorId)))
        || (period !== undefined && periodRange === null)) {
        throw new ReminderApiError("invalid-input");
    }
    return {
        statuses: statuses === undefined ? null : new Set(statuses as ReminderListStatus[]),
        words,
        ancestorNoteId: typeof ancestorNoteId === "string"
            ? ancestorNoteId
            : ignoreHoistedNote ? "root" : hoistedNoteId,
        isBackward: direction === "backward",
        cursor: readCursor(cursor),
        anchorMs,
        anchorPeriod,
        anchorId: typeof anchorId === "string" ? anchorId : null,
        period: periodRange,
        limit: checkedLimit
    };
}

/**
 * A time in the form that `formatUtcDateTime()` writes, with a year of four digits or a signed
 * year of six, and a date that exists; `null` for anything else.
 */
export function parseListTime(value: unknown): number | null {
    if (typeof value !== "string") {
        return null;
    }
    const timeMs = Date.parse(value.replace(" ", "T"));
    return Number.isFinite(timeMs) && formatUtcDateTime(timeMs) === value ? timeMs : null;
}

function readPeriod(value: unknown) {
    return typeof value === "string" ? parseDatePeriod(value) : null;
}

/** Whether an ID is one of an entry: a notification ID, or `off:` and a definition. */
export function isListEntryId(value: unknown): value is string {
    return typeof value === "string" && (isReminderCardId(value)
        || (value.startsWith("off:") && parseReminderDefinition(value.substring(4)) !== null));
}

/** The page at the clock of the turn, checked against its notes, which a difference reads again. */
function selectPage(
    turn: IndexTurn, query: ReminderListQuery, visibleNotes: Record<string, BNote>
): ReminderListPage {
    for (let repairs = 0; ; repairs++) {
        const selection = select(turn, query, visibleNotes);
        const { entries, differing } = buildEntries(turn, selection.entries);
        if (differing.length === 0) {
            return toPage(turn, selection, entries);
        }
        if (repairs === MAX_REPAIRS) {
            getLog().error("Reminders: the page of the list differs from its notes again: "
                + `${differing.join(", ")}: internal.`);
            throw new Error("The page of the list differs from its notes.");
        }
        turn.readWhole(differing);
    }
}

/**
 * One pass over the index: the entries of the subtree and the period that the search keeps, their
 * counts by status, and the page in a heap of the nearest entries. The earliest validity takes in
 * the entries outside the period, as the clock can move one into it. Entries of notes missing from
 * `visibleNotes` count nowhere.
 */
function select(
    turn: IndexTurn, query: ReminderListQuery, visibleNotes: Record<string, BNote>
): Selection {
    const { ancestorNoteId, words, statuses, isBackward, limit } = query;
    if (ancestorNoteId !== "root" && !visibleNotes[ancestorNoteId]) {
        throw new ReminderApiError("note-not-found");
    }
    const anchorMs = query.anchorMs ?? toInstants(turn, query.anchorPeriod)?.fromMs ?? turn.nowMs;
    const isInDirection = getDirectionTest(query, anchorMs);
    const period = toInstants(turn, query.period);
    const heap = new NearestHeap(limit, isBackward);
    const counts: Record<ReminderListStatus, number> = { upcoming: 0, overdue: 0, dismissed: 0,
        off: 0 };
    let validUntilMs = turn.getCardsValidUntilMs() ?? Infinity;
    let inDirection = 0;

    for (const [ noteId, entries ] of turn.notes) {
        const note = visibleNotes[noteId];
        if (!note || (ancestorNoteId !== "root" && noteId !== ancestorNoteId
            && !note.hasAncestor(ancestorNoteId))) {
            continue;
        }
        const titleHits = words.length > 0 ? new TitleHits(turn.getTitle(note), words) : null;
        for (const entry of entries) {
            if (titleHits && !titleHits.matches(entry.searchText)) {
                continue;
            }
            validUntilMs = Math.min(validUntilMs, entry.validUntilMs);
            if (entry.status === null
                || (period && (entry.timeMs < period.fromMs || entry.timeMs >= period.untilMs))) {
                continue;
            }
            counts[entry.status]++;
            if ((statuses === null || statuses.has(entry.status)) && isInDirection(entry)) {
                inDirection++;
                heap.offer(entry);
            }
        }
    }
    return {
        entries: heap.toSorted(), hasMore: inDirection > limit, anchorMs, counts, validUntilMs
    };
}

/** A period as instants, `untilMs` excluded. `null` without a zone, when the list is empty. */
function toInstants({ zone }: IndexTurn, period: DateRange | null) {
    return zone && period
        ? { fromMs: zone.toInstant(period.from), untilMs: zone.toInstant(period.to + 1) }
        : null;
}

/**
 * The entries of a page built from their sources at the clock of the turn, and the notes whose
 * source hash, source or reading differs from the index.
 */
function buildEntries(turn: IndexTurn, selected: IndexedReminder[]) {
    const byNote = new Map<string, IndexedReminder[]>();
    for (const entry of selected) {
        byNote.set(entry.noteId, [ ...byNote.get(entry.noteId) ?? [], entry ]);
    }
    const built = new Map<string, ReminderListEntry>();
    const differing: string[] = [];
    for (const [ noteId, entries ] of byNote) {
        const list = walkReminderNote(noteId, turn.pass);
        /* v8 ignore next -- the page selects its entries from `turn.notes` */
        const indexed = turn.notes.get(noteId) ?? [];
        if (typeof list === "string" || indexed[0]?.sourceHash !== getSourceHash(list)) {
            differing.push(noteId);
            continue;
        }
        const definitions = turn.readDefinitions(noteId, list, entries);
        for (const entry of entries) {
            const definition = definitions.get(entry.id);
            const reading = definition ? turn.readEntry(definition, hasFlag(entry, "off")) : null;
            if (!definition || !reading || reading.status !== entry.status
                || reading.timeMs !== entry.timeMs) {
                differing.push(noteId);
                break;
            }
            built.set(entry.id, toListEntry(entry, definition, reading, indexed));
        }
    }
    const entries = selected.map(({ id }) => built.get(id)).filter((entry) => entry !== undefined);
    return { entries, differing };
}

function toListEntry(
    entry: IndexedReminder, definition: ReminderDefinition, reading: ReminderListReading,
    indexed: readonly IndexedReminder[]
): ReminderListEntry {
    const { status } = entry;
    /* v8 ignore next 3 -- the heap takes entries with a status alone */
    if (status === null) {
        throw new Error("An entry of the page has no status.");
    }
    const result: ReminderListEntry = {
        id: entry.id,
        noteId: entry.noteId,
        status,
        time: formatUtcDateTime(reading.timeMs),
        occurrence: formatLocalDateTime(reading.occurrence, !definition.schedule.isAllDay),
        hasBothNotifications: hasFlag(entry, "both"),
        reminder: toReminderInfo(definition)
    };
    if (reading.snoozedUntilMs !== null) {
        result.snoozedUntil = formatUtcDateTime(reading.snoozedUntilMs);
    }
    if (reading.card) {
        result.card = { id: entry.id, raisedAt: formatUtcDateTime(reading.card.raisedAtMs) };
    }
    if (definition.shorthandAttributeId !== null) {
        result.attributeId = definition.shorthandAttributeId;
    }
    if (definition.group) {
        result.group = definition.group;
    }
    const otherEdge = hasFlag(entry, "both") ? findOtherEdge(entry, indexed) : null;
    if (otherEdge?.status) {
        result.otherEdge = {
            id: otherEdge.id, time: formatUtcDateTime(otherEdge.timeMs), status: otherEdge.status
        };
    }
    return result;
}

/**
 * The entry about the other end of the same source, the first in the order of the list, among
 * those with a status.
 */
function findOtherEdge(entry: IndexedReminder, indexed: readonly IndexedReminder[]) {
    const isLonghand = hasFlag(entry, "longhand");
    const isEnd = hasFlag(entry, "end");
    let found: IndexedReminder | null = null;
    for (const other of indexed) {
        const isSameSource = isLonghand
            ? hasFlag(other, "longhand") && !hasFlag(other, "off")
            : !hasFlag(other, "longhand") && other.sourceId === entry.sourceId;
        if (other.status !== null && isSameSource && hasFlag(other, "end") !== isEnd) {
            /* v8 ignore next 3 -- a source gives one entry about each end */
            if (found && compareEntries(other, found) >= 0) {
                continue;
            }
            found = other;
        }
    }
    return found;
}

function toPage(
    turn: IndexTurn, selection: Selection, entries: ReminderListEntry[]
): ReminderListPage {
    const page: ReminderListPage = {
        entries,
        hasMore: selection.hasMore,
        anchor: formatUtcDateTime(selection.anchorMs),
        counts: selection.counts,
        revision: turn.getRevision(),
        evaluatedAt: formatUtcDateTime(turn.nowMs),
        isCategoryOff: isReminderCategoryOff()
    };
    if (Number.isFinite(selection.validUntilMs)) {
        page.validUntil = formatUtcDateTime(selection.validUntilMs);
    }
    if (turn.zone) {
        page.zone = turn.definitionSettings.zone;
    }
    return page;
}

/** Whether an entry lies in the direction of the page: from its cursor, or from its anchor. */
function getDirectionTest(query: ReminderListQuery, anchorMs: number) {
    const { cursor, anchorId, isBackward } = query;
    if (cursor) {
        return (entry: IndexedReminder) => {
            const order = compareToPlace(entry, cursor.timeMs, cursor.id);
            return isBackward ? order < 0 : order > 0;
        };
    }
    if (anchorId !== null) {
        return (entry: IndexedReminder) => {
            const order = compareToPlace(entry, anchorMs, anchorId);
            return isBackward ? order < 0 : order >= 0;
        };
    }
    return (entry: IndexedReminder) =>
        isBackward ? entry.timeMs < anchorMs : entry.timeMs >= anchorMs;
}

function compareToPlace(entry: IndexedReminder, timeMs: number, id: string) {
    return entry.timeMs - timeMs || compareText(entry.id, id);
}

function compareEntries(a: IndexedReminder, b: IndexedReminder) {
    return compareToPlace(a, b.timeMs, b.id);
}

function readCursor(cursor: unknown) {
    if (cursor === undefined) {
        return null;
    }
    const { time, id } = isPlainObject(cursor) ? cursor : {};
    const timeMs = parseListTime(time);
    if (timeMs === null || !isListEntryId(id)) {
        throw new ReminderApiError("invalid-input");
    }
    return { timeMs, id };
}

/**
 * Whether each word of a search occurs in the title or in the description of an entry, tested in
 * order. The result of a word in the title is computed once and serves every entry of the note.
 */
class TitleHits {

    private readonly hits: (boolean | undefined)[];

    constructor(private readonly title: string, private readonly words: string[]) {
        this.hits = new Array(words.length);
    }

    matches(searchText: string) {
        for (const [ index, word ] of this.words.entries()) {
            this.hits[index] ??= this.title.includes(word);
            if (!this.hits[index] && !searchText.includes(word)) {
                return false;
            }
        }
        return true;
    }

}

/** The `limit` entries nearest to the place of a page, in a binary heap, the farthest on top. */
class NearestHeap {

    private readonly heap: IndexedReminder[] = [];

    constructor(private readonly limit: number, private readonly isBackward: boolean) {}

    offer(entry: IndexedReminder) {
        if (this.heap.length < this.limit) {
            this.heap.push(entry);
            this.siftUp(this.heap.length - 1);
        } else if (this.isNearer(entry, this.heap[0])) {
            this.heap[0] = entry;
            this.siftDown(0);
        }
    }

    toSorted() {
        return [ ...this.heap ].sort(compareEntries);
    }

    /** Forward, the earlier entry is nearer; backward, the later one. */
    private isNearer(a: IndexedReminder, b: IndexedReminder) {
        const order = compareEntries(a, b);
        return this.isBackward ? order > 0 : order < 0;
    }

    private siftUp(start: number) {
        for (let index = start; index > 0;) {
            const parent = (index - 1) >> 1;
            if (!this.isNearer(this.heap[parent], this.heap[index])) {
                return;
            }
            [ this.heap[parent], this.heap[index] ] = [ this.heap[index], this.heap[parent] ];
            index = parent;
        }
    }

    private siftDown(start: number) {
        const { heap } = this;
        for (let index = start; ;) {
            const left = 2 * index + 1;
            const right = left + 1;
            let farthest = index;
            if (left < heap.length && this.isNearer(heap[farthest], heap[left])) {
                farthest = left;
            }
            if (right < heap.length && this.isNearer(heap[farthest], heap[right])) {
                farthest = right;
            }
            if (farthest === index) {
                return;
            }
            [ heap[farthest], heap[index] ] = [ heap[index], heap[farthest] ];
            index = farthest;
        }
    }

}
