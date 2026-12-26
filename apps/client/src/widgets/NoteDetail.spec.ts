import { h, render } from "preact";
import { useContext } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import appContext, { type EventData } from "../components/app_context";
import Component from "../components/component";
import NoteContext from "../components/note_context";
import type FNote from "../entities/fnote";
import froca from "../services/froca";
import protectedSessionHolder from "../services/protected_session_holder";
import toast from "../services/toast";

// NoteDetail pulls in note_tree, which loads jquery.fancytree at import time and needs a `jQuery`
// global the test env doesn't provide. The pure function under test never touches the tree, so stub it.
vi.mock("./note_tree", () => ({ default: class {} }));
vi.mock("../plugins/plugins", () => ({
    canDisplayPluginNote: async (mime: string) => mime === "application/x-installed"
}));

import {
    checkFillsPane, getExtendedWidgetType, NoteDetailWrapper, shouldFocusOnNoteChange,
    useDeferredDetailFocus, useNoteInfo, useTypeWidgets
} from "./NoteDetail";
import { printInThisTab } from "./NoteDetailPrint";
import type { ExtendedNoteType, TypeWidget } from "./note_types";
import { useTriliumEvent } from "./react/hooks/events";
import { useLegacyImperativeHandlers } from "./react/hooks/legacy";
import {
    ContainerVisibilityContext, NoteContextContext, ParentComponent
} from "./react/react_utils";
import type { TypeWidgetProps } from "./type_widgets/type_widget";

const FAKE_NOTE_ID = "blob-stub-note";

describe("getExtendedWidgetType blob-stub routing", () => {
    afterEach(() => {
        delete froca.notes[FAKE_NOTE_ID];
    });

    /**
     * Builds a note and registers it in the froca cache: `getExtendedWidgetType` only fetches a blob
     * for notes still present there, so an unregistered note would skip the stub check entirely.
     */
    function fakeNote(overrides: Record<string, unknown> = {}): FNote {
        const note = {
            noteId: FAKE_NOTE_ID,
            type: "text",
            isProtected: false,
            isTriliumSqlite: () => false,
            isMarkdown: () => false,
            isHandwriting: () => false,
            isIconPack: () => false,
            getBlob: async () => ({ isStubbed: false }),
            ...overrides
        } as unknown as FNote;
        froca.notes[FAKE_NOTE_ID] = note;
        return note;
    }

    function fakeContext(overrides: Record<string, unknown> = {}): NoteContext {
        return {
            viewScope: {},
            isReadOnly: async () => false,
            ...overrides
        } as unknown as NoteContext;
    }

    it("routes a note whose blob was withheld (stubbed) to the blobStub placeholder", async () => {
        const note = fakeNote({ getBlob: async () => ({ isStubbed: true }) });
        expect(await getExtendedWidgetType(note, fakeContext())).toBe("blobStub");
    });

    it("routes a normal text note to the editable text widget", async () => {
        expect(await getExtendedWidgetType(fakeNote(), fakeContext())).toBe("editableText");
    });

    it("does not fetch the blob for note types that are not blob-backed", async () => {
        const getBlob = vi.fn(async () => ({ isStubbed: true }));
        // A launcher resolves to "doc", which is not blob-backed, so the stub check must be skipped.
        const note = fakeNote({ type: "launcher", getBlob });
        expect(await getExtendedWidgetType(note, fakeContext())).toBe("doc");
        expect(getBlob).not.toHaveBeenCalled();
    });

    it("follows the view, then the kind of the note, then whether it is read-only", async () => {
        const viewType = (viewScope: Record<string, unknown>) =>
            getExtendedWidgetType(fakeNote(), fakeContext({ viewScope }));
        expect(await viewType({ viewMode: "source" })).toBe("readOnlyCode");
        expect(await viewType({ viewMode: "attachments" })).toBe("attachmentList");
        expect(await viewType({ viewMode: "attachments", attachmentId: "a1" }))
            .toBe("attachmentDetail");
        expect(await viewType({ viewMode: "note-map" })).toBe("noteMap");

        const kindOf = (overrides: Record<string, unknown>, isReadOnly = false) =>
            getExtendedWidgetType(fakeNote(overrides),
                fakeContext({ isReadOnly: async () => isReadOnly }));
        expect(await kindOf({}, true)).toBe("readOnlyText");
        expect(await kindOf({ type: "code" })).toBe("editableCode");
        expect(await kindOf({ type: "code" }, true)).toBe("readOnlyCode");
        // These handle a read-only note themselves.
        expect(await kindOf({ type: "code", isTriliumSqlite: () => true }, true))
            .toBe("sqlConsole");
        expect(await kindOf({ type: "code", isMarkdown: () => true }, true)).toBe("markdown");
        expect(await kindOf({ type: "code", isHandwriting: () => true }, true))
            .toBe("handwriting");
        expect(await kindOf({ type: "file", isIconPack: () => true })).toBe("iconPack");
        expect(await kindOf({ type: "canvas" })).toBe("canvas");
    });

    it("tells a new tab from a note that is still loading", async () => {
        expect(await getExtendedWidgetType(null, fakeContext())).toBe("empty");
        expect(await getExtendedWidgetType(undefined, fakeContext())).toBeUndefined();
        expect(await getExtendedWidgetType(null, undefined)).toBeUndefined();
    });

    it("asks for the protected session before it shows a protected note", async () => {
        const isAvailable = vi.spyOn(protectedSessionHolder, "isProtectedSessionAvailable");
        const getBlob = vi.fn(async () => ({ isStubbed: false }));
        const note = fakeNote({ isProtected: true, getBlob });
        isAvailable.mockReturnValue(false);
        expect(await getExtendedWidgetType(note, fakeContext())).toBe("protectedSession");
        expect(getBlob).not.toHaveBeenCalled();
        isAvailable.mockReturnValue(true);
        expect(await getExtendedWidgetType(note, fakeContext())).toBe("editableText");
        isAvailable.mockRestore();
    });

    it("routes a plugin note by its MIME type, and what it cannot display to the unsupported screen", async () => {
        const widgetType = (overrides: Record<string, unknown>) => getExtendedWidgetType(fakeNote(overrides), fakeContext());

        expect(await widgetType({ type: "plugin", mime: "application/x-installed" })).toBe("plugin");
        expect(await widgetType({ type: "plugin", mime: "application/x-missing" })).toBe("unsupported");
        expect(await widgetType({ type: "typeOfTheFuture" })).toBe("unsupported");
        expect(await widgetType({ type: "constructor" })).toBe("unsupported");
    });
});

