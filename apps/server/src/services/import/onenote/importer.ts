/**
 * Creates the Trilium note tree from a OneNote selection. Mirrors the structure of the existing
 * file-based importers (see packages/trilium-core/src/services/import/enex.ts): build a container,
 * then child notes, reporting progress through a TaskContext of type "importNotes" so the existing
 * client-side import toasts apply unchanged.
 */

import {
    extractYouTubeVideoId, HANDWRITING_MIME, type OneNoteFolderRef, type OneNoteSectionSelection, type SerializedImage,
    serializeImportedHandwriting, type SerializedTextBox, TEXT_BOX_PADDING
} from "@triliumnext/commons";
import { becca, type BNote, cls, date_utils, getLog, imageService, note_service as noteService, protected_session as protectedSession, resolveYouTubePreview, TaskContext } from "@triliumnext/core";
import { t } from "i18next";
import { parse } from "node-html-parser";

import sql from "../../sql.js";
import converter, { ONENOTE_ATTACHMENT_CLASS, type PageLayout } from "./converter.js";
import graph, { type AccessTokenProvider, type OneNotePage, sanitizeGraphUrl } from "./graph.js";
import { inkmlToStrokes } from "./inkml.js";
import { type LinkTarget, rewritePageLinks } from "./links.js";
import { type FailedPageReport, type FailedSectionReport, type ImportReportData, renderImportReport } from "./report.js";

interface FetchedPage {
    /**
     * The Graph API page id, preserved on the imported note as `#oneNotePageId` so a later pass
     * (re-import dedup, retrying failed pages) can map the note back to its OneNote page. Distinct
     * from {@link pageId}, the GUID OneNote uses in `onenote:` links.
     */
    id: string;
    title: string;
    /** OneNote's indentation level in the page list: 0 for a top-level page, 1+ for a subpage. */
    level: number;
    /** The OneNote page-id GUID, used to resolve cross-page links to the note created for this page. */
    pageId?: string;
    html: string;
    /** The unmodified HTML returned by the Graph API, kept only when debug mode is on. */
    rawHtml: string;
    /** The unmodified InkML (handwriting) returned by the Graph API, kept only when debug mode is on. */
    rawInkml: string;
    /** The ink and the layout of a page that holds ink, which is imported as a handwriting note. */
    handwriting?: HandwritingDraft;
    /** Binary resources (images, file attachments) referenced by the page, downloaded up front. */
    resources: DownloadedResource[];
    /** How many of the page's resources failed to download (skipped, reported in the import report). */
    failedResourceCount: number;
    /**
     * OneNote's page creation timestamp (ISO 8601), preserved on the imported note. The authored
     * date from the page HTML's `<meta name="created">` when available — the date OneNote itself
     * displays, which survives page moves/copies and notebook migrations — otherwise the Graph
     * page object's `createdDateTime` (re-stamped by those operations; placeholder pages have no
     * HTML to read the authored date from).
     */
    createdDateTime?: string;
    /** OneNote's last-modified timestamp (ISO 8601), preserved on the imported note. */
    lastModifiedDateTime?: string;
    /**
     * Set when the page's content could not be fetched (after retries). The page is imported as a
     * placeholder note carrying this error instead of aborting the whole import: one poisoned page
     * must not cost the user hours of already-fetched work.
     */
    fetchError?: string;
}

/**
 * Aborts the import once this many pages in a row fail to fetch. A streak this long means the
 * failure is systemic (expired token, service outage) rather than page-specific, and failing fast
 * beats producing a tree of nothing but placeholders. Mirrors the Obsidian importer's threshold.
 */
const MAX_CONSECUTIVE_PAGE_FAILURES = 5;

/**
 * Aborts the import once this many non-protected sections fail to enumerate without a successful one
 * in between. A section whose page list can't be listed normally becomes a placeholder folder, but a
 * streak of such failures means a systemic problem (expired token, Graph outage) rather than
 * individual bad sections — failing fast beats marking a placeholder-only tree "successful".
 * Password-protected sections are skipped, not counted: a structured 403/20185 is a known per-section
 * condition, so it neither trips the breaker nor resets the streak (so a systemic run interleaved with
 * locked sections still trips). Only a genuine success resets the streak.
 */
const MAX_CONSECUTIVE_SECTION_FAILURES = 5;

interface DownloadedResource {
    /** The Graph resource URL as it still appears in the converted HTML; used to match references. */
    url: string;
    kind: "image" | "file";
    /** Original filename for attachments; a base name (no extension) for images. */
    title: string;
    mime: string;
    content: Uint8Array;
}

