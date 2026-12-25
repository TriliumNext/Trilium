import type { ComponentChild } from "preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
    toast: { showPersistent: vi.fn(), closePersistent: vi.fn() },
    info: vi.fn(),
    triggerCommand: vi.fn(),
    endLivePrint: vi.fn(),
    printLiveInBrowser: vi.fn(async () => {})
}));

vi.mock("../components/app_context", () => ({ default: { triggerCommand: h.triggerCommand } }));
vi.mock("../services/dialog", () => ({ default: { info: h.info } }));
vi.mock("../services/i18n", () => ({
    t: (key: string, values?: { count: number }) => (values ? `${key}:${values.count}` : key)
}));
vi.mock("../services/live_print", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../services/live_print")>()),
    endLivePrint: h.endLivePrint,
    printLiveInBrowser: h.printLiveInBrowser
}));
vi.mock("../services/toast.js", () => ({ default: h.toast }));
vi.mock("./react/NoteList", () => ({
    NoteListWithLinks: ({ noteIds }: { noteIds: string[] }) => <ul>{noteIds.join()}</ul>
}));

import type NoteContext from "../components/note_context";
import type { PrintReport } from "../print";
import type { ToastOptions } from "../services/toast";
import { buildNote } from "../test/easy-froca";
import { renderInto } from "../test/render";
import { finishElectronPrint, printNote, showPrintToast } from "./NoteDetailPrint";

const noteContext = { notePath: "root/n1" } as unknown as NoteContext;

beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    vi.spyOn(console, "debug").mockImplementation(() => {});
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    Reflect.deleteProperty(window, "electronApi");
    document.body.replaceChildren();
});

describe("printNote", () => {
    const note = buildNote({ id: "n1", title: "Note", type: "text" });

    it("opens the print preview on desktop, with the element of a render note", () => {
        Object.assign(window, { electronApi: {} });
        const { detail, target } = renderNoteDetail();

        printNote(note, noteContext, detail, "editableText", "pdf");
        expect(h.triggerCommand).toHaveBeenLastCalledWith("showPrintPreview", {
            note, notePath: "root/n1", liveTarget: undefined, destination: "pdf"
        });
        printNote(note, noteContext, detail, "render");
        expect(h.triggerCommand).toHaveBeenLastCalledWith("showPrintPreview", {
            note, notePath: "root/n1", liveTarget: target, destination: undefined
        });
        expect(h.toast.showPersistent).not.toHaveBeenCalled();
    });

    it("prints a render note from the screen in a browser", () => {
        const { detail, target } = renderNoteDetail();
        const createElement = vi.spyOn(document, "createElement");
        printNote(note, noteContext, detail, "render");
        expect(h.printLiveInBrowser).toHaveBeenCalledExactlyOnceWith(note, target);
        expect(createElement).not.toHaveBeenCalled();
        expect(h.triggerCommand).not.toHaveBeenCalled();
    });

    it("prints any other note from the print page, showing its progress", () => {
        const { frame, page } = openPrintPage();
        expect(frame.src).toBe("?print#root/n1");
        expect(document.body.contains(frame)).toBe(true);
        expect(lastToast()).toMatchObject({ id: "printing", progress: 0 });

        frame.onload?.(new Event("load"));
        page.dispatchEvent(new CustomEvent("note-load-progress", { detail: { progress: 40 } }));
        expect(lastToast()).toMatchObject({ id: "printing", progress: 40 });
        expect(page.print).not.toHaveBeenCalled();

        ready(page, { type: "single-note" });
        expect(page.print).toHaveBeenCalledOnce();
        expect(h.toast.closePersistent).toHaveBeenCalledExactlyOnceWith("printing");
        expect(document.body.contains(frame)).toBe(false);
    });

    it("does not print a page that failed, and says why", () => {
        const { frame, page } = openPrintPage();
        frame.onload?.(new Event("load"));
        ready(page, { type: "error", message: "No such note" });

        expect(page.print).not.toHaveBeenCalled();
        expect(document.body.contains(frame)).toBe(false);
        expect(lastToast()).toMatchObject({
            id: "print-error", message: "No such note", buttons: undefined
        });
    });

    it("gives up on a frame without a window", () => {
        const { frame } = openPrintPage(false);
        frame.onload?.(new Event("load"));
        expect(document.body.contains(frame)).toBe(false);
        expect(h.toast.closePersistent).toHaveBeenCalledExactlyOnceWith("printing");
    });

    it("logs the errors of the page, and a page that never reports", () => {
        const error = vi.spyOn(console, "error").mockImplementation(() => {});
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        const silent = openPrintPage();
        silent.frame.onload?.(new Event("load"));
        const uncaught = new Error("uncaught");
        silent.page.dispatchEvent(Object.assign(new Event("error"), { error: uncaught }));
        // An error of a script of another origin comes without its object.
        silent.page.dispatchEvent(
            Object.assign(new Event("error"), { error: null, message: "Script error." }));
        silent.page.dispatchEvent(
            Object.assign(new Event("unhandledrejection"), { reason: "rejected" })
        );
        expect(error.mock.calls.map((args) => args[1])).toEqual([
            uncaught, "Script error.", "rejected"
        ]);

        vi.advanceTimersByTime(19_999);
        expect(warn).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1);
        expect(warn).toHaveBeenCalledExactlyOnceWith(
            expect.any(String), { src: "?print#root/n1", noteType: "text" });

        const reporting = openPrintPage();
        reporting.frame.onload?.(new Event("load"));
        ready(reporting.page, { type: "single-note" });
        vi.advanceTimersByTime(20_000);
        expect(warn).toHaveBeenCalledOnce();
    });

    /** Prints in a browser through a stand-in for the hidden frame, which loads nothing. */
    function openPrintPage(hasWindow = true) {
        const page = Object.assign(new EventTarget(), {
            print: vi.fn(),
            document: { body: { dataset: { noteType: "text" } } }
        });
        const frame = Object.assign(document.createElement("div"), {
            src: "", contentWindow: hasWindow ? page : null
        }) as unknown as HTMLIFrameElement;
        const createElement = vi.spyOn(document, "createElement").mockReturnValueOnce(frame);
        printNote(note, noteContext, null, "editableText");
        expect(createElement).toHaveBeenCalledExactlyOnceWith("iframe");
        createElement.mockRestore();
        return { frame, page };
    }
});

