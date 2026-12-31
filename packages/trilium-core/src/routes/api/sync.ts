import { type EntityChange, type EntityChangeRecord, SyncTestResponse } from "@triliumnext/commons";
import type { Request, Response } from "../../http_interface";
import { t } from "i18next";

import entity_constructor from "../../becca/entity_constructor.js";
import consistencyChecksService from "../../services/consistency_checks.js";
import contentHashService from "../../services/content_hash.js";
import entityChangesService from "../../services/entity_changes.js";
import { getLog } from "../../services/log.js";
import { getNotificationForwarder } from "../../services/notifications/index.js";
import optionService from "../../services/options.js";
import reminderHooks from "../../services/reminders/hooks.js";
import { getSyncWait } from "../../services/reminders/sync_wait.js";
import { getSql } from "../../services/sql/index.js";
import sqlInit from "../../services/sql_init.js";
import syncService, { estimateEntityChangeRecordSize, MAX_PULL_RESPONSE_BYTES } from "../../services/sync.js";
import syncOptions from "../../services/sync_options.js";
import syncUpdateService from "../../services/sync_update.js";
import * as utils from "../../services/utils/index.js";
import ws from "../../services/ws.js";
import { ValidationError } from "../../errors.js";

async function testSync(): Promise<SyncTestResponse> {
    try {
        if (!syncOptions.isSyncSetup()) {
            return { success: false, message: t("test_sync.not-configured") };
        }

        await syncService.login();

        // login was successful, so we'll kick off sync now
        // this is important in case when sync server has been just initialized
        syncService.sync();

        return { success: true, message: t("test_sync.successful") };
    } catch (e: unknown) {
        const [errMessage] = utils.safeExtractMessageAndStackFromError(e);
        return {
            success: false,
            message: errMessage
        };
    }
}

function getStats() {
    if (!sqlInit.schemaExists()) {
        // fail silently but prevent errors from not existing options table
        return {};
    }

    const initialized = getSql().getValue("SELECT value FROM options WHERE name = 'initialized'") === "true";
    const stats = {
        initialized,
        outstandingPullCount: syncService.getOutstandingPullCount(),
        totalPullCount: syncService.getTotalPullCount(),
        // Lets the setup wizard's progress screen detect a failed initial sync (#10548).
        // Only exposed pre-initialization: this endpoint is unauthenticated, so once the
        // instance is up and running, sync errors must not leak to anonymous visitors.
        ...(initialized ? {} : { lastSyncError: syncService.getLastSyncError() })
    };

    getLog().info(`Returning sync stats: ${JSON.stringify(stats)}`);

    return stats;
}

function checkSync() {
    return {
        entityHashes: contentHashService.getEntityHashes(),
        maxEntityChangeId: getSql().getValue("SELECT COALESCE(MAX(id), 0) FROM entity_changes WHERE isSynced = 1")
    };
}

/**
 * Starts downloading the content of a blob that a pull left out, for a note opened before the
 * background download reached it. While its `status` is `downloading`, the outcome arrives as a
 * `blob-download` message.
 */
function downloadBlobNow(req: Request) {
    return { status: syncService.downloadBlobNow(String(req.params.blobId)) };
}

function syncNow() {
    getLog().info("Received request to trigger sync now.");

    // when explicitly asked for set in progress status immediately for faster user feedback
    ws.syncPullInProgress();

    return syncService.sync();
}

function fillEntityChanges() {
    entityChangesService.fillAllEntityChanges();

    getLog().info("Sync rows have been filled.");
}

function forceFullSync() {
    optionService.setOption("lastSyncedPull", 0);
    optionService.setOption("lastSyncedPush", 0);

    getLog().info("Forcing full sync.");

    // not awaiting for the job to finish (will probably take a long time)
    syncService.sync();
}

