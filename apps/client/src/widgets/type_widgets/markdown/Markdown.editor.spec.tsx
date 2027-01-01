// @vitest-environment jsdom
// DOMPurify needs the DOM traversal of a browser, which happy-dom gets wrong.
/** What `Markdown` adds to its source editor and preview, on a real CodeMirror editor. */
import VanillaCodeMirror from "@triliumnext/codemirror";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import appContext from "../../../components/app_context";
import Component from "../../../components/component";
import type NoteContext from "../../../components/note_context";
import options from "../../../services/options";
import { buildNote } from "../../../test/easy-froca";
import { renderInto } from "../../../test/render";
import { ParentComponent } from "../../react/react_utils";
import type { SplitEditorProps } from "../helpers/SplitEditor";
import Markdown, { useMarkdownKeymap, useSyncedHighlight, useSyncedScrolling } from "./Markdown";

const mocks = vi.hoisted(() => ({
    split: undefined as SplitEditorProps | undefined,
    uploadImageAndInsert: vi.fn()
}));
vi.mock("../helpers/SplitEditor", () => ({
    default: (props: SplitEditorProps) => {
        mocks.split = props;
        return <div />;
    }
}));
vi.mock("./editor_utils", async (importOriginal) => ({
    ...await importOriginal<typeof import("./editor_utils")>(),
    uploadImageAndInsert: mocks.uploadImageAndInsert
}));

let view: VanillaCodeMirror;

beforeEach(() => {
    // jsdom has none, and lays nothing out for it to report.
    vi.stubGlobal("ResizeObserver", class {
        observe() {}
        disconnect() {}
    });
    view = new VanillaCodeMirror({
        parent: document.body.appendChild(document.createElement("div"))
    });
});

