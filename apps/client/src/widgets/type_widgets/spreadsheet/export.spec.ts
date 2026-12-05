import { afterEach, describe, expect, it, vi } from "vitest";

import { buildNote } from "../../../test/easy-froca";
import { downloadSpreadsheetAsCsv, downloadSpreadsheetAsXlsx } from "./export";

const mocks = vi.hoisted(() => ({
    triggerDownload: vi.fn(),
    download: vi.fn(),
    showError: vi.fn()
}));

vi.mock("../../../services/i18n", () => ({ t: (key: string) => key }));
vi.mock("../../../services/toast", () => ({ default: { showError: mocks.showError } }));
vi.mock("../../../services/open", () => ({
    default: { download: mocks.download, getUrlForDownload: (url: string) => `/download/${url}` }
}));
vi.mock("../../../services/utils", async (importOriginal) => {
    const original = await importOriginal<typeof import("../../../services/utils")>();
    return { ...original, default: { ...original.default, triggerDownload: mocks.triggerDownload } };
});

afterEach(() => vi.clearAllMocks());

describe("spreadsheet export from stored content", () => {
    it("downloads one visible sheet as a CSV file, and several as a ZIP archive", async () => {
        const note = buildNote({ title: "Budget", type: "spreadsheet" });

        await downloadSpreadsheetAsCsv(note, workbook([ "s1" ]));
        expect(mocks.triggerDownload).toHaveBeenLastCalledWith("Budget.csv", expect.stringMatching(/^data:text\/csv/));

        await downloadSpreadsheetAsCsv(note, workbook([ "s1", "s2" ]));
        expect(mocks.triggerDownload).toHaveBeenLastCalledWith("Budget.zip", expect.stringMatching(/^data:application\/zip/));
        expect(mocks.showError).not.toHaveBeenCalled();
    });

    it("reports content that is not a workbook", async () => {
        await downloadSpreadsheetAsCsv(buildNote({ title: "Broken", type: "spreadsheet" }), "not json");
        expect(mocks.showError).toHaveBeenCalledWith("spreadsheet.export-csv-failed");
        expect(mocks.triggerDownload).not.toHaveBeenCalled();
    });

    it("downloads the Excel workbook the server renders from the stored content", () => {
        const note = buildNote({ title: "Budget", type: "spreadsheet" });
        downloadSpreadsheetAsXlsx(note);
        expect(mocks.download).toHaveBeenCalledWith(`/download/api/spreadsheet/${note.noteId}/xlsx`);
    });
});

/** A stored workbook with one cell on each of the sheets `sheetIds`. */
function workbook(sheetIds: string[]) {
    return JSON.stringify({
        version: 1,
        workbook: {
            sheetOrder: sheetIds,
            styles: {},
            sheets: Object.fromEntries(sheetIds.map((id) => [ id, {
                id, name: id, mergeData: [], rowData: {}, columnData: {}, cellData: { 0: { 0: { v: id } } }
            } ]))
        }
    });
}
