import { HANDWRITING_MIME } from "@triliumnext/commons/src/lib/notes.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import LoadResults from "../services/load_results.js";
import type { ViewScope } from "../services/navigation_state.js";
import options from "../services/options.js";
import { loadPlugins } from "../plugins/plugins.js";
import protectedSessionHolder from "../services/protected_session_holder.js";
import server from "../services/server.js";
import utils from "../services/utils.js";
import { buildNote } from "../test/easy-froca.js";
import appContext from "./app_context.js";
import NoteContext, { openInCurrentNoteContext } from "./note_context.js";
import type TabManager from "./tab_manager.js";

const dialogMock = vi.hoisted(() => ({
    loaded: false, closeActiveDialog: vi.fn(), confirm: vi.fn(async () => false)
}));
vi.mock("../services/dialog.js", () => {
    dialogMock.loaded = true;
    return {
        closeActiveDialog: dialogMock.closeActiveDialog,
        default: { confirm: dialogMock.confirm }
    };
});

describe("NoteContext.isCommandTarget", () => {
    it("matches a command with its own ntxId, or one without an ntxId while it is the active context", () => {
        const tabManager = appContext.tabManager;
        appContext.tabManager = { activeNtxId: "tab" } as TabManager;
        try {
            const tab = new NoteContext("tab");
            const popup = new NoteContext("_popup-editor");

            expect(popup.isCommandTarget("_popup-editor")).toBe(true);
            expect(tab.isCommandTarget("_popup-editor")).toBe(false);
            expect(tab.isCommandTarget(undefined)).toBe(true);
            expect(popup.isCommandTarget(undefined)).toBe(false);
        } finally {
            appContext.tabManager = tabManager;
        }
    });
});

describe("NoteContext read-only capability", () => {
    let noteContext: NoteContext;

    beforeEach(() => {
        noteContext = new NoteContext();
    });

    it("reports a collection read-only only where its view honours the label", async () => {
        // A list or a grid wearing #readOnly is still editable, so reporting it would put a
        // read-only badge over a collection that can be changed.
        const viewTypes = [
            [ "board", true ], [ "calendar", true ], [ "dashboard", true ], [ "geoMap", true ],
            [ "presentation", true ], [ "table", true ], [ "list", false ], [ "grid", false ]
        ] as const;
        for (const [ viewType, expected ] of viewTypes) {
            const note = buildNote({
                "title": viewType, "type": "book", "#viewType": viewType, "#readOnly": ""
            });
            noteContext.noteId = note.noteId;

            expect(await noteContext.isReadOnly(), viewType).toBe(expected);
        }
    });

    it("reports the note maps and render notes read-only under the label", async () => {
        for (const type of [ "noteMap", "relationMap", "render" ] as const) {
            const note = buildNote({ "title": type, "type": type, "#readOnly": "" });
            noteContext.noteId = note.noteId;

            expect(await noteContext.isReadOnly(), type).toBe(true);
        }
    });

    it("leaves a geo map editable unless locked, or while temporarily unlocked", async () => {
        const unlocked = buildNote({
            "title": "Unlocked map", "type": "book", "#viewType": "geoMap"
        });
        noteContext.noteId = unlocked.noteId;
        expect(await noteContext.isReadOnly()).toBe(false);

        const locked = buildNote({
            "title": "Locked map", "type": "book", "#viewType": "geoMap", "#readOnly": ""
        });
        noteContext.noteId = locked.noteId;
        expect(await noteContext.isReadOnly()).toBe(true);

        // What the read-only badge does when it is clicked: the label stays, the tab stops
        // honouring it.
        if (noteContext.viewScope) noteContext.viewScope.readOnlyTemporarilyDisabled = true;
        expect(await noteContext.isReadOnly()).toBe(false);
    });

    it("keeps a large handwriting note editable, which a code note of that size is not", async () => {
        options.load({ autoReadonlySizeCode: 100 });
        const content = JSON.stringify({ version: 2, paper: "blank", objects: [ { id: "s1", w: 3, p: Array(100).fill(1) } ] });
        const code = buildNote({ title: "Script", type: "code", mime: "application/javascript", content });
        noteContext.noteId = code.noteId;
        expect(await noteContext.isReadOnly()).toBe(true);

        // A drawing grows with every stroke, and its widget honours #readOnly alone.
        const drawing = buildNote({
            title: "Drawing", type: "code", mime: "application/vnd.triliumnotes.handwriting+json", content
        });
        noteContext.noteId = drawing.noteId;
        noteContext.resetViewScope();
        expect(noteContext.isReadOnlyIfKnown()).toBe(false);
        expect(await noteContext.isReadOnly()).toBe(false);

        const locked = buildNote({
            "title": "Locked drawing", "type": "code", "mime": "application/vnd.triliumnotes.handwriting+json",
            "content": content, "#readOnly": ""
        });
        noteContext.noteId = locked.noteId;
        noteContext.resetViewScope();
        expect(await noteContext.isReadOnly()).toBe(true);
    });

    it("makes a plugin note read-only by its label alone, where its note type says it can be", async () => {
        await installPluginNoteTypes();
        options.load({ autoReadonlySizeCode: 1 });
        const large = buildNote({ title: "Diagram", type: "plugin", mime: "application/vnd.jgraph.mxfile", content: "<mxfile/>" });
        noteContext.noteId = large.noteId;
        expect(await noteContext.isReadOnly()).toBe(false);

        const locked = buildNote({
            "title": "Locked diagram", "type": "plugin", "mime": "application/vnd.jgraph.mxfile", "#readOnly": ""
        });
        noteContext.noteId = locked.noteId;
        noteContext.resetViewScope();
        expect(await noteContext.isReadOnly()).toBe(true);

        const viewScope = noteContext.viewScope;
        if (viewScope) viewScope.readOnlyTemporarilyDisabled = true;
        expect(await noteContext.isReadOnly()).toBe(false);

        // A note type that does not say so has nothing to lock, and gets no badge.
        const viewer = buildNote({
            "title": "Locked viewer", "type": "plugin", "mime": "application/x-viewer", "#readOnly": ""
        });
        noteContext.noteId = viewer.noteId;
        noteContext.resetViewScope();
        expect(await noteContext.isReadOnly()).toBe(false);
        vi.restoreAllMocks();
    });

    it("keeps a note whose content cannot be saved read-only, even once editing is enabled", async () => {
        const note = buildNote({ title: "Help page", type: "text" });
        note.isContentWritable = false;
        noteContext.noteId = note.noteId;
        expect(await noteContext.isReadOnly()).toBe(true);

        noteContext.resetViewScope();
        const viewScope = noteContext.viewScope;
        expect(viewScope).toBeTruthy();
        if (viewScope) viewScope.readOnlyTemporarilyDisabled = true;
        expect(await noteContext.isReadOnly()).toBe(true);
    });
});

