import { describe, expect, it, vi } from "vitest";

import {
    createEmptyState,
    DeliveryRecord,
    endChannel,
    getEntry,
    getHighestRecordSequence,
    MemoryRecordPort,
    parseState,
    RECORD_CHANNEL_LIMIT,
    type RecordState,
    seeSequence,
    serializeState,
    takeRevocation,
    takeSwitching
} from "./delivery_record.js";

const HOUR = 60 * 60 * 1000;

const switching = (channelId: string, activationId: string | null, sequence: number) =>
    ({ channelId, activationId, sequence, isRevoked: false });

/** A port whose writes and reads can be made to fail, and whose writes can be held. */
class FailingPort extends MemoryRecordPort {

    isWriteFailing = false;
    isReadFailing = false;
    isWriteHeld = false;
    writes = 0;
    /** The functions that let a held write go on. */
    readonly heldWrites: (() => void)[] = [];

    override async read() {
        if (this.isReadFailing) {
            throw new Error("unreadable");
        }
        return super.read();
    }

    override async write(text: string) {
        this.writes++;
        if (this.isWriteFailing) {
            throw new Error("disk full");
        }
        if (this.isWriteHeld) {
            await new Promise<void>((resolve) => this.heldWrites.push(resolve));
        }
        return super.write(text);
    }

}

describe("the rules of the delivery record", () => {
    it("takes a switching numbered above its entry, or above the floor for a new channel", () => {
        const state = createEmptyState();
        state.floor = 4;
        expect(takeSwitching(state, switching("c1", "a1", 4))).toBe(true);
        expect(state.channels.has("c1")).toBe(false);

        takeSwitching(state, switching("c1", "a1", 5));
        expect(state.channels.get("c1")).toEqual({ activationId: "a1", isLive: true, sequence: 5 });

        // A replay, or an enabling numbered by a device that had not seen the last switching.
        takeSwitching(state, switching("c1", "a0", 5));
        expect(state.channels.get("c1")?.activationId).toBe("a1");

        // A disabling keeps the last activation, not live.
        takeSwitching(state, switching("c1", null, 6));
        expect(state.channels.get("c1"))
            .toEqual({ activationId: "a1", isLive: false, sequence: 6 });
        takeSwitching(state, { ...switching("c1", "a2", 7), isRevoked: true });
        expect(state.channels.get("c1"))
            .toEqual({ activationId: "a2", isLive: false, sequence: 7 });
    });

    it("raises the sequence of a row that loses, and ends a revoked or gone channel", () => {
        const state = createEmptyState();
        takeSwitching(state, switching("c1", "a1", 2));
        seeSequence(state, "c1", 9);
        seeSequence(state, "c2", 9);
        expect(state.channels.get("c1")?.sequence).toBe(9);
        expect(state.channels.has("c2")).toBe(false);
        expect(getHighestRecordSequence(state)).toBe(9);

        takeRevocation(state, "other");
        expect(state.channels.get("c1")?.isLive).toBe(true);
        takeRevocation(state, "a1");
        expect(state.channels.get("c1")?.isLive).toBe(false);

        takeSwitching(state, switching("c3", "a3", 1));
        endChannel(state, "c3");
        expect(state.channels.get("c3"))
            .toEqual({ activationId: "a3", isLive: false, sequence: 1 });
    });

    it("lets the stopped entry with the lowest sequence give way, and raises the floor", () => {
        const state = createEmptyState();
        for (let index = 0; index < RECORD_CHANNEL_LIMIT; index++) {
            takeSwitching(state, switching(`c${index}`, `a${index}`, index + 10));
        }
        expect(takeSwitching(state, switching("new", "aNew", 5000))).toBe(false);

        takeSwitching(state, switching("c7", null, 6000));
        takeSwitching(state, switching("c3", null, 6001));
        expect(takeSwitching(state, switching("new", "aNew", 6002))).toBe(true);
        expect(state.channels.has("c7")).toBe(false);
        expect(state.floor).toBe(6000);
        // An old activation of the channel that gave way stays below the floor.
        expect(takeSwitching(state, switching("c7", "a7", 6000))).toBe(true);
        expect(state.channels.has("c7")).toBe(false);
    });

    it("writes and reads every field, and refuses text that is not a record", () => {
        const state = createEmptyState();
        state.mark = 41;
        state.floor = 3;
        state.pause = { causes: [ "restore", "rollback" ], sinceMs: 1000 };
        state.confirmedCursor = { cursor: 77, untilMs: 2000 };
        takeSwitching(state, switching("__proto__", "a1", 5));
        const entry = getEntry(state, "key1", 500);
        entry.publicAtMs = 600;
        entry.endedAtMs = 700;
        entry.endedAs = "sent";
        entry.grants.push({ profileId: "p1", claimId: "c1", atMs: 650, isPublic: true });

        const read = parseState(serializeState(state));
        expect(read).toEqual(state);
        expect(read.channels.get("__proto__")?.activationId).toBe("a1");
        const negative = serializeState(state).replace("\"mark\":41", "\"mark\":-1");
        for (const text of [ "{", "[]", "{\"v\":2}", negative ]) {
            expect(() => parseState(text), text).toThrow();
        }
    });

    it("refuses a record whose channel, pause, cursor, entry or grant fails its check", () => {
        const grant = { profileId: "p1", claimId: "c1", atMs: 1, isPublic: true };
        const valid = {
            v: 1, mark: 0, floor: 0, pause: null, confirmedCursor: null,
            ...channelChange({}), ...entryChange({ grants: [ grant ] })
        };
        expect(parseState(JSON.stringify(valid)).entries.get("k1")?.grants).toEqual([ grant ]);

        const changes = [
            { channels: { c1: "live" } }, channelChange({ sequence: -1 }),
            channelChange({ isLive: 1 }), channelChange({ activationId: 7 }),
            { pause: [] }, { pause: { causes: "restore", sinceMs: 1 } },
            { pause: { causes: [ "restore" ], sinceMs: -1 } },
            { pause: { causes: [ "unknown" ], sinceMs: 1 } },
            { confirmedCursor: 5 }, { confirmedCursor: { cursor: -1, untilMs: 1 } },
            { confirmedCursor: { cursor: 1, untilMs: 1.5 } },
            { entries: { k1: null } }, entryChange({ firstAtMs: -1 }), entryChange({ grants: {} }),
            entryChange({ publicAtMs: "1" }), entryChange({ endedAtMs: -1 }),
            entryChange({ grants: [ "p1" ] }),
            entryChange({ grants: [ { ...grant, profileId: 1 } ] }),
            entryChange({ grants: [ { ...grant, claimId: null } ] }),
            entryChange({ grants: [ { ...grant, atMs: -1 } ] }),
            entryChange({ grants: [ { ...grant, isPublic: "yes" } ] })
        ];
        for (const change of changes) {
            const text = JSON.stringify({ ...valid, ...change });
            expect(() => parseState(text), text).toThrow();
        }
    });
});

