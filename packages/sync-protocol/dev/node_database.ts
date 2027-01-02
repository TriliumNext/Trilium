import { DatabaseSync, type StatementSync } from "node:sqlite";

import type { SqlDatabase, SqlValue } from "../src/index.js";

/** Opens a database with the SQLite of Node, in memory if there is no path. Trilium uses its own connection instead. */
export function openDatabase(path = ":memory:"): SqlDatabase & { close(): void } {
    const connection = new DatabaseSync(path);
    connection.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL");
    const statements = new Map<string, StatementSync>();
    const prepare = (sql: string) => {
        const statement = statements.get(sql) ?? connection.prepare(sql);
        statements.set(sql, statement);
        return statement;
    };

    const transaction = <T>(action: () => T) => {
        if (connection.isTransaction) {
            return action();
        }

        connection.exec("BEGIN IMMEDIATE");
        try {
            const result = action();
            connection.exec("COMMIT");
            return result;
        } catch (error) {
            connection.exec("ROLLBACK");
            throw error;
        }
    };

    return {
        run: (sql, ...params) => void prepare(sql).run(...params),
        get: <Row>(sql: string, ...params: SqlValue[]) => prepare(sql).get(...params) as Row | undefined,
        all: <Row>(sql: string, ...params: SqlValue[]) => prepare(sql).all(...params) as Row[],
        transaction,
        durableTransaction(action) {
            if (connection.isTransaction) {
                throw new Error("A transaction can't become durable while it runs");
            }

            connection.exec("PRAGMA synchronous = FULL");
            try {
                return transaction(action);
            } finally {
                connection.exec("PRAGMA synchronous = NORMAL");
            }
        },
        close: () => connection.close()
    };
}
