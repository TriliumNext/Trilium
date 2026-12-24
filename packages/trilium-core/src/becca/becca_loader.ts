import type {
    AttributeRow,
    BranchRow,
    EtapiTokenRow,
    NoteRow,
    NotificationChannelRecordRow,
    NotificationMarkRow,
    NotificationPrivateTextRow,
    NotificationRow,
    OptionRow
} from "@triliumnext/commons";
import eventService from "../services/events";

import entityConstructor from "../becca/entity_constructor.js";
import { getLog } from "../services/log.js";
import { dbReady } from "../services/sql_init.js";
import ws from "../services/ws.js";
import becca from "./becca.js";
import { invalidateNoteVisibility } from "./note_visibility.js";
import type AbstractBeccaEntity from "./entities/abstract_becca_entity.js";
import BAttribute from "./entities/battribute.js";
import BBranch from "./entities/bbranch.js";
import BEtapiToken from "./entities/betapi_token.js";
import BNote from "./entities/bnote.js";
import BNotification from "./entities/bnotification.js";
import BNotificationChannelRecord from "./entities/bnotification_channel_record.js";
import BNotificationMark from "./entities/bnotification_mark.js";
import BNotificationPrivateText from "./entities/bnotification_private_text.js";
import BOption from "./entities/boption.js";
import { getSql } from "../services/sql";
import {
    getAndClearEntityChangeIds,
    initAsSystem,
    setEntityChangeIds
} from "../services/context.js";
import entityChangesService from "../services/entity_changes.js";
import dateUtils from "../services/utils/date.js";
import { getVirtualNoteProviders, type VirtualNoteProvider, type VirtualSubtreeItem } from "../services/virtual_notes.js";

export const beccaLoaded = new Promise<void>(async (res, rej) => {
    // We have to import async since options init requires keyboard actions which require translations.
    const { initStartupOptions } = await import("../services/options_init.js");

    dbReady.then(() => {
        loadAtStartup(initStartupOptions);
        res();
    });
});

/** Loads becca and applies the startup options, as the instance, once the database is ready. */
export function loadAtStartup(initStartupOptions: () => void) {
    initAsSystem(() => {
        load();
        getSql().transactional(() => initStartupOptions());
    });
}

function hasColumn(table: string, column: string): boolean {
    const cols = getSql().getColumn<string>("SELECT name FROM pragma_table_info(?)", [ table ]);
    return cols.includes(column);
}

function load() {
    const start = Date.now();
    becca.reset();

    // we know this is slow and the total becca load time is logged
    const sql = getSql();
    sql.disableSlowQueryLogging(() => {
        // Rows arrive as positional arrays, which the entities consume without allocating
        // an object per row, and in one bulk read rather than a column at a time. Both
        // matter here: the load happens every run and blocks the app until it finishes.

        // ownerId was added in migration 250; during the migration chain from older DBs the column
        // may not exist yet. Detect at runtime so old JS migration modules (like 0220) can still call
        // load() without crashing.
        const noteColumns = hasColumn("notes", "ownerId") ? [...NOTE_COLUMNS, "ownerId"] : NOTE_COLUMNS;
        const notesFrom = /*sql*/`FROM notes WHERE isDeleted = 0`;
        for (const row of sql.getRawRowsBulk(noteColumns, notesFrom)) {
            new BNote().update(row).init();
        }

        const branchesFrom = /*sql*/`FROM branches WHERE isDeleted = 0`;
        const branchRows = sql.getRawRowsBulk(BRANCH_COLUMNS, branchesFrom);
        // in-memory sort is faster than in the DB
        const positionIdx = BRANCH_COLUMNS.indexOf("notePosition");
        branchRows.sort((a, b) => (Number(a[positionIdx]) || 0) - (Number(b[positionIdx]) || 0));

        for (const row of branchRows) {
            new BBranch().update(row).init();
        }

        const attributesFrom = /*sql*/`FROM attributes WHERE isDeleted = 0`;
        for (const row of sql.getRawRowsBulk(ATTRIBUTE_COLUMNS, attributesFrom)) {
            new BAttribute().update(row).init();
        }

        for (const row of sql.getRows<OptionRow>(/*sql*/`SELECT name, value, isSynced, utcDateModified FROM options`)) {
            new BOption(row);
        }

        // Like `ownerId` above, `userId` was added in migration 250.
        const tokenUserId = hasColumn("etapi_tokens", "userId") ? "userId" : "NULL AS userId";
        for (const row of sql.getRows<EtapiTokenRow>(/*sql*/`SELECT etapiTokenId, name, tokenHash, ${tokenUserId}, utcDateCreated, utcDateModified FROM etapi_tokens WHERE isDeleted = 0`)) {
            new BEtapiToken(row);
        }

        // The JS migrations before version 248 load becca before these tables exist.
        if (sql.getValue(/*sql*/`SELECT 1 FROM sqlite_master
                WHERE type = 'table' AND name = 'notifications'`)) {
            loadNotifications();
        }
    });

    injectVirtualSubtrees();

    for (const noteId in becca.allNotes) {
        becca.allNotes[noteId].sortParents();
    }

    becca.loaded = true;

    getLog().info(`Becca (note cache) load took ${Date.now() - start}ms`);
}

