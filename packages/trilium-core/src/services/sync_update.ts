import type {
    BlobRow,
    EntityChange,
    EntityChangeRecord,
    EntityRow,
    OptionNames,
    OptionRow
} from "@triliumnext/commons";

import blobService from "./blob.js";
import entityChangesService from "./entity_changes.js";
import { forgetErasedNotes } from "./keyring/script_secrets.js";
import { getLog } from "./log.js";
import {
    checkSyncedChange,
    getOwnerNotificationId,
    isNotificationEntityName
} from "./notifications/model.js";
import {
    deleteParts as deleteNotificationParts,
    isErased as isNotificationErased
} from "./notifications/store.js";
import {
    getDefaultOptionSyncedFlag,
    isDeviceOption as isDeviceOptionName
} from "./options_init.js";
import reminderHooks, {
    type StoredAttributeRow,
    type StoredBranchRow,
    type TouchedChange
} from "./reminders/hooks.js";
import { getSql } from "./sql/index.js";
import ws from "./ws.js";
import { default as eventService } from "./events.js";
import entity_constructor from "../becca/entity_constructor.js";
import { decodeBase64, decodeBase64Into, encodeUtf8, encodeUtf8Into } from "./utils/binary.js";
import dateUtils from "./utils/date.js";

interface UpdateContext {
    alreadyErased: number;
    erased: number;
    updated: Record<string, string[]>;
    /** The one reading of the clock that a batch compares and stores dates with. */
    now: string;
}

/** When this instance last applied a batch of sync, pushed to it or pulled by it. */
let lastSyncedBatchTime = 0;
/** The changes that the batch in progress applied (`TouchedChange`), while collected. */
let appliedChanges: TouchedChange[] | null = null;

export function getLastSyncedBatchTime() {
    return lastSyncedBatchTime;
}

/**
 * Applies a batch of sync. `nowMs` is the reading of the clock that the batch compares with, the
 * one that the delivery record of the channels took it by.
 */
function updateEntities(
    entityChanges: EntityChangeRecord[],
    instanceId: string,
    nowMs = Date.now()
) {
    if (entityChanges.length === 0) {
        return;
    }
    lastSyncedBatchTime = Date.now();

    let atLeastOnePullApplied = false;
    const updateContext = {
        updated: {},
        alreadyUpdated: 0,
        erased: 0,
        alreadyErased: 0,
        now: dateUtils.utcDateTimeStr(new Date(nowMs))
    };

    for (const { entityChange, entity, contentEncoding } of entityChanges) {
        const localEC = getSql().getRow<EntityChange | undefined>(/*sql*/`SELECT * FROM entity_changes WHERE entityName = ? AND entityId = ?`, [entityChange.entityName, entityChange.entityId]);

        // A change ID belongs to one change of one entity, so an applied change is on that entity's row.
        if (entityChange.changeId && localEC?.changeId === entityChange.changeId) {
            updateContext.alreadyUpdated++;

            continue;
        }

        if (!atLeastOnePullApplied) {
            // avoid spamming and send only for first
            ws.syncPullInProgress();

            atLeastOnePullApplied = true;
        }

        updateEntity(entityChange, entity, localEC, instanceId, updateContext, contentEncoding);
    }

    const { now: _now, ...counts } = updateContext;
    logUpdateContext(counts);
}

