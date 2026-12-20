import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ViewScope } from "../services/navigation_state.js";
import options from "../services/options.js";
import { loadPlugins } from "../plugins/plugins.js";
import server from "../services/server.js";
import utils from "../services/utils.js";
import { buildNote } from "../test/easy-froca.js";
import appContext from "./app_context.js";
import NoteContext from "./note_context.js";
import type TabManager from "./tab_manager.js";

const dialogMock = vi.hoisted(() => ({ loaded: false, closeActiveDialog: vi.fn() }));
vi.mock("../services/dialog.js", () => {
    dialogMock.loaded = true;
    return { closeActiveDialog: dialogMock.closeActiveDialog };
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
