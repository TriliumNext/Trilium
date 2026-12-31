import { ObjectMatrix } from "@univerjs/core";
import type { FUniver } from "@univerjs/presets";
import { type ICellDataWithSpanInfo, ISheetClipboardService } from "@univerjs/sheets-ui";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import useStripPastedFontFamily, { stripPastedFontFamilies } from "./clipboard";

describe("useStripPastedFontFamily", () => {
    const STAGES = { Starting: 0, Ready: 1, Rendered: 2 };
    const host = document.createElement("div");

    afterEach(() => act(() => render(null, host)));

    it("strips the fonts of cells pasted from outside, not of those copied within Univer", () => {
        const { hooks } = mount(STAGES.Rendered);
        expect(hooks).toHaveLength(1);
        const cells = () => {
            const matrix = new ObjectMatrix<ICellDataWithSpanInfo>();
            matrix.setValue(0, 0, { v: "a", s: { ff: "Calibri", bl: 1 } });
            return matrix;
        };

        const external = cells();
        expect(hooks[0].onPasteCells(null, {}, external, {})).toEqual({ undos: [], redos: [] });
        expect(external.getValue(0, 0)?.s).toEqual({ bl: 1 });
        const internal = cells();
        hooks[0].onPasteCells(null, {}, internal, { copyId: "copy" });
        expect(internal.getValue(0, 0)?.s).toEqual({ ff: "Calibri", bl: 1 });
        // Univer runs the hooks by ascending priority, and its default one reads the matrix.
        expect(hooks[0].priority).toBeLessThan(0);
    });

    it("registers once the clipboard service is ready, and unregisters with the sheet", () => {
        const { hooks, listeners, enterStage } = mount(STAGES.Starting);
        expect(hooks).toHaveLength(0);
        enterStage(STAGES.Starting);
        expect(hooks).toHaveLength(0);
        enterStage(STAGES.Ready);
        enterStage(STAGES.Rendered);
        expect(hooks).toHaveLength(1);

        act(() => render(null, host));
        expect(hooks).toHaveLength(0);
        expect(listeners.size).toBe(0);
    });

    interface PasteHook {
        priority: number;
        onPasteCells(from: unknown, to: unknown, data: ObjectMatrix<ICellDataWithSpanInfo>,
            payload: { copyId?: string }): unknown;
    }

    function mount(stage: number) {
        const hooks: PasteHook[] = [];
        const listeners = new Set<(event: { stage: number }) => void>();
        const clipboard = {
            addClipboardHook(hook: PasteHook) {
                hooks.push(hook);
                return { dispose: () => hooks.splice(hooks.indexOf(hook), 1) };
            }
        };
        const univerAPI = {
            _injector: {
                get: (id: unknown) => id === ISheetClipboardService ? clipboard : undefined
            },
            getCurrentLifecycleStage: () => stage,
            addEvent: vi.fn((_name: string, listener: (event: { stage: number }) => void) => {
                listeners.add(listener);
                return { dispose: () => listeners.delete(listener) };
            }),
            Event: { LifeCycleChanged: "LifeCycleChanged" },
            Enum: { LifecycleStages: STAGES }
        };
        const apiRef = { current: univerAPI as unknown as FUniver };
        function Probe() {
            useStripPastedFontFamily(apiRef);
            return null;
        }
        act(() => render(h(Probe, {}), host));
        return {
            hooks, listeners,
            enterStage(next: number) {
                for (const listener of [ ...listeners ]) listener({ stage: next });
            }
        };
    }
});

describe("stripPastedFontFamilies", () => {
    it("removes the font family from cell styles and rich-text runs, keeping the rest", () => {
        const matrix = new ObjectMatrix<ICellDataWithSpanInfo>();
        matrix.setValue(0, 0, { v: "plain", s: { ff: "Aptos Narrow", fs: 11, bl: 1 } });
        matrix.setValue(0, 1, {
            v: "rich",
            s: { ff: "Calibri" },
            p: {
                id: "d",
                documentStyle: { textStyle: { ff: "Calibri", it: 1 } },
                body: {
                    dataStream: "rich\r\n",
                    textRuns: [
                        { st: 0, ed: 2, ts: { ff: "Arial", bl: 1 } },
                        { st: 2, ed: 4, ts: { ff: "Arial" } }
                    ]
                }
            }
        });
        matrix.setValue(1, 0, { v: "unstyled" });
        matrix.setValue(1, 1, { v: "style id", s: "styleId" });

        stripPastedFontFamilies(matrix);

        expect(matrix.getValue(0, 0)).toEqual({ v: "plain", s: { fs: 11, bl: 1 } });
        const rich = matrix.getValue(0, 1);
        expect(rich?.s).toEqual({});
        expect(rich?.p?.documentStyle.textStyle).toEqual({ it: 1 });
        expect(rich?.p?.body?.textRuns?.map((run) => run.ts)).toEqual([ { bl: 1 }, {} ]);
        expect(matrix.getValue(1, 0)).toEqual({ v: "unstyled" });
        expect(matrix.getValue(1, 1)).toEqual({ v: "style id", s: "styleId" });
    });
});
