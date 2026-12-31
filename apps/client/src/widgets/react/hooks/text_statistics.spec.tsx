// @vitest-environment jsdom
// DOMPurify needs the DOM traversal of a browser, which happy-dom gets wrong.
/** The counts of a note, from its type widget to `useTextStatistics()`. */
import VanillaCodeMirror from "@triliumnext/codemirror";
import { type ComponentType, createRef, render } from "preact";
import { useCallback } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import appContext, { type EventData, type EventNames } from "../../../components/app_context";
import Component from "../../../components/component";
import NoteContext from "../../../components/note_context";
import FAttachment from "../../../entities/fattachment";
import FBlob from "../../../entities/fblob";
import type FNote from "../../../entities/fnote";
import froca from "../../../services/froca";
import LoadResults from "../../../services/load_results";
import { buildNote } from "../../../test/easy-froca";
import { renderInto } from "../../../test/render";
import { EditableCode, type EditableCodeProps, ReadOnlyCode } from "../../type_widgets/code/Code";
import type { SplitEditorProps } from "../../type_widgets/helpers/SplitEditor";
import Markdown from "../../type_widgets/markdown/Markdown";
import { CODE_SELECTION_EVENT } from "../../type_widgets/text/code_block_points";
import ReadOnlyText from "../../type_widgets/text/ReadOnlyText";
import type { TypeWidgetProps } from "../../type_widgets/type_widget";
import { ParentComponent } from "../react_utils";
import { type NoteStatistics, useTextStatistics } from "./text_statistics";

/** The editor beside the preview of a Markdown note: the real one if `hasEditor`, or a stand-in. */
const split = vi.hoisted(() => ({
    props: undefined as SplitEditorProps | undefined, hasEditor: false, hasPreview: false,
    editor: null as VanillaCodeMirror | null
}));
vi.mock("../../type_widgets/helpers/SplitEditor", async () => {
    const { EditableCode: Editor } = await import("../../type_widgets/code/Code");
    return {
        default(props: SplitEditorProps) {
            split.props = props;
            const { editorRef } = props;
            const setEditor = useCallback((view: VanillaCodeMirror | null) => {
                split.editor = view;
                if (typeof editorRef === "function") editorRef(view);
            }, [ editorRef ]);
            return <>
                {split.hasEditor && <Editor {...props} editorRef={setEditor} />}
                {split.hasPreview && props.previewContent}
            </>;
        }
    };
});

const PLAIN_TEXT = { type: "code", mime: "text/plain" } as const;
const MARKDOWN = { type: "code", mime: "text/x-markdown" } as const;

beforeEach(() => {
    vi.useFakeTimers({ toFake: [ "setTimeout", "clearTimeout" ] });
    stubVisibility(true);
    split.hasEditor = false;
    split.hasPreview = false;
});

afterEach(() => {
    document.getSelection()?.removeAllRanges();
    vi.useRealTimers();
    vi.restoreAllMocks();
    Reflect.deleteProperty(HTMLElement.prototype, "checkVisibility");
});

