import { isHandwritingNote } from "@triliumnext/commons/src/lib/notes.js";
import { render } from "preact";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";


import Component from "./components/component";
import FNote from "./entities/fnote";
import content_renderer from "./services/content_renderer";
import { createFontStylesheet } from "./services/font";
import froca from "./services/froca";
import { waitForPendingRenders } from "./services/pending_renders";
import { isElectron } from "./services/utils";
import { CustomNoteList, useNoteViewType } from "./widgets/collections/NoteList";
import { ParentComponent } from "./widgets/react/react_utils";
import type { HandwritingPrint } from "./widgets/type_widgets/handwriting/handwriting_print";

interface RendererProps {
    note: FNote;
    onReady: (data: PrintReport) => void;
    onProgressChanged?: (progress: number) => void;
}

export type PrintReport = {
    type: "single-note";
    /**
     * The size in CSS pixels of the page that the note fills, for a note printed on a page of its
     * own size, which Electron prints it on in place of the chosen paper.
     */
    pageSize?: { width: number, height: number };
} | {
    type: "collection";
    ignoredNoteIds: string[];
} | {
    type: "error";
    message: string;
    stack?: string;
};

export async function main() {
    const notePath = window.location.hash.substring(1);
    const noteId = notePath.split("/").at(-1);
    console.debug("[print] Rendering the print page for", notePath || "(no note path)");
    if (!noteId) return;

    await import("./print.css");

    // Browser printing relies on @page margins since there's no programmatic control.
    // Electron uses printToPDF() margins instead, so we only inject this for the browser path.
    if (!isElectron()) {
        const style = document.createElement("style");
        style.textContent = "@page { margin: 2cm; }";
        document.head.appendChild(style);
    }

    // The font options declare `--detail-font-family`, which the printed content is drawn in.
    document.head.appendChild(createFontStylesheet(window.glob.fontCss ?? ""));

    const note = await froca.getNote(noteId);
    console.debug("[print] Note loaded:", noteId, note?.type);

    // printToPDF() and the browser print dialog name the document after document.title.
    if (note?.title) {
        document.title = note.title;
    }

    if (!note) {
        reportPrintError(new Error(`The note to print (${noteId}) could not be loaded.`));
    }

    const bodyWrapper = document.createElement("div");
    render(<App note={note} noteId={noteId} />, bodyWrapper);
    document.body.appendChild(bodyWrapper);
}

export function App({ note, noteId }: { note: FNote | null | undefined, noteId: string }) {
    const sentReadyEvent = useRef(false);
    const onProgressChanged = useCallback((progress: number) => {
        if (window.electronApi) {
            window.electronApi.printing.sendPrintProgress(progress);
        } else {
            window.dispatchEvent(new CustomEvent("note-load-progress", { detail: { progress } }));
        }
    }, []);
    const onReady = useCallback((printReport: PrintReport) => {
        if (sentReadyEvent.current) return;
        window.dispatchEvent(new CustomEvent("note-ready", {
            detail: printReport
        }));
        window._noteReady = printReport;
        sentReadyEvent.current = true;
    }, []);
    const props: RendererProps | undefined | null = note && { note, onReady, onProgressChanged };

    // Keep this hook above the early return so hook order stays stable across renders.
    useLayoutEffect(() => {
        if (note) {
            document.body.dataset.noteType = note.type;
        }
    }, [ note ]);

    if (!note || !props) return <Error404 noteId={noteId} />;

    return (
        <>
            {note.type === "book" || note.type === "search"
                ? <CollectionRenderer {...props} />
                : <SingleNoteRenderer {...props} />
            }
        </>
    );
}

