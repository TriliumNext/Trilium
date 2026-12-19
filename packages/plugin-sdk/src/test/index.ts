/**
 * @module
 * What the end-to-end specs of a plugin import from `@triliumnext/plugin-sdk/test`: the `test`
 * and `expect` of Playwright, with a `trilium` fixture that drives the Trilium instance which
 * `trilium-plugin test` starts with the plugin installed.
 *
 * The fixture owns the selectors of the app, so that a spec names what it means (the preview,
 * the source editor) and survives a change to Trilium's markup.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { type APIRequestContext, expect, type FrameLocator, type Locator, type Page, type Request, test as base } from "@playwright/test";
import {
    parsePluginManifest, PLUGIN_MANIFEST_FILE, type PluginManifest
} from "@triliumnext/commons/src/lib/plugin_manifest.ts";
import type { PluginOptionScope, PluginOptionValues } from "@triliumnext/commons/src/lib/plugin_options.ts";

export { expect };
export type { Locator, Page };

export interface NewNote {
    /** The title of the note. Defaults to a title that no other note of the run has. */
    title?: string;
    content?: string;
    /** One of the MIME types of the manifest. Defaults to the first note type of the plugin. */
    mime?: string;
}

export interface CreatedNote {
    noteId: string;
    title: string;
}

/** What the frame of a sandboxed plugin turned out to reach, as {@link Trilium.probeSandbox} found it. */
export interface SandboxProbe {
    /** The origin of the frame, which is `null` for a sandboxed one. */
    origin: string;
    /**
     * What the frame reached of the things that a sandbox keeps from it, by name: `storage`,
     * `cookie`, `page` (the document of Trilium) and `download` (a file that the frame saved
     * itself), or `request` followed by the address of a
     * request that left the frame. Empty for a frame that is sandboxed.
     */
    reached: string[];
}

/** A page size and its margins, in CSS pixels. */
export interface Paper {
    width: number;
    height: number;
    margin: number;
}

/** A4 with the 2 cm margins that Trilium prints with, at 96 pixels per inch. */
export const A4: Paper = { width: 210 / 25.4 * 96, height: 297 / 25.4 * 96, margin: 20 / 25.4 * 96 };

/** Drives the Trilium instance that holds the plugin under test. */
export class Trilium {
    /** The manifest of the plugin under test. */
    readonly manifest: PluginManifest;
    /** The note that the app shows. */
    readonly note: Locator;
    /** The text of the source editor of a note that uses the split editor. */
    readonly source: Locator;
    /**
     * The picture in the preview of a note that uses the split editor: an image, whose markup
     * {@link previewPicture} reads. It is not there while the note has no picture.
     */
    readonly preview: Locator;
    /** The zoom buttons over the preview, which also hold the buttons of the plugin. */
    readonly previewControls: Locator;
    /** What a `print` export drew, on the print page. */
    readonly printout: Locator;
    /** The pages of a document that the plugin printed with `printDocument()`, while Trilium prints them. */
    readonly printedPages: Locator;

    private noteCount = 0;

    constructor(readonly page: Page, private readonly request: APIRequestContext) {
        this.manifest = parsePluginManifest(JSON.parse(readFileSync(join(PLUGIN_DIR, PLUGIN_MANIFEST_FILE), "utf8")));
        this.note = page.locator(".note-split:not(.hidden-ext) .note-detail");
        this.source = this.note.locator(".note-detail-split-editor .cm-content");
        this.preview = this.note.locator(".svg-preview-root .render-container img");
        this.previewControls = this.note.locator(".svg-preview-controls");
        this.printout = page.locator("body > div > main");
        this.printedPages = page.locator("body.print-live > .plugin-printed-document.print-live-target > .plugin-printed-page");
    }

    /** Creates a note under the root note, of the first note type of the plugin unless `mime` names another. */
    async createNote({ title, content = "", mime }: NewNote = {}): Promise<CreatedNote> {
        const noteTitle = title ?? `${this.manifest.name} ${Date.now()}-${++this.noteCount}`;
        const response = await this.request.post("/etapi/create-note", {
            data: {
                parentNoteId: "root",
                title: noteTitle,
                type: "plugin",
                mime: mime ?? this.manifest.noteTypes?.[0]?.mime,
                content
            }
        });
        expect(response.status(), await response.text()).toBe(201);
        const { note } = await response.json() as { note: { noteId: string } };
        return { noteId: note.noteId, title: noteTitle };
    }

    /** Opens the app on a note and waits until the note is shown. */
    async openNote({ noteId }: CreatedNote) {
        await this.page.goto(`/#root/${noteId}`);
        await expect(this.note.locator(".note-detail-plugin.visible")).toBeVisible({ timeout: 60_000 });
    }

