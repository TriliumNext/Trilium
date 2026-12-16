import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

type Handler = (event: unknown, ...args: unknown[]) => unknown;

const h = vi.hoisted(() => ({
    on: new Map<string, Handler>(),
    handle: new Map<string, Handler>(),
    off: [] as Array<[string, unknown]>,
    consoleHandlers: [] as Array<(event: { level: string; message: string; lineNumber: number; sourceId: string }) => void>,
    log: { info: vi.fn(), error: vi.fn() },
    loadURL: vi.fn((..._a: unknown[]) => Promise.resolve()),
    executeJavaScript: vi.fn((..._a: unknown[]): Promise<unknown> => Promise.resolve("REPORT")),
    print: vi.fn((_opts: unknown, cb: (success: boolean, reason?: string) => void) => cb(true)),
    printToPDF: vi.fn((..._a: unknown[]) => Promise.resolve(Buffer.from("pdf-bytes"))),
    destroy: vi.fn((..._a: unknown[]) => {}),
    getPrintersAsync: vi.fn((..._a: unknown[]) => Promise.resolve([] as unknown[])),
    showSaveDialogSync: vi.fn((..._a: unknown[]): string | undefined => "/out.pdf"),
    showErrorBox: vi.fn((..._a: unknown[]) => {}),
    openPath: vi.fn((..._a: unknown[]) => {}),
    getFocusedWindow: vi.fn((..._a: unknown[]): unknown => ({})),
    writeFile: vi.fn((..._a: unknown[]) => Promise.resolve()),
    isDev: true as boolean,
    lastBwOpts: undefined as unknown,
    webContents: undefined as unknown
}));

vi.mock("electron", () => {
    const ipcMainObj = {
        on: (channel: string, fn: Handler) => h.on.set(channel, fn),
        off: (channel: string, fn: unknown) => h.off.push([channel, fn]),
        handle: (channel: string, fn: Handler) => h.handle.set(channel, fn)
    };
    const webContents = {
        on: (ev: string, cb: never) => { if (ev === "console-message") h.consoleHandlers.push(cb); },
        executeJavaScript: (...a: unknown[]) => h.executeJavaScript(...a),
        print: (...a: unknown[]) => (h.print as (...args: unknown[]) => unknown)(...a),
        printToPDF: (...a: unknown[]) => h.printToPDF(...a)
    };
    h.webContents = webContents;
    class FakeBrowserWindow {
        webContents = webContents;
        loadURL = (...a: unknown[]) => h.loadURL(...a);
        destroy = (...a: unknown[]) => h.destroy(...a);
        constructor(opts: unknown) { h.lastBwOpts = opts; }
        static getFocusedWindow = (...a: unknown[]) => h.getFocusedWindow(...a);
    }
    return {
        default: {
            BrowserWindow: FakeBrowserWindow,
            ipcMain: ipcMainObj,
            dialog: {
                showSaveDialogSync: (...a: unknown[]) => h.showSaveDialogSync(...a),
                showErrorBox: (...a: unknown[]) => h.showErrorBox(...a)
            },
            shell: { openPath: (...a: unknown[]) => h.openPath(...a) }
        },
        ipcMain: ipcMainObj
    };
});

vi.mock("fs/promises", () => ({ default: { writeFile: (...a: unknown[]) => h.writeFile(...a) } }));
vi.mock("i18next", () => ({ t: (key: string) => key }));
vi.mock("@triliumnext/core", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@triliumnext/core")>();
    return {
        ...actual,
        getLog: () => h.log,
        utils: { ...actual.utils, isDev: () => h.isDev }
    };
});

const printing = await import("./printing.js");

const realPlatform = process.platform;
function setPlatform(platform: NodeJS.Platform) {
    Object.defineProperty(process, "platform", { value: platform, configurable: true });
}

function makeEvent() {
    return {
        sender: {
            send: vi.fn(),
            session: { id: 1 },
            getPrintersAsync: (...a: unknown[]) => h.getPrintersAsync(...a)
        }
    };
}

