import { describe, expect, it, vi } from "vitest";

import * as cls from "./context.js";
import hiddenSubtree from "./hidden_subtree.js";
import {
    appendPushHold,
    readPushHolds,
    readServerHolds,
    writeServerHolds
} from "./reminders/local_records.js";
import {
    enterSetupMode,
    hasExistingData,
    isSetupRequested,
    leaveSetupMode
} from "./setup_mode.js";
import { getSql } from "./sql/index.js";
import sqlInit from "./sql_init.js";

/**
 * Re-running setup after a FAILED sync-from-server attempt (#10548).
 *
 * A failed initial sync leaves the database in a half-way state: the schema and the
 * seed options exist, but `initialized` is still false. The user must be able to go
 * back in the setup wizard and take ANY path again — resubmit the sync form
 * (createDatabaseForSync), or give up on syncing and create a new document instead
 * (createInitialDatabase). Both must rebuild the database from scratch (the partial
 * pull may contain rows from a *different* server) instead of failing on the
 * already-existing schema.
 *
 * Own spec file: these tests intentionally destroy and rebuild the fixture DB, and the
 * per-file fork isolation keeps that away from every other suite.
 */
describe("createDatabaseForSync on a partially set-up database", () => {
    it("rebuilds the schema and replaces the seed options", async () => {
        const sql = getSql();

        // Turn the (initialized) fixture into the failed-setup state: schema + data
        // present, but the initial sync never converged, so the database was never opened.
        sql.execute("UPDATE options SET value = 'false' WHERE name = 'initialized'");
        sql.execute("DELETE FROM options WHERE name = 'zoomFactor'");
        expect(sqlInit.schemaExists()).toBe(true);
        expect(sqlInit.isDbInitialized()).toBe(false);
        const staleNoteCount = sql.getValue<number>("SELECT COUNT(*) FROM notes") ?? 0;
        expect(staleNoteCount).toBeGreaterThan(0);
        // Views must be wiped through DROP VIEW, not DROP TABLE.
        sql.execute("CREATE VIEW stale_view AS SELECT 1 AS x");

        // cls.init mirrors the route context this runs under in production.
        await cls.init(() => sqlInit.createDatabaseForSync(
            [
                { name: "documentId", value: "resetup-doc-id", isSynced: true, utcDateModified: "2026-07-18 00:00:00.000Z" },
                { name: "documentSecret", value: "resetup-doc-secret", isSynced: true, utcDateModified: "2026-07-18 00:00:00.000Z" }
            ],
            "http://corrected-server:8080"
        ));

        // The schema is back and pristine: no leftovers from the previous partial pull.
        expect(sqlInit.schemaExists()).toBe(true);
        expect(sql.getValue<number>("SELECT COUNT(*) FROM notes")).toBe(0);
        expect(sql.getValue<number>("SELECT COUNT(*) FROM sqlite_master WHERE name = 'stale_view'")).toBe(0);

        // The new seed and sync options won.
        expect(sql.getValue<string>("SELECT value FROM options WHERE name = 'documentId'")).toBe("resetup-doc-id");
        expect(sql.getValue<string>("SELECT value FROM options WHERE name = 'documentSecret'")).toBe("resetup-doc-secret");
        expect(sql.getValue<string>("SELECT value FROM options WHERE name = 'syncServerHost'")).toBe("http://corrected-server:8080");
    });

    it("also rebuilds when the user gives up on syncing and creates a new document instead", async () => {
        const sql = getSql();

        // Failed-setup state again, with a marker row standing in for partially pulled data.
        sql.execute("UPDATE options SET value = 'false' WHERE name = 'initialized'");
        sql.execute("DELETE FROM options WHERE name = 'zoomFactor'");
        sql.execute(/*sql*/`INSERT INTO notes (noteId, title, type, mime, isProtected, isDeleted, dateCreated, dateModified, utcDateCreated, utcDateModified)
            VALUES ('stalePulled1', 'stale', 'text', 'text/html', 0, 0, '2026-07-18', '2026-07-18', '2026-07-18', '2026-07-18')`);
        expect(sqlInit.schemaExists()).toBe(true);
        expect(sqlInit.isDbInitialized()).toBe(false);

        // The subtree check without arguments is the one that builds the system notes for the new document.
        const subtreeScopes: boolean[] = [];
        const checkHiddenSubtree = hiddenSubtree.checkHiddenSubtree;
        const subtreeSpy = vi.spyOn(hiddenSubtree, "checkHiddenSubtree").mockImplementation((...args) => {
            if (args.length === 0) {
                subtreeScopes.push(cls.isSystem());
            }
            return checkHiddenSubtree(...args);
        });
        try {
            await cls.init(() => sqlInit.createInitialDatabase(true, "en"));
        } finally {
            subtreeSpy.mockRestore();
        }
        expect(subtreeScopes).toEqual([ true ]);

        // A pristine new document: initialized, root note present, no leftovers.
        expect(sqlInit.isDbInitialized()).toBe(true);
        expect(sql.getValue<number>("SELECT COUNT(*) FROM notes WHERE noteId = 'root'")).toBe(1);
        expect(sql.getValue<number>("SELECT COUNT(*) FROM notes WHERE noteId = 'stalePulled1'")).toBe(0);
    });

    it("is a no-op wipe on a virgin database (no schema at all)", async () => {
        const sql = getSql();

        wipeToVirginDatabase();
        expect(sqlInit.schemaExists()).toBe(false);

        await cls.init(() => sqlInit.createDatabaseForSync(
            [{ name: "documentSecret", value: "virgin-secret", isSynced: true, utcDateModified: "2026-07-18 00:00:00.000Z" }],
            "http://sync-server:8080"
        ));

        expect(sqlInit.schemaExists()).toBe(true);
        expect(sql.getValue<string>("SELECT value FROM options WHERE name = 'documentSecret'")).toBe("virgin-secret");
    });
});

