// @vitest-environment jsdom
// DOMPurify needs the DOM traversal of a browser, which happy-dom lacks.
import { afterEach, describe, expect, it, vi } from "vitest";

import type NoteContext from "../components/note_context";
import type FNote from "../entities/fnote";
import { MAX_PRINTED_PAGES, printPluginDocument } from "./plugin_document_print";

const { triggerCommand, electron } = vi.hoisted(() => ({ triggerCommand: vi.fn(), electron: { value: false } }));
vi.mock("../components/app_context", () => ({ default: { triggerCommand } }));
vi.mock("../services/utils", () => ({ isElectron: () => electron.value }));

const note = { noteId: "diagram", getRelationTargets: async () => [] } as unknown as FNote;
const noteContext = { notePath: "root/diagram" } as NoteContext;
const pageSize = { width: 816, height: 1056 };

describe("printPluginDocument", () => {
    afterEach(() => {
        electron.value = false;
        triggerCommand.mockClear();
        document.body.replaceChildren();
        document.body.className = "";
    });

    it("prints the sanitized pages through the browser's print dialog, on paper of their size, and removes them afterwards", async () => {
        (document as unknown as { fonts: object }).fonts = { ready: Promise.resolve() };
        const print = vi.fn();
        window.print = print;

        await printPluginDocument(note, noteContext, {
            pages: [ `<div style="width: 100%"><svg viewBox="0 0 10 10"><rect width="5" height="5"></rect></svg></div>`, `<p onclick="a()">Two</p><script>b()</script>` ],
            pageSize
        });

        expect(print).toHaveBeenCalledOnce();
        const target = document.querySelector<HTMLElement>("body.print-live > .plugin-printed-document.print-live-target");
        expect(target?.style.getPropertyValue("--printed-page-width")).toBe("816px");
        expect(target?.style.getPropertyValue("--printed-page-height")).toBe("1056px");
        expect(target?.querySelector("style")?.textContent).toBe("@page { size: 816px 1056px; margin: 0; }");
        const pages = target?.querySelectorAll(".plugin-printed-page") ?? [];
        expect(pages).toHaveLength(2);
        expect(pages[0].querySelector("svg rect")).not.toBeNull();
        expect(pages[1].innerHTML).toBe("<p>Two</p>");

        window.dispatchEvent(new Event("afterprint"));
        expect(document.querySelector(".plugin-printed-document")).toBeNull();
        expect(document.body.classList.contains("print-live")).toBe(false);
        expect(triggerCommand).not.toHaveBeenCalled();
    });

    it("prints through the print preview on Electron, on pages of the document's size", async () => {
        electron.value = true;
        await printPluginDocument(note, noteContext, { pages: [ "<p>One</p>" ], pageSize });

        const target = document.querySelector(".plugin-printed-document");
        expect(target?.textContent).toBe("@page { size: 816px 1056px; margin: 0; }One");
        expect(triggerCommand).toHaveBeenCalledWith("showPrintPreview", {
            note, notePath: "root/diagram", liveTarget: target, documentPageSize: pageSize
        });
    });

    it("refuses a document without pages, with too many, or with a page size out of range", async () => {
        const refused = [
            { pages: [], pageSize },
            { pages: Array.from({ length: MAX_PRINTED_PAGES + 1 }, () => "<p></p>"), pageSize },
            { pages: [ 1 ] as unknown as string[], pageSize },
            { pages: [ "<p></p>" ], pageSize: { width: 0, height: 1056 } },
            { pages: [ "<p></p>" ], pageSize: { width: 816, height: Number.NaN } },
            { pages: [ "<p></p>" ], pageSize: { width: 816, height: 100_000 } },
            { pages: [ "<p></p>" ] } as unknown as { pages: string[], pageSize: typeof pageSize }
        ];
        for (const printed of refused) {
            await expect(printPluginDocument(note, noteContext, printed)).rejects.toThrow(/^A printed document needs/);
        }
        expect(document.querySelector(".plugin-printed-document")).toBeNull();
    });
});
