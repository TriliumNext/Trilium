import type { ReminderListRequest } from "@triliumnext/commons/src/lib/reminders/api.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
    getRefreshDelay, MAX_TIMER_DELAY_MS, type ReminderListPageInfo
} from "../../../services/reminder_list";
import { listItem, listPage } from "../../../test/reminder_list_fixtures";
import {
    type ReminderPagesDependencies, ReminderPages, type ReminderViewRange, RETRY_FIRST_MS
} from "./use_reminder_pages";

const NOW = "2027-03-16T09:00";
const QUERY = { ancestorNoteId: "root" };

/** A request of the fake loader, which the case answers. */
interface Call {
    request: ReminderListRequest;
    signal: AbortSignal;
    resolve(page: ReminderListPageInfo): void;
    reject(error: unknown): void;
}

let calls: Call[];

beforeEach(() => {
    vi.useFakeTimers({
        now: at(NOW), toFake: [ "Date", "setTimeout", "clearTimeout", "performance" ]
    });
    calls = [];
});

afterEach(() => {
    vi.useRealTimers();
});

describe("ReminderPages", () => {
    it("loads two pages at once around the clock with the subtree, and shows both in order",
        async () => {
            const pages = create();
            pages.setQuery(QUERY);
            expect(pages.getState().phase).toBe("loading");
            expect(calls.map(({ request }) => request)).toEqual([
                { ...QUERY, direction: "backward", limit: 100, anchor: "2027-03-16 09:00:00.001Z" },
                { ...QUERY, direction: "forward", limit: 100, anchor: "2027-03-16 09:00:00.001Z" }
            ]);
            await answerReading([ listItem("a", "2027-03-16T08:00") ],
                [ listItem("b", "2027-03-16T10:00") ]);
            const state = pages.getState();
            expect([ state.phase, ids(state.entries), state.serial, state.replacement,
                state.forwardStartId, state.zone ]).toEqual([ "ready", [ "a", "b" ], 1,
                { kind: "clock" }, listItem("b", NOW).id, "Europe/Bucharest" ]);

            // The same query again loads nothing.
            pages.setQuery({ ...QUERY });
            expect(calls).toHaveLength(2);
        });

    it("asks for a page near each end, one per direction at a time and none past the cap",
        async () => {
            const pages = create();
            pages.setQuery(QUERY);
            await answerReading([ listItem("a", "2027-03-16T08:00") ],
                [ listItem("b", "2027-03-16T10:00") ], { hasMore: true });
            const range = (firstItem: number, lastItem: number, reachableCount = 60) =>
                pages.onRangeChange({ firstItem, lastItem, itemCount: 60, reachableCount,
                    firstEntry: null });

            range(21, 38);
            expect(calls).toHaveLength(2);
            range(21, 39, 50);
            expect(calls).toHaveLength(2);
            range(20, 39);
            range(20, 39);
            expect(calls.slice(2).map(({ request }) => [ request.direction, request.cursor ]))
                .toEqual([
                    [ "backward", { time: "2027-03-16 08:00:00.000Z", id: listItem("a", NOW).id } ],
                    [ "forward", { time: "2027-03-16 10:00:00.000Z", id: listItem("b", NOW).id } ]
                ]);

            calls[2].resolve(listPage([ listItem("z", "2027-03-16T07:00") ], NOW));
            calls[3].resolve(listPage([ listItem("c", "2027-03-16T11:00") ], NOW,
                { hasMore: true }));
            await flush();
            const state = pages.getState();
            expect([ ids(state.entries), state.hasMoreBefore, state.hasMoreAfter, state.serial ])
                .toEqual([ [ "z", "a", "b", "c" ], false, true, 1 ]);
        });

    it("drops two pages of different revisions and reads again, at once and then after a delay",
        async () => {
            const pages = create();
            pages.setQuery(QUERY);
            await answerReading([], [], { revision: "1" }, { revision: "2" });
            expect([ pages.getState().phase, calls.length ]).toEqual([ "loading", 4 ]);
            await answerReading([], [], { revision: "3" }, { revision: "2" });
            expect(calls).toHaveLength(4);
            vi.advanceTimersByTime(RETRY_FIRST_MS - 1);
            expect(calls).toHaveLength(4);
            vi.advanceTimersByTime(1);
            expect(calls).toHaveLength(6);
            await answerReading([], [], { revision: "3" }, { revision: "4" });
            vi.advanceTimersByTime(2 * RETRY_FIRST_MS - 1);
            expect(calls).toHaveLength(6);
            // A message reads again at once.
            pages.onMessage();
            expect(calls).toHaveLength(8);
            await answerReading([ listItem("a", "2027-03-16T08:00") ], []);
            // Still the first load, which ends on Now.
            expect([ pages.getState().phase, ids(pages.getState().entries),
                pages.getState().replacement ]).toEqual([ "ready", [ "a" ], { kind: "clock" } ]);
        });

    it("reads again around the first entry in view at a message and at reload(), one at a time, "
        + "and a page of another revision starts a reading", async () => {
        const pages = create();
        pages.setQuery(QUERY);
        await answerReading([ listItem("a", "2027-03-16T08:00") ],
            [ listItem("b", "2027-03-16T10:00") ], { hasMore: true });
        const b = listItem("b", "2027-03-16T10:00");
        pages.onRangeChange(viewRange({ timeMs: b.timeMs, id: b.id }));
        pages.onMessage();
        pages.onMessage();
        pages.reload();
        expect(calls.slice(2).map(({ request }) => [ request.direction, request.anchor,
            request.anchorId ])).toEqual([
            [ "backward", "2027-03-16 10:00:00.000Z", b.id ],
            [ "forward", "2027-03-16 10:00:00.000Z", b.id ]
        ]);
        await answerReading([], [ b ]);
        // The messages during the reading give one more reading after it.
        expect(calls).toHaveLength(6);
        expect(pages.getState().replacement).toEqual({ kind: "reading" });
        await answerReading([], [ b ], { hasMore: true }, { hasMore: true });

        // Without an entry first in view, a reading starts at the clock.
        pages.onRangeChange({ ...viewRange(null), firstItem: 0 });
        calls[6]?.resolve(listPage([], NOW, { revision: "2" }));
        await flush();
        expect(calls.slice(7).map(({ request }) => [ request.direction, request.anchorId ]))
            .toEqual([ [ "backward", undefined ], [ "forward", undefined ] ]);
    });

    it("reads nothing at a message of the revision that it shows", async () => {
        const pages = create();
        pages.setQuery(QUERY);
        await answerReading([ listItem("a", "2027-03-16T08:00") ], [], { revision: "5" });
        pages.onMessage("5");
        expect(calls).toHaveLength(2);
        pages.onMessage("6");
        expect(calls).toHaveLength(4);
        // The shown answer is still the one of the first reading.
        pages.onMessage("5");
        await answerReading([ listItem("a", "2027-03-16T08:00") ], [], { revision: "6" });
        expect(calls).toHaveLength(4);
        pages.onMessage("6");
        expect(calls).toHaveLength(4);
    });

    it("waits for the page to show before it reads again, at a message and by the timer",
        async () => {
            let isShown = true;
            const waiting: (() => void)[] = [];
            const pages = create(() => 5000, (callback) => {
                if (isShown) {
                    callback();
                } else {
                    waiting.push(callback);
                }
            });
            pages.setQuery(QUERY);
            await answerReading([], []);
            isShown = false;
            pages.onMessage();
            expect([ calls.length, waiting.length ]).toEqual([ 2, 1 ]);
            vi.advanceTimersByTime(5000);
            expect([ calls.length, waiting.length ]).toEqual([ 2, 2 ]);
            waiting[1]();
            expect(calls).toHaveLength(4);
        });

    it("reads again when the clock alone changes the answer, at least 1 s after a reading",
        async () => {
            const pages = create(getRefreshDelay);
            pages.setQuery(QUERY);
            vi.advanceTimersByTime(2000);
            // Read at 09:00:00 on the backend, changing at 09:00:05; the answers came 2 s later.
            const until = { validUntilMs: at(NOW) + 5000, receivedAtMs: 0 };
            await answerReading([], [], until, until);
            vi.advanceTimersByTime(2999);
            expect(calls).toHaveLength(2);
            vi.advanceTimersByTime(1);
            expect(calls).toHaveLength(4);

            // Due times 100 ms apart give one reading a second.
            await answerReading([], [],
                { evaluatedAtMs: at(NOW) + 5000, validUntilMs: at(NOW) + 5100 });
            vi.advanceTimersByTime(999);
            expect(calls).toHaveLength(4);
            vi.advanceTimersByTime(1);
            expect(calls).toHaveLength(6);

            await answerReading([], [], { validUntilMs: at(NOW) + 86 * 86_400_000 });
            vi.advanceTimersByTime(MAX_TIMER_DELAY_MS - 1);
            expect(calls).toHaveLength(6);
            vi.advanceTimersByTime(1);
            expect(calls).toHaveLength(8);
        });

    it("shows a failed first load, keeps the entries after a later failure and asks again",
        async () => {
            const pages = create();
            pages.setQuery(QUERY);
            calls[0].reject(new Error("timeout"));
            await flush();
            expect(pages.getState().phase).toBe("failed");
            expect(calls[1].signal.aborted).toBe(true);

            pages.retry();
            expect(pages.getState().phase).toBe("loading");
            const loaded = [ [ listItem("a", "2027-03-16T08:00") ],
                [ listItem("b", "2027-03-16T10:00") ] ];
            await answerReading(loaded[0], loaded[1], { hasMore: true });
            pages.onMessage();
            calls[4].reject(new Error("notes-changed"));
            await flush();
            expect([ pages.getState().phase, ids(pages.getState().entries) ])
                .toEqual([ "ready", [ "a", "b" ] ]);
            vi.advanceTimersByTime(RETRY_FIRST_MS);
            expect(calls).toHaveLength(8);
            calls[6].reject(new Error("internal"));
            await flush();
            vi.advanceTimersByTime(2 * RETRY_FIRST_MS - 1);
            expect(calls).toHaveLength(8);
            vi.advanceTimersByTime(1);
            expect(calls).toHaveLength(10);
            await answerReading(loaded[0], loaded[1], { hasMore: true });

            // A failed page is asked again after the delay of a first retry.
            pages.onRangeChange({ ...viewRange(null), firstItem: 0 });
            calls[10].reject(new Error("internal"));
            await flush();
            vi.advanceTimersByTime(RETRY_FIRST_MS);
            expect(calls.slice(11).map(({ request }) => request.direction)).toEqual([ "backward" ]);
        });

    it("loads nothing without a query, whatever asks for it", async () => {
        const pages = create();
        pages.setQuery(QUERY);
        await answerReading([ listItem("a", "2027-03-16T08:00") ], []);
        pages.setQuery(null);
        expect([ pages.getState().phase, pages.getState().entries ]).toEqual([ "ready", [] ]);
        pages.reanchor(null);
        pages.retry();
        pages.reload();
        pages.onMessage();
        expect(calls).toHaveLength(2);
        expect(pages.getState().phase).toBe("ready");
        pages.setQuery(QUERY);
        expect(calls).toHaveLength(4);
    });

    it("loads again after a failed first load when the reminders change", async () => {
        const pages = create();
        pages.setQuery(QUERY);
        calls[0].reject(new Error("timeout"));
        await flush();
        expect(pages.getState().phase).toBe("failed");
        pages.onMessage();
        expect([ pages.getState().phase, calls.length ]).toEqual([ "loading", 4 ]);
        await answerReading([ listItem("a", "2027-03-16T08:00") ], []);
        expect([ pages.getState().phase, ids(pages.getState().entries) ])
            .toEqual([ "ready", [ "a" ] ]);
    });

    it("drops a page of an old query, whether it arrives or fails", async () => {
        const pages = create();
        pages.setQuery(QUERY);
        await answerReading([ listItem("a", "2027-03-16T08:00") ],
            [ listItem("b", "2027-03-16T10:00") ], { hasMore: true });
        pages.onRangeChange({ firstItem: 0, lastItem: 1, itemCount: 2, reachableCount: 2,
            firstEntry: null });
        const [ backward, forward ] = calls.slice(2);
        pages.setQuery({ ...QUERY, search: "dentist" });
        expect([ backward, forward ].map(({ signal }) => signal.aborted)).toEqual([ true, true ]);
        await answerReading([], [ listItem("c", "2027-03-16T11:00") ]);
        backward.resolve(listPage([ listItem("z", "2027-03-16T07:00") ], NOW));
        forward.reject(new Error("internal"));
        await flush();
        vi.advanceTimersByTime(RETRY_FIRST_MS);
        expect(ids(pages.getState().entries)).toEqual([ "c" ]);
        expect(calls).toHaveLength(6);
    });

    it("aborts the loads of an old query and drops their answers, and every load at stop()",
        async () => {
            const pages = create(getRefreshDelay);
            pages.setQuery(QUERY);
            await answerReading([], [], { validUntilMs: at(NOW) + 5000 });
            calls = [];
            // The timer of the old query does not read the new one again.
            pages.setQuery({ ...QUERY, statuses: [ "overdue" ] });
            vi.advanceTimersByTime(5000);
            await answerReading([], []);
            expect(calls).toHaveLength(2);
            calls = [];
            pages.setQuery(QUERY);
            pages.setQuery({ ...QUERY, search: "dentist" });
            expect(calls.slice(0, 2).map(({ signal }) => signal.aborted)).toEqual([ true, true ]);
            calls[0].resolve(listPage([ listItem("old", "2027-03-16T08:00") ], NOW));
            calls[1].resolve(listPage([], NOW));
            await flush();
            expect(pages.getState().entries).toEqual([]);
            expect(calls[2].request.search).toBe("dentist");

            pages.stop();
            expect(calls.slice(2).map(({ signal }) => signal.aborted)).toEqual([ true, true ]);
            pages.onMessage();
            expect(calls).toHaveLength(4);
        });

    it("loads again at the backend's clock when a load that ends on Now misses it, twice at most",
        async () => {
            // The browser's clock is 5 minutes ahead of the backend's.
            vi.setSystemTime(at(NOW) + 300_000);
            const pages = create();
            pages.setQuery(QUERY);
            expect(calls[0].request.anchor).toBe("2027-03-16 09:05:00.001Z");
            expect(pages.readClock()).toBe(at(NOW) + 300_000);
            // The backward page ends with entries due after the backend's clock: no Now.
            const gap = [ listItem("a", "2027-03-16T09:02"), listItem("b", "2027-03-16T09:04") ];
            const later = [ listItem("c", "2027-03-16T09:10") ];
            await answerReading(gap, later, { hasMore: true }, {});
            expect(pages.readClock()).toBe(at(NOW));
            expect(calls[2].request.anchor).toBe("2027-03-16 09:00:00.001Z");
            expect(pages.getState().phase).toBe("loading");

            await answerReading(gap, later, { hasMore: true }, {});
            await answerReading(gap, later, { hasMore: true }, {});
            expect(calls).toHaveLength(6);
            expect([ pages.getState().phase, ids(pages.getState().entries) ])
                .toEqual([ "ready", [ "a", "b", "c" ] ]);
        });

    it("loads around a jump, and from the clock again for Now", async () => {
        const pages = create();
        pages.setQuery(QUERY);
        await answerReading([], [ listItem("a", "2027-03-16T10:00") ]);
        const target = listItem("t", "2027-12-31T15:00");
        pages.reanchor({ timeMs: target.timeMs, id: target.id });
        expect(calls.slice(2).map(({ request }) => [ request.anchor, request.anchorId ])).toEqual([
            [ "2027-12-31 15:00:00.000Z", target.id ], [ "2027-12-31 15:00:00.000Z", target.id ]
        ]);
        expect(ids(pages.getState().entries)).toEqual([ "a" ]);
        await answerReading([], [ target ], {}, { hasMore: true });
        expect([ ids(pages.getState().entries), pages.getState().replacement ]).toEqual([ [ "t" ],
            { kind: "target", anchor: { timeMs: target.timeMs, id: target.id } } ]);

        pages.reanchor(null);
        expect(calls[4].request.anchorId).toBeUndefined();
        await answerReading([], [ listItem("a", "2027-03-16T10:00") ]);
        expect(pages.getState().replacement).toEqual({ kind: "clock" });
    });

    it("loads around the start of a period, also after a failure, and then around the view",
        async () => {
            const pages = create();
            pages.setQuery(QUERY, { period: "2027-04" });
            const anchors = () => calls.slice(-2)
                .map(({ request }) => [ request.direction, request.anchor, request.anchorId ]);
            const atPeriod = [ [ "backward", "2027-04", undefined ],
                [ "forward", "2027-04", undefined ] ];
            expect(anchors()).toEqual(atPeriod);
            calls[0].reject(new Error("timeout"));
            await flush();
            expect(pages.getState().phase).toBe("failed");
            pages.retry();
            expect(calls).toHaveLength(4);
            expect(anchors()).toEqual(atPeriod);

            // Neither page reaches the clock, which only a load from the clock needs.
            const april = listItem("b", "2027-04-02T10:00");
            await answerReading([ listItem("a", "2027-03-20T10:00") ], [ april ],
                { hasMore: true });
            expect(calls).toHaveLength(4);
            expect([ ids(pages.getState().entries), pages.getState().replacement,
                pages.getState().forwardStartId ]).toEqual([ [ "a", "b" ],
                { kind: "period", period: "2027-04" }, april.id ]);

            pages.onRangeChange(viewRange({ timeMs: april.timeMs, id: april.id }));
            pages.onMessage();
            expect(anchors()[0]).toEqual([ "backward", "2027-04-02 10:00:00.000Z", april.id ]);

            // A new query loads from the clock, and a failure of it too.
            pages.setQuery({ ...QUERY, search: "dentist" });
            const fromClock = [ "backward", "2027-03-16 09:00:00.001Z", undefined ];
            expect(anchors()[0]).toEqual(fromClock);
            calls.at(-1)?.reject(new Error("timeout"));
            await flush();
            pages.retry();
            expect(anchors()[0]).toEqual(fromClock);
        });
});

