import {
    DOCX_MIME,
    EPUB_MIME_TYPES,
    isOfficeMimeType,
    ODT_MIME,
    OFFICE_FILE_TYPE_HINTS,
    OFFICE_PREVIEW_TOO_LARGE_MESSAGE,
    XLSX_MIME
} from "@triliumnext/commons";
import type { GeneratorConfig, OfficeContentNode } from "officeparser";

import { ValidationError } from "../errors.js";
import type { TocPassOutcome } from "./toc/epub.js";
import { wrapStringOrBuffer } from "./utils/binary.js";

/**
 * Conversion is CPU-bound and runs on the main thread (or the standalone service worker),
 * so a very large document would block other requests. Above this size we refuse the
 * preview and let the client fall back to download / open.
 */
export const MAX_OFFICE_PREVIEW_BYTES = 20 * 1024 * 1024;
/** The formats whose preview gives headings no slug ids. */
const NO_GENERATED_IDS = new Set<string>([ DOCX_MIME, ODT_MIME, ...EPUB_MIME_TYPES ]);

export interface OfficePreviewOptions {
    /** Renders the corner of the first sheet only, for a preview shown in a card or a list. */
    trim?: boolean;
    /** Receives the outcome of the ToC pass of an EPUB, for the body that the call returns. */
    onTocPass?(outcome: TocPassOutcome): void;
    /**
     * Keeps the page breaks of a text document as `<hr class="page-break">`, for its conversion
     * into a text note. The preview has none.
     */
    pageBreaks?: boolean;
}

/**
 * Converts an office document (DOCX/XLSX/PPTX, ODT/ODS/ODP, RTF and EPUB) to an embeddable
 * HTML fragment. XLSX goes through Trilium's own spreadsheet pipeline (the same one behind
 * Spreadsheet notes, sharing and printing): unlike officeparser's grid, it renders borders,
 * merged cells, column widths and number formats, and styles everything inline so the
 * output needs no accompanying stylesheet. Everything else is converted by officeparser.
 * Both libraries are loaded lazily on first use (dynamic import), so neither weighs on the
 * initial standalone bundle.
 *
 * The result is NOT sanitized — the client must sanitize it before injecting into the DOM.
 *
 * `trim` reaches the spreadsheet pipeline only; the other formats convert whole, since none of
 * them turns a page of content into the megabytes a workbook can.
 *
 * An EPUB is converted from an archive in which the ToC pass of `toc/epub_pass.ts` placed a marker
 * at each entry of the book's table of contents. Whatever fails in the pass, the original bytes
 * are converted instead, and `onTocPass` tells which.
 */
export async function convertOfficeToHtml(content: string | Uint8Array, mime: string, options: OfficePreviewOptions = {}): Promise<string> {
    const buffer = assertOfficePreviewable(content, mime);

    // A file labeled as a workbook without being one (a DOCX, say) opens in exceljs as an
    // empty workbook, so only a package holding `xl/workbook.xml` takes the spreadsheet
    // pipeline. Anything else, or a workbook exceljs fails to parse, goes to officeparser.
    if (mime === XLSX_MIME && await isSpreadsheetPackage(buffer)) {
        try {
            return await convertXlsxToHtml(buffer, options);
        } catch {
            // Fall through to officeparser.
        }
    }

    const convert = (bytes: Uint8Array) => convertWithOfficeParser(bytes, mime, options.pageBreaks);
    return isEpubMime(mime) ? convertEpub(buffer, convert, options) : convert(buffer);
}

/**
 * Parses an `.xlsx` workbook into the JSON a spreadsheet note stores, for the read-only
 * spreadsheet that shows a workbook file. Anything that is not a workbook is refused with a
 * `ValidationError`, so the client falls back to the HTML preview.
 */
export async function convertXlsxToWorkbook(content: string | Uint8Array, mime: string): Promise<string> {
    if (mime !== XLSX_MIME) {
        throw new ValidationError(`MIME type '${mime}' is not an XLSX workbook.`);
    }

    const buffer = wrapStringOrBuffer(content);
    if (buffer.byteLength > MAX_OFFICE_PREVIEW_BYTES) {
        throw new ValidationError(`Workbook is too large to preview (${buffer.byteLength} bytes).`);
    }
    if (!await isSpreadsheetPackage(buffer)) {
        throw new ValidationError("The file is not an XLSX workbook.");
    }

    const { parseXlsxToWorkbook } = await import("@triliumnext/commons/src/lib/spreadsheet/parse_from_xlsx.js");
    return JSON.stringify(await parseXlsxToWorkbook(buffer));
}

/**
 * Reports whether `buffer` is a zip holding `xl/workbook.xml`, the part exceljs reads a
 * workbook from. Only the central directory is read; no entry is decompressed.
 */
async function isSpreadsheetPackage(buffer: Uint8Array): Promise<boolean> {
    try {
        const { readZipIndex } = await import("./utils/zip_records.js");
        return (await readZipIndex(buffer)).records.has("xl/workbook.xml");
    } catch {
        return false;
    }
}

/**
 * Throws the {@link ValidationError} {@link convertOfficeToHtml} would, for a caller that runs the
 * conversion elsewhere and needs the error as a 400 here. Returns the content as bytes.
 */
