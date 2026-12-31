import type { CKTextEditor } from "@triliumnext/ckeditor5";
import { act } from "preact/test-utils";
import { beforeAll, describe, expect, it, vi } from "vitest";

import appContext from "../../components/app_context";
import Component from "../../components/component";
import NoteContext from "../../components/note_context";
import options from "../../services/options";
import { buildNote } from "../../test/easy-froca";
import { createFilterableTab } from "../../test/outline_filter";
import { renderInto } from "../../test/render";
import { preloadDropdownPopups } from "../react/Dropdown";
import { setEditorNoteId } from "../react/NoteStore";
import { ParentComponent } from "../react/react_utils";
import HighlightsList from "./HighlightsList";
import { NavigatedInNote } from "./RightPanelWidget";

describe("HighlightsList in an editable text note", () => {
    it("updates the items in place when the highlights are extracted again", async () => {
        const list = await setup([ "alpha", "beta", "gamma" ]);
        const before = list.items();
        expect(before.map((item) => item.textContent)).toEqual([ "alpha", "beta", "gamma" ]);

        await list.editor.change([ "alpha", "beta", "gamma", "delta" ]);

        const after = list.items();
        expect(after.map((item) => item.textContent))
            .toEqual([ "alpha", "beta", "gamma", "delta" ]);
        for (const [ index, item ] of before.entries()) {
            expect(after[index]).toBe(item);
        }
    });

    it("tells the mobile panel once a highlight was pressed", async () => {
        const onNavigated = vi.fn();
        const list = await setup([ "alpha", "beta" ], onNavigated);

        act(() => list.items()[1].click());

        expect(onNavigated).toHaveBeenCalledTimes(1);
    });
});

describe("HighlightsList formats and navigation", () => {
    beforeAll(() => preloadDropdownPopups());

    it("lists the runs of the chosen formats only, in their own formatting", async () => {
        const { list, editor } = await setupRuns([
            { data: "bold", attributes: { bold: true } },
            { data: "italic", attributes: { italic: true } },
            { data: "underlined", attributes: { underline: true } },
            { data: "colored", attributes: { fontColor: "red", italic: true } },
            { data: "marked", attributes: { fontBackgroundColor: "yellow" } },
            { data: "plain", attributes: {} },
            { data: "  ", attributes: { bold: true } }
        ], [ "italic", "underline", "color", "bgColor" ]);
        expect(list.texts()).toEqual([ "italic", "underlined", "colored", "marked" ]);
        const colored = list.items()[2].querySelector("span");
        expect(colored?.style).toMatchObject({ color: "red", fontStyle: "italic", fontWeight: "" });
        expect(list.items()[1].querySelector("span")?.style.textDecoration).toBe("underline");
        expect(list.items()[3].querySelector("span")?.style.backgroundColor).toBe("yellow");

        // Only a change that can make or unmake a highlight reads the note again.
        editor.runs = [ { data: "new", attributes: { italic: true } } ];
        await editor.notify([ { type: "attribute", attributeKey: "alignment" } ]);
        expect(list.texts()).toHaveLength(4);
        for (const [ index, attributeKey ] of [
            "bold", "italic", "underline", "fontColor", "fontBackgroundColor"
        ].entries()) {
            editor.runs = [ { data: `run ${index}`, attributes: { italic: true } } ];
            await editor.notify([ { type: "attribute", attributeKey } ]);
            expect(list.texts()).toEqual([ `run ${index}` ]);
        }

        editor.runs = [];
        await editor.notify([ { type: "remove" } ]);
        expect(list.items()).toEqual([]);
        expect(list.container.querySelector(".no-highlights")).not.toBeNull();
    });

    it("scrolls the editor to the run pressed", async () => {
        const { list, editor } = await setupRuns([
            { data: "first", attributes: { bold: true } },
            { data: "second", attributes: { bold: true } }
        ], [ "bold" ]);
        const scrollIntoView = vi.spyOn(HTMLElement.prototype, "scrollIntoView")
            .mockImplementation(() => {});
        act(() => list.items()[1].click());
        expect(scrollIntoView).toHaveBeenCalledOnce();
        expect(scrollIntoView.mock.contexts[0]).toBe(editor.elementOf("second"));
        scrollIntoView.mockRestore();
    });

    it("adds a format to the list from its menu, or takes it out", async () => {
        const save = vi.spyOn(options, "save").mockResolvedValue(undefined);
        const { list } = await setupRuns([], [ "bold", "color" ]);
        const toggle = async (icon: string) => {
            if (!document.querySelector(".tn-dropdown-portal .tn-menu-toggle")) {
                const cog = list.container.querySelector<HTMLElement>("button.bx-cog");
                await act(async () => cog?.click());
            }
            const row = document.querySelector(`.tn-dropdown-portal .${icon}`)
                ?.closest<HTMLElement>(".tn-menu-toggle");
            expect(row, icon).toBeTruthy();
            await act(async () => row?.click());
            return save.mock.lastCall;
        };
        expect(await toggle("bx-italic")).toEqual(
            [ "highlightsList", JSON.stringify([ "bold", "color", "italic" ]) ]);
        expect(await toggle("bx-bold")).toEqual(
            [ "highlightsList", JSON.stringify([ "color", "italic" ]) ]);
        save.mockRestore();
    });

    it("reads a read-only note from its page, unless the page shows another version", async () => {
        const { note, noteContext } = showEditableNote();
        noteContext.viewScope = { viewMode: "default", isReadOnly: true };
        note.blobId = "current";
        const page = document.createElement("div");
        page.dataset.blobId = "previous";
        page.innerHTML = "<p>A <strong>word</strong> and <strong>another</strong></p>";
        vi.spyOn(noteContext, "getContentElement").mockResolvedValue($(page));
        const list = await renderList();
        expect(list.texts()).toEqual([]);

        page.dataset.blobId = "current";
        await act(async () => {
            await appContext.triggerEvent("contentElRefreshed", {
                ntxId: noteContext.ntxId, contentEl: page
            });
        });
        expect(list.texts()).toEqual([ "word", "another" ]);
        const scrollIntoView = vi.spyOn(HTMLElement.prototype, "scrollIntoView")
            .mockImplementation(() => {});
        act(() => list.items()[1].click());
        expect(scrollIntoView.mock.contexts).toEqual([ page.querySelectorAll("strong")[1] ]);
        scrollIntoView.mockRestore();

        // The page is written into the same element when the note changes, with no refresh
        // event for the list to hear: it follows the element itself.
        page.innerHTML = "<p>Now <strong>changed</strong></p>";
        await settle();
        expect(list.texts()).toEqual([ "changed" ]);
    });

    it("shows what a Markdown note publishes, and hands a press back to it", async () => {
        showEditableNote();
        const note = buildNote({ title: "Guide", type: "code", mime: "text/x-markdown" });
        const noteContext = new NoteContext("markdown-ntx");
        noteContext.noteId = note.noteId;
        noteContext.notePath = note.noteId;
        Object.defineProperty(noteContext, "note", { get: () => note });
        appContext.tabManager = {
            getActiveContext: () => noteContext
        } as typeof appContext.tabManager;
        const list = await renderList();
        expect(list.container.querySelector(".no-highlights")).not.toBeNull();

        const attrs = {
            bold: true, italic: false, underline: false, color: undefined, background: undefined
        };
        const highlights = [ { id: "h1", text: "<em>one</em>", attrs } ];
        const scrollToHighlight = vi.fn();
        await act(async () => {
            const value = { highlights, scrollToHighlight };
            noteContext.setContextData("highlights", value);
            await appContext.triggerEvent("contextDataChanged", {
                noteContext, key: "highlights", value
            });
        });
        await settle();
        expect(list.texts()).toEqual([ "one" ]);
        act(() => list.items()[0].click());
        expect(scrollToHighlight).toHaveBeenCalledExactlyOnceWith(highlights[0]);
    });
});