function loadNotifications() {
    const sql = getSql();
    for (const row of sql.getRows<NotificationRow>(/*sql*/`SELECT * FROM notifications`)) {
        new BNotification(row);
    }

    for (const row of sql.getRows<NotificationMarkRow>(/*sql*/`SELECT * FROM notification_marks`)) {
        new BNotificationMark(row);
    }

    for (const row of sql.getRows<NotificationPrivateTextRow>(
        /*sql*/`SELECT * FROM notification_private_texts`)) {
        new BNotificationPrivateText(row);
    }

    for (const row of sql.getRows<NotificationChannelRecordRow>(
        /*sql*/`SELECT * FROM notification_channel_records`)) {
        new BNotificationChannelRecord(row);
    }
}

// The order each entity's update() destructures its row in. None of these columns holds a
// BLOB or an integer large enough for getRawRowsBulk()'s JSON round-trip to lose precision.
const NOTE_COLUMNS = [
    "noteId", "title", "type", "mime", "isProtected", "blobId",
    "dateCreated", "dateModified", "utcDateCreated", "utcDateModified"
];
const BRANCH_COLUMNS = [
    "branchId", "noteId", "parentNoteId", "prefix", "notePosition", "isExpanded", "utcDateModified"
];
const ATTRIBUTE_COLUMNS = [
    "attributeId", "noteId", "type", "name", "value", "isInheritable", "position", "utcDateModified"
];

/**
 * Builds the becca entities of every registered virtual note provider (see
 * `services/virtual_notes.ts`). Runs on every load, after the persisted entities: virtual
 * entities live only in becca, so a full reload (e.g. `becca_loader.reload()`) both refreshes
 * them and is the way to pick up provider-side changes.
 */