export function SingleNoteRenderer({ note, onReady }: RendererProps) {
    const containerRef = useRef<HTMLDivElement>(null);
    // A drawing fills the page without the title.
    const isHandwriting = isHandwritingNote(note.type, note.mime);

    useLayoutEffect(() => {
        let handwriting: HandwritingPrint | false = false;

        async function load() {
            const container = containerRef.current;
            /* v8 ignore next -- @preserve: ref is always attached by the time this layout effect runs */
            if (!container) return;

            if (note.type === "spreadsheet") {
                // Render spreadsheet as HTML tables instead of an image.
                const { renderSpreadsheetToHtml } = await import("@triliumnext/commons/src/lib/spreadsheet/render_to_html");
                const blob = await note.getBlob();
                const html = renderSpreadsheetToHtml(blob?.content ?? "");
                container.innerHTML = html;
            } else {
                if (note.type === "text") {
                    await import("@triliumnext/ckeditor5/src/theme/ck-content.css");
                    await import("@triliumnext/ckeditor5/src/theme/multicolumn.css");
                    await import("@triliumnext/ckeditor5/src/theme/aside.css");
                }
                // A plugin or a handwriting note can be drawn for paper. Otherwise the note prints as its preview.
                handwriting = isHandwriting && await printHandwritingNote(note, container);
                const isDrawn = !!handwriting || (note.type === "plugin" && await printPluginNote(note, container));
                if (!isDrawn) {
                    // Printing preserves full embed nesting (see expandNestedEmbeds). The print page has
                    // no component tree, so a JSX render note mounts under a bare root `Component`.
                    const { $renderedContent } = await content_renderer.getRenderedContent(note, {
                        noChildrenList: true,
                        expandNestedEmbeds: true,
                        mediaEnvironment: "native",
                        parentComponent: new Component()
                    });
                    container.replaceChildren(...$renderedContent);
                }

                // Note types rendered as a mounted component (an AI chat) start their transform
                // passes — mermaid, syntax highlighting, embedded notes — in a layout effect that
                // getRenderedContent does not await. Printing snapshots the page, so wait for those
                // to settle first; otherwise they land after the capture and are missing from the PDF.
                await waitForPendingRenders(container);

                // Wait for all images to load. A lazy image, such as a link embed's favicon, never
                // scrolls into the print window's viewport, so it would fire neither `load` nor `error`.
                const images = Array.from(container.querySelectorAll("img"));
                for (const img of images) {
                    img.loading = "eager";
                }
                await Promise.all(
                    images.map(img => {
                        if (img.complete) return Promise.resolve();
                        return new Promise<void>(resolve => {
                            img.addEventListener("load", () => resolve(), { once: true });
                            img.addEventListener("error", () => resolve(), { once: true });
                        });
                    })
                );
            }

            // Check custom CSS.
            await loadCustomCss(note);

            // Wait for all fonts (including those from custom CSS) to finish loading.
            await document.fonts.ready;
        }

        let cancelled = false;
        load().then(() => requestAnimationFrame(() => {
            if (cancelled) return;
            const pageSize = handwriting ? handwriting.pageSize : undefined;
            if (pageSize) setBrowserPageSize(pageSize);
            onReady({ type: "single-note", ...(pageSize && { pageSize }) });
        })).catch((error: unknown) => {
            if (cancelled) return;
            console.error("[print] Rendering the note failed:", error);
            onReady({
                type: "error",
                message: error instanceof Error ? error.message : String(error),
                stack: error instanceof Error ? error.stack : undefined
            });
        });
        return () => {
            cancelled = true;
        };
    }, [ note ]);

    return <>
        {!isHandwriting && <h1>{note.title}</h1>}
        <main ref={containerRef} />
    </>;
}

/**
 * Fills `element` with what the `print` script of the note's plugin makes of the note, for paper
 * as wide as `element`. The script runs in a sandboxed frame, and its HTML is sanitized before it
 * is placed here. The plugin code is imported on demand, as only a plugin note needs it.
 *
 * @returns `false` when the note type names no such script, and nothing is drawn.
 */
async function printPluginNote(note: FNote, element: HTMLElement) {
    const { printPluginNote: print } = await import("./plugins/plugin_print");
    const content = (await note.getBlob())?.content ?? "";
    const html = await print(note.mime, content, element.clientWidth);
    if (html === undefined) return false;

    element.innerHTML = html;
    return true;
}

/**
 * Fills `element` with the handwriting note drawn for paper. The code is imported on demand, as only
 * a handwriting note needs it.
 *
 * @returns `false` for a note that is not drawn, which prints as its preview.
 */
async function printHandwritingNote(note: FNote, element: HTMLElement) {
    const { renderHandwritingPrint } = await import("./widgets/type_widgets/handwriting/handwriting_print");
    return renderHandwritingPrint((await note.getBlob())?.content ?? "", element);
}