/**
 * A database created to sync an existing document into is an empty shell: everything it ends up
 * containing must come from the server. Anything created locally beforehand is stamped with the
 * current time, so it beats the server's older row in the purely timestamp-based conflict
 * resolution of `sync_update#updateNormalEntity`, and the first push then propagates it to the
 * entire cluster — one freshly set-up client silently resetting a setting on every instance
 * (#10626).
 *
 * Asserted over the staged entity changes rather than over one known option, so that anything
 * created on this path, of any entity type, is caught.
 */
describe("createDatabaseForSync on a virgin database", () => {
    it("stages no change for push to the sync server", async () => {
        const sql = getSql();

        wipeToVirginDatabase();

        await cls.init(() => sqlInit.createDatabaseForSync(
            // The real seed is the server's own documentId/documentSecret rows, which are local-only
            // (`options_init#initDocumentOptions`) and so are not pushed back at it.
            [
                { name: "documentId", value: "seed-doc-id", isSynced: false, utcDateModified: "2026-07-18 00:00:00.000Z" },
                { name: "documentSecret", value: "seed-doc-secret", isSynced: false, utcDateModified: "2026-07-18 00:00:00.000Z" }
            ],
            "http://sync-server:8080"
        ));

        // `sync#pushChanges` sends exactly these rows, starting from lastSyncedPush = 0.
        const staged = sql.getRows<{ entityName: string; entityId: string }>(
            /*sql*/`SELECT entityName, entityId FROM entity_changes WHERE isSynced = 1`
        );
        expect(staged).toEqual([]);
    });

    it("takes the holds of reminders that sync writes before the first start", async () => {
        wipeToVirginDatabase();
        await cls.init(() => sqlInit.createDatabaseForSync([], "http://sync-server:8080"));

        // A pushed batch on a new sync target, and the list of a pull on a new client.
        cls.init(() => {
            appendPushHold({ instanceId: "pusher", position: 1, endMs: 1, noteIds: [ "noteA" ] });
            writeServerHolds({ serverInstanceId: "server", version: "v1", ends: new Map() });
        });
        expect(readPushHolds().map(({ noteIds }) => noteIds)).toEqual([ [ "noteA" ] ]);
        expect(readServerHolds()?.version).toBe("v1");
    });
});

/**
 * The instance that reaches `createInitialDatabase` through the wizard rather than on a first run.
 *
 * It was sent there by a `setup.json` marker, and until that is answered it goes on reporting that
 * it has nothing to open — which is the whole point of setup mode, and is what keeps the database
 * closed and every uninitialized-only guard in force. This path does not go through
 * `setDbAsInitialized`, where every other path answers the marker, so it has to answer it itself.
 * Left standing, the window that opens next comes up as the wizard all over again.
 */
describe("creating a document for an instance that was sent to the setup wizard", () => {
    it("leaves setup mode, so the instance stops answering as one with nothing to open", async () => {
        wipeToVirginDatabase();
        enterSetupMode({ lang: "en" });

        try {
            expect(sqlInit.isDbInitialized()).toBe(false);

            await cls.init(() => sqlInit.createInitialDatabase(true, "en"));

            expect(isSetupRequested()).toBe(false);
            expect(hasExistingData()).toBe(false);
            expect(sqlInit.isDbInitialized()).toBe(true);
        } finally {
            leaveSetupMode();
        }
    });
});

/** Reduces the database to a truly empty file, as on a first-ever run. */
function wipeToVirginDatabase() {
    const sql = getSql();

    sql.execute("UPDATE options SET value = 'false' WHERE name = 'initialized'");

    const objects = sql.getRows<{ name: string; type: string }>(
        /*sql*/`SELECT name, type FROM sqlite_master WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%'`
    );
    for (const { name, type } of objects) {
        sql.execute(`DROP ${type === "view" ? "VIEW" : "TABLE"} IF EXISTS "${name}"`);
    }
}
