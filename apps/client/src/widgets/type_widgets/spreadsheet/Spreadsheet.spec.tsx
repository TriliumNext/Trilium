import { DEFAULT_STYLES } from "@univerjs/core";
import {
    UniverMobileUIPlugin, UniverSheetsMobileUIPlugin, UniverSheetsUIPlugin, UniverUIPlugin
} from "@univerjs/preset-sheets-core";
import {
    UniverSheetsFilterMobileUIPlugin, UniverSheetsFilterUIPlugin
} from "@univerjs/preset-sheets-filter";
import { createUniver, defaultTheme, LocaleType } from "@univerjs/presets";
import { IEditorBridgeService, SheetCellEditorResizeService } from "@univerjs/sheets-ui";
import { CalculationMode } from "@univerjs/sheets-formula";
import { IDialogService, IShortcutService, ISidebarService } from "@univerjs/ui";
import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import Component from "../../../components/component";
import type NoteContext from "../../../components/note_context";
import type FNote from "../../../entities/fnote";
import server from "../../../services/server";
import { isMobile } from "../../../services/utils";
import { buildNote } from "../../../test/easy-froca";
import { renderInto } from "../../../test/render";
import { ParentComponent } from "../../react/react_utils";
import { loadUniverLocale } from "./locales";
import Spreadsheet, { SpreadsheetFile } from "./Spreadsheet";

vi.mock("@univerjs/presets", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@univerjs/presets")>()),
    createUniver: vi.fn()
}));
vi.mock("./locales", () => ({ loadUniverLocale: vi.fn() }));
vi.mock("../../../services/i18n", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../../services/i18n")>()),
    t: (key: string) => key
}));
vi.mock("../../../services/utils", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../../services/utils")>()),
    isMobile: vi.fn(() => false)
}));

const FILL_RIGHT = "sheet.command.copy-right";
const FILL_DOWN = "sheet.command.copy-down";
const STAGES = { Starting: 0, Ready: 1, Rendered: 2, Steady: 3 };

let parent: Component;
let univers: FakeUniver[];

beforeEach(() => {
    parent = new Component();
    univers = [];
    vi.mocked(isMobile).mockReturnValue(false);
    vi.mocked(loadUniverLocale)
        .mockResolvedValue({ type: LocaleType.FR_FR, data: { sheet: "feuille" } });
    vi.mocked(createUniver).mockReset().mockImplementation(() => {
        const univer = new FakeUniver();
        univers.push(univer);
        return { univerAPI: univer } as unknown as ReturnType<typeof createUniver>;
    });
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(800);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(600);
});

afterEach(() => {
    vi.restoreAllMocks();
    document.body.style.removeProperty("--detail-font-family");
});

