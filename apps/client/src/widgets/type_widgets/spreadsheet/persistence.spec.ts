import { CommandType, type FUniver, IWorkbookData, LocaleType } from "@univerjs/presets";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, type Mock, vi } from "vitest";

import type FNote from "../../../entities/fnote";
import { uploadImageAttachment } from "../../../services/image_upload";
import { useEditorSpacedUpdate } from "../../react/hooks/editor";
import { type WorkbookDisplayHooks, useWorkbookDisplay } from "./loading";
import usePersistence, {
    collectBase64DrawingSources, needsFormulaRecalculation, slimWorkbookData, uploadNewDrawingImages
} from "./persistence";

const mocks = vi.hoisted(() => ({ scheduleUpdate: vi.fn() }));
vi.mock("./loading", () => ({ useWorkbookDisplay: vi.fn(() => ({ show: vi.fn() })) }));
vi.mock("../../react/hooks/editor", () => ({
    useEditorSpacedUpdate: vi.fn(() => ({ scheduleUpdate: mocks.scheduleUpdate }))
}));

vi.mock("../../../services/image_upload", () => ({ uploadImageAttachment: vi.fn() }));

const STAGES = { Starting: 0, Ready: 1, Rendered: 2, Steady: 3 };

describe("usePersistence", () => {
    const FORMULA_CELL = { 0: { 0: { f: "=1+1" } } };
    let host: HTMLElement | undefined;

    afterEach(() => {
        const mounted = host;
        host = undefined;
        if (mounted) act(() => render(null, mounted));
        vi.mocked(uploadImageAttachment).mockReset();
        vi.restoreAllMocks();
    });

    it("saves the slimmed workbook with a picture, and shows the content it is given", async () => {
        const { getData, container, editor, workbook } = mount();
        workbook.save.mockImplementation(() => ({ id: "book", locale: "enUS", name: "Budget" }));

        expect(await getData()).toEqual({
            content: JSON.stringify({ version: 1, workbook: { name: "Budget" } }),
            attachments: []
        });

        const canvas = document.createElement("canvas");
        canvas.id = "sheet";
        canvas.toDataURL = () => "data:image/png;base64,UElY";
        container.append(canvas);
        expect((await getData())?.attachments).toEqual([ {
            role: "image", title: "spreadsheet-export.png", mime: "image/png",
            content: "UElY", position: 0, encoding: "base64"
        } ]);

        const show = vi.mocked(useWorkbookDisplay).mock.results[0]?.value.show;
        editor().onContentChange("{\"version\":1}");
        expect(show).toHaveBeenCalledExactlyOnceWith("{\"version\":1}");
    });

    it("has nothing to save before a workbook is shown", async () => {
        const { api, getData, workbook } = mount();
        api.getActiveWorkbook.mockReturnValue(null);
        expect(await getData()).toBeUndefined();
        api.getActiveWorkbook.mockReturnValue(workbook);
        expect(await getData()).toBeDefined();
    });

    it("waits for the results of an edit before it saves, but not past a timeout", async () => {
        const { api, getData, load, command, workbook, formula } = mount();
        load({});

        // Moving the selection changes nothing, and a result write waits for no other result.
        command({ type: CommandType.OPERATION, id: "sheet.operation.set-selections" });
        expect(mocks.scheduleUpdate).not.toHaveBeenCalled();
        command({ type: CommandType.MUTATION, id: "sheet.mutation.set-range-values" });
        expect(mocks.scheduleUpdate).toHaveBeenCalledOnce();
        command({
            type: CommandType.MUTATION, id: "sheet.mutation.set-worksheet-name",
            params: { trigger: "sheet.command.set-worksheet-name" }
        });
        expect(mocks.scheduleUpdate).toHaveBeenCalledTimes(2);
        await getData();
        expect(formula.onCalculationResultApplied).not.toHaveBeenCalled();
        workbook.save.mockClear();

        const edit = {
            type: CommandType.MUTATION, id: "sheet.mutation.set-range-values",
            params: { trigger: "sheet.command.set-range-values" }
        };
        let applyResults: (() => void) | undefined;
        formula.onCalculationResultApplied.mockReturnValue(new Promise<void>((resolve) => {
            applyResults = resolve;
        }));
        command(edit);
        const saving = getData();
        await Promise.resolve();
        expect(workbook.save).not.toHaveBeenCalled();
        applyResults?.();
        await saving;
        expect(workbook.save).toHaveBeenCalledOnce();

        formula.onCalculationResultApplied.mockRejectedValue(new Error("timeout"));
        command(edit);
        expect(await getData()).toBeDefined();
        expect(formula.onCalculationResultApplied).toHaveBeenCalledTimes(2);
        // The wait was for that edit only.
        await getData();
        expect(formula.onCalculationResultApplied).toHaveBeenCalledTimes(2);

        // Results that arrive between the edit and the save leave nothing to wait for.
        command(edit);
        const [ onResult ] = formula.calculationResultApplied.mock.calls[0];
        onResult();
        await getData();
        expect(formula.onCalculationResultApplied).toHaveBeenCalledTimes(2);
        expect(api.addEvent).not.toHaveBeenCalled();
    });

    it("keeps a reloaded workbook clean when Univer fills in missing formula results", () => {
        const { load, command } = mount();
        const result = {
            type: CommandType.MUTATION, id: "sheet.mutation.set-range-values",
            params: { sourceFormulaData: FORMULA_CELL }
        };

        load(FORMULA_CELL);
        command(result);
        expect(mocks.scheduleUpdate).not.toHaveBeenCalled();

        // An edit can arrive before the calculation finishes on the next reload.
        load(FORMULA_CELL);
        command({
            type: CommandType.MUTATION, id: "sheet.mutation.set-range-values",
            params: { trigger: "sheet.command.set-range-values" }
        });
        expect(mocks.scheduleUpdate).toHaveBeenCalledOnce();
        command(result);
        expect(mocks.scheduleUpdate).toHaveBeenCalledTimes(2);
    });

    it("calculates missing results once Univer has rendered, for the workbook still shown", () => {
        const { api, load, formula, enterStage, workbook } = mount({ stage: STAGES.Starting });
        load(FORMULA_CELL);
        expect(formula.executeCalculation).not.toHaveBeenCalled();
        enterStage(STAGES.Ready);
        expect(formula.executeCalculation).not.toHaveBeenCalled();
        enterStage(STAGES.Rendered);
        enterStage(STAGES.Steady);
        expect(formula.executeCalculation).toHaveBeenCalledOnce();

        // Reloading before the sheet has rendered replaces the wait of the first load.
        load(FORMULA_CELL, STAGES.Starting);
        load(FORMULA_CELL, STAGES.Starting);
        expect(api.listeners.size).toBe(1);
        api.getActiveWorkbook.mockReturnValue({ ...workbook, getId: () => "other" });
        enterStage(STAGES.Rendered);
        expect(formula.executeCalculation).toHaveBeenCalledOnce();
    });

    it.each([ "rejects", "throws" ])("saves at once when the calculation %s", async (failure) => {
        const logged = vi.spyOn(console, "error").mockImplementation(() => {});
        const { getData, load, formula, workbook } = mount();
        const error = new Error("no engine");
        formula.executeCalculation.mockImplementation(() => {
            if (failure === "throws") throw error;
            return Promise.reject(error);
        });
        load(FORMULA_CELL);
        await vi.waitFor(() => expect(logged).toHaveBeenCalledWith(expect.any(String), error));

        await getData();
        expect(workbook.save).toHaveBeenCalledOnce();
        expect(formula.onCalculationResultApplied).not.toHaveBeenCalled();

        formula.executeCalculation.mockReset();
        load(FORMULA_CELL);
        await getData();
        expect(formula.onCalculationResultApplied).toHaveBeenCalledOnce();
    });

    it("still waits for the results of a workbook when the one before it cannot calculate",
        async () => {
            const logged = vi.spyOn(console, "error").mockImplementation(() => {});
            const { api, getData, load, formula, workbook } = mount();
            let fail = (_: Error) => {};
            formula.executeCalculation.mockImplementationOnce(() =>
                new Promise((_, reject) => { fail = reject; }));
            load(FORMULA_CELL);
            // The workbook that replaced the first one is still being calculated.
            api.getActiveWorkbook.mockReturnValue({ ...workbook, getId: () => "next" });
            fail(new Error("disposed"));
            await vi.waitFor(() => expect(logged).toHaveBeenCalledOnce());
            await getData();
            expect(formula.onCalculationResultApplied).toHaveBeenCalledOnce();
        });

    it("subscribes to formula results as soon as the formula services exist", () => {
        const subscription = { dispose: vi.fn() };
        const { api, formula, enterStage } = mount({
            stage: STAGES.Starting,
            subscribe: vi.fn(() => subscription)
                .mockImplementationOnce(() => { throw new Error("not registered"); })
                .mockImplementationOnce(() => { throw new Error("not registered"); })
        });
        expect(formula.calculationResultApplied).toHaveBeenCalledOnce();
        enterStage(STAGES.Starting);
        expect(api.listeners.size).toBe(1);
        enterStage(STAGES.Ready);
        expect(formula.calculationResultApplied).toHaveBeenCalledTimes(3);
        expect(api.listeners.size).toBe(0);
    });

    it("drops its listeners when a workbook replaces another and when the editor closes", () => {
        const subscription = { dispose: vi.fn() };
        const { api, load, changeListeners } = mount({
            stage: STAGES.Starting, subscribe: vi.fn(() => subscription)
        });
        load({});
        load(FORMULA_CELL);
        expect(changeListeners.map(({ dispose }) => dispose.mock.calls.length)).toEqual([ 1, 0 ]);
        expect(api.listeners.size).toBe(1);
        expect(subscription.dispose).not.toHaveBeenCalled();

        const mounted = host;
        host = undefined;
        if (mounted) act(() => render(null, mounted));
        expect(changeListeners.map(({ dispose }) => dispose.mock.calls.length)).toEqual([ 1, 1 ]);
        expect(api.listeners.size).toBe(0);
        expect(subscription.dispose).toHaveBeenCalledOnce();
    });

    it("uploads the images inserted since the load, and keeps the loaded ones inline", async () => {
        const loaded = "data:image/png;base64,OLD";
        const inserted = "data:image/png;base64,NEW";
        const url = "api/attachments/new/image/image.png";
        const upload = vi.mocked(uploadImageAttachment).mockResolvedValue(url);
        const { getData, load, workbook } = mount();
        const image = (source: string) => ({ imageSourceType: "BASE64", source });
        load({}, STAGES.Rendered, [ drawingResource({ old: image(loaded) }) ]);
        workbook.save.mockImplementation(() => ({
            resources: [ drawingResource({ old: image(loaded), new: image(inserted) }) ]
        }));

        await getData();
        const saved = await getData();
        expect(upload).toHaveBeenCalledExactlyOnceWith("note", inserted);
        expect(readDrawing(JSON.parse(saved?.content ?? "{}").workbook)).toEqual({
            old: image(loaded),
            new: { imageSourceType: "URL", source: url }
        });
    });

    /** Mounts the hook of an editable note over a fake Univer, whose display is mocked above. */
    function mount({
        stage = STAGES.Rendered, subscribe = vi.fn(() => ({ dispose: vi.fn() }))
    } = {}) {
        mocks.scheduleUpdate.mockClear();
        vi.mocked(useWorkbookDisplay).mockClear();
        let currentStage = stage;
        const changeListeners: {
            callback: (command: object) => void; dispose: Mock<() => void>;
        }[] = [];
        const workbook = {
            getId: () => "book",
            save: vi.fn((): object => ({})),
            onCommandExecuted: (callback: (command: object) => void) => {
                const listener = { callback, dispose: vi.fn<() => void>() };
                changeListeners.push(listener);
                return listener;
            }
        };
        const formula = {
            executeCalculation: vi.fn<() => Promise<void> | void>(),
            calculationResultApplied: subscribe as Mock<(onResult: () => void) => object>,
            onCalculationResultApplied: vi.fn(async () => {})
        };
        const listeners = new Set<(event: { stage: number }) => void>();
        const api = {
            listeners,
            getActiveWorkbook: vi.fn<() => typeof workbook | null>(() => workbook),
            getFormula: () => formula,
            getCurrentLifecycleStage: () => currentStage,
            addEvent: vi.fn((_name: string, listener: (event: { stage: number }) => void) => {
                listeners.add(listener);
                return { dispose: () => listeners.delete(listener) };
            }),
            Event: { LifeCycleChanged: "LifeCycleChanged" },
            Enum: { LifecycleStages: STAGES }
        };
        const container = document.createElement("div");
        const apiRef = { current: api as unknown as FUniver };
        const note = { noteId: "note" } as FNote;
        function Probe() {
            usePersistence(note, null, apiRef, { current: container }, false);
            return null;
        }
        const root = document.createElement("div");
        host = root;
        act(() => render(h(Probe, {}), root));

        const editor = () => {
            const options = vi.mocked(useEditorSpacedUpdate).mock.lastCall?.[0];
            if (!options) throw new Error("the hook did not render");
            return options;
        };
        return {
            api, workbook, formula, container, changeListeners, editor,
            getData: async () => editor().getData(),
            /** Has the display load a workbook, as it does when the content of the note arrives. */
            load(
                cellData: object, atStage = currentStage,
                resources: IWorkbookData["resources"] = []
            ) {
                currentStage = atStage;
                const hooks = vi.mocked(useWorkbookDisplay).mock.lastCall?.[2];
                hooks?.prepare?.(makeWorkbook({
                    sheets: { sheet: { cellData } } as unknown as IWorkbookData["sheets"], resources
                }));
                hooks?.loaded?.(workbook as unknown as ReturnType<FUniver["createWorkbook"]>);
            },
            command(command: object) {
                changeListeners.at(-1)?.callback(command);
            },
            enterStage(next: number) {
                currentStage = next;
                for (const listener of [ ...listeners ]) listener({ stage: next });
            }
        };
    }
});

