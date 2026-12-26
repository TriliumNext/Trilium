import { becca, cls, note_service as noteService, options as optionService } from "@triliumnext/core";
import { Application } from "express";
import supertest from "supertest";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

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

        it("creates a valid spreadsheet through MCP and rejects raw workbook input", async () => {
            const args = { parentNoteId: "root", title: "MCP spreadsheet", type: "spreadsheet" };
            const created = await callMcpTool(app, token, "create_note", { ...args, content: "" });
            expect(created.isError).toBeUndefined();
            expect(created.body).toMatchObject({ success: true, type: "spreadsheet" });
            const note = becca.getNoteOrThrow(created.body.noteId);
            expect(note.mime).toBe("application/json");
            const info = await callMcpTool(app, token, "read_note_data", {
                noteId: note.noteId, query: { kind: "info" }
            });
            expect(info.body).toMatchObject({
                noteId: note.noteId, title: args.title,
                sheets: [{ id: "sheet-0", name: "Sheet1", rowCount: 1000, columnCount: 20 }]
            });
            expect(info.body.blobId).toBeTruthy();
            const content = JSON.parse(String(cls.init(() => note.getContent())));
            expect(content.workbook.sheets["sheet-0"].cellData).toEqual({});
            const rejected = await callMcpTool(app, token, "create_note", {
                ...args, content: "invalid workbook content"
            });
            expect(rejected.isError).toBe(true);
            expect(rejected.body.error).toContain("requires empty content");
        });

        it("fills an untouched spreadsheet and reads formulas and special characters", async () => {
            const created = await supertest(app).post("/etapi/create-note")
                .auth(USER, token, { type: "basic" }).send({
                    parentNoteId: "root", title: "Untouched spreadsheet", type: "spreadsheet",
                    mime: "application/json", content: ""
                }).expect(201);
            const noteId = created.body.note.noteId as string;
            const call = (name: string, args: Record<string, unknown>) =>
                callMcpTool(app, token, name, { noteId, ...args });
            const info = await call("read_note_data", { query: { kind: "info" } });
            expect(info.isError).toBeUndefined();
            expect(info.body.sheets).toMatchObject([{ id: "sheet-0", name: "Sheet1" }]);
            expect(cls.init(() => becca.getNoteOrThrow(noteId).getContent())).toBe("");
            const values = ['{{first}} {{second}}', 'Quotes: "value" and backslash: \\', "Line 1\nLine 2"];
            const write = await call("edit_note_data", {
                expectedBlobId: info.body.blobId,
                operations: [{ kind: "write_range", sheet: "sheet-0", range: "A1:E1",
                    values: [[...values, 3, { formula: "=D1*2" }]] }]
            });
            expect(write.isError).toBeUndefined();
            expect(write.body).toMatchObject({ formulaRecalculationPending: true });
            expect(write.body.blobId).not.toBe(info.body.blobId);
            const read = await call("read_note_data", {
                query: { kind: "range", sheet: "Sheet1", range: "A1:E1" }
            });
            expect(read.body.cells).toEqual([[
                ...values.map(v => ({ v, t: 1 })), { v: 3, t: 2 }, { v: null, f: "=D1*2" }
            ]]);
            expect(read.body.blobId).toBe(write.body.blobId);
            const tooLarge = await call("read_note_data", {
                query: { kind: "range", sheet: "Sheet1", range: "A1:Z1000" }
            });
            expect(tooLarge.isError).toBe(true);
            expect(tooLarge.body.error).toContain("26000 cells");
        });

        it("preserves formatting and guards concurrent editor and assistant writes", async () => {
            const workbook = { version: 1, workbook: {
                sheetOrder: ["prices"], sheets: { prices: {
                    id: "prices", name: "Prices", cellData: {
                        0: { 0: { v: 2, t: 2, s: "money" }, 1: { v: 4, t: 2, f: "=A1*2" } },
                        9: { 9: { v: "private cell" } }
                    }
                } }, styles: { money: { n: { pattern: "$#,##0" } } }
            } };
            const original = JSON.stringify(workbook);
            const created = await supertest(app).post("/etapi/create-note")
                .auth(USER, token, { type: "basic" }).send({
                    parentNoteId: "root", title: "MCP conflicts", type: "spreadsheet",
                    mime: "application/json", content: original
                }).expect(201);
            const noteId = created.body.note.noteId as string;
            const note = becca.getNoteOrThrow(noteId);
            const call = (name: string, args: Record<string, unknown>) =>
                callMcpTool(app, token, name, { noteId, ...args });
            const info = await call("read_note_data", { query: { kind: "info" } });
            expect(JSON.stringify(info.body)).not.toMatch(/cellData|private cell/);
            const openedBlobId = info.body.blobId as string;
            const operations = [{ kind: "write_range", sheet: "Prices", range: "A1", values: [[5]] }];
            const write = await call("edit_note_data", { expectedBlobId: openedBlobId, operations });
            expect(write.isError).toBeUndefined();
            expect(write.body).toMatchObject({ formulaRecalculationPending: true });
            const read = await call("read_note_data", {
                query: { kind: "range", sheet: "prices", range: "A1:B1" }
            });
            expect(read.body.cells).toEqual([[{ v: 5, t: 2 }, { v: null, t: 2, f: "=A1*2" }]]);
            expect(JSON.stringify(read.body)).not.toContain("private cell");
            const stored = JSON.parse(String(cls.init(() => note.getContent())));
            expect(stored.workbook.sheets.prices.cellData[0][0]).toEqual({ v: 5, t: 2, s: "money" });
            expect(stored.workbook.styles).toEqual(workbook.workbook.styles);
            const editorSave = (blobId: string, content: string) => cls.init(() =>
                noteService.updateNoteData(noteId, content, [], {
                    base: { blobId, type: note.type, mime: note.mime }
                }));
            expect(() => editorSave(openedBlobId, original)).toThrow(/has changed since/);
            editorSave(write.body.blobId, JSON.stringify(workbook, null, 2));
            const stale = await call("edit_note_data", {
                expectedBlobId: write.body.blobId, operations
            });
            expect(stale.isError).toBe(true);
            expect(stale.body.error).toMatch(/^Stale expectedBlobId/);
        });

        it("records the links in the content it writes", async () => {
            async function callTool(name: string, args: Record<string, unknown>) {
                const response = await mcpPost(app)
                    .send(jsonRpc("tools/call", { name, arguments: args }))
                    .expect(200);
                return JSON.parse(parseSseResponse(response.text).result.content[0].text);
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

        describe("on the labels of reminders", () => {
            afterEach(() => vi.restoreAllMocks());

            it("neither arm nor disarm one, also for a token without notifications:write",
                async () => {
                vi.spyOn(etapiTokenService, "getPermissions")
                    .mockReturnValue(new Set([ "notifications:read" ]));
                const remindedId = await createNote(app, token, "MCP reminders");
                const labels = cls.init(() => {
                    const note = becca.getNoteOrThrow(remindedId);
                    return [
                        note.addLabel("reminder", "2026-12-16 09:00"),
                        note.addLabel("reminder", "off")
                    ];
                });
                const callTool = async (name: string, args: Record<string, unknown>) => {
                    const response = await mcpPost(app)
                        .send(jsonRpc("tools/call", { name, arguments: args }))
                        .expect(200);
                    return JSON.parse(parseSseResponse(response.text).result.content[0].text);
                };

                expect(await callTool("set_attribute", {
                    noteId: remindedId, type: "label", name: "reminder", value: "2026-12-17"
                })).toMatchObject({ success: true, name: "disabled:reminder", disabled: true });
                for (const label of labels) {
                    expect((await callTool("delete_attribute", {
                        noteId: remindedId, attributeId: label.attributeId
                    })).error).toContain("reminder");
                }

                expect(becca.getNoteOrThrow(remindedId).getOwnedLabels("reminder")
                    .map((label) => label.value)).toEqual([ "2026-12-16 09:00", "off" ]);
            });
        });
    });
});
