import { ForbiddenError, NotFoundError } from "../errors.js";
import { getUserId } from "../services/context.js";
import eventService from "../services/events.js";
import { getLog } from "../services/log.js";
import { formatSize } from "../services/utils/index.js";
import type BOption from "./entities/boption.js";
import type BNote from "./entities/bnote.js";
import type BEtapiToken from "./entities/betapi_token.js";
import type BAttribute from "./entities/battribute.js";
import type BBranch from "./entities/bbranch.js";
import BRevision from "./entities/brevision.js";
import BAttachment from "./entities/battachment.js";
import type { AttachmentRow, BlobRow, RevisionRow } from "@triliumnext/commons";
import BBlob from "./entities/bblob.js";
import BRecentNote from "./entities/brecent_note.js";
import type AbstractBeccaEntity from "./entities/abstract_becca_entity.js";
import type BNotification from "./entities/bnotification.js";
import type BNotificationChannelRecord from "./entities/bnotification_channel_record.js";
import type BNotificationMark from "./entities/bnotification_mark.js";
import type BNotificationPrivateText from "./entities/bnotification_private_text.js";
import { getSql } from "../services/sql/index.js";
import NoteSet from "../services/search/note_set.js";
import { getMarkIds } from "../services/notifications/model.js";
import { canPlaceNote, getNoteView, invalidateNoteVisibility, isOpenContainer, isPubliclyShared } from "./note_visibility.js";

/**
 * Becca is a backend cache of all notes, branches, and attributes.
 * There's a similar frontend cache Froca, and share cache Shaca.
 */
export default class Becca {
    loaded!: boolean;

    /** Every note, whatever the current scope can see; for the Becca's own bookkeeping. */
    allNotes!: Record<string, BNote>;
    /** Every branch, whatever the current scope can see; for the Becca's own bookkeeping. */
    allBranches!: Record<string, BBranch>;
    /** Every branch by `<noteId>-<parentNoteId>`, whatever the current scope can see. */
    allChildParentToBranch!: Record<string, BBranch>;
    /** Every attribute, whatever the current scope can see; for the Becca's own bookkeeping. */
    allAttributes!: Record<string, BAttribute>;
    /** Points from attribute type-name to its attributes, in insertion order. */
    attributeIndex!: Record<string, Set<BAttribute>>;
    options!: Record<string, BOption>;
    etapiTokens!: Record<string, BEtapiToken>;
    notifications!: Record<string, BNotification>;
    /**
     * The generations of each notification ID in `notifications`, built again when `notifications`
     * is another map than `source`. A generation's `notificationId` names its ID, so a row never
     * moves to another ID.
     */
    private notificationIndex: {
        source: Record<string, BNotification>;
        byId: Map<string, Map<string, BNotification>>;
    } | null = null;
    notificationMarks!: Record<string, BNotificationMark>;
    notificationPrivateTexts!: Record<string, BNotificationPrivateText>;
    notificationChannelRecords!: Record<string, BNotificationChannelRecord>;

    allNoteSetCache: NoteSet | null;

    /**
     * Pre-built parallel arrays for fast flat text scanning in search.
     * Avoids per-note property access overhead when iterating 50K+ notes.
     * Supports incremental updates: when individual notes change, only their
     * entries are rebuilt rather than the entire index.
     */
    flatTextIndex: { notes: BNote[], flatTexts: string[], noteIdToIdx: Map<string, number> } | null;

    /** NoteIds whose flat text needs to be recomputed in the index. */
    dirtyFlatTextNoteIds: Set<string>;

    constructor() {
        this.dirtyFlatTextNoteIds = new Set();
        this.allNoteSetCache = null;
        this.flatTextIndex = null;
        this.reset();
    }

    /** What the current scope's user sees, or `null` when the scope sees every note. */
    getView() {
        return getNoteView(this);
    }

    /** The notes the current scope can see. Writes go to {@link allNotes}. */
    get notes(): Record<string, BNote> {
        return getNoteView(this)?.notes ?? this.allNotes;
    }

    /** The branches the current scope can see, both of whose notes it can see. */
    get branches(): Record<string, BBranch> {
        return getNoteView(this)?.branches ?? this.allBranches;
    }

    /** The branches the current scope can see, by `<noteId>-<parentNoteId>`. */
    get childParentToBranch(): Record<string, BBranch> {
        return getNoteView(this)?.childParentToBranch ?? this.allChildParentToBranch;
    }

