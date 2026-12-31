import type { FUniver } from "@univerjs/presets";
import { render } from "preact";
import { useRef } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type NoteContext from "../../../components/note_context";
import type FAttachment from "../../../entities/fattachment";
import type FNote from "../../../entities/fnote";
import server from "../../../services/server";
import { buildNote } from "../../../test/easy-froca";
import { useWorkbookDisplay, useWorkbookFile, type WorkbookDisplayHooks } from "./loading";

describe("useWorkbookFile", () => {
    let container: HTMLDivElement;

    beforeEach(() => {
        // Univer cannot lay out a hidden container, so the loader waits for a size.
        vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(800);
        vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(600);
        container = document.createElement("div");
        document.body.appendChild(container);
    });

    afterEach(() => {
        render(null, container);
        container.remove();
        vi.restoreAllMocks();
    });

    it("shows the workbook the server parsed from the file", async () => {
        const workbook = { sheetOrder: [ "s1" ], name: "Budget", sheets: {} };
        vi.spyOn(server, "getWithSilentErrors").mockResolvedValue(JSON.stringify({ version: 1, workbook }));
        const { univerAPI, states, onError } = await mount();

        await vi.waitFor(() => expect(univerAPI.createWorkbook).toHaveBeenCalledOnce());
        expect(univerAPI.createWorkbook).toHaveBeenCalledWith(expect.objectContaining({ name: "Budget", sheetOrder: [ "s1" ] }));
        expect(server.getWithSilentErrors).toHaveBeenCalledWith(expect.stringMatching(/\/spreadsheet-workbook$/), undefined, true);
        expect(states).toEqual([ "loading", "loaded" ]);
        expect(onError).not.toHaveBeenCalled();
    });

    it("leaves a file that is no workbook to the caller's fallback, without a load error", async () => {
        vi.spyOn(server, "getWithSilentErrors").mockRejectedValue("400");
        const { univerAPI, states, onError } = await mount();

        await vi.waitFor(() => expect(onError).toHaveBeenCalledOnce());
        expect(univerAPI.createWorkbook).not.toHaveBeenCalled();
        expect(states).toEqual([ "loading", "loaded" ]);
    });

    it("loads an attachment's workbook from the attachment, leaving the note detail's state alone", async () => {
        const workbook = { sheetOrder: [ "s1" ], name: "Attached", sheets: {} };
        vi.spyOn(server, "getWithSilentErrors").mockResolvedValue(JSON.stringify({ version: 1, workbook }));
        const attachment = { attachmentId: "att1", title: "Attached.xlsx" } as unknown as FAttachment;
        const { univerAPI, states } = await mount(attachment);

        await vi.waitFor(() => expect(univerAPI.createWorkbook).toHaveBeenCalledOnce());
        expect(univerAPI.createWorkbook).toHaveBeenCalledWith(expect.objectContaining({ name: "Attached" }));
        expect(server.getWithSilentErrors).toHaveBeenCalledWith("attachments/att1/spreadsheet-workbook", undefined, true);
        expect(states).toEqual([]);
    });

    it("makes every workbook it shows read-only, not only the first", async () => {
        vi.spyOn(server, "getWithSilentErrors").mockImplementation(async (url: string) =>
            JSON.stringify({ version: 1, workbook: { name: url, sheets: {} } }));
        const { univerAPI, rerender } = await mount();
        await vi.waitFor(() => expect(univerAPI.createWorkbook).toHaveBeenCalledOnce());

        await rerender(buildNote({ title: "Other.xlsx", type: "file" }));
        await vi.waitFor(() => expect(univerAPI.createWorkbook).toHaveBeenCalledTimes(2));

        const workbooks = univerAPI.createWorkbook.mock.results.map((result) => result.value as MockWorkbook);
        for (const workbook of workbooks) {
            expect(workbook.disableSelection).toHaveBeenCalledOnce();
            expect(workbook.setReadOnly).toHaveBeenCalledOnce();
        }
    });

    it("waits for Univer to render before making the first workbook read-only", async () => {
        vi.spyOn(server, "getWithSilentErrors").mockResolvedValue(JSON.stringify({ version: 1, workbook: {} }));
        const { univerAPI, enterStage } = await mount(undefined, { stage: LIFECYCLE_STAGES.Ready });
        await vi.waitFor(() => expect(univerAPI.createWorkbook).toHaveBeenCalledOnce());
        const workbook = univerAPI.createWorkbook.mock.results[0]?.value as MockWorkbook;
        expect(workbook.setReadOnly).not.toHaveBeenCalled();

        enterStage(LIFECYCLE_STAGES.Ready);
        expect(workbook.setReadOnly).not.toHaveBeenCalled();
        univerAPI.getActiveWorkbook.mockReturnValue(workbook);
        enterStage(LIFECYCLE_STAGES.Rendered);
        expect(workbook.setReadOnly).toHaveBeenCalledOnce();
        expect(workbook.disableSelection).toHaveBeenCalledOnce();
        enterStage(LIFECYCLE_STAGES.Steady);
        expect(workbook.setReadOnly).toHaveBeenCalledOnce();
    });

    it("leaves the note detail's load state alone while the viewer is hidden", async () => {
        vi.spyOn(server, "getWithSilentErrors").mockResolvedValue(JSON.stringify({ version: 1, workbook: {} }));
        const { univerAPI, states } = await mount(undefined, { isVisible: false });

        await vi.waitFor(() => expect(univerAPI.createWorkbook).toHaveBeenCalledOnce());
        expect(states).toEqual([]);
    });

    async function mount(entity: FNote | FAttachment = buildNote({ title: "Budget.xlsx", type: "file" }),
        { isVisible = true, stage = LIFECYCLE_STAGES.Rendered }: { isVisible?: boolean; stage?: number } = {}) {
        let currentStage = stage;
        const stageListeners = new Set<(event: { stage: number }) => void>();
        const univerAPI = {
            getActiveWorkbook: vi.fn<() => MockWorkbook | null>(() => null),
            createWorkbook: vi.fn(() => mockWorkbook()),
            disposeUnit: vi.fn(),
            getCurrentLifecycleStage: () => currentStage,
            addEvent: vi.fn((_event: string, listener: (event: { stage: number }) => void) => {
                stageListeners.add(listener);
                return { dispose: () => stageListeners.delete(listener) };
            }),
            Event: { LifeCycleChanged: "LifeCycleChanged" },
            Enum: { LifecycleStages: LIFECYCLE_STAGES }
        };
        const enterStage = (next: number) => {
            currentStage = next;
            for (const listener of [ ...stageListeners ]) listener({ stage: next });
        };
        const states: string[] = [];
        const noteContext = {
            setContextData(_key: string, value: { state: string }) {
                states.push(value.state);
            }
        } as unknown as NoteContext;
        const onError = vi.fn();

        const show = async (shown: FNote | FAttachment) => {
            await act(async () => {
                render(<Harness entity={shown} noteContext={noteContext} isVisible={isVisible}
                    univerAPI={univerAPI as unknown as FUniver} onError={onError} />, container);
            });
        };
        await show(entity);
        return { univerAPI, states, onError, enterStage, rerender: show };
    }
});

