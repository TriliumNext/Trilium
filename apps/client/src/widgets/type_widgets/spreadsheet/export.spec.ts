import type { FUniver } from "@univerjs/presets";
import { h } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import Component from "../../../components/component";
import type NoteContext from "../../../components/note_context";
import type SpacedUpdate from "../../../services/spaced_update";
import { buildNote } from "../../../test/easy-froca";
import { renderInto } from "../../../test/render";
import type { SavedData } from "../../react/hooks/editor";
import { ParentComponent } from "../../react/react_utils";
import useSpreadsheetExport, {
    downloadSpreadsheetAsCsv, downloadSpreadsheetAsXlsx
} from "./export";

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

        const untitled = buildNote({ title: "", type: "spreadsheet" });
        await downloadSpreadsheetAsCsv(untitled, workbook([ "s1" ]));
        expect(mocks.triggerDownload)
            .toHaveBeenLastCalledWith("spreadsheet.csv", expect.stringMatching(/^data:text\/csv/));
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

describe("useSpreadsheetExport", () => {
    it("saves pending edits before the Excel download, for its own note context only", async () => {
        const { note, parent, updateNowIfNecessary } = mount();
        let finishSaving: (() => void) | undefined;
        updateNowIfNecessary.mockReturnValue(new Promise<void>((resolve) => {
            finishSaving = resolve;
        }));

        void parent.handleEvent("exportXlsx", { ntxId: "other" });
        expect(updateNowIfNecessary).not.toHaveBeenCalled();
        void parent.handleEvent("exportXlsx", { ntxId: "own" });
        expect(updateNowIfNecessary).toHaveBeenCalledOnce();
        expect(mocks.download).not.toHaveBeenCalled();
        finishSaving?.();
        await vi.waitFor(() => expect(mocks.download)
            .toHaveBeenCalledExactlyOnceWith(`/download/api/spreadsheet/${note.noteId}/xlsx`));
    });

    it("reports an Excel export whose save fails, and downloads nothing", async () => {
        const logged = vi.spyOn(console, "error").mockImplementation(() => {});
        const { parent, updateNowIfNecessary } = mount();
        updateNowIfNecessary.mockRejectedValue(new Error("offline"));

        void parent.handleEvent("exportXlsx", { ntxId: "own" });
        await vi.waitFor(() =>
            expect(mocks.showError).toHaveBeenCalledExactlyOnceWith("spreadsheet.export-failed"));
        expect(mocks.download).not.toHaveBeenCalled();
        logged.mockRestore();
    });

    it("exports the active sheet as shown to CSV, once a workbook is open", async () => {
        const { api, parent } = mount();
        void parent.handleEvent("exportCsv", { ntxId: "own" });
        api.getActiveWorkbook.mockReturnValue({
            // Only the active sheet is visible, so the export is a plain CSV.
            save: () => {
                const { workbook: saved } = JSON.parse(workbook([ "s1", "s2" ]));
                saved.sheets.s1.hidden = 1;
                return saved;
            },
            getActiveSheet: () => ({ getSheetId: () => "s2" })
        });
        void parent.handleEvent("exportCsv", { ntxId: "other" });
        void parent.handleEvent("exportCsv", { ntxId: "own" });

        await vi.waitFor(() => expect(mocks.triggerDownload).toHaveBeenCalledOnce());
        const [ name, url ] = mocks.triggerDownload.mock.calls[0];
        expect(name).toBe("Budget.csv");
        const csv = Buffer.from(url.split(",")[1], "base64").toString("utf8");
        // Excel needs the byte-order mark to read the file as UTF-8.
        expect(csv.startsWith("\uFEFF")).toBe(true);
        expect(csv).toContain("s2");
        expect(csv).not.toContain("s1");
    });

    function mount() {
        const note = buildNote({ title: "Budget", type: "spreadsheet" });
        const parent = new Component();
        const updateNowIfNecessary = vi.fn(async () => {});
        const spacedUpdate =
            { updateNowIfNecessary } as unknown as SpacedUpdate<SavedData | undefined>;
        const api = { getActiveWorkbook: vi.fn<() => object | null>(() => null) };
        const apiRef = { current: api as unknown as FUniver };
        const noteContext = { ntxId: "own" } as NoteContext;
        function Probe() {
            useSpreadsheetExport(apiRef, note, noteContext, spacedUpdate);
            return null;
        }
        act(() => {
            renderInto(h(ParentComponent.Provider, { value: parent, children: h(Probe, {}) }));
        });
        return { note, parent, updateNowIfNecessary, api };
    }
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
