import type { CKTextEditor } from "@triliumnext/ckeditor5";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import appContext, { type EventData, type EventNames } from "../../../components/app_context";
import Component from "../../../components/component";
import NoteContext from "../../../components/note_context";
import type FNote from "../../../entities/fnote";
import LoadResults from "../../../services/load_results";
import options from "../../../services/options";
import { loadPlugins } from "../../../plugins/plugins";
import protected_session_holder from "../../../services/protected_session_holder";
import server from "../../../services/server";
import { buildNote } from "../../../test/easy-froca";
import { renderInto } from "../../../test/render";
import { NoteContextContext, ParentComponent } from "../react_utils";
import {
    useContentElement, useDetachedNoteContext, useEffectiveReadOnly, useGetContextDataFrom,
    useDocumentState, useIsNoteReadOnly, useNoteContext, usePublishedNoteActions,
    useSearchTermsConsumer, useSetContextData, useTextEditor
} from "./note_context";

describe("per-context hooks", () => {
    it("useTextEditor() returns null for an editor resolved for another context", async () => {
        const editorA = { name: "A" } as unknown as CKTextEditor;
        const editorB = { name: "B" } as unknown as CKTextEditor;
        const a = createNoteContext("a", { editor: editorA });
        const b = createNoteContext("b", { editor: editorB, isPending: true });
        const renders = await renderSwitch(a, b, (noteContext) => useTextEditor(noteContext));

        expect(renders.before.at(-1)).toBe(editorA);
        expect(renders.after.length).toBeGreaterThan(0);
        expect(renders.after.every((value) => value === null)).toBe(true);

        b.resolve();
        await settle();
        expect(renders.after.at(-1)).toBe(editorB);
    });

    it("useContentElement() returns null for an element resolved for another context", async () => {
        const elementA = document.createElement("div");
        const elementB = document.createElement("div");
        const a = createNoteContext("a", { contentElement: elementA });
        const b = createNoteContext("b", { contentElement: elementB, isPending: true });
        const renders = await renderSwitch(a, b, (noteContext) => useContentElement(noteContext));

        expect(renders.before.at(-1)).toBe(elementA);
        expect(renders.after.length).toBeGreaterThan(0);
        expect(renders.after.every((value) => value === null)).toBe(true);

        b.resolve();
        await settle();
        expect(renders.after.at(-1)).toBe(elementB);
    });

    it("keep the answer of the context shown, whatever order the answers come in", async () => {
        const editorB = { name: "B" } as unknown as CKTextEditor;
        const elementB = document.createElement("div");
        const a = createNoteContext("a", {
            editor: { name: "A" } as unknown as CKTextEditor,
            contentElement: document.createElement("div"), isPending: true
        });
        const b = createNoteContext("b", { editor: editorB, contentElement: elementB });
        const renders = await renderSwitch(a, b, (noteContext) => ({
            editor: useTextEditor(noteContext), element: useContentElement(noteContext)
        }));
        const shown = { editor: editorB, element: elementB };
        expect(renders.after.at(-1)).toEqual(shown);

        a.resolve();
        await settle();
        expect(renders.after.at(-1)).toEqual(shown);
    });

    it("useTextEditor() has no editor once its context goes away", async () => {
        const editor = { name: "A" } as unknown as CKTextEditor;
        const { noteContext } = createNoteContext("a", { editor });
        let shown: CKTextEditor | null | undefined;
        function Probe({ context }: { context: NoteContext | null }) {
            shown = useTextEditor(context);
            return null;
        }
        const host = renderInto(null);
        for (const [ context, expected ] of [ [ noteContext, editor ], [ null, null ] ] as const) {
            await act(async () => render(<Probe context={context} />, host));
            expect(shown).toBe(expected);
        }
    });

    it("useGetContextDataFrom() reads the new context's data in the render that switches", async () => {
        const dataA: unknown = { headings: [ "A" ] };
        const dataB: unknown = { headings: [ "B" ] };
        const a = createNoteContext("a", { data: dataA });
        const b = createNoteContext("b", { data: dataB });
        const renders = await renderSwitch(a, b,
            (noteContext) => useGetContextDataFrom(noteContext, "toc"));

        expect(renders.before.at(-1)).toBe(dataA);
        expect(renders.after.length).toBeGreaterThan(0);
        expect(renders.after.every((value) => value === dataB)).toBe(true);
    });
});