describe("formula calculation on load", () => {
    it.each([true, false])("calculates missing results with readOnly=%s", async (readOnly) => {
        mocks.scheduleUpdate.mockClear();
        const executeCalculation = vi.fn();
        const save = vi.fn();
        const onCommandExecuted = vi.fn((_callback: (command: {
            type: CommandType; id: string;
        }) => void) => ({ dispose: vi.fn() }));
        const workbook = { getId: () => "book", save, onCommandExecuted };
        const formula = {
            executeCalculation,
            calculationResultApplied: vi.fn(() => ({ dispose: vi.fn() }))
        };
        const api = {
            getActiveWorkbook: () => workbook,
            getFormula: () => formula,
            getCurrentLifecycleStage: () => 3,
            Enum: { LifecycleStages: { Rendered: 3 } }
        } as unknown as FUniver;
        const host = document.createElement("div");
        const note = { noteId: "note" } as FNote;
        function Probe() {
            usePersistence(note, null, { current: api }, { current: null }, readOnly);
            return null;
        }
        try {
            act(() => render(h(Probe, {}), host));
            const hooks = vi.mocked(useWorkbookDisplay).mock.lastCall?.[2] as WorkbookDisplayHooks;
            const sheets = { sheet: { cellData: { 0: { 0: { f: "=1+1" } } } } };
            hooks.prepare?.(makeWorkbook({ sheets: sheets as unknown as IWorkbookData["sheets"] }));
            hooks.loaded?.(workbook as unknown as Parameters<NonNullable<WorkbookDisplayHooks["loaded"]>>[0]);
            expect(executeCalculation).toHaveBeenCalledTimes(1);
            if (readOnly) {
                expect(onCommandExecuted).not.toHaveBeenCalled();
                const getData = vi.mocked(useEditorSpacedUpdate).mock.lastCall?.[0].getData;
                expect(await getData?.()).toBeUndefined();
                expect(save).not.toHaveBeenCalled();
                expect(mocks.scheduleUpdate).not.toHaveBeenCalled();
            } else {
                expect(onCommandExecuted).toHaveBeenCalledTimes(1);
                onCommandExecuted.mock.lastCall?.[0]({ type: CommandType.MUTATION, id: "result" });
                expect(mocks.scheduleUpdate).toHaveBeenCalledTimes(1);
            }
        } finally {
            act(() => render(null, host));
        }
    });
});

