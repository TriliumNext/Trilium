import BAttribute from "../../becca/entities/battribute";
import BNote from "../../becca/entities/bnote";
import becca from "../../becca/becca";
import {
    type BacklinkCountResponse, type BacklinksResponse, type NoteMapNote, toLinkMapDepth
} from "@triliumnext/commons";
import type { Request } from "../../http_interface";

import { findExcerpts, findLlmChatExcerpts, findMindMapExcerpts } from "../../services/backlink_excerpts";

export interface TreeLink {
    sourceNoteId: string;
    targetNoteId: string;
}

/**
 * Counts the descendants of each note, of which only those `isCounted` accepts: a note it refuses
 * is left out together with everything under it.
 */
function buildDescendantCountMap(noteIdsToCount: string[], isCounted: (noteId: string) => boolean) {
    /* v8 ignore next 3 -- defensive guard: callers always pass a real array (noteIdsArray / Array.from(noteIds)) */
    if (!Array.isArray(noteIdsToCount)) {
        throw new Error("noteIdsToCount: type error");
    }

    const noteIdToCountMap: Record<string, number> = Object.create(null);

    function getCount(noteId: string): number {
        if (!(noteId in noteIdToCountMap)) {
            const note = becca.getNote(noteId);
            /* v8 ignore next 3 -- defensive guard: noteIds come from real notes / their resolved children */
            if (!note) {
                return 0;
            }

            const hiddenImageNoteIds = note.getRelations("imageLink").map((rel) => rel.value);
            const children = note.children.filter((child) => isCounted(child.noteId));
            const nonHiddenNoteIds = children
                .map((child) => child.noteId)
                .filter((childNoteId) => !hiddenImageNoteIds.includes(childNoteId));

            noteIdToCountMap[noteId] = nonHiddenNoteIds.length;

            for (const child of children) {
                noteIdToCountMap[noteId] += getCount(child.noteId);
            }
        }

        return noteIdToCountMap[noteId];
    }
    noteIdsToCount.forEach((noteId) => {
        getCount(noteId);
    });

    return noteIdToCountMap;
}

/** The relations a note map draws or leaves out, by name. */
interface RelationFilters {
    excludeRelations: string[];
    /** The only relations drawn, or all of them when empty. */
    includeRelations: string[];
}

function getLinkMap(req: Request<{ noteId: string }>) {
    return buildLinkMap(becca.getNoteOrThrow(req.params.noteId), toRelationFilters(req.body));
}

function getRootLinksMap(req: Request<{ noteId: string }>) {
    return buildRootLinksMap(becca.getNoteOrThrow(req.params.noteId), {
        ...toRelationFilters(req.body),
        depth: toLinkMapDepth(req.body.depth)
    });
}

function toRelationFilters(body: Record<string, unknown>): RelationFilters {
    const toNames = (data: unknown) => (data instanceof Array ? data.map(String) : []);
    return {
        excludeRelations: toNames(body.excludeRelations),
        includeRelations: toNames(body.includeRelations)
    };
}

/**
 * Returns the link map of `mapRootNote`: the notes of its subtree, or a search note's results, and
 * the relations between them that `filters` draw.
 */
export function buildLinkMap(
    mapRootNote: BNote,
    filters: RelationFilters,
    isCounted: (noteId: string) => boolean = () => true
) {
    // if the map root itself has "excludeFromNoteMap" attribute (journal typically) then there wouldn't be anything
    // to display, so we'll just ignore it
    const ignoreExcludeFromNoteMap = mapRootNote.isLabelTruthy("excludeFromNoteMap");
    // a subtree walk skips an archived note along with everything below it — the map root included,
    // which left an archived note out of its own map, and its relations dropped with it (a link needs
    // both of its ends in the map). Someone reading an archived note is already looking at the
    // archive, so there we keep the archived notes instead of hiding them.
    const includeArchived = mapRootNote.isArchived;
    let unfilteredNotes;

    if (mapRootNote.type === "search") {
        // for search notes, we want to consider the direct search results only without the descendants
        unfilteredNotes = mapRootNote.getSearchResultNotes();
    } else {
        unfilteredNotes = mapRootNote.getSubtree({
            includeArchived,
            resolveSearch: true,
            includeHidden: mapRootNote.isInHiddenSubtree()
        }).notes;
    }

    const noteIds = new Set<string>(unfilteredNotes.filter((note) => ignoreExcludeFromNoteMap || !note.isLabelTruthy("excludeFromNoteMap")).map((note) => note.noteId));

    if (mapRootNote.type === "search") {
        noteIds.delete(mapRootNote.noteId);
    }

    return buildMapOfNotes(noteIds, filters, isCounted);
}