function getChanged(req: Request) {
    const startTime = Date.now();

    if (typeof req.query.lastEntityChangeId !== "string") {
        throw new ValidationError("Missing or invalid last entity change ID.");
    }

    let lastEntityChangeId = parseInt(req.query.lastEntityChangeId);
    const requestedEntityChangeId = lastEntityChangeId;
    const clientInstanceId = req.query.instanceId;
    const logMarkerId = typeof req.query.logMarkerId === "string" ? req.query.logMarkerId : "?";

    // Optional per-client limit: blob rows whose content exceeds this many bytes are served with
    // empty content (a stub). Only clients that opt in (currently mobile) send it; the entity_change
    // metadata is unaffected, so content-hash checks still pass. Invalid or non-positive values
    // disable the limit.
    // `deferBlobsOver` asks for the same stub for content the client downloads afterwards through
    // `GET /api/sync/blobs/:blobId`. A blob over either limit is stubbed.
    const stubLimits = [ readPositiveInt(req.query.maxBlobContentSize), readPositiveInt(req.query.deferBlobsOver) ]
        .filter((limit) => limit !== undefined);
    const maxBlobContentSize = stubLimits.length > 0 ? Math.min(...stubLimits) : undefined;
    // A client that asks for `contentAsText` takes blob content that is valid UTF-8 as text.
    const contentAsText = req.query.contentAsText === "1";

    const sql = getSql();
    const entityChangeRecords: EntityChangeRecord[] = [];
    let estimatedResponseBytes = 0;
    // Where the next row fetch starts. Advances over every fetched row, unlike
    // `lastEntityChangeId` (the cursor returned to the client), which only advances over rows the
    // client can safely skip: records included in the response and batches consisting entirely of
    // the client's own changes.
    let fetchCursor = lastEntityChangeId;

    // Accumulate rows across LIMIT-1000 fetches until the response byte estimate crosses the cap
    // (or the table is exhausted). Metadata-only records are ~300 bytes, so a single 1000-row fetch
    // fills only ~4% of the byte budget — without this loop the row limit binds long before the
    // byte cap on metadata-dense ranges, costing many extra round-trips.
    while (estimatedResponseBytes < MAX_PULL_RESPONSE_BYTES) {
        const entityChanges: EntityChange[] = sql.getRows<EntityChange>(
            `
            SELECT *
            FROM entity_changes
            WHERE isSynced = 1
            AND id > ?
            ORDER BY id
            LIMIT 1000`,
            [fetchCursor]
        );

        if (entityChanges.length === 0) {
            break;
        }

        /* v8 ignore next -- rows fetched from entity_changes always carry an id */
        fetchCursor = entityChanges[entityChanges.length - 1].id ?? fetchCursor;

        const foreignEntityChanges = entityChanges.filter((ec) => ec.instanceId !== clientInstanceId);

        if (foreignEntityChanges.length === 0) {
            // the whole batch is the client's own changes — skip the client's cursor past it
            lastEntityChangeId = fetchCursor;
            continue;
        }

        const records = syncService.getEntityChangeRecords(foreignEntityChanges, MAX_PULL_RESPONSE_BYTES - estimatedResponseBytes, maxBlobContentSize, contentAsText);

        for (const record of records) {
            estimatedResponseBytes += estimateEntityChangeRecordSize(record);
        }

        entityChangeRecords.push(...records);

        if (records.length > 0) {
            /* v8 ignore next -- rows fetched from entity_changes always carry an id */
            lastEntityChangeId = records[records.length - 1].entityChange.id ?? lastEntityChangeId;
        }

        if (records.length < foreignEntityChanges.length) {
            // the byte budget was reached mid-batch (or trailing records were skipped) — anything
            // not included must be re-served next request, so stop without advancing further
            break;
        }
    }

    // `outstandingPullCount` is a progress estimate returned on every pull request. Counting with
    // only `isSynced` + `id` is an index-only range scan on IDX_entity_changes_isSynced_id; adding
    // an `instanceId != ?` filter (instanceId is not in the index) forces a table lookup per row,
    // which made this query the single most expensive part of serving a large initial sync.
    //
    // Dropping the instanceId filter can transiently count the client's own pushed changes (which
    // are then skipped when returned), so the estimate may over-count slightly mid-sync but always
    // converges to 0 as `lastEntityChangeId` advances. During an initial sync the client has no rows
    // on the server, so the count is exact.
    const outstandingPullCount = sql.getValue(
        `
            SELECT COUNT(id)
            FROM entity_changes
            WHERE isSynced = 1
            AND id > ?`,
        [lastEntityChangeId]
    );

    if (entityChangeRecords.length > 0) {
        getLog().info(`Sync ${logMarkerId}: returning ${entityChangeRecords.length} entity changes `
            + `after entity change ${requestedEntityChangeId} (~${estimatedResponseBytes} bytes, `
            + `${outstandingPullCount} outstanding) in ${Date.now() - startTime}ms`);
    }

    const holdsVersion = req.query.reminderHoldsVersion;
    const reminderHolds = reminderHooks.getHeldList(
        typeof clientInstanceId === "string" ? clientInstanceId : undefined,
        typeof holdsVersion === "string" ? holdsVersion : undefined);

    return {
        entityChanges: entityChangeRecords,
        lastEntityChangeId,
        outstandingPullCount,
        ...(reminderHolds ? { reminderHolds } : {})
    };
}