function makeWorkbook(workbook: Partial<IWorkbookData>): IWorkbookData {
    return workbook as IWorkbookData;
}

/** Builds a SHEET_DRAWING_PLUGIN resource holding the given drawing nodes on a single sheet. */
function drawingResource(images: Record<string, { imageSourceType: string; source: string }>) {
    return {
        name: "SHEET_DRAWING_PLUGIN",
        data: JSON.stringify({ "sheet-1": { data: images, order: Object.keys(images) } })
    };
}

function readDrawing(workbook: IWorkbookData) {
    return JSON.parse(workbook.resources?.[0]?.data ?? "{}")["sheet-1"].data;
}

/**
 * Builds a workbook holding the given drawing nodes inside a single cell's rich-text document
 * (`sheets["sheet-1"].cellData[2][1].p.drawings`), as Univer stores cell-embedded (in-cell) images.
 */
function cellDrawingWorkbook(drawings: Record<string, { imageSourceType: string; source: string }>) {
    return makeWorkbook({
        sheets: {
            "sheet-1": {
                cellData: {
                    2: { 1: { p: { drawings } } }
                }
            }
        } as unknown as IWorkbookData["sheets"]
    });
}

function readCellDrawings(workbook: IWorkbookData) {
    const sheet = workbook.sheets?.["sheet-1"] as { cellData?: Record<string, Record<string, { p?: { drawings?: Record<string, { imageSourceType: string; source: string }> } }>> } | undefined;
    return sheet?.cellData?.["2"]?.["1"]?.p?.drawings ?? {};
}