describe("usePublishedNoteActions", () => {
    it("keeps the actions of each publisher, and takes its own back when it goes away", async () => {
        const noteContext = new NoteContext();
        const editorActions = <button />;
        const pluginActions = <button />;
        function Publisher({ id, actions }: { id: string, actions: typeof editorActions | false }) {
            usePublishedNoteActions(noteContext, id, actions);
            return null;
        }

        let editor = document.createElement("div");
        let plugin = editor;
        await act(async () => {
            editor = renderInto(<Publisher id="editor" actions={editorActions} />);
            plugin = renderInto(<Publisher id="plugin" actions={pluginActions} />);
        });
        expect(noteContext.getContextData("noteActions")).toEqual({ editor: editorActions, plugin: pluginActions });

        await act(async () => render(<Publisher id="editor" actions={false} />, editor));
        expect(noteContext.getContextData("noteActions")).toEqual({ plugin: pluginActions });

        await act(async () => render(null, plugin));
        expect(noteContext.hasContextData("noteActions")).toBe(false);
    });
});

describe("the hooks that follow a note context", () => {
    let parent: Component;

    beforeEach(() => {
        parent = new Component();
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    /** Runs `useValue` in a component, and gives the value of its latest render. */
    async function renderHook<T>(useValue: () => T, provided: NoteContext | null = null) {
        let value: T | undefined;
        function Probe(_props: { run: number }) {
            value = useValue();
            return null;
        }
        const host = renderInto(null);
        // Preact keeps the output of a component whose props stay the same.
        let run = 0;
        const rerender = async () => {
            run++;
            await act(async () => render(
                <ParentComponent.Provider value={parent}>
                    <NoteContextContext.Provider value={provided}>
                        <Probe run={run} />
                    </NoteContextContext.Provider>
                </ParentComponent.Provider>, host));
            await settle();
        };
        await rerender();
        return { get: () => value as T, rerender, unmount: () => act(() => render(null, host)) };
    }

    async function fire<T extends EventNames>(name: T, data: EventData<T>) {
        await act(async () => { await parent.handleEvent(name, data); });
    }

    function contextOf(ntxId: string, note: FNote | null, more: Partial<NoteContext> = {}) {
        return {
            ntxId, note, notePath: note && `root/${note.noteId}`, hoistedNoteId: "root",
            viewScope: { viewMode: "default" }, ...more
        } as NoteContext;
    }

    it("useNoteContext() follows the context through its events, and no other one", async () => {
        const context = contextOf("ntx1", buildNote({ title: "First" }));
        const hook = await renderHook(() => useNoteContext());
        expect(hook.get().noteContext).toBeUndefined();

        await fire("setNoteContext", { noteContext: context });
        expect(hook.get()).toMatchObject({
            note: context.note, ntxId: "ntx1", notePath: context.notePath, hoistedNoteId: "root"
        });

        await fire("hoistedNoteChanged", { noteId: "elsewhere", ntxId: "ntx2" });
        expect(hook.get().hoistedNoteId).toBe("root");
        await fire("hoistedNoteChanged", { noteId: "workspace", ntxId: "ntx1" });
        expect(hook.get().hoistedNoteId).toBe("workspace");

        const editable = (ntxId: string) => contextOf(ntxId, null, {
            viewScope: { viewMode: "default", readOnlyTemporarilyDisabled: true }
        });
        await fire("readOnlyTemporarilyDisabled", { noteContext: editable("ntx2") });
        expect(hook.get().isReadOnlyTemporarilyDisabled).toBeFalsy();
        await fire("readOnlyTemporarilyDisabled", { noteContext: editable("ntx1") });
        expect(hook.get().isReadOnlyTemporarilyDisabled).toBe(true);

        // A full reload replaces the notes of the cache.
        const fresh = buildNote({ title: "First, reloaded" });
        Object.assign(context, { note: fresh });
        await fire("frocaReloaded", {});
        expect(hook.get().note).toBe(fresh);
    });

    it("useNoteContext() keeps to the context that a popup provides", async () => {
        const popup = contextOf("popup", buildNote({ title: "Settings" }));
        const hook = await renderHook(() => useNoteContext(), popup);
        expect(hook.get().note).toBe(popup.note);
        await fire("noteSwitched", {
            noteContext: contextOf("ntx1", buildNote({ title: "Tab" })), notePath: "root/tab"
        });
        expect(hook.get().ntxId).toBe("popup");

        Object.assign(popup, { note: buildNote({ title: "Another page" }) });
        await fire("noteSwitched", { noteContext: popup, notePath: "root/page" });
        expect(hook.get().note?.title).toBe("Another page");
    });

    it("unlocks a read-only note for the visit, except one that cannot be saved", async () => {
        const triggerEvent = vi.spyOn(appContext, "triggerEvent").mockResolvedValue(undefined);
        const note = buildNote({ title: "Locked", type: "canvas", "#readOnly": "" });
        const context = contextOf("ntx1", note, { isReadOnly: async () => true });
        let shown = note;
        const hook = await renderHook(() => ({
            ...useIsNoteReadOnly(shown, context), effective: useEffectiveReadOnly(shown, context)
        }));
        expect(hook.get()).toMatchObject({ isReadOnly: true, isLocked: false, effective: true });

        act(() => hook.get().enableEditing());
        expect(context.viewScope?.readOnlyTemporarilyDisabled).toBe(true);
        expect(triggerEvent).toHaveBeenCalledExactlyOnceWith(
            "readOnlyTemporarilyDisabled", { noteContext: context });
        await fire("readOnlyTemporarilyDisabled", { noteContext: contextOf("ntx2", null) });
        expect(hook.get()).toMatchObject({ isReadOnly: true, effective: true });
        await fire("readOnlyTemporarilyDisabled", { noteContext: context });
        expect(hook.get()).toMatchObject({
            isReadOnly: false, effective: false, temporarilyEditable: true
        });

        // The next note of the pane is locked again.
        shown = buildNote({ title: "Next", type: "canvas", "#readOnly": "" });
        await hook.rerender();
        expect(hook.get()).toMatchObject({ isReadOnly: true, temporarilyEditable: false });

        triggerEvent.mockClear();
        const unsaveable = buildNote({ title: "Too large" });
        unsaveable.isContentWritable = false;
        const other = contextOf("ntx3", unsaveable, { isReadOnly: async () => true });
        const locked = await renderHook(() => useIsNoteReadOnly(unsaveable, other));
        act(() => locked.get().enableEditing());
        await fire("readOnlyTemporarilyDisabled", { noteContext: other });
        expect(locked.get()).toMatchObject({ isReadOnly: true, isLocked: true });
        expect(triggerEvent).not.toHaveBeenCalled();
    });

    it("is not read-only where nothing can be edited, or outside the default view", async () => {
        const note = buildNote({ title: "Locked" });
        const stable = (more: Partial<NoteContext> = {}) =>
            contextOf("ntx1", note, { isReadOnly: async () => true, ...more });
        for (const [ context, expected ] of [
            [ stable(), true ],
            [ stable({ viewScope: { viewMode: "source" } }), false ],
            [ stable({ isReadOnly: async () => false }), false ]
        ] as const) {
            const hook = await renderHook(() => useIsNoteReadOnly(note, context));
            expect(hook.get().isReadOnly).toBe(expected);
        }

        const context = stable();
        options.load({ databaseReadonly: "true" });
        const inReadOnlyDatabase = await renderHook(() => useIsNoteReadOnly(note, context));
        expect(inReadOnlyDatabase.get().isReadOnly).toBe(false);
        options.load({});

        const secret = buildNote({ title: "Secret" });
        secret.isProtected = true;
        const isSessionOpen = vi.spyOn(protected_session_holder, "isProtectedSessionAvailable");
        for (const isOpen of [ false, true ]) {
            isSessionOpen.mockReturnValue(isOpen);
            const hook = await renderHook(() => useIsNoteReadOnly(secret, context));
            expect(hook.get().isReadOnly).toBe(isOpen);
        }
    });

    it("reads the editor and the content element that its context refreshes", async () => {
        const { noteContext } = createNoteContext("mine", { isPending: true });
        const hook = await renderHook(() => ({
            editor: useTextEditor(noteContext), element: useContentElement(noteContext)
        }));
        const editor = { name: "new" } as unknown as CKTextEditor;
        const contentEl = document.createElement("div");
        for (const [ ntxId, expected ] of [
            [ "other", { editor: null, element: null } ], [ "mine", { editor, element: contentEl } ]
        ] as const) {
            await fire("textEditorRefreshed", { ntxId, editor });
            await fire("contentElRefreshed", { ntxId, contentEl });
            expect(hook.get()).toEqual(expected);
        }
    });

    it("publishes data on its context, and clears it once it goes away or has none", async () => {
        const noteContext = new NoteContext();
        const handled: unknown[] = [];
        const toc = { headings: [], scrollToHeading: () => {} };
        const publish = async (value: typeof toc | undefined) => {
            const hook = await renderHook(() => useSetContextData(noteContext, "toc", value));
            handled.push(noteContext.getContextData("toc"));
            return hook;
        };
        const publisher = await publish(toc);
        publisher.unmount();
        handled.push(noteContext.getContextData("toc"));
        noteContext.setContextData("toc", toc);
        await publish(undefined);
        expect(handled).toEqual([ toc, undefined, undefined ]);
        expect(noteContext.hasContextData("toc")).toBe(false);
    });

    it("reads the data that changes on its context under its key", async () => {
        const { noteContext } = createNoteContext("mine", { data: "initial" });
        const hook = await renderHook(() => useGetContextDataFrom(noteContext, "toc"));
        expect(hook.get()).toBe("initial");
        const change = (key: string, target: NoteContext) =>
            fire("contextDataChanged", { noteContext: target, key, value: "changed" });
        await change("pdfPages", noteContext);
        await change("toc", createNoteContext("other", {}).noteContext);
        expect(hook.get()).toBe("initial");
        await change("toc", noteContext);
        expect(hook.get()).toBe("changed");
    });

    it("searches again only when its own context switches to the note it shows", async () => {
        const triggerCommand = vi.spyOn(appContext, "triggerCommand")
            .mockResolvedValue(undefined as never);
        const note = buildNote({ title: "Found" });
        const searchTerms = [ "word" ];
        const context = contextOf("ntx1", note, {
            viewScope: { viewMode: "default", searchTerms }
        });
        await renderHook(() => useSearchTermsConsumer(note, context, "ntx1"));

        const other = buildNote({ title: "Other" });
        for (const noteContext of [ contextOf("ntx2", note), contextOf("ntx1", other) ]) {
            await fire("noteSwitched", { noteContext, notePath: "root/other" });
            expect(context.viewScope?.searchTerms).toBe(searchTerms);
        }
        await fire("noteSwitched", { noteContext: context, notePath: "root/found" });
        await vi.waitFor(() => expect(triggerCommand).toHaveBeenCalledExactlyOnceWith(
            "findInText", { ntxId: "ntx1", searchTerms }));
    });

    it("drops the state of a document once another one shows", async () => {
        const updates = new Map<string, (update: (previous: string) => string) => void>();
        let shown = "";
        function Probe({ documentKey }: { documentKey: string }) {
            const [ value, update ] = useDocumentState(documentKey, "initial");
            shown = value;
            updates.set(documentKey, update);
            return null;
        }
        const host = renderInto(null);
        const show = (documentKey: string) =>
            act(() => { render(<Probe documentKey={documentKey} />, host); });
        const change = (documentKey: string) => act(() => {
            updates.get(documentKey)?.((previous) => `${previous}+`);
        });

        show("a");
        change("a");
        change("a");
        expect(shown).toBe("initial++");
        show("b");
        expect(shown).toBe("initial");
        // The document that is left answers late.
        change("a");
        expect(shown).toBe("initial");
    });

    it("registers a context outside the tabs for as long as it is used", async () => {
        const registerDetachedContext = vi.fn();
        const unregisterDetachedContext = vi.fn();
        appContext.tabManager = {
            registerDetachedContext, unregisterDetachedContext
        } as unknown as typeof appContext.tabManager;
        const context = contextOf("detached", null);
        const hook = await renderHook(() => useDetachedNoteContext(context));
        expect(registerDetachedContext).toHaveBeenCalledExactlyOnceWith(context);
        expect(unregisterDetachedContext).not.toHaveBeenCalled();
        hook.unmount();
        expect(unregisterDetachedContext).toHaveBeenCalledExactlyOnceWith(context);
    });
});

describe("useIsNoteReadOnly", () => {
    it("checks the note again when its type changes, as converting a document to text does", async () => {
        options.load({ autoReadonlySizeText: 100, autoReadonlySizeCode: 100 });
        const note = buildNote({
            title: "Review.docx",
            type: "file",
            mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            content: "a".repeat(200)
        });
        const noteContext = new NoteContext();
        noteContext.noteId = note.noteId;
        noteContext.notePath = note.noteId;
        noteContext.viewScope = { viewMode: "default" };
        const parentComponent = new Component();
        let isReadOnly: boolean | undefined;
        function Probe() {
            isReadOnly = useIsNoteReadOnly(note, noteContext).isReadOnly;
            return null;
        }

        await act(async () => {
            render(
                <ParentComponent.Provider value={parentComponent}><Probe /></ParentComponent.Provider>,
                renderInto(null)
            );
        });
        await settle();
        expect(isReadOnly).toBe(false);

        note.type = "text";
        note.mime = "text/html";
        const loadResults = new LoadResults([]);
        loadResults.addNote(note.noteId, "client");
        await act(async () => {
            await parentComponent.handleEvent("entitiesReloaded", { loadResults });
        });
        await settle();
        expect(isReadOnly).toBe(true);
    });

    it("keeps the answer for the note shown, whatever order the answers come in", async () => {
        const first = buildNote({ title: "First" });
        const second = buildNote({ title: "Second" });
        let answerFirst: (readOnly: boolean) => void = () => {};
        let calls = 0;
        const noteContext = {
            ntxId: "ntx1",
            viewScope: { viewMode: "default" },
            isReadOnly: () => (++calls === 1
                ? new Promise<boolean>((resolve) => { answerFirst = resolve; })
                : Promise.resolve(false))
        } as unknown as NoteContext;
        let shown = first;
        let isReadOnly: boolean | undefined;
        function Probe(_props: { run: number }) {
            isReadOnly = useIsNoteReadOnly(shown, noteContext).isReadOnly;
            return null;
        }
        const host = renderInto(null);
        const parentComponent = new Component();
        let run = 0;
        const rerender = async () => {
            run++;
            await act(async () => {
                render(
                    <ParentComponent.Provider value={parentComponent}>
                        <Probe run={run} />
                    </ParentComponent.Provider>, host);
            });
            await settle();
        };

        await rerender();
        shown = second;
        await rerender();
        expect(isReadOnly).toBe(false);

        // The first note's check finishes only now, after the switch.
        answerFirst(true);
        await settle();
        expect(isReadOnly).toBe(false);
    });
});

describe("useEffectiveReadOnly", () => {
    it("honours #readOnly on a plugin note only where its note type says it can be read-only", async () => {
        vi.spyOn(server, "get").mockResolvedValue([ {
            manifest: {
                id: "shapes", name: "Shapes", version: "1.0.0", apiVersion: 1,
                noteTypes: [
                    { mime: "application/x-lockable", title: "Lockable", readOnly: true },
                    { mime: "application/x-viewer", title: "Viewer" }
                ]
            },
            entryAttachmentId: "shapes"
        } ]);
        await loadPlugins();
        const lockable = buildNote({ "title": "Lockable", "type": "plugin", "mime": "application/x-lockable", "#readOnly": "" });
        const viewer = buildNote({ "title": "Viewer", "type": "plugin", "mime": "application/x-viewer", "#readOnly": "" });
        const results: boolean[] = [];
        function Probe() {
            results.push(useEffectiveReadOnly(lockable, undefined), useEffectiveReadOnly(viewer, undefined));
            return null;
        }

        await act(async () => {
            render(<ParentComponent.Provider value={new Component()}><Probe /></ParentComponent.Provider>, renderInto(null));
        });
        expect(results.slice(-2)).toEqual([ true, false ]);
        vi.restoreAllMocks();
    });
});

interface FakeNoteContextOptions {
    editor?: CKTextEditor;
    contentElement?: HTMLElement;
    data?: unknown;
    /** Whether the editor and content element lookups wait for `resolve()`. */
    isPending?: boolean;
}

interface FakeNoteContext {
    noteContext: NoteContext;
    /** Answers the pending lookups. */
    resolve(): void;
}

function createNoteContext(ntxId: string, options: FakeNoteContextOptions) {
    const pending: (() => void)[] = [];
    const answer = (callback: () => void) => {
        if (options.isPending) {
            pending.push(callback);
        } else {
            callback();
        }
    };
    const noteContext = {
        ntxId,
        getTextEditor(callback: (editor: CKTextEditor | undefined) => void) {
            answer(() => callback(options.editor));
        },
        getContentElement() {
            return new Promise((resolve) => {
                answer(() => resolve(options.contentElement ? [ options.contentElement ] : null));
            });
        },
        getContextData: () => options.data
    } as unknown as NoteContext;

    return {
        noteContext,
        resolve() {
            for (const callback of pending.splice(0)) {
                callback();
            }
        }
    } satisfies FakeNoteContext;
}

/**
 * Renders `useValue` under `a`, then under `b`, and returns what each render read: `before` under
 * `a`, `after` under `b`.
 */
async function renderSwitch<T>(
    a: FakeNoteContext, b: FakeNoteContext,
    useValue: (noteContext: NoteContext) => T
) {
    const renders = { before: [] as T[], after: [] as T[] };
    let target = renders.before;
    function Harness({ noteContext }: { noteContext: NoteContext }) {
        target.push(useValue(noteContext));
        return null;
    }

    let container: HTMLElement | undefined;
    await act(async () => {
        container = renderInto(<Harness noteContext={a.noteContext} />);
    });
    await settle();
    target = renders.after;
    await act(async () => {
        if (container) {
            render(<Harness noteContext={b.noteContext} />, container);
        }
    });
    await settle();
    return renders;
}

/** Lets the lookups answer and the renders they cause run. */
async function settle() {
    await act(async () => {
        await new Promise((resolve) => setTimeout(resolve));
    });
}
