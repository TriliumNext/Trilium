import i18next from "i18next";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import Component from "../../../components/component";
import type NoteContext from "../../../components/note_context";
import type FAttachment from "../../../entities/fattachment";
import type FNote from "../../../entities/fnote";
import attributes from "../../../services/attributes";
import froca from "../../../services/froca";
import LoadResults from "../../../services/load_results";
import noteAttributeCache from "../../../services/note_attribute_cache";
import server from "../../../services/server";
import { buildNote } from "../../../test/easy-froca";
import { renderInto } from "../../../test/render";
import { ParentComponent } from "../react_utils";
import {
    useAttachments, useBacklinkCount, useChildNotes, useLauncherVisibility, useNote, useNoteBlob,
    useNoteColorClass, useNoteIcon, useNoteLabelByName, useNoteLabelOptionalBool,
    useNoteLabelWithDefault, useNoteRelation, useNoteRelationTarget, useSortedNotePaths
} from "./note";

describe("the hooks that follow a note", () => {
    let parent: Component;

    beforeEach(() => {
        parent = new Component();
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    /** Runs `useValue` in a component, and gives the value of its latest render. */
    async function renderHook<T, P>(useValue: (props: P) => T, initial: NoInfer<P>) {
        let value: T | undefined;
        function Probe({ props }: { props: P }) {
            value = useValue(props);
            return null;
        }
        const host = renderInto(null);
        const update = async (props: P) => {
            await act(async () => render(
                <ParentComponent.Provider value={parent}>
                    <Probe props={props} />
                </ParentComponent.Provider>,
                host
            ));
            await settle();
        };
        await update(initial);
        return { get: () => value as T, update };
    }

    /** Lets what the effects asked for answer. */
    async function settle() {
        await act(async () => {
            for (let i = 0; i < 10; i++) {
                await Promise.resolve();
            }
        });
    }

    async function reload(changed: {
        attribute?: Record<string, unknown>;
        branch?: Record<string, unknown>;
        attachment?: Parameters<LoadResults["addAttachmentRow"]>[0];
        deletedNoteId?: string;
        noteId?: string;
        savedContent?: { noteId: string, componentId: string };
    }) {
        const loadResults = new LoadResults([
            { entityName: "attributes", entityId: "attr", entity: changed.attribute },
            { entityName: "branches", entityId: "branch", entity: changed.branch },
            {
                entityName: "notes", entityId: changed.deletedNoteId,
                entity: changed.deletedNoteId && { isDeleted: true }
            }
        ] as ConstructorParameters<typeof LoadResults>[0]);
        if (changed.attribute) loadResults.addAttribute("attr", "cid");
        if (changed.branch) loadResults.addBranch("branch", "cid");
        if (changed.attachment) loadResults.addAttachmentRow(changed.attachment);
        if (changed.noteId) loadResults.addNote(changed.noteId, "cid");
        if (changed.savedContent) {
            loadResults.addNoteContent(
                changed.savedContent.noteId, changed.savedContent.componentId);
        }
        await act(async () => { await parent.handleEvent("entitiesReloaded", { loadResults }); });
        await settle();
    }

    it("reads, follows and writes a relation, and finds its target", async () => {
        const setAttribute = vi.spyOn(attributes, "setAttribute").mockResolvedValue(undefined);
        const target = buildNote({ title: "Template" });
        const note = buildNote({ title: "Note", "~template": target.noteId });
        const other = buildNote({ title: "Other" });
        const relation = await renderHook(
            (shown: FNote) => useNoteRelation(shown, "template"), note);
        expect(relation.get()[0]).toBe(target.noteId);

        const attribute = { type: "relation", name: "template", noteId: note.noteId };
        await reload({ attribute: { ...attribute, value: "elsewhere", noteId: other.noteId } });
        await reload({ attribute: { ...attribute, name: "inherit", value: "elsewhere" } });
        expect(relation.get()[0]).toBe(target.noteId);
        await reload({ attribute: { ...attribute, value: "changed" } });
        expect(relation.get()[0]).toBe("changed");
        await reload({ attribute: { ...attribute, isDeleted: true } });
        expect(relation.get()[0]).toBeNull();

        relation.get()[1]("chosen");
        expect(setAttribute).toHaveBeenCalledExactlyOnceWith(
            note, "relation", "template", "chosen");

        const found = await renderHook(
            (shown: FNote) => useNoteRelationTarget(shown, "template")[0], note);
        expect(found.get()).toBe(target);
        await found.update(other);
        expect(found.get()).toBeFalsy();
    });

    it("tells a label that is off from one that is not there", async () => {
        const setLabel = vi.spyOn(attributes, "setLabel").mockResolvedValue(undefined);
        const removeLabel = vi.spyOn(attributes, "removeOwnedLabelByName").mockResolvedValue(true);
        const notes = [
            buildNote({ title: "Note" }),
            buildNote({ title: "Note", "#readOnly": "false" }),
            buildNote({ title: "Note", "#readOnly": "" })
        ];
        const label = await renderHook(
            (note: FNote) => useNoteLabelOptionalBool(note, "readOnly"), notes[0]);
        const values: unknown[] = [];
        for (const note of notes) {
            await label.update(note);
            values.push(label.get()[0]);
        }
        expect(values).toEqual([ undefined, false, true ]);
        label.get()[1](false);
        label.get()[1](null);
        expect(setLabel).toHaveBeenCalledExactlyOnceWith(notes[2].noteId, "readOnly", "false");
        expect(removeLabel).toHaveBeenCalledExactlyOnceWith(notes[2], "readOnly");

        const view = await renderHook(
            (note: FNote) => useNoteLabelWithDefault(note, "viewType", "grid")[0], notes[0]);
        expect(view.get()).toBe("grid");
        await view.update(buildNote({ title: "Table", "#viewType": "table" }));
        expect(view.get()).toBe("table");
    });

    it("reports how the content loads, and drops the content of a deleted note", async () => {
        const note = buildNote({ title: "Note", content: "Hello" });
        const states: string[] = [];
        let retry = () => {};
        const noteContext = {
            setContextData: (key: string, value: { state: string; retry(): void }) => {
                states.push(`${key} ${value.state}`);
                retry = value.retry;
            }
        } as unknown as NoteContext;
        const getBlob = vi.spyOn(note, "getBlob").mockResolvedValueOnce(null);

        const blob = await renderHook(
            () => useNoteBlob(note, undefined, { reportLoadStateTo: noteContext }), null);
        expect(blob.get()).toBeNull();
        expect(states).toEqual([ "contentLoad loading", "contentLoad error" ]);

        getBlob.mockRestore();
        retry();
        await settle();
        expect(blob.get()?.content).toBe("Hello");
        expect(states.slice(2)).toEqual([ "contentLoad loading", "contentLoad loaded" ]);

        await reload({ deletedNoteId: note.noteId });
        expect(blob.get()).toBeNull();
    });

    it("ignores the content of a note that is deleted while it loads", async () => {
        const note = buildNote({ title: "Slow" });
        let answer = () => {};
        const load = () => new Promise<{ content: string }>((resolve) => {
            answer = () => resolve({ content: "late" });
        });
        const blob = await renderHook(
            () => useNoteBlob<{ content: string }>(note, undefined, { load }), null);
        await reload({ deletedNoteId: note.noteId });
        await act(async () => answer());
        await settle();
        expect(blob.get()).toBeNull();
    });

    it("loads once the content that its own component saved while it was hidden", async () => {
        const note = buildNote({ title: "Kept" });
        const load = vi.fn(async () => ({ content: "content" }));
        const blob = await renderHook((isVisible: boolean) => useNoteBlob(
            note, "mine", { load, isVisible, refreshOnShow: true }), true);
        await blob.update(false);
        await reload({ savedContent: { noteId: note.noteId, componentId: "mine" } });
        expect(load).toHaveBeenCalledOnce();
        for (const isVisible of [ true, false, true ]) {
            await blob.update(isVisible);
            expect(load).toHaveBeenCalledTimes(2);
        }
    });

    it("ignores the content of a note that is no longer shown", async () => {
        const answers = new Map<string, () => void>();
        const load = (note: FNote) => new Promise<{ content: string }>((resolve) => {
            answers.set(note.title, () => resolve({ content: `content of ${note.title}` }));
        });
        const blob = await renderHook(
            (note: FNote) => useNoteBlob<{ content: string }>(note, undefined, { load }),
            buildNote({ title: "Slow" }));
        await blob.update(buildNote({ title: "Fast" }));

        for (const title of [ "Fast", "Slow" ]) {
            await act(async () => answers.get(title)?.());
            await settle();
            expect(blob.get()).toEqual({ content: "content of Fast" });
        }
    });

    it("forgets a label that is removed elsewhere", async () => {
        const note = buildNote({ title: "Table", "#viewType": "table" });
        const view = await renderHook(
            (shown: FNote) => useNoteLabelWithDefault(shown, "viewType", "grid")[0], note);
        expect(view.get()).toBe("table");
        vi.spyOn(note, "getLabelValue").mockReturnValue(null);
        await reload({ attribute: {
            type: "label", name: "viewType", value: "table", noteId: note.noteId, isDeleted: true
        } });
        expect(view.get()).toBe("grid");
    });

    it("follows the translation of an inherited label", async () => {
        const language = i18next.language;
        i18next.language = "ro";
        const owner = buildNote({
            title: "Parent", "#greeting(inheritable)": "Hello", "#locale:ro:greeting": "Salut",
            children: [ { title: "Child" } ]
        });
        const greeting = await renderHook(
            (note: FNote) => useNoteLabelByName(note, "greeting")[0],
            froca.notes[owner.children[0]]);
        expect(greeting.get()).toBe("Salut");

        const [ translation ] = owner.getOwnedLabels("locale:ro:greeting");
        const attribute = { type: "label", name: translation.name, noteId: owner.noteId };
        translation.value = "Bună";
        await reload({ attribute: { ...attribute, value: "Bună" } });
        expect(greeting.get()).toBe("Bună");

        owner.attributes = owner.attributes.filter((id) => id !== translation.attributeId);
        noteAttributeCache.invalidate();
        await reload({ attribute: { ...attribute, value: "Bună", isDeleted: true } });
        expect(greeting.get()).toBe("Hello");

        owner.attributes = [];
        noteAttributeCache.invalidate();
        await reload({ attribute: {
            ...attribute, name: "greeting", value: "Hello", isInheritable: true, isDeleted: true
        } });
        i18next.language = language;
        expect(greeting.get()).toBeNull();
    });

    it("lists the children of a note, again when a branch under it changes", async () => {
        const folder = buildNote({ title: "Folder", children: [ { title: "A" }, { title: "B" } ] });
        const all = await folder.getChildNotes();
        const children = await renderHook(
            (id: string | undefined) => useChildNotes(id), folder.noteId);
        const titles = () => children.get().map((child) => child.title);
        expect(titles()).toEqual([ "A", "B" ]);

        const getChildNotes = vi.spyOn(folder, "getChildNotes").mockResolvedValue([ all[1] ]);
        await reload({ branch: { branchId: "branch", parentNoteId: "elsewhere" } });
        expect(titles()).toEqual([ "A", "B" ]);
        await reload({ branch: { branchId: "branch", parentNoteId: folder.noteId } });
        expect(titles()).toEqual([ "B" ]);

        getChildNotes.mockResolvedValue([ all[0] ]);
        await act(async () => { await parent.handleEvent("frocaReloaded", {}); });
        await settle();
        expect(titles()).toEqual([ "A" ]);
        await children.update(undefined);
        expect(titles()).toEqual([]);
    });

    it("says whether a launcher stands in the launch bar, following its branches", async () => {
        buildNote({
            id: "_lbVisibleLaunchers", title: "Bar", children: [ { id: "lb1", title: "One" } ]
        });
        buildNote({
            id: "_lbAvailableLaunchers", title: "Rest", children: [ { id: "lb2", title: "Two" } ]
        });
        buildNote({
            id: "_lbMobileVisibleLaunchers", title: "Phone",
            children: [ { id: "lb3", title: "Three" } ]
        });
        const visible = await renderHook((id: string) => useLauncherVisibility(id), "lb1");
        expect(visible.get()).toBe(true);
        await visible.update("lb3");
        expect(visible.get()).toBe(true);
        await visible.update("lb2");
        expect(visible.get()).toBe(false);

        vi.spyOn(froca.notes.lb2, "getParentBranches").mockReturnValue(
            froca.notes.lb1.getParentBranches());
        await reload({ branch: { branchId: "branch", noteId: "lb1" } });
        expect(visible.get()).toBe(false);
        await reload({ branch: { branchId: "branch", noteId: "lb2" } });
        expect(visible.get()).toBe(true);

        vi.spyOn(froca, "getNote").mockResolvedValue(null);
        await visible.update("lb-missing");
        expect(visible.get()).toBe(false);
    });

    it("answers with a cached note at once, and with the latest one asked for", async () => {
        const cached = buildNote({ title: "Cached" });
        const answers = new Map<string, (note: FNote | null) => void>();
        const getNote = vi.spyOn(froca, "getNote").mockImplementation((id) =>
            new Promise((resolve) => { answers.set(id, resolve); }));
        const other = buildNote({ title: "Also cached" });
        const seen: (string | undefined)[] = [];
        const note = await renderHook((id: string | null) => {
            const shown = useNote(id, true);
            if (id === other.noteId) seen.push(shown?.noteId);
            return shown;
        }, cached.noteId);
        expect(note.get()).toBe(cached);
        await note.update(other.noteId);
        // No render in between lacks the note.
        expect(new Set(seen)).toEqual(new Set([ other.noteId ]));
        expect(getNote).not.toHaveBeenCalled();

        await note.update("slow");
        await note.update("fast");
        expect(getNote.mock.calls).toEqual([ [ "slow", true ], [ "fast", true ] ]);
        expect(note.get()).toBeUndefined();
        const [ slow, fast ] = [ "slow", "fast" ].map((noteId) => ({ noteId }) as FNote);
        answers.get("fast")?.(fast);
        answers.get("slow")?.(slow);
        await settle();
        expect(note.get()).toBe(fast);
        await note.update(null);
        expect(note.get()).toBeUndefined();
    });

    it("counts the backlinks again when a relation comes to point at the note", async () => {
        const note = buildNote({ title: "Linked" });
        const get = vi.spyOn(server, "get").mockResolvedValue({ count: 1 });
        const count = await renderHook(
            (isDefaultView: boolean) => useBacklinkCount(note, isDefaultView), false);
        expect(get).not.toHaveBeenCalled();
        await count.update(true);
        expect(get).toHaveBeenCalledExactlyOnceWith(`note-map/${note.noteId}/backlink-count`);
        expect(count.get()).toBe(1);

        get.mockResolvedValue({ count: 2 });
        const attribute = { type: "relation", name: "internalLink", noteId: "elsewhere" };
        await reload({ attribute: { ...attribute, value: "another" } });
        expect(count.get()).toBe(1);
        await reload({ attribute: { ...attribute, value: note.noteId } });
        expect(count.get()).toBe(2);
    });

    it("follows the color, the attachments and the places of a note", async () => {
        const note = buildNote({ title: "Red", "#color": "red" });
        const color = await renderHook((shown: FNote) => useNoteColorClass(shown), note);
        expect(color.get()).toBe(note.getColorClass());
        expect(color.get()).toBeTruthy();
        await color.update(buildNote({ title: "Plain" }));
        expect(color.get()).toBeFalsy();

        const attachment = (attachmentId: string) =>
            ({ attachmentId, ownerId: note.noteId }) as FAttachment;
        const getAttachments = vi.spyOn(note, "getAttachments")
            .mockResolvedValue([ attachment("a") ]);
        const attachments = await renderHook((shown: FNote) => useAttachments(shown), note);
        const ids = () => attachments.get().map(({ attachmentId }) => attachmentId);
        expect(ids()).toEqual([ "a" ]);
        getAttachments.mockResolvedValue([ attachment("a"), attachment("b") ]);
        type Row = Parameters<LoadResults["addAttachmentRow"]>[0];
        await reload({ attachment: { attachmentId: "b", ownerId: "elsewhere" } as Row });
        expect(ids()).toEqual([ "a" ]);
        await reload({ attachment: { attachmentId: "b", ownerId: note.noteId } as Row });
        expect(ids()).toEqual([ "a", "b" ]);

        const place = (path: string, isHidden = false) =>
            ({
                notePath: path.split("/"), isHidden
            }) as ReturnType<FNote["getSortedNotePathRecords"]>[0];
        const getPaths = vi.spyOn(note, "getSortedNotePathRecords")
            .mockReturnValue([ place("root/x"), place("_hidden/x", true) ]);
        const paths = await renderHook(
            (shown: FNote) => useSortedNotePaths(shown, "hoisted"), note);
        const joined = () => paths.get()?.map(({ notePath }) => notePath.join("/"));
        expect(joined()).toEqual([ "root/x" ]);
        expect(getPaths).toHaveBeenLastCalledWith("hoisted");
        getPaths.mockReturnValue([ place("root/y/x") ]);
        await reload({ branch: { branchId: "branch", noteId: "elsewhere" } });
        expect(joined()).toEqual([ "root/x" ]);
        await reload({ branch: { branchId: "branch", noteId: note.noteId } });
        expect(joined()).toEqual([ "root/y/x" ]);
        getPaths.mockReturnValue([ place("root/z/x") ]);
        await reload({ noteId: note.noteId });
        expect(joined()).toEqual([ "root/z/x" ]);
    });
});

describe("useNoteIcon", () => {
    it("follows the note's type, as converting a document to text changes it", async () => {
        const note = buildNote({
            title: "Review",
            type: "file",
            mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        });
        const parentComponent = new Component();
        let icon: string | undefined;
        function Probe() {
            icon = useNoteIcon(note);
            return null;
        }

        await act(async () => {
            render(
                <ParentComponent.Provider value={parentComponent}><Probe /></ParentComponent.Provider>,
                renderInto(null)
            );
        });
        const documentIcon = icon;

        note.type = "text";
        note.mime = "text/html";
        const loadResults = new LoadResults([]);
        loadResults.addNote(note.noteId, "client");
        await act(async () => {
            await parentComponent.handleEvent("entitiesReloaded", { loadResults });
        });

        expect(icon).not.toBe(documentIcon);
        expect(icon).toBe(note.getIcon());
    });
});