describe("needsFormulaRecalculation", () => {
    it("recalculates only formulas without cached values, including shared formulas", () => {
        const workbook = (cells: Record<number, unknown>) => makeWorkbook({
            sheets: { "sheet-1": { cellData: { 0: cells } } } as unknown as IWorkbookData["sheets"]
        });
        expect(needsFormulaRecalculation(makeWorkbook({}))).toBe(false);
        expect(needsFormulaRecalculation(workbook({
            0: { f: "=1-1", v: 0 },
            1: { f: '=IF(TRUE,"","x")', v: "" },
            2: { f: "=FALSE", v: false },
            3: { si: "shared", v: 1 },
            4: { s: "style" }
        }))).toBe(false);
        expect(needsFormulaRecalculation(workbook({ 0: { f: "=1+1" } }))).toBe(true);
        expect(needsFormulaRecalculation(workbook({ 0: { si: "shared" } }))).toBe(true);
    });
});

describe("slimWorkbookData", () => {
    it("drops the top-level workbook id and locale (both reassigned on load)", () => {
        const result = slimWorkbookData(makeWorkbook({ id: "abc123", locale: LocaleType.ZH_CN, name: "Sheet" }));

        expect(result.id).toBeUndefined();
        expect(result.locale).toBeUndefined();
        expect(result.name).toBe("Sheet");
    });

    it("removes resources whose data is empty (\"\" or \"{}\") and keeps the rest", () => {
        const result = slimWorkbookData(makeWorkbook({
            resources: [
                { name: "SHEET_RANGE_PROTECTION_PLUGIN", data: "" },
                { name: "SHEET_NOTE_PLUGIN", data: "{}" },
                { name: "SHEET_FILTER_PLUGIN", data: "{\"col\":1}" },
                // "[]" is not one of the stripped sentinels, so it is preserved.
                { name: "SHEET_DEFINED_NAME_PLUGIN", data: "[]" }
            ]
        }));

        expect(result.resources).toEqual([
            { name: "SHEET_FILTER_PLUGIN", data: "{\"col\":1}" },
            { name: "SHEET_DEFINED_NAME_PLUGIN", data: "[]" }
        ]);
    });

    it("keeps the drawing resource carrying an inline base64 image, but drops it when empty", () => {
        // Images are stored as base64 inside the SHEET_DRAWING_PLUGIN resource, so slimming must
        // preserve a populated drawing resource (otherwise inserted images would vanish on save)
        // while still discarding the empty "{}" the plugin emits for a sheet with no drawings.
        const drawingData = "{\"sheet1\":{\"data\":{\"img1\":{\"source\":\"data:image/png;base64,iVBORw0KGgo=\"}}}}";
        const result = slimWorkbookData(makeWorkbook({
            resources: [
                { name: "SHEET_DRAWING_PLUGIN", data: drawingData },
                { name: "SHEET_NOTE_PLUGIN", data: "{}" }
            ]
        }));

        expect(result.resources).toEqual([
            { name: "SHEET_DRAWING_PLUGIN", data: drawingData }
        ]);
    });

    it("leaves an all-empty resource list as an empty array and tolerates absent resources", () => {
        expect(slimWorkbookData(makeWorkbook({
            resources: [
                { name: "A", data: "" },
                { name: "B", data: "{}" }
            ]
        })).resources).toEqual([]);

        expect(slimWorkbookData(makeWorkbook({})).resources).toBeUndefined();
    });
});