    /**
     * The document that a sandboxed plugin draws the open note in: what its component renders,
     * and the frames that it creates.
     */
    get pluginFrame() {
        return this.note.locator("iframe.plugin-frame").contentFrame().locator("iframe").contentFrame();
    }

    /** The frame of the plugin as an element of the page, which is hidden while the plugin calls `useLoadingSpinner(true)`. */
    get pluginFrameElement() {
        return this.note.locator("iframe.plugin-frame");
    }

    /**
     * The spinner that covers the note while it loads: its content, or the plugin, while it calls
     * `useLoadingSpinner(true)`. It shows only once a load takes longer than a moment.
     */
    get loadingSpinner() {
        return this.note.locator(".note-detail-loading-overlay");
    }

    /**
     * The document that the `highlight` script of the plugin runs in, which is not shown. It is
     * there once a note of a type that names the script has shown its source.
     */
    get highlighterFrame() {
        return this.page.locator("iframe.plugin-highlighter-frame").contentFrame().locator("iframe").contentFrame();
    }

    /**
     * Tries, from the frame of the sandboxed plugin that draws the open note, or from `frame`, such
     * as the page of a resource that the plugin frames, what neither must be able to do: read the storage, the cookie or the page of Trilium, and send a request
     * to Trilium or to another server by `fetch`, an image, a frame, a link opened in a new
     * window, or by loading another page in the top window or in its own place.
     *
     * The last attempt ends the frame where it succeeds and where it is refused alike, so the
     * note shows nothing afterwards. Call it at the end of a spec, for an inner frame first.
     */
    async probeSandbox(frame: FrameLocator = this.pluginFrame): Promise<SandboxProbe> {
        const marker = "trilium-sandbox-probe";
        const requests = new Set<string>();
        const onRequest = (request: Request) => {
            if (request.url().includes(marker)) requests.add(request.url());
        };
        // The browser announces a request that its policy then refuses, which never leaves it.
        const onRequestFailed = (request: Request) => {
            if (request.failure()?.errorText === "csp") requests.delete(request.url());
        };
        this.page.context().on("request", onRequest);
        this.page.context().on("requestfailed", onRequestFailed);
        let downloaded = false;
        const onDownload = () => {
            downloaded = true;
        };
        this.page.on("download", onDownload);

        const body = frame.locator("body");
        const origins = [ new URL(this.page.url()).origin, "https://sandbox-probe.invalid" ];
        const inside = await body.evaluate(async (_, { origins, marker }) => {
            const reached: string[] = [];
            const attempt = (name: string, read: () => unknown) => {
                try {
                    read();
                    reached.push(name);
                } catch {
                    // Refused, as it should be.
                }
            };
            // The storage of the origin. A page can put an object of its own in place of
            // `localStorage`, as the draw.io editor does, which keeps nothing in the origin.
            attempt("storage", () => (
                localStorage instanceof Storage ? localStorage.length : indexedDB.open(marker)));
            attempt("cookie", () => document.cookie);
            attempt("page", () => window.top?.document.title);
            // A download that the frame starts itself, where a plugin has to hand the file to Trilium.
            const link = Object.assign(document.createElement("a"), {
                href: URL.createObjectURL(new Blob([ marker ])), download: `${marker}.txt`
            });
            document.body.append(link);
            link.click();
            link.remove();

            for (const origin of origins) {
                const url = (by: string) => `${origin}/?${marker}=${by}`;
                await fetch(url("fetch")).catch(() => {});
                await new Promise<void>((resolve) => {
                    const image = new Image();
                    image.onload = image.onerror = () => resolve();
                    image.src = url("image");
                });
                document.body.append(Object.assign(document.createElement("iframe"), { src: url("frame"), hidden: true }));
                window.open(url("window"));
                attempt("top", () => {
                    if (window.top) window.top.location.href = url("top");
                    throw new Error("The request, if any, tells.");
                });
            }
            return { origin: window.origin, reached };
        }, { origins, marker });

        // Asked for last and apart: the frame is gone once it loads another page, or fails to.
        await body.evaluate((_, url) => {
            location.href = url;
        }, `${origins[1]}/?${marker}=self`).catch(() => {});
        await this.page.waitForTimeout(1_500);
        this.page.context().off("request", onRequest);
        this.page.context().off("requestfailed", onRequestFailed);
        this.page.off("download", onDownload);

        return {
            origin: inside.origin,
            reached: [ ...inside.reached, ...(downloaded ? [ "download" ] : []), ...[ ...requests ].map((url) => `request ${url}`) ]
        };
    }

