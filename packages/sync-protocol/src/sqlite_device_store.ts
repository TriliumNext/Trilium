import { decode, encode } from "./codec.js";
import type { DeviceEntry, DeviceStore } from "./device_list.js";
import { createTables, type SqlDatabase } from "./sql_database.js";
import { deviceEntry } from "./wire_format.js";

const EMPTY = { lastId: 0, entries: [] };

/** The list of devices in SQLite. A relay and a device in the same database share one store. */
export class SqliteDeviceStore implements DeviceStore {
    /** Each change that arrives needs the list, so it also stays in memory, with the last ID that it holds. */
    private cached: { lastId: number, entries: readonly DeviceEntry[] } = EMPTY;

    constructor(private readonly database: SqlDatabase) {
        createTables(database, [ "sync2_devices (id INTEGER PRIMARY KEY, entry BLOB NOT NULL)" ]);
    }

    getEntries() {
        const [ { lastId } ] = this.database.all<{ lastId: number }>("SELECT COALESCE(MAX(id), 0) AS lastId FROM sync2_devices");
        // The last ID is lower than before if the host has undone its transaction.
        if (this.cached.lastId !== lastId) {
            const rows = this.database.all<{ entry: Uint8Array }>("SELECT entry FROM sync2_devices ORDER BY id");
            this.cached = { lastId, entries: rows.map(({ entry }) => decode(deviceEntry, entry)) };
        }

        return this.cached.entries;
    }

    addEntries(entries: readonly DeviceEntry[]) {
        // An entry that was undone can have had the same ID as a new one.
        this.cached = EMPTY;
        this.database.transaction(() => {
            for (const entry of entries) {
                this.database.run("INSERT INTO sync2_devices (entry) VALUES (?)", encode(deviceEntry, entry));
            }
        });
    }
}
