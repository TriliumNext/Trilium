import { deferred, EMPTY_BLOB_ID, type EntityChange, type EntityChangeRecord, type EntityRow } from "@triliumnext/commons";

import becca from "../becca/becca.js";
import appInfo from "./app_info.js";
import * as cls from "./context.js";
import consistency_checks from "./consistency_checks.js";
import contentHashService, { type FailedCheck } from "./content_hash.js";
import dateUtils from "./utils/date.js";
import entityChangesService from "./entity_changes.js";
import eventService from "./events.js";
import { getLog } from "./log.js";
import optionService from "./options.js";
import { whenDatabaseFree } from "./platform.js";
import reminderHooks, { type ReminderHolds } from "./reminders/hooks.js";
import { addPusher, clearPushers, readPushers } from "./reminders/local_records.js";
import setupService from "./setup.js";
import { getSql } from "./sql/index.js";
import sqlInit from "./sql_init.js";
import syncMutexService from "./sync_mutex.js";
import syncOptions from "./sync_options.js";
import syncUpdateService from "./sync_update.js";
import { randomString, timeLimit } from "./utils/index.js";
import ws from "./ws.js";
import getInstanceId from "./instance_id.js";
import { getNotificationForwarder } from "./notifications/index.js";
import request, { CookieJar, ExecOpts, type RequestStatusError } from "./request.js";
import entity_constructor from "../../src/becca/entity_constructor.js";
import becca_loader from "../becca/becca_loader.js";
import * as binary_utils from "./utils/binary.js";
import { getCrypto } from "./encryption/crypto.js";

let proxyToggle = true;

let outstandingPullCount = 0;
let totalPullCount: number | null = null;
let lastSyncError: string | null = null;

/**
 * How many times the same `(entityName, sector)` pair may fail the content-hash check within a
 * single sync run before the divergence is treated as unresolvable.
 *
 * A failed check re-queues the sector on both sides, and one further round is all it takes for that
 * to have its effect: everything either side holds for the sector is pushed and pulled again before
 * the hashes are compared. The third attempt is slack for a check that raced a concurrent edit (the
 * outstanding-push/pull guards close most, but not all, of that window). Past that, re-queuing the
 * same sector can only produce the same mismatch — the two databases hold something sync is unable
 * to reconcile (a blob erased on one side only, an entity the other side keeps rejecting as older,
 * …) — and retrying it forever is what turned this into an endlessly spinning sync.
 */
export const MAX_SECTOR_RESYNC_ATTEMPTS = 3;

/**
 * How many times re-syncing a sector may resolve the same divergence, across sync runs, before its
 * return is treated as a sync loop. Each repair works, so {@link MAX_SECTOR_RESYNC_ATTEMPTS} is
 * never reached, but another device then pushes its own version back to the sync server.
 */
export const MAX_SECTOR_REPAIRS = 3;

/**
 * Hard cap on the number of login/push/pull/check rounds a single sync run may take. Every repeated
 * round is meant to be making progress — draining outstanding pulls or pushes, or re-queuing a
 * diverged sector — so reaching this many rounds means something is cycling without converging.
 * Bailing out reports it as a sync error rather than looping inside `sync()` forever; the sync
 * timer starts a fresh run a minute later regardless.
 */
export const MAX_SYNC_ROUNDS = 50;

/**
 * Blobs larger than this many bytes are left out of pulls and downloaded afterwards, as raw bytes,
 * by {@link downloadDeferredBlobs}. Below it, a request per blob costs more than the base64 the
 * blob carries inline.
 */
export const DEFERRED_BLOB_THRESHOLD = 32 * 1024;

/**
 * How many deferred blobs download at once. One at a time, a download spends a round trip waiting
 * for each blob, about as long as an average blob takes to transfer at 100 Mbit/s; a few in flight
 * keep the link busy, and browsers allow six connections per host.
 */
export const DEFERRED_BLOB_CONCURRENCY = 4;

/**
 * A pass of deferred blob downloads stops after this many fail in a row, as a server that answers
 * every blob with an error would otherwise be asked for each of them.
 */
export const DEFERRED_BLOB_MAX_CONSECUTIVE_FAILURES = 4 * DEFERRED_BLOB_CONCURRENCY;

/**
 * How long, in milliseconds, a deferred blob the sync server answered 404 for is left out of the
 * downloads. A server that is a desktop still downloading its own deferred blobs fills the blob later,
 * without an entity change that would tell this client.
 */
export const DEFERRED_BLOB_RETRY_DELAY = 10 * 60 * 1000;

/**
 * The diverged sectors of the most recent unresolvable-divergence notification, so the same toast
 * isn't raised for the rest of the session: sync retries every minute and a divergence sync cannot
 * fix keeps failing every time. Cleared once a sync converges, so a divergence that returns later
 * is reported again.
 */
let notifiedDivergedSectors: string | null = null;

/** How many times a re-sync resolved each divergence in this process, by {@link getDivergenceKey}. */
const divergenceRepairs = new Map<string, number>();

/**
 * The state of the last sync whose content check found no difference, in this process. A sync that
 * finds the same state pushed nothing, pulled nothing and found nothing new on the sync server, so
 * its content check is skipped.
 */
let lastVerifiedState: string | null = null;

interface CheckResponse {
    maxEntityChangeId: number;
    entityHashes: Record<string, Record<string, string>>;
}

interface SyncResponse {
    instanceId: string;
    maxEntityChangeId: number;
    /** Whether the sync server takes the content of a pushed blob through `PUT /api/sync/blobs/:blobId`. */
    blobUploads?: boolean;
}

interface ChangesResponse {
    entityChanges: EntityChangeRecord[];
    lastEntityChangeId: number;
    outstandingPullCount: number;
    /** The notes that the sync server holds back for its other clients (plan 3.8). */
    reminderHolds?: ReminderHolds;
}

/** What the content checks of one sync run found so far. */
interface ContentCheckState {
    /** How often each `entityName:sector` was found diverged. */
    attempts: Map<string, number>;
    /** The divergence that each re-queued `entityName:sector` had, until a later check finds it resolved. */
    pendingRepairs: Map<string, string>;
}

interface UnresolvableCheck extends FailedCheck {
    /** Whether the divergence came back after {@link MAX_SECTOR_REPAIRS} repairs. */
    isSyncLoop: boolean;
}

interface SyncContext {
    cookieJar: CookieJar;
    instanceId?: string;
    blobUploads?: boolean;
    /** The highest entity change ID of the sync server at login. */
    serverMaxEntityChangeId?: number;
}

