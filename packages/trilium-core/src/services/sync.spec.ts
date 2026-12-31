import type { EntityChange, EntityChangeRecord } from "@triliumnext/commons";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import becca from "../becca/becca.js";
import entityConstructor from "../becca/entity_constructor.js";
import consistencyChecks from "./consistency_checks.js";
import contentHashService from "./content_hash.js";
import * as cls from "./context.js";
import entityChangesService from "./entity_changes.js";
import events from "./events.js";
import getInstanceId from "./instance_id.js";
import { getLog } from "./log.js";
import notes from "./notes.js";
import options from "./options.js";
import { getPlatform, initPlatform, type PlatformProvider } from "./platform.js";
import { fakeRequestProvider } from "../test/request_provider.js";
import reminderHooks, { type ReminderHolds } from "./reminders/hooks.js";
import { addPusher, clearPushers, readPushers } from "./reminders/local_records.js";
import { type ExecOpts, initRequest, type RequestProvider, RequestStallError, RequestStatusError } from "./request.js";
import { getSql } from "./sql/index.js";
import setupService from "./setup.js";
import sqlInit from "./sql_init.js";
import syncService, { DEFERRED_BLOB_CONCURRENCY, DEFERRED_BLOB_MAX_CONSECUTIVE_FAILURES, DEFERRED_BLOB_RETRY_DELAY, DEFERRED_BLOB_THRESHOLD, estimateEntityChangeRecordSize, MAX_SECTOR_REPAIRS, MAX_SECTOR_RESYNC_ATTEMPTS, MAX_SYNC_ROUNDS, forgetVerifiedState, resetBlobSyncSessionForTests, serializeSyncRequestBody } from "./sync.js";
import syncOptions from "./sync_options.js";
import syncUpdateService from "./sync_update.js";
import { encodeBase64 } from "./utils/binary.js";
import dateUtils from "./utils/date.js";
import ws from "./ws.js";

interface ChangesResponse {
    entityChanges: unknown[];
    lastEntityChangeId: number;
    outstandingPullCount: number;
    reminderHolds?: ReminderHolds;
}
interface CheckResponse {
    maxEntityChangeId: number;
    entityHashes: Record<string, Record<string, string>>;
}

interface FakeConfig {
    login?: { instanceId: string; maxEntityChangeId: number; blobUploads?: boolean } | null;
    loginThrows?: Error;
    changed?: ChangesResponse[];
    check?: CheckResponse[];
    onCheck?: (callIndex: number) => void;
    /** Sends and answers a `/api/sync/check` call; without it, the call is sent and answered at once. */
    checkTransport?: (onSent: () => void) => Promise<void>;
    onChanged?: (callIndex: number) => void;
    /** Sends and answers a `/api/sync/changed` call; without it, the call is sent and answered at once. */
    changedTransport?: (callIndex: number, onSent: () => void) => Promise<void>;
    /** Raw content served by `/api/sync/blobs/:blobId`, or what it fails with; a blob absent here answers 404. */
    blobs?: Record<string, Uint8Array | Error | string>;
    /** The answer of `/api/sync/blob-sizes`, or what it fails with. */
    blobSizes?: Record<string, number> | null | Error | string;
    /** What `/api/sync/converged` fails with; without it, the call is answered at once. */
    converged?: Error;
    /** Runs before `/api/sync/finished` is answered. */
    onFinished?: () => void;
    /** Runs before a push is answered. */
    onUpdate?: () => void;
}

let config: FakeConfig = {};
let changedIdx = 0;
let checkIdx = 0;
const requestLog: Array<Pick<ExecOpts, "method" | "url" | "body" | "responseType" | "timeout" | "idleTimeout" | "paging" | "proxy">> = [];

/** The entity IDs actually sent to the sync server, across every push of the run. */
const pushedEntityIds = () => requestLog
    .filter((r) => r.url.includes("/api/sync/update"))
    // syncRequest always serializes the body itself, so a push body is a JSON string.
    .flatMap((r) => (typeof r.body === "string" ? JSON.parse(r.body || "{}").entities ?? [] : []) as EntityChangeRecord[])
    .map((record) => record.entityChange.entityId);

const fakeRequest: RequestProvider = fakeRequestProvider({
    exec: (<T,>(opts: ExecOpts): Promise<T> => {
        const { method, url: requestUrl, body, responseType, timeout, idleTimeout, paging, proxy } = opts;
        requestLog.push({ method, url: requestUrl, body, responseType, timeout, idleTimeout, paging, proxy });
        const url = opts.url;
        const reply = (value: unknown) => Promise.resolve(value as T);

        if (url.includes("/api/sync/blobs/") && method === "GET") {
            const blob = config.blobs?.[url.split("/api/sync/blobs/")[1]];
            return blob instanceof Error || typeof blob === "string" ? Promise.reject(blob) : reply(blob ?? null);
        }
        if (url.includes("/api/sync/blob-sizes")) {
            const sizes = config.blobSizes;
            return sizes instanceof Error || typeof sizes === "string" ? Promise.reject(sizes) : reply(sizes === undefined ? {} : sizes);
        }
        if (url.includes("/api/login/sync")) {
            if (config.loginThrows) return Promise.reject(config.loginThrows);
            if (config.login === null) return reply(undefined);
            return reply(config.login ?? { instanceId: "REMOTE_INSTANCE", maxEntityChangeId: 0 });
        }
        if (url.includes("/api/sync/changed")) {
            config.onChanged?.(changedIdx);
            const seq = config.changed ?? [{ entityChanges: [], lastEntityChangeId: 0, outstandingPullCount: 0 }];
            const callIndex = changedIdx++;
            const answer = seq[Math.min(callIndex, seq.length - 1)];
            if (config.changedTransport) {
                return config.changedTransport(callIndex, () => opts.onSent?.()).then(() => answer as T);
            }
            opts.onSent?.();
            return reply(answer);
        }
        if (url.includes("/api/sync/converged")) {
            return config.converged ? Promise.reject(config.converged) : reply({});
        }
        if (url.includes("/api/sync/finished")) {
            config.onFinished?.();
            return reply({});
        }
        if (url.includes("/api/sync/check-entity-changes")) return reply({});
        if (url.includes("/api/sync/queue-sector")) return reply({});
        if (url.includes("/api/sync/check")) {
            config.onCheck?.(checkIdx);
            const seq = config.check ?? [{ maxEntityChangeId: 0, entityHashes: {} }];
            const answer = seq[Math.min(checkIdx++, seq.length - 1)];
            if (config.checkTransport) {
                return config.checkTransport(() => opts.onSent?.()).then(() => answer as T);
            }
            opts.onSent?.();
            return reply(answer);
        }
        if (url.includes("/api/sync/update")) {
            config.onUpdate?.();
        }
        // /api/sync/update, /api/setup/*
        return reply({});
    }) as RequestProvider["exec"],
    getImage: async () => new ArrayBuffer(0)
});
initRequest(fakeRequest);

const runSync = () => cls.init(() => syncService.sync());