function updateEntity(remoteEC: EntityChange, remoteEntityRow: EntityRow | undefined, localEC: EntityChange | undefined, instanceId: string, updateContext: UpdateContext, contentEncoding?: EntityChangeRecord["contentEncoding"]) {
    if (!remoteEntityRow && remoteEC.entityName === "options") {
        return; // can be undefined for options with isSynced=false
    }

    if (remoteEC.entityName !== "note_reordering" && !entity_constructor.isEntityName(remoteEC.entityName)) {
        getLog().error(`Skipping a synced change of unknown entity '${remoteEC.entityName}'.`);
        return;
    }

    if (remoteEC.entityName === "options" && remoteEntityRow
        && !isOptionRowTaken(remoteEC, remoteEntityRow)) {
        return;
    }

    if (isNotificationEntityName(remoteEC.entityName)) {
        const code = checkSyncedChange(
            remoteEC.entityName, remoteEC.entityId, !!remoteEC.isErased, remoteEntityRow);
        if (code) {
            // The key comes from the peer, so it is escaped and cut.
            getLog().error(`Skipped a synced change of ${remoteEC.entityName} `
                + `${JSON.stringify(remoteEC.entityId.substring(0, 40))}: ${code}.`);
            return;
        }
    }

    const updated = remoteEC.entityName === "note_reordering"
        ? updateNoteReordering(remoteEC, remoteEntityRow, instanceId)
        : updateNormalEntity(remoteEC, remoteEntityRow, localEC, instanceId, updateContext, contentEncoding);

    if (updated) {
        // An erase carries no row, so becca learns of it as a deletion.
        if (remoteEC.isErased || remoteEntityRow?.isDeleted) {
            eventService.emit(eventService.ENTITY_DELETE_SYNCED, {
                entityName: remoteEC.entityName,
                entityId: remoteEC.entityId
            });
        } else {
            eventService.emit(eventService.ENTITY_CHANGE_SYNCED, {
                entityName: remoteEC.entityName,
                entityRow: remoteEntityRow
            });
        }
    }
}

/**
 * Whether a peer's row of an option is one this instance takes. One it keeps on its device is
 * refused: one its code declares so, or, of a name its code does not know, one it holds local-only.
 */
function isOptionRowTaken(remoteEC: EntityChange, remoteEntityRow: EntityRow) {
    const name = remoteEC.entityId;
    if ((remoteEntityRow as OptionRow).name !== name) {
        getLog().error("Refused a synced option whose row names another option than its change.");
        return false;
    }

    const isDeviceOption = isDeviceOptionName(name)
        || (getDefaultOptionSyncedFlag(name as OptionNames) === undefined
            && getSql().getValue<number>(
                "SELECT isSynced FROM options WHERE name = ?", [ name ]
            ) === 0);
    if (isDeviceOption) {
        getLog().info(`Refused a synced row of option ${JSON.stringify(name)}, `
            + "which this instance keeps on its device.");
    }
    return !isDeviceOption;
}

