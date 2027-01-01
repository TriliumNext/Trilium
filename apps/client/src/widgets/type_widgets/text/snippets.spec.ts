import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type FNote from "../../../entities/fnote";

vi.mock("../../../services/search.js", () => ({
    default: { searchForNotes: vi.fn() }
}));

import froca from "../../../services/froca.js";
import LoadResults from "../../../services/load_results.js";
import search from "../../../services/search.js";
import getTemplates, { buildContentPreview, updateTemplateCache } from "./snippets.js";

const logErrorMock = vi.fn();

interface TextNoteStub {
    noteId: string;
    title: string;
    type: string;
    isArchived: boolean;
    isContentAvailable: () => boolean;
    getLabelValue: (name: string) => string | null;
    getContent: () => Promise<string | undefined>;
    getIcon: () => string;
    getColorClass: () => string;
}

function makeTextNote(overrides: Partial<TextNoteStub> = {}): FNote {
    return {
        noteId: "snippet",
        title: "Snippet",
        type: "text",
        isArchived: false,
        isContentAvailable: () => true,
        getLabelValue: () => null,
        getContent: async () => "<p>hi</p>",
        getIcon: () => "tn-icon bx bx-note",
        getColorClass: () => "",
        ...overrides
    } as unknown as FNote;
}

describe("getTemplates (text snippets)", () => {
    beforeEach(() => {
        vi.mocked(search.searchForNotes).mockReset();
        logErrorMock.mockReset();
        vi.stubGlobal("logError", logErrorMock);
    });

    it("includes only available, non-archived text notes", async () => {
        vi.mocked(search.searchForNotes).mockResolvedValue([
            makeTextNote({ noteId: "keep", title: "Keep" }),
            makeTextNote({ noteId: "code", title: "Code", type: "code" }),
            makeTextNote({ noteId: "archived", title: "Archived", isArchived: true }),
            makeTextNote({ noteId: "protected", title: "Protected", isContentAvailable: () => false })
        ]);

        const definitions = await getTemplates();

        expect(definitions.map((definition) => definition.title)).toEqual(["Keep"]);
    });

    it("reads #snippetDescription, falling back to the legacy #textSnippetDescription", async () => {
        vi.mocked(search.searchForNotes).mockResolvedValue([
            makeTextNote({
                noteId: "unified",
                getLabelValue: (name) => (name === "snippetDescription" ? "unified desc" : name === "textSnippetDescription" ? "legacy desc" : null)
            }),
            makeTextNote({
                noteId: "legacy",
                getLabelValue: (name) => (name === "textSnippetDescription" ? "legacy only" : null)
            })
        ]);

        const definitions = await getTemplates();

        // The unified label wins where present; otherwise the legacy one is used.
        expect(definitions.map((definition) => definition.description)).toEqual(["unified desc", "legacy only"]);
    });

    it("exposes the note content lazily through data()", async () => {
        vi.mocked(search.searchForNotes).mockResolvedValue([
            makeTextNote({ noteId: "c", getContent: async () => "<b>body</b>" })
        ]);

        const [definition] = await getTemplates();
        const data = definition?.data;

        expect(typeof data).toBe("function");
        if (typeof data === "function") {
            expect(data()).toBe("<b>body</b>");
        }
    });

    it("falls back to a content preview when the note has no description label", async () => {
        vi.mocked(search.searchForNotes).mockResolvedValue([
            makeTextNote({ noteId: "plain", getContent: async () => "<p>Dear <b>Sir or Madam</b>,</p><p>I am writing to…</p>" }),
            makeTextNote({
                noteId: "labelled",
                getLabelValue: (name) => (name === "snippetDescription" ? "own description" : null),
                getContent: async () => "<p>content the label overrides</p>"
            }),
            makeTextNote({ noteId: "empty", getContent: async () => "<p>   </p>" })
        ]);

        const definitions = await getTemplates();

        // The user's own description always wins; empty content yields no description at all.
        expect(definitions.map((definition) => definition.description))
            .toEqual(["Dear Sir or Madam, I am writing to…", "own description", undefined]);
    });

    it("returns an empty list and logs when loading fails", async () => {
        vi.mocked(search.searchForNotes).mockRejectedValue(new Error("boom"));

        expect(await getTemplates()).toEqual([]);
        expect(logErrorMock).toHaveBeenCalled();
    });
});