async function sync() {
    try {
        let lastSyncContext: SyncContext | null = null;
        const result = await syncMutexService.doExclusively(async () => {
            if (!syncOptions.isSyncSetup()) {
                return { success: false, errorCode: "NOT_CONFIGURED", message: "Sync not configured" };
            }

            // A new attempt is starting — clear the previous failure so consumers polling
            // getLastSyncError() (the setup wizard) fall back to showing progress.
            lastSyncError = null;

            let continueSync = false;
            let rounds = 0;
            // Both are per-run: a fresh sync run gets to try the whole repair sequence again, except
            // for a divergence that `divergenceRepairs` shows to be a sync loop.
            const checkState: ContentCheckState = { attempts: new Map(), pendingRepairs: new Map() };
            const unresolvableChecks: UnresolvableCheck[] = [];
            let syncContext: SyncContext;

            do {
                if (++rounds > MAX_SYNC_ROUNDS) {
                    return reportSyncFailure(
                        `Sync did not converge after ${MAX_SYNC_ROUNDS} rounds, giving up for now. `
                        + `See the preceding log entries for what each round was still waiting on.`,
                        "NOT_CONVERGING"
                    );
                }

                syncContext = await login();
                lastSyncContext = syncContext;

                await pushChanges(syncContext);

                await pullChanges(syncContext);

                await pushChanges(syncContext);

                await syncFinished(syncContext);

                if (lastVerifiedState !== null && lastVerifiedState === getSyncState(syncContext.instanceId, syncContext.serverMaxEntityChangeId)) {
                    continueSync = false;
                } else {
                    const check = await checkContentHash(syncContext, checkState);

                    unresolvableChecks.push(...check.unresolvable);
                    continueSync = check.continueSync;
                }
            } while (continueSync);

            if (unresolvableChecks.length > 0) {
                // Deliberately before setDbAsInitialized()/syncFinished(): this run did not
                // converge, so it must not be reported (nor recorded) as a completed sync.
                return reportUnresolvableDivergence(unresolvableChecks);
            }

            notifiedDivergedSectors = null;

            if (!sqlInit.isDbInitialized()) {
                await downloadStartupBlobs(syncContext);
            }

            // A converged sync (everything pushed, everything pulled, content hashes verified)
            // is what makes an initial sync-from-server database usable. setup.triggerSync()
            // only marks it initialized when its own sync() call succeeds — an initial sync
            // interrupted by a crash/restart resumes through sync/now or the sync timer, which
            // would otherwise leave the flag unset forever and the setup screen stuck on
            // "finalizing". Idempotent no-op on already-initialized databases.
            sqlInit.setDbAsInitialized();

            ws.syncFinished();

            if (optionService.getOptionOrNull("syncIncomplete") === "true") {
                optionService.setOption("syncIncomplete", "false");

                getLog().info("Sync complete — consistency checks will run on next scheduled check.");
            }

            // The notes that this run changed stop waiting, here and on the server for its pushes.
            eventService.emit(eventService.SYNC_CONVERGED);
            await sendCompletion(syncContext);

            return {
                success: true
            };
        });

        if (result.success && lastSyncContext) {
            blobSyncContext = lastSyncContext;
            // Outside the mutex: a download can take minutes, and local changes keep syncing meanwhile.
            void downloadDeferredBlobs(lastSyncContext);
        }

        return result;
    } catch (e: any) {
        // we're dynamically switching whether we're using proxy or not based on whether we encountered error with the current method
        proxyToggle = !proxyToggle;

        const log = getLog();
        if (
            e.message?.includes("ECONNREFUSED") ||
            e.message?.includes("ERR_") || // node network errors
            e.message?.includes("Bad Gateway")
        ) {
            ws.syncFailed();

            const message = `No connection to sync server: ${e.message}`;

            log.info(message);

            lastSyncError = redactUrlHosts(message);

            return {
                success: false,
                message
            };
        }
        log.info(`Sync failed: '${e.message}', stack: ${e.stack}`);

        ws.syncFailed();

        lastSyncError = redactUrlHosts(e.message);

        return {
            success: false,
            message: e.message
        };

    }
}

/**
 * Replaces the host (and any port/credentials) of every URL in the message with
 * `[redacted]`, keeping the scheme and path. The recorded sync error is shown on the
 * setup wizard's failure screen, which users paste as screenshots into bug reports —
 * the private server host must not leak, while the endpoint path and status code (the
 * diagnostically useful parts) stay visible. The full message still goes to the log.
 */
function redactUrlHosts(message: string) {
    return message.replace(/(https?:\/\/)[^/\s]+/gi, "$1[redacted]");
}

/**
 * Ends a sync run that cannot make progress: records the reason the same way a thrown sync error
 * would (log + `lastSyncError` + a failed sync status), but without the proxy toggle, since nothing
 * here points at the connection.
 */
function reportSyncFailure(message: string, errorCode: string) {
    getLog().error(message);

    lastSyncError = message;

    ws.syncFailed();

    return { success: false, errorCode, message };
}

/**
 * Reports sectors whose content hash kept diverging after {@link MAX_SECTOR_RESYNC_ATTEMPTS}
 * re-syncs, or came back after {@link MAX_SECTOR_REPAIRS} repairs. This is a state a user has to act on (the databases hold irreconcilable data, typically
 * repaired by a consistency check or a full re-sync of the client), so on top of the recorded sync
 * error it raises a toast — once per set of sectors, see {@link notifiedDivergedSectors}.
 */
function reportUnresolvableDivergence(failedChecks: UnresolvableCheck[]) {
    const getSectors = (checks: UnresolvableCheck[]) => checks.map(({ entityName, sector }) => `${entityName}/${sector}`);
    const sectors = getSectors(failedChecks);
    const loopSectors = getSectors(failedChecks.filter(({ isSyncLoop }) => isSyncLoop));
    const stuckSectors = getSectors(failedChecks.filter(({ isSyncLoop }) => !isSyncLoop));

    const messages: string[] = [];
    if (stuckSectors.length > 0) {
        messages.push(`Content hash mismatch in ${stuckSectors.join(", ")} could not be resolved by re-syncing the sector(s) `
            + `${MAX_SECTOR_RESYNC_ATTEMPTS} times. The local database and the sync server hold data that sync `
            + `cannot reconcile, so syncing stopped instead of retrying indefinitely.`);
    }
    if (loopSectors.length > 0) {
        messages.push(`Sync loop in ${loopSectors.join(", ")}: the same content hash mismatch came back after `
            + `${MAX_SECTOR_REPAIRS} successful repairs. Another device probably keeps sending its own version of the `
            + `same data to the sync server, so the sector(s) are not re-synced again.`);
    }
    const result = reportSyncFailure(messages.join(" "), "CONTENT_HASH_MISMATCH");

    const notificationKey = sectors.join(",");

    if (notifiedDivergedSectors !== notificationKey) {
        notifiedDivergedSectors = notificationKey;

        ws.syncHashCheckFailed(sectors);
    }

    return { ...result, sectors };
}

/**
 * The failure message of the most recent sync attempt, or null when the last attempt
 * succeeded (or none ran yet). The sync result itself only reaches whoever *triggered*
 * the sync — often fire-and-forget (setup, the sync timer) — so the setup wizard's
 * progress screen polls this through `GET /api/sync/stats` to detect that the initial
 * sync has failed instead of spinning forever (#10548).
 */
function getLastSyncError() {
    return lastSyncError;
}

async function login() {
    if (!(await setupService.hasSyncServerSchemaAndSeed())) {
        await setupService.sendSeedToSyncServer();
    }

    return await doLogin();
}

