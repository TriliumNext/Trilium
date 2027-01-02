import { describe, expect, it } from "vitest";

import { MemoryRelayStore } from "./memory_relay_store.js";
import { MemoryReplicaStore } from "./memory_replica_store.js";
import type { RegisterKey } from "./register_key.js";
import { pushChange, readStream } from "./relay.js";
import { type Conflict, Replica } from "./replica.js";
import { createTestKey, open, seal } from "./test_encryption.js";
import { decodeMessage, encodeMessage, type Message } from "./wire_format.js";

const LOG = "L1";
const SEEDS = 1500;
const STEPS = 150;
const NOTES = [ "n1", "n2" ];

const NAMES = new Map(NOTES.flatMap((note) => [ "existence", "title", "content" ].map((field) => [ createTestKey(`${note}/${field}`), { note, field } ])));

const key = (note: string, field: string) => createTestKey(`${note}/${field}`);
const noteOf = (register: RegisterKey) => NAMES.get(register)?.note;
const fieldOf = (register: RegisterKey) => NAMES.get(register)?.field;

/** A value is the set of the edits that it contains, so a lost edit is a missing element. */
const toEdits = (value: string | undefined) => new Set(value ? value.split(",") : []);
const toValue = (edits: Iterable<string>) => [ ...new Set(edits) ].sort().join(",");
const isDeleted = (value: string | undefined) => value?.startsWith("deleted") ?? false;

/** Everything random comes from the seed, so a failure can be run again. */
function createRandom(seed: number) {
    let state = seed;
    const next = () => {
        state = (state + 0x6D2B79F5) | 0;
        let value = Math.imul(state ^ (state >>> 15), 1 | state);
        value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
        return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    };
    return {
        below: (limit: number) => Math.floor(next() * limit),
        pick: <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)]
    };
}

class Simulation {
    readonly relay = new MemoryRelayStore(LOG);
    readonly devices = [ "A", "B", "C" ].map((id) => ({ id, store: new MemoryReplicaStore(LOG) }));
    /** The edits that a resolution left out, and told the user about. */
    readonly recorded = new Set<string>();
    readonly edits = new Set<string>();
    readonly random: ReturnType<typeof createRandom>;
    /** Messages on their way. The network delivers them in any order, more than once, or never. */
    private network: { deviceId: string, deliver: () => void }[] = [];
    private lastId = 0;

    constructor(seed: number) {
        this.random = createRandom(seed);
    }

    /** A new object for each call, as if the app had been restarted since the last one. */
    replica(device: { id: string, store: MemoryReplicaStore }) {
        return new Replica(device.store, {
            deviceId: device.id,
            createId: () => `c${++this.lastId}`,
            resolve: (conflict) => this.resolve(conflict)
        });
    }

    step() {
        const device = this.random.pick(this.devices);
        const action = this.random.below(20);
        if (action < 5) {
            this.edit(device);
        } else if (action < 6) {
            this.delete(device);
        } else if (action < 9) {
            this.push(device, false);
        } else if (action < 10) {
            this.push(device, true);
        } else if (action < 12) {
            this.requestStream(device);
        } else if (action < 18) {
            this.deliver();
        } else if (action < 19 && this.network.length > 0) {
            this.network.splice(this.random.below(this.network.length), 1);
        } else {
            this.network = this.network.filter(({ deviceId }) => deviceId !== device.id);
        }
    }

    /** Lets every device finish over a network without faults. Returns whether they did. */
    settle() {
        for (let round = 0; round < 50; round++) {
            for (const device of this.devices) {
                this.requestStream(device);
                this.deliverAll();
                this.push(device, true);
                this.deliverAll();
            }
            if (this.devices.every(({ store }) => store.getOutbox().length === 0 && store.getCursor().seq === this.relay.getLog().end)) {
                return true;
            }
        }
        return false;
    }

    private edit(device: Simulation["devices"][number]) {
        const replica = this.replica(device);
        const note = this.random.pick(NOTES);
        const existence = key(note, "existence");
        if (isDeleted(replica.getValue(existence))) {
            return;
        }

        const register = key(note, this.random.pick([ "title", "content" ]));
        const edit = `e${this.edits.size + 1}`;
        this.edits.add(edit);
        replica.write(new Map([ [ register, toValue([ ...toEdits(replica.getValue(register)), edit ]) ] ]), [ existence ]);
    }

    /** The deletion names the edits that its device knew, to find out whether it removed others. */
    private delete(device: Simulation["devices"][number]) {
        const replica = this.replica(device);
        const note = this.random.pick(NOTES);
        const existence = key(note, "existence");
        if (!isDeleted(replica.getValue(existence))) {
            const known = [ "title", "content" ].flatMap((field) => [ ...toEdits(replica.getValue(key(note, field))) ]);
            replica.write(new Map([ [ existence, `deleted:${toValue(known)}` ] ]));
        }
    }

