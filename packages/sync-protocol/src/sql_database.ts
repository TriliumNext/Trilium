export type SqlValue = string | number | Uint8Array | null;

/**
 * The SQLite database of the host, which several stores can share. It is synchronous, like SQLite itself.
 * It needs the WAL mode, where a power loss can undo only the last transactions, and never one in between.
 */
export interface SqlDatabase {
    run(sql: string, ...params: SqlValue[]): void;
    /** Returns the first row, or `undefined`. */
    get<Row>(sql: string, ...params: SqlValue[]): Row | undefined;
    all<Row>(sql: string, ...params: SqlValue[]): Row[];
    /**
     * Undoes everything that the action has written if it throws. Inside another transaction, it is a part of
     * that one, which the error must then end too.
     */
    transaction<T>(action: () => T): T;
    /**
     * Like `transaction()`, but once it has ended, a power loss undoes neither it nor anything before it. In
     * WAL mode, this needs `PRAGMA synchronous = FULL` during the transaction, which waits for the disk.
     * It can't be a part of another one.
     */
    durableTransaction<T>(action: () => T): T;
}

/** Creates the tables that are missing. */
export function createTables(database: SqlDatabase, tables: readonly string[]) {
    for (const table of tables) {
        database.run(`CREATE TABLE IF NOT EXISTS ${table}`);
    }
}