describe("the queue of the delivery record", () => {
    it("reads a missing record as an empty one and writes the mark of every step", async () => {
        const port = new FailingPort();
        let mark = 12;
        const record = new DeliveryRecord(port, () => mark);
        expect(await record.load()).toBe(true);
        expect(record.wasMissing()).toBe(true);

        mark = 15;
        expect((await record.run(() => "done")).value).toBe("done");
        expect(parseState(port.text ?? "").mark).toBe(15);
    });

    it("keeps a switching whose write failed pending until any write carries it", async () => {
        const port = new FailingPort();
        const record = new DeliveryRecord(port, () => 0);
        await record.load();

        port.isWriteFailing = true;
        const failed = await record.run(() => undefined, [ switching("c1", "a1", 1) ]);
        expect(failed.isWritten).toBe(false);
        expect(record.isPending("c1")).toBe(true);
        // A pending enabling runs nothing yet, and a pending disabling stops a channel at once.
        expect(record.isLive("c1", "a1")).toBe(false);

        port.isWriteFailing = false;
        await record.run((draft) => getEntry(draft, "other-delivery", 1));
        expect(record.isPending("c1")).toBe(false);
        expect(record.isLive("c1", "a1")).toBe(true);
        expect(parseState(port.text ?? "").channels.get("c1")?.isLive).toBe(true);

        port.isWriteFailing = true;
        await record.run(() => undefined, [ switching("c1", null, 2) ]);
        expect(record.isLive("c1", "a1")).toBe(false);
    });

    it("writes nothing while unreadable, and reads the file after a failed write", async () => {
        const port = new FailingPort();
        const record = new DeliveryRecord(port, () => 0);
        port.isReadFailing = true;
        expect(await record.load()).toBe(false);
        expect(record.getState()).toBeNull();
        expect((await record.run(() => 1)).isWritten).toBe(false);
        expect(port.writes).toBe(0);

        port.isReadFailing = false;
        await record.run((draft) => getEntry(draft, "k1", Date.now()));
        port.isWriteFailing = true;
        await record.run((draft) => getEntry(draft, "k2", Date.now()));
        // Another process wrote the file meanwhile: the queue holds what the file holds.
        port.text = serializeState(createEmptyState());
        port.isWriteFailing = false;
        await record.run(() => undefined);
        expect([ ...record.getState()?.entries.keys() ?? [] ]).toEqual([]);
    });

    it("runs its steps one at a time, in order", async () => {
        const record = new DeliveryRecord(new MemoryRecordPort(), () => 0);
        const order: string[] = [];
        await Promise.all([
            record.run((draft) => {
                order.push("first");
                getEntry(draft, "k", Date.now()).grants.push(
                    { profileId: "p", claimId: "c1", atMs: 1, isPublic: false });
            }),
            record.run((draft) => {
                order.push("second");
                return draft.entries.get("k")?.grants.length;
            })
        ]).then(([ , second ]) => expect(second.value).toBe(1));
        expect(order).toEqual([ "first", "second" ]);
    });

    it("settles after the steps queued before, and goes on after a step that throws", async () => {
        const port = new FailingPort();
        const record = new DeliveryRecord(port, () => 0);
        port.isWriteHeld = true;
        const written = record.run((draft) => getEntry(draft, "k1", Date.now()));
        let isSettled = false;
        const settled = record.settle().then(() => {
            isSettled = true;
        });
        await vi.waitFor(() => expect(port.heldWrites).toHaveLength(1));
        expect(isSettled).toBe(false);
        port.isWriteHeld = false;
        port.heldWrites[0]?.();
        await settled;
        expect((await written).isWritten).toBe(true);
        expect(record.getState()?.entries.has("k1")).toBe(true);

        // A step that throws writes nothing, so its switching stays pending.
        const error = new Error("step");
        await expect(record.run(() => {
            throw error;
        }, [ switching("c1", "a1", 1) ])).rejects.toBe(error);
        expect(port.writes).toBe(1);
        expect(record.isPending("c1")).toBe(true);
        expect((await record.run(() => "next")).value).toBe("next");
        expect(record.isLive("c1", "a1")).toBe(true);
    });

    it("keeps a newer switching of a channel pending while a write carries the older one",
        async () => {
            const port = new FailingPort();
            const record = new DeliveryRecord(port, () => 0);
            await record.load();
            port.isWriteHeld = true;
            const older = record.run(() => undefined, [ switching("c1", "a1", 1) ]);
            await vi.waitFor(() => expect(port.heldWrites).toHaveLength(1));
            const newer = record.run(() => undefined, [ switching("c1", null, 2) ]);

            port.heldWrites[0]?.();
            expect((await older).isWritten).toBe(true);
            expect(parseState(port.text ?? "").channels.get("c1")?.isLive).toBe(true);
            expect(record.isPending("c1")).toBe(true);

            await vi.waitFor(() => expect(port.heldWrites).toHaveLength(2));
            port.heldWrites[1]?.();
            expect((await newer).isWritten).toBe(true);
            expect(record.isPending("c1")).toBe(false);
            expect(record.getState()?.channels.get("c1"))
                .toEqual({ activationId: "a1", isLive: false, sequence: 2 });
        });

    it("checks the condition of a step in the queue, and runs and writes nothing without it",
        async () => {
            const port = new MemoryRecordPort();
            const record = new DeliveryRecord(port, () => 0);
            await record.load();
            let isAllowed = true;
            const step = vi.fn((draft: RecordState) => {
                getEntry(draft, "k", Date.now()).endedAtMs = 1;
            });

            // The condition turns false after the step was queued, before it runs.
            const refused = record.run(step, [], () => isAllowed);
            isAllowed = false;
            expect(await refused).toEqual({ isWritten: false, value: undefined });
            expect(step).not.toHaveBeenCalled();
            expect(port.text).toBeNull();

            isAllowed = true;
            expect(await record.run(step, [], () => isAllowed))
                .toEqual({ isWritten: true, value: undefined });
            expect(record.getState()?.entries.get("k")?.endedAtMs).toBe(1);
        });

    it("drops the entries first written 48 hours ago or earlier at every write", async () => {
        const port = new FailingPort();
        const record = new DeliveryRecord(port, () => 0);
        const nowMs = Date.now();
        await record.run((draft) => {
            getEntry(draft, "old", nowMs - 48 * HOUR);
            getEntry(draft, "recent", nowMs - 47 * HOUR);
        });

        const kept = [
            [ ...record.getState()?.entries.keys() ?? [] ],
            [ ...parseState(port.text ?? "").entries.keys() ]
        ];
        expect(kept).toEqual([ [ "recent" ], [ "recent" ] ]);
    });
});

describe("the mark of the delivery record", () => {
    it("keeps the mark it holds while no database is open", async () => {
        const port = new MemoryRecordPort();
        let isOpen = true;
        const record = new DeliveryRecord(port, () => {
            if (!isOpen) {
                throw new Error("no database");
            }
            return 30;
        });
        await record.run(() => undefined);
        isOpen = false;
        expect((await record.run((draft) => {
            draft.pause = { causes: [ "restore" ], sinceMs: 1 };
        })).isWritten).toBe(true);
        expect(parseState(port.text ?? ""))
            .toMatchObject({ mark: 30, pause: { causes: [ "restore" ] } });
    });
});

/** A `channels` field with the channel `c1`; `fields` replace its defaults. */
function channelChange(fields: Record<string, unknown>) {
    return { channels: { c1: { activationId: null, isLive: false, sequence: 1, ...fields } } };
}

/** An `entries` field with the entry `k1`; `fields` replace its defaults. */
function entryChange(fields: Record<string, unknown>) {
    return { entries: { k1: { firstAtMs: 1, grants: [], ...fields } } };
}