function updateNormalEntity(incomingEC: EntityChange, remoteEntityRow: EntityRow | undefined, localEC: EntityChange | undefined, instanceId: string, updateContext: UpdateContext, contentEncoding?: EntityChangeRecord["contentEncoding"]) {
    // A change dated later than now was written while a clock ran ahead, so its real age is
    // unknown: an incoming one is stored as now, and a local one loses the conflict. Whatever the
    // sender says, what a peer sends is synced: a change it calls local stays on this instance, out
    // of the hash check.
    const { now } = updateContext;
    const remoteEC = {
        ...incomingEC,
        isSynced: true,
        utcDateChanged: clampDate(incomingEC.utcDateChanged, now)
    };

    if (localEC && ERASURE_WINS.has(remoteEC.entityName)) {
        if (localEC.isErased && !remoteEC.isErased) {
            // The sender still has the row, so the erasure is queued again to reach it.
            entityChangesService.putEntityChangeForOtherInstances(localEC);
            return false;
        }
        if (remoteEC.isErased && !localEC.isErased) {
            eraseEntity(remoteEC);
            entityChangesService.putEntityChangeWithInstanceId(remoteEC, instanceId);
            updateContext.erased++;
            return true;
        }
    }
    if (NOTIFICATION_PARTS.has(remoteEC.entityName)
        && isNotificationErased(getOwnerNotificationId(remoteEC.entityId))) {
        // What belongs to an erased notification is not stored.
        return false;
    }

    const localAttribute = remoteEC.entityName === "attributes"
        ? getSql().getRowOrNull<StoredAttributeRow>(
            "SELECT * FROM attributes WHERE attributeId = ?", [ remoteEC.entityId ])
        : null;
    const localBranch = remoteEC.entityName === "branches" && appliedChanges
        ? getSql().getRowOrNull<StoredBranchRow>(
            "SELECT * FROM branches WHERE branchId = ?", [ remoteEC.entityId ])
        : null;
    const merge = localEC && localAttribute && remoteEntityRow && !remoteEC.isErased
        ? mergeServiceLabels(localEC, incomingEC, localAttribute,
            remoteEntityRow as StoredAttributeRow, now)
        : null;
    if (localEC && localAttribute && merge?.winner === "local") {
        keepLocalWinner(localEC, localAttribute, merge.date);
        return false;
    }

    const localECIsOlderOrSameAsRemote = !!localEC
        && (!!merge || isIncomingChangeTaken(localEC, incomingEC, now));

    if (!localEC || localECIsOlderOrSameAsRemote) {
        if (remoteEC.isErased) {
            if (localEC?.isErased) {
                eraseEntity(remoteEC); // make sure it's erased anyway
                updateContext.alreadyErased++;
            } else {
                eraseEntity(remoteEC);
                updateContext.erased++;
            }
            recordSyncedRemoval(localAttribute, null, incomingEC.utcDateChanged);
            noteAppliedChange(remoteEC.entityName, localAttribute, localBranch, null);
        } else {
            if (!remoteEntityRow) {
                throw new Error(`Empty entity row for: ${JSON.stringify(remoteEC)}`);
            }

            const columns = getColumns(remoteEC.entityName);
            const unknownColumns = Object.keys(remoteEntityRow).filter((column) => !columns.has(column));
            if (unknownColumns.length > 0) {
                getLog().error(`Skipping a synced change of ${remoteEC.entityName} '${remoteEC.entityId}' with unknown columns ${JSON.stringify(unknownColumns)}.`);
                return false;
            }

            if (localEC && losesExtractedText(localEC, remoteEC, remoteEntityRow)) {
                if (localEC.hash !== remoteEC.hash) {
                    entityChangesService.putEntityChangeForOtherInstances(localEC);
                }
                return false;
            }

            const isStub = isStubOfLocalBlob(remoteEC, remoteEntityRow);
            if (isStub && localEC?.hash === remoteEC.hash) {
                return false;
            }

            preProcessContent(remoteEC, remoteEntityRow, contentEncoding);

            if (remoteEC.entityName === "options") {
                (remoteEntityRow as { isSynced: number }).isSynced = 1;
            }
            if (merge?.date) {
                (remoteEntityRow as StoredAttributeRow).utcDateModified = merge.date;
            }

            if (isStub) {
                updateBlobExceptContent(remoteEC.entityId, remoteEntityRow);
            } else {
                getSql().replace(remoteEC.entityName, remoteEntityRow);
            }
            noteAppliedChange(remoteEC.entityName, localAttribute, localBranch, remoteEntityRow);

            updateContext.updated[remoteEC.entityName] = updateContext.updated[remoteEC.entityName] || [];
            updateContext.updated[remoteEC.entityName].push(remoteEC.entityId);

            if (remoteEC.entityName === "attributes") {
                recordSyncedRemoval(localAttribute, remoteEntityRow as StoredAttributeRow,
                    incomingEC.utcDateChanged);
            }
        }

        if (merge?.date) {
            // A winner saved again after the loser is a change of this instance, for a push.
            entityChangesService.putEntityChange({
                ...remoteEC, utcDateChanged: merge.date, changeId: null, instanceId: null
            });
        } else {
            entityChangesService.putEntityChangeWithInstanceId(remoteEC, instanceId);
        }

        return true;
    } else if ((localEC.hash !== remoteEC.hash || localEC.isErased !== remoteEC.isErased) && !localECIsOlderOrSameAsRemote) {
        // the change on our side is newer than on the other side, so the other side should update
        entityChangesService.putEntityChangeForOtherInstances(localEC);
        requeueOwnBlobIfRemoteLacksIt(remoteEC, remoteEntityRow);

        return false;
    }

    return false;
}

/** Keeps a change of an attribute or a branch that the batch applied, while they are collected. */
function noteAppliedChange(
    entityName: string,
    localAttribute: StoredAttributeRow | null,
    localBranch: StoredBranchRow | null,
    row: EntityRow | null
) {
    if (!appliedChanges) {
        return;
    }
    if (entityName === "attributes") {
        appliedChanges.push({
            entityName, before: localAttribute, after: row as StoredAttributeRow | null
        });
    } else if (entityName === "branches") {
        appliedChanges.push({
            entityName, before: localBranch, after: row as StoredBranchRow | null
        });
    }
}

