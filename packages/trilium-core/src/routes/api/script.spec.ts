import { afterAll, afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";

import becca from "../../becca/becca";
import type BNote from "../../becca/entities/bnote";
import { ForbiddenError } from "../../errors";
import attributeService from "../../services/attributes";
import config from "../../services/config";
import { initAsSystem } from "../../services/context";
import { getLog } from "../../services/log";
import noteService from "../../services/notes";
import permissionService from "../../services/permission_service";
import { getPlatform } from "../../services/platform";
import scriptService from "../../services/script";
import { getSql } from "../../services/sql/index";
import userHomes from "../../services/user_homes";
import userService from "../../services/user_service";
import { renderNoteContent } from "../../share/content_renderer";
import shaca from "../../share/shaca/shaca";
import shacaLoader from "../../share/shaca/shaca_loader";
import { getShareProvider } from "../../share/share_provider";
import { createTextNote } from "../../test/api_fixtures";
import { CoreApiTester } from "../../test/api_tester";
import { stubShareSql } from "../../test/shaca_mocking";

let api: CoreApiTester;

interface ExecResponse {
    success: boolean;
    executionResult?: unknown;
    error?: string;
}

async function createCodeNote(content: string): Promise<string> {
    const res = await api.post<{ note: { noteId: string } }>(
        "/api/notes/root/children?target=into",
        { body: { title: "Code note", type: "code", mime: "application/javascript;env=frontend", content } }
    );
    return res.body.note.noteId;
}

/**
 * Turns safe mode on, through the platform provider that owns it.
 *
 * `process.env` is not that provider on every runtime: the browser build has no `process` and takes
 * the value from a `?safeMode` URL parameter, so a spec that set the variable directly would leave
 * the branch untested there. Undone by the `vi.restoreAllMocks()` in `afterEach`.
 */
function enterSafeMode() {
    vi.spyOn(getPlatform(), "getEnv").mockImplementation((key) => (key === "TRILIUM_SAFE_MODE" ? "1" : undefined));
}

describe("Script API (core)", () => {
    // Script execution enforces the backendScriptingEnabled security toggle (default false).
    const originalScriptingEnabled = config.Security.backendScriptingEnabled;

    beforeAll(() => {
        config.Security.backendScriptingEnabled = true;
        api = CoreApiTester.build();
    });

    afterAll(() => {
        config.Security.backendScriptingEnabled = originalScriptingEnabled;
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    describe("exec", () => {
        // exec overrides the note's content with the script body, but still needs a
        // real currentNote/startNote to resolve a script bundle.
        let scriptNoteId: string;

        beforeAll(async () => {
            scriptNoteId = await createCodeNote("return 0;");
        });

        it("executes a trivial script (non-transactional)", async () => {
            const res = await api.post<ExecResponse>("/api/script/exec", {
                body: {
                    script: "() => 1+1",
                    params: [],
                    startNoteId: scriptNoteId,
                    currentNoteId: scriptNoteId,
                    transactional: false
                }
            });
            expect(res.status).toBe(200);
            expect(res.body.success).toBe(true);
            expect(res.body.executionResult).toBe(2);
        });

        it("executes a trivial script (transactional)", async () => {
            const res = await api.post<ExecResponse>("/api/script/exec", {
                body: {
                    script: "() => 3*3",
                    params: [],
                    startNoteId: scriptNoteId,
                    currentNoteId: scriptNoteId,
                    transactional: true
                }
            });
            expect(res.status).toBe(200);
            expect(res.body.success).toBe(true);
            expect(res.body.executionResult).toBe(9);
        });

        it("returns success:false when the script throws", async () => {
            const res = await api.post<ExecResponse>("/api/script/exec", {
                body: {
                    script: "() => { throw new Error('boom'); }",
                    params: [],
                    startNoteId: scriptNoteId,
                    currentNoteId: scriptNoteId,
                    transactional: false
                }
            });
            expect(res.status).toBe(200);
            expect(res.body.success).toBe(false);
            expect(res.body.error).toBeTruthy();
        });
    });

    describe("run", () => {
        it("runs a code note via executeNote", async () => {
            const noteId = await createCodeNote("return 42;");
            const spy = vi.spyOn(scriptService, "executeNote").mockReturnValue(123 as any);

            const res = await api.post<{ executionResult: unknown }>(`/api/script/run/${noteId}`);
            expect(res.status).toBe(200);
            expect(res.body.executionResult).toBe(123);
            expect(spy).toHaveBeenCalledOnce();
        });

        it("rolls back what a failing script wrote, and answers the failure in parts", async () => {
            const noteId = await createCodeNote("return 0;");
            const before = getSql().getValue<string>("SELECT title FROM notes WHERE noteId = ?", [noteId]);
            vi.spyOn(scriptService, "executeNote").mockImplementation(() => {
                const note = becca.getNoteOrThrow(noteId);
                note.title = "written by the script";
                note.save();
                throw new Error("boom");
            });
            const logError = vi.spyOn(getLog(), "error");

            const res = await api.post<{ message: string; noteId: string }>(`/api/script/run/${noteId}`);

            expect(res.status).toBe(500);
            expect(getSql().getValue("SELECT title FROM notes WHERE noteId = ?", [noteId])).toBe(before);
            expect(logError).toHaveBeenCalledWith(expect.stringContaining("boom"));
            expect(res.body).toEqual({ message: "boom", noteId });
        });

        it("answers a disabled backend as a failure of the note", async () => {
            const noteId = await createCodeNote("return 0;");
            config.Security.backendScriptingEnabled = false;
            try {
                const res = await api.post<{ message: string; noteId: string }>(`/api/script/run/${noteId}`);
                expect(res.status).toBe(500);
                expect(res.body.noteId).toBe(noteId);
                expect(res.body.message).toContain("backendScriptingEnabled");
            } finally {
                config.Security.backendScriptingEnabled = true;
            }
        });
    });

    describe("startup bundles", () => {
        it("returns frontend startup bundles (desktop)", async () => {
            const note = (await createTextNote(api)).noteId;
            vi.spyOn(attributeService, "getNotesWithLabel").mockReturnValue([{ noteId: note } as any]);
            vi.spyOn(scriptService, "getScriptBundleForFrontend").mockReturnValue({ script: "x" } as any);

            const res = await api.get<unknown[]>("/api/script/startup");
            expect(res.status).toBe(200);
            expect(res.body).toEqual([{ script: "x" }]);
        });

        it("returns mobile startup bundles, filtering out empty bundles", async () => {
            vi.spyOn(attributeService, "getNotesWithLabel").mockReturnValue([
                { noteId: "a" } as any,
                { noteId: "b" } as any
            ]);
            vi.spyOn(scriptService, "getScriptBundleForFrontend").mockImplementation(
                (n: any) => (n.noteId === "a" ? ({ script: "a" } as any) : undefined)
            );

            const res = await api.get<unknown[]>("/api/script/startup", { query: { mobile: "true" } });
            expect(res.status).toBe(200);
            expect(res.body).toEqual([{ script: "a" }]);
        });

        it("reports an error other than an untrusted script", async () => {
            vi.spyOn(attributeService, "getNotesWithLabel").mockReturnValue([{ noteId: "broken" } as any]);
            const bundle = vi.spyOn(scriptService, "getScriptBundleForFrontend");
            for (const [ error, status ] of [ [ new Error("bundle failed"), 500 ], [ new ForbiddenError("refused"), 403 ] ] as const) {
                bundle.mockImplementation(() => {
                    throw error;
                });
                expect(await api.get("/api/script/startup")).toMatchObject({ status, body: { message: error.message } });
            }
        });

        it("returns no bundles in safe mode", async () => {
            // Seeded with a bundle the route would otherwise return, so an empty answer can only
            // have come from the safe-mode branch.
            vi.spyOn(attributeService, "getNotesWithLabel").mockReturnValue([{ noteId: "s" } as any]);
            vi.spyOn(scriptService, "getScriptBundleForFrontend").mockReturnValue({ script: "s" } as any);
            enterSafeMode();

            const res = await api.get<unknown[]>("/api/script/startup");
            expect(res.status).toBe(200);
            expect(res.body).toEqual([]);
        });
    });

    describe("widget bundles", () => {
        it("returns widget bundles when not in safe mode", async () => {
            vi.spyOn(attributeService, "getNotesWithLabel").mockReturnValue([{ noteId: "w" } as any]);
            vi.spyOn(scriptService, "getScriptBundleForFrontend").mockReturnValue({ script: "w" } as any);

            const res = await api.get<unknown[]>("/api/script/widgets");
            expect(res.status).toBe(200);
            expect(res.body).toEqual([{ script: "w" }]);
        });

        it("returns no widget bundles in safe mode", async () => {
            vi.spyOn(attributeService, "getNotesWithLabel").mockReturnValue([{ noteId: "w" } as any]);
            vi.spyOn(scriptService, "getScriptBundleForFrontend").mockReturnValue({ script: "w" } as any);
            enterSafeMode();

            const res = await api.get<unknown[]>("/api/script/widgets");
            expect(res.status).toBe(200);
            expect(res.body).toEqual([]);
        });
    });

    describe("relation bundles", () => {
        it("collects frontend-JS relation targets and skips others", async () => {
            const frontendTarget = await createCodeNote("return 1;");
            const { noteId: textTarget } = await createTextNote(api);
            const { noteId: hostId } = await createTextNote(api);

            // Two relations: one to a frontend-JS note, one to a plain text note (filtered out).
            await api.post(`/api/notes/${hostId}/attributes`, {
                body: { type: "relation", name: "runOnInstance", value: frontendTarget }
            });
            await api.post(`/api/notes/${hostId}/attributes`, {
                body: { type: "relation", name: "runOnInstance", value: textTarget }
            });

            vi.spyOn(scriptService, "getScriptBundleForFrontend").mockReturnValue({ script: "rel" } as any);

            const res = await api.get<unknown[]>(`/api/script/relation/${hostId}/runOnInstance`);
            expect(res.status).toBe(200);
            // Only the frontend-JS target yields a bundle.
            expect(res.body).toEqual([{ script: "rel" }]);
        });
    });

    describe("getBundle", () => {
        it("returns a bundle for a code note without body override", async () => {
            const noteId = await createCodeNote("return 1;");
            vi.spyOn(scriptService, "getScriptBundleForFrontend").mockReturnValue({ script: "b" } as any);

            const res = await api.post<unknown>(`/api/script/bundle/${noteId}`);
            expect(res.status).toBe(200);
            expect(res.body).toEqual({ script: "b" });
            expect(scriptService.getScriptBundleForFrontend).toHaveBeenCalledWith(
                expect.anything(),
                undefined,
                undefined
            );
        });

        it("returns a bundle using the script/params from the body", async () => {
            const noteId = await createCodeNote("return 1;");
            const spy = vi
                .spyOn(scriptService, "getScriptBundleForFrontend")
                .mockReturnValue({ script: "override" } as any);

            const res = await api.post<unknown>(`/api/script/bundle/${noteId}`, {
                body: { script: "() => 5", params: [1, 2] }
            });
            expect(res.status).toBe(200);
            expect(res.body).toEqual({ script: "override" });
            expect(spy).toHaveBeenCalledWith(expect.anything(), "() => 5", [1, 2]);
        });
    });
});

const isBrowserRuntime = typeof self !== "undefined";

/** Standalone has no users, so every script there runs for the instance. */
describe.skipIf(isBrowserRuntime)("Script API (core) with several users", () => {
    const originalScriptingEnabled = config.Security.backendScriptingEnabled;
    const refusal = (noteId: string) => expect.objectContaining({
        status: 403, body: expect.objectContaining({ reason: "untrusted-script", noteId })
    });
    let adminId: string;
    let memberId: string;
    let otherId: string;
    let memberHome: BNote;

    beforeAll(() => {
        config.Security.backendScriptingEnabled = true;
        api = CoreApiTester.build();
        initAsSystem(() => {
            adminId = userService.getAdminUserId();
            memberId = userService.createUser("script-member-spec", null, false);
            otherId = userService.createUser("script-other-spec", null, false);
            memberHome = userHomes.ensureUserNotes(memberId, "script-member-spec");
            userHomes.ensureUserNotes(otherId, "script-other-spec");
        });
    });

    afterAll(() => {
        config.Security.backendScriptingEnabled = originalScriptingEnabled;
        initAsSystem(() => {
            userService.deleteUser(memberId);
            userService.deleteUser(otherId);
        });
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    function createScript(parentNoteId: string, ownerId: string, env: "frontend" | "backend", title: string, content = "return 1;") {
        return initAsSystem(() => noteService.createNewNote({
            parentNoteId, ownerId, title, content, type: "code", mime: `application/javascript;env=${env}`
        }).note);
    }

    const share = (note: BNote, userId: string, canWrite: boolean) =>
        initAsSystem(() => permissionService.setUserAccess(note.noteId, userId, canWrite));
    const as = (userId: string) => ({ session: { userId } });

    it("runs a frontend script only for its owner, or for everyone when an admin owns it", async () => {
        const own = createScript(memberHome.noteId, memberId, "frontend", "member widget");
        const provided = createScript("root", adminId, "frontend", "admin widget");
        const editable = createScript("root", adminId, "frontend", "admin widget others edit");
        const included = createScript("root", adminId, "frontend", "admin widget with a member's module");
        createScript(included.noteId, memberId, "frontend", "memberModule");
        const inMembersTree = createScript(memberHome.noteId, adminId, "frontend", "admin note among a member's");
        const notes = [ own, provided, editable, included, inMembersTree ];
        initAsSystem(() => {
            for (const note of notes) {
                note.setLabel("run", "frontendStartup");
                note.setLabel("widget");
            }
        });
        share(provided, memberId, false);
        share(own, otherId, false);
        share(editable, otherId, true);

        const expected: [ string, BNote[] ][] = [
            [ adminId, [ provided, editable, inMembersTree ] ], [ memberId, [ own, provided, inMembersTree ] ], [ otherId, [ editable ] ]
        ];
        for (const [ userId, runnable ] of expected) {
            for (const url of [ "/api/script/startup", "/api/script/widgets" ]) {
                const res = await api.get<{ noteId: string }[]>(url, as(userId));
                const returned = new Set(res.body.map(({ noteId }) => noteId));
                const titles = notes.filter((note) => returned.has(note.noteId)).map((note) => note.title);
                expect.soft(titles, `${url} ${userId}`).toEqual(runnable.map((note) => note.title));
            }
        }

        initAsSystem(() => {
            provided.setRelation("runOnSpec", provided.noteId);
            provided.addRelation("runOnSpec", editable.noteId);
            provided.addRelation("runOnSpec", own.noteId);
        });
        const related = await api.get<{ noteId: string }[]>(`/api/script/relation/${provided.noteId}/runOnSpec`, as(adminId));
        expect(related.body.map(({ noteId }) => noteId)).toEqual([ provided.noteId, editable.noteId ]);

        // An explicit run, a render note and `api.runOnFrontend()` all ask for the bundle of one note.
        expect((await api.post(`/api/script/bundle/${own.noteId}`, as(memberId))).status).toBe(200);
        await expect.soft(api.post(`/api/script/bundle/${own.noteId}`, as(adminId))).resolves.toEqual(refusal(own.noteId));
        expect.soft((await api.post(`/api/script/bundle/${editable.noteId}`, as(adminId))).status).toBe(200);
    });

    it("skips a member's script that is protected instead of failing the scripts of everyone who sees it", async () => {
        const provided = createScript("root", adminId, "frontend", "startup of an admin");
        const locked = createScript(memberHome.noteId, memberId, "frontend", "protected startup");
        initAsSystem(() => {
            for (const label of [ "run", "widget" ]) {
                const value = label === "run" ? "frontendStartup" : "";
                provided.addLabel(label, value);
                locked.addLabel(label, value);
            }
        });
        vi.spyOn(locked, "isContentAvailable").mockReturnValue(false);
        for (const url of [ "/api/script/startup", "/api/script/widgets" ]) {
            const res = await api.get<{ noteId: string }[]>(url, as(adminId));
            expect.soft(res.status, url).toBe(200);
            const noteIds = Array.isArray(res.body) ? res.body.map(({ noteId }) => noteId) : [];
            expect.soft(noteIds, url).toContain(provided.noteId);
            expect.soft(noteIds, url).not.toContain(locked.noteId);
        }
        // Its owner learns that the protected session is what the script lacks.
        expect(await api.post(`/api/script/bundle/${locked.noteId}`, as(memberId))).toMatchObject({
            status: 500, body: { message: expect.stringContaining("protected session is not available") }
        });
    });

    it("runs a backend script only when an admin owns it, whatever starts it", async () => {
        const adminScript = createScript("root", adminId, "backend", "admin backend", "api.originEntity.setLabel('ranAdminScript'); return 1;");
        const memberScript = createScript(memberHome.noteId, memberId, "backend", "member backend", "api.originEntity.setLabel('ranMemberScript'); return 1;");
        const watched = initAsSystem(() => {
            const note = noteService.createNewNote({ parentNoteId: memberHome.noteId, ownerId: memberId, title: "watched", content: "", type: "text" }).note;
            note.setRelation("runOnNoteTitleChange", adminScript.noteId);
            return note;
        });
        share(adminScript, memberId, false);

        expect((await api.post(`/api/script/run/${adminScript.noteId}`, as(adminId))).body).toEqual({ executionResult: 1 });
        await expect.soft(api.post(`/api/script/run/${memberScript.noteId}`, as(adminId))).resolves.toEqual(refusal(memberScript.noteId));

        // An admin's automation still runs when a member triggers it; a member's never does.
        await api.put(`/api/notes/${watched.noteId}/title`, { body: { title: "watched 1" }, ...as(memberId) });
        expect(watched.hasOwnedLabel("ranAdminScript")).toBe(true);
        initAsSystem(() => watched.setRelation("runOnNoteTitleChange", memberScript.noteId));
        await api.put(`/api/notes/${watched.noteId}/title`, { body: { title: "watched 2" }, ...as(adminId) });
        expect.soft(watched.hasOwnedLabel("ranMemberScript")).toBe(false);

        // A deleted user no longer edits, but what they wrote stays untrusted.
        const formerId = initAsSystem(() => userService.createUser("script-former-spec", null, false));
        const formerScript = createScript("root", formerId, "backend", "former backend");
        initAsSystem(() => userService.deleteUser(formerId));
        await expect.soft(api.post(`/api/script/run/${formerScript.noteId}`, as(adminId))).resolves.toEqual(refusal(formerScript.noteId));
    });

    it("renders a shared page with a custom template only when an admin owns it", () => {
        vi.spyOn(getShareProvider(), "isScriptingEnabled").mockReturnValue(true);
        const ran = vi.fn();
        vi.stubGlobal("shareTemplateRan", ran);
        const restoreShareSql = stubShareSql({
            getRawRows: (query, params) => getSql().getRawRows(query, params),
            getRow: (query, params) => getSql().getRow(query, params),
            getColumn: (query, params) => getSql().getColumn(query, params)
        });
        onTestFinished(() => {
            vi.unstubAllGlobals();
            restoreShareSql();
            shaca.reset();
        });

        const createTemplate = (parentNoteId: string, ownerId: string, title: string, include = "") =>
            initAsSystem(() => noteService.createNewNote({
                parentNoteId, ownerId, title, type: "code", mime: "application/x-ejs",
                content: `<% globalThis.shareTemplateRan("${title}") %>${include}<main>custom</main>`
            }).note);
        const own = createTemplate("_share", adminId, "admin template");
        createTemplate(own.noteId, adminId, "admin part");
        const byMember = createTemplate("_share", memberId, "member template");
        const editable = createTemplate("_share", adminId, "template a member edits");
        share(editable, memberId, true);
        const withPart = createTemplate("_share", adminId, "template with a member's part", `<%- include("member part") %>`);
        createTemplate(withPart.noteId, memberId, "member part");

        // The page's owner does not matter, only who owns the template.
        const page = initAsSystem(() => noteService.createNewNote({
            parentNoteId: "_share", ownerId: memberId, title: "Public page", content: "<p>x</p>", type: "text"
        }).note);
        const isCustom = (template: BNote) => initAsSystem(() => {
            page.setRelation("shareTemplate", template.noteId);
            shacaLoader.load();
            return String(renderNoteContent(shaca.notes[page.noteId])).endsWith("<main>custom</main>");
        });

        for (const template of [ own, editable ]) {
            expect.soft(isCustom(template), template.title).toBe(true);
        }
        for (const template of [ byMember, withPart ]) {
            expect.soft(isCustom(template), template.title).toBe(false);
        }
        const ranTitles = ran.mock.calls.map(([ title ]) => title);
        expect(ranTitles).toEqual([ "admin template", "template a member edits", "template with a member's part" ]);
    });

    it("keeps backend code to admins, and tells members that backend scripting is off", async () => {
        const adminScript = createScript("root", adminId, "backend", "admin backend to run");
        share(adminScript, memberId, false);
        const target = createScript(memberHome.noteId, memberId, "frontend", "bulk target");
        const exec = (userId: string) => api.post<ExecResponse>("/api/script/exec", {
            body: { script: "() => 1", params: [], startNoteId: target.noteId, currentNoteId: "root", originEntityName: "notes", originEntityId: null, transactional: true },
            ...as(userId)
        });
        const bulk = (userId: string) => api.post("/api/bulk-action/execute", {
            body: { noteIds: [ target.noteId ], includeDescendants: false, actions: [ { name: "executeScript", script: "note.setLabel('bulkRan')" } ] },
            ...as(userId)
        });
        const adminOnly = expect.objectContaining({
            status: 403, body: expect.objectContaining({ reason: "admin-only" })
        });

        for (const attempt of [ exec, bulk, (userId: string) => api.post(`/api/script/run/${adminScript.noteId}`, as(userId)) ]) {
            await expect.soft(attempt(memberId)).resolves.toEqual(adminOnly);
        }
        expect.soft(target.hasOwnedLabel("bulkRan")).toBe(false);
        await bulk(adminId);
        expect(target.hasOwnedLabel("bulkRan")).toBe(true);

        // An admin runs the actions of a member's search note, but not a script among them.
        const search = initAsSystem(() => {
            const note = noteService.createNewNote({ parentNoteId: memberHome.noteId, ownerId: memberId, title: "member search", content: "", type: "search" }).note;
            note.setLabel("searchString", `note.noteId = ${target.noteId}`);
            note.setLabel("action", JSON.stringify({ name: "executeScript", script: "note.setLabel('searchRan')" }));
            return note;
        });
        await expect.soft(api.post(`/api/search-and-execute-note/${search.noteId}`, as(adminId))).resolves.toEqual(refusal(search.noteId));
        expect.soft(target.hasOwnedLabel("searchRan")).toBe(false);

        const isEnabledFor = async (userId: string) =>
            (await api.get<Record<string, string>>("/api/options", as(userId))).body.backendScriptingEnabled;
        expect(await isEnabledFor(adminId)).toBe("true");
        expect.soft(await isEnabledFor(memberId)).toBe("false");
    });

    it("runs a script action that a search note inherits only from a note that admins alone edit", async () => {
        const createSource = (parentNoteId: string, ownerId: string, label: string) => {
            return initAsSystem(() => {
                const source = noteService.createNewNote({
                    parentNoteId, ownerId, title: `source of ${label}`, content: "", type: "search"
                }).note;
                source.setLabel("action", JSON.stringify({
                    name: "executeScript", script: `note.setLabel('${label}')`
                }));
                return source;
            });
        };
        const target = createScript("root", adminId, "backend", "inherited action target");
        const run = (relation: string, source: BNote) => {
            const search = initAsSystem(() => {
                const note = noteService.createNewNote({
                    parentNoteId: "root", ownerId: adminId, title: "admin search", content: "", type: "search"
                }).note;
                note.setLabel("searchString", `note.noteId = ${target.noteId}`);
                note.setRelation(relation, source.noteId);
                return note;
            });
            return api.post(`/api/search-and-execute-note/${search.noteId}`, as(adminId));
        };

        for (const relation of [ "template", "inherit" ]) {
            const byAdmin = createSource("root", adminId, `${relation}ByAdmin`);
            await run(relation, byAdmin);
            expect(target.hasOwnedLabel(`${relation}ByAdmin`), relation).toBe(true);

            const byMember = createSource(memberHome.noteId, memberId, `${relation}ByMember`);
            await expect.soft(run(relation, byMember), relation).resolves.toEqual(refusal(byMember.noteId));
            expect.soft(target.hasOwnedLabel(`${relation}ByMember`), relation).toBe(false);
        }
    });
});