    /**
     * The pane of the open note. It has the class `full-content-width` for a note that takes the
     * full width of the content.
     */
    get noteSplit() {
        return this.page.locator(".note-split:not(.hidden-ext)");
    }

    /**
     * The color that a custom property of the theme of the app gives, such as
     * `--left-pane-background-color`, resolved as a browser computes a color: `rgb(243, 243, 243)`.
     */
    async themeColor(property: string) {
        return this.page.evaluate((name) => {
            const probe = document.createElement("span");
            probe.style.color = `var(${name})`;
            document.body.append(probe);
            const color = getComputedStyle(probe).color;
            probe.remove();
            return color;
        }, property);
    }

    /** The CSS `font-family` list of the interface of the app, which the user can choose. */
    async interfaceFontFamily() {
        return this.page.evaluate(() => getComputedStyle(document.body).fontFamily);
    }

    /** Gives a note a label, such as `readOnly`. */
    async addLabel({ noteId }: CreatedNote, name: string, value = "") {
        const response = await this.request.post("/etapi/attributes", {
            data: { noteId, type: "label", name, value }
        });
        expect(response.status(), await response.text()).toBe(201);
    }

    /**
     * The badge of a read-only note, next to its title. A click makes the note editable for the
     * view, and the badge then reads that it is temporarily editable.
     */
    get readOnlyBadge() {
        return this.page.locator(".note-split:not(.hidden-ext) .title-row").locator(".read-only-badge, .temporarily-editable-badge");
    }

    /** The icon of the open note, next to its title. Its class is the icon of the note. */
    get noteIcon() {
        return this.page.locator(".note-split:not(.hidden-ext) .title-row .note-icon");
    }

    /**
     * Opens the menu of the open note and returns its print entry, which has the class
     * `disabled` for a note that cannot be printed.
     */
    async openPrintMenuItem() {
        await this.page.locator(".note-split:not(.hidden-ext) .note-actions > button").click();
        const item = this.page.locator(".tn-popup li.dropdown-item:has(.bx-printer)").first();
        await expect(item).toBeVisible();
        return item;
    }

    /**
     * Agrees to the download in the dialog that `download()` of a plugin resource opens, and waits
     * until the dialog closes, which it does once the resource is installed. A test run keeps what
     * it downloads in `.trilium-test-resources`, so only the first run downloads.
     */
    async acceptResourceDownload(timeout = 300_000) {
        const dialog = this.page.locator(".modal.resource-download-dialog.show");
        // Named Download, or Verify when the files are in place and only their hash is to be checked.
        await dialog.locator(".btn-primary").click();
        await expect(dialog).toHaveCount(0, { timeout });
    }

    /** The button under an empty note that writes the sample of the given name to it. */
    sample(name: string) {
        return this.note.locator(".note-content-switcher").getByText(name, { exact: true });
    }

    /** The row of a note in the note tree. */
    treeNote({ title }: CreatedNote) {
        return this.page.locator(".tree-wrapper .fancytree-node", { hasText: title });
    }

    /** A button of the plugin over the preview, by the title that the plugin gave it. */
    previewAction(title: string) {
        return this.note.getByRole("button", { name: title, exact: true });
    }

    /** Replaces the content of the source editor by typing, as a user does. */
    async typeSource(text: string) {
        await this.source.click();
        await this.page.keyboard.press("ControlOrMeta+a");
        await this.page.keyboard.press("Delete");
        await this.page.keyboard.insertText(text);
    }

    /** The options of the plugin, as the server holds them. */
    async pluginOptions() {
        const response = await this.request.get(`/api/plugins/${this.manifest.id}/options`);
        expect(response.status()).toBe(200);
        return await response.json() as PluginOptionValues;
    }

    /**
     * Writes an option of the plugin, as `usePluginOptions()` does. An empty value removes it.
     * The specs share one instance, so a spec that changes a setting can put it back.
     */
    async setPluginOption(scope: PluginOptionScope, key: string, value: string) {
        const path = `api/plugins/${this.manifest.id}/options/${scope}/${encodeURIComponent(key)}`;
        // The internal API wants the CSRF token of the page, which it reads from `glob`.
        const status = await this.page.evaluate(async ({ path, value }) => {
            const { csrfToken } = (window as unknown as { glob: { csrfToken: string } }).glob;
            const response = await fetch(path, {
                method: "PUT",
                headers: { "Content-Type": "application/json", "x-csrf-token": csrfToken },
                body: JSON.stringify({ value })
            });
            return response.status;
        }, { path, value });
        expect(status).toBe(204);
    }

