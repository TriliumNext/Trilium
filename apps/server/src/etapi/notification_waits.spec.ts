import type {
    NotificationFilter, TransientNotification, TriliumNotification
} from "@triliumnext/commons";
import { matchesNotificationFilter } from "@triliumnext/commons/src/lib/notification_rules.js";
import { becca, getLog } from "@triliumnext/core";
import {
    BackendNotificationHost, type BackendNotificationPort, type HostService
} from "@triliumnext/core/src/services/notifications/core_channels.js";
import { EventEmitter } from "events";
import type { Response } from "express";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import eu from "./etapi_utils.js";
import NotificationWaits, { getListVersion, toListEntry } from "./notification_waits.js";

type Refusal = InstanceType<typeof eu.EtapiError>;

/** A notification of the fake view, shown from `fromMs` of the wall clock on. */
interface FakeEntry {
    notification: TriliumNotification;
    fromMs?: number;
}

interface AskOptions {
    filter?: NotificationFilter;
    version: string;
    waitSeconds?: number;
    token?: string | null;
    userId?: string;
}

const START = Date.UTC(2026, 11, 2, 12);
const SECOND = 1000;
const MINUTE = 60 * SECOND;

let nextId = 0;
/** The answers written to a response that had one already. */
let extraAnswers = 0;