describe("HighlightsList while its tab filters", () => {
    it("waits for the highlights of a note the editor does not hold yet", async () => {
        const { note, noteContext } = showEditableNote();
        const editor = fakeTextEditor([ "alpha" ]);
        setEditorNoteId(editor.editor, "previous-note");
        vi.spyOn(noteContext, "getTextEditor").mockImplementation(async (callback) => {
            callback?.(editor.editor);
            return editor.editor;
        });
        const onNavigated = vi.fn();
        const tab = createFilterableTab();
        await tab.render([
            <NavigatedInNote.Provider value={onNavigated}>
                <HighlightsList />
            </NavigatedInNote.Provider>
        ]);
        await settle();

        await tab.type("alpha");
        await tab.press("Enter");
        expect(onNavigated).not.toHaveBeenCalled();

        setEditorNoteId(editor.editor, note.noteId);
        await editor.change([ "alpha" ]);
        expect(onNavigated).toHaveBeenCalledOnce();
        tab.destroy();
    });
});

async function setup(boldRuns: string[], onNavigated?: () => void) {
    const { note, noteContext } = showEditableNote();
    const editor = fakeTextEditor(boldRuns);
    setEditorNoteId(editor.editor, note.noteId);
    vi.spyOn(noteContext, "getTextEditor").mockImplementation(async (callback) => {
        callback?.(editor.editor);
        return editor.editor;
    });

    const parent = new Component();
    appContext.child(parent);
    let container!: HTMLElement;
    await act(async () => {
        container = renderInto(
            <ParentComponent.Provider value={parent}>
                <NavigatedInNote.Provider value={onNavigated ?? null}>
                    <HighlightsList />
                </NavigatedInNote.Provider>
            </ParentComponent.Provider>
        );
    });
    await settle();

    return {
        editor,
        items: () => [ ...container.querySelectorAll<HTMLElement>(".highlights-list li") ]
    };
}