async function doLogin(): Promise<SyncContext> {
    const timestamp = dateUtils.utcNowDateTime();

    const documentSecret = optionService.getOption("documentSecret");
    const hash = getCrypto().hmac(documentSecret, timestamp);

    const syncContext: SyncContext = { cookieJar: {} };
    // The pull cursor lets a sync server see that its data directory was rolled back.
    const resp = await syncRequest<SyncResponse>(syncContext, "POST", "/api/login/sync", {
        timestamp,
        syncVersion: appInfo.syncVersion,
        hash,
        pullCursor: getLastSyncedPull()
    });

    if (!resp) {
        throw new Error("Got no response.");
    }

    if (resp.instanceId === getInstanceId()) {
        throw new Error(
            `Sync server has instance ID '${resp.instanceId}' which is also local. This usually happens when the sync client is (mis)configured to sync with itself (URL points back to client) instead of the correct sync server.`
        );
    }

    syncContext.instanceId = resp.instanceId;
    syncContext.blobUploads = resp.blobUploads === true;
    syncContext.serverMaxEntityChangeId = resp.maxEntityChangeId;

    const lastSyncedPull = getLastSyncedPull();

    // this is important in a scenario where we set up the sync by manually copying the document
    // lastSyncedPull then could be pretty off for the newly cloned client
    if (lastSyncedPull > resp.maxEntityChangeId) {
        getLog().info(`Lowering last synced pull from ${lastSyncedPull} to ${resp.maxEntityChangeId}`);

        setLastSyncedPull(resp.maxEntityChangeId);
    }

    return syncContext;
}

async function pullChanges(syncContext: SyncContext) {
    try {
        await pullChangeBatches(syncContext);
    } finally {
        // A failed pull must not hand its total to the next one, whose progress would start from it.
        totalPullCount = null;
    }
}

async function pullChangeBatches(syncContext: SyncContext) {
    const log = getLog();
    const maxBlobContentSize = getMaxBlobContentSize();
    let pulledCount = 0;

    // Each response is applied in its own transaction once the request for the next one is sent, so
    // the server prepares and sends it while this side runs the synchronous SQL. The request can't
    // go out any earlier: its cursor comes from the response before it.
    let nextChunk: Promise<ChangesResponse> | null = null;

    while (true) {
        const fetchStart = Date.now();
        const resp = await (nextChunk ?? fetchChangesChunk(syncContext, getLastSyncedPull(), maxBlobContentSize));
        nextChunk = null;

        outstandingPullCount = resp.outstandingPullCount;

        // A list that drops a hold is taken before the rows of its answer, which can come later.
        if (resp.reminderHolds && syncContext.instanceId) {
            reminderHooks.takeHeldList(syncContext.instanceId, resp.reminderHolds);
        }

        // The server can skip past changes owned by this instance and return none, so the cursor
        // is persisted even for an empty response, and the skipped range isn't requested again.
        const cursor = resp.lastEntityChangeId;
        const changeCount = resp.entityChanges.length;

        const hasPendingChanges = changeCount > 0 || outstandingPullCount > 0;
        if (hasPendingChanges && optionService.getOptionOrNull("syncIncomplete") !== "true") {
            optionService.setOption("syncIncomplete", "true");

            getLog().info("Marking sync as incomplete — consistency checks will be deferred until sync converges.");
        }

        if (totalPullCount === null) {
            // Keep the denominator as the *grand* total so the setup progress bar doesn't reset
            // to 0% after a restart mid initial-sync. Already-pulled changes persist in the local
            // entity_changes table, so adding them to the remaining count reconstructs the
            // original total — a resumed sync would otherwise only see the leftover work and
            // rescale from zero.
            //
            // This only matters while the initial sync is in progress; the DB isn't marked
            // initialized until the first sync converges (syncFinished). On an established
            // database this COUNT would otherwise scan the full entity_changes table on every
            // routine sync and inflate the total with every change ever pulled, so skip it there
            // and count only this session's work.
            const alreadyPulled = sqlInit.isDbInitialized()
                ? 0
                : getSql().getValue<number>("SELECT COUNT(1) FROM entity_changes WHERE isSynced = 1");
            totalPullCount = alreadyPulled + changeCount + outstandingPullCount;
        }

        if (changeCount === 0 && getLastSyncedPull() === cursor) {
            break;
        }

        if (changeCount > 0) {
            const ahead = await sendAhead((onSent) =>
                fetchChangesChunk(syncContext, cursor, maxBlobContentSize, onSent));
            nextChunk = ahead.response;
        }

        // The delivery record of the channels takes the changes before they are applied.
        const applyStart = Date.now();
        const nowMs = Date.now();

        await getNotificationForwarder().takeSyncBatch(resp.entityChanges, nowMs,
            () => getSql().transactional(() => {
                if (syncContext.instanceId) {
                    syncUpdateService.applyPullBatch(
                        resp.entityChanges, syncContext.instanceId, nowMs);
                }

                if (getLastSyncedPull() !== cursor) {
                    setLastSyncedPull(cursor);
                }
            }));

        if (changeCount === 0) {
            break;
        }

        /* v8 ignore next -- the first response of a pull sets totalPullCount to at least its own length */
        if (totalPullCount) {
            ws.syncPullInProgress({
                pulled: Math.max(0, totalPullCount - outstandingPullCount),
                total: totalPullCount
            });
        }

        pulledCount += changeCount;
        log.info(`Sync: pulled ${changeCount} changes in ${applyStart - fetchStart}ms and applied them in ${Date.now() - applyStart}ms, ${outstandingPullCount} outstanding pulls`);
    }

    if (pulledCount > 0) {
        log.info("Finished pull");
    }
}

/** When the sync server last answered 404 for a deferred blob, by `blobId`. */
const unavailableBlobs = new Map<string, number>();
let deferredBlobDownloadRunning = false;
/** The deferred blobs being downloaded, by `blobId`, whether by the background pass or by {@link downloadBlobNow}. */
const blobDownloads = new Map<string, Promise<number | null>>();
/** The session of the last converged sync, which {@link downloadBlobNow} reuses. */
let blobSyncContext: SyncContext | null = null;

/**
 * Starts downloading the content of the stubbed blob `blobId` from the sync server, ahead of the
 * background pass, and also on a device with a blob size limit, whose stubs no pass fills. Every
 * client hears the outcome as a `blob-download` message. Starts nothing for a blob that has its
 * content already (`downloaded`), or when sync is not set up (`unavailable`).
 */
function downloadBlobNow(blobId: string): "downloading" | "downloaded" | "unavailable" {
    if (!isBlobStub(blobId)) {
        return "downloaded";
    }
    if (!syncOptions.isSyncSetup()) {
        return "unavailable";
    }

    void (async () => {
        let outcome: "unavailable" | "failed" | null = null;
        try {
            if (await downloadBlobInSession(blobId) === null) {
                outcome = "unavailable";
            }
        } catch (e: unknown) {
            getLog().info(`Could not download blob ${blobId}: ${String(e)}`);
            outcome = "failed";
        }
        if (outcome) {
            ws.sendMessageToAllClients({ type: "blob-download", blobId, outcome });
        }
    })();
    return "downloading";
}

/** Test-only: forgets the session that {@link downloadBlobNow} reuses, as in a process that has not synced yet. */
export function resetBlobSyncSessionForTests() {
    blobSyncContext = null;
}

/** Downloads a stub with the session of the last sync, or a new one when there is none or it expired. */
async function downloadBlobInSession(blobId: string) {
    if (!blobSyncContext) {
        blobSyncContext = await doLogin();
    }
    try {
        return await downloadDeferredBlob(blobSyncContext, blobId);
    } catch (e: unknown) {
        if (!(e instanceof Error && e.name === "RequestStatusError" && (e as RequestStatusError).status === 401)) {
            throw e;
        }
        blobSyncContext = await doLogin();
        return await downloadDeferredBlob(blobSyncContext, blobId);
    }
}

/**
 * Downloads the content of the stub `blobId` and writes it, or waits for the download of it already
 * in flight. Resolves to the number of bytes written, `0` when the blob was no longer a stub, or
 * `null` when the sync server has no content for it. Every client hears of the content as a
 * `blob-download` message, so a note showing the stub's placeholder can show the content instead.
 */