/**
 * Returns the link map of `note`: the note and the notes within `filters.depth` of the
 * relations that `filters` draw, followed in either direction, and the relations between them.
 * The descendant counts include only the notes `isCounted` accepts.
 */
export function buildRootLinksMap(
    note: BNote,
    filters: RelationFilters & { depth: number },
    isCounted: (noteId: string) => boolean = () => true
) {
    const noteIds = new Set([ note.noteId, ...getNeighbors(note, filters) ]);
    return buildMapOfNotes(noteIds, filters, isCounted);
}

/** Returns the notes of `noteIds` and the relations between them that `filters` draw. */
function buildMapOfNotes(noteIds: Set<string>, filters: RelationFilters, isCounted: (noteId: string) => boolean) {
    const noteIdsArray = Array.from(noteIds);

    const notes: NoteMapNote[] = noteIdsArray.map((noteId) => {
        const note = becca.getNoteOrThrow(noteId);

        return [ note.noteId, note.getTitleOrProtected(), note.type, note.getLabelValue("color"), note.getIcon() ];
    });

    const links = Object.values(becca.attributes)
        .filter((rel) => {
            if (rel.type !== "relation" || !noteIds.has(rel.noteId) || !noteIds.has(rel.value)) {
                return false;
            }
            return isDrawnRelation(rel, filters);
        })
        .map((rel) => ({
            id: `${rel.noteId}-${rel.name}-${rel.value}`,
            sourceNoteId: rel.noteId,
            targetNoteId: rel.value,
            name: rel.name
        }));

    return {
        notes,
        noteIdToDescendantCountMap: buildDescendantCountMap(noteIdsArray, isCounted),
        links
    };
}

/**
 * Whether a link map draws `rel`. An `imageLink` from a note to its own child is the child's image
 * embedded in the note, which the tree already shows.
 */
function isDrawnRelation(rel: BAttribute, { excludeRelations, includeRelations }: RelationFilters) {
    if (rel.name === "relationMapLink" || rel.name === "template" || rel.name === "inherit") {
        return false;
    } else if (rel.name === "imageLink") {
        const parentNote = becca.getNote(rel.noteId);
        /* v8 ignore next 3 -- defensive guard: rel.noteId is already constrained to noteIds (existing notes) */
        if (!parentNote) {
            return false;
        }

        if (parentNote.getChildNotes().some((childNote) => childNote.noteId === rel.value)) {
            return false;
        }
    }

    if (includeRelations.length !== 0 && !includeRelations.includes(rel.name)) {
        return false;
    }
    return !excludeRelations.includes(rel.name);
}

/**
 * Returns the notes within `filters.depth` relations of `note`, followed in either direction, each
 * once, through the relations `filters` draw. A note with `#excludeFromNoteMap` is left out, and the
 * walk does not continue through it.
 */
function getNeighbors(note: BNote, filters: RelationFilters & { depth: number }): string[] {
    const visited = new Set<string>([ note.noteId ]);
    let frontier = [ note ];

    for (let level = 0; level < filters.depth && frontier.length > 0; level++) {
        const next: BNote[] = [];

        for (const current of frontier) {
            const forward = current.getRelations()
                .map((relation) => [ relation, relation.getTargetNote() ] as const);
            const backward = current.getTargetRelations()
                .map((relation) => [ relation, relation.getNote() ] as const);

            for (const [ relation, neighbor ] of [ ...forward, ...backward ]) {
                if (IGNORED_NEIGHBOR_RELATIONS.has(relation.name) || !neighbor || visited.has(neighbor.noteId)
                    || neighbor.isLabelTruthy("excludeFromNoteMap") || !isDrawnRelation(relation, filters)) {
                    continue;
                }

                visited.add(neighbor.noteId);
                next.push(neighbor);
            }
        }

        frontier = next;
    }

    visited.delete(note.noteId);
    return [ ...visited ];
}

const IGNORED_NEIGHBOR_RELATIONS = new Set([ "relationMapLink", "template", "inherit", "image", "ancestor" ]);

function getTreeMap(req: Request<{ noteId: string }>) {
    return buildTreeMap(becca.getNoteOrThrow(req.params.noteId));
}

