/**
 * A revision is stored as CKEditor's data downcast output, which is not always self-contained: the
 * constructs whose visible content the note view builds at render time arrive here as empty
 * elements carrying metadata. Rendering the stored HTML on its own therefore shows less than the
 * note does, and in the case of a link preview shows nothing at all (#10707).
 */
import type { RevisionItem, RevisionPojo, RevisionSource } from "@triliumnext/commons";
import { HANDWRITING_MIME } from "@triliumnext/commons/src/lib/notes.js";
import type { ComponentChildren } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import appContext from "../../components/app_context";
import Component from "../../components/component";
import dialog from "../../services/dialog";
import froca from "../../services/froca";
import { diffHtml } from "../../services/html_diff";
import open from "../../services/open";
import options from "../../services/options";
import protectedSessionHolder from "../../services/protected_session_holder";
import server from "../../services/server";
import toast from "../../services/toast";
import utils from "../../services/utils";
import { buildNote } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import type { ModalProps } from "../react/Modal";
import { ParentComponent } from "../react/react_utils";
import RevisionsDialog, {
    RevisionContentDiff, RevisionContentText, seedLinkPreviewTitles
} from "./revisions";

vi.mock("../../services/i18n", () => ({
    t: (key: string, values: Record<string, unknown> = {}) =>
        [ key, ...Object.entries(values).map(([ name, value ]) => `${name}=${value}`) ].join(" ")
}));
// KaTeX checks for standards mode when it loads, and happy-dom has no `document.compatMode`.
vi.hoisted(() => {
    Object.defineProperty(document, "compatMode", { value: "CSS1Compat", configurable: true });
});
const copyHtmlWithToast = vi.hoisted(() => vi.fn());
vi.mock("../../services/clipboard_ext", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../services/clipboard_ext")>()),
    copyHtmlWithToast
}));
// The dialog's content, without Bootstrap's modal around it.
vi.mock("../react/Modal", () => ({
    default: ({ children, header, sidebar, show, onHidden }: ModalProps) => (show
        ? (
            <div className="modal-stub">
                <button className="modal-close" onClick={onHidden} />
                <div className="modal-header">{header}</div>
                <div className="modal-sidebar">{sidebar}</div>
                {children}
            </div>
        )
        : null)
}));
vi.mock("../react/Dropdown", () => ({
    default: ({ children }: { children: ComponentChildren }) => (
        <div className="menu-stub">{children}</div>
    )
}));

/**
 * Every fixture starts with a paragraph that is not the subject of its assertion: DOMPurify running
 * on happy-dom unwraps the outermost element of the fragment it is given (`<p>x</p>` sanitizes to
 * `x`), which real browsers do not do, so the element under test must not be the first one.
 */

/** Renders revision HTML and lets the reference-link lookups (froca, then the icon) settle. */
async function renderRevision(content: string, noteId = "revisedNote") {
    const container = renderInto(<RevisionContentText content={content} noteId={noteId} />);
    await vi.waitFor(() => expect(container.querySelector(".ck-content")).toBeTruthy());
    return container;
}

describe("RevisionContentText", () => {
    it("renders an icon & text link that is stored as an empty element", async () => {
        const container = await renderRevision(
            '<p>before</p><p><span class="link-mention" data-url="https://github.com/TriliumNext/Trilium/issues"'
            + ' data-title="Issues · TriliumNext/Trilium"></span></p><p>after</p>'
        );

        const mention = await vi.waitFor(() => {
            const el = container.querySelector<HTMLAnchorElement>("span.link-mention a.link-embed-mention");
            expect(el).toBeTruthy();
            return el;
        });
        expect(mention?.textContent).toBe("Issues · TriliumNext/Trilium");
        expect(mention?.getAttribute("href")).toBe("https://github.com/TriliumNext/Trilium/issues");
    });

    it("renders a card link preview that is stored as an empty element", async () => {
        const container = await renderRevision(
            '<p>before</p><section class="link-embed" data-url="https://example.com/post" data-title="A post"'
            + ' data-site-name="Example"></section>'
        );

        await vi.waitFor(() => {
            expect(container.querySelector("section.link-embed")?.textContent).toContain("A post");
        });
    });

    it("marks the list items whose first paragraph is aligned", async () => {
        const container = await renderRevision(
            "<p>before</p><ul><li><p style=\"text-align:center;\">a</p></li><li>b</li></ul>");

        await vi.waitFor(() => {
            expect([ ...container.querySelectorAll("li") ].map((item) => item.className))
                .toEqual([ "trilium-list-item-aligned-center", "" ]);
        });
    });

    it("resolves reference link titles against the current note tree", async () => {
        const note = buildNote({ title: "Target note" });
        const container = await renderRevision(
            `<p><a class="reference-link" href="#root/${note.noteId}">Stale title</a></p>`
        );

        // The stored title is whatever it was when the revision was taken; the note view replaces it
        // with the note's own, wrapped in the <span> the theme styles.
        await vi.waitFor(() => {
            const link = container.querySelector("a.reference-link > span");
            expect(link?.textContent).toContain("Target note");
        });
    });

    it("labels a reference to a block of the revised note by the text of the block", async () => {
        const note = buildNote({
            title: "Revised note",
            content: "<p data-trilium-block-id=\"b1\">Opening words</p>"
        });
        const href = `#root/${note.noteId}?block=b1`;
        const container = await renderRevision(
            `<p>before</p><p><a class="reference-link" href="${href}">x</a></p>`,
            note.noteId
        );

        const link = container.querySelector("a.reference-link");
        expect(link).not.toBeNull();
        await vi.waitFor(() => expect(link?.textContent).toBe("Opening words"));
    });

    it("renders the formulas of the revision", async () => {
        const container = await renderRevision(
            "<p>before</p><p><span class=\"math-tex\">\\(a^2\\)</span></p>");
        await vi.waitFor(() => {
            expect(container.querySelector(".math-tex .katex")?.textContent).toContain("a");
        }, { timeout: 4000 });
        expect(container.textContent).not.toContain("\\(");
    });

    it("leaves a preview without a URL alone rather than rendering an empty card", async () => {
        const container = await renderRevision('<p>before</p><p><span class="link-mention" data-title="No URL"></span></p>');

        expect(container.querySelector("a.link-embed-mention")).toBeNull();
    });
});