describe("printInThisTab", () => {
    it("saves every open note before opening the print page in this tab", async () => {
        const steps: string[] = [];
        const originalTabManager = appContext.tabManager;
        appContext.tabManager = {
            getNoteContexts: () => [ { ntxId: "a" }, { ntxId: "b" }, { ntxId: null } ]
        } as unknown as typeof appContext.tabManager;
        const trigger = vi.spyOn(appContext, "triggerEvent")
            .mockImplementation(async (name, data) => {
                steps.push(`${name} ${JSON.stringify(data)}`);
            });
        const assign = vi.spyOn(window.location, "assign").mockImplementation((url) => {
            steps.push(`assign ${String(url)}`);
        });
        const originalListeners = appContext.beforeUnloadListeners;
        let saved = false;
        appContext.beforeUnloadListeners = [];
        appContext.addBeforeUnloadListener(() => saved);
        const component = { componentId: "editor", beforeUnloadEvent: () => true };
        appContext.addBeforeUnloadListener(component as never);
        const showMessage = vi.spyOn(toast, "showMessage").mockImplementation(() => {});
        try {
            // A save that has not landed keeps the app open, with the usual message.
            await printInThisTab("root/abc");
            expect(steps).toEqual([ 'beforeNoteContextRemove {"ntxIds":["a","b"]}' ]);
            expect(showMessage).toHaveBeenCalledOnce();

            saved = true;
            steps.length = 0;
            await printInThisTab("root/abc");
            expect(steps).toEqual([
                'beforeNoteContextRemove {"ntxIds":["a","b"]}',
                "assign ?print&autoprint&fromApp#root/abc"
            ]);

            // The app's own parameters, such as standalone's safe mode, carry over to print.
            window.history.replaceState(null, "", "/?safeMode");
            steps.length = 0;
            await printInThisTab("root/abc");
            expect(steps.at(-1)).toBe("assign ?safeMode&print&autoprint&fromApp#root/abc");
        } finally {
            window.history.replaceState(null, "", "/");
            trigger.mockRestore();
            assign.mockRestore();
            showMessage.mockRestore();
            appContext.tabManager = originalTabManager;
            appContext.beforeUnloadListeners = originalListeners;
        }
    });
});

