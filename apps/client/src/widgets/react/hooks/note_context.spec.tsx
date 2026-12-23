import type { CKTextEditor } from "@triliumnext/ckeditor5";
import { render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";

import Component from "../../../components/component";
import NoteContext from "../../../components/note_context";
import LoadResults from "../../../services/load_results";
import options from "../../../services/options";
import { loadPlugins } from "../../../plugins/plugins";
import server from "../../../services/server";
import { buildNote } from "../../../test/easy-froca";
import { renderInto } from "../../../test/render";
import { ParentComponent } from "../react_utils";
import {
    useContentElement, useEffectiveReadOnly, useGetContextDataFrom, useIsNoteReadOnly, usePublishedNoteActions,
    useTextEditor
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

    it("keeps a note that cannot be saved read-only", async () => {
        const note = buildNote({ title: "Shared canvas", type: "canvas" });
        let isReadOnly: boolean | undefined;
        function Probe() {
            isReadOnly = useEffectiveReadOnly(note, undefined);
            return null;
        }
        const show = () => act(async () => {
            render(<ParentComponent.Provider value={new Component()}><Probe /></ParentComponent.Provider>, renderInto(null));
        });

        await show();
        expect(isReadOnly).toBe(false);
        note.isContentWritable = false;
        await show();
        expect(isReadOnly).toBe(true);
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
