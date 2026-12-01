import { beforeEach, describe, expect, it, vi } from "vitest";

import { getCreationDate, loadCreationDates, loadNoteDates } from "./note_dates";
import server from "./server";

/** Names notes uniquely per test: the cache is module-level and is never emptied. */
let counter = 0;

function noteIds(count: number) {
    return Array.from({ length: count }, () => `note${counter++}`);
}

function respondWith(dates: Record<string, string>) {
    return vi.spyOn(server, "post").mockImplementation(async (_url, data) => {
        const requested = (data as { noteIds: string[] }).noteIds;
        return Object.fromEntries(requested
            .filter((noteId) => dates[noteId])
            .map((noteId) => [ noteId, { utcDateCreated: dates[noteId] } ]));
    });
}

describe("loadCreationDates", () => {
    beforeEach(() => {
        vi.restoreAllMocks();
    });

    it("loads dates and exposes them as milliseconds", async () => {
        const [ first, second ] = noteIds(2);
        respondWith({
            [first]: "2026-01-05 09:30:00.000Z",
            [second]: "2026-02-05 09:30:00.000Z"
        });

        expect(await loadCreationDates([ first, second ])).toBe(true);
        expect(getCreationDate(first)).toBe(Date.parse("2026-01-05 09:30:00.000Z"));
        expect(getCreationDate(second)).toBe(Date.parse("2026-02-05 09:30:00.000Z"));
    });

    it("asks only about the notes it does not know yet", async () => {
        const [ known, fresh ] = noteIds(2);
        const post = respondWith({
            [known]: "2026-01-05 09:30:00.000Z",
            [fresh]: "2026-01-06 09:30:00.000Z"
        });
        await loadCreationDates([ known ]);

        post.mockClear();
        expect(await loadCreationDates([ known, fresh ])).toBe(true);
        expect(post.mock.calls[0][1]).toEqual({ noteIds: [ fresh ] });

        post.mockClear();
        expect(await loadCreationDates([ known, fresh ])).toBe(false);
        expect(server.post).not.toHaveBeenCalled();
    });

    it("sends one request for two callers asking at the same time", async () => {
        const [ shared ] = noteIds(1);
        respondWith({ [shared]: "2026-01-05 09:30:00.000Z" });

        await Promise.all([ loadCreationDates([ shared ]), loadCreationDates([ shared ]) ]);

        expect(server.post).toHaveBeenCalledTimes(1);
    });

    it("does not ask again about a note the server does not know", async () => {
        const [ missing ] = noteIds(1);
        respondWith({});

        await loadCreationDates([ missing ]);
        expect(getCreationDate(missing)).toBeUndefined();

        expect(await loadCreationDates([ missing ])).toBe(false);
        expect(server.post).toHaveBeenCalledTimes(1);
    });

    it("splits a large set into batches", async () => {
        const many = noteIds(2500);
        respondWith({});

        await loadCreationDates(many);

        expect(server.post).toHaveBeenCalledTimes(3);
        const sizes = vi.mocked(server.post).mock.calls
            .map(([ , data ]) => (data as { noteIds: string[] }).noteIds.length);
        expect(sizes).toEqual([ 1000, 1000, 500 ]);
    });
});

describe("loadNoteDates", () => {
    beforeEach(() => {
        vi.restoreAllMocks();
    });

    it("asks every time, since a modification date changes with each edit", async () => {
        const [ edited, missing ] = noteIds(2);
        const post = vi.spyOn(server, "post").mockResolvedValue({
            [edited]: {
                utcDateCreated: "2026-01-05 09:30:00.000Z",
                utcDateModified: "2026-03-01 12:00:00.000Z"
            }
        });

        const dates = await loadNoteDates([ edited, missing ]);
        expect(dates.get(edited)).toEqual({
            created: Date.parse("2026-01-05 09:30:00.000Z"),
            modified: Date.parse("2026-03-01 12:00:00.000Z")
        });
        expect(dates.get(missing)).toBeUndefined();

        await loadNoteDates([ edited ]);
        expect(post).toHaveBeenCalledTimes(2);
    });

    it("keeps the creation dates it reads for getCreationDate()", async () => {
        const [ note ] = noteIds(1);
        vi.spyOn(server, "post").mockResolvedValue({
            [note]: { utcDateCreated: "2026-01-05 09:30:00.000Z" }
        });

        await loadNoteDates([ note ]);

        expect(getCreationDate(note)).toBe(Date.parse("2026-01-05 09:30:00.000Z"));
        expect(await loadCreationDates([ note ])).toBe(false);
    });

    it("reads an empty answer as no dates", async () => {
        vi.spyOn(server, "post").mockResolvedValue(undefined);

        expect((await loadNoteDates(noteIds(1))).size).toBe(0);
    });

    it("splits a large set into batches", async () => {
        respondWith({});

        await loadNoteDates(noteIds(1500));

        expect(server.post).toHaveBeenCalledTimes(2);
    });
});