    /** The attributes of the notes the current scope can see. */
    get attributes(): Record<string, BAttribute> {
        return getNoteView(this)?.attributes ?? this.allAttributes;
    }

    reset() {
        this.allNotes = {};
        this.allBranches = {};
        this.allChildParentToBranch = {};
        this.allAttributes = {};
        this.attributeIndex = {};
        this.options = {};
        this.etapiTokens = {};
        this.notifications = {};
        this.notificationMarks = {};
        this.notificationPrivateTexts = {};
        this.notificationChannelRecords = {};

        this.dirtyNoteSetCache();
        invalidateNoteVisibility();

        this.loaded = false;
    }

    getRoot() {
        return this.getNote("root");
    }

    findAttributes(type: string, name: string): BAttribute[] {
        name = name.trim().toLowerCase();

        if (name.startsWith("#") || name.startsWith("~")) {
            name = name.substr(1);
        }

        const key = `${type}-${name}`;
        return Object.hasOwn(this.attributeIndex, key) ? this.visibleAttributes(Array.from(this.attributeIndex[key])) : [];
    }

    findAttributesWithPrefix(type: string, name: string): BAttribute[] {
        const resArr: BAttribute[][] = [];
        const key = `${type}-${name}`;

        for (const idx in this.attributeIndex) {
            if (idx.startsWith(key)) {
                resArr.push(Array.from(this.attributeIndex[idx]));
            }
        }

        return this.visibleAttributes(resArr.flat());
    }

    decryptProtectedNotes() {
        for (const note of Object.values(this.allNotes)) {
            note.decrypt();
        }
    }

    addNote(noteId: string, note: BNote) {
        // Each save adds its note again, which changes who can see what only for a new note.
        if (this.allNotes[noteId] !== note) {
            this.allNotes[noteId] = note;
            invalidateNoteVisibility();
        }
        this.dirtyNoteSetCache();
    }

    getNote(noteId: string): BNote | null {
        return Object.hasOwn(this.notes, noteId) ? this.notes[noteId] : null;
    }

    getNoteOrThrow(noteId: string): BNote {
        const note = Object.hasOwn(this.notes, noteId) ? this.notes[noteId] : null;
        if (!note) {
            throw new NotFoundError(`Note '${noteId}' doesn't exist.`);
        }

        return note;
    }

    getNotes(noteIds: string[], ignoreMissing: boolean = false): BNote[] {
        const filteredNotes: BNote[] = [];

        for (const noteId of noteIds) {
            const note = Object.hasOwn(this.notes, noteId) ? this.notes[noteId] : null;

            if (!note) {
                if (ignoreMissing) {
                    continue;
                }

                throw new Error(`Note '${noteId}' was not found in becca.`);
            }

            filteredNotes.push(note);
        }

        return filteredNotes;
    }

    getBranch(branchId: string): BBranch | null {
        return Object.hasOwn(this.branches, branchId) ? this.branches[branchId] : null;
    }

    getBranchOrThrow(branchId: string): BBranch {
        const branch = this.getBranch(branchId);
        if (!branch) {
            throw new NotFoundError(`Branch '${branchId}' was not found in becca.`);
        }
        return branch;
    }

    getAttribute(attributeId: string): BAttribute | null {
        return Object.hasOwn(this.attributes, attributeId) ? this.attributes[attributeId] : null;
    }

    getAttributeOrThrow(attributeId: string): BAttribute {
        const attribute = this.getAttribute(attributeId);
        if (!attribute) {
            throw new NotFoundError(`Attribute '${attributeId}' does not exist.`);
        }

        return attribute;
    }

    getBranchFromChildAndParent(childNoteId: string, parentNoteId: string): BBranch | null {
        const key = `${childNoteId}-${parentNoteId}`;
        return Object.hasOwn(this.childParentToBranch, key) ? this.childParentToBranch[key] : null;
    }

    getRevision(revisionId: string): BRevision | null {
        const row = getSql().getRow<RevisionRow | null>("SELECT * FROM revisions WHERE revisionId = ?", [revisionId]);
        return row && this.canSeeNote(row.noteId) ? new BRevision(row) : null;
    }

    getRevisionOrThrow(revisionId: string): BRevision {
        const revision = this.getRevision(revisionId);
        if (!revision) {
            throw new NotFoundError(`Revision '${revisionId}' has not been found.`);
        }
        return revision;
    }

