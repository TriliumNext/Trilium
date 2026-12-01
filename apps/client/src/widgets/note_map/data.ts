import { NoteMapLink, NoteMapPostResponse } from "@triliumnext/commons";
import { LinkObject, NodeObject } from "force-graph";

import froca from "../../services/froca";
import type { NoteMapFilters } from "../../services/froca-interface";
import type { MapType } from "./utils";

/** How much larger the map root is drawn than its links or descendants alone would make it. */
const ROOT_SIZE_SCALE = 1.5;
/** The smallest size of the map root: twice that of a note nothing points at. */
const ROOT_MIN_SIZE = 8;

interface GroupedLink {
    id: string;
    sourceNoteId: string;
    targetNoteId: string;
    names: string[];
}

export interface NoteMapNodeObject extends NodeObject {
    id: string;
    name: string;
    type: string;
    /** What the note asks to be drawn in through its `color` label, if it asks at all. */
    color: string | null;
    /** The note's icon, as the classes it is drawn with everywhere else (e.g. `tn-icon bx bx-file`). */
    icon: string;
}

export interface NoteMapLinkObject extends LinkObject<NoteMapNodeObject> {
    id: string;
    name: string;
    x?: number;
    y?: number;
}

export interface NotesAndRelationsData {
    nodes: NoteMapNodeObject[];
    links: {
        id: string;
        source: string | NoteMapNodeObject;
        target: string | NoteMapNodeObject;
        name: string;
    }[];
    noteIdToSizeMap: Record<string, number>;
}

/**
 * Loads the `mapType` view of the note map of `mapRootNoteId`. Only the link map follows
 * `filters.depth`; the other views draw the subtree and are asked without it.
 */
export async function loadNotesAndRelations(
    mapRootNoteId: string, filters: NoteMapFilters, mapType: MapType
): Promise<NotesAndRelationsData> {
    const { depth, ...relationFilters } = filters;
    const resp = await froca.getNoteMap(
        mapRootNoteId, mapType, mapType === "rootLinks" ? { ...relationFilters, depth } : relationFilters);

    const noteIdToSizeMap = calculateNodeSizes(resp, mapType === "tree" ? "tree" : "link", mapRootNoteId);
    const links = getGroupedLinks(resp.links);
    const nodes = resp.notes.map(([noteId, title, type, color, icon]) => ({
        id: noteId,
        name: title,
        type,
        color,
        icon
    }));

    return {
        noteIdToSizeMap,
        nodes,
        links: links.map((link) => ({
            id: `${link.sourceNoteId}-${link.targetNoteId}`,
            source: link.sourceNoteId,
            target: link.targetNoteId,
            name: link.names.join(", ")
        }))
    };
}

function calculateNodeSizes(resp: NoteMapPostResponse, mapType: "tree" | "link", mapRootNoteId: string) {
    const noteIdToSizeMap: Record<string, number> = {};

    if (mapType === "tree") {
        const { noteIdToDescendantCountMap } = resp;

        for (const noteId in noteIdToDescendantCountMap) {
            noteIdToSizeMap[noteId] = 4;

            const count = noteIdToDescendantCountMap[noteId];

            if (count > 0) {
                noteIdToSizeMap[noteId] += 1 + Math.round(Math.log(count) / Math.log(1.5));
            }
        }
    } else if (mapType === "link") {
        const noteIdToLinkCount: Record<string, number> = {};

        for (const link of resp.links) {
            noteIdToLinkCount[link.targetNoteId] = 1 + (noteIdToLinkCount[link.targetNoteId] || 0);
        }

        for (const [noteId] of resp.notes) {
            noteIdToSizeMap[noteId] = 4;

            if (noteId in noteIdToLinkCount) {
                noteIdToSizeMap[noteId] += Math.min(Math.pow(noteIdToLinkCount[noteId], 0.5), 15);
            }
        }
    }

    const rootSize = noteIdToSizeMap[mapRootNoteId];
    if (rootSize !== undefined) {
        noteIdToSizeMap[mapRootNoteId] = Math.max(ROOT_MIN_SIZE, rootSize * ROOT_SIZE_SCALE);
    }

    return noteIdToSizeMap;
}

function getGroupedLinks(links: NoteMapLink[]): GroupedLink[] {
    const linksGroupedBySourceTarget: Record<string, GroupedLink> = {};

    for (const link of links) {
        const key = `${link.sourceNoteId}-${link.targetNoteId}`;

        if (key in linksGroupedBySourceTarget) {
            if (!linksGroupedBySourceTarget[key].names.includes(link.name)) {
                linksGroupedBySourceTarget[key].names.push(link.name);
            }
        } else {
            linksGroupedBySourceTarget[key] = {
                id: key,
                sourceNoteId: link.sourceNoteId,
                targetNoteId: link.targetNoteId,
                names: [link.name]
            };
        }
    }

    return Object.values(linksGroupedBySourceTarget);
}
