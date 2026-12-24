import type {
    AttachmentRow, AttributeType, CloneResponse, EraseExcessRevisionsOptions, NoteRow, NoteType,
    RevisionRow, RevisionSource, SavedAttachmentRow
} from "@triliumnext/commons";
import { dayjs, getNoteIcon, isDerivedAttachmentRole, isHandwritingNote, isLaunchBarContainer, isMarkdownMime, isPersonalShortcutContainer } from "@triliumnext/commons";

import cloningService from "../../services/cloning.js";
import dateUtils from "../../services/utils/date.js";
import eraseService from "../../services/erase.js";
import eventService from "../../services/events.js";
import { getUserId } from "../../services/context.js";
import handlers from "../../services/handlers.js";
import noteService from "../../services/notes.js";
import optionService from "../../services/options.js";
import { getPluginNoteTypeExtension, getPluginNoteTypeIcon } from "../../services/plugins.js";
import protectedSessionService from "../../services/protected_session.js";
import searchService from "../../services/search/services/search.js";
import { normalizeSearchText, tokenizeNormalizedText } from "../../services/search/utils/text_utils.js";
import TaskContext from "../../services/task_context.js";
import type { NotePojo } from "../becca-interface.js";
import AbstractBeccaEntity from "./abstract_becca_entity.js";
import BAttachment from "./battachment.js";
import BAttribute from "./battribute.js";
import type BBranch from "./bbranch.js";
import BRevision from "./brevision.js";
import { ValidationError } from "../../errors.js";
import { getLog } from "../../services/log.js";
import { getSql } from "../../services/sql/index.js";
import { decodeBase64 } from "../../services/utils/binary.js";
import { formatDownloadTitle, isStringNote, normalize, randomString, replaceAll } from "../../services/utils/index.js";
import { getVirtualNoteContent, isVirtualNoteContentWritable, setVirtualNoteContent } from "../../services/virtual_notes.js";
import { invalidateNoteVisibility, isReservedNoteId, isScript } from "../note_visibility.js";

// ownerId exists only after migration 250. Saves that run during migrations 220-249
// must skip it or the INSERT fails. Only its presence is cached, since the same process goes on to
// add the column and to serve requests.
let ownerIdColExists = false;

function ownerIdColumnExists(): boolean {
    if (ownerIdColExists) return true;
    try {
        const cols = getSql().getColumn<string>("SELECT name FROM pragma_table_info('notes')");
        ownerIdColExists = cols.includes("ownerId");
        return ownerIdColExists;
    } catch {
        return false;
    }
}

/** How many notes `getAllNotePaths()` visits at most. */
const MAX_PATH_STEPS = 20_000;

const LABEL = "label";
const RELATION = "relation";

interface NotePathRecord {
    isArchived: boolean;
    isInHoistedSubTree: boolean;
    notePath: string[];
    isHidden: boolean;
}

interface ContentOpts {
    /** will also save this BNote entity */
    forceSave?: boolean;
    /** override frontend heuristics on when to reload, instruct to reload */
    forceFrontendReload?: boolean;
}

interface Relationship {
    parentNoteId: string;
    childNoteId: string;
}

interface ConvertOpts {
    /** if true, the action is not triggered by user, but e.g. by migration, and only perfect candidates will be migrated */
    autoConversion?: boolean;
}

export interface SaveRevisionOptions {
    description?: string;
    source?: RevisionSource;
    /** The ID of the new revision, drawn by the client of a draft. */
    revisionId?: string;
    /** What the revision holds instead of the note as it is now. */
    draft?: RevisionDraft;
}

/** Changes that an editor could not save, kept as a revision of their own format. */
export interface RevisionDraft {
    content: string;
    type: NoteType;
    mime: string;
    /** The attachment edits of the draft, written into the copies of the attachments. */
    attachments?: SavedAttachmentRow[];
}

/** A note's title in the two forms scoring needs, cached together since both derive from it. */
export interface SearchableTitle {
    normalized: string;
    words: string[];
    /** The title lowercased with its diacritics kept, or `null` when it has none. */
    accented: string | null;
}

/**
 * Trilium's main entity, which can represent text note, image, code note, file attachment etc.
 */
class BNote extends AbstractBeccaEntity<BNote> {
    static get entityName() {
        return "notes";
    }
    static get primaryKeyName() {
        return "noteId";
    }
    static get hashedProperties() {
        return ["noteId", "title", "isProtected", "type", "mime", "blobId"];
    }

    noteId!: string;
    title!: string;
    type!: NoteType;
    mime!: string;
    private _ownerId: string | null = null;
    /** set during the deletion operation, before it is completed (removed from becca completely). */
    isBeingDeleted!: boolean;
    /** Set while `notes.undeleteNote()` restores the relations that point at the note. */
    isBeingRestored!: boolean;
    isDecrypted!: boolean;

    ownedAttributes!: BAttribute[];
    /** Every parent branch, whatever the current scope can see; for the Becca's own bookkeeping. */
    allParentBranches!: BBranch[];
    /** Every parent, whatever the current scope can see; inheritance walks these. */
    allParents!: BNote[];
    /** Every child, whatever the current scope can see; for the Becca's own bookkeeping. */
    allChildren!: BNote[];
    /** Every relation that targets this note, whatever the current scope can see. */
    allTargetRelations!: BAttribute[];

    __flatTextCache!: string | null;
    __searchableTitleCache: SearchableTitle | null = null;

    private __attributeCache!: BAttribute[] | null;
    private __isArchivedCache: boolean | null = null;
    private __inheritableAttributeCache!: BAttribute[] | null;
    private __ancestorCache!: BNote[] | null;

    // following attributes are filled during searching in the database
    contentSize!: number | null;
    contentAndAttachmentsSize!: number | null;
    contentAndAttachmentsAndRevisionsSize!: number | null;
    revisionCount!: number | null;

    constructor(row?: Partial<NoteRow>) {
        super();

        if (!row) {
            return;
        }

        this.updateFromRow(row);
        this.init();
    }

    get ownerId(): string | null {
        return this._ownerId;
    }

    set ownerId(ownerId: string | null) {
        if (this._ownerId !== ownerId) {
            this._ownerId = ownerId;
            invalidateNoteVisibility();
        }
    }

    updateFromRow(row: Partial<NoteRow>) {
        this.update([row.noteId, row.title, row.type, row.mime, row.isProtected, row.blobId, row.dateCreated, row.dateModified, row.utcDateCreated, row.utcDateModified, row.ownerId]);
    }

    update([noteId, title, type, mime, isProtected, blobId, dateCreated, dateModified, utcDateCreated, utcDateModified, ownerId]: any) {
        // ------ Database persisted attributes ------

        this.noteId = noteId;
        this.title = title;
        this.type = type;
        this.mime = mime;
        this.isProtected = !!isProtected;
        this.blobId = blobId;
        this.dateCreated = dateCreated || dateUtils.localNowDateTime();
        this.dateModified = dateModified;
        this.utcDateCreated = utcDateCreated || dateUtils.utcNowDateTime();
        this.utcDateModified = utcDateModified;
        this.ownerId = ownerId ?? null;
        this.isBeingDeleted = false;
        this.isBeingRestored = false;

        // ------ Derived attributes ------

        this.isDecrypted = !this.noteId || !this.isProtected;

        this.decrypt();

        this.__flatTextCache = null;
        this.__searchableTitleCache = null;

        return this;
    }

    override init() {
        this.initRelations();
        // A new note gets its ID in `beforeSaving()`, which adds it to the Becca then.
        if (this.noteId) {
            this.becca.addNote(this.noteId, this);
        }

        this.contentSize = null;
        this.contentAndAttachmentsSize = null;
        this.contentAndAttachmentsAndRevisionsSize = null;
        this.revisionCount = null;
    }