    getAttachment(attachmentId: string): BAttachment | null {
        const query = /*sql*/`\
            SELECT attachments.*, LENGTH(blobs.content) AS contentLength
            FROM attachments
            JOIN blobs USING (blobId)
            WHERE attachmentId = ? AND isDeleted = 0`;

        return getSql().getRows<AttachmentRow>(query, [attachmentId])
            .filter((row) => this.canSeeAttachmentOwner(row.ownerId))
            .map((row) => new BAttachment(row))[0] ?? null;
    }

    getAttachmentOrThrow(attachmentId: string): BAttachment {
        const attachment = this.getAttachment(attachmentId);
        if (!attachment) {
            throw new NotFoundError(`Attachment '${attachmentId}' has not been found.`);
        }
        return attachment;
    }

    getAttachments(attachmentIds: string[]): BAttachment[] {
        return getSql().getManyRows<AttachmentRow>("SELECT * FROM attachments WHERE attachmentId IN (???) AND isDeleted = 0", attachmentIds)
            .filter((row) => this.canSeeAttachmentOwner(row.ownerId))
            .map((row) => new BAttachment(row));
    }

    getBlob(entity: { blobId?: string }): BBlob | null {
        if (!entity.blobId) {
            return null;
        }

        const row = getSql().getRow<BlobRow | null>("SELECT *, LENGTH(content) AS contentLength FROM blobs WHERE blobId = ?", [entity.blobId]);
        return row ? new BBlob(row) : null;
    }

    getOption(name: string): BOption | null {
        return Object.hasOwn(this.options, name) ? this.options[name] : null;
    }

    getEtapiTokens(): BEtapiToken[] {
        return Object.values(this.etapiTokens);
    }

    getEtapiToken(etapiTokenId: string): BEtapiToken | null {
        return Object.hasOwn(this.etapiTokens, etapiTokenId) ? this.etapiTokens[etapiTokenId] : null;
    }

    getNotification(notificationId: string): BNotification | null {
        return Object.hasOwn(this.notifications, notificationId)
            ? this.notifications[notificationId]
            : null;
    }

    getNotificationMark(markId: string): BNotificationMark | null {
        return Object.hasOwn(this.notificationMarks, markId)
            ? this.notificationMarks[markId]
            : null;
    }

    getNotificationPrivateText(notificationId: string): BNotificationPrivateText | null {
        return Object.hasOwn(this.notificationPrivateTexts, notificationId)
            ? this.notificationPrivateTexts[notificationId]
            : null;
    }

    getNotificationChannelRecord(recordId: string): BNotificationChannelRecord | null {
        return Object.hasOwn(this.notificationChannelRecords, recordId)
            ? this.notificationChannelRecords[recordId]
            : null;
    }

    /** The stored generations of a notification ID, in the order of `notifications`. */
    getNotificationGenerations(id: string): BNotification[] {
        const generations = this.getNotificationIndex().get(id);
        return generations ? [ ...generations.values() ] : [];
    }

    /** Adds a notification that `notifications` holds to the index of generations. */
    indexNotification(notification: BNotification) {
        const index = this.notificationIndex;
        if (index?.source !== this.notifications) {
            return;
        }
        let generations = index.byId.get(notification.id);
        if (!generations) {
            generations = new Map();
            index.byId.set(notification.id, generations);
        }
        generations.set(notification.notificationId, notification);
    }

    private getNotificationIndex() {
        if (this.notificationIndex?.source !== this.notifications) {
            this.notificationIndex = { source: this.notifications, byId: new Map() };
            for (const notification of Object.values(this.notifications)) {
                this.indexNotification(notification);
            }
        }
        return this.notificationIndex.byId;
    }

    /** Drops an erased notification from the cache, with its marks and its private text. */
    removeNotification(notificationId: string) {
        const known = this.getNotification(notificationId);
        const index = this.notificationIndex;
        if (known && index?.source === this.notifications) {
            const generations = index.byId.get(known.id);
            generations?.delete(notificationId);
            if (generations?.size === 0) {
                index.byId.delete(known.id);
            }
        }
        delete this.notifications[notificationId];
        for (const markId of getMarkIds(notificationId)) {
            delete this.notificationMarks[markId];
        }
        delete this.notificationPrivateTexts[notificationId];
    }

    getEntity<T extends AbstractBeccaEntity<T>>(entityName: string, entityId: string): AbstractBeccaEntity<T> | null {
        if (!entityName || !entityId) {
            return null;
        }

        if (entityName === "revisions") {
            return this.getRevision(entityId);
        } else if (entityName === "attachments") {
            return this.getAttachment(entityId);
        }

        const camelCaseEntityName = entityName.toLowerCase().replace(/(_[a-z])/g, (group) => group.toUpperCase().replace("_", ""));

        if (!(camelCaseEntityName in this)) {
            throw new Error(`Unknown entity name '${camelCaseEntityName}' (original argument '${entityName}')`);
        }

        const collection = (this as any)[camelCaseEntityName];
        return Object.hasOwn(collection, entityId) ? collection[entityId] : null;
    }

