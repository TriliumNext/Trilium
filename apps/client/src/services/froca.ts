import type {
    HighlightedTokenInfo, NoteMapPostResponse, RelationMapPostResponse, SearchLintResponse,
    SearchWithTokensResponse
} from "@triliumnext/commons";

import FAttachment, { type FAttachmentRow } from "../entities/fattachment.js";
import FAttribute, { type FAttributeRow } from "../entities/fattribute.js";
import FBlob, { type FBlobRow } from "../entities/fblob.js";
import FBranch, { type FBranchRow } from "../entities/fbranch.js";
import FNote, { type FNoteRow } from "../entities/fnote.js";
import type { Bundle } from "./bundle.js";
import type { Froca, FrocaSource, NoteMapFilters, SavedAttachment, SubtreeResponse } from "./froca-interface.js";
import noteAttributeCache from "./note_attribute_cache.js";
import server from "./server.js";
import { isPreAuthScreen, reuseAcrossHotReloads } from "./utils.js";


interface SearchNoteResponse {
    searchResultNoteIds: string[];
    highlightedTokens: string[];
    /** Additive; absent from older cached responses (e.g. during a rolling upgrade), so fall
     *  back to {@link highlightedTokens}. */
    highlightedTokenInfos?: HighlightedTokenInfo[];
    error: string | null;
}

type SearchOutcome = Pick<SearchNoteResponse, "error"> | undefined;

/** A run of a saved search. */
interface SearchRun {
    /** Settles once the results are the children of the note. */
    load?: Promise<SearchOutcome>;
    /** The run that started after this one, whose results count. */
    next?: SearchRun;
}

/**
 * Froca (FROntend CAche) keeps a read only cache of note tree structure in frontend's memory.
 * - notes are loaded lazily when unknown noteId is requested
 * - when note is loaded, all its parent and child branches are loaded as well. For a branch to be used, it's not must be loaded before
 * - deleted notes are present in the cache as well, but they don't have any branches. As a result check for deleted branch is done by presence check - if the branch is not there even though the corresponding note has been loaded, we can infer it is deleted.
 *
 * Note and branch deletions are corner cases and usually not needed.
 *
 * Backend has a similar cache called Becca
 */
class FrocaImpl implements Froca {
    initializedPromise: Promise<void>;

    notes!: Record<string, FNote>;
    branches!: Record<string, FBranch>;
    attributes!: Record<string, FAttribute>;
    attachments!: Record<string, FAttachment>;
    blobPromises!: Record<string, Promise<FBlob | null> | null>;
    private source: FrocaSource = SERVER_SOURCE;
    /** The load each note `getNotes()` asked for is waiting on, until it finishes. */
    #noteLoads = new Map<string, Promise<void>>();
    /** The last run of each saved search, by the ID of its note, until it has an answer. */
    private readonly searchRuns = new Map<string, SearchRun>();
    /** The notes `getNotes()` was asked for in the current task, which it loads in one request. */
    #queuedNoteIds: Set<string> | undefined;
    /** The load of {@link #queuedNoteIds}. */
    #queuedLoad: Promise<void> = Promise.resolve();

    constructor() {
        this.initializedPromise = this.loadInitialTree();
        this.#clear();
    }

    /** Reads what froca does not hold from `source` instead of the app's API. */
    setSource(source: FrocaSource) {
        this.source = source;
    }

    async loadInitialTree() {
        // Skip on the setup screen (!dbInitialized) and on the login / set-password pre-auth
        // screens (isPreAuthScreen) — otherwise this fires an unauthenticated GET /api/tree (#10589).
        if (!glob.dbInitialized || isPreAuthScreen()) return;

        const resp = await server.get<SubtreeResponse>("tree");
        // clear the cache only directly before adding new content which is important for e.g., switching to protected session
        this.#clear();
        this.addResp(resp);
    }

    /**
     * Replaces everything froca holds with the backend's current state: the initial tree, then
     * the notes froca held outside it, which open tabs and widgets can still refer to. Run it
     * through `reloadFroca()` in ws.ts, which keeps entity changes from applying meanwhile.
     */
    async reloadAll() {
        const allNoteIds = Object.keys(this.notes);

        await this.loadInitialTree();
        await this.reloadNotes(allNoteIds);
        noteAttributeCache.invalidate();
    }

