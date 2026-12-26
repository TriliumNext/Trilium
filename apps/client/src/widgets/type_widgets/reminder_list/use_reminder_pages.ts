/**
 * @module
 *
 * The loaded entries of one query of the list of reminders: two pages around an anchor, another
 * page as the view nears an end, and a reading again around the first entry in view at a message,
 * at the time when the clock alone changes the answer, and after a write of the page. A page in a
 * hidden tab reads again once it is shown. Pages join only under one revision of the backend, so no
 * entry is in two pages or in neither.
 */

import type {
    ReminderListRequest, ReminderListStatus
} from "@triliumnext/commons/src/lib/reminders/api.js";
import type { RefObject } from "preact";
import { useSyncExternalStore } from "preact/compat";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";

import {
    getRefreshDelay, loadReminderList, type ReminderListItem, type ReminderListPageInfo
} from "../../../services/reminder_list";
import { useWhenShown } from "../../react/hooks/dom";
import { useTriliumEvent } from "../../react/hooks/events";
import type { TimelineRange } from "../../react/Timeline";
import { findNowIndex } from "./timeline_model";

/** The most entries of a page. */
export const PAGE_LIMIT = 100;
/** How near an end of the loaded entries the view asks for the next page, in items. */
export const PAGE_MARGIN = 20;
/** How many times a load that ends on _Now_ loads again when its entries miss the clock. */
export const CLOCK_RETRIES = 2;
export const RETRY_FIRST_MS = 1000;
export const RETRY_MAX_MS = 60_000;
/** The least time from the answer of a reading to a reading of the timer. */
export const TIMER_GAP_MS = 1000;

/** What the list loads: the statuses, the words and the subtree. */
export interface ReminderQuery {
    /** All four statuses without it. */
    statuses?: ReminderListStatus[];
    search?: string;
    ancestorNoteId: string;
}

/** A place to load around: a time and the ID of the entry there. */
export interface ReminderAnchor {
    timeMs: number;
    id: string;
}

/** A day (`YYYY-MM-DD`), month (`YYYY-MM`) or year (`YYYY`) to load around the start of. */
export interface ReminderPeriod {
    period: string;
}

/** The items in view, with the entry first in view, or `null` for _Now_ or no entry. */
export interface ReminderViewRange extends TimelineRange {
    firstEntry: ReminderAnchor | null;
}

/**
 * Why the loaded entries were last replaced: a load that ends on _Now_, one that ends on the start
 * of a period, a jump, or a reading.
 */
export type ReminderReplacement =
    | { kind: "clock" }
    | { kind: "period"; period: string }
    | { kind: "target"; anchor: ReminderAnchor }
    | { kind: "reading" };

export interface ReminderPagesState {
    /** `loading` until the first load of the query fits, `failed` when it is refused. */
    phase: "loading" | "ready" | "failed";
    entries: ReminderListItem[];
    hasMoreBefore: boolean;
    hasMoreAfter: boolean;
    /** The counts of the last page, kept while a new query loads; `null` before the first. */
    counts: Record<ReminderListStatus, number> | null;
    zone: string | undefined;
    isCategoryOff: boolean;
    /** Counts the replacements of the entries; `replacement` tells why the last one came. */
    serial: number;
    replacement: ReminderReplacement;
    /** The first entry of the forward page of the last replacement. */
    forwardStartId: string | null;
}

export interface ReminderPagesDependencies {
    load(request: ReminderListRequest, signal: AbortSignal): Promise<ReminderListPageInfo>;
    getRefreshDelay(page: ReminderListPageInfo): number | null;
    /** Runs the last callback that it got once the page is shown, at once while it is. */
    whenShown(callback: () => void): void;
}

/** A load that replaces the entries, with its tries so far. */
interface Reading {
    replacement: ReminderReplacement;
    clockRetries: number;
    mismatches: number;
}

type Direction = "backward" | "forward";

type Timer = ReturnType<typeof setTimeout>;

const INITIAL_STATE: ReminderPagesState = {
    phase: "loading",
    entries: [],
    hasMoreBefore: false,
    hasMoreAfter: false,
    counts: null,
    zone: undefined,
    isCategoryOff: false,
    serial: 0,
    replacement: { kind: "clock" },
    forwardStartId: null
};

/**
 * The entries of the list of reminders and the loads behind them, outside Preact so that a spec
 * drives it on fake timers. `useReminderPages()` binds it to a page.
 */
export class ReminderPages {