    /** Starts the note with no parents, children or attributes, without registering it in the Becca. */
    initRelations() {
        this.allParentBranches = [];
        this.allParents = [];
        this.allChildren = [];
        this.ownedAttributes = [];
        this.allTargetRelations = [];
        this.__attributeCache = null;
        this.__isArchivedCache = null;
        this.__inheritableAttributeCache = null;
        this.__ancestorCache = null;
    }

    /** The parent branches the current scope can see. */
    get parentBranches(): BBranch[] {
        return this.becca.getView()?.parentBranchesOf(this) ?? this.allParentBranches;
    }

    /** The parents the current scope can see. */
    get parents(): BNote[] {
        return this.becca.getView()?.parentsOf(this) ?? this.allParents;
    }

    /** The children the current scope can see. */
    get children(): BNote[] {
        return this.becca.getView()?.childrenOf(this) ?? this.allChildren;
    }

    /** The relations targeting this note that belong to notes the current scope can see. */
    get targetRelations(): BAttribute[] {
        const view = this.becca.getView();
        return view ? this.allTargetRelations.filter((relation) => view.canSeeNote(relation.noteId)) : this.allTargetRelations;
    }

    isContentAvailable() {
        return (
            !this.noteId || // new note which was not encrypted yet
            !this.isProtected ||
            protectedSessionService.isProtectedSessionAvailable()
        );
    }

    getTitleOrProtected() {
        return this.isContentAvailable() ? this.title : "[protected]";
    }

    getParentBranches() {
        return this.parentBranches;
    }

    getStrongParentBranches() {
        return this.getParentBranches().filter((branch) => !branch.isWeak);
    }

    getBranches() {
        return this.parentBranches;
    }

    getParentNotes() {
        return this.parents;
    }

    getChildNotes() {
        return this.children;
    }

    hasChildren() {
        return this.children && this.children.length > 0;
    }

    getChildBranches(): BBranch[] {
        return this.children.map((childNote) => this.becca.getBranchFromChildAndParent(childNote.noteId, this.noteId)) as BBranch[];
    }

    /** Every child branch, whatever the current scope can see; for the Becca's own bookkeeping. */
    getAllChildBranches(): BBranch[] {
        return this.allChildren
            .map((childNote) => this.becca.allChildParentToBranch[`${childNote.noteId}-${this.noteId}`])
            .filter((branch) => !!branch);
    }

    /**
     * Note content has quite special handling - it's not a separate entity, but a lazily loaded
     * part of Note entity with its own sync. Reasons behind this hybrid design has been:
     *
     * - content can be quite large, and it's not necessary to load it / fill memory for any note access even if we don't need a content, especially for bulk operations like search
     * - changes in the note metadata or title should not trigger note content sync (so we keep separate utcDateModified and entity changes records)
     * - but to the user note content and title changes are one and the same - single dateModified (so all changes must go through Note and content is not a separate entity)
     */
    getContent() {
        if (this.isVirtual) {
            // Virtual notes have no blob row; content (if any) comes from their provider.
            return getVirtualNoteContent(this.noteId);
        }

        return this._getContent();
    }

    getJsonContent(): any | null {
        const content = this.getContent();

        if (typeof content !== "string" || !content || !content.trim()) {
            return null;
        }

        return JSON.parse(content);
    }

    getJsonContentSafely() {
        try {
            return this.getJsonContent();
        } catch (e) {
            return null;
        }
    }

    setContent(content: Uint8Array | string, opts: ContentOpts = {}) {
        if (this.isVirtual) {
            setVirtualNoteContent(this.noteId, content);
            return;
        }

        this._setContent(content, opts);

        eventService.emit(eventService.NOTE_CONTENT_CHANGE, { entity: this });
    }

    /**
     * Whether the current scope can save the content: for a persisted note, whether it can write the
     * note, and for a virtual one, whether the provider saves content.
     */
    isContentWritable() {
        return this.isVirtual
            ? isVirtualNoteContentWritable(this.noteId)
            : this.becca.canWriteNote(this.noteId);
    }

    setJsonContent(content: {}) {
        this.setContent(JSON.stringify(content, null, "\t"));
    }

    get dateCreatedObj() {
        return this.dateCreated === null ? null : dayjs(this.dateCreated);
    }

    get utcDateCreatedObj() {
        return this.utcDateCreated === null ? null : dayjs.utc(this.utcDateCreated);
    }

    get dateModifiedObj() {
        return this.dateModified === null ? null : dayjs(this.dateModified);
    }

    get utcDateModifiedObj() {
        return this.utcDateModified === null ? null : dayjs.utc(this.utcDateModified);
    }

    isRoot() {
        return this.noteId === "root";
    }

    isJson() {
        return this.mime === "application/json";
    }

    isJavaScript() {
        return (
            (this.type === "code" || this.type === "file" || this.type === "launcher") &&
            (this.mime.startsWith("application/javascript") || this.mime === "application/x-javascript" || this.mime === "text/javascript")
        );
    }

    isJsx() {
        return (this.type === "code" && this.mime === "text/jsx");
    }

    isHtml() {
        return ["code", "file", "render"].includes(this.type) && this.mime === "text/html";
    }

    isMarkdown() {
        return this.type === "code" && isMarkdownMime(this.mime);
    }

    isHandwriting() {
        return isHandwritingNote(this.type, this.mime);
    }

    isImage() {
        return this.type === "image" || (this.type === "file" && this.mime?.startsWith("image/"));
    }

    isStringNote() {
        return this.hasStringContent();
    }

    override hasStringContent() {
        return isStringNote(this.type, this.mime);
    }

    getScriptEnv() {
        if (this.isHtml() || (this.isJavaScript() && this.mime.endsWith("env=frontend")) || this.isJsx()) {
            return "frontend";
        }

        if (this.type === "render") {
            return "frontend";
        }

        if (this.isJavaScript() && this.mime.endsWith("env=backend")) {
            return "backend";
        }

        return null;
    }

    executeScript() {
        // Lazy require to avoid circular dependency (script.ts imports BNote as a type).
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const scriptService = require("../../services/script.js").default;
        return scriptService.executeNote(this, { originEntity: this });
    }

    getAttributes(type?: string, name?: string): BAttribute[] {
        this.__validateTypeName(type, name);
        this.__ensureAttributeCacheIsAvailable();

        /* v8 ignore next 3 -- defensive: cache is always populated by __ensureAttributeCacheIsAvailable */
        if (!this.__attributeCache) {
            throw new Error("Attribute cache not available.");
        }

        if (type && name) {
            return this.__attributeCache.filter((attr) => attr.name === name && attr.type === type);
        } else if (type) {
            return this.__attributeCache.filter((attr) => attr.type === type);
        } else if (name) {
            return this.__attributeCache.filter((attr) => attr.name === name);
        }
        return this.__attributeCache;
    }

    private __ensureAttributeCacheIsAvailable() {
        if (!this.__attributeCache) {
            this.__getAttributes([]);
        }
    }