describe("plain text notes", () => {
    it("follow the typing, and the next note once its text is loaded", async () => {
        const view = createRef<VanillaCodeMirror>();
        const first = buildNote({ ...PLAIN_TEXT, title: "A", content: "one two" });
        const second = buildNote({ ...PLAIN_TEXT, title: "B", content: "" });
        const page = await show<EditableCodeProps>(EditableCode, first, { editorRef: view });
        expect(page.words()).toBe(2);

        act(() => view.current?.dispatch({ changes: { from: 0, insert: "zero " } }));
        await page.wait();
        expect(page.words()).toBe(3);

        const load = delayBlob(second, "four words are here");
        await page.switchTo(second);
        await page.wait();
        expect(page.words()).toBeNull();
        load();
        await page.wait();
        expect(page.words()).toBe(4);
        expect(page.seenSinceSwitch()).toEqual([ null, 4 ]);
    });

    it("have the counts of a text loaded into a hidden editor, or equal to the last", async () => {
        const first = buildNote({ ...PLAIN_TEXT, title: "A", content: "same text" });
        const second = buildNote({ ...PLAIN_TEXT, title: "B", content: "same text" });
        const third = buildNote({ ...PLAIN_TEXT, title: "C", content: "three other words" });
        const page = await show(EditableCode, first);
        await page.switchTo(second);
        await page.wait();
        expect(page.words()).toBe(2);

        stubVisibility(false);
        await page.switchTo(third);
        await page.wait();
        expect(page.words()).toBe(3);
    });

    it("have counts while they are read-only, unlike notes in other languages", async () => {
        const first = buildNote({ ...PLAIN_TEXT, title: "A", content: "same text" });
        const second = buildNote({ ...PLAIN_TEXT, title: "B", content: "same text" });
        const script = buildNote({ type: "code", mime: "text/css", title: "C", content: "a {}" });
        const page = await show(ReadOnlyCode, first);
        expect(page.words()).toBe(2);
        await page.switchTo(second);
        await page.wait();
        expect(page.words()).toBe(2);
        await page.switchTo(script);
        await page.wait();
        expect(page.words()).toBeNull();
    });
});

describe("read-only text notes", () => {
    it("have the counts of the note that is shown", async () => {
        const first = buildNote({ title: "A", content: "<p>one two</p>" });
        const second = buildNote({ title: "B", content: "<p>one two</p>" });
        const third = buildNote({ title: "C", content: "" });
        const page = await show(ReadOnlyText, first);
        expect(page.words()).toBe(2);
        await page.switchTo(second);
        await page.wait();
        expect(page.words()).toBe(2);

        const load = delayBlob(third, "<p>one two three</p>");
        await page.switchTo(third);
        await page.wait();
        expect(page.words()).toBeNull();
        load();
        await page.wait();
        expect(page.words()).toBe(3);
        expect(page.seenSinceSwitch()).toEqual([ null, 3 ]);
    });

    it("count what their links show, also after what they lead to is renamed", async () => {
        const linked = buildNote({ id: "renamed", title: "Final project plan" });
        const row = {
            attachmentId: "file", ownerId: "renamed", title: "a new name.pdf", role: "file",
            mime: "application/pdf", dateModified: "", utcDateModified: "",
            utcDateScheduledForErasureSince: "", contentLength: 0
        };
        const file = new FAttachment(froca, row);
        linked.attachments = [ file ];
        const content = "<p><a class=\"reference-link\" href=\"#root/renamed\">Draft</a></p>"
            + "<p><a class=\"reference-link\" href=\"#root/renamed?viewMode=attachments&amp;"
            + "attachmentId=file\">draft.pdf</a></p>";
        const page = await show(ReadOnlyText, buildNote({ title: "A", content }));
        expect(page.words()).toBe(6);

        linked.title = "Plan";
        await page.trigger("entitiesReloaded", { loadResults: new LoadResults([]) });
        expect(page.words()).toBe(4);
        file.title = "name.pdf";
        await page.trigger("entitiesReloaded", { loadResults: new LoadResults([]) });
        expect(page.words()).toBe(2);

        // As after the start of a protected session, which replaces all notes.
        buildNote({ id: "renamed", title: "No longer protected" }).attachments = [ file ];
        await page.trigger("frocaReloaded", {});
        expect(page.words()).toBe(4);
    });

    it("have none while the widget is hidden behind the editor", async () => {
        const note = buildNote({ title: "A", content: "<p>one two</p>" });
        const page = await show(ReadOnlyText, note, { isVisible: false });
        expect(page.words()).toBeNull();
    });
});

