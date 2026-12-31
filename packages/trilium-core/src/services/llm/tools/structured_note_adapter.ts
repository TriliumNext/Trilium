import { spreadsheetAdapter } from "./spreadsheet_adapter.js";

/** Contract for structured note types. Adapters work on stored text, never on database entities. */
export interface StructuredNoteAdapter {
    readonly mime: string;
    readonly skill: string;
    readonly invalidDataMessage: string;
    createBlank(): string;
    /** Validate the query before loading content; the adapter defines the result shape. */
    read(query: unknown, loadContent: () => string): Record<string, unknown>;
    /** Apply all operations in memory; the generic tool persists the content on success. */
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