describe("useWorkbookDisplay", () => {
    afterEach(() => vi.restoreAllMocks());

    it("disposes the shown workbook before creating the next, whose state the unload would clear", async () => {
        vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(800);
        vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(600);
        const calls: string[] = [];
        let active: { getId(): string } | null = null;
        const univerAPI = {
            getActiveWorkbook: () => active,
            createWorkbook: vi.fn(() => {
                calls.push("create");
                const id = `wb${calls.length}`;
                active = { ...mockWorkbook(), getId: () => id };
                return active;
            }),
            disposeUnit: vi.fn((id: string) => {
                calls.push(`dispose ${id}`);
            })
        };
        let show: ((content: string) => void) | undefined;
        const container = document.createElement("div");
        document.body.appendChild(container);
        await act(async () => {
            render(<DisplayHarness univerAPI={univerAPI as unknown as FUniver} onReady={(s) => { show = s; }} />, container);
        });

        act(() => show?.("{}"));
        act(() => show?.("{}"));

        expect(calls).toEqual([ "create", "dispose wb1", "create" ]);
        render(null, container);
        container.remove();
    });

    it("shows the last content that arrived while it was hidden, once it has a size", async () => {
        const width = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(0);
        vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(600);
        const resize = stubResizeObserver();
        const { univerAPI, show, unmount } = await mountDisplay();

        show(content({ name: "first" }));
        show(content({ name: "second" }));
        resize.notify();
        expect(univerAPI.createWorkbook).not.toHaveBeenCalled();

        width.mockReturnValue(800);
        resize.notify();
        resize.notify();
        expect(univerAPI.createWorkbook)
            .toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ name: "second" }));

        // Content shown before the resize is announced replaces what was waiting for it.
        width.mockReturnValue(0);
        show(content({ name: "waiting" }));
        width.mockReturnValue(800);
        show(content({ name: "latest" }));
        resize.notify();
        expect(univerAPI.createWorkbook).toHaveBeenCalledTimes(2);
        expect(univerAPI.createWorkbook.mock.lastCall?.[0].name).toBe("latest");
        unmount();
        expect(resize.disconnect).toHaveBeenCalledOnce();
    });

    it("keeps the sheet, the cursor and the scroll position across a reload", async () => {
        stubSize();
        const { univerAPI, show, unmount } = await mountDisplay();
        const before = viewWorkbook([ "s1", "s2" ], {
            sheetId: "s2", cursor: { actualRow: 4, actualColumn: 2 },
            scroll: { sheetViewStartRow: 30, sheetViewStartColumn: 1 }
        });
        univerAPI.getActiveWorkbook.mockReturnValue(before);

        const after = viewWorkbook([ "s1", "s2" ]);
        univerAPI.createWorkbook.mockReturnValueOnce(after);
        show("{}");
        expect(after.calls).toEqual([ "sheet s2", "cursor 4,2", "scroll 30,1" ]);

        // The other instance deleted the sheet that was open here.
        const withoutSheet = viewWorkbook([ "s1" ]);
        univerAPI.createWorkbook.mockReturnValueOnce(withoutSheet);
        show("{}");
        expect(withoutSheet.calls).not.toContain("sheet s2");

        // A sheet with neither a cursor nor a scroll position leaves both at their start.
        univerAPI.getActiveWorkbook.mockReturnValue(viewWorkbook([ "s1" ], { sheetId: "s1" }));
        const fresh = viewWorkbook([ "s1" ]);
        univerAPI.createWorkbook.mockReturnValueOnce(fresh);
        show("{}");
        expect(fresh.calls).toEqual([ "sheet s1" ]);
        unmount();
    });

    it("still loads the workbook when the view state cannot be read or restored", async () => {
        stubSize();
        const loaded = vi.fn();
        const { univerAPI, show, unmount } = await mountDisplay({ loaded });
        univerAPI.getActiveWorkbook.mockReturnValue({
            ...viewWorkbook([ "s1" ]), getActiveSheet: () => { throw new Error("disposed"); }
        });
        show(content({ name: "unread" }));
        expect(loaded).toHaveBeenCalledOnce();

        univerAPI.getActiveWorkbook.mockReturnValue(viewWorkbook([ "s1" ], { sheetId: "s1" }));
        univerAPI.createWorkbook.mockReturnValueOnce({
            ...viewWorkbook([ "s1" ]), getSheetBySheetId: () => { throw new Error("gone"); }
        });
        show(content({ name: "unrestored" }));
        expect(loaded).toHaveBeenCalledTimes(2);
        unmount();
    });

    it("gives each workbook its own id, and an empty one for unreadable content", async () => {
        stubSize();
        const logged = vi.spyOn(console, "error").mockImplementation(() => {});
        const prepare = vi.fn();
        const { univerAPI, show, unmount } = await mountDisplay({ prepare });

        show(content({ id: "stored", locale: "zhCN", name: "Budget" }));
        show("");
        show("[]");
        expect(logged).not.toHaveBeenCalled();
        show("{broken");
        expect(logged).toHaveBeenCalledOnce();

        const shown = univerAPI.createWorkbook.mock.calls.map(([ data ]) => data);
        expect(shown.map(({ name }) => name))
            .toEqual([ "Budget", undefined, undefined, undefined ]);
        expect(new Set(shown.map(({ locale }) => locale))).toEqual(new Set([ "enUS" ]));
        const ids = shown.map(({ id }) => id);
        expect(new Set(ids).size).toBe(4);
        expect(ids).not.toContain("stored");
        expect(prepare).toHaveBeenCalledTimes(4);
        unmount();
    });

    it("leaves the focus where it was when a workbook it shows takes it, unless it was in the sheet", async () => {
        vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(800);
        vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(600);
        const container = document.createElement("div");
        const elsewhere = document.createElement("input");
        document.body.append(container, elsewhere);
        // Univer focuses the cell editor of every workbook it creates.
        const univerAPI = {
            getActiveWorkbook: () => null,
            createWorkbook: vi.fn(() => {
                container.querySelector<HTMLElement>(".cell-editor")?.focus();
                return { ...mockWorkbook(), getId: () => "wb" };
            }),
            disposeUnit: vi.fn()
        };
        let show: ((content: string) => void) | undefined;
        await act(async () => {
            render(<DisplayHarness univerAPI={univerAPI as unknown as FUniver} onReady={(s) => { show = s; }} />, container);
        });
        const cellEditor = document.createElement("div");
        cellEditor.className = "cell-editor";
        cellEditor.tabIndex = 0;
        container.querySelector("div")?.append(cellEditor);

        elsewhere.focus();
        act(() => show?.("{}"));
        expect(document.activeElement).toBe(elsewhere);

        cellEditor.focus();
        act(() => show?.("{}"));
        expect(document.activeElement).toBe(cellEditor);

        render(null, container);
        container.remove();
        elsewhere.remove();
    });
});