    private __getAttributes(path: string[]) {
        if (path.includes(this.noteId)) {
            return [];
        }

        if (!this.__attributeCache) {
            const parentAttributes = this.ownedAttributes.slice();
            const newPath = [...path, this.noteId];

            // inheritable attrs on root are typically not intended to be applied to hidden subtree #3537
            if (this.noteId !== "root" && this.noteId !== "_hidden") {
                for (const parentNote of this.allParents) {
                    // A bookmark, or a note dropped onto a launch bar, is a shortcut and takes nothing
                    // from the user's container. The launchers are the container's own.
                    if (this.type !== "launcher" && isPersonalShortcutContainer(parentNote.noteId)) {
                        continue;
                    }
                    parentAttributes.push(...parentNote.__getInheritableAttributes(newPath));
                }
            }

            const templateAttributes: BAttribute[] = [];

            for (const ownedAttr of parentAttributes) {
                // parentAttributes so we process also inherited templates
                if (ownedAttr.type === "relation" && ["template", "inherit"].includes(ownedAttr.name)) {
                    const templateNote = this.becca.allNotes[ownedAttr.value];

                    if (templateNote) {
                        templateAttributes.push(
                            ...templateNote
                                .__getAttributes(newPath)
                                // template attr is used as a marker for templates, but it's not meant to be inherited
                                .filter((attr) => !(attr.type === "label" && (attr.name === "template" || attr.name === "workspaceTemplate")))
                        );
                    }
                }
            }

            this.__attributeCache = [];

            const addedAttributeIds = new Set();

            for (const attr of parentAttributes.concat(templateAttributes)) {
                if (!addedAttributeIds.has(attr.attributeId)) {
                    addedAttributeIds.add(attr.attributeId);

                    this.__attributeCache.push(attr);
                }
            }

            this.__inheritableAttributeCache = [];

            for (const attr of this.__attributeCache) {
                if (attr.isInheritable) {
                    this.__inheritableAttributeCache.push(attr);
                }
            }
        }

        return this.__attributeCache;
    }

    private __getInheritableAttributes(path: string[]): BAttribute[] {
        if (path.includes(this.noteId)) {
            return [];
        }

        if (!this.__inheritableAttributeCache) {
            this.__getAttributes(path); // will refresh also this.__inheritableAttributeCache
        }

        /* v8 ignore next -- defensive: __getAttributes always sets the cache for a non-cyclic path */
        return this.__inheritableAttributeCache || [];
    }

    __validateTypeName(type?: string | null, name?: string | null) {
        if (type && type !== "label" && type !== "relation") {
            throw new Error(`Unrecognized attribute type '${type}'. Only 'label' and 'relation' are possible values.`);
        }

        if (name) {
            const firstLetter = name.charAt(0);
            if (firstLetter === "#" || firstLetter === "~") {
                throw new Error(`Detect '#' or '~' in the attribute's name. In the API, attribute names should be set without these characters.`);
            }
        }
    }

    hasAttribute(type: string, name: string, value: string | null = null): boolean {
        return !!this.getAttributes().find((attr) => attr.name === name && (value === undefined || value === null || attr.value === value) && attr.type === type);
    }

    getAttributeCaseInsensitive(type: string, name: string, value?: string | null) {
        name = name.toLowerCase();
        value = value ? value.toLowerCase() : null;

        return this.getAttributes().find((attr) => attr.name.toLowerCase() === name && (!value || attr.value.toLowerCase() === value) && attr.type === type);
    }

    getRelationTarget(name: string) {
        const relation = this.getAttributes().find((attr) => attr.name === name && attr.type === "relation");

        return relation ? relation.targetNote : null;
    }

    hasLabel(name: string, value?: string): boolean {
        return this.hasAttribute(LABEL, name, value);
    }

    isLabelTruthy(name: string): boolean {
        const label = this.getLabel(name);

        if (!label) {
            return false;
        }

        return label && label.value !== "false";
    }

    hasOwnedLabel(name: string, value?: string): boolean {
        return this.hasOwnedAttribute(LABEL, name, value);
    }

    hasRelation(name: string, value?: string): boolean {
        return this.hasAttribute(RELATION, name, value);
    }

    hasOwnedRelation(name: string, value?: string): boolean {
        return this.hasOwnedAttribute(RELATION, name, value);
    }

    getLabel(name: string): BAttribute | null {
        return this.getAttribute(LABEL, name);
    }

    getOwnedLabel(name: string): BAttribute | null {
        return this.getOwnedAttribute(LABEL, name);
    }

    getRelation(name: string): BAttribute | null {
        return this.getAttribute(RELATION, name);
    }

    getOwnedRelation(name: string): BAttribute | null {
        return this.getOwnedAttribute(RELATION, name);
    }

    getLabelValue(name: string): string | null {
        return this.getAttributeValue(LABEL, name);
    }

    getOwnedLabelValue(name: string): string | null {
        return this.getOwnedAttributeValue(LABEL, name);
    }

    getRelationValue(name: string): string | null {
        return this.getAttributeValue(RELATION, name);
    }

    getOwnedRelationValue(name: string): string | null {
        return this.getOwnedAttributeValue(RELATION, name);
    }

    hasOwnedAttribute(type: string, name: string, value?: string): boolean {
        return !!this.getOwnedAttribute(type, name, value);
    }

    getAttribute(type: string, name: string): BAttribute | null {
        const attributes = this.getAttributes();

        return attributes.find((attr) => attr.name === name && attr.type === type) || null;
    }

    getAttributeValue(type: string, name: string): string | null {
        const attr = this.getAttribute(type, name);

        return attr ? attr.value : null;
    }

    getOwnedAttributeValue(type: string, name: string): string | null {
        const attr = this.getOwnedAttribute(type, name);

        return attr ? attr.value : null;
    }

    getLabels(name?: string): BAttribute[] {
        return this.getAttributes(LABEL, name);
    }

    getLabelValues(name: string): string[] {
        return this.getLabels(name).map((l) => l.value);
    }

    getOwnedLabels(name: string): BAttribute[] {
        return this.getOwnedAttributes(LABEL, name);
    }

    getOwnedLabelValues(name: string): string[] {
        return this.getOwnedAttributes(LABEL, name).map((l) => l.value);
    }

    getRelations(name?: string): BAttribute[] {
        return this.getAttributes(RELATION, name);
    }

    getOwnedRelations(name?: string | null): BAttribute[] {
        return this.getOwnedAttributes(RELATION, name);
    }

    getOwnedAttributes(type: string | null = null, name: string | null = null, value: string | null = null) {
        this.__validateTypeName(type, name);

        if (type && name && value !== undefined && value !== null) {
            return this.ownedAttributes.filter((attr) => attr.name === name && attr.value === value && attr.type === type);
        } else if (type && name) {
            return this.ownedAttributes.filter((attr) => attr.name === name && attr.type === type);
        } else if (type) {
            return this.ownedAttributes.filter((attr) => attr.type === type);
        } else if (name) {
            return this.ownedAttributes.filter((attr) => attr.name === name);
        }
        return this.ownedAttributes;
    }

    getOwnedAttribute(type: string, name: string, value: string | null = null) {
        const attrs = this.getOwnedAttributes(type, name, value);

        return attrs.length > 0 ? attrs[0] : null;
    }

    get isArchived() {
        // Ranking a note path tests this for every note on it, so the attribute walk is cached
        // alongside the attributes it reads.
        if (this.__isArchivedCache === null) {
            this.__isArchivedCache = this.hasAttribute("label", "archived");
        }

        return this.__isArchivedCache;
    }

    areAllNotePathsArchived() {
        // there's a slight difference between note being itself archived and all its note paths being archived
        // - note is archived when it itself has an archived label or inherits it
        // - note does not have or inherit archived label, but each note path contains a note with (non-inheritable)
        //   archived label

        const bestNotePathRecord = this.getSortedNotePathRecords()[0];

        if (!bestNotePathRecord) {
            throw new Error(`No note path available for note '${this.noteId}'`);
        }

        return bestNotePathRecord.isArchived;
    }