function create(
    refreshDelay: ReminderPagesDependencies["getRefreshDelay"] = () => null,
    whenShown: ReminderPagesDependencies["whenShown"] = (callback) => callback()
) {
    return new ReminderPages({
        load: (request, signal) => new Promise((resolve, reject) => {
            calls.push({ request, signal, resolve, reject });
        }),
        getRefreshDelay: refreshDelay,
        whenShown
    });
}

/** Answers the last two requests, a reading, with a backward and a forward page. */
async function answerReading(
    backward: ReturnType<typeof listItem>[], forward: ReturnType<typeof listItem>[],
    backwardOverrides: Partial<ReminderListPageInfo> = {},
    forwardOverrides: Partial<ReminderListPageInfo> = backwardOverrides
) {
    const [ back, front ] = calls.slice(-2);
    back.resolve(listPage(backward, NOW,
        { receivedAtMs: performance.now(), ...backwardOverrides }));
    front.resolve(listPage(forward, NOW, { receivedAtMs: performance.now(), ...forwardOverrides }));
    await flush();
}

function viewRange(firstEntry: ReminderViewRange["firstEntry"]): ReminderViewRange {
    return { firstItem: 30, lastItem: 35, itemCount: 100, reachableCount: 100, firstEntry };
}

async function flush() {
    for (let i = 0; i < 5; i++) {
        await Promise.resolve();
    }
}

function ids(entries: { id: string }[]) {
    return entries.map(({ id }) => id.replace("trilium:reminders:", "").replace(/0+$/, ""));
}

function at(time: string) {
    return Date.parse(`${time}Z`);
}