describe("NoteContext view scope", () => {
    it("keeps its own copy of the view scope it is given", async () => {
        buildNote({ id: "root", title: "root", children: [ { id: "blocks", title: "Blocks" } ] });
        const viewScope: ViewScope = { block: "a" };
        const noteContext = new NoteContext();

        await noteContext.setNote("root/blocks", {
            viewScope, skipRecentNotes: true, triggerSwitchEvent: false
        });
        expect(noteContext.viewScope).toEqual({ block: "a", viewMode: "default" });

        // What `consumeBlockReference()` does once it has scrolled to the block.
        if (noteContext.viewScope) noteContext.viewScope.block = undefined;
        expect(viewScope).toEqual({ block: "a" });
    });

    it("closes the open dialog when it switches notes, loading the dialogs only for one", async () => {
        buildNote({
            id: "root", title: "root", children: [
                { id: "first", title: "First" }, { id: "second", title: "Second" }, { id: "third", title: "Third" }
            ]
        });
        const noteContext = new NoteContext();
        const navigate = (notePath: string, keepActiveDialog?: boolean) => noteContext.setNote(notePath, {
            skipRecentNotes: true, triggerSwitchEvent: false, keepActiveDialog
        });

        await navigate("root/first");
        expect(dialogMock.loaded).toBe(false);

        glob.activeDialog = $("<div>");
        try {
            await navigate("root/second", true);
            expect(dialogMock.closeActiveDialog).not.toHaveBeenCalled();
            await navigate("root/third");
            expect(dialogMock.closeActiveDialog).toHaveBeenCalledOnce();
        } finally {
            glob.activeDialog = null;
        }
    });

    it("stays on the open note when it is navigated to again", async () => {
        buildNote({
            id: "root", title: "root", children: [ { id: "reopened", title: "Reopened" } ]
        });
        const noteContext = new NoteContext();
        const navigate = (viewScope?: ViewScope) => noteContext.setNote("root/reopened", {
            viewScope, skipRecentNotes: true, triggerSwitchEvent: false
        });

        await navigate();
        expect(await noteContext.isReadOnly()).toBe(false);
        const shownScope = noteContext.viewScope;
        expect(shownScope).toEqual({ viewMode: "default", isReadOnly: false });
        // What the "Edit" button of a read-only note and `consumeBookmark()` write into the scope.
        if (shownScope) {
            shownScope.readOnlyTemporarilyDisabled = true;
            shownScope.bookmark = undefined;
        }

        await navigate();
        expect(noteContext.viewScope).toBe(shownScope);

        await navigate({ bookmark: "intro" });
        expect(noteContext.viewScope).toEqual({ viewMode: "default", bookmark: "intro" });
    });

    it("saves a hoisted tab with its workspace, also while it shows no note", () => {
        const { tabManager } = appContext;
        const noteContext = new NoteContext("hoistedTab", "workspace");
        appContext.tabManager = {
            activeNtxId: "hoistedTab", noteContexts: [ noteContext ]
        } as unknown as TabManager;
        try {
            for (const notePath of [ "root/workspace/shown", null ]) {
                noteContext.notePath = notePath;
                expect(noteContext.getPojoState()).toMatchObject({
                    ntxId: "hoistedTab", hoistedNoteId: "workspace", notePath, active: true
                });
            }
        } finally {
            appContext.tabManager = tabManager;
        }
    });

    it("saves the note a tab shows without the editing state of its view", async () => {
        buildNote({ id: "root", title: "root", children: [ { id: "edited", title: "Edited" } ] });
        const noteContext = new NoteContext();
        await noteContext.setNote("root/edited", {
            viewScope: { viewMode: "source" }, skipRecentNotes: true, triggerSwitchEvent: false
        });
        const { viewScope } = noteContext;
        if (viewScope) {
            viewScope.isReadOnly = true;
            viewScope.readOnlyTemporarilyDisabled = true;
        }

        const { tabManager } = appContext;
        appContext.tabManager = { activeNtxId: noteContext.ntxId } as TabManager;
        try {
            expect(noteContext.getPojoState()?.viewScope).toEqual({ viewMode: "source" });
        } finally {
            appContext.tabManager = tabManager;
        }
        expect(noteContext.viewScope).toEqual({
            viewMode: "source", isReadOnly: true, readOnlyTemporarilyDisabled: true
        });
    });
});