    hasInheritableArchivedLabel() {
        for (const attr of this.getAttributes()) {
            if (attr.name === "archived" && attr.type === LABEL && attr.isInheritable) {
                return true;
            }
        }

        return false;
    }

    // will sort the parents so that the non-archived are first and archived at the end
    // this is done so that the non-archived paths are always explored as first when looking for note path
    sortParents() {
        this.allParentBranches.sort((a, b) => {
            if (a.parentNote?.isArchived) {
                return 1;
            } else if (a.parentNote?.isHiddenCompletely()) {
                return 1;
            }
            return 0;
        });

        this.allParents = this.allParentBranches.map((branch) => branch.parentNote).filter((note) => !!note) as BNote[];
    }

    sortChildren() {
        if (this.allChildren.length === 0) {
            return;
        }

        const branches = this.becca.allChildParentToBranch;

        this.allChildren.sort((a, b) => {
            const aBranch = branches[`${a.noteId}-${this.noteId}`];
            const bBranch = branches[`${b.noteId}-${this.noteId}`];

            return (aBranch?.notePosition || 0) - (bBranch?.notePosition || 0) || 0;
        });
    }

    getFlatText() {
        if (!this.__flatTextCache) {
            this.__flatTextCache = `${this.noteId} ${this.type} ${this.mime} `;

            for (const branch of this.allParentBranches) {
                if (branch.prefix) {
                    this.__flatTextCache += `${branch.prefix} `;
                }
            }

            this.__flatTextCache += `${this.title} `;

            for (const attr of this.getAttributes()) {
                // it's best to use space as separator since spaces are filtered from the search string by the tokenization into words
                this.__flatTextCache += `${attr.type === "label" ? "#" : "~"}${attr.name}`;

                if (attr.value) {
                    this.__flatTextCache += `=${attr.value}`;
                }

                this.__flatTextCache += " ";
            }

            this.__flatTextCache = normalize(this.__flatTextCache);
        }

        return this.__flatTextCache as string;
    }

    /**
     * The title normalized for search, plus its punctuation-stripped words. Scoring reads both for
     * every match it ranks, so they are derived once per title rather than once per result.
     */
    getSearchableTitle(): SearchableTitle {
        if (!this.__searchableTitleCache) {
            const normalized = normalizeSearchText(this.title);
            const lowercased = this.title.toLowerCase();
            this.__searchableTitleCache = {
                normalized,
                words: tokenizeNormalizedText(normalized),
                accented: lowercased === normalized ? null : lowercased
            };
        }

        return this.__searchableTitleCache;
    }

    invalidateThisCache() {
        this.__flatTextCache = null;
        this.__searchableTitleCache = null;

        this.__attributeCache = null;
        this.__isArchivedCache = null;
        this.__inheritableAttributeCache = null;
        this.__ancestorCache = null;

        // Mark only this note's flat text as dirty for incremental index update
        this.becca.dirtyNoteFlatText(this.noteId);
    }

    invalidateSubTree(path: string[] = []) {
        if (path.includes(this.noteId)) {
            return;
        }

        this.invalidateThisCache();

        if (this.allChildren.length || this.allTargetRelations.length) {
            path = [...path, this.noteId];
        }

        for (const childNote of this.allChildren) {
            childNote.invalidateSubTree(path);
        }

        for (const targetRelation of this.allTargetRelations) {
            if (targetRelation.name === "template" || targetRelation.name === "inherit") {
                const note = targetRelation.note;

                if (note) {
                    note.invalidateSubTree(path);
                }
            }
        }
    }

    getRelationDefinitions() {
        return this.getLabels().filter((l) => l.name.startsWith("relation:"));
    }

    getLabelDefinitions() {
        return this.getLabels().filter((l) => l.name.startsWith("relation:"));
    }

    isInherited() {
        return !!this.allTargetRelations.find((rel) => rel.name === "template" || rel.name === "inherit");
    }

    getSubtreeNotesIncludingTemplated(): BNote[] {
        const set = new Set<BNote>();

        function inner(note: BNote) {
            // _hidden is not counted as subtree for the purpose of inheritance
            if (set.has(note) || note.noteId === "_hidden") {
                return;
            }

            set.add(note);

            const holdsShortcuts = isPersonalShortcutContainer(note.noteId);
            for (const childNote of note.children) {
                if (!holdsShortcuts || childNote.type === "launcher") {
                    inner(childNote);
                }
            }

            for (const targetRelation of note.targetRelations) {
                if (targetRelation.name === "template" || targetRelation.name === "inherit") {
                    const targetNote = targetRelation.note;

                    if (targetNote) {
                        inner(targetNote);
                    }
                }
            }
        }

        inner(this);

        return Array.from(set);
    }

    getSearchResultNotes(): BNote[] {
        if (this.type !== "search") {
            return [];
        }

        try {
            const result = searchService.searchFromNote(this);
            const becca = this.becca;
            return result.searchResultNoteIds.map((resultNoteId) => becca.notes[resultNoteId]).filter((note) => !!note);
        } catch (e: any) {
            getLog().error(`Could not resolve search note ${this.noteId}: ${e.message}`);
            return [];
        }
    }

    getSubtree({ includeArchived = true, includeHidden = false, resolveSearch = false } = {}): {
        notes: BNote[];
        relationships: Relationship[];
    } {
        const noteSet = new Set<BNote>();
        const relationships: Relationship[] = []; // list of tuples parentNoteId -> childNoteId

        function resolveSearchNote(searchNote: BNote) {
            try {
                for (const resultNote of searchNote.getSearchResultNotes()) {
                    addSubtreeNotesInner(resultNote, searchNote);
                }
            } catch (e: any) {
                getLog().error(`Could not resolve search note ${searchNote?.noteId}: ${e.message}`);
            }
        }

        function addSubtreeNotesInner(note: BNote, parentNote: BNote | null = null) {
            if (note.noteId === "_hidden" && !includeHidden) {
                return;
            }

            if (parentNote) {
                // this needs to happen first before noteSet check to include all clone relationships
                relationships.push({
                    parentNoteId: parentNote.noteId,
                    childNoteId: note.noteId
                });
            }

            if (noteSet.has(note)) {
                return;
            }

            if (!includeArchived && note.isArchived) {
                return;
            }

            noteSet.add(note);

            if (note.type === "search") {
                if (resolveSearch) {
                    resolveSearchNote(note);
                }
            } else {
                for (const childNote of note.children) {
                    addSubtreeNotesInner(childNote, note);
                }
            }
        }

        addSubtreeNotesInner(this);

        return {
            notes: Array.from(noteSet),
            relationships
        };
    }

    getSubtreeNoteIds({ includeArchived = true, includeHidden = false, resolveSearch = false } = {}) {
        return this.getSubtree({ includeArchived, includeHidden, resolveSearch }).notes.map((note) => note.noteId);
    }

    getDescendantNoteIds() {
        return this.getSubtreeNoteIds();
    }

    get parentCount() {
        return this.parents.length;
    }

    get childrenCount() {
        return this.children.length;
    }

    get labelCount() {
        return this.getAttributes().filter((attr) => attr.type === "label").length;
    }

    get ownedLabelCount() {
        return this.ownedAttributes.filter((attr) => attr.type === "label").length;
    }

    get relationCount() {
        return this.getAttributes().filter((attr) => attr.type === "relation" && !attr.isAutoLink()).length;
    }

    get relationCountIncludingLinks() {
        return this.getAttributes().filter((attr) => attr.type === "relation").length;
    }

    get ownedRelationCount() {
        return this.ownedAttributes.filter((attr) => attr.type === "relation" && !attr.isAutoLink()).length;
    }

