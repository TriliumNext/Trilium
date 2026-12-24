import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// --- Mocks (hoisted above the module-under-test import) ---

// Capture every (name, config, callback) passed to registerTool.
interface Registered {
    name: string;
    config: any;
    callback: (args: any) => any;
}
const registered: Registered[] = [];

class FakeMcpServer {
    constructor(public info: any) {}
    registerTool(name: string, config: any, callback: (args: any) => any) {
        registered.push({ name, config, callback });
        return { name };
    }
}

vi.mock("@modelcontextprotocol/sdk/server/mcp.js", () => ({ McpServer: FakeMcpServer }));

const mockSql = { transactional: vi.fn((cb: () => unknown) => cb()) };
vi.mock("../sql.js", () => ({ default: mockSql }));

const clsCalls: { init: number; set: Array<[string, unknown]> } = { init: 0, set: [] };
const mockCls = {
    init: vi.fn((cb: () => unknown) => {
        clsCalls.init++;
        return cb();
    }),
    initAsSystem: vi.fn((cb: () => unknown) => {
        clsCalls.init++;
        return cb();
    }),
    set: vi.fn((key: string, value: unknown) => clsCalls.set.push([key, value])),
    getUserId: vi.fn((): string | undefined => undefined)
};

vi.mock("@triliumnext/core", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@triliumnext/core")>();
    return {
        ...actual,
        cls: mockCls,
        app_info: { ...actual.app_info, appVersion: "9.9.9-test" },
        user_service: { isDeletedUser: (userId: string) => userId === "deleted" }
    };
});

// Two tools: one read-only, one mutating, so both branches of the ternary run.
const readExecute = vi.fn(() => ({ ok: "read" }));
const mutateExecute = vi.fn(() => ({ ok: "mutate" }));

const failExecute = vi.fn(() => ({ error: "Note not found" }));

const readRegistry: any = [
    ["read_tool", { description: "r", inputSchema: {}, execute: readExecute }],
    ["fail_tool", { description: "f", inputSchema: {}, execute: failExecute }]
];
const mutateRegistry: any = [
    ["mutate_tool", { description: "m", inputSchema: {}, mutates: true, execute: mutateExecute }],
    ["add_tool", { description: "a", inputSchema: {}, mutates: true, additive: true, execute: mutateExecute }]
];

const resolveToolRegistriesMock = vi.fn(async () => {});
vi.mock("@triliumnext/core/src/services/llm/tools/index.js", () => ({
    allToolRegistries: [readRegistry, mutateRegistry],
    resolveToolRegistries: resolveToolRegistriesMock
}));

const { createMcpServer } = await import("./mcp_server.js");

const callerRuns = vi.fn();
function runAsCaller<T>(callback: () => T): T {
    callerRuns();
    return callback();
}

beforeEach(() => {
    registered.length = 0;
    clsCalls.init = 0;
    clsCalls.set.length = 0;
    vi.clearAllMocks();
    mockSql.transactional.mockImplementation((cb: () => unknown) => cb());
});

afterEach(() => vi.restoreAllMocks());

