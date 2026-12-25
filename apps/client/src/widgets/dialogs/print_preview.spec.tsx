import type { ComponentChildren } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import Component from "../../components/component";
import { endLivePrint } from "../../services/live_print";
import server from "../../services/server";
import { buildNote } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import { ParentComponent } from "../react/react_utils";
import PrintPreviewDialog from "./print_preview";

vi.mock("../../services/i18n", () => ({ t: (key: string) => key }));
vi.mock("../react/Dropdown", () => ({
    default: ({ children, text }: { children: ComponentChildren; text: ComponentChildren }) => (
        <div className="menu-stub"><span className="menu-stub-text">{text}</span>{children}</div>
    )
}));
vi.mock("../type_widgets/file/PdfViewer", () => ({
    default: ({ pdfUrl }: { pdfUrl: string }) => <div className="pdf-viewer-mock" data-url={pdfUrl} />
}));

type PreviewResult = { buffer?: Uint8Array; error?: string; requestId?: number };

const printing = {
    getPrinters: vi.fn(async () => []),
    exportAsPdfPreview: vi.fn(),
    onExportAsPdfPreviewResult: vi.fn(),
    removeExportAsPdfPreviewResultListener: vi.fn(),
    savePdf: vi.fn(),
    printFromPreview: vi.fn()
};

/** Delivers a result to the listener the dialog registered, as the main process would. */
function deliver(result: PreviewResult) {
    const listener = printing.onExportAsPdfPreviewResult.mock.calls.at(-1)?.[0] as ((r: PreviewResult) => void) | undefined;
    if (!listener) throw new Error("the dialog registered no result listener");
    act(() => listener(result));
}

function requestIds(): unknown[] {
    return printing.exportAsPdfPreview.mock.calls.map(([ opts ]) => (opts as { requestId?: number }).requestId);
}

