import { spreadsheetAdapter } from "./spreadsheet_adapter.js";

/** Contract for structured note types. Adapters work on stored text, never on database entities. */
export interface StructuredNoteAdapter {
    readonly mime: string;
    readonly skill: string;
    readonly invalidDataMessage: string;
    createBlank(): string;
    /**
     * Validate the query before loading the content. A query can select a grid range or
     * an object by ID; the adapter owns its schema and result shape.
     */
    read(query: unknown, loadContent: () => string, title: () => string): Record<string, unknown>;
    /**
     * Validate and apply all operations in memory. Only the generic tool persists the
     * resulting content, after every operation succeeds.
     */
    edit(operations: unknown[], loadContent: () => string): {
        content: string;
        result: Record<string, unknown>;
    };
}

const adapters = new Map<string, StructuredNoteAdapter>([
    ["spreadsheet", spreadsheetAdapter]
]);

export function getStructuredNoteAdapter(type: string): StructuredNoteAdapter | undefined {
    return adapters.get(type);
}

export function structuredNoteContentSummary(adapter: StructuredNoteAdapter): string {
    return `[Structured note: load the "${adapter.skill}" skill, then use read_note_data to inspect it.]`;
}