describe("Spreadsheet", () => {
    it("waits for the locale, then creates an editable Univer in it", async () => {
        type Locale = Awaited<ReturnType<typeof loadUniverLocale>>;
        let finishLoading: ((locale: Locale) => void) | undefined;
        vi.mocked(loadUniverLocale).mockReturnValue(new Promise((resolve) => {
            finishLoading = resolve;
        }));
        document.body.style.setProperty("--detail-font-family", " Inter ");
        const container = await mount(<Editor note={spreadsheetNote()} />);
        expect(container.querySelector(".spreadsheet")).not.toBeNull();
        expect(createUniver).not.toHaveBeenCalled();

        await act(async () =>
            finishLoading?.({ type: LocaleType.FR_FR, data: { sheet: "feuille" } }));

        const options = univerOptions();
        expect(options.locale).toBe(LocaleType.FR_FR);
        expect(options.locales).toEqual({ [LocaleType.FR_FR]: { sheet: "feuille" } });
        expect(coreUiConfig(options))
            .toMatchObject({ toolbar: true, contextMenu: true, formulaBar: true });
        expect(coreUiConfig(options))
            .toHaveProperty("container", container.querySelector(".spreadsheet"));
        expect(DEFAULT_STYLES.ff).toBe("Inter");
        // A recalculation on load changes the workbook, which would save the note as it opens.
        expect(pluginEntries(options).map(({ options: entry }) => entry?.initialFormulaComputing)
            .filter((mode) => mode !== undefined)).toEqual([ CalculationMode.NO_CALCULATION ]);
    });

    it("hides the editing chrome and explains itself in a read-only note", async () => {
        await mount(<Editor note={spreadsheetNote({ "#readOnly": "true" })} />);

        const options = univerOptions();
        expect(coreUiConfig(options))
            .toMatchObject({
                toolbar: false, contextMenu: false, formulaBar: false, footer: false
            });
        const { permission } = options.locales?.[LocaleType.FR_FR] as unknown as {
            permission: { dialog: Record<string, string> };
        };
        expect(new Set(Object.values(permission.dialog)))
            .toEqual(new Set([ "spreadsheet.read-only" ]));
    });

    it("recreates Univer when the note turns editable, and disposes it at the end", async () => {
        const note = spreadsheetNote({ "#readOnly": "true" });
        const noteContext = fakeNoteContext();
        await mount(<Editor note={note} noteContext={noteContext} />);
        expect(univers).toHaveLength(1);

        await act(async () => {
            noteContext.viewScope = { readOnlyTemporarilyDisabled: true };
            void parent.handleEvent("readOnlyTemporarilyDisabled", { noteContext });
        });
        expect(univers).toHaveLength(2);
        expect(univers[0].dispose).toHaveBeenCalledOnce();
        expect(univers[1].dispose).not.toHaveBeenCalled();
        expect(coreUiConfig(univerOptions())).toMatchObject({ toolbar: true });
    });

    it("swaps the UI plugins for their touch variants on mobile, same options", async () => {
        await mount(<Editor note={spreadsheetNote()} />);
        const desktop = pluginEntries(univerOptions());
        vi.mocked(isMobile).mockReturnValue(true);
        await mount(<Editor note={spreadsheetNote()} />);
        const mobile = pluginEntries(univerOptions());

        const swaps = [
            [ UniverUIPlugin, UniverMobileUIPlugin ],
            [ UniverSheetsUIPlugin, UniverSheetsMobileUIPlugin ],
            [ UniverSheetsFilterUIPlugin, UniverSheetsFilterMobileUIPlugin ]
        ];
        for (const [ desktopPlugin, mobilePlugin ] of swaps) {
            const index = desktop.findIndex(({ ctor }) => ctor === desktopPlugin);
            expect(index).toBeGreaterThanOrEqual(0);
            expect(mobile[index].ctor).toBe(mobilePlugin);
            expect(Object.keys(mobile[index].options ?? {}))
                .toEqual(Object.keys(desktop[index].options ?? {}));
            expect(mobile.some(({ ctor }) => ctor === desktopPlugin)).toBe(false);
        }
        // Univer has five mobile plugins, and the others stay as they are.
        expect(mobile).toHaveLength(desktop.length);
        expect(mobile.filter(({ ctor }, index) => ctor !== desktop[index].ctor)).toHaveLength(5);
    });

    it("gives Ctrl+R and Ctrl+D back to the browser, keeping the other shortcuts", async () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        await mount(<Editor note={spreadsheetNote()} />);
        const [ univer ] = univers;
        expect(univer.shortcutIds()).toEqual([ "sheet.command.copy" ]);

        // Plugins that start late register their shortcuts by the `Rendered` stage.
        univer.shortcuts.add({ id: FILL_RIGHT });
        univer.emit("LifeCycleChanged", { stage: STAGES.Ready });
        expect(univer.shortcutIds()).toContain(FILL_RIGHT);
        univer.emit("LifeCycleChanged", { stage: STAGES.Rendered });
        expect(univer.shortcutIds()).toEqual([ "sheet.command.copy" ]);
        expect(warn).not.toHaveBeenCalled();
    });

    it("reports fill shortcuts it cannot release, and still shows the sheet", async () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        const error = vi.spyOn(console, "error").mockImplementation(() => {});
        await mount(<Editor note={spreadsheetNote()} />);
        const [ univer ] = univers;

        univer.shortcuts.add({ id: FILL_DOWN });
        univer.shortcutService.registerShortcut = () => ({ dispose() {} });
        univer.emit("LifeCycleChanged", { stage: STAGES.Rendered });
        expect(warn).toHaveBeenCalledOnce();
        expect(error).not.toHaveBeenCalled();

        const failure = new Error("no service");
        univer.shortcutService.getAllShortcuts = () => { throw failure; };
        univer.emit("LifeCycleChanged", { stage: STAGES.Rendered });
        expect(error).toHaveBeenCalledExactlyOnceWith(expect.any(String), failure);
    });

    it("moves the open cell editor along when the grid scrolls", async () => {
        await mount(<Editor note={spreadsheetNote()} />);
        const [ univer ] = univers;

        univer.emit("Scroll", {});
        expect(univer.editorBridge.refreshEditCellPosition).not.toHaveBeenCalled();
        expect(univer.editorResize.fitTextSize).not.toHaveBeenCalled();

        univer.editorBridge.isVisible.mockReturnValue({ visible: true });
        univer.emit("Scroll", {});
        expect(univer.editorBridge.refreshEditCellPosition).toHaveBeenCalledExactlyOnceWith(false);
        expect(univer.editorResize.fitTextSize).toHaveBeenCalledOnce();
    });

    it("opens Univer's find dialog for its own note context only", async () => {
        await mount(<Editor note={spreadsheetNote()} noteContext={fakeNoteContext("own")} />);
        const [ univer ] = univers;

        void parent.handleEvent("findInText", { ntxId: "other" });
        expect(univer.executeCommand).not.toHaveBeenCalled();
        void parent.handleEvent("findInText", { ntxId: "own" });
        expect(univer.executeCommand)
            .toHaveBeenCalledExactlyOnceWith("ui.operation.open-find-dialog");
    });

    it("closes Univer's dialogs and sidebar when the note changes", async () => {
        const noteContext = fakeNoteContext();
        await mount(<Editor note={spreadsheetNote()} noteContext={noteContext} />);
        const [ univer ] = univers;
        expect(univer.dialogs.closeAll).not.toHaveBeenCalled();

        void parent.handleEvent("beforeNoteSwitch", { noteContext });
        expect(univer.dialogs.closeAll).toHaveBeenCalledOnce();
        expect(univer.sidebar.close).toHaveBeenCalledOnce();
        void parent.handleEvent("noteTypeMimeChanged", { noteId: "any" });
        expect(univer.dialogs.closeAll).toHaveBeenCalledTimes(2);
        expect(univer.sidebar.close).toHaveBeenCalledTimes(2);
    });

    it("focuses the cell editor when the note detail is focused", async () => {
        const container = await mount(<Editor note={spreadsheetNote()} />);
        const editor = document.createElement("div");
        editor.dataset.uComp = "editor";
        editor.tabIndex = 0;
        container.querySelector(".spreadsheet")?.append(editor);

        expect(document.activeElement).not.toBe(editor);
        void parent.handleEvent("focusOnDetail", { ntxId: "own" });
        expect(document.activeElement).toBe(editor);
    });

    it("follows the theme of the app, except the cells of an always light note", async () => {
        const container = await mount(
            <Editor note={spreadsheetNote({ "#alwaysLight": "true" })} />
        );
        const [ univer ] = univers;
        expect(container.querySelector(".spreadsheet.always-light")).not.toBeNull();
        expect(univer.toggleDarkMode).toHaveBeenLastCalledWith(false);
        expect(univer.setTheme).toHaveBeenLastCalledWith(defaultTheme);

        await act(async () => { void parent.handleEvent("themeChanged", { themeStyle: "dark" }); });
        expect(univer.toggleDarkMode).toHaveBeenLastCalledWith(true);
        expect(univer.setTheme.mock.lastCall?.[0]).not.toEqual(defaultTheme);
        // The probe that reads the colors of the app does not stay in the sheet.
        expect(container.querySelector(".spreadsheet > span")).toBeNull();

        const plain = await mount(<Editor note={spreadsheetNote()} />);
        expect(plain.querySelector(".spreadsheet")?.classList.contains("always-light")).toBe(false);
    });
});

