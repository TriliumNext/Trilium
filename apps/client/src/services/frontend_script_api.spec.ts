import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import appContext from "../components/app_context.js";
import type FNote from "../entities/fnote.js";
import { buildNote } from "../test/easy-froca.js";
import { BackendScriptingDisabledError } from "./backend_scripting.js";
import dateNotesService from "./date_notes.js";
import dialogService from "./dialog.js";
import FrontendScriptApi, { type Api, type Entity } from "./frontend_script_api.js";
import { preactAPI } from "./frontend_script_api_preact.js";
import froca from "./froca.js";
import linkService from "./link.js";
import noteCreateService from "./note_create.js";
import noteTooltipService from "./note_tooltip.js";
import notificationStore from "./notifications.js";
import options from "./options.js";
import protectedSessionService from "./protected_session.js";
import searchService from "./search.js";
import server from "./server.js";
import shortcutService from "./shortcuts.js";
import toastService from "./toast.js";
import utils, * as clientUtils from "./utils.js";
import ws from "./ws.js";

// The global ws mock from setup.ts does not define waitForMaxKnownEntityChangeId.
ws.waitForMaxKnownEntityChangeId = vi.fn(async () => {}) as typeof ws.waitForMaxKnownEntityChangeId;

function makeApi(opts: { startNote?: FNote; currentNote?: FNote; originEntity?: Entity | null; $container?: JQuery<HTMLElement> | null } = {}): Api {
    const startNote = opts.startNote ?? buildNote({ title: "Start" });
    const currentNote = opts.currentNote ?? buildNote({ title: "Current" });
    return new FrontendScriptApi(startNote, currentNote, opts.originEntity ?? null, opts.$container ?? null);
}

/** A tabManager stub; assigned onto the singleton appContext per-test. */
function setTabManager(stub: Record<string, unknown>) {
    (appContext as unknown as { tabManager: unknown }).tabManager = stub;
}

afterEach(() => {
    vi.restoreAllMocks();
});

describe("FrontendScriptApi constructor", () => {
    it("wires up notes, the dayjs lib, widget classes and the preact API", () => {
        const startNote = buildNote({ title: "Start" });
        const currentNote = buildNote({ title: "Current" });
        const originEntity = { noteId: "origin1" };
        const $container = {} as JQuery<HTMLElement>;

        const api = new FrontendScriptApi(startNote, currentNote, originEntity, $container);

        expect(api.startNote).toBe(startNote);
        expect(api.currentNote).toBe(currentNote);
        expect(api.originEntity).toBe(originEntity);
        expect(api.$container).toBe($container);
        expect(api.dayjs).toBeTypeOf("function");
        expect(api.preact).toBe(preactAPI);
        // Passthrough references should point at the underlying service functions.
        expect(api.formatDateISO).toBe(utils.formatDateISO);
        expect(api.parseDate).toBe(utils.parseDate);
        expect(api.randomString).toBe(utils.randomString);
        expect(api.formatSize).toBe(utils.formatSize);
        expect(api.formatNoteSize).toBe(utils.formatSize);
        expect(api.createLink).toBe(linkService.createLink);
        expect(api.createNoteLink).toBe(linkService.createLink);
        expect(api.setupElementTooltip).toBe(noteTooltipService.setupElementTooltip);
        expect(api.bindGlobalShortcut).toBe(shortcutService.bindGlobalShortcut);
        expect(api.waitUntilSynced).toBe(ws.waitForMaxKnownEntityChangeId);
        expect(api.getTodayNote).toBe(dateNotesService.getTodayNote);
        expect(api.getDayNote).toBe(dateNotesService.getDayNote);
        expect(api.getWeekFirstDayNote).toBe(dateNotesService.getWeekFirstDayNote);
        expect(api.getWeekNote).toBe(dateNotesService.getWeekNote);
        expect(api.getMonthNote).toBe(dateNotesService.getMonthNote);
        expect(api.getQuarterNote).toBe(dateNotesService.getQuarterNote);
        expect(api.getYearNote).toBe(dateNotesService.getYearNote);
        expect(api.showMessage).toBe(toastService.showMessage);
        expect(api.showError).toBe(toastService.showError);
        expect(api.showInfoDialog).toBe(dialogService.info);
        expect(api.showConfirmDialog).toBe(dialogService.confirm);
        expect(api.showPromptDialog).toBe(dialogService.prompt);
    });

    it("defaults originEntity and $container to null", () => {
        const api = new FrontendScriptApi(buildNote({ title: "S" }), buildNote({ title: "C" }), undefined as unknown as null, undefined as unknown as null);
        expect(api.originEntity).toBeNull();
        expect(api.$container).toBeNull();
    });
});