    private state = INITIAL_STATE;
    private readonly listeners = new Set<() => void>();
    private query: ReminderQuery | null = null;
    private queryKey: string | null | undefined = undefined;
    /** The first load of the query, which a retry and a reading before any view repeat. */
    private firstReplacement: ReminderReplacement = { kind: "clock" };
    /** The number of the current reading; an answer of an earlier one is dropped. */
    private loadSerial = 0;
    private reading: { serial: number; controller: AbortController } | null = null;
    private isReadingQueued = false;
    /** The reading that waits for its retry, which a message or the timer starts at once. */
    private pendingReading: Reading | null = null;
    private readingRetryTimer: Timer | null = null;
    private readonly pageLoads: Partial<Record<Direction, AbortController>> = {};
    private readonly pageRetryTimers: Partial<Record<Direction, Timer>> = {};
    private retryDelayMs = 0;
    private refreshTimer: Timer | null = null;
    private revision: string | null = null;
    /** The pages behind the loaded entries, which set the timer. */
    private pages: ReminderListPageInfo[] = [];
    private range: ReminderViewRange | null = null;
    /** The last page received, whose clock the page reads. */
    private clockPage: ReminderListPageInfo | null = null;
    private lastReadingAnsweredAt = -Infinity;
    private isStopped = false;

    constructor(private readonly deps: ReminderPagesDependencies) {}

    readonly subscribe = (listener: () => void) => {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    };

    readonly getState = () => this.state;

    /**
     * The backend's clock: `evaluatedAtMs` of the last answer plus the time since it came, and
     * the browser's clock before any answer.
     */
    readonly readClock = () => {
        const page = this.clockPage;
        return page ? page.evaluatedAtMs + (performance.now() - page.receivedAtMs) : Date.now();
    };

    /**
     * Loads a new query from the clock, or around `target`. `null`, for a search that the list
     * refuses, loads nothing. The same query again changes nothing without a `target`.
     */
    setQuery(query: ReminderQuery | null, target?: ReminderAnchor | ReminderPeriod) {
        const key = query && JSON.stringify(query);
        if (key === this.queryKey && !target) {
            return;
        }
        this.queryKey = key;
        this.query = query;
        this.firstReplacement = toReplacement(target);
        this.cancelAll();
        this.revision = null;
        this.pages = [];
        this.range = null;
        this.retryDelayMs = 0;
        this.setState({
            ...INITIAL_STATE, counts: this.state.counts, zone: this.state.zone,
            isCategoryOff: this.state.isCategoryOff, serial: this.state.serial,
            phase: query ? "loading" : "ready"
        });
        if (query) {
            this.startReading(newReading(this.firstReplacement));
        }
    }

    /** Loads around `target`, or from the clock for `null`; the entries change once it fits. */
    reanchor(target: ReminderAnchor | null) {
        if (this.query) {
            this.startReading(newReading(toReplacement(target)));
        }
    }

    /** Reads again around the first entry in view, after the page's own write. */
    reload() {
        this.requestReading();
    }

    /** Loads the query again, after its first load failed. */
    retry() {
        if (this.query) {
            this.setState({ ...this.state, phase: "loading" });
            this.startReading(newReading(this.firstReplacement));
        }
    }

    /**
     * A change of the list on the backend: `reminder-list-changed`, with the revision of the list,
     * which a reconnect does not know. The answer of a revision has every change up to it.
     */
    onMessage(revision?: string) {
        if (revision !== this.revision) {
            this.requestReading();
        }
    }

    onRangeChange(range: ReminderViewRange) {
        this.range = range;
        const { phase, hasMoreBefore, hasMoreAfter } = this.state;
        if (phase !== "ready" || this.reading) {
            return;
        }
        if (hasMoreBefore && range.firstItem <= PAGE_MARGIN) {
            this.startPage("backward");
        }
        if (hasMoreAfter && range.itemCount <= range.reachableCount
            && range.lastItem >= range.itemCount - 1 - PAGE_MARGIN) {
            this.startPage("forward");
        }
    }

    stop() {
        this.isStopped = true;
        this.cancelAll();
    }

    private requestReading() {
        this.deps.whenShown(() => this.readAgain());
    }

    /** A reading now, after the one that runs, or the reading that waits for its retry at once. */
    private readAgain() {
        if (!this.query || this.isStopped) {
            return;
        }
        if (this.reading) {
            this.isReadingQueued = true;
            return;
        }
        const pending = this.pendingReading;
        if (pending) {
            this.startReading(pending);
        } else if (this.state.phase === "failed") {
            this.retry();
        } else {
            this.startReading(newReading({ kind: "reading" }));
        }
    }

    private startReading(reading: Reading) {
        const query = this.query;
        if (!query || this.isStopped) {
            return;
        }
        this.clearReadingRetry();
        this.reading?.controller.abort();
        this.cancelPages();
        const serial = ++this.loadSerial;
        const controller = new AbortController();
        this.reading = { serial, controller };
        const anchor = this.resolveAnchor(reading.replacement);
        const request = (direction: Direction) => this.deps.load({
            ...query, direction, limit: PAGE_LIMIT, ...anchor
        }, controller.signal);
        Promise.all([ request("backward"), request("forward") ]).then(
            ([ backward, forward ]) => this.onReadingAnswer(serial, reading, backward, forward),
            (error: unknown) => {
                controller.abort();
                this.onReadingFailure(serial, reading, error);
            });
    }

