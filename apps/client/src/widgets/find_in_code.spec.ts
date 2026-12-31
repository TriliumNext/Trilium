import VanillaCodeMirror from "@triliumnext/codemirror";
import { describe, expect, it, vi } from "vitest";

import type FindWidget from "./find";
import FindInCode, { CodeMirrorFindTarget } from "./find_in_code";

describe("FindInCode", () => {
    it("checks again once it holds the editor, before a step, a write or the focus", async () => {
        const { handler, editor, release } = setUp({ isHeld: true });

        const step = handler.findNext(1, 0, 1, { check: () => false });
        const write = handler.replaceAll("pin", { start: () => false, show: () => true });
        const close = handler.findBoxClosed(() => false);
        release();

        expect(await step).toBe(false);
        expect(await write).toEqual({ isDropped: true, result: null });
        await close;
        expect(editor.findNext).not.toHaveBeenCalled();
        expect(editor.replaceAll).not.toHaveBeenCalled();
        expect(editor.cleanSearch).toHaveBeenCalledOnce();
        expect(editor.focus).not.toHaveBeenCalled();

        expect(await handler.findNext(1, 0, 1, { check: () => true })).toBe(true);
        expect(editor.findNext).toHaveBeenCalledWith(1, 0, 1);
        await handler.findBoxClosed(() => true);
        expect(editor.focus).toHaveBeenCalledOnce();
    });

    it("turns the results stale on every edit of the document, until the bar closes", async () => {
        const { handler, editor, parent } = setUp();
        expect(await handler.performFind("needle", false, false))
            .toEqual({ totalFound: 2, currentFound: 1 });

        editor.emitUpdate(false);
        expect(parent.invalidateResults).not.toHaveBeenCalled();
        editor.emitUpdate(true);
        expect(parent.invalidateResults).toHaveBeenCalledExactlyOnceWith("content");

        await handler.findBoxClosed(() => true);
        editor.emitUpdate(true);
        expect(parent.invalidateResults).toHaveBeenCalledOnce();
        expect(editor.listeners.size).toBe(0);
    });

    it("awaits a search after a write, with the write's check; returns its result", async () => {
        const { handler, editor } = setUp();
        await handler.performFind("needle", true, false);
        const show = vi.fn(() => true);

        expect(await handler.replaceAll("pin", { start: () => true, show })).toEqual({
            isDropped: false, result: { totalFound: 2, currentFound: 1 }
        });
        expect(editor.replaceAll).toHaveBeenCalledWith("pin");
        expect(editor.performFind).toHaveBeenLastCalledWith("needle", true, false, true, show);

        show.mockReturnValue(false);
        expect(await handler.replace("pin", { start: () => true, show })).toEqual({
            isDropped: false, result: null
        });
        // Nor does an overtaken search have a result, or an overtaken write reach the editor.
        expect(await handler.performFind("needle", true, false,
            vi.fn().mockReturnValueOnce(true).mockReturnValue(false))).toBeNull();
        editor.performFind.mockClear();
        editor.replace.mockClear();
        expect(await handler.replace("pin", { start: () => false, show }))
            .toEqual({ isDropped: true, result: null });
        expect(editor.replace).not.toHaveBeenCalled();
        // A search whose check fails once its editor arrives runs nothing in it.
        expect(await handler.performFind("needle", false, false, () => false)).toBeNull();
        expect(editor.performFind).not.toHaveBeenCalled();
    });

    it("finds nothing without an editor, as before the note shows one", async () => {
        const handler = new FindInCode({
            noteContext: { getCodeEditor: async () => null }, invalidateResults: vi.fn()
        } as unknown as FindWidget);
        expect(await handler.performFind("needle", false, false))
            .toEqual({ totalFound: 0, currentFound: 0 });
        expect(await handler.findNext(1, 0, 1)).toBe(false);
        expect(await handler.replaceAll("pin")).toEqual({ isDropped: false, result: null });
    });
});

describe("CodeMirrorFindTarget", () => {
    it("finds nothing once its editor has left the page, as with a removed embed", async () => {
        const parent = document.body.appendChild(document.createElement("div"));
        const view = new VanillaCodeMirror({ parent });
        view.setText("needle and needle");
        const target = new CodeMirrorFindTarget(view);
        const options = { matchCase: false, wholeWord: false };
        expect(await target.find("needle", options)).toBe(2);
        expect(target.countMatches()).toBe(2);
        expect(target.getMatchTargets()).toHaveLength(2);

        parent.remove();
        const findNext = vi.spyOn(view, "findNext");
        const cleanSearch = vi.spyOn(view, "cleanSearch");
        target.highlight(1);
        expect(findNext).not.toHaveBeenCalled();
        expect(target.countMatches()).toBe(0);
        expect(target.getMatchTargets()).toEqual([]);
        expect(await target.replaceAll("pin")).toBe(0);
        expect(view.getText()).toBe("needle and needle");
        expect(await target.find("needle", options)).toBe(0);
        expect(target.close(1)).toBeNull();
        expect(cleanSearch).not.toHaveBeenCalled();
        view.destroy();
    });
});

function setUp({ isHeld = false } = {}) {
    const listeners = new Set<(update: { docChanged: boolean }) => void>();
    const editor = {
        listeners,
        performFind: vi.fn(async (..._args: unknown[]) => ({ totalFound: 2, currentFound: 1 })),
        findNext: vi.fn(async (..._args: unknown[]) => {}),
        replace: vi.fn(async (_text: string) => {}),
        replaceAll: vi.fn(async (_text: string) => {}),
        cleanSearch: vi.fn(),
        focus: vi.fn(),
        addUpdateListener: (listener: (update: { docChanged: boolean }) => void) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
        emitUpdate(docChanged: boolean) {
            for (const listener of listeners) listener({ docChanged });
        }
    };
    let release: () => void = () => {};
    const arrival = isHeld
        ? new Promise<void>((resolve) => {
            release = resolve;
        })
        : Promise.resolve();
    const parent = {
        noteContext: {
            getCodeEditor: async () => {
                await arrival;
                return editor as unknown as VanillaCodeMirror;
            }
        },
        invalidateResults: vi.fn()
    };
    return { handler: new FindInCode(parent as unknown as FindWidget), editor, parent, release };
}
