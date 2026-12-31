import { getLog, utils as coreUtils } from "@triliumnext/core";
import { default as electron, ipcMain, type IpcMainEvent } from "electron";
import fs from "fs/promises";
import { t } from "i18next";
import path from "path";

import { TRILIUM_APP_BASE_URL } from "./trilium_app_origin.js";

// Preload bundle path — built next to main.mjs in production by
// apps/desktop/scripts/build.ts, or compiled in-place by the dev runner
// (scripts/electron-start.mts) into apps/desktop/src/preload.compiled.cjs.
// Print windows share the same preload as the main window so the renderer
// has access to `window.electronApi.printing.sendPrintProgress`.
//
// Lazy: `coreUtils.isDev()` calls `getPlatform()` which throws until
// `initializeCore()` has run. Module load happens before that, so we defer
// resolution to the first print invocation.
let preloadScriptCache: string | undefined;
function getPreloadScript(): string {
    if (preloadScriptCache === undefined) {
        // Dev: this file lives one directory below the preload bundle.
        // Prod: this file is bundled into dist/main.mjs alongside preload.cjs
        //   (no `..` — keep this synced with apps/desktop/src/services/window.ts).
        /* v8 ignore next 5 -- prod preload arm is cache-once (only the first ternary evaluation counts); covered by the production build, not unit tests */
        preloadScriptCache = path.resolve(
            coreUtils.isDev()
                ? path.join(__dirname, "..", "preload.compiled.cjs")
                : path.join(__dirname, "preload.cjs")
        );
    }
    return preloadScriptCache;
}

/** How long the print page can go without reporting progress before the render is abandoned. */
export const RENDER_STALL_TIMEOUT_MS = 30_000;

interface PrintOpts {
    notePath: string;
    printToPdf: boolean;
}

interface ExportAsPdfOpts {
    notePath: string;
    /**
     * Prints the sender's own window, which the renderer prepared for printing as this live print,
     * instead of `notePath`. `print-done` echoes it so the renderer restores only that live print.
     */
    liveJobId?: number;
    title: string;
    landscape: boolean;
    pageSize: "A0" | "A1" | "A2" | "A3" | "A4" | "A5" | "A6" | "Legal" | "Letter" | "Tabloid" | "Ledger";
    scale: number;
    margins: string;
    pageRanges: string;
    /**
     * The size of every page in CSS pixels, for a document laid out page by page such as a
     * presentation. It replaces `pageSize`, `landscape`, `margins` and `scale`, and the pages get
     * no footer. Without it, the page size that the print page reports applies, if any.
     */
    documentPageSize?: DocumentPageSize;
    /**
     * Whether each page names its size in an `@page` rule of the print page, which a PDF then
     * follows, so that pages can differ in size. Set from the print report.
     */
    hasPageRules?: boolean;
}

export interface DocumentPageSize {
    width: number;
    height: number;
}

interface PreviewOpts extends ExportAsPdfOpts {
    /** Echoed back with the result so the dialog can drop results of superseded requests. */
    requestId: number;
}

interface PrintFromPreviewOpts extends ExportAsPdfOpts {
    silent: boolean;
    deviceName?: string;
}

/** Parses the printMargins attribute into Electron margins.
 *  Values are stored in mm and converted to inches for Electron.
 *  Presets expand to explicit numeric margins since Electron's `marginType` aliases
 *  (especially `none` and `printableArea`) behave inconsistently for PDF output. */
export function parseMargins(margins: string): Electron.Margins {
    const mmToInches = (mm: number) => mm / 25.4;
    const uniform = (mm: number): Electron.Margins => ({
        marginType: "custom",
        top: mmToInches(mm),
        right: mmToInches(mm),
        bottom: mmToInches(mm),
        left: mmToInches(mm)
    });

    if (!margins || margins === "default") return uniform(20);  // 2cm
    if (margins === "none") return uniform(0);
    if (margins === "minimum") return uniform(5);

    const parts = margins.split(",").map(Number);
    if (parts.length === 4 && parts.every((n) => !isNaN(n))) {
        return {
            marginType: "custom",
            top: mmToInches(parts[0]),
            right: mmToInches(parts[1]),
            bottom: mmToInches(parts[2]),
            left: mmToInches(parts[3])
        };
    }

    return uniform(10);
}