describe("RevisionContentDiff", () => {
    it("marks the list items whose first paragraph is aligned", async () => {
        const list = "<ul><li><p style=\"text-align:center;\">a</p></li><li>b</li></ul>";
        const container = renderInto(<RevisionContentDiff
            noteContent={`<p>before</p>${list}`}
            itemContent={`<p>after</p>${list}`}
            itemType="text"
        />);

        await vi.waitFor(() => {
            const items = container.querySelectorAll(".ck-content li");
            expect([ ...items ].map((item) => item.className))
                .toEqual([ "trilium-list-item-aligned-center", "" ]);
        });
    });

    it("highlights the changed words of a code note", () => {
        const container = renderInto(<RevisionContentDiff
            noteContent="const a = 1;"
            itemContent="const b = 1;"
            itemType="code"
        />);

        expect(container.querySelector(".revision-diff-removed")?.textContent).toBe("a");
        expect(container.querySelector(".revision-diff-added")?.textContent).toBe("b");
    });

    it("shows a code revision without highlights when it differs too much to diff", () => {
        const numbers = (offset: number) => Array.from({ length: 5000 }, (_, i) => i + offset).join(" ");
        const itemContent = numbers(100_000);
        const container = renderInto(<RevisionContentDiff
            noteContent={numbers(0)}
            itemContent={itemContent}
            itemType="code"
        />);

        expect(container.querySelector(".alert")?.textContent).toBe("revisions.diff_too_large");
        const content = container.querySelector(".revision-diff-code");
        expect(content?.textContent).toBe(itemContent);
        expect(content?.querySelector(".revision-diff-added, .revision-diff-removed")).toBeNull();
    });
});