describe("sync service", () => {
    beforeEach(() => {
        config = {};
        changedIdx = 0;
        checkIdx = 0;
        requestLog.length = 0;
        vi.spyOn(syncOptions, "isSyncSetup").mockReturnValue(true);
        vi.spyOn(syncOptions, "getSyncServerHost").mockReturnValue("http://sync.local");
        vi.spyOn(syncOptions, "getSyncProxy").mockReturnValue("");
        vi.spyOn(syncOptions, "getSyncTimeout").mockReturnValue(2000);
        vi.spyOn(setupService, "hasSyncServerSchemaAndSeed").mockResolvedValue(true);
        // Default: content hashes converge so the do/while loop terminates. Tests
        // that want a divergence override this.
        vi.spyOn(contentHashService, "checkContentHashes").mockReturnValue([]);
        vi.spyOn(contentHashService, "getEntityHashes").mockReturnValue({});
        forgetVerifiedState();
    });
    afterEach(() => vi.restoreAllMocks());

    it("reports NOT_CONFIGURED when sync is not set up", async () => {
        vi.spyOn(syncOptions, "isSyncSetup").mockReturnValue(false);
        await expect(runSync()).resolves.toMatchObject({ success: false, errorCode: "NOT_CONFIGURED" });
    });

    it("runs a full login/push/pull/finish/check cycle successfully", async () => {
        // Pull one (safe) change then drain; content check converges immediately.
        config.changed = [
            { entityChanges: [pulledOptionChange()], lastEntityChangeId: 9, outstandingPullCount: 1 },
            { entityChanges: [], lastEntityChangeId: 9, outstandingPullCount: 0 }
        ];
        // Starts cleared: the pull marks it incomplete, convergence clears it again.
        cls.init(() => options.setOption("syncIncomplete", "false"));

        const result = await runSync();

        expect(result).toEqual({ success: true });
        // The incomplete marker is cleared on convergence.
        expect(options.getOption("syncIncomplete")).toBe("false");
        // The expected endpoints were exercised.
        const urls = requestLog.map((r) => r.url);
        expect(urls.some((u) => u.includes("/api/login/sync"))).toBe(true);
        expect(urls.some((u) => u.includes("/api/sync/changed"))).toBe(true);
        expect(urls.some((u) => u.includes("/api/sync/finished"))).toBe(true);
        expect(urls.some((u) => u.includes("/api/sync/check"))).toBe(true);
    });

    it("logs nothing on an idle run, including when its content check is skipped", async () => {
        // Bring the fixture in line with the sync server first; the next run has nothing to do.
        await expect(runSync()).resolves.toEqual({ success: true });
        const info = vi.spyOn(getLog(), "info");

        await expect(runSync()).resolves.toEqual({ success: true });

        expect(info).not.toHaveBeenCalled();
    });

    it("applies each pulled chunk in its own transaction once the next one is requested", async () => {
        const platform = getPlatform();
        const wasStandalone = platform.isStandalone;
        const realGetOptionOrNull = options.getOptionOrNull.bind(options);

        /** Pulls three chunks and returns the requests and applies in order, with the cursor stored at each apply. */
        async function pull(isStandalone: boolean, maxBlobContentSize: string) {
            Object.assign(platform, { isStandalone });
            vi.spyOn(options, "getOptionOrNull").mockImplementation((name) =>
                name === "syncMaxBlobContentSize" ? maxBlobContentSize : realGetOptionOrNull(name));
            cls.init(() => options.setOption("lastSyncedPull", "0"));
            changedIdx = 0;
            config.changed = [ 0, 1, 2 ].map((i) => ({
                entityChanges: [ { entityChange: { entityName: "notes", entityId: `chunk${i}` }, entity: { content: "x" } } ],
                lastEntityChangeId: i + 1,
                outstandingPullCount: 2 - i
            }));
            config.changed.push({ entityChanges: [], lastEntityChangeId: 3, outstandingPullCount: 0 });
            const events: string[] = [];
            config.onChanged = (i) => events.push(`fetch:${i}`);
            vi.spyOn(syncUpdateService, "updateEntities").mockImplementation((changes) => {
                const { entityId } = (changes[0] as EntityChangeRecord).entityChange;
                events.push(`apply:${entityId}@${options.getOption("lastSyncedPull")}`);
            });

            try {
                await expect(runSync()).resolves.toEqual({ success: true });
            } finally {
                Object.assign(platform, { isStandalone: wasStandalone });
            }
            return events.slice(0, 7);
        }

        // Each chunk is requested before the one before it is applied, so the server prepares it
        // during the apply, and the cursor of every applied chunk is committed before the next apply.
        const expected = [ "fetch:0", "fetch:1", "apply:chunk0@0", "fetch:2", "apply:chunk1@1", "fetch:3", "apply:chunk2@2" ];
        expect(await pull(false, "0")).toEqual(expected);
        expect(await pull(true, "0")).toEqual(expected);
        expect(await pull(true, "1048576")).toEqual(expected);
    });

    it("applies a pulled chunk once the next request is sent, before it is answered", async () => {
        config.changed = [ 0, 1 ].map((i) => ({
            entityChanges: [ { entityChange: { entityName: "notes", entityId: `chunk${i}` }, entity: { content: "x" } } ],
            lastEntityChangeId: i + 1,
            outstandingPullCount: 1 - i
        }));
        config.changed.push({ entityChanges: [], lastEntityChangeId: 2, outstandingPullCount: 0 });
        const events: string[] = [];
        let markChunk0Applied = () => {};
        const chunk0Applied = new Promise<void>((resolve) => { markChunk0Applied = resolve; });
        config.changedTransport = async (callIndex, onSent) => {
            await new Promise((resolve) => setTimeout(resolve, 0));
            events.push(`sent:${callIndex}`);
            onSent();
            if (callIndex === 1) {
                // A pull that waits for this answer before applying chunk 0 gets it after 200 ms.
                await Promise.race([ chunk0Applied, new Promise((resolve) => setTimeout(resolve, 200)) ]);
            }
            events.push(`answer:${callIndex}`);
        };
        vi.spyOn(syncUpdateService, "updateEntities").mockImplementation((changes) => {
            const { entityId } = (changes[0] as EntityChangeRecord).entityChange;
            events.push(`apply:${entityId}`);
            if (entityId === "chunk0") {
                markChunk0Applied();
            }
        });

        await expect(runSync()).resolves.toEqual({ success: true });

        expect(events.slice(0, 5)).toEqual([ "sent:0", "answer:0", "sent:1", "apply:chunk0", "answer:1" ]);
    });

    it("computes the local content hashes while the sync server computes its own", async () => {
        const events: string[] = [];
        config.checkTransport = async (onSent) => {
            await new Promise((resolve) => setTimeout(resolve, 0));
            events.push("sent");
            onSent();
            await new Promise((resolve) => setTimeout(resolve, 0));
            events.push("answered");
        };
        vi.spyOn(contentHashService, "getEntityHashes").mockImplementation(() => {
            events.push("local hashes");
            return {};
        });

        await expect(runSync()).resolves.toEqual({ success: true });

        expect(events.slice(0, 3)).toEqual([ "sent", "local hashes", "answered" ]);
    });

    it("broadcasts pull progress after each applied batch", async () => {
        const prevInitialized = options.getOptionOrNull("initialized");
        cls.init(() => options.setOption("initialized", "true"));
        const bigChange = { entityChange: { entityName: "notes", entityId: "pp1" }, entity: { content: "x".repeat(33 * 1024 * 1024) } };
        const smallChange = { entityChange: { entityName: "notes", entityId: "pp2" }, entity: { content: "y" } };
        config.changed = [
            { entityChanges: [bigChange], lastEntityChangeId: 1, outstandingPullCount: 1 },
            { entityChanges: [smallChange], lastEntityChangeId: 2, outstandingPullCount: 0 },
            { entityChanges: [], lastEntityChangeId: 2, outstandingPullCount: 0 }
        ];
        vi.spyOn(syncUpdateService, "updateEntities").mockImplementation(() => {});
        const pullSpy = vi.spyOn(ws, "syncPullInProgress");

        try {
            await expect(runSync()).resolves.toEqual({ success: true });
        } finally {
            cls.init(() => options.setOption("initialized", prevInitialized ?? "true"));
        }

        expect(pullSpy.mock.calls).toEqual([
            [ { pulled: 1, total: 2 } ],
            [ { pulled: 2, total: 2 } ]
        ]);
    });

    it("marks the database as initialized once a sync converges", async () => {
        // An initial sync-from-server interrupted by a crash resumes via sync/now or the sync
        // timer — NOT via setup.triggerSync(), which is the only other place that sets the flag.
        // If sync() itself doesn't set it on convergence, a resumed initial sync completes but
        // the DB stays uninitialized and the setup screen waits on "finalizing" forever.
        const initSpy = vi.spyOn(sqlInit, "setDbAsInitialized").mockImplementation(() => {});

        await expect(runSync()).resolves.toEqual({ success: true });
        expect(initSpy).toHaveBeenCalled();
    });

    it("does not mark the database as initialized when the sync fails", async () => {
        const initSpy = vi.spyOn(sqlInit, "setDbAsInitialized").mockImplementation(() => {});
        config.loginThrows = new Error("kaboom");

        await expect(runSync()).resolves.toMatchObject({ success: false });
        expect(initSpy).not.toHaveBeenCalled();
    });

    it("counts already-pulled local changes into the pull total so a resumed initial sync keeps the grand total", async () => {
        // On resume the remote only reports the *remaining* changes; the already-pulled ones live in
        // the local entity_changes table. The total must be their sum, otherwise the setup progress
        // bar rescales the leftover work to 0-100% and appears to restart from zero. This only applies
        // while the DB is not yet marked initialized (the initial sync hasn't converged).
        const countSynced = () => getSql().getValue<number>("SELECT COUNT(1) FROM entity_changes WHERE isSynced = 1") ?? 0;
        const prevInitialized = options.getOptionOrNull("initialized");
        const zoomFactor = options.getOptionOrNull("zoomFactor");
        // An initial sync that has not converged, so the database was never opened.
        cls.init(() => {
            options.setOption("initialized", "false");
            getSql().execute("DELETE FROM options WHERE name = 'zoomFactor'");
        });

        let alreadyPulled = 0;
        let capturedTotal: number | null = null;
        config.onChanged = (callIndex) => {
            // callIndex 0: same moment the sync samples the already-pulled count.
            if (callIndex === 0) alreadyPulled = countSynced();
            // callIndex 1: the total has now been frozen for this session — read it back.
            if (callIndex === 1) capturedTotal = syncService.getTotalPullCount();
        };
        config.changed = [
            { entityChanges: [pulledOptionChange()], lastEntityChangeId: 9, outstandingPullCount: 5 },
            { entityChanges: [], lastEntityChangeId: 9, outstandingPullCount: 0 }
        ];

        try {
            await runSync();
        } finally {
            cls.init(() => {
                options.setOption("initialized", prevInitialized ?? "true");
                getSql().execute(
                    `INSERT OR REPLACE INTO options (name, value, isSynced, utcDateModified)
                     VALUES ('zoomFactor', ?, 0, '2020-01-01 00:00:00.000Z')`,
                    [ zoomFactor ]
                );
            });
        }

        // grand total = already-pulled (local) + this batch (1) + remaining reported by the remote (5)
        expect(capturedTotal).toBe(alreadyPulled + 1 + 5);
    });

    it("does not count historical changes into the pull total on an established (initialized) database", async () => {
        // Post-initialization the setup progress bar isn't shown, and counting every change ever
        // pulled would both scan the full entity_changes table and inflate the total. The session
        // total should be just this batch plus the remaining outstanding changes.
        const prevInitialized = options.getOptionOrNull("initialized");
        cls.init(() => options.setOption("initialized", "true"));

        let capturedTotal: number | null = null;
        config.onChanged = (callIndex) => {
            if (callIndex === 1) capturedTotal = syncService.getTotalPullCount();
        };
        config.changed = [
            { entityChanges: [pulledOptionChange()], lastEntityChangeId: 9, outstandingPullCount: 5 },
            { entityChanges: [], lastEntityChangeId: 9, outstandingPullCount: 0 }
        ];

        try {
            await runSync();
        } finally {
            cls.init(() => options.setOption("initialized", prevInitialized ?? "true"));
        }

        // 1 change in this batch + 5 remaining, with no historical inflation.
        expect(capturedTotal).toBe(1 + 5);
    });

    it("persists an advanced cursor even when the server returns an empty change batch", async () => {
        // The server may skip past changes owned by this instance and return no entity changes but an
        // advanced lastEntityChangeId. The client must persist that advance, otherwise every subsequent
        // sync re-requests (and the server re-scans) the same skipped range.
        config.login = { instanceId: "REMOTE_INSTANCE", maxEntityChangeId: 100 }; // don't lower our cursor on login
        config.changed = [{ entityChanges: [], lastEntityChangeId: 20, outstandingPullCount: 0 }];
        cls.init(() => options.setOption("lastSyncedPull", "5"));

        await runSync();

        expect(Number(options.getOption("lastSyncedPull"))).toBe(20);
    });

    it("abandons a prefetched chunk quietly when applying the current batch fails", async () => {
        const bigChange = { entityChange: { entityName: "notes", entityId: "pfFail" }, entity: { content: "x".repeat(33 * 1024 * 1024) } };
        config.changed = [ { entityChanges: [ bigChange ], lastEntityChangeId: 1, outstandingPullCount: 1 } ];
        const fetched: number[] = [];
        config.onChanged = (i) => {
            fetched.push(i);
            if (i === 1) {
                throw new Error("prefetch failed");
            }
        };
        vi.spyOn(syncUpdateService, "updateEntities").mockImplementation(() => {
            throw new Error("apply failed");
        });

        // Vitest fails the run on an unhandled rejection, which is what the prefetch would cause.
        await expect(runSync()).resolves.toEqual({ success: false, message: "apply failed" });
        expect(fetched).toEqual([ 0, 1 ]);
    });

    it("starts the next pull's progress from a fresh total after a pull fails", async () => {
        const prevInitialized = options.getOptionOrNull("initialized");
        cls.init(() => options.setOption("initialized", "true"));
        const update = vi.spyOn(syncUpdateService, "updateEntities").mockImplementationOnce(() => {
            throw new Error("apply failed");
        });
        const pullSpy = vi.spyOn(ws, "syncPullInProgress");

        try {
            config.changed = [ { entityChanges: [ pulledOptionChange() ], lastEntityChangeId: 1, outstandingPullCount: 50 } ];
            await expect(runSync()).resolves.toMatchObject({ success: false, message: "apply failed" });
            expect(syncService.getTotalPullCount()).toBeNull();

            update.mockImplementation(() => {});
            changedIdx = 0;
            config.changed = [
                { entityChanges: [ pulledOptionChange() ], lastEntityChangeId: 2, outstandingPullCount: 0 },
                { entityChanges: [], lastEntityChangeId: 2, outstandingPullCount: 0 }
            ];
            await expect(runSync()).resolves.toEqual({ success: true });
        } finally {
            cls.init(() => options.setOption("initialized", prevInitialized ?? "true"));
        }

        expect(pullSpy.mock.calls).toEqual([ [ { pulled: 1, total: 1 } ] ]);
    });

    it("applies nothing from a server that reports no instance id, and keeps an unmoved cursor", async () => {
        config.login = { instanceId: "", maxEntityChangeId: 100 };
        config.changed = [
            { entityChanges: [ { entityChange: ec({ entityName: "blobs", entityId: "bytesBlob" }), entity: { content: Uint8Array.of(1, 2) } } ], lastEntityChangeId: 7, outstandingPullCount: 0 },
            { entityChanges: [], lastEntityChangeId: 7, outstandingPullCount: 0 }
        ];
        cls.init(() => options.setOption("lastSyncedPull", "7"));
        const update = vi.spyOn(syncUpdateService, "updateEntities");

        await expect(runSync()).resolves.toEqual({ success: true });

        expect(update).not.toHaveBeenCalled();
        expect(options.getOption("lastSyncedPull")).toBe("7");
    });

    it("treats a missing blob size option as no limit", async () => {
        const originalGetOptionOrNull = options.getOptionOrNull;
        vi.spyOn(options, "getOptionOrNull").mockImplementation((name) => (
            name === "syncMaxBlobContentSize" ? null : originalGetOptionOrNull(name)
        ));

        await expect(runSync()).resolves.toEqual({ success: true });

        const pullUrls = requestLog.filter((r) => r.url.includes("/api/sync/changed")).map((r) => r.url);
        expect(pullUrls.length).toBeGreaterThan(0);
        expect(pullUrls.every((u) => !u.includes("maxBlobContentSize"))).toBe(true);
    });

    it("records the sync cursors in the database alone while becca holds no options for them", async () => {
        const pullOption = becca.options.lastSyncedPull;
        const pushOption = becca.options.lastSyncedPush;
        cls.init(() => {
            options.setOption("lastSyncedPull", "999999");
            notes.createNewNote({ parentNoteId: "root", title: "sync-cursor-push", content: "<p/>", type: "text" });
        });
        config.login = { instanceId: "REMOTE_INSTANCE", maxEntityChangeId: 7 };
        config.changed = [ { entityChanges: [], lastEntityChangeId: 7, outstandingPullCount: 0 } ];
        vi.spyOn(sqlInit, "setDbAsInitialized").mockImplementation(() => {});
        const maxId = Number(syncService.getMaxEntityChangeId());
        delete becca.options.lastSyncedPull;
        delete becca.options.lastSyncedPush;
        becca.loaded = false;

        try {
            await expect(runSync()).resolves.toEqual({ success: true });
        } finally {
            becca.loaded = true;
            becca.options.lastSyncedPull = pullOption;
            becca.options.lastSyncedPush = pushOption;
        }

        const stored = (name: string) => getSql().getValue<string>("SELECT value FROM options WHERE name = ?", [ name ]);
        expect(Number(stored("lastSyncedPull"))).toBe(7);
        expect(Number(stored("lastSyncedPush"))).toBe(maxId);
        expect(pullOption.value).toBe("999999");
        pullOption.value = stored("lastSyncedPull");
        pushOption.value = stored("lastSyncedPush");
    });

    it("appends maxBlobContentSize to pull URLs when the option is set", async () => {
        // A single non-empty batch then an empty one so the pull loop terminates.
        config.changed = [
            { entityChanges: [pulledOptionChange()], lastEntityChangeId: 9, outstandingPullCount: 0 },
            { entityChanges: [], lastEntityChangeId: 9, outstandingPullCount: 0 }
        ];
        cls.init(() => options.setOption("syncMaxBlobContentSize", "1048576"));

        await runSync();

        const changedUrls = requestLog.filter((r) => r.url.includes("/api/sync/changed")).map((r) => r.url);
        expect(changedUrls.length).toBeGreaterThan(0);
        expect(changedUrls.every((u) => u.includes("maxBlobContentSize=1048576"))).toBe(true);
        expect(changedUrls.some((u) => u.includes("deferBlobsOver"))).toBe(false);
        expect(changedUrls.every((u) => u.includes("contentAsText=1"))).toBe(true);

        cls.init(() => options.setOption("syncMaxBlobContentSize", "0"));
    });

    it("omits maxBlobContentSize from pull URLs when the option is 0", async () => {
        config.changed = [
            { entityChanges: [pulledOptionChange()], lastEntityChangeId: 9, outstandingPullCount: 0 },
            { entityChanges: [], lastEntityChangeId: 9, outstandingPullCount: 0 }
        ];
        cls.init(() => options.setOption("syncMaxBlobContentSize", "0"));

        await runSync();

        const changedUrls = requestLog.filter((r) => r.url.includes("/api/sync/changed")).map((r) => r.url);
        expect(changedUrls.length).toBeGreaterThan(0);
        expect(changedUrls.some((u) => u.includes("maxBlobContentSize"))).toBe(false);
        expect(changedUrls.every((u) => u.includes(`deferBlobsOver=${DEFERRED_BLOB_THRESHOLD}`))).toBe(true);
        expect(changedUrls.every((u) => u.includes("contentAsText=1"))).toBe(true);
    });

    describe("deferred blobs", () => {
        const stubIds = [ "deferredA", "deferredB", "deferredC", "deferredD", "deferredE", "deferredGone" ];
        const servedIds = stubIds.filter((blobId) => blobId !== "deferredGone");
        const blobRequests = () => requestLog.filter((r) => r.url.includes("/api/sync/blobs/"));
        const storedContent = (blobId: string) =>
            getSql().getValue<string | Uint8Array>("SELECT content FROM blobs WHERE blobId = ?", [ blobId ]);

        beforeEach(() => {
            cls.init(() => options.setOption("syncMaxBlobContentSize", "0"));
            for (const blobId of stubIds) {
                getSql().execute(
                    "INSERT INTO blobs (blobId, content, dateModified, utcDateModified) VALUES (?, '', '2020-01-01T00:00:00.000Z', '2020-01-01T00:00:00.000Z')",
                    [ blobId ]
                );
            }
        });

        afterEach(() => {
            getSql().execute(`DELETE FROM blobs WHERE blobId IN (${stubIds.map(() => "?").join(",")})`, stubIds);
            cls.init(() => options.setOption("syncMaxBlobContentSize", "0"));
        });

        it("downloads them as bytes, a few at a time, after a converged sync, skipping one the server no longer has", async () => {
            let inFlight = 0;
            let maxInFlight = 0;
            config.blobs = Object.fromEntries(servedIds.map((blobId, index) => [ blobId, new Uint8Array([ index, 255 ]) ]));
            const exec = fakeRequest.exec;
            vi.spyOn(fakeRequest, "exec").mockImplementation(async <T,>(opts: ExecOpts) => {
                if (!opts.url.includes("/api/sync/blobs/")) {
                    return exec<T>(opts);
                }
                maxInFlight = Math.max(maxInFlight, ++inFlight);
                await new Promise((resolve) => setTimeout(resolve, 5));
                inFlight--;
                return exec<T>(opts);
            });

            await expect(runSync()).resolves.toEqual({ success: true });

            await vi.waitFor(() => expect(blobRequests()).toHaveLength(stubIds.length));
            await vi.waitFor(() => expect(servedIds.map((blobId) => [ ...storedContent(blobId) as Uint8Array ]))
                .toEqual(servedIds.map((_, index) => [ index, 255 ])));
            expect(storedContent("deferredGone")).toBe("");
            expect(blobRequests().every((r) => r.method === "GET" && r.responseType === "bytes")).toBe(true);
            expect(maxInFlight).toBe(DEFERRED_BLOB_CONCURRENCY);
        });

        it("asks again for a blob the server lacked, once the retry delay has passed", async () => {
            // A sync peer that still holds a stub answers 404, and fills it later without an entity change.
            const laterId = "deferredLater";
            getSql().execute("INSERT INTO blobs (blobId, content, dateModified, utcDateModified) VALUES (?, '', '2020-01-01T00:00:00.000Z', '2020-01-01T00:00:00.000Z')", [ laterId ]);
            onTestFinished(() => { getSql().execute("DELETE FROM blobs WHERE blobId = ?", [ laterId ]); });
            const requestsOfLater = () => blobRequests().filter((r) => r.url.endsWith(`/${laterId}`)).length;
            config.blobs = Object.fromEntries(servedIds.map((blobId) => [ blobId, new Uint8Array([ 1 ]) ]));

            await expect(runSync()).resolves.toEqual({ success: true });
            await vi.waitFor(() => expect(requestsOfLater()).toBe(1));

            config.blobs = { ...config.blobs, [laterId]: new Uint8Array([ 5 ]) };
            await expect(runSync()).resolves.toEqual({ success: true });
            await new Promise((resolve) => setTimeout(resolve, 20));
            expect(requestsOfLater()).toBe(1);

            const now = Date.now();
            vi.spyOn(Date, "now").mockReturnValue(now + DEFERRED_BLOB_RETRY_DELAY + 1);
            await expect(runSync()).resolves.toEqual({ success: true });
            await vi.waitFor(() => expect([ ...storedContent(laterId) as Uint8Array ]).toEqual([ 5 ]));
        });

        it("writes a downloaded blob once no asynchronous transaction holds the database", async () => {
            const platform = getPlatform();
            const writes: (string | Uint8Array)[] = [];
            const whenDatabaseFree = vi.fn(<T,>(fn: () => T) => {
                const result = fn();
                writes.push(storedContent("deferredA"));
                return result;
            });
            initPlatform(Object.assign(Object.create(platform) as PlatformProvider, { whenDatabaseFree }));
            onTestFinished(() => initPlatform(platform));
            config.blobs = Object.fromEntries(servedIds.map((blobId) => [ blobId, new Uint8Array([ 6 ]) ]));

            await expect(runSync()).resolves.toEqual({ success: true });

            await vi.waitFor(() => expect(writes.map((content) => [ ...content as Uint8Array ])).toContainEqual([ 6 ]));
        });

        it("downloads what the first page load reads before the first sync marks the database as initialized", async () => {
            const createNote = (label: string, mime: string, content: string) => cls.init(() => {
                const { note } = notes.createNewNote({ parentNoteId: "root", title: label, type: "code", mime, content });
                note.setLabel(label, "test");
                return note;
            });
            const pack = createNote("iconPack", "application/json", "{\"icons\":{}}");
            const font = cls.init(() => pack.saveAttachment({
                role: "file", mime: "font/woff2", title: "font.woff2", content: "test font"
            }));
            const css = createNote("appCss", "text/css", "body { color: red }");
            const startupIds = [ pack.blobId, font.blobId, css.blobId ].map((blobId) => blobId ?? "");
            const empty = () => {
                for (const blobId of startupIds) {
                    getSql().execute("UPDATE blobs SET content = '' WHERE blobId = ?", [ blobId ]);
                }
            };
            onTestFinished(() => cls.init(() => {
                pack.deleteNote();
                css.deleteNote();
            }));

            const isInitialized = vi.spyOn(sqlInit, "isDbInitialized").mockReturnValue(false);
            let atInitialization: number[] = [];
            const setInitialized = vi.spyOn(sqlInit, "setDbAsInitialized").mockImplementation(() => {
                atInitialization = [ ...startupIds, "deferredA" ].map((blobId) => storedContent(blobId).length);
            });
            const served = Object.fromEntries([ ...startupIds, ...servedIds ].map((blobId) => [ blobId, new Uint8Array([ 1, 2 ]) ]));

            empty();
            config.blobs = served;
            await expect(runSync()).resolves.toEqual({ success: true });
            expect(atInitialization).toEqual([ 2, 2, 2, 0 ]);
            await vi.waitFor(() => expect(storedContent("deferredA").length).toBe(2));

            // A failed download leaves its stub to the background pass, and setup still finishes.
            empty();
            config.blobs = { ...served, [startupIds[0]]: new Error("ECONNRESET") };
            await expect(runSync()).resolves.toEqual({ success: true });
            expect(setInitialized).toHaveBeenCalledTimes(2);
            expect(atInitialization.slice(0, 3)).toEqual([ 0, 2, 2 ]);

            // An established database does not wait for them.
            await new Promise((resolve) => setTimeout(resolve, 20));
            isInitialized.mockReturnValue(true);
            empty();
            config.blobs = served;
            await expect(runSync()).resolves.toEqual({ success: true });
            expect(atInitialization.slice(0, 3)).toEqual([ 0, 0, 0 ]);
            const startupSizes = () => startupIds.map((blobId) => storedContent(blobId).length);
            await vi.waitFor(() => expect(startupSizes()).toEqual([ 2, 2, 2 ]));

            // A device with a size limit keeps its stubs, as the pull contains every blob below it.
            isInitialized.mockReturnValue(false);
            cls.init(() => options.setOption("syncMaxBlobContentSize", "1048576"));
            empty();
            await expect(runSync()).resolves.toEqual({ success: true });
            expect(setInitialized).toHaveBeenCalledTimes(4);
            expect(atInitialization.slice(0, 3)).toEqual([ 0, 0, 0 ]);
        });

        it("limits a download by its progress, with the sync timeout, rather than by its total time", async () => {
            config.blobs = Object.fromEntries(servedIds.map((blobId) => [ blobId, new Uint8Array([ 1 ]) ]));

            await expect(runSync()).resolves.toEqual({ success: true });

            await vi.waitFor(() => expect(blobRequests().length).toBeGreaterThan(0));
            expect(blobRequests().every((r) => r.idleTimeout === 2000 && r.timeout === 0)).toBe(true);
        });

        it("downloads the smallest blobs first, by the sizes the server reports", async () => {
            config.blobSizes = { deferredA: 500, deferredB: 100, deferredC: 400, deferredD: 200, deferredE: 300 };
            config.blobs = Object.fromEntries(servedIds.map((blobId) => [ blobId, new Uint8Array([ 1 ]) ]));

            await expect(runSync()).resolves.toEqual({ success: true });

            await vi.waitFor(() => expect(blobRequests().filter((r) => servedIds.some((id) => r.url.endsWith(id)))).toHaveLength(5));
            const order = blobRequests().map((r) => r.url.split("/").pop()).filter((id) => id !== "deferredGone");
            expect(order).toEqual([ "deferredB", "deferredD", "deferredE", "deferredC", "deferredA" ]);
            const sizeRequest = requestLog.find((r) => r.url.endsWith("/api/sync/blob-sizes"));
            expect(sizeRequest?.method).toBe("POST");
            expect(JSON.parse(sizeRequest?.body as string).blobIds).toEqual(expect.arrayContaining(servedIds));
        });

        it.each([
            [ "fails", new RequestStatusError("Request to POST /api/sync/blob-sizes failed, error: 404 Not Found", 404) ],
            [ "fails with a value that is not an Error", "offline" ],
            [ "answers nothing", null ]
        ])("downloads them in stored order when the size request %s", async (_, blobSizes) => {
            config.blobSizes = blobSizes;
            config.blobs = Object.fromEntries(servedIds.map((blobId) => [ blobId, new Uint8Array([ 7 ]) ]));

            await expect(runSync()).resolves.toEqual({ success: true });

            await vi.waitFor(() => expect(servedIds.map((blobId) => [ ...storedContent(blobId) as Uint8Array ]))
                .toEqual(servedIds.map(() => [ 7 ])));
        });

        it("moves past blobs that fail or stall, and retries them in the next pass", async () => {
            const failing = [ "deferredA", "deferredB", "deferredC", "deferredD" ];
            const status = (blobId: string) => new RequestStatusError(`Request to GET /api/sync/blobs/${blobId} failed, error: 500 Internal Server Error`, 500);
            const stall = (blobId: string) => new RequestStallError(`Request to GET /api/sync/blobs/${blobId} failed, error: no data for 2000ms`);
            // Every download of the first wave fails, so none of them can let the last blob through.
            config.blobSizes = { deferredA: 1, deferredB: 2, deferredC: 3, deferredD: 4, deferredE: 5 };
            config.blobs = {
                deferredA: status("deferredA"), deferredB: stall("deferredB"),
                deferredC: status("deferredC"), deferredD: stall("deferredD"),
                deferredE: new Uint8Array([ 3 ])
            };

            await expect(runSync()).resolves.toEqual({ success: true });

            await vi.waitFor(() => expect([ ...storedContent("deferredE") as Uint8Array ]).toEqual([ 3 ]));
            expect(failing.map(storedContent)).toEqual([ "", "", "", "" ]);

            config.blobs = Object.fromEntries(failing.map((blobId) => [ blobId, new Uint8Array([ 4 ]) ]));
            await expect(runSync()).resolves.toEqual({ success: true });

            await vi.waitFor(() => expect(failing.map((blobId) => [ ...storedContent(blobId) as Uint8Array ]))
                .toEqual(failing.map(() => [ 4 ])));
        });

        it("stops the pass once downloads keep failing in a row, but not while some succeed", async () => {
            const manyIds = Array.from({ length: 3 * DEFERRED_BLOB_MAX_CONSECUTIVE_FAILURES }, (_, index) => `deferredMany${index}`);
            for (const blobId of manyIds) {
                getSql().execute("INSERT INTO blobs (blobId, content, dateModified, utcDateModified) VALUES (?, '', '2020-01-01T00:00:00.000Z', '2020-01-01T00:00:00.000Z')", [ blobId ]);
            }
            onTestFinished(() => { getSql().execute("DELETE FROM blobs WHERE blobId LIKE 'deferredMany%'"); });
            const badGateway = (blobId: string) => new RequestStatusError(`Request to GET /api/sync/blobs/${blobId} failed, error: 502 Bad Gateway`, 502);
            const allIds = [ ...servedIds, ...manyIds ];

            // A server answering 502 to every blob.
            config.blobs = Object.fromEntries(allIds.map((blobId) => [ blobId, badGateway(blobId) ]));
            await expect(runSync()).resolves.toEqual({ success: true });
            await vi.waitFor(() => expect(blobRequests().length).toBeGreaterThanOrEqual(DEFERRED_BLOB_MAX_CONSECUTIVE_FAILURES));
            await new Promise((resolve) => setTimeout(resolve, 20));
            expect(blobRequests().length).toBeLessThan(DEFERRED_BLOB_MAX_CONSECUTIVE_FAILURES + DEFERRED_BLOB_CONCURRENCY);

            // A failure in every other download never adds up to a run, so every blob is tried.
            requestLog.length = 0;
            config.blobs = Object.fromEntries(allIds.map((blobId, index) => [ blobId, index % 2 === 0 ? badGateway(blobId) : new Uint8Array([ 1 ]) ]));
            await expect(runSync()).resolves.toEqual({ success: true });
            await vi.waitFor(() => expect(allIds.filter((blobId) => !blobRequests().some((r) => r.url.endsWith(`/${blobId}`)))).toEqual([]));
        });

        it.each([
            [ "an error", new Error("Request to GET /api/sync/blobs failed, error: connect ECONNREFUSED") ],
            [ "a value that is not an Error", "ECONNREFUSED" ]
        ])("stops the pass at a connection-level failure with %s and leaves the other stubs for the next run", async (_, failure) => {
            config.blobs = Object.fromEntries(stubIds.map((blobId) => [ blobId, failure ]));

            await expect(runSync()).resolves.toEqual({ success: true });

            await vi.waitFor(() => expect(blobRequests().length).toBeGreaterThan(0));
            await new Promise((resolve) => setTimeout(resolve, 20));
            expect(blobRequests().length).toBeLessThanOrEqual(DEFERRED_BLOB_CONCURRENCY);
            expect(stubIds.map(storedContent)).toEqual(stubIds.map(() => ""));
        });

        describe("downloading one now", () => {
            const blobMessages = (send: ReturnType<typeof vi.spyOn>) => send.mock.calls
                .map(([ message ]) => message as { type: string; blobId?: string; outcome?: string })
                .filter((message) => message.type === "blob-download");

            it("downloads a stub at once, also on a device with a blob size limit, and tells the clients", async () => {
                cls.init(() => options.setOption("syncMaxBlobContentSize", "1048576"));
                const send = vi.spyOn(ws, "sendMessageToAllClients").mockImplementation(() => {});
                config.blobs = { deferredA: new Uint8Array([ 4, 2 ]) };

                expect(syncService.downloadBlobNow("deferredA")).toBe("downloading");

                await vi.waitFor(() => expect([ ...storedContent("deferredA") as Uint8Array ]).toEqual([ 4, 2 ]));
                expect(blobMessages(send)).toEqual([ { type: "blob-download", blobId: "deferredA", outcome: "downloaded" } ]);
                expect(blobRequests().map((r) => r.url.split("/").pop())).toEqual([ "deferredA" ]);
            });

            it("starts nothing for a blob with content, or without a sync server", () => {
                getSql().execute("INSERT INTO blobs (blobId, content, dateModified, utcDateModified) VALUES ('nowFull', 'x', '2020-01-01T00:00:00.000Z', '2020-01-01T00:00:00.000Z')");
                onTestFinished(() => { getSql().execute("DELETE FROM blobs WHERE blobId = 'nowFull'"); });

                expect(syncService.downloadBlobNow("nowFull")).toBe("downloaded");
                expect(syncService.downloadBlobNow("nowMissing")).toBe("downloaded");
                vi.spyOn(syncOptions, "isSyncSetup").mockReturnValue(false);
                expect(syncService.downloadBlobNow("deferredA")).toBe("unavailable");
                expect(blobRequests()).toHaveLength(0);
            });

            it("tells the clients when the server has no content for it, or the download fails", async () => {
                const send = vi.spyOn(ws, "sendMessageToAllClients").mockImplementation(() => {});
                config.blobs = { deferredB: new RequestStatusError("Request to GET /api/sync/blobs/deferredB failed, error: 500", 500) };

                syncService.downloadBlobNow("deferredGone");
                syncService.downloadBlobNow("deferredB");

                await vi.waitFor(() => expect(blobMessages(send)).toHaveLength(2));
                expect(blobMessages(send)).toEqual(expect.arrayContaining([
                    { type: "blob-download", blobId: "deferredGone", outcome: "unavailable" },
                    { type: "blob-download", blobId: "deferredB", outcome: "failed" }
                ]));
            });

            it("logs in for the first download in a process that has not synced yet", async () => {
                cls.init(() => options.setOption("syncMaxBlobContentSize", "1048576"));
                resetBlobSyncSessionForTests();
                config.blobs = { deferredD: new Uint8Array([ 8 ]) };

                syncService.downloadBlobNow("deferredD");

                await vi.waitFor(() => expect([ ...storedContent("deferredD") as Uint8Array ]).toEqual([ 8 ]));
                expect(requestLog.map((r) => r.url.split("/api/")[1])).toEqual([ "login/sync", "sync/blobs/deferredD" ]);
            });

            it("logs in again once the sync session has expired", async () => {
                // A blob size limit keeps the background pass from downloading the stubs too.
                cls.init(() => options.setOption("syncMaxBlobContentSize", "1048576"));
                await expect(runSync()).resolves.toEqual({ success: true });
                let answers = 0;
                const exec = fakeRequest.exec;
                vi.spyOn(fakeRequest, "exec").mockImplementation(async <T,>(opts: ExecOpts) => {
                    if (opts.url.endsWith("/api/sync/blobs/deferredC") && answers++ === 0) {
                        requestLog.push({ method: opts.method, url: opts.url, proxy: opts.proxy, timeout: opts.timeout });
                        throw new RequestStatusError("Request to GET /api/sync/blobs/deferredC failed, error: 401", 401);
                    }
                    return exec<T>(opts);
                });
                config.blobs = { deferredC: new Uint8Array([ 3 ]) };
                requestLog.length = 0;

                syncService.downloadBlobNow("deferredC");

                await vi.waitFor(() => expect([ ...storedContent("deferredC") as Uint8Array ]).toEqual([ 3 ]));
                expect(requestLog.map((r) => r.url.split("/api/")[1])).toEqual([ "sync/blobs/deferredC", "login/sync", "sync/blobs/deferredC" ]);
            });

            it("shares a download with the background pass, which announces each blob it fills", async () => {
                const send = vi.spyOn(ws, "sendMessageToAllClients").mockImplementation(() => {});
                config.blobs = Object.fromEntries(servedIds.map((blobId) => [ blobId, new Uint8Array([ 9 ]) ]));
                const exec = fakeRequest.exec;
                // The pass starts downloading once the sizes arrive: deferredE is filled by then, and
                // deferredA is still downloading.
                const delays: Record<string, number> = { "blob-sizes": 20, deferredA: 50 };
                vi.spyOn(fakeRequest, "exec").mockImplementation(async <T,>(opts: ExecOpts) => {
                    const last = opts.url.split("/").pop() ?? "";
                    if (opts.url.includes("/api/sync/blob") || last in delays) {
                        await new Promise((resolve) => setTimeout(resolve, delays[last] ?? 5));
                    }
                    return exec<T>(opts);
                });

                await expect(runSync()).resolves.toEqual({ success: true });
                syncService.downloadBlobNow("deferredA");
                syncService.downloadBlobNow("deferredE");

                await vi.waitFor(() => expect(servedIds.map((blobId) => [ ...storedContent(blobId) as Uint8Array ]))
                    .toEqual(servedIds.map(() => [ 9 ])));
                expect(blobRequests().filter((r) => r.url.endsWith("/deferredA") || r.url.endsWith("/deferredE"))).toHaveLength(2);
                expect(blobMessages(send).map((message) => message.blobId).sort()).toEqual([ ...servedIds ].sort());
            });
        });

        it("leaves them alone on a device with a blob size limit, whose stubs stay stubs", async () => {
            cls.init(() => options.setOption("syncMaxBlobContentSize", "1048576"));
            config.blobs = { deferredA: new Uint8Array([ 1 ]) };

            await expect(runSync()).resolves.toEqual({ success: true });

            await new Promise((resolve) => setTimeout(resolve, 20));
            expect(blobRequests()).toHaveLength(0);
            expect(storedContent("deferredA")).toBe("");
        });
    });

    describe("pushing large blobs", () => {
        const bigId = "pushBigBlob";
        const smallId = "pushSmallBlob";
        const textId = "pushBigText";
        const big = new Uint8Array(1_500_000).map((_, index) => index % 251);
        const text = "<p>é</p>".repeat(5_000);
        /** The records of every push, its pages joined. */
        const pushedRecords = () => {
            const bodies = new Map<string, string>();
            for (const r of requestLog.filter((r) => r.url.includes("/api/sync/update"))) {
                const requestId = r.paging?.requestId ?? "";
                bodies.set(requestId, (bodies.get(requestId) ?? "") + (r.body as string));
            }
            return [ ...bodies.values() ].flatMap((body) => (JSON.parse(body).entities ?? []) as EntityChangeRecord[]);
        };
        const uploads = (blobId = bigId) => requestLog.filter((r) => r.method === "PUT" && r.url.endsWith(`/api/sync/blobs/${blobId}`));

        beforeEach(() => {
            cls.init(() => {
                options.setOption("lastSyncedPush", String(syncService.getMaxEntityChangeId()));
                const now = dateUtils.utcNowDateTime();
                for (const [ blobId, content ] of [ [ bigId, big ], [ smallId, "small" ], [ textId, text ] ] as const) {
                    getSql().execute("INSERT INTO blobs (blobId, content, dateModified, utcDateModified) VALUES (?, ?, ?, ?)", [ blobId, content, now, now ]);
                    entityChangesService.putEntityChange({ entityName: "blobs", entityId: blobId, hash: "h", isErased: false, utcDateChanged: now, isSynced: true } as EntityChange);
                }
            });
        });

        afterEach(() => {
            getSql().execute("DELETE FROM blobs WHERE blobId IN (?, ?, ?)", [ bigId, smallId, textId ]);
            getSql().execute("DELETE FROM entity_changes WHERE entityName = 'blobs' AND entityId IN (?, ?, ?)", [ bigId, smallId, textId ]);
            cls.init(() => options.setOption("syncMaxBlobContentSize", "0"));
        });

        it("uploads the content of a large blob in raw pages before the push that names it", async () => {
            config.login = { instanceId: "REMOTE_INSTANCE", maxEntityChangeId: 0, blobUploads: true };

            await expect(runSync()).resolves.toEqual({ success: true });

            const pages = uploads().map((r) => r.body as Uint8Array);
            expect(pages.map((page) => page.length)).toEqual([ 1_000_000, 500_000 ]);
            expect([ ...pages.flatMap((page) => [ ...page ]) ]).toEqual([ ...big ]);
            expect(requestLog.indexOf(uploads()[1])).toBeLessThan(requestLog.findIndex((r) => r.url.includes("/api/sync/update")));

            const records = pushedRecords();
            expect(records.find((r) => r.entityChange.entityId === bigId)).toMatchObject({
                entity: { content: null }, contentEncoding: "uploaded", uploadId: uploads()[0]?.paging?.requestId
            });
            expect(new Set(uploads().map((r) => r.paging?.requestId)).size).toBe(1);
            expect(records.find((r) => r.entityChange.entityId === smallId)?.entity?.content).toBe(encodeBase64("small"));

            // Text content, as a text note's is stored, goes as its UTF-8 bytes.
            expect(uploads(textId).map((r) => new TextDecoder().decode(r.body as Uint8Array))).toEqual([ text ]);
            expect(records.find((r) => r.entityChange.entityId === textId)).toMatchObject({ contentEncoding: "uploaded" });
        });

        it("uploads through the proxy, or the direct connection, that the push takes", async () => {
            config.login = { instanceId: "REMOTE_INSTANCE", maxEntityChangeId: 0, blobUploads: true };
            const pushFrom = options.getOption("lastSyncedPush");
            const proxiesOfRun = async () => {
                requestLog.length = 0;
                cls.init(() => options.setOption("lastSyncedPush", pushFrom));
                await expect(runSync()).resolves.toEqual({ success: true });
                const push = requestLog.find((r) => r.url.includes("/api/sync/update"));
                expect(uploads().map((r) => r.proxy)).toEqual([ push?.proxy, push?.proxy ]);
                return push?.proxy;
            };

            const first = await proxiesOfRun();
            // A failed sync switches between the sync proxy and a direct connection.
            config.loginThrows = new Error("Request to POST /api/login/sync failed, error: connect ECONNREFUSED");
            await expect(runSync()).resolves.toMatchObject({ success: false });
            delete config.loginThrows;
            const second = await proxiesOfRun();

            expect(new Set([ first, second ])).toEqual(new Set([ null, "" ]));
        });

        it("pushes the content inline to a server that does not take uploads, and from a device with a blob size limit", async () => {
            await expect(runSync()).resolves.toEqual({ success: true });
            expect(uploads()).toHaveLength(0);
            expect(pushedRecords().find((r) => r.entityChange.entityId === bigId)?.entity?.content).toBe(encodeBase64(big));

            requestLog.length = 0;
            cls.init(() => {
                options.setOption("lastSyncedPush", "0");
                options.setOption("syncMaxBlobContentSize", "1048576");
            });
            config.login = { instanceId: "REMOTE_INSTANCE", maxEntityChangeId: 0, blobUploads: true };
            await expect(runSync()).resolves.toEqual({ success: true });
            expect(uploads()).toHaveLength(0);
            expect(pushedRecords().find((r) => r.entityChange.entityId === bigId)?.entity?.content).toBe(encodeBase64(big));
        });
    });

    it("re-runs the content check while the server reports outstanding pulls", async () => {
        config.check = [
            { maxEntityChangeId: 999_999_999, entityHashes: {} }, // lastSyncedPull < max -> loop again
            { maxEntityChangeId: 0, entityHashes: {} } // converged
        ];
        await expect(runSync()).resolves.toEqual({ success: true });
    });

    describe("skipping the content check", () => {
        const checkCount = () => requestLog.filter((r) => r.url.endsWith("/api/sync/check")).length;

        it("skips it for a sync that changed nothing since the last passing check", async () => {
            await expect(runSync()).resolves.toEqual({ success: true });
            expect(checkCount()).toBe(1);

            await expect(runSync()).resolves.toEqual({ success: true });
            expect(checkCount()).toBe(1);
            expect(requestLog.filter((r) => r.url.endsWith("/api/sync/finished"))).toHaveLength(2);
        });

        it("runs it once the sync server has a new change, or this instance pushed one", async () => {
            await runSync();

            // Another client pushed to the sync server.
            config.login = { instanceId: "REMOTE_INSTANCE", maxEntityChangeId: 3 };
            config.check = [ { maxEntityChangeId: 3, entityHashes: {} } ];
            config.changed = [ { entityChanges: [], lastEntityChangeId: 3, outstandingPullCount: 0 } ];
            await runSync();
            expect(checkCount()).toBe(2);
            await runSync();
            expect(checkCount()).toBe(2);

            cls.init(() => notes.createNewNote({ parentNoteId: "root", title: "pushed", content: "<p>x</p>", type: "text" }));
            await runSync();
            expect(checkCount()).toBe(3);
        });

        it("runs it again after a check that found a difference, even with nothing changed", async () => {
            vi.spyOn(consistencyChecks, "runEntityChangesChecks").mockImplementation(() => {});
            vi.spyOn(entityChangesService, "addEntityChangesForSector").mockImplementation(() => {});
            vi.spyOn(ws, "syncHashCheckFailed").mockImplementation(() => {});
            vi.mocked(contentHashService.checkContentHashes).mockReturnValue([ { entityName: "notes", sector: "c" } ]);
            await expect(runSync()).resolves.toMatchObject({ success: false });
            const checksAfterFailure = checkCount();

            vi.mocked(contentHashService.checkContentHashes).mockReturnValue([]);
            await expect(runSync()).resolves.toEqual({ success: true });
            expect(checkCount()).toBe(checksAfterFailure + 1);
        });
    });

    it("re-queues failed sectors when content hashes diverge", async () => {
        // First content check diverges (one failed sector), the next converges.
        vi.mocked(contentHashService.checkContentHashes).mockReturnValueOnce([{ entityName: "notes", sector: "a" }]);
        const checksSpy = vi.spyOn(consistencyChecks, "runEntityChangesChecks").mockImplementation(() => {});
        const sectorSpy = vi.spyOn(entityChangesService, "addEntityChangesForSector").mockImplementation(() => {});
        config.check = [
            { maxEntityChangeId: 0, entityHashes: { notes: { a: "deadbeef" } } },
            { maxEntityChangeId: 0, entityHashes: {} }
        ];

        await expect(runSync()).resolves.toEqual({ success: true });
        expect(checksSpy).toHaveBeenCalled();
        expect(sectorSpy).toHaveBeenCalledWith("notes", "a");
        expect(requestLog.some((r) => r.url.includes("/api/sync/queue-sector/notes/a"))).toBe(true);
    });

    // The situation the sector re-queue exists for: the sync server no longer has a change this
    // instance holds. Since the change originally came from the server it carries the server's
    // instance ID, which is exactly what pushChanges filters out, so before the re-queue took
    // ownership of the row the one copy left in the cluster could never be sent back (#11073).
    it("pushes a diverged change the sync server has lost even though it came from there", async () => {
        const blobId = "9lostByServer";
        cls.init(() => {
            const sql = getSql();
            sql.execute("INSERT INTO blobs (blobId, content, dateModified, utcDateModified) VALUES (?, 'lost content', ?, ?)",
                [blobId, dateUtils.utcNowDateTime(), dateUtils.utcNowDateTime()]);
            sql.execute(`
                INSERT INTO entity_changes (entityName, entityId, hash, isErased, changeId, componentId, instanceId, isSynced, utcDateChanged)
                VALUES ('blobs', ?, 'lostHash', 0, 'lostChangeId', 'NA', 'REMOTE_INSTANCE', 1, ?)`,
                [blobId, dateUtils.utcNowDateTime()]);
            // Everything is pushed as far as sync is concerned, so only the re-queue can resend it.
            options.setOption("lastSyncedPush", String(syncService.getMaxEntityChangeId()));
        });

        vi.spyOn(consistencyChecks, "runEntityChangesChecks").mockImplementation(() => {});
        vi.mocked(contentHashService.checkContentHashes).mockReturnValueOnce([{ entityName: "blobs", sector: "9" }]);
        config.check = [
            { maxEntityChangeId: 0, entityHashes: { blobs: { 9: "diverged" } } },
            { maxEntityChangeId: 0, entityHashes: {} }
        ];

        await expect(runSync()).resolves.toEqual({ success: true });
        expect(pushedEntityIds()).toContain(blobId);
    });

    // The server edited the note and dropped the client's blob in `deleteBlobIfNotUsed()`. The
    // client's later row wins the pull, so the push must carry the blob that row points at.
    it("never pushes a sync stub, whose empty content would replace the sync server's copy", async () => {
        const stubId = "pushStubBlob";
        const fullId = "pushFullBlob";
        cls.init(() => {
            const sql = getSql();
            const now = dateUtils.utcNowDateTime();
            options.setOption("lastSyncedPush", String(syncService.getMaxEntityChangeId()));
            for (const [ blobId, content ] of [ [ stubId, "" ], [ fullId, "full" ] ]) {
                sql.execute("INSERT INTO blobs (blobId, content, dateModified, utcDateModified) VALUES (?, ?, ?, ?)", [ blobId, content, now, now ]);
            }
            // As `addEntityChangesForSector()` re-queues them, the stub last.
            for (const blobId of [ fullId, stubId ]) {
                entityChangesService.putEntityChange({ entityName: "blobs", entityId: blobId, hash: blobId, isErased: false, utcDateChanged: now, isSynced: true } as EntityChange);
            }
        });
        onTestFinished(() => {
            getSql().execute("DELETE FROM blobs WHERE blobId IN (?, ?)", [ stubId, fullId ]);
            getSql().execute("DELETE FROM entity_changes WHERE entityName = 'blobs' AND entityId IN (?, ?)", [ stubId, fullId ]);
        });

        await expect(runSync()).resolves.toEqual({ success: true });

        expect(pushedEntityIds()).toContain(fullId);
        expect(pushedEntityIds()).not.toContain(stubId);
        expect(Number(options.getOption("lastSyncedPush"))).toBe(Number(syncService.getMaxEntityChangeId()));
    });

    it("pushes the blob of a local note that wins against an older server edit", async () => {
        const { noteId, clientBlobId } = cls.init(() => {
            const { note } = notes.createNewNote({ parentNoteId: "root", title: "local-wins", content: "<p>client text</p>", type: "text" });
            options.setOption("lastSyncedPush", String(syncService.getMaxEntityChangeId()));
            return { noteId: note.noteId, clientBlobId: note.blobId };
        });
        const serverBlobId = "suLocalWinsServerEdit";
        const now = dateUtils.utcDateTimeStr(new Date(Date.now() - 60 * 1000));
        const clientRow = getSql().getRow<Record<string, unknown>>("SELECT * FROM notes WHERE noteId = ?", [noteId]);

        config.changed = [
            {
                entityChanges: [
                    { entityChange: ec({ entityName: "blobs", entityId: serverBlobId, utcDateChanged: now }), entity: { blobId: serverBlobId, content: encodeBase64("<p>server text</p>"), dateModified: now, utcDateModified: now } },
                    { entityChange: ec({ entityId: noteId, hash: "serverEdit", utcDateChanged: now }), entity: { ...clientRow, blobId: serverBlobId, utcDateModified: now } }
                ],
                lastEntityChangeId: 2,
                outstandingPullCount: 0
            },
            { entityChanges: [], lastEntityChangeId: 2, outstandingPullCount: 0 }
        ];

        await expect(runSync()).resolves.toEqual({ success: true });
        expect(getSql().getValue("SELECT blobId FROM notes WHERE noteId = ?", [noteId])).toBe(clientBlobId);
        expect(pushedEntityIds()).toContain(noteId);
        expect(pushedEntityIds()).toContain(clientBlobId);
    });

    it("lets a server edit made after the sync beat a note stamped while the clock ran ahead", async () => {
        const clockAhead = dateUtils.utcDateTimeStr(new Date(Date.now() + 3600 * 1000));
        const noteId = cls.init(() => {
            const { note } = notes.createNewNote({ parentNoteId: "root", title: "clock-ahead", content: "<p>client text</p>", type: "text" });
            getSql().execute("UPDATE entity_changes SET utcDateChanged = ? WHERE entityName = 'notes' AND entityId = ?", [clockAhead, note.noteId]);
            return note.noteId;
        });

        await expect(runSync()).resolves.toEqual({ success: true });
        expect(pushedEntityIds()).toContain(noteId);

        const serverBlobId = "suClockAheadServerEdit";
        const later = dateUtils.utcNowDateTime();
        const clientRow = getSql().getRow<Record<string, unknown>>("SELECT * FROM notes WHERE noteId = ?", [noteId]);
        changedIdx = 0;
        config.changed = [
            {
                entityChanges: [
                    { entityChange: ec({ entityName: "blobs", entityId: serverBlobId, utcDateChanged: later }), entity: { blobId: serverBlobId, content: encodeBase64("<p>server text</p>"), dateModified: later, utcDateModified: later } },
                    { entityChange: ec({ entityId: noteId, hash: "serverEdit", utcDateChanged: later }), entity: { ...clientRow, blobId: serverBlobId, utcDateModified: later } }
                ],
                lastEntityChangeId: 2,
                outstandingPullCount: 0
            },
            { entityChanges: [], lastEntityChangeId: 2, outstandingPullCount: 0 }
        ];

        await expect(runSync()).resolves.toEqual({ success: true });
        expect(getSql().getValue("SELECT blobId FROM notes WHERE noteId = ?", [noteId])).toBe(serverBlobId);
    });

    describe("unresolvable content hash divergence", () => {
        // A sector that keeps diverging after being re-queued used to spin the sync loop forever,
        // re-pushing the same sector every round without ever converging (#11073).
        beforeEach(() => {
            vi.spyOn(consistencyChecks, "runEntityChangesChecks").mockImplementation(() => {});
            vi.spyOn(entityChangesService, "addEntityChangesForSector").mockImplementation(() => {});
        });

        it("gives up on a sector that stays diverged and reports it as a sync error", async () => {
            vi.mocked(contentHashService.checkContentHashes).mockReturnValue([{ entityName: "blobs", sector: "9" }]);
            const notifySpy = vi.spyOn(ws, "syncHashCheckFailed").mockImplementation(() => {});

            const result = await runSync();

            expect(result).toMatchObject({ success: false, errorCode: "CONTENT_HASH_MISMATCH", sectors: [ "blobs/9" ] });
            expect(syncService.getLastSyncError()).toContain("blobs/9");
            // The sector is re-queued on every attempt but the last, which only reports it.
            expect(entityChangesService.addEntityChangesForSector).toHaveBeenCalledTimes(MAX_SECTOR_RESYNC_ATTEMPTS - 1);
            expect(notifySpy).toHaveBeenCalledWith(["blobs/9"]);
        });

        it("converges with a server that holds changes of a kind this version removed", async () => {
            vi.mocked(contentHashService.checkContentHashes).mockRestore();
            vi.mocked(contentHashService.getEntityHashes).mockRestore();
            config.check = [{
                maxEntityChangeId: 0,
                get entityHashes() {
                    return { ...contentHashService.getEntityHashes(), note_embeddings: { y: "server-hash" } };
                }
            }];

            await expect(runSync()).resolves.toEqual({ success: true });
            expect(requestLog.some((r) => r.url.includes("/api/sync/queue-sector"))).toBe(false);
        });

        it("notifies about the same divergence once, until a sync converges again", async () => {
            vi.mocked(contentHashService.checkContentHashes).mockReturnValue([{ entityName: "notes", sector: "b" }]);
            const notifySpy = vi.spyOn(ws, "syncHashCheckFailed").mockImplementation(() => {});

            await expect(runSync()).resolves.toMatchObject({ success: false });
            // The sync timer re-runs every minute; the toast must not come back with it.
            await expect(runSync()).resolves.toMatchObject({ success: false });
            expect(notifySpy).toHaveBeenCalledTimes(1);

            vi.mocked(contentHashService.checkContentHashes).mockReturnValue([]);
            await expect(runSync()).resolves.toEqual({ success: true });

            // A divergence that comes back with a later change is worth reporting again.
            cls.init(() => notes.createNewNote({ parentNoteId: "root", title: "later change", content: "<p>x</p>", type: "text" }));
            vi.mocked(contentHashService.checkContentHashes).mockReturnValue([{ entityName: "notes", sector: "b" }]);
            await expect(runSync()).resolves.toMatchObject({ success: false });
            expect(notifySpy).toHaveBeenCalledTimes(2);
        });

        it("keeps repairing the sectors that can still be fixed", async () => {
            // 'notes/c' is unfixable, 'notes/d' converges on its second attempt: giving up on the
            // former must not cut the latter's repair short.
            vi.mocked(contentHashService.checkContentHashes)
                .mockReturnValueOnce([{ entityName: "notes", sector: "c" }, { entityName: "notes", sector: "d" }])
                .mockReturnValue([{ entityName: "notes", sector: "c" }]);
            vi.spyOn(ws, "syncHashCheckFailed").mockImplementation(() => {});

            await expect(runSync()).resolves.toMatchObject({ success: false, errorCode: "CONTENT_HASH_MISMATCH" });

            expect(entityChangesService.addEntityChangesForSector).toHaveBeenCalledWith("notes", "d");
            expect(syncService.getLastSyncError()).toContain("notes/c");
            expect(syncService.getLastSyncError()).not.toContain("notes/d");
        });

        it("reports a sector it gave up on once, while another sector is still being repaired", async () => {
            // 'notes/e' starts diverging a round before 'notes/f', so it runs out of attempts first
            // and keeps failing in the round that gives up on 'notes/f'.
            vi.mocked(contentHashService.checkContentHashes)
                .mockReturnValueOnce([ { entityName: "notes", sector: "e" } ])
                .mockReturnValue([ { entityName: "notes", sector: "e" }, { entityName: "notes", sector: "f" } ]);
            vi.spyOn(ws, "syncHashCheckFailed").mockImplementation(() => {});

            await expect(runSync()).resolves.toMatchObject({ success: false, errorCode: "CONTENT_HASH_MISMATCH" });

            expect(syncService.getLastSyncError()).toContain("notes/e, notes/f ");
            expect(contentHashService.checkContentHashes).toHaveBeenCalledTimes(MAX_SECTOR_RESYNC_ATTEMPTS + 1);
        });

        describe("a divergence that comes back after each repair", () => {
            /** A run that finds `blobs/<sector>` diverged, and finds it repaired in the next round. */
            async function runWithDivergence(sector: string, remoteHash: string) {
                forgetVerifiedState();
                config.check = [ { maxEntityChangeId: 0, entityHashes: { blobs: { [sector]: remoteHash } } } ];
                vi.mocked(contentHashService.checkContentHashes)
                    .mockReturnValueOnce([ { entityName: "blobs", sector } ]);
                vi.mocked(entityChangesService.addEntityChangesForSector).mockClear();
                requestLog.length = 0;
                return await runSync();
            }
            const isRequeued = () => requestLog.some((r) => r.url.includes("/api/sync/queue-sector"));

            it("fails as a sync loop, without re-queuing the sector again", async () => {
                const notifySpy = vi.spyOn(ws, "syncHashCheckFailed").mockImplementation(() => {});

                for (let i = 0; i < MAX_SECTOR_REPAIRS; i++) {
                    await expect(runWithDivergence("l", "theirs")).resolves.toEqual({ success: true });
                    expect(isRequeued()).toBe(true);
                }

                // It stays failed for as long as the sync server holds the other version.
                for (let i = 0; i < 2; i++) {
                    await expect(runWithDivergence("l", "theirs")).resolves
                        .toMatchObject({ success: false, errorCode: "CONTENT_HASH_MISMATCH" });
                    expect(isRequeued()).toBe(false);
                    expect(entityChangesService.addEntityChangesForSector).not.toHaveBeenCalled();
                }
                expect(syncService.getLastSyncError()).toContain("Sync loop in blobs/l:");
                expect(notifySpy).toHaveBeenCalledExactlyOnceWith([ "blobs/l" ]);

                // Other content in the same sector is a divergence of its own, which sync can repair.
                await expect(runWithDivergence("l", "newer")).resolves.toEqual({ success: true });
                expect(isRequeued()).toBe(true);
            });

            it("still repairs another sector in the run that reports the loop", async () => {
                vi.spyOn(ws, "syncHashCheckFailed").mockImplementation(() => {});
                for (let i = 0; i < MAX_SECTOR_REPAIRS; i++) {
                    await runWithDivergence("m", "theirs");
                }

                forgetVerifiedState();
                vi.mocked(entityChangesService.addEntityChangesForSector).mockClear();
                const loop = { entityName: "blobs", sector: "m" };
                vi.mocked(contentHashService.checkContentHashes)
                    .mockReturnValueOnce([ loop, { entityName: "blobs", sector: "n" } ])
                    .mockReturnValueOnce([ loop ]);

                await expect(runSync()).resolves.toMatchObject({ success: false });
                expect(vi.mocked(entityChangesService.addEntityChangesForSector).mock.calls)
                    .toEqual([ [ "blobs", "n" ] ]);
                expect(syncService.getLastSyncError()).toContain("Sync loop in blobs/m:");
            });

            it("does not count a repair that the connection interrupted", async () => {
                for (let i = 0; i <= MAX_SECTOR_REPAIRS; i++) {
                    checkIdx = 0;
                    config.onCheck = (callIndex) => {
                        if (callIndex === 1) {
                            throw new Error("ECONNREFUSED");
                        }
                    };
                    await expect(runWithDivergence("p", "theirs")).resolves.toMatchObject({ success: false });
                    expect(isRequeued()).toBe(true);
                }

                config.onCheck = undefined;
                await expect(runWithDivergence("p", "theirs")).resolves.toEqual({ success: true });
                expect(isRequeued()).toBe(true);
            });
        });

        it("stops a sync run that never converges instead of looping forever", async () => {
            // The server always reports more changes than we have pulled, so every round is told to
            // try again — the shape of an endless sync that isn't a hash divergence.
            config.check = [{ maxEntityChangeId: 999_999_999, entityHashes: {} }];

            await expect(runSync()).resolves.toMatchObject({ success: false, errorCode: "NOT_CONVERGING" });
            expect(requestLog.filter((r) => r.url.endsWith("/api/sync/check")).length).toBe(MAX_SYNC_ROUNDS);
        });
    });

    describe("a local change that comes after the last push of a round", () => {
        const countCalls = (path: string) =>
            requestLog.filter(({ url }) => url.endsWith(path)).length;

        function addLocalChange(entityId: string) {
            cls.init(() => getSql().execute(/*sql*/`
                INSERT INTO entity_changes (entityName, entityId, hash, isErased, changeId,
                    componentId, instanceId, isSynced, utcDateChanged)
                VALUES ('notes', ?, 'h', 0, 'phantomChg', 'NA', 'REMOTE_INSTANCE', 1, ?)`,
            [ entityId, dateUtils.utcNowDateTime() ]));
        }

        it("starts another round without a content check, which costs the server its hashes",
            async () => {
                config.onFinished = () => {
                    config.onFinished = undefined;
                    addLocalChange("sync_phantom_early");
                };
                await expect(runSync()).resolves.toEqual({ success: true });
                expect(countCalls("/api/sync/finished")).toBe(2);
                expect(countCalls("/api/sync/check")).toBe(1);
            });

        it("starts another round after the check, when it came while the server answered",
            async () => {
                config.onCheck = (callIndex) => {
                    if (callIndex === 0) {
                        addLocalChange("sync_phantom");
                    }
                };
                await expect(runSync()).resolves.toEqual({ success: true });
                expect(countCalls("/api/sync/finished")).toBe(2);
                expect(countCalls("/api/sync/check")).toBe(2);
            });
    });

    it("tolerates an unserialisable pull response while logging progress", async () => {
        const circular: Record<string, unknown> = { entityChanges: [pulledOptionChange()], lastEntityChangeId: 3, outstandingPullCount: 0 };
        circular.self = circular; // JSON.stringify will throw -> the logging catch handles it
        config.changed = [circular as unknown as ChangesResponse, { entityChanges: [], lastEntityChangeId: 3, outstandingPullCount: 0 }];
        await expect(runSync()).resolves.toEqual({ success: true });
    });

    it("fails when a pull request returns no response", async () => {
        config.changed = [undefined as unknown as ChangesResponse];
        await expect(runSync()).resolves.toEqual({ success: false, message: "Request failed." });
    });

    it("fails when the content check returns no response", async () => {
        config.check = [undefined as unknown as CheckResponse];
        await expect(runSync()).resolves.toEqual({ success: false, message: "Got no response." });
    });

    it("reports a connection failure together with its cause", async () => {
        config.loginThrows = new Error(
            "Request to POST https://sync.example:8443/api/login/sync failed, error: connect ECONNREFUSED 10.0.0.5:8443"
        );
        await expect(runSync()).resolves.toEqual({
            success: false,
            message: "No connection to sync server: Request to POST https://sync.example:8443/api/login/sync failed, "
                + "error: connect ECONNREFUSED 10.0.0.5:8443"
        });
    });

    it("reports other sync errors with their message", async () => {
        config.loginThrows = new Error("kaboom");
        await expect(runSync()).resolves.toEqual({ success: false, message: "kaboom" });
    });

    describe("last sync error tracking", () => {
        // The setup wizard's progress screen only polls sync/stats — the sync result itself
        // is returned to whoever *triggered* the sync (often a fire-and-forget). The last
        // error must therefore be queryable so the wizard can leave its progress screen
        // instead of spinning forever (#10548).
        it("records the failure message with the sync server's host redacted", async () => {
            // The setup wizard displays this message and users paste screenshots of it
            // into bug reports — the private host/port must not leak, while the path and
            // status (the diagnostically useful parts) stay visible.
            config.loginThrows = new Error(
                "Request to PUT https://trilium.private-domain.example:8443/api/sync/update?logMarkerId=x failed, error: 401 Logged in session not found"
            );
            await expect(runSync()).resolves.toMatchObject({ success: false });
            expect(syncService.getLastSyncError()).toBe(
                "Request to PUT https://[redacted]/api/sync/update?logMarkerId=x failed, error: 401 Logged in session not found"
            );
        });

        it("records connection failures with their cause and the host redacted", async () => {
            config.loginThrows = new Error(
                "Request to POST https://sync.example:8443/api/login/sync failed, error: 502 Bad Gateway"
            );
            await expect(runSync()).resolves.toMatchObject({ success: false });
            expect(syncService.getLastSyncError()).toBe(
                "No connection to sync server: Request to POST https://[redacted]/api/login/sync failed, error: 502 Bad Gateway"
            );
        });

        it("clears the recorded error once a subsequent sync succeeds", async () => {
            config.loginThrows = new Error("kaboom");
            await expect(runSync()).resolves.toMatchObject({ success: false });
            expect(syncService.getLastSyncError()).toBe("kaboom");

            config.loginThrows = undefined;
            await expect(runSync()).resolves.toEqual({ success: true });
            expect(syncService.getLastSyncError()).toBeNull();
        });
    });

    describe("the wait of reminders", () => {
        const installed = { ...reminderHooks };
        const holds: ReminderHolds = { version: "v2", notes: [ [ "heldNote01", 60 * 1000 ] ] };

        afterEach(() => {
            Object.assign(reminderHooks, installed);
        });

        it("hands the wait the list of an answer without changes before it stops", async () => {
            const takeHeldList = vi.fn();
            Object.assign(reminderHooks, { takeHeldList, getHeldListVersion: () => "v1" });
            cls.init(() => options.setOption("lastSyncedPull", "4"));
            config.changed = [
                { entityChanges: [], lastEntityChangeId: 4, outstandingPullCount: 0,
                    reminderHolds: holds } as ChangesResponse
            ];

            await expect(runSync()).resolves.toEqual({ success: true });

            expect(takeHeldList).toHaveBeenCalledWith("REMOTE_INSTANCE", holds);
            expect(requestLog.filter(({ url }) => url.includes("/api/sync/changed"))
                .every(({ url }) => url.includes("&reminderHoldsVersion=v1"))).toBe(true);
        });

        it("names no version without a list of this server, nor needs one", async () => {
            const takeHeldList = vi.fn();
            Object.assign(reminderHooks, { takeHeldList, getHeldListVersion: () => null });

            await expect(runSync()).resolves.toEqual({ success: true });

            expect(takeHeldList).not.toHaveBeenCalled();
            const urls = requestLog.map(({ url }) => url)
                .filter((url) => url.includes("/api/sync/changed"));
            expect(urls.length).toBeGreaterThan(0);
            expect(urls.some((url) => url.includes("reminderHoldsVersion"))).toBe(false);
        });

        it("applies a pulled batch through the rule that saves the notes it changed", async () => {
            const takePullBatch = vi.fn();
            reminderHooks.takePullBatch = takePullBatch;
            config.changed = [
                { entityChanges: [ pulledOptionChange() ], lastEntityChangeId: 9,
                    outstandingPullCount: 0 },
                { entityChanges: [], lastEntityChangeId: 9, outstandingPullCount: 0 }
            ];

            await expect(runSync()).resolves.toEqual({ success: true });

            expect(takePullBatch).toHaveBeenCalledWith([]);
        });

        it("ends a converged run with the event and the completion of its pushes", async () => {
            const emit = vi.spyOn(events, "emit");

            await expect(runSync()).resolves.toEqual({ success: true });

            expect(emit.mock.calls.filter(([ type ]) => type === events.SYNC_CONVERGED))
                .toHaveLength(1);
            const completions = requestLog.filter(({ url }) => url.endsWith("/api/sync/converged"));
            expect(completions).toHaveLength(1);
            expect(JSON.parse(String(completions[0].body)))
                .toEqual({
                    instanceId: getInstanceId(),
                    lastSyncedPush: Number(options.getOption("lastSyncedPush"))
                });
        });

        it("names each process of this device that pushed since the last completion", async () => {
            // A process that stopped after its push, before its run converged.
            cls.init(() => addPusher("stoppedProc1"));
            cls.init(() => notes.createNewNote({
                parentNoteId: "root", title: "Pushed", content: "", type: "text"
            }));
            const recorded: string[][] = [];
            config.onUpdate = () => recorded.push(readPushers());

            await expect(runSync()).resolves.toEqual({ success: true });

            const instanceIds = [ "stoppedProc1", getInstanceId() ];
            expect(recorded[0]).toEqual(instanceIds);
            const lastSyncedPush = Number(options.getOption("lastSyncedPush"));
            expect(requestLog.filter(({ url }) => url.endsWith("/api/sync/converged"))
                .map(({ body }) => JSON.parse(String(body))))
                .toEqual(instanceIds.map((instanceId) => ({ instanceId, lastSyncedPush })));
            expect(readPushers()).toEqual([]);
        });

        it("logs once and still succeeds when the server refuses the completion", async () => {
            config.converged = new Error("Request to POST /api/sync/converged failed, error: 404");
            cls.init(() => addPusher("stoppedProc2"));
            const info = vi.spyOn(getLog(), "info");

            await expect(runSync()).resolves.toEqual({ success: true });

            expect(info.mock.calls.filter(([ message ]) =>
                String(message).includes("completion"))).toHaveLength(1);
            // The next run names it again.
            expect(readPushers()).toContain("stoppedProc2");
            cls.init(() => clearPushers());
        });

        it("neither ends a run that does not converge nor sends its completion", async () => {
            const emit = vi.spyOn(events, "emit");
            config.loginThrows = new Error("kaboom");

            await expect(runSync()).resolves.toMatchObject({ success: false });

            expect(emit.mock.calls.some(([ type ]) => type === events.SYNC_CONVERGED)).toBe(false);
            expect(requestLog.some(({ url }) => url.includes("/api/sync/converged"))).toBe(false);
        });
    });

    describe("login", () => {
        it("throws when the sync server shares the local instance id", async () => {
            config.login = { instanceId: getInstanceId(), maxEntityChangeId: 0 };
            await expect(cls.init(() => syncService.login())).rejects.toThrow(/instance ID/);
        });

        it("throws when the server returns no response", async () => {
            config.login = null;
            await expect(cls.init(() => syncService.login())).rejects.toThrow(/no response/i);
        });

        it("lowers the last synced pull when it exceeds the server max", async () => {
            cls.init(() => options.setOption("lastSyncedPull", "999999"));
            config.login = { instanceId: "REMOTE_INSTANCE", maxEntityChangeId: 7 };

            await cls.init(() => syncService.login());
            expect(Number(options.getOption("lastSyncedPull"))).toBe(7);
        });

        it("sends the seed to the server when the schema/seed is missing", async () => {
            vi.spyOn(setupService, "hasSyncServerSchemaAndSeed").mockResolvedValue(false);
            const seedSpy = vi.spyOn(setupService, "sendSeedToSyncServer").mockResolvedValue(undefined);
            config.login = { instanceId: "REMOTE_INSTANCE", maxEntityChangeId: 0 };

            await cls.init(() => syncService.login());
            expect(seedSpy).toHaveBeenCalled();
        });
    });

    describe("getEntityChangeRecords", () => {
        it("emits a bare record for erased changes and the entity row for normal ones", () => {
            const noteId = getSql().getValue<string>("SELECT noteId FROM notes WHERE isDeleted = 0 AND noteId <> 'root' LIMIT 1") ?? "root";
            const records = syncService.getEntityChangeRecords([
                ec({ entityName: "notes", entityId: noteId }),
                ec({ entityName: "notes", entityId: "does-not-exist" }),
                ec({ entityName: "notes", entityId: "ignored", isErased: true })
            ]);

            // The missing entity is dropped; the real note and the erased marker remain.
            expect(records.some((r) => r.entityChange.entityId === noteId && r.entity)).toBe(true);
            expect(records.some((r) => r.entityChange.entityId === "ignored" && !("entity" in r && r.entity))).toBe(true);
            expect(records.some((r) => r.entityChange.entityId === "does-not-exist")).toBe(false);
        });

        it("base64-encodes blob content and reads note reordering maps", () => {
            const blobId = getSql().getValue<string>("SELECT blobId FROM blobs WHERE content IS NOT NULL LIMIT 1") ?? "";
            const blobRecords = syncService.getEntityChangeRecords([ec({ entityName: "blobs", entityId: blobId })]);
            const blobEntity = blobRecords[0]?.entity as { content?: unknown } | undefined;
            expect(typeof blobEntity?.content).toBe("string"); // base64

            const reorder = syncService.getEntityChangeRecords([ec({ entityName: "note_reordering", entityId: "root" })]);
            expect(reorder[0]?.entity).toBeTypeOf("object");
        });

        it("sends the NULL content of a blob as it is, even past a size limit", () => {
            cls.init(() => {
                getSql().execute(
                    "INSERT INTO blobs (blobId, content, dateModified, utcDateModified) VALUES ('sync_null_blob', NULL, ?, ?)",
                    [dateUtils.utcNowDateTime(), dateUtils.utcNowDateTime()]
                );
            });
            try {
                const records = syncService.getEntityChangeRecords([ec({ entityName: "blobs", entityId: "sync_null_blob" })], undefined, 1);
                expect(records[0]?.entity).toMatchObject({ blobId: "sync_null_blob", content: null });
            } finally {
                getSql().execute("DELETE FROM blobs WHERE blobId = 'sync_null_blob'");
            }
        });

        it("does not stub oversized blob content when no size limit is passed (push path)", () => {
            // getEntityChangeRecords is shared with the push path, which must never stub: a mobile
            // device that creates a large blob has to push its full content, not an empty stub.
            cls.init(() => {
                getSql().execute(
                    "INSERT INTO blobs (blobId, content, dateModified, utcDateModified) VALUES ('sync_pushpath_blob', ?, ?, ?)",
                    ["z".repeat(500), dateUtils.utcNowDateTime(), dateUtils.utcNowDateTime()]
                );
            });
            const records = syncService.getEntityChangeRecords([ec({ entityName: "blobs", entityId: "sync_pushpath_blob" })]);
            expect(records[0]?.entity?.content).not.toBe("");
        });

        it("stubs oversized blob content when a size limit is passed", () => {
            cls.init(() => {
                getSql().execute(
                    "INSERT INTO blobs (blobId, content, dateModified, utcDateModified) VALUES ('sync_stub_blob', ?, ?, ?)",
                    ["z".repeat(500), dateUtils.utcNowDateTime(), dateUtils.utcNowDateTime()]
                );
            });
            const [record] = syncService.getEntityChangeRecords([ec({ entityName: "blobs", entityId: "sync_stub_blob" })], undefined, 100);
            expect(record?.entity?.content).toBe("");
            expect(record?.entityChange.hash).toBe("remote"); // the ec hash is left untouched
        });

        it("reads the rows of each table in one query and keeps the order of the changes", () => {
            const noteIds = getSql().getColumn<string>("SELECT noteId FROM notes WHERE isDeleted = 0 ORDER BY noteId LIMIT 3");
            const branchIds = getSql().getColumn<string>("SELECT branchId FROM branches WHERE isDeleted = 0 ORDER BY branchId LIMIT 2");
            expect(noteIds).toHaveLength(3);
            expect(branchIds).toHaveLength(2);
            const changes = [
                ec({ entityName: "notes", entityId: noteIds[2] }),
                ec({ entityName: "branches", entityId: branchIds[0] }),
                ec({ entityName: "notes", entityId: noteIds[0] }),
                ec({ entityName: "branches", entityId: branchIds[1] }),
                ec({ entityName: "notes", entityId: noteIds[1] })
            ];
            const getRow = vi.spyOn(getSql(), "getRow");
            const getRows = vi.spyOn(getSql(), "getRows");

            const records = syncService.getEntityChangeRecords(changes);

            expect(records.map(({ entityChange, entity }) => {
                const row = entity as Record<string, unknown> | undefined;
                return [ entityChange.entityId, row?.[entityChange.entityName === "notes" ? "noteId" : "branchId"] ];
            })).toEqual(changes.map(({ entityId }) => [ entityId, entityId ]));
            expect(getRow).not.toHaveBeenCalled();
            expect(getRows).toHaveBeenCalledTimes(2);
        });

        /** Inserts binary blobs of the given sizes, `sync_bin_<size>`, removed after the spec. */
        function insertBinaryBlobs(...sizes: number[]) {
            cls.init(() => {
                for (const size of sizes) {
                    getSql().execute(
                        "INSERT INTO blobs (blobId, content, dateModified, utcDateModified) VALUES (?, zeroblob(?), ?, ?)",
                        [ `sync_bin_${size}`, size, dateUtils.utcNowDateTime(), dateUtils.utcNowDateTime() ]
                    );
                }
            });
            onTestFinished(() => { getSql().execute("DELETE FROM blobs WHERE blobId LIKE 'sync_bin_%'"); });
            return sizes.map((size) => ec({ entityName: "blobs", entityId: `sync_bin_${size}` }));
        }

        /**
         * Records the size of every binary content a read of the SQL layer returns, checked as each
         * read returns, since the record is built by changing the row that was read.
         */
        function watchContentReads() {
            const sizesRead = new Set<number>();
            const sql = getSql();
            for (const method of [ "getRow", "getRows", "getValue", "getMap" ] as const) {
                const read = sql[method].bind(sql) as (...args: unknown[]) => unknown;
                vi.spyOn(sql, method).mockImplementation(((...args: unknown[]) => {
                    const value = read(...args);
                    const items = Array.isArray(value) ? value : method === "getMap" ? Object.values(value as object) : [ value ];
                    for (const item of items) {
                        const content = item instanceof Uint8Array ? item : (item as { content?: unknown } | undefined)?.content;
                        if (content instanceof Uint8Array) {
                            sizesRead.add(content.byteLength);
                        }
                    }
                    return value;
                }) as never);
            }
            return sizesRead;
        }

        it("stubs a binary blob over the limit without reading its content, and sends it in full without one", () => {
            const [ change ] = insertBinaryBlobs(500);
            const sizesRead = watchContentReads();

            const [ stubbed ] = syncService.getEntityChangeRecords([ change ], undefined, 100);
            expect(stubbed?.entity?.content).toBe("");
            expect(sizesRead.has(500)).toBe(false);

            // A limit of 0 means none, as it does for the client.
            for (const limit of [ undefined, 0 ]) {
                const [ full ] = syncService.getEntityChangeRecords([ change ], undefined, limit);
                expect(full?.entity?.content).toBe(encodeBase64(new Uint8Array(500)));
            }
            expect(sizesRead.has(500)).toBe(true);
            expect(getSql().getValue).not.toHaveBeenCalled();
        });

        it("reads the content of only the blobs within the response size cap", () => {
            const changes = insertBinaryBlobs(500, 501, 502);

            // Each record counts about 970 bytes: the second one crosses the cap and is the last.
            for (const limit of [ undefined, 1_000_000 ]) {
                const sizesRead = watchContentReads();
                const records = syncService.getEntityChangeRecords(changes, 1000, limit);
                expect(records.map(({ entityChange }) => entityChange.entityId)).toEqual([ "sync_bin_500", "sync_bin_501" ]);
                expect([ ...sizesRead ].sort()).toEqual([ 500, 501 ]);
                vi.restoreAllMocks();
            }
        });

        it("sends content that is valid UTF-8 as text when asked to, and other content as base64", () => {
            const text = "<p class=\"x\">héllo \\ wörld</p>";
            const withBom = new Uint8Array([ 0xef, 0xbb, 0xbf, 0x61 ]);
            const invalid = new Uint8Array([ 0x61, 0xff, 0xfe ]);
            cls.init(() => {
                const insert = "INSERT INTO blobs (blobId, content, dateModified, utcDateModified) VALUES (?, ?, ?, ?)";
                for (const [ blobId, content ] of [ [ "sync_txt_text", text ], [ "sync_txt_bytes", new TextEncoder().encode(text) ], [ "sync_txt_bom", withBom ], [ "sync_txt_invalid", invalid ] ] as const) {
                    getSql().execute(insert, [ blobId, content, dateUtils.utcNowDateTime(), dateUtils.utcNowDateTime() ]);
                }
            });
            onTestFinished(() => { getSql().execute("DELETE FROM blobs WHERE blobId LIKE 'sync_txt_%'"); });
            const changes = [ "sync_txt_text", "sync_txt_bytes", "sync_txt_bom", "sync_txt_invalid" ].map((entityId) => ec({ entityName: "blobs", entityId }));

            const asText = syncService.getEntityChangeRecords(changes, undefined, undefined, true);
            expect(asText.map(({ entity, contentEncoding }) => [ entity?.content, contentEncoding ])).toEqual([
                [ text, "utf8" ],
                [ text, "utf8" ],
                [ "\uFEFFa", "utf8" ],
                [ encodeBase64(invalid), undefined ]
            ]);

            const asBase64 = syncService.getEntityChangeRecords(changes);
            expect(asBase64.map(({ entity, contentEncoding }) => [ entity?.content, contentEncoding ])).toEqual([
                [ encodeBase64(text), undefined ],
                [ encodeBase64(text), undefined ],
                [ encodeBase64(withBom), undefined ],
                [ encodeBase64(invalid), undefined ]
            ]);
        });

        it("leaves the content of blobs over the upload threshold out, marked as uploaded, and counts it toward the cap", () => {
            const changes = insertBinaryBlobs(500, 501, 50);
            const sizesRead = watchContentReads();

            const records = syncService.getEntityChangeRecords(changes, 1000, undefined, false, 100);

            expect(records.map(({ entity, contentEncoding }) => [ entity?.content, contentEncoding ])).toEqual([
                [ null, "uploaded" ],
                [ null, "uploaded" ]
            ]);
            expect([ ...sizesRead ]).toEqual([]);
        });

        it("throws for a change of an unknown entity only once the change is reached", () => {
            const [ blob ] = insertBinaryBlobs(500);
            const unknown = ec({ entityName: "unknown_entities" as EntityChange["entityName"], entityId: "x" });

            expect(syncService.getEntityChangeRecords([ blob, unknown ], 100).map(({ entityChange }) => entityChange.entityId))
                .toEqual([ "sync_bin_500" ]);
            expect(() => syncService.getEntityChangeRecords([ blob, unknown ])).toThrow(/unknown_entities/);
        });

        it("throws when an entity type has no primary key", () => {
            vi.spyOn(entityConstructor, "getEntityFromEntityName").mockReturnValue({ primaryKeyName: "" } as ReturnType<typeof entityConstructor.getEntityFromEntityName>);
            expect(() => syncService.getEntityChangeRecords([ec({ entityName: "notes", entityId: "root" })])).toThrow(/Unknown entity/);
        });

        it("stops once the serialized batch exceeds the size limit", () => {
            const big = "x".repeat(1_100_000);
            cls.init(() => {
                getSql().execute("INSERT INTO blobs (blobId, content, dateModified, utcDateModified) VALUES ('sync_big_blob', ?, ?, ?)", [big, dateUtils.utcNowDateTime(), dateUtils.utcNowDateTime()]);
                getSql().execute("INSERT INTO blobs (blobId, content, dateModified, utcDateModified) VALUES ('sync_small_blob', 'y', ?, ?)", [dateUtils.utcNowDateTime(), dateUtils.utcNowDateTime()]);
            });

            const records = syncService.getEntityChangeRecords([
                ec({ entityName: "blobs", entityId: "sync_big_blob" }),
                ec({ entityName: "blobs", entityId: "sync_small_blob" })
            ], 1_000_000);
            // The big blob alone exceeds the (explicit) cap, so the small one is not included.
            expect(records).toHaveLength(1);
            expect(records[0]?.entityChange.entityId).toBe("sync_big_blob");
        });
    });

    it("exposes max entity change id and pull counters", () => {
        expect(typeof syncService.getMaxEntityChangeId()).toBe("number");
        expect(typeof syncService.getOutstandingPullCount()).toBe("number");
        // totalPullCount is null between syncs.
        expect([null, ...Array.from({ length: 0 })]).toContain(syncService.getTotalPullCount());
    });

    it("startSyncTimer schedules periodic and kickoff syncs once becca is loaded", async () => {
        // Mock the timer functions so no real sync is ever scheduled (which would
        // fire during later tests). beccaLoaded is already resolved in the bootstrap,
        // so its `.then` callback runs on the microtask queue.
        const setIntervalSpy = vi.spyOn(globalThis, "setInterval").mockReturnValue(0 as unknown as ReturnType<typeof setInterval>);
        const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout").mockReturnValue(0 as unknown as ReturnType<typeof setTimeout>);

        syncService.startSyncTimer();
        await Promise.resolve();
        await Promise.resolve();

        expect(setIntervalSpy).toHaveBeenCalledWith(expect.any(Function), 60000);
        expect(setTimeoutSpy).toHaveBeenCalledWith(expect.any(Function), 5000);
    });
});

