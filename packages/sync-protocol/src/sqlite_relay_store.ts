import { fromHex } from "./bytes.js";
import type { Change, SequenceNumber } from "./change.js";
import type { RegisterKey } from "./register_key.js";
import type { ChunkState, RegisterState, RelayStore, StreamEntry } from "./relay.js";
import { parseSnapshot, type SignedSnapshot, type Snapshot } from "./snapshot.js";
import { createTables, type SqlDatabase } from "./sql_database.js";
import { decodeChange, encodeChange } from "./wire_format.js";

interface RegisterRow {
    head: number | null;
    deviceId: string;
    clientChangeId: string;
    lastRead: number | null;
    lastReadDevice: string;
    lastReadOther: number;
    chunks: string | null;
}

const TABLES = [
    "sync2_relay_log (id INTEGER PRIMARY KEY CHECK (id = 1), log TEXT NOT NULL)",
    `sync2_relay_changes (
        seq INTEGER PRIMARY KEY, deviceId TEXT NOT NULL, clientChangeId TEXT NOT NULL, change BLOB NOT NULL,
        UNIQUE (deviceId, clientChangeId)
    )`,
    "sync2_relay_counters (deviceId TEXT PRIMARY KEY, counter INTEGER NOT NULL)",
    // The device and the ID of the last write are those of its change.
    `sync2_relay_registers (
        registerKey BLOB PRIMARY KEY, head INTEGER, lastRead INTEGER, lastReadDevice TEXT, lastReadOther INTEGER NOT NULL, chunks TEXT
    ) WITHOUT ROWID`,
    "sync2_relay_chunks (chunkId TEXT PRIMARY KEY, deviceId TEXT NOT NULL, hash BLOB NOT NULL, uses INTEGER NOT NULL, unusedSince INTEGER)",
    "sync2_relay_snapshots (scope TEXT PRIMARY KEY, signedPart BLOB NOT NULL, signature BLOB NOT NULL)"
];

/** The data of a relay in SQLite, without the bytes of the chunks. A database has only one document. */
export class SqliteRelayStore implements RelayStore {
    /** @param logId is for a new document. The database keeps the one that it has. */
    constructor(private readonly database: SqlDatabase, logId: string) {
        database.transaction(() => {
            createTables(database, TABLES);
            database.run("CREATE INDEX IF NOT EXISTS sync2_relay_unused_chunks ON sync2_relay_chunks (unusedSince) WHERE unusedSince IS NOT NULL");
            database.run("INSERT INTO sync2_relay_log (id, log) VALUES (1, ?) ON CONFLICT (id) DO NOTHING", logId);
        });
    }

    transaction<T>(action: () => T) {
        return this.database.transaction(action);
    }

    durableTransaction<T>(action: () => T) {
        return this.database.durableTransaction(action);
    }

    getLog() {
        const row = this.database.get<{ log: string, seq: number | null }>("SELECT log, (SELECT MAX(seq) FROM sync2_relay_changes) AS seq FROM sync2_relay_log");
        if (!row) {
            throw new Error("The database has lost the log of the relay");
        }

        return { id: row.log, end: row.seq ?? 0 };
    }

    getCounter(deviceId: string) {
        return this.database.get<{ counter: number }>("SELECT counter FROM sync2_relay_counters WHERE deviceId = ?", deviceId)?.counter ?? 0;
    }

    setCounter(deviceId: string, counter: number) {
        this.database.run("INSERT OR REPLACE INTO sync2_relay_counters (deviceId, counter) VALUES (?, ?)", deviceId, counter);
    }

    findAccepted(deviceId: string, clientChangeId: string) {
        return this.database.get<{ seq: number }>("SELECT seq FROM sync2_relay_changes WHERE deviceId = ? AND clientChangeId = ?", deviceId, clientChangeId)?.seq;
    }

    getRegister(key: RegisterKey): RegisterState | undefined {
        const row = this.database.get<RegisterRow>(
            `SELECT head, deviceId, clientChangeId, lastRead, lastReadDevice, lastReadOther, chunks
            FROM sync2_relay_registers LEFT JOIN sync2_relay_changes ON seq = head WHERE registerKey = ?`, fromHex(key)
        );
        return row && {
            head: row.head === null ? null : { seq: row.head, deviceId: row.deviceId, clientChangeId: row.clientChangeId },
            lastRead: row.lastRead === null ? null : { seq: row.lastRead, deviceId: row.lastReadDevice },
            lastReadOther: row.lastReadOther,
            chunks: row.chunks ? JSON.parse(row.chunks) as string[] : []
        };
    }

    setRegister(key: RegisterKey, { head, lastRead, lastReadOther, chunks }: RegisterState) {
        this.database.run(
            "INSERT OR REPLACE INTO sync2_relay_registers (registerKey, head, lastRead, lastReadDevice, lastReadOther, chunks) VALUES (?, ?, ?, ?, ?, ?)",
            fromHex(key), head?.seq ?? null, lastRead?.seq ?? null, lastRead?.deviceId ?? null, lastReadOther, chunks.length > 0 ? JSON.stringify(chunks) : null
        );
    }

    getChunk(chunkId: string): ChunkState | undefined {
        const row = this.database.get<ChunkState>("SELECT deviceId, hash, uses, unusedSince FROM sync2_relay_chunks WHERE chunkId = ?", chunkId);
        return row && { ...row };
    }

    setChunk(chunkId: string, { deviceId, hash, uses, unusedSince }: ChunkState) {
        this.database.run("INSERT OR REPLACE INTO sync2_relay_chunks (chunkId, deviceId, hash, uses, unusedSince) VALUES (?, ?, ?, ?, ?)",
            chunkId, deviceId, hash, uses, unusedSince);
    }

    deleteChunk(chunkId: string) {
        this.database.run("DELETE FROM sync2_relay_chunks WHERE chunkId = ?", chunkId);
    }

    getUnusedChunks(before: number) {
        return this.database.all<{ chunkId: string }>("SELECT chunkId FROM sync2_relay_chunks WHERE unusedSince < ?", before).map(({ chunkId }) => chunkId);
    }

    /** Leaves out those that a newer version of the relay has stored. */
    getSnapshots() {
        return this.database.all<SignedSnapshot>("SELECT signedPart, signature FROM sync2_relay_snapshots").map(parseSnapshot).filter((snapshot) => snapshot !== null);
    }

    setSnapshot({ record, signedPart, signature }: Snapshot) {
        this.database.run("INSERT OR REPLACE INTO sync2_relay_snapshots (scope, signedPart, signature) VALUES (?, ?, ?)", record.scope, signedPart, signature);
    }

    append(seq: SequenceNumber, change: Change) {
        const { deviceId, clientChangeId } = change.metadata;
        this.database.run("INSERT INTO sync2_relay_changes (seq, deviceId, clientChangeId, change) VALUES (?, ?, ?, ?)", seq, deviceId, clientChangeId, encodeChange(change));
    }

    /** Reads one change at a time, as a caller often stops after a few large ones. */
    * getChanges(after: SequenceNumber): Generator<StreamEntry> {
        const readNext = (seq: SequenceNumber) =>
            this.database.get<{ seq: number, change: Uint8Array }>("SELECT seq, change FROM sync2_relay_changes WHERE seq > ? ORDER BY seq LIMIT 1", seq);
        for (let row = readNext(after); row; row = readNext(row.seq)) {
            yield { seq: row.seq, change: decodeChange(row.change) };
        }
    }
}