interface FetchedSection {
    /** The Graph API section id, preserved on the section note (as `#oneNoteSectionId`) when the
     *  section is imported as a placeholder, so a later "retry failed sections" pass can re-fetch it. */
    id: string;
    title: string;
    createdDateTime?: string;
    lastModifiedDateTime?: string;
    groupPath: OneNoteFolderRef[];
    notebookId: string;
    notebookTitle: string;
    notebookCreatedDateTime?: string;
    notebookLastModifiedDateTime?: string;
    pages: FetchedPage[];
    /**
     * Set when the section's page list could not be fetched (e.g. an encrypted/password-protected
     * section, which Graph rejects). The section is imported as an empty placeholder folder carrying
     * this error — holding its place in the tree so import order is preserved — rather than skipped,
     * so the user sees where it belongs and can unlock and re-import it.
     */
    fetchError?: string;
    /** Whether {@link fetchError} was caused by the section being password-protected: drives a friendlier
     *  placeholder message and a lock icon, distinguishing it from other (transient) section failures. */
    passwordProtected?: boolean;
}

/**
 * Runs the whole import in the background — the caller does not await it, because a large notebook can
 * take far longer than the client's HTTP request timeout. Progress, completion and failure are all
 * reported over the WebSocket via the "importNotes" TaskContext, so this never throws to the caller:
 * any error is caught and surfaced as a task error toast instead.
 */