    getRecentNotesFromQuery(query: string, params: string[] = []): BRecentNote[] {
        const rows = getSql().getRows<BRecentNote>(query, params);
        return rows.filter((row) => this.canSeeNote(row.noteId)).map((row) => new BRecentNote(row));
    }

    getRevisionsFromQuery(query: string, params: string[] = []): BRevision[] {
        const rows = getSql().getRows<RevisionRow>(query, params);
        return rows.filter((row) => this.canSeeNote(row.noteId)).map((row) => new BRevision(row));
    }

    /** Should be called when the set of all non-skeleton notes changes (added/removed) */
    dirtyNoteSetCache() {
        this.allNoteSetCache = null;
        // Full rebuild needed since the note set itself changed
        this.flatTextIndex = null;
        this.dirtyFlatTextNoteIds.clear();
    }

    /** Mark a single note's flat text as needing recomputation in the index. */
    dirtyNoteFlatText(noteId: string) {
        if (this.flatTextIndex) {
            // Index exists — schedule an incremental update
            this.dirtyFlatTextNoteIds.add(noteId);
        }
        // If flatTextIndex is null, full rebuild will happen on next access anyway
    }

    /**
     * Returns pre-built parallel arrays of notes and their flat texts for fast scanning.
     * The flat texts are already normalized (lowercase, diacritics removed).
     * Supports incremental updates: when individual notes are dirtied, only their
     * entries are recomputed rather than rebuilding the entire index.
     */
    getFlatTextIndex(): { notes: BNote[], flatTexts: string[], noteIdToIdx: Map<string, number> } {
        if (!this.flatTextIndex) {
            // Measure heap before building (only available under Node.js)
            const heapBefore = typeof process !== "undefined" && typeof process.memoryUsage === "function"
                ? process.memoryUsage().heapUsed
                : null;

            const allNoteSet = this.getUnfilteredNoteSet();
            const notes: BNote[] = [];
            const flatTexts: string[] = [];
            const noteIdToIdx = new Map<string, number>();

            for (const note of allNoteSet.notes) {
                noteIdToIdx.set(note.noteId, notes.length);
                notes.push(note);
                flatTexts.push(note.getFlatText());
            }

            this.flatTextIndex = { notes, flatTexts, noteIdToIdx };
            this.dirtyFlatTextNoteIds.clear();

            if (heapBefore !== null) {
                const heapDelta = process.memoryUsage().heapUsed - heapBefore;
                getLog().info(`Flat text search index built: ${notes.length} notes, ${formatSize(heapDelta)}`);
            } else {
                getLog().info(`Flat text search index built: ${notes.length} notes`);
            }
        } else if (this.dirtyFlatTextNoteIds.size > 0) {
            // Incremental update: only recompute flat texts for dirtied notes
            const { flatTexts, noteIdToIdx } = this.flatTextIndex;

            for (const noteId of this.dirtyFlatTextNoteIds) {
                const idx = noteIdToIdx.get(noteId);
                if (idx !== undefined) {
                    const note = this.allNotes[noteId];
                    if (note) {
                        flatTexts[idx] = note.getFlatText();
                    }
                }
            }

            this.dirtyFlatTextNoteIds.clear();
        }

        return this.flatTextIndex;
    }

    /** The note set search starts from, which holds the notes the current scope can see. */
    getAllNoteSet() {
        const allNoteSet = this.getUnfilteredNoteSet();
        return getNoteView(this)?.getAllNoteSet(allNoteSet) ?? allNoteSet;
    }

    /** Whether the current scope can see the note, which an admin or a system scope always can. */
    canSeeNote(noteId: string) {
        return getNoteView(this)?.canSeeNote(noteId) ?? true;
    }

    /** Throws a `ForbiddenError` unless the current scope can add notes of its own below the note. */
    ensureCanAddChildNotes(noteId: string) {
        if (!isOpenContainer(noteId)) {
            this.ensureCanWriteNote(noteId);
        }
    }

    /** Whether the current scope can write the note, which an admin or a system scope always can. */
    canWriteNote(noteId: string) {
        return getNoteView(this)?.canWriteNote(noteId) ?? true;
    }

