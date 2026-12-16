import type { FUniver } from "@univerjs/presets";
import { RefObject } from "preact";

import NoteContext from "../../../components/note_context";
import FNote from "../../../entities/fnote";
import { t } from "../../../services/i18n";
import open from "../../../services/open";
import type SpacedUpdate from "../../../services/spaced_update";
import toast from "../../../services/toast";
import utils from "../../../services/utils";
import type { SavedData } from "../../react/hooks/editor";
import { useTriliumEvent } from "../../react/hooks/events";

const CSV_MIME = "text/csv;charset=utf-8";
const ZIP_MIME = "application/zip";
// Excel on Windows only auto-detects UTF-8 in a CSV when it starts with a byte-order mark.
const UTF8_BOM = "\uFEFF";

/**
 * Exports the spreadsheet open in this note context when the export menu raises `exportXlsx` or
 * `exportCsv` for it, so they work regardless of Univer's own toolbar (which is hidden in read-only
 * mode). The Excel export saves pending edits first; the CSV export takes the workbook as shown,
 * with its active sheet.
 */
export default function useSpreadsheetExport(apiRef: RefObject<FUniver | undefined>, note: FNote, noteContext: NoteContext | null | undefined, spacedUpdate: SpacedUpdate<SavedData | undefined>) {
    useTriliumEvent("exportXlsx", ({ ntxId }) => {
        if (ntxId !== noteContext?.ntxId) return;
        void exportToXlsx(note, spacedUpdate);
    });
    useTriliumEvent("exportCsv", ({ ntxId }) => {
        if (ntxId !== noteContext?.ntxId) return;
        const workbook = apiRef.current?.getActiveWorkbook();
        if (!workbook) return;

        const json = JSON.stringify({ version: 1, workbook: workbook.save() });
        void downloadSpreadsheetAsCsv(note, json, workbook.getActiveSheet()?.getSheetId());
    });
}

async function exportToXlsx(note: FNote, spacedUpdate: SpacedUpdate<SavedData | undefined>) {
    try {
        // The backend renders from the note's stored content, so a pending edit has to reach the
        // database before the download is requested.
        await spacedUpdate.updateNowIfNecessary();
        downloadSpreadsheetAsXlsx(note);
    } catch (e) {
        console.error("[spreadsheet-export] xlsx failed", e);
        toast.showError(t("spreadsheet.export-failed"));
    }
}

/**
 * Downloads the spreadsheet as the backend renders it to Excel from its stored content, which
 * keeps exceljs out of the client bundle. `open.download` navigates rather than clicking an
 * anchor, which keeps the workbook off the wire in both directions.
 */
export function downloadSpreadsheetAsXlsx(note: FNote) {
    open.download(open.getUrlForDownload(`api/spreadsheet/${note.noteId}/xlsx`));
}

/**
 * Downloads the workbook `json` (as a spreadsheet note stores it) as CSV, converted by the
 * exporters in `@triliumnext/commons`, which load only on export. A workbook of several visible
 * sheets does not fit one CSV, so it downloads as a ZIP of one file per sheet; one sheet downloads
 * as a plain `.csv` of `sheetId`, or of the first visible sheet.
 */
export async function downloadSpreadsheetAsCsv(note: FNote, json: string, sheetId?: string) {
    try {
        const { workbook: wbData } = JSON.parse(json);
        if (countVisibleSheets(wbData ?? {}) > 1) {
            const { renderSpreadsheetToCsvZip } = await import("@triliumnext/commons/src/lib/spreadsheet/render_to_csv");
            const zip = await renderSpreadsheetToCsvZip(json);
            await download(note, "zip", new Blob([zip as BlobPart], { type: ZIP_MIME }));
            return;
        }

        const { renderSpreadsheetToCsv } = await import("@triliumnext/commons/src/lib/spreadsheet/render_to_csv");
        const csv = renderSpreadsheetToCsv(json, { sheetId });
        await download(note, "csv", new Blob([UTF8_BOM + csv], { type: CSV_MIME }));
    } catch (e) {
        console.error("[spreadsheet-export] csv failed", e);
        toast.showError(t("spreadsheet.export-csv-failed"));
    }
}

/** Counts the sheets Univer's `save()` reports as not hidden — mirrors `getVisibleSheets` in commons. */
function countVisibleSheets(wbData: { sheetOrder?: string[]; sheets?: Record<string, { hidden?: number }> }): number {
    const sheets = wbData.sheets ?? {};
    const ids = wbData.sheetOrder ?? Object.keys(sheets);
    return ids.filter((id) => sheets[id] && !sheets[id].hidden).length;
}

async function download(note: FNote, extension: string, blob: Blob) {
    // Download via a data URL (utils.triggerDownload): a blob-URL anchor click after these
    // awaits gets silently blocked once the user-activation is consumed, whereas the
    // data-URL path used by downloadAsPng/Svg works.
    const dataUrl = await blobToDataUrl(blob);
    utils.triggerDownload(downloadName(note, extension), dataUrl);
}

function downloadName(note: FNote, extension: string) {
    return `${note.title || "spreadsheet"}.${extension}`;
}

function blobToDataUrl(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
    });
}