function injectVirtualSubtrees() {
    const log = getLog();
    let injectedAny = false;

    for (const provider of getVirtualNoteProviders()) {
        if (!(provider.parentNoteId in becca.allNotes)) {
            // E.g. the first load during initial database creation, which happens before the
            // hidden subtree exists; the post-dbReady load will inject.
            log.info(`Virtual note provider '${provider.namespace}': anchor note '${provider.parentNoteId}' not present, skipping injection.`);
            continue;
        }

        try {
            const subtree = provider.getSubtree();
            validateVirtualSubtree(provider, subtree);

            // Sort the injected roots after the anchor's persisted children so their
            // notePositions don't collide.
            const basePosition = becca.allNotes[provider.parentNoteId]
                .getAllChildBranches()
                .reduce((max, childBranch) => Math.max(max, childBranch.notePosition), 0);

            // Set before injecting: should injection throw mid-subtree, the already-injected
            // notes still need the target-relation backfill below.
            injectedAny = true;

            for (const [index, item] of subtree.entries()) {
                injectVirtualItem(provider, provider.parentNoteId, item, basePosition + (index + 1) * 10);
            }
        } catch (e) {
            // A broken provider must never take down the becca load.
            log.error(`Virtual note provider '${provider.namespace}' failed, skipping: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
        }
    }

    if (injectedAny) {
        backfillVirtualTargetRelations();
    }
}

function validateVirtualSubtree(provider: VirtualNoteProvider, items: VirtualSubtreeItem[]) {
    // Repeated IDs are deliberately allowed: an ID appearing in several places is a clone
    // (multiple placements of one note), which e.g. the User Guide meta makes use of.
    for (const item of items) {
        if (!item.id.startsWith(provider.namespace)) {
            throw new Error(`Item '${item.id}' is outside the provider's namespace '${provider.namespace}'.`);
        }

        validateVirtualSubtree(provider, item.children ?? []);
    }
}

function injectVirtualItem(provider: VirtualNoteProvider, parentNoteId: string, item: VirtualSubtreeItem, defaultPosition: number) {
    let note = becca.allNotes[item.id];

    if (note && !note.isVirtual && note.type !== undefined) {
        // A persisted note still occupies this ID (e.g. rows predating the migration that
        // removed the persisted variant of this subtree). Persisted data wins to avoid
        // corrupting it; the conflict is surfaced instead of silently overridden.
        getLog().error(`Virtual note provider '${provider.namespace}': a persisted note '${item.id}' already exists, skipping injection of this item and its children.`);
        return;
    }

    // An already-virtual note means this is a repeated placement (a clone within the virtual
    // subtree): the first occurrence defined the note and its attributes, this one only
    // contributes an additional branch.
    const isCloneOccurrence = !!note?.isVirtual;

    if (!isCloneOccurrence) {
        const noteRow: Partial<NoteRow> = {
            noteId: item.id,
            title: item.title,
            type: item.type,
            mime: item.mime ?? (item.type === "text" ? "text/html" : ""),
            isProtected: false,
            dateCreated: dateUtils.localNowDateTime(),
            dateModified: dateUtils.localNowDateTime(),
            utcDateCreated: dateUtils.utcNowDateTime(),
            utcDateModified: dateUtils.utcNowDateTime()
        };

        if (note) {
            // Skeleton created by a forward reference (e.g. a persisted branch or relation
            // loaded before this virtual note existed) — fill it in place so those links
            // survive.
            note.updateFromRow(noteRow);
        } else {
            note = new BNote(noteRow);
        }

        note.isVirtual = true;
    }

    const branchId = `${parentNoteId}_${item.id}`;

    if (!becca.allBranches[branchId]) {
        const branch = new BBranch({
            branchId,
            noteId: item.id,
            parentNoteId,
            prefix: null,
            notePosition: item.notePosition ?? defaultPosition,
            isExpanded: !!item.isExpanded
        });
        branch.isVirtual = true;
    }

    const attributeDefs = isCloneOccurrence ? [] : [...(item.attributes ?? [])];

    if (!isCloneOccurrence && item.icon) {
        attributeDefs.push({ type: "label", name: "iconClass", value: `bx ${item.icon}` });
    }

    for (const [index, def] of attributeDefs.entries()) {
        // Deterministic ID, unique thanks to the note-ID prefix; the counter suffix
        // disambiguates multiple same-named attributes on one note, probing until free so
        // pathological names (e.g. "x" colliding with an explicit "x_1") cannot overwrite.
        const baseAttributeId = `v_${item.id}_${def.type.charAt(0)}${def.name}`;
        let attributeId = baseAttributeId;
        for (let suffix = 1; becca.allAttributes[attributeId]; suffix++) {
            attributeId = `${baseAttributeId}_${suffix}`;
        }

        const attribute = new BAttribute({
            attributeId,
            noteId: item.id,
            type: def.type,
            name: def.name,
            value: def.value ?? "",
            isInheritable: !!def.isInheritable,
            position: (index + 1) * 10
        });
        attribute.isVirtual = true;
    }

    for (const [index, child] of (item.children ?? []).entries()) {
        injectVirtualItem(provider, item.id, child, (index + 1) * 10);
    }
}

/**
 * Relations pointing into a virtual namespace load before the virtual notes exist, so their
 * target-relation backlinks could not be established in `BAttribute.init()` — including
 * relations between virtual notes when the target comes later in the subtree. One pass after
 * injection fixes both.
 */
function backfillVirtualTargetRelations() {
    for (const attributeId in becca.allAttributes) {
        const attribute = becca.allAttributes[attributeId];

        if (attribute.type !== "relation" || !attribute.value) {
            continue;
        }

        const targetNote = becca.allNotes[attribute.value];

        if (targetNote?.isVirtual && !targetNote.allTargetRelations.includes(attribute)) {
            targetNote.allTargetRelations.push(attribute);
        }
    }
}

function reload(reason: string) {
    load();
    eventService.emit(eventService.BECCA_RELOADED);

    ws.reloadFroca(reason || "becca reloaded");
}

/**
 * Mends what a rolled-back transaction or savepoint left in memory. Of the entity changes that the
 * context keeps for the clients, only those whose rows are still in the database stay, in their
 * order. Becca loads again when the context had an entity change or when `isReloadForced` is set,
 * since a write changes Becca before it records its change. Then the highest entity change ID is
 * read again.
 */
function recoverFromRollback({ isReloadForced = false }: { isReloadForced?: boolean } = {}) {
    const entityChangeIds: number[] = getAndClearEntityChangeIds();
    if (entityChangeIds.length > 0) {
        const stored = new Set(getSql()
            .getManyRows<{ id: number }>("SELECT id FROM entity_changes WHERE id IN (???)",
                entityChangeIds)
            .map(({ id }) => id));
        setEntityChangeIds(entityChangeIds.filter((id) => stored.has(id)));
    }

    if (entityChangeIds.length > 0 || isReloadForced) {
        getLog().info("Transaction rollback dirtied the becca, forcing reload.");
        initAsSystem(load);
    }
    entityChangesService.recalculateMaxEntityChangeId();
}

/** The entities that becca caches, which a synced row updates at once. */
const BECCA_SYNCED_ENTITIES = new Set([
    "notes", "branches", "attributes", "etapi_tokens", "options", "notifications",
    "notification_marks", "notification_private_texts", "notification_channel_records"
]);

eventService.subscribeBeccaLoader([eventService.ENTITY_CHANGE_SYNCED], ({ entityName, entityRow }) => {
    if (!becca.loaded) {
        return;
    }

    if (BECCA_SYNCED_ENTITIES.has(entityName)) {
        const EntityClass = entityConstructor.getEntityFromEntityName(entityName);
        const primaryKeyName = EntityClass.primaryKeyName;

        let beccaEntity = becca.getEntity(entityName, entityRow[primaryKeyName]);

        if (beccaEntity) {
            beccaEntity.updateFromRow(entityRow);
        } else {
            beccaEntity = new EntityClass() as AbstractBeccaEntity<AbstractBeccaEntity<any>>;
            beccaEntity.updateFromRow(entityRow);
            beccaEntity.init();
        }
    }

    postProcessEntityUpdate(entityName, entityRow);
});

eventService.subscribeBeccaLoader(eventService.ENTITY_CHANGED, ({ entityName, entity }) => {
    if (!becca.loaded) {
        return;
    }

    postProcessEntityUpdate(entityName, entity);
});

/**
 * This gets run on entity being created or updated.
 *
 * @param entityName
 * @param entityRow - can be a becca entity (change comes from this trilium instance) or just a row (from sync).
 *                    It should be therefore treated as a row.
 */
function postProcessEntityUpdate(entityName: string, entityRow: any) {
    if (entityName === "notes") {
        noteUpdated(entityRow);
    } else if (entityName === "branches") {
        branchUpdated(entityRow);
    } else if (entityName === "attributes") {
        attributeUpdated(entityRow);
    } else if (entityName === "note_reordering") {
        noteReorderingUpdated(entityRow);
    }
}

eventService.subscribeBeccaLoader([eventService.ENTITY_DELETED, eventService.ENTITY_DELETE_SYNCED], ({ entityName, entityId }) => {
    if (!becca.loaded) {
        return;
    }

    if (entityName === "notes") {
        noteDeleted(entityId);
    } else if (entityName === "branches") {
        branchDeleted(entityId);
    } else if (entityName === "attributes") {
        attributeDeleted(entityId);
    } else if (entityName === "etapi_tokens") {
        etapiTokenDeleted(entityId);
    } else if (entityName === "notifications") {
        becca.removeNotification(entityId);
    }
});

/**
 * Puts a cached entity back to its row after a refused write, or takes it out of the Becca when it
 * has none. An earlier write of the same transaction is undone by `recoverFromRollback()`.
 */
function restoreEntity(entity: BNote | BBranch | BAttribute) {
    const sql = getSql();
    if (entity instanceof BAttribute) {
        const row = entity.attributeId
            ? sql.getRowOrNull<AttributeRow>("SELECT * FROM attributes WHERE attributeId = ? AND noteId = ? AND isDeleted = 0",
                [ entity.attributeId, entity.noteId ])
            : null;
        detachAttribute(entity);
        if (row) {
            entity.updateFromRow(row);
            entity.init();
            attributeUpdated(entity);
        }
    } else if (entity instanceof BBranch) {
        const row = entity.branchId
            ? sql.getRowOrNull<BranchRow>("SELECT * FROM branches WHERE branchId = ? AND isDeleted = 0", [ entity.branchId ])
            : null;
        if (row) {
            entity.updateFromRow(row);
            branchUpdated(row);
        } else {
            detachBranch(entity);
        }
    } else if (entity instanceof BNote && becca.allNotes[entity.noteId] === entity) {
        const row = sql.getRowOrNull<NoteRow>("SELECT * FROM notes WHERE noteId = ? AND isDeleted = 0", [ entity.noteId ]);
        if (!row) {
            noteDeleted(entity.noteId);
        } else if (entity.allParentBranches.length > 0) {
            entity.updateFromRow(row);
            entity.invalidateThisCache();
        } else {
            // The entity took the place of the loaded note, whose relations are lost.
            load();
        }
    }
}

function detachAttribute(attribute: BAttribute) {
    const note = becca.allNotes[attribute.noteId];
    if (note?.ownedAttributes.includes(attribute)) {
        note.invalidateSubTree();
        note.ownedAttributes = note.ownedAttributes.filter((other) => other !== attribute);
    }
    const target = attribute.type === "relation" ? becca.allNotes[attribute.value] : null;
    if (target) {
        target.allTargetRelations = target.allTargetRelations.filter((other) => other !== attribute);
    }
    if (becca.allAttributes[attribute.attributeId] === attribute) {
        delete becca.allAttributes[attribute.attributeId];
    }
    becca.attributeIndex[`${attribute.type}-${attribute.name?.toLowerCase()}`]?.delete(attribute);
    dropOrphanedSkeleton(note);
}

/** Takes out a branch without a row, leaving the stored one between the same two notes, if any. */
function detachBranch(branch: BBranch) {
    const child = becca.allNotes[branch.noteId];
    const parent = becca.allNotes[branch.parentNoteId];
    const key = `${branch.noteId}-${branch.parentNoteId}`;
    delete becca.allChildParentToBranch[key];
    if (branch.branchId && becca.allBranches[branch.branchId] === branch) {
        delete becca.allBranches[branch.branchId];
    }

    if (child) {
        child.allParentBranches = child.allParentBranches.filter((other) => other !== branch);
        const stored = child.allParentBranches.find((other) => other.parentNoteId === branch.parentNoteId);
        if (stored) {
            becca.allChildParentToBranch[key] = stored;
        } else {
            child.allParents = child.allParents.filter((note) => note.noteId !== branch.parentNoteId);
            if (parent) {
                parent.allChildren = parent.allChildren.filter((note) => note.noteId !== branch.noteId);
            }
        }
        child.invalidateSubTree();
    }
    invalidateNoteVisibility();
    dropOrphanedSkeleton(child);
    dropOrphanedSkeleton(parent);
}

function noteDeleted(noteId: string) {
    delete becca.allNotes[noteId];

    becca.dirtyNoteSetCache();
    invalidateNoteVisibility();
}

function branchDeleted(branchId: string) {
    const branch = becca.allBranches[branchId];

    if (!branch) {
        return;
    }

    const childNote = becca.allNotes[branch.noteId];

    if (childNote) {
        childNote.allParents = childNote.allParents.filter((parent) => parent.noteId !== branch.parentNoteId);
        childNote.allParentBranches = childNote.allParentBranches.filter((parentBranch) => parentBranch.branchId !== branch.branchId);

        if (childNote.allParents.length > 0) {
            // subtree notes might lose some inherited attributes
            childNote.invalidateSubTree();
        }
    }

    const parentNote = becca.allNotes[branch.parentNoteId];

    if (parentNote) {
        parentNote.allChildren = parentNote.allChildren.filter((child) => child.noteId !== branch.noteId);
    }

    delete becca.allChildParentToBranch[`${branch.noteId}-${branch.parentNoteId}`];
    invalidateNoteVisibility();
    delete becca.allBranches[branchId];

    dropOrphanedSkeleton(childNote);
    dropOrphanedSkeleton(parentNote);
}

/**
 * Removes a skeleton note (see `BBranch.childNote`) once no branch or attribute refers to it. Its
 * row can no longer arrive when the note was erased before becca was loaded.
 */
function dropOrphanedSkeleton(note: BNote | undefined) {
    if (note && note.title === undefined && !note.allParentBranches.length && !note.allChildren.length
        && !note.ownedAttributes.length) {
        noteDeleted(note.noteId);
    }
}

function noteUpdated(entityRow: NoteRow) {
    const note = becca.allNotes[entityRow.noteId];

    if (note) {
        // TODO, this wouldn't have worked in the original implementation since the variable was named __flatTextCache.
        // type / mime could have been changed, and they are present in flatTextCache
        note.__flatTextCache = null;
        // A local rename assigns `title` and saves without going through `updateFromRow`, so this
        // is the only point where the caches derived from the title are dropped for it.
        note.__searchableTitleCache = null;
    }
}

function branchUpdated(branchRow: BranchRow) {
    const childNote = becca.allNotes[branchRow.noteId];

    if (childNote) {
        childNote.__flatTextCache = null;
        childNote.sortParents();

        // notes in the subtree can get new inherited attributes
        // this is in theory needed upon branch creation, but there's no "create" event for sync changes
        childNote.invalidateSubTree();
    }

    const parentNote = becca.allNotes[branchRow.parentNoteId];

    if (parentNote) {
        parentNote.sortChildren();
    }
}

function attributeDeleted(attributeId: string) {
    const attribute = becca.allAttributes[attributeId];

    if (!attribute) {
        return;
    }

    const note = becca.allNotes[attribute.noteId];

    if (note) {
        // first invalidate and only then remove the attribute (otherwise invalidation wouldn't be complete)
        if (attribute.isAffectingSubtree || note.isInherited()) {
            note.invalidateSubTree();
        } else {
            note.invalidateThisCache();
        }

        note.ownedAttributes = note.ownedAttributes.filter((attr) => attr.attributeId !== attribute.attributeId);

        const targetNote = attribute.type === "relation" ? becca.allNotes[attribute.value] : undefined;

        if (targetNote) {
            targetNote.allTargetRelations = targetNote.allTargetRelations.filter((rel) => rel.attributeId !== attribute.attributeId);
        }
    }

    delete becca.allAttributes[attribute.attributeId];

    const key = `${attribute.type}-${attribute.name.toLowerCase()}`;

    becca.attributeIndex[key]?.delete(attribute);

    dropOrphanedSkeleton(note);
}

function attributeUpdated(attributeRow: BAttribute) {
    const attribute = becca.allAttributes[attributeRow.attributeId];
    const note = becca.allNotes[attributeRow.noteId];

    if (note) {
        if (attribute.isAffectingSubtree || note.isInherited()) {
            note.invalidateSubTree();
        } else {
            note.invalidateThisCache();
        }
    }
}

function noteReorderingUpdated(branchIdList: number[]) {
    const parentNoteIds = new Set();

    for (const branchId in branchIdList) {
        const branch = becca.allBranches[branchId];

        if (branch) {
            branch.notePosition = branchIdList[branchId];

            parentNoteIds.add(branch.parentNoteId);
        }
    }
}

function etapiTokenDeleted(etapiTokenId: string) {
    delete becca.etapiTokens[etapiTokenId];
}


eventService.subscribeBeccaLoader(eventService.ENTER_PROTECTED_SESSION, () => {
    try {
        becca.decryptProtectedNotes();
    } catch (e: any) {
        getLog().error(`Could not decrypt protected notes: ${e.message} ${e.stack}`);
    }
});

eventService.subscribeBeccaLoader(eventService.LEAVE_PROTECTED_SESSION, load);

eventService.subscribeBeccaLoader(eventService.WRITE_REFUSED, ({ entity }) => {
    if (becca.loaded) {
        initAsSystem(() => restoreEntity(entity));
    }
});

eventService.subscribeBeccaLoader(eventService.WRITE_ROLLED_BACK, () =>
    recoverFromRollback({ isReloadForced: true }));

export { load, recoverFromRollback, reload };

export default {
    load,
    reload,
    recoverFromRollback,
    beccaLoaded
};
