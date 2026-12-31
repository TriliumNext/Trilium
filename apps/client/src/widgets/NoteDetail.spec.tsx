import { render } from "preact";
import { useEffect } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import Component from "../components/component";
import type NoteContext from "../components/note_context";
import type FNote from "../entities/fnote";
import type { NoteType } from "../entities/fnote";
import { buildNote } from "../test/easy-froca";
import NoteDetail, { NoteDetailLoadingOverlay, NoteDetailWrapper } from "./NoteDetail";
import type { ExtendedNoteType } from "./note_types";
import { NoteContextContext, ParentComponent } from "./react/react_utils";
import type { TypeWidgetProps } from "./type_widgets/type_widget";

const printModule = vi.hoisted(() => ({
    printNote: vi.fn(), showPrintToast: vi.fn(), finishElectronPrint: vi.fn()
}));
vi.mock("./NoteDetailPrint", () => printModule);

/** The type widgets whose import waits, by note type. */
const pendingWidgets = vi.hoisted(() => new Map<string, Promise<{ default: () => null }>>());

// The type widgets render nothing, so no editor loads.
vi.mock("./note_types", async (importOriginal) => {
    const original = await importOriginal<typeof import("./note_types")>();
    const mappings = Object.entries(original.TYPE_MAPPINGS)
        .map(([ type, mapping ]) => [ type, {
            ...mapping, view: () => pendingWidgets.get(type) ?? (() => null)
        } ]);
    return { ...original, TYPE_MAPPINGS: Object.fromEntries(mappings) };
});

describe("NoteDetail", () => {
    it("marks the scroller while it shows a type laid out in flow with an end margin", async () => {
        const scroller = document.body.appendChild(document.createElement("div"));
        const parentComponent = new Component();
        const noteContext = {
            ntxId: "ntx-margin",
            hoistedNoteId: "root",
            viewScope: {},
            note: fakeNote("text"),
            notePath: "root/text",
            isReadOnly: async () => false,
            hasNoteList: () => false,
            isActive: () => false,
            isCommandTarget: () => false,
            getContextData: () => undefined,
            setContextData: () => {}
        };
        await act(async () => render(
            <ParentComponent.Provider value={parentComponent}>
                <NoteContextContext.Provider value={noteContext as unknown as NoteContext}>
                    <NoteDetail />
                </NoteContextContext.Provider>
            </ParentComponent.Provider>,
            scroller
        ));
        const showNote = async (note: FNote | null) => {
            noteContext.note = note;
            noteContext.notePath = note ? `root/${note.noteId}` : "";
            await act(async () => {
                await parentComponent.handleEventInChildren("noteSwitched", {
                    noteContext: noteContext as unknown as NoteContext,
                    notePath: noteContext.notePath
                });
            });
        };
        const hasEndMargin = () => scroller.classList.contains("detail-has-end-margin");

        await vi.waitFor(() => expect(hasEndMargin()).toBe(true));
        await showNote(fakeNote("render"));
        await vi.waitFor(() => expect(hasEndMargin()).toBe(false));
        await showNote(fakeNote("text"));
        await vi.waitFor(() => expect(hasEndMargin()).toBe(true));
        // A code note fills the pane, and an empty tab shows no note.
        await showNote(fakeNote("code"));
        await vi.waitFor(() => expect(hasEndMargin()).toBe(false));
        await showNote(fakeNote("book"));
        await vi.waitFor(() => expect(hasEndMargin()).toBe(true));
        // A book with no children fills the pane to center its message.
        await showNote(fakeNote("book", false));
        await vi.waitFor(() => expect(hasEndMargin()).toBe(false));
        await showNote(null);
        await vi.waitFor(() => expect(scroller.querySelector(".note-detail-empty")).not.toBeNull());
        expect(hasEndMargin()).toBe(false);

        await act(async () => render(null, scroller));
        scroller.remove();
    });

    /** A note that is not in froca, so that its type is resolved without fetching its blob. */
    function fakeNote(type: string, hasChildren = true) {
        return {
            noteId: `${type}-note-${hasChildren}`,
            type,
            mime: "text/html",
            isProtected: false,
            isTriliumSqlite: () => false,
            isMarkdown: () => false,
            isHandwriting: () => false,
            isIconPack: () => false,
            hasChildren: () => hasChildren,
            getLabelValue: () => null,
            getOwnedLabelValue: () => null
        } as unknown as FNote;
    }
});