/** The page layout of `printToPDF()`: the paper of the print options, or the document's own pages. */
export function getPdfPageOptions(
    { landscape, pageSize, scale, margins, documentPageSize, hasPageRules }: ExportAsPdfOpts
): Electron.PrintToPDFOptions {
    if (documentPageSize) {
        // Chromium rounds a page up to whole points, and Reveal.js centers the content in the
        // wider page, which leaves an unpainted column. A page rounded down keeps it at the edge.
        const toInches = (pixels: number) => Math.floor(pixels * POINTS_PER_CSS_PIXEL) / POINTS_PER_INCH;
        return {
            pageSize: {
                width: toInches(documentPageSize.width),
                height: toInches(documentPageSize.height)
            },
            margins: parseMargins("none"),
            displayHeaderFooter: false,
            preferCSSPageSize: !!hasPageRules
        };
    }

    return {
        landscape,
        pageSize,
        scale,
        margins: parseMargins(margins),
        displayHeaderFooter: true,
        preferCSSPageSize: false,
        headerTemplate: `<div></div>`,
        footerTemplate: `
            <div class="pageNumber" style="width: 100%; text-align: center; font-size: 10pt;">
            </div>
        `
    };
}

/**
 * The page layout of `print()`, as {@link getPdfPageOptions} gives it for `printToPDF()`. A printer
 * cannot be relied on to take a page of the document's own size, so a document with one prints on
 * the chosen paper turned as its pages are, scaled so that a page fits the paper, as presentation
 * software prints slides.
 */
export function getPrintPageOptions(
    { landscape, pageSize, scale, margins, documentPageSize }: ExportAsPdfOpts
): Electron.WebContentsPrintOptions {
    // "Ledger" and "Tabloid" are the same physical size (11×17 in); Electron's
    // print() API only recognises "Tabloid", so we map "Ledger" to "Tabloid".
    const printPageSize = pageSize === "Ledger" ? "Tabloid" : pageSize;

    if (documentPageSize) {
        const [ shortEdge, longEdge ] = PAPER_SIZES_IN_INCHES[pageSize] ?? PAPER_SIZES_IN_INCHES.Letter;
        const isLandscape = documentPageSize.width >= documentPageSize.height;
        const [ paperWidth, paperHeight ] = isLandscape ? [ longEdge, shortEdge ] : [ shortEdge, longEdge ];
        const fit = Math.min(
            paperWidth * CSS_PIXELS_PER_INCH / documentPageSize.width,
            paperHeight * CSS_PIXELS_PER_INCH / documentPageSize.height
        );
        return {
            landscape: isLandscape,
            pageSize: printPageSize,
            scaleFactor: Math.floor(fit * 100),
            margins: parseMargins("none")
        };
    }

    return {
        landscape,
        pageSize: printPageSize,
        scaleFactor: Math.round(scale * 100),
        margins: parseMargins(margins)
    };
}

const CSS_PIXELS_PER_INCH = 96;
const POINTS_PER_INCH = 72;
const POINTS_PER_CSS_PIXEL = POINTS_PER_INCH / CSS_PIXELS_PER_INCH;
const MM_PER_INCH = 25.4;

/** The short and the long edge of each paper size of `#printPageSize`, in inches. */
const PAPER_SIZES_IN_INCHES: Record<ExportAsPdfOpts["pageSize"], [ number, number ]> = {
    A0: [ 841 / MM_PER_INCH, 1189 / MM_PER_INCH ],
    A1: [ 594 / MM_PER_INCH, 841 / MM_PER_INCH ],
    A2: [ 420 / MM_PER_INCH, 594 / MM_PER_INCH ],
    A3: [ 297 / MM_PER_INCH, 420 / MM_PER_INCH ],
    A4: [ 210 / MM_PER_INCH, 297 / MM_PER_INCH ],
    A5: [ 148 / MM_PER_INCH, 210 / MM_PER_INCH ],
    A6: [ 105 / MM_PER_INCH, 148 / MM_PER_INCH ],
    Legal: [ 8.5, 14 ],
    Letter: [ 8.5, 11 ],
    Tabloid: [ 11, 17 ],
    Ledger: [ 11, 17 ]
};

/**
 * Returns `opts` with the page size that `printReport` gives, the size of the first page of a note
 * printed on pages of its own size, which name their sizes in `@page` rules, unless `opts` names one.
 */
function withReportedPageSize<T extends ExportAsPdfOpts>(opts: T, printReport: unknown): T {
    if (opts.documentPageSize) return opts;
    const pageSize = printReport && typeof printReport === "object" && "pageSize" in printReport
        ? printReport.pageSize
        : undefined;
    if (!isPageSize(pageSize)) return opts;
    const documentPageSize = { width: pageSize.width, height: pageSize.height };
    return { ...opts, documentPageSize, hasPageRules: true };
}