describe("the outcome of a print", () => {
    it("ends a live print on desktop, and stays quiet about a success", () => {
        finishElectronPrint({ type: "single-note" }, undefined);
        expect(h.endLivePrint).not.toHaveBeenCalled();
        finishElectronPrint({ type: "collection", ignoredNoteIds: [] }, 0);
        expect(h.endLivePrint).toHaveBeenCalledExactlyOnceWith(0);
        expect(h.toast.closePersistent.mock.calls).toEqual([ [ "printing" ], [ "printing" ] ]);
        expect(h.toast.showPersistent).not.toHaveBeenCalled();
    });

    it("names what is being made", () => {
        showPrintToast("printing");
        expect(lastToast()).toMatchObject({ message: "note_detail.printing", progress: 0 });
        showPrintToast("exporting_pdf", 70);
        expect(lastToast()).toMatchObject({ message: "note_detail.printing_pdf", progress: 70 });
    });

    it("lists the notes that a collection left out, on request", () => {
        finishElectronPrint({ type: "collection", ignoredNoteIds: [ "a", "b" ] }, undefined);
        expect(lastToast()).toMatchObject({
            id: "print-report", message: "note_detail.print_report_collection_content:2"
        });
        expect(openDetails().querySelector("ul")?.textContent).toBe("a,b");
    });

    it("shows the stack of a failure, on request", () => {
        finishElectronPrint({ type: "error", message: "Broken", stack: "at x" }, undefined);
        expect(lastToast()).toMatchObject({ id: "print-error", message: "Broken" });
        const details = openDetails();
        expect(details.querySelector("p")?.textContent).toBe("Broken");
        expect(details.querySelector("pre")?.textContent).toBe("at x");
    });

    /** Presses the button of the last toast, and renders the dialog it opens. */
    function openDetails() {
        const dismissToast = vi.fn();
        lastToast()?.buttons?.[0].onClick({ dismissToast });
        expect(dismissToast).toHaveBeenCalledOnce();
        expect(h.info).toHaveBeenCalledOnce();
        return renderInto(h.info.mock.lastCall?.[0] as ComponentChild);
    }
});

function renderNoteDetail() {
    const detail = document.createElement("div");
    const target = document.createElement("div");
    target.className = "note-detail-render-content";
    detail.append(target);
    return { detail, target };
}

function ready(page: EventTarget, report: PrintReport) {
    page.dispatchEvent(new CustomEvent("note-ready", { detail: report }));
}

function lastToast() {
    return h.toast.showPersistent.mock.lastCall?.[0] as ToastOptions | undefined;
}