describe("NotificationWaits", () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(START);
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
        const count = extraAnswers;
        extraAnswers = 0;
        expect(count, "answers written to a response that had one").toBe(0);
    });

    it("answers a request whose selection changes, and the others with 204 at their deadline",
        async () => {
            const { waits, commit, service } = createWaits();
            const build = notification({ tag: "build" });
            const backup = notification({ tag: "backup" });
            commit([ { notification: build } ]);
            const t0 = performance.now();

            const builds = ask(waits, { filter: { tag: "build" }, version: versionOf([ build ]) });
            const backups = ask(waits, { filter: { tag: "backup" }, version: versionOf([]) });
            const stale = ask(waits, { version: versionOf([]) });
            expect(stale.answeredAt).toBe(t0);
            expectList(stale, [ build ]);

            commit([ { notification: backup }, { notification: build } ]);
            await vi.advanceTimersByTimeAsync(99);
            expect(backups.headersSent).toBe(false);
            await vi.advanceTimersByTimeAsync(1);
            expectList(backups, [ backup ]);
            expect(backups.answeredAt).toBe(t0 + 100);
            expect(builds.headersSent).toBe(false);

            await vi.advanceTimersByTimeAsync(5 * SECOND - 101);
            expect(builds.headersSent).toBe(false);
            await vi.advanceTimersByTimeAsync(1);
            expect(builds.statusCode).toBe(204);
            expect(builds.body).toBe("");
            expect(builds.get("Cache-Control")).toBe("no-store");
            expect(builds.answeredAt).toBe(t0 + 5 * SECOND);
            expect(vi.getTimerCount()).toBe(0);
            for (const [ filter, options ] of service.list.mock.calls) {
                expect(filter).toBeUndefined();
                expect(options).toMatchObject({ isPublicOnly: true });
            }
        });

    it("answers a burst of changes with one wake and one read", async () => {
        const { waits, commit, service } = createWaits();
        const first = notification();
        commit([ { notification: first } ]);
        const waiting = ask(waits, { version: versionOf([ first ]) });
        expect(service.list).toHaveBeenCalledTimes(1);
        const t0 = performance.now();

        const raised: FakeEntry[] = [ { notification: first } ];
        for (let index = 0; index < 50; index++) {
            raised.unshift({ notification: notification() });
            commit([ ...raised ]);
            await vi.advanceTimersByTimeAsync(1);
        }
        await vi.advanceTimersByTimeAsync(100);
        expectList(waiting, raised.map((entry) => entry.notification));
        expect(waiting.answeredAt).toBe(t0 + 100);
        expect(service.list).toHaveBeenCalledTimes(2);
    });

    it("answers a change whose wake is held back at the deadline, with the list", async () => {
        const { waits, commit } = createWaits();
        const first = notification();
        const second = notification();
        commit([ { notification: first } ]);
        const t0 = performance.now();
        const waiting = ask(waits, { version: versionOf([ first ]), waitSeconds: 2 });

        commit([ { notification: second }, { notification: first } ], { isCalled: false });
        await vi.advanceTimersByTimeAsync(2 * SECOND - 1);
        expect(waiting.headersSent).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
        expectList(waiting, [ second, first ]);
        expect(waiting.answeredAt).toBe(t0 + 2 * SECOND);
    });

    it("compares an arrival between a commit and the call of the listener with the new list",
        async () => {
            const { waits, commit, callListeners, service } = createWaits();
            const first = notification();
            const second = notification();
            commit([ { notification: first } ]);
            const waiting = ask(waits, { version: versionOf([ first ]) });
            const t0 = performance.now();

            commit([ { notification: second }, { notification: first } ], { isCalled: false });
            const arriving = ask(waits, { version: versionOf([ first ]) });
            expectList(arriving, [ second, first ]);
            expect(arriving.answeredAt).toBe(t0);
            await vi.advanceTimersByTimeAsync(SECOND);
            expect(waiting.headersSent).toBe(false);

            callListeners();
            await vi.advanceTimersByTimeAsync(100);
            expectList(waiting, [ second, first ]);
            expect(waiting.answeredAt).toBe(t0 + SECOND + 100);
            expect(service.list).toHaveBeenCalledTimes(2);
        });

    it("refuses a request over a bound with 429 and Retry-After, and ends no waiting request",
        async () => {
            const { waits } = createWaits();
            const version = versionOf([]);
            const waiting: FakeResponse[] = [];
            for (let index = 0; index < 10; index++) {
                waiting.push(ask(waits, { version, waitSeconds: 40, token: "A" }));
            }
            waiting.push(ask(waits, { version, waitSeconds: 5, token: "B" }));
            for (let index = 0; index < 89; index++) {
                const token = `T${index % 9}`;
                waiting.push(ask(waits, { version, waitSeconds: 60, token }));
            }
            await vi.advanceTimersByTimeAsync(300);

            // Both bounds are full: the later of the two earliest deadlines.
            expect(refused(waits, { version, token: "A" })).toBe("40");
            // The bound of the server alone.
            expect(refused(waits, { version, token: "C" })).toBe("5");
            expect(refused(waits, { version, token: null })).toBe("5");

            waiting[10].emit("close");
            expect(refused(waits, { version, token: "A" })).toBe("40");
            ask(waits, { version, token: "C" });
            expect(refused(waits, { version, token: "D" })).toBe("5");
            expect(waiting.filter((res) => res.headersSent)).toEqual([]);
        });

    it("limits the waiting requests of each user, whatever tokens they use", async () => {
        const { waits } = createWaits();
        vi.spyOn(becca, "getNotification").mockReturnValue(null);
        const version = versionOf([]);
        for (let index = 0; index < 20; index++) {
            ask(waits, { version, waitSeconds: 30, token: `A${index}`, userId: "alice" });
        }
        expect(refused(waits, { version, token: "A20", userId: "alice" })).toBe("30");
        expect(ask(waits, { version, token: "B", userId: "bob" }).headersSent).toBe(false);
    });

    it("answers each request with 204 at its own deadline, and a later one after a change",
        async () => {
            const { waits, commit } = createWaits();
            const first = notification();
            const second = notification();
            commit([ { notification: first } ]);
            const t0 = performance.now();
            const early = ask(waits, { version: versionOf([ first ]), waitSeconds: 1 });
            await vi.advanceTimersByTimeAsync(90);
            const late = ask(waits, { version: versionOf([ first ]), waitSeconds: 1 });

            await vi.advanceTimersByTimeAsync(SECOND - 91);
            expect(early.headersSent).toBe(false);
            await vi.advanceTimersByTimeAsync(1);
            expect(early.statusCode).toBe(204);
            expect(early.answeredAt).toBe(t0 + SECOND);

            commit([ { notification: second }, { notification: first } ]);
            await vi.advanceTimersByTimeAsync(89);
            expect(late.headersSent).toBe(false);
            await vi.advanceTimersByTimeAsync(1);
            expectList(late, [ second, first ]);
            expect(late.answeredAt).toBe(t0 + SECOND + 90);
        });

    it("keeps each deadline on the monotonic clock while the wall clock moves", async () => {
        for (const offsetMs of [ -MINUTE, MINUTE ]) {
            const { waits, commit } = createWaits();
            const shown = notification();
            commit([ { notification: shown } ]);
            const t0 = performance.now();
            const waiting = ask(waits, { version: versionOf([ shown ]), waitSeconds: 1 });

            vi.setSystemTime(Date.now() + offsetMs);
            await vi.advanceTimersByTimeAsync(SECOND - 1);
            expect(waiting.headersSent).toBe(false);
            await vi.advanceTimersByTimeAsync(1);
            expect(waiting.statusCode).toBe(204);
            expect(waiting.answeredAt).toBe(t0 + SECOND);
            vi.setSystemTime(START);
        }
    });

    it("lets clients that follow the guide ask a bounded number of times", async () => {
        const counts: number[] = [];
        // Eleven clients of one token, then ten tokens of ten clients and one of one.
        for (const clientsOfTokens of [ [ 11 ], [ ...Array<number>(10).fill(10), 1 ] ]) {
            const { waits } = createWaits();
            const version = versionOf([]);
            let requests = 0;
            let isRunning = true;
            // Asks again at once after 200 and 204, and pauses 30 seconds after another status.
            const runClient = async (token: string) => {
                while (isRunning) {
                    requests++;
                    const res = new FakeResponse();
                    try {
                        waits.wait(request(res, { version, waitSeconds: 50, token }), Date.now());
                        await res.answered;
                    } catch {
                        await new Promise((resolve) => setTimeout(resolve, 30 * SECOND));
                    }
                }
            };
            const clients = clientsOfTokens.flatMap((count, token) =>
                Array.from({ length: count }, () => runClient(`T${token}`)));

            await vi.advanceTimersByTimeAsync(10 * MINUTE);
            isRunning = false;
            await vi.advanceTimersByTimeAsync(MINUTE);
            await Promise.all(clients);
            counts.push(requests);
        }
        expect(counts[0]).toBeLessThan(200);
        expect(counts[1]).toBeLessThan(1500);
    });

    it("costs one read for a wake, and none for deadlines and requests that ask again",
        async () => {
            const { waits, commit, service } = createWaits();
            const view = [
                notification({ tag: "build" }), notification({ tag: "backup", state: "seen" }),
                notification({ category: "reminder" })
            ];
            commit(view.map((shown) => ({ notification: shown })));
            const filters: NotificationFilter[] = [
                {}, { tag: "build" }, { tag: "backup" }, { state: "pending" },
                { category: "reminder", state: "pending" }
            ];
            const select = (filter: NotificationFilter, notifications: TriliumNotification[]) =>
                notifications.filter((shown) => matchesNotificationFilter(shown, filter));
            const waiting = Array.from({ length: 30 }, (_, index) => {
                const filter = filters[index % 5];
                const token = `T${index % 3}`;
                return {
                    filter,
                    token,
                    res: ask(waits, {
                        filter, version: versionOf(select(filter, view)), token,
                        waitSeconds: 10 + (index % 7)
                    })
                };
            });
            expect(service.list).toHaveBeenCalledTimes(1);

            // A new notification of the tag `build`.
            const changed = [ notification({ tag: "build" }), ...view ];
            commit(changed.map((shown) => ({ notification: shown })));
            await vi.advanceTimersByTimeAsync(100);
            expect(service.list).toHaveBeenCalledTimes(2);
            const answered = waiting.filter(({ res }) => res.headersSent);
            expect(answered.map(({ filter }) => filter))
                .toEqual(waiting.map(({ filter }) => filter).filter((filter) =>
                    filter.category === undefined && filter.tag !== "backup"));
            for (const { filter, token, res } of answered) {
                expectList(res, select(filter, changed));
                ask(waits, { filter, version: versionOf(select(filter, changed)), token });
            }

            await vi.advanceTimersByTimeAsync(20 * SECOND);
            expect(waiting.every(({ res }) => res.headersSent)).toBe(true);
            expect(service.list).toHaveBeenCalledTimes(2);
            expect(service.getViewStamp).toHaveBeenCalled();
        });

    it("leaves no entry, no timer and no listener behind a closed connection", async () => {
        const { waits, commit, listeners } = createWaits();
        const shown = notification();
        commit([ { notification: shown } ]);
        const version = versionOf([ shown ]);
        expectList(ask(waits, { version: versionOf([]) }), [ shown ]);
        expect(listeners.size).toBe(0);
        const waiting = Array.from({ length: 10 }, () => ask(waits, { version }));
        expect(listeners.size).toBe(1);
        expect(refused(waits, { version })).toBeDefined();

        for (const res of waiting) {
            res.emit("close");
        }
        expect(vi.getTimerCount()).toBe(0);
        expect(listeners.size).toBe(0);
        const added = notification();
        commit([ { notification: added }, { notification: shown } ]);
        expect(vi.getTimerCount()).toBe(0);

        // A response that closes after its answer frees no place.
        const answered = Array.from({ length: 10 },
            () => ask(waits, { version: versionOf([ added, shown ]) }));
        expect(listeners.size).toBe(1);
        commit([ { notification: shown } ]);
        await vi.advanceTimersByTimeAsync(100);
        for (const res of answered) {
            expectList(res, [ shown ]);
        }
        expect(listeners.size).toBe(0);
        const full = Array.from({ length: 10 }, () => ask(waits, { version }));
        for (const res of answered) {
            res.emit("close");
        }
        expect(refused(waits, { version })).toBeDefined();
        expect(full.some((res) => res.headersSent)).toBe(false);
    });

    it("refuses a request whose token was deleted or lost the read flag, without a list",
        async () => {
            const { waits, commit, refusals } = createWaits();
            const shown = notification();
            commit([ { notification: shown } ]);
            const version = versionOf([ shown ]);

            // At the next wake.
            const deleted = ask(waits, { version, token: "deleted" });
            const unflagged = ask(waits, { version, token: "unflagged" });
            const kept = ask(waits, { version, token: "kept", waitSeconds: 10 });
            refusals.set("deleted",
                new eu.EtapiError(401, "NOT_AUTHENTICATED", "Not authenticated"));
            refusals.set("unflagged", eu.createPermissionError());
            commit([ { notification: shown } ]);
            await vi.advanceTimersByTimeAsync(100);
            expect(errorOf(deleted)).toMatchObject({ status: 401, code: "NOT_AUTHENTICATED" });
            expect(errorOf(unflagged)).toMatchObject({ status: 403, code: "PERMISSION_DENIED" });
            expect(kept.headersSent).toBe(false);

            // At the deadline.
            refusals.clear();
            const late = ask(waits, { version, token: "late", waitSeconds: 1 });
            refusals.set("late", eu.createPermissionError());
            await vi.advanceTimersByTimeAsync(SECOND);
            expect(errorOf(late)).toMatchObject({ status: 403, code: "PERMISSION_DENIED" });
            expect(kept.headersSent).toBe(false);
        });

    it("reads the list again for a wall clock that goes back behind its stamp", async () => {
        const { waits, commit, service } = createWaits();
        const old = notification();
        // Came within the hour five seconds ago.
        const recent = notification();
        commit([ { notification: recent, fromMs: START - 5 * SECOND }, { notification: old } ]);
        const t0 = performance.now();
        const version = versionOf([ recent, old ]);
        const waiting = ask(waits, { version, waitSeconds: 10 });

        vi.setSystemTime(START - MINUTE);
        const arriving = ask(waits, { version });
        expectList(arriving, service.list(undefined, { nowMs: Date.now() }));
        expectList(arriving, [ old ]);

        await vi.advanceTimersByTimeAsync(10 * SECOND);
        expectList(waiting, [ old ]);
        expect(waiting.answeredAt).toBe(t0 + 10 * SECOND);
    });

    it("answers at each moment of the view, a second apart", async () => {
        const { waits, commit, service } = createWaits();
        const first = notification();
        const second = notification();
        commit([
            { notification: second, fromMs: START + 3 * SECOND },
            { notification: first, fromMs: START + 2 * SECOND }
        ]);
        const t0 = performance.now();
        const waiting = ask(waits, { version: versionOf([]), waitSeconds: 10 });

        await vi.advanceTimersByTimeAsync(2 * SECOND - 1);
        expect(waiting.headersSent).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
        expectList(waiting, [ first ]);
        expect(waiting.answeredAt).toBe(t0 + 2 * SECOND);

        const again = ask(waits, { version: versionOf([ first ]), waitSeconds: 10 });
        await vi.advanceTimersByTimeAsync(SECOND);
        expectList(again, [ second, first ]);
        expect(again.answeredAt).toBe(t0 + 3 * SECOND);

        await vi.advanceTimersByTimeAsync(500);
        const reads = service.list.mock.calls.length;
        const arriving = ask(waits, { version: versionOf([ first ]) });
        expectList(arriving, [ second, first ]);
        expect(service.list).toHaveBeenCalledTimes(reads);
    });

    it("answers 500 to the requests of a read that throws, and reads again for the next one",
        async () => {
            const { waits, commit, service } = createWaits();
            const shown = notification();
            commit([ { notification: shown } ]);
            const version = versionOf([ shown ]);
            const errors = vi.spyOn(getLog(), "error");

            // In a wake: every waiting request.
            const waiting = Array.from({ length: 3 }, () => ask(waits, { version }));
            service.list.mockImplementationOnce(() => {
                throw new Error("specSecretMessage");
            });
            commit([ { notification: notification() }, { notification: shown } ]);
            await vi.advanceTimersByTimeAsync(100);
            for (const res of waiting) {
                expect(errorOf(res)).toEqual({ status: 500, code: "GENERIC", message: "internal" });
            }
            expect(errors).toHaveBeenCalledOnce();
            expect(String(errors.mock.calls[0][0]))
                .toMatch(/^A notification route failed: internal\./);
            expect(JSON.stringify(errors.mock.calls)).not.toContain("specSecretMessage");

            const reads = service.list.mock.calls.length;
            const places = Array.from({ length: 10 }, () => ask(waits, { version }));
            expect(service.list).toHaveBeenCalledTimes(reads + 1);
            for (const res of places) {
                res.emit("close");
            }

            // At a deadline: the requests that are due, while the others wait.
            const current = versionOf(service.list());
            const due = ask(waits, { version: current, waitSeconds: 1 });
            const later = ask(waits, { version: current, waitSeconds: 5 });
            commit([ { notification: shown } ], { isCalled: false });
            service.list.mockImplementationOnce(() => {
                throw new Error("specSecretMessage");
            });
            await vi.advanceTimersByTimeAsync(SECOND);
            expect(errorOf(due)).toEqual({ status: 500, code: "GENERIC", message: "internal" });
            expect(later.headersSent).toBe(false);
            expect(errors).toHaveBeenCalledTimes(2);

            await vi.advanceTimersByTimeAsync(4 * SECOND);
            expectList(later, [ shown ]);
        });

    it("answers 500 only to the requests that have no answer yet when a read throws",
        async () => {
            const { waits, commit, refusals, service } = createWaits();
            const shown = notification();
            commit([ { notification: shown } ]);
            const version = versionOf([ shown ]);
            const errors = vi.spyOn(getLog(), "error");

            const deleted = ask(waits, { version, token: "deleted" });
            const waiting = ask(waits, { version, token: "kept" });
            refusals.set("deleted",
                new eu.EtapiError(401, "NOT_AUTHENTICATED", "Not authenticated"));
            service.list.mockImplementationOnce(() => {
                throw new Error("specSecretMessage");
            });
            commit([ { notification: notification() }, { notification: shown } ]);
            await vi.advanceTimersByTimeAsync(100);

            expect(errorOf(deleted)).toMatchObject({ status: 401, code: "NOT_AUTHENTICATED" });
            expect(errorOf(waiting)).toEqual({ status: 500, code: "GENERIC", message: "internal" });
            expect(errors).toHaveBeenCalledOnce();
            expect(vi.getTimerCount()).toBe(0);
        });

    it("answers every request at the first deadline after the clock jumps past a moment",
        async () => {
            const { waits, commit } = createWaits();
            const shown = notification();
            const ahead = notification();
            commit([
                { notification: ahead, fromMs: START + 10 * SECOND }, { notification: shown }
            ]);
            const t0 = performance.now();
            const version = versionOf([ shown ]);
            const early = ask(waits, { version, waitSeconds: 1 });
            const late = ask(waits, { version, waitSeconds: 30 });

            vi.setSystemTime(START + 20 * SECOND);
            await vi.advanceTimersByTimeAsync(SECOND);
            expectList(early, [ ahead, shown ]);
            expectList(late, [ ahead, shown ]);
            expect(early.answeredAt).toBe(t0 + SECOND);
            expect(late.answeredAt).toBe(t0 + SECOND);
        });

    it("checks no token at a wake of transient notifications, and refuses it at a wake of the view",
        async () => {
            const { waits, commit, refusals, changeTransients } = createWaits();
            const shown = notification();
            commit([ { notification: shown } ]);
            const revoked = ask(waits, { version: versionOf([ shown ]), token: "revoked" });
            refusals.set("revoked", eu.createPermissionError());

            for (let index = 0; index < 10; index++) {
                changeTransients();
                await vi.advanceTimersByTimeAsync(300);
            }
            expect(revoked.headersSent).toBe(false);
            commit([ { notification: shown } ]);
            await vi.advanceTimersByTimeAsync(100);
            expect(errorOf(revoked)).toMatchObject({ status: 403, code: "PERMISSION_DENIED" });
        });

    it("answers 500 to every request from one read when a burst whose read fails ends at a "
        + "deadline, whichever timer fires first", async () => {
        for (const isDeadlineFirst of [ true, false ]) {
            const { waits, commit, service } = createWaits();
            const shown = notification();
            const added = notification();
            commit([ { notification: shown } ]);
            const errors = vi.spyOn(getLog(), "error");
            const first = ask(waits, { version: versionOf([ shown ]), waitSeconds: 1 });
            let second: FakeResponse;
            if (isDeadlineFirst) {
                await vi.advanceTimersByTimeAsync(800);
                second = ask(waits, { version: versionOf([ shown ]), waitSeconds: 5 });
                await vi.advanceTimersByTimeAsync(100);
                commit([ { notification: added }, { notification: shown } ]);
            } else {
                // The request asked after the burst began sets the timer of its deadline again,
                // after the timer of the watcher.
                await vi.advanceTimersByTimeAsync(900);
                commit([ { notification: added }, { notification: shown } ]);
                await vi.advanceTimersByTimeAsync(50);
                second = ask(waits, { version: versionOf([ added, shown ]), waitSeconds: 5 });
                commit([ { notification: added }, { notification: shown } ]);
            }
            const reads = service.list.mock.calls.length;
            service.list.mockImplementationOnce(() => {
                throw new Error("specSecretMessage");
            });

            await vi.advanceTimersByTimeAsync(isDeadlineFirst ? 100 : 50);
            const failure = { status: 500, code: "GENERIC", message: "internal" };
            expect(errorOf(first), String(isDeadlineFirst)).toEqual(failure);
            expect(errorOf(second), String(isDeadlineFirst)).toEqual(failure);
            expect(service.list).toHaveBeenCalledTimes(reads + 1);
            expect(errors).toHaveBeenCalledOnce();
            errors.mockRestore();
        }
    });

    it("keeps the list and the requests when a transient notification, Silent or the name of a "
        + "token fails to read", async () => {
        const { waits, commit, failing, changeTransients, port } = createWaits();
        const shown = notification();
        commit([ { notification: shown } ]);
        const errors = vi.spyOn(getLog(), "error");
        const waiting = ask(waits, { version: versionOf([ shown ]), waitSeconds: 5 });
        const named = [ { ...shown, etapiTokenName: "Spec token" } ];
        expect(port.getFeed().notifications).toEqual(named);

        failing.add("transients").add("silent").add("token-name");
        changeTransients();
        await vi.advanceTimersByTimeAsync(SECOND);
        expect(waiting.headersSent).toBe(false);
        expectList(ask(waits, { version: versionOf([]) }), [ shown ]);
        expect(port.getFeed().notifications).toEqual(named);
        const logged = errors.mock.calls.map(([ line ]) => String(line));
        for (const input of [ "transients", "silent", "token-name" ]) {
            expect(logged).toContain(`Notification feed input ${input} failed: internal.`);
        }
        expect(JSON.stringify(errors.mock.calls)).not.toContain("specSecret");

        const added = notification();
        commit([ { notification: added }, { notification: shown } ]);
        await vi.advanceTimersByTimeAsync(100);
        expectList(waiting, [ added, shown ]);
    });
});

