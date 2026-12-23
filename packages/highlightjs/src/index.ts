import hljs from "highlight.js/lib/core";
import type { MimeType } from "@triliumnext/commons";
import { normalizeMimeTypeForCKEditor } from "@triliumnext/commons/src/lib/mime_type.js";
import syntaxDefinitions from "./syntax_highlighting.js";
import { type HighlightOptions } from "highlight.js";
export type { HighlightResult, AutoHighlightResult } from "highlight.js";

const registeredMimeTypes = new Set<string>();
const unsupportedMimeTypes = new Set<string>();
let themeStyle: HTMLStyleElement | null = null;
let lastSync: Promise<void> = Promise.resolve();

export async function ensureMimeTypes(mimeTypes: MimeType[]) {
    for (const mimeType of mimeTypes) {
        if (!mimeType.enabled) {
            continue;
        }

        const mime = normalizeMimeTypeForCKEditor(mimeType.mime);
        if (registeredMimeTypes.has(mime)) {
            continue;
        }

        const loader = syntaxDefinitions[mime];
        if (!loader) {
            unsupportedMimeTypes.add(mime);
            continue;
        }

        const language = (await loader()).default;
        hljs.registerLanguage(mime, language);
        registeredMimeTypes.add(mime);
    }
}

/**
 * Makes the registered languages match `mimeTypes`: registers the enabled ones, like
 * {@link ensureMimeTypes}, and unregisters the disabled ones that are registered. Calls run one
 * after another, so a language import still pending from an earlier call cannot register a
 * language that a later call disabled.
 */
export function syncMimeTypes(mimeTypes: MimeType[]): Promise<void> {
    const sync = lastSync.then(() => applyMimeTypes(mimeTypes));
    lastSync = sync.catch(() => undefined);
    return sync;
}

async function applyMimeTypes(mimeTypes: MimeType[]) {
    for (const mimeType of mimeTypes) {
        const mime = normalizeMimeTypeForCKEditor(mimeType.mime);
        if (!mimeType.enabled && registeredMimeTypes.has(mime)) {
            hljs.unregisterLanguage(mime);
            registeredMimeTypes.delete(mime);
        }
    }

    await ensureMimeTypes(mimeTypes);
}

export function highlight(code: string, options: HighlightOptions) {
    if (unsupportedMimeTypes.has(options.language)) {
        return null;
    }

    if (!registeredMimeTypes.has(options.language)) {
        console.warn(`Unable to find highlighting for ${options.language}.`);
        return null;
    }

    return hljs.highlight(code, options);
}

/** Colors the highlighted code of the page with `css`, in place of the last stylesheet. */
export function applyThemeCss(css: string) {
    if (!themeStyle) {
        themeStyle = document.createElement("style");
        document.head.append(themeStyle);
    }
    themeStyle.textContent = css;
}

/** Loads the stylesheet that colors printed code: the theme of Visual Studio, on white. */
export async function loadPrintThemeCss() {
    const css = (await import("highlight.js/styles/vs.css?raw")).default as string;
    // Outranks the colors that the stylesheets of the app give a `<pre>`.
    return css.replace(/^\.hljs\s*\{/m, ".hljs, .ck-content pre.hljs {");
}

export const { getLanguage, highlightAuto } = hljs;
