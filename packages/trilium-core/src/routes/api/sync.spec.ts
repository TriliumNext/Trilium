import type { EntityChange, EntityChangeRecord, EntityRow } from "@triliumnext/commons";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import consistencyChecksService from "../../services/consistency_checks";
import entityChangesService from "../../services/entity_changes";
import { getLog } from "../../services/log";
import optionService from "../../services/options";
import reminderHooks, { type ReminderHolds } from "../../services/reminders/hooks";
import { getSyncWait } from "../../services/reminders/sync_wait";
import { getSql } from "../../services/sql/index";
import sqlInit from "../../services/sql_init";
import syncService from "../../services/sync";
import syncOptions from "../../services/sync_options";
import syncUpdateService from "../../services/sync_update";
import { encodeBase64 } from "../../services/utils/binary";
import ws from "../../services/ws";
import { createTextNote } from "../../test/api_fixtures";
import { CoreApiTester } from "../../test/api_tester";
import { cleanUpPartialRequests } from "./sync";

/**
 * Drives the shared core sync routes through {@link CoreApiTester} (no Express),
 * so this spec runs under both the node (better-sqlite3) and standalone (WASM)
 * suites. Network-doing handlers (login/sync) are stubbed via `vi.spyOn`.
 */
let api: CoreApiTester;