describe("note activation / tabs / splits", () => {
    it("activateNote sets the note on the active context", async () => {
        const setNote = vi.fn(async () => {});
        setTabManager({ getActiveContext: () => ({ setNote }) });
        await makeApi().activateNote("root");
        expect(setNote).toHaveBeenCalledWith("root");
    });

    it("activateNote is a no-op when there is no active context", async () => {
        setTabManager({ getActiveContext: () => undefined });
        await expect(makeApi().activateNote("root")).resolves.toBeUndefined();
    });

    it("activateNewNote waits for sync, sets note and focuses the title", async () => {
        const setNote = vi.fn(async () => {});
        setTabManager({ getActiveContext: () => ({ setNote }) });
        const triggerEvent = vi.spyOn(appContext, "triggerEvent").mockResolvedValue(undefined as never);

        await makeApi().activateNewNote("root");

        expect(ws.waitForMaxKnownEntityChangeId).toHaveBeenCalled();
        expect(setNote).toHaveBeenCalledWith("root");
        expect(triggerEvent).toHaveBeenCalledWith("focusAndSelectTitle", {});
    });

    it("openTabWithNote opens a hoisted tab and focuses the title when activate=true", async () => {
        const openTabWithNoteWithHoisting = vi.fn(async () => {});
        setTabManager({ openTabWithNoteWithHoisting });
        const triggerEvent = vi.spyOn(appContext, "triggerEvent").mockResolvedValue(undefined as never);

        await makeApi().openTabWithNote("root", true);

        expect(openTabWithNoteWithHoisting).toHaveBeenCalledWith("root", { activate: true });
        expect(triggerEvent).toHaveBeenCalledWith("focusAndSelectTitle", {});
    });

    it("openTabWithNote does not focus the title when activate=false", async () => {
        const openTabWithNoteWithHoisting = vi.fn(async () => {});
        setTabManager({ openTabWithNoteWithHoisting });
        const triggerEvent = vi.spyOn(appContext, "triggerEvent").mockResolvedValue(undefined as never);

        await makeApi().openTabWithNote("root", false);

        expect(openTabWithNoteWithHoisting).toHaveBeenCalledWith("root", { activate: false });
        expect(triggerEvent).not.toHaveBeenCalled();
    });

    it("openSplitWithNote derives the ntxId from the last sub context and focuses on activate", async () => {
        const subContexts = [{ ntxId: "a" }, { ntxId: "last" }];
        setTabManager({ getActiveContext: () => ({ getSubContexts: () => subContexts }) });
        const triggerCommand = vi.spyOn(appContext, "triggerCommand").mockResolvedValue(undefined as never);
        const triggerEvent = vi.spyOn(appContext, "triggerEvent").mockResolvedValue(undefined as never);

        await makeApi().openSplitWithNote("root", true);

        expect(triggerCommand).toHaveBeenCalledWith("openNewNoteSplit", { ntxId: "last", notePath: "root" });
        expect(triggerEvent).toHaveBeenCalledWith("focusAndSelectTitle", {});
    });

    it("openSplitWithNote falls back to an empty ntxId when there is no active context and does not focus on activate=false", async () => {
        setTabManager({ getActiveContext: () => undefined });
        const triggerCommand = vi.spyOn(appContext, "triggerCommand").mockResolvedValue(undefined as never);
        const triggerEvent = vi.spyOn(appContext, "triggerEvent").mockResolvedValue(undefined as never);

        await makeApi().openSplitWithNote("root", false);

        expect(triggerCommand).toHaveBeenCalledWith("openNewNoteSplit", { ntxId: undefined, notePath: "root" });
        expect(triggerEvent).not.toHaveBeenCalled();
    });
});

describe("addButtonToToolbar", () => {
    it("warns about deprecation and PUTs the launcher with a stringified action", async () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        // The global server mock only defines get/post, so assign put directly.
        const put = (server.put = vi.fn(async () => undefined) as typeof server.put);
        const action = () => {};

        await makeApi().addButtonToToolbar({ title: "T", action, id: "btn1", icon: "time", shortcut: "alt+t" });

        expect(warn).toHaveBeenCalled();
        expect(put).toHaveBeenCalledWith("special-notes/api-script-launcher", {
            action: action.toString(),
            title: "T",
            id: "btn1",
            icon: "time",
            shortcut: "alt+t"
        });
    });
});

