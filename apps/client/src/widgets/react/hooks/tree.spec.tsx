import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import appContext, { type EventData, type EventNames } from "../../../components/app_context";
import Component from "../../../components/component";
import type NoteContext from "../../../components/note_context";
import LoadResults from "../../../services/load_results";
import tree from "../../../services/tree";
import { buildNote } from "../../../test/easy-froca";
import { renderInto } from "../../../test/render";
import { ParentComponent } from "../react_utils";
import { useActiveNoteContext, useGetContextData, useNoteTitle } from "./tree";

const originalTabManager = appContext.tabManager;
let host: Component;

beforeEach(() => {
    host = new Component();
});

afterEach(() => {
    appContext.tabManager = originalTabManager;
    vi.restoreAllMocks();
});

describe("useActiveNoteContext", () => {
    let active: NoteContext | null;

    beforeEach(() => {
        active = contextOf("tab1", "first");
        appContext.tabManager = {
            getActiveContext: () => active
        } as unknown as typeof appContext.tabManager;
    });

    it("follows the active tab, and the changes of that tab alone", async () => {
        const current = await draw(() => useActiveNoteContext());
        expect(current()).toMatchObject({
            ntxId: "tab1", noteId: "first", notePath: "root/first", hoistedNoteId: "root",
            componentId: host.componentId
        });
        expect(current().note?.noteId).toBe("first");

        active = contextOf("tab2", "second");
        await send("activeContextChanged", { noteContext: active });
        expect(current()).toMatchObject({
            ntxId: "tab2", noteId: "second", notePath: "root/second"
        });
        expect(current().note?.noteId).toBe("second");

        await send("hoistedNoteChanged", { noteId: "elsewhere", ntxId: "tab1" });
        expect(current().hoistedNoteId).toBe("root");
        await send("hoistedNoteChanged", { noteId: "second", ntxId: "tab2" });
        expect(current().hoistedNoteId).toBe("second");
    });

    it("looks for the new place of its note within the hoisting of the active tab", async () => {
        const resolve = vi.spyOn(tree, "resolveNotePath").mockResolvedValue("root/new/second");
        const current = await draw(() => useActiveNoteContext());
        active = Object.assign(contextOf("tab2", "second"), { hoistedNoteId: "workspace" });
        await send("activeContextChanged", { noteContext: active });
        expect(current().hoistedNoteId).toBe("workspace");

        await send("entitiesReloaded", { loadResults: branchChangeOf("other") });
        expect(resolve).not.toHaveBeenCalled();
        await send("entitiesReloaded", { loadResults: branchChangeOf("second") });
        expect(resolve).toHaveBeenCalledExactlyOnceWith("root/second", "workspace");
    });

    it("shows no note once no tab is active, and redraws when its own changes type", async () => {
        const current = await draw(() => {
            const { note, noteId, ntxId } = useActiveNoteContext();
            return { noteId, ntxId, type: note?.type };
        });
        expect(current()).toEqual({ noteId: "first", ntxId: "tab1", type: "text" });

        const other = buildNote({ id: "other", title: "Other" });
        Object.assign(active?.note ?? {}, { type: "code" });
        await send("noteTypeMimeChanged", { noteId: other.noteId });
        expect(current().type).toBe("text");
        await send("noteTypeMimeChanged", { noteId: "first" });
        expect(current().type).toBe("code");

        active = null;
        await send("activeContextChanged", {});
        expect(current()).toMatchObject({ noteId: undefined, ntxId: undefined });
    });

    it("tells when a read-only note is unlocked, until the tab shows another", async () => {
        const current = await draw(() => useActiveNoteContext());
        const unlocked = { viewScope: { readOnlyTemporarilyDisabled: true } };
        await send("readOnlyTemporarilyDisabled", { noteContext: { ntxId: "tab2", ...unlocked } });
        expect(current().isReadOnlyTemporarilyDisabled).toBeFalsy();
        await send("readOnlyTemporarilyDisabled", { noteContext: { ntxId: "tab1", ...unlocked } });
        expect(current().isReadOnlyTemporarilyDisabled).toBe(true);

        active = contextOf("tab1", "second");
        await send("noteSwitched", { noteContext: active, notePath: "root/second" });
        expect(current().noteId).toBe("second");
        expect(current().isReadOnlyTemporarilyDisabled).toBeFalsy();
    });

    it("works before the tabs exist, and reads the data its context holds", async () => {
        appContext.tabManager = undefined as unknown as typeof appContext.tabManager;
        const current = await draw(() => [ useActiveNoteContext(), useGetContextData("toc") ]);
        expect(current()[0]).toMatchObject({ ntxId: undefined, noteId: undefined });
        expect(current()[1]).toBeUndefined();

        const toc = { headings: [] };
        active = Object.assign(contextOf("tab1", "first"), { getContextData: () => toc });
        appContext.tabManager = {
            getActiveContext: () => active
        } as unknown as typeof appContext.tabManager;
        await send("setNoteContext", { noteContext: active });
        expect(current()[0]).toMatchObject({ ntxId: "tab1", noteId: "first" });
        expect(current()[1]).toBe(toc);
    });

    function contextOf(ntxId: string, noteId: string) {
        const note = buildNote({ id: noteId, title: noteId });
        return {
            ntxId, note, notePath: `root/${noteId}`, hoistedNoteId: "root",
            viewScope: { viewMode: "default" }, getContextData: () => undefined
        } as unknown as NoteContext;
    }
});