async function fireOn(channel: string, payload: unknown) {
    const fn = h.on.get(channel);
    if (!fn) throw new Error(`no on-handler for ${channel}`);
    const event = makeEvent();
    await fn(event, payload);
    return event;
}

const PDF_OPTS = {
    notePath: "root/abc",
    title: "My Note",
    landscape: false,
    pageSize: "A4" as const,
    scale: 1,
    margins: "default",
    pageRanges: "",
    requestId: 7
};

describe("printing — pure helpers", () => {
    describe("parseMargins", () => {
        it("expands presets to uniform numeric margins (mm → inches)", () => {
            expect(printing.parseMargins("default")).toMatchObject({ marginType: "custom", top: 20 / 25.4 });
            expect(printing.parseMargins("")).toMatchObject({ top: 20 / 25.4 });
            expect(printing.parseMargins("none")).toMatchObject({ top: 0 });
            expect(printing.parseMargins("minimum")).toMatchObject({ top: 5 / 25.4 });
        });

        it("parses a four-part custom margin spec", () => {
            expect(printing.parseMargins("10,20,30,40")).toEqual({
                marginType: "custom",
                top: 10 / 25.4,
                right: 20 / 25.4,
                bottom: 30 / 25.4,
                left: 40 / 25.4
            });
        });

        it("falls back to 1cm uniform for malformed specs", () => {
            expect(printing.parseMargins("1,2,bad")).toMatchObject({ top: 10 / 25.4 });
        });
    });

    describe("parsePageRangesForPrint", () => {
        it("returns undefined for empty / whitespace input", () => {
            expect(printing.parsePageRangesForPrint("")).toBeUndefined();
            expect(printing.parsePageRangesForPrint("   ")).toBeUndefined();
        });

        it("parses ranges and single pages, skipping blanks and NaNs", () => {
            expect(printing.parsePageRangesForPrint("1-5, 8, 11-13, , x-y")).toEqual([
                { from: 1, to: 5 },
                { from: 8, to: 8 },
                { from: 11, to: 13 }
            ]);
        });

        it("returns undefined when nothing parses", () => {
            expect(printing.parsePageRangesForPrint("x, y-z")).toBeUndefined();
        });
    });
});

