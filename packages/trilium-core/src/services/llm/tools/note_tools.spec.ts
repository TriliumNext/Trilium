import becca from "../../../becca/becca.js";
import BAttribute from "../../../becca/entities/battribute.js";
import { saveLinks } from "../../../services/notes.js";
import * as becca_easy_mocking from "../../../test/becca_easy_mocking.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { noteTools } from "./note_tools.js";
import type { ToolDefinition } from "./tool_registry.js";

const { buildNote } = becca_easy_mocking;

const findResultsMock = vi.hoisted(() => vi.fn());

vi.mock("../../../services/notes.js", async (importOriginal) => {
    const actual = await importOriginal<typeof import("../../../services/notes.js")>();
    return {
        ...actual,
        default: { createNewNote: vi.fn() },
        saveLinks: vi.fn((_note: unknown, content: string | Uint8Array) => ({ forceFrontendReload: false, content }))
    };
});

vi.mock("../../../services/search/services/search.js", async (importOriginal) => {
    const actual = await importOriginal<typeof import("../../../services/search/services/search.js")>();
    return { default: { ...actual.default, findResultsWithQuery: findResultsMock } };
});

function getTool(name: string): ToolDefinition {
    for (const [n, def] of noteTools) {
        if (n === name) return def;
    }
    throw new Error(`Tool ${name} not registered`);
}

/**
 * Wire up an in-memory content store on a note so the tool can read back
 * what it just wrote via `setContent`. Also stubs `saveRevision` to a no-op.
 */
function withMutableContent(note: ReturnType<typeof buildNote>, initial: string) {
    let store = initial;
    note.getContent = () => store;
    note.setContent = vi.fn((content: string | Uint8Array) => {
        store = typeof content === "string" ? content : new TextDecoder().decode(content);
    }) as typeof note.setContent;
    note.saveRevision = vi.fn() as typeof note.saveRevision;
}

