import { z } from "zod";

import type BNote from "../../../becca/entities/bnote.js";
import { getLlmNote, saveLlmRevision, scanWrittenContent } from "./helpers.js";
import { getStructuredNoteAdapter } from "./structured_note_adapter.js";
import { defineTools } from "./tool_registry.js";

const dataObject = z.record(z.string(), z.unknown());

export const noteDataTools = defineTools({
    read_note_data: {
        description: "Read structured data from a note without returning its entire raw content. Load the skill for the note's type first (spreadsheets for spreadsheet notes) to learn the query format. Returns the requested data and its blobId.",
        inputSchema: z.object({
            noteId: z.string().min(1),
            query: dataObject.describe("A query defined by the note type's skill")
        }),
        execute: ({ noteId, query }: { noteId: string; query: unknown }) => {
            const note = getLlmNote(noteId);
            if (!note) return { error: "Note not found" };
            if (!note.isContentAvailable()) return { error: "Note is protected and cannot be read" };
            const adapter = getStructuredNoteAdapter(note.type);
            if (!adapter) return { error: "Note type does not support structured data tools" };
            try {
                const result = adapter.read(query, () => loadText(note));
                return { ...result, noteId: note.noteId, title: note.getTitleOrProtected(), blobId: note.blobId };
            } catch (error) {
                return { error: error instanceof Error ? error.message : adapter.invalidDataMessage };
            }
        }
    },
    edit_note_data: {
        description: "Edit structured note data using the operations described by the skill for its note type. Load that skill first. Supply the blobId returned by read_note_data or the last edit; an outdated version is refused. All operations succeed together or no change is saved.",
        inputSchema: z.object({
            noteId: z.string().min(1),
            expectedBlobId: z.string().min(1),
            operations: z.array(dataObject).min(1).describe("Operations defined by the note type's skill, applied in order")
        }),
        mutates: true,
        execute: ({ noteId, expectedBlobId, operations }: {
            noteId: string; expectedBlobId: string; operations: unknown[];
        }) => {
            const note = getLlmNote(noteId);
            if (!note) return { error: "Note not found" };
            if (!note.isContentAvailable()) return { error: "Note is protected and cannot be modified" };
            const adapter = getStructuredNoteAdapter(note.type);
            if (!adapter) return { error: "Note type does not support structured data tools" };
            const stale = getStaleBlobError(note, expectedBlobId);
            if (stale) return { error: stale };
            let edit: ReturnType<typeof adapter.edit>;
            try {
                edit = adapter.edit(operations, () => loadText(note));
            } catch (error) {
                return { error: error instanceof Error ? error.message : adapter.invalidDataMessage };
            }
            saveLlmRevision(note);
            note.setContent(edit.content);
            scanWrittenContent(note);
            return { ...edit.result, noteId: note.noteId, blobId: note.blobId };
        }
    }
});

/** A content-hash based optimistic concurrency check, reusable by other note editors. */
export function getStaleBlobError(note: Pick<BNote, "blobId">, expectedBlobId: string): string | null {
    return note.blobId === expectedBlobId ? null
        : "Stale expectedBlobId: the note changed since it was read. Read it again to get its current blobId and retry.";
}

function loadText(note: BNote): string {
    const content = note.getContent();
    if (typeof content !== "string") {
        throw new Error("Structured note content must be JSON text");
    }
    return content;
}