describe("Markdown notes", () => {
    it("have the counts of the preview, whose links show the titles of the notes", async () => {
        const notes = delayNotes({ later: "Three word title" });
        const page = await show(Markdown, buildNote({ ...MARKDOWN, title: "A" }));
        expect(page.words()).toBeNull();
        await typeMarkdown("# A *title*\n\n**bold**\n");
        await page.wait();
        expect(page.words()).toBe(3);

        // The link is the last change, and its title loads after that.
        await typeMarkdown("# A *title*\n\n**bold** [[later]]\n");
        await page.wait();
        expect(page.words()).toBe(4);
        notes.load();
        await page.wait();
        expect(page.words()).toBe(6);
        expect(notes.requests()).toEqual([ [ "later" ] ]);
    });

    it("have the counts of the note that the editor loads, one after the other", async () => {
        split.hasEditor = true;
        const first = buildNote({ ...MARKDOWN, title: "A", content: "**one** two" });
        const second = buildNote({ ...MARKDOWN, title: "B", content: "three *other* words" });
        const empty = buildNote({ ...MARKDOWN, title: "C", content: "" });
        const page = await show(Markdown, first);
        expect(page.words()).toBe(2);
        const order = [ [ second, 3 ], [ empty, 0 ], [ first, 2 ], [ empty, 0 ] ] as const;
        for (const [ note, words ] of order) {
            await page.switchTo(note);
            await page.wait();
            expect(page.seenSinceSwitch()).toEqual([ null, words ]);
        }
    });

    it("have counts while they are empty, and none for a text of the note before", async () => {
        split.hasEditor = true;
        const page = await show(Markdown, buildNote({ ...MARKDOWN, title: "A", content: "" }));
        expect(page.words()).toBe(0);
        await page.switchTo(buildNote({ ...MARKDOWN, title: "B", content: "" }));
        await page.wait();
        expect(page.words()).toBe(0);

        // Typed before the next text loads.
        const late = buildNote({ ...MARKDOWN, title: "C", content: "" });
        const load = delayBlob(late, "three words here");
        await page.switchTo(late);
        const view = split.editor as VanillaCodeMirror;
        act(() => view.dispatch({ changes: { from: 0, insert: "typed" } }));
        await page.wait();
        expect(page.words()).toBeNull();
        load();
        await page.wait();
        expect(page.seenSinceSwitch()).toEqual([ null, 3 ]);
    });

    it("look up only what the preview shows as links", async () => {
        const notes = delayNotes({});
        const page = await show(Markdown, buildNote({ ...MARKDOWN, title: "A" }));
        await typeMarkdown(`\`\`\`\n${"[".repeat(20_000)}\n[[example]]\n\`\`\`\n\n`
            + "`[[inline]]` [[real]], [[ real ]] and [[root/other?block=x]]");
        await page.wait();
        expect(notes.requests()).toEqual([ [ "real", "other" ] ]);
    });

    it("have the right counts with a link whose address is malformed", async () => {
        buildNote({ id: "known", title: "Three word title" });
        const page = await show(Markdown, buildNote({ ...MARKDOWN, title: "A" }));
        await typeMarkdown("one two [[known?bookmark=%]] [[known]]");
        await page.wait();
        expect(page.words()).toBe(8);
        await typeMarkdown("one two three [[known?bookmark=%]] [[known]]");
        await page.wait();
        expect(page.words()).toBe(9);
    });

    it("do not count hidden text, and follow the text around it", async () => {
        const notes = delayNotes({});
        const page = await show(Markdown, buildNote({ ...MARKDOWN, title: "A" }));
        await typeMarkdown("one <span hidden>two three [[note]]</span> four");
        await page.wait();
        expect(page.words()).toBe(2);
        await typeMarkdown("one <span hidden>two three [[note]]</span> four five");
        await page.wait();
        expect(page.words()).toBe(3);
        expect(notes.requests()).toEqual([]);
    });

    it("have the right counts as soon as a title loads that failed to load before", async () => {
        const notes = delayNotes({ recovery: "Three word title" }, true);
        const page = await show(Markdown, buildNote({ ...MARKDOWN, title: "A" }));
        await typeMarkdown("[[recovery]]");
        await page.wait();
        expect(page.words()).toBe(1);

        // The app loads the note for something else, and nothing changes in this one.
        notes.load();
        await act(async () => { await froca.getNote("recovery"); });
        await page.wait();
        expect(page.words()).toBe(3);
    });

    it("look up nothing without a watcher", async () => {
        const notes = delayNotes({});
        const page = await show(Markdown, buildNote({ ...MARKDOWN, title: "A" }), {}, false);
        await typeMarkdown("[[later]]");
        await page.wait();
        expect(notes.requests()).toEqual([]);
    });

    it("do not get what loads for the note before them", async () => {
        const notes = delayNotes({ latest: "Three word title" });
        const first = buildNote({ ...MARKDOWN, title: "A" });
        const page = await show(Markdown, first);
        await typeMarkdown("[[latest]]");
        await page.wait();
        expect(page.words()).toBe(1);

        await page.switchTo(buildNote({ ...MARKDOWN, title: "B" }));
        await typeMarkdown("one two");
        await page.wait();
        notes.load();
        await page.wait();
        expect(page.seenSinceSwitch()).toEqual([ null, 2 ]);

        await page.switchTo(first);
        await typeMarkdown("[[latest]]");
        await page.wait();
        expect(page.words()).toBe(3);
    });
});