function stubSize() {
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(800);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(600);
}

/** Replaces the observer of the container for one mount, so a test can announce a resize. */
function stubResizeObserver() {
    const callbacks: ResizeObserverCallback[] = [];
    const disconnect = vi.fn();
    vi.spyOn(window, "ResizeObserver").mockImplementation(class {
        constructor(callback: ResizeObserverCallback) {
            callbacks.push(callback);
        }
        observe() {}
        unobserve() {}
        disconnect = disconnect;
    });
    return {
        disconnect,
        notify() {
            for (const callback of callbacks) callback([], {} as ResizeObserver);
        }
    };
}

function content(workbook: object) {
    return JSON.stringify({ version: 1, workbook });
}

type ViewWorkbook = ReturnType<typeof viewWorkbook>;

/** A workbook of the sheets `sheetIds` that shows `view` and records how the view is restored. */
function viewWorkbook(sheetIds: string[], view: {
    sheetId?: string;
    cursor?: { actualRow: number; actualColumn: number };
    scroll?: { sheetViewStartRow: number; sheetViewStartColumn: number };
} = {}) {
    const calls: string[] = [];
    return {
        calls,
        getId: () => "book",
        getActiveSheet: () => ({
            getSheetId: () => view.sheetId,
            getSelection: () => ({ getCurrentCell: () => view.cursor ?? null }),
            getScrollState: () => view.scroll,
            getRange: (row: number, column: number) => ({
                activate: () => calls.push(`cursor ${row},${column}`)
            }),
            scrollToCell: (row: number, column: number) => calls.push(`scroll ${row},${column}`)
        }),
        getSheetBySheetId: (id: string) => sheetIds.includes(id) ? id : null,
        setActiveSheet: (sheet: string) => calls.push(`sheet ${sheet}`)
    };
}