/**
 * Whether an incoming change wins over the local one by its date, as `updateNormalEntity()`
 * decides: an incoming date later than `now` counts as `now`, and a local one later than `now`
 * loses.
 */
export function isIncomingChangeTaken(
    localEC: Pick<EntityChange, "utcDateChanged"> | null | undefined,
    incomingEC: Pick<EntityChange, "utcDateChanged">,
    now: string
) {
    if (!localEC) {
        return true;
    }
    const remoteDate = clampDate(incomingEC.utcDateChanged, now);
    const isLocalFromTheFuture = !!localEC.utcDateChanged && localEC.utcDateChanged > now;
    return isLocalFromTheFuture
        || (!!localEC.utcDateChanged && !!remoteDate && localEC.utcDateChanged <= remoteDate);
}

function clampDate(utcDateChanged: string | undefined, now: string) {
    return utcDateChanged && utcDateChanged > now ? now : utcDateChanged;
}

/**
 * Merges two rows of a state label or of an activation record by their values (plan 3.4). The
 * winner keeps its date when that is later than the loser's, as carried by their entity changes.
 * Otherwise it is saved again one millisecond after the loser, or at `now` if that is later, so
 * that an instance which compares dates alone takes it too. `null` leaves the rows to the date
 * rule, as for every deletion.
 */
function mergeServiceLabels(
    localEC: EntityChange,
    incomingEC: EntityChange,
    local: StoredAttributeRow,
    incoming: StoredAttributeRow,
    now: string
): { winner: "local" | "incoming"; date: string | null } | null {
    const winner = !local.isDeleted && !incoming.isDeleted
        ? reminderHooks.mergeServiceLabel(local, incoming)
        : null;
    if (!winner) {
        return null;
    }

    const [ winnerDate, loserDate ] = winner === "local"
        ? [ localEC.utcDateChanged, incomingEC.utcDateChanged ]
        : [ incomingEC.utcDateChanged, localEC.utcDateChanged ];
    if (winnerDate && loserDate && winnerDate > loserDate) {
        return { winner, date: null };
    }
    const afterLoser = loserDate ? addMillisecond(loserDate) : null;
    return { winner, date: afterLoser && afterLoser > now ? afterLoser : now };
}

/** Keeps a local row that won a merge, and queues it again for the other instances. */
function keepLocalWinner(localEC: EntityChange, local: StoredAttributeRow, date: string | null) {
    if (!date) {
        entityChangesService.putEntityChangeForOtherInstances(localEC);
        return;
    }

    getSql().execute("UPDATE attributes SET utcDateModified = ? WHERE attributeId = ?",
        [ date, local.attributeId ]);
    entityChangesService.putEntityChange({
        ...localEC, utcDateChanged: date, changeId: null, instanceId: null
    });
    eventService.emit(eventService.ENTITY_CHANGE_SYNCED, {
        entityName: "attributes",
        entityRow: { ...local, utcDateModified: date } as EntityRow
    });
}

/**
 * Records a removal that a synced change of an attribute makes (plan 3.5). A deletion that finds
 * no local row is compared with the deleted row, which keeps its name and value.
 *
 * @param incoming the synced row, `null` for an erasure.
 * @param removedAt the date of the entity change as carried, which a row carries too.
 */
function recordSyncedRemoval(
    local: StoredAttributeRow | null,
    incoming: StoredAttributeRow | null,
    removedAt: string | undefined
) {
    const isDeletion = !incoming || !!incoming.isDeleted;
    const deleteId = incoming?.isDeleted ? incoming.deleteId ?? null : null;
    const before = local ?? (incoming?.isDeleted ? { ...incoming, isDeleted: 0 } : null);
    if (!before?.noteId) {
        return;
    }
    const noteId = before.noteId;

    reminderHooks.recordRemoval({
        before,
        after: isDeletion ? null : incoming,
        removedAt,
        deleteId,
        isOwnerGoingAway: isDeletion
            ? () => isOwnerGoingAway(noteId, deleteId, !incoming)
            : undefined
    });
}