function downloadDeferredBlob(syncContext: SyncContext, blobId: string) {
    const inFlight = blobDownloads.get(blobId);
    if (inFlight) {
        return inFlight;
    }

    const download = (async () => {
        if (!isBlobStub(blobId)) {
            return 0;
        }

        const content = await downloadBlob(syncContext, blobId);
        if (!content) {
            unavailableBlobs.set(blobId, Date.now());
            return null;
        }

        unavailableBlobs.delete(blobId);
        await whenDatabaseFree(() => getSql().execute("UPDATE blobs SET content = ? WHERE blobId = ? AND LENGTH(content) = 0", [ content, blobId ]));
        ws.sendMessageToAllClients({ type: "blob-download", blobId, outcome: "downloaded" });
        return content.byteLength;
    })().finally(() => blobDownloads.delete(blobId));

    blobDownloads.set(blobId, download);
    return download;
}

/** Whether `blobId` is a stub, a blob whose content a pull left out. */
function isBlobStub(blobId: string) {
    return blobId !== EMPTY_BLOB_ID
        && getSql().getValue<number>("SELECT COUNT(*) FROM blobs WHERE blobId = ? AND LENGTH(content) = 0", [ blobId ]) > 0;
}

/**
 * Downloads the content of the blobs that pulls stubbed because of `deferBlobsOver`, from
 * `GET /api/sync/blobs/:blobId` as raw bytes, {@link DEFERRED_BLOB_CONCURRENCY} at a time.
 *
 * The stubs themselves are the work list (empty content under a `blobId` that is not
 * `EMPTY_BLOB_ID`), so an interrupted download resumes after a restart. A blob is never changed
 * under the same `blobId`, so the content is written without an entity change, and only into a row
 * that is still a stub. A device with a blob size limit never asks for deferral, and its stubs
 * stay stubs.
 *
 * The smallest blobs go first, so most of the content arrives early. A blob whose download fails or
 * stalls is skipped and stays a stub for the next pass, and one the server does not have is asked for
 * again after {@link DEFERRED_BLOB_RETRY_DELAY}; any other error means the sync server is out of
 * reach, and ends the pass, as do {@link DEFERRED_BLOB_MAX_CONSECUTIVE_FAILURES} failures in a row.
 */
async function downloadDeferredBlobs(syncContext: SyncContext) {
    if (deferredBlobDownloadRunning || getMaxBlobContentSize() > 0) {
        return;
    }
    deferredBlobDownloadRunning = true;

    const log = getLog();
    const startTime = Date.now();
    let downloadedCount = 0;
    let downloadedBytes = 0;

    try {
        const stubIds = getSql()
            .getColumn<string>("SELECT blobId FROM blobs WHERE LENGTH(content) = 0 AND blobId != ?", [ EMPTY_BLOB_ID ])
            .filter((blobId) => Date.now() - (unavailableBlobs.get(blobId) ?? 0) > DEFERRED_BLOB_RETRY_DELAY);

        if (stubIds.length === 0) {
            return;
        }

        log.info(`Downloading ${stubIds.length} deferred blob(s).`);

        const blobIds = await orderBySize(syncContext, stubIds);
        let nextIndex = 0;
        let connectionError: unknown = null;
        const failures: string[] = [];
        let failuresInARow = 0;

        // Each worker takes the next blob once its previous one is written. After a connection
        // error, or too many failures in a row, none takes another, and the ones in flight finish.
        const worker = async () => {
            while (connectionError === null && failuresInARow < DEFERRED_BLOB_MAX_CONSECUTIVE_FAILURES && nextIndex < blobIds.length) {
                const blobId = blobIds[nextIndex++];
                try {
                    const bytes = await downloadDeferredBlob(syncContext, blobId);
                    if (bytes === null) {
                        continue;
                    }

                    failuresInARow = 0;
                    if (bytes > 0) {
                        downloadedCount++;
                        downloadedBytes += bytes;
                    }
                } catch (e: unknown) {
                    if (isFailureOfThisBlob(e)) {
                        failures.push(`${blobId} (${e.message})`);
                        failuresInARow++;
                    } else {
                        connectionError ??= e;
                    }
                }
            }
        };
        await Promise.all(Array.from({ length: Math.min(DEFERRED_BLOB_CONCURRENCY, blobIds.length) }, worker));

        if (failures.length > 0) {
            log.info(`Could not download ${failures.length} deferred blob(s), they follow after the next sync: ${failures.slice(0, 5).join(", ")}${failures.length > 5 ? ", …" : ""}`);
        }
        if (failuresInARow >= DEFERRED_BLOB_MAX_CONSECUTIVE_FAILURES) {
            log.info(`Stopped downloading deferred blobs after ${failuresInARow} failures in a row, the rest follow after the next sync.`);
        }
        if (connectionError !== null) {
            const message = connectionError instanceof Error ? connectionError.message : String(connectionError);
            log.info(`Stopped downloading deferred blobs, the rest follow after the next sync: ${message}`);
        }
    } finally {
        deferredBlobDownloadRunning = false;

        if (downloadedCount > 0) {
            log.info(`Downloaded ${downloadedCount} deferred blob(s) (~${Math.round(downloadedBytes / 1_048_576)} MB) in ${Date.now() - startTime}ms.`);
        }
    }
}

/**
 * Downloads the deferred blobs that the first page load reads: the manifests and fonts of the icon
 * packs, and the `#appCss` notes. The setup page reloads as soon as the database is initialized,
 * and the page does not read them again when their content arrives later.
 *
 * Runs before becca is loaded, so it finds the notes with SQL. A blob that cannot be downloaded
 * stays a stub for {@link downloadDeferredBlobs}, and does not fail the sync.
 */
async function downloadStartupBlobs(syncContext: SyncContext) {
    if (getMaxBlobContentSize() > 0) {
        return;
    }

    const blobIds = getSql().getColumn<string>(/*sql*/`
        WITH startupNotes AS (
            SELECT notes.noteId, notes.blobId, attributes.name
            FROM notes
            JOIN attributes ON attributes.noteId = notes.noteId
            WHERE notes.isDeleted = 0 AND attributes.isDeleted = 0
                AND attributes.type = 'label' AND attributes.name IN ('iconPack', 'appCss')
        )
        SELECT blobId FROM blobs
        WHERE LENGTH(content) = 0 AND blobId != ? AND blobId IN (
            SELECT blobId FROM startupNotes
            UNION
            SELECT attachments.blobId
            FROM attachments
            JOIN startupNotes ON startupNotes.noteId = attachments.ownerId
            WHERE startupNotes.name = 'iconPack' AND attachments.isDeleted = 0
                AND attachments.role = 'file' AND attachments.mime LIKE 'font/%'
        )`, [ EMPTY_BLOB_ID ]);

    let nextIndex = 0;
    const worker = async () => {
        while (nextIndex < blobIds.length) {
            const blobId = blobIds[nextIndex++];
            try {
                await downloadDeferredBlob(syncContext, blobId);
            } catch (e: unknown) {
                getLog().info(`Could not download blob ${blobId} before the first page load: ${String(e)}`);
            }
        }
    };
    await Promise.all(Array.from({ length: Math.min(DEFERRED_BLOB_CONCURRENCY, blobIds.length) }, worker));
}