afterEach(() => {
    view.destroy();
    document.body.replaceChildren();
    vi.clearAllMocks();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe("useMarkdownKeymap", () => {
    beforeEach(() => mountHook(() => useMarkdownKeymap(view)));

    /** Presses a key with `selected` selected in `doc`, and returns the document after it. */
    function press(doc: string, selected: string, init: KeyboardEventInit) {
        setDoc(doc);
        const anchor = doc.indexOf(selected);
        view.dispatch({ selection: { anchor, head: anchor + selected.length } });
        const event = new KeyboardEvent("keydown", {
            bubbles: true, cancelable: true, ctrlKey: true, ...init
        });
        const reachApp = vi.fn();
        document.body.addEventListener("keydown", reachApp);
        view.contentDOM.dispatchEvent(event);
        document.body.removeEventListener("keydown", reachApp);
        // The shortcuts of the application can use the same keys.
        expect(event.defaultPrevented).toBe(!reachApp.mock.calls.length);
        return {
            doc: getDoc(), selected: getSelected(), isTaken: event.defaultPrevented
        };
    }

    it("wraps the selection in the marks of each format, and keeps it selected", () => {
        const formats: [ KeyboardEventInit, string ][] = [
            [ { key: "b" }, "a **word** b" ],
            [ { key: "i" }, "a *word* b" ],
            [ { key: "m" }, "a $word$ b" ],
            [ { key: "B", ctrlKey: false, metaKey: true }, "a **word** b" ],
            [ { key: "X", shiftKey: true }, "a ~~word~~ b" ]
        ];
        for (const [ init, expected ] of formats) {
            expect(press("a word b", "word", init), JSON.stringify(init))
                .toEqual({ doc: expected, selected: "word", isTaken: true });
        }
        expect(press("word b", "word", { key: "b" }).doc).toBe("**word** b");
    });

    it("takes the marks off again, inside or around the selection", () => {
        expect(press("a **word** b", "**word**", { key: "b" }).doc).toBe("a word b");
        expect(press("a **word** b", "word", { key: "b" }))
            .toEqual({ doc: "a word b", selected: "word", isTaken: true });
        // Marks alone hold no text to unwrap.
        expect(press("a ** b", "**", { key: "b" }).doc).toBe("a ****** b");
    });

    it("puts the caret between new marks when nothing is selected", () => {
        const { doc } = press("ab", "", { key: "b" });
        expect(doc).toBe("****ab");
        expect(view.state.selection.main).toMatchObject({ from: 2, to: 2 });
    });

    it("leaves other keys and plain typing alone", () => {
        const others: KeyboardEventInit[] = [
            { key: "b", ctrlKey: false }, { key: "b", shiftKey: true }, { key: "q" }
        ];
        for (const init of others) {
            expect(press("a word b", "word", init), JSON.stringify(init))
                .toEqual({ doc: "a word b", selected: "word", isTaken: false });
        }
    });
});

describe("useSyncedScrolling", () => {
    /**
     * Scrolls the editor to the 1-indexed `line`, next to a preview with a block 100px high for
     * each of `blockLines`, and returns where the preview is.
     */
    function scrollTo(line: number, blockLines: number[], blockHeight = 100) {
        setDoc(Array.from({ length: 20 }, (_, i) => `Line ${i + 1}`).join("\n"));
        const preview = buildPreview(blockLines);
        preview.getBoundingClientRect = () => ({ top: 50 }) as DOMRect;
        for (const [ index, block ] of [ ...preview.children ].entries()) {
            block.getBoundingClientRect = () =>
                ({ top: 50 + index * blockHeight - preview.scrollTop }) as DOMRect;
        }
        preview.scrollTop = 30;
        const container = mountHook(() => useSyncedScrolling(view, preview));
        const { from, to } = view.state.doc.line(line);
        vi.spyOn(view, "lineBlockAtHeight").mockReturnValue({ from, to } as never);
        view.scrollDOM.dispatchEvent(new Event("scroll"));
        const { scrollTop } = preview;

        // The preview is left alone once the hook is gone.
        act(() => render(null, container));
        preview.scrollTop = 7;
        view.scrollDOM.dispatchEvent(new Event("scroll"));
        expect(preview.scrollTop).toBe(7);
        return scrollTop;
    }

    it("shows the block of the first visible line, in proportion between two blocks", () => {
        expect(scrollTo(1, [ 1, 5, 9 ])).toBe(0);
        expect(scrollTo(5, [ 1, 5, 9 ])).toBe(100);
        expect(scrollTo(6, [ 1, 5, 9 ])).toBe(125);
        expect(scrollTo(15, [ 1, 5, 9 ])).toBe(200);
    });

    it("stays at the top above the first block, and where it is without blocks", () => {
        expect(scrollTo(2, [ 3, 5 ])).toBe(0);
        expect(scrollTo(2, [])).toBe(30);
    });
});

describe("useSyncedHighlight", () => {
    it("moves the marker with the caret, animating only between two blocks", () => {
        setDoc("intro\n\nsecond\n\nthird");
        const preview = buildPreview([ 3, 5 ]);
        for (const [ index, block ] of [ ...preview.children ].entries()) {
            Object.defineProperty(block, "offsetTop", { value: 10 + index * 40 });
            Object.defineProperty(block, "offsetHeight", { value: 30 });
        }
        const container = mountHook(() => useSyncedHighlight(view, preview, "html"));
        const marker = () => ({
            top: preview.style.getPropertyValue("--markdown-preview-marker-top"),
            height: preview.style.getPropertyValue("--markdown-preview-marker-height"),
            isMoving: preview.classList.contains("markdown-preview-marker-moving")
        });
        const moveTo = (line: number) =>
            view.dispatch({ selection: { anchor: view.state.doc.line(line).from } });

        expect(marker()).toEqual({ top: "0px", height: "0px", isMoving: false });
        moveTo(3);
        expect(marker()).toEqual({ top: "10px", height: "30px", isMoving: false });
        moveTo(5);
        expect(marker()).toEqual({ top: "50px", height: "30px", isMoving: true });

        act(() => render(null, container));
        moveTo(3);
        expect(marker().top).toBe("50px");
    });
});

describe("Markdown images", () => {
    const png = new File([ "x" ], "shot.png", { type: "image/png" });
    const text = new File([ "x" ], "notes.txt", { type: "text/plain" });

    it("uploads the images dropped on the editor to where they land", () => {
        const { note } = mountMarkdown();
        vi.spyOn(view, "posAtCoords").mockReturnValue(3);
        const drop = (files: File[]) =>
            dispatchWith("drop", { dataTransfer: { files } }).defaultPrevented;
        expect(drop([ text ])).toBe(false);
        expect(drop([])).toBe(false);
        expect(mocks.uploadImageAndInsert).not.toHaveBeenCalled();
        expect(drop([ text, png ])).toBe(true);
        expect(mocks.uploadImageAndInsert).toHaveBeenCalledExactlyOnceWith(view, note, png, 3);

        // Below the text there is no position, so the image goes to the caret.
        vi.mocked(view.posAtCoords as () => number | null).mockReturnValue(null);
        drop([ png ]);
        expect(mocks.uploadImageAndInsert).toHaveBeenLastCalledWith(view, note, png, undefined);
    });

    it("takes a drag of files alone", () => {
        mountMarkdown();
        const dragOver = (types: string[]) =>
            dispatchWith("dragover", { dataTransfer: { types } }).defaultPrevented;
        expect(dragOver([ "Files" ])).toBe(true);
        expect(dragOver([ "text/plain" ])).toBe(false);
    });

    it("pastes a copied attachment as a reference to it, and uploads an image file", () => {
        const { note } = mountMarkdown();
        const paste = (html: string, files: File[] = []) => dispatchWith("paste", {
            clipboardData: {
                getData: (type: string) => (type === "text/html" ? html : ""),
                items: files.map((file) => ({ type: file.type, getAsFile: () => file }))
            }
        });
        const path = "api/attachments/att1/image/pic.png";
        expect(paste(`<img src="http://localhost/${path}?v=1" alt="Cat">`, [ png ])
            .defaultPrevented).toBe(true);
        expect(getDoc()).toBe(`![Cat](${path})`);
        setDoc("");
        paste(`<img src="${path}">`);
        expect(getDoc()).toBe(`![image](${path})`);
        expect(mocks.uploadImageAndInsert).not.toHaveBeenCalled();

        paste(`<img src="https://example.com/a.png">`, [ text, png ]);
        expect(mocks.uploadImageAndInsert).toHaveBeenCalledExactlyOnceWith(view, note, png);
    });
});

describe("Markdown paste", () => {
    it("leaves a paste without images to the editor", () => {
        mountMarkdown();
        const paste = (items?: object[]) => dispatchWith("paste", {
            clipboardData: { getData: () => "", items }
        }).defaultPrevented;
        const image = (file: File | null) => ({ type: "image/png", getAsFile: () => file });
        expect(paste()).toBe(false);
        expect(paste([ { type: "text/plain", getAsFile: () => null } ])).toBe(false);
        expect(paste([ image(null) ])).toBe(false);
        expect(mocks.uploadImageAndInsert).not.toHaveBeenCalled();
        expect(paste([ image(new File([ "x" ], "a.png")) ])).toBe(true);
        expect(mocks.uploadImageAndInsert).toHaveBeenCalledOnce();
    });
});

describe("Markdown layout", () => {
    it("stacks the source and the preview on a phone", () => {
        mountMarkdown();
        expect(mocks.split?.forceOrientation).toBe("horizontal");
        const { device } = window.glob;
        window.glob.device = "mobile";
        try {
            mountMarkdown();
            expect(mocks.split?.forceOrientation).toBe("vertical");
        } finally {
            window.glob.device = device;
        }
    });
});

describe("Markdown commands and context data", () => {
    it("inserts the date, and an embed through the include dialog", async () => {
        const { component } = mountMarkdown();
        options.set("customDateTimeFormat", "YYYY");
        await component.triggerCommand("insertDateTimeToText");
        expect(getDoc()).toBe(String(new Date().getFullYear()));

        const triggerCommand = vi.spyOn(appContext, "triggerCommand").mockResolvedValue(undefined);
        await component.triggerCommand("addIncludeNoteToText");
        expect(triggerCommand).toHaveBeenCalledExactlyOnceWith("showContentEmbedDialog", {
            editorApi: expect.objectContaining({ addContentEmbed: expect.any(Function) })
        });
    });

    it("lists the headings and highlights of its note, also after a switch back to it", () => {
        const setContextData = vi.fn();
        const { component, note, noteContext } = mountMarkdown({ setContextData });
        act(() => mocks.split?.onContentChanged?.("# Title\n\nSome **bold** text"));
        const published = () => Object.fromEntries(setContextData.mock.calls) as {
            toc: { headings: object[]; scrollToHeading(heading: object): void };
            highlights: { highlights: object[]; scrollToHighlight(highlight: object): void };
        };
        const { toc, highlights } = published();
        expect(toc.headings).toMatchObject([ { text: "Title", line: 1 } ]);
        expect(highlights.highlights).toMatchObject([ { id: "md-highlight-0", line: 3 } ]);

        setDoc("# Title\n\nSome **bold** text");
        Object.defineProperty(view.scrollDOM, "clientHeight", { value: 200 });
        const lineBlockAt = vi.spyOn(view, "lineBlockAt")
            .mockReturnValue({ top: 500, height: 20 } as never);
        const scrollTo = vi.fn();
        view.scrollDOM.scrollTo = scrollTo;
        highlights.scrollToHighlight({ id: "missing" });
        expect(scrollTo).not.toHaveBeenCalled();
        highlights.scrollToHighlight({ id: "md-highlight-0" });
        expect(lineBlockAt).toHaveBeenCalledExactlyOnceWith(view.state.doc.line(3).from);
        expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ top: 410, behavior: "smooth" });
        toc.scrollToHeading(toc.headings[0]);
        expect(lineBlockAt).toHaveBeenLastCalledWith(0);

        // A switch clears the context data; another note's list is not overwritten.
        const switched = (context: NoteContext) => {
            setContextData.mockClear();
            act(() => {
                component.handleEvent("noteSwitched", { noteContext: context, notePath: null });
            });
            return setContextData.mock.calls.map(([ key ]) => key).toSorted();
        };
        expect(switched(noteContext)).toEqual([ "highlights", "toc" ]);
        expect(switched({} as NoteContext)).toEqual([]);
        noteContext.noteId = "other";
        expect(switched(noteContext)).toEqual([]);
        expect(note.noteId).not.toBe("other");
    });
});

