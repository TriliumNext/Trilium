import {
    becca, cls, note_service as noteService, options as optionService
} from "@triliumnext/core";
import { Application } from "express";
import { beforeAll, describe, expect, it } from "vitest";

import config from "../../src/services/config.js";
import { callMcpTool, login } from "./utils.js";

let app: Application;
let token: string;

describe("mcp spreadsheet workflow", () => {
    beforeAll(async () => {
        config.General.noAuthentication = false;
        const buildApp = (await (import("../../src/app.js"))).default;
        app = await buildApp();
        token = await login(app);
        cls.init(() => optionService.setOption("mcpEnabled", "true"));
    });

    it("creates a spreadsheet, inspects it, writes a range and reads it back", async () => {
        const noteId = await createSpreadsheet("MCP spreadsheet workflow");

        const info = await callTool("read_note_data", { noteId, query: { kind: "info" } });
        expect(info.body.sheets).toHaveLength(1);
        const sheet = info.body.sheets[0].id as string;

        const write = await callTool("edit_note_data", {
            noteId, operations: [{ kind: "write_range", sheet, range: "A1:B2", values: [["Product", "Price"], ["Laptop", 1200]] }],
            expectedBlobId: info.body.blobId
        });
        expect(write.isError).toBeUndefined();
        expect(write.body.blobId).not.toBe(info.body.blobId);

        const read = await callTool("read_note_data", { noteId, query: { kind: "range", sheet, range: "A1:B2" } });
        expect(read.body.blobId).toBe(write.body.blobId);
        expect(read.body.cells).toEqual([
            [{ v: "Product", t: 1 }, { v: "Price", t: 1 }],
            [{ v: "Laptop", t: 1 }, { v: 1200, t: 2 }]
        ]);
    });

    it("preserves special characters through the authenticated MCP response", async () => {
        const noteId = await createSpreadsheet("MCP spreadsheet special characters");
        const info = await callTool("read_note_data", { noteId, query: { kind: "info" } });
        const sheet = info.body.sheets[0].id as string;
        const values = ['{{first}} {{second}}', 'Quotes: "value" and backslash: \\', "Line 1\nLine 2"];
        const write = await callTool("edit_note_data", {
            noteId, expectedBlobId: info.body.blobId,
            operations: [{ kind: "write_range", sheet, range: "A1:C1", values: [values] }]
        });
        expect(write.isError).toBeUndefined();

        const read = await callTool("read_note_data", { noteId, query: { kind: "range", sheet, range: "A1:C1" } });
        expect(read.isError).toBeUndefined();
        expect(read.body.cells).toEqual([values.map(v => ({ v, t: 1 }))]);
    });

    it("refuses an editor save that is older than a tool write, and the reverse", async () => {
        const noteId = await createSpreadsheet("MCP spreadsheet conflicts");
        const note = becca.getNoteOrThrow(noteId);
        const info = await callTool("read_note_data", { noteId, query: { kind: "info" } });
        const sheet = info.body.sheets[0].id as string;
        const openedBlobId = info.body.blobId as string;
        const openedContent = String(cls.init(() => note.getContent()));
        const editorSave = (blobId: string, content: string) => cls.init(() =>
            noteService.updateNoteData(noteId, content, [], {
                base: { blobId, type: note.type, mime: note.mime }
            }));

        const write = await callTool("edit_note_data", {
            noteId, operations: [{ kind: "write_range", sheet, range: "A1", values: [["tool"]] }], expectedBlobId: openedBlobId
        });
        expect(() => editorSave(openedBlobId, openedContent)).toThrow(/has changed since/);
        expect(note.blobId).toBe(write.body.blobId);

        // The editor saves other content on top of the current version.
        editorSave(write.body.blobId, JSON.stringify(JSON.parse(openedContent), null, 2));
        expect(note.blobId).not.toBe(write.body.blobId);
        const stale = await callTool("edit_note_data", {
            noteId, operations: [{ kind: "write_range", sheet, range: "A1", values: [["late"]] }], expectedBlobId: write.body.blobId
        });
        expect(stale.isError).toBe(true);
        expect(stale.body.error).toMatch(/^Stale expectedBlobId/);
    });
});

function callTool(name: string, args: Record<string, unknown>) {
    return callMcpTool(app, token, name, args);
}

async function createSpreadsheet(title: string) {
    const created = await callTool("create_note", {
        parentNoteId: "root", title, type: "spreadsheet", content: ""
    });
    expect(created.body.success).toBe(true);
    return created.body.noteId as string;
}
