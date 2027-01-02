import { fromHex, toHex } from "./bytes.js";
import type { LogPosition } from "./change.js";
import type { WriteDetails } from "./change_crypto.js";
import type { RegisterKey } from "./register_key.js";
import { formatRegisterName, parseRegisterName } from "./register_name.js";
import type { AcceptedWrite, OutboxChange, ReplicaStore, SnapshotLoading } from "./replica.js";
import { createTables, type SqlDatabase } from "./sql_database.js";
import { EMPTY_STATE_HASH, type StateCheck } from "./state_hash.js";

interface StateRow {
    log: string;
    seq: number;
    stateHash: Uint8Array;
    expectedSeq: number | null;
    expectedHash: Uint8Array | null;
    loadingPart: Uint8Array | null;
    loadingBlocks: number;
    outboxVersion: number;
}

interface RegisterRow {
    registerKey: Uint8Array;
    seq: number;
    deviceId: string;
    clientChangeId: string;
    value: string | null;
    name: string | null;
    time: number;
    minReaderVersion: string;
    migratedFrom: string | null;
}

interface OutboxRow {
    clientChangeId: string;
    position: number;
    seen: number;
    counter: number | null;
    status: OutboxChange["status"];
    conflicts: string;
    checkedUpTo: number;
    registers: string;
    sealed: Uint8Array | null;
}

/** The outbox as it was last read or written. Reading it from the tables takes longer with each change in it. */
interface CachedOutbox {
    version: number;
    changes: readonly OutboxChange[];
    positions: ReadonlyMap<string, number>;
}

/** A snapshot that is being made, and the rows that changed since its start. */
interface Reader {
    /** The last register that was read, or an empty text. */
    after: string;
    /** What the later registers were at the start, or `undefined` for those that didn't exist. */
    replaced: Map<RegisterKey, AcceptedWrite | undefined>;
}

const TABLES = [
    `sync2_replica (
        id INTEGER PRIMARY KEY CHECK (id = 1), log TEXT NOT NULL, seq INTEGER NOT NULL DEFAULT 0, counter INTEGER NOT NULL DEFAULT 0, stateHash BLOB NOT NULL,
        expectedSeq INTEGER, expectedHash BLOB, loadingPart BLOB, loadingBlocks INTEGER NOT NULL DEFAULT 0, outboxVersion REAL NOT NULL DEFAULT 0
    )`,
    `sync2_registers (
        registerKey BLOB PRIMARY KEY, seq INTEGER NOT NULL, deviceId TEXT NOT NULL, clientChangeId TEXT NOT NULL, value TEXT,
        name TEXT, time INTEGER, minReaderVersion TEXT, migratedFrom TEXT
    )`,
    `sync2_outbox (
        clientChangeId TEXT PRIMARY KEY, position INTEGER NOT NULL, seen INTEGER NOT NULL, counter INTEGER, status TEXT NOT NULL,
        conflicts TEXT NOT NULL, checkedUpTo INTEGER NOT NULL
    )`,
    // The status of a change is updated several times, so its larger parts are in rows of their own.
    "sync2_outbox_registers (clientChangeId TEXT PRIMARY KEY, registers TEXT NOT NULL)",
    "sync2_outbox_sealed (clientChangeId TEXT PRIMARY KEY, sealed BLOB NOT NULL)"
];

const ROWS_PER_PAGE = 200;

/** The data of a device in SQLite. A database has only one document, and the host creates only one store for it. */
export class SqliteReplicaStore implements ReplicaStore {
    private cached: CachedOutbox | null = null;
    private readonly readers = new Set<Reader>();

    /**
     * Continues with what the database holds. The other parameters are for the first start: the log of the
     * relay, and what the device that invited this one sent together with the keys.
     */
    constructor(private readonly database: SqlDatabase, log: string, expectedState: StateCheck | null = null) {
        database.transaction(() => {
            createTables(database, TABLES);
            database.run(
                "INSERT INTO sync2_replica (id, log, stateHash, expectedSeq, expectedHash) VALUES (1, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING",
                log, EMPTY_STATE_HASH, expectedState?.seq ?? null, expectedState?.stateHash ?? null
            );
        });
    }

    transaction<T>(action: () => T) {
        return this.database.transaction(action);
    }

    durableTransaction<T>(action: () => T) {
        return this.database.durableTransaction(action);
    }

    getCursor(): LogPosition {
        const { log, seq } = this.readState("log, seq");
        return { log, seq };
    }

    setCursor({ log, seq }: LogPosition) {
        this.database.run("UPDATE sync2_replica SET log = ?, seq = ?", log, seq);
    }