/** A response that records its one answer. */
class FakeResponse extends EventEmitter {
    statusCode = 200;
    headersSent = false;
    body = "";
    /** When the answer was written, on the monotonic clock. */
    answeredAt: number | null = null;
    readonly answered: Promise<void>;
    private readonly headers = new Map<string, string>();
    private resolveAnswered = () => {};

    constructor() {
        super();
        this.answered = new Promise((resolve) => {
            this.resolveAnswered = resolve;
        });
    }

    status(code: number) {
        this.statusCode = code;
        return this;
    }

    set(name: string, value: string) {
        this.headers.set(name.toLowerCase(), value);
        return this;
    }

    type(type: string) {
        return this.set("Content-Type", type);
    }

    get(name: string) {
        return this.headers.get(name.toLowerCase());
    }

    send(body: string) {
        if (!this.headersSent) {
            this.body = body;
        }
        return this.finish();
    }

    end() {
        return this.finish();
    }

    private finish() {
        if (this.headersSent) {
            extraAnswers++;
            return this;
        }
        this.headersSent = true;
        this.answeredAt = performance.now();
        this.resolveAnswered();
        return this;
    }
}

/**
 * Waits over the port of a real host and watcher, on a fake service whose view a test sets with
 * `commit()`. The inputs other than the view fail to read while `failing` names them.
 */