    get ownedRelationCountIncludingLinks() {
        return this.ownedAttributes.filter((attr) => attr.type === "relation").length;
    }

    get targetRelationCount() {
        return this.targetRelations.filter((attr) => !attr.isAutoLink()).length;
    }

    get targetRelationCountIncludingLinks() {
        return this.targetRelations.length;
    }

    get attributeCount() {
        return this.getAttributes().length;
    }

    get ownedAttributeCount() {
        return this.getOwnedAttributes().length;
    }

    /** The ancestors the current scope can see. */
    getAncestors() {
        const view = this.becca.getView();
        const ancestors = this.getAllAncestors();
        return view ? ancestors.filter((ancestor) => view.canSeeNote(ancestor.noteId)) : ancestors;
    }

    private getAllAncestors(): BNote[] {
        if (!this.__ancestorCache) {
            const noteIds = new Set();
            this.__ancestorCache = [];

            for (const parent of this.allParents) {
                if (noteIds.has(parent.noteId)) {
                    continue;
                }

                this.__ancestorCache.push(parent);
                noteIds.add(parent.noteId);

                for (const ancestorNote of parent.getAllAncestors()) {
                    if (!noteIds.has(ancestorNote.noteId)) {
                        this.__ancestorCache.push(ancestorNote);
                        noteIds.add(ancestorNote.noteId);
                    }
                }
            }
        }

        return this.__ancestorCache;
    }

    getAncestorNoteIds(): string[] {
        return this.getAncestors().map((note) => note.noteId);
    }

    hasAncestor(ancestorNoteId: string): boolean {
        for (const ancestorNote of this.getAllAncestors()) {
            if (ancestorNote.noteId === ancestorNoteId) {
                return true;
            }
        }

        return false;
    }

    isInHiddenSubtree() {
        return this.noteId === "_hidden" || this.hasAncestor("_hidden");
    }

    getTargetRelations() {
        return this.targetRelations;
    }

    getInheritingNotes(): BNote[] {
        const arr: BNote[] = [this];

        for (const targetRelation of this.targetRelations) {
            if (targetRelation.name === "template" || targetRelation.name === "inherit") {
                const note = targetRelation.note;

                if (note) {
                    arr.push(note);
                }
            }
        }

        return arr;
    }

    getDistanceToAncestor(ancestorNoteId: string) {
        if (this.noteId === ancestorNoteId) {
            return 0;
        }

        let minDistance = 999999;

        for (const parent of this.allParents) {
            minDistance = Math.min(minDistance, parent.getDistanceToAncestor(ancestorNoteId) + 1);
        }

        return minDistance;
    }

    getRevisions(): BRevision[] {
        return getSql().getRows<RevisionRow>("SELECT * FROM revisions WHERE noteId = ? ORDER BY revisions.utcDateCreated ASC", [this.noteId]).map((row) => new BRevision(row));
    }

    getAttachments() {
        const query = /*sql*/`\
            SELECT attachments.*, LENGTH(blobs.content) AS contentLength
            FROM attachments
            JOIN blobs USING (blobId)
            WHERE ownerId = ? AND isDeleted = 0
            ORDER BY position`;

        return getSql().getRows<AttachmentRow>(query, [this.noteId]).map((row) => new BAttachment(row));
    }

    /**
     * The attachments that revisions, copies and exports of the note carry: all but those of a
     * derived role, which the note rebuilds (`isDerivedAttachmentRole()`).
     */
    getPortableAttachments() {
        return this.getAttachments()
            .filter((attachment) => !isDerivedAttachmentRole(attachment.role));
    }

    getAttachmentById(attachmentId: string) {
        const query = /*sql*/`\
            SELECT attachments.*, LENGTH(blobs.content) AS contentLength
            FROM attachments
            JOIN blobs USING (blobId)
            WHERE ownerId = ? AND attachmentId = ? AND isDeleted = 0`;

        return getSql().getRows<AttachmentRow>(query, [this.noteId, attachmentId]).map((row) => new BAttachment(row))[0];
    }

    getAttachmentsByRole(role: string): BAttachment[] {
        return getSql()
            .getRows<AttachmentRow>(
                `
                SELECT attachments.*
                FROM attachments
                WHERE ownerId = ?
                AND role = ?
                AND isDeleted = 0
                ORDER BY position`,
                [this.noteId, role]
            )
            .map((row) => new BAttachment(row));
    }

    getAttachmentByTitle(title: string): BAttachment | undefined {
        // cannot use SQL to filter by title since it can be encrypted
        return this.getAttachments().filter((attachment) => attachment.title === title)[0];
    }

    /** Every path from the root to the note, up to what `MAX_PATH_STEPS` allows to walk. */
    getAllNotePaths(): string[][] {
        const notePaths: string[][] = [];
        const pathToHere: string[] = [];
        let steps = 0;

        const walk = (note: BNote) => {
            // Clones multiply the paths: n levels of two notes, each below both notes of the level
            // above, have 2^n.
            if (++steps > MAX_PATH_STEPS || pathToHere.includes(note.noteId)) {
                return;
            }

            pathToHere.push(note.noteId);
            if (note.noteId === "root") {
                notePaths.push(pathToHere.slice().reverse());
            } else {
                for (const parentNote of note.getParentNotes()) {
                    walk(parentNote);
                }
            }
            pathToHere.pop();
        };
        walk(this);

        return notePaths;
    }

    getSortedNotePathRecords(hoistedNoteId: string = "root"): NotePathRecord[] {
        const isHoistedRoot = hoistedNoteId === "root";

        const notePaths = this.getAllNotePaths().map((path) => ({
            notePath: path,
            isInHoistedSubTree: isHoistedRoot || path.includes(hoistedNoteId),
            isArchived: path.some((noteId) => this.becca.notes[noteId]?.isArchived),
            isHidden: path.includes("_hidden")
        }));

        notePaths.sort(compareNotePathRecords);

        return notePaths;
    }

    getBestNotePath(hoistedNoteId: string = "root"): string[] {
        return this.getSortedNotePathRecords(hoistedNoteId)[0]?.notePath;
    }

    getBestNotePathString(hoistedNoteId: string = "root"): string {
        const notePath = this.getBestNotePath(hoistedNoteId);

        return notePath?.join("/");
    }

    /**
     * Whether every path of the note to the root goes through `_hidden`. The root and `_hidden`
     * itself are visible. Each note and parent link is visited once per call.
     */
    isHiddenCompletely() {
        if (this.noteId === "root") {
            return false;
        }

        const visited = new Set<string>([ this.noteId ]);
        const pending: BNote[] = [ this ];
        for (let note = pending.pop(); note; note = pending.pop()) {
            for (const parentNote of note.allParents) {
                if (parentNote.noteId === "root") {
                    return false;
                }
                if (parentNote.noteId !== "_hidden" && !visited.has(parentNote.noteId)) {
                    visited.add(parentNote.noteId);
                    pending.push(parentNote);
                }
            }
        }

        return true;
    }

    isDescendantOfNote(ancestorNoteId: string): boolean {
        return this.noteId === ancestorNoteId || this.getAncestorNoteIds().includes(ancestorNoteId);
    }

    setAttribute(type: AttributeType, name: string, value?: string) {
        const attributes = this.getOwnedAttributes();
        const attr = attributes.find((attr) => attr.type === type && attr.name === name);

        value = value?.toString() || "";

        if (attr) {
            if (attr.value !== value) {
                attr.value = value;
                attr.save();
            }
        } else {
            new BAttribute({
                noteId: this.noteId,
                type,
                name,
                value
            }).save();
        }
    }