describe("runOnBackend / __runOnBackendInner", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        // Backend scripting enabled by default; the disabled case is covered explicitly below.
        vi.spyOn(options, "is").mockReturnValue(true);
    });

    it("short-circuits without posting and throws when backend scripting is disabled", async () => {
        vi.spyOn(options, "is").mockReturnValue(false);
        const post = vi.spyOn(server, "post");
        const showPersistent = vi.spyOn(toastService, "showPersistent").mockImplementation(() => {});

        await expect(makeApi().runOnBackend(() => {}, [])).rejects.toBeInstanceOf(BackendScriptingDisabledError);

        // No server round-trip, and a single deduplicated toast (fixed id) is shown instead of a 500.
        expect(post).not.toHaveBeenCalled();
        expect(showPersistent).toHaveBeenCalledWith(expect.objectContaining({ id: "backend-scripting-disabled", wide: true }));

        // The first action opens Security settings in the options modal, not a hoisted tab.
        const triggerCommand = vi.spyOn(appContext, "triggerCommand").mockReturnValue(undefined as never);
        showPersistent.mock.calls[0][0].buttons?.[0].onClick({ dismissToast: vi.fn() });
        expect(triggerCommand).toHaveBeenCalledWith("showOptions", { section: "_optionsSecurity" });

        // The second action opens the corresponding help note.
        const openHelp = vi.spyOn(clientUtils, "openInAppHelpFromUrl").mockReturnValue(undefined as never);
        showPersistent.mock.calls[0][0].buttons?.[1].onClick({ dismissToast: vi.fn() });
        expect(openHelp).toHaveBeenCalledWith("fiHicjpHjIRJ");
    });

    it("lists the attempting scripts as reference notes and accumulates them across attempts", async () => {
        vi.spyOn(options, "is").mockReturnValue(false);
        const showPersistent = vi.spyOn(toastService, "showPersistent").mockImplementation(() => {});
        const noteA = buildNote({ title: "Script A" });
        const noteB = buildNote({ title: "Script B" });
        const attempt = (startNote: FNote) =>
            expect(makeApi({ startNote }).runOnBackend(() => {}, [])).rejects.toBeInstanceOf(BackendScriptingDisabledError);

        // Start from a clean list: trigger one attempt then remove the toast, clearing any residue
        // accumulated by earlier tests sharing this module-level set.
        await attempt(noteA);
        showPersistent.mock.calls.at(-1)?.[0].onRemove?.();

        await attempt(noteA);
        await attempt(noteB);

        // The latest (deduplicated) toast lists both attempting scripts as reference notes.
        const lastOptions = showPersistent.mock.calls.at(-1)?.[0];
        expect(lastOptions?.notes).toEqual([ noteA.noteId, noteB.noteId ]);
        expect(lastOptions?.onRemove).toBeTypeOf("function");
    });

    it("clears the accumulated scripts when the toast is removed", async () => {
        vi.spyOn(options, "is").mockReturnValue(false);
        const showPersistent = vi.spyOn(toastService, "showPersistent").mockImplementation(() => {});
        const noteA = buildNote({ title: "Script A" });
        const noteB = buildNote({ title: "Script B" });
        const attempt = (startNote: FNote) =>
            expect(makeApi({ startNote }).runOnBackend(() => {}, [])).rejects.toBeInstanceOf(BackendScriptingDisabledError);

        await attempt(noteA);
        // Simulate the toast being removed (auto-hide or dismiss) — this should reset the list.
        showPersistent.mock.calls.at(-1)?.[0].onRemove?.();

        await attempt(noteB);
        expect(showPersistent.mock.calls.at(-1)?.[0].notes).toEqual([ noteB.noteId ]);
    });

    it("serializes a sync function, posts it, waits for sync and returns the result", async () => {
        const post = vi.spyOn(server, "post").mockResolvedValue({ success: true, executionResult: 42 } as never);
        const start = buildNote({ title: "S" });
        const current = buildNote({ title: "C" });
        const origin = { noteId: "originX" };
        const api = makeApi({ startNote: start, currentNote: current, originEntity: origin });

        function myFunc() {}
        const result = await api.runOnBackend(myFunc, ["plain", () => {}]);

        expect(result).toBe(42);
        expect(ws.waitForMaxKnownEntityChangeId).toHaveBeenCalled();
        const body = (post.mock.calls[0][1]) as Record<string, unknown>;
        expect(post.mock.calls[0][0]).toBe("script/exec");
        expect(body.script).toBe(myFunc.toString());
        expect(body.transactional).toBe(true);
        expect(body.startNoteId).toBe(start.noteId);
        expect(body.currentNoteId).toBe(current.noteId);
        expect(body.originEntityName).toBe("notes");
        expect(body.originEntityId).toBe("originX");
        // prepareParams serializes nested functions and leaves primitives untouched.
        const params = body.params as unknown[];
        expect(params[0]).toBe("plain");
        expect(params[1]).toMatch(/^!@#Function: /);
    });

    it("passes originEntityId as null when there is no origin entity", async () => {
        const post = vi.spyOn(server, "post").mockResolvedValue({ success: true, executionResult: null } as never);
        await makeApi({ originEntity: null }).runOnBackend("function f(){}", []);
        const body = post.mock.calls[0][1] as Record<string, unknown>;
        expect(body.originEntityId).toBeNull();
    });

    it("warns and still runs when passed an async function reference", async () => {
        const post = vi.spyOn(server, "post").mockResolvedValue({ success: true, executionResult: 1 } as never);
        const showError = vi.spyOn(toastService, "showError").mockImplementation(() => undefined as never);
        const asyncFn = async () => {};
        const result = await makeApi().runOnBackend(asyncFn, []);
        expect(showError).toHaveBeenCalled();
        // "still runs": the warning does not short-circuit; it proceeds to the backend and returns the result.
        expect(post).toHaveBeenCalledWith("script/exec", expect.any(Object), "script");
        expect(result).toBe(1);
    });

    it("warns when passed an async function as a string", async () => {
        const post = vi.spyOn(server, "post").mockResolvedValue({ success: true, executionResult: 1 } as never);
        const showError = vi.spyOn(toastService, "showError").mockImplementation(() => undefined as never);
        const result = await makeApi().runOnBackend("async function f(){}", []);
        expect(showError).toHaveBeenCalled();
        // "still runs": the warning does not short-circuit; it proceeds to the backend and returns the result.
        expect(post).toHaveBeenCalledWith("script/exec", expect.any(Object), "script");
        expect(result).toBe(1);
    });

    it("does not warn for a plain sync function and defaults params to an empty array", async () => {
        const post = vi.spyOn(server, "post").mockResolvedValue({ success: true, executionResult: 1 } as never);
        const showError = vi.spyOn(toastService, "showError").mockImplementation(() => undefined as never);
        // Call with no params arg to exercise the `params = []` default.
        await (makeApi().runOnBackend as (func: () => void) => Promise<unknown>)(() => {});
        expect(showError).not.toHaveBeenCalled();
        expect((post.mock.calls[0][1] as Record<string, unknown>).params).toEqual([]);
    });

    it("throws a server error when the execution reports failure", async () => {
        vi.spyOn(server, "post").mockResolvedValue({ success: false, error: "boom" } as never);
        await expect(makeApi().runOnBackend("function f(){}", [])).rejects.toThrow("server error: boom");
    });
});