describe("RevisionsDialog", () => {
    afterEach(() => {
        vi.restoreAllMocks();
        copyHtmlWithToast.mockClear();
    });

    it("offers to copy the edited blocks of an excerpt, which cannot be restored", async () => {
        const { container, fullRevision } = await openDialog("fragment");
        const toolbar = container.querySelector(".revision-toolbar");
        expect(toolbar?.querySelector(".alert.alert-info")).not.toBeNull();
        expect(toolbar?.querySelector("button:has(.bx-history)")).toBeNull();
        const copy = toolbar?.querySelector<HTMLButtonElement>("button:has(.bx-copy)");
        expect(copy).toBeTruthy();

        await act(async () => copy?.click());
        await vi.waitFor(() => expect(copyHtmlWithToast).toHaveBeenCalledOnce());
        expect(copyHtmlWithToast).toHaveBeenCalledWith("<p>kept</p>");

        // Content that is not text is not copied.
        fullRevision.content = new Uint8Array([ 1 ]);
        await act(async () => copy?.click());
        await settle();
        expect(copyHtmlWithToast).toHaveBeenCalledOnce();
    });

    it("offers to restore any other revision, as the footer's main action on mobile", async () => {
        const desktop = await openDialog("manual");
        expect(desktop.container.querySelector(".revision-toolbar .alert")).toBeNull();
        expect(desktop.container.querySelector("button:has(.bx-copy)")).toBeNull();
        const restore = desktop.container
            .querySelector(".revision-toolbar-actions button.btn:has(.bx-history)");
        expect(restore?.classList.contains("btn-secondary")).toBe(true);

        vi.spyOn(utils, "isMobile").mockReturnValue(true);
        const mobile = await openDialog("manual");
        expect(mobile.container.querySelector(".revision-toolbar button:has(.bx-history)"))
            .toBeNull();
        const footerRestore = mobile.container
            .querySelector(".revision-detail-footer button.btn:has(.bx-history)");
        expect(footerRestore?.classList.contains("btn-primary")).toBe(true);
    });

    it("shows the next revision once the selected one is deleted", async () => {
        const second: RevisionPojo = {
            noteId: "revisedNote", revisionId: "rev2", type: "text", mime: "text/html",
            title: "Revised note", source: "manual", dateCreated: "2026-01-02 10:00:00.000+0100",
            content: "<p>second</p>"
        };
        const { container } = await openDialog("manual", [ second ]);
        await vi.waitFor(() => expect(container.textContent).toContain("kept"));

        vi.spyOn(dialog, "confirm").mockResolvedValue(true);
        const deleteButton = container
            .querySelector<HTMLButtonElement>(".revision-toolbar-actions button.bx-trash");
        expect(deleteButton).toBeTruthy();
        await act(async () => deleteButton?.click());

        expect(server.remove).toHaveBeenCalledWith("revisions/rev1");
        const content = container.querySelector(".revision-content");
        await vi.waitFor(() => expect(content?.textContent).toContain("second"));
        expect(content?.textContent).not.toContain("kept");
    });

    it("keeps the selected revision when its deletion is not confirmed", async () => {
        const { container } = await openDialog("manual");
        await vi.waitFor(() => expect(container.textContent).toContain("kept"));
        const confirm = vi.spyOn(dialog, "confirm").mockResolvedValue(false);
        await act(async () => container
            .querySelector<HTMLButtonElement>(".revision-toolbar-actions button.bx-trash")?.click());
        await settle();
        expect(confirm).toHaveBeenCalledOnce();
        expect(server.remove).not.toHaveBeenCalled();
        expect(container.querySelector(".revision-content")?.textContent).toContain("kept");
    });

    it("does not delete a revision that has no id", async () => {
        const { container } = await openDialog("manual", [], null);
        const confirm = vi.spyOn(dialog, "confirm").mockResolvedValue(true);
        const deleteButton = container
            .querySelector<HTMLButtonElement>(".revision-toolbar-actions button.bx-trash");
        expect(deleteButton).toBeTruthy();
        await act(async () => deleteButton?.click());
        await settle();

        expect(confirm).not.toHaveBeenCalled();
        expect(server.remove).not.toHaveBeenCalled();
    });

    it("shows the picture of a handwriting revision instead of diffing its ink", async () => {
        const ink = JSON.stringify({ version: 1, strokes: [ { w: 3, p: [ 1, 2, 3 ] } ] });
        const { container } = await openDialog("manual", [], "rev1", {
            type: "code", mime: HANDWRITING_MIME, content: ink
        });

        await vi.waitFor(() => {
            expect(container.querySelector(".revision-content img")?.getAttribute("src"))
                .toMatch(/^api\/revisions\/rev1\/image\/Revised%20note\?/);
        });
        expect(container.textContent).not.toContain("revisions.highlight_changes");
        expect(container.querySelector(".revision-diff-code, .revision-diff-content")).toBeNull();
        expect(container.textContent).not.toContain("strokes");
    });

    /**
     * Opens the revisions of a note, a text note unless `kind` says otherwise: a first revision whose
     * `source` is given, followed by `others`. The server keeps them in a list that
     * `server.remove()` takes a revision out of.
     */
    async function openDialog(
        source: RevisionSource, others: RevisionPojo[] = [], revisionId: string | null = "rev1",
        kind: Pick<RevisionPojo, "type" | "mime" | "content"> = {
            type: "text", mime: "text/html", content: "<p>kept</p>"
        }
    ) {
        const note = buildNote({ title: "Revised note", content: "<p>now</p>" });
        const revision: RevisionItem = {
            noteId: note.noteId, revisionId: revisionId ?? undefined, type: kind.type, mime: kind.mime,
            title: "Revised note", source, dateCreated: "2026-01-01 10:00:00.000+0100"
        };
        const fullRevision: RevisionPojo = { ...revision, content: kind.content };
        let remaining = [ fullRevision, ...others ];
        vi.spyOn(server, "get").mockImplementation(async (url: string) =>
            (url === `notes/${note.noteId}/revisions`
                ? remaining
                : remaining.find((r) => url === `revisions/${r.revisionId}`) ?? fullRevision));
        vi.spyOn(server, "remove").mockImplementation(async (url: string) => {
            remaining = remaining.filter((r) => url !== `revisions/${r.revisionId}`);
        });
        const component = new Component();
        const container = renderInto(
            <ParentComponent.Provider value={component}>
                <RevisionsDialog />
            </ParentComponent.Provider>
        );
        await act(async () => {
            await component.handleEvent("showRevisions", { noteId: note.noteId });
        });
        await vi.waitFor(() => {
            expect(container.querySelector(".revision-toolbar-actions")).not.toBeNull();
        });
        return { container, fullRevision };
    }

    /** Lets the requests in flight finish. */
    async function settle() {
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
    }
});