    takeCounter() {
        return this.readRow<{ counter: number }>("UPDATE sync2_replica SET counter = counter + 1 RETURNING counter").counter;
    }

    getAccepted(key: RegisterKey) {
        const row = this.database.get<RegisterRow>("SELECT * FROM sync2_registers WHERE registerKey = ?", fromHex(key));
        return row && toAcceptedWrite(row);
    }

    setAccepted(key: RegisterKey, write: AcceptedWrite) {
        for (const { after, replaced } of this.readers) {
            if (key > after && !replaced.has(key)) {
                replaced.set(key, this.getAccepted(key));
            }
        }

        const { seq, deviceId, clientChangeId, value, details } = write;
        this.database.run(
            `INSERT INTO sync2_registers (registerKey, seq, deviceId, clientChangeId, value, name, time, minReaderVersion, migratedFrom)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT (registerKey) DO UPDATE SET seq = excluded.seq, deviceId = excluded.deviceId, clientChangeId = excluded.clientChangeId,
                value = excluded.value, name = excluded.name, time = excluded.time, minReaderVersion = excluded.minReaderVersion,
                migratedFrom = excluded.migratedFrom`,
            fromHex(key), seq, deviceId, clientChangeId, value ?? null, details ? formatRegisterName(details.name) : null,
            details?.time ?? null, details?.minReaderVersion ?? null, details?.migratedFrom ? JSON.stringify(details.migratedFrom) : null
        );
    }

    /** The registers of an entity follow each other, as their keys start with its handle. */
    readAccepted() {
        // This is outside the generator, which would run only once the first row is read.
        const reader: Reader = { after: "", replaced: new Map() };
        this.readers.add(reader);
        return this.readPages(reader);
    }

    clearAccepted() {
        if (this.readers.size > 0) {
            throw new Error("The registers can't be deleted while a snapshot is made of them");
        }

        this.database.run("DELETE FROM sync2_registers");
    }

    getStateHash() {
        return this.readState("stateHash").stateHash;
    }

    setStateHash(hash: Uint8Array) {
        this.database.run("UPDATE sync2_replica SET stateHash = ?", hash);
    }

    getExpectedState(): StateCheck | null {
        const { expectedSeq, expectedHash } = this.readState("expectedSeq, expectedHash");
        return expectedSeq !== null && expectedHash ? { seq: expectedSeq, stateHash: expectedHash } : null;
    }

    setExpectedState(expected: StateCheck | null) {
        this.database.run("UPDATE sync2_replica SET expectedSeq = ?, expectedHash = ?", expected?.seq ?? null, expected?.stateHash ?? null);
    }

    getLoading(): SnapshotLoading | null {
        const { loadingPart, loadingBlocks } = this.readState("loadingPart, loadingBlocks");
        return loadingPart && { signedPart: loadingPart, blocks: loadingBlocks };
    }

    setLoading(loading: SnapshotLoading | null) {
        this.database.run("UPDATE sync2_replica SET loadingPart = ?, loadingBlocks = ?", loading?.signedPart ?? null, loading?.blocks ?? 0);
    }

    getOutbox() {
        return this.readOutbox().changes;
    }

    setOutbox(outbox: readonly OutboxChange[]) {
        this.database.transaction(() => {
            const { changes, positions: oldPositions } = this.readOutbox();
            if (outbox.length === changes.length && outbox.every((change, index) => change === changes[index])) {
                return;
            }

            const known = new Map(changes.map((change) => [ change.clientChangeId, change ]));
            const positions = new Map<string, number>();
            let last = 0;
            for (const change of outbox) {
                const { clientChangeId } = change;
                const old = known.get(clientChangeId);
                const oldPosition = oldPositions.get(clientChangeId) ?? 0;
                // A change that takes the place of others gets a position of theirs, so those after it keep their own.
                last = Math.max(last + 1, oldPosition);
                positions.set(clientChangeId, last);
                known.delete(clientChangeId);
                if (old !== change || last !== oldPosition) {
                    this.writeChange(change, last, old);
                }
            }
            for (const clientChangeId of known.keys()) {
                for (const table of [ "sync2_outbox", "sync2_outbox_registers", "sync2_outbox_sealed" ]) {
                    this.database.run(`DELETE FROM ${table} WHERE clientChangeId = ?`, clientChangeId);
                }
            }

            // If it counted up, it could repeat after the host has undone a transaction, and hide a write of another store.
            const version = Math.random();
            this.database.run("UPDATE sync2_replica SET outboxVersion = ?", version);
            this.cached = { version, changes: outbox, positions };
        });
    }