/** Makes an editable text note the active one, its bold runs listed as highlights. */
function showEditableNote() {
    options.load({
        rightPaneCollapsedItems: "[]",
        highlightsList: "[\"bold\"]"
    } as Parameters<typeof options.load>[0]);

    const note = buildNote({ title: "Highlights", type: "text" });
    const noteContext = new NoteContext("highlights-ntx");
    noteContext.noteId = note.noteId;
    noteContext.notePath = note.noteId;
    noteContext.viewScope = { viewMode: "default", isReadOnly: false };
    Object.defineProperty(noteContext, "note", { get: () => note });
    appContext.tabManager = { getActiveContext: () => noteContext } as typeof appContext.tabManager;
    return { note, noteContext };
}

async function settle() {
    for (let i = 0; i < 5; i++) {
        await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    }
}

/** A CKEditor instance whose model holds one bold text run per entry of `boldRuns`. */
function fakeTextEditor(boldRuns: string[]) {
    const listeners = new Set<() => void>();
    let runs = boldRuns;

    const editor = {
        model: {
            document: {
                getRoot: () => ({}),
                differ: { getChanges: () => [ { type: "insert" } ] },
                on: (_event: string, callback: () => void) => listeners.add(callback),
                off: (_event: string, callback: () => void) => listeners.delete(callback)
            },
            createRangeIn: () => ({
                getWalker: () => runs.map((text) => ({ item: boldTextProxy(text) }))
            }),
            createPositionAt: () => ({})
        },
        editing: {
            mapper: { toViewPosition: () => ({}) },
            view: { domConverter: { viewPositionToDom: () => null } }
        }
    } as unknown as CKTextEditor;

    return {
        editor,
        /** Replaces the runs and reports the change to the listeners. */
        async change(newRuns: string[]) {
            runs = newRuns;
            await act(async () => {
                for (const listener of [ ...listeners ]) listener();
            });
            await settle();
        }
    };
}

function boldTextProxy(text: string) {
    return {
        data: text,
        textNode: {},
        startOffset: 0,
        is: (type: string) => type === "$textProxy",
        hasAttribute: (key: string) => key === "bold",
        getAttribute: () => undefined
    };
}

interface TextRun {
    data: string;
    attributes: Record<string, unknown>;
}

async function renderList() {
    const parent = new Component();
    appContext.child(parent);
    let container = document.createElement("div");
    await act(async () => {
        container = renderInto(
            <ParentComponent.Provider value={parent}>
                <HighlightsList />
            </ParentComponent.Provider>
        );
    });
    await settle();
    const items = () => [ ...container.querySelectorAll<HTMLElement>(".highlights-list li") ];
    return { container, items, texts: () => items().map((item) => item.textContent) };
}

/** Lists the `formats` of a note whose editor holds `runs`, each drawn in an element of its own. */
async function setupRuns(runs: TextRun[], formats: string[]) {
    const { note, noteContext } = showEditableNote();
    options.set("highlightsList", JSON.stringify(formats));
    const elements = new Map<string, HTMLElement>();
    const elementOf = (data: string) => {
        const element = elements.get(data) ?? document.createElement("span");
        element.textContent = data;
        elements.set(data, element);
        return element;
    };
    let changes: object[] = [];
    let onChange = () => {};
    const state = {
        runs,
        elementOf,
        /** Reports `reported` as the changes of one edit. */
        async notify(reported: object[]) {
            changes = reported;
            await act(async () => onChange());
            await settle();
        }
    };
    const editor = {
        model: {
            document: {
                getRoot: () => ({}),
                differ: { getChanges: () => changes },
                on: (_event: string, callback: () => void) => { onChange = callback; },
                off: () => {}
            },
            createRangeIn: () => ({
                getWalker: () => state.runs.map(({ data, attributes }) => ({
                    item: {
                        data, textNode: { data }, startOffset: 0,
                        is: (type: string) => type === "$textProxy",
                        hasAttribute: (key: string) => key in attributes,
                        getAttribute: (key: string) => attributes[key]
                    }
                }))
            }),
            // A position is the text it points at, through to its place in the DOM.
            createPositionAt: ({ data }: { data: string }) => data
        },
        editing: {
            mapper: { toViewPosition: (data: string) => data },
            view: {
                domConverter: {
                    viewPositionToDom: (data: string) => ({ parent: elementOf(data).firstChild })
                }
            }
        }
    } as unknown as CKTextEditor;
    setEditorNoteId(editor, note.noteId);
    vi.spyOn(noteContext, "getTextEditor").mockImplementation(async (callback) => {
        callback?.(editor);
        return editor;
    });
    return { list: await renderList(), editor: state };
}