function createWaits() {
    let entries: FakeEntry[] = [];
    let seq = 1;
    const listeners = new Set<() => void>();
    const transientListeners = new Set<() => void>();
    const refusals = new Map<string, Refusal>();
    const failing = new Set<"transients" | "silent" | "token-name">();
    const failIf = (input: "transients" | "silent" | "token-name") => {
        if (failing.has(input)) {
            throw new Error("specSecretInput");
        }
    };
    const service = {
        getViewStamp: vi.fn(({ nowMs = Date.now() }: { nowMs?: number } = {}) => {
            const ahead = entries.map(({ fromMs }) => fromMs ?? -Infinity)
                .filter((fromMs) => fromMs > nowMs);
            return {
                seq, validFromMs: nowMs, validUntilMs: ahead.length > 0 ? Math.min(...ahead) : null
            };
        }),
        list: vi.fn((_filter?: unknown, { nowMs = Date.now() }: { nowMs?: number } = {}) =>
            entries.filter(({ fromMs }) => (fromMs ?? -Infinity) <= nowMs)
                .map((entry) => entry.notification)),
        subscribeToChanges: vi.fn((listener: () => void) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
        }),
        getStoredCount: () => entries.length,
        listTransients: (): TransientNotification[] => {
            failIf("transients");
            return [];
        },
        subscribeToTransientChanges: (listener: () => void) => {
            transientListeners.add(listener);
            return () => transientListeners.delete(listener);
        },
        getDailyBudgets: () => ({ reached: [], nextChangeMs: null })
    };
    const callListeners = () => {
        for (const listener of [ ...listeners ]) {
            listener();
        }
    };
    const host = new BackendNotificationHost({
        getService: () => service as unknown as HostService,
        isSilent: () => {
            failIf("silent");
            return false;
        },
        isSoundOn: () => false,
        getEtapiTokenName: () => {
            failIf("token-name");
            return "Spec token";
        },
        subscribeToEntityEvents: () => {}
    });
    const ports: BackendNotificationPort[] = [];
    host.register({
        id: "trilium:etapi", actor: "program", text: "public",
        connect: (port) => {
            ports.push(port);
        }
    });
    const [ port ] = ports;
    const waits = new NotificationWaits({
        getPort: () => port,
        checkAccess: (authorization) => refusals.get(authorization ?? "") ?? null
    });
    return {
        waits, service, port, refusals, listeners, failing, callListeners,
        /** Sets the view as a committed change does, and calls the listeners unless held back. */
        commit(next: FakeEntry[], { isCalled = true } = {}) {
            entries = next;
            seq++;
            if (isCalled) {
                callListeners();
            }
        },
        /** Tells the watcher of a change of the transient notifications, as their message does. */
        changeTransients() {
            for (const listener of [ ...transientListeners ]) {
                listener();
            }
        }
    };
}