describe("runAsyncOnBackendWithManualTransactionHandling", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.spyOn(options, "is").mockReturnValue(true);
    });

    it("short-circuits without posting and throws when backend scripting is disabled", async () => {
        vi.spyOn(options, "is").mockReturnValue(false);
        const post = vi.spyOn(server, "post");
        const showPersistent = vi.spyOn(toastService, "showPersistent").mockImplementation(() => {});

        await expect(makeApi().runAsyncOnBackendWithManualTransactionHandling(async () => {}, [])).rejects.toBeInstanceOf(BackendScriptingDisabledError);

        expect(post).not.toHaveBeenCalled();
        expect(showPersistent).toHaveBeenCalledWith(expect.objectContaining({ id: "backend-scripting-disabled", wide: true }));
    });

    it("warns when passed a sync function reference, then runs non-transactionally", async () => {
        const post = vi.spyOn(server, "post").mockResolvedValue({ success: true, executionResult: 7 } as never);
        const showError = vi.spyOn(toastService, "showError").mockImplementation(() => undefined as never);

        function syncFn() {}
        const result = await makeApi().runAsyncOnBackendWithManualTransactionHandling(syncFn, []);

        expect(result).toBe(7);
        expect(showError).toHaveBeenCalled();
        expect((post.mock.calls[0][1] as Record<string, unknown>).transactional).toBe(false);
    });

    it("warns when passed a sync function as a string", async () => {
        vi.spyOn(server, "post").mockResolvedValue({ success: true, executionResult: 1 } as never);
        const showError = vi.spyOn(toastService, "showError").mockImplementation(() => undefined as never);
        await makeApi().runAsyncOnBackendWithManualTransactionHandling("function f(){}", []);
        expect(showError).toHaveBeenCalled();
    });

    it("does not warn for an async function and defaults params to an empty array", async () => {
        const post = vi.spyOn(server, "post").mockResolvedValue({ success: true, executionResult: 1 } as never);
        const showError = vi.spyOn(toastService, "showError").mockImplementation(() => undefined as never);
        // Call with no params arg to exercise the `params = []` default.
        await (makeApi().runAsyncOnBackendWithManualTransactionHandling as (func: () => Promise<void>) => Promise<unknown>)(async () => {});
        expect(showError).not.toHaveBeenCalled();
        expect((post.mock.calls[0][1] as Record<string, unknown>).params).toEqual([]);
    });

    it("prepareParams returns the params unchanged when falsy", async () => {
        const post = vi.spyOn(server, "post").mockResolvedValue({ success: true, executionResult: 1 } as never);
        // Passing null params exercises the `if (!params) return params;` early-return branch.
        await makeApi().runAsyncOnBackendWithManualTransactionHandling("async () => {}", null as unknown as unknown[]);
        expect((post.mock.calls[0][1] as Record<string, unknown>).params).toBeNull();
    });
});

describe("scripting availability detection", () => {
    it("isBackendScriptingEnabled reflects the backendScriptingEnabled option", () => {
        const is = vi.spyOn(options, "is").mockImplementation((key) => key === "backendScriptingEnabled");
        const api = makeApi();

        expect(api.isBackendScriptingEnabled()).toBe(true);
        expect(is).toHaveBeenCalledWith("backendScriptingEnabled");

        is.mockReturnValue(false);
        expect(api.isBackendScriptingEnabled()).toBe(false);
    });

    it("isSqlConsoleEnabled reflects the sqlConsoleEnabled option", () => {
        const is = vi.spyOn(options, "is").mockImplementation((key) => key === "sqlConsoleEnabled");
        const api = makeApi();

        expect(api.isSqlConsoleEnabled()).toBe(true);
        expect(is).toHaveBeenCalledWith("sqlConsoleEnabled");

        is.mockReturnValue(false);
        expect(api.isSqlConsoleEnabled()).toBe(false);
    });
});

describe("search", () => {
    it("searchForNotes delegates to the search service", async () => {
        const note = buildNote({ title: "Hit" });
        vi.spyOn(searchService, "searchForNotes").mockResolvedValue([note]);
        expect(await makeApi().searchForNotes("#x")).toEqual([note]);
    });

    it("searchForNote returns the first match", async () => {
        const note = buildNote({ title: "Hit" });
        vi.spyOn(searchService, "searchForNotes").mockResolvedValue([note]);
        expect(await makeApi().searchForNote("#x")).toBe(note);
    });

    it("searchForNote returns null when there are no matches", async () => {
        vi.spyOn(searchService, "searchForNotes").mockResolvedValue([]);
        expect(await makeApi().searchForNote("#x")).toBeNull();
    });
});

