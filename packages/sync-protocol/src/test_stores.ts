import { openDatabase } from "../dev/node_database.js";
import { MemoryContentStore } from "./memory_content_store.js";
import { MemoryRelayStore } from "./memory_relay_store.js";
import { MemoryReplicaStore } from "./memory_replica_store.js";
import type { SqlDatabase } from "./sql_database.js";
import { SqliteContentStore } from "./sqlite_content_store.js";
import { SqliteRelayStore } from "./sqlite_relay_store.js";
import { SqliteReplicaStore } from "./sqlite_replica_store.js";
import type { StateCheck } from "./state_hash.js";

/** The project `sqlite` of `vite.config.ts` runs the same specs with the stores in SQLite. */
export const isSqlite = process.env.TEST_STORES === "sqlite";

class TestSqliteReplicaStore extends SqliteReplicaStore {
    constructor(private readonly connection: SqlDatabase, log: string, expectedState?: StateCheck) {
        super(connection, log, expectedState);
    }

    /** Returns a store that knows only what is in the database. */
    reopen() {
        return new TestSqliteReplicaStore(this.connection, "");
    }

    get accepted() {
        return new Map(this.readAccepted());
    }
}

class TestSqliteRelayStore extends SqliteRelayStore {
    get changes() {
        return [ ...this.getChanges(0) ];
    }
}

class TestSqliteContentStore extends SqliteContentStore {
    constructor(database = openDatabase(), readonly blobs = new Map<string, Uint8Array>()) {
        super(database, async (blobId, start, end) => {
            const blob = blobs.get(blobId);
            if (!blob) {
                throw new Error(`The blob ${blobId} isn't on this device`);
            }

            return blob.slice(start, end);
        });
    }
}

export type TestReplicaStore = MemoryReplicaStore | TestSqliteReplicaStore;
export type TestRelayStore = MemoryRelayStore | TestSqliteRelayStore;
export type TestContentStore = MemoryContentStore | TestSqliteContentStore;

export function createReplicaStore(log: string, expectedState?: StateCheck): TestReplicaStore {
    return isSqlite ? new TestSqliteReplicaStore(openDatabase(), log, expectedState) : new MemoryReplicaStore(log, expectedState);
}

/** Returns the store as it is after a restart of the app. */
export function reopen(store: TestReplicaStore) {
    return store instanceof TestSqliteReplicaStore ? store.reopen() : store;
}

export function createRelayStore(log: string): TestRelayStore {
    return isSqlite ? new TestSqliteRelayStore(openDatabase(), log) : new MemoryRelayStore(log);
}

export function createContentStore(): TestContentStore {
    return isSqlite ? new TestSqliteContentStore() : new MemoryContentStore();
}
