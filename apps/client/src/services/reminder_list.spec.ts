import type {
    ReminderListPage, ReminderListRequest
} from "@triliumnext/commons/src/lib/reminders/api.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const context = vi.hoisted(() => ({
    hoistedNoteId: "root", hasTabManager: true, hasActiveContext: true
}));
vi.mock("../components/app_context.js", () => ({
    default: {
        get tabManager() {
            return context.hasTabManager ? {
                getActiveContext: () => (context.hasActiveContext
                    ? { hoistedNoteId: context.hoistedNoteId }
                    : null)
            } : undefined;
        }
    }
}));

import type FNote from "../entities/fnote.js";
import froca from "./froca.js";
import {
    countReminders,
    getRefreshDelay,
    LIST_TIMEOUT_MS,
    LIST_WAIT_MS,
    loadReminderList,
    MAX_TIMER_DELAY_MS,
    type ReminderListPageInfo
} from "./reminder_list.js";
import server from "./server.js";

const ID = "trilium:reminders:aaaaaaaaaaaaaaaaaaaa";

/** The requests that the spec answers, each with its body. */
let requests: { body: ReminderListRequest; resolve: (page: ReminderListPage) => void;
    reject: (error: unknown) => void }[];
let knownNotes: Set<string>;

beforeEach(() => {
    vi.useFakeTimers();
    Object.assign(context, { hoistedNoteId: "root", hasTabManager: true, hasActiveContext: true });
    requests = [];
    knownNotes = new Set([ "n1", "n2" ]);
    vi.spyOn(server, "postWithTimeout").mockImplementation((_url, _timeout, body) =>
        new Promise((resolve, reject) => {
            requests.push({ body: body as ReminderListRequest,
                resolve: resolve as (page: ReminderListPage) => void, reject });
        }));
    vi.spyOn(froca, "getNotes").mockImplementation(async (noteIds) =>
        [ ...noteIds ].filter((noteId) => knownNotes.has(noteId))
            .map((noteId) => ({ noteId }) as FNote));
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe("loadReminderList", () => {
    it("posts the body with its subtree, reads its times and loads its notes first", async () => {
        context.hoistedNoteId = "hoisted";
        const load = loadReminderList({ statuses: [ "upcoming" ], limit: 10 });
        await flush();
        expect(server.postWithTimeout).toHaveBeenCalledWith("reminders/list", LIST_TIMEOUT_MS,
            { statuses: [ "upcoming" ], limit: 10, ancestorNoteId: "hoisted" }, undefined,
            expect.objectContaining({ silentInternalServerError: true, silentBadRequest: true }));
        requests[0].resolve(page([ entry("n1") ]));
        const info = await load;
        expect(froca.getNotes).toHaveBeenCalledWith([ "n1" ], true);
        expect(info).toMatchObject({ ancestorNoteId: "hoisted", anchorMs: Date.UTC(2027, 2, 16, 7),
            evaluatedAtMs: Date.UTC(2027, 2, 16, 7), validUntilMs: Date.UTC(2027, 2, 16, 8) });
        expect(info.entries[0]).toMatchObject({ timeMs: Date.UTC(2027, 2, 16, 8),
            snoozedUntilMs: Date.UTC(2027, 2, 16, 9), otherEdge: { id: ID,
                timeMs: Date.UTC(2027, 2, 16, 10), status: "upcoming" } });

        expect((await loadWith({ ignoreHoistedNote: true })).body.ancestorNoteId).toBe("root");
        expect((await loadWith({ ancestorNoteId: "given" })).body.ancestorNoteId).toBe("given");
        // Before the tabs start, the whole tree.
        context.hasActiveContext = false;
        expect((await loadWith({})).body.ancestorNoteId).toBe("root");
        context.hasTabManager = false;
        expect((await loadWith({})).body.ancestorNoteId).toBe("root");
    });

    it("reads a page without a validity, and an entry without a snooze or another end",
        async () => {
            const load = loadReminderList({});
            await flush();
            const bare = entry("n1");
            delete bare.snoozedUntil;
            delete bare.otherEdge;
            const answer = page([ bare ]);
            delete answer.validUntil;
            requests[0].resolve(answer);
            const info = await load;
            expect(info.validUntilMs).toBeNull();
            expect(info.entries[0]).toMatchObject({ snoozedUntilMs: null, otherEdge: null });
        });

    it("rejects with the code of a refusal", async () => {
        const load = loadReminderList({});
        await flush();
        requests[0].reject(JSON.stringify({ code: "note-not-found" }));
        await expect(load).rejects.toThrow("note-not-found");

        const failed = loadReminderList({});
        await flush();
        requests[1].reject(JSON.stringify({ message: "internal" }));
        await expect(failed).rejects.toThrow("internal");
    });

    it("asks once more for a page whose note went away, by its anchor", async () => {
        knownNotes.delete("n2");
        const load = loadReminderList({ direction: "backward",
            cursor: { time: "2027-03-16 08:00:00.000Z", id: ID } });
        await flush();
        requests[0].resolve(page([ entry("n1"), entry("n2") ]));
        await flush();
        expect(requests[1].body).toMatchObject({ direction: "backward",
            anchor: "2027-03-16 07:00:00.000Z", cursor: { id: ID } });
        requests[1].resolve(page([ entry("n1") ], { hasMore: true }));
        expect((await load).entries).toHaveLength(1);

        const again = loadReminderList({});
        await flush();
        requests[2].resolve(page([ entry("n2") ]));
        await flush();
        requests[3].resolve(page([ entry("n2") ]));
        await expect(again).rejects.toThrow("notes-changed");
    });

    it("sends the body again without an answer, and takes the first answer of any request",
        async () => {
            const load = loadReminderList({ anchor: "2027-03-16 07:00:00.000Z" });
            await flush();
            await vi.advanceTimersByTimeAsync(LIST_WAIT_MS);
            expect(requests).toHaveLength(2);
            expect(requests[1].body).toEqual(requests[0].body);
            requests[1].reject("rejected by browser");
            await vi.advanceTimersByTimeAsync(5000);
            requests[0].resolve(page([ entry("n1") ]));
            expect((await load).entries).toHaveLength(1);
            requests[1].resolve(page([]));
        });

    it("rejects with timeout after four requests without an answer", async () => {
        const load = loadReminderList({});
        const outcome = load.catch((error: Error) => error.message);
        await vi.advanceTimersByTimeAsync(4 * LIST_WAIT_MS - 1);
        expect(requests).toHaveLength(4);
        expect(await Promise.race([ outcome, Promise.resolve("waiting") ])).toBe("waiting");
        await vi.advanceTimersByTimeAsync(1);
        expect(await outcome).toBe("timeout");
        requests[0].resolve(page([ entry("n1") ]));
    });

    it("rejects at once for a failure of the transport, without a second request", async () => {
        const load = loadReminderList({});
        await vi.advanceTimersByTimeAsync(2000);
        requests[0].reject("rejected by browser");
        await expect(load).rejects.toThrow("rejected by browser");
        await vi.advanceTimersByTimeAsync(LIST_WAIT_MS);
        expect(requests).toHaveLength(1);

        const failure = new Error("offline");
        const failed = loadReminderList({});
        await flush();
        requests[1].reject(failure);
        await expect(failed).rejects.toBe(failure);
    });

    it("stops at an abort: no further request, and no later outcome", async () => {
        const controller = new AbortController();
        const load = loadReminderList({}, controller.signal);
        await flush();
        controller.abort(new Error("aborted"));
        await expect(load).rejects.toThrow("aborted");
        await vi.advanceTimersByTimeAsync(LIST_WAIT_MS);
        expect(requests).toHaveLength(1);
        requests[0].resolve(page([ entry("n1") ]));

        const next = loadReminderList({});
        await flush();
        requests[1].resolve(page([]));
        expect((await next).entries).toEqual([]);
        await expect(loadReminderList({}, controller.signal)).rejects.toThrow("aborted");
    });

    it("keeps the subtree of the load when the tab changes between two requests", async () => {
        context.hoistedNoteId = "first";
        const load = loadReminderList({});
        await flush();
        context.hoistedNoteId = "second";
        await vi.advanceTimersByTimeAsync(LIST_WAIT_MS);
        expect(requests.map(({ body }) => body.ancestorNoteId)).toEqual([ "first", "first" ]);
        requests[1].resolve(page([]));
        expect((await load).ancestorNoteId).toBe("first");
    });
});

describe("countReminders", () => {
    it("counts the reminders of a period in every status, in the subtree of the tab", async () => {
        context.hoistedNoteId = "hoisted";
        const count = countReminders("2027-03", new AbortController().signal);
        await flush();
        expect(requests.map(({ body }) => body)).toEqual([
            { period: "2027-03", statuses: [], ancestorNoteId: "hoisted" }
        ]);
        requests[0].resolve(page([], {
            counts: { upcoming: 4, overdue: 3, dismissed: 2, off: 1 }
        }));
        expect(await count).toBe(10);
    });
});

describe("getRefreshDelay", () => {
    it("counts from the backend's clock and the time since the answer, up to the longest timer",
        () => {
            const nowSpy = vi.spyOn(performance, "now").mockReturnValue(1000);
            const info = pageInfo({ evaluatedAtMs: at("08:59"), validUntilMs: at("09:00"),
                receivedAtMs: 1000 });
            expect(getRefreshDelay(info)).toBe(60_000);
            nowSpy.mockReturnValue(3000);
            expect(getRefreshDelay(info)).toBe(58_000);
            nowSpy.mockReturnValue(1000 + 120_000);
            expect(getRefreshDelay(info)).toBe(0);
            expect(getRefreshDelay({ ...info, validUntilMs: null })).toBeNull();
            expect(getRefreshDelay({ ...info, validUntilMs: at("09:00") + 30 * 24 * 3600_000 }))
                .toBe(MAX_TIMER_DELAY_MS);
        });
});

async function loadWith(request: ReminderListRequest) {
    const load = loadReminderList(request);
    await flush();
    const latest = requests[requests.length - 1];
    latest.resolve(page([]));
    await load;
    return latest;
}

function page(
    entries: ReminderListPage["entries"], extra: Partial<ReminderListPage> = {}
): ReminderListPage {
    return {
        entries, hasMore: false, anchor: "2027-03-16 07:00:00.000Z",
        counts: { upcoming: entries.length, overdue: 0, dismissed: 0, off: 0 },
        revision: "r.1", validUntil: "2027-03-16 08:00:00.000Z",
        evaluatedAt: "2027-03-16 07:00:00.000Z", zone: "UTC", isCategoryOff: false, ...extra
    };
}

function entry(noteId: string): ReminderListPage["entries"][number] {
    return {
        id: ID, noteId, status: "upcoming", time: "2027-03-16 08:00:00.000Z",
        occurrence: "2027-03-16T08:00", snoozedUntil: "2027-03-16 09:00:00.000Z",
        hasBothNotifications: true,
        otherEdge: { id: ID, time: "2027-03-16 10:00:00.000Z", status: "upcoming" },
        reminder: { noteId, definition: `reminder:${noteId}`, notifyBefore: "start",
            startDate: "2027-03-16" }
    };
}

function pageInfo(values: Partial<ReminderListPageInfo>): ReminderListPageInfo {
    return {
        entries: [], hasMore: false, anchor: "", anchorMs: 0, counts: { upcoming: 0,
            overdue: 0, dismissed: 0, off: 0 }, revision: "r", validUntilMs: null,
        evaluatedAtMs: 0, receivedAtMs: 0, ancestorNoteId: "root", isCategoryOff: false,
        ...values
    };
}

function at(time: string) {
    return Date.parse(`2027-03-16T${time}:00Z`);
}

async function flush() {
    await vi.advanceTimersByTimeAsync(0);
}
