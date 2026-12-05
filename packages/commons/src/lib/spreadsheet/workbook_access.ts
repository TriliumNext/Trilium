import {
    type IWorkbookData,
    type IWorksheetData,
    parseWorkbookData,
    type PersistedData
} from "./workbook_model.js";

/** Parse once, validating only the envelope shared by all spreadsheet operations. */
export function parseSpreadsheetWorkbook(content: string): PersistedData {
    if (content === "") {
        throw new Error("Spreadsheet is empty. Edit it in the spreadsheet editor first.");
    }
    const parsed = parseWorkbookData(content);
    if (!parsed.ok) {
        throw new Error("Spreadsheet content is not valid JSON");
    }
    const data: unknown = parsed.data;
    if (!isRecord(data) || !Number.isSafeInteger(data.version) || Number(data.version) < 0) {
        throw new Error("Invalid spreadsheet version");
    }
    if (!isRecord(data.workbook)) {
        throw new Error("Invalid spreadsheet workbook");
    }
    if (!isRecord(data.workbook.sheets)) {
        throw new Error("Invalid spreadsheet sheets");
    }
    // Keep the exact parsed object, including unknown fields and absent cellData.
    return data as unknown as PersistedData;
}

/** Lists compact metadata without inspecting cell data or validating fields it does not use. */
export function getSpreadsheetSheets(workbook: IWorkbookData) {
    return orderedSheetIds(workbook).map((id) => {
        const sheet = sheetIdentity(workbook.sheets[id], id);
        return {
            id,
            name: sheet.name,
            rowCount: isDimension(sheet.rowCount) ? sheet.rowCount : null,
            columnCount: isDimension(sheet.columnCount) ? sheet.columnCount : null,
            hidden: sheet.hidden === undefined || sheet.hidden === 0 ? false
                : sheet.hidden === 1 || sheet.hidden === 2 ? true : null
        };
    });
}

/** Resolve an exact ID first or an unambiguous name, validating just the selected sheet. */
export function findSpreadsheetSheet(workbook: IWorkbookData, selector: string, forWrite = false): IWorksheetData {
    let id = selector;
    if (!Object.hasOwn(workbook.sheets, id)) {
        const matches = Object.entries(workbook.sheets)
            .filter(([, sheet]) => isRecord(sheet) && sheet.name === selector)
            .map(([key]) => key);
        if (matches.length === 0) {
            throw new Error("Spreadsheet sheet not found");
        }
        if (matches.length > 1) {
            throw new Error("Spreadsheet sheet name is ambiguous; use its ID");
        }
        id = matches[0];
    }
    const sheet = sheetIdentity(workbook.sheets[id], id);
    if (sheet.cellData !== undefined && !isRecord(sheet.cellData)) {
        throw new Error(`Invalid cell data for spreadsheet sheet: ${id}`);
    }
    if (forWrite) {
        for (const dimension of ["rowCount", "columnCount"] as const) {
            if (sheet[dimension] !== undefined && !isDimension(sheet[dimension])) {
                throw new Error(`Invalid ${dimension} for spreadsheet sheet: ${id}`);
            }
        }
    }
    return sheet;
}

function sheetIdentity(value: unknown, id: string): IWorksheetData {
    if (!isRecord(value) || id.length === 0 || value.id !== id || typeof value.name !== "string") {
        throw new Error(`Invalid spreadsheet sheet: ${id}`);
    }
    return value as unknown as IWorksheetData;
}

function isDimension(value: unknown): value is number {
    return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function orderedSheetIds(workbook: IWorkbookData): string[] {
    const ids = Object.keys(workbook.sheets);
    if (workbook.sheetOrder === undefined) {
        return ids;
    }
    if (!Array.isArray(workbook.sheetOrder)
        || workbook.sheetOrder.some((id) => typeof id !== "string")
        || new Set(workbook.sheetOrder).size !== workbook.sheetOrder.length) {
        throw new Error("Invalid spreadsheet sheet order");
    }
    const ordered = new Set(workbook.sheetOrder);
    return [
        ...workbook.sheetOrder.filter((id) => Object.hasOwn(workbook.sheets, id)),
        ...ids.filter((id) => !ordered.has(id))
    ];
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}
