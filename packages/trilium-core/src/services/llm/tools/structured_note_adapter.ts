/** Contract for structured note types. Adapters work on stored text, never on database entities. */
export interface StructuredNoteAdapter {
    readonly mime: string;
    readonly skill: string;
    readonly invalidDataMessage: string;
    createBlank(): string;
    /**
     * Validate the query before loading the content. A query may select a grid range or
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
