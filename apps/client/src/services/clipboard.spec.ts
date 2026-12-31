import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { buildNote } from "../test/easy-froca";
import branchService from "./branches.js";
import clipboard from "./clipboard.js";
import froca from "./froca.js";
import linkService from "./link.js";
import toastService from "./toast.js";
import utils from "./utils.js";
import * as ws from "./ws.js";

// `throwError` is a named export of ws.js that the global setup mock does not provide.
// Supply a throwing implementation so the "unrecognized clipboard mode" branch behaves like production.
(ws as any).throwError = vi.fn((message: string) => {
    throw new Error(message);
});

// froca.ts references a global `logError` (normally installed by the real ws.ts, which is mocked here).
// Provide a no-op so looking up an unknown branch id doesn't blow up.
(globalThis as any).logError = (globalThis as any).logError ?? (() => {});

branchService.moveAfterBranch = vi.fn(async () => true) as typeof branchService.moveAfterBranch;
branchService.moveToParentNote = vi.fn(async () => true) as typeof branchService.moveToParentNote;
branchService.cloneNoteAfter = vi.fn(async () => {}) as typeof branchService.cloneNoteAfter;
branchService.cloneNoteToBranch = vi.fn(async () => {}) as typeof branchService.cloneNoteToBranch;
toastService.showMessage = vi.fn() as typeof toastService.showMessage;

/** Build a parent note with a single child and return both notes plus the child's branch id. */
function buildParentWithChild() {
    const parent = buildNote({ title: "Parent", children: [{ title: "Child" }] });
    const childNoteId = parent.children[0];
    const childBranchId = parent.childToBranch[childNoteId];
    return { parent, childBranchId, childNoteId };
}

beforeEach(() => {
    vi.clearAllMocks();
    // Reset module-level clipboard state to a known-empty baseline before each test.
    clipboard.cut([]);
});

describe("cut", () => {
    it("sets cut mode and toasts when given branches; does nothing for an empty list", () => {
        const { childBranchId } = buildParentWithChild();

        clipboard.cut([childBranchId]);
        expect(clipboard.isClipboardEmpty()).toBe(false);
        expect(toastService.showMessage).toHaveBeenCalledTimes(1);

        vi.clearAllMocks();
        clipboard.cut([]);
        expect(clipboard.isClipboardEmpty()).toBe(true);
        expect(toastService.showMessage).not.toHaveBeenCalled();
    });
});

describe("isClipboardEmpty", () => {
    it("filters out branches no longer present in froca", () => {
        const { childBranchId } = buildParentWithChild();

        clipboard.cut([childBranchId, "does-not-exist"]);
        expect(clipboard.isClipboardEmpty()).toBe(false);

        clipboard.cut(["does-not-exist-either"]);
        expect(clipboard.isClipboardEmpty()).toBe(true);
    });
});