describe("markdown conversion", () => {
    it("htmlToMarkdown posts the HTML to the server and returns the markdown", async () => {
        const post = vi.spyOn(server, "post").mockResolvedValue({ markdownContent: "# Hi" } as never);

        const result = await makeApi().htmlToMarkdown("<h1>Hi</h1>");

        expect(post).toHaveBeenCalledWith("other/to-markdown", { htmlContent: "<h1>Hi</h1>" });
        expect(result).toBe("# Hi");
    });

    it("markdownToHtml renders to HTML locally without hitting the server", async () => {
        const post = vi.spyOn(server, "post");

        const html = await makeApi().markdownToHtml("This is **bold**, see [[abc123]].");

        expect(html).toContain("<strong>bold</strong>");
        expect(html).toContain("href=\"#root/abc123\"");
        // The conversion runs entirely in the browser — no server round-trip.
        expect(post).not.toHaveBeenCalled();
    });
});

describe("froca passthroughs", () => {
    it("getNote / getNotes / reloadNotes delegate to froca", async () => {
        const note = buildNote({ title: "N" });
        const getNote = vi.spyOn(froca, "getNote").mockResolvedValue(note);
        const getNotes = vi.spyOn(froca, "getNotes").mockResolvedValue([note]);
        const reloadNotes = vi.spyOn(froca, "reloadNotes").mockResolvedValue(undefined);
        const api = makeApi();

        expect(await api.getNote(note.noteId)).toBe(note);
        // default silentNotFoundError -> false
        expect(await api.getNotes([note.noteId], undefined as unknown as boolean)).toEqual([note]);
        expect(getNotes).toHaveBeenCalledWith([note.noteId], false);
        // explicit silentNotFoundError -> true
        await api.getNotes([note.noteId], true);
        expect(getNotes).toHaveBeenLastCalledWith([note.noteId], true);
        await api.reloadNotes([note.noteId]);
        expect(getNote).toHaveBeenCalled();
        expect(reloadNotes).toHaveBeenCalledWith([note.noteId]);
    });

    it("getInstanceName reads from window.glob", () => {
        window.glob.instanceName = "inst-A";
        expect(makeApi().getInstanceName()).toBe("inst-A");
    });

    it("createNote delegates to the note-create service and defaults opts to {}", async () => {
        const note = buildNote({ title: "Created" });
        const createNote = vi.spyOn(noteCreateService, "createNote").mockResolvedValue({ note, branch: undefined });
        const api = makeApi();

        const result = await api.createNote("root", { title: "Created", type: "text" });
        expect(createNote).toHaveBeenCalledWith("root", { title: "Created", type: "text" });
        expect(result).toEqual({ note, branch: undefined });

        // opts defaults to an empty object when omitted
        await (api.createNote as (p: string) => Promise<unknown>)("root");
        expect(createNote).toHaveBeenLastCalledWith("root", {});
    });
});

describe("attributes", () => {
    const waitForSync = vi.mocked(ws.waitForMaxKnownEntityChangeId);

    it("sets an owned label or relation, and waits until froca holds the change", async () => {
        const note = buildNote({ title: "Task", "#status": "To do" });
        const put = vi.spyOn(server, "put").mockResolvedValue(undefined as never);
        waitForSync.mockClear();
        const api = makeApi();

        await api.setLabel(note.noteId, "status", "Done");
        await api.setLabel(note.noteId, "remind");
        await api.setRelation(note.noteId, "template", "tpl1");

        const url = `notes/${note.noteId}/set-attribute`;
        expect(put).toHaveBeenNthCalledWith(1, url, expect.objectContaining(
            { type: "label", name: "status", value: "Done", isInheritable: false }), undefined);
        expect(put).toHaveBeenNthCalledWith(2, url, expect.objectContaining(
            { type: "label", name: "remind", value: "" }), undefined);
        expect(put).toHaveBeenNthCalledWith(3, url, expect.objectContaining(
            { type: "relation", name: "template", value: "tpl1", isInheritable: false }));
        expect(waitForSync).toHaveBeenCalledTimes(3);
    });

    it("removes owned attributes of a name, of any value or of the one given", async () => {
        const note = buildNote({ title: "Task", "#tag": [ "a", "b" ], "~related": [ "n1", "n2" ] });
        const remove = vi.spyOn(server, "remove").mockResolvedValue(undefined as never);
        waitForSync.mockClear();
        const api = makeApi();
        const [ tagA, tagB ] = note.getOwnedLabels("tag").map((attr) => attr.attributeId);
        const [ related1 ] = note.getOwnedRelations("related").map((attr) => attr.attributeId);
        const urlOf = (attributeId: string | undefined) =>
            [ `notes/${note.noteId}/attributes/${attributeId}` ];

        await api.removeLabel(note.noteId, "tag", "b");
        expect(remove.mock.calls).toEqual([ urlOf(tagB) ]);

        remove.mockClear();
        await api.removeLabel(note.noteId, "tag");
        await api.removeRelation(note.noteId, "related", "n1");
        expect(remove.mock.calls).toEqual([ urlOf(tagA), urlOf(tagB), urlOf(related1) ]);
        expect(waitForSync).toHaveBeenCalledTimes(3);
    });

    it("refuses a prefixed name and a missing note before any request", async () => {
        const note = buildNote({ title: "Task", "#status": "To do" });
        const put = vi.spyOn(server, "put");
        const remove = vi.spyOn(server, "remove");
        const api = makeApi();
        const prefixed = "without '#' or '~'";
        const missing = "Note 'missing' not found.";

        await expect(api.setLabel(note.noteId, "#status", "Done")).rejects.toThrow(prefixed);
        await expect(api.removeRelation(note.noteId, "~template")).rejects.toThrow(prefixed);
        vi.spyOn(froca, "getNote").mockResolvedValue(null);
        await expect(api.setLabel("missing", "status")).rejects.toThrow(missing);
        await expect(api.removeLabel("missing", "status")).rejects.toThrow(missing);
        expect(put).not.toHaveBeenCalled();
        expect(remove).not.toHaveBeenCalled();
    });
});