/**
 * Prints the page at `pageSize` without margins in a browser, which reads the page size from the
 * stylesheet. Electron takes it from the print report instead.
 */
function setBrowserPageSize({ width, height }: { width: number, height: number }) {
    if (isElectron()) return;
    const style = document.createElement("style");
    style.textContent = `@page { size: ${width}px ${height}px; margin: 0; }`;
    document.head.appendChild(style);
}

export function CollectionRenderer({ note, onReady, onProgressChanged }: RendererProps) {
    const viewType = useNoteViewType(note);
    // A saved search holds its results as virtual children only once it has run server-side.
    const [ ready, setReady ] = useState(note.type !== "search");
    // The print page has no component tree, so the view's hooks get a bare root `Component`.
    const [ rootComponent ] = useState(() => new Component());

    useEffect(() => {
        if (note.type !== "search") {
            return;
        }

        let cancelled = false;
        console.debug("[print] Running the saved search…");
        void froca.loadSearchNote(note.noteId)
            .then((result) => {
                if (cancelled) return;

                // The query's own errors come back resolved, in `error`.
                if (result?.error) {
                    console.warn("[print] The saved search failed:", result.error);
                    onReady({ type: "error", message: result.error });
                    return;
                }

                console.debug("[print] The saved search run finished.");
                setReady(true);
            })
            .catch((e: unknown) => {
                if (cancelled) return;

                console.warn("[print] Unable to run the saved search being printed:", e);
                onReady({
                    type: "error",
                    message: e instanceof Error ? e.message : String(e),
                    stack: e instanceof Error ? e.stack : undefined
                });
            });
        return () => {
            cancelled = true;
        };
    }, [ note, onReady ]);

    if (!ready) return null;

    return (
        <ParentComponent.Provider value={rootComponent}>
            <CustomNoteList
                viewType={viewType}
                isEnabled
                note={note}
                notePath={note.getBestNotePath().join("/")}
                ntxId="print"
                highlightedTokens={null}
                media="print"
                onReady={async (data: PrintReport) => {
                    await loadCustomCss(note);
                    await document.fonts.ready;
                    onReady(data);
                }}
                onProgressChanged={onProgressChanged}
            />
        </ParentComponent.Provider>
    );
}

export function Error404({ noteId }: { noteId: string }) {
    return (
        <main>
            <p>The note you are trying to print could not be found.</p>
            <small>{noteId}</small>
        </main>
    );
}

export async function loadCustomCss(note: FNote) {
    const printCssNotes = await note.getRelationTargets("printCss");
    const loadPromises: JQueryPromise<void>[] = [];

    for (const printCssNote of printCssNotes) {
        if (!printCssNote || (printCssNote.type !== "code" && printCssNote.mime !== "text/css")) continue;

        const linkEl = document.createElement("link");
        // Relative like the fonts link above, so it resolves under a subpath deployment
        linkEl.href = `api/notes/${printCssNote.noteId}/download`;
        linkEl.rel = "stylesheet";

        const promise = $.Deferred();
        loadPromises.push(promise.promise());
        linkEl.onload = () => promise.resolve();
        linkEl.onerror = () => {
            console.warn(`Unable to load the print stylesheet ${printCssNote.noteId}; printing without it.`);
            promise.resolve();
        };

        document.head.appendChild(linkEl);
    }

    await Promise.allSettled(loadPromises);
}

/** index.ts holds the splash up until the note has rendered. */
window.addEventListener("error", (e) => {
    // A resize that causes another in the same frame is delivered on the next frame; nothing is lost.
    if (String(e.message).startsWith("ResizeObserver loop")) return;
    console.error("[print] Uncaught error in the print page:", e.error ?? e.message);
});
window.addEventListener("unhandledrejection", (e) => console.error("[print] Unhandled rejection in the print page:", e.reason));

export const ready = main().catch((error: unknown) => {
    console.error("[print] The print page failed to render:", error);
    reportPrintError(error);
});

/**
 * Tells the window that opened the print page that it should not wait for a render any longer, so a
 * failure shows as the print report rather than as a print that never starts.
 */
function reportPrintError(error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    const stack = error instanceof Error ? error.stack : undefined;
    window.dispatchEvent(new CustomEvent("note-ready", { detail: { type: "error", message, stack } }));
}
