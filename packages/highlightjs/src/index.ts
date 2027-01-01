import type { MimeType } from "@triliumnext/commons";
import { normalizeMimeTypeForCKEditor } from "@triliumnext/commons/src/lib/mime_type.js";
import hljs from "highlight.js/lib/core";

import grammars from "./syntax_highlighting.js";

/**
 * The most characters that {@link detectLanguage} reads. The time that each grammar takes grows
 * with them, up to half a minute for a long hex dump, and more code matches more languages.
 */
const SAMPLE_LENGTH = 2000;

/** Loads the grammars that {@link detectLanguage} needs to detect `mimeTypes`. */
export async function loadGrammars(mimeTypes: readonly MimeType[]) {
    await Promise.all(mimeTypes.map(async ({ mime }) => {
        const language = normalizeMimeTypeForCKEditor(mime);
        if (hljs.getLanguage(language)) return;

        const grammar = await grammars[language]?.();
        if (grammar) {
            hljs.registerLanguage(language, grammar.default);
        }
    }));
}

/**
 * The language that `code` reads as, among those of `mimeTypes` that {@link loadGrammars} has
 * loaded a grammar for, as a CKEditor code block language such as `text-x-python`. `null` for code
 * that reads as none of them. Of long code, only the first {@link SAMPLE_LENGTH} characters count.
 */
export function detectLanguage(code: string, mimeTypes: readonly MimeType[]): string | null {
    // Languages that share a grammar tie, and the first of them in the list wins.
    const languages = mimeTypes.map(({ mime }) => normalizeMimeTypeForCKEditor(mime));
    return hljs.highlightAuto(code.slice(0, SAMPLE_LENGTH), languages).language ?? null;
}