describe("the settings of PrintPreviewDialog", () => {
    beforeEach(() => {
        document.body.innerHTML = "";
        for (const fn of Object.values(printing)) fn.mockClear();
        Object.assign(window, { electronApi: { printing } });
        URL.createObjectURL = vi.fn(() => "blob:preview");
        URL.revokeObjectURL = vi.fn();
    });

    afterEach(() => {
        Reflect.deleteProperty(window, "electronApi");
        vi.restoreAllMocks();
    });

    it("reads the paper from the labels of the note", async () => {
        await openPreview({
            "#printLandscape": "", "#printPageSize": "A4", "#printScale": "1.5",
            "#printMargins": "5,6,7,8"
        });
        expect(printing.exportAsPdfPreview)
            .toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
                landscape: true, pageSize: "A4", scale: 1.5, margins: "5,6,7,8", pageRanges: ""
            }));
        expect(marginFields().map((field) => [ field.title, field.value ])).toEqual([
            [ "print_preview.margin_top", "5" ], [ "print_preview.margin_left", "8" ],
            [ "print_preview.margin_right", "6" ], [ "print_preview.margin_bottom", "7" ]
        ]);

        // Values that make no sense give the defaults.
        await openPreview({ "#printScale": "big", "#printMargins": "1,2,x,4" });
        expect(printing.exportAsPdfPreview).toHaveBeenLastCalledWith(expect.objectContaining({
            landscape: false, pageSize: "Letter", scale: 1
        }));
        expect(marginFields()).toEqual([]);
    });

    it("writes each change of the paper to the labels of the note", async () => {
        const { note } = await openPreview({ "#printMargins": "5,6,7,8" });
        deliver({ requestId: requestIds().at(-1) as number, buffer: new Uint8Array([ 1 ]) });
        const put = vi.spyOn(server, "put").mockResolvedValue(undefined);
        const written = () => put.mock.calls.splice(0).map(([ url, attribute ]) => {
            const { name, value } = attribute as { name: string; value: string };
            return [ url, name, value ];
        });
        const url = `notes/${note.noteId}/set-attribute`;

        const [ portrait, landscape ] =
            document.querySelectorAll<HTMLElement>(".print-preview-orientation button");
        expect(portrait.classList.contains("active")).toBe(true);
        await act(async () => landscape.click());
        expect(written()).toEqual([ [ url, "printLandscape", "" ] ]);

        await change("select[name='pageSize']", "A5");
        await change("select[name='margins']", "none");
        expect(written())
            .toEqual([ [ url, "printPageSize", "A5" ], [ url, "printMargins", "none" ] ]);

        await change("input[type='range']", "1.3");
        await change("input[type='range']", "1.2000000000000002");
        expect(written()).toEqual([ [ url, "printScale", "1.3" ], [ url, "printScale", "1.2" ] ]);

        // The order of a side in the label is not that of its field.
        const [ , left ] = marginFields();
        await type(left, "20");
        await type(left, "500");
        expect(written())
            .toEqual([ [ url, "printMargins", "5,6,7,20" ], [ url, "printMargins", "5,6,7,100" ] ]);
        await type(left, "-5");
        expect(written()).toEqual([ [ url, "printMargins", "5,6,7,0" ] ]);
        await type(left, "12");
        await type(left, "");
        expect(written())
            .toEqual([ [ url, "printMargins", "5,6,7,12" ], [ url, "printMargins", "5,6,7,0" ] ]);
    });

    it("replaces the preview with that of the new paper", async () => {
        vi.mocked(URL.createObjectURL)
            .mockReturnValueOnce("blob:first").mockReturnValueOnce("blob:second");
        await openPreview({});
        vi.spyOn(server, "put").mockResolvedValue(undefined);
        const shown = () => element(".pdf-viewer-mock").dataset.url;
        deliver({ requestId: requestIds().at(-1) as number, buffer: new Uint8Array([ 1 ]) });
        expect(shown()).toBe("blob:first");
        expect(URL.revokeObjectURL).not.toHaveBeenCalled();
        vi.useFakeTimers();
        try {
            await change("select[name='pageSize']", "A5");
            await act(async () => {
                await vi.advanceTimersByTimeAsync(800);
            });
        } finally {
            vi.useRealTimers();
        }
        deliver({ requestId: requestIds().at(-1) as number, buffer: new Uint8Array([ 2 ]) });
        expect(shown()).toBe("blob:second");
        expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith("blob:first");
    });

    it("starts the system dialog on the printer picked", async () => {
        printing.getPrinters.mockResolvedValueOnce([ {
            name: "office", displayName: "Office", description: "", location: "", isDefault: true
        } ] as never);
        await openPreview({});
        await vi.waitFor(() => {
            expect(element(".menu-stub-text").textContent?.trim()).toBe("Office");
        });
        deliver({ requestId: requestIds().at(-1) as number, buffer: new Uint8Array([ 1 ]) });
        act(() => element(".modal-footer a").click());
        expect(printing.printFromPreview).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({ deviceName: "office", silent: false }));
    });

    it("keeps the preview while the page ranges are not valid", async () => {
        await openPreview({});
        vi.useFakeTimers();
        try {
            const field = element<HTMLInputElement>(".print-preview-page-ranges");
            for (const invalid of [ "1-", "a", "1,,2" ]) {
                await type(field, invalid);
                expect(field.classList.contains("is-invalid")).toBe(true);
            }
            await vi.advanceTimersByTimeAsync(2000);
            expect(printing.exportAsPdfPreview).toHaveBeenCalledOnce();

            await type(field, " 1-5, 8, 11 - 13 ");
            expect(field.classList.contains("is-invalid")).toBe(false);
            await vi.advanceTimersByTimeAsync(799);
            expect(printing.exportAsPdfPreview).toHaveBeenCalledOnce();
            await vi.advanceTimersByTimeAsync(1);
            expect(printing.exportAsPdfPreview).toHaveBeenCalledTimes(2);
            expect(printing.exportAsPdfPreview).toHaveBeenLastCalledWith(
                expect.objectContaining({ pageRanges: "1-5, 8, 11 - 13" }));
        } finally {
            vi.useRealTimers();
        }
    });

    it("keeps to its note when it is asked for again while open", async () => {
        const { host } = await openPreview({ title: "First" });
        const other = buildNote({ title: "Second" });
        await act(async () => {
            await host.handleEvent("showPrintPreview", { note: other, notePath: "root/other" });
        });
        deliver({ requestId: requestIds().at(-1) as number, buffer: new Uint8Array([ 1 ]) });
        act(() => primaryButton().click());
        expect(printing.savePdf)
            .toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title: "First" }));
    });

    it("saves the PDF shown under the title of the note, and closes", async () => {
        const { host } = await openPreview({ title: "Report" });
        const buffer = new Uint8Array([ 1, 2 ]);
        expect(primaryButton().disabled).toBe(true);
        // The system dialog waits for the preview too.
        act(() => element(".modal-footer a").click());
        expect(printing.printFromPreview).not.toHaveBeenCalled();

        deliver({ requestId: requestIds().at(-1) as number, buffer });
        expect(primaryButton().disabled).toBe(false);
        act(() => primaryButton().click());
        expect(printing.savePdf).toHaveBeenCalledExactlyOnceWith({ title: "Report", buffer });
        expect(printing.printFromPreview).not.toHaveBeenCalled();
        expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith("blob:preview");

        // The dialog opened again asks for its preview at once, as the first time.
        const next = buildNote({ title: "Next" });
        const requests = requestIds().length;
        vi.useFakeTimers();
        try {
            await act(async () => {
                await host.handleEvent("showPrintPreview", {
                    note: next, notePath: `root/${next.noteId}`
                });
            });
            await act(async () => { await vi.advanceTimersByTimeAsync(1); });
            expect(requestIds()).toHaveLength(requests + 1);
        } finally {
            vi.useRealTimers();
        }
    });

    it("shows why the preview failed, in place of the previous one", async () => {
        await openPreview({});
        const requestId = requestIds().at(-1) as number;
        deliver({ requestId, buffer: new Uint8Array([ 1 ]) });
        expect(document.querySelector(".pdf-viewer-mock")).not.toBeNull();

        deliver({ requestId, error: "Out of paper" });
        expect(element(".print-preview-pane .no-items").textContent).toContain("Out of paper");
        expect(document.querySelector(".pdf-viewer-mock")).toBeNull();
        expect(document.querySelector(".print-preview-loading-overlay")).toBeNull();
        expect(primaryButton().disabled).toBe(true);
        expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:preview");

        // The next preview takes the place of the error.
        deliver({ requestId, buffer: new Uint8Array([ 2 ]) });
        expect(document.querySelector(".print-preview-pane .no-items")).toBeNull();
        expect(document.querySelector(".pdf-viewer-mock")).not.toBeNull();
        expect(primaryButton().disabled).toBe(false);
    });

    it("prints on the printer picked from the described ones", async () => {
        printing.getPrinters.mockResolvedValueOnce([
            {
                name: "office", displayName: "Office", description: "Laser", location: "Floor 2",
                isDefault: true
            },
            {
                name: "home", displayName: "", description: "Inkjet", location: "",
                isDefault: false
            },
            { name: "bare", displayName: "Bare", description: "", location: "", isDefault: false }
        ] as never);
        await openPreview({ "#printPageSize": "A4" });
        await vi.waitFor(() => {
            expect(element(".menu-stub-text").textContent?.trim()).toBe("Office");
        });
        const items = [ ...document.querySelectorAll<HTMLElement>(".menu-stub .dropdown-item") ];
        expect(items.map((item) => item.querySelector(".description")?.textContent)).toEqual([
            undefined, "print_preview.destination_default · Floor 2", "Inkjet", undefined
        ]);
        await act(async () => items[2].click());
        expect(element(".menu-stub-text").textContent?.trim()).toBe("home");

        // A printer does not need the preview to succeed.
        deliver({ requestId: requestIds().at(-1) as number, error: "No preview" });
        act(() => primaryButton().click());
        expect(printing.savePdf).not.toHaveBeenCalled();
        expect(printing.printFromPreview).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
            deviceName: "home", silent: true, pageSize: "A4", landscape: false, margins: "default"
        }));
    });

    async function openPreview(fields: Partial<Parameters<typeof buildNote>[0]>) {
        const note = buildNote({ title: "Print me", ...fields });
        const host = new Component();
        document.body.innerHTML = "";
        renderInto(
            <ParentComponent.Provider value={host}><PrintPreviewDialog /></ParentComponent.Provider>
        );
        const requests = printing.exportAsPdfPreview.mock.calls.length;
        await act(async () => {
            await host.handleEvent("showPrintPreview", { note, notePath: `root/${note.noteId}` });
        });
        await vi.waitFor(() => {
            expect(printing.exportAsPdfPreview.mock.calls.length).toBeGreaterThan(requests);
        });
        return { host, note };
    }

    function element<T extends HTMLElement>(selector: string) {
        const found = document.querySelector<T>(`.print-preview-dialog ${selector}`);
        if (!found) throw new Error(`The dialog has no ${selector}.`);
        return found;
    }

    function primaryButton() {
        return element<HTMLButtonElement>(".modal-footer .btn-primary");
    }

    function marginFields() {
        return [ ...document.querySelectorAll<HTMLInputElement>(".margin-editor input") ];
    }

    async function change(selector: string, value: string) {
        const field = element<HTMLInputElement | HTMLSelectElement>(selector);
        field.value = value;
        await act(async () => {
            field.dispatchEvent(
                new Event(field.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
        });
    }

    async function type(field: HTMLInputElement, value: string) {
        field.value = value;
        await act(async () => {
            field.dispatchEvent(new Event("input", { bubbles: true }));
        });
    }
});