/**
 * Sorts `blobIds` by the sizes `POST /api/sync/blob-sizes` reports, smallest first, blobs of unknown
 * size last. Without an answer, the order stays as it is.
 */
async function orderBySize(syncContext: SyncContext, blobIds: string[]) {
    try {
        const sizes = await syncRequest<Record<string, number>>(syncContext, "POST", "/api/sync/blob-sizes", { blobIds }) ?? {};
        const sizeOf = (blobId: string) => sizes[blobId] ?? Number.MAX_SAFE_INTEGER;
        return [ ...blobIds ].sort((a, b) => sizeOf(a) - sizeOf(b));
    } catch (e: unknown) {
        getLog().info(`Downloading deferred blobs in stored order, their sizes are not available: ${e instanceof Error ? e.message : String(e)}`);
        return blobIds;
    }
}

/**
 * The stored content of a blob from `GET /api/sync/blobs/:blobId`, or `null` when the server has none.
 * The sync timeout limits how long the response may stop arriving rather than how long it may take,
 * so a large blob on a slow but working link can finish.
 */
function downloadBlob(syncContext: SyncContext, blobId: string) {
    return request.exec<Uint8Array | null>({
        method: "GET",
        url: `${syncOptions.getSyncServerHost()}/api/sync/blobs/${encodeURIComponent(blobId)}`,
        cookieJar: syncContext.cookieJar,
        timeout: 0,
        idleTimeout: syncOptions.getSyncTimeout(),
        proxy: proxyToggle ? syncOptions.getSyncProxy() : null,
        responseType: "bytes"
    });
}

/**
 * Whether a download failed because of that blob alone: the server answered with an error, or the
 * response stopped arriving. Anything else, such as a refused or reset connection, reaches every
 * blob alike. Checked by name, so an error class loaded twice still counts.
 */
function isFailureOfThisBlob(e: unknown): e is Error {
    return e instanceof Error && (e.name === "RequestStatusError" || e.name === "RequestStallError");
}

async function fetchChangesChunk(syncContext: SyncContext, cursor: number, maxBlobContentSize: number, onSent?: () => void): Promise<ChangesResponse> {
    const logMarkerId = randomString(10); // to easily pair sync events between client and server logs
    const holdsVersion = syncContext.instanceId
        ? reminderHooks.getHeldListVersion(syncContext.instanceId)
        : null;
    const changesUri = `/api/sync/changed?instanceId=${getInstanceId()}&lastEntityChangeId=${cursor}&logMarkerId=${logMarkerId}`
        + (maxBlobContentSize ? `&maxBlobContentSize=${maxBlobContentSize}` : `&deferBlobsOver=${DEFERRED_BLOB_THRESHOLD}`)
        + "&contentAsText=1"
        + (holdsVersion ? `&reminderHoldsVersion=${encodeURIComponent(holdsVersion)}` : "");

    const resp = await syncRequest<ChangesResponse>(syncContext, "GET", changesUri, undefined, onSent);
    if (!resp) {
        throw new Error("Request failed.");
    }

    return resp;
}

async function pushChanges(syncContext: SyncContext) {
    let lastSyncedPush: number | null | undefined = getLastSyncedPush();

    while (true) {
        const entityChanges = getSql().getRows<EntityChange>("SELECT * FROM entity_changes WHERE isSynced = 1 AND id > ? ORDER BY id LIMIT 1000", [lastSyncedPush]);

        if (entityChanges.length === 0) {
            break;
        }

        const stubIds = getSyncStubIds(entityChanges);
        const filteredEntityChanges = entityChanges.filter((entityChange) => {
            // A sync stub's empty content would replace the copy the sync server holds in full.
            if (entityChange.instanceId === syncContext.instanceId || (entityChange.entityName === "blobs" && stubIds.has(entityChange.entityId))) {
                // this may set lastSyncedPush beyond what's actually sent (because of size limit)
                // so this is applied to the database only if there's no actual update
                lastSyncedPush = entityChange.id;

                return false;
            }
            return true;

        });

        if (filteredEntityChanges.length === 0 && lastSyncedPush) {
            // there still might be more sync changes (because of batch limit), just all the current batch
            // has been filtered out
            setLastSyncedPush(lastSyncedPush);

            continue;
        }

        // A device with a blob size limit is the mobile app, whose request bridge carries no bytes.
        const uploadBlobsOver = syncContext.blobUploads && getMaxBlobContentSize() === 0 ? DEFERRED_BLOB_THRESHOLD : undefined;
        const entityChangesRecords = getEntityChangeRecords(filteredEntityChanges, undefined, undefined, false, uploadBlobsOver);
        const startDate = new Date();

        await uploadBlobContents(syncContext, entityChangesRecords);

        const logMarkerId = randomString(10); // to easily pair sync events between client and server logs

        // Written before the push, whose holds stay on the sync server if this process ends now.
        addPusher(getInstanceId());
        await syncRequest(syncContext, "PUT", `/api/sync/update?logMarkerId=${logMarkerId}`, {
            entities: entityChangesRecords,
            instanceId: getInstanceId()
        });

        ws.syncPushInProgress();

        getLog().info(`Sync ${logMarkerId}: Pushing ${entityChangesRecords.length} sync changes in ${Date.now() - startDate.getTime()}ms`);

        lastSyncedPush = entityChangesRecords[entityChangesRecords.length - 1].entityChange.id;

        /* v8 ignore next -- the pushed records are rows of entity_changes, which always carry an id */
        if (lastSyncedPush) {
            setLastSyncedPush(lastSyncedPush);
        }
    }
}

/**
 * Sends the content of each blob in `records` that `getEntityChangeRecords()` left out for upload to
 * `PUT /api/sync/blobs/:blobId`, as raw bytes in pages of {@link PAGE_SIZE}, as a reverse proxy
 * can limit the size of a request, and sets each record's `uploadId` to its upload. The sync server
 * holds the content until the push that names the upload arrives.
 */
async function uploadBlobContents(syncContext: SyncContext, records: EntityChangeRecord[]) {
    for (const record of records) {
        const { entityChange } = record;
        if (record.contentEncoding !== "uploaded") {
            continue;
        }

        const content = getSql().getValue<string | Uint8Array>("SELECT content FROM blobs WHERE blobId = ?", [ entityChange.entityId ]);
        const bytes = typeof content === "string" ? binary_utils.encodeUtf8(content) : content;
        const pageCount = Math.max(1, Math.ceil(bytes.byteLength / PAGE_SIZE));
        const requestId = randomString(10);
        record.uploadId = requestId;
        const timeout = syncOptions.getSyncTimeout();

        for (let pageIndex = 0; pageIndex < pageCount; pageIndex++) {
            await timeLimit(request.exec({
                method: "PUT",
                url: `${syncOptions.getSyncServerHost()}/api/sync/blobs/${encodeURIComponent(entityChange.entityId)}`,
                cookieJar: syncContext.cookieJar,
                timeout,
                paging: { pageIndex, pageCount, requestId },
                body: bytes.subarray(pageIndex * PAGE_SIZE, (pageIndex + 1) * PAGE_SIZE),
                proxy: proxyToggle ? syncOptions.getSyncProxy() : null
            }), timeout);
        }
    }
}

async function syncFinished(syncContext: SyncContext) {
    await syncRequest(syncContext, "POST", "/api/sync/finished");
}

/**
 * Tells the sync server, after the content check of a converged run, that the pushes of this
 * device are complete up to `lastSyncedPush`, which releases the notes that it held for them. The
 * server knows a push by the instance ID of its process, so an earlier start is named too.
 */