export function assertOfficePreviewable(content: string | Uint8Array, mime: string): Uint8Array {
    if (!isOfficeMimeType(mime)) {
        throw new ValidationError(`MIME type '${mime}' is not a supported office format.`);
    }

    const buffer = wrapStringOrBuffer(content);
    if (buffer.byteLength > MAX_OFFICE_PREVIEW_BYTES) {
        throw new ValidationError(`${OFFICE_PREVIEW_TOO_LARGE_MESSAGE} (${buffer.byteLength} bytes).`);
    }
    return buffer;
}

/**
 * Renders an `.xlsx` workbook through the native spreadsheet pipeline: the same
 * parse-to-Univer-JSON step the importer uses, then the shared/print HTML renderer, which
 * takes the parsed workbook directly.
 * Dynamically imported so exceljs only loads when an `.xlsx` is actually previewed,
 * keeping it out of the core barrel (and the standalone/browser bundle).
 */
async function convertXlsxToHtml(buffer: Uint8Array, options: OfficePreviewOptions): Promise<string> {
    const [{ parseXlsxToWorkbook }, { renderSpreadsheetToHtml }] = await Promise.all([
        import("@triliumnext/commons/src/lib/spreadsheet/parse_from_xlsx.js"),
        import("@triliumnext/commons/src/lib/spreadsheet/render_to_html.js")
    ]);

    const workbook = await parseXlsxToWorkbook(buffer);

    return renderSpreadsheetToHtml(workbook, options);
}

/**
 * Converts the EPUB `buffer` from the archive that the ToC pass marks, else from its own bytes,
 * and reports the outcome of the pass for the HTML returned. The `import()`, the pass and the
 * conversion of the marked archive are one boundary; a failure of the original's conversion is
 * thrown as it is, and then nothing is reported.
 */
async function convertEpub(
    buffer: Uint8Array, convert: (bytes: Uint8Array) => Promise<string>,
    { onTocPass }: OfficePreviewOptions
) {
    let outcome: TocPassOutcome;
    try {
        const { convertMarkedEpub } = await import("./toc/epub_pass.js");
        const marked = await convertMarkedEpub(buffer, convert);
        if (marked.html !== undefined) {
            onTocPass?.(marked.outcome);
            return marked.html;
        }
        outcome = marked.outcome;
    } catch (error) {
        outcome = { status: "failed", error };
    }
    const html = await convert(buffer);
    onTocPass?.(outcome);
    return html;
}

function isEpubMime(mime: string) {
    return (EPUB_MIME_TYPES as readonly string[]).includes(mime);
}

async function convertWithOfficeParser(buffer: Uint8Array, mime: string, pageBreaks = false) {
    const fileType = OFFICE_FILE_TYPE_HINTS[mime];
    const { OfficeConverter, OfficeGenerator, OfficeParser } = await import("officeparser");
    const generatorConfig: GeneratorConfig<"html"> = {
        // Charts would be emitted as a Chart.js <script> (loaded from a CDN) that the
        // client-side sanitizer strips anyway, so don't bother generating them.
        includeCharts: false,
        // Inline every embedded image as a data: URI, which the client-side sanitizer permits
        // on <img>. Above the default cap a fragment emits `<img src="<attachment name>">`,
        // which resolves against the note's URL and 404s.
        maxInlineImageBytes: Infinity,
        // Emit an embeddable fragment instead of a full standalone <html> document.
        htmlConfig: { standalone: false },
        // A heading's slug id can equal a bookmark's name or a book's own id, so that a link to
        // either lands on the heading. The ToC formats of these mark headings with ids of their
        // own.
        generateIds: !NO_GENERATED_IDS.has(mime)
    };

    let value: unknown;
    if (pageBreaks) {
        // `includeBreakNodes` also reports where the editor last broke the pages and column
        // breaks, which the HTML writer turns into `<br>`, so those are taken out of the AST
        // between parsing and writing. `OfficeConverter.convert()` extracts the attachments
        // when the output has pictures; parsing alone has to ask for them.
        const ast = await OfficeParser.parseOffice(buffer, {
            ...(fileType ? { fileType } : {}),
            includeBreakNodes: true,
            extractAttachments: true
        });
        ast.content = withoutLayoutBreaks(ast.content);
        ({ value } = await OfficeGenerator.generate(ast, "html", generatorConfig));
    } else {
        ({ value } = await OfficeConverter.convert(buffer, "html", {
            // Pass the explicit fileType only when auto-detection is unreliable (RTF/EPUB).
            parseConfig: fileType ? { fileType } : undefined,
            generatorConfig
        }));
    }

    // Defensive: officeparser types `value` as string for the 'html' destination, so the
    // fallback arm is unreachable unless the library breaks its own contract.
    /* v8 ignore next */
    return typeof value === "string" ? value : "";
}

/** Break types that mark the layout of the last save rather than a break the author typed. */
const LAYOUT_BREAK_TYPES = new Set([ "lastRenderedPage", "column" ]);

function withoutLayoutBreaks(nodes: OfficeContentNode[]): OfficeContentNode[] {
    const kept: OfficeContentNode[] = [];
    for (const node of nodes) {
        const breakType = node.type === "break" && node.metadata && "breakType" in node.metadata
            ? node.metadata.breakType
            : undefined;
        if (breakType && LAYOUT_BREAK_TYPES.has(breakType)) {
            continue;
        }
        kept.push(node.children ? { ...node, children: withoutLayoutBreaks(node.children) } : node);
    }
    return kept;
}