function isPageSize(value: unknown): value is DocumentPageSize {
    if (!value || typeof value !== "object" || !("width" in value) || !("height" in value)) return false;
    const { width, height } = value;
    return typeof width === "number" && typeof height === "number" && width > 0 && height > 0
        && Number.isFinite(width) && Number.isFinite(height);
}

/** Convert "1-5, 8, 11-13" into PageRanges array form expected by webContents.print. */
export function parsePageRangesForPrint(pageRanges: string): { from: number; to: number }[] | undefined {
    if (!pageRanges?.trim()) return undefined;
    const ranges: { from: number; to: number }[] = [];
    for (const part of pageRanges.split(",")) {
        const trimmed = part.trim();
        if (!trimmed) continue;
        const [fromStr, toStr] = trimmed.split("-").map(s => s.trim());
        const from = parseInt(fromStr, 10);
        const to = toStr ? parseInt(toStr, 10) : from;
        if (!isNaN(from) && !isNaN(to)) ranges.push({ from, to });
    }
    return ranges.length ? ranges : undefined;
}

async function getBrowserWindowForPrinting(e: IpcMainEvent, notePath: string, action: "printing" | "exporting_pdf") {
    // Offscreen rendering crashes on Wayland due to a Chromium bug where the OSR surface
    // lacks a valid xdg_toplevel role, causing a fatal zxdg_exporter_v2 protocol error.
    // On Linux we work around this by creating a regular window positioned off-screen,
    // since `show: false` without OSR causes Chromium to skip rendering entirely.
    const useOffscreen = process.platform !== "linux";
    const browserWindow = new electron.BrowserWindow({
        show: !useOffscreen,
        ...(useOffscreen ? {} : {
            width: 1,
            height: 1,
            frame: false,
            skipTaskbar: true,
            focusable: false,
        }),
        webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
            preload: getPreloadScript(),
            offscreen: useOffscreen,
            devTools: false,
            session: e.sender.session
        },
    });

    // Capture ALL console output (including errors) for debugging
    browserWindow.webContents.on("console-message", ({ level, message, lineNumber, sourceId }) => {
        if (level === "debug") return;
        if (level === "error") {
            getLog().error(`[Print Window ${sourceId}:${lineNumber}] ${message}`);
            return;
        }
        getLog().info(`[Print Window ${sourceId}:${lineNumber}] ${message}`);
    });

    // Collections report progress while they render, so only a render that stops advancing times out.
    let stallTimer: ReturnType<typeof setTimeout> | undefined;
    /* v8 ignore next -- placeholder; the Promise executor below replaces it synchronously */
    let rejectStalled: (err: Error) => void = () => {};
    const stalled = new Promise<never>((_resolve, reject) => {
        rejectStalled = reject;
    });
    const restartStallTimer = () => {
        clearTimeout(stallTimer);
        stallTimer = setTimeout(() => {
            rejectStalled(new Error(t("pdf.render-timeout", { seconds: RENDER_STALL_TIMEOUT_MS / 1000 })));
        }, RENDER_STALL_TIMEOUT_MS);
    };

    // Every print window reports on the same channel, so a job only listens to its own.
    const progressCallback = (progressEvent: IpcMainEvent, progress: number) => {
        if (progressEvent.sender !== browserWindow.webContents) return;
        restartStallTimer();
        e.sender.send("print-progress", { progress, action });
    };
    ipcMain.on("print-progress", progressCallback);
    restartStallTimer();

    try {
        const printReport = await Promise.race([ loadPrintPage(browserWindow, notePath), stalled ]);
        return { browserWindow, printReport };
    } catch (err) {
        getLog().error(`Unable to render ${notePath} for printing: ${err}`);
        browserWindow.destroy();
        throw err;
    } finally {
        clearTimeout(stallTimer);
        ipcMain.off("print-progress", progressCallback);
    }
}

/**
 * Returns the page a print job prints: the sender's own window for a live print, otherwise a new
 * window rendering `notePath`. `dispose` releases it once the job is done.
 */
async function getPrintTarget(e: IpcMainEvent, notePath: string, action: "printing" | "exporting_pdf", live?: boolean) {
    if (live) {
        return { webContents: e.sender, printReport: undefined, dispose: () => {} };
    }

    const { browserWindow, printReport } = await getBrowserWindowForPrinting(e, notePath, action);
    return { webContents: browserWindow.webContents, printReport, dispose: () => browserWindow.destroy() };
}