describe("checkFillsPane", () => {
    it("lets the space usage page and the list of reminders fill the pane, in their own view only",
        () => {
            const spaceUsage = { noteId: "_spaceUsage" } as unknown as NoteContext;
            const reminderList = { noteId: "_reminderList" } as unknown as NoteContext;
            const backendLog = { noteId: "_backendLog" } as unknown as NoteContext;
            expect(checkFillsPane(spaceUsage, "contentWidget")).toBe(true);
            expect(checkFillsPane(spaceUsage, "attachmentList")).toBe(false);
            expect(checkFillsPane(reminderList, "contentWidget")).toBe(true);
            expect(checkFillsPane(reminderList, "attachmentList")).toBe(false);
            expect(checkFillsPane(backendLog, "contentWidget")).toBe(false);
            expect(checkFillsPane(undefined, "contentWidget")).toBe(false);
        });
});

describe("useDeferredDetailFocus", () => {
    const replay = vi.fn();
    let request: ReturnType<typeof useDeferredDetailFocus> | undefined;
    const host = document.createElement("div");

    function Harness({ isReady }: { isReady: boolean }) {
        request = useDeferredDetailFocus(isReady, replay);
        return null;
    }
    const renderHarness = (isReady: boolean) => act(() => render(h(Harness, { isReady }), host));

    afterEach(() => {
        render(null, host);
        replay.mockReset();
    });

    it("holds a focus that arrives before the note's type widget shows, and replays it once", () => {
        renderHarness(false);
        request?.({ ntxId: "ntx-1" });
        expect(replay).not.toHaveBeenCalled();

        renderHarness(true);
        expect(replay).toHaveBeenCalledExactlyOnceWith({ ntxId: "ntx-1" });

        renderHarness(false);
        renderHarness(true);
        expect(replay).toHaveBeenCalledOnce();
    });

    it("leaves a focus that arrives once the widget shows to the widget itself", () => {
        renderHarness(true);
        request?.({ ntxId: "ntx-1" });
        renderHarness(false);
        renderHarness(true);
        expect(replay).not.toHaveBeenCalled();
    });
});

describe("useTypeWidgets", () => {
    const host = document.createElement("div");
    let result: ReturnType<typeof useTypeWidgets> | undefined;
    /** `loadingType` in every render, as the loading overlay sees it. */
    let rendered: (ExtendedNoteType | undefined)[] = [];

    function Harness({ type, load }: { type: ExtendedNoteType | undefined, load: (type: ExtendedNoteType) => Promise<TypeWidget | null> }) {
        result = useTypeWidgets(type, null, load);
        rendered.push(result.loadingType);
        return null;
    }

    afterEach(() => {
        act(() => render(null, host));
    });

    it("reports the type whose widget is being loaded, until its import settles", async () => {
        const pending = new Map<ExtendedNoteType, { resolve: (widget: TypeWidget | null) => void, reject: (error: Error) => void }>();
        const load = (type: ExtendedNoteType) => new Promise<TypeWidget | null>((resolve, reject) => {
            pending.set(type, { resolve, reject });
        });
        const Widget = (() => null) as unknown as TypeWidget;

        act(() => render(h(Harness, { type: "editableText", load }), host));
        expect(result?.loadingType).toBe("editableText");
        expect(result?.activeNoteType).toBeUndefined();

        await settle(() => pending.get("editableText")?.resolve(Widget));
        expect(result?.loadingType).toBeUndefined();
        expect(result?.activeNoteType).toBe("editableText");

        // Loading from the render that changes the type, with no render in between without it.
        rendered = [];
        act(() => render(h(Harness, { type: "book", load }), host));
        expect(rendered.length).toBeGreaterThan(0);
        expect(rendered.every((loadingType) => loadingType === "book")).toBe(true);

        // A type without a widget, or whose import fails, does not stay loading.
        await settle(() => pending.get("book")?.resolve(null));
        expect(result?.loadingType).toBeUndefined();

        act(() => render(h(Harness, { type: "editableCode", load }), host));
        const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
        await settle(() => pending.get("editableCode")?.reject(new Error("offline")));
        expect(consoleError).toHaveBeenCalled();
        consoleError.mockRestore();
        expect(result?.loadingType).toBeUndefined();

        // A loaded widget is shown again at once.
        act(() => render(h(Harness, { type: "editableText", load }), host));
        expect(result?.loadingType).toBeUndefined();
        expect(result?.activeNoteType).toBe("editableText");
    });

    /** Settles an import, and lets the hook's promise chain run to its end. */
    async function settle(settleImport: () => void) {
        await act(async () => {
            settleImport();
            await new Promise((resolve) => setTimeout(resolve));
        });
    }
});

