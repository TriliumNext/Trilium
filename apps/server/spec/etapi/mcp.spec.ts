import { becca, cls, note_service as noteService, options as optionService } from "@triliumnext/core";
import { Application } from "express";
import supertest from "supertest";
import { beforeAll, describe, expect, it } from "vitest";

import config from "../../src/services/config.js";
import etapiTokenService from "../../src/services/etapi_tokens.js";
import { callMcpTool, createNote, login, parseSseResponse } from "./utils.js";

let app: Application;
let token: string;

const USER = "etapi";
const MCP_ACCEPT = "application/json, text/event-stream";

/** Builds a JSON-RPC 2.0 request body for MCP. */
function jsonRpc(method: string, params?: Record<string, unknown>, id: number = 1) {
    return { jsonrpc: "2.0", id, method, params };
}

/** An MCP request carrying no credentials at all. */
function mcpPostAnonymous(app: Application) {
    return supertest(app)
        .post("/mcp")
        .set("Host", "localhost")
        .set("Accept", MCP_ACCEPT)
        .set("Content-Type", "application/json");
}

/** An MCP request authenticated with the suite's token — what every real client sends. */
function mcpPost(app: Application) {
    return mcpPostAnonymous(app).set("Authorization", token);
}

function setOption(name: Parameters<typeof optionService.setOption>[0], value: string) {
    cls.init(() => optionService.setOption(name, value));
}