    removeAttribute(type: string, name: string, value?: string) {
        const attributes = this.getOwnedAttributes();

        for (const attribute of attributes) {
            if (attribute.type === type && attribute.name === name && (value === undefined || value === attribute.value)) {
                attribute.markAsDeleted();
            }
        }
    }

    addAttribute(type: AttributeType, name: string, value: string = "", isInheritable: boolean = false, position: number | null = null): BAttribute {
        return new BAttribute({
            noteId: this.noteId,
            type,
            name,
            value,
            isInheritable,
            position
        }).save();
    }

    addLabel(name: string, value: string = "", isInheritable: boolean = false): BAttribute {
        return this.addAttribute(LABEL, name, value, isInheritable);
    }

    addRelation(name: string, targetNoteId: string, isInheritable: boolean = false): BAttribute {
        return this.addAttribute(RELATION, name, targetNoteId, isInheritable);
    }

    toggleAttribute(type: AttributeType, enabled: boolean, name: string, value?: string) {
        if (enabled) {
            this.setAttribute(type, name, value);
        } else {
            this.removeAttribute(type, name, value);
        }
    }

    toggleLabel(enabled: boolean, name: string, value?: string) {
        return this.toggleAttribute(LABEL, enabled, name, value);
    }

    toggleRelation(enabled: boolean, name: string, value?: string) {
        return this.toggleAttribute(RELATION, enabled, name, value);
    }

    setLabel(name: string, value?: string) {
        return this.setAttribute(LABEL, name, value);
    }

    setRelation(name: string, value?: string) {
        return this.setAttribute(RELATION, name, value);
    }

    removeLabel(name: string, value?: string) {
        return this.removeAttribute(LABEL, name, value);
    }

    removeRelation(name: string, value?: string) {
        return this.removeAttribute(RELATION, name, value);
    }

    searchNotesInSubtree(searchString: string) {
        return searchService.searchNotes(searchString) as BNote[];
    }

    searchNoteInSubtree(searchString: string) {
        return this.searchNotesInSubtree(searchString)[0];
    }

    cloneTo(parentNoteId: string): CloneResponse {
        const branch = this.becca.getNote(parentNoteId)?.getParentBranches()[0];
        if (!branch?.branchId) {
            return {
                success: false,
                message: "Unable to find the branch ID to clone."
            };
        }

        return cloningService.cloneNoteToBranch(this.noteId, branch.branchId);
    }

    isEligibleForConversionToAttachment(opts: ConvertOpts = { autoConversion: false }) {
        if (this.type !== "image" || !this.isContentAvailable() || this.hasChildren() || this.getParentBranches().length !== 1) {
            return false;
        }

        const targetRelations = this.getTargetRelations().filter((relation) => relation.name === "imageLink");

        if (opts.autoConversion && targetRelations.length === 0) {
            return false;
        } else if (targetRelations.length > 1) {
            return false;
        }

        const parentNote = this.getParentNotes()[0]; // at this point note can have only one parent
        const referencingNote = targetRelations[0]?.getNote();

        if (referencingNote && parentNote !== referencingNote) {
            return false;
        } else if (parentNote.type !== "text" || !parentNote.isContentAvailable()) {
            return false;
        }

        return true;
    }

    convertToParentAttachment(opts: ConvertOpts = { autoConversion: false }): BAttachment | null {
        if (!this.isEligibleForConversionToAttachment(opts)) {
            return null;
        }

        const content = this.getContent();

        const parentNote = this.getParentNotes()[0];
        const attachment = parentNote.saveAttachment({
            role: "image",
            mime: this.mime,
            title: this.title,
            content
        });

        const parentContent = parentNote.getContent();

        const oldNoteUrl = `api/images/${this.noteId}/`;
        const newAttachmentUrl = `api/attachments/${attachment.attachmentId}/image/`;

        /* v8 ignore next 3 -- defensive: an eligible parent is always a text note with string content */
        if (typeof parentContent !== "string") {
            throw new Error("Unable to convert image note into attachment because parent note does not have a string content.");
        }

        const fixedContent = replaceAll(parentContent, oldNoteUrl, newAttachmentUrl);

        parentNote.setContent(fixedContent);

        noteService.asyncPostProcessContent(parentNote, fixedContent); // to mark an unused attachment for deletion

        this.deleteNote();

        return attachment;
    }

    deleteNote(deleteId: string | null = null, taskContext: TaskContext<"deleteNotes"> | null = null) {
        if (this.isDeleted) {
            return;
        }

        // What a deletion script did outside the database stays when the deletion is refused after it.
        for (const branch of this.getParentBranches()) {
            branch.ensureCanChange();
        }

        if (!deleteId) {
            deleteId = randomString(10);
        }

        if (!taskContext) {
            taskContext = new TaskContext("no-progress-reporting", "deleteNotes", null);
        }

        // needs to be run before branches and attributes are deleted and thus attached relations disappear
        handlers.runAttachedRelations(this, "runOnNoteDeletion", this);
        taskContext.noteDeletionHandlerTriggered = true;

        for (const branch of this.getParentBranches()) {
            /* v8 ignore next -- deleteId is always assigned above; the nullish fallback is unreachable */
            branch.deleteBranch(deleteId ?? undefined, taskContext);
        }
    }

    decrypt() {
        if (this.isProtected && !this.isDecrypted && protectedSessionService.isProtectedSessionAvailable()) {
            try {
                this.title = protectedSessionService.decryptString(this.title) || "";
                this.__flatTextCache = null;
                this.__searchableTitleCache = null;
                // The pre-built flat text search index still holds this note's encrypted
                // title, so schedule a refresh — otherwise the note stays unsearchable by
                // title even after the protected session is unlocked (issue #10406).
                this.becca.dirtyNoteFlatText(this.noteId);

                this.isDecrypted = true;
            } catch (e: any) {
                getLog().error(`Could not decrypt note ${this.noteId}: ${e.message} ${e.stack}`);
            }
        }
    }

    isLaunchBarConfig() {
        return this.type === "launcher" || isLaunchBarContainer(this.noteId);
    }

    isOptions() {
        return this.noteId.startsWith("_options");
    }

    override get isDeleted() {
        // isBeingDeleted is relevant only in the transition period when the deletion process has begun, but not yet
        // finished (note is still in becca)
        return !(this.noteId in this.becca.allNotes) || this.isBeingDeleted;
    }

    saveRevision(opts: SaveRevisionOptions = {}): BRevision {
        return getSql().transactional(() => {
            const { draft } = opts;
            const type = draft?.type ?? this.type;

            const revision = new BRevision(
                {
                    revisionId: opts.revisionId,
                    noteId: this.noteId,
                    // title and text should be decrypted now
                    title: this.title,
                    description: opts.description || "",
                    source: opts.source || "auto",
                    type,
                    mime: draft?.mime ?? this.mime,
                    isProtected: this.isProtected,
                    utcDateLastEdited: this.utcDateModified,
                    utcDateCreated: dateUtils.utcNowDateTime(),
                    utcDateModified: dateUtils.utcNowDateTime(),
                    dateLastEdited: this.dateModified,
                    dateCreated: dateUtils.localNowDateTime()
                },
                true
            );

            revision.save(); // to generate revisionId, which is then used to save attachments

            /* v8 ignore next 3 -- defensive: revision.save() above always assigns revisionId */
            if (!revision.revisionId) {
                throw new Error("Revision ID is missing.");
            }

            const attachmentIds =
                this.copyAttachments(revision.revisionId, draft?.attachments ?? []);
            let content = draft ? draft.content : this.getContent();
            if (typeof content === "string") {
                // The revision previews a text note with download links to its own attachments.
                if (type === "text") {
                    content = toAttachmentDownloadLinks(content, attachmentIds);
                }
                content = remapAttachmentReferences(content, attachmentIds);
            }
            revision.setContent(content);

            this.eraseExcessRevisionSnapshots();
            return revision;
        });
    }