    #clear() {
        this.notes = {};
        this.branches = {};
        this.attributes = {};
        this.attachments = {};
        this.blobPromises = {};
    }

    async loadSubTree(subTreeNoteId: string) {
        const resp = await server.get<SubtreeResponse>(`tree?subTreeNoteId=${subTreeNoteId}`);

        this.addResp(resp);

        return this.notes[subTreeNoteId];
    }

    addResp(resp: SubtreeResponse) {
        const noteRows = resp.notes;
        const branchRows = resp.branches;
        const attributeRows = resp.attributes;

        const noteIdsToSort = new Set<string>();

        for (const noteRow of noteRows) {
            const { noteId } = noteRow;

            const note = this.notes[noteId];

            if (note) {
                note.update(noteRow);

                // search note doesn't have child branches in the database and all the children are virtual branches
                if (note.type !== "search") {
                    for (const childNoteId of note.children) {
                        const childNote = this.notes[childNoteId];

                        if (childNote) {
                            childNote.parents = childNote.parents.filter((p) => p !== noteId);

                            delete this.branches[childNote.parentToBranch[noteId]];
                            delete childNote.parentToBranch[noteId];
                        }
                    }

                    note.children = [];
                    note.childToBranch = {};
                }

                // we want to remove all "real" branches (represented in the database) since those will be created
                // from branches argument but want to preserve all virtual ones from saved search
                note.parents = note.parents.filter((parentNoteId) => {
                    const parentNote = this.notes[parentNoteId];
                    const branch = this.branches[parentNote.childToBranch[noteId]];

                    if (!parentNote || !branch) {
                        return false;
                    }

                    if (branch.fromSearchNote) {
                        return true;
                    }

                    parentNote.children = parentNote.children.filter((p) => p !== noteId);

                    delete this.branches[parentNote.childToBranch[noteId]];
                    delete parentNote.childToBranch[noteId];

                    return false;
                });
            } else {
                this.notes[noteId] = new FNote(this, noteRow);
            }
        }

        for (const branchRow of branchRows) {
            const branch = new FBranch(this, branchRow);

            this.branches[branch.branchId] = branch;

            const childNote = this.notes[branch.noteId];

            if (childNote) {
                childNote.addParent(branch.parentNoteId, branch.branchId, false);
            }

            const parentNote = this.notes[branch.parentNoteId];

            if (parentNote) {
                parentNote.addChild(branch.noteId, branch.branchId, false);

                noteIdsToSort.add(parentNote.noteId);
            }
        }

        for (const attributeRow of attributeRows) {
            const { attributeId } = attributeRow;

            this.attributes[attributeId] = new FAttribute(this, attributeRow);

            const note = this.notes[attributeRow.noteId];

            if (note && !note.attributes.includes(attributeId)) {
                note.attributes.push(attributeId);
            }

            if (attributeRow.type === "relation") {
                const targetNote = this.notes[attributeRow.value];

                if (targetNote) {
                    if (!targetNote.targetRelations.includes(attributeId)) {
                        targetNote.targetRelations.push(attributeId);
                    }
                }
            }
        }

        // sort all of them at once, this avoids repeated sorts (#1480)
        for (const noteId of noteIdsToSort) {
            this.notes[noteId].sortChildren();
            this.notes[noteId].sortParents();
        }
    }

    async reloadNotes(noteIds: string[]) {
        if (noteIds.length === 0) {
            return;
        }

        noteIds = Array.from(new Set(noteIds)); // make noteIds unique

        const resp = await this.source.loadNotes(noteIds);

        this.addResp(resp);

        const { default: appContext } = await import("../components/app_context.js");
        appContext.triggerEvent("notesReloaded", { noteIds });
    }

    /**
     * Runs a saved search, and keeps its results as the children of the note. If it runs again
     * before the results arrive, both calls settle with those of the last one.
     */
    async loadSearchNote(noteId: string) {
        const note = await this.getNote(noteId);

        if (!note || note.type !== "search") {
            return;
        }

        const run: SearchRun = {};
        const previous = this.searchRuns.get(noteId);
        if (previous) previous.next = run;
        this.searchRuns.set(noteId, run);
        run.load = this.#runSearch(note, run);
        return run.load;
    }

    async #runSearch(searchNote: FNote, run: SearchRun): Promise<SearchOutcome> {
        const { noteId } = searchNote;
        const request = server.get<SearchNoteResponse>(`search-note/${noteId}`);
        await Promise.allSettled([ request ]);
        if (this.searchRuns.get(noteId) === run) this.searchRuns.delete(noteId);
        if (run.next) return run.next.load;

        const { searchResultNoteIds, highlightedTokens, highlightedTokenInfos, error } =
            await request;

        if (!Array.isArray(searchResultNoteIds)) {
            throw new Error(`Search note '${noteId}' failed: ${searchResultNoteIds}`);
        }

        // A reload of froca replaces the note, for example with its unlocked title.
        const note = this.notes[noteId] ?? searchNote;

        // reset all the virtual branches from old search results
        if (note.noteId in froca.notes) {
            froca.notes[note.noteId].children = [];
            froca.notes[note.noteId].childToBranch = {};
        }

        const branches: FBranchRow[] = [...note.getParentBranches(), ...note.getChildBranches()];

        for (const [ index, resultNoteId ] of searchResultNoteIds.entries()) {
            // branchId should be repeatable since sometimes we reload some notes without
            // rerendering the tree
            const branchId = `virt-${note.noteId}-${resultNoteId}`;
            branches.push({
                branchId,
                noteId: resultNoteId,
                parentNoteId: note.noteId,
                notePosition: (index + 1) * 10,
                // The server does not know whether a result is open in the tree.
                isExpanded: this.branches[branchId]?.isExpanded,
                fromSearchNote: true
            });
        }

        // update this note with standard (parent) branches + virtual (children) branches
        this.addResp({
            notes: [note],
            branches,
            attributes: []
        });

        froca.notes[note.noteId].searchResultsLoaded = true;
        froca.notes[note.noteId].highlightedTokens = highlightedTokens;
        froca.notes[note.noteId].highlightedTokenInfos = highlightedTokenInfos
            ?? highlightedTokens.map((token) => ({ token, type: "plain" as const }));

        // The tree and embedded collections also load search notes, so `SearchResult` needs telling.
        const { default: appContext } = await import("../components/app_context.js");
        appContext.triggerEvent("notesReloaded", { noteIds: [ note.noteId ] });

        return { error };
    }

    getNotesFromCache(noteIds: string[], silentNotFoundError = false): FNote[] {
        return noteIds
            .map((noteId) => {
                if (!this.notes[noteId] && !silentNotFoundError) {
                    console.trace(`Can't find note '${noteId}'`);

                    return null;
                }
                return this.notes[noteId];
            })
            .filter((note) => !!note) as FNote[];
    }

    async getNotes(noteIds: string[] | JQuery<string>, silentNotFoundError = false): Promise<FNote[]> {
        if (noteIds.length === 0) {
            return [];
        }

        noteIds = Array.from(new Set(noteIds)); // make unique
        let missingNoteIds = noteIds.filter((noteId) => !this.notes[noteId]);
        if (missingNoteIds.length) {
            // The initial tree holds most of what is asked for at startup, and replaces the cache
            // once it arrives, which would drop a note loaded in the meantime.
            await this.initializedPromise.catch(() => {});
            missingNoteIds = missingNoteIds.filter((noteId) => !this.notes[noteId]);
            await this.#loadMissingNotes(missingNoteIds);
        }

        return noteIds
            .map((noteId) => {
                if (!this.notes[noteId] && !silentNotFoundError) {
                    console.trace(`Can't find note '${noteId}'`);

                    return null;
                }
                return this.notes[noteId];
            })
            .filter((note) => !!note) as FNote[];
    }

    /**
     * Loads `noteIds`. A note whose load is under way waits for that load, and the notes asked for
     * in the same task go to `reloadNotes()` in one request.
     */
    async #loadMissingNotes(noteIds: string[]) {
        const loads = new Set<Promise<void>>();
        for (const noteId of noteIds) {
            const load = this.#noteLoads.get(noteId) ?? this.#queueNoteLoad(noteId);
            loads.add(load);
        }
        await Promise.all(loads);
    }

    /** Adds `noteId` to the request sent at the end of the current task, and returns its load. */
    #queueNoteLoad(noteId: string) {
        if (!this.#queuedNoteIds) {
            const queued = new Set<string>();
            this.#queuedNoteIds = queued;
            const load: Promise<void> = Promise.resolve()
                .then(() => {
                    this.#queuedNoteIds = undefined;
                    return this.reloadNotes([ ...queued ]);
                })
                .finally(() => {
                    for (const queuedNoteId of queued) {
                        this.#noteLoads.delete(queuedNoteId);
                    }
                });
            this.#queuedLoad = load;
        }

        this.#queuedNoteIds.add(noteId);
        this.#noteLoads.set(noteId, this.#queuedLoad);
        return this.#queuedLoad;
    }

    async noteExists(noteId: string): Promise<boolean> {
        const notes = await this.getNotes([noteId], true);

        return notes.length === 1;
    }

    async getNote(noteId: string, silentNotFoundError = false): Promise<FNote | null> {
        if (noteId === "none") {
            console.trace(`No 'none' note.`);
            return null;
        } else if (!noteId) {
            console.trace(`Falsy noteId '${noteId}', returning null.`);
            return null;
        }

        return (await this.getNotes([noteId], silentNotFoundError))[0] ?? null;
    }

    getNoteFromCache(noteId: string): FNote | undefined {
        if (!noteId) {
            throw new Error("Empty noteId");
        }

        return this.notes[noteId];
    }

    getBranches(branchIds: string[], silentNotFoundError = false): FBranch[] {
        return branchIds.map((branchId) => this.getBranch(branchId, silentNotFoundError)).filter((b) => !!b) as FBranch[];
    }

    getBranch(branchId: string, silentNotFoundError = false) {
        if (!(branchId in this.branches)) {
            if (!silentNotFoundError) {
                logError(`Not existing branch '${branchId}'`);
            }
        } else {
            return this.branches[branchId];
        }
    }

    async getBranchId(parentNoteId: string, childNoteId: string) {
        if (childNoteId === "root") {
            return "none_root";
        }

        const child = await this.getNote(childNoteId);

        if (!child) {
            logError(`Could not find branchId for parent '${parentNoteId}', child '${childNoteId}' since child does not exist`);

            return null;
        }

        return child.parentToBranch[parentNoteId];
    }

    async getAttachment(attachmentId: string, silentNotFoundError = false) {
        const attachment = this.attachments[attachmentId];
        if (attachment) {
            return attachment;
        }

        // load all attachments for the given note even if one is requested, don't load one by one
        let attachmentRows;
        try {
            attachmentRows = await this.source.getSiblingAttachments(attachmentId);
        } catch (e: any) {
            if (silentNotFoundError) {
                logInfo(`Attachment '${attachmentId}' not found, but silentNotFoundError is enabled: ${e.message}`);
                return null;
            }
            throw e;
        }

        const attachments = this.processAttachmentRows(attachmentRows);
        const owner = attachments.length ? attachments[0].getNote() : undefined;
        if (owner) {
            owner.attachments = attachments;
        }

        return this.attachments[attachmentId];
    }

    /** The attachment if `noteId` owns it, otherwise `null`. Loads the note first. */
    async getAttachmentOfNote(noteId: string, attachmentId: string) {
        if (!await this.getNote(noteId, true)) {
            return null;
        }

        const attachment = await this.getAttachment(attachmentId, true);
        return attachment?.ownerId === noteId ? attachment : null;
    }

    async getAttachmentsForNote(noteId: string) {
        const attachmentRows = await this.source.getAttachments(noteId);
        return this.processAttachmentRows(attachmentRows);
    }

    processAttachmentRows(attachmentRows: FAttachmentRow[]): FAttachment[] {
        return attachmentRows.map((attachmentRow) => {
            let attachment;

            if (attachmentRow.attachmentId in this.attachments) {
                attachment = this.attachments[attachmentRow.attachmentId];
                attachment.update(attachmentRow);
            } else {
                attachment = new FAttachment(this, attachmentRow);
                this.attachments[attachment.attachmentId] = attachment;
            }

            return attachment;
        });
    }

    searchNoteIds(query: string, ancestorNoteId: string) {
        return this.source.searchNoteIds(query, ancestorNoteId);
    }

    searchInSubtree(query: string, ancestorNoteId: string, includeArchived: boolean) {
        return this.source.searchInSubtree(query, ancestorNoteId, includeArchived);
    }

    lintSearch(searchString: string) {
        return this.source.lintSearch(searchString);
    }

    getAttributeNames(type: "label" | "relation", query: string) {
        return this.source.getAttributeNames(type, query);
    }

    getNoteMap(mapRootNoteId: string, mapType: "rootLinks" | "link" | "tree", filters: NoteMapFilters) {
        return this.source.getNoteMap(mapRootNoteId, mapType, filters);
    }

    getRelationMap(relationMapNoteId: string, noteIds: string[]) {
        return this.source.getRelationMap(relationMapNoteId, noteIds);
    }

    getScriptBundle(noteId: string) {
        return this.source.getScriptBundle(noteId);
    }

    saveAttachment(noteId: string, attachment: SavedAttachment) {
        return this.source.saveAttachment(noteId, attachment);
    }

    removeAttachment(attachmentId: string) {
        return this.source.removeAttachment(attachmentId);
    }

    async getBlob(entityType: string, entityId: string): Promise<FBlob | null> {
        // I'm not sure why we're not using blobIds directly, it would save us this composite key ...
        // perhaps one benefit is that we're always requesting the latest blob, not relying on perhaps faulty/slow
        // websocket update?
        const key = `${entityType}-${entityId}`;

        if (!this.blobPromises[key]) {
            this.blobPromises[key] = this.source
                .getBlob(entityType, entityId)
                .then((row) => new FBlob(row))
                .catch((e) => {
                    console.error(`Cannot get blob for ${entityType} '${entityId}'`, e);
                    return null;
                });

            // we don't want to keep large payloads forever in memory, so we clean that up quite quickly
            // this cache is more meant to share the data between different components within one business transaction (e.g. loading of the note into the tab context and all the components)
            // if the blob is updated within the cache lifetime, it should be invalidated by froca_updater
            this.blobPromises[key]?.then(() => setTimeout(() => (this.blobPromises[key] = null), 1000));
        }

        return await this.blobPromises[key];
    }
}