/** Renders `Markdown` for a new note, with `view` as its source editor. */
function mountMarkdown(contextOverrides: Partial<NoteContext> = {}) {
    const note = buildNote({ title: "Readme", type: "code", mime: "text/x-markdown" });
    const noteContext = {
        noteId: note.noteId, notePath: "root/readme", viewScope: {}, setContextData() {},
        getContextData() {}, clearContextData() {},
        ...contextOverrides
    } as unknown as NoteContext;
    const component = new Component();
    act(() => {
        renderInto(
            <ParentComponent.Provider value={component}>
                <Markdown
                    note={note} noteContext={noteContext} viewScope={undefined} ntxId="ntx"
                    parentComponent={undefined} isVisible
                />
            </ParentComponent.Provider>
        );
    });
    const editorRef = mocks.split?.editorRef;
    if (typeof editorRef !== "function") throw new Error("Markdown takes no editor");
    act(() => { editorRef(view); });
    return { note, noteContext, component };
}

function mountHook(useHook: () => void) {
    function Host() {
        useHook();
        return null;
    }
    let container = document.createElement("div");
    act(() => { container = renderInto(<Host />); });
    return container;
}

function buildPreview(blockLines: number[]) {
    const preview = document.createElement("div");
    for (const line of blockLines) {
        const block = preview.appendChild(document.createElement("p"));
        block.dataset.sourceLine = String(line);
    }
    return preview;
}

/** Dispatches an event on the editor, with the data of a drag or a paste. */
function dispatchWith(type: string, data: object) {
    const event = new Event(type, { bubbles: true, cancelable: true });
    for (const [ key, value ] of Object.entries(data)) {
        Object.defineProperty(event, key, { value });
    }
    view.dom.dispatchEvent(event);
    return event;
}

function setDoc(doc: string) {
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: doc } });
}

function getDoc() {
    return view.state.doc.toString();
}

function getSelected() {
    const { from, to } = view.state.selection.main;
    return view.state.sliceDoc(from, to);
}