describe("SpreadsheetFile", () => {
    it("shows the workbook of a file in a read-only Univer", async () => {
        const workbook = { name: "Budget", sheets: {} };
        const get = vi.spyOn(server, "getWithSilentErrors")
            .mockResolvedValue(JSON.stringify({ version: 1, workbook }));
        const onError = vi.fn();
        const note = buildNote({ title: "Budget.xlsx", type: "file" });
        await mount(
            <SpreadsheetFile entity={note} noteContext={fakeNoteContext("own")} onError={onError} />
        );

        await vi.waitFor(() => expect(univers[0]?.createWorkbook).toHaveBeenCalledWith(
            expect.objectContaining({ name: "Budget" })));
        expect(get)
            .toHaveBeenCalledWith(`notes/${note.noteId}/spreadsheet-workbook`, undefined, true);
        expect(coreUiConfig(univerOptions())).toMatchObject({ toolbar: false, formulaBar: false });
        expect(onError).not.toHaveBeenCalled();

        void parent.handleEvent("findInText", { ntxId: "own" });
        expect(univers[0].executeCommand).toHaveBeenCalledWith("ui.operation.open-find-dialog");
    });

    it("creates no Univer when it closes before the locale loads", async () => {
        let finishLoading: (() => void) | undefined;
        vi.mocked(loadUniverLocale).mockReturnValue(new Promise((resolve) => {
            finishLoading = () => resolve({ type: LocaleType.EN_US, data: {} });
        }));
        const note = buildNote({ title: "Budget.xlsx", type: "file" });
        const file = <SpreadsheetFile entity={note} noteContext={null} onError={vi.fn()} />;
        let setShown: ((shown: boolean) => void) | undefined;
        function Toggle() {
            const [ shown, setValue ] = useState(true);
            setShown = setValue;
            return shown ? file : null;
        }
        const container = await mount(<Toggle />);
        expect(container.querySelector(".spreadsheet")).not.toBeNull();
        await act(async () => setShown?.(false));
        await act(async () => finishLoading?.());

        expect(container.querySelector(".spreadsheet")).toBeNull();
        expect(createUniver).not.toHaveBeenCalled();
    });
});