describe("RevisionsDialog menu, list and preview", () => {
    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it("saves a revision from the menu of a note without any, and lists it", async () => {
        const { container, note, stored } = await openRevisions([]);
        expect(container.querySelector(".no-items")?.textContent)
            .toContain("revisions.no_revisions");
        expect(container.querySelector(".revision-list")).toBeNull();
        expect(container.querySelector(".menu-stub .bx-trash")).toBeNull();

        const post = vi.spyOn(server, "post").mockImplementation(async () => {
            stored.push(revision({ content: "<p>first save</p>" }));
        });
        const message = vi.spyOn(toast, "showMessage").mockReturnValue(undefined);
        await clickItem(container, "bx-save");

        expect(post).toHaveBeenCalledExactlyOnceWith(`notes/${note.noteId}/revision`);
        expect(message).toHaveBeenCalledWith("revisions.revision_saved");
        await vi.waitFor(() => {
            expect(container.querySelector(".revision-content")?.textContent)
                .toContain("first save");
        });
        expect(container.querySelector(".no-items")).toBeNull();
        expect(listItems(container)).toHaveLength(1);
        expect(container.querySelector(".menu-stub .bx-trash")).not.toBeNull();
    });

    it("saves a named revision, unless the prompt is canceled", async () => {
        const { container, note } = await openRevisions([ revision() ]);
        vi.spyOn(toast, "showMessage").mockReturnValue(undefined);
        const post = vi.spyOn(server, "post").mockResolvedValue(undefined);
        const prompt = vi.spyOn(dialog, "prompt");
        const url = `notes/${note.noteId}/revision`;

        prompt.mockResolvedValueOnce(null);
        await clickItem(container, "bx-purchase-tag");
        expect(prompt).toHaveBeenCalledOnce();
        expect(post).not.toHaveBeenCalled();

        prompt.mockResolvedValueOnce("Before the rewrite");
        await clickItem(container, "bx-purchase-tag");
        expect(post).toHaveBeenLastCalledWith(url, { description: "Before the rewrite" });

        prompt.mockResolvedValueOnce("");
        await clickItem(container, "bx-purchase-tag");
        expect(post).toHaveBeenLastCalledWith(url, { description: undefined });
    });

    it("deletes all revisions only once confirmed", async () => {
        const { container, note } = await openRevisions(
            [ revision(), revision({ revisionId: "rev2" }) ]);
        vi.spyOn(toast, "showMessage").mockReturnValue(undefined);
        const remove = vi.spyOn(server, "remove").mockResolvedValue(undefined);
        const confirm = vi.spyOn(dialog, "confirm").mockResolvedValueOnce(false);
        await clickItem(container, "bx-trash");
        expect(remove).not.toHaveBeenCalled();
        expect(listItems(container)).toHaveLength(2);

        confirm.mockResolvedValueOnce(true);
        await clickItem(container, "bx-trash");
        expect(remove).toHaveBeenCalledExactlyOnceWith(`notes/${note.noteId}/revisions`);
        expect(container.querySelector(".no-items")?.textContent)
            .toContain("revisions.no_revisions");
    });

    it("states the limit of the note, or else of the options, and opens the settings", async () => {
        options.set("revisionSnapshotNumberLimit", "7");
        options.set("revisionSnapshotTimeInterval", "600");
        const limitOf = async (note?: ReturnType<typeof buildNote>) => {
            const { container } = await openRevisions([ revision() ], note);
            return container.querySelector(".menu-stub")?.textContent;
        };
        const build = (limit: string) => buildNote({ title: "N", "#versioningLimit": limit });
        expect(await limitOf()).toContain("revisions.snapshot_limit_value number=7");
        expect(await limitOf()).toContain("revisions.snapshot_interval_value seconds=600");
        expect(await limitOf(build("3"))).toContain("revisions.snapshot_limit_value number=3");
        expect(await limitOf(build("-1"))).toContain("revisions.snapshot_limit_value number=∞");
        // None are kept, which is not the same as having no limit of its own.
        expect(await limitOf(build("0"))).toContain("revisions.snapshot_limit_value number=0");

        const { container } = await openRevisions([ revision() ]);
        const triggerCommand = vi.spyOn(appContext, "triggerCommand").mockReturnValue(undefined);
        await clickItem(container, "bx-cog");
        expect(triggerCommand).toHaveBeenCalledWith("showOptions", { section: "_optionsOther" });
    });

    it("groups the revisions by age and names what each is", async () => {
        // A Thursday.
        vi.useFakeTimers({ toFake: [ "Date" ], now: new Date("2026-06-18T12:00:00") });
        const { container } = await openRevisions([
            revision({
                revisionId: "a", dateCreated: "2026-06-18T09:05:00", description: "Named",
                contentLength: 2048
            }),
            revision({ revisionId: "b", dateCreated: "2026-06-18T08:00:00", source: "auto" }),
            revision({ revisionId: "c", dateCreated: "2026-06-17T23:10:00", source: "llm" }),
            revision({ revisionId: "d", dateCreated: "2026-06-15T10:00:00", source: "etapi" }),
            revision({ revisionId: "e", dateCreated: "2026-06-03T10:00:00", source: "restore" }),
            revision({ revisionId: "f", dateCreated: "2026-03-05T10:00:00", source: undefined }),
            revision({ revisionId: "g", dateCreated: "2025-12-24T10:00:00" })
        ]);

        const headers = [ ...container.querySelectorAll(".revision-group-header") ];
        expect(headers.map((header) => header.textContent)).toEqual([
            "revisions.date_today", "revisions.date_yesterday", "revisions.date_this_week",
            "revisions.date_this_month", "March 2026"
        ]);
        const items = listItems(container);
        const dateOf = (item: Element) => item.querySelector(".revision-item-date")?.textContent;
        expect(items.map(dateOf)).toEqual([
            "09:05", "08:00", "23:10", "Monday · 10:00", "Jun 3 · 10:00", "Mar 5 · 10:00",
            "Dec 24, 2025 · 10:00"
        ]);
        expect(items.map((item) => item.querySelector(".tn-icon")?.classList[1])).toEqual([
            "bx-save", "bx-time-five", "bx-bot", "bx-code-alt", "bx-history", "bx-file", "bx-save"
        ]);
        expect(items[0].querySelector(".revision-item-description")?.textContent).toBe("Named");
        expect(items[1].querySelector(".revision-item-description")).toBeNull();
        // The size and the source are in the tooltip on desktop.
        expect(container.querySelector(".revision-item-meta")).toBeNull();
        expect(tooltipOf(items[0])).toBe([
            "Named", "revisions.source_description_manual", "2026-06-18 09:05 (3 hours ago)",
            utils.formatSize(2048)
        ].join("\n"));
        expect(tooltipOf(items[5])).toContain("revisions.source_description_unknown");
    });

    it("shows the revision picked in the list, and starts over once closed", async () => {
        const { container, component, note } = await openRevisions([
            revision({ content: "<p>one</p>" }),
            revision({ revisionId: "rev2", title: "Older title", content: "<p>two</p>" })
        ]);
        expect(listItems(container)[0].classList.contains("active")).toBe(true);

        await act(async () => listItems(container)[1].click());
        expect(listItems(container).map((item) => item.classList.contains("active")))
            .toEqual([ false, true ]);
        expect(container.querySelector(".revision-title")?.textContent).toBe("Older title");
        await vi.waitFor(() => expect(contentOf(container)).toContain("two"));
        const toggle = () =>
            container.querySelector<HTMLInputElement>(".revision-toolbar .switch-toggle");
        await act(async () => {
            toggle()?.dispatchEvent(new Event("input", { bubbles: true }));
        });
        expect(toggle()?.checked).toBe(false);

        await act(async () => container.querySelector<HTMLElement>(".modal-close")?.click());
        expect(container.querySelector(".modal-stub")).toBeNull();
        await show(component, note.noteId);
        await vi.waitFor(() => {
            expect(listItems(container)[0]?.classList.contains("active")).toBe(true);
        });
        expect(container.querySelector(".revision-title")?.textContent).toBe("Revised note");
        expect(toggle()?.checked).toBe(true);
    });

    it("opens for the note of the active context when none is named", async () => {
        const note = buildNote({ title: "Active" });
        const getCommandContext = vi.fn(() => ({ note }));
        appContext.tabManager =
            { getCommandContext } as unknown as typeof appContext.tabManager;
        const get = vi.spyOn(server, "get").mockResolvedValue([]);
        const component = new Component();
        const container = renderInto(dialogOf(component));
        await act(async () => {
            await component.handleEvent("showRevisions", { ntxId: "ntx1" });
        });
        expect(getCommandContext).toHaveBeenCalledWith("ntx1");
        expect(get).toHaveBeenCalledWith(`notes/${note.noteId}/revisions`);
        await vi.waitFor(() => expect(container.querySelector(".no-items")).not.toBeNull());
    });

    it("stays closed for a note that is gone", async () => {
        const getNote = vi.spyOn(froca, "getNote").mockResolvedValueOnce(null);
        const component = new Component();
        const container = renderInto(dialogOf(component));
        await show(component, "goneNote");
        expect(getNote).toHaveBeenCalledWith("goneNote");
        expect(container.querySelector(".modal-stub")).toBeNull();
    });

    it("changes the description of the saved revision alone", async () => {
        const { container } = await openRevisions([
            revision({ description: "First" }),
            revision({ revisionId: "rev2", description: "Second" })
        ]);
        vi.spyOn(toast, "showMessage").mockReturnValue(undefined);
        Object.assign(server, { patch: vi.fn(async () => undefined) });
        await act(async () => container
            .querySelector<HTMLElement>(".revision-description-display button")?.click());
        const input = container
            .querySelector<HTMLInputElement>(".revision-description-editor input");
        if (!input) throw new Error("The description has no field.");
        await act(async () => {
            input.value = "Renamed";
            input.dispatchEvent(new Event("input", { bubbles: true }));
        });
        await act(async () => {
            input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
        });
        expect([ ...container.querySelectorAll(".revision-item-description") ]
            .map((description) => description.textContent)).toEqual([ "Renamed", "Second" ]);
    });

    it("saves the description on Enter and drops the draft on Escape", async () => {
        const { container } = await openRevisions([ revision({ description: "Old" }) ]);
        vi.spyOn(toast, "showMessage").mockReturnValue(undefined);
        const patch = vi.fn(async () => undefined);
        Object.assign(server, { patch });
        const text = () => container.querySelector(".revision-description-text");
        const field = () =>
            container.querySelector<HTMLInputElement>(".revision-description-editor input");
        const edit = async (value: string, key: string) => {
            await act(async () => container
                .querySelector<HTMLElement>(".revision-description-display button")?.click());
            const input = field();
            if (!input) throw new Error("The description has no field.");
            const before = input.value;
            await act(async () => {
                input.value = value;
                input.dispatchEvent(new Event("input", { bubbles: true }));
            });
            await act(async () => {
                input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
            });
            return before;
        };

        expect(await edit("Dropped", "Escape")).toBe("Old");
        expect(field()).toBeNull();
        expect(text()?.textContent).toBe("Old");
        expect(patch).not.toHaveBeenCalled();

        expect(await edit("New", "Enter")).toBe("Old");
        expect(patch).toHaveBeenCalledExactlyOnceWith("revisions/rev1", { description: "New" });
        expect(field()).toBeNull();
        expect(text()?.textContent).toBe("New");
        expect(container.querySelector(".revision-item-description")?.textContent).toBe("New");

        await edit("", "Enter");
        expect(text()?.classList.contains("empty")).toBe(true);
        expect(container.querySelector(".revision-item-description")).toBeNull();
    });

    it("leaves an Enter and an Escape meant for the IME while a description is composed", async () => {
        const { container } = await openRevisions([ revision({ description: "Old" }) ]);
        vi.spyOn(toast, "showMessage").mockReturnValue(undefined);
        const patch = vi.fn(async () => undefined);
        Object.assign(server, { patch });
        const field = () =>
            container.querySelector<HTMLInputElement>(".revision-description-editor input");
        await act(async () => container
            .querySelector<HTMLElement>(".revision-description-display button")?.click());
        const input = field();
        if (!input) throw new Error("The description has no field.");
        await act(async () => {
            input.value = "서울";
            input.dispatchEvent(new Event("input", { bubbles: true }));
        });
        const press = (key: string, init: KeyboardEventInit = {}) => act(async () => {
            field()?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, ...init }));
        });

        await press("Enter", { isComposing: true });
        expect(patch).not.toHaveBeenCalled();
        expect(field()?.value).toBe("서울");

        const onContainerKeyDown = vi.fn();
        container.addEventListener("keydown", onContainerKeyDown);
        try {
            await press("Escape", { isComposing: true });
            expect(onContainerKeyDown).not.toHaveBeenCalled();
        } finally {
            container.removeEventListener("keydown", onContainerKeyDown);
        }
        expect(patch).not.toHaveBeenCalled();
        expect(field()?.value).toBe("서울");

        await press("Enter");
        expect(patch).toHaveBeenCalledExactlyOnceWith("revisions/rev1", { description: "서울" });
        expect(field()).toBeNull();
    });

    it("downloads a revision, and restores it once confirmed", async () => {
        const { container, note } = await openRevisions([ revision() ]);
        const downloadRevision = vi.spyOn(open, "downloadRevision").mockReturnValue(undefined);
        const press = (icon: string) => act(async () => {
            const button = `button:is(.${icon}, :has(.${icon}))`;
            container.querySelector<HTMLElement>(`.revision-toolbar-actions ${button}`)?.click();
        });
        await press("bx-download");
        expect(downloadRevision).toHaveBeenCalledExactlyOnceWith(note.noteId, "rev1");

        vi.spyOn(toast, "showMessage").mockReturnValue(undefined);
        const post = vi.spyOn(server, "post").mockResolvedValue(undefined);
        const confirm = vi.spyOn(dialog, "confirm").mockResolvedValueOnce(false);
        await press("bx-history");
        expect(post).not.toHaveBeenCalled();
        expect(container.querySelector(".modal-stub")).not.toBeNull();

        confirm.mockResolvedValueOnce(true);
        await press("bx-history");
        expect(post).toHaveBeenCalledExactlyOnceWith("revisions/rev1/restore");
        await vi.waitFor(() => expect(container.querySelector(".modal-stub")).toBeNull());
    });

    it("keeps the actions of a protected revision for an unlocked session", async () => {
        const isAvailable = vi.spyOn(protectedSessionHolder, "isProtectedSessionAvailable");
        for (const unlocked of [ false, true ]) {
            isAvailable.mockReturnValue(unlocked);
            const { container } = await openRevisions([ revision({ isProtected: true }) ]);
            expect(container.querySelectorAll(".revision-toolbar-actions button.bx-download"))
                .toHaveLength(unlocked ? 1 : 0);
        }
    });

    it("switches between the changes of a code revision and its plain content", async () => {
        const { container } = await openRevisions(
            [ revision({ type: "code", mime: "text/plain", content: "old word" }) ],
            buildNote({ title: "Code", type: "code", content: "new word" })
        );
        await vi.waitFor(() => {
            expect(container.querySelector(".revision-diff-added")?.textContent).toBe("old");
        });
        const toggle = container
            .querySelector<HTMLInputElement>(".revision-toolbar .switch-toggle");
        await act(async () => {
            toggle?.dispatchEvent(new Event("input", { bubbles: true }));
        });
        expect(container.querySelector(".revision-diff-added")).toBeNull();
        expect(container.querySelector(".revision-diff-code")?.textContent).toBe("old word");
    });

    it("previews each type of revision in its own way", async () => {
        const preview = async (fields: Partial<RevisionPojo>) => {
            const { container } = await openRevisions([ revision(fields) ]);
            await vi.waitFor(() => {
                expect(container.querySelector(".revision-title")?.nextSibling).toBeTruthy();
            });
            expect(container.querySelector(".switch-toggle")).toBeNull();
            return container;
        };
        const src = (container: Element, tag: string) =>
            container.querySelector(`.revision-content ${tag}`)?.getAttribute("src");

        const svg = "<svg><path d=\"M0 0\"/></svg>";
        expect(src(await preview({ type: "image", mime: "image/svg+xml", content: svg }), "img"))
            .toBe(`data:image/svg+xml,${encodeURIComponent(svg)}`);
        expect(src(await preview({ type: "image", mime: "image/png", content: "QUJD" }), "img"))
            .toBe("data:image/png;base64,QUJD");
        expect(src(await preview({ type: "canvas", title: "A/B" }), "img"))
            .toMatch(/^api\/revisions\/rev1\/image\/A%2FB\?/);
        expect(contentOf(await preview({ type: "book" })))
            .toContain("revisions.preview_not_available");

        const file = (mime: string, content = "") =>
            preview({ type: "file", mime, content, contentLength: 2048 });
        expect(src(await file("audio/mpeg"), "audio")).toBe("api/revisions/rev1/download");
        expect(src(await file("video/mp4"), "video")).toBe("api/revisions/rev1/download");
        expect(src(await file("application/pdf"), "iframe"))
            .toContain("file=/api/revisions/rev1/download&");
        const plain = await file("text/plain", "raw text");
        expect(plain.querySelector(".revision-file-preview-content pre")?.textContent)
            .toBe("raw text");
        expect([ ...plain.querySelectorAll(".file-preview-table td") ]
            .map((cell) => cell.textContent))
            .toEqual([ "text/plain", utils.formatSize(2048) ]);
        expect((await file("application/zip"))
            .querySelector(".revision-file-preview-content")?.textContent)
            .toBe("revisions.preview_not_available");
    });

    it("leaves out a comparison of content that is not text", async () => {
        const { container } = await openRevisions([ revision({ content: new Uint8Array([ 1 ]) }) ]);
        await vi.waitFor(() => {
            expect(contentOf(container)).toContain("revisions.diff_not_available");
        });
    });

    it("slides from the list to a revision and back on a phone", async () => {
        vi.spyOn(utils, "isMobile").mockReturnValue(true);
        vi.spyOn(window, "matchMedia").mockImplementation((media) => Object.assign(
            new EventTarget(), { matches: true, media }) as unknown as MediaQueryList);
        const { component, container, note } = await openRevisions([
            revision({ dateCreated: "2026-01-02T10:00:00", contentLength: 2048 })
        ]);
        expect(container.querySelector(".modal-sidebar")?.childElementCount).toBe(0);
        expect(container.querySelector(".revision-item-meta")?.textContent)
            .toBe(`revisions.source_description_manual · ${utils.formatSize(2048)}`);
        const title = () => container.querySelector(".tn-master-detail-title")?.textContent;
        expect(title()).toBe("revisions.note_revisions");

        await act(async () => listItems(container)[0].click());
        expect(title()).toBe("Jan 2, 2026 · 10:00");
        await act(async () => container
            .querySelector<HTMLElement>(".tn-master-detail-header .bx-chevron-left")?.click());
        expect(title()).toBe("revisions.note_revisions");

        // Opened again, it starts from the list.
        await act(async () => listItems(container)[0].click());
        await act(async () => container.querySelector<HTMLElement>(".modal-close")?.click());
        await show(component, note.noteId);
        await vi.waitFor(() => expect(listItems(container)).toHaveLength(1));
        expect(title()).toBe("revisions.note_revisions");
    });

    function revision(fields: Partial<RevisionPojo> = {}): RevisionPojo {
        return {
            noteId: "", revisionId: "rev1", type: "text", mime: "text/html", title: "Revised note",
            source: "manual", dateCreated: "2026-01-01T10:00:00", content: "<p>kept</p>", ...fields
        };
    }

    /** Opens the dialog for `note`, whose revisions the server reads from `stored`. */
    async function openRevisions(
        stored: RevisionPojo[], note = buildNote({ title: "Revised note" })
    ) {
        for (const item of stored) item.noteId = note.noteId;
        vi.spyOn(server, "get").mockImplementation(async (url: string) =>
            (url === `notes/${note.noteId}/revisions`
                ? [ ...stored ]
                : stored.find((item) => url === `revisions/${item.revisionId}`)));
        const component = new Component();
        const container = renderInto(dialogOf(component));
        await show(component, note.noteId);
        await vi.waitFor(() => {
            expect(container.querySelector(stored.length ? ".revision-title" : ".no-items"))
                .not.toBeNull();
            expect(listItems(container)).toHaveLength(stored.length);
        });
        if (stored.length) {
            // The effects of the shown revision ran, as they ask for its content.
            await vi.waitFor(() => {
                expect(server.get).toHaveBeenCalledWith(`revisions/${stored[0].revisionId}`);
            });
        }
        return { container, component, note, stored };
    }

    function dialogOf(component: Component) {
        return (
            <ParentComponent.Provider value={component}>
                <RevisionsDialog />
            </ParentComponent.Provider>
        );
    }

    async function show(component: Component, noteId: string) {
        await act(async () => {
            await component.handleEvent("showRevisions", { noteId });
        });
    }

    async function clickItem(container: Element, icon: string) {
        const item = container.querySelector(`.menu-stub .${icon}`)
            ?.closest<HTMLElement>(".dropdown-item");
        if (!item) throw new Error(`The menu has no item with ${icon}.`);
        await act(async () => item.click());
    }

    function listItems(container: Element) {
        return [ ...container.querySelectorAll<HTMLElement>(".revision-list .dropdown-item") ];
    }

    function tooltipOf(item: Element) {
        return item.getAttribute("title") ?? item.getAttribute("data-bs-original-title");
    }

    function contentOf(container: Element) {
        return container.querySelector(".revision-content")?.textContent;
    }
});