/** Loads the print page into `browserWindow` and resolves with its report once the note is ready. */
async function loadPrintPage(browserWindow: Electron.BrowserWindow, notePath: string): Promise<unknown> {
    // Load through the custom protocol so the print window is same-origin
    // with the main renderer (`trilium-app://app/`). Loading over HTTP
    // would split origins — the main window's session cookie wouldn't
    // reach the print window, auth would redirect to /login, and the
    // print page would never render.
    await browserWindow.loadURL(`${TRILIUM_APP_BASE_URL}?print#${notePath}`);

    // Set up error tracking and logging in the renderer process
    await browserWindow.webContents.executeJavaScript(`
        (function() {
            window._printWindowErrors = [];
            window.addEventListener("error", (e) => {
                // A resize that causes another in the same frame is delivered on the next frame, as
                // when a presentation zooms a slide to fit; the browser still reports it as an error.
                if (String(e.message).startsWith("ResizeObserver loop")) return;
                const errorMsg = "Uncaught error: " + e.message + " at " + e.filename + ":" + e.lineno + ":" + e.colno;
                console.error(errorMsg);
                if (e.error?.stack) console.error(e.error.stack);
                window._printWindowErrors.push({
                    type: 'error',
                    message: errorMsg,
                    stack: e.error?.stack
                });
            });
            window.addEventListener("unhandledrejection", (e) => {
                const errorMsg = "Unhandled rejection: " + String(e.reason);
                console.error(errorMsg);
                if (e.reason?.stack) console.error(e.reason.stack);
                window._printWindowErrors.push({
                    type: 'rejection',
                    message: errorMsg,
                    stack: e.reason?.stack
                });
            });
        })();
    `).catch(err => getLog().error(`Failed to set up error handlers in print window: ${err}`));

    return await browserWindow.webContents.executeJavaScript(`
        new Promise((resolve, reject) => {
            if (window._noteReady) return resolve(window._noteReady);

            // Check for errors periodically
            const errorChecker = setInterval(() => {
                if (window._printWindowErrors && window._printWindowErrors.length > 0) {
                    clearInterval(errorChecker);
                    const errors = window._printWindowErrors.map(e => e.message).join('; ');
                    reject(new Error("Print window errors: " + errors));
                }
            }, 100);

            window.addEventListener("note-ready", (data) => {
                clearInterval(errorChecker);
                resolve(data.detail);
            });
        });
    `);
}