async function mountDisplay(hooks?: WorkbookDisplayHooks) {
    const univerAPI = {
        getActiveWorkbook: vi.fn<() => ViewWorkbook | null>(() => null),
        createWorkbook: vi.fn((_data: { id?: string; name?: string; locale?: string }) =>
            viewWorkbook([ "s1" ])),
        disposeUnit: vi.fn()
    };
    let show: ((content: string) => void) | undefined;
    const container = document.createElement("div");
    document.body.appendChild(container);
    await act(async () => {
        render(<DisplayHarness univerAPI={univerAPI as unknown as FUniver} hooks={hooks}
            onReady={(ready) => { show = ready; }} />, container);
    });
    return {
        univerAPI,
        show: (newContent: string) => act(() => show?.(newContent)),
        unmount() {
            act(() => render(null, container));
            container.remove();
        }
    };
}

const LIFECYCLE_STAGES = { Starting: 0, Ready: 1, Rendered: 2, Steady: 3 };

type MockWorkbook = ReturnType<typeof mockWorkbook>;

function mockWorkbook() {
    const setReadOnly = vi.fn();
    return {
        disableSelection: vi.fn(),
        getWorkbookPermission: () => ({ setReadOnly }),
        setReadOnly
    };
}

function Harness({ entity, noteContext, isVisible, univerAPI, onError }: {
    entity: FNote | FAttachment; noteContext: NoteContext; isVisible: boolean; univerAPI: FUniver; onError: () => void;
}) {
    const containerRef = useRef<HTMLDivElement>(null);
    const apiRef = useRef<FUniver | undefined>(univerAPI);
    useWorkbookFile({ entity, noteContext, componentId: undefined, isVisible }, apiRef, containerRef, onError);
    return <div ref={containerRef} />;
}

function DisplayHarness({ univerAPI, hooks, onReady }: {
    univerAPI: FUniver;
    hooks?: WorkbookDisplayHooks;
    onReady(show: (content: string) => void): void;
}) {
    const containerRef = useRef<HTMLDivElement>(null);
    const apiRef = useRef<FUniver | undefined>(univerAPI);
    const { show } = useWorkbookDisplay(apiRef, containerRef, hooks);
    onReady(show);
    return <div ref={containerRef} />;
}