describe("the selected text", () => {
    it("counts in plain text notes, while the page has its selection in the editor", async () => {
        for (const Widget of [ EditableCode, ReadOnlyCode ] as const) {
            const view = createRef<VanillaCodeMirror>();
            const note = buildNote({ ...PLAIN_TEXT, title: "A", content: "one two three" });
            const page = await show<EditableCodeProps>(Widget, note, { editorRef: view });
            expect(page.selected()).toEqual([ 0, 0, 0 ]);

            const { contentDOM } = view.current as VanillaCodeMirror;
            act(() => view.current?.dispatch({ selection: { anchor: 3, head: 7 } }));
            await page.select(contentDOM);
            expect(page.selected()).toEqual([ 1, 4, 3 ]);
            expect(page.words()).toBe(3);
            // The editor keeps its selection while the user is elsewhere.
            await page.select(document.body);
            expect(page.selected()).toEqual([ 0, 0, 0 ]);
        }
    });

    it("counts in read-only notes, and not in the next one", async () => {
        const note = buildNote({ title: "A", content: "<p>one two</p><p>three</p>" });
        const page = await show(ReadOnlyText, note);
        await page.select(page.host.querySelector("p"));
        expect(page.selected()).toEqual([ 2, 7, 6 ]);

        const next = buildNote({ title: "B", content: "<p>one two</p>" });
        const load = delayBlob(next, "<p>four</p>");
        await page.switchTo(next);
        await page.wait();
        expect(page.selected()).toBeUndefined();
        load();
        await page.wait();
        expect(page.selected()).toEqual([ 0, 0, 0 ]);
    });

    it("counts in Markdown as the preview shows it, in the source and the preview", async () => {
        split.hasEditor = split.hasPreview = true;
        buildNote({ id: "titled", title: "Three word title" });
        const content = "A **bold** [[titled]]\n\nlast";
        const first = buildNote({ ...MARKDOWN, title: "A", content });
        const page = await show(Markdown, first);
        const view = split.editor as VanillaCodeMirror;
        act(() => view.dispatch({ selection: { anchor: 2, head: 21 } }));
        await page.select(view.contentDOM);
        expect(page.selected()).toEqual([ 4, 21, 18 ]);
        await page.select(page.host.querySelector(".markdown-preview strong"));
        expect(page.selected()).toEqual([ 1, 4, 4 ]);

        const next = buildNote({ ...MARKDOWN, title: "B", content: "" });
        delayBlob(next, "");
        await page.switchTo(next);
        await page.wait();
        expect(page.selected()).toBeUndefined();
    });

    it("counts again after the text event of code blocks", async () => {
        const note = buildNote({ title: "A", content: "<p>one two</p>" });
        const page = await show(ReadOnlyText, note);
        const paragraph = page.host.querySelector("p") as HTMLElement;
        document.getSelection()?.selectAllChildren(paragraph);
        paragraph.dispatchEvent(new Event(CODE_SELECTION_EVENT, { bubbles: true }));
        await page.wait();
        expect(page.selected()).toEqual([ 2, 7, 6 ]);
    });
});