describe("note_tools — write tools return post-write content", () => {
    beforeEach(() => {
        becca.reset();
        vi.clearAllMocks();
    });

    describe("structured note access", () => {
        it("blocks raw content mutations without saving a revision", () => {
            const note = buildNote({ id: "sheet", type: "spreadsheet", content: '{"secret":true}' });
            withMutableContent(note, '{"secret":true}');
            for (const [name, args] of [
                ["set_note_content", { content: "bad" }],
                ["append_to_note", { content: "bad" }],
                ["edit_note_content", { edits: [{ oldText: "true", newText: "false" }] }]
            ] as const) {
                expect(getTool(name).execute({ noteId: "sheet", ...args }))
                    .toEqual({ error: expect.stringContaining("edit_note_data") });
            }
            expect(note.setContent).not.toHaveBeenCalled();
            expect(note.saveRevision).not.toHaveBeenCalled();
        });

        it("does not allow a raw update to convert another note to an adapter-backed type", () => {
            const note = buildNote({ id: "text", type: "text", content: "old" });
            withMutableContent(note, "old");
            expect(getTool("set_note_content").execute({ noteId: "text", type: "spreadsheet", content: "{}" }))
                .toEqual({ error: expect.stringContaining("edit_note_data") });
            expect(note.setContent).not.toHaveBeenCalled();
        });

        it("directs raw readers and metadata previews to the structured tool", () => {
            const note = buildNote({ id: "sheet", type: "spreadsheet", content: '{"secret":true}' });
            const read = vi.spyOn(note, "getContent");
            expect(getTool("get_note_content").execute({ noteId: "sheet" }))
                .toEqual({ noteId: "sheet", content: expect.stringContaining("read_note_data") });
            expect(getTool("get_note").execute({ noteId: "sheet" }))
                .toMatchObject({ contentPreview: expect.stringContaining("read_note_data") });
            expect(read).not.toHaveBeenCalled();
        });
    });

    describe("set_note_content", () => {
        it("returns the new content for code notes", () => {
            const note = buildNote({ id: "code1", type: "code", mime: "text/plain", content: "old" });
            withMutableContent(note, "old");

            const result = getTool("set_note_content").execute({ noteId: "code1", content: "new code" });

            expect(result).toEqual({
                success: true,
                noteId: "code1",
                title: note.title,
                content: "new code"
            });
        });

        it("stores the content as link scanning rewrote it", () => {
            const note = buildNote({ id: "code2", type: "code", mime: "text/plain", content: "old" });
            withMutableContent(note, "old");
            vi.mocked(saveLinks).mockReturnValueOnce({ forceFrontendReload: true, content: "rewritten" });

            const result = getTool("set_note_content").execute({ noteId: "code2", content: "new code" });

            expect(note.setContent).toHaveBeenLastCalledWith("rewritten", { forceFrontendReload: true });
            expect(result).toMatchObject({ success: true, content: "rewritten" });
        });

        it("returns Markdown for text notes (HTML round-trip)", () => {
            const note = buildNote({ id: "text1", type: "text", mime: "text/html", content: "" });
            withMutableContent(note, "");

            const result = getTool("set_note_content").execute({
                noteId: "text1",
                content: "# Heading\n\nBody text"
            }) as { success: true; content: string };

            expect(result.success).toBe(true);
            expect(result.content).toContain("# Heading");
            expect(result.content).toContain("Body text");
        });

        it("returns an error and no content when the note is missing", () => {
            const result = getTool("set_note_content").execute({ noteId: "missing", content: "x" });
            expect(result).toEqual({ error: "Note not found" });
        });

        it("changes the type along with the content", () => {
            const note = buildNote({ id: "text3", type: "text", mime: "text/html", content: "<pre>print(1)</pre>" });
            withMutableContent(note, "<pre>print(1)</pre>");
            note.save = vi.fn() as typeof note.save;

            const toCode = getTool("set_note_content").execute({
                noteId: "text3", content: "print(1)", type: "code", mime: "text/x-python"
            });
            expect(toCode).toEqual({
                success: true, noteId: "text3", title: note.title,
                type: "code", mime: "text/x-python", content: "print(1)"
            });
            expect(note.setContent).toHaveBeenLastCalledWith("print(1)");
            expect(note.save).toHaveBeenCalled();

            // A code note keeps its mime unless one is given; only the mime can change too.
            const mimeOnly = getTool("set_note_content").execute({
                noteId: "text3", content: "console.log(1)", mime: "text/javascript"
            });
            expect(mimeOnly).toMatchObject({ type: "code", mime: "text/javascript" });

            // Back to text: the content is Markdown again and the mime is the type's default.
            const toText = getTool("set_note_content").execute({
                noteId: "text3", content: "# Heading", type: "text"
            });
            expect(toText).toMatchObject({ type: "text", mime: "text/html" });
            expect(note.setContent).toHaveBeenLastCalledWith(expect.stringContaining("<h2>Heading</h2>"));
        });

        it("requires a mime when a note becomes code, and leaves the note untouched", () => {
            const note = buildNote({ id: "text4", type: "text", mime: "text/html", content: "<p>a</p>" });
            withMutableContent(note, "<p>a</p>");

            const result = getTool("set_note_content").execute({ noteId: "text4", content: "a", type: "code" });

            expect(result).toEqual({ error: "mime is required when changing a note to code" });
            expect(note.type).toBe("text");
            expect(note.setContent).not.toHaveBeenCalled();
        });

        it("turns a note into an SVG image only with SVG content", () => {
            const svg = "<svg xmlns=\"http://www.w3.org/2000/svg\"><rect/></svg>";
            const note = buildNote({ id: "code5", type: "code", mime: "text/xml", content: svg });
            withMutableContent(note, svg);
            note.save = vi.fn() as typeof note.save;

            expect(getTool("set_note_content").execute({ noteId: "code5", content: "<rect/>", type: "image" }))
                .toMatchObject({ error: expect.stringContaining("complete SVG source") });
            expect(getTool("set_note_content").execute({ noteId: "code5", content: svg, type: "image", mime: "image/png" }))
                .toEqual({ error: "Only SVG images are supported; use mime 'image/svg+xml'" });
            expect(note.type).toBe("code");
            expect(note.setContent).not.toHaveBeenCalled();

            expect(getTool("set_note_content").execute({ noteId: "code5", content: svg, type: "image" }))
                .toMatchObject({ success: true, type: "image", mime: "image/svg+xml", content: svg });

            // An SVG image stays one, so a rewrite without a type is checked too.
            expect(getTool("set_note_content").execute({ noteId: "code5", content: "<svg>" }))
                .toMatchObject({ error: expect.stringContaining("complete SVG source") });
        });

        it("omits type and mime from the result when neither changed", () => {
            const note = buildNote({ id: "code4", type: "code", mime: "text/plain", content: "old" });
            withMutableContent(note, "old");

            const result = getTool("set_note_content").execute({
                noteId: "code4", content: "new", type: "code", mime: "text/plain"
            });

            expect(result).not.toHaveProperty("type");
            expect(result).not.toHaveProperty("mime");
        });
    });

    describe("append_to_note", () => {
        it("returns the combined content for code notes", () => {
            const note = buildNote({ id: "code2", type: "code", mime: "text/plain", content: "first line" });
            withMutableContent(note, "first line");

            const result = getTool("append_to_note").execute({ noteId: "code2", content: "second line" }) as {
                success: true;
                content: string;
            };

            expect(result.success).toBe(true);
            expect(result.content).toBe("first line\nsecond line");
        });

        it("refuses to append to an SVG image", () => {
            const note = buildNote({ id: "svg1", type: "image", mime: "image/svg+xml", content: "<svg></svg>" });
            withMutableContent(note, "<svg></svg>");

            expect(getTool("append_to_note").execute({ noteId: "svg1", content: "<rect/>" }))
                .toMatchObject({ error: expect.stringContaining("Cannot append to an SVG image") });
            expect(note.setContent).not.toHaveBeenCalled();
        });
    });

    describe("edit_note_content", () => {
        it("returns the content with edits applied", () => {
            const note = buildNote({
                id: "code3",
                type: "code",
                mime: "text/plain",
                content: "const x = 1;\nconst y = 2;"
            });
            withMutableContent(note, "const x = 1;\nconst y = 2;");

            const result = getTool("edit_note_content").execute({
                noteId: "code3",
                edits: [{ oldText: "const x = 1;", newText: "const x = 42;" }]
            }) as { success: true; content: string };

            expect(result.success).toBe(true);
            expect(result.content).toBe("const x = 42;\nconst y = 2;");
        });

        it("edits an SVG image, refusing edits that leave it incomplete", () => {
            const svg = "<svg><rect fill=\"red\"/></svg>";
            const note = buildNote({ id: "svg2", type: "image", mime: "image/svg+xml", content: svg });
            withMutableContent(note, svg);

            expect(getTool("edit_note_content").execute({ noteId: "svg2", edits: [{ oldText: "</svg>", newText: "" }] }))
                .toMatchObject({ error: expect.stringContaining("complete SVG source") });
            expect(note.setContent).not.toHaveBeenCalled();

            expect(getTool("edit_note_content").execute({ noteId: "svg2", edits: [{ oldText: "red", newText: "blue" }] }))
                .toMatchObject({ success: true, content: "<svg><rect fill=\"blue\"/></svg>" });
        });

        it("rejects text notes and returns no content field", () => {
            const note = buildNote({ id: "text2", type: "text", content: "<p>hi</p>" });
            withMutableContent(note, "<p>hi</p>");

            const result = getTool("edit_note_content").execute({
                noteId: "text2",
                edits: [{ oldText: "hi", newText: "bye" }]
            });

            expect(result).toMatchObject({ error: expect.stringContaining("does not support rich-text") });
            expect(result).not.toHaveProperty("content");
        });
    });

    describe("write-tool guard branches", () => {
        for (const tool of ["set_note_content", "append_to_note", "edit_note_content"] as const) {
            const args = (noteId: string) =>
                tool === "edit_note_content"
                    ? { noteId, edits: [{ oldText: "a", newText: "b" }] }
                    : { noteId, content: "x" };

            it(`${tool} reports a missing note`, () => {
                expect(getTool(tool).execute(args("does-not-exist")))
                    .toEqual({ error: "Note not found" });
            });

            it(`${tool} rejects a protected note and an unsupported (binary) note type`, () => {
                const prot = buildNote({ id: `${tool}-p`, type: "code", mime: "text/plain", content: "a" });
                withMutableContent(prot, "a");
                prot.isContentAvailable = () => false;
                expect(getTool(tool).execute(args(`${tool}-p`)))
                    .toMatchObject({ error: expect.stringContaining("protected") });

                // image notes are not string notes → hasStringContent() is false.
                const bin = buildNote({ id: `${tool}-b`, type: "image", mime: "image/png" });
                expect(getTool(tool).execute(args(bin.noteId)))
                    .toMatchObject({ error: expect.stringContaining("note type: image") });
            });
        }

        it("append_to_note and edit_note_content reject a note whose stored content is binary", () => {
            // hasStringContent() reports true but getContent() yields a buffer.
            const mkBinaryHolder = (id: string) => {
                const note = buildNote({ id, type: "code", mime: "text/plain" });
                note.hasStringContent = () => true;
                note.getContent = () => new Uint8Array([1, 2, 3]);
                note.saveRevision = vi.fn() as typeof note.saveRevision;
                return note;
            };
            expect(getTool("append_to_note").execute({ noteId: mkBinaryHolder("ap-bin").noteId, content: "x" }))
                .toEqual({ error: "Note has binary content" });
            expect(getTool("edit_note_content").execute({
                noteId: mkBinaryHolder("ed-bin").noteId,
                edits: [{ oldText: "a", newText: "b" }]
            })).toEqual({ error: "Note has binary content" });
        });

        it("append_to_note does not add a second newline when content already ends with one", () => {
            const note = buildNote({ id: "ap-nl", type: "code", mime: "text/plain", content: "line\n" });
            withMutableContent(note, "line\n");
            const result = getTool("append_to_note").execute({ noteId: "ap-nl", content: "next" }) as {
                content: string;
            };
            expect(result.content).toBe("line\nnext");
        });

        it("append_to_note converts Markdown to HTML for text notes", () => {
            const note = buildNote({ id: "ap-text", type: "text", content: "<p>start</p>" });
            withMutableContent(note, "<p>start</p>");
            const result = getTool("append_to_note").execute({ noteId: "ap-text", content: "more" }) as {
                success: boolean;
                content: string;
            };
            expect(result.success).toBe(true);
            // The appended Markdown is rendered and round-tripped back to Markdown.
            expect(result.content).toContain("more");
        });

        it("edit_note_content surfaces a failed text edit", () => {
            const note = buildNote({ id: "ed-fail", type: "code", mime: "text/plain", content: "abc" });
            withMutableContent(note, "abc");
            expect(getTool("edit_note_content").execute({
                noteId: "ed-fail",
                edits: [{ oldText: "zzz", newText: "y" }]
            })).toMatchObject({ error: expect.stringContaining("not found") });
        });
    });

    describe("disableVersioning label", () => {
        const calls: Array<[string, Record<string, unknown>]> = [
            ["set_note_content", { content: "new" }],
            ["append_to_note", { content: "more" }],
            ["edit_note_content", { edits: [{ oldText: "a", newText: "z" }] }]
        ];

        for (const [tool, args] of calls) {
            it(`${tool} snapshots only a note with no own or inherited #disableVersioning`, () => {
                const codeNote = { type: "code" as const, mime: "text/plain", content: "a\nb" };
                const owner = buildNote({ id: "ver-owner", ...codeNote, "#disableVersioning": "" });
                buildNote({ id: "ver-parent", children: [ { id: "ver-heir", ...codeNote } ] });
                new BAttribute({
                    attributeId: "ver-parent-label",
                    noteId: "ver-parent",
                    type: "label",
                    name: "disableVersioning",
                    value: "",
                    isInheritable: true
                });
                const heir = becca.getNoteOrThrow("ver-heir");
                const plain = buildNote({ id: "ver-plain", ...codeNote });

                for (const note of [ owner, heir, plain ]) {
                    withMutableContent(note, "a\nb");
                    expect(getTool(tool).execute({ noteId: note.noteId, ...args })).toMatchObject({ success: true });
                    expect(note.setContent).toHaveBeenCalled();
                }

                expect(owner.saveRevision).not.toHaveBeenCalled();
                expect(heir.saveRevision).not.toHaveBeenCalled();
                expect(plain.saveRevision).toHaveBeenCalledWith({ source: "llm" });
            });
        }
    });

    describe("create_note", () => {

        it("accepts spreadsheet notes in the creation schema", () => {
            const result = getTool("create_note").inputSchema.safeParse({
                parentNoteId: "root",
                title: "Budget",
                type: "spreadsheet",
                content: ""
            });

            expect(result.success).toBe(true);
        });

        it("does not enable spreadsheet conversion through set_note_content", () => {
            const result = getTool("set_note_content").inputSchema.safeParse({
                noteId: "existing-note",
                type: "spreadsheet",
                content: ""
            });

            expect(result.success).toBe(false);
        });

        it.each([ undefined, "text/plain" ])(
            "creates a valid spreadsheet workbook with mime input %s",
            async (mime) => {
                buildNote({ id: "sheetparent", title: "Parent" });

                const created = buildNote({
                    id: "sheetnew",
                    type: "spreadsheet",
                    mime: "application/json",
                    content: ""
                });

                const { default: noteService } = await import("../../../services/notes.js");

                vi.mocked(noteService.createNewNote).mockImplementationOnce((opts) => {
                    withMutableContent(created, String(opts.content));
                    return { note: created } as ReturnType<typeof noteService.createNewNote>;
                });

                const result = getTool("create_note").execute({
                    parentNoteId: "sheetparent",
                    title: "Budget",
                    type: "spreadsheet",
                    content: "",
                    mime
                }) as { success: boolean; content: string };

                expect(result.success).toBe(true);

                expect(noteService.createNewNote).toHaveBeenCalledWith(
                    expect.objectContaining({
                        parentNoteId: "sheetparent",
                        title: "Budget",
                        type: "spreadsheet",
                        mime: "application/json"
                    })
                );

                expect(result.content).toContain("read_note_data");
                const data = JSON.parse(String(created.getContent()));

                expect(data.version).toBe(1);
                expect(data.workbook.sheetOrder).toHaveLength(1);
                expect(data.workbook.styles).toEqual({});

                const sheetId = data.workbook.sheetOrder[0];
                const sheet = data.workbook.sheets[sheetId];

                expect(sheet.id).toBe(sheetId);
                expect(sheet.name).toBe("Sheet1");
                expect(sheet.rowCount).toBe(1000);
                expect(sheet.columnCount).toBe(20);
                expect(sheet.cellData).toEqual({});
            }
        );

        it.each([ "not JSON", '{"version":1,"workbook":{}}' ])(
            "rejects unsupported spreadsheet creation content",
            async (content) => {
                buildNote({ id: "sheetparent", title: "Parent" });

                const { default: noteService } = await import("../../../services/notes.js");

                const result = getTool("create_note").execute({
                    parentNoteId: "sheetparent",
                    title: "Invalid spreadsheet",
                    type: "spreadsheet",
                    content
                });

                expect(result).toEqual({
                    error: "Structured note creation requires empty content"
                });

                expect(noteService.createNewNote).not.toHaveBeenCalled();
            }
        );

        it("preserves parent access restrictions for spreadsheet creation", async () => {
            const { default: noteService } = await import("../../../services/notes.js");

            expect(getTool("create_note").execute({
                parentNoteId: "missing",
                title: "Spreadsheet",
                type: "spreadsheet",
                content: ""
            })).toEqual({
                error: "Parent note not found"
            });

            const protectedParent = buildNote({
                id: "protectedparent",
                title: "Protected"
            });

            protectedParent.isProtected = true;

            expect(getTool("create_note").execute({
                parentNoteId: "protectedparent",
                title: "Spreadsheet",
                type: "spreadsheet",
                content: ""
            })).toEqual({
                error: "Cannot create note under a protected parent"
            });

            expect(noteService.createNewNote).not.toHaveBeenCalled();
        });

        it("returns the created note's content", async () => {
            buildNote({ id: "parent1", title: "Parent" });

            const newNote = buildNote({ id: "new1", type: "code", mime: "text/plain", content: "hello" });
            withMutableContent(newNote, "hello");

            const { default: noteService } = await import("../../../services/notes.js");
            vi.mocked(noteService.createNewNote).mockReturnValue({ note: newNote } as ReturnType<typeof noteService.createNewNote>);

            const result = getTool("create_note").execute({
                parentNoteId: "parent1",
                title: "New",
                content: "hello",
                type: "code",
                mime: "text/plain"
            }) as { success: true; noteId: string; content: string };

            expect(result.success).toBe(true);
            expect(result.noteId).toBe("new1");
            expect(result.content).toBe("hello");
        });

        it("requires a mime for code notes and validates the parent", async () => {
            expect(getTool("create_note").execute({
                parentNoteId: "root", title: "x", content: "", type: "code"
            })).toMatchObject({ error: expect.stringContaining("mime is required") });

            expect(getTool("create_note").execute({
                parentNoteId: "ghost", title: "x", content: "", type: "text"
            })).toEqual({ error: "Parent note not found" });

            const protectedParent = buildNote({ id: "pp", title: "Protected" });
            protectedParent.isProtected = true;
            expect(getTool("create_note").execute({
                parentNoteId: "pp", title: "x", content: "", type: "text"
            })).toMatchObject({ error: expect.stringContaining("protected parent") });
        });

        it("renders Markdown to HTML for text notes and surfaces creation errors", async () => {
            buildNote({ id: "tparent", title: "TParent" });
            const { default: noteService } = await import("../../../services/notes.js");

            const created = buildNote({ id: "tnew", type: "text", content: "<h2>Hi</h2>" });
            withMutableContent(created, "<h2>Hi</h2>");
            vi.mocked(noteService.createNewNote).mockImplementationOnce((opts: any) => {
                // The tool converts Markdown → HTML before persisting.
                expect(opts.content).toContain("<h2>");
                return { note: created } as ReturnType<typeof noteService.createNewNote>;
            });
            const ok = getTool("create_note").execute({
                parentNoteId: "tparent", title: "T", content: "## Hi", type: "text"
            }) as { success: boolean };
            expect(ok.success).toBe(true);

            vi.mocked(noteService.createNewNote).mockImplementationOnce(() => {
                throw new Error("disk full");
            });
            expect(getTool("create_note").execute({
                parentNoteId: "tparent", title: "T", content: "x", type: "text"
            })).toEqual({ error: "disk full" });

            // A non-Error throw falls back to a generic message.
            vi.mocked(noteService.createNewNote).mockImplementationOnce(() => {
                throw "boom";
            });
            expect(getTool("create_note").execute({
                parentNoteId: "tparent", title: "T", content: "x", type: "text"
            })).toEqual({ error: "Failed to create note" });
        });

        it("creates an SVG image note, and refuses other images or content that is not SVG", async () => {
            buildNote({ id: "iparent", title: "IParent" });
            const { default: noteService } = await import("../../../services/notes.js");
            const svg = "<svg xmlns=\"http://www.w3.org/2000/svg\"><circle r=\"4\"/></svg>";

            const created = buildNote({ id: "inew", type: "image", mime: "image/svg+xml", content: svg });
            withMutableContent(created, svg);
            vi.mocked(noteService.createNewNote).mockReturnValueOnce({ note: created } as ReturnType<typeof noteService.createNewNote>);
            const ok = getTool("create_note").execute({ parentNoteId: "iparent", title: "Dot", content: svg, type: "image" });
            expect(ok).toMatchObject({ success: true, type: "image", content: svg });
            expect(noteService.createNewNote).toHaveBeenCalledWith(expect.objectContaining({
                type: "image", mime: "image/svg+xml", content: svg
            }));

            expect(getTool("create_note").execute({
                parentNoteId: "iparent", title: "x", content: svg, type: "image", mime: "image/png"
            })).toEqual({ error: "Only SVG images are supported; use mime 'image/svg+xml'" });
            expect(getTool("create_note").execute({
                parentNoteId: "iparent", title: "x", content: "<svg><circle", type: "image"
            })).toMatchObject({ error: expect.stringContaining("complete SVG source") });
            expect(noteService.createNewNote).toHaveBeenCalledOnce();
        });
    });

    describe("search_notes", () => {
        it("maps results to note summaries and skips stale ids", () => {
            const parent = buildNote({ id: "sp", title: "Search parent" });
            const a = buildNote({ id: "sa", title: "Alpha", type: "code", mime: "text/plain", content: "body" });
            withMutableContent(a, "body");
            // Wire a parent so parentTitle is populated.
            a.getParentNotes = () => [parent];

            findResultsMock.mockReturnValue([
                { noteId: "sa" },
                { noteId: "stale" } // not in becca → filtered out before counting
            ]);

            const result = getTool("search_notes").execute({ query: "alpha", limit: 5 }) as {
                totalResults: number;
                results: any[];
            };
            expect(result.totalResults).toBe(1);
            expect(result.results).toHaveLength(1); // stale id dropped
            expect(result.results[0]).toMatchObject({ noteId: "sa", title: "Alpha", parentTitle: "Search parent" });
        });

        it("truncates the mapped results to the limit", () => {
            for (const id of ["t1", "t2", "t3"]) {
                const n = buildNote({ id, title: id, type: "code", mime: "text/plain", content: "c" });
                withMutableContent(n, "c");
                n.getParentNotes = () => [];
            }
            // More results than the limit: slice(0, limit) must drop the rest,
            // while totalResults still reflects the full result count.
            findResultsMock.mockReturnValue([{ noteId: "t1" }, { noteId: "t2" }, { noteId: "t3" }]);

            const result = getTool("search_notes").execute({ query: "x", limit: 2 }) as {
                totalResults: number;
                results: any[];
            };
            expect(result.totalResults).toBe(3);
            expect(result.results).toHaveLength(2);
            expect(result.results.map((r) => r.noteId)).toEqual(["t1", "t2"]);
        });

        it("defaults the limit to 10 and tolerates results with no parent", () => {
            const n = buildNote({ id: "np", title: "No parent", type: "code", mime: "text/plain", content: "c" });
            withMutableContent(n, "c");
            n.getParentNotes = () => [];
            findResultsMock.mockReturnValue([{ noteId: "np" }]);

            const result = getTool("search_notes").execute({ query: "x" }) as { results: any[] };
            expect(result.results[0].parentTitle).toBeNull();
        });
    });

    describe("get_note", () => {
        it("returns full metadata for an existing note", () => {
            const note = buildNote({ id: "gn", title: "Meta note", type: "code", mime: "text/plain", content: "c" });
            withMutableContent(note, "c");
            const result = getTool("get_note").execute({ noteId: "gn" }) as { noteId: string };
            expect(result.noteId).toBe("gn");
        });

        it("returns an error for a missing note", () => {
            expect(getTool("get_note").execute({ noteId: "nope" })).toEqual({ error: "Note not found" });
        });
    });

    describe("get_note_content", () => {
        it("returns the LLM-formatted content", () => {
            const note = buildNote({ id: "gc", type: "code", mime: "text/plain", content: "plain" });
            withMutableContent(note, "plain");
            expect(getTool("get_note_content").execute({ noteId: "gc" }))
                .toEqual({ noteId: "gc", content: "plain" });
        });

        it("distinguishes a custom state with no Markdown symbol from an unchecked task", () => {
            buildNote({
                id: "_taskStates",
                children: [
                    { title: "Waiting", "#stateId": "wait", "#iconClass": "bx bx-time" },
                    { title: "Review", "#stateId": "review", "#iconClass": "bx bx-search", "#markdownSymbol": "!" }
                ]
            });
            const content = `<ul class="todo-list"><li data-trilium-task-state="wait" title="Waiting">Approve</li></ul>` +
                `<p>Other tasks</p><ul class="todo-list"><li data-trilium-task-state="review">Read</li><li>Start</li></ul>`;
            buildNote({ id: "tasks", type: "text", content });

            const result = getTool("get_note_content").execute({ noteId: "tasks" }) as { content: string };
            expect(result.content).toContain('data-trilium-task-state="wait"');
            expect(result.content).toContain("- [!] Read\n- [ ] Start");
        });

        it("rejects a missing note and a protected note", () => {
            expect(getTool("get_note_content").execute({ noteId: "nope" }))
                .toEqual({ error: "Note not found" });

            const note = buildNote({ id: "gp", content: "x" });
            note.isContentAvailable = () => false;
            expect(getTool("get_note_content").execute({ noteId: "gp" }))
                .toEqual({ error: "Note is protected" });
        });
    });

    describe("rename_note", () => {
        it("renames a note and trims the title", () => {
            const note = buildNote({ id: "rn", title: "Old" });
            note.save = vi.fn() as typeof note.save;
            const result = getTool("rename_note").execute({ noteId: "rn", newTitle: "  New  " });
            expect(result).toMatchObject({ title: "New", oldTitle: "Old" });
            expect(note.title).toBe("New");
            expect(note.save).toHaveBeenCalledOnce();
        });

        it("rejects missing, protected, and empty-title cases", () => {
            expect(getTool("rename_note").execute({ noteId: "nope", newTitle: "x" }))
                .toEqual({ error: "Note not found" });

            const prot = buildNote({ id: "rp", title: "P" });
            prot.isProtected = true;
            expect(getTool("rename_note").execute({ noteId: "rp", newTitle: "x" }))
                .toMatchObject({ error: expect.stringContaining("protected") });

            const note = buildNote({ id: "re", title: "E" });
            note.save = vi.fn() as typeof note.save;
            expect(getTool("rename_note").execute({ noteId: "re", newTitle: "   " }))
                .toMatchObject({ error: expect.stringContaining("empty") });
        });
    });

    describe("delete_note", () => {
        it("soft-deletes a note and returns its former title", () => {
            const note = buildNote({ id: "dn", title: "Doomed" });
            note.deleteNote = vi.fn() as typeof note.deleteNote;
            const result = getTool("delete_note").execute({ noteId: "dn" });
            expect(result).toEqual({ success: true, noteId: "dn", deletedTitle: "Doomed" });
            expect(note.deleteNote).toHaveBeenCalledOnce();
        });

        it("rejects system notes, missing notes, and protected notes", () => {
            expect(getTool("delete_note").execute({ noteId: "root" }))
                .toEqual({ error: "Cannot delete system notes" });

            expect(getTool("delete_note").execute({ noteId: "nope" }))
                .toEqual({ error: "Note not found" });

            const prot = buildNote({ id: "dp", title: "P" });
            prot.isProtected = true;
            expect(getTool("delete_note").execute({ noteId: "dp" }))
                .toMatchObject({ error: expect.stringContaining("protected") });
        });
    });
});