export async function importSelection({ getAccessToken, parentNoteId, sections, taskId, debug = false, shrinkImages = false }: { getAccessToken: AccessTokenProvider; parentNoteId: string; sections: OneNoteSectionSelection[]; taskId: string; debug?: boolean; shrinkImages?: boolean }): Promise<void> {
    const taskContext = TaskContext.getInstance(taskId, "importNotes", { safeImport: true, shrinkImages });
    const startedAtMs = Date.now();
    graph.resetThrottleStats();

    // While Graph is throttling, no page completes and the progress count sits still — for up to an
    // hour — which looks exactly like a hang; users have killed healthy multi-hour imports (losing all
    // fetched work, since notes are only committed at the end) over it. So the first gate extension
    // flips the toast to a "waiting out rate limiting" phase, and the next completed unit of work flips
    // it back (clearThrottledPhase below). The extra flag keeps a sustained throttle — which re-fires
    // the listener on every retry — from re-sending an identical message each time.
    let throttleReported = false;
    graph.setThrottleListener(() => {
        if (!throttleReported) {
            throttleReported = true;
            taskContext.reportPhase("throttled");
        }
    });
    const clearThrottledPhase = () => {
        throttleReported = false;
        taskContext.clearPhase();
    };

    try {
        // Phase 1: pull everything over the network first, so note creation can run in a single
        // synchronous transaction afterwards.

        // Enumerate every selected section's pages up front so the total page count is known before
        // any content is fetched — this lets the client show a real progress bar rather than a bare count.
        const sectionPages: { section: OneNoteSectionSelection; pages: OneNotePage[]; error?: string; passwordProtected?: boolean }[] = [];
        let consecutiveSectionFailures = 0;
        for (const section of sections) {
            // A section whose page list can't be fetched doesn't abort the whole import: it is tagged
            // with the error here and imported as a placeholder folder below, holding its place so the
            // rest of the selection still imports in order. This covers e.g. encrypted/password-protected
            // sections — which Graph rejects outright — as well as any other per-section Graph failure.
            try {
                sectionPages.push({ section, pages: await graph.listPages(getAccessToken, section.id) });
                consecutiveSectionFailures = 0;
                clearThrottledPhase();
            } catch (e: unknown) {
                const rawMessage = e instanceof Error ? e.message : String(e);
                // A password-protected section is a user-fixable, expected case, so replace Graph's opaque
                // "HTTP 403: 20185: Encrypted sections are not accessible." with actionable guidance. The
                // raw error is still logged for diagnosis.
                const passwordProtected = graph.isEncryptedSectionError(e);
                const error = passwordProtected ? t("onenote_import.protected-section-error") : rawMessage;
                getLog().error(`OneNote import: could not list the pages of section '${section.title}' (${section.id}); it will be imported as a placeholder: ${rawMessage}`);
                sectionPages.push({ section, pages: [], error, passwordProtected });

                // Only unexpected failures count toward the circuit breaker. A password-protected section
                // is a known per-section condition, not a failure signal, so it is skipped entirely — it
                // neither increments the streak nor resets it. Skipping (rather than resetting) is what
                // keeps a systemic run of failures *interleaved* with locked sections tripping the breaker,
                // instead of each protected response masking the outage. Only a genuine success (above)
                // resets, since it proves real pages came back and the pipeline is healthy.
                if (!passwordProtected && ++consecutiveSectionFailures > MAX_CONSECUTIVE_SECTION_FAILURES) {
                    throw new Error(`Aborting the OneNote import: ${consecutiveSectionFailures} sections failed to list their pages without a successful one in between, which points to a systemic problem (expired authentication, Graph outage) rather than individual unreadable sections. Last error: ${rawMessage}`);
                }
            }
        }
        taskContext.setTotalCount(sectionPages.reduce((total, entry) => total + entry.pages.length, 0));

        const fetched: FetchedSection[] = [];
        let consecutivePageFailures = 0;
        for (const { section, pages, error, passwordProtected } of sectionPages) {
            // A section whose pages couldn't be listed keeps its slot in `fetched` (so import order is
            // preserved) but carries the error instead of pages — createNotes renders it as a placeholder.
            if (error !== undefined) {
                fetched.push(toFetchedSection(section, [], error, passwordProtected));
                continue;
            }
            const fetchedPages: FetchedPage[] = [];
            for (const page of pages) {
                // The Graph fetch and the local processing (HTML/InkML conversion, resource discovery)
                // are guarded separately. Only a failed *fetch* counts toward the circuit breaker: a run
                // of fetch failures means a systemic problem (expired auth, Graph outage) worth aborting
                // for, whereas a page that fetches but fails to convert is an isolated bad page that must
                // become a placeholder without dragging the whole import down.
                let rawHtml: string;
                let inkml: string;
                try {
                    ({ html: rawHtml, inkml } = await graph.getPageContent(getAccessToken, page.id));
                    consecutivePageFailures = 0;
                } catch (e: unknown) {
                    consecutivePageFailures++;
                    const message = e instanceof Error ? e.message : String(e);
                    getLog().error(`OneNote import: could not fetch page '${page.title}' (${page.id}); a placeholder note will be imported instead: ${message}`);
                    if (consecutivePageFailures > MAX_CONSECUTIVE_PAGE_FAILURES) {
                        throw new Error(`Aborting the OneNote import: ${consecutivePageFailures} pages in a row failed to fetch, which points to a systemic problem rather than individual broken pages. Last error: ${message}`);
                    }
                    fetchedPages.push(buildPlaceholderPage(page, message));
                    clearThrottledPhase();
                    taskContext.increaseProgressCount();
                    continue;
                }

                try {
                    const html = converter.convertPageHtml(rawHtml);
                    const { resources, failedResourceCount } = await downloadPageResources(getAccessToken, page.title, html);
                    fetchedPages.push({ id: page.id, title: page.title, level: page.level, pageId: page.pageId, html, rawHtml, rawInkml: inkml, handwriting: buildHandwritingDraft(inkml, rawHtml), resources, failedResourceCount, createdDateTime: converter.extractPageCreatedDate(rawHtml) ?? page.createdDateTime, lastModifiedDateTime: page.lastModifiedDateTime });
                } catch (e: unknown) {
                    const message = e instanceof Error ? e.message : String(e);
                    getLog().error(`OneNote import: fetched page '${page.title}' (${page.id}) but could not process its content; a placeholder note will be imported instead: ${message}`);
                    fetchedPages.push(buildPlaceholderPage(page, message));
                }
                clearThrottledPhase();
                taskContext.increaseProgressCount();
            }
            fetched.push(toFetchedSection(section, fetchedPages));
        }

        // Phase 2: create the note tree.
        const { rootNoteId, videoPages } = sql.transactional(() => createNotes(parentNoteId, fetched, debug, shrinkImages, startedAtMs));

        // Phase 3: the previews of videos are stored as attachments, so they wait for their notes.
        await resolveVideoPreviews(videoPages);

        taskContext.taskSucceeded({ parentNoteId, importedNoteId: rootNoteId });
    } catch (e: unknown) {
        getLog().error(`OneNote import failed: ${e instanceof Error ? (e.stack ?? e.message) : e}`);
        taskContext.reportError(e instanceof Error ? e.message : String(e));
    } finally {
        graph.setThrottleListener(null);
    }
}

/** Copies a selected section's metadata into a {@link FetchedSection}, attaching its fetched pages and
 *  (when its page list couldn't be loaded) the error that turns it into a placeholder folder. */
function toFetchedSection(section: OneNoteSectionSelection, pages: FetchedPage[], fetchError?: string, passwordProtected?: boolean): FetchedSection {
    return {
        id: section.id,
        title: section.title,
        createdDateTime: section.createdDateTime,
        lastModifiedDateTime: section.lastModifiedDateTime,
        groupPath: section.groupPath,
        notebookId: section.notebookId,
        notebookTitle: section.notebookTitle,
        notebookCreatedDateTime: section.notebookCreatedDateTime,
        notebookLastModifiedDateTime: section.notebookLastModifiedDateTime,
        pages,
        fetchError,
        passwordProtected
    };
}

/** A content-less stand-in for a page that could not be fetched or processed; imported so the tree and
 *  cross-page links stay intact and the failure is reported (see {@link FetchedPage.fetchError}). */