describe("estimateEntityChangeRecordSize", () => {
    const ec = {} as EntityChange;

    it("uses (base64) string content length plus a fixed metadata allowance", () => {
        expect(estimateEntityChangeRecordSize({ entityChange: ec, entity: { content: "A".repeat(1000) } as never })).toBe(1300);
    });

    it("handles binary (Uint8Array) content", () => {
        expect(estimateEntityChangeRecordSize({ entityChange: ec, entity: { content: new Uint8Array(500) } as never })).toBe(800);
    });

    it("returns just the allowance for records without content (metadata / erased)", () => {
        expect(estimateEntityChangeRecordSize({ entityChange: ec })).toBe(300);
        expect(estimateEntityChangeRecordSize({ entityChange: ec, entity: {} as never })).toBe(300);
    });

    it("a single large blob record exceeds the ~1 MB cap threshold", () => {
        expect(estimateEntityChangeRecordSize({ entityChange: ec, entity: { content: "x".repeat(1_000_001) } as never })).toBeGreaterThan(1_000_000);
    });
});

describe("serializeSyncRequestBody", () => {
    // Electron 45.2.3 aborts the process when `JSON.stringify` output reaches 268,173,323 characters.
    const ELECTRON_STRINGIFY_LIMIT = 268_173_259;

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("keeps each JSON.stringify input under Electron's limit for a blob above it", () => {
        const content = "A".repeat(ELECTRON_STRINGIFY_LIMIT + 1);
        const blobRecord = (blobContent: string) => ({
            entityChange: ec({ entityName: "blobs", entityId: "largeBlob" }),
            entity: { blobId: "largeBlob", content: blobContent }
        });
        const stringify = JSON.stringify;
        const expectedLength = stringify({ entities: [ blobRecord("") ], instanceId: "desktop" }).length + content.length;

        vi.spyOn(JSON, "stringify").mockImplementation((...args: Parameters<typeof JSON.stringify>) => {
            const inputLength = measureStrings(args[0]);
            if (inputLength > ELECTRON_STRINGIFY_LIMIT) {
                throw new Error(`Electron aborts the process on JSON.stringify of ${inputLength} characters`);
            }
            return stringify(...args);
        });

        const body = serializeSyncRequestBody({ entities: [ blobRecord(content) ], instanceId: "desktop" });

        expect(body.length).toBe(expectedLength);
    });

    it("produces the same JSON as JSON.stringify", () => {
        const base64 = "QUJD+/9=".repeat(256 * 1024);
        const body = {
            entities: [
                { entityChange: ec({ entityName: "blobs" }), entity: { blobId: "a", content: base64 } },
                { entityChange: ec({ entityName: "blobs" }), entity: { blobId: "b", content: `${base64}"\n\\` } },
                { entityChange: ec({ entityName: "blobs" }), entity: { blobId: "c", content: base64.slice(1) } },
                { entityChange: ec({ isErased: true }), entity: { content: null, missing: undefined } },
                { entityChange: ec({}), entity: { title: "short \"quoted\"", list: [ 1, undefined, base64 ] } }
            ],
            instanceId: "desktop"
        };

        expect(serializeSyncRequestBody(body)).toBe(JSON.stringify(body));
        expect(serializeSyncRequestBody(undefined)).toBe("");
    });
});

function pulledOptionChange(): { entityChange: EntityChange; entity: undefined } {
    // An options change with no entity row -> applied as a no-op by updateEntities.
    return {
        entityChange: ec({ entityName: "options", entityId: "sync_spec_noop_opt" }),
        entity: undefined
    };
}

/** Sums the lengths of every string in `value`, keys included: a lower bound on its JSON length. */
function measureStrings(value: unknown): number {
    if (typeof value === "string") {
        return value.length;
    }
    if (value === null || typeof value !== "object") {
        return 0;
    }
    let length = 0;
    for (const [ key, child ] of Object.entries(value)) {
        length += key.length + measureStrings(child);
    }
    return length;
}

function ec(overrides: Partial<EntityChange>): EntityChange {
    return {
        entityName: "notes",
        entityId: "x",
        hash: "remote",
        isErased: false,
        isSynced: true,
        utcDateChanged: "2050-01-01 00:00:00.000Z",
        instanceId: "REMOTE_INSTANCE",
        ...overrides
    } as EntityChange;
}