describe("createMcpServer", () => {
    it("registers every tool from all registries, after resolving the lazy ones", async () => {
        const server = await createMcpServer({ runAsCaller });

        expect(server).toBeInstanceOf(FakeMcpServer);
        expect((server as any).info).toMatchObject({ name: "trilium-notes", version: "9.9.9-test" });
        expect(registered.map((r) => r.name)).toEqual(["read_tool", "fail_tool", "mutate_tool", "add_tool"]);
        expect(resolveToolRegistriesMock).toHaveBeenCalled();
    });

    it("runs a read-only tool inside CLS without a transaction", async () => {
        await createMcpServer({ runAsCaller });
        const read = registered.find((r) => r.name === "read_tool")!;

        const result = read.callback({ foo: 1 });

        expect(readExecute).toHaveBeenCalledWith({ foo: 1 });
        expect(mockSql.transactional).not.toHaveBeenCalled();
        expect(mockCls.set).toHaveBeenCalledWith("componentId", "mcp");
        expect(callerRuns).toHaveBeenCalledTimes(1);
        expect(mockCls.initAsSystem).not.toHaveBeenCalled();
        expect(mockCls.init).not.toHaveBeenCalled();
        expect(result).toEqual({ content: [{ type: "text", text: JSON.stringify({ ok: "read" }) }] });
    });

    it("runs a mutating tool inside CLS + a transaction", async () => {
        await createMcpServer({ runAsCaller });
        const mutate = registered.find((r) => r.name === "mutate_tool")!;

        const result = mutate.callback({ bar: 2 });

        expect(mutateExecute).toHaveBeenCalledWith({ bar: 2 });
        expect(mockSql.transactional).toHaveBeenCalledTimes(1);
        expect(result).toEqual({ content: [{ type: "text", text: JSON.stringify({ ok: "mutate" }) }] });
    });

    it("runs no tool for a user who was deleted while the agent worked for them", async () => {
        await createMcpServer({ runAsCaller });
        const tools = registered.filter((r) => [ "read_tool", "mutate_tool" ].includes(r.name));
        expect(tools).toHaveLength(2);

        for (const { callback } of tools) {
            mockCls.getUserId.mockReturnValueOnce("deleted");
            expect(() => callback({})).toThrow("no longer exists");
            mockCls.getUserId.mockReturnValueOnce("active");
            expect(callback({})).not.toHaveProperty("isError");
        }
        expect(readExecute).toHaveBeenCalledTimes(1);
        expect(mutateExecute).toHaveBeenCalledTimes(1);
    });

    it("flags the { error } a tool returns as a failed call", async () => {
        await createMcpServer({ runAsCaller });
        const fail = registered.find((r) => r.name === "fail_tool");
        expect(fail).toBeDefined();

        expect(fail?.callback({})).toEqual({
            content: [{ type: "text", text: JSON.stringify({ error: "Note not found" }) }],
            isError: true
        });
    });
});

describe("tool annotations", () => {
    it("tells the client which tools only read, which only add and which overwrite or remove", async () => {
        await createMcpServer({ runAsCaller });
        const annotationsOf = (name: string) => registered.find((r) => r.name === name)?.config.annotations;

        expect(annotationsOf("read_tool")).toEqual({ readOnlyHint: true, openWorldHint: false });
        expect(annotationsOf("add_tool")).toEqual({ readOnlyHint: false, destructiveHint: false, openWorldHint: false });
        expect(annotationsOf("mutate_tool")).toEqual({ readOnlyHint: false, destructiveHint: true, openWorldHint: false });
    });

    it("leaves the hints out when asked to", async () => {
        await createMcpServer({ runAsCaller, toolHints: false });

        expect(registered.map((r) => r.name)).toContain("read_tool");
        expect(registered.map((r) => r.config.annotations)).toEqual(registered.map(() => undefined));
    });

    it("marks the reminder tools that write as destructive, and the others as reads", async () => {
        const { allToolRegistries } = await import("@triliumnext/core/src/services/llm/tools/index.js");
        const { reminderTools } = await import("@triliumnext/core/src/services/llm/tools/reminder_tools.js");
        allToolRegistries.push(reminderTools);
        try {
            await createMcpServer({ runAsCaller });
        } finally {
            allToolRegistries.pop();
        }

        const names = new Set([ ...reminderTools ].map(([ name ]) => name));
        const hints = Object.fromEntries(registered.filter((r) => names.has(r.name))
            .map((r) => [ r.name, r.config.annotations ]));
        const read = { readOnlyHint: true, openWorldHint: false };
        const write = { readOnlyHint: false, destructiveHint: true, openWorldHint: false };
        expect(hints).toEqual({
            get_reminder_settings: read, search_reminders: read, get_note_reminders: read,
            get_pending_reminders: read, create_reminder: write, create_event_reminder: write,
            delete_reminder: write, snooze_reminder: write, dismiss_reminder: write
        });
    });
});