function buildPlaceholderPage(page: OneNotePage, error: string): FetchedPage {
    return { id: page.id, title: page.title, level: page.level, pageId: page.pageId, html: "", rawHtml: "", rawInkml: "", resources: [], failedResourceCount: 0, fetchError: error, createdDateTime: page.createdDateTime, lastModifiedDateTime: page.lastModifiedDateTime };
}

function createNotes(parentNoteId: string, sections: FetchedSection[], debug: boolean, shrinkImages: boolean, startedAtMs: number) {
    const parentNote = becca.getNoteOrThrow(parentNoteId);
    const isProtected = parentNote.isProtected && protectedSession.isProtectedSessionAvailable();

    const createFolder = (parentId: string, title: string) =>
        noteService.createNewNote({ parentNoteId: parentId, title, content: "", type: "text", mime: "text/html", isProtected }).note;

    const rootNote = createFolder(parentNoteId, t("onenote_import.root-title"));
    rootNote.addLabel("iconClass", "bx bx-import");

    // Root created; keep the OneNote notebooks/sections/pages in their display order under an inherited
    // #newNotesOnTop (the root above still floats to the top of the target). See cls.setImportOrderPreserved.
    cls.setImportOrderPreserved(true);

    // Created page notes with their content-so-far (resources/ink applied), plus a map from each
    // page's OneNote page-id GUID to its imported note (and title) — both feed the link-resolution pass.
    const createdPages: { note: BNote; original: string; content: string; page: FetchedPage }[] = [];
    const targetByPageId = new Map<string, LinkTarget>();
    const failedPages: FailedPageReport[] = [];
    const failedSections: FailedSectionReport[] = [];

    // Recreate the OneNote hierarchy as folder notes: a folder per notebook, then a folder per section
    // group on the path down to the section, then the section itself. Folders are keyed by their OneNote
    // id (globally unique) so a notebook/group shared by several selected sections is created once, and
    // notebooks/groups that happen to share a title stay apart.
    const folderNotes = new Map<string, string>();

    const ensureFolder = (parentId: string, ref: OneNoteFolderRef, iconClass: string) => {
        let noteId = folderNotes.get(ref.id);
        if (!noteId) {
            const folder = createFolder(parentId, ref.title);
            folder.addLabel("iconClass", iconClass);
            applyOriginalDates(folder, ref.createdDateTime, ref.lastModifiedDateTime);
            noteId = folder.noteId;
            folderNotes.set(ref.id, noteId);
        }
        return noteId;
    };

    for (const section of sections) {
        const notebookRef: OneNoteFolderRef = { id: section.notebookId, title: section.notebookTitle, createdDateTime: section.notebookCreatedDateTime, lastModifiedDateTime: section.notebookLastModifiedDateTime };
        let containerNoteId = ensureFolder(rootNote.noteId, notebookRef, "bx bx-book");
        for (const group of section.groupPath) {
            containerNoteId = ensureFolder(containerNoteId, group, "bx bx-folder");
        }

        const sectionNote = createFolder(containerNoteId, section.title);

        if (section.fetchError !== undefined) {
            // A section whose pages couldn't be listed becomes an empty placeholder folder: it holds the
            // section's place in the tree (so order and hierarchy are preserved), explains itself, and is
            // findable/retryable by label + section id. The report links to this note. A password-protected
            // section — the expected, user-fixable case — gets a lock icon and tailored guidance.
            sectionNote.setContent(section.passwordProtected ? renderProtectedSectionPlaceholder() : renderFailedSectionPlaceholder(section.fetchError));
            sectionNote.addLabel("oneNoteImportFailed");
            sectionNote.addLabel("oneNoteSectionId", section.id);
            if (section.passwordProtected) {
                sectionNote.addLabel("iconClass", "bx bx-lock-alt");
            }
            // Applied after setContent, whose save would otherwise re-stamp the modification date.
            applyOriginalDates(sectionNote, section.createdDateTime, section.lastModifiedDateTime);
            failedSections.push({ title: section.title, notebookTitle: section.notebookTitle, noteId: sectionNote.noteId, error: section.fetchError });
            continue;
        }

        applyOriginalDates(sectionNote, section.createdDateTime, section.lastModifiedDateTime);

        // OneNote pages carry an indentation level (subpages); preserve it by parenting each page under
        // its OneNote parent page rather than flattening every page under the section. Pages arrive in
        // display order (depth-first), so a page's parent always precedes it and already has a note.
        const parentIndexByPage = resolveSubpageParents(section.pages.map((p) => p.level));
        const pageNoteIds: string[] = [];

        for (const [index, page] of section.pages.entries()) {
            const parentIndex = parentIndexByPage[index];
            // A page with ink becomes a handwriting note, which keeps the place of its text and images.
            const draft = page.fetchError === undefined ? page.handwriting : undefined;
            const initialContent = draft ? serializeImportedHandwriting({ paper: "blank", strokes: draft.strokes }) : page.html;
            const { note: pageNote } = noteService.createNewNote({
                parentNoteId: parentIndex >= 0 ? pageNoteIds[parentIndex] : sectionNote.noteId,
                title: page.title,
                content: page.fetchError === undefined ? initialContent : renderFailedPagePlaceholder(page.fetchError),
                type: draft ? "code" : "text",
                mime: draft ? HANDWRITING_MIME : "text/html",
                isProtected
            });
            pageNoteIds[index] = pageNote.noteId;
            pageNote.addLabel("oneNotePageId", page.id);
            if (page.pageId) {
                // Registered for placeholders too, so other pages' links to a failed page resolve to it.
                targetByPageId.set(page.pageId, { noteId: pageNote.noteId, title: page.title });
            }

            if (page.fetchError !== undefined) {
                // A placeholder rather than a gap: it holds the page's spot in the tree (subpages
                // resolve their parent by index), keeps the OneNote timestamps, and is findable by
                // label. The dates are applied here because placeholders skip the second pass below.
                pageNote.addLabel("oneNoteImportFailed");
                failedPages.push({ title: page.title, sectionTitle: section.title, noteId: pageNote.noteId, error: page.fetchError });
                applyOriginalDates(pageNote, page.createdDateTime, page.lastModifiedDateTime);
                continue;
            }

            // Resources need the page note to exist (attachments hang off it), so build the per-page
            // content now: swap Graph URLs for local attachment references. Cross-page links are
            // deferred to a second pass below, once every page has a note to point at.
            let content = draft ? renderLayoutHtml(draft.layout) : page.html;
            if (page.resources.length > 0) {
                content = rewritePageResources(pageNote, content, page.resources, shrinkImages);
            }

            createdPages.push({ note: pageNote, original: initialContent, content, page });

            // Debug aid: keep the unmodified Graph HTML (and InkML, when present) alongside the
            // converted note so the two can be compared when diagnosing conversion issues.
            if (debug) {
                pageNote.saveAttachment({
                    role: "importSource",
                    mime: "text/html",
                    title: "OneNote source.html",
                    content: page.rawHtml
                });
                if (page.rawInkml) {
                    pageNote.saveAttachment({
                        role: "importSource",
                        mime: "application/inkml+xml",
                        title: "OneNote ink.inkml",
                        content: page.rawInkml
                    });
                }
            }
        }
    }

    // Second pass: now that every page has a note, resolve cross-page `onenote:` links and persist the
    // final content. Done once per page (rather than re-saving for resources, then again for links).
    let resolvedLinkCount = 0;
    let unresolvedLinkCount = 0;
    for (const { note, original, content, page } of createdPages) {
        const linkedContent = rewritePageLinks(content, (pageId) => {
            const target = targetByPageId.get(pageId) ?? null;
            if (target) {
                resolvedLinkCount++;
            } else {
                unresolvedLinkCount++;
            }
            return target;
        });
        const finalContent = page.handwriting ? serializeHandwritingPage(page.handwriting, linkedContent) : linkedContent;
        if (finalContent !== original) {
            note.setContent(finalContent);
            void noteService.asyncPostProcessContent(note, finalContent);
        }

        // Preserve OneNote's original timestamps. Must run after setContent, whose save would otherwise
        // re-stamp the modification date with "now".
        applyOriginalDates(note, page.createdDateTime, page.lastModifiedDateTime);
    }

    // Finally, document the import's outcome as the root note's content — the task toast is ephemeral,
    // and for a multi-hour import the user has likely walked away by the time it finishes.
    const allPages = createdPages.map(({ note, page }) => ({ note, page }));
    const throttleStats = graph.getThrottleStats();
    const reportData: ImportReportData = {
        importedPageCount: createdPages.length,
        notebookCount: new Set(sections.map((section) => section.notebookId)).size,
        // Successfully imported sections; the placeholder (failed) ones are counted via failedSections.
        sectionCount: sections.length - failedSections.length,
        durationMs: Date.now() - startedAtMs,
        imageCount: sumResources(allPages, "image", () => 1),
        imageBytes: sumResources(allPages, "image", (resource) => resource.content.length),
        attachmentCount: sumResources(allPages, "file", () => 1),
        attachmentBytes: sumResources(allPages, "file", (resource) => resource.content.length),
        inkPageCount: allPages.filter(({ page }) => page.handwriting !== undefined).length,
        resolvedLinkCount,
        unresolvedLinkCount,
        throttledRequestCount: throttleStats.requestCount,
        throttleWaitMs: throttleStats.waitMs,
        failedSections,
        failedPages,
        failedResources: allPages
            .filter(({ page }) => page.failedResourceCount > 0)
            .map(({ note, page }) => ({ pageTitle: page.title, pageNoteId: note.noteId, failedCount: page.failedResourceCount }))
    };
    rootNote.setContent(renderImportReport(reportData));

    const videoPages = createdPages.filter(({ page }) => !page.handwriting && page.html.includes(YOUTUBE_EMBED_MARKER));
    return { rootNoteId: rootNote.noteId, videoPages };
}

