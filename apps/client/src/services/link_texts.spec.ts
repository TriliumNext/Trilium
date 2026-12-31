/** The texts of links, as a `TextCounter` reads and loads them. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { buildNote } from "../test/easy-froca";
import { loadBlockReferenceLabel } from "./block_excerpts";
import froca from "./froca";
import server from "./server";
import { COUNT_INTERVAL, TextCounter } from "./text_counter";

vi.mock("./i18n", async (importOriginal) => ({
    ...await importOriginal<object>(), t: (key: string) => `(${key})`
}));

/** How long each request takes, in milliseconds. */
const LATENCY = 50;

describe("the texts of links", () => {
    const serverSource = Reflect.get(froca, "source");
    /** The links in the text, with the texts saved for them. */
    let links: [ href: string, savedText: string ][];
    /** The texts at each count. */
    let seen: string[];
    /** The titles of the notes on the server by ID, and of the files by note ID and file ID. */
    let notes: Record<string, string>;
    let files: Record<string, Record<string, string>>;
    let isOffline: boolean;
    let requests: string[];
    let counter: TextCounter;

    beforeEach(() => {
        vi.useFakeTimers();
        seen = [];
        notes = {};
        files = {};
        isOffline = false;
        requests = [];
        counter = new TextCounter((getLinkText) => {
            seen.push(links.map((shownLink) => getLinkText(...shownLink)).join(" | "));
            return { words: 0, characters: 0, charactersWithoutSpaces: 0 };
        });
        vi.spyOn(froca, "reloadNotes").mockImplementation(async (noteIds) => {
            await request(noteIds.join(" "));
            for (const id of noteIds.filter((noteId) => notes[noteId])) {
                buildNote({ id, title: notes[id] });
            }
        });
        froca.setSource({
            ...serverSource,
            async getAttachments(ownerId: string) {
                await request(`files of ${ownerId}`);
                return Object.entries(files[ownerId]).map(([ attachmentId, title ]) => ({
                    attachmentId, ownerId, title, role: "file", mime: "application/pdf",
                    dateModified: "", utcDateModified: ""
                }));
            },
            async getSiblingAttachments(attachmentId: string) {
                await request(`file ${attachmentId}`);
                return [];
            }
        });
    });
    afterEach(() => {
        froca.setSource(serverSource);
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it("are the titles that the client knows, and all others come in one request", async () => {
        buildNote({ id: "known", title: "A known title" });
        notes = { later: "A later title", card: "A card" };
        const missing = Array.from({ length: 10 }, (_, i) => `missing${i}`);
        links = [
            ...missing.map((id) => [ `#root/${id}`, id ] as [ string, string ]),
            [ "#root/known", "Old" ], [ "#root/later", "Old" ], [ "#root/board?card=card", "Old" ],
            [ "", "No address" ], [ "#root/missing0", "" ]
        ];
        counter.watch(() => {});
        await vi.advanceTimersByTimeAsync(0);
        const end = "No address | [missing note]";
        expect(seen).toEqual([ `${missing.join(" | ")} | A known title | Old | Old | ${end}` ]);

        await settle();
        const shown = `${missing.join(" | ")} | A known title | A later title | A card | ${end}`;
        expect(seen).toEqual([ expect.any(String), shown ]);
        await type();
        expect(seen.at(-1)).toBe(shown);
        expect(requests).toEqual([ `${missing.join(" ")} later card` ]);
    });

    it("of notes that failed to load are asked for again later, or read once known", async () => {
        links = [ [ "#root/failing", "Old" ] ];
        notes = { failing: "A title" };
        isOffline = true;
        const stop = counter.watch(() => {});
        await type();
        expect(requests).toEqual([ "failing" ]);
        await vi.advanceTimersByTimeAsync(30_000);
        expect(requests).toEqual([ "failing" ]);
        await type();
        expect(requests).toEqual([ "failing", "failing" ]);

        stop();
        counter.watch(() => {});
        await type();
        expect(requests).toEqual([ "failing", "failing", "failing" ]);
        expect(new Set(seen)).toEqual(new Set([ "Old" ]));
        await expectRest();

        // Another part of the app loads the note.
        isOffline = false;
        await Promise.all([ froca.getNote("failing"), settle() ]);
        counter.refreshLinks();
        await settle();
        expect(seen.at(-1)).toBe("A title");
        expect(requests).toHaveLength(4);
    });

    it("of files need one request for each note, also if one is missing", async () => {
        buildNote({ id: "owner", title: "The owner" });
        files = { owner: { first: "a file.pdf", second: "b.pdf" } };
        links = [ "first", "second", "gone" ].map((id) => (
            [ `#root/owner?viewMode=attachments&attachmentId=${id}`, `${id}.pdf` ]
        ));
        isOffline = true;
        counter.watch(() => {});
        await type();
        expect(new Set(seen)).toEqual(new Set([ "first.pdf | second.pdf | gone.pdf" ]));
        expect(requests).toEqual([ "files of owner" ]);

        isOffline = false;
        await vi.advanceTimersByTimeAsync(30_000);
        await type();
        expect(seen.at(-1)).toBe("a file.pdf | b.pdf | [missing attachment]");
        expect(requests).toEqual([ "files of owner", "files of owner" ]);

        froca.attachments.first.title = "renamed.pdf";
        counter.refreshLinks();
        await settle();
        expect(seen.at(-1)).toBe("renamed.pdf | b.pdf | [missing attachment]");
        await expectRest();
    });

    it("name the place in a note after its title, without the icon", async () => {
        buildNote({ id: "board", title: "A board" });
        files = { board: { file: "a file.pdf" } };
        links = [
            [ "#root/board?bookmark=anchor", "Old" ],
            [ "#root/board?columnTitle=To%20do", "Old" ],
            [ "#root/board?viewMode=attachments&attachmentId=file&bookmark=anchor", "Old" ]
        ];
        counter.watch(() => {});
        await settle();
        expect(seen.at(-1)).toBe("A board anchor | A board: To do | a file.pdf anchor");
        await expectRest();
    });

    it("that the app cannot read are the saved ones, and stop nothing else", async () => {
        // `froca` takes these for notes, as every object has properties with these names.
        const names = [ "toString", "valueOf", "constructor", "hasOwnProperty", "isPrototypeOf" ];
        const content = delayContent("readable");
        links = names.flatMap((name) => [
            [ `#root/${name}?block=b`, name ],
            [ `#root/${name}?viewMode=attachments&attachmentId=file`, name ]
        ]);
        links.push([ content.href, "Old" ]);
        counter.watch(() => {});
        await type();
        content.load();
        await settle();
        expect(seen.at(-1)).toBe(`${links.slice(0, -1).map(([ , name ]) => name).join(" | ")}`
            + " | readable text");
        await expectRest();
    });

    it("load a few contents at a time, while the link is there and someone watches", async () => {
        buildNote({ id: "plain", title: "A plain link" });
        const contents = Array.from({ length: 8 }, (_, i) => delayContent(`content${i}`));
        const started = () => contents.flatMap(({ isStarted }, i) => (isStarted() ? [ i ] : []));
        links = contents.map(({ href }) => [ href, "Old" ]);
        links.push([ "#root/plain", "Old" ]);
        const stop = counter.watch(() => {});
        await settle();
        expect(started()).toEqual([ 0, 1, 2, 3 ]);
        const titles = [ ...contents.keys() ].map((i) => `content${i}`);
        expect(seen).toEqual([ [ ...titles, "A plain link" ].join(" | ") ]);

        // The fifth link is replaced before its turn.
        links.splice(4, 1);
        counter.refresh();
        await settle();
        contents[1].load();
        await settle();
        expect(started()).toEqual([ 0, 1, 2, 3, 5 ]);
        titles.splice(4, 1);
        titles[1] = "content1 text";
        expect(seen.at(-1)).toBe([ ...titles, "A plain link" ].join(" | "));

        stop();
        const { length } = seen;
        for (const content of contents) content.load();
        await settle();
        counter.refreshLinks();
        await settle();
        expect(started()).toEqual([ 0, 1, 2, 3, 5 ]);
        expect(seen).toHaveLength(length);
    });

    it("are right if a note is deleted while its content loads, and comes back", async () => {
        const content = delayContent("deleted");
        links = [ [ content.href, "Old" ] ];
        counter.watch(() => {});
        await settle();
        delete froca.notes.deleted;
        content.load();
        await settle();
        expect(seen.at(-1)).toBe("Old");

        delayContent("deleted");
        counter.refreshLinks();
        await settle();
        expect(seen.at(-1)).toBe("deleted text");
        await expectRest();
    });

    it.each([ "newest", "oldest" ])("never go back if the %s content is first", async (first) => {
        const content = delayContent(`${first}First`);
        links = [ [ content.href, "Saved" ] ];
        const stop = counter.watch(() => {});
        await settle();
        expect(seen).toEqual([ `${first}First` ]);
        content.load();
        await settle();
        expect(seen.at(-1)).toBe(`${first}First text`);
        await type();
        expect(content.requests()).toBe(1);

        // Two changes of the same note, each while the content of the former one loads. The place
        // stays as it was until its new text is there, and a new title counts at once.
        seen.length = 0;
        content.change("second", "Second title");
        counter.refreshLinks();
        await settle();
        content.change("Three word heading", "Latest title");
        counter.refreshLinks();
        await settle();
        expect(content.requests()).toBe(3);
        for (let i = 0; i < 2; i++) {
            content.loadOne(first === "newest");
            await settle();
        }
        expect([ ...new Set(seen) ]).toEqual([
            "Second title text", "Latest title text", "Latest title Three word heading"
        ]);
        expect(seen.at(-1)).toBe("Latest title Three word heading");

        stop();
        counter.watch(() => {});
        await type();
        expect(seen.at(-1)).toBe("Latest title Three word heading");
        expect(content.requests()).toBe(3);
        await expectRest();
    });

    it("are right if a change before the turn of a load is undone during the load", async () => {
        const contents = Array.from({ length: 5 }, (_, i) => delayContent(`note${i}`));
        const [ first, , , , last ] = contents;
        links = contents.map(({ href }) => [ href, "Old" ]);
        counter.watch(() => {});
        await settle();
        expect([ first.requests(), last.requests() ]).toEqual([ 1, 0 ]);

        last.change("changed text", "note4");
        first.load();
        await vi.advanceTimersByTimeAsync(0);
        last.change("text", "note4");
        await settle();
        for (const content of contents) content.load();
        await settle();
        expect(seen.at(-1)).toBe(contents.map((_, i) => `note${i} text`).join(" | "));
        await expectRest();
    });

    it("to blocks of the note in an editor have its current text, with one search", async () => {
        const note = buildNote({ id: "host", title: "The host" });
        const content = document.createElement("div");
        content.innerHTML = `<h2 data-trilium-block-id="a">A heading</h2>`
            + `<p data-trilium-block-id="b">first</p><p data-trilium-block-id="b">copy</p>`;
        const search = vi.spyOn(content, "querySelectorAll");
        links = [ "a", "b", "b:a", "gone" ].map((block) => [ `#root/host?block=${block}`, "Old" ]);
        counter = new TextCounter((getLinkText) => {
            seen.push(links.map((shownLink) => getLinkText(...shownLink, content)).join(" | "));
            return { words: 0, characters: 0, charactersWithoutSpaces: 0 };
        }, note.noteId);
        counter.watch(() => {});
        await settle();
        const broken = "(block_reference.broken)";
        expect(seen).toEqual([ `A heading | first | A heading … first | ${broken}` ]);
        expect(search).toHaveBeenCalledOnce();

        content.querySelector("p")?.append(" words");
        await type();
        expect(seen.at(-1)).toBe(`A heading | first words | A heading … first words | ${broken}`);
        expect(requests).toEqual([]);
        await expectRest();
    });

    it("to blocks of the note that is read have the text of the block alone", async () => {
        const content = delayContent("read");
        links = [ [ content.href, "Saved text" ], [ "#root/read?bookmark=x", "Old" ] ];
        counter = new TextCounter((getLinkText) => {
            seen.push(links.map((shownLink) => getLinkText(...shownLink)).join(" | "));
            return { words: 0, characters: 0, charactersWithoutSpaces: 0 };
        }, "read");
        counter.watch(() => {});
        await settle();
        expect(seen.at(-1)).toBe("Saved text | read x");
        content.load();
        await settle();
        expect(seen.at(-1)).toBe("text | read x");

        // As after the end of a protected session.
        froca.notes.read.isContentAvailable = () => false;
        counter.refreshLinks();
        await settle();
        expect(seen.at(-1)).toBe("read | read x");
    });

    it("to a block follow the format of its note", async () => {
        // Its first block with the id is the first paragraph as HTML, and code in Markdown.
        const content = "```\n<p data-trilium-block-id=\"b\">of the page</p>\n```\n\n"
            + "in Markdown <a data-trilium-block-id=\"b\"></a>";
        const note = buildNote({ id: "format", title: "Text", content });
        note.blobId = "unchanged";
        links = [ [ "#root/format?block=b", "Old" ] ];
        counter.watch(() => {});
        await settle();
        const formats = {
            html: { type: "text", mime: "text/html", shown: "Text of the page" },
            css: { type: "code", mime: "text/css", shown: "Text" },
            markdown: { type: "code", mime: "text/x-markdown", shown: "Text in Markdown" }
        } as const;
        const order = [ "html", "css", "html", "markdown", "css", "markdown", "html" ] as const;
        for (const format of order) {
            const { type, mime, shown } = formats[format];
            Object.assign(note, { type, mime });
            seen.length = 0;
            counter.refreshLinks();
            await settle();
            // The app loads the renderer of Markdown when it needs it.
            await vi.dynamicImportSettled();
            await settle();
            expect(seen.at(-1)).toBe(shown);
            // A note without blocks has the title alone, from the first count on.
            if (format === "css") {
                expect(new Set(seen)).toEqual(new Set([ shown ]));
            }
        }
        await expectRest();
    });

    it("to a heading of a file follow the file", async () => {
        buildNote({ id: "holder", title: "The holder" });
        files = { holder: { other: "b.pdf", file: "a file.pdf" } };
        vi.spyOn(server, "get").mockImplementation(async () => {
            const { blobId = "" } = froca.attachments.file;
            const headings = [ { id: "h1", title: `Heading ${blobId}` } ];
            return { status: "ready", blobId, headings } as never;
        });
        const address = "#root/holder?viewMode=attachments&attachmentId=file&heading=h1&page=2";
        links = [ [ address, "Old" ] ];
        counter.watch(() => {});
        await settle();
        for (const blobId of [ "one", "two" ]) {
            froca.attachments.file.blobId = blobId;
            counter.refreshLinks();
            await settle();
            expect(seen.at(-1)).toBe(`a file.pdf Heading ${blobId}`);
        }
        await expectRest();
    });

    it("to a heading of a protected document follow the protected session", async () => {
        const note = buildNote({ id: "document", title: "A document", type: "file" });
        note.blobId = "unchanged";
        const isAvailable = vi.spyOn(note, "isContentAvailable").mockReturnValue(false);
        const headings = [ { id: "h1", title: "Its heading" } ];
        vi.spyOn(server, "get").mockImplementation(async () => (note.isContentAvailable()
            ? { status: "ready", blobId: note.blobId, headings }
            : { status: "unavailable" }) as never);
        links = [ [ "#root/document?heading=h1", "Old" ] ];
        counter.watch(() => {});
        await settle();
        expect(seen.at(-1)).toBe("A document");

        isAvailable.mockReturnValue(true);
        counter.refreshLinks();
        await settle();
        expect(seen.at(-1)).toBe("A document Its heading");
    });

    it("are read again later if a place was not found, as its load can have failed", async () => {
        const pdf = buildNote({
            id: "document", title: "A document", type: "file", mime: "application/pdf"
        });
        pdf.blobId = "first";
        const readToc = vi.spyOn(server, "get")
            .mockRejectedValueOnce(new Error("offline"))
            .mockImplementation(async () => ({
                status: "ready", blobId: pdf.blobId,
                headings: [ { id: "h1", title: `The ${pdf.blobId} heading` } ]
            }) as never);
        const content = delayContent("paragraph");
        links = [ [ "#root/document?heading=h1&page=2", "Old" ], [ content.href, "Old" ] ];
        const stop = counter.watch(() => {});
        await settle();
        content.fail();
        await type();
        // What the app shows instead: the page of the heading, and a broken reference.
        expect(seen.at(-1))
            .toBe("A document (pdf.page_reference) | paragraph (block_reference.broken)");
        expect([ readToc.mock.calls.length, content.requests() ]).toEqual([ 1, 1 ]);

        // The app reads a content again once it has read enough others.
        for (let i = 0; i < 20; i++) {
            await loadBlockReferenceLabel(buildNote({ id: `other${i}`, title: "" }), "b");
        }
        await vi.advanceTimersByTimeAsync(30_000);
        await type();
        content.load();
        await type();
        expect(seen.at(-1)).toBe("A document The first heading | paragraph text");
        expect([ readToc.mock.calls.length, content.requests() ]).toEqual([ 2, 2 ]);

        // Another file does not wait for that, and neither does the former one if it comes back.
        for (const blobId of [ "second", "first" ]) {
            pdf.blobId = blobId;
            counter.refreshLinks();
            await settle();
            expect(seen.at(-1)).toBe(`A document The ${blobId} heading | paragraph text`);
        }
        stop();
        counter.watch(() => {});
        await settle();
        await expectRest();
        expect([ readToc.mock.calls.length, content.requests() ]).toEqual([ 4, 2 ]);
    });

    async function request(name: string) {
        requests.push(name);
        await new Promise((resolve) => setTimeout(resolve, LATENCY));
        if (isOffline) throw new Error("offline");
    }

    /** Waits for the counts and the requests that are due. */
    async function settle() {
        await vi.advanceTimersByTimeAsync(3 * COUNT_INTERVAL);
    }

    /** Checks that nothing is counted or loaded without a reason. */
    async function expectRest() {
        const before = [ seen.length, requests.length ];
        await settle();
        expect([ seen.length, requests.length ]).toEqual(before);
    }

    /** Counts every 200 ms for two seconds, as while someone types. */
    async function type() {
        for (let i = 0; i < 10; i++) {
            counter.refresh();
            await vi.advanceTimersByTimeAsync(COUNT_INTERVAL);
        }
    }

    /** A note with a paragraph, whose content loads when `load()` is called. */
    function delayContent(id: string) {
        const note = buildNote({ id, title: id });
        const waiting: ((hasContent: boolean) => void)[] = [];
        let text = "text";
        let count = 0;
        note.blobId = `${id} ${text}`;
        note.getBlob = () => {
            count++;
            const blob = { content: `<p data-trilium-block-id="b">${text}</p>` } as never;
            return new Promise((resolve) => {
                // `froca` returns `null` for a failed request.
                waiting.push((hasContent) => resolve(hasContent ? blob : null));
            });
        };
        // The newest request is answered first, which can happen on a network.
        const answer = (hasContent: boolean) => {
            for (const respond of waiting.splice(0).reverse()) respond(hasContent);
        };
        return {
            href: `#root/${id}?block=b`,
            isStarted: () => count > 0,
            requests: () => count,
            load: () => answer(true),
            fail: () => answer(false),
            /** Answers the last request that waits, or the first. */
            loadOne: (isLast: boolean) => (isLast ? waiting.pop() : waiting.shift())?.(true),
            /** Changes the note in place, as the client does. */
            change(newText: string, title: string) {
                text = newText;
                note.title = title;
                note.blobId = `${id} ${text}`;
            }
        };
    }
});