describe("PrintPreviewDialog", () => {
    let urlCount = 0;

    beforeEach(() => {
        document.body.innerHTML = "";
        for (const fn of Object.values(printing)) fn.mockClear();
        (window as any).electronApi = { printing };
        URL.createObjectURL = vi.fn(() => `blob:preview-${++urlCount}`);
        URL.revokeObjectURL = vi.fn();
        // happy-dom has no FontFaceSet, which a live print waits on.
        (document as any).fonts = { ready: Promise.resolve() };
    });

    afterEach(() => {
        delete (window as any).electronApi;
    });

    it("ignores the result of a request a newer one has superseded", async () => {
        const note = buildNote({ id: "print-me", title: "Print me" });
        const host = new Component();
        renderInto(
            <ParentComponent.Provider value={host}>
                <PrintPreviewDialog />
            </ParentComponent.Provider>
        );
        await act(async () => {
            await host.handleEvent("showPrintPreview", { note, notePath: "root/print-me" });
        });
        await vi.waitFor(() => expect(printing.exportAsPdfPreview).toHaveBeenCalledTimes(1));

        // A settings change while the first render is still running starts a second one.
        const pageRanges = document.querySelector<HTMLInputElement>(".print-preview-page-ranges");
        expect(pageRanges).toBeTruthy();
        act(() => {
            if (!pageRanges) return;
            pageRanges.value = "1";
            pageRanges.dispatchEvent(new Event("input", { bubbles: true }));
        });
        await vi.waitFor(() => expect(printing.exportAsPdfPreview).toHaveBeenCalledTimes(2), { timeout: 2000 });
        const [ firstId, secondId ] = requestIds();
        expect(firstId).not.toBe(secondId);

        deliver({ requestId: secondId as number, buffer: new Uint8Array([ 1 ]) });
        const viewer = () => document.querySelector(".pdf-viewer-mock");
        expect(viewer()?.getAttribute("data-url")).toBe(`blob:preview-${urlCount}`);
        const currentUrl = viewer()?.getAttribute("data-url");

        // The first request finishing late, with an error or a PDF, changes nothing.
        deliver({ requestId: firstId as number, error: "stale failure" });
        expect(document.querySelector(".print-preview-pane .no-items")).toBeNull();
        expect(viewer()?.getAttribute("data-url")).toBe(currentUrl);

        deliver({ requestId: firstId as number, buffer: new Uint8Array([ 2 ]) });
        expect(viewer()?.getAttribute("data-url")).toBe(currentUrl);
    });

    it("prints a live target from the window, keeping it prepared until the print is done", async () => {
        const note = buildNote({ id: "print-live", title: "Live", type: "render" });
        const host = new Component();
        renderInto(
            <ParentComponent.Provider value={host}>
                <PrintPreviewDialog />
            </ParentComponent.Provider>
        );
        const show = async () => {
            const liveTarget = document.createElement("div");
            document.body.appendChild(liveTarget);
            await act(async () => {
                await host.handleEvent("showPrintPreview", { note, notePath: "root/print-live", liveTarget });
            });
            await vi.waitFor(() => expect(printing.exportAsPdfPreview).toHaveBeenCalled());
            return liveTarget;
        };
        const close = () => {
            const closeButton = document.querySelector<HTMLButtonElement>(".print-preview-dialog .btn-close");
            expect(closeButton).toBeTruthy();
            act(() => closeButton?.click());
        };

        // Closing without printing restores the window.
        const cancelled = await show();
        expect(cancelled.classList.contains("print-live-target")).toBe(true);
        expect(printing.exportAsPdfPreview).toHaveBeenCalledWith(expect.objectContaining({ liveJobId: expect.any(Number) }));
        close();
        await vi.waitFor(() => expect(cancelled.classList.contains("print-live-target")).toBe(false));

        // Printing leaves it prepared: `print-done` from the main process ends it.
        printing.exportAsPdfPreview.mockClear();
        const printed = await show();
        deliver({ requestId: requestIds().at(-1) as number, buffer: new Uint8Array([ 1 ]) });
        const systemPrint = document.querySelector<HTMLAnchorElement>(".print-preview-dialog .modal-footer a");
        expect(systemPrint).toBeTruthy();
        act(() => systemPrint?.click());
        expect(printing.printFromPreview).toHaveBeenCalledWith(expect.objectContaining({ liveJobId: expect.any(Number), silent: false }));
        await vi.waitFor(() => expect(document.querySelector(".print-preview-dialog.show")).toBeNull());
        expect(printed.classList.contains("print-live-target")).toBe(true);

        // The main process echoes the job with `print-done`, which ends exactly this live print.
        const { liveJobId } = printing.printFromPreview.mock.calls[0]?.[0] as { liveJobId: number };
        endLivePrint(liveJobId);
        expect(printed.classList.contains("print-live-target")).toBe(false);
    });

    it("prints a presentation one slide per page, offering only the paper size of a printer", async () => {
        // A dialog of its own for each note, as happy-dom does not show the sidebar of a reopened one.
        const show = async (noteId: string, viewType: string) => {
            document.body.innerHTML = "";
            printing.exportAsPdfPreview.mockClear();
            const host = new Component();
            renderInto(
                <ParentComponent.Provider value={host}>
                    <PrintPreviewDialog />
                </ParentComponent.Provider>
            );
            const note = buildNote({ id: noteId, title: noteId, type: "book", "#viewType": viewType });
            await act(async () => {
                await host.handleEvent("showPrintPreview", { note, notePath: `root/${noteId}` });
            });
            await vi.waitFor(() => expect(printing.exportAsPdfPreview).toHaveBeenCalled());
        };

        const pageSizeSelect = () => document.querySelector("select[name='pageSize']");

        await show("print-grid", "grid");
        expect(printing.exportAsPdfPreview).toHaveBeenCalledWith(expect.objectContaining({ documentPageSize: undefined }));
        expect(document.querySelector(".print-preview-orientation")).not.toBeNull();
        expect(pageSizeSelect()).not.toBeNull();

        await show("print-slides", "presentation");
        const slidePage = { width: 1331, height: 748 };
        expect(printing.exportAsPdfPreview).toHaveBeenCalledWith(expect.objectContaining({ documentPageSize: slidePage }));
        expect(document.querySelector(".print-preview-orientation")).toBeNull();
        expect(document.querySelector(".print-preview-page-ranges")).not.toBeNull();
        expect(pageSizeSelect()).toBeNull();

        deliver({ requestId: requestIds().at(-1) as number, buffer: new Uint8Array([ 1 ]) });
        const systemPrint = document.querySelector<HTMLAnchorElement>(".print-preview-dialog .modal-footer a");
        expect(systemPrint).toBeTruthy();
        act(() => systemPrint?.click());
        expect(printing.printFromPreview).toHaveBeenCalledWith(expect.objectContaining({ documentPageSize: slidePage }));

        // With a printer as the destination, the slides are fitted to its paper.
        printing.getPrinters.mockResolvedValueOnce([ { name: "Office", isDefault: true } ] as never);
        await show("print-slides-on-paper", "presentation");
        await vi.waitFor(() => expect(pageSizeSelect()).not.toBeNull());
        expect(document.querySelector(".print-preview-orientation")).toBeNull();
    });

    it("selects the default printer, or Save as PDF when the export asked for a PDF", async () => {
        const show = async (noteId: string, destination?: "pdf") => {
            document.body.innerHTML = "";
            printing.getPrinters.mockResolvedValueOnce([ { name: "Office", isDefault: true } ] as never);
            const host = new Component();
            renderInto(
                <ParentComponent.Provider value={host}>
                    <PrintPreviewDialog />
                </ParentComponent.Provider>
            );
            const note = buildNote({ id: noteId, title: noteId });
            await act(async () => {
                await host.handleEvent("showPrintPreview", { note, notePath: `root/${noteId}`, destination });
            });
            await vi.waitFor(() => expect(printing.getPrinters).toHaveBeenCalled());
            printing.getPrinters.mockClear();
            await act(async () => { await Promise.resolve(); });
        };
        const primaryAction = () => document.querySelector(".print-preview-dialog .modal-footer .btn-primary")?.textContent;

        await show("print-to-printer");
        await vi.waitFor(() => expect(primaryAction()).toContain("print_preview.print"));

        await show("print-to-pdf", "pdf");
        expect(primaryAction()).toContain("print_preview.export_pdf");
    });

    it("prints a handwriting note on pages of its own size, without the paper options", async () => {
        const show = async (noteId: string, mime: string, content: string) => {
            document.body.innerHTML = "";
            printing.exportAsPdfPreview.mockClear();
            const host = new Component();
            renderInto(
                <ParentComponent.Provider value={host}>
                    <PrintPreviewDialog />
                </ParentComponent.Provider>
            );
            const note = buildNote({ id: noteId, title: noteId, type: "code", mime, content });
            await act(async () => {
                await host.handleEvent("showPrintPreview", { note, notePath: `root/${noteId}` });
            });
            await vi.waitFor(() => expect(printing.exportAsPdfPreview).toHaveBeenCalled());
        };
        const handwriting = "application/vnd.triliumnotes.handwriting+json";

        await show("script", "application/javascript", "");
        expect(document.querySelector(".print-preview-orientation")).not.toBeNull();

        // The print page reports the size of the pages, so the dialog names none.
        for (const layout of [ "pages", "infinite" ]) {
            await show(`ink-${layout}`, handwriting, JSON.stringify({ version: 2, paper: "grid", layout, objects: [] }));
            expect(document.querySelector(".print-preview-orientation")).toBeNull();
            expect(document.querySelector("select[name='pageSize']")).toBeNull();
            expect(document.querySelector(".print-preview-page-ranges")).not.toBeNull();
            expect(printing.exportAsPdfPreview).toHaveBeenCalledWith(expect.objectContaining({ documentPageSize: undefined }));
        }
    });
});