const YOUTUBE_EMBED_MARKER = `data-embed-type="youtube"`;

/**
 * Gives each YouTube video of `pages` the thumbnail, title and favicon of its preview, which
 * `resolveYouTubePreview()` stores as attachments of the note, as the text editor does for a pasted
 * video. A video whose preview cannot be fetched keeps a player without a thumbnail.
 */
async function resolveVideoPreviews(pages: { note: BNote; page: FetchedPage }[]) {
    for (const { note, page } of pages) {
        const root = parse(note.getContent().toString());
        let isChanged = false;
        for (const section of root.querySelectorAll(`section.link-embed[${YOUTUBE_EMBED_MARKER}]`)) {
            const url = section.getAttribute("data-url") ?? "";
            const videoId = extractYouTubeVideoId(url);
            if (!videoId) continue;
            try {
                const { title, favicon, siteName, image } = await resolveYouTubePreview(note.noteId, url, videoId);
                const fields = { "data-title": title, "data-favicon": favicon, "data-site-name": siteName, "data-image": image };
                for (const [ name, value ] of Object.entries(fields)) {
                    if (value) section.setAttribute(name, value);
                }
                isChanged = true;
            } catch (e: unknown) {
                getLog().info(`OneNote import: could not resolve the preview of the video ${url} on page '${page.title}': ${e instanceof Error ? e.message : String(e)}`);
            }
        }
        if (isChanged) {
            note.setContent(root.toString());
            applyOriginalDates(note, page.createdDateTime, page.lastModifiedDateTime);
        }
    }
}