describe("mcp", () => {
    beforeAll(async () => {
        config.General.noAuthentication = false;
        const buildApp = (await (import("../../src/app.js"))).default;
        app = await buildApp();
        token = await login(app);
    });

    describe("option gate", () => {
        it("rejects requests when mcpEnabled is false", async () => {
            setOption("mcpEnabled", "false");

            const response = await mcpPost(app)
                .send(jsonRpc("initialize"))
                .expect(403);

            expect(response.body.error).toContain("disabled");
        });

        it("rejects requests when mcpEnabled option does not exist", async () => {
            const saved = becca.options["mcpEnabled"];
            delete becca.options["mcpEnabled"];

            try {
                const response = await mcpPost(app)
                    .send(jsonRpc("initialize"))
                    .expect(403);

                expect(response.body.error).toContain("disabled");
            } finally {
                becca.options["mcpEnabled"] = saved;
            }
        });

        it("accepts requests when mcpEnabled is true", async () => {
            setOption("mcpEnabled", "true");

            const response = await mcpPost(app)
                .send(jsonRpc("initialize", {
                    protocolVersion: "2025-03-26",
                    capabilities: {},
                    clientInfo: { name: "test", version: "1.0.0" }
                }));

            expect(response.status).toBe(200);
        });
    });

    // Loopback is not a credential: any local process can reach the listener, so a token is
    // required on every request. Without these, the rest of the suite could keep passing
    // while the endpoint silently rejected or silently admitted everyone.
    describe("authentication", () => {
        beforeAll(() => {
            setOption("mcpEnabled", "true");
        });

        it("rejects a request that carries no token", async () => {
            const response = await mcpPostAnonymous(app)
                .send(jsonRpc("initialize"))
                .expect(401);

            expect(response.body.error).toContain("ETAPI token");
        });

        it("rejects a token that was never issued", async () => {
            const response = await mcpPostAnonymous(app)
                .set("Authorization", "Bearer nSFHqNzUUAtCHTIm_not_a_real_token")
                .send(jsonRpc("initialize"))
                .expect(401);

            expect(response.body.error).toContain("ETAPI token");
        });

        it("stops accepting a token once it is revoked", async () => {
            const name = "mcp revocation spec";
            const { authToken } = cls.init(() => etapiTokenService.createToken(name));

            await mcpPostAnonymous(app)
                .set("Authorization", `Bearer ${authToken}`)
                .send(jsonRpc("initialize"))
                .expect(200);

            const issued = becca.getEtapiTokens().find(t => t.name === name);
            expect(issued).toBeDefined();
            cls.init(() => etapiTokenService.deleteToken(issued?.etapiTokenId ?? ""));

            await mcpPostAnonymous(app)
                .set("Authorization", `Bearer ${authToken}`)
                .send(jsonRpc("initialize"))
                .expect(401);
        });
    });

    describe("protocol", () => {
        beforeAll(() => {
            setOption("mcpEnabled", "true");
        });

        it("initializes and returns server capabilities", async () => {
            const response = await mcpPost(app)
                .send(jsonRpc("initialize", {
                    protocolVersion: "2025-03-26",
                    capabilities: {},
                    clientInfo: { name: "test", version: "1.0.0" }
                }))
                .expect(200);

            const body = parseSseResponse(response.text);
            expect(body.result.serverInfo.name).toBe("trilium-notes");
            expect(body.result.capabilities.tools).toBeDefined();
        });

        it("lists available tools", async () => {
            const response = await mcpPost(app)
                .send(jsonRpc("tools/list"))
                .expect(200);

            const body = parseSseResponse(response.text);
            const toolNames: string[] = body.result.tools.map((t: { name: string }) => t.name);
            expect(toolNames).toContain("search_notes");
            expect(toolNames).toContain("get_note");
            expect(toolNames).toContain("get_note_content");
            expect(toolNames).toContain("create_note");
            expect(toolNames).toContain("read_note_data");
            expect(toolNames).toContain("edit_note_data");
            expect(toolNames).not.toContain("get_current_note");
        });
    });

    describe("tools", () => {
        let noteId: string;

        beforeAll(async () => {
            setOption("mcpEnabled", "true");
            noteId = await createNote(app, token, "MCP test note content");
        });

        it("searches for notes", async () => {
            const response = await mcpPost(app)
                .send(jsonRpc("tools/call", {
                    name: "search_notes",
                    arguments: { query: "MCP test note content" }
                }))
                .expect(200);

            const body = parseSseResponse(response.text);
            expect(body.result).toBeDefined();
            const content = body.result.content;
            expect(content.length).toBeGreaterThan(0);
            expect(content[0].text).toContain(noteId);
        });

        it("gets note metadata by ID", async () => {
            const response = await mcpPost(app)
                .send(jsonRpc("tools/call", {
                    name: "get_note",
                    arguments: { noteId }
                }))
                .expect(200);

            const body = parseSseResponse(response.text);
            expect(body.result).toBeDefined();
            const parsed = JSON.parse(body.result.content[0].text);
            expect(parsed.noteId).toBe(noteId);
            expect(parsed.type).toBeDefined();
            expect(parsed.attributes).toBeDefined();
        });

        it("reads note content by ID", async () => {
            const response = await mcpPost(app)
                .send(jsonRpc("tools/call", {
                    name: "get_note_content",
                    arguments: { noteId }
                }))
                .expect(200);

            const body = parseSseResponse(response.text);
            expect(body.result).toBeDefined();
            const parsed = JSON.parse(body.result.content[0].text);
            expect(parsed.noteId).toBe(noteId);
            expect(parsed.content).toContain("MCP test note content");
        });

        it("reads spreadsheet metadata through authenticated MCP without exposing cells", async () => {
            const workbook = {
                version: 1,
                workbook: {
                    sheetOrder: ["budget"],
                    sheets: {
                        budget: {
                            id: "budget", name: "Budget", rowCount: 100, columnCount: 26,
                            cellData: { 2: { 1: { v: "private B3 value" } } }
                        }
                    }
                }
            };
            const created = await supertest(app)
                .post("/etapi/create-note")
                .auth(USER, token, { type: "basic" })
                .send({
                    parentNoteId: "root", title: "MCP spreadsheet", type: "spreadsheet",
                    mime: "application/json", content: JSON.stringify(workbook)
                })
                .expect(201);
            const spreadsheetId = created.body.note.noteId as string;
            const response = await mcpPost(app)
                .send(jsonRpc("tools/call", {
                    name: "read_note_data", arguments: { noteId: spreadsheetId, query: { kind: "info" } }
                }))
                .expect(200);
            const result = JSON.parse(parseSseResponse(response.text).result.content[0].text);

            expect(result).toMatchObject({
                noteId: spreadsheetId, title: "MCP spreadsheet",
                sheets: [{ id: "budget", name: "Budget", rowCount: 100, columnCount: 26, hidden: false }]
            });
            expect(result.blobId).toBeTruthy();
            expect(JSON.stringify(result)).not.toMatch(/cellData|private B3 value/);
        });

        it("reads only the requested spreadsheet range through authenticated MCP", async () => {
            const workbook = {
                version: 1,
                workbook: {
                    sheetOrder: ["prices"],
                    sheets: {
                        prices: {
                            id: "prices", name: "Prices",
                            cellData: {
                                1: { 0: { v: "Product" }, 1: { v: "Price" } },
                                2: { 0: { v: "Laptop" }, 1: { v: 1200, t: 2 } },
                                9: { 9: { v: "outside the range" } }
                            }
                        }
                    }
                }
            };
            const created = await supertest(app)
                .post("/etapi/create-note")
                .auth(USER, token, { type: "basic" })
                .send({
                    parentNoteId: "root", title: "MCP range", type: "spreadsheet",
                    mime: "application/json", content: JSON.stringify(workbook)
                })
                .expect(201);
            const spreadsheetId = created.body.note.noteId as string;
            function readRange(range: string) {
                return callMcpTool(app, token, "read_note_data", {
                    noteId: spreadsheetId, query: { kind: "range", sheet: "Prices", range }
                });
            }

            const read = await readRange("A2:B3");
            const result = read.body;
            expect(read.isError).toBeUndefined();
            expect(result).toEqual({
                noteId: spreadsheetId, title: "MCP range", blobId: becca.getNote(spreadsheetId)?.blobId,
                sheetId: "prices", sheetName: "Prices", range: "A2:B3",
                cells: [[{ v: "Product" }, { v: "Price" }], [{ v: "Laptop" }, { v: 1200, t: 2 }]]
            });
            expect(result.blobId).toBeTruthy();
            expect(JSON.stringify(result)).not.toContain("outside the range");

            const tooLarge = await readRange("A1:Z1000");
            expect(tooLarge.isError).toBe(true);
            expect(tooLarge.body.error).toContain("26000 cells");
        });

        it("writes a spreadsheet range through authenticated MCP, guarded by blobId", async () => {
            const workbook = {
                version: 1,
                workbook: {
                    sheetOrder: ["prices"],
                    sheets: {
                        prices: {
                            id: "prices", name: "Prices",
                            cellData: {
                                1: { 0: { v: "Product" }, 1: { v: "Price" } },
                                2: { 0: { v: "Laptop" }, 1: { v: 1200, t: 2, s: "money" } }
                            }
                        }
                    },
                    styles: { money: { n: { pattern: "$#,##0" } } }
                }
            };
            const created = await supertest(app)
                .post("/etapi/create-note")
                .auth(USER, token, { type: "basic" })
                .send({
                    parentNoteId: "root", title: "MCP range write", type: "spreadsheet",
                    mime: "application/json", content: JSON.stringify(workbook)
                })
                .expect(201);
            const spreadsheetId = created.body.note.noteId as string;
            function callTool(name: string, args: Record<string, unknown>) {
                return callMcpTool(app, token, name, { noteId: spreadsheetId, ...args });
            }

            const info = await callTool("read_note_data", { query: { kind: "info" } });
            const write = await callTool("edit_note_data", {
                operations: [{ kind: "write_range", sheet: "Prices", range: "B3:C3", values: [[999, "updated"]] }],
                expectedBlobId: info.body.blobId
            });
            expect(write.isError).toBeUndefined();
            expect(write.body).toEqual({
                noteId: spreadsheetId, results: [{ sheetId: "prices", sheetName: "Prices", range: "B3:C3" }],
                blobId: becca.getNote(spreadsheetId)?.blobId
            });
            expect(write.body.blobId).not.toBe(info.body.blobId);

            const read = await callTool("read_note_data", {
                query: { kind: "range", sheet: "Prices", range: "A2:C3" }
            });
            expect(read.body.cells).toEqual([
                [{ v: "Product" }, { v: "Price" }, null],
                [{ v: "Laptop" }, { v: 999, t: 2 }, { v: "updated", t: 1 }]
            ]);
            expect(read.body.blobId).toBe(write.body.blobId);
            const stored = JSON.parse(String(becca.getNote(spreadsheetId)?.getContent()));
            expect(stored.workbook.sheets.prices.cellData[2][1])
                .toEqual({ v: 999, t: 2, s: "money" });
            expect(stored.workbook.styles).toEqual(workbook.workbook.styles);

            const stale = await callTool("edit_note_data", {
                operations: [{ kind: "write_range", sheet: "Prices", range: "B3", values: [[1]] }], expectedBlobId: info.body.blobId
            });
            expect(stale.isError).toBe(true);
            expect(stale.body.error).toMatch(/^Stale expectedBlobId/);
            expect(becca.getNote(spreadsheetId)?.blobId).toBe(write.body.blobId);
        });

        it("creates and persists a valid spreadsheet through MCP", async () => {
            const response = await mcpPost(app)
                .send(jsonRpc("tools/call", {
                    name: "create_note",
                    arguments: {
                        parentNoteId: "root",
                        title: "MCP Spreadsheet Integration Test",
                        type: "spreadsheet",
                        content: ""
                    }
                }))
                .expect(200);

            const body = parseSseResponse(response.text);
            expect(body.result.isError).not.toBe(true);

            const result = JSON.parse(body.result.content[0].text);

            expect(result.success).toBe(true);
            expect(result.noteId).toBeTruthy();
            expect(result.type).toBe("spreadsheet");
            expect(result.title).toBe("MCP Spreadsheet Integration Test");

            const note = becca.getNote(result.noteId);

            expect(note).toBeDefined();
            expect(note?.type).toBe("spreadsheet");
            expect(note?.mime).toBe("application/json");

            const persistedContent = cls.init(() => note?.getContent());

            expect(typeof persistedContent).toBe("string");

            const data = JSON.parse(String(persistedContent));

            expect(data.version).toBe(1);
            expect(data.workbook.sheetOrder).toHaveLength(1);

            const sheetId = data.workbook.sheetOrder[0];
            const sheet = data.workbook.sheets[sheetId];

            expect(sheet.id).toBe(sheetId);
            expect(sheet.name).toBe("Sheet1");
            expect(sheet.rowCount).toBe(1000);
            expect(sheet.columnCount).toBe(20);
            expect(sheet.cellData).toEqual({});
        });

        it("preserves special characters through the authenticated MCP response", async () => {
            const noteId = await createSpreadsheetForMcp("MCP spreadsheet special characters");
            const info = await callSpreadsheetTool("read_note_data", { noteId, query: { kind: "info" } });
            const sheet = info.body.sheets[0].id as string;
            const values = ['{{first}} {{second}}', 'Quotes: "value" and backslash: \\', "Line 1\nLine 2"];
            const write = await callSpreadsheetTool("edit_note_data", {
                noteId, expectedBlobId: info.body.blobId,
                operations: [{ kind: "write_range", sheet, range: "A1:C1", values: [values] }]
            });
            expect(write.isError).toBeUndefined();

            const read = await callSpreadsheetTool("read_note_data", { noteId, query: { kind: "range", sheet, range: "A1:C1" } });
            expect(read.isError).toBeUndefined();
            expect(read.body.cells).toEqual([values.map(v => ({ v, t: 1 }))]);
        });

        it("refuses an editor save that is older than a tool write, and the reverse", async () => {
            const noteId = await createSpreadsheetForMcp("MCP spreadsheet conflicts");
            const note = becca.getNoteOrThrow(noteId);
            const info = await callSpreadsheetTool("read_note_data", { noteId, query: { kind: "info" } });
            const sheet = info.body.sheets[0].id as string;
            const openedBlobId = info.body.blobId as string;
            const openedContent = String(cls.init(() => note.getContent()));
            const editorSave = (blobId: string, content: string) => cls.init(() =>
                noteService.updateNoteData(noteId, content, [], {
                    base: { blobId, type: note.type, mime: note.mime }
                }));

            const write = await callSpreadsheetTool("edit_note_data", {
                noteId, operations: [{ kind: "write_range", sheet, range: "A1", values: [["tool"]] }], expectedBlobId: openedBlobId
            });
            expect(() => editorSave(openedBlobId, openedContent)).toThrow(/has changed since/);
            expect(note.blobId).toBe(write.body.blobId);

            // The editor saves other content on top of the current version.
            editorSave(write.body.blobId, JSON.stringify(JSON.parse(openedContent), null, 2));
            expect(note.blobId).not.toBe(write.body.blobId);
            const stale = await callSpreadsheetTool("edit_note_data", {
                noteId, operations: [{ kind: "write_range", sheet, range: "A1", values: [["late"]] }], expectedBlobId: write.body.blobId
            });
            expect(stale.isError).toBe(true);
            expect(stale.body.error).toMatch(/^Stale expectedBlobId/);
        });

        it("rejects invalid spreadsheet creation through MCP", async () => {
            const response = await mcpPost(app)
                .send(jsonRpc("tools/call", {
                    name: "create_note",
                    arguments: {
                        parentNoteId: "root",
                        title: "Invalid MCP Spreadsheet",
                        type: "spreadsheet",
                        content: "invalid workbook content"
                    }
                }))
                .expect(200);

            const body = parseSseResponse(response.text);

            expect(body.result.isError).toBe(true);

            const result = JSON.parse(body.result.content[0].text);

            expect(result).toEqual({
                error: "Spreadsheet creation requires empty content"
            });

            expect(
                becca.getNote("root")?.getChildNotes()
                    .some(note => note.title === "Invalid MCP Spreadsheet")
            ).toBe(false);
        });

        it("records the links in the content it writes", async () => {
            async function callTool(name: string, args: Record<string, unknown>) {
                return (await callMcpTool(app, token, name, args)).body;
            }
            const linkTargets = (id: string) =>
                becca.getNote(id)?.getRelations("internalLink").map(relation => relation.value);

            const { noteId: textNoteId } = await callTool("create_note", {
                parentNoteId: "root", title: "MCP link source", type: "text",
                content: `See [the test note](#root/${noteId}).`
            });
            expect(linkTargets(textNoteId)).toEqual([ noteId ]);

            await callTool("set_note_content", { noteId: textNoteId, content: "No links any more." });
            expect(linkTargets(textNoteId)).toEqual([]);

            await callTool("append_to_note", { noteId: textNoteId, content: `Back to [it](#root/${noteId}).` });
            expect(linkTargets(textNoteId)).toEqual([ noteId ]);

            const { noteId: markdownNoteId } = await callTool("create_note", {
                parentNoteId: "root", title: "MCP Markdown link source", type: "code", mime: "text/x-markdown",
                content: "No links yet."
            });
            await callTool("edit_note_content", {
                noteId: markdownNoteId, edits: [ { oldText: "No links yet.", newText: `See [it](#root/${noteId}).` } ]
            });
            expect(linkTargets(markdownNoteId)).toEqual([ noteId ]);
        });
    });
});

function callSpreadsheetTool(name: string, args: Record<string, unknown>) {
    return callMcpTool(app, token, name, args);
}

async function createSpreadsheetForMcp(title: string) {
    const created = await callSpreadsheetTool("create_note", {
        parentNoteId: "root", title, type: "spreadsheet", content: ""
    });
    expect(created.body.success).toBe(true);
    return created.body.noteId as string;
}