describe("updateTemplateCache", () => {
    const setTemplates = vi.fn();
    let current: Record<string, FNote | null> = {};

    beforeEach(async () => {
        vi.useFakeTimers();
        vi.stubGlobal("logError", logErrorMock);
        setTemplates.mockReset();
        current = {};
        vi.spyOn(froca, "getNotes").mockResolvedValue([]);
        vi.spyOn(froca, "getNote").mockImplementation(async (noteId) => current[noteId] ?? null);
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    it("rebuilds the list at once for an attribute that makes a note a snippet", async () => {
        vi.mocked(search.searchForNotes).mockResolvedValue([ makeTextNote({ title: "Rebuilt" }) ]);
        const rebuilds = async (type: "label" | "relation", name: string, value = "") => {
            setTemplates.mockClear();
            await updateTemplateCache(attributeChange(type, name, value), setTemplates);
            return setTemplates.mock.calls.map(([ templates ]) => templates[0].title);
        };

        for (const name of [
            "snippet", "snippetDescription", "textSnippet", "textSnippetDescription",
            "locale:ro:snippetDescription"
        ]) {
            expect(await rebuilds("label", name), name).toEqual([ "Rebuilt" ]);
        }
        expect(await rebuilds("relation", "template", "_template_text_snippet"))
            .toEqual([ "Rebuilt" ]);
        expect(await rebuilds("relation", "template", "_template_board")).toEqual([]);
        expect(await rebuilds("label", "color", "red")).toEqual([]);
        await vi.advanceTimersByTimeAsync(1000);
        expect(froca.getNotes).not.toHaveBeenCalled();
    });

    it("rebuilds the list once a snippet that is saved gets another title or preview", async () => {
        const original = makeTextNote({ noteId: "saved", title: "Before" });
        await load(original);

        current.saved = makeTextNote({ noteId: "saved", title: "After" });
        vi.mocked(search.searchForNotes).mockResolvedValue([ current.saved ]);
        await updateTemplateCache(noteChange("saved"), setTemplates);
        expect(setTemplates).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1000);
        expect(titles()).toEqual([ [ "After" ] ]);

        current.saved = makeTextNote({
            noteId: "saved", title: "After", getContent: async () => "<p>new text</p>"
        });
        vi.mocked(search.searchForNotes).mockResolvedValue([ current.saved ]);
        await updateTemplateCache(noteChange("saved"), setTemplates);
        await vi.advanceTimersByTimeAsync(1000);
        expect(setTemplates.mock.lastCall?.[0][0].description).toBe("new text");
        expect(setTemplates).toHaveBeenCalledTimes(2);
    });

    it("inserts the saved content of a described snippet without rebuilding the list", async () => {
        const described = (content: string) => makeTextNote({
            noteId: "described",
            getLabelValue: (name) => (name === "snippetDescription" ? "own" : null),
            getContent: async () => content
        });
        const [ definition ] = await load(described("<p>old</p>"));
        const data = definition.data as () => string;
        expect(data()).toBe("<p>old</p>");

        current.described = described("<p>new</p>");
        await updateTemplateCache(noteChange("described"), setTemplates);
        await vi.advanceTimersByTimeAsync(1000);
        expect(data()).toBe("<p>new</p>");
        expect(setTemplates).not.toHaveBeenCalled();
    });

    it("skips a snippet that is gone, and rebuilds the list when one cannot be read", async () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        await load(makeTextNote({ noteId: "gone" }));
        vi.mocked(search.searchForNotes).mockResolvedValue([ makeTextNote({ title: "Left" }) ]);

        await updateTemplateCache(noteChange("gone"), setTemplates);
        await vi.advanceTimersByTimeAsync(1000);
        expect(warn).toHaveBeenCalledWith(expect.any(String), "gone");
        expect(setTemplates).not.toHaveBeenCalled();

        // The snippets saved along with it are still looked at.
        current.renamed = makeTextNote({ noteId: "renamed", title: "After" });
        await load(makeTextNote({ noteId: "gone" }), makeTextNote({ noteId: "renamed" }));
        vi.mocked(search.searchForNotes).mockResolvedValue([ current.renamed ]);
        await updateTemplateCache(noteChange("gone", "renamed"), setTemplates);
        await vi.advanceTimersByTimeAsync(1000);
        expect(titles()).toEqual([ [ "After" ] ]);
        setTemplates.mockClear();
        vi.mocked(search.searchForNotes).mockResolvedValue([ makeTextNote({ title: "Left" }) ]);

        vi.mocked(froca.getNote).mockRejectedValue(new Error("not found"));
        await updateTemplateCache(noteChange("gone"), setTemplates);
        await vi.advanceTimersByTimeAsync(1000);
        expect(titles()).toEqual([ [ "Left" ] ]);
    });

    function load(...notes: FNote[]) {
        vi.mocked(search.searchForNotes).mockResolvedValue(notes);
        return getTemplates();
    }

    function titles() {
        return setTemplates.mock.calls.map(([ templates ]) => (
            (templates as { title: string }[]).map(({ title }) => title)
        ));
    }

    function noteChange(...noteIds: string[]) {
        const loadResults = new LoadResults([]);
        for (const noteId of noteIds) {
            loadResults.addNote(noteId);
        }
        return loadResults;
    }

    function attributeChange(type: "label" | "relation", name: string, value: string) {
        const loadResults = new LoadResults([ {
            entityName: "attributes",
            entityId: "attr",
            entity: { attributeId: "attr", noteId: "snippet", type, name, value }
        } as unknown as ConstructorParameters<typeof LoadResults>[0][number] ]);
        loadResults.addAttribute("attr", "other");
        return loadResults;
    }
});

describe("buildContentPreview", () => {
    it("strips markup, decodes entities and collapses whitespace", () => {
        expect(buildContentPreview("<p>Dear <b>Sir&nbsp;or Madam</b>,</p>\n<p>hello</p>")).toBe("Dear Sir or Madam, hello");
    });

    it("returns undefined for missing, empty or markup-only content", () => {
        expect(buildContentPreview(undefined)).toBeUndefined();
        expect(buildContentPreview("")).toBeUndefined();
        expect(buildContentPreview("<p>  </p><br/>")).toBeUndefined();
    });

    it("truncates long content at a word boundary with an ellipsis", () => {
        const preview = buildContentPreview(`<p>${"word ".repeat(40)}</p>`);

        expect(preview?.endsWith("…")).toBe(true);
        expect(preview?.length).toBeLessThanOrEqual(81);
        // No mid-word cut: everything before the ellipsis is whole words.
        expect(preview?.slice(0, -1).split(" ").every((part) => part === "word")).toBe(true);
    });

    it("hard-cuts a single giant word rather than returning nothing", () => {
        const preview = buildContentPreview(`<p>${"a".repeat(200)}</p>`);

        expect(preview).toBe(`${"a".repeat(80)}…`);
    });
});