    /**
     * The anchor of a reading: the period, whose start the backend reads in the reminder zone, the
     * target, the first entry in view, or the clock plus 1 ms.
     */
    private resolveAnchor(
        replacement: ReminderReplacement
    ): Pick<ReminderListRequest, "anchor" | "anchorId"> {
        const place = replacement.kind === "reading" && !this.range
            ? this.firstReplacement
            : replacement;
        if (place.kind === "period") {
            return { anchor: place.period };
        }
        const viewed = place.kind === "reading" ? this.range?.firstEntry : null;
        const entry = place.kind === "target" ? place.anchor : viewed;
        return entry
            ? { anchor: toUtcText(entry.timeMs), anchorId: entry.id }
            : { anchor: toUtcText(this.readClock() + 1) };
    }

    private onReadingAnswer(
        serial: number, reading: Reading, backward: ReminderListPageInfo,
        forward: ReminderListPageInfo
    ) {
        if (serial !== this.loadSerial || this.isStopped) {
            return;
        }
        this.reading = null;
        this.noteAnswer(backward);
        this.noteAnswer(forward);
        this.lastReadingAnsweredAt = performance.now();
        if (backward.revision !== forward.revision) {
            reading.mismatches++;
            this.retryReading(reading, reading.mismatches > 1);
            return;
        }

        const entries = [ ...backward.entries, ...forward.entries ];
        const ends = { hasMoreBefore: backward.hasMore, hasMoreAfter: forward.hasMore };
        if (reading.replacement.kind === "clock" && reading.clockRetries < CLOCK_RETRIES
            && findNowIndex(entries, this.readClock(), ends) === null) {
            reading.clockRetries++;
            this.startReading(reading);
            return;
        }

        this.retryDelayMs = 0;
        this.revision = forward.revision;
        this.pages = [ backward, forward ];
        this.setState({
            phase: "ready", entries, ...ends, counts: forward.counts, zone: forward.zone,
            isCategoryOff: forward.isCategoryOff, serial: this.state.serial + 1,
            replacement: reading.replacement, forwardStartId: forward.entries[0]?.id ?? null
        });
        this.armTimer();
        if (this.isReadingQueued) {
            this.isReadingQueued = false;
            this.startReading(newReading({ kind: "reading" }));
        }
    }

    private onReadingFailure(serial: number, reading: Reading, error: unknown) {
        if (serial !== this.loadSerial || this.isStopped || isAbort(error)) {
            return;
        }
        this.reading = null;
        if (this.state.phase !== "ready") {
            this.setState({ ...this.state, phase: "failed" });
            this.isReadingQueued = false;
            return;
        }
        this.retryReading(reading, true);
    }

    /**
     * Starts a reading again: at once, or after the next delay of a retry unless a message or the
     * timer asked for a reading meanwhile.
     */
    private retryReading(reading: Reading, isDelayed: boolean) {
        if (!isDelayed || this.isReadingQueued) {
            this.isReadingQueued = false;
            this.startReading(reading);
            return;
        }
        this.pendingReading = reading;
        this.readingRetryTimer = setTimeout(() => {
            this.readingRetryTimer = null;
            this.startReading(reading);
        }, this.nextRetryDelay());
    }

    private startPage(direction: Direction) {
        const query = this.query;
        const { entries } = this.state;
        const edge = direction === "backward" ? entries[0] : entries.at(-1);
        if (!query || !edge || this.pageLoads[direction] || this.pageRetryTimers[direction]) {
            return;
        }
        const serial = this.loadSerial;
        const controller = new AbortController();
        this.pageLoads[direction] = controller;
        this.deps.load({
            ...query, direction, limit: PAGE_LIMIT,
            cursor: { time: toUtcText(edge.timeMs), id: edge.id }
        }, controller.signal).then(
            (page) => this.onPageAnswer(serial, direction, page),
            (error: unknown) => this.onPageFailure(serial, direction, error));
    }

    private onPageAnswer(serial: number, direction: Direction, page: ReminderListPageInfo) {
        if (serial !== this.loadSerial || this.isStopped) {
            return;
        }
        delete this.pageLoads[direction];
        this.noteAnswer(page);
        if (page.revision !== this.revision) {
            this.requestReading();
            return;
        }
        this.retryDelayMs = 0;
        this.pages.push(page);
        const { entries } = this.state;
        this.setState(direction === "backward"
            ? { ...this.state, entries: [ ...page.entries, ...entries ],
                hasMoreBefore: page.hasMore }
            : { ...this.state, entries: [ ...entries, ...page.entries ],
                hasMoreAfter: page.hasMore });
        this.armTimer();
    }