describe("copy", () => {
    const originalClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    let $link: JQuery<HTMLElement>;

    /** Replace `navigator.clipboard`, which happy-dom exposes as a getter-only property. */
    function setClipboard(value: unknown) {
        Object.defineProperty(navigator, "clipboard", { configurable: true, get: () => value });
    }

    beforeEach(() => {
        $link = $("<a>").attr("href", "ref").text("Child link");
        linkService.createLink = vi.fn(async () => $link) as typeof linkService.createLink;
    });

    afterEach(() => {
        vi.restoreAllMocks();
        delete (globalThis as any).ClipboardItem;
        if (originalClipboard) {
            Object.defineProperty(navigator, "clipboard", originalClipboard);
        }
    });

    it("sets copy mode and writes reference links to the system clipboard", async () => {
        const { parent, childBranchId, childNoteId } = buildParentWithChild();
        const writeSpy = vi.fn(async (..._args: any[]) => {});
        setClipboard({ write: writeSpy });
        (globalThis as any).ClipboardItem = class {
            constructor(public readonly data: Record<string, unknown>) {}
        };

        await clipboard.copy([childBranchId]);

        expect(clipboard.isClipboardEmpty()).toBe(false);

        // The link key is `${branch.parentNoteId}/${branch.noteId}` with the reference-link option.
        expect(linkService.createLink).toHaveBeenCalledTimes(1);
        expect(linkService.createLink).toHaveBeenCalledWith(`${parent.noteId}/${childNoteId}`, { referenceLink: true });

        expect(writeSpy).toHaveBeenCalledTimes(1);
        const items = writeSpy.mock.calls[0][0] as any[];
        expect(items).toHaveLength(1);

        // The html slot carries the link's outerHTML; the plain slot carries its text.
        const htmlBlob = items[0].data["text/html"] as Blob;
        const plainBlob = items[0].data["text/plain"] as Blob;
        expect(htmlBlob.type).toBe("text/html");
        expect(plainBlob.type).toBe("text/plain");
        expect(await htmlBlob.text()).toBe($link[0].outerHTML);
        expect(await plainBlob.text()).toBe("Child link");

        expect(toastService.showMessage).toHaveBeenCalledTimes(1);
    });

    it("links each copied note by its whole note path", async () => {
        buildNote({
            id: "root", title: "root", children: [
                { id: "grandparent", title: "Grandparent", children: [
                    { id: "parentNote", title: "Parent", children: [ { id: "childNote", title: "Child" } ] }
                ] }
            ]
        });
        const childBranchId = froca.getNoteFromCache("parentNote")?.childToBranch.childNote;
        expect(childBranchId).toBeDefined();
        setClipboard(undefined);
        vi.spyOn(utils, "copyHtmlToClipboard").mockReturnValue(true);

        await clipboard.copy([ childBranchId ?? "" ]);

        expect(linkService.createLink).toHaveBeenCalledWith("root/grandparent/parentNote/childNote", { referenceLink: true });
    });

    it("writes links that also work in another application", async () => {
        const { childBranchId } = buildParentWithChild();
        setClipboard(undefined);
        const copyHtmlToClipboard = vi.spyOn(utils, "copyHtmlToClipboard").mockReturnValue(true);
        const isElectron = vi.spyOn(utils, "isElectron");
        const copiedHtml = () => copyHtmlToClipboard.mock.lastCall?.[0];
        const useNoteLink = () => {
            $link = $(`<span><a class="reference-link" href="#root/parent/child">Child link</a></span>`);
        };

        // In a browser, the address of the page.
        useNoteLink();
        isElectron.mockReturnValue(false);
        await clipboard.copy([childBranchId]);
        const pageLink = new URL("#root/parent/child", document.baseURI).href;
        expect(pageLink).toMatch(/^https?:.*#root\/parent\/child$/);
        expect(copiedHtml()).toBe(`<span><a class="reference-link" href="${pageLink}">Child link</a></span>`);

        // In the desktop app, an app link, with the scheme of a development build in one.
        useNoteLink();
        isElectron.mockReturnValue(true);
        await clipboard.copy([childBranchId]);
        expect(copiedHtml()).toBe(`<span><a class="reference-link" href="trilium://notes/root/parent/child">Child link</a></span>`);

        useNoteLink();
        glob.isDev = true;
        try {
            await clipboard.copy([childBranchId]);
        } finally {
            glob.isDev = false;
        }
        expect(copiedHtml()).toBe(`<span><a class="reference-link" href="trilium-dev://notes/root/parent/child">Child link</a></span>`);
        expect(copyHtmlToClipboard).toHaveBeenLastCalledWith(expect.any(String), "Child link");
    });

    it("falls back to the copy event when the asynchronous Clipboard API is unavailable", async () => {
        const { childBranchId } = buildParentWithChild();
        // No `navigator.clipboard` at all, as when Trilium is served over plain HTTP on a LAN (#10723).
        setClipboard(undefined);
        const copyHtmlToClipboard = vi.spyOn(utils, "copyHtmlToClipboard").mockReturnValue(true);

        await clipboard.copy([childBranchId]);

        expect(copyHtmlToClipboard).toHaveBeenCalledWith($link[0].outerHTML, "Child link");
        expect(clipboard.isClipboardEmpty()).toBe(false);
        expect(toastService.showMessage).toHaveBeenCalledTimes(1);
    });

    it("still copies onto Trilium's own clipboard when the system clipboard refuses the links", async () => {
        const { childBranchId } = buildParentWithChild();
        setClipboard(undefined);
        vi.spyOn(utils, "copyHtmlToClipboard").mockReturnValue(false);

        await clipboard.copy([childBranchId]);

        // The notes stay pasteable within the tree, so the toast reports the partial success.
        expect(clipboard.isClipboardEmpty()).toBe(false);
        expect(toastService.showMessage).toHaveBeenCalledTimes(1);
        expect(vi.mocked(toastService.showMessage).mock.calls[0].slice(1)).toEqual([5000, "bx bx-error"]);
    });

    it("skips the system clipboard when there is nothing to copy", async () => {
        const copyHtmlToClipboard = vi.spyOn(utils, "copyHtmlToClipboard");

        await clipboard.copy([]);

        expect(copyHtmlToClipboard).not.toHaveBeenCalled();
        expect(toastService.showMessage).toHaveBeenCalledTimes(1);
    });
});

describe("pasteAfter", () => {
    it("returns early when the clipboard is empty", async () => {
        await clipboard.pasteAfter("any-branch");
        expect(branchService.moveAfterBranch).not.toHaveBeenCalled();
        expect(branchService.cloneNoteAfter).not.toHaveBeenCalled();
    });

    it("moves branches and clears the clipboard in cut mode", async () => {
        const { childBranchId } = buildParentWithChild();
        clipboard.cut([childBranchId]);

        await clipboard.pasteAfter("target-branch");

        expect(branchService.moveAfterBranch).toHaveBeenCalledWith([childBranchId], "target-branch");
        // Cut clears the clipboard afterwards.
        expect(clipboard.isClipboardEmpty()).toBe(true);
    });

    it("clones the note and keeps the clipboard in copy mode, skipping branches with no note", async () => {
        const { childBranchId, childNoteId } = buildParentWithChild();
        // A branch whose note resolves to null exercises the `!clipboardNote` continue.
        const orphanBranchId = "orphan-branch";
        froca.branches[orphanBranchId] = {
            branchId: orphanBranchId,
            noteId: "missing-note",
            getNote: async () => null
        } as any;

        // "missing-branch" is dropped by isClipboardEmpty()'s filter before the clone loop runs.
        await clipboard.copy([childBranchId, "missing-branch", orphanBranchId]);
        vi.clearAllMocks();

        await clipboard.pasteAfter("target-branch");

        expect(branchService.cloneNoteAfter).toHaveBeenCalledTimes(1);
        expect(branchService.cloneNoteAfter).toHaveBeenCalledWith(childNoteId, "target-branch");
        // Copy keeps the clipboard so it can be pasted again.
        expect(clipboard.isClipboardEmpty()).toBe(false);

        delete froca.branches[orphanBranchId];
    });

});

describe("pasteInto", () => {
    it("returns early when the clipboard is empty", async () => {
        await clipboard.pasteInto("any-branch");
        expect(branchService.moveToParentNote).not.toHaveBeenCalled();
        expect(branchService.cloneNoteToBranch).not.toHaveBeenCalled();
    });

    it("moves branches to the parent and clears the clipboard in cut mode", async () => {
        const { childBranchId } = buildParentWithChild();
        clipboard.cut([childBranchId]);

        await clipboard.pasteInto("parent-branch");

        expect(branchService.moveToParentNote).toHaveBeenCalledWith([childBranchId], "parent-branch");
        expect(clipboard.isClipboardEmpty()).toBe(true);
    });

    it("clones the note into the parent and keeps the clipboard in copy mode, skipping branches with no note", async () => {
        const { childBranchId, childNoteId } = buildParentWithChild();
        const orphanBranchId = "orphan-branch-into";
        froca.branches[orphanBranchId] = {
            branchId: orphanBranchId,
            noteId: "missing-note",
            getNote: async () => null
        } as any;

        await clipboard.copy([childBranchId, "missing-branch", orphanBranchId]);
        vi.clearAllMocks();

        await clipboard.pasteInto("parent-branch");

        expect(branchService.cloneNoteToBranch).toHaveBeenCalledTimes(1);
        expect(branchService.cloneNoteToBranch).toHaveBeenCalledWith(childNoteId, "parent-branch");
        expect(clipboard.isClipboardEmpty()).toBe(false);

        delete froca.branches[orphanBranchId];
    });
});