/** Registers all printing-related IPC handlers. Call once on Electron startup. */
export function setupPrintingHandlers() {
    electron.ipcMain.on("print-note", async (e, { notePath }: PrintOpts) => {
        try {
            const { browserWindow, printReport } = await getBrowserWindowForPrinting(e, notePath, "printing");
            browserWindow.webContents.print({}, (success, failureReason) => {
                if (!success && failureReason !== "Print job canceled") {
                    electron.dialog.showErrorBox(t("pdf.unable-to-print"), failureReason);
                }
                e.sender.send("print-done", printReport);
                browserWindow.destroy();
            });
        } catch (err) {
            e.sender.send("print-done", {
                type: "error",
                message: err instanceof Error ? err.message : String(err),
                stack: err instanceof Error ? err.stack : undefined
            });
        }
    });

    electron.ipcMain.on("export-as-pdf", async (e, opts: ExportAsPdfOpts) => {
        const { title, notePath, pageRanges } = opts;
        try {
            const { browserWindow, printReport } = await getBrowserWindowForPrinting(e, notePath, "exporting_pdf");

            async function print() {
                const filePath = electron.dialog.showSaveDialogSync(browserWindow, {
                    defaultPath: coreUtils.formatDownloadTitle(title, "file", "application/pdf"),
                    filters: [
                        {
                            name: t("pdf.export_filter"),
                            extensions: ["pdf"]
                        }
                    ]
                });
                if (!filePath) return;

                let buffer: Buffer;
                try {
                    buffer = await browserWindow.webContents.printToPDF({
                        ...getPdfPageOptions(withReportedPageSize(opts, printReport)),
                        pageRanges: pageRanges || undefined,
                        generateDocumentOutline: true,
                        generateTaggedPDF: true,
                        printBackground: true
                    });
                } catch (_e) {
                    electron.dialog.showErrorBox(t("pdf.unable-to-export-title"), t("pdf.unable-to-export-message"));
                    return;
                }

                try {
                    await fs.writeFile(filePath, buffer);
                } catch (_e) {
                    electron.dialog.showErrorBox(t("pdf.unable-to-export-title"), t("pdf.unable-to-save-message"));
                    return;
                }

                electron.shell.openPath(filePath);
            }

            try {
                await print();
            } finally {
                e.sender.send("print-done", printReport);
                browserWindow.destroy();
            }
        } catch (err) {
            e.sender.send("print-done", {
                type: "error",
                message: err instanceof Error ? err.message : String(err),
                stack: err instanceof Error ? err.stack : undefined
            });
        }
    });

    electron.ipcMain.on("export-as-pdf-preview", async (e, opts: PreviewOpts) => {
        const { notePath, liveJobId, requestId, pageRanges } = opts;
        const live = typeof liveJobId === "number";
        try {
            const { webContents, printReport, dispose } = await getPrintTarget(e, notePath, "exporting_pdf", live);

            try {
                const buffer = await webContents.printToPDF({
                    ...getPdfPageOptions(withReportedPageSize(opts, printReport)),
                    pageRanges: pageRanges || undefined,
                    generateDocumentOutline: true,
                    generateTaggedPDF: true,
                    printBackground: true
                });

                e.sender.send("export-as-pdf-preview-result", { buffer, notePath, requestId });
            } catch (err) {
                const message = err instanceof Error ? err.message : String(err);
                e.sender.send("export-as-pdf-preview-result", { notePath, requestId, error: message });
            } finally {
                // A live print stays prepared until the print itself is done.
                if (!live) e.sender.send("print-done", printReport);
                dispose();
            }
        } catch (err) {
            // The preview dialog reports the error itself, so no `print-done` goes out.
            e.sender.send("export-as-pdf-preview-result", { notePath, requestId, error: err instanceof Error ? err.message : String(err) });
        }
    });

    electron.ipcMain.on("save-pdf", async (_e, { title, buffer }: { title: string; buffer: Buffer }) => {
        const focusedWindow = electron.BrowserWindow.getFocusedWindow();
        if (!focusedWindow) return;

        const filePath = electron.dialog.showSaveDialogSync(focusedWindow, {
            defaultPath: coreUtils.formatDownloadTitle(title, "file", "application/pdf"),
            filters: [
                {
                    name: t("pdf.export_filter"),
                    extensions: ["pdf"]
                }
            ]
        });
        if (!filePath) return;

        try {
            await fs.writeFile(filePath, Buffer.from(buffer));
        } catch (_e) {
            electron.dialog.showErrorBox(t("pdf.unable-to-export-title"), t("pdf.unable-to-save-message"));
            return;
        }

        electron.shell.openPath(filePath);
    });

    electron.ipcMain.handle("get-printers", async (e) => {
        try {
            const printers = await e.sender.getPrintersAsync();
            return printers.map((p) => {
                // Platform-specific: CUPS uses "printer-location", Windows/mac often expose "location".
                const opts = (p.options ?? {}) as Record<string, string>;
                return {
                    name: p.name,
                    displayName: p.displayName,
                    description: p.description,
                    location: opts["printer-location"] || opts.location || "",
                    isDefault: (p as unknown as { isDefault?: boolean }).isDefault ?? false
                };
            });
        } catch {
            return [];
        }
    });

    electron.ipcMain.on("print-from-preview", async (e, opts: PrintFromPreviewOpts) => {
        const { notePath, liveJobId, pageRanges, silent, deviceName } = opts;
        const live = typeof liveJobId === "number";
        try {
            const { webContents, printReport, dispose } = await getPrintTarget(e, notePath, "printing", live);

            const printOpts: Electron.WebContentsPrintOptions = {
                ...getPrintPageOptions(withReportedPageSize(opts, printReport)),
                silent,
                deviceName,
                pageRanges: parsePageRangesForPrint(pageRanges),
                printBackground: true
            };

            webContents.print(printOpts, (success, failureReason) => {
                if (!success && failureReason !== "Print job canceled") {
                    electron.dialog.showErrorBox(t("pdf.unable-to-print"), failureReason);
                }
                e.sender.send("print-from-preview-done");
                // Also sent for a live print: it is what restores the sender's window.
                sendPrintDone(e, printReport ?? { type: "single-note" }, live ? liveJobId : undefined);
                dispose();
            });
        } catch (err) {
            e.sender.send("print-from-preview-done");
            sendPrintDone(e, {
                type: "error",
                message: err instanceof Error ? err.message : String(err),
                stack: err instanceof Error ? err.stack : undefined
            }, live ? liveJobId : undefined);
        }
    });
}

/** Sends `print-done`, naming the live print it ends, if any, so the renderer restores only that one. */
function sendPrintDone(e: IpcMainEvent, printReport: unknown, liveJobId: number | undefined) {
    if (liveJobId === undefined) {
        e.sender.send("print-done", printReport);
    } else {
        e.sender.send("print-done", printReport, liveJobId);
    }
}
