import { spreadsheetAdapter } from "./spreadsheet_adapter.js";
import type { StructuredNoteAdapter } from "./structured_note_adapter.js";

const adapters = new Map<string, StructuredNoteAdapter>([
    ["spreadsheet", spreadsheetAdapter]
]);

export function getStructuredNoteAdapter(type: string): StructuredNoteAdapter | undefined {
    return adapters.get(type);
}

export function structuredNoteContentSummary(adapter: StructuredNoteAdapter): string {
    return `[Structured note: load the "${adapter.skill}" skill, then use read_note_data to inspect it.]`;
}