function Editor({ note, noteContext }: { note: FNote; noteContext?: NoteContext }) {
    return <Spreadsheet note={note} noteContext={noteContext} viewScope={undefined} ntxId="own"
        parentComponent={parent} isVisible />;
}

async function mount(children: ComponentChildren) {
    let container: HTMLElement | undefined;
    await act(async () => {
        container = renderInto(
            <ParentComponent.Provider value={parent}>{children}</ParentComponent.Provider>);
    });
    // The locale loads while the first render settles; this renders the editor it creates.
    await act(async () => {});
    if (!container) throw new Error("nothing rendered");
    return container;
}

function spreadsheetNote(labels: Record<`#${string}`, string> = {}) {
    return buildNote({ title: "Budget", type: "spreadsheet", content: "{}", ...labels });
}

function fakeNoteContext(ntxId = "own") {
    return {
        ntxId,
        viewScope: {},
        isCommandTarget: (target: string | null | undefined) => target === ntxId,
        setContextData() {}
    } as unknown as NoteContext;
}

type UniverOptions = Parameters<typeof createUniver>[0];

/** The options of the last Univer that was created. */
function univerOptions(): UniverOptions {
    const options = vi.mocked(createUniver).mock.lastCall?.[0];
    if (!options) throw new Error("no Univer was created");
    return options;
}

