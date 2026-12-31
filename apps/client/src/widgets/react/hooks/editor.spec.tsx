import { type ComponentChildren, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import appContext from "../../../components/app_context";
import Component from "../../../components/component";
import type NoteContext from "../../../components/note_context";
import type FNote from "../../../entities/fnote";
import froca from "../../../services/froca";
import server from "../../../services/server";
import SpacedUpdate from "../../../services/spaced_update";
import { buildNote } from "../../../test/easy-froca";
import { renderInto } from "../../../test/render";
import { noteSavedDataStore } from "../NoteStore";
import { ParentComponent } from "../react_utils";
import { useBlobEditorSpacedUpdate, useNoteSavedData, useSaveBeforeLeaving } from "./editor";

let parent: Component;

beforeEach(() => {
    parent = new Component();
});

afterEach(() => {
    vi.restoreAllMocks();
});

async function draw(children: ComponentChildren, host = renderInto(null)) {
    await act(async () => render(
        <ParentComponent.Provider value={parent}>{children}</ParentComponent.Provider>, host));
    // The blob loads once the effects ran.
    await act(async () => { await Promise.resolve(); });
    return host;
}

describe("useBlobEditorSpacedUpdate", () => {
    const upload = vi.fn();
    let contextData: Map<string, unknown>;
    let noteContext: NoteContext;

    beforeEach(() => {
        upload.mockReset().mockResolvedValue({ blobId: "saved" });
        // The mocked server has no `upload()`.
        server.upload = upload;
        contextData = new Map();
        noteContext = {
            ntxId: "ntx1",
            setContextData: (key: string, value: unknown) => contextData.set(key, value)
        } as unknown as NoteContext;
    });

    afterEach(() => {
        Reflect.deleteProperty(server, "upload");
    });

    type Options = Parameters<typeof useBlobEditorSpacedUpdate>[0];

    async function renderEditor(note: FNote, options: Partial<Options> = {}) {
        let spacedUpdate: SpacedUpdate<Blob | undefined> | undefined;
        const onContentChange = vi.fn();
        const dataSaved = vi.fn();
        function Editor(props: Partial<Options> & { note: FNote }) {
            spacedUpdate = useBlobEditorSpacedUpdate({
                noteType: "canvas", noteContext, onContentChange, dataSaved,
                getData: () => new Blob([ `data of ${props.note.noteId}` ]), ...props
            });
            return null;
        }
        const host = await draw(<Editor note={note} {...options} />);
        const change = async () => {
            await act(async () => {
                spacedUpdate?.scheduleUpdate();
                await spacedUpdate?.updateNowIfNecessary();
            });
        };
        const show = (next: FNote) => draw(<Editor note={next} {...options} />, host);
        return { onContentChange, dataSaved, change, show, getUpdate: () => spacedUpdate };
    }

    it("loads the content of the note, and uploads what replaces it", async () => {
        const note = buildNote({
            title: "Drawing", type: "canvas", mime: "image/x", content: "old"
        });
        const editor = await renderEditor(note);
        expect(editor.onContentChange).toHaveBeenCalledExactlyOnceWith(await note.getBlob());
        expect(upload).not.toHaveBeenCalled();

        await editor.change();
        const [ url, file, componentId ] = upload.mock.calls[0];
        expect([ url, componentId ]).toEqual([
            `notes/${note.noteId}/file?replace=0`, parent.componentId
        ]);
        expect([ file.name, file.type, await file.text() ])
            .toEqual([ "Drawing", "image/x", `data of ${note.noteId}` ]);
        expect(editor.dataSaved).toHaveBeenCalledExactlyOnceWith(
            expect.any(Blob), { blobId: "saved" });
        expect(contextData.get("saveState")).toEqual({ state: "saved" });
    });

    it("saves no note of another type, no deleted note, and nothing without data", async () => {
        const replaced = buildNote({ title: "Replaced", type: "canvas" });
        await (await renderEditor(replaced, { replaceWithoutRevision: true })).change();
        expect(upload.mock.calls.map(([ url ]) => url))
            .toEqual([ `notes/${replaced.noteId}/file?replace=1` ]);
        upload.mockClear();

        await (await renderEditor(buildNote({ title: "Text", type: "text" }))).change();
        await (await renderEditor(replaced, { getData: () => undefined })).change();
        const deleted = buildNote({ title: "Deleted", type: "canvas" });
        const editor = await renderEditor(deleted);
        delete froca.notes[deleted.noteId];
        await editor.change();
        expect(upload).not.toHaveBeenCalled();
    });

    it("saves nothing before the content of the note has loaded", async () => {
        const note = buildNote({ title: "Slow", type: "canvas", content: "old" });
        const blob = await note.getBlob();
        let answer = () => {};
        vi.spyOn(note, "getBlob").mockReturnValue(new Promise((resolve) => {
            answer = () => resolve(blob);
        }));
        const editor = await renderEditor(note);
        await editor.change();
        expect(upload).not.toHaveBeenCalled();

        await act(async () => answer());
        await editor.change();
        expect(upload).toHaveBeenCalledOnce();
    });

    it("saves a pending change under the note it was made in once another one shows", async () => {
        const first = buildNote({ title: "First", type: "canvas" });
        const second = buildNote({ title: "Second", type: "canvas", content: "other" });
        const { getUpdate, show, onContentChange } = await renderEditor(first, {
            updateInterval: 60_000
        });
        act(() => { getUpdate()?.scheduleUpdate(); });
        expect(upload).not.toHaveBeenCalled();

        await show(second);
        await vi.waitFor(() => expect(upload).toHaveBeenCalledOnce());
        const [ url, file ] = upload.mock.calls[0];
        expect(url).toBe(`notes/${first.noteId}/file?replace=0`);
        expect(await file.text()).toBe(`data of ${first.noteId}`);
        expect(onContentChange).toHaveBeenLastCalledWith(await second.getBlob());
    });
});

describe("useSaveBeforeLeaving", () => {
    it("saves before its own context switches or closes, and before the window does", async () => {
        const save = vi.fn();
        const spacedUpdate = new SpacedUpdate(save, 60_000);
        const saver = { abandon: vi.fn(async () => {}), isAsking: vi.fn(() => false) };
        const contextOf = (ntxId: string) => ({ ntxId } as NoteContext);
        const added = vi.spyOn(appContext, "addBeforeUnloadListener");
        const removed = vi.spyOn(appContext, "removeBeforeUnloadListener");
        function Host() {
            useSaveBeforeLeaving(spacedUpdate, contextOf("mine"), saver);
            return null;
        }
        const host = await draw(<Host />);
        /** Whether `event` saves a change made before it. */
        const isSavedOn = async (event: () => unknown) => {
            save.mockClear();
            spacedUpdate.scheduleUpdate();
            await event();
            return save.mock.calls.length === 1;
        };
        const switched = (ntxId: string) => () =>
            parent.handleEvent("beforeNoteSwitch", { noteContext: contextOf(ntxId) });
        const closed = (...ntxIds: string[]) => () =>
            parent.handleEvent("beforeNoteContextRemove", { ntxIds });

        expect(await isSavedOn(switched("other"))).toBe(false);
        expect(await isSavedOn(switched("mine"))).toBe(true);
        saver.isAsking.mockReturnValue(true);
        expect(await isSavedOn(switched("mine"))).toBe(false);

        expect(await isSavedOn(closed("other"))).toBe(false);
        expect(saver.abandon).not.toHaveBeenCalled();
        expect(await isSavedOn(closed("other", "mine"))).toBe(true);
        expect(saver.abandon).toHaveBeenCalledOnce();

        const listener = added.mock.lastCall?.[0] as () => boolean;
        expect(listener()).toBe(true);
        spacedUpdate.scheduleUpdate();
        expect(listener()).toBe(false);
        await act(async () => render(null, host));
        expect(removed).toHaveBeenCalledWith(listener);
        await spacedUpdate.updateNowIfNecessary();
    });
});

describe("useNoteSavedData", () => {
    it("follows the content last saved of its note", async () => {
        function Host({ noteId }: { noteId?: string }) {
            return <span>{useNoteSavedData(noteId) ?? "none"}</span>;
        }
        const host = await draw(<Host />);
        expect(host.textContent).toBe("none");
        await draw(<Host noteId="savedNote" />, host);
        act(() => noteSavedDataStore.set("savedNote", "typed"));
        expect(host.textContent).toBe("typed");
        act(() => noteSavedDataStore.set("anotherNote", "elsewhere"));
        expect(host.textContent).toBe("typed");
    });
});