describe("setupPrintingHandlers", () => {
    beforeAll(() => {
        printing.setupPrintingHandlers();
    });

    beforeEach(() => {
        h.on.delete("print-progress");
        h.off.length = 0;
        h.consoleHandlers.length = 0;
        h.loadURL.mockReset().mockResolvedValue(undefined);
        h.executeJavaScript.mockReset().mockResolvedValue("REPORT");
        h.print.mockReset().mockImplementation((_opts, cb) => cb(true));
        h.printToPDF.mockReset().mockResolvedValue(Buffer.from("pdf-bytes"));
        h.destroy.mockReset();
        h.log.info.mockReset();
        h.log.error.mockReset();
        h.getPrintersAsync.mockReset().mockResolvedValue([]);
        h.showSaveDialogSync.mockReset().mockReturnValue("/out.pdf");
        h.showErrorBox.mockReset();
        h.openPath.mockReset();
        h.getFocusedWindow.mockReset().mockReturnValue({});
        h.writeFile.mockReset().mockResolvedValue(undefined);
        h.isDev = true;
        setPlatform(realPlatform);
    });

    afterEach(() => setPlatform(realPlatform));

    describe("print-note", () => {
        it("prints successfully and forwards the print report", async () => {
            const e = await fireOn("print-note", { notePath: "root/abc" });
            expect(h.print).toHaveBeenCalled();
            expect(e.sender.send).toHaveBeenCalledWith("print-done", "REPORT");
            expect(h.destroy).toHaveBeenCalled();
            expect(h.showErrorBox).not.toHaveBeenCalled();
        });

        it("shows an error box on print failure but not on user cancel", async () => {
            h.print.mockImplementation((_opts, cb) => cb(false, "spooler down"));
            await fireOn("print-note", { notePath: "root/abc" });
            expect(h.showErrorBox).toHaveBeenCalled();

            h.showErrorBox.mockClear();
            h.print.mockImplementation((_opts, cb) => cb(false, "Print job canceled"));
            await fireOn("print-note", { notePath: "root/abc" });
            expect(h.showErrorBox).not.toHaveBeenCalled();
        });

        it("reports an error payload and destroys the window when the print window fails to load", async () => {
            h.loadURL.mockRejectedValue(new Error("load failed"));
            const e = await fireOn("print-note", { notePath: "root/abc" });
            expect(e.sender.send).toHaveBeenCalledWith("print-done", expect.objectContaining({ type: "error", message: "load failed" }));
            expect(h.destroy).toHaveBeenCalledTimes(1);
        });

        it("uses offscreen rendering off Linux and forwards console output + progress", async () => {
            setPlatform("darwin");
            const e = await fireOn("print-note", { notePath: "root/abc" });
            expect((h.lastBwOpts as { webPreferences: { offscreen: boolean } }).webPreferences.offscreen).toBe(true);

            // Exercise the captured console-message handler at each log level.
            const consoleHandler = h.consoleHandlers[0];
            expect(consoleHandler).toBeDefined();
            consoleHandler({ level: "debug", message: "dbg", lineNumber: 1, sourceId: "s" });
            consoleHandler({ level: "error", message: "err", lineNumber: 2, sourceId: "s" });
            consoleHandler({ level: "info", message: "info", lineNumber: 3, sourceId: "s" });
            expect(h.log.error).toHaveBeenCalledWith("[Print Window s:2] err");
            expect(h.log.info).toHaveBeenCalledWith("[Print Window s:3] info");
            expect(h.log.info).not.toHaveBeenCalledWith(expect.stringContaining("dbg"));

            // Exercise the print-progress relay callback registered for this window.
            const progress = h.on.get("print-progress");
            expect(progress).toBeDefined();
            progress?.({ sender: h.webContents }, 42);
            expect(e.sender.send).toHaveBeenCalledWith("print-progress", { progress: 42, action: "printing" });
        });

        it("renders in a tiny frameless window instead of offscreen on Linux", async () => {
            setPlatform("linux");
            await fireOn("print-note", { notePath: "root/abc" });
            expect(h.lastBwOpts).toMatchObject({
                show: true,
                width: 1,
                height: 1,
                frame: false,
                skipTaskbar: true,
                focusable: false,
                webPreferences: { offscreen: false }
            });
        });

        it("stringifies a non-Error rejection in the error payload", async () => {
            // Reject with a plain string so the `err instanceof Error` ternaries
            // take their String(err) / undefined arms.
            h.loadURL.mockRejectedValue("plain string failure");
            const e = await fireOn("print-note", { notePath: "root/abc" });
            expect(e.sender.send).toHaveBeenCalledWith("print-done", { type: "error", message: "plain string failure", stack: undefined });
        });

        it("collects the print window's errors, except the ResizeObserver loop notifications", async () => {
            await fireOn("print-note", { notePath: "root/abc" });
            const setupScript = h.executeJavaScript.mock.calls[0]?.[0];
            if (typeof setupScript !== "string") throw new Error("No error-handler setup script.");

            const listeners: Record<string, (event: unknown) => void> = {};
            const printWindow: { _printWindowErrors?: unknown[]; addEventListener(name: string, listener: (event: unknown) => void): void } = {
                addEventListener: (name, listener) => { listeners[name] = listener; }
            };
            new Function("window", "console", setupScript)(printWindow, { error: () => {} });
            listeners.error?.({ message: "ResizeObserver loop completed with undelivered notifications." });
            listeners.error?.({ message: "ResizeObserver loop limit exceeded" });
            expect(printWindow._printWindowErrors).toEqual([]);

            listeners.error?.({ message: "boom", filename: "print.tsx", lineno: 1, colno: 2 });
            expect(printWindow._printWindowErrors).toEqual([
                expect.objectContaining({ type: "error", message: "Uncaught error: boom at print.tsx:1:2" })
            ]);
        });

        it("survives a failed error-handler injection and a failed note-ready wait", async () => {
            // First executeJavaScript (error-handler setup) rejects → caught and ignored.
            // Second executeJavaScript (note-ready) rejects → propagates as an error payload.
            h.executeJavaScript.mockReset()
                .mockRejectedValueOnce(new Error("inject failed"))
                .mockRejectedValueOnce(new Error("note never ready"));
            const e = await fireOn("print-note", { notePath: "root/abc" });
            expect(e.sender.send).toHaveBeenCalledWith("print-done", expect.objectContaining({ type: "error", message: "note never ready" }));
            expect(h.destroy).toHaveBeenCalledTimes(1);
        });
    });

    describe("export-as-pdf", () => {
        it("writes the generated PDF and opens it", async () => {
            const e = await fireOn("export-as-pdf", PDF_OPTS);
            expect(h.printToPDF).toHaveBeenCalled();
            expect(h.writeFile).toHaveBeenCalledWith("/out.pdf", expect.any(Buffer));
            expect(h.openPath).toHaveBeenCalledWith("/out.pdf");
            expect(e.sender.send).toHaveBeenCalledWith("print-done", "REPORT");
            expect(h.destroy).toHaveBeenCalled();
        });

        it("does nothing when the user cancels the save dialog", async () => {
            h.showSaveDialogSync.mockReturnValue(undefined);
            await fireOn("export-as-pdf", PDF_OPTS);
            expect(h.printToPDF).not.toHaveBeenCalled();
            expect(h.destroy).toHaveBeenCalled(); // finally still tears down
        });

        it("shows an error box when PDF generation fails", async () => {
            h.printToPDF.mockRejectedValue(new Error("render failed"));
            await fireOn("export-as-pdf", PDF_OPTS);
            expect(h.showErrorBox).toHaveBeenCalledWith("pdf.unable-to-export-title", "pdf.unable-to-export-message");
            expect(h.writeFile).not.toHaveBeenCalled();
        });

        it("shows an error box when writing the file fails", async () => {
            h.writeFile.mockRejectedValue(new Error("disk full"));
            await fireOn("export-as-pdf", PDF_OPTS);
            expect(h.showErrorBox).toHaveBeenCalledWith("pdf.unable-to-export-title", "pdf.unable-to-save-message");
            expect(h.openPath).not.toHaveBeenCalled();
        });

        it("reports an error payload when the print window fails (Error and non-Error)", async () => {
            h.loadURL.mockRejectedValue(new Error("load failed"));
            const e1 = await fireOn("export-as-pdf", PDF_OPTS);
            expect(e1.sender.send).toHaveBeenCalledWith("print-done", expect.objectContaining({ type: "error", message: "load failed" }));

            h.loadURL.mockRejectedValue("string failure");
            const e2 = await fireOn("export-as-pdf", PDF_OPTS);
            expect(e2.sender.send).toHaveBeenCalledWith("print-done", { type: "error", message: "string failure", stack: undefined });
        });
    });

    describe("export-as-pdf-preview", () => {
        it("returns the rendered buffer to the renderer", async () => {
            const e = await fireOn("export-as-pdf-preview", PDF_OPTS);
            expect(e.sender.send).toHaveBeenCalledWith("export-as-pdf-preview-result", expect.objectContaining({ notePath: "root/abc", requestId: 7, buffer: expect.any(Buffer) }));
            expect(e.sender.send).toHaveBeenCalledWith("print-done", "REPORT");
        });

        it("returns an error result when rendering fails (Error and non-Error)", async () => {
            h.printToPDF.mockRejectedValue(new Error("render boom"));
            const e1 = await fireOn("export-as-pdf-preview", PDF_OPTS);
            expect(e1.sender.send).toHaveBeenCalledWith("export-as-pdf-preview-result", { notePath: "root/abc", requestId: 7, error: "render boom" });

            h.printToPDF.mockRejectedValue("render string");
            const e2 = await fireOn("export-as-pdf-preview", PDF_OPTS);
            expect(e2.sender.send).toHaveBeenCalledWith("export-as-pdf-preview-result", { notePath: "root/abc", requestId: 7, error: "render string" });
        });

        it("returns an error result and destroys the window when the print window fails (Error and non-Error)", async () => {
            h.loadURL.mockRejectedValue(new Error("load failed"));
            const e1 = await fireOn("export-as-pdf-preview", PDF_OPTS);
            expect(e1.sender.send).toHaveBeenCalledWith("export-as-pdf-preview-result", { notePath: "root/abc", requestId: 7, error: "load failed" });
            expect(e1.sender.send).not.toHaveBeenCalledWith("print-done", expect.anything());
            expect(h.destroy).toHaveBeenCalledTimes(1);

            h.loadURL.mockRejectedValue("load string");
            const e2 = await fireOn("export-as-pdf-preview", PDF_OPTS);
            expect(e2.sender.send).toHaveBeenCalledWith("export-as-pdf-preview-result", { notePath: "root/abc", requestId: 7, error: "load string" });
        });

        it("renders a document with its own page size on pages of that size, without margins or footer", async () => {
            await fireOn("export-as-pdf-preview", PDF_OPTS);
            expect(h.printToPDF).toHaveBeenLastCalledWith(expect.objectContaining({
                pageSize: "A4", landscape: false, scale: 1, displayHeaderFooter: true
            }));

            // 1331px is 998.25pt, which Chromium would round up to a page wider than the content.
            await fireOn("export-as-pdf-preview", {
                ...PDF_OPTS, landscape: true, scale: 0.5, margins: "minimum",
                documentPageSize: { width: 1331, height: 748 }
            });
            const opts = h.printToPDF.mock.calls.at(-1)?.[0] as Electron.PrintToPDFOptions;
            expect(opts).toMatchObject({
                pageSize: { width: 998 / 72, height: 561 / 72 },
                margins: { top: 0, right: 0, bottom: 0, left: 0 },
                displayHeaderFooter: false
            });
            expect(opts.landscape).toBeUndefined();
            expect(opts.scale).toBeUndefined();
            expect(opts.footerTemplate).toBeUndefined();
        });
    });

    describe("page size reported by the print page", () => {
        const reportPageSize = (pageSize: unknown) => h.executeJavaScript.mockResolvedValue({ type: "single-note", pageSize });
        const lastPdfOptions = () => h.printToPDF.mock.calls.at(-1)?.[0] as Electron.PrintToPDFOptions;

        it("prints a note on pages of the sizes its page rules name, unless the dialog names one", async () => {
            // A first page of 300 by 900 CSS pixels is 225 by 675 points; the `@page` rules of the
            // print page size every page.
            reportPageSize({ width: 300, height: 900 });
            await fireOn("export-as-pdf-preview", PDF_OPTS);
            expect(lastPdfOptions()).toMatchObject({
                pageSize: { width: 225 / 72, height: 675 / 72 },
                margins: { top: 0, right: 0, bottom: 0, left: 0 },
                displayHeaderFooter: false,
                preferCSSPageSize: true
            });
            await fireOn("export-as-pdf", PDF_OPTS);
            expect(lastPdfOptions()).toMatchObject({ pageSize: { width: 225 / 72, height: 675 / 72 }, preferCSSPageSize: true });

            // A presentation's slides take the size the dialog names, not the stylesheet's.
            await fireOn("export-as-pdf-preview", { ...PDF_OPTS, documentPageSize: { width: 1280, height: 720 } });
            expect(lastPdfOptions()).toMatchObject({ pageSize: { width: 960 / 72, height: 540 / 72 }, preferCSSPageSize: false });

            // A size that is not one leaves the chosen paper.
            for (const pageSize of [ undefined, { width: -1, height: 10 }, { width: "300", height: 900 }, { width: Infinity, height: 1 } ]) {
                reportPageSize(pageSize);
                await fireOn("export-as-pdf-preview", PDF_OPTS);
                expect(lastPdfOptions()).toMatchObject({ pageSize: "A4", displayHeaderFooter: true, preferCSSPageSize: false });
            }
        });

        it("prints a tall page in portrait on the chosen paper, scaled to fit", async () => {
            // 297mm down is 1122px of the 1800px drawing.
            reportPageSize({ width: 600, height: 1800 });
            await fireOn("print-from-preview", { ...PDF_OPTS, landscape: true, silent: true });
            expect(h.print.mock.calls.at(-1)?.[0]).toMatchObject({
                pageSize: "A4", landscape: false, scaleFactor: 62, margins: { top: 0, right: 0, bottom: 0, left: 0 }
            });
        });
    });

    describe("render timeout", () => {
        beforeEach(() => vi.useFakeTimers());
        afterEach(() => vi.useRealTimers());

        it("fails the preview and destroys the window when the note never becomes ready", async () => {
            h.executeJavaScript.mockReset()
                .mockResolvedValueOnce(undefined)
                .mockReturnValueOnce(new Promise(() => {}));
            const fn = h.on.get("export-as-pdf-preview");
            if (!fn) throw new Error("no on-handler for export-as-pdf-preview");
            const e = makeEvent();
            const done = fn(e, PDF_OPTS);

            await vi.advanceTimersByTimeAsync(printing.RENDER_STALL_TIMEOUT_MS - 1);
            expect(e.sender.send).not.toHaveBeenCalled();
            expect(h.destroy).not.toHaveBeenCalled();

            await vi.advanceTimersByTimeAsync(1);
            await done;
            expect(e.sender.send).toHaveBeenCalledWith("export-as-pdf-preview-result", { notePath: "root/abc", requestId: 7, error: "pdf.render-timeout" });
            expect(h.printToPDF).not.toHaveBeenCalled();
            expect(h.destroy).toHaveBeenCalledTimes(1);
            expect(h.off).toContainEqual(["print-progress", expect.any(Function)]);
        });

        it("restarts the timeout on every progress report", async () => {
            let ready: (report: unknown) => void = () => {};
            h.executeJavaScript.mockReset()
                .mockResolvedValueOnce(undefined)
                .mockReturnValueOnce(new Promise((resolve) => { ready = resolve; }));
            const fn = h.on.get("print-note");
            if (!fn) throw new Error("no on-handler for print-note");
            const e = makeEvent();
            const done = fn(e, { notePath: "root/abc" });

            const progress = h.on.get("print-progress");
            expect(progress).toBeDefined();
            await vi.advanceTimersByTimeAsync(printing.RENDER_STALL_TIMEOUT_MS - 1);
            progress?.({ sender: h.webContents }, 50);
            await vi.advanceTimersByTimeAsync(printing.RENDER_STALL_TIMEOUT_MS - 1);
            ready("REPORT");
            await done;

            expect(h.print).toHaveBeenCalled();
            expect(e.sender.send).toHaveBeenCalledWith("print-done", "REPORT");
        });

        it("ignores progress reports from other print windows", async () => {
            h.executeJavaScript.mockReset()
                .mockResolvedValueOnce(undefined)
                .mockReturnValueOnce(new Promise(() => {}));
            const fn = h.on.get("export-as-pdf-preview");
            if (!fn) throw new Error("no on-handler for export-as-pdf-preview");
            const e = makeEvent();
            const done = fn(e, PDF_OPTS);

            const progress = h.on.get("print-progress");
            expect(progress).toBeDefined();
            await vi.advanceTimersByTimeAsync(printing.RENDER_STALL_TIMEOUT_MS - 1);
            progress?.({ sender: {} }, 50);
            expect(e.sender.send).not.toHaveBeenCalledWith("print-progress", expect.anything());

            await vi.advanceTimersByTimeAsync(1);
            await done;
            expect(e.sender.send).toHaveBeenCalledWith("export-as-pdf-preview-result", { notePath: "root/abc", requestId: 7, error: "pdf.render-timeout" });
            expect(h.destroy).toHaveBeenCalledTimes(1);
        });
    });

    describe("save-pdf", () => {
        it("writes and opens the supplied buffer", async () => {
            await fireOn("save-pdf", { title: "x", buffer: new Uint8Array([1, 2]) });
            expect(h.writeFile).toHaveBeenCalledWith("/out.pdf", expect.any(Buffer));
            expect(h.openPath).toHaveBeenCalledWith("/out.pdf");
        });

        it("does nothing without a focused window", async () => {
            h.getFocusedWindow.mockReturnValue(null);
            await fireOn("save-pdf", { title: "x", buffer: new Uint8Array([1]) });
            expect(h.showSaveDialogSync).not.toHaveBeenCalled();
        });

        it("does nothing when the save dialog is cancelled", async () => {
            h.showSaveDialogSync.mockReturnValue(undefined);
            await fireOn("save-pdf", { title: "x", buffer: new Uint8Array([1]) });
            expect(h.writeFile).not.toHaveBeenCalled();
        });

        it("shows an error box when writing fails", async () => {
            h.writeFile.mockRejectedValue(new Error("nope"));
            await fireOn("save-pdf", { title: "x", buffer: new Uint8Array([1]) });
            expect(h.showErrorBox).toHaveBeenCalledWith("pdf.unable-to-export-title", "pdf.unable-to-save-message");
        });
    });

    describe("get-printers", () => {
        it("maps printer metadata across the platform variants", async () => {
            h.getPrintersAsync.mockResolvedValue([
                { name: "p1", displayName: "Printer 1", description: "d", options: { "printer-location": "CUPS room" }, isDefault: true },
                { name: "p2", displayName: "Printer 2", description: "", options: { location: "win room" } },
                { name: "p3", displayName: "Printer 3", description: "" }
            ]);
            const handler = h.handle.get("get-printers");
            if (!handler) throw new Error("get-printers not registered");
            const result = await handler(makeEvent()) as Array<{ location: string; isDefault: boolean }>;
            expect(result[0]).toMatchObject({ location: "CUPS room", isDefault: true });
            expect(result[1]).toMatchObject({ location: "win room", isDefault: false });
            expect(result[2]).toMatchObject({ location: "", isDefault: false });
        });

        it("returns an empty list when enumeration throws", async () => {
            h.getPrintersAsync.mockRejectedValue(new Error("no printers"));
            const handler = h.handle.get("get-printers");
            if (!handler) throw new Error("get-printers not registered");
            expect(await handler(makeEvent())).toEqual([]);
        });
    });

    describe("print-from-preview", () => {
        it("prints with mapped options (Ledger → Tabloid)", async () => {
            await fireOn("print-from-preview", { ...PDF_OPTS, pageSize: "Ledger", silent: true, deviceName: "HP", scale: 1, pageRanges: "1-2" });
            const opts = h.print.mock.calls[0][0] as { pageSize: string; scaleFactor: number };
            expect(opts.pageSize).toBe("Tabloid");
            expect(opts.scaleFactor).toBe(100);
        });

        it("prints a document with its own page size on the chosen paper in landscape, scaled to fit", async () => {
            const printPage = async (pageSize: string) => {
                await fireOn("print-from-preview", {
                    ...PDF_OPTS, pageSize, landscape: false, scale: 0.5, margins: "minimum", silent: true,
                    documentPageSize: { width: 1280, height: 720 }
                });
                return h.print.mock.calls.at(-1)?.[0] as Electron.WebContentsPrintOptions;
            };

            // 11in across is 1056px of the 1280px slide.
            expect(await printPage("Letter")).toMatchObject({
                pageSize: "Letter",
                landscape: true,
                scaleFactor: 82,
                margins: { top: 0, right: 0, bottom: 0, left: 0 },
                silent: true
            });
            // 297mm across is 1122px.
            expect(await printPage("A4")).toMatchObject({ pageSize: "A4", landscape: true, scaleFactor: 87 });
            // 17in across would fit 1632px, but 11in down is 1056px of the 720px slide.
            expect(await printPage("Ledger")).toMatchObject({ pageSize: "Tabloid", scaleFactor: 127 });
            // A paper size the table does not know is measured as Letter.
            expect(await printPage("Unknown")).toMatchObject({ pageSize: "Unknown", scaleFactor: 82 });
        });

        it("shows an error box on failure but not on cancel, and signals done", async () => {
            h.print.mockImplementation((_opts, cb) => cb(false, "jam"));
            const e = await fireOn("print-from-preview", { ...PDF_OPTS, silent: false });
            expect(h.showErrorBox).toHaveBeenCalled();
            expect(e.sender.send).toHaveBeenCalledWith("print-from-preview-done");

            h.showErrorBox.mockClear();
            h.print.mockImplementation((_opts, cb) => cb(false, "Print job canceled"));
            await fireOn("print-from-preview", { ...PDF_OPTS, silent: false });
            expect(h.showErrorBox).not.toHaveBeenCalled();
        });

        it("reports an error payload when the print window fails (Error and non-Error)", async () => {
            h.loadURL.mockRejectedValue(new Error("load failed"));
            const e1 = await fireOn("print-from-preview", { ...PDF_OPTS, silent: false });
            expect(e1.sender.send).toHaveBeenCalledWith("print-from-preview-done");
            expect(e1.sender.send).toHaveBeenCalledWith("print-done", expect.objectContaining({ type: "error", message: "load failed" }));

            h.loadURL.mockRejectedValue("load string");
            const e2 = await fireOn("print-from-preview", { ...PDF_OPTS, silent: false });
            expect(e2.sender.send).toHaveBeenCalledWith("print-done", { type: "error", message: "load string", stack: undefined });
        });
    });

    describe("live printing", () => {
        async function fireLive(channel: string, payload: object) {
            const fn = h.on.get(channel);
            if (!fn) throw new Error(`no on-handler for ${channel}`);
            const sender = {
                send: vi.fn(),
                printToPDF: vi.fn(async () => Buffer.from("live-pdf")),
                print: vi.fn((_opts: unknown, cb: (success: boolean) => void) => cb(true))
            };
            await fn({ sender }, { ...payload, liveJobId: 3 });
            return sender;
        }

        it("previews the sender's own window, leaving it prepared", async () => {
            const sender = await fireLive("export-as-pdf-preview", PDF_OPTS);

            expect(h.loadURL).not.toHaveBeenCalled();
            expect(h.printToPDF).not.toHaveBeenCalled();
            expect(sender.printToPDF).toHaveBeenCalledOnce();
            expect(sender.send).toHaveBeenCalledWith("export-as-pdf-preview-result", expect.objectContaining({ requestId: 7, buffer: Buffer.from("live-pdf") }));
            expect(sender.send).not.toHaveBeenCalledWith("print-done", expect.anything());
            expect(h.destroy).not.toHaveBeenCalled();
        });

        it("prints the sender's own window and reports print-done so it is restored", async () => {
            const sender = await fireLive("print-from-preview", { ...PDF_OPTS, silent: true, deviceName: "HP" });

            expect(h.loadURL).not.toHaveBeenCalled();
            expect(h.print).not.toHaveBeenCalled();
            expect(sender.print).toHaveBeenCalledWith(expect.objectContaining({ silent: true, deviceName: "HP" }), expect.any(Function));
            expect(sender.send).toHaveBeenCalledWith("print-done", { type: "single-note" }, 3);
            expect(h.destroy).not.toHaveBeenCalled();
        });

        it("tags a failed live print with its job so the sender's window is restored", async () => {
            const fn = h.on.get("print-from-preview");
            const sender = {
                send: vi.fn(),
                print: vi.fn(() => { throw new Error("no printer"); })
            };
            await fn?.({ sender }, { ...PDF_OPTS, silent: true, liveJobId: 3 });

            expect(sender.send).toHaveBeenCalledWith("print-from-preview-done");
            expect(sender.send).toHaveBeenCalledWith("print-done", expect.objectContaining({ type: "error", message: "no printer" }), 3);
        });
    });
});