    private readOutbox(): CachedOutbox {
        const { outboxVersion: version } = this.readState("outboxVersion");
        if (this.cached?.version !== version) {
            const rows = this.database.all<OutboxRow>(
                `SELECT * FROM sync2_outbox JOIN sync2_outbox_registers USING (clientChangeId) LEFT JOIN sync2_outbox_sealed USING (clientChangeId)
                ORDER BY position`
            );
            this.cached = { version, changes: rows.map(toOutboxChange), positions: new Map(rows.map(({ clientChangeId, position }) => [ clientChangeId, position ])) };
        }

        return this.cached;
    }

    private writeChange({ clientChangeId, seen, writes, reads, counter, sealed, status, conflicts, checkedUpTo }: OutboxChange, position: number, old: OutboxChange | undefined) {
        this.database.run(
            `INSERT INTO sync2_outbox (clientChangeId, position, seen, counter, status, conflicts, checkedUpTo) VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT (clientChangeId) DO UPDATE SET position = excluded.position, seen = excluded.seen, counter = excluded.counter,
                status = excluded.status, conflicts = excluded.conflicts, checkedUpTo = excluded.checkedUpTo`,
            clientChangeId, position, seen, counter, status, JSON.stringify(conflicts), checkedUpTo
        );
        if (writes !== old?.writes || reads !== old.reads) {
            this.database.run("INSERT OR REPLACE INTO sync2_outbox_registers (clientChangeId, registers) VALUES (?, ?)",
                clientChangeId, JSON.stringify({ writes: [ ...writes ], reads: [ ...reads ] }));
        }
        if (sealed && sealed !== old?.sealed) {
            this.database.run("INSERT OR REPLACE INTO sync2_outbox_sealed (clientChangeId, sealed) VALUES (?, ?)", clientChangeId, sealed);
        } else if (!sealed && old?.sealed) {
            this.database.run("DELETE FROM sync2_outbox_sealed WHERE clientChangeId = ?", clientChangeId);
        }
    }

    private* readPages(reader: Reader): Generator<[ RegisterKey, AcceptedWrite ]> {
        try {
            for (let rows = this.readPage(reader); rows.length > 0; rows = this.readPage(reader)) {
                yield* rows;
            }
        } finally {
            this.readers.delete(reader);
        }
    }

    /** Reads a page as a whole, as a write can come before the next row is needed. Returns an empty one only at the end. */
    private readPage(reader: Reader): [ RegisterKey, AcceptedWrite ][] {
        const page: [ RegisterKey, AcceptedWrite ][] = [];
        let rows: RegisterRow[] = [];
        do {
            rows = this.database.all<RegisterRow>("SELECT * FROM sync2_registers WHERE registerKey > ? ORDER BY registerKey LIMIT ?", fromHex(reader.after), ROWS_PER_PAGE);
            for (const row of rows) {
                const key = toHex(row.registerKey) as RegisterKey;
                const write = reader.replaced.has(key) ? reader.replaced.get(key) : toAcceptedWrite(row);
                if (write) {
                    page.push([ key, write ]);
                }
                reader.replaced.delete(key);
                reader.after = key;
            }
        } while (page.length === 0 && rows.length > 0);
        return page;
    }

    private readState<Column extends keyof StateRow>(columns: string) {
        return this.readRow<Pick<StateRow, Column>>(`SELECT ${columns} FROM sync2_replica`);
    }

    private readRow<Row>(sql: string): Row {
        const row = this.database.get<Row>(sql);
        if (!row) {
            throw new Error("The database has lost the state of the synchronization");
        }

        return row;
    }
}

function toAcceptedWrite({ seq, deviceId, clientChangeId, value, name: nameText, time, minReaderVersion, migratedFrom }: RegisterRow): AcceptedWrite {
    const name = parseRegisterName(nameText ?? "");
    const details: WriteDetails | undefined = name
        ? { name, time, minReaderVersion, ...(migratedFrom && { migratedFrom: JSON.parse(migratedFrom) as LogPosition }) }
        : undefined;
    return { seq, deviceId, clientChangeId, value: value ?? undefined, details };
}

function toOutboxChange({ clientChangeId, seen, counter, status, conflicts, checkedUpTo, registers, sealed }: OutboxRow): OutboxChange {
    const { writes, reads } = JSON.parse(registers) as { writes: [], reads: [] };
    return {
        clientChangeId, seen, writes: new Map(writes), reads: new Map(reads), counter, sealed, status,
        conflicts: JSON.parse(conflicts) as OutboxChange["conflicts"], checkedUpTo
    };
}