/** The body of a placeholder note standing in for a page whose content could not be fetched. */
function renderFailedPagePlaceholder(error: string): string {
    return `<p>${t("onenote_import.failed-page-placeholder", { error })}</p>`;
}

/** The body of a placeholder folder standing in for a section whose page list could not be fetched. */
function renderFailedSectionPlaceholder(error: string): string {
    return `<p>${t("onenote_import.failed-section-placeholder", { error })}</p>`;
}

/** The body of a placeholder folder standing in for a password-protected section, with the steps to
 *  make it importable. No error is interpolated — the cause is known. */
function renderProtectedSectionPlaceholder(): string {
    return `<p>${t("onenote_import.protected-section-placeholder")}</p>`;
}

/** Totals `value` over every downloaded page resource of the given kind. */
function sumResources(pages: { page: FetchedPage }[], kind: DownloadedResource["kind"], value: (resource: DownloadedResource) => number): number {
    let sum = 0;
    for (const { page } of pages) {
        for (const resource of page.resources) {
            if (resource.kind === kind) {
                sum += value(resource);
            }
        }
    }
    return sum;
}

/**
 * Maps OneNote's flat, display-ordered page list (each page tagged with an indentation `level`) to a
 * parent-child tree. Returns, for each page, the index of its parent page — the nearest preceding page
 * exactly one level shallower — or -1 when the page is top-level and belongs directly under the section.
 *
 * OneNote orders pages depth-first, so a subpage always follows its parent; we track the most recent
 * page seen at each level and discard deeper levels once we step back out, so siblings resolve to the
 * same parent. A subpage whose expected parent level is missing (malformed input) falls back to -1.
 */
export function resolveSubpageParents(levels: number[]): number[] {
    const lastIndexAtLevel: number[] = [];
    return levels.map((level, index) => {
        const parentIndex = level > 0 ? (lastIndexAtLevel[level - 1] ?? -1) : -1;
        lastIndexAtLevel[level] = index;
        lastIndexAtLevel.length = level + 1;
        return parentIndex;
    });
}

/**
 * Applies OneNote's original created/modified timestamps (ISO 8601) to an imported note, falling back
 * to the creation date when the modification date is absent. A no-op when neither is available.
 */
function applyOriginalDates(note: BNote, createdDateTime?: string, lastModifiedDateTime?: string) {
    const utcDateCreated = toUtcDbDate(createdDateTime);
    const utcDateModified = toUtcDbDate(lastModifiedDateTime) ?? utcDateCreated;
    if (utcDateCreated || utcDateModified) {
        note.setDateCreatedAndModified(utcDateCreated, utcDateModified);
    }
}