/** Reads from the app's API. */
const SERVER_SOURCE: FrocaSource = {
    loadNotes: (noteIds) => server.post<SubtreeResponse>("tree/load", { noteIds }),
    getSiblingAttachments: (attachmentId) =>
        server.getWithSilentNotFound<FAttachmentRow[]>(`attachments/${attachmentId}/all`),
    getAttachments: (noteId) => server.get<FAttachmentRow[]>(`notes/${noteId}/attachments`),
    getBlob: (entityType, entityId) =>
        server.getWithSilentNotFound<FBlobRow>(`${entityType}/${entityId}/blob`),
    searchNoteIds: async (query) => {
        const { default: search } = await import("./search.js");
        return await search.searchForNoteIds(query);
    },
    searchInSubtree: (query, ancestorNoteId, includeArchived) =>
        server.get<SearchWithTokensResponse>(
            `search?searchString=${encodeURIComponent(query)}`
            + `&ancestorNoteId=${encodeURIComponent(ancestorNoteId)}&includeTokens=true`
            + `&includeArchivedNotes=${includeArchived}`),
    lintSearch: (searchString) => server.post<SearchLintResponse>("search/lint", { searchString }),
    getAttributeNames: (type, query) =>
        server.get<string[]>(`attribute-names/?type=${type}&query=${encodeURIComponent(query)}`),
    getNoteMap: (mapRootNoteId, mapType, filters) =>
        server.post<NoteMapPostResponse>(`note-map/${mapRootNoteId}/${mapType}`, filters),
    getRelationMap: (relationMapNoteId, noteIds) =>
        server.post<RelationMapPostResponse>("relation-map", { noteIds, relationMapNoteId }),
    getScriptBundle: (noteId) => server.postWithSilentInternalServerError<Bundle>(`script/bundle/${noteId}`),
    saveAttachment: async (noteId, attachment) => {
        await server.post(`notes/${noteId}/attachments?matchBy=title`, attachment);
    },
    removeAttachment: async (attachmentId) => {
        await server.remove(`attachments/${attachmentId}`);
    }
};

const froca = reuseAcrossHotReloads(import.meta.hot, () => new FrocaImpl());

export default froca;