/**
 * Whether the owner of a deleted or erased row goes away with it, which only the rows can tell
 * here. The deleting instance deletes the last branch of a note before its attributes, under the
 * same `deleteId`.
 */
function isOwnerGoingAway(noteId: string, deleteId: string | null, isErasure: boolean) {
    const sql = getSql();
    const note = sql.getRowOrNull<{ isDeleted: number }>(
        "SELECT isDeleted FROM notes WHERE noteId = ?", [ noteId ]);
    if (isErasure || note?.isDeleted) {
        return !note || !!note.isDeleted;
    }
    return !!deleteId
        && !!sql.getValue(/*sql*/`SELECT 1 FROM branches
            WHERE noteId = ? AND isDeleted = 1 AND deleteId = ?`, [ noteId, deleteId ])
        && !sql.getValue("SELECT 1 FROM branches WHERE noteId = ? AND isDeleted = 0", [ noteId ]);
}

function addMillisecond(utcDate: string) {
    const ms = Date.parse(utcDate.replace(" ", "T"));
    return Number.isNaN(ms) ? null : dateUtils.utcDateTimeStr(new Date(ms + 1));
}

/** Entities whose erasure is final: it wins against every write, whatever the dates. */
const ERASURE_WINS = new Set([ "notifications" ]);
/** Rows that belong to a notification. Their ID starts with the ID of the notification. */
const NOTIFICATION_PARTS = new Set([ "notification_marks", "notification_private_texts" ]);

const columnsByTable = new Map<string, Set<string>>();

/** Columns of an entity table, read from the schema so a synced row is checked against what this instance stores. */
function getColumns(entityName: string): Set<string> {
    let columns = columnsByTable.get(entityName);
    if (!columns) {
        columns = new Set(getSql().getColumn<string>("SELECT name FROM pragma_table_info(?)", [entityName]));
        columnsByTable.set(entityName, columns);
    }
    return columns;
}

/**
 * Whether a synced blob is a sync stub of a blob this instance holds with content. A `blobId` other
 * than `EMPTY_BLOB_ID` never names empty content, so the stub came from a peer that has not
 * downloaded the blob, and must not replace it.
 */
function isStubOfLocalBlob(remoteEC: EntityChange, remoteEntityRow: EntityRow) {
    if (remoteEC.entityName !== "blobs") {
        return false;
    }

    const content: unknown = remoteEntityRow.content;
    const length = typeof content === "string" ? content.length : content instanceof Uint8Array ? content.byteLength : null;
    if (length !== 0 || !blobService.isSyncStub(remoteEC.entityId, length)) {
        return false;
    }

    return (getSql().getValue<number>("SELECT LENGTH(content) FROM blobs WHERE blobId = ?", [ remoteEC.entityId ]) ?? 0) > 0;
}

/** Writes the columns of a sync stub, such as the extracted text, into the blob that this instance holds with content. */
function updateBlobExceptContent(blobId: string, stub: EntityRow) {
    const columns = Object.entries(stub).filter(([ column ]) => column !== "blobId" && column !== "content");
    if (columns.length === 0) {
        return;
    }
    getSql().execute(
        /*sql*/`UPDATE blobs SET ${columns.map(([ column ]) => `${column} = ?`).join(", ")} WHERE blobId = ?`,
        [ ...columns.map(([ , value ]) => value), blobId ]);
}

/**
 * Whether a synced blob would drop the extracted text of the local one without being later. Versions
 * before v0.110.0 store the text without a new date, so a copy with it and one without it can have
 * the same date.
 */
function losesExtractedText(localEC: EntityChange, remoteEC: EntityChange, remoteEntityRow: EntityRow) {
    if (remoteEC.entityName !== "blobs" || localEC.utcDateChanged !== remoteEC.utcDateChanged
        || (remoteEntityRow as Partial<BlobRow>).textRepresentation) {
        return false;
    }

    return !!getSql().getValue<string | null>("SELECT textRepresentation FROM blobs WHERE blobId = ?", [ remoteEC.entityId ]);
}

const BLOB_OWNING_ENTITIES = new Set(["notes", "attachments", "revisions"]);