describe("commands and events", () => {
    it("triggerCommand / triggerEvent / addTextToActiveContextEditor / refreshIncludedNote dispatch via appContext", () => {
        const triggerCommand = vi.spyOn(appContext, "triggerCommand").mockReturnValue(undefined as never);
        const triggerEvent = vi.spyOn(appContext, "triggerEvent").mockReturnValue(undefined as never);
        const api = makeApi();

        api.triggerCommand("jumpToNote" as never, { foo: 1 } as never);
        expect(triggerCommand).toHaveBeenCalledWith("jumpToNote", { foo: 1 });

        api.triggerEvent("noteSwitched" as never, { bar: 2 } as never);
        expect(triggerEvent).toHaveBeenCalledWith("noteSwitched", { bar: 2 });

        api.addTextToActiveContextEditor("hello");
        expect(triggerCommand).toHaveBeenCalledWith("addTextToActiveEditor", { text: "hello" });

        api.refreshIncludedNote("incl1");
        expect(triggerEvent).toHaveBeenCalledWith("refreshEmbeddedNote", { noteId: "incl1" });
    });

    it("getActiveNoteDetailWidget resolves through the executeInActiveNoteDetailWidget command callback", async () => {
        const widget = { kind: "detail" };
        vi.spyOn(appContext, "triggerCommand").mockImplementation(((_name: string, data: { callback: (w: unknown) => void }) => {
            data.callback(widget);
            return undefined;
        }) as never);
        expect(await makeApi().getActiveNoteDetailWidget()).toBe(widget);
    });

    it("getComponentByEl delegates to appContext.getComponentByEl", () => {
        const component = { id: "c" };
        const el = document.createElement("div");
        vi.spyOn(appContext, "getComponentByEl").mockReturnValue(component as never);
        expect(makeApi().getComponentByEl(el)).toBe(component);
    });
});

describe("active context accessors", () => {
    it("getActiveContextNote returns the note or throws when absent", () => {
        const note = buildNote({ title: "Active" });
        setTabManager({ getActiveContextNote: () => note });
        expect(makeApi().getActiveContextNote()).toBe(note);

        setTabManager({ getActiveContextNote: () => null });
        expect(() => makeApi().getActiveContextNote()).toThrow("No active context note found");
    });

    it("getActiveContext returns the context or throws when absent", () => {
        const ctx = { id: "ctx" };
        setTabManager({ getActiveContext: () => ctx });
        expect(makeApi().getActiveContext()).toBe(ctx);

        setTabManager({ getActiveContext: () => null });
        expect(() => makeApi().getActiveContext()).toThrow("No active context found");
    });

    it("getActiveMainContext returns the main context or throws when absent", () => {
        const ctx = { id: "main" };
        setTabManager({ getActiveMainContext: () => ctx });
        expect(makeApi().getActiveMainContext()).toBe(ctx);

        setTabManager({ getActiveMainContext: () => null });
        expect(() => makeApi().getActiveMainContext()).toThrow("No active main context found");
    });

    it("getNoteContexts / getMainNoteContexts / getActiveContextNotePath delegate to the tab manager", () => {
        const noteContexts = [{ a: 1 }];
        const mainContexts = [{ b: 2 }];
        setTabManager({
            getNoteContexts: () => noteContexts,
            getMainNoteContexts: () => mainContexts,
            getActiveContextNotePath: () => "root/abc"
        });
        const api = makeApi();
        expect(api.getNoteContexts()).toBe(noteContexts);
        expect(api.getMainNoteContexts()).toBe(mainContexts);
        expect(api.getActiveContextNotePath()).toBe("root/abc");
    });

    it("getActiveContextTextEditor returns the editor or throws when absent", async () => {
        const editor = { type: "ck" };
        setTabManager({ getActiveContext: () => ({ getTextEditor: () => Promise.resolve(editor) }) });
        expect(await makeApi().getActiveContextTextEditor()).toBe(editor);

        // The "no context" guard throws synchronously, before any Promise is returned.
        setTabManager({ getActiveContext: () => null });
        expect(() => makeApi().getActiveContextTextEditor()).toThrow("No active context found");
    });

    it("getActiveContextCodeEditor returns the editor or throws when absent", async () => {
        const editor = { type: "cm" };
        setTabManager({ getActiveContext: () => ({ getCodeEditor: () => Promise.resolve(editor) }) });
        expect(await makeApi().getActiveContextCodeEditor()).toBe(editor);

        setTabManager({ getActiveContext: () => null });
        expect(() => makeApi().getActiveContextCodeEditor()).toThrow("No active context found");
    });
});