describe("Sync API (core)", () => {
    beforeAll(() => {
        api = CoreApiTester.build();
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    describe("testSync (POST /api/sync/test)", () => {
        it("reports not-configured when sync is not set up", async () => {
            // On the fixture, isSyncSetup() is false → the early not-configured branch.
            const res = await api.post<{ success: boolean; message: string }>("/api/sync/test");
            expect(res.status).toBe(200);
            expect(res.body.success).toBe(false);
            expect(typeof res.body.message).toBe("string");
        });

        it("logs in and kicks off sync when configured", async () => {
            vi.spyOn(syncOptions, "isSyncSetup").mockReturnValue(true);
            const login = vi.spyOn(syncService, "login").mockResolvedValue({} as never);
            const sync = vi.spyOn(syncService, "sync").mockResolvedValue(undefined as never);

            const res = await api.post<{ success: boolean }>("/api/sync/test");
            expect(res.status).toBe(200);
            expect(res.body.success).toBe(true);
            expect(login).toHaveBeenCalled();
            expect(sync).toHaveBeenCalled();
        });

        it("returns the error message when login fails", async () => {
            vi.spyOn(syncOptions, "isSyncSetup").mockReturnValue(true);
            vi.spyOn(syncService, "login").mockRejectedValue(new Error("boom"));

            const res = await api.post<{ success: boolean; message: string }>("/api/sync/test");
            expect(res.status).toBe(200);
            expect(res.body.success).toBe(false);
            expect(res.body.message).toContain("boom");
        });
    });

    describe("getStats (GET /api/sync/stats)", () => {
        it("returns sync stats in the normal case", async () => {
            vi.spyOn(syncService, "getOutstandingPullCount").mockReturnValue(3);
            vi.spyOn(syncService, "getTotalPullCount").mockReturnValue(7);

            const res = await api.get<{ initialized: boolean; outstandingPullCount: number; totalPullCount: number }>("/api/sync/stats");
            expect(res.status).toBe(200);
            expect(res.body.outstandingPullCount).toBe(3);
            expect(res.body.totalPullCount).toBe(7);
            expect(typeof res.body.initialized).toBe("boolean");
        });

        it("returns an empty object when the schema does not exist", async () => {
            vi.spyOn(sqlInit, "schemaExists").mockReturnValue(false);

            const res = await api.get<Record<string, never>>("/api/sync/stats");
            expect(res.status).toBe(200);
            expect(res.body).toEqual({});
        });

        it("exposes the last sync error while the DB is not yet initialized (setup wizard)", async () => {
            vi.spyOn(syncService, "getLastSyncError").mockReturnValue("401 Logged in session not found");
            const prevInitialized = optionService.getOption("initialized");
            getSql().execute("UPDATE options SET value = 'false' WHERE name = 'initialized'");
            try {
                const res = await api.get<{ initialized: boolean; lastSyncError: string | null }>("/api/sync/stats");
                expect(res.status).toBe(200);
                expect(res.body.initialized).toBe(false);
                expect(res.body.lastSyncError).toBe("401 Logged in session not found");
            } finally {
                getSql().execute("UPDATE options SET value = ? WHERE name = 'initialized'", [prevInitialized]);
            }
        });

        it("does not expose sync errors once initialized — the stats endpoint is unauthenticated", async () => {
            vi.spyOn(syncService, "getLastSyncError").mockReturnValue("must stay private");

            const res = await api.get<{ initialized: boolean; lastSyncError?: string }>("/api/sync/stats");
            expect(res.status).toBe(200);
            expect(res.body.initialized).toBe(true);
            expect(res.body.lastSyncError).toBeUndefined();
        });
    });

    it("checkSync returns entity hashes and the max entity change id", async () => {
        const res = await api.get<{ entityHashes: unknown; maxEntityChangeId: number }>("/api/sync/check");
        expect(res.status).toBe(200);
        expect(res.body).toHaveProperty("entityHashes");
        expect(typeof res.body.maxEntityChangeId).toBe("number");
    });

    it("syncNow signals progress and returns the sync result", async () => {
        const progress = vi.spyOn(ws, "syncPullInProgress").mockImplementation(() => {});
        vi.spyOn(syncService, "sync").mockResolvedValue("sync-result" as never);

        const res = await api.post<string>("/api/sync/now");
        expect(res.status).toBe(200);
        expect(progress).toHaveBeenCalled();
        expect(res.body).toBe("sync-result");
    });

    it("fillEntityChanges triggers fillAllEntityChanges", async () => {
        const fill = vi.spyOn(entityChangesService, "fillAllEntityChanges").mockImplementation(() => {});

        const res = await api.post("/api/sync/fill-entity-changes");
        expect(res.status).toBe(204);
        expect(fill).toHaveBeenCalled();
    });

    it("forceFullSync resets the sync pointers and triggers a sync", async () => {
        const setOption = vi.spyOn(optionService, "setOption").mockImplementation(() => {});
        const sync = vi.spyOn(syncService, "sync").mockResolvedValue(undefined as never);

        const res = await api.post("/api/sync/force-full-sync");
        expect(res.status).toBe(204);
        expect(setOption).toHaveBeenCalledWith("lastSyncedPull", 0);
        expect(setOption).toHaveBeenCalledWith("lastSyncedPush", 0);
        expect(sync).toHaveBeenCalled();
    });

    describe("getChanged (GET /api/sync/changed)", () => {
        it("rejects a missing/invalid lastEntityChangeId", async () => {
            const res = await api.get<{ message: string }>("/api/sync/changed");
            expect(res.status).toBe(400);
        });

        it("returns entity change records for the normal branch", async () => {
            const res = await api.get<{ entityChanges: unknown[]; lastEntityChangeId: number; outstandingPullCount: number }>(
                "/api/sync/changed",
                { query: { instanceId: "someOtherInstance", lastEntityChangeId: "0" } }
            );
            expect(res.status).toBe(200);
            expect(Array.isArray(res.body.entityChanges)).toBe(true);
            expect(res.body.entityChanges.length).toBeGreaterThan(0);
            expect(typeof res.body.outstandingPullCount).toBe("number");
        });

        it("logs the returned changes under the client's log marker", async () => {
            const info = vi.spyOn(getLog(), "info");

            const res = await api.get("/api/sync/changed", {
                query: { instanceId: "someOtherInstance", lastEntityChangeId: "0", logMarkerId: "marker1234" }
            });

            expect(res.status).toBe(200);
            expect(info).toHaveBeenCalledWith(expect.stringMatching(
                /^Sync marker1234: returning \d+ entity changes after entity change 0 \(~\d+ bytes, \d+ outstanding\) in \d+ms$/
            ));
        });

        it("advances past batches that are fully filtered out by instanceId", async () => {
            // Seed a contiguous block of synced rows beyond the existing max id, all
            // belonging to a single instanceId. Querying with that instanceId and a
            // lastEntityChangeId just below the block makes the first batch consist
            // ENTIRELY of filtered-out rows → exercises the do/while advance branch.
            const sql = getSql();
            const maxId = sql.getValue<number>("SELECT COALESCE(MAX(id), 0) FROM entity_changes");
            const baseId = maxId + 1;
            for (let i = 0; i < 3; i++) {
                sql.execute(
                    `INSERT INTO entity_changes (id, entityName, entityId, hash, isErased, changeId, componentId, instanceId, isSynced, utcDateChanged)
                     VALUES (?, 'options', ?, 'h', 0, ?, 'cmp', 'LOOPTEST', 1, '2020-01-01T00:00:00.000Z')`,
                    [baseId + i, `loop_${i}`, `chg_${i}`]
                );
            }

            const res = await api.get<{ entityChanges: unknown[]; lastEntityChangeId: number; outstandingPullCount: number }>(
                "/api/sync/changed",
                { query: { instanceId: "LOOPTEST", lastEntityChangeId: String(maxId) } }
            );
            expect(res.status).toBe(200);
            // Every row in range belongs to LOOPTEST, so all are filtered out.
            expect(res.body.entityChanges).toEqual([]);
            expect(res.body.lastEntityChangeId).toBe(baseId + 2);
            expect(res.body.outstandingPullCount).toBe(0);
        });

        it("counts outstanding changes by id only (index-only), independent of instanceId", async () => {
            // The outstanding count is an index-only range count on (isSynced, id) and deliberately does
            // NOT filter by instanceId. So a change owned by the querying client, sitting beyond the
            // returned cursor, is now included in the estimate (it is skipped when actually returned, so
            // the count converges to 0 on the next pull).
            const sql = getSql();
            const maxId = sql.getValue<number>("SELECT COALESCE(MAX(id), 0) FROM entity_changes");

            // a real option so the "other instance" change referencing it is returnable
            sql.execute("INSERT INTO options (name, value, isSynced, utcDateModified) VALUES ('otst_opt', 'v', 1, '2020-01-01T00:00:00.000Z')");
            // change A (another instance) → returned, advancing the cursor to maxId + 1
            sql.execute(
                `INSERT INTO entity_changes (id, entityName, entityId, hash, isErased, changeId, componentId, instanceId, isSynced, utcDateChanged)
                 VALUES (?, 'options', 'otst_opt', 'h', 0, 'otst_A', 'cmp', 'OTHER', 1, '2020-01-01T00:00:00.000Z')`,
                [maxId + 1]
            );
            // change B: the querying client's OWN change, id beyond A → excluded from the returned records
            // but counted by the index-only outstanding count
            sql.execute(
                `INSERT INTO entity_changes (id, entityName, entityId, hash, isErased, changeId, componentId, instanceId, isSynced, utcDateChanged)
                 VALUES (?, 'options', 'otst_optB', 'h', 0, 'otst_B', 'cmp', 'CLIENTX', 1, '2020-01-01T00:00:00.000Z')`,
                [maxId + 2]
            );

            const res = await api.get<{ entityChanges: unknown[]; lastEntityChangeId: number; outstandingPullCount: number }>(
                "/api/sync/changed",
                { query: { instanceId: "CLIENTX", lastEntityChangeId: String(maxId) } }
            );

            expect(res.status).toBe(200);
            expect(res.body.lastEntityChangeId).toBe(maxId + 1); // A returned, cursor advanced past it
            expect(res.body.outstandingPullCount).toBe(1); // B counted by id, despite being the client's own

            // keep the shared DB clean for other specs
            sql.execute("DELETE FROM entity_changes WHERE id IN (?, ?)", [maxId + 1, maxId + 2]);
            sql.execute("DELETE FROM options WHERE name = 'otst_opt'");
        });

        it("fills the response across multiple 1000-row fetches instead of stopping at the row limit", async () => {
            // 1100 metadata-only rows estimate to ~0.33 MB — far below the 8 MB byte cap — so a
            // single pull must now return all of them in one response (two LIMIT-1000 fetches)
            // rather than capping at 1000 rows per round-trip.
            const sql = getSql();
            const maxId = sql.getValue<number>("SELECT COALESCE(MAX(id), 0) FROM entity_changes");
            const COUNT = 1100;

            sql.transactional(() => {
                for (let i = 0; i < COUNT; i++) {
                    sql.execute("INSERT INTO options (name, value, isSynced, utcDateModified) VALUES (?, 'v', 1, '2020-01-01T00:00:00.000Z')", [`rowcap_opt_${i}`]);
                    sql.execute(
                        `INSERT INTO entity_changes (id, entityName, entityId, hash, isErased, changeId, componentId, instanceId, isSynced, utcDateChanged)
                         VALUES (?, 'options', ?, 'h', 0, ?, 'cmp', 'OTHER', 1, '2020-01-01T00:00:00.000Z')`,
                        [maxId + 1 + i, `rowcap_opt_${i}`, `rowcap_chg_${i}`]
                    );
                }
            });

            const res = await api.get<{ entityChanges: unknown[]; lastEntityChangeId: number; outstandingPullCount: number }>(
                "/api/sync/changed",
                { query: { instanceId: "CLIENTX", lastEntityChangeId: String(maxId) } }
            );

            expect(res.status).toBe(200);
            expect(res.body.entityChanges.length).toBe(COUNT); // > 1000: the row limit no longer binds
            expect(res.body.lastEntityChangeId).toBe(maxId + COUNT);
            expect(res.body.outstandingPullCount).toBe(0);

            sql.transactional(() => {
                sql.execute("DELETE FROM entity_changes WHERE id BETWEEN ? AND ?", [maxId + 1, maxId + COUNT]);
                sql.execute("DELETE FROM options WHERE name LIKE 'rowcap_opt_%'");
            });
        });

        it("keeps the cursor before a change whose entity row is missing", async () => {
            const sql = getSql();
            const maxId = sql.getValue<number>("SELECT COALESCE(MAX(id), 0) FROM entity_changes");
            sql.execute(
                `INSERT INTO entity_changes (id, entityName, entityId, hash, isErased, changeId, componentId, instanceId, isSynced, utcDateChanged)
                 VALUES (?, 'options', 'missingRowOpt', 'h', 0, 'missingRowChg', 'cmp', 'OTHER', 1, '2020-01-01T00:00:00.000Z')`,
                [ maxId + 1 ]
            );
            vi.spyOn(getLog(), "error").mockImplementation(() => {});

            const res = await api.get<{ entityChanges: unknown[]; lastEntityChangeId: number; outstandingPullCount: number }>(
                "/api/sync/changed",
                { query: { instanceId: "CLIENTX", lastEntityChangeId: String(maxId) } }
            );

            expect(res.status).toBe(200);
            expect(res.body.entityChanges).toEqual([]);
            expect(res.body.lastEntityChangeId).toBe(maxId);
            expect(res.body.outstandingPullCount).toBe(1);

            sql.execute("DELETE FROM entity_changes WHERE id = ?", [ maxId + 1 ]);
        });

        it("stubs blob content larger than maxBlobContentSize while leaving the hash and other rows intact", () => {
            const sql = getSql();
            const maxId = sql.getValue<number>("SELECT COALESCE(MAX(id), 0) FROM entity_changes");

            // A large blob (100 bytes) plus a small option change, both from another instance.
            const bigContent = "x".repeat(100);
            sql.execute(
                "INSERT INTO blobs (blobId, content, dateModified, utcDateModified) VALUES ('bigblob1', ?, '2020-01-01T00:00:00.000Z', '2020-01-01T00:00:00.000Z')",
                [bigContent]
            );
            sql.execute(
                `INSERT INTO entity_changes (id, entityName, entityId, hash, isErased, changeId, componentId, instanceId, isSynced, utcDateChanged)
                 VALUES (?, 'blobs', 'bigblob1', 'blobhash', 0, 'blobchg', 'cmp', 'OTHER', 1, '2020-01-01T00:00:00.000Z')`,
                [maxId + 1]
            );
            const blobChange = sql.getRow<EntityChange>("SELECT * FROM entity_changes WHERE id = ?", [maxId + 1]);

            // Above the limit → content withheld (empty string), but the entity_change (and its hash)
            // is untouched, so the client's content-hash checks still pass.
            const [stubbed] = syncService.getEntityChangeRecords([blobChange], undefined, 50);
            expect(stubbed.entity?.content).toBe("");
            expect(stubbed.entityChange.hash).toBe("blobhash");

            // Below the limit → full (base64-encoded) content is served.
            const [full] = syncService.getEntityChangeRecords([blobChange], undefined, 200);
            expect(typeof full.entity?.content).toBe("string");
            expect((full.entity?.content as string).length).toBeGreaterThan(0);
            expect(full.entity?.content).not.toBe("");

            // No limit at all → also full content (default push/desktop behavior).
            const [unlimited] = syncService.getEntityChangeRecords([blobChange]);
            expect(unlimited.entity?.content).not.toBe("");

            sql.execute("DELETE FROM entity_changes WHERE id = ?", [maxId + 1]);
            sql.execute("DELETE FROM blobs WHERE blobId = 'bigblob1'");
        });

        it("does not stub a blob at or below maxBlobContentSize", () => {
            const sql = getSql();
            const maxId = sql.getValue<number>("SELECT COALESCE(MAX(id), 0) FROM entity_changes");

            const smallContent = "y".repeat(10);
            sql.execute(
                "INSERT INTO blobs (blobId, content, dateModified, utcDateModified) VALUES ('smallblob1', ?, '2020-01-01T00:00:00.000Z', '2020-01-01T00:00:00.000Z')",
                [smallContent]
            );
            sql.execute(
                `INSERT INTO entity_changes (id, entityName, entityId, hash, isErased, changeId, componentId, instanceId, isSynced, utcDateChanged)
                 VALUES (?, 'blobs', 'smallblob1', 'smallhash', 0, 'smallchg', 'cmp', 'OTHER', 1, '2020-01-01T00:00:00.000Z')`,
                [maxId + 1]
            );
            const blobChange = sql.getRow<EntityChange>("SELECT * FROM entity_changes WHERE id = ?", [maxId + 1]);

            // 10 bytes with a 10-byte limit is not "larger than", so it is served in full.
            const [record] = syncService.getEntityChangeRecords([blobChange], undefined, 10);
            expect(record.entity?.content).not.toBe("");

            sql.execute("DELETE FROM entity_changes WHERE id = ?", [maxId + 1]);
            sql.execute("DELETE FROM blobs WHERE blobId = 'smallblob1'");
        });

        it("passes maxBlobContentSize from the query string through to stubbing", async () => {
            const sql = getSql();
            const maxId = sql.getValue<number>("SELECT COALESCE(MAX(id), 0) FROM entity_changes");

            const bigContent = "z".repeat(100);
            sql.execute(
                "INSERT INTO blobs (blobId, content, dateModified, utcDateModified) VALUES ('routeblob1', ?, '2020-01-01T00:00:00.000Z', '2020-01-01T00:00:00.000Z')",
                [bigContent]
            );
            sql.execute(
                `INSERT INTO entity_changes (id, entityName, entityId, hash, isErased, changeId, componentId, instanceId, isSynced, utcDateChanged)
                 VALUES (?, 'blobs', 'routeblob1', 'routehash', 0, 'routechg', 'cmp', 'OTHER', 1, '2020-01-01T00:00:00.000Z')`,
                [maxId + 1]
            );

            type Resp = { entityChanges: { entityChange: EntityChange; entity?: { content?: string } }[] };

            const stubbedRes = await api.get<Resp>("/api/sync/changed", {
                query: { instanceId: "CLIENTX", lastEntityChangeId: String(maxId), maxBlobContentSize: "50" }
            });
            const stubbedRec = stubbedRes.body.entityChanges.find((r) => r.entityChange.entityId === "routeblob1");
            expect(stubbedRec?.entity?.content).toBe("");
            expect(stubbedRec?.entityChange.hash).toBe("routehash");

            // Invalid / non-positive values disable the limit → full content.
            for (const bad of ["0", "-1", "abc"]) {
                const res = await api.get<Resp>("/api/sync/changed", {
                    query: { instanceId: "CLIENTX", lastEntityChangeId: String(maxId), maxBlobContentSize: bad }
                });
                const rec = res.body.entityChanges.find((r) => r.entityChange.entityId === "routeblob1");
                expect(rec?.entity?.content).not.toBe("");
            }

            sql.execute("DELETE FROM entity_changes WHERE id = ?", [maxId + 1]);
            sql.execute("DELETE FROM blobs WHERE blobId = 'routeblob1'");
        });

        it("sends blob content as text only to a client that asks for it", async () => {
            const sql = getSql();
            const maxId = sql.getValue<number>("SELECT COALESCE(MAX(id), 0) FROM entity_changes");
            sql.execute(
                "INSERT INTO blobs (blobId, content, dateModified, utcDateModified) VALUES ('routetextblob', '<p>héllo</p>', '2020-01-01T00:00:00.000Z', '2020-01-01T00:00:00.000Z')"
            );
            sql.execute(
                `INSERT INTO entity_changes (id, entityName, entityId, hash, isErased, changeId, componentId, instanceId, isSynced, utcDateChanged)
                 VALUES (?, 'blobs', 'routetextblob', 'texthash', 0, 'textchg', 'cmp', 'OTHER', 1, '2020-01-01T00:00:00.000Z')`,
                [maxId + 1]
            );

            try {
                type Resp = { entityChanges: EntityChangeRecord[] };
                const pull = async (query: Record<string, string>) => (await api.get<Resp>("/api/sync/changed", {
                    query: { instanceId: "CLIENTX", lastEntityChangeId: String(maxId), ...query }
                })).body.entityChanges.find((r) => r.entityChange.entityId === "routetextblob");

                expect(await pull({ contentAsText: "1" })).toMatchObject({ entity: { content: "<p>héllo</p>" }, contentEncoding: "utf8" });
                const base64 = await pull({});
                expect(base64?.entity?.content).toBe(encodeBase64("<p>héllo</p>"));
                expect(base64?.contentEncoding).toBeUndefined();
            } finally {
                sql.execute("DELETE FROM entity_changes WHERE id = ?", [maxId + 1]);
                sql.execute("DELETE FROM blobs WHERE blobId = 'routetextblob'");
            }
        });

        it("defers blobs larger than deferBlobsOver, combined with maxBlobContentSize by the smaller limit", async () => {
            const sql = getSql();
            const maxId = sql.getValue<number>("SELECT COALESCE(MAX(id), 0) FROM entity_changes");

            sql.execute(
                "INSERT INTO blobs (blobId, content, dateModified, utcDateModified) VALUES ('deferblob1', ?, '2020-01-01T00:00:00.000Z', '2020-01-01T00:00:00.000Z')",
                [ "d".repeat(100) ]
            );
            sql.execute(
                `INSERT INTO entity_changes (id, entityName, entityId, hash, isErased, changeId, componentId, instanceId, isSynced, utcDateChanged)
                 VALUES (?, 'blobs', 'deferblob1', 'deferhash', 0, 'deferchg', 'cmp', 'OTHER', 1, '2020-01-01T00:00:00.000Z')`,
                [maxId + 1]
            );

            type Resp = { entityChanges: { entityChange: EntityChange; entity?: { content?: string } }[] };
            const contentFor = async (query: Record<string, string>) => {
                const res = await api.get<Resp>("/api/sync/changed", {
                    query: { instanceId: "CLIENTX", lastEntityChangeId: String(maxId), ...query }
                });
                const record = res.body.entityChanges.find((r) => r.entityChange.entityId === "deferblob1");
                expect(record?.entityChange.hash).toBe("deferhash");
                return record?.entity?.content;
            };

            expect(await contentFor({ deferBlobsOver: "50" })).toBe("");
            expect(await contentFor({ deferBlobsOver: "100" })).not.toBe("");
            expect(await contentFor({ deferBlobsOver: "50", maxBlobContentSize: "200" })).toBe("");
            expect(await contentFor({ deferBlobsOver: "200", maxBlobContentSize: "50" })).toBe("");
            for (const bad of [ "0", "-1", "abc" ]) {
                expect(await contentFor({ deferBlobsOver: bad })).not.toBe("");
            }

            sql.execute("DELETE FROM entity_changes WHERE id = ?", [maxId + 1]);
            sql.execute("DELETE FROM blobs WHERE blobId = 'deferblob1'");
        });

        it("getEntityChangeRecords stops accumulating once the response byte cap is reached", () => {
            const sql = getSql();
            const maxId = sql.getValue<number>("SELECT COALESCE(MAX(id), 0) FROM entity_changes");
            const changes: EntityChange[] = [];
            for (let i = 0; i < 3; i++) {
                sql.execute("INSERT INTO options (name, value, isSynced, utcDateModified) VALUES (?, 'v', 1, '2020-01-01T00:00:00.000Z')", [`cap_opt_${i}`]);
                sql.execute(
                    `INSERT INTO entity_changes (id, entityName, entityId, hash, isErased, changeId, componentId, instanceId, isSynced, utcDateChanged)
                     VALUES (?, 'options', ?, 'h', 0, ?, 'cmp', 'OTHER', 1, '2020-01-01T00:00:00.000Z')`,
                    [maxId + 1 + i, `cap_opt_${i}`, `cap_chg_${i}`]
                );
                changes.push(sql.getRow<EntityChange>("SELECT * FROM entity_changes WHERE id = ?", [maxId + 1 + i]));
            }

            // Each option record estimates ~300 bytes, so a 400-byte cap stops right after the second
            // record crosses it (the crossing record is still included).
            expect(syncService.getEntityChangeRecords(changes, 400)).toHaveLength(2);
            // With the (large) default cap all three are returned.
            expect(syncService.getEntityChangeRecords(changes)).toHaveLength(3);

            sql.execute("DELETE FROM entity_changes WHERE id BETWEEN ? AND ?", [maxId + 1, maxId + 3]);
            for (let i = 0; i < 3; i++) sql.execute("DELETE FROM options WHERE name = ?", [`cap_opt_${i}`]);
        });
    });

    describe("getBlob (GET /api/sync/blobs/:blobId)", () => {
        it("returns the stored content as raw bytes, and 404 for a missing or empty blob", async () => {
            const sql = getSql();
            const binary = new Uint8Array([ 0, 1, 2, 250, 255 ]);
            const insert = "INSERT INTO blobs (blobId, content, dateModified, utcDateModified) VALUES (?, ?, '2020-01-01T00:00:00.000Z', '2020-01-01T00:00:00.000Z')";
            sql.execute(insert, [ "rawblobtext", "héllo" ]);
            sql.execute(insert, [ "rawblobbin", binary ]);
            sql.execute(insert, [ "rawblobstub", "" ]);

            try {
                const text = await api.get<unknown>("/api/sync/blobs/rawblobtext");
                expect(text.status).toBe(200);
                expect(text.headers["Content-Type"]).toBe("application/octet-stream");
                expect(Buffer.from(text.body as string).toString("utf8")).toBe("héllo");

                const bin = await api.get<unknown>("/api/sync/blobs/rawblobbin");
                expect(bin.status).toBe(200);
                expect([ ...(bin.body as Uint8Array) ]).toEqual([ ...binary ]);
                // A blobId is the hash of its content, so it is the ETag.
                expect(bin.headers["ETag"]).toBe("W/\"rawblobbin\"");

                expect((await api.get("/api/sync/blobs/rawblobstub")).status).toBe(404);
                expect((await api.get("/api/sync/blobs/rawblobmissing")).status).toBe(404);
            } finally {
                sql.execute("DELETE FROM blobs WHERE blobId IN ('rawblobtext', 'rawblobbin', 'rawblobstub')");
            }
        });

        it("forbids compressing a PNG blob, or one whose owner is protected or unknown", async () => {
            const sql = getSql();
            const date = "2020-01-01 00:00:00.000Z";
            const blobIds = [ "cmpTextNote", "cmpPdfNote", "cmpPngAttachment", "cmpJpegRevision", "cmpProtectedText", "cmpOrphan" ];
            for (const blobId of blobIds) {
                sql.execute("INSERT INTO blobs (blobId, content, dateModified, utcDateModified) VALUES (?, 'content', ?, ?)", [ blobId, date, date ]);
            }
            const insertNote = (noteId: string, blobId: string, mime: string, isProtected: number) => sql.execute(
                `INSERT INTO notes (noteId, title, isProtected, type, mime, blobId, isDeleted, dateCreated, dateModified, utcDateCreated, utcDateModified)
                 VALUES (?, 'n', ?, 'text', ?, ?, 0, ?, ?, ?, ?)`, [ noteId, isProtected, mime, blobId, date, date, date, date ]);
            insertNote("cmpNote1", "cmpTextNote", "text/html", 0);
            insertNote("cmpNote2", "cmpProtectedText", "text/html", 1);
            insertNote("cmpNote3", "cmpPdfNote", "application/pdf", 0);
            sql.execute(
                `INSERT INTO attachments (attachmentId, ownerId, role, mime, title, blobId, dateModified, utcDateModified, isDeleted)
                 VALUES ('cmpAttachment1', 'cmpNote1', 'image', 'image/png', 'a.png', 'cmpPngAttachment', ?, ?, 0)`, [ date, date ]);
            sql.execute(
                `INSERT INTO revisions (revisionId, noteId, type, mime, title, blobId, utcDateLastEdited, utcDateCreated, utcDateModified, dateLastEdited, dateCreated)
                 VALUES ('cmpRevision1', 'cmpNote1', 'image', 'image/jpeg', 'r', 'cmpJpegRevision', ?, ?, ?, ?, ?)`, [ date, date, date, date, date ]);

            try {
                const cacheControl = async (blobId: string) => (await api.get(`/api/sync/blobs/${blobId}`)).headers["Cache-Control"];
                expect(await cacheControl("cmpTextNote")).toBeUndefined();
                expect(await cacheControl("cmpPdfNote")).toBeUndefined();
                expect(await cacheControl("cmpJpegRevision")).toBeUndefined();
                expect(await cacheControl("cmpPngAttachment")).toBe("no-transform");
                expect(await cacheControl("cmpProtectedText")).toBe("no-transform");
                expect(await cacheControl("cmpOrphan")).toBe("no-transform");
            } finally {
                sql.execute("DELETE FROM notes WHERE noteId IN ('cmpNote1', 'cmpNote2', 'cmpNote3')");
                sql.execute("DELETE FROM attachments WHERE attachmentId = 'cmpAttachment1'");
                sql.execute("DELETE FROM revisions WHERE revisionId = 'cmpRevision1'");
                sql.execute(`DELETE FROM blobs WHERE blobId IN (${blobIds.map(() => "?").join(",")})`, blobIds);
            }
        });
    });

    describe("downloadBlobNow (POST /api/sync/download-blob/:blobId)", () => {
        it("answers whether the download of the blob started", async () => {
            const download = vi.spyOn(syncService, "downloadBlobNow").mockReturnValue("downloading");

            const res = await api.post<{ status: string }>("/api/sync/download-blob/someBlob");

            expect(res.status).toBe(200);
            expect(res.body).toEqual({ status: "downloading" });
            expect(download).toHaveBeenCalledWith("someBlob");
        });
    });

    describe("getBlobSizes (POST /api/sync/blob-sizes)", () => {
        it("returns the stored size of each blob asked for, leaving out missing and empty ones", async () => {
            const sql = getSql();
            const insert = "INSERT INTO blobs (blobId, content, dateModified, utcDateModified) VALUES (?, ?, '2020-01-01T00:00:00.000Z', '2020-01-01T00:00:00.000Z')";
            sql.execute(insert, [ "sizeBinary", new Uint8Array(300) ]);
            sql.execute(insert, [ "sizeText", "x".repeat(40) ]);
            sql.execute(insert, [ "sizeStub", "" ]);

            try {
                const res = await api.post<Record<string, number>>("/api/sync/blob-sizes", {
                    body: { blobIds: [ "sizeBinary", "sizeText", "sizeStub", "sizeMissing" ] }
                });
                expect(res.status).toBe(200);
                expect(res.body).toEqual({ sizeBinary: 300, sizeText: 40 });

                expect((await api.post("/api/sync/blob-sizes", { body: { blobIds: "nope" } })).status).toBe(400);
                expect((await api.post("/api/sync/blob-sizes")).status).toBe(400);
            } finally {
                sql.execute("DELETE FROM blobs WHERE blobId IN ('sizeBinary', 'sizeText', 'sizeStub')");
            }
        });
    });

    describe("uploadBlob (PUT /api/sync/blobs/:blobId)", () => {
        const upload = (blobId: string, pages: number[][], requestId = "up1") => Promise.all(pages.map((page, pageIndex) => api.put<{ message: string }>(`/api/sync/blobs/${blobId}`, {
            headers: { pageCount: String(pages.length), pageIndex: String(pageIndex), requestId },
            body: new Uint8Array(page)
        })));
        const push = (blobId: string, uploadId: string | null = "up1") => api.put<{ message: string }>("/api/sync/update", {
            headers: { pageCount: "1", pageIndex: "0" },
            body: {
                entities: [ { entityChange: { entityName: "blobs", entityId: blobId }, entity: { blobId, content: null }, contentEncoding: "uploaded", uploadId: uploadId ?? undefined } ],
                instanceId: "UPLOADER"
            }
        });

        it("applies a pushed blob with the content uploaded before it, once", async () => {
            const update = vi.spyOn(syncUpdateService, "updateEntities").mockImplementation(() => {});

            expect((await upload("upBlob", [ [ 1, 2, 3 ], [ 4, 5 ] ])).map((res) => res.status)).toEqual([ 204, 204 ]);
            expect((await push("upBlob")).status).toBe(204);

            const [ records, instanceId ] = update.mock.calls[0] ?? [];
            expect(instanceId).toBe("UPLOADER");
            expect([ ...(records?.[0]?.entity?.content as Uint8Array) ]).toEqual([ 1, 2, 3, 4, 5 ]);
            expect(records?.[0]?.contentEncoding).toBeUndefined();

            // The content was used up by that push.
            const again = await push("upBlob");
            expect(again.status).toBe(400);
            expect(update).toHaveBeenCalledTimes(1);
        });

        it("refuses a push naming a blob whose content was not uploaded, or not completely", async () => {
            const update = vi.spyOn(syncUpdateService, "updateEntities").mockImplementation(() => {});
            await api.put(`/api/sync/blobs/halfBlob`, { headers: { pageCount: "2", pageIndex: "0", requestId: "up2" }, body: new Uint8Array([ 1 ]) });

            for (const [ blobId, uploadId ] of [ [ "neverUploaded", "up1" ], [ "halfBlob", "up2" ], [ "unnamedUpload", null ] ] as const) {
                const res = await push(blobId, uploadId);
                expect(res.status).toBe(400);
                expect(res.body.message).toContain(blobId);
            }
            expect(update).not.toHaveBeenCalled();
        });

        it("drops uploaded content that no push names within 20 minutes, and keeps newer content", async () => {
            const update = vi.spyOn(syncUpdateService, "updateEntities").mockImplementation(() => {});
            let now = Date.now();
            vi.spyOn(Date, "now").mockImplementation(() => now);
            await upload("staleBlob", [ [ 9 ] ], "stale");

            now += 21 * 60 * 1000;
            await upload("freshBlob", [ [ 8 ] ], "fresh");
            cleanUpPartialRequests();

            expect((await push("staleBlob", "stale")).status).toBe(400);
            expect(update).not.toHaveBeenCalled();
            expect((await push("freshBlob", "fresh")).status).toBe(204);
        });

        it("keeps two uploads of the same blob apart, each used by the push that names it", async () => {
            const update = vi.spyOn(syncUpdateService, "updateEntities").mockImplementation(() => {});
            const page = (requestId: string, pageIndex: number) => api.put("/api/sync/blobs/sameBlob", {
                headers: { pageCount: "2", pageIndex: String(pageIndex), requestId }, body: new Uint8Array([ pageIndex ])
            });

            for (const [ requestId, pageIndex ] of [ [ "devA", 0 ], [ "devB", 0 ], [ "devA", 1 ], [ "devB", 1 ] ] as const) {
                expect((await page(requestId, pageIndex)).status).toBe(204);
            }
            expect((await push("sameBlob", "devA")).status).toBe(204);
            expect((await push("sameBlob", "devB")).status).toBe(204);
            expect(update).toHaveBeenCalledTimes(2);

            // An upload serves only the blob it was made for.
            await upload("otherBlob", [ [ 7 ] ], "devC");
            expect((await push("sameBlob", "devC")).status).toBe(400);
        });

        it("refuses a page that does not follow the previous page of the same upload", async () => {
            const page = (pageIndex: number, requestId: string) => api.put<{ message: string }>("/api/sync/blobs/gapBlob", {
                headers: { pageCount: "3", pageIndex: String(pageIndex), requestId }, body: new Uint8Array([ pageIndex ])
            });

            expect((await page(1, "gap1")).status).toBe(400);
            expect((await page(0, "gap1")).status).toBe(204);
            expect((await page(2, "gap1")).status).toBe(400);
            expect((await page(1, "gap2")).status).toBe(400);
            expect((await page(1, "gap1")).status).toBe(204);
        });

        it("refuses a page that is not raw bytes", async () => {
            const res = await api.put<{ message: string }>("/api/sync/blobs/textBlob", { headers: { pageCount: "1", pageIndex: "0", requestId: "up3" }, body: "text" });
            expect(res.status).toBe(400);
        });
    });

    describe("update (PUT /api/sync/update)", () => {
        it("applies a single-page push", async () => {
            const update = vi.spyOn(syncUpdateService, "updateEntities").mockImplementation(() => {});

            const res = await api.put("/api/sync/update", {
                headers: { pageCount: "1", pageIndex: "0" },
                body: { entities: [], instanceId: "x" }
            });
            expect(res.status).toBe(204);
            expect(update).toHaveBeenCalledWith([], "x", expect.any(Number));
        });

        it("refuses a push that names no instance ID", async () => {
            const update = vi.spyOn(syncUpdateService, "updateEntities")
                .mockImplementation(() => {});

            for (const instanceId of [ "", undefined ]) {
                const res = await api.put("/api/sync/update", {
                    headers: { pageCount: "1", pageIndex: "0" },
                    body: { entities: [], instanceId }
                });
                expect(res.status).toBe(400);
            }
            expect(update).not.toHaveBeenCalled();
        });

        it("throws when a multi-page request has no request ID", async () => {
            const res = await api.put<{ message: string }>("/api/sync/update", {
                headers: { pageCount: "2", pageIndex: "0" },
                body: ""
            });
            expect(res.status).toBe(500);
            expect(res.body.message).toContain("Missing request ID");
        });

        it("accumulates paginated chunks and applies them on the last page", async () => {
            const update = vi.spyOn(syncUpdateService, "updateEntities").mockImplementation(() => {});
            const payload = JSON.stringify({ entities: [{ a: 1 }], instanceId: "y" });
            const mid = Math.floor(payload.length / 2);

            const first = await api.put("/api/sync/update", {
                headers: { pageCount: "2", pageIndex: "0", requestId: "r1" },
                body: payload.slice(0, mid)
            });
            // Not the last page yet → returns undefined (no body) and does not apply.
            expect(first.status).toBe(204);
            expect(update).not.toHaveBeenCalled();

            const last = await api.put("/api/sync/update", {
                headers: { pageCount: "2", pageIndex: "1", requestId: "r1" },
                body: payload.slice(mid)
            });
            expect(last.status).toBe(204);
            expect(update).toHaveBeenCalledWith([{ a: 1 }], "y", expect.any(Number));
        });

        it("keeps a push that is still receiving pages after 20 minutes", async () => {
            const update = vi.spyOn(syncUpdateService, "updateEntities").mockImplementation(() => {});
            const payload = JSON.stringify({ entities: [ { a: 1 } ], instanceId: "slow" });
            const pageCount = 6;
            const pageSize = Math.ceil(payload.length / pageCount);
            let now = Date.now();
            vi.spyOn(Date, "now").mockImplementation(() => now);

            for (let pageIndex = 0; pageIndex < pageCount; pageIndex++) {
                const res = await api.put<{ message: string }>("/api/sync/update", {
                    headers: { pageCount: String(pageCount), pageIndex: String(pageIndex), requestId: "slow" },
                    body: payload.slice(pageIndex * pageSize, (pageIndex + 1) * pageSize)
                });
                expect(res.status, res.body?.message).toBe(204);

                now += 5 * 60 * 1000;
                cleanUpPartialRequests();
            }

            expect(update).toHaveBeenCalledWith([ { a: 1 } ], "slow", expect.any(Number));
        });

        it("drops a push that received no page for 20 minutes", async () => {
            let now = Date.now();
            vi.spyOn(Date, "now").mockImplementation(() => now);
            const page = (pageIndex: number) => api.put<{ message: string }>("/api/sync/update", {
                headers: { pageCount: "2", pageIndex: String(pageIndex), requestId: "abandoned" },
                body: "chunk"
            });

            expect((await page(0)).status).toBe(204);
            now += 21 * 60 * 1000;
            cleanUpPartialRequests();

            const res = await page(1);
            expect(res.status).toBe(500);
            expect(res.body.message).toContain("does not have expected record");
        });

        it("throws when a continuation page has no initialized record", async () => {
            const res = await api.put<{ message: string }>("/api/sync/update", {
                headers: { pageCount: "2", pageIndex: "1", requestId: "rX" },
                body: "chunk"
            });
            expect(res.status).toBe(500);
            expect(res.body.message).toContain("does not have expected record");
        });
    });

    describe("the wait of reminders", () => {
        const HOUR = 60 * 60 * 1000;

        it("holds a pushed note for the other clients until its pusher completes", async () => {
            const { noteId } = await createTextNote(api, { title: "held by a push" });
            const after = getSql().getValue<number>(
                "SELECT COALESCE(MAX(id), 0) FROM entity_changes");

            const push = await api.put("/api/sync/update", {
                headers: { pageCount: "1", pageIndex: "0" },
                body: { entities: [ labelRecord(noteId, 42) ], instanceId: "pushingInst" }
            });
            expect(push.status).toBe(204);

            const forOther = await changedFor("otherInst", after);
            expect(forOther.notes).toEqual([ [ noteId, expect.any(Number) ] ]);
            const [ [ , leftMs ] ] = forOther.notes ?? [ [ "", 0 ] ];
            expect(leftMs).toBeGreaterThan(HOUR - 60 * 1000);
            expect(leftMs).toBeLessThanOrEqual(HOUR);
            expect((await changedFor("pushingInst", after)).notes).toEqual([]);
            expect(heldNotes(await changedFor(undefined, after))).toEqual([ noteId ]);
            expect(await changedFor("otherInst", after, forOther.version))
                .toEqual({ version: forOther.version });

            // Case 27: the request inside the loop of a run releases nothing.
            expect((await api.post("/api/sync/finished")).status).toBe(204);
            expect(heldNotes(await changedFor("otherInst", after))).toEqual([ noteId ]);

            expect((await api.post("/api/sync/converged",
                { body: { instanceId: "pushingInst", lastSyncedPush: 41 } })).status).toBe(204);
            expect(heldNotes(await changedFor("otherInst", after))).toEqual([ noteId ]);
            expect((await api.post("/api/sync/converged",
                { body: { instanceId: "pushingInst", lastSyncedPush: 42 } })).status).toBe(204);
            const released = await changedFor("otherInst", after, forOther.version);
            expect(released.notes).toEqual([]);
            expect(released.version).not.toBe(forOther.version);
        });

        it("answers no list from an instance without the reminder code", async () => {
            vi.spyOn(reminderHooks, "getHeldList").mockReturnValue(undefined);

            const res = await api.get<{ reminderHolds?: unknown }>("/api/sync/changed",
                { query: { instanceId: "otherInst", lastEntityChangeId: "0" } });
            expect(res.status).toBe(200);
            expect(res.body).not.toHaveProperty("reminderHolds");
        });

        it("refuses a completion that names no instance or no position", async () => {
            const releasePush = vi.spyOn(reminderHooks, "releasePush");
            for (const body of [ {}, { instanceId: "", lastSyncedPush: 1 },
                { instanceId: "a", lastSyncedPush: "1" }, { instanceId: "a", lastSyncedPush: 1.5 },
                { instanceId: "a", lastSyncedPush: -1 } ]) {
                expect((await api.post("/api/sync/converged", { body })).status,
                    JSON.stringify(body)).toBe(400);
            }
            expect((await api.post("/api/sync/converged")).status).toBe(400);
            expect(releasePush).not.toHaveBeenCalled();
        });

        async function changedFor(instanceId: string | undefined, after: number, version?: string) {
            const res = await api.get<{ reminderHolds: ReminderHolds }>("/api/sync/changed", {
                query: {
                    lastEntityChangeId: String(after),
                    ...(instanceId ? { instanceId } : {}),
                    ...(version ? { reminderHoldsVersion: version } : {})
                }
            });
            expect(res.status).toBe(200);
            return res.body.reminderHolds;
        }

        function heldNotes(holds: ReminderHolds) {
            return holds.notes?.map(([ noteId ]) => noteId);
        }

        function labelRecord(noteId: string, id: number): EntityChangeRecord {
            const utcDate = "2099-01-01 00:00:00.000Z";
            return {
                entityChange: {
                    id, entityName: "attributes", entityId: "routeHeldLb1", hash: "pushed",
                    isErased: false, isSynced: true, utcDateChanged: utcDate,
                    changeId: "routeHeldCh1", instanceId: "pushingInst", componentId: "spec"
                },
                entity: {
                    attributeId: "routeHeldLb1", noteId, type: "label", name: "startDate",
                    value: "2026-12-16", position: 0, isInheritable: 0, isDeleted: 0,
                    utcDateModified: utcDate
                } as unknown as EntityRow
            };
        }
    });

    it("marks a device with no sync server as not syncing, refusing if one is set", async () => {
        const setOption = vi.spyOn(optionService, "setOption").mockImplementation(() => {});
        const release = vi.spyOn(getSyncWait(), "releasePulls").mockImplementation(() => {});
        vi.spyOn(syncOptions, "isSyncSetup").mockReturnValueOnce(true).mockReturnValueOnce(false);

        expect((await api.post("/api/sync/confirm-alone")).status).toBe(400);
        expect(setOption).not.toHaveBeenCalled();
        expect(release).not.toHaveBeenCalled();

        expect((await api.post("/api/sync/confirm-alone")).status).toBe(204);
        expect(setOption).toHaveBeenCalledWith("syncIncomplete", "false");
        // Without a sync server no run converges, so the notes of a stopped pull wait no more.
        expect(release).toHaveBeenCalledTimes(1);
    });

    it("syncFinished marks the database as initialized", async () => {
        const setInit = vi.spyOn(sqlInit, "setDbAsInitialized").mockImplementation(() => {});

        const res = await api.post("/api/sync/finished");
        expect(res.status).toBe(204);
        expect(setInit).toHaveBeenCalled();
    });

    it("queueSector adds entity changes for the sector", async () => {
        const add = vi.spyOn(entityChangesService, "addEntityChangesForSector").mockImplementation(() => {});

        const res = await api.post("/api/sync/queue-sector/notes/a");
        expect(res.status).toBe(204);
        expect(add).toHaveBeenCalledWith("notes", "a");
    });

    it("queueSector queues nothing for a kind that this version does not know", async () => {
        const add = vi.spyOn(entityChangesService, "addEntityChangesForSector").mockImplementation(() => {});

        const res = await api.post("/api/sync/queue-sector/note_embeddings/y");
        expect(res.status).toBe(204);
        expect(add).not.toHaveBeenCalled();
    });

    it("checkEntityChanges runs the consistency checks", async () => {
        const check = vi.spyOn(consistencyChecksService, "runEntityChangesChecks").mockImplementation(() => {});

        const res = await api.post("/api/sync/check-entity-changes");
        expect(res.status).toBe(204);
        expect(check).toHaveBeenCalled();
    });
});