/**
 * Sends the local blob along with a local row that won a conflict. The remote side can have erased
 * that blob in `deleteBlobIfNotUsed()` when its own row moved to another blob, and the blob's own
 * entity change was pushed long ago, so without this the winning row arrives pointing at nothing.
 * A sync stub is never sent: its empty content would replace the full copy the remote holds.
 */
function requeueOwnBlobIfRemoteLacksIt(remoteEC: EntityChange, remoteEntityRow: EntityRow | undefined) {
    if (!BLOB_OWNING_ENTITIES.has(remoteEC.entityName)) {
        return;
    }

    const primaryKeyName = entity_constructor.getEntityFromEntityName(remoteEC.entityName).primaryKeyName;
    const localBlob = getSql().getRowOrNull<{ blobId: string; contentLength: number }>(
        /*sql*/`SELECT blobs.blobId, LENGTH(blobs.content) AS contentLength
                FROM ${remoteEC.entityName} JOIN blobs USING (blobId)
                WHERE ${remoteEC.entityName}.${primaryKeyName} = ?`,
        [remoteEC.entityId]
    );

    if (localBlob
        && localBlob.blobId !== remoteEntityRow?.blobId
        && !blobService.isSyncStub(localBlob.blobId, localBlob.contentLength)) {
        entityChangesService.putBlobEntityChange(localBlob.blobId);
    }
}

function preProcessContent(remoteEC: EntityChange, remoteEntityRow: EntityRow, contentEncoding?: EntityChangeRecord["contentEncoding"]) {
    if (remoteEC.entityName === "blobs" && remoteEntityRow.content !== null) {
        // we always use a Buffer object which is different from normal saving - there we use a simple string type for
        // "string notes". The problem is that in general, it's not possible to detect whether a blob content
        // is string note or note (syncs can arrive out of order)
        if (typeof remoteEntityRow.content === "string") {
            remoteEntityRow.content = contentEncoding === "utf8"
                ? encodeBlobText(remoteEntityRow.content)
                : decodeBlobContent(remoteEntityRow.content);

            if (remoteEntityRow.content.byteLength === 0) {
                // there seems to be a bug which causes empty buffer to be stored as NULL which is then picked up as inconsistency
                // (possibly not a problem anymore with the newer better-sqlite3)
                remoteEntityRow.content = "";
            }
        }
    }
}

/**
 * Ceiling of the blob decode pool size. Covers the mobile blob cap (20 MB) with headroom;
 * blobs beyond this (only possible on uncapped platforms) fall back to a one-off allocation
 * rather than pinning an oversized pool forever.
 */
const BLOB_DECODE_POOL_MAX_BYTES = 32 * 1024 * 1024;

let blobDecodePool: Uint8Array | null = null;

/**
 * Decodes a pulled blob's base64 content, reusing one grow-only scratch buffer where the
 * platform supports in-place decode (the browser/WASM build).
 *
 * The decoded bytes only need to live until the row is INSERTed a moment later — SQLite copies
 * them synchronously — but a fresh ArrayBuffer per blob proved fatal on mobile: ArrayBuffer
 * backing stores live outside the V8 heap, so during an initial sync V8 saw no heap pressure,
 * ran major GCs too rarely, and ~200 MB of dead decoded blobs routinely sat in the WebView
 * renderer (hard-capped around ~650 MB) until it was OOM-killed. Reusing the pool removes the
 * allocation churn at the source. The returned view is only valid until the next call.
 */
function decodeBlobContent(base64: string): Uint8Array {
    // Upper bound of the decoded size: every 4 base64 chars yield at most 3 bytes.
    const maxBytes = (base64.length * 3) >> 2;

    if (maxBytes > BLOB_DECODE_POOL_MAX_BYTES) {
        return decodeBase64(base64);
    }

    if (!blobDecodePool || blobDecodePool.length < maxBytes) {
        blobDecodePool = new Uint8Array(maxBytes);
    }

    const written = decodeBase64Into(base64, blobDecodePool);
    if (written === null) {
        // No in-place decoder on this platform (native builds) — plain decode. Also keeps
        // better-sqlite3 receiving the Buffer instances it expects.
        blobDecodePool = null;
        return decodeBase64(base64);
    }

    return blobDecodePool.subarray(0, written);
}