describe("protection and hoisting", () => {
    it("protectNote protects a single note (non-recursively)", async () => {
        const protectNote = vi.spyOn(protectedSessionService, "protectNote").mockResolvedValue(undefined as never);
        // The public type over-declares a 3rd arg (typeof protectedSessionService.protectNote); the impl ignores it.
        await makeApi().protectNote("note1", true, false);
        expect(protectNote).toHaveBeenCalledWith("note1", true, false);
    });

    it("protectSubTree protects recursively", async () => {
        const protectNote = vi.spyOn(protectedSessionService, "protectNote").mockResolvedValue(undefined as never);
        // The public type over-declares a 3rd arg (typeof protectedSessionService.protectNote); the impl ignores it.
        await makeApi().protectSubTree("note1", false, true);
        expect(protectNote).toHaveBeenCalledWith("note1", false, true);
    });

    it("setHoistedNoteId forwards to the active context when present", () => {
        const setHoistedNoteId = vi.fn();
        setTabManager({ getActiveContext: () => ({ setHoistedNoteId }) });
        makeApi().setHoistedNoteId("note9");
        expect(setHoistedNoteId).toHaveBeenCalledWith("note9");
    });

    it("setHoistedNoteId is a no-op when there is no active context", () => {
        setTabManager({ getActiveContext: () => null });
        expect(() => makeApi().setHoistedNoteId("note9")).not.toThrow();
    });
});

describe("log", () => {
    beforeEach(() => vi.clearAllMocks());

    it("logs to the console, accumulates messages and schedules a spaced update per note", () => {
        const startNote = buildNote({ title: "Logger" });
        const consoleLog = vi.spyOn(console, "log").mockImplementation(() => {});
        const api = makeApi({ startNote });

        api.log("first", "message");
        api.log("second");

        const noteId = startNote.noteId;
        expect(consoleLog).toHaveBeenCalled();
        // Both messages should be accumulated under the start note's id.
        expect(api.logMessages[noteId]).toHaveLength(2);
        expect(api.logMessages[noteId][0]).toContain("first message");
        // The spaced update instance should be created once and reused across calls.
        expect(api.logSpacedUpdates[noteId]).toBeDefined();
    });

    it("flushes accumulated messages via apiLogMessages when the spaced update fires", async () => {
        vi.useFakeTimers();
        try {
            const startNote = buildNote({ title: "Logger2" });
            vi.spyOn(console, "log").mockImplementation(() => {});
            const triggerEvent = vi.spyOn(appContext, "triggerEvent").mockReturnValue(undefined as never);
            const api = makeApi({ startNote });
            const noteId = startNote.noteId;

            api.log("flushme");
            // SpacedUpdate.scheduleUpdate schedules a triggerUpdate via setTimeout.
            await vi.advanceTimersByTimeAsync(2000);

            expect(triggerEvent).toHaveBeenCalledWith("apiLogMessages", { noteId, messages: [expect.stringContaining("flushme")] });
            // After flushing, the per-note message buffer is reset to empty.
            expect(api.logMessages[noteId]).toEqual([]);
        } finally {
            vi.useRealTimers();
        }
    });
});