async function sendCompletion(syncContext: SyncContext) {
    const pushers = readPushers();
    const lastSyncedPush = getLastSyncedPush();
    try {
        for (const instanceId of new Set([ ...pushers, getInstanceId() ])) {
            await syncRequest(syncContext, "POST", "/api/sync/converged",
                { instanceId, lastSyncedPush });
        }
        if (pushers.length > 0) {
            clearPushers();
        }
    } catch (e) {
        // An older sync server has no such route, and its holds end with their hour.
        getLog().info(`Sync: the sync server did not take the completion of this run: ${e}`);
    }
}

/** The blobs among `entityChanges` that are sync stubs: empty content under a `blobId` that is not `EMPTY_BLOB_ID`. */
function getSyncStubIds(entityChanges: EntityChange[]) {
    const blobIds = entityChanges.filter((ec) => ec.entityName === "blobs" && !ec.isErased).map((ec) => ec.entityId);
    if (blobIds.length === 0) {
        return new Set<string>();
    }

    return new Set(getSql().getColumn<string>(
        "SELECT blobId FROM blobs WHERE LENGTH(content) = 0 AND blobId != ? AND blobId IN (SELECT value FROM json_each(?))",
        [ EMPTY_BLOB_ID, JSON.stringify(blobIds) ]));
}

/**
 * Compares the local content hashes against the sync server's and re-queues the sectors that
 * differ, so the next round of the sync loop exchanges them again.
 *
 * `state.attempts` counts, across the rounds of one sync run, how often each sector has been found
 * diverged; a sector that used up {@link MAX_SECTOR_RESYNC_ATTEMPTS} is not re-queued again and is
 * returned in `unresolvable` instead (exactly once — its counter keeps rising while other sectors
 * are still being repaired). So is a sector whose divergence is a sync loop, on its first attempt.
 * `continueSync` reports whether another round can achieve anything.
 */
async function checkContentHash(syncContext: SyncContext, state: ContentCheckState): Promise<{ continueSync: boolean; unresolvable: UnresolvableCheck[] }> {
    // Looked up before the request too, as the sync server hashes its whole database to answer it.
    if (hasOutstandingPushes()) {
        return { continueSync: true, unresolvable: [] };
    }

    const { response: pendingResp } = await sendAhead((onSent) =>
        syncRequest<CheckResponse>(syncContext, "GET", "/api/sync/check", undefined, onSent));
    // The local hashes are computed while the sync server computes its own, and
    // `checkContentHashes()` finds them cached.
    contentHashService.getEntityHashes();

    const resp = await pendingResp;
    if (!resp) {
        throw new Error("Got no response.");
    }

    const lastSyncedPullId = getLastSyncedPull();
    const log = getLog();

    if (lastSyncedPullId < resp.maxEntityChangeId) {
        log.info(`There are some outstanding pulls (${lastSyncedPullId} vs. ${resp.maxEntityChangeId}), skipping content check.`);

        return { continueSync: true, unresolvable: [] };
    }

    if (hasOutstandingPushes()) {
        return { continueSync: true, unresolvable: [] };
    }

    const retryable: FailedCheck[] = [];
    const unresolvable: UnresolvableCheck[] = [];
    const failedChecks = contentHashService.checkContentHashes(resp.entityHashes);
    const localHashes = contentHashService.getEntityHashes();

    recordRepairs(state, failedChecks);

    lastVerifiedState = failedChecks.length === 0 ? getSyncState(syncContext.instanceId, resp.maxEntityChangeId) : null;

    for (const failedCheck of failedChecks) {
        const key = getSectorKey(failedCheck);
        const divergence = getDivergenceKey(failedCheck, localHashes, resp.entityHashes);
        const isSyncLoop = (divergenceRepairs.get(divergence) ?? 0) >= MAX_SECTOR_REPAIRS;
        const nextAttempt = (state.attempts.get(key) ?? 0) + 1;
        const attempts = isSyncLoop ? Math.max(nextAttempt, MAX_SECTOR_RESYNC_ATTEMPTS) : nextAttempt;

        state.attempts.set(key, attempts);

        if (attempts < MAX_SECTOR_RESYNC_ATTEMPTS) {
            retryable.push(failedCheck);
            state.pendingRepairs.set(key, divergence);
        } else if (attempts === MAX_SECTOR_RESYNC_ATTEMPTS) {
            log.error(`Content hash check for ${failedCheck.entityName} sector ${failedCheck.sector} `
                + (isSyncLoop ? `fails again after ${MAX_SECTOR_REPAIRS} repairs` : `still fails after ${attempts} attempts`)
                + ", giving up on re-syncing it.");

            unresolvable.push({ ...failedCheck, isSyncLoop });
        }
    }

    if (retryable.length > 0) {
        // before re-queuing sectors, make sure the entity changes are correct
        consistency_checks.runEntityChangesChecks();

        await syncRequest(syncContext, "POST", `/api/sync/check-entity-changes`);
    }

    for (const { entityName, sector } of retryable) {
        entityChangesService.addEntityChangesForSector(entityName, sector);

        await syncRequest(syncContext, "POST", `/api/sync/queue-sector/${entityName}/${sector}`);
    }

    // Sectors that are out of attempts are reported, not retried, so they must not keep the loop
    // running — only sectors that were actually re-queued can be fixed by another round.
    return { continueSync: retryable.length > 0, unresolvable };
}

/** Counts the repair of each re-queued sector that is no longer among `failedChecks`. */
function recordRepairs({ pendingRepairs }: ContentCheckState, failedChecks: FailedCheck[]) {
    const failedKeys = new Set(failedChecks.map(getSectorKey));
    for (const [ key, divergence ] of pendingRepairs) {
        if (!failedKeys.has(key)) {
            divergenceRepairs.set(divergence, (divergenceRepairs.get(divergence) ?? 0) + 1);
            pendingRepairs.delete(key);
        }
    }
}

function getSectorKey({ entityName, sector }: FailedCheck) {
    return `${entityName}:${sector}`;
}

/** Identifies a divergence by the sector and the hashes of both sides, which any change of its content alters. */
function getDivergenceKey({ entityName, sector }: FailedCheck, localHashes: CheckResponse["entityHashes"], remoteHashes: CheckResponse["entityHashes"]) {
    return JSON.stringify([ entityName, sector, localHashes[entityName]?.[sector], remoteHashes[entityName]?.[sector] ]);
}

/** Whether changes came since the last push of this round, for which the content check waits. */
function hasOutstandingPushes() {
    const isOutstanding = !!getSql().getValue(/*sql*/`
        SELECT EXISTS(SELECT 1 FROM entity_changes WHERE isSynced = 1 AND id > ?)`,
    [ getLastSyncedPush() ]);
    if (isOutstanding) {
        getLog().info("There are outstanding pushes, skipping content check.");
    }
    return isOutstanding;
}

/** Identifies the sync server, how far it has come, and how far this instance has pushed and pulled. */
function getSyncState(serverInstanceId: string | undefined, serverMaxEntityChangeId: number | undefined) {
    return JSON.stringify([ syncOptions.getSyncServerHost(), serverInstanceId, serverMaxEntityChangeId, getLastSyncedPush(), getLastSyncedPull() ]);
}

/** Makes the next sync run its content check. */
export function forgetVerifiedState() {
    lastVerifiedState = null;
}