/** Encodes a pulled blob's content sent as text back to its UTF-8 bytes, into the pool of {@link decodeBlobContent}. */
function encodeBlobText(text: string): Uint8Array {
    // Upper bound of the encoded size: a UTF-16 code unit yields at most 3 bytes.
    const maxBytes = text.length * 3;

    if (maxBytes > BLOB_DECODE_POOL_MAX_BYTES) {
        return encodeUtf8(text);
    }

    if (!blobDecodePool || blobDecodePool.length < maxBytes) {
        blobDecodePool = new Uint8Array(maxBytes);
    }

    return blobDecodePool.subarray(0, encodeUtf8Into(text, blobDecodePool));
}

function updateNoteReordering(remoteEC: EntityChange, remoteEntityRow: EntityRow | undefined, instanceId: string) {
    if (!remoteEntityRow) {
        throw new Error(`Empty note_reordering body for: ${JSON.stringify(remoteEC)}`);
    }

    for (const key in remoteEntityRow) {
        getSql().execute("UPDATE branches SET notePosition = ? WHERE branchId = ?", [remoteEntityRow[key as keyof EntityRow], key]);
    }

    entityChangesService.putEntityChangeWithInstanceId({ ...remoteEC, isSynced: true }, instanceId);
    appliedChanges?.push({
        entityName: "note_reordering", before: null, after: { parentNoteId: remoteEC.entityId }
    });

    return true;
}


function eraseEntity(entityChange: EntityChange) {
    const { entityName, entityId } = entityChange;

    const entityNames = [
        "notes", "branches", "attributes", "revisions", "attachments", "blobs", "notifications"
    ];

    if (!entityNames.includes(entityName)) {
        getLog().error(`Cannot erase ${entityName} '${entityId}'.`);
        return;
    }

    const primaryKeyName = entity_constructor.getEntityFromEntityName(entityName).primaryKeyName;

    getSql().execute(/*sql*/`DELETE FROM ${entityName} WHERE ${primaryKeyName} = ?`, [entityId]);

    if (entityName === "notifications") {
        deleteNotificationParts([ entityId ]);
    } else if (entityName === "notes") {
        forgetErasedNotes([ entityId ]);
    }
}

function logUpdateContext(updateContext: Omit<UpdateContext, "now">) {
    const message = JSON.stringify(updateContext).replaceAll('"', "").replaceAll(":", ": ").replaceAll(",", ", ");

    getLog().info(message.substr(1, message.length - 2));
}

/**
 * Applies a pulled batch, and saves the notes that it changed for the wait of reminders (plan
 * 3.8), in the transaction of the caller.
 */
function applyPullBatch(
    entityChanges: EntityChangeRecord[], instanceId: string, nowMs = Date.now()
) {
    const changes = collectChanges(() =>
        syncUpdate.updateEntities(entityChanges, instanceId, nowMs));
    reminderHooks.takePullBatch(changes);
}

/**
 * Applies a pushed batch, and holds the notes that it changed until the pusher completes its
 * push up to the highest change ID of the batch (plan 3.8), in the transaction of the caller.
 */
function applyPushBatch(
    entityChanges: EntityChangeRecord[], instanceId: string, nowMs = Date.now()
) {
    const changes = collectChanges(() =>
        syncUpdate.updateEntities(entityChanges, instanceId, nowMs));
    let position = 0;
    for (const { entityChange } of entityChanges) {
        position = Math.max(position, entityChange?.id ?? 0);
    }
    reminderHooks.takePushBatch(instanceId, position, changes);
}

/** The changes of attributes and branches that `apply` makes. */
function collectChanges(apply: () => void): TouchedChange[] {
    const outer = appliedChanges;
    const changes: TouchedChange[] = [];
    appliedChanges = changes;
    try {
        apply();
    } finally {
        appliedChanges = outer;
    }
    return changes;
}

const syncUpdate = {
    updateEntities,
    applyPullBatch,
    applyPushBatch
};

export default syncUpdate;