describe("NoteContext on a phone", () => {
    // `tree.resolveNotePath()` reads the active note path from the tab manager.
    const { tabManager } = appContext;
    beforeEach(() => {
        appContext.tabManager = { getActiveContextNotePath: () => null } as unknown as TabManager;
    });
    afterEach(() => {
        appContext.tabManager = tabManager;
        vi.restoreAllMocks();
    });

    it("shows a note it opens, but stays on the tree when hoisting opens one", async () => {
        buildNote({ id: "root", title: "root", children: [
            { id: "elsewhere", title: "Elsewhere" },
            { id: "workspace", title: "Workspace", "#workspace": "", children: [ { id: "inside", title: "Inside" } ] }
        ] });
        vi.spyOn(utils, "isMobile").mockReturnValue(true);
        const noteContext = new NoteContext();
        const triggerCommand = vi.spyOn(noteContext, "triggerCommand");
        const screenSwitches = () => triggerCommand.mock.calls.filter(([ name ]) => name === "setActiveScreen");

        await noteContext.setNote("root/elsewhere", { skipRecentNotes: true, triggerSwitchEvent: false });
        expect(screenSwitches()).toEqual([ [ "setActiveScreen", { screen: "detail" } ] ]);

        triggerCommand.mockClear();
        // The open note lies outside the workspace, so hoisting opens the workspace note.
        await noteContext.setHoistedNoteId("workspace");
        expect(noteContext.notePath).toBe("root/workspace");
        expect(screenSwitches()).toEqual([]);
    });

    it("shows the open note again when it is opened from the tree", async () => {
        buildNote({ id: "root", title: "root", children: [ { id: "today", title: "Today" } ] });
        vi.spyOn(utils, "isMobile").mockReturnValue(true);
        const noteContext = new NoteContext();
        const triggerCommand = vi.spyOn(noteContext, "triggerCommand");
        const screenSwitches = () => triggerCommand.mock.calls
            .filter(([ name ]) => name === "setActiveScreen");
        const opts = { skipRecentNotes: true, triggerSwitchEvent: false };

        await noteContext.setNote("root/today", opts);
        triggerCommand.mockClear();

        // Going back to the tree leaves the note open in the tab; the daily note launcher then
        // opens it again by its ID (#13230).
        await noteContext.setNote("today", opts);
        expect(noteContext.notePath).toBe("root/today");
        expect(screenSwitches()).toEqual([ [ "setActiveScreen", { screen: "detail" } ] ]);

        triggerCommand.mockClear();
        await noteContext.setNote("today", { ...opts, keepScreen: true });
        expect(screenSwitches()).toEqual([]);
    });
});

