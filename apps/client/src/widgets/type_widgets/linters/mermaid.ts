import { type Diagnostic, linter, lintGutter } from "@codemirror/lint";
import type { EditorView } from "@codemirror/view";
import type { MermaidError } from "@mermaid-js/mermaid-max";

import { loadMermaid } from "../../../services/mermaid";

/**
 * Builds a CodeMirror 6 lint extension that surfaces Mermaid parse errors inline
 * as the user edits the diagram source. The extension re-runs (debounced) on
 * every document change, so no manual re-triggering is required. `lintGutter()`
 * adds the error markers in the gutter alongside the inline underline.
 */
export default function mermaidLinter() {
    return [ linter(validateMermaid), lintGutter() ];
}

/** Lint source for {@link mermaidLinter}. */
export function validateMermaid(view: EditorView) {
    return getMermaidDiagnostics(view.state.doc.toString());
}

/**
 * Parses Mermaid diagram source and returns its errors. An error without a position, such as an
 * unknown diagram type, gives none: the error pane of the note shows it.
 */
export async function getMermaidDiagnostics(text: string): Promise<Diagnostic[]> {
    if (!text.trim()) {
        return [];
    }

    const mermaid = await loadMermaid();

    try {
        await mermaid.parse(text);
        return [];
    } catch (e: unknown) {
        const diagnostics = (e as Partial<MermaidError> | null)?.diagnostics ?? [];
        return diagnostics
            .filter(({ severity }) => severity === "error")
            .map(({ message, range }) => {
                // CodeMirror throws on a position past the end of the document, which would drop
                // every diagnostic.
                const from = Math.min(range.start, text.length);
                return {
                    severity: "error",
                    message,
                    from,
                    to: Math.max(from, Math.min(range.end, text.length))
                };
            });
    }
}