describe("useNoteInfo", () => {
    const host = document.createElement("div");

    function Harness() {
        useNoteInfo();
        return null;
    }

    afterEach(() => {
        render(null, host);
    });

    it("reloads on a type or MIME change of its own note only", async () => {
        const note = {
            noteId: "shown-note",
            type: "text",
            isProtected: false,
            isTriliumSqlite: () => false,
            isMarkdown: () => false,
            isHandwriting: () => false,
            isIconPack: () => false
        } as unknown as FNote;
        const setContextData = vi.fn();
        const noteContext = {
            note,
            notePath: "root/shown-note",
            hoistedNoteId: "root",
            viewScope: {},
            isReadOnly: async () => false,
            setContextData
        } as unknown as NoteContext;
        const parentComponent = new Component();
        await act(async () => render(
            h(ParentComponent.Provider, { value: parentComponent },
                h(NoteContextContext.Provider, { value: noteContext }, h(Harness, {}))),
            host
        ));
        const loadStates = () => setContextData.mock.calls
            .map(([ key, { state } ]) => `${key}:${state}`);
        await vi.waitFor(() => expect(loadStates()).toEqual(
            [ "contentLoad:loading", "contentLoad:loaded" ]));
        setContextData.mockClear();

        const changeNoteType = (noteId: string) => act(async () => {
            await parentComponent.handleEventInChildren("noteTypeMimeChanged", { noteId });
        });

        // A `NoteDetail` that shows the changed note triggers the event for the whole app.
        await changeNoteType("other-note");
        expect(setContextData).not.toHaveBeenCalled();

        await changeNoteType("shown-note");
        await vi.waitFor(() => expect(loadStates()).toEqual(
            [ "contentLoad:loading", "contentLoad:loaded" ]));
    });
});

