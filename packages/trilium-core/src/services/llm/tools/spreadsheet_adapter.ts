import {
    countFormulaCells, formatA1Range, MAX_RANGE_CELLS, parseA1Range, rangeCellCount, readRange, writeRange
} from "@triliumnext/commons/src/lib/spreadsheet/range_address.js";
import { parseCsvToWorkbook } from "@triliumnext/commons/src/lib/spreadsheet/parse_from_csv.js";
import {
    findSpreadsheetSheet, getSpreadsheetSheets, parseSpreadsheetWorkbook
} from "@triliumnext/commons/src/lib/spreadsheet/workbook_access.js";
import { z } from "zod";

import type { StructuredNoteAdapter } from "./structured_note_adapter.js";

const rangeQuery = z.object({ sheet: z.string().min(1), range: z.string() });
const readQuery = z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("info") }),
    rangeQuery.extend({ kind: z.literal("range") })
]);
const writeOperation = rangeQuery.extend({
    kind: z.literal("write_range"),
    values: z.array(z.array(z.unknown()))
});

export const spreadsheetAdapter: StructuredNoteAdapter = {
    mime: "application/json",
    skill: "spreadsheets",
    invalidDataMessage: "Invalid spreadsheet workbook",

    createBlank: () => JSON.stringify(parseCsvToWorkbook("")),

    read(query, loadContent, title) {
        const parsed = readQuery.safeParse(query);
        if (!parsed.success) {
            throw new Error("Invalid spreadsheet query; load the spreadsheets skill for the supported queries.");
        }
        const request = parsed.data;
        if (request.kind === "info") {
            const { workbook } = parseSpreadsheetWorkbook(loadContent());
            return { title: title(), sheets: getSpreadsheetSheets(workbook) };
        }
        const range = checkedRange(request.range);
        const { workbook } = parseSpreadsheetWorkbook(loadContent());
        const sheet = findSpreadsheetSheet(workbook, request.sheet);
        return {
            sheetId: sheet.id, sheetName: sheet.name,
            range: formatA1Range(range), cells: readRange(sheet, range)
        };
    },

    edit(operations, loadContent) {
        if (operations.length === 0) {
            throw new Error("At least one operation is required.");
        }
        let total = 0;
        const requests = operations.map((operation) => {
            const parsed = writeOperation.safeParse(operation);
            if (!parsed.success) {
                throw new Error("Invalid spreadsheet operation; load the spreadsheets skill for the supported operations.");
            }
            const range = checkedRange(parsed.data.range);
            total += rangeCellCount(range);
            return { ...parsed.data, range };
        });
        if (total > MAX_RANGE_CELLS) {
            throw new Error(`Operations cover ${total} cells; the limit is ${MAX_RANGE_CELLS}. Request a smaller edit.`);
        }
        const stored = parseSpreadsheetWorkbook(loadContent());
        const results = requests.map((request) => {
            const sheet = findSpreadsheetSheet(stored.workbook, request.sheet, true);
            const result = writeRange(sheet, request.range, request.values);
            if (!result.ok) {
                throw new Error(result.error);
            }
            stored.workbook.sheets[sheet.id] = result.sheet;
            return { sheetId: sheet.id, sheetName: sheet.name, range: formatA1Range(request.range) };
        });
        const formulaCells = countFormulaCells(stored.workbook);
        return {
            content: JSON.stringify(stored),
            result: { results, ...(formulaCells > 0 ? { formulasNotRecalculated: formulaCells } : {}) }
        };
    }
};

function checkedRange(address: string) {
    const parsed = parseA1Range(address);
    if (!parsed.ok) {
        throw new Error(parsed.error);
    }
    return parsed.range;
}