    private onPageFailure(serial: number, direction: Direction, error: unknown) {
        if (serial !== this.loadSerial || this.isStopped || isAbort(error)) {
            return;
        }
        delete this.pageLoads[direction];
        this.pageRetryTimers[direction] = setTimeout(() => {
            delete this.pageRetryTimers[direction];
            this.startPage(direction);
        }, this.nextRetryDelay());
    }

    /** Waits for the least delay of the loaded pages, at least 1 s after a reading, then reads. */
    private armTimer() {
        if (this.refreshTimer !== null) {
            clearTimeout(this.refreshTimer);
            this.refreshTimer = null;
        }
        const delays = this.pages.map((page) => this.deps.getRefreshDelay(page))
            .filter((delay) => delay !== null);
        if (delays.length === 0) {
            return;
        }
        const gap = this.lastReadingAnsweredAt + TIMER_GAP_MS - performance.now();
        this.refreshTimer = setTimeout(() => {
            this.refreshTimer = null;
            this.requestReading();
        }, Math.max(Math.min(...delays), gap));
    }

    private noteAnswer(page: ReminderListPageInfo) {
        if (!this.clockPage || page.receivedAtMs >= this.clockPage.receivedAtMs) {
            this.clockPage = page;
        }
    }

    private nextRetryDelay() {
        this.retryDelayMs = this.retryDelayMs === 0
            ? RETRY_FIRST_MS
            : Math.min(this.retryDelayMs * 2, RETRY_MAX_MS);
        return this.retryDelayMs;
    }

    private clearReadingRetry() {
        if (this.readingRetryTimer !== null) {
            clearTimeout(this.readingRetryTimer);
            this.readingRetryTimer = null;
        }
        this.pendingReading = null;
    }

    private cancelPages() {
        for (const direction of [ "backward", "forward" ] as const) {
            this.pageLoads[direction]?.abort();
            delete this.pageLoads[direction];
            const timer = this.pageRetryTimers[direction];
            if (timer !== undefined) {
                clearTimeout(timer);
                delete this.pageRetryTimers[direction];
            }
        }
    }

    private cancelAll() {
        this.loadSerial++;
        this.reading?.controller.abort();
        this.reading = null;
        this.isReadingQueued = false;
        this.clearReadingRetry();
        this.cancelPages();
        if (this.refreshTimer !== null) {
            clearTimeout(this.refreshTimer);
            this.refreshTimer = null;
        }
    }

    private setState(state: ReminderPagesState) {
        this.state = state;
        for (const listener of this.listeners) {
            listener();
        }
    }

}

/**
 * The entries of `query` and the loads behind them, with the actions of the page. A new `period`
 * loads around its start, and a later query from the clock. A message of the backend reads again
 * once the element of `pageRef` is shown, and the loads end when the page unmounts.
 */
export function useReminderPages(
    query: ReminderQuery | null, period: string | undefined, pageRef: RefObject<Element | null>
) {
    const whenShown = useWhenShown(pageRef);
    const [ pages ] = useState(() => new ReminderPages({
        load: loadReminderList, getRefreshDelay, whenShown
    }));
    const state = useSyncExternalStore(pages.subscribe, pages.getState);
    const queryKey = query && JSON.stringify(query);
    const loadedPeriod = useRef<string | undefined>(undefined);
    useEffect(() => {
        const isNewPeriod = period !== undefined && period !== loadedPeriod.current;
        loadedPeriod.current = period;
        pages.setQuery(query, isNewPeriod ? { period } : undefined);
    }, [ pages, queryKey, period ]);
    useEffect(() => () => pages.stop(), [ pages ]);
    useTriliumEvent("reminderListChanged", ({ revision }) => pages.onMessage(revision));

    return useMemo(() => ({ pages, state }), [ pages, state ]);
}

function newReading(replacement: ReminderReplacement): Reading {
    return { replacement, clockRetries: 0, mismatches: 0 };
}

function toReplacement(
    target: ReminderAnchor | ReminderPeriod | null | undefined
): ReminderReplacement {
    if (!target) {
        return { kind: "clock" };
    }
    return "period" in target
        ? { kind: "period", period: target.period }
        : { kind: "target", anchor: target };
}

/** A time as the backend writes one, such as `2027-03-16 07:00:00.000Z`. */
function toUtcText(timeMs: number) {
    return new Date(timeMs).toISOString().replace("T", " ");
}

function isAbort(error: unknown) {
    return typeof error === "object" && error !== null
        && (error as { name?: unknown }).name === "AbortError";
}