describe("NoteDetailWrapper", () => {
    const host = document.createElement("div");
    const received: string[] = [];
    let typeWidgetParent: Component | null = null;
    let typeWidgetProps: TypeWidgetProps | null = null;
    let hostComponent = new Component();
    const addLinkToText = vi.fn();
    const imperativeHandlers = { addLinkToTextCommand: addLinkToText };

    function TypeWidget(props: TypeWidgetProps) {
        typeWidgetParent = useContext(ParentComponent);
        typeWidgetProps = props;
        useLegacyImperativeHandlers(imperativeHandlers);
        useTriliumEvent("findInText", () => received.push("findInText"));
        useTriliumEvent("executeWithCodeEditor", () => received.push("executeWithCodeEditor"));
        useTriliumEvent("entitiesReloaded", () => received.push("entitiesReloaded"));
        useTriliumEvent("noteSwitched", () => received.push("noteSwitched"));
        useTriliumEvent("sqlQueryResults", () => received.push("sqlQueryResults"));
        useTriliumEvent("reminderListChanged", () => received.push("reminderListChanged"));
        return h("div", {}, h("p", { className: "type-widget-content" }));
    }

    function renderWrapper(isVisible: boolean, containerVisible = true) {
        const wrapper = h(NoteDetailWrapper, {
            Element: TypeWidget, type: "editableText", isVisible, isFullHeight: false,
            props: { parentComponent: hostComponent } as TypeWidgetProps
        });
        act(() => render(
            h(ParentComponent.Provider, { value: hostComponent },
                h(ContainerVisibilityContext.Provider, { value: containerVisible }, wrapper)),
            host
        ));
    }

    async function dispatchAll() {
        await hostComponent.handleEventInChildren("findInText", {});
        await hostComponent.handleEventInChildren("executeWithCodeEditor",
            { ntxId: "ntx", resolve: () => {} } as unknown as EventData<"executeWithCodeEditor">);
        await hostComponent.handleEventInChildren("entitiesReloaded",
            {} as EventData<"entitiesReloaded">);
        await hostComponent.handleEventInChildren("noteSwitched", {} as EventData<"noteSwitched">);
        await hostComponent.handleEventInChildren("sqlQueryResults",
            {} as EventData<"sqlQueryResults">);
        await hostComponent.handleEventInChildren("reminderListChanged",
            {} as EventData<"reminderListChanged">);
    }

    afterEach(() => {
        render(null, host);
        received.length = 0;
        typeWidgetParent = null;
        typeWidgetProps = null;
        hostComponent = new Component();
        addLinkToText.mockReset();
    });

    it("sends requests only to the displayed type widget, and syncs a hidden one", async () => {
        const synced = [ "entitiesReloaded", "noteSwitched", "sqlQueryResults",
            "reminderListChanged" ];
        renderWrapper(false);
        await dispatchAll();
        expect(received).toEqual(synced);

        received.length = 0;
        renderWrapper(true, false);
        await dispatchAll();
        expect(received).toEqual(synced);

        received.length = 0;
        renderWrapper(true);
        await dispatchAll();
        expect(received).toEqual([ "findInText", "executeWithCodeEditor", ...synced ]);
    });

    it("gives the type widget a parent that saves and commands as the host", () => {
        const triggerCommand = vi.spyOn(hostComponent, "triggerCommand");
        renderWrapper(true);

        const parent = typeWidgetParent;
        if (!parent) throw new Error("The type widget did not render.");
        expect(parent).not.toBe(hostComponent);
        expect(parent.componentId).toBe(hostComponent.componentId);
        expect(hostComponent.children).toContain(parent);

        parent.triggerCommand("hoistNote", { noteId: "root" });
        expect(triggerCommand).toHaveBeenCalledWith("hoistNote", { noteId: "root" });

        render(null, host);
        expect(hostComponent.children).not.toContain(parent);
    });

    it("lets the DOM and the widget's props reach the handlers the type widget installs", () => {
        renderWrapper(true);
        const parent = typeWidgetParent;
        const content = host.querySelector<HTMLElement>(".type-widget-content");
        if (!parent || !content) throw new Error("The type widget did not render.");

        // The text editor finds its host this way, e.g. for reference link titles.
        expect(appContext.getComponentByEl(content)).toBe(parent);
        expect(typeWidgetProps?.parentComponent).toBe(parent);

        // Keyboard shortcuts trigger their command on `props.parentComponent`.
        typeWidgetProps?.parentComponent?.triggerCommand("addLinkToText", {});
        expect(addLinkToText).toHaveBeenCalledOnce();
    });
});

describe("shouldFocusOnNoteChange", () => {
    it("focuses the editor of a note opened elsewhere, but not on a phone, nor while the tree or the split has focus", () => {
        const split = document.createElement("div");
        const title = document.createElement("input");
        split.append(title);
        const treeTitle = document.createElement("span");
        treeTitle.className = "fancytree-title";
        const elsewhere = document.createElement("button");

        expect(shouldFocusOnNoteChange(elsewhere, split, false)).toBe(true);
        expect(shouldFocusOnNoteChange(elsewhere, split, true)).toBe(false);
        expect(shouldFocusOnNoteChange(treeTitle, split, false)).toBe(false);
        expect(shouldFocusOnNoteChange(title, split, false)).toBe(false);
    });
});