function readPositiveInt(value: unknown) {
    const parsed = typeof value === "string" ? parseInt(value) : NaN;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

/**
 * Answers the stored size of each blob in `blobIds`, so a client can download its deferred blobs
 * smallest first. A blob that is missing or holds no content is left out. `LENGTH()` reads a blob's
 * size without loading its content; for text it counts characters, which is close enough to order by.
 */
function getBlobSizes(req: Request) {
    const { blobIds } = req.body ?? {};
    if (!Array.isArray(blobIds) || !blobIds.every((blobId) => typeof blobId === "string")) {
        throw new ValidationError("Expected 'blobIds' to be a list of blob IDs.");
    }

    const sizes: Record<string, number> = {};
    for (let offset = 0; offset < blobIds.length; offset += 500) {
        const batch = blobIds.slice(offset, offset + 500);
        const rows = getSql().getRows<{ blobId: string; size: number }>(
            `SELECT blobId, LENGTH(content) AS size FROM blobs WHERE blobId IN (${batch.map(() => "?").join(",")}) AND LENGTH(content) > 0`,
            batch
        );
        for (const { blobId, size } of rows) {
            sizes[blobId] = size;
        }
    }
    return sizes;
}

/**
 * Serves the stored content of a blob as raw bytes, for blobs a pull deferred. Protected content
 * goes out encrypted, as stored. A blob that is missing or holds no content answers 404: content
 * that is genuinely empty has the fixed `EMPTY_BLOB_ID` and is never requested.
 */
function getBlob(req: Request<{ blobId: string }>, res: Response) {
    const content = getSql().getValue<string | Uint8Array | null>("SELECT content FROM blobs WHERE blobId = ?", [ req.params.blobId ]);

    if (content === undefined || content === null || content.length === 0) {
        res.sendStatus(404);
        return;
    }

    res.set("Content-Type", "application/octet-stream");
    // A blobId is the hash of its content, so it serves as the ETag and Express skips hashing the body.
    // Weak, as the compression middleware sends the same one for every encoding.
    res.set("ETag", `W/"${req.params.blobId}"`);
    if (!isWorthCompressing(req.params.blobId)) {
        // `no-transform` keeps the server's compression middleware off this response.
        res.set("Cache-Control", "no-transform");
    }
    res.send(content);
}

/**
 * Whether HTTP compression is worth its CPU on a blob, judged by the note, attachment or revision
 * that owns it. Encrypted content does not compress, and a blob without an owner is left alone.
 * PNG is the one type excluded, as its own compression leaves brotli almost nothing to save.
 */
function isWorthCompressing(blobId: string) {
    const owner = getSql().getRow<{ mime: string; isProtected: number } | undefined>(`
        SELECT mime, isProtected FROM notes WHERE blobId = ?
        UNION ALL SELECT mime, isProtected FROM attachments WHERE blobId = ?
        UNION ALL SELECT mime, isProtected FROM revisions WHERE blobId = ?
        LIMIT 1`, [ blobId, blobId, blobId ]);

    return !!owner && !owner.isProtected && owner.mime.toLowerCase().split(";")[0].trim() !== "image/png";
}

const partialRequests: Record<
    string,
    {
        lastPageAt: number;
        payload: string;
    }
> = {};

/**
 * Blob content uploaded ahead of the push that names it, by the `requestId` of the upload. Two
 * devices can upload the same blob at once, so the `blobId` alone does not identify an upload.
 */
const uploadedBlobs: Record<
    string,
    { blobId: string; lastPageAt: number; pages: Uint8Array[]; content?: Uint8Array }
> = {};

/**
 * Takes one page of the raw content of a blob that a client pushes next, and holds the content
 * until `update()` gets the push, which marks the record `contentEncoding: "uploaded"`.
 */
function uploadBlob(req: Request<{ blobId: string }>) {
    const pageCount = parseInt(req.get("pageCount") as string);
    const pageIndex = parseInt(req.get("pageIndex") as string);
    const requestId = req.get("requestId");
    const { blobId } = req.params;

    if (!(req.body instanceof Uint8Array) || !requestId || !(pageIndex >= 0 && pageIndex < pageCount)) {
        throw new ValidationError("Expected a page of raw blob content with its paging headers.");
    }

    if (pageIndex === 0) {
        uploadedBlobs[requestId] = { blobId, lastPageAt: Date.now(), pages: [] };
    }

    const upload = uploadedBlobs[requestId];
    if (upload?.blobId !== blobId || upload.pages.length !== pageIndex) {
        throw new ValidationError(`Upload ${requestId} of blob ${blobId} has no page before page ${pageIndex + 1}.`);
    }

    upload.lastPageAt = Date.now();
    upload.pages.push(req.body);

    if (pageIndex === pageCount - 1) {
        const content = new Uint8Array(upload.pages.reduce((length, page) => length + page.byteLength, 0));
        let offset = 0;
        for (const page of upload.pages) {
            content.set(page, offset);
            offset += page.byteLength;
        }
        upload.pages = [];
        upload.content = content;
    }
}

async function update(req: Request) {
    let { body } = req;

    const pageCount = parseInt(req.get("pageCount") as string);
    const pageIndex = parseInt(req.get("pageIndex") as string);

    if (pageCount !== 1) {
        const requestId = req.get("requestId");
        if (!requestId) {
            throw new Error("Missing request ID.");
        }

        if (pageIndex === 0) {
            partialRequests[requestId] = {
                lastPageAt: Date.now(),
                payload: ""
            };
        }

        const partialRequest = partialRequests[requestId];
        if (!partialRequest) {
            throw new Error(`Partial request ${requestId}, page ${pageIndex + 1} of ${pageCount} of pages does not have expected record.`);
        }

        partialRequest.lastPageAt = Date.now();
        partialRequest.payload += req.body;

        getLog().info(`Receiving a partial request ${requestId}, page ${pageIndex + 1} out of ${pageCount} pages.`);

        if (pageIndex !== pageCount - 1) {
            return;
        }
        body = JSON.parse(partialRequest.payload);
        delete partialRequests[requestId];
    }

    const { entities, instanceId } = body as {
        entities: EntityChangeRecord[];
        instanceId: unknown;
    };
    // Without it the changes would be stored under this instance's own ID.
    if (typeof instanceId !== "string" || !instanceId) {
        throw new ValidationError("A push must name the instance ID of its sender.");
    }

    const usedUploadIds: string[] = [];
    for (const record of entities) {
        if (record.contentEncoding !== "uploaded") {
            continue;
        }
        const { entityId } = record.entityChange;
        const { uploadId } = record;
        const upload = uploadId === undefined ? undefined : uploadedBlobs[uploadId];
        if (uploadId === undefined || upload?.blobId !== entityId || !upload.content
            || !record.entity) {
            throw new ValidationError(`The content of blob ${entityId} was not uploaded.`);
        }
        record.entity.content = upload.content;
        delete record.contentEncoding;
        usedUploadIds.push(uploadId);
        delete record.uploadId;
    }

    // The delivery record of the channels takes the batch before it is applied.
    const nowMs = Date.now();
    await getNotificationForwarder().takeSyncBatch(entities, nowMs, () => getSql().transactional(
        () => syncUpdateService.applyPushBatch(entities, instanceId, nowMs)));

    for (const uploadId of usedUploadIds) {
        delete uploadedBlobs[uploadId];
    }
}

/** Drops paged pushes that received no page for 20 minutes, which their client has abandoned. */
export function cleanUpPartialRequests() {
    for (const key in partialRequests) {
        if (Date.now() - partialRequests[key].lastPageAt > 20 * 60 * 1000) {
            getLog().info(`Cleaning up unfinished partial requests for ${key}`);

            delete partialRequests[key];
        }
    }

    for (const uploadId in uploadedBlobs) {
        if (Date.now() - uploadedBlobs[uploadId].lastPageAt > 20 * 60 * 1000) {
            const { blobId } = uploadedBlobs[uploadId];
            getLog().info(`Dropping the uploaded content of blob ${blobId}, which no push named`);

            delete uploadedBlobs[uploadId];
        }
    }
}

/* v8 ignore next -- module-level timer, not invoked in tests */
setInterval(cleanUpPartialRequests, 60 * 1000);

/**
 * Confirms that a device without a sync server no longer syncs, so that the consistency checks fix
 * problems instead of waiting for a sync to finish, and the notes of a stopped pull no longer wait
 * for a run that converges.
 */
function confirmAlone() {
    if (syncOptions.isSyncSetup()) {
        throw new ValidationError("A sync server is set.");
    }

    optionService.setOption("syncIncomplete", "false");
    getSyncWait().releasePulls();
}

function syncFinished() {
    // after the first sync finishes, the application is ready to be used
    // this is meaningless but at the same time harmless (idempotent) for further syncs
    sqlInit.setDbAsInitialized();
}

/**
 * Takes the completion that a client sends after the content check of a converged run: its pushes
 * up to `lastSyncedPush` are complete, so the notes held for them stop waiting (plan 3.8).
 */
function syncConverged(req: Request) {
    const { instanceId, lastSyncedPush } = (req.body ?? {}) as Record<string, unknown>;
    if (typeof instanceId !== "string" || !instanceId
        || !Number.isSafeInteger(lastSyncedPush) || (lastSyncedPush as number) < 0) {
        throw new ValidationError("A completion must name the instance and its push position.");
    }

    getSql().transactional(() => reminderHooks.releasePush(instanceId, lastSyncedPush as number));
}

function queueSector(req: Request<{ entityName: string; sector: string }>) {
    const entityName = utils.sanitizeSqlIdentifier(req.params.entityName);
    const sector = utils.sanitizeSqlIdentifier(req.params.sector);

    // The clients of this instance reload on a change of a kind they do not know.
    if (!entity_constructor.isEntityName(entityName)) {
        getLog().info(`Not queuing sector ${sector} of unknown entity '${entityName}'.`);
        return;
    }

    entityChangesService.addEntityChangesForSector(entityName, sector);
}

function checkEntityChanges() {
    consistencyChecksService.runEntityChangesChecks();
}

export default {
    testSync,
    checkSync,
    syncNow,
    downloadBlobNow,
    fillEntityChanges,
    forceFullSync,
    getChanged,
    getBlob,
    uploadBlob,
    getBlobSizes,
    update,
    getStats,
    confirmAlone,
    syncFinished,
    syncConverged,
    queueSector,
    checkEntityChanges
};