    /**
     * Copies the attachments of this note to the owner `ownerId`, with `edits`, the attachment rows
     * of a draft, written into the copies or added. Returns the ID of each copy by the ID of the
     * attachment it copies.
     */
    private copyAttachments(ownerId: string, edits: SavedAttachmentRow[]) {
        const attachmentIds = new Map<string, string>();
        const usedEdits = new Set<SavedAttachmentRow>();
        for (const noteAttachment of this.getPortableAttachments()) {
            const edit = edits.find((row) => row.attachmentId
                ? row.attachmentId === noteAttachment.attachmentId
                : row.title === noteAttachment.title);
            const copy = noteAttachment.copy();
            copy.ownerId = ownerId;
            if (edit) {
                usedEdits.add(edit);
                copy.setContent(decodeAttachmentRow(edit), { forceSave: true });
            } else {
                copy.setContent(noteAttachment.getContent(), { forceSave: true });
            }
            // Both are saved, so both have an ID.
            attachmentIds.set(noteAttachment.attachmentId as string, copy.attachmentId as string);
        }

        // An attachment of a draft that the note does not have: a new one, or one deleted since.
        for (const edit of edits) {
            if (!usedEdits.has(edit)) {
                const { role, mime, title, position } = edit;
                const { isProtected } = this;
                const copy = new BAttachment({ ownerId, role, mime, title, position, isProtected });
                copy.setContent(decodeAttachmentRow(edit), { forceSave: true });
                if (edit.attachmentId) {
                    attachmentIds.set(edit.attachmentId, copy.attachmentId as string);
                }
            }
        }
        return attachmentIds;
    }

    /**
     * Whether the note keeps revisions. With `#disableVersioning`, or a snapshot limit of zero, it
     * keeps none, and a version that is replaced is lost.
     */
    isVersioned() {
        return !this.isLabelTruthy("disableVersioning")
            && this.resolveSnapshotLimit(undefined) !== 0;
    }

    /**
     * Erases the oldest revision snapshots beyond the number to keep, newest kept first.
     *
     * A negative limit keeps every snapshot — nothing is ever excess — while zero keeps none.
     *
     * @returns how many snapshots were erased.
     */
    eraseExcessRevisionSnapshots({ snapshotsToKeep, keepNamedSnapshots }: EraseExcessRevisionsOptions = {}): number {
        const limit = this.resolveSnapshotLimit(snapshotsToKeep);

        if (limit < 0) {
            return 0;
        }

        // Named snapshots are the ones the user deliberately marked, so sparing them takes them out
        // of the reckoning entirely: they are neither erased nor counted, and the limit then
        // governs the automatic snapshots alone. Counting them would let a handful of named ones
        // push every automatic snapshot out.
        const keepNamed = keepNamedSnapshots ?? optionService.getOptionBool("revisionIgnoreNamedSnapshots");
        const candidates = keepNamed
            ? this.getRevisions().filter((revision) => !revision.description)
            : this.getRevisions();

        const revisionIds = candidates
            .slice(0, Math.max(candidates.length - limit, 0))
            .map((revision) => revision.revisionId)
            .filter((id): id is string => id !== undefined);

        if (revisionIds.length > 0) {
            eraseService.eraseRevisions(revisionIds);
        }

        return revisionIds.length;
    }

    /**
     * How many snapshots this note keeps, most specific answer first: its own `#versioningLimit`,
     * then the caller's override, then the `revisionSnapshotNumberLimit` option.
     *
     * The label outranks the override rather than the other way round. A label is a policy set on
     * this note deliberately, while an override is a one-off answer standing in for the global
     * setting — so it replaces that setting, and leaves a note that was given its own limit alone.
     */
    private resolveSnapshotLimit(override: number | undefined): number {
        const labelled = parseInt(this.getLabelValue("versioningLimit") ?? "");

        if (Number.isInteger(labelled)) {
            return labelled;
        }

        return Number.isInteger(override)
            ? Number(override)
            : parseInt(optionService.getOption("revisionSnapshotNumberLimit"));
    }

    saveAttachment({ attachmentId, role, mime, title, content, position }: Omit<AttachmentRow, "ownerId">, matchBy: "attachmentId" | "title" | undefined = "attachmentId") {
        if (!["attachmentId", "title"].includes(matchBy)) {
            throw new Error(`Unsupported value '${matchBy}' for matchBy param, has to be either 'attachmentId' or 'title'.`);
        }

        let attachment;

        if (matchBy === "title" && title) {
            attachment = this.getAttachmentByTitle(title);
        } else if (matchBy === "attachmentId" && attachmentId) {
            attachment = this.becca.getAttachmentOrThrow(attachmentId);
        }

        attachment =
            attachment ||
            new BAttachment({
                ownerId: this.noteId,
                title,
                role,
                mime,
                isProtected: this.isProtected,
                position
            });

        content = content || "";
        attachment.setContent(content, { forceSave: true });

        return attachment;
    }

    getFileName() {
        const pluginExtension = this.type === "plugin" ? getPluginNoteTypeExtension(this.mime) : undefined;
        return formatDownloadTitle(this.title, this.type, this.mime, pluginExtension);
    }

    /**
     * Forces explicit creation/modification timestamps onto the note and its blob, persisting them
     * immediately with raw SQL. This deliberately bypasses the automatic "now" stamping that
     * {@link beforeSaving} applies on every regular save, which is why importers that need to preserve
     * the source's original dates (ENEX, OneNote, …) call this *after* the note and its content have
     * been saved.
     *
     * Both arguments are UTC datetimes in Trilium's DB format (e.g. `2023-08-21 23:38:51.110Z`); the
     * matching local-time columns are derived from them. Either may be omitted to leave that pair at
     * its current value.
     */
    setDateCreatedAndModified(utcDateCreated?: string, utcDateModified?: string) {
        const toLocalDbFormat = (utc: string) => dayjs(utc).format(dateUtils.LOCAL_DATETIME_FORMAT);

        if (utcDateCreated) {
            this.utcDateCreated = utcDateCreated;
            this.dateCreated = toLocalDbFormat(utcDateCreated);
        }
        if (utcDateModified) {
            this.utcDateModified = utcDateModified;
            this.dateModified = toLocalDbFormat(utcDateModified);
        }

        const sql = getSql();
        sql.execute(
            /*sql*/`UPDATE notes
                    SET dateCreated = ?, utcDateCreated = ?, dateModified = ?, utcDateModified = ?
                    WHERE noteId = ?`,
            [this.dateCreated, this.utcDateCreated, this.dateModified, this.utcDateModified, this.noteId]
        );
        sql.execute(/*sql*/`UPDATE blobs SET utcDateModified = ? WHERE blobId = ?`, [this.utcDateModified, this.blobId]);
    }

    protected override getWriteAccessNoteId() {
        return this.noteId || null;
    }

    /** Also refuses to turn a script of another user into something else, or their note into a script. */
    protected override ensureWritable(action: "save" | "delete") {
        super.ensureWritable(action);
        if (action === "save" && this.becca.getView() && this.ownerId !== getUserId()) {
            const stored = getSql().getRowOrNull<Pick<BNote, "type" | "mime">>(
                "SELECT type, mime FROM notes WHERE noteId = ?", [ this.noteId ]);
            if (isScript(this) || (stored && isScript(stored))) {
                this.becca.refuseWrite(this.noteId);
            }
        }
    }