    private resolve({ writes, changedByOthers, readByOthers }: Conflict) {
        const result = new Map<RegisterKey, string>();
        for (const [ register, { accepted, local } ] of writes) {
            if (fieldOf(register) === "existence") {
                // The edit wins, and a deletion that was accepted first stays.
                if (isDeleted(local) && (readByOthers.has(register) || changedByOthers.has(register))) {
                    continue;
                }
                result.set(register, local);
            } else if (!changedByOthers.has(register)) {
                result.set(register, local);
            } else if (fieldOf(register) === "content") {
                result.set(register, toValue([ ...toEdits(accepted), ...toEdits(local) ]));
            } else {
                // The accepted title stays, and the other one is recorded.
                this.record(local);
            }
        }

        for (const note of NOTES) {
            const existence = key(note, "existence");
            const own = writes.get(existence);
            if (own) {
                // Both devices deleted the note, so the edits that the chain made in between go too.
                if (isDeleted(own.accepted) && !result.has(existence)) {
                    this.discard(note, writes, result);
                }
            } else if (changedByOthers.has(existence)) {
                // An edit of a note that another device deleted brings it back, or is discarded.
                if (this.random.below(2) === 0) {
                    result.set(existence, "exists");
                } else {
                    this.discard(note, writes, result);
                }
            }
        }
        return result;
    }

    private discard(note: string, writes: Conflict["writes"], result: Map<RegisterKey, string>) {
        for (const [ register, { local } ] of writes) {
            if (noteOf(register) === note && fieldOf(register) !== "existence") {
                this.record(local);
                result.delete(register);
            }
        }
    }

    private record(value: string) {
        for (const edit of toEdits(value)) {
            this.recorded.add(edit);
        }
    }

    private push(device: Simulation["devices"][number], again: boolean) {
        for (const outgoing of this.replica(device).takeOutgoing(again)) {
            this.sendToRelay(device, { type: "push", changes: [ seal(outgoing) ] });
        }
    }

    private requestStream(device: Simulation["devices"][number]) {
        this.sendToRelay(device, { type: "read", cursor: device.store.getCursor() });
    }

    private handleOnRelay(sender: Simulation["devices"][number], message: Message) {
        if (message.type === "read") {
            this.sendStream(sender, message.cursor.seq);
        } else if (message.type === "push") {
            for (const change of message.changes) {
                const answer = pushChange(this.relay, change);
                this.sendToDevice(sender, { type: "answer", clientChangeId: change.metadata.clientChangeId, answer });
                if (answer.type === "accepted" && answer.isNew) {
                    for (const receiver of this.devices) {
                        this.sendStream(receiver, answer.seq - 1);
                    }
                }
            }
        }
    }

    private handleOnDevice(device: Simulation["devices"][number], message: Message) {
        if (message.type === "answer") {
            this.replica(device).receiveAnswer(message.clientChangeId, message.answer);
        } else if (message.type === "stream") {
            this.replica(device).receiveStream(open(message.part));
        }
    }

    private sendStream(device: Simulation["devices"][number], after: number) {
        this.sendToDevice(device, { type: "stream", part: readStream(this.relay, device.id, after) });
    }

    private sendToRelay(device: Simulation["devices"][number], message: Message) {
        const data = encodeMessage(message);
        this.network.push({ deviceId: device.id, deliver: () => this.handleOnRelay(device, decodeMessage(data)) });
    }

    private sendToDevice(device: Simulation["devices"][number], message: Message) {
        const data = encodeMessage(message);
        this.network.push({ deviceId: device.id, deliver: () => this.handleOnDevice(device, decodeMessage(data)) });
    }

    private deliver() {
        if (this.network.length > 0) {
            const index = this.random.below(this.network.length);
            const message = this.network[index];
            // Some messages stay in the network, and arrive again later.
            if (this.random.below(5) > 0) {
                this.network.splice(index, 1);
            }
            message.deliver();
        }
    }

    private deliverAll() {
        for (let message = this.network.shift(); message; message = this.network.shift()) {
            message.deliver();
        }
    }
}

function check(simulation: Simulation) {
    const [ first, ...others ] = simulation.devices.map(({ store }) => store.accepted);
    for (const other of others) {
        expect([ ...other ].sort()).toEqual([ ...first ].sort());
    }

    const value = (note: string, field: string) => first.get(key(note, field))?.value;
    const kept = new Set<string>();
    for (const note of NOTES) {
        const edits = [ ...toEdits(value(note, "title")), ...toEdits(value(note, "content")) ];
        for (const edit of edits) {
            kept.add(edit);
        }
        const existence = value(note, "existence");
        if (isDeleted(existence)) {
            const known = toEdits(existence?.slice("deleted:".length));
            expect(edits.filter((edit) => !known.has(edit)), "edits deleted without being known").toEqual([]);
        }
    }

    const lost = [ ...simulation.edits ].filter((edit) => !kept.has(edit) && !simulation.recorded.has(edit));
    expect(lost, "edits lost without a record").toEqual([]);
}

describe("simulation", () => {
    it("ends with the same data on all devices, and loses no edit silently", { timeout: 180_000 }, () => {
        let conflicts = 0;
        for (let seed = 1; seed <= SEEDS; seed++) {
            try {
                const simulation = new Simulation(seed);
                for (let step = 0; step < STEPS; step++) {
                    simulation.step();
                }
                expect(simulation.settle(), "the devices finish").toBe(true);
                check(simulation);
                conflicts += simulation.recorded.size;
            } catch (error) {
                throw new Error(`Seed ${seed} fails: ${error}`, { cause: error });
            }
        }

        // Without conflicts, the simulation would prove nothing.
        expect(conflicts).toBeGreaterThan(SEEDS);
    });
});