describe("NoteDetail events", () => {
    let detail: Awaited<ReturnType<typeof mountDetail>> | undefined;

    beforeEach(() => {
        for (const mock of Object.values(printModule)) mock.mockClear();
    });

    afterEach(async () => {
        await detail?.unmount();
        detail = undefined;
        Reflect.deleteProperty(window, "electronApi");
    });

    it("tells the whole app when the note becomes another type or MIME type", async () => {
        detail = await mountDetail({ id: "retyped", type: "code", mime: "text/css" });
        const { note, triggerEvent } = detail;
        await detail.reload({ isNoteReloaded: true });
        expect(triggerEvent).not.toHaveBeenCalled();

        note.mime = "text/html";
        await detail.reload({ isNoteReloaded: false });
        await detail.reload({ isNoteReloaded: true, isOwnSave: true });
        expect(triggerEvent).not.toHaveBeenCalled();
        await detail.reload({ isNoteReloaded: true });
        expect(triggerEvent).toHaveBeenCalledExactlyOnceWith(
            "noteTypeMimeChanged", { noteId: "retyped" });
    });

    it("refreshes only its own widgets for new content", async () => {
        detail = await mountDetail({ id: "edited", type: "code", mime: "text/css" });
        const probe = new Component();
        const handleEvent = vi.spyOn(probe, "handleEvent");
        detail.parentComponent.child(probe);
        await detail.reload({ isNoteContentReloaded: true, isOwnSave: true });
        expect(handleEvent).not.toHaveBeenCalledWith("noteTypeMimeChanged", expect.anything());
        await detail.reload({ isNoteContentReloaded: true });
        expect(handleEvent).toHaveBeenCalledWith("noteTypeMimeChanged", { noteId: "edited" });
        expect(detail.triggerEvent).not.toHaveBeenCalled();
    });

    it("refreshes for the attributes that change how the note shows", async () => {
        detail = await mountDetail({ id: "labeled", type: "code", mime: "text/css" });
        buildNote({ id: "unrelated", title: "Unrelated" });
        const isRefreshedBy = async (type: string, name: string, noteId = "labeled") => {
            detail?.triggerEvent.mockClear();
            await detail?.reload({ attributes: [ { type, name, noteId } ] });
            return !!detail?.triggerEvent.mock.calls.length;
        };
        expect(await isRefreshedBy("label", "readOnly")).toBe(true);
        expect(await isRefreshedBy("label", "cssClass")).toBe(true);
        for (const name of [ "template", "inherit", "renderNote" ]) {
            expect(await isRefreshedBy("relation", name)).toBe(true);
        }
        expect(await isRefreshedBy("label", "template")).toBe(false);
        expect(await isRefreshedBy("relation", "readOnly")).toBe(false);
        expect(await isRefreshedBy("label", "color")).toBe(false);
        expect(await isRefreshedBy("label", "readOnly", "unrelated")).toBe(false);
    });

    it("focuses the note of its own split when it becomes active, unless the tree has it",
        async () => {
            detail = await mountDetail({ id: "focused", type: "code", mime: "text/css" });
            const triggerCommand = vi.spyOn(detail.parentComponent, "triggerCommand")
                .mockReturnValue(undefined);
            const noteContext = detail.noteContext as unknown as NoteContext;
            const activate = (ntxId: string) => detail?.parentComponent
                .handleEvent("activeNoteChanged", { ntxId, noteContext } as never);
            await activate("other");
            expect(triggerCommand).not.toHaveBeenCalled();

            const title = document.body.appendChild(document.createElement("button"));
            title.className = "fancytree-title";
            title.focus();
            await activate("ntx-1");
            expect(triggerCommand).not.toHaveBeenCalled();
            title.remove();
            await activate("ntx-1");
            expect(triggerCommand)
                .toHaveBeenCalledExactlyOnceWith("focusOnDetail", { ntxId: "ntx-1" });
        });

    it("repeats a focus asked of its split before the widget of the note shows", async () => {
        detail = await mountDetail({ id: "focused", type: "code", mime: "text/css" });
        const { container, noteContext, parentComponent } = detail;
        const next = buildNote({ id: "focusedNext", title: "Next", type: "render" });
        const probe = new Component();
        const handleEvent = vi.spyOn(probe, "handleEvent");
        const focusRequests = () => handleEvent.mock.calls
            .filter(([ name ]) => name === "focusOnDetail").map(([ , data ]) => data);
        const focus = (ntxId: string) => act(async () => {
            await parentComponent.handleEvent("focusOnDetail", { ntxId });
        });
        let finishLoading = () => {};
        pendingWidgets.set("render", new Promise((resolve) => {
            finishLoading = () => resolve({ default: () => null });
        }));
        Object.assign(noteContext, {
            note: next, noteId: next.noteId, notePath: "root/focusedNext"
        });
        await act(async () => {
            await parentComponent.handleEvent("noteSwitched", {
                noteContext: noteContext as unknown as NoteContext, notePath: "root/focusedNext"
            });
        });
        await focus("ntx-1");
        await focus("ntx-2");
        parentComponent.child(probe);
        await act(async () => finishLoading());
        pendingWidgets.clear();
        await vi.waitFor(() =>
            expect(container.querySelector(".note-detail-render.visible")).not.toBeNull());
        await vi.waitFor(() => expect(focusRequests()).toEqual([ { ntxId: "ntx-1" } ]));
    });

    it("gives scripts the detail of the active split, and the type widget of a named one",
        async () => {
            detail = await mountDetail({ id: "scripted", type: "code", mime: "text/css" });
            const { parentComponent, noteContext } = detail;
            const callback = vi.fn();
            noteContext.isActive = () => false;
            await parentComponent.handleEvent("executeInActiveNoteDetailWidget", { callback });
            expect(callback).not.toHaveBeenCalled();
            noteContext.isActive = () => true;
            await parentComponent.handleEvent("executeInActiveNoteDetailWidget", { callback });
            expect(callback).toHaveBeenCalledExactlyOnceWith(parentComponent);

            const typeWidget = new Component();
            const getComponentByEl = vi.fn((_el: Element) => typeWidget);
            vi.stubGlobal("glob", { ...window.glob, getComponentByEl });
            try {
                const resolve = vi.fn();
                await parentComponent.handleEvent(
                    "executeWithTypeWidget", { resolve, ntxId: "other" } as never);
                expect(resolve).not.toHaveBeenCalled();
                await parentComponent.handleEvent(
                    "executeWithTypeWidget", { resolve, ntxId: "ntx-1" } as never);
                expect(resolve).toHaveBeenCalledExactlyOnceWith(typeWidget);
                expect(getComponentByEl.mock.lastCall?.[0].classList.contains("visible"))
                    .toBe(true);
            } finally {
                vi.unstubAllGlobals();
            }
        });

    it("prints or exports its own note, and leaves a PDF to its viewer", async () => {
        detail = await mountDetail({ id: "printed", type: "code", mime: "text/css" });
        const { note, noteContext, parentComponent, container } = detail;
        await parentComponent.handleEvent("printActiveNote", { ntxId: "other" });
        await parentComponent.handleEvent("exportAsPdf", { ntxId: "ntx-1" });
        await vi.waitFor(() => expect(printModule.printNote).toHaveBeenCalledExactlyOnceWith(
            note, noteContext, container.querySelector(".note-detail"), "editableCode", "pdf"));
        await parentComponent.handleEvent("printActiveNote", { ntxId: "ntx-1" });
        await vi.waitFor(() => expect(printModule.printNote).toHaveBeenCalledTimes(2));
        expect(printModule.printNote.mock.lastCall?.[4]).toBeUndefined();

        note.type = "file";
        note.mime = "application/pdf";
        await parentComponent.handleEvent("printActiveNote", { ntxId: "ntx-1" });
        note.mime = "text/plain";
        await parentComponent.handleEvent("exportAsPdf", { ntxId: "ntx-1" });
        await vi.waitFor(() => expect(printModule.printNote).toHaveBeenCalledTimes(3));
        expect(printModule.printNote.mock.lastCall?.[4]).toBe("pdf");
    });

    it("passes on the progress and the outcome of a print on desktop", async () => {
        const printing = {
            onPrintProgress: vi.fn(), onPrintDone: vi.fn(), removePrintListeners: vi.fn()
        };
        Object.assign(window, { electronApi: { printing } });
        detail = await mountDetail({ id: "desktop", type: "code", mime: "text/css" });
        await vi.waitFor(() => expect(printing.onPrintDone).toHaveBeenCalled());
        printing.onPrintProgress.mock.lastCall?.[0]({ progress: 30, action: "exporting_pdf" });
        printing.onPrintDone.mock.lastCall?.[0]({ type: "single-note" }, 7);
        await vi.waitFor(() => {
            expect(printModule.showPrintToast)
                .toHaveBeenCalledExactlyOnceWith("exporting_pdf", 30);
            expect(printModule.finishElectronPrint)
                .toHaveBeenCalledExactlyOnceWith({ type: "single-note" }, 7);
        });

        await detail.unmount();
        detail = undefined;
        expect(printing.removePrintListeners.mock.calls.length)
            .toBe(printing.onPrintDone.mock.calls.length);
    });

    it("resolves the type again when read-only is lifted in its own split", async () => {
        detail = await mountDetail({ id: "locked", type: "code", mime: "text/css" });
        const { container, noteContext, parentComponent } = detail;
        const lift = (ntxId: string) => act(async () => {
            await parentComponent.handleEvent("readOnlyTemporarilyDisabled", {
                noteContext: { ...noteContext, ntxId } as unknown as NoteContext
            });
        });
        const isShown = (type: string) =>
            !!container.querySelector(`.note-detail-${type}.visible`);
        expect(isShown("code")).toBe(true);
        const isReadOnly = vi.fn(async () => true);
        noteContext.isReadOnly = isReadOnly;
        await lift("other");
        expect(isReadOnly).not.toHaveBeenCalled();
        await lift("ntx-1");
        await vi.waitFor(() => expect(isShown("readonly-code")).toBe(true));
        expect(isShown("code")).toBe(false);
    });

    interface ReloadedEntities {
        isNoteReloaded?: boolean;
        isNoteContentReloaded?: boolean;
        /** Whether the change comes from the note detail itself. */
        isOwnSave?: boolean;
        attributes?: { type: string, name: string, noteId: string }[];
    }

    async function mountDetail(definition: { id: string, type: NoteType, mime: string }) {
        const note = buildNote({ title: "Note", content: "", ...definition });
        note.mime = definition.mime;
        const container = document.body.appendChild(document.createElement("div"));
        const parentComponent = new Component();
        parentComponent.$widget = $(container);
        const triggerEvent = vi.spyOn(parentComponent, "triggerEvent").mockReturnValue(undefined);
        const noteContext = {
            ntxId: "ntx-1",
            noteId: note.noteId,
            hoistedNoteId: "root",
            viewScope: {},
            note,
            notePath: `root/${note.noteId}`,
            isReadOnly: async () => false,
            hasNoteList: () => false,
            isActive: () => true,
            isCommandTarget: (ntxId: string) => ntxId === "ntx-1",
            getContextData: () => undefined,
            setContextData: () => {}
        };
        await act(async () => render(
            <ParentComponent.Provider value={parentComponent}>
                <NoteContextContext.Provider value={noteContext as unknown as NoteContext}>
                    <NoteDetail />
                </NoteContextContext.Provider>
            </ParentComponent.Provider>,
            container
        ));
        await vi.waitFor(() =>
            expect(container.querySelector(".note-detail > .visible")).not.toBeNull());
        return {
            container, note, noteContext, parentComponent, triggerEvent,
            async reload({ attributes = [], ...reloaded }: ReloadedEntities) {
                const isForeign = (noteId: string, componentId?: string) => noteId === note.noteId
                    && !(reloaded.isOwnSave && componentId === parentComponent.componentId);
                const loadResults = {
                    isNoteReloaded: (noteId: string, componentId?: string) =>
                        isForeign(noteId, componentId) && !!reloaded.isNoteReloaded,
                    isNoteContentReloaded: (noteId: string, componentId?: string) =>
                        isForeign(noteId, componentId) && !!reloaded.isNoteContentReloaded,
                    getAttributeRows: () => attributes
                };
                await act(async () => {
                    await parentComponent.handleEvent("entitiesReloaded", { loadResults } as never);
                });
            },
            async unmount() {
                await act(async () => render(null, container));
                container.remove();
            }
        };
    }
});