/** Converts a Graph ISO 8601 timestamp to Trilium's UTC DB format, or undefined if absent/unparseable. */
function toUtcDbDate(isoDateTime: string | undefined): string | undefined {
    if (!isoDateTime) {
        return undefined;
    }
    const date = new Date(isoDateTime);
    return Number.isNaN(date.getTime()) ? undefined : date_utils.utcDateTimeStr(date);
}

/** The ink of a page as the JSON of each stroke, and where its text boxes and images lie. */
interface HandwritingDraft {
    strokes: string[];
    layout: PageLayout;
}

/** Returns the parts of the handwriting note of a page, or `undefined` for a page without ink. */
function buildHandwritingDraft(inkml: string, rawHtml: string): HandwritingDraft | undefined {
    const strokes = inkmlToStrokes(inkml);
    if (!strokes.length) return undefined;
    return { strokes: strokes.map((stroke) => JSON.stringify(stroke)), layout: converter.convertPageLayout(rawHtml) };
}

const LAYOUT_TEXT_ATTRIBUTE = "data-onenote-text";
const LAYOUT_IMAGE_ATTRIBUTE = "data-onenote-image";
/** The URL of an image attachment, as the client's `IMAGE_URL_PATTERN`: the only image URL a handwriting note loads. */
const IMAGE_URL_PATTERN = /^api\/attachments\/[a-zA-Z0-9_]+\/image\/[^/?#]*$/;

/**
 * Returns the text boxes and the images of `layout` as one HTML document, each marked with its
 * index, so that `rewritePageResources()` and `rewritePageLinks()` take the page in one pass.
 * `serializeHandwritingPage()` reads the result back.
 */
function renderLayoutHtml({ texts, images }: PageLayout) {
    return [
        ...texts.map(({ html }, index) => `<section ${LAYOUT_TEXT_ATTRIBUTE}="${index}">${html}</section>`),
        ...images.map(({ url }, index) => `<img ${LAYOUT_IMAGE_ATTRIBUTE}="${index}" src="${url.replaceAll("&", "&amp;").replaceAll("\"", "&quot;")}">`)
    ].join("");
}

/**
 * Returns the content of the handwriting note of a page from its ink and the document of
 * `renderLayoutHtml()`, whose resources and links now point into Trilium. An image whose picture
 * was not downloaded is left out.
 */
function serializeHandwritingPage({ strokes, layout }: HandwritingDraft, html: string) {
    const root = parse(html);
    const texts: SerializedTextBox[] = [];
    for (const section of root.querySelectorAll(`section[${LAYOUT_TEXT_ATTRIBUTE}]`)) {
        const box = layout.texts[Number(section.getAttribute(LAYOUT_TEXT_ATTRIBUTE))];
        /* v8 ignore next -- every section is rendered from a box of the layout */
        if (!box) continue;
        texts.push({
            id: `onenote${texts.length + 1}`,
            x: box.x - TEXT_BOX_PADDING.x,
            y: box.y - TEXT_BOX_PADDING.y,
            w: box.width + 2 * TEXT_BOX_PADDING.x,
            ...(layout.fontSize !== undefined && { s: layout.fontSize }),
            html: section.innerHTML
        });
    }

    const images: SerializedImage[] = [];
    for (const img of root.querySelectorAll(`img[${LAYOUT_IMAGE_ATTRIBUTE}]`)) {
        const image = layout.images[Number(img.getAttribute(LAYOUT_IMAGE_ATTRIBUTE))];
        const url = img.attributes.src;
        if (image && IMAGE_URL_PATTERN.test(url)) {
            images.push({ url, x: image.x, y: image.y, w: image.width, h: image.height });
        }
    }
    return serializeImportedHandwriting({ paper: "blank", strokes, images, texts });
}

/**
 * Finds the Graph resource URLs a converted page references (image `src`, attachment-link `href`) and
 * downloads each once. Failures are logged and skipped so one missing resource doesn't abort the whole
 * import; the reference is simply left untouched.
 */
async function downloadPageResources(getAccessToken: AccessTokenProvider, pageTitle: string, html: string): Promise<{ resources: DownloadedResource[]; failedResourceCount: number }> {
    const root = parse(html);

    const refs = new Map<string, Omit<DownloadedResource, "content">>();
    for (const img of root.querySelectorAll("img")) {
        const url = img.getAttribute("src") ?? "";
        if (isGraphResourceUrl(url) && !refs.has(url)) {
            refs.set(url, { url, kind: "image", title: "image", mime: "" });
        }
    }
    for (const anchor of root.querySelectorAll(`a.${ONENOTE_ATTACHMENT_CLASS}`)) {
        const url = anchor.getAttribute("href") ?? "";
        if (isGraphResourceUrl(url) && !refs.has(url)) {
            const title = anchor.textContent.trim() || "attachment";
            refs.set(url, { url, kind: "file", title, mime: anchor.getAttribute("data-mime") || "" });
        }
    }

    if (refs.size === 0) {
        return { resources: [], failedResourceCount: 0 };
    }

    const all = Array.from(refs.values());
    const imageCount = all.filter((ref) => ref.kind === "image").length;
    getLog().info(`OneNote import: page '${pageTitle}' references ${all.length} resource(s) (${imageCount} image(s), ${all.length - imageCount} attachment(s)); downloading with concurrency ${RESOURCE_DOWNLOAD_CONCURRENCY}`);

    // Downloads are independent stateless GETs, so fetch them concurrently — but with a bounded pool,
    // not all at once: an image-heavy page (hundreds of images) would otherwise open hundreds of
    // simultaneous connections, triggering Graph throttling (429) and a large memory spike, which in
    // practice dropped most images and left the note nearly empty. A failed download is skipped.
    const downloaded = await mapWithConcurrency(all, RESOURCE_DOWNLOAD_CONCURRENCY, async (ref) => {
        try {
            const { content, contentType } = await graph.getResource(getAccessToken, ref.url);
            return { ...ref, mime: ref.mime || contentType, content };
        } catch (e: unknown) {
            getLog().error(`OneNote import: could not download resource ${sanitizeGraphUrl(ref.url)}: ${e instanceof Error ? e.message : e}`);
            return null;
        }
    });

    const resources = downloaded.filter((resource): resource is DownloadedResource => resource !== null);
    const failed = all.length - resources.length;
    const totalBytes = resources.reduce((sum, resource) => sum + resource.content.length, 0);
    getLog().info(`OneNote import: page '${pageTitle}' downloaded ${resources.length}/${all.length} resource(s) (${Math.round(totalBytes / 1024)} KiB)${failed > 0 ? `; ${failed} failed and were skipped` : ""}`);
    return { resources, failedResourceCount: failed };
}

/**
 * Caps how many page resources (images, attachments) are downloaded from Graph at once. Kept low
 * because the OneNote API throttles aggressively; the shared throttle gate in graph.ts handles bursts
 * beyond this, but a smaller pool means fewer 429s to recover from in the first place.
 */
const RESOURCE_DOWNLOAD_CONCURRENCY = 4;

/**
 * Maps `items` through `worker` with at most `limit` invocations in flight at once, preserving input
 * order in the result. A small fixed pool of workers each pulls the next item until the list is drained.
 */
export async function mapWithConcurrency<T, R>(items: T[], limit: number, worker: (item: T) => Promise<R>): Promise<R[]> {
    const results = new Array<R>(items.length);
    let next = 0;

    const runWorker = async () => {
        while (next < items.length) {
            const index = next++;
            results[index] = await worker(items[index]);
        }
    };

    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, runWorker));
    return results;
}