/** Returns the notes of the subtree of `mapRootNote` and the branches between them. */
export function buildTreeMap(mapRootNote: BNote, isCounted: (noteId: string) => boolean = () => true) {
    // if the map root itself has "excludeFromNoteMap" (journal typically) then there wouldn't be anything to display,
    // so we'll just ignore it
    const ignoreExcludeFromNoteMap = mapRootNote.isLabelTruthy("excludeFromNoteMap");
    // the map of an archived note keeps the archived notes — see getLinkMap
    const subtree = mapRootNote.getSubtree({
        includeArchived: mapRootNote.isArchived,
        resolveSearch: true,
        includeHidden: mapRootNote.isInHiddenSubtree()
    });

    const notes = subtree.notes
        .filter((note) => ignoreExcludeFromNoteMap || !note.isLabelTruthy("excludeFromNoteMap"))
        .filter((note) => {
            if (note.type !== "image" || note.getChildNotes().length > 0) {
                return true;
            }

            const imageLinkRelation = note.getTargetRelations().find((rel) => rel.name === "imageLink");

            if (!imageLinkRelation) {
                return true;
            }

            return !note.getParentNotes().find((parentNote) => parentNote.noteId === imageLinkRelation.noteId);
        })
        .map((note): NoteMapNote => [ note.noteId, note.getTitleOrProtected(), note.type, note.getLabelValue("color"), note.getIcon() ]);

    const noteIds = new Set<string>();
    notes.forEach(([noteId]) => noteId && noteIds.add(noteId));

    const links: TreeLink[] = [];

    for (const { parentNoteId, childNoteId } of subtree.relationships) {
        if (!noteIds.has(parentNoteId) || !noteIds.has(childNoteId)) {
            continue;
        }

        links.push({
            sourceNoteId: parentNoteId,
            targetNoteId: childNoteId
        });
    }

    const noteIdToDescendantCountMap = buildDescendantCountMap(Array.from(noteIds), isCounted);

    updateDescendantCountMapForSearch(noteIdToDescendantCountMap, subtree.relationships);

    return {
        notes,
        noteIdToDescendantCountMap,
        links
    };
}

function updateDescendantCountMapForSearch(noteIdToDescendantCountMap: Record<string, number>, relationships: { parentNoteId: string; childNoteId: string }[]) {
    for (const { parentNoteId, childNoteId } of relationships) {
        const parentNote = becca.notes[parentNoteId];
        if (!parentNote || parentNote.type !== "search") {
            continue;
        }

        noteIdToDescendantCountMap[parentNote.noteId] = noteIdToDescendantCountMap[parentNoteId] || 0;
        noteIdToDescendantCountMap[parentNote.noteId] += noteIdToDescendantCountMap[childNoteId] || 1;
    }
}

function getFilteredBacklinks(note: BNote): BAttribute[] {
    return (
        note
            .getTargetRelations()
            // search notes have "ancestor" relations which are not interesting
            .filter((relation) => !!relation.getNote() && relation.getNote().type !== "search")
    );
}

function getBacklinks(req: Request<{ noteId: string }>): BacklinksResponse {
    const { noteId } = req.params;
    const note = becca.getNoteOrThrow(noteId);

    let backlinksWithExcerptCount = 0;

    return getFilteredBacklinks(note).map((backlink) => {
        const sourceNote = backlink.note;
        const supportsExcerpts = sourceNote.type === "text" || sourceNote.type === "llmChat" || sourceNote.type === "mindMap";

        if (!supportsExcerpts || backlinksWithExcerptCount > 50) {
            return {
                noteId: sourceNote.noteId,
                relationName: backlink.name
            } satisfies BacklinksResponse[number];
        }

        backlinksWithExcerptCount++;

        const excerpts = findSourceExcerpts(sourceNote, noteId);

        // A chat that references the note only through tool calls has no quotable prose, and a map
        // whose link sits somewhere its nodes are not has no node to quote; name the relation
        // instead, as for other excerpt-less sources.
        if (sourceNote.type !== "text" && excerpts.length === 0) {
            return {
                noteId: sourceNote.noteId,
                relationName: backlink.name
            } satisfies BacklinksResponse[number];
        }

        return {
            noteId: sourceNote.noteId,
            excerpts
        } satisfies BacklinksResponse[number];
    });
}

/** Quotes what surrounds a link, in the terms the note holding it is written in. */
function findSourceExcerpts(sourceNote: BNote, referencedNoteId: string): string[] {
    const content = sourceNote.getContent().toString();

    switch (sourceNote.type) {
        case "llmChat":
            return findLlmChatExcerpts(content, referencedNoteId);
        case "mindMap":
            return findMindMapExcerpts(content, referencedNoteId);
        default:
            return findExcerpts(content, referencedNoteId);
    }
}

function getBacklinkCount(req: Request<{ noteId: string }>): BacklinkCountResponse {
    const { noteId } = req.params;

    const note = becca.getNoteOrThrow(noteId);

    return {
        count: getFilteredBacklinks(note).length
    } satisfies BacklinkCountResponse;
}

export default {
    getLinkMap,
    getRootLinksMap,
    getTreeMap,
    getBacklinks,
    getBacklinkCount
};