function pluginEntries({ presets }: UniverOptions) {
    return presets.flatMap((preset) => {
        const { plugins } = (Array.isArray(preset) ? preset[0] : preset);
        return plugins.map((entry) => {
            const [ ctor, options ] = Array.isArray(entry) ? entry : [ entry, undefined ];
            return {
                ctor: ctor as unknown,
                options: options as Record<string, unknown> | undefined
            };
        });
    });
}

/** The options of the two plugins that `UniverSheetsCorePreset()` gives the UI options to. */
function coreUiConfig(options: UniverOptions) {
    const configs = pluginEntries(options)
        .filter(({ ctor }) => ctor === UniverUIPlugin || ctor === UniverSheetsUIPlugin)
        .map((entry) => entry.options);
    return Object.assign({}, ...configs) as Record<string, unknown>;
}

/** The part of Univer's facade and services that the widget uses. */
class FakeUniver {
    Event = {
        LifeCycleChanged: "LifeCycleChanged",
        Scroll: "Scroll",
        BeforeCommandExecute: "BeforeCommandExecute"
    };
    Enum = { LifecycleStages: STAGES };
    listeners = new Map<string, Set<(event: unknown) => void>>();
    shortcuts = new Set([ { id: FILL_RIGHT }, { id: "sheet.command.copy" }, { id: FILL_DOWN } ]);
    // Univer hands out the shortcut objects it stores, and forgets one by identity.
    shortcutService = {
        getAllShortcuts: () => [ ...this.shortcuts ],
        registerShortcut: (shortcut: { id: string }) => {
            this.shortcuts.add(shortcut);
            return {
                dispose: () => {
                    this.shortcuts.delete(shortcut);
                }
            };
        }
    };
    editorBridge = {
        isVisible: vi.fn(() => ({ visible: false })),
        refreshEditCellPosition: vi.fn()
    };
    editorResize = { fitTextSize: vi.fn() };
    dialogs = { closeAll: vi.fn() };
    sidebar = { close: vi.fn() };
    _injector = {
        get: (token: unknown) => new Map<unknown, unknown>([
            [ IShortcutService, this.shortcutService ],
            [ IEditorBridgeService, this.editorBridge ],
            [ SheetCellEditorResizeService, this.editorResize ],
            [ IDialogService, this.dialogs ],
            [ ISidebarService, this.sidebar ]
        ]).get(token) ?? OTHER_SERVICE
    };
    dispose = vi.fn();
    executeCommand = vi.fn();
    toggleDarkMode = vi.fn();
    setTheme = vi.fn();
    disposeUnit = vi.fn();
    getActiveWorkbook = () => null;
    getCurrentLifecycleStage = () => STAGES.Rendered;
    getFormula = () => ({ calculationResultApplied: () => ({ dispose() {} }) });
    createWorkbook = vi.fn(() => ({
        getId: () => "book",
        disableSelection() {},
        getWorkbookPermission: () => ({ setReadOnly() {} }),
        onCommandExecuted: () => ({ dispose() {} })
    }));

    addEvent(name: string, listener: (event: unknown) => void) {
        const listeners = this.listeners.get(name) ?? new Set();
        this.listeners.set(name, listeners.add(listener));
        return { dispose: () => listeners.delete(listener) };
    }

    emit(name: string, event: unknown) {
        for (const listener of [ ...this.listeners.get(name) ?? [] ]) listener(event);
    }

    shortcutIds() {
        return [ ...this.shortcuts ].map(({ id }) => id);
    }
}

/** What the color and clipboard hooks ask the injector for, which this spec does not cover. */
const OTHER_SERVICE = {
    addClipboardHook: () => ({ dispose() {} }),
    getRenderColor: (color: string) => color,
    getColorFromTheme: (color: string) => color,
    isValidThemeColor: () => false
};