const PAGE_SIZE = 1000000;

interface SyncContext {
    cookieJar: CookieJar;
}

/**
 * Starts a request through `send` and waits until it is written, or until it settles, so the caller
 * can work while the sync server prepares the answer. On Node, a request is created and written only
 * once the event loop runs again. The response's rejection is handled, so a request that the caller
 * abandons by throwing does not surface as an unhandled rejection.
 */
async function sendAhead<T>(send: (onSent: () => void) => Promise<T>) {
    const sent = deferred<void>();
    const response = send(() => sent.resolve());
    response.catch(() => {});
    await Promise.race([ sent, response.then(() => {}, () => {}) ]);
    return { response };
}

async function syncRequest<T extends {}>(syncContext: SyncContext, method: string, requestPath: string, _body?: {}, onSent?: () => void) {
    const body = serializeSyncRequestBody(_body);

    const timeout = syncOptions.getSyncTimeout();

    let response;

    const requestId = randomString(10);
    const pageCount = Math.max(1, Math.ceil(body.length / PAGE_SIZE));

    for (let pageIndex = 0; pageIndex < pageCount; pageIndex++) {
        const opts: ExecOpts = {
            method,
            url: syncOptions.getSyncServerHost() + requestPath,
            cookieJar: syncContext.cookieJar,
            timeout,
            paging: {
                pageIndex,
                pageCount,
                requestId
            },
            body: body.substr(pageIndex * PAGE_SIZE, Math.min(PAGE_SIZE, body.length - pageIndex * PAGE_SIZE)),
            proxy: proxyToggle ? syncOptions.getSyncProxy() : null,
            onSent: pageIndex === pageCount - 1 ? onSent : undefined
        };

        response = (await timeLimit(request.exec(opts), timeout)) as T;
    }

    return response;
}

/** Strings at least this long are spliced into the JSON output instead of passing through `JSON.stringify`. */
const SPLICED_STRING_MIN_LENGTH = 1024 * 1024;