/**
 * Re-parses the converted page and swaps each downloaded Graph URL for a local Trilium reference:
 * images become attachment-backed `<img src="api/attachments/…">`, file attachments become Trilium
 * reference links. References whose download failed are left as-is.
 */
function rewritePageResources(note: BNote, html: string, resources: DownloadedResource[], shrinkImages: boolean): string {
    const byUrl = new Map(resources.map((resource) => [resource.url, resource]));
    const root = parse(html);

    for (const img of root.querySelectorAll("img")) {
        const resource = byUrl.get(img.getAttribute("src") ?? "");
        if (!resource) {
            continue;
        }
        const originalName = `${resource.title}.${extensionForMime(resource.mime)}`;
        const { attachmentId, title } = imageService.saveImageToAttachment(note.noteId, resource.content, originalName, shrinkImages);
        if (attachmentId) {
            img.setAttribute("src", `api/attachments/${attachmentId}/image/${encodeURIComponent(title)}`);
        }
    }

    for (const anchor of root.querySelectorAll(`a.${ONENOTE_ATTACHMENT_CLASS}`)) {
        const resource = byUrl.get(anchor.getAttribute("href") ?? "");
        if (!resource) {
            continue;
        }
        const attachment = note.saveAttachment({ role: "file", mime: resource.mime || "application/octet-stream", title: resource.title, content: resource.content });
        anchor.setAttribute("class", "reference-link");
        anchor.removeAttribute("data-mime");
        anchor.setAttribute("href", `#root/${note.noteId}?viewMode=attachments&attachmentId=${attachment.attachmentId}`);
    }

    return root.toString();
}

function isGraphResourceUrl(url: string): boolean {
    return url.startsWith("https://graph.microsoft.com/") && url.includes("/resources/");
}

/** Derives a file extension from a content type (e.g. `image/png` → `png`, `image/svg+xml` → `svg`). */
function extensionForMime(mime: string): string {
    return mime.split("/")[1]?.split("+")[0] || "png";
}

export default { importSelection };