describe("NoteDetailLoadingOverlay", () => {
    it("offers to fetch content again that could not be loaded", async () => {
        const container = document.body.appendChild(document.createElement("div"));
        const retry = vi.fn();
        const noteContext = {
            noteId: "n1",
            getContextData: (key: string) =>
                (key === "contentLoad" ? { state: "error", retry } : undefined)
        } as unknown as NoteContext;
        await act(async () => render((
            <ParentComponent.Provider value={new Component()}>
                <NoteDetailLoadingOverlay noteContext={noteContext} isLoadingWidget={false} />
            </ParentComponent.Provider>
        ), container));
        expect(container.querySelector(".bx-error-circle")).not.toBeNull();
        container.querySelector("button")?.click();
        expect(retry).toHaveBeenCalledOnce();
        await act(async () => render(null, container));
        container.remove();
    });

    it("covers the note while its type widget says that it is loading the note", async () => {
        const container = document.body.appendChild(document.createElement("div"));
        const show = async (typeWidgetLoading: { noteId: string, isLoading: boolean } | undefined) => {
            const noteContext = {
                noteId: "n1",
                getContextData: (key: string) => (key === "typeWidgetLoading" ? typeWidgetLoading : undefined)
            } as unknown as NoteContext;
            await act(async () => render(null, container));
            await act(async () => render((
                <ParentComponent.Provider value={new Component()}>
                    <NoteDetailLoadingOverlay noteContext={noteContext} isLoadingWidget={false} />
                </ParentComponent.Provider>
            ), container));
            // The overlay shows only once a load takes longer than its grace period.
            await act(async () => {
                await new Promise((resolve) => setTimeout(resolve, 200));
            });
            return !!container.querySelector(".note-detail-loading-overlay .bx-spin");
        };

        expect(await show({ noteId: "n1", isLoading: true })).toBe(true);
        expect(await show({ noteId: "n1", isLoading: false })).toBe(false);
        expect(await show({ noteId: "other", isLoading: true })).toBe(false);
        expect(await show(undefined)).toBe(false);
        await act(async () => render(null, container));
        container.remove();
    });

    it("retries the type widget when its loading stalls, and the content when that does", async () => {
        const container = document.body.appendChild(document.createElement("div"));
        vi.useFakeTimers();
        try {
            const retryStalled = async (contentState: "loading" | "loaded") => {
                const retryContent = vi.fn();
                const retryWidget = vi.fn();
                const data: Record<string, unknown> = {
                    contentLoad: { state: contentState, retry: retryContent },
                    typeWidgetLoading: { noteId: "n1", isLoading: true, retry: retryWidget }
                };
                const noteContext = { noteId: "n1", getContextData: (key: string) => data[key] } as unknown as NoteContext;
                await act(async () => render(null, container));
                await act(async () => render((
                    <ParentComponent.Provider value={new Component()}>
                        <NoteDetailLoadingOverlay noteContext={noteContext} isLoadingWidget={false} />
                    </ParentComponent.Provider>
                ), container));
                await act(async () => void vi.advanceTimersByTime(200));
                await act(async () => void vi.advanceTimersByTime(8000));
                const button = container.querySelector<HTMLButtonElement>(".note-detail-loading-overlay button");
                expect(button).not.toBeNull();
                await act(async () => button?.click());
                return { content: retryContent.mock.calls.length, widget: retryWidget.mock.calls.length };
            };

            expect(await retryStalled("loaded")).toEqual({ content: 0, widget: 1 });
            expect(await retryStalled("loading")).toEqual({ content: 1, widget: 0 });
        } finally {
            vi.useRealTimers();
            await act(async () => render(null, container));
            container.remove();
        }
    });
});