/** Changes the text in the editor that the Markdown widget renders. */
function typeMarkdown(source: string) {
    return act(async () => split.props?.onContentChanged?.(source));
}

/**
 * Holds back the notes that `froca` requests until `load()` is called, or lets the requests fail
 * until then. `titles` has the titles of those that exist, by note ID.
 */
function delayNotes(titles: Record<string, string>, isFailing = false) {
    let load = () => {};
    const isLoaded = new Promise<void>((resolve) => {
        load = () => {
            isFailing = false;
            resolve();
        };
    });
    const reloadNotes = vi.spyOn(froca, "reloadNotes").mockImplementation(async (noteIds) => {
        if (isFailing) throw new Error("offline");
        await isLoaded;
        for (const id of noteIds.filter((noteId) => titles[noteId])) {
            buildNote({ id, title: titles[id] });
        }
        void appContext.triggerEvent("notesReloaded", { noteIds });
    });
    return { load, requests: () => reloadNotes.mock.calls.map(([ noteIds ]) => noteIds) };
}

/** Renders `Widget` for `note`, and a watcher of its counts, in one note context. */
async function show<P extends TypeWidgetProps>(
    Widget: ComponentType<P>, note: FNote, props: Partial<P> = {}, isWatched = true
) {
    const parent = new Component();
    parent.triggerEvent = (name, data) => parent.handleEvent(name, data);
    vi.spyOn(appContext, "triggerEvent").mockImplementation(parent.triggerEvent);
    const noteContext = new NoteContext("ntx");
    noteContext.setParent(parent);
    let seen: (number | null)[] = [];
    let statistics: NoteStatistics | null = null;

    function Watcher() {
        statistics = useTextStatistics(noteContext);
        const words = statistics?.text.words ?? null;
        if (words !== seen.at(-1)) seen.push(words);
        return null;
    }

    const host = renderInto(null);
    const draw = (shownNote: FNote) => act(async () => render(
        <ParentComponent.Provider value={parent}>
            {isWatched && <Watcher />}
            <Widget
                {...{
                    note: shownNote, noteContext, ntxId: "ntx", viewScope: undefined,
                    parentComponent: parent, isVisible: true, ...props
                } as unknown as P}
            />
        </ParentComponent.Provider>, host));
    const wait = async () => {
        for (let i = 0; i < 12; i++) {
            await act(async () => { await vi.advanceTimersByTimeAsync(50); });
        }
    };

    noteContext.noteId = note.noteId;
    await draw(note);
    await wait();

    return {
        host,
        wait,
        /** Selects the content of `element` in the page. */
        async select(element: Element | null) {
            document.getSelection()?.selectAllChildren(element as Element);
            document.dispatchEvent(new Event("selectionchange"));
            await wait();
        },
        /** The words, the characters and the characters without spaces of the selected text. */
        selected: () => (statistics?.selection
            ? Object.values(statistics.selection)
            : undefined),
        async trigger<T extends EventNames>(name: T, data: EventData<T>) {
            await act(async () => { await parent.triggerEvent(name, data); });
            await wait();
        },
        words: () => seen.at(-1),
        seenSinceSwitch: () => seen,
        async switchTo(next: FNote) {
            // As `NoteContext.setNote()` does.
            noteContext.noteId = next.noteId;
            seen = [];
            for (const key of [ "textCounters", "codeEditor", "contentLoad" ] as const) {
                act(() => noteContext.clearContextData(key));
            }
            await draw(next);
        }
    };
}

/** Holds back the content of `note` until the returned function is called. */
function delayBlob(note: FNote, content: string) {
    let load = () => {};
    const blob = new FBlob({
        blobId: "late", content, contentLength: content.length,
        dateModified: "", utcDateModified: ""
    });
    note.getBlob = () => new Promise((resolve) => { load = () => resolve(blob); });
    return () => load();
}

/** jsdom has no `checkVisibility()`, which the code editor calls when a text loads. */
function stubVisibility(isVisible: boolean) {
    Object.defineProperty(HTMLElement.prototype, "checkVisibility", {
        configurable: true, value: () => isVisible
    });
}
