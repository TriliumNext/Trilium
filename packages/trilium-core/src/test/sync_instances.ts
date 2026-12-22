/**
 * @module
 *
 * Instances that sync inside one process, for specs. Each instance is a copy of the database of the
 * spec. Running code on an instance swaps its database in, reloads becca and sets the fake clock to
 * the instance's time. Pushes and pulls go through `updateEntities()` as `sync.ts` and the sync
 * routes drive it, with cursors that skip the changes an instance received from the other side.
 */
import type { EntityChange } from "@triliumnext/commons";
import { vi } from "vitest";

import becca_loader from "../becca/becca_loader.js";
import * as cls from "../services/context.js";
import entityChangesService from "../services/entity_changes.js";
import { getSql } from "../services/sql/index.js";
import type { SetAsideDatabase } from "../services/sql/types.js";
import syncService from "../services/sync.js";
import syncUpdateService from "../services/sync_update.js";

export interface SyncInstance {
    readonly name: string;
    /** The database of the instance while another one runs. */
    database: SetAsideDatabase;
    clockOffsetMs: number;
    lastSyncedPush: number;
    lastSyncedPull: number;
}

export interface TransferOptions {
    /** The number of entity changes per request. */
    batchSize?: number;
    /** Stops after this many requests, as a sync that is interrupted does. */
    maxBatches?: number;
}

export type FakedTimers = NonNullable<Parameters<typeof vi.useFakeTimers>[0]>["toFake"];

/** The most rounds of `settle()`. A spec then finds the instances apart. */
const MAX_ROUNDS = 10;

export default class SyncInstances {

    readonly server: SyncInstance;
    private readonly original: Uint8Array;
    private readonly originalMaxId: number;
    protected active: SyncInstance | null = null;
    private readonly instances: SyncInstance[] = [];
    private timeMs: number;

    /**
     * Starts the fake clock at `startMs` and makes the sync server.
     *
     * @param toFake what the fake clock replaces; timers run only when a spec advances them.
     */
    constructor(startMs: number, toFake: FakedTimers = [ "Date" ]) {
        vi.useFakeTimers({ toFake });
        this.timeMs = startMs;
        this.original = getSql().serialize();
        this.originalMaxId = getMaxEntityChangeId();
        this.server = this.create("server");
    }

    /** A new instance: a copy of the database of the spec, with nothing to push or pull. */
    create(name: string): SyncInstance {
        const instance: SyncInstance = {
            name,
            database: { bytes: this.original },
            clockOffsetMs: 0,
            lastSyncedPush: this.originalMaxId,
            lastSyncedPull: this.originalMaxId
        };
        this.instances.push(instance);
        return instance;
    }

    /** Runs `fn` on the instance, in a CLS context, at the instance's time. */
    run<T>(instance: SyncInstance, fn: () => T): T {
        if (this.active !== instance) {
            if (this.active) {
                this.active.database = getSql().setAside();
            }
            getSql().restore(instance.database);
            this.active = instance;
            cls.init(() => becca_loader.load());
            entityChangesService.recalculateMaxEntityChangeId();
        }

        vi.setSystemTime(this.timeMs + instance.clockOffsetMs);
        return cls.init(fn);
    }

    advance(ms: number) {
        this.timeMs += ms;
    }

    /** Pushes the changes of a client to the server, and returns the number of records sent. */
    push(client: SyncInstance, options: TransferOptions = {}) {
        return this.transfer(client, this.server, "lastSyncedPush", options);
    }

    /** Pulls the changes of the server to a client, and returns the number of records sent. */
    pull(client: SyncInstance, options: TransferOptions = {}) {
        return this.transfer(this.server, client, "lastSyncedPull", options);
    }

    /** One sync run of a client: the login, a push, a pull and a push again. */
    sync(client: SyncInstance) {
        // At login, a client lowers a pull cursor beyond the server's newest change to it.
        client.lastSyncedPull = Math.min(client.lastSyncedPull,
            this.run(this.server, getMaxEntityChangeId));
        return this.push(client) + this.pull(client) + this.push(client);
    }

    /** Syncs every client, round after round, until a round sends nothing. */
    settle(clients: SyncInstance[]) {
        let isMoving = true;
        for (let round = 0; round < MAX_ROUNDS && isMoving; round++) {
            isMoving = clients.reduce((sent, client) => sent + this.sync(client), 0) > 0;
        }
    }

    /** Closes the databases of the instances, puts the database of the spec back and stops the fake clock. */
    dispose() {
        for (const instance of this.instances) {
            // Each restore closes the database that was open, and the rebuild below the last one.
            if (instance !== this.active && "connection" in instance.database) {
                getSql().restore(instance.database);
            }
        }
        getSql().rebuildFromBuffer(this.original);
        this.active = null;
        cls.init(() => becca_loader.load());
        entityChangesService.recalculateMaxEntityChangeId();
        vi.useRealTimers();
    }

    /**
     * Sends the entity changes of `from` after the cursor, except those it received from `to`.
     * Local changes have the instance ID of the process, received ones the sender's name.
     */
    private transfer(
        from: SyncInstance,
        to: SyncInstance,
        cursor: "lastSyncedPush" | "lastSyncedPull",
        { batchSize = 1000, maxBatches = Infinity }: TransferOptions
    ) {
        const client = from === this.server ? to : from;
        let sent = 0;
        for (let batch = 0; batch < maxBatches; batch++) {
            const read = this.readBatch(from, to, client[cursor], batchSize);
            if (!read) {
                break;
            }
            client[cursor] = read.lastId;

            this.run(to, () => getSql().transactional(() =>
                syncUpdateService.updateEntities(read.records, from.name)));
            sent += read.records.length;
        }
        return sent;
    }

    /**
     * The next batch of the entity changes of `from` after the ID `after`, except those it received
     * from `to`, with the ID of its last change, or `null` when none is left.
     */
    protected readBatch(from: SyncInstance, to: SyncInstance, after: number, batchSize: number) {
        return this.run(from, () => {
            const changes = getSql().getRows<EntityChange>(/*sql*/`SELECT * FROM entity_changes
                WHERE isSynced = 1 AND id > ? ORDER BY id LIMIT ?`, [ after, batchSize ]);
            const lastId = changes.at(-1)?.id;
            return lastId
                ? {
                    records: syncService.getEntityChangeRecords(
                        changes.filter((change) => change.instanceId !== to.name)),
                    lastId
                }
                : null;
        });
    }
}

function getMaxEntityChangeId() {
    return getSql().getValue<number>("SELECT COALESCE(MAX(id), 0) FROM entity_changes");
}