describe("NoteDetailWrapper", () => {
    let container: HTMLElement | undefined;

    afterEach(() => {
        if (container) {
            render(null, container);
            container.remove();
            container = undefined;
        }
    });

    it("reports the note shown only after its widget has started loading the content", async () => {
        const { calls, noteContext } = recordContextData();
        const first = buildNote({ title: "First", type: "text" });
        const second = buildNote({ title: "Second", type: "text" });

        await mountWrapper(first, noteContext);
        expect(calls).toEqual([ "contentLoad:loading", `typeWidgetNote:${first.noteId}` ]);

        // A cached widget receives the next note one render later; until then nothing is reported
        // for it, so a note list cannot start ahead of the widget's own content.
        calls.length = 0;
        await mountWrapper(second, noteContext);
        expect(calls).toEqual([ "contentLoad:loading", `typeWidgetNote:${second.noteId}` ]);
    });

    it("waits for a widget that draws its content later to say it is shown", async () => {
        const { calls, noteContext } = recordContextData();
        const note = buildNote({ title: "Editable", type: "text" });

        await mountWrapper(note, noteContext, { type: "editableText" });
        expect(calls).toEqual([ "contentLoad:loading" ]);

        await act(async () => shownCallbacks.at(-1)?.());
        expect(calls).toEqual([ "contentLoad:loading", `typeWidgetNote:${note.noteId}` ]);

        // Another type takes over for a child note, then the same note comes back: the editor
        // kept its content while hidden, so it has nothing to draw and nothing to report.
        const child = buildNote({ title: "Child", type: "file" });
        await mountWrapper(child, noteContext, { type: "editableText", isVisible: false });
        calls.length = 0;
        await mountWrapper(note, noteContext, { type: "editableText" });
        expect(calls).toEqual([ `typeWidgetNote:${note.noteId}` ]);
    });

    it("stops only the media of the widget that it hides", async () => {
        const { noteContext } = recordContextData();
        const note = buildNote({ title: "Video", type: "text" });
        await mountWrapper(note, noteContext);
        const paused: string[] = [];
        const outside = document.createElement("audio");
        const inside = document.createElement("audio");
        for (const [ name, media ] of Object.entries({ outside, inside })) {
            vi.spyOn(media, "pause").mockImplementation(() => void paused.push(name));
        }
        document.body.append(outside);
        container?.querySelector(".note-detail-readonly-text")?.append(inside);
        await mountWrapper(note, noteContext, { isVisible: false });
        await vi.waitFor(() => expect(paused).toEqual([ "inside" ]));
        outside.remove();
    });

    it("reports nothing from a widget kept mounted for another note type", async () => {
        const { calls, noteContext } = recordContextData();

        await mountWrapper(buildNote({ title: "Hidden", type: "text" }), noteContext, { isVisible: false });
        await mountWrapper(buildNote({ title: "Hidden editor", type: "text" }), noteContext,
            { type: "editableText", isVisible: false });
        await act(async () => shownCallbacks.at(-1)?.());
        expect(calls.filter((call) => call.startsWith("typeWidgetNote"))).toEqual([]);
    });

    async function mountWrapper(note: FNote, noteContext: NoteContext,
        { type = "readOnlyText", isVisible = true }: { type?: ExtendedNoteType; isVisible?: boolean } = {}) {
        if (!container) {
            container = document.createElement("div");
            document.body.appendChild(container);
        }
        const mountPoint = container;
        const props = { note, noteContext, ntxId: "ntx-1", parentComponent: new Component() } as unknown as TypeWidgetProps;
        await act(async () => {
            render(
                <ParentComponent.Provider value={new Component()}>
                    <NoteDetailWrapper Element={LoadingWidget} type={type} isVisible={isVisible}
                        isFullHeight={false} props={props} />
                </ParentComponent.Provider>,
                mountPoint
            );
        });
        // Passive effects run after paint.
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 25));
        });
    }
});

/** The `onContentShown` callbacks the widgets were given, latest last. */
const shownCallbacks: (() => void)[] = [];

/** Starts loading the note's content from an effect, as `useNoteBlob()` does. */
function LoadingWidget({ note, noteContext, onContentShown }: TypeWidgetProps) {
    if (onContentShown) shownCallbacks.push(onContentShown);
    useEffect(() => {
        noteContext?.setContextData("contentLoad", { state: "loading", retry: () => {} });
    }, [ note.noteId ]);
    return <div />;
}

function recordContextData() {
    const calls: string[] = [];
    const noteContext = {
        setContextData(key: string, value: { state?: string; noteId?: string }) {
            calls.push(`${key}:${value.state ?? value.noteId}`);
        }
    } as unknown as NoteContext;
    return { calls, noteContext };
}