describe("useNoteTitle", () => {
    it("reads the title again when the note, its place or the protected session changes",
        async () => {
        let title = "Old";
        const getTitle = vi.spyOn(tree, "getNoteTitle").mockImplementation(async () => title);
        const current = await draw(() => useNoteTitle("child", "parent"));
        await vi.waitFor(() => expect(current()).toBe("Old"));
        expect(getTitle).toHaveBeenLastCalledWith("child", "parent");

        // Neither another note nor another place of this one matters.
        const reads = getTitle.mock.calls.length;
        await send("entitiesReloaded", { loadResults: branchChangeOf("child", "elsewhere") });
        const other = new LoadResults([]);
        other.addNote("other", "component");
        await send("entitiesReloaded", { loadResults: other });
        expect(getTitle).toHaveBeenCalledTimes(reads);

        title = "Prefixed";
        await send("entitiesReloaded", { loadResults: branchChangeOf("child", "parent") });
        await vi.waitFor(() => expect(current()).toBe("Prefixed"));
        title = "Renamed";
        const own = new LoadResults([]);
        own.addNote("child", "component");
        await send("entitiesReloaded", { loadResults: own });
        await vi.waitFor(() => expect(current()).toBe("Renamed"));
        title = "Decrypted";
        await send("protectedSessionStarted", {});
        await vi.waitFor(() => expect(current()).toBe("Decrypted"));
    });

    it("asks for no title without a note", async () => {
        const getTitle = vi.spyOn(tree, "getNoteTitle").mockResolvedValue("Any");
        const current = await draw(() => useNoteTitle(undefined, undefined));
        await send("protectedSessionStarted", {});
        expect(getTitle).not.toHaveBeenCalled();
        expect(current()).toBeUndefined();
    });

    it("keeps the latest title, whatever order the answers come in", async () => {
        const answers: ((title: string) => void)[] = [];
        vi.spyOn(tree, "getNoteTitle").mockImplementation(() => new Promise((resolve) => {
            answers.push(resolve);
        }));
        const current = await draw(() => useNoteTitle("child", undefined));
        await send("protectedSessionStarted", {});
        expect(answers).toHaveLength(2);
        await act(async () => answers[1]("New"));
        await act(async () => answers[0]("Old"));
        expect(current()).toBe("New");
    });
});

/** Renders a component that calls `hook`, and returns a getter of the latest result. */
async function draw<T>(hook: () => T) {
    let result: T | undefined;
    function Harness() {
        result = hook();
        return null;
    }
    await act(async () => {
        renderInto(<ParentComponent.Provider value={host}><Harness /></ParentComponent.Provider>);
    });
    return () => result as T;
}

async function send<T extends EventNames>(name: T, data: object) {
    await act(async () => {
        await host.handleEvent(name, data as EventData<T>);
    });
}

function branchChangeOf(noteId: string, parentNoteId = "root") {
    const branchId = `${parentNoteId}_${noteId}`;
    const loadResults = new LoadResults([ {
        entityName: "branches", entityId: branchId, entity: { branchId, noteId, parentNoteId }
    } as unknown as ConstructorParameters<typeof LoadResults>[0][number] ]);
    loadResults.addBranch(branchId, "component");
    return loadResults;
}