describe("NoteContext navigation", () => {
    const { tabManager } = appContext;
    let noteContext: NoteContext;
    const quiet = { skipRecentNotes: true, triggerSwitchEvent: false };

    beforeEach(() => {
        vi.stubGlobal("logError", vi.fn());
        noteContext = new NoteContext("tab");
        appContext.tabManager = {
            activeNtxId: "tab",
            noteContexts: [ noteContext ],
            getActiveContextNotePath: () => null
        } as unknown as TabManager;
        buildNote({ id: "root", title: "root", children: [
            { id: "outside", title: "Outside" },
            { id: "hoisted", title: "Hoisted", children: [ { id: "within", title: "Within" } ] },
            { id: "_hidden", title: "Hidden", children: [
                { id: "_lbRoot", title: "Launch bar", children: [
                    { id: "myLauncher", title: "Launcher", type: "launcher" }
                ] },
                { id: "_options", title: "Options", children: [
                    { id: "_optionsAppearance", title: "Appearance" }
                ] },
                { id: "_other", title: "Other" },
                { "id": "_kept", "title": "Kept", "#keepCurrentHoisting": "" }
            ] }
        ] });
    });

    afterEach(() => {
        appContext.tabManager = tabManager;
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it("stays on its note without a target, or when the user keeps the hoisting", async () => {
        await noteContext.setNote("root/hoisted/within", quiet);
        noteContext.hoistedNoteId = "hoisted";

        expect(await noteContext.setNote("", quiet)).toBeUndefined();
        // An address without a note path.
        expect(await noteContext.setNote("?viewMode=source", quiet)).toBeUndefined();
        expect(logError).toHaveBeenCalledOnce();
        expect(dialogMock.confirm).not.toHaveBeenCalled();

        expect(await noteContext.setNote("root/outside", quiet)).toBeUndefined();
        expect(dialogMock.confirm).toHaveBeenCalledOnce();
        expect(noteContext.notePath).toBe("root/hoisted/within");
    });

    it("hoists the part of the hidden subtree that the note is in", async () => {
        const hoistedFor = async (notePath: string) => {
            const context = new NoteContext();
            await context.setNote(notePath, quiet);
            return context.hoistedNoteId;
        };
        expect(await hoistedFor("root/_hidden/_lbRoot/myLauncher")).toBe("_lbRoot");
        expect(await hoistedFor("root/_hidden/_options/_optionsAppearance")).toBe("_options");
        expect(await hoistedFor("root/_hidden/_other")).toBe("_hidden");
        expect(await hoistedFor("root/_hidden/_kept")).toBe("root");
        expect(await hoistedFor("root/outside")).toBe("root");
    });

    it("announces a hoisting once, and gives it up again", async () => {
        await noteContext.setNote("root/hoisted/within", quiet);
        const triggerEvent = vi.spyOn(noteContext, "triggerEvent");
        await noteContext.setHoistedNoteId("hoisted");
        await noteContext.setHoistedNoteId("hoisted");
        expect(triggerEvent.mock.calls).toEqual([
            [ "hoistedNoteChanged", { noteId: "hoisted", ntxId: "tab" } ]
        ]);
        await noteContext.unhoist();
        expect(noteContext.hoistedNoteId).toBe("root");
        expect(noteContext.notePath).toBe("root/hoisted/within");
    });

    it("keeps the data of its widgets for another view, not for another note", async () => {
        await noteContext.setNote("root/outside", quiet);
        noteContext.setContextData("typeWidgetNote", { noteId: "outside" });
        noteContext.setContextData("saveState", { state: "saved" });
        const triggerEvent = vi.spyOn(noteContext, "triggerEvent");
        const changes = () => triggerEvent.mock.calls
            .filter(([ name ]) => name === "contextDataChanged").map(([ , data ]) => data);

        await noteContext.setNote("root/outside", { ...quiet, viewScope: { viewMode: "source" } });
        expect(noteContext.getContextData("typeWidgetNote")).toEqual({ noteId: "outside" });
        noteContext.clearContextData("saveState");
        expect(noteContext.hasContextData("saveState")).toBe(false);
        expect(changes()).toEqual([ { noteContext, key: "saveState", value: undefined } ]);

        await noteContext.setNote("root/hoisted", quiet);
        expect(noteContext.hasContextData("typeWidgetNote")).toBe(false);
        expect(changes().at(-1)).toEqual({ noteContext, key: "typeWidgetNote", value: undefined });
    });

    it("forgets its note and the parent of the note once emptied, not its hoisting", async () => {
        await noteContext.setNote("root/hoisted/within", quiet);
        noteContext.hoistedNoteId = "hoisted";
        expect([ noteContext.noteId, noteContext.parentNoteId ]).toEqual([ "within", "hoisted" ]);
        noteContext.setEmpty();
        expect([ noteContext.notePath, noteContext.noteId, noteContext.parentNoteId ])
            .toEqual([ null, null, null ]);
        expect(noteContext.hoistedNoteId).toBe("hoisted");
    });

    it("adds a note to the recent ones after five seconds on it, unless read-only", async () => {
        vi.useFakeTimers();
        // The tray of the desktop app lists the recent notes.
        const reloadTray = vi.spyOn(utils, "reloadTray").mockReturnValue(undefined);
        const post = vi.spyOn(server, "post").mockResolvedValue(undefined);
        options.load({ databaseReadonly: "true" });
        await noteContext.setNote("root/hoisted", { triggerSwitchEvent: false });
        await vi.advanceTimersByTimeAsync(5000);
        options.load({ databaseReadonly: "false" });
        // Left before the five seconds are over.
        await noteContext.setNote("root/hoisted/within", { triggerSwitchEvent: false });
        await noteContext.setNote("root/outside", { triggerSwitchEvent: false });
        await vi.advanceTimersByTimeAsync(4999);
        expect(post).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1);
        expect(post.mock.calls)
            .toEqual([ [ "recent-notes", { noteId: "outside", notePath: "root/outside" } ] ]);
        expect(reloadTray).toHaveBeenCalledOnce();
    });

    it("empties itself once its note is deleted, and only then", async () => {
        await noteContext.setNote("root/outside", quiet);
        const reload = (noteId: string, isDeleted: boolean) => {
            const loadResults = new LoadResults([
                { entityName: "notes", entityId: noteId, entity: { isDeleted } }
            ] as unknown as ConstructorParameters<typeof LoadResults>[0]);
            loadResults.addNote(noteId, "server");
            return noteContext.entitiesReloadedEvent({ loadResults });
        };
        await reload("hoisted", true);
        await reload("outside", false);
        expect(noteContext.notePath).toBe("root/outside");

        const triggerEvent = vi.spyOn(noteContext, "triggerEvent");
        await reload("outside", true);
        expect([ noteContext.noteId, noteContext.notePath ]).toEqual([ null, null ]);
        expect(triggerEvent)
            .toHaveBeenCalledExactlyOnceWith("noteSwitched", { noteContext, notePath: null });
    });

    it("becomes a tab of its own once its main pane is gone", () => {
        const main = new NoteContext("main");
        const split = new NoteContext("split", "root", "main");
        const contexts = [ main ];
        appContext.tabManager = {
            getNoteContextById(ntxId: string) {
                const found = contexts.find((nc) => nc.ntxId === ntxId);
                if (!found) throw new Error("Not found.");
                return found;
            }
        } as unknown as TabManager;
        expect(split.getMainContext()).toBe(main);
        contexts.length = 0;
        expect(split.getMainContext()).toBe(split);
        expect(split.isMainContext()).toBe(true);
    });

    it("names the note in the title, with its view and its attachment", async () => {
        expect(await noteContext.getNavigationTitle()).toBeNull();
        await noteContext.setNote("root/outside", quiet);
        expect(await noteContext.getNavigationTitle()).toBe("Outside");

        const { note } = noteContext;
        if (!note) throw new Error("The context shows no note.");
        note.getAttachments = async () =>
            [ { attachmentId: "att1", title: "photo.png" } ] as unknown as
                Awaited<ReturnType<typeof note.getAttachments>>;
        const showAttachment = (attachmentId: string) => noteContext.setNote("root/outside", {
            ...quiet, viewScope: { viewMode: "attachments", attachmentId }
        });
        await showAttachment("att1");
        expect(await noteContext.getNavigationTitle()).toBe("Outside: attachments: photo.png");
        await showAttachment("deleted");
        expect(await noteContext.getNavigationTitle()).toBe("Outside: attachments");
    });

    it("asks its own widgets for the editors, and gives up after a while", async () => {
        vi.useFakeTimers();
        const triggerCommand = vi.spyOn(appContext, "triggerCommand");
        const answer = {};
        triggerCommand.mockImplementation((_name, data) => {
            (data as { resolve(value: unknown): void }).resolve(answer);
            return undefined;
        });
        expect(await noteContext.getTextEditor()).toBe(answer);
        expect(await noteContext.getCodeEditor()).toBe(answer);
        expect(await noteContext.getContentElement()).toBe(answer);
        expect(await noteContext.getTypeWidget()).toBe(answer);
        expect(triggerCommand.mock.calls).toEqual([
            "executeWithTextEditor", "executeWithCodeEditor",
            "executeWithContentElement", "executeWithTypeWidget"
        ].map((name) => [ name, expect.objectContaining({ ntxId: "tab" }) ]));

        triggerCommand.mockReturnValue(undefined);
        const unanswered = noteContext.getCodeEditor();
        await vi.advanceTimersByTimeAsync(200);
        expect(await unanswered).toBeNull();
    });
});

describe("NoteContext auto read-only", () => {
    it("locks a text above the limit, unless it opts out or has no content", async () => {
        options.load({ autoReadonlySizeText: 10, databaseReadonly: "false" });
        const isReadOnly = async (note: ReturnType<typeof buildNote>) => {
            const context = new NoteContext();
            context.noteId = note.noteId;
            expect(context.isReadOnlyIfKnown()).toBeUndefined();
            const answer = await context.isReadOnly();
            // The decision holds for the view, whatever its content grows to.
            expect(context.isReadOnlyIfKnown()).toBe(answer);
            return answer;
        };
        const content = "a".repeat(11);

        expect(await isReadOnly(buildNote({ title: "Long", content }))).toBe(true);
        expect(await isReadOnly(buildNote({ title: "At the limit", content: "a".repeat(10) })))
            .toBe(false);
        expect(await isReadOnly(
            buildNote({ title: "Opted out", content, "#autoReadOnlyDisabled": "" }))).toBe(false);
        const contentless = buildNote({ title: "No content", content });
        contentless.getBlob = async () => null;
        expect(await isReadOnly(contentless)).toBe(false);
    });

    it("locks a note in its source view or in a read-only database", async () => {
        options.load({ autoReadonlySizeText: 10, databaseReadonly: "false" });
        const context = new NoteContext();
        expect(await context.isReadOnly()).toBe(false);
        context.noteId = buildNote({ title: "Plain" }).noteId;
        context.viewScope = { viewMode: "source" };
        expect(await context.isReadOnly()).toBe(true);

        context.viewScope = { viewMode: "default" };
        options.load({ databaseReadonly: "true" });
        expect(await context.isReadOnly()).toBe(true);
        options.load({ databaseReadonly: "false" });
        expect(await context.isReadOnly()).toBe(false);
    });
});

describe("NoteContext.hasNoteList", () => {
    const children = [ { title: "Child" } ];

    function hasNoteList(
        definition: Partial<Parameters<typeof buildNote>[0]>, viewMode = "default"
    ) {
        const context = new NoteContext();
        context.noteId = buildNote({ title: "Parent", ...definition }).noteId;
        context.viewScope = { viewMode: viewMode as ViewScope["viewMode"] };
        return context.hasNoteList();
    }

    it("lists the children of texts, code notes and collections in their normal view", () => {
        expect(hasNoteList({ children })).toBe(true);
        expect(hasNoteList({ children }, "contextual-help")).toBe(true);
        expect(hasNoteList({ type: "code", mime: "text/css", children })).toBe(true);
        expect(hasNoteList({ type: "book", children })).toBe(true);

        expect(new NoteContext().hasNoteList()).toBe(false);
        expect(hasNoteList({})).toBe(false);
        expect(hasNoteList({ children }, "source")).toBe(false);
        expect(hasNoteList({ type: "search", children })).toBe(false);
        expect(hasNoteList({ type: "canvas", children })).toBe(false);
        expect(hasNoteList({ children, "#hideChildrenOverview": "" })).toBe(false);
        expect(hasNoteList({ type: "code", mime: HANDWRITING_MIME, children })).toBe(false);
        expect(hasNoteList({
            type: "code", mime: "text/x-sqlite;schema=trilium", children
        })).toBe(false);
        expect(hasNoteList({
            type: "code", mime: "application/json", children, "#iconPack": "my-pack"
        })).toBe(false);
    });

    it("draws a view such as a board without children, but not a locked collection", () => {
        expect(hasNoteList({ type: "book", "#viewType": "board" })).toBe(true);
        for (const viewType of [ "list", "grid" ]) {
            expect(hasNoteList({ type: "book", "#viewType": viewType })).toBe(false);
        }
        expect(hasNoteList({ type: "book" })).toBe(false);

        const locked = buildNote({ title: "Locked", type: "book", children });
        locked.isProtected = true;
        const context = new NoteContext();
        context.noteId = locked.noteId;
        context.viewScope = { viewMode: "default" };
        const session = vi.spyOn(protectedSessionHolder, "isProtectedSessionAvailable")
            .mockReturnValue(false);
        expect(context.hasNoteList()).toBe(false);
        session.mockReturnValue(true);
        expect(context.hasNoteList()).toBe(true);
        session.mockRestore();
    });
});

describe("openInCurrentNoteContext", () => {
    const { tabManager } = appContext;

    afterEach(() => {
        appContext.tabManager = tabManager;
        document.body.replaceChildren();
    });

    it("opens the note in the pane of the click, and activates that pane", async () => {
        const fakeContext = (ntxId: string) => ({ ntxId, setNote: vi.fn(async () => undefined) });
        const active = fakeContext("active");
        const clicked = fakeContext("clicked");
        const redirected = fakeContext("redirected");
        const activateNoteContext = vi.fn();
        const openContextWithNote = vi.fn();
        const getActiveContext = vi.fn((): unknown => active);
        appContext.tabManager = {
            getNoteContextById: (ntxId: string) => (ntxId === "clicked" ? clicked : null),
            getActiveContext, activateNoteContext, openContextWithNote
        } as unknown as TabManager;
        const pane = document.body.appendChild(document.createElement("div"));
        pane.dataset.ntxId = "clicked";
        const link = pane.appendChild(document.createElement("a"));

        openInCurrentNoteContext({ target: link }, "root/n1", { viewMode: "source" });
        expect(clicked.setNote)
            .toHaveBeenCalledExactlyOnceWith("root/n1", { viewScope: { viewMode: "source" } });
        await vi.waitFor(() => expect(activateNoteContext).toHaveBeenLastCalledWith("clicked"));

        // A pinned tab hands the note over to a new one.
        clicked.setNote.mockResolvedValueOnce(redirected as unknown as undefined);
        openInCurrentNoteContext({ target: link }, "root/n1");
        await vi.waitFor(() => expect(activateNoteContext).toHaveBeenLastCalledWith("redirected"));

        activateNoteContext.mockClear();
        openInCurrentNoteContext(null, "root/n2");
        expect(active.setNote)
            .toHaveBeenCalledExactlyOnceWith("root/n2", { viewScope: undefined });
        await Promise.resolve();
        expect(activateNoteContext).not.toHaveBeenCalled();
        expect(openContextWithNote).not.toHaveBeenCalled();

        getActiveContext.mockReturnValue(null);
        openInCurrentNoteContext(null, "root/n3");
        expect(openContextWithNote).toHaveBeenCalledExactlyOnceWith(
            "root/n3", { viewScope: undefined, activate: true });
    });
});

/** Installs a plugin whose diagram note type can be read-only and whose viewer note type cannot. */
async function installPluginNoteTypes() {
    vi.spyOn(server, "get").mockResolvedValue([ {
        manifest: {
            id: "shapes", name: "Shapes", version: "1.0.0", apiVersion: 1,
            noteTypes: [
                { mime: "application/vnd.jgraph.mxfile", title: "Diagram", readOnly: true },
                { mime: "application/x-viewer", title: "Viewer" }
            ]
        },
        entryAttachmentId: "shapes"
    } ]);
    await loadPlugins();
}
