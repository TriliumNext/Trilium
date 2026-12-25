export type Params = any;

export interface Statement {
    run(...params: Params): RunResult;
    get(params: Params): unknown;
    all(...params: Params): unknown[];
    iterate(...params: Params): IterableIterator<unknown>;
    raw(toggleState?: boolean): this;
    pluck(toggleState?: boolean): this;
}

export interface Transaction {
    deferred(): void;
}

export interface RunResult {
    changes: number;
    lastInsertRowid: number;
}

/** A database that `SqlService.setAside()` put aside: its open connection, or a copy of it. */
export type SetAsideDatabase = { connection: unknown } | { bytes: Uint8Array };

export interface DatabaseProvider {
    loadFromFile(path: string, isReadOnly: boolean): void;
    loadFromMemory(): void;
    loadFromBuffer(buffer: Uint8Array): void;
    /** Copies the database to the given file, resolving only once the copy has fully completed. */
    backup(destinationFile: string): void | Promise<void>;
    /** Serializes the database to a byte array, which `loadFromBuffer()` takes back. */
    serialize?(): Uint8Array;
    /**
     * Hands over the open connection and leaves the provider without one, until a `loadFrom*` or
     * {@link adoptConnection} call gives it one again. Keeps several databases open at once
     * without copying them.
     *
     * Optional - where it is missing, `SqlService.setAside()` copies the database with
     * {@link serialize} instead.
     */
    releaseConnection?(): unknown;
    /** Closes the open connection, if any, and continues on one that {@link releaseConnection} handed over. */
    adoptConnection?(connection: unknown): void;
    /**
     * Releases the database file, leaving the provider with no connection until a `loadFrom*` call
     * gives it one again. Every later query fails until then, deliberately: it is the caller's job to
     * re-attach, and a silent reconnection would hide a swap that went wrong.
     *
     * Optional - only implemented where the database is a file that can be replaced underneath.
     */
    detach?(): void;
    /**
     * Whether there is a connection at all. Answers `false` between a {@link detach} and the
     * `loadFrom*` that follows it, which is a window a restore runs inside and an erased database
     * never leaves.
     *
     * Optional, and treated as "attached" where a provider does not answer.
     */
    isAttached?(): boolean;
    prepare(query: string): Statement;
    transaction<T>(func: (statement: Statement) => T): Transaction;
    get inTransaction(): boolean;
    exec(query: string): void;
    close(): void;
}