describe("notifications", () => {
    afterEach(() => {
        notificationStore.actionHandlers.value = new Map();
    });

    it("passes the API on to the store, naming the start note as the producer", async () => {
        const startNote = buildNote({ title: "Start" });
        const api = makeApi({ startNote });
        const created = { id: "spec" } as never;
        const handle = { id: "handle" } as never;
        const create = vi.spyOn(notificationStore, "create").mockResolvedValue(created);
        const update = vi.spyOn(notificationStore, "update").mockResolvedValue(null);
        const dismiss = vi.spyOn(notificationStore, "dismiss").mockResolvedValue();
        const getById = vi.spyOn(notificationStore, "getById").mockResolvedValue(null);
        const getByTag = vi.spyOn(notificationStore, "getByTag").mockResolvedValue([]);
        const createTransient = vi.spyOn(notificationStore, "createTransientNotification")
            .mockReturnValue(handle);

        expect(await api.notifications.create({ title: "T" })).toBe(created);
        expect(create).toHaveBeenCalledWith({ title: "T" }, startNote.noteId);
        expect(await api.notifications.update("spec", { title: "U" })).toBeNull();
        expect(update).toHaveBeenCalledWith("spec", { title: "U" });
        await api.notifications.dismiss({ id: "spec", raisedAt: "2026-11-27 10:00:00.000Z" });
        expect(dismiss).toHaveBeenCalledWith({ id: "spec", raisedAt: "2026-11-27 10:00:00.000Z" });
        await api.notifications.getById("spec");
        await api.notifications.getByTag("tag");
        expect(getById).toHaveBeenCalledWith("spec");
        expect(getByTag).toHaveBeenCalledWith("tag");
        expect(api.notifications.createTransientNotification({ title: "Run" })).toBe(handle);
        expect(createTransient)
            .toHaveBeenLastCalledWith({ title: "Run" }, undefined, startNote.noteId);
        api.notifications.createTransientNotification({ title: "Run" }, { scope: "window" });
        expect(createTransient)
            .toHaveBeenLastCalledWith({ title: "Run" }, { scope: "window" }, startNote.noteId);
    });

    it("names the render note that runs the script instead of the script's note", async () => {
        const startNote = buildNote({ title: "Dashboard script" });
        const renderNote = buildNote({
            "title": "Dashboard", "type": "render", "~renderNote": startNote.noteId
        });
        const otherRenderNote = buildNote({
            "title": "Other", "type": "render", "~renderNote": "spec0elsewhere"
        });
        const create = vi.spyOn(notificationStore, "create").mockResolvedValue(null);
        const createTransient = vi.spyOn(notificationStore, "createTransientNotification")
            .mockReturnValue({ id: "handle" } as never);

        const rendered = makeApi({ startNote, originEntity: renderNote });
        await rendered.notifications.create({ title: "Rendered" });
        rendered.notifications.createTransientNotification({ title: "Run" });
        await makeApi({ startNote, originEntity: otherRenderNote })
            .notifications.create({ title: "Elsewhere" });

        expect(create.mock.calls).toEqual([
            [ { title: "Rendered" }, renderNote.noteId ],
            [ { title: "Elsewhere" }, startNote.noteId ]
        ]);
        expect(createTransient)
            .toHaveBeenCalledWith({ title: "Run" }, undefined, renderNote.noteId);
    });

    it("registers handlers, but none under a built-in name or one no notification can give", () => {
        const api = makeApi();
        const handler = vi.fn();
        api.notifications.registerActionHandler("myscript:demo", handler);
        expect(api.notifications.getActionHandler("myscript:demo")).toBe(handler);

        expect(() => api.notifications.registerActionHandler("trilium:update", handler))
            .toThrow("reserved-name");
        expect(() => api.notifications.registerActionHandler("has spaces", handler))
            .toThrow("invalid-input");
        expect(() => api.notifications.registerActionHandler("myscript:x", "no" as never))
            .toThrow("invalid-input");
        expect(api.notifications.getActionHandler("trilium:update")).toBeUndefined();
    });
});

describe("reminders", () => {
    const waitForSync = vi.mocked(ws.waitForMaxKnownEntityChangeId);
    const reminder = {
        noteId: "n1", definition: "reminder:n1@2027-03-16 | Call", notifyBefore: "start" as const,
        startDate: "2027-03-16", description: "Call"
    };

    it("sends each method to its route, and waits for the writes to reach froca", async () => {
        const post = vi.spyOn(server, "postWithSilentErrors").mockImplementation(async (url) =>
            (url === "reminders/remove" ? { isRemoved: true } : reminder) as never);
        const get = vi.spyOn(server, "getWithSilentErrors")
            .mockResolvedValue([ reminder ] as never);
        const api = makeApi();

        waitForSync.mockClear();
        await expect(api.createReminder("n1", { startDate: "2027-03-16", description: "Call" }))
            .resolves.toEqual(reminder);
        expect(post).toHaveBeenLastCalledWith("reminders/create",
            { noteId: "n1", reminder: { startDate: "2027-03-16", description: "Call" } });
        expect(waitForSync).toHaveBeenCalledTimes(1);

        await api.searchForReminders("TODAY -> TODAY+6", { includeDismissed: true });
        expect(post).toHaveBeenLastCalledWith("reminders/search",
            { range: "TODAY -> TODAY+6", params: { includeDismissed: true } });
        await expect(api.getReminders("n/1")).resolves.toEqual([ reminder ]);
        expect(get).toHaveBeenCalledWith("reminders/note/n%2F1");
        expect(waitForSync).toHaveBeenCalledTimes(1);

        await expect(api.removeReminder(reminder)).resolves.toBe(true);
        await expect(api.removeReminder(reminder.definition)).resolves.toBe(true);
        expect(post.mock.calls.slice(-2).map(([ url, body ]) => [ url, body ])).toEqual([
            [ "reminders/remove", { definition: reminder.definition } ],
            [ "reminders/remove", { definition: reminder.definition } ]
        ]);
        expect(waitForSync).toHaveBeenCalledTimes(3);
    });

    it("rejects with an error whose message is the code of the refusal", async () => {
        const api = makeApi();
        const post = vi.spyOn(server, "postWithSilentErrors");
        post.mockRejectedValueOnce(JSON.stringify({ code: "invalid-date" }));
        await expect(api.createReminder("n1", { startDate: "2027-3-16" }))
            .rejects.toThrow(new Error("invalid-date"));
        post.mockRejectedValueOnce(JSON.stringify({ code: "shared-labels" }));
        await expect(api.removeReminder(null as never)).rejects.toThrow(new Error("shared-labels"));
        // A failure without a known code, such as a status 500, is `internal`.
        for (const failure of [ JSON.stringify({ message: "internal" }), "not json",
            { code: "other" }, null ]) {
            post.mockRejectedValueOnce(failure);
            await expect(api.searchForReminders("TODAY")).rejects.toThrow(new Error("internal"));
        }
        vi.spyOn(server, "getWithSilentErrors").mockRejectedValueOnce({ code: "not-initialized" });
        await expect(api.getReminders("n1")).rejects.toThrow(new Error("not-initialized"));
    });
});