function ask(waits: NotificationWaits, options: AskOptions) {
    const res = new FakeResponse();
    waits.wait(request(res, options), Date.now());
    return res;
}

/** The `Retry-After` header of a request refused at a limit of waiting requests. */
function refused(waits: NotificationWaits, options: AskOptions) {
    const res = new FakeResponse();
    let error: unknown = null;
    try {
        waits.wait(request(res, options), Date.now());
    } catch (e) {
        error = e;
    }
    expect(error).toMatchObject({ statusCode: 429, code: "NOTIFICATION_WAIT_LIMIT" });
    expect(res.headersSent).toBe(false);
    return res.get("Retry-After");
}

function request(res: FakeResponse, { filter = {}, version, waitSeconds = 5, token = "A", userId }:
    AskOptions) {
    return {
        res: res as unknown as Response, filter, version, waitMs: waitSeconds * SECOND,
        tokenId: token, authorization: token ?? undefined, getReader: () => (userId ? { userId, isAdmin: false } : null)
    };
}

function expectList(res: FakeResponse, notifications: TriliumNotification[]) {
    expect(res.statusCode).toBe(200);
    expect(res.get("Cache-Control")).toBe("no-store");
    expect(JSON.parse(res.body)).toEqual({
        notifications: notifications.map((shown) => JSON.parse(toListEntry(shown).json)),
        version: versionOf(notifications)
    });
}

function errorOf(res: FakeResponse) {
    expect(res.headersSent).toBe(true);
    return JSON.parse(res.body);
}

function versionOf(notifications: TriliumNotification[]) {
    return getListVersion(notifications.map(toListEntry));
}

function notification(fields: Partial<TriliumNotification> = {}): TriliumNotification {
    const id = fields.id ?? `spec-${nextId++}`;
    return {
        notificationId: `key-${id}`, id, raisedAt: "2026-12-02 12:00:00.000Z",
        updatedAt: "2026-12-02 12:00:00.000Z", revision: "spec", category: "general",
        type: "standard", attentionLevel: "medium", state: "pending", producer: "etapi:specToken",
        title: id, ...fields
    };
}