describe("uploadNewDrawingImages", () => {
    const upload = (url: string) => async () => url;

    it("uploads a newly inserted base64 image and rewrites its source to the returned URL", async () => {
        const workbook = makeWorkbook({
            resources: [drawingResource({
                img1: { imageSourceType: "BASE64", source: "data:image/png;base64,AAAA" },
                // An already-URL image (e.g. saved on an earlier session) must be left alone.
                img2: { imageSourceType: "URL", source: "api/attachments/existing1/image/existing1.png" }
            })]
        });

        const uploaded: string[] = [];
        await uploadNewDrawingImages(workbook, new Set(), new Map(), async (source) => {
            uploaded.push(source);
            return "api/attachments/new1/image/image.png";
        });

        expect(uploaded).toEqual([ "data:image/png;base64,AAAA" ]);
        const drawing = readDrawing(workbook);
        expect(drawing.img1).toEqual({ imageSourceType: "URL", source: "api/attachments/new1/image/image.png" });
        expect(drawing.img2.source).toBe("api/attachments/existing1/image/existing1.png");
    });

    it("leaves images that were already present at load (preexisting) as base64, uploading nothing", async () => {
        const source = "data:image/png;base64,BBBB";
        const workbook = makeWorkbook({ resources: [drawingResource({ old: { imageSourceType: "BASE64", source } })] });

        await uploadNewDrawingImages(workbook, new Set([ source ]), new Map(), async () => {
            throw new Error("should not upload a preexisting image");
        });

        expect(readDrawing(workbook).old).toEqual({ imageSourceType: "BASE64", source });
    });

    it("uploads each distinct image once across repeated saves (caches the URL by source)", async () => {
        const source = "data:image/jpeg;base64,CCCC";
        const cache = new Map<string, string>();
        let count = 0;
        const countingUpload = async () => {
            count++;
            return "api/attachments/cached/image/image.jpeg";
        };

        // `workbook.save()` hands back a fresh snapshot each save, but the live base64 source is
        // unchanged, so the shared cache must map it to the same URL without re-uploading.
        await uploadNewDrawingImages(
            makeWorkbook({ resources: [drawingResource({ a: { imageSourceType: "BASE64", source } })] }), new Set(), cache, countingUpload);
        const second = makeWorkbook({ resources: [drawingResource({ a: { imageSourceType: "BASE64", source } })] });
        await uploadNewDrawingImages(second, new Set(), cache, countingUpload);

        expect(count).toBe(1);
        expect(readDrawing(second).a.source).toBe("api/attachments/cached/image/image.jpeg");
    });

    it("leaves an image as base64 when its upload fails (returns null)", async () => {
        const source = "data:image/png;base64,DDDD";
        const workbook = makeWorkbook({ resources: [drawingResource({ a: { imageSourceType: "BASE64", source } })] });

        await uploadNewDrawingImages(workbook, new Set(), new Map(), async () => null);

        expect(readDrawing(workbook).a).toEqual({ imageSourceType: "BASE64", source });

        const cells = cellDrawingWorkbook({ d1: { imageSourceType: "BASE64", source } });
        await uploadNewDrawingImages(cells, new Set(), new Map(), async () => null);
        expect(readCellDrawings(cells).d1).toEqual({ imageSourceType: "BASE64", source });
    });

    it("does nothing when there is no drawing resource", async () => {
        const workbook = makeWorkbook({});
        await uploadNewDrawingImages(workbook, new Set(), new Map(), upload("api/attachments/x/image/x.png"));
        expect(workbook.resources).toBeUndefined();
    });

    it("uploads a base64 image embedded in a cell and rewrites it in place", async () => {
        const workbook = cellDrawingWorkbook({
            d1: { imageSourceType: "BASE64", source: "data:image/png;base64,EEEE" },
            // An already-URL cell image must be left alone.
            d2: { imageSourceType: "URL", source: "api/attachments/existing/image/existing.png" }
        });

        const uploaded: string[] = [];
        await uploadNewDrawingImages(workbook, new Set(), new Map(), async (source) => {
            uploaded.push(source);
            return "api/attachments/cell1/image/image.png";
        });

        expect(uploaded).toEqual([ "data:image/png;base64,EEEE" ]);
        const drawings = readCellDrawings(workbook);
        expect(drawings.d1).toEqual({ imageSourceType: "URL", source: "api/attachments/cell1/image/image.png" });
        expect(drawings.d2.source).toBe("api/attachments/existing/image/existing.png");
    });

    it("uploads cell images even when there is no floating-image drawing resource", async () => {
        // Cell drawings live directly in the workbook (not in a SHEET_DRAWING_PLUGIN resource), so a
        // workbook with only cell images and no resource must still trigger uploads.
        const workbook = cellDrawingWorkbook({ d1: { imageSourceType: "BASE64", source: "data:image/png;base64,FFFF" } });

        await uploadNewDrawingImages(workbook, new Set(), new Map(), upload("api/attachments/cell2/image/image.png"));

        expect(readCellDrawings(workbook).d1).toEqual({ imageSourceType: "URL", source: "api/attachments/cell2/image/image.png" });
    });

    it("leaves a preexisting cell image as base64, uploading nothing", async () => {
        const source = "data:image/png;base64,GGGG";
        const workbook = cellDrawingWorkbook({ d1: { imageSourceType: "BASE64", source } });

        await uploadNewDrawingImages(workbook, new Set([ source ]), new Map(), async () => {
            throw new Error("should not upload a preexisting image");
        });

        expect(readCellDrawings(workbook).d1).toEqual({ imageSourceType: "BASE64", source });
    });
});