    /** Throws a `ForbiddenError` unless the current scope can write the note, which an admin or a system scope always can. */
    ensureCanWriteNote(noteId: string) {
        if (!this.canWriteNote(noteId)) {
            this.refuseWrite(noteId);
        }
    }

    refuseWrite(noteId: string): never {
        // The caller has usually changed the cached entity already, and a refused write records no
        // entity change for the rollback hooks to act on, so `becca_loader` reloads the Becca.
        eventService.emit(eventService.WRITE_REFUSED);
        throw new ForbiddenError(`Note '${noteId}' is read-only for the signed-in user.`, {
            reason: "read-only-note",
            noteId: this.canSeeNote(noteId) ? noteId : undefined
        });
    }

    /**
     * Throws a `ForbiddenError` when the current scope places the note where someone else would own
     * it through the parent (`canPlaceNote()`), which an admin or a system scope always can.
     */
    ensureCanPlaceNote(noteId: string, parentNoteId: string) {
        const userId = getUserId();
        if (getNoteView(this) && userId && !canPlaceNote(this, userId, noteId, parentNoteId)) {
            eventService.emit(eventService.WRITE_REFUSED);
            throw new ForbiddenError(`Note '${noteId}' belongs to another user and cannot be placed under '${parentNoteId}'.`, {
                reason: "foreign-note-placement",
                noteId
            });
        }
        if (isPubliclyShared(this, parentNoteId) && !isPubliclyShared(this, noteId)) {
            this.ensureCanShareNote(noteId);
        }
    }

    /**
     * Throws a `ForbiddenError` unless the current scope can share the note publicly or stop sharing
     * it, which only the note's owner, an admin and a system scope can.
     */
    ensureCanShareNote(noteId: string) {
        if (getNoteView(this) && this.allNotes[noteId]?.ownerId !== getUserId()) {
            eventService.emit(eventService.WRITE_REFUSED);
            throw new ForbiddenError(`Only the owner of note '${noteId}' and admins can change whether it is shared publicly.`, {
                reason: "owner-only-sharing",
                noteId: this.canSeeNote(noteId) ? noteId : undefined
            });
        }
    }

    /**
     * Whether the current scope can see a soft-deleted note, which has left the Becca and so the
     * view: a member sees only the deleted notes they own.
     */
    canSeeDeletedNote(ownerId: string | null | undefined) {
        return !getNoteView(this) || (!!ownerId && ownerId === getUserId());
    }

    /** An attachment belongs to a note or to a revision, which the scope can see when it can see the revision's note. */
    canSeeAttachmentOwner(ownerId: string) {
        if (!getNoteView(this) || ownerId in this.allNotes) {
            return this.canSeeNote(ownerId);
        }

        const noteId = getSql().getValue<string | null>("SELECT noteId FROM revisions WHERE revisionId = ?", [ ownerId ]);
        return !!noteId && this.canSeeNote(noteId);
    }

    private visibleAttributes(attributes: BAttribute[]) {
        const view = getNoteView(this);
        return view ? attributes.filter((attribute) => view.canSeeNote(attribute.noteId)) : attributes;
    }

    private getUnfilteredNoteSet() {
        // caching this since it takes 10s of milliseconds to fill this initial NoteSet for many notes
        if (!this.allNoteSetCache) {
            const allNotes: BNote[] = [];

            for (const noteId in this.allNotes) {
                const note = this.allNotes[noteId];

                // in the process of loading data sometimes we create "skeleton" note instances which are expected to be filled later
                // in case of inconsistent data this might not work and search will then crash on these
                if (note.type !== undefined) {
                    allNotes.push(note);
                }
            }

            this.allNoteSetCache = new NoteSet(allNotes);
        }

        return this.allNoteSetCache;
    }
}

/**
 * This interface contains the data that is shared across all the objects of a given derived class of {@link AbstractBeccaEntity}.
 * For example, all BAttributes will share their content, but all BBranches will have another set of this data.
 */
export interface ConstructorData<T extends AbstractBeccaEntity<T>> {
    primaryKeyName: string;
    entityName: string;
    hashedProperties: (keyof T)[];
}

export interface NotePojo {
    noteId: string;
    title?: string;
    isProtected?: boolean;
    type: string;
    mime: string;
    blobId?: string;
    isDeleted: boolean;
    dateCreated?: string;
    dateModified?: string;
    utcDateCreated: string;
    utcDateModified?: string;
    ownerId?: string | null;
}