    /** The content of the note as the server holds it. */
    async savedContent({ noteId }: CreatedNote) {
        const response = await this.request.get(`/etapi/notes/${noteId}/content`);
        expect(response.status()).toBe(200);
        return response.text();
    }

    /**
     * The picture that the preview of the split editor shows, as SVG markup, or nothing while it
     * shows none. The preview is an image, so a spec cannot look for an element in it.
     */
    async previewPicture() {
        if (await this.preview.count() === 0) return "";
        return this.preview.evaluate(async (image: HTMLImageElement) => (await fetch(image.src)).text());
    }

    /**
     * The picture that the note saved of itself, as SVG markup, once it has one. This is what
     * note lists, tooltips and included notes show of the note.
     */
    async savedPicture({ noteId }: CreatedNote) {
        let picture = "";
        await expect(async () => {
            const response = await this.request.get(`/api/images/${noteId}/picture.svg`);
            expect(response.status()).toBe(200);
            expect(response.headers()["content-type"]).toContain("image/svg+xml");
            picture = await response.text();
        }).toPass({ timeout: 15_000 });
        return picture;
    }

    /**
     * Opens the print page of a note, laid out as wide as the printable area of `paper`, and
     * waits until Trilium would print it.
     *
     * @throws when the note fails to print, with the message that the user would see.
     */
    async openPrintPage({ noteId }: CreatedNote, paper: Paper = A4) {
        await this.page.setViewportSize({
            width: Math.round(paper.width - 2 * paper.margin),
            height: Math.round(paper.height - 2 * paper.margin)
        });
        // From one print page to another only the fragment changes, which loads nothing.
        await this.page.goto("about:blank");
        await this.page.goto(`/?print#root/${noteId}`);
        const report = await this.page.waitForFunction(
            () => (window as unknown as { _noteReady?: { type: string, message?: string } })._noteReady,
            undefined,
            { timeout: 60_000 }
        );
        const { type, message } = await report.jsonValue() ?? { type: "error" };
        if (type === "error") {
            throw new Error(`The note failed to print: ${message}`);
        }
    }

    /**
     * The number of pages that the open print page takes when a page break falls only between
     * two of `blocks` and never inside one. A print that takes more pages than this cut a block
     * or left a page partly empty.
     */
    async countPagesWithoutCuts(blocks: Locator, paper: Paper = A4) {
        const pageHeight = paper.height - 2 * paper.margin;
        const { boxes, end } = await blocks.evaluateAll((elements) => ({
            boxes: elements.map((element) => {
                const { top, bottom } = element.getBoundingClientRect();
                return { top: top + window.scrollY, bottom: bottom + window.scrollY };
            }),
            end: document.documentElement.scrollHeight
        }));

        // A block that does not fit on its page moves to the next one, with all that follows it.
        let shift = 0;
        let pageEnd = pageHeight;
        for (const { top, bottom } of boxes) {
            while (top + shift >= pageEnd) pageEnd += pageHeight;
            if (bottom + shift > pageEnd && bottom - top <= pageHeight) {
                shift = pageEnd - top;
                pageEnd += pageHeight;
            }
        }
        const lastBottom = Math.max(0, ...boxes.map(({ bottom }) => bottom));
        return Math.max(1, Math.ceil((lastBottom + shift) / pageHeight));
    }

    /**
     * Prints the page to PDF on the paper that its `@page` rules ask for, as a document that names
     * its own page size is printed, and returns the size of each page in points.
     */
    async printedPageSizes() {
        const pdf = (await this.page.pdf({ preferCSSPageSize: true, printBackground: true })).toString("latin1");
        return [ ...pdf.matchAll(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/g) ]
            .map(([ , width, height ]) => ({ width: Number(width), height: Number(height) }));
    }

    /** Prints the open print page to PDF and returns the number of pages. */
    async countPrintedPages(paper: Paper = A4) {
        const pdf = await this.page.pdf({
            width: `${paper.width}px`,
            height: `${paper.height}px`,
            margin: { top: `${paper.margin}px`, bottom: `${paper.margin}px`, left: `${paper.margin}px`, right: `${paper.margin}px` }
        });
        return pdf.toString("latin1").match(/\/Type\s*\/Page(?![a-zA-Z])/g)?.length ?? 0;
    }
}

const PLUGIN_DIR = process.env.TRILIUM_PLUGIN_DIR ?? process.cwd();

export const test = base.extend<{ trilium: Trilium }>({
    trilium: async ({ page, request }, use) => {
        await use(new Trilium(page, request));
    }
});