describe("seedLinkPreviewTitles", () => {
    const mention = '<span class="link-mention" data-url="https://example.com/post" data-title="A post"></span>';

    /** The anchor the seeding put inside the preview, as the diff view would end up rendering it. */
    function seededLink(html: string) {
        const doc = new DOMParser().parseFromString(seedLinkPreviewTitles(html) ?? "", "text/html");
        return doc.querySelector<HTMLAnchorElement>("a.link-embed-mention");
    }

    it("fills a preview with a link carrying the title it displays", () => {
        const link = seededLink(`<p>x</p>${mention}`);
        expect(link?.textContent).toBe("A post");
        expect(link?.getAttribute("href")).toBe("https://example.com/post");
        expect(link?.closest("span.link-mention")).toBeTruthy();

        // No title was ever fetched for this one, so it is named the way the card would name it.
        const untitled = seededLink('<section class="link-embed" data-url="https://example.com/post"></section>');
        expect(untitled?.textContent).toBe("example.com");
    });

    it("leaves a preview naming nothing at all alone rather than adding an empty link", () => {
        expect(seededLink('<span class="link-mention"></span>')).toBeNull();
    });

    it("passes content it has nothing to do with straight through", () => {
        // Identity rather than a re-serialization, so an ordinary diff is untouched by this.
        const plain = "<p>x</p><p><a href='https://example.com'>y</a></p>";
        expect(seedLinkPreviewTitles(plain)).toBe(plain);
        expect(seedLinkPreviewTitles(undefined)).toBeUndefined();
    });

    it("leaves a preview that already carries text alone", () => {
        const filled = '<span class="link-mention" data-title="A post">Edited by hand</span>';
        expect(seedLinkPreviewTitles(filled)).toContain(">Edited by hand</span>");
    });

    it("lets the differ tell an added preview from a removed one", () => {
        const withPreview = seedLinkPreviewTitles(`<p>x</p><p>${mention}</p>`);
        const without = seedLinkPreviewTitles("<p>x</p>");

        const added = diffHtml(without ?? "", withPreview ?? "");
        const removed = diffHtml(withPreview ?? "", without ?? "");

        expect(added).toContain("diffins");
        expect(removed).toContain("diffdel");
        // Unseeded, `diffHtml()` emits these two byte-identical: the empty element carries no word
        // for it to compare, so neither direction produces a marker at all.
        expect(added).not.toBe(removed);
    });
});