/** Characters that `JSON.stringify` escapes inside a string; a string without them serializes verbatim. */
const JSON_ESCAPED_CHARACTERS = /["\\\u0000-\u001f\ud800-\udfff]/;

/**
 * Serializes a sync request body to the JSON string that `syncRequest()` splits into pages.
 *
 * Electron 45 aborts the process when a `JSON.stringify` output reaches about 268 million characters,
 * which the base64 content of a ~192 MiB blob exceeds. Long strings that need no escaping are therefore
 * replaced by placeholders before `JSON.stringify` and concatenated into its output afterwards, which
 * produces the same JSON.
 */
export function serializeSyncRequestBody(body?: {}): string {
    if (!body) {
        return "";
    }

    const spliced: string[] = [];
    const placeholderPrefix = `\u0000${randomString(16)}:`;
    const json = JSON.stringify(replaceLongStrings(body, spliced, placeholderPrefix));

    let result = "";
    let cursor = 0;
    for (const [ index, value ] of spliced.entries()) {
        const placeholder = JSON.stringify(`${placeholderPrefix}${index}`);
        const position = json.indexOf(placeholder, cursor);
        result += `${json.slice(cursor, position)}"${value}"`;
        cursor = position + placeholder.length;
    }

    return result + json.slice(cursor);
}

/**
 * Copies the plain objects and arrays of `value`, replacing each long string that `JSON.stringify`
 * would not escape with `placeholderPrefix` and its index in `spliced`.
 */
function replaceLongStrings(value: unknown, spliced: string[], placeholderPrefix: string): unknown {
    if (typeof value === "string") {
        if (value.length < SPLICED_STRING_MIN_LENGTH || JSON_ESCAPED_CHARACTERS.test(value)) {
            return value;
        }
        spliced.push(value);
        return `${placeholderPrefix}${spliced.length - 1}`;
    }

    if (Array.isArray(value)) {
        return value.map((item) => replaceLongStrings(item, spliced, placeholderPrefix));
    }

    if (value !== null && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
        const copy: Record<string, unknown> = {};
        for (const [ key, child ] of Object.entries(value)) {
            copy[key] = replaceLongStrings(child, spliced, placeholderPrefix);
        }
        return copy;
    }

    return value;
}

/** A row read by {@link loadEntityRows}; a blob's content is read later, and `contentBytes` gives its size. */
interface LoadedRow {
    row: EntityRow;
    contentBytes?: number;
}

function getEntityChangeRow(entityChange: EntityChange, rows: Map<string, LoadedRow>): LoadedRow | null {
    const { entityName, entityId } = entityChange;

    if (entityName === "note_reordering") {
        const positions = getSql().getMap<string, unknown>("SELECT branchId, notePosition FROM branches WHERE parentNoteId = ? AND isDeleted = 0", [entityId]);
        return { row: positions as EntityRow };
    }

    if (!entity_constructor.getEntityFromEntityName(entityName).primaryKeyName) {
        throw new Error(`Unknown entity for entity change ${JSON.stringify(entityChange)}`);
    }

    const loaded = rows.get(entityRowKey(entityName, entityId));

    if (!loaded) {
        getLog().error(`Cannot find entity for entity change ${JSON.stringify(entityChange)}`);
        return null;
    }

    return loaded;
}

/**
 * Reads the rows of `entityChanges` with one query per table, keyed by {@link entityRowKey}, leaving
 * out blob content: the caller decides from `contentBytes` which blobs it stubs and where the
 * response ends, and reads only the content it sends. `LENGTH()` gets the size of binary content
 * without loading it. A table without a known primary key is skipped, so that its change throws only
 * once it is reached.
 */
function loadEntityRows(entityChanges: EntityChange[]) {
    const changesByTable = new Map<string, EntityChange[]>();
    for (const entityChange of entityChanges) {
        if (entityChange.isErased || !entity_constructor.isEntityName(entityChange.entityName)) {
            continue;
        }
        let changes = changesByTable.get(entityChange.entityName);
        if (!changes) {
            changes = [];
            changesByTable.set(entityChange.entityName, changes);
        }
        changes.push(entityChange);
    }

    const rows = new Map<string, LoadedRow>();
    for (const [ entityName, changes ] of changesByTable) {
        const primaryKey = entity_constructor.getEntityFromEntityName(entityName).primaryKeyName;
        if (!primaryKey) {
            continue;
        }

        const entityIds = JSON.stringify(changes.map(({ entityId }) => entityId));
        if (entityName !== "blobs") {
            const entityRows = getSql().getRows<Record<string, unknown>>(
                /*sql*/`SELECT * FROM ${entityName} WHERE ${primaryKey} IN (SELECT value FROM json_each(?))`, [ entityIds ]);
            for (const row of entityRows) {
                rows.set(entityRowKey(entityName, String(row[primaryKey])), { row: row as EntityRow });
            }
            continue;
        }

        const columns = getSql().getColumn<string>("SELECT name FROM pragma_table_info('blobs')")
            .map((column) => (column === "content" ? "NULL AS content" : column));
        const blobRows = getSql().getRows<EntityRow & { blobId: string; contentBytes: number | null }>(/*sql*/`
            SELECT ${columns.join(", ")},
                   CASE WHEN typeof(content) = 'blob' THEN LENGTH(content) ELSE LENGTH(CAST(content AS BLOB)) END AS contentBytes
            FROM blobs
            WHERE blobId IN (SELECT value FROM json_each(?))`, [ entityIds ]);
        for (const { contentBytes, ...row } of blobRows) {
            rows.set(entityRowKey(entityName, row.blobId), { row, contentBytes: contentBytes ?? undefined });
        }
    }

    return rows;
}

/**
 * Fills in the content of the given blob records, keyed by `blobId`, with one query: as base64, or,
 * with `contentAsText`, as text when it is valid UTF-8, which leaves it legible to compression.
 */
function readBlobContents(blobRecords: Map<string, { record: EntityChangeRecord; entity: EntityRow }>, contentAsText: boolean) {
    if (blobRecords.size === 0) {
        return;
    }

    const contents = getSql().getMap<string, string | Uint8Array>(
        "SELECT blobId, content FROM blobs WHERE blobId IN (SELECT value FROM json_each(?))", [ JSON.stringify([ ...blobRecords.keys() ]) ]);
    for (const [ blobId, { record, entity } ] of blobRecords) {
        const content = contents[blobId];
        const text = contentAsText
            ? (typeof content === "string" ? content : binary_utils.decodeStrictUtf8(content))
            : null;
        if (text !== null) {
            entity.content = text;
            record.contentEncoding = "utf8";
        } else {
            // A string content is a text note's, sent as its UTF-8 bytes like any other.
            entity.content = binary_utils.encodeBase64(typeof content === "string" ? binary_utils.encodeUtf8(content) : content);
        }
    }
}

function entityRowKey(entityName: string, entityId: string) {
    return `${entityName}/${entityId}`;
}

/**
 * Soft upper bound on the (estimated) size of a single pull response. Larger responses mean fewer
 * HTTP round-trips, which is the dominant cost of an initial sync over a high-latency link; on a 2 GB
 * benchmark, going from 1 MB to 8 MB cut the request count ~3x (1030 -> 333). It stays well under the
 * tens-of-MB responses a single large blob already produces, so it is within what existing reverse
 * proxies tolerate. It is a soft cap: a response is at least one record, and the record that
 * crosses the threshold is still included.
 */
export const MAX_PULL_RESPONSE_BYTES = 8 * 1024 * 1024;

function getEntityChangeRecords(entityChanges: EntityChange[], maxResponseBytes = MAX_PULL_RESPONSE_BYTES, maxBlobContentSize?: number, contentAsText = false, uploadBlobsOver?: number) {
    const rows = loadEntityRows(entityChanges);
    const records: EntityChangeRecord[] = [];
    const blobsToRead = new Map<string, { record: EntityChangeRecord; entity: EntityRow }>();
    let length = 0;

    for (const entityChange of entityChanges) {
        if (entityChange.isErased) {
            records.push({ entityChange });

            continue;
        }

        const loaded = getEntityChangeRow(entityChange, rows);
        if (!loaded) {
            continue;
        }

        const { row: entity, contentBytes } = loaded;
        const record: EntityChangeRecord = { entityChange, entity };
        let recordBytes = estimateEntityChangeRecordSize(record);

        if (contentBytes !== undefined) {
            // A client that opted into a blob size limit (e.g. mobile, to bound peak memory) receives a
            // stub for oversized blobs: the entity_change row — and crucially its hash — is sent
            // unchanged, so the client's content-hash checks still pass, while the entity row carries an
            // empty string (never null, which the consistency checker would "repair" and push back). The
            // client stores an empty-content blob and shows an "open on server" placeholder. Measured on
            // the raw (pre-base64) content, so the threshold matches the user-facing byte size.
            if (maxBlobContentSize && contentBytes > maxBlobContentSize) {
                entity.content = "";
            } else if (uploadBlobsOver !== undefined && contentBytes > uploadBlobsOver) {
                // Pushed as raw bytes ahead of this record, by `uploadBlobContents()`.
                record.contentEncoding = "uploaded";
                recordBytes += contentBytes;
            } else {
                blobsToRead.set(entityChange.entityId, { record, entity });
                recordBytes += Math.ceil(contentBytes / 3) * 4;
            }
        }

        records.push(record);

        length += recordBytes;

        if (length > maxResponseBytes) {
            break;
        }
    }

    readBlobContents(blobsToRead, contentAsText);

    return records;
}

/**
 * Rough serialized byte size of an entity-change record, used only to bound a sync response to
 * ~1 MB. Avoids a full `JSON.stringify(record)` here — the record's (base64-encoded) blob content
 * would otherwise be serialized just to be measured, then serialized again when the response is
 * sent. Blob content dominates the payload; a fixed allowance covers the entityChange plus the
 * record's other (small) entity fields, which is precise enough for a size threshold.
 */
export function estimateEntityChangeRecordSize(record: EntityChangeRecord): number {
    const content = record.entity?.content;
    const contentLength = typeof content === "string" ? content.length : content?.length ?? 0;

    return contentLength + 300;
}

function getLastSyncedPull() {
    return parseInt(optionService.getOption("lastSyncedPull"));
}

/**
 * Per-device limit (in bytes) above which blob content is not pulled from the sync server; the
 * server sends an empty-content stub instead. `0` (or an unset/invalid option) disables the limit,
 * which is the default for every platform except mobile. Read with `getOptionOrNull` so databases
 * created before this option existed do not throw.
 */
function getMaxBlobContentSize(): number {
    const value = parseInt(optionService.getOptionOrNull("syncMaxBlobContentSize") ?? "0");

    return Number.isFinite(value) && value > 0 ? value : 0;
}

function setLastSyncedPull(entityChangeId: number) {
    const lastSyncedPullOption = becca.getOption("lastSyncedPull");

    if (lastSyncedPullOption) {
        // might be null in initial sync when becca is not loaded
        lastSyncedPullOption.value = `${entityChangeId}`;
    }

    // this way we avoid updating entity_changes which otherwise means that we've never pushed all entity_changes
    getSql().execute("UPDATE options SET value = ? WHERE name = ?", [entityChangeId, "lastSyncedPull"]);
}

function getLastSyncedPush() {
    const lastSyncedPush = parseInt(optionService.getOption("lastSyncedPush"));

    ws.setLastSyncedPush(lastSyncedPush);

    return lastSyncedPush;
}

function setLastSyncedPush(entityChangeId: number) {
    ws.setLastSyncedPush(entityChangeId);

    const lastSyncedPushOption = becca.getOption("lastSyncedPush");

    if (lastSyncedPushOption) {
        // might be null in initial sync when becca is not loaded
        lastSyncedPushOption.value = `${entityChangeId}`;
    }

    // this way we avoid updating entity_changes which otherwise means that we've never pushed all entity_changes
    getSql().execute("UPDATE options SET value = ? WHERE name = ?", [entityChangeId, "lastSyncedPush"]);
}

function getMaxEntityChangeId() {
    return getSql().getValue("SELECT COALESCE(MAX(id), 0) FROM entity_changes");
}

function getOutstandingPullCount() {
    return outstandingPullCount;
}

function getTotalPullCount() {
    return totalPullCount;
}

function startSyncTimer() {
    becca_loader.beccaLoaded.then(() => {
        setInterval(cls.wrap(sync), 60000);

        // kickoff initial sync immediately
        setTimeout(cls.wrap(sync), 5000);

        // called just so ws.setLastSyncedPush() is called
        getLastSyncedPush();
    });
}

export default {
    sync,
    login,
    getEntityChangeRecords,
    getOutstandingPullCount,
    getTotalPullCount,
    getLastSyncError,
    getMaxEntityChangeId,
    startSyncTimer,
    downloadBlobNow
};