describe("collectBase64DrawingSources", () => {
    it("returns base64 sources, ignoring URL sources and absent drawing resources", () => {
        const workbook = makeWorkbook({
            resources: [drawingResource({
                x: { imageSourceType: "BASE64", source: "data:image/png;base64,DDDD" },
                y: { imageSourceType: "URL", source: "api/attachments/z/image/z.png" }
            })]
        });

        expect(collectBase64DrawingSources(workbook)).toEqual(new Set([ "data:image/png;base64,DDDD" ]));
        expect(collectBase64DrawingSources(makeWorkbook({}))).toEqual(new Set());
    });

    it("still finds the cell images when the drawing resource cannot be parsed", () => {
        const source = "data:image/png;base64,HHHH";
        const workbook = cellDrawingWorkbook({ x: { imageSourceType: "BASE64", source } });
        workbook.resources = [ { name: "SHEET_DRAWING_PLUGIN", data: "{broken" } ];

        expect(collectBase64DrawingSources(workbook)).toEqual(new Set([ source ]));
    });

    it("includes base64 sources from cell-embedded drawings", () => {
        const workbook = cellDrawingWorkbook({
            x: { imageSourceType: "BASE64", source: "data:image/png;base64,HHHH" },
            y: { imageSourceType: "URL", source: "api/attachments/z/image/z.png" }
        });

        expect(collectBase64DrawingSources(workbook)).toEqual(new Set([ "data:image/png;base64,HHHH" ]));
    });
});
