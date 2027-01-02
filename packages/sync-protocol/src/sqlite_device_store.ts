import { decode, encode } from "./codec.js";
import type { DeviceEntry, DeviceStore } from "./device_list.js";
import { createTables, type SqlDatabase } from "./sql_database.js";
import { deviceEntry } from "./wire_format.js";

/** The list of devices in SQLite. A relay and a device in the same database share one store. */
export class SqliteDeviceStore implements DeviceStore {
    /** Each change that arrives needs the list, so it also stays in memory. */
    private readonly entries: DeviceEntry[];

    constructor(private readonly database: SqlDatabase) {
        createTables(database, [ "sync2_devices (id INTEGER PRIMARY KEY, entry BLOB NOT NULL)" ]);
        this.entries = database.all<{ entry: Uint8Array }>("SELECT entry FROM sync2_devices ORDER BY id").map(({ entry }) => decode(deviceEntry, entry));
    }

    getEntries() {
        return this.entries;
    }

    addEntries(entries: readonly DeviceEntry[]) {
        this.database.transaction(() => {
            for (const entry of entries) {
                this.database.run("INSERT INTO sync2_devices (entry) VALUES (?)", encode(deviceEntry, entry));
            }
        });
        this.entries.push(...entries);
    }
}
