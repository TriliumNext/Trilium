/**
 * LLM tools for note operations (search, read, create, update, append).
 */

import becca from "../../../becca/becca.js";
import markdownImport from "../../../services/import/markdown.js";
import noteTypesService from "../../../services/note_types.js";
import noteService from "../../../services/notes.js";
import searchService from "../../../services/search/services/search.js";
import SearchContext from "../../../services/search/search_context.js";
import TaskContext from "../../../services/task_context.js";
import { getSystemLaunchBarNoteId } from "@triliumnext/commons";
import { z } from "zod";
import { getStructuredNoteAdapter } from "./structured_note_adapter.js";

import { applyTextEdits, getContentPreview, getLlmNote, getLlmParentNotes, getNoteContentForLlm, getNoteMeta, getSvgImageError, isExcludedFromLlm, LLM_NOTE_TYPES, PROTECTED_SYSTEM_NOTES, saveLlmRevision, scanWrittenContent, setNoteContentFromLlm, SVG_MIME, TOOL_LIMITS } from "./helpers.js";
import { defineTools } from "./tool_registry.js";

export const noteTools = defineTools({
    search_notes: {
        description: [
            "Search for notes in the user's knowledge base using Trilium search syntax.",
            "For complex queries (boolean logic, relations, regex, ordering), load the 'search_syntax' skill first via load_skill.",
            "Common patterns:",
            "- Full-text: 'rings tolkien' (notes containing both words)",
            "- By label: '#book', '#status = done', '#year >= 2000'",
            "- By type: 'note.type = code'",
            "- By relation: '~author', '~author.title *= Tolkien'",
            "- Combined: 'tolkien #book' (full-text + label filter)",
            "- Negation: '#!archived' (notes WITHOUT label)"
        ].join(" "),
        inputSchema: z.object({
            query: z.string().describe("Search query in Trilium search syntax"),
            fastSearch: z.boolean().optional().describe("If true, skip content search (only titles and attributes). Faster for large databases."),
            includeArchivedNotes: z.boolean().optional().describe("If true, include archived notes in results."),
            ancestorNoteId: z.string().optional().describe("Limit search to a subtree rooted at this note ID."),
            limit: z.number().optional().describe("Maximum number of results to return. Defaults to 10.")
        }),
        execute: ({ query, fastSearch, includeArchivedNotes, ancestorNoteId, limit = 10 }) => {
            const searchContext = new SearchContext({
                fastSearch,
                includeArchivedNotes,
                ancestorNoteId
            });
            const results = searchService.findResultsWithQuery(query, searchContext)
                .filter((sr) => becca.notes[sr.noteId] && !isExcludedFromLlm(becca.notes[sr.noteId]));

            const notes = results.slice(0, limit).map(sr => {
                const note = becca.notes[sr.noteId];
                const parentNote = getLlmParentNotes(note).at(0);
                return {
                    noteId: note.noteId,
                    title: note.getTitleOrProtected(),
                    type: note.type,
                    parentTitle: parentNote?.getTitleOrProtected() ?? null,
                    contentPreview: getContentPreview(note)
                };
            });

            return {
                totalResults: results.length,
                results: notes
            };
        }
    },

    get_note: {
        description: "Get a note's metadata by its ID. Returns title, type, mime, dates, parent/child relationships, attributes, and a short content preview. Use get_note_content for ordinary notes or read_note_data for structured notes.",
        inputSchema: z.object({
            noteId: z.string().describe("The ID of the note to retrieve")
        }),
        execute: ({ noteId }) => {
            const note = getLlmNote(noteId);
            if (!note) {
                return { error: "Note not found" };
            }

            return getNoteMeta(note, TOOL_LIMITS);
        }
    },

    get_note_content: {
        description: "Read the full content of a note by its ID. Use search_notes first to find relevant note IDs. Text notes are returned as Markdown. To-do lists with states that lack a Markdown symbol are kept as HTML (data-trilium-task-state). Structured notes return guidance to use read_note_data.",
        inputSchema: z.object({
            noteId: z.string().describe("The ID of the note to read")
        }),
        execute: ({ noteId }) => {
            const note = getLlmNote(noteId);
            if (!note) {
                return { error: "Note not found" };
            }
            if (!note.isContentAvailable()) {
                return { error: "Note is protected" };
            }

            return {
                noteId: note.noteId,
                content: getNoteContentForLlm(note)
            };
        }
    },

    set_note_content: {
        description: [
            "Replace the ENTIRE content of a note. Only use this for a full rewrite or for rich-text ('text') notes.",
            "For small or localized changes to a non-text note, prefer edit_note_content — resending the whole note wastes tokens.",
            "For text notes, provide Markdown content. For structured notes use edit_note_data.",
            "To change a note's type (e.g. text to code) or a code note's language, pass type and/or mime (same values as create_note) along with the content rewritten for the new type — for text to code, only the code itself.",
            "Returns the resulting content; do not call get_note_content afterwards to verify."
        ].join(" "),
        inputSchema: z.object({
            noteId: z.string().describe("The ID of the note to update"),
            content: z.string().describe("The new content for the note (Markdown for text notes, plain text for code notes)"),
            type: z.enum(LLM_NOTE_TYPES).optional().describe("New note type. Omit to keep the current type."),
            mime: z.string().optional().describe("New MIME type, REQUIRED when changing a note to code (e.g. 'text/x-python'). Omit to keep a code note's current mime.")
        }),
        mutates: true,
        execute: ({ noteId, content, type, mime }) => {
            const note = getLlmNote(noteId);
            if (!note) {
                return { error: "Note not found" };
            }
            if (!note.isContentAvailable()) {
                return { error: "Note is protected and cannot be modified" };
            }
            if (getStructuredNoteAdapter(note.type)) {
                return { error: "Use edit_note_data to modify structured notes" };
            }
            if (!note.hasStringContent()) {
                return { error: `Cannot update content for note type: ${note.type}` };
            }

            const newType = type ?? note.type;
            if (getStructuredNoteAdapter(newType)) {
                return { error: "Use create_note and edit_note_data for structured notes" };
            }
            const typeChanged = newType !== note.type;
            let newMime = mime ?? note.mime;
            if (typeChanged && !mime) {
                newMime = newType === "image" ? SVG_MIME
                    : newType === "code" ? ""
                        : noteTypesService.getDefaultMimeForNoteType(newType);
            }
            if (!newMime) {
                return { error: "mime is required when changing a note to code" };
            }
            const svgError = newType === "image" ? getSvgImageError(newMime, content) : undefined;
            if (svgError) {
                return { error: svgError };
            }
            const mimeChanged = newMime !== note.mime;

            saveLlmRevision(note);
            if (typeChanged || mimeChanged) {
                note.type = newType;
                note.mime = newMime;
                note.save();
            }
            setNoteContentFromLlm(note, content);
            scanWrittenContent(note);
            return {
                success: true,
                noteId: note.noteId,
                title: note.getTitleOrProtected(),
                ...(typeChanged || mimeChanged ? { type: note.type, mime: note.mime } : {}),
                content: getNoteContentForLlm(note)
            };
        }
    },

    append_to_note: {
        description: "Append content to the end of an existing non-structured note. For text notes, provide Markdown content. Returns the resulting (combined) content; do not call get_note_content afterwards to verify.",
        inputSchema: z.object({
            noteId: z.string().describe("The ID of the note to append to"),
            content: z.string().describe("The content to append (Markdown for text notes, plain text for code notes)")
        }),
        mutates: true,
        additive: true,
        execute: ({ noteId, content }) => {
            const note = getLlmNote(noteId);
            if (!note) {
                return { error: "Note not found" };
            }
            if (!note.isContentAvailable()) {
                return { error: "Note is protected and cannot be modified" };
            }
            if (getStructuredNoteAdapter(note.type)) {
                return { error: "Use edit_note_data to modify structured notes" };
            }
            if (!note.hasStringContent()) {
                return { error: `Cannot update content for note type: ${note.type}` };
            }
            if (note.type === "image") {
                return { error: "Cannot append to an SVG image; use edit_note_content or set_note_content instead." };
            }

            const existingContent = note.getContent();
            if (typeof existingContent !== "string") {
                return { error: "Note has binary content" };
            }

            let newContent: string;
            if (note.type === "text") {
                const htmlToAppend = markdownImport.renderToHtml(content, note.getTitleOrProtected());
                newContent = existingContent + htmlToAppend;
            } else {
                newContent = existingContent + (existingContent.endsWith("\n") ? "" : "\n") + content;
            }

            saveLlmRevision(note);
            note.setContent(newContent);
            scanWrittenContent(note);
            return {
                success: true,
                noteId: note.noteId,
                title: note.getTitleOrProtected(),
                content: getNoteContentForLlm(note)
            };
        }
    },

    edit_note_content: {
        description: [
            "Make targeted edits to a note by replacing exact text snippets, without",
            "resending the whole note. Prefer this over set_note_content for small",
            "changes to large notes — it is far cheaper. Each edit's oldText must appear",
            "exactly once in the note; include surrounding context to make it unique.",
            "Multiple edits are applied in order. Does not support rich-text ('text')",
            "notes — use set_note_content for those. Use edit_note_data for structured notes.",
            "Returns the resulting content with all edits applied; do not call",
            "get_note_content afterwards to verify."
        ].join(" "),
        inputSchema: z.object({
            noteId: z.string().describe("The ID of the note to edit"),
            edits: z
                .array(
                    z.object({
                        oldText: z.string().describe("The exact text to find and replace. Must be unique within the note."),
                        newText: z.string().describe("The replacement text.")
                    })
                )
                .min(1)
                .describe("One or more find-and-replace edits, applied in order.")
        }),
        mutates: true,
        execute: ({ noteId, edits }) => {
            const note = getLlmNote(noteId);
            if (!note) {
                return { error: "Note not found" };
            }
            if (!note.isContentAvailable()) {
                return { error: "Note is protected and cannot be modified" };
            }
            if (getStructuredNoteAdapter(note.type)) {
                return { error: "Use edit_note_data to modify structured notes" };
            }
            if (!note.hasStringContent()) {
                return { error: `Cannot edit content for note type: ${note.type}` };
            }
            if (note.type === "text") {
                return { error: "edit_note_content does not support rich-text notes. Use set_note_content instead." };
            }

            const existingContent = note.getContent();
            if (typeof existingContent !== "string") {
                return { error: "Note has binary content" };
            }

            const result = applyTextEdits(existingContent, edits);
            if (!result.ok) {
                return { error: result.error };
            }
            const svgError = note.type === "image" ? getSvgImageError(note.mime, result.content) : undefined;
            if (svgError) {
                return { error: svgError };
            }

            saveLlmRevision(note);
            note.setContent(result.content);
            scanWrittenContent(note);
            return {
                success: true,
                noteId: note.noteId,
                title: note.getTitleOrProtected(),
                content: getNoteContentForLlm(note)
            };
        }
    },

    create_note: {
        description: [
            "Create a new note in the user's knowledge base. Returns the created note's ID, title, and stored content — do not call get_note_content afterwards to verify.",
            "Note types:",
            "- 'text': rich text (provide content in Markdown)",
            "- 'code': source code (must also set mime)",
            "- 'render': displays output of a child code note (content is empty, add a code note as child and set ~renderNote relation)",
            "- 'book': container that displays children as a collection (grid/list by default; a #viewType label selects other views, e.g. 'dashboard' renders children as widgets on a drag-and-drop grid — load the 'dashboards' skill first via load_skill; 'presentation' renders children as slides — load the 'presentations' skill first)",
            "- 'mermaid': Mermaid diagram source",
            "- 'canvas': Excalidraw drawing (JSON content)",
            "- 'webView': embedded web page (set content to URL or HTML)",
            "- 'relationMap': visual map of note relations (JSON content)",
            "- 'search': saved search (content is the search query)",
            "- 'mindMap': mind map (JSON content)",
            "- 'spreadsheet': creates a blank workbook (provide empty content)",
            "- 'image': an SVG drawing (content is complete SVG source, mime 'image/svg+xml'; no other image formats). For flowcharts, sequence, class or state diagrams prefer 'mermaid'.",
            "Common mime values for code notes:",
            "'text/javascript' (plain JavaScript, not executed as a Trilium script),",
            "'application/javascript;env=frontend' (JavaScript, Trilium frontend script),",
            "'application/javascript;env=backend' (JavaScript, Trilium backend script),",
            "'text/jsx' (Preact JSX, preferred for frontend widgets),",
            "'text/css', 'text/html', 'application/json', 'text/x-python', 'text/x-sh'."
        ].join(" "),
        inputSchema: z.object({
            parentNoteId: z.string().describe("The ID of the parent note. Use 'root' for top-level notes."),
            title: z.string().describe("The title of the new note"),
            content: z.string().describe(
                "Markdown for text notes, plain text for code notes, " +
                "SVG source for image notes, empty string for render and spreadsheet notes"
            ),
            type: z.enum([ ...LLM_NOTE_TYPES, "spreadsheet" ] as const)
                .describe("The type of note to create."),
            mime: z.string().optional().describe("MIME type, REQUIRED for code notes (e.g. 'application/javascript;env=backend', 'text/jsx'). Ignored for other types.")
        }),
        mutates: true,
        additive: true,
        execute: ({ parentNoteId, title, content, type, mime }) => {
            if (type === "code" && !mime) {
                return { error: "mime is required when creating code notes" };
            }
            if (type === "image") {
                mime ??= SVG_MIME;
                const svgError = getSvgImageError(mime, content);
                if (svgError) {
                    return { error: svgError };
                }
            }

            const parentNote = getLlmNote(parentNoteId);
            if (!parentNote) {
                return { error: "Parent note not found" };
            }
            if (!parentNote.isContentAvailable()) {
                return { error: "Cannot create note under a protected parent" };
            }

            let noteContent = content;

            if (type === "text") {
                noteContent = markdownImport.renderToHtml(content, title);
            } else {
                const adapter = getStructuredNoteAdapter(type);
                if (adapter) {
                    if (content !== "") {
                        return { error: "Structured note creation requires empty content" };
                    }
                    mime = adapter.mime;
                    noteContent = adapter.createBlank();
                }
            }

            try {
                const { note } = noteService.createNewNote({
                    parentNoteId,
                    title,
                    content: noteContent,
                    type,
                    ...(mime ? { mime } : {})
                });
                scanWrittenContent(note);

                return {
                    success: true,
                    noteId: note.noteId,
                    title: note.getTitleOrProtected(),
                    type: note.type,
                    content: getNoteContentForLlm(note)
                };
            } catch (err) {
                return { error: err instanceof Error ? err.message : "Failed to create note" };
            }
        }
    },

    rename_note: {
        description: "Change the title of an existing note.",
        inputSchema: z.object({
            noteId: z.string().describe("The ID of the note to rename"),
            newTitle: z.string().describe("The new title for the note")
        }),
        mutates: true,
        execute: ({ noteId, newTitle }) => {
            const note = getLlmNote(noteId);
            if (!note) {
                return { error: "Note not found" };
            }
            if (note.isProtected) {
                return { error: "Note is protected and cannot be renamed" };
            }

            const trimmedTitle = newTitle.trim();
            if (!trimmedTitle) {
                return { error: "Title cannot be empty" };
            }

            const oldTitle = note.title;
            note.title = trimmedTitle;
            note.save();

            return {
                success: true,
                noteId: note.noteId,
                title: note.getTitleOrProtected(),
                oldTitle
            };
        }
    },

    delete_note: {
        description: "Delete a note and all its branches (parent links). This is a soft delete (recoverable via 'Recent Changes'). Cannot delete system notes (root, _hidden, etc.).",
        inputSchema: z.object({
            noteId: z.string().describe("The ID of the note to delete")
        }),
        mutates: true,
        execute: ({ noteId }) => {
            if (PROTECTED_SYSTEM_NOTES.has(getSystemLaunchBarNoteId(noteId))) {
                return { error: "Cannot delete system notes" };
            }

            const note = getLlmNote(noteId);
            if (!note) {
                return { error: "Note not found" };
            }
            if (note.isProtected) {
                return { error: "Note is protected and cannot be deleted" };
            }
            if (note.getSubtree().notes.some(isExcludedFromLlm)) {
                return { error: "Note contains notes excluded from the assistant and cannot be deleted" };
            }

            const title = note.getTitleOrProtected();
            const taskContext = new TaskContext("no-progress-reporting", "deleteNotes", null);
            note.deleteNote(null, taskContext);

            return {
                success: true,
                noteId,
                deletedTitle: title
            };
        }
    }
});
