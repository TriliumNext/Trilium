import { type Content, formatContent, parseContent } from "./content.js";
import type { ContentStore } from "./contents.js";
import { createTables, type SqlDatabase } from "./sql_database.js";

const TABLES = [
    "sync2_contents (blobId TEXT PRIMARY KEY, content TEXT NOT NULL)",
    "sync2_pending_chunks (chunkId TEXT PRIMARY KEY)"
];

/** What a device knows of the chunks of its blobs, in SQLite. The blobs themselves stay with the host. */
export class SqliteContentStore implements ContentStore {
    constructor(private readonly database: SqlDatabase, readonly readBlob: ContentStore["readBlob"]) {
        createTables(database, TABLES);
    }

    transaction<T>(action: () => T) {
        return this.database.transaction(action);
    }

    getContent(blobId: string) {
        const row = this.database.get<{ content: string }>("SELECT content FROM sync2_contents WHERE blobId = ?", blobId);
        return parseContent(row?.content ?? "") ?? undefined;
    }

    setContent(content: Content) {
        this.database.run("INSERT OR REPLACE INTO sync2_contents (blobId, content) VALUES (?, ?)", content.blobId, formatContent(content));
    }

    isPending(chunkId: string) {
        return this.database.get("SELECT 1 FROM sync2_pending_chunks WHERE chunkId = ?", chunkId) !== undefined;
    }

    setPending(chunkId: string, isPending: boolean) {
        this.database.run(isPending ? "INSERT OR IGNORE INTO sync2_pending_chunks (chunkId) VALUES (?)" : "DELETE FROM sync2_pending_chunks WHERE chunkId = ?", chunkId);
    }
}