    protected override isStoredAs(row: Record<string, unknown>) {
        return row.ownerId === this.ownerId;
    }

    protected override ensureKeyIsFree() {
        super.ensureKeyIsFree();
        if (this.noteId && this.becca.getView() && isReservedNoteId(this.noteId)
                && !getSql().getValue("SELECT 1 FROM notes WHERE noteId = ?", [ this.noteId ])) {
            throw new ValidationError(`Note ID '${this.noteId}' is reserved.`);
        }
    }

    override beforeSaving() {
        super.beforeSaving();

        this.becca.addNote(this.noteId, this);

        this.dateModified = dateUtils.localNowDateTime();
        this.utcDateModified = dateUtils.utcNowDateTime();
    }

    getPojo(): NotePojo {
        return {
            noteId: this.noteId,
            title: this.title,
            isProtected: this.isProtected,
            type: this.type,
            mime: this.mime,
            blobId: this.blobId,
            isDeleted: false,
            dateCreated: this.dateCreated,
            dateModified: this.dateModified,
            utcDateCreated: this.utcDateCreated,
            utcDateModified: this.utcDateModified,
            ownerId: this.ownerId
        };
    }

    override getPojoToSave() {
        const pojo = this.getPojo();

        if (pojo.isProtected) {
            if (this.isDecrypted && pojo.title) {
                pojo.title = protectedSessionService.encrypt(pojo.title) || undefined;
            } else {
                // updating protected note outside of protected session means we will keep original ciphertexts
                delete pojo.title;
            }
        }

        if (!ownerIdColumnExists()) {
            delete pojo.ownerId;
        }

        return pojo;
    }

    getIcon() {
        const iconClassLabels = this.getLabels("iconClass");
        const icon = getNoteIcon({
            noteId: this.noteId,
            type: this.type,
            mime: this.mime,
            iconClass: iconClassLabels.length > 0 ? iconClassLabels[0].value : undefined,
            workspaceIconClass: undefined,
            isFolder: this.isFolder.bind(this),
            getLabelValue: this.getLabelValue.bind(this),
            pluginIcon: this.type === "plugin" ? getPluginNoteTypeIcon(this.mime) : undefined
        });

        return `tn-icon ${icon}`;
    }

    // TODO: Deduplicate with fnote
    isFolder() {
        return this.type === "search" || this.getFilteredChildBranches().length > 0;
    }

    // TODO: Deduplicate with fnote
    getFilteredChildBranches() {
        const childBranches = this.getChildBranches();

        if (!childBranches) {
            console.error(`No children for '${this.noteId}'. This shouldn't happen.`);
            return [];
        }

        // we're not checking hideArchivedNotes since that would mean we need to lazy load the child notes
        // which would seriously slow down everything.
        // we check this flag only once user chooses to expand the parent. This has the negative consequence that
        // note may appear as a folder but not contain any children when all of them are archived

        return childBranches;
    }

    get encodedTitle() {
        return encodeURIComponent(this.title);
    }

    getVisibleChildBranches() {
        return this.getChildBranches().filter((branch) => {
            const note = branch.getNote();
            return !note.isLabelTruthy("shareHiddenFromTree") && !note.noteId.startsWith("_");
        });
    }

    getVisibleChildNotes() {
        return this.getVisibleChildBranches().map((branch) => branch.getNote());
    }

    hasVisibleChildren() {
        return this.getVisibleChildNotes().length > 0;
    }

    get shareId() {
        return this.noteId;
    }

    getAttributeById(attributeId : string): BAttribute | undefined {
        this.__ensureAttributeCacheIsAvailable();

        /* v8 ignore next 3 -- defensive: cache is always populated by __ensureAttributeCacheIsAvailable */
        if (!this.__attributeCache) {
            throw new Error("Attribute cache not available.");
        }

        return this.__attributeCache.find((attr) => attr.attributeId === attributeId);
    }

    setAttributeValueById(attributeId : string, value? : string) {
        const attributes = this.getOwnedAttributes();
        const attr = attributes.find((attr) => attr.attributeId === attributeId);

        value = value?.toString() || "";

        if (attr) {
            if (attr.value !== value) {
                attr.value = value;
                attr.save();
            }
        } else {
            throw new Error(`Attribute with id ${attributeId} not found.`);
        }
    }
}

/**
 * Orders note-path records so the "best" path sorts first: paths inside the hoisted
 * subtree beat outside ones, non-archived beat archived, non-hidden beat hidden, and
 * shorter paths beat longer ones. Extracted from {@link BNote.getSortedNotePathRecords}
 * so the ordering logic can be unit-tested directly.
 */
export function compareNotePathRecords(a: NotePathRecord, b: NotePathRecord): number {
    if (a.isInHoistedSubTree !== b.isInHoistedSubTree) {
        return a.isInHoistedSubTree ? -1 : 1;
    } else if (a.isArchived !== b.isArchived) {
        return a.isArchived ? 1 : -1;
    } else if (a.isHidden !== b.isHidden) {
        return a.isHidden ? 1 : -1;
    }
    return a.notePath.length - b.notePath.length;
}

/**
 * `content` with every reference to an attachment of `attachmentIds` pointing at the attachment
 * that the map gives for it: its URLs (`attachments/<id>`), its link parameter (`attachmentId=`)
 * and the attribute of an attachment embed (`data-attachment-id`).
 */
export function remapAttachmentReferences(content: string, attachmentIds: Map<string, string>) {
    if (attachmentIds.size === 0) {
        return content;
    }

    const remap = (match: string, prefix: string, attachmentId: string) => {
        const newId = attachmentIds.get(attachmentId);
        return newId ? `${prefix}${newId}` : match;
    };
    return content
        .replace(/(attachments\/)([a-zA-Z0-9_]+)(?![a-zA-Z0-9_])/g, remap)
        .replace(/(attachmentId=)([a-zA-Z0-9_]+)(?![a-zA-Z0-9_])/g, remap)
        .replace(/(data-attachment-id=["'])([a-zA-Z0-9_]+)(?=["'])/g, remap);
}

/**
 * `content` with each link to an attachment of `attachmentIds` turned into a download link of the
 * attachment that the map gives for it, which a revision can show without its note.
 *
 * Exported for testing.
 */
export function toAttachmentDownloadLinks(content: string, attachmentIds: Map<string, string>) {
    return content.replace(/href="([^"]*)"/gi, (match, href: string) => {
        const attachmentId = /attachmentId=([a-zA-Z0-9_]+)/i.exec(href)?.[1];
        const newId = attachmentId && attachmentIds.get(attachmentId);
        return newId ? `href="api/attachments/${newId}/download"` : match;
    });
}

/**
 * `content` with each download link of {@link toAttachmentDownloadLinks} to an attachment of
 * `attachmentIds` turned back into a link to the attachment of the note `noteId` that the map gives
 * for it, as a restored revision of a text note holds it.
 */
export function toAttachmentReferenceLinks(
    content: string, noteId: string, attachmentIds: Map<string, string>
) {
    return content.replace(/href="api\/attachments\/([a-zA-Z0-9_]+)\/download"/g,
        (match, attachmentId: string) => {
            const newId = attachmentIds.get(attachmentId);
            return newId
                ? `href="#root/${noteId}?viewMode=attachments&amp;attachmentId=${newId}"`
                : match;
        });
}

/** The content of `row`, decoded when its `encoding` is `base64`. */
export function decodeAttachmentRow(row: Pick<SavedAttachmentRow, "content" | "encoding">) {
    return row.encoding === "base64" ? decodeBase64(row.content) : row.content;
}

export default BNote;
