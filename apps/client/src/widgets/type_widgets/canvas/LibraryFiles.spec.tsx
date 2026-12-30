import type { ExcalidrawImperativeAPI, LibraryItem } from "@excalidraw/excalidraw/types";
import { CANVAS_LIBRARY_MIME, type CanvasLibraryFile } from "@triliumnext/commons";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import server from "../../../services/server";

const ws = vi.hoisted(() => ({
    handlers: [] as ((message: unknown) => void)[], reconnect: () => {}
}));
vi.mock("../../../services/ws", () => {
    const subscribeToMessages = (handler: (message: unknown) => void) => ws.handlers.push(handler);
    const subscribeToReconnect = (listener: () => void) => {
        ws.reconnect = listener;
    };
    return { default: { subscribeToMessages }, subscribeToMessages, subscribeToReconnect };
});
vi.mock("@excalidraw/excalidraw", () => ({
    // Excalidraw gives an item without an ID another random one at each load, and an element too.
    loadLibraryFromBlob: vi.fn(async (blob: Blob) => {
        const entries = JSON.parse(await blob.text()) as FileEntry[];
        return entries.map((entry) => {
            const [ name, element ] = typeof entry === "string" ? [ entry ] : entry;
            const id = `${++randomId}`;
            return name.startsWith("no ID")
                ? buildItem(name, { id, element: { id } })
                : buildItem(name, { id, status: "unpublished", element });
        });
    }),
    useI18n: () => ({ t: (key: string) => key, langCode: "en" })
}));
let randomId = 0;

/** An item of a library file: its name, and other properties of its element. */
type FileEntry = string | [ name: string, element: object ];

const {
    default: LibraryFiles, followLibrary, getOwnItems, refreshNoteLibrary, showNoteLibrary
} = await import("./LibraryFiles");

/**
 * An item with one element, by whose ID and width two items are found to be the same. A name such
 * as "box 220" has a width. Excalidraw can change the other properties each time it reads a file.
 */
function buildItem(name: string, { id = name, status = "published", element }: {
    id?: string; status?: LibraryItem["status"]; element?: object;
} = {}) {
    const [ elementId, width ] = name.split(" ");
    const elements = [
        {
            id: elementId, width: Number(width) || 100, locked: true, versionNonce: ++randomId,
            ...element
        }
    ];
    return { id, name, status, created: 1, elements } as unknown as LibraryItem;
}

function getNames(items: readonly LibraryItem[]) {
    return items.map(({ name }) => name);
}

const LIBRARY = { name: "default", tab: "library" };

interface LibraryUpdate {
    libraryItems: LibraryItem[] | ((items: LibraryItem[]) => LibraryItem[]);
    merge?: boolean;
}

describe("LibraryFiles", () => {
    /** The library files of the database, with the items that each holds. */
    let files: (CanvasLibraryFile & { items: string })[];
    /** The library that all editors show: the one that was updated last, as in Excalidraw. */
    let shown: LibraryItem[];
    /** The pictures that Excalidraw has drawn: the name of the item that had an ID first. */
    let pictures: Map<string, string>;
    let updates: (string | undefined)[][];
    let editors: Editor[];
    let get: ReturnType<typeof vi.spyOn>;
    let fetchFile: ReturnType<typeof vi.fn>;
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    /** An editor with the parts of Excalidraw that `LibraryFiles` uses. */
    class Editor {
        readonly container = document.createElement("div");
        readonly root = document.createElement("div");
        library: LibraryItem[] = [];
        appState: { openSidebar: { name: string; tab?: string } | null } = { openSidebar: null };
        /** The tabs of the sidebar that Trilium has opened. */
        readonly shownTabs: (string | undefined)[] = [];
        onChange?: (elements: unknown, appState: unknown) => void;
        readonly api = {
            onChange: (callback: typeof this.onChange) => {
                this.onChange = callback;
                return () => {
                    this.onChange = undefined;
                };
            },
            getAppState: () => this.appState,
            updateScene: ({ appState }: { appState: Editor["appState"] }) => {
                this.appState = appState;
                this.shownTabs.push(appState.openSidebar?.tab);
            },
            updateLibrary: async (update: LibraryUpdate) => this.update(update)
        } as unknown as ExcalidrawImperativeAPI;

        /** Changes the library as Excalidraw does, and reports it as `CanvasEditor` does. */
        update({ libraryItems, merge }: LibraryUpdate) {
            const items = typeof libraryItems === "function"
                ? libraryItems(this.library) : libraryItems;
            this.library = merge ? [ ...items, ...this.library ] : items;
            shown = this.library;
            updates.push(getNames(shown));
            for (const { id, name = "" } of shown) {
                if (!pictures.has(id)) pictures.set(id, name);
            }
            followLibrary(this.api, this.root, structuredClone(shown));
        }

        get pictures() {
            return this.library.map(({ id }) => pictures.get(id));
        }

        get ownNames() {
            return getNames(getOwnItems(this.api, this.library));
        }

        /** The IDs under which the canvas saves its items, with their names. */
        get savedIds() {
            return getOwnItems(this.api, this.library).map(({ id, name }) => `${id}: ${name}`);
        }

        /** Expects these items, each with an ID and a picture of its own. */
        expectItems(names: string[], ownNames: string[] = []) {
            expect(getNames(this.library)).toEqual(names);
            expect(this.pictures).toEqual(names);
            expect(new Set(this.library.map(({ id }) => id)).size).toBe(names.length);
            expect(this.ownNames).toEqual(ownNames);
        }

        async openSidebar(openSidebar: typeof this.appState.openSidebar) {
            this.appState = { openSidebar };
            await act(async () => this.onChange?.([], this.appState));
            await settle();
        }

        open = () => this.openSidebar(LIBRARY);
        close = () => this.openSidebar(null);

        /** Changes the library in the sidebar, as `Remove` and `Open` in its menu do. */
        change = async (update: LibraryUpdate) => act(async () => this.update(update));

        /** Removes the item with an ID in the sidebar, or resets the library without an ID. */
        async remove(removedId?: string) {
            const items = this.library.filter(({ id }) => removedId && id !== removedId);
            if (removedId) pictures.delete(removedId);
            else pictures.clear();
            await this.change({ libraryItems: items });
        }

        /** Moves the pointer into the editor. */
        async enter() {
            await act(async () => void this.root.dispatchEvent(new PointerEvent("pointerenter")));
            await settle();
        }

        unmount = async () => act(() => render(null, this.container));
    }

    beforeEach(() => {
        [ files, shown, updates, editors ] = [ [], [], [], [] ];
        pictures = new Map();
        get = vi.spyOn(server, "get").mockImplementation(async (url: string) => {
            expect(url).toBe("canvas-libraries");
            return list();
        });
        fetchFile = vi.fn(async (url: string) => {
            const file = files.find(({ entityName, entityId, blobId }) =>
                url === `api/${entityName}/${entityId}/open?blobId=${blobId}`);
            return file ? new Response(file.items) : new Response("", { status: 409 });
        });
        vi.stubGlobal("fetch", fetchFile);
        error.mockClear();
    });

    afterEach(async () => {
        // The files stay loaded for the next editor, so the next test starts without any.
        get.mockImplementation(async () => []);
        for (const editor of editors) await editor.unmount();
        const last = await mount();
        await last.open();
        await last.unmount();
        vi.unstubAllGlobals();
        get.mockRestore();
    });

    async function mount(library: LibraryItem[] = []) {
        const editor = new Editor();
        editor.library = library;
        editors.push(editor);
        await act(async () => {
            render(<LibraryFiles apiRef={{ current: editor.api }} root={editor.root} />,
                editor.container);
        });
        return editor;
    }

    function buildFile(
        entityId: string, blobId: string, items: FileEntry[],
        entityName: CanvasLibraryFile["entityName"] = "notes"
    ) {
        return { entityName, entityId, title: entityId, blobId, items: JSON.stringify(items) };
    }

    /** The answer of the server. */
    function list(): CanvasLibraryFile[] {
        return files.map(({ items: _, ...file }) => file);
    }

    async function settle() {
        await act(async () => {
            for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
        });
    }

    /** Sends the page a change of a note, an attachment or an attribute. */
    async function change(entityName: string, entityId: string, entity?: object) {
        const data = { entityChanges: [ { entityName, entityId, entity } ] };
        await send({ type: "frontend-update", data });
    }

    async function send(message: object) {
        for (const handler of ws.handlers) handler(message);
        await settle();
    }

    /** Makes the server answer the next request with the present list, but only later. */
    function holdList() {
        const answer = list();
        let release = () => {};
        const hold = new Promise<void>((resolve) => {
            release = resolve;
        });
        get.mockImplementationOnce(async () => {
            await hold;
            return answer;
        });
        return async () => {
            release();
            await settle();
        };
    }

    it("offers the files after the items of the canvas, once the library opens", async () => {
        const editor = await mount([ buildItem("drawn here", { status: "unpublished" }) ]);
        files = [
            buildFile("n1", "b1", [ "box", "arrow" ]),
            buildFile("a1", "b2", [ "cloud" ], "attachments")
        ];
        await settle();
        await editor.openSidebar({ name: "default", tab: "search" });
        expect(get).not.toHaveBeenCalled();

        await editor.open();
        // The items of the canvas show at once, whatever another editor showed before.
        expect(updates).toEqual([ [ "drawn here" ], [ "drawn here", "box", "arrow", "cloud" ] ]);
        expect(editor.library.slice(1).every(({ status }) => status === "published")).toBe(true);
        expect(editor.ownNames).toEqual([ "drawn here" ]);
    });

    it("reads a file again only when its content changes", async () => {
        const editor = await mount();
        files = [ buildFile("n1", "c1", [ "box" ]), buildFile("n2", "c2", [ "cloud" ]) ];
        await editor.open();
        expect(fetchFile).toHaveBeenCalledTimes(2);

        await editor.close();
        updates = [];
        await editor.open();
        expect(updates).toEqual([ [ "box", "cloud" ] ]);
        expect(get).toHaveBeenCalledTimes(2);
        expect(fetchFile).toHaveBeenCalledTimes(2);

        // One file changed and the other one is gone.
        await editor.close();
        files = [ buildFile("n1", "c3", [ "box", "circle" ]) ];
        await editor.open();
        expect(updates.at(-1)).toEqual([ "box", "circle" ]);
        expect(fetchFile).toHaveBeenCalledTimes(3);
    });

    it("leaves out the items that the canvas has a copy of", async () => {
        // An item is not a copy because it has the same ID.
        const ownArrow = buildItem("arrow", { element: { id: "own" } });
        const editor = await mount([ buildItem("box"), ownArrow ]);
        files = [ buildFile("n1", "d1", [ "box", "arrow" ]) ];
        await editor.open();
        expect(updates.at(-1)).toEqual([ "box", "arrow", "arrow" ]);
        expect(editor.ownNames).toEqual([ "box", "arrow" ]);

        // A new version of an item is not a copy either.
        files = [ buildFile("n1", "d2", [ "box 220", "arrow" ]) ];
        await change("notes", "n1");
        expect(updates.at(-1)).toEqual([ "box", "arrow", "box 220", "arrow" ]);
    });

    it("compares all properties that Excalidraw does not change itself", async () => {
        const [ roundness, points ] = [ { type: 3, value: 4 }, [ [ 0, 0 ], [ 5, 5 ] ] ];
        const editor = await mount([ buildItem("box", { element: { roundness, points } }) ]);
        files = [ buildFile("n1", "p0", [ "arrow" ]) ];
        await editor.open();
        for (const [ element, isCopy ] of [
            [ { version: 7, versionNonce: 7, updated: 7, index: "a7", baseline: 18 }, true ],
            [ { link: null }, true ],
            [ { roundness: { type: 3, value: 20 } }, false ],
            [ { points: [ [ 0, 0 ], [ 5, 6 ] ] }, false ],
            [ { groupIds: [ "g1" ] }, false ],
            [ { elbowed: false, fixedSegments: null }, true ],
            [ { elbowed: true }, false ],
            [ { elbowed: true, fixedSegments: [ { index: 2 } ] }, false ],
            [ { fontSize: 20 }, false ]
        ] as const) {
            const entry: FileEntry = [ "box", { roundness, points, ...element } ];
            files = [ buildFile("n1", `p${++randomId}`, [ entry, "arrow" ]) ];
            await change("notes", "n1");
            expect(updates.at(-1)).toEqual(isCopy ? [ "box", "arrow" ] : [ "box", "box", "arrow" ]);
        }
    });

    it("offers the other files when one cannot be read, and tries that one again", async () => {
        const editor = await mount();
        files = [ buildFile("broken", "e1", []), buildFile("n2", "e2", [ "cloud" ]) ];
        files[0].items = "no JSON";
        const reopen = async () => {
            await editor.close();
            await editor.open();
        };
        await editor.open();
        expect(updates.at(-1)).toEqual([ "cloud" ]);
        expect(error.mock.calls[0][0]).toContain("notes 'broken'");

        // The file was replaced between the list and the request, which answers 409.
        fetchFile.mockResolvedValueOnce(new Response("", { status: 409 }));
        await reopen();
        expect(updates.at(-1)).toEqual([ "cloud" ]);
        expect(String(error.mock.lastCall?.[1])).toContain("409");

        files[0].items = JSON.stringify([ "box" ]);
        await reopen();
        expect(updates.at(-1)).toEqual([ "box", "cloud" ]);

        // Without an answer, the items known so far stay.
        get.mockRejectedValueOnce(new Error("offline"));
        updates = [];
        await reopen();
        expect(updates).toEqual([ [ "box", "cloud" ] ]);
        expect(error.mock.lastCall?.[0]).toBe("Could not load the library files");
    });

    it("follows the library files while the library is open", async () => {
        const editor = await mount();
        const mime = "application/octet-stream";
        files = [ buildFile("n1", "f1", [ "box" ]) ];
        await change("notes", "n1", { type: "file", mime, title: "New.excalidrawlib" });
        expect(get).not.toHaveBeenCalled();

        await editor.open();
        await change("notes", "n9", { type: "file", mime: "application/pdf", title: "a.pdf" });
        await change("attachments", "a9", { mime: "image/png", title: "a.png" });
        await change("attributes", "x9", { name: "originalFileName", value: "a.pdf" });
        expect(get).toHaveBeenCalledOnce();

        const add = async (
            file: typeof files[number], entityName: string, entityId: string, entity: object
        ) => {
            files.push(file);
            await change(entityName, entityId, entity);
            return updates.at(-1);
        };
        expect(await add(buildFile("n2", "f2", [ "titled" ]),
            "notes", "n2", { type: "file", mime, title: "Two.excalidrawlib" }))
            .toEqual([ "box", "titled" ]);
        expect(await add(buildFile("n3", "f3", [ "typed" ]),
            "notes", "n3", { type: "file", mime: CANVAS_LIBRARY_MIME, title: "Three" }))
            .toEqual([ "box", "titled", "typed" ]);
        expect(await add(buildFile("n4", "f4", [ "labeled" ]),
            "attributes", "x4", { name: "originalFileName", value: "Four.excalidrawlib" }))
            .toEqual([ "box", "titled", "typed", "labeled" ]);
        expect(await add(buildFile("a5", "f5", [ "attached" ], "attachments"),
            "attachments", "a5", { mime, title: "Five.excalidrawlib" }))
            .toEqual([ "box", "titled", "typed", "labeled", "attached" ]);

        const remove = async (entityName: string, entityId: string, entity?: object) => {
            files.splice(0, 1);
            await change(entityName, entityId, entity);
            return updates.at(-1);
        };
        expect(await remove("attributes", "x1", { name: "disabled:canvasLibrary", value: "" }))
            .toEqual([ "titled", "typed", "labeled", "attached" ]);
        // A listed file counts whatever its row says, and an erased one arrives without a row.
        expect(await remove("notes", "n2", { type: "file", mime, title: "Two", isDeleted: true }))
            .toEqual([ "typed", "labeled", "attached" ]);
        expect(await remove("notes", "n3")).toEqual([ "labeled", "attached" ]);
        // The label with the name of a listed file gets another value.
        expect(await remove("attributes", "x4",
            { noteId: "n4", name: "originalFileName", value: "Four.txt" })).toEqual([ "attached" ]);
        expect(await remove("attributes", "x5", { noteId: "folder", name: "archived" }))
            .toEqual([]);

        // Another change was missed while the page was not connected.
        files = [ buildFile("n1", "f1", [ "box" ]) ];
        ws.reconnect();
        await settle();
        expect(updates.at(-1)).toEqual([ "box" ]);
        await editor.close();
        get.mockClear();
        ws.reconnect();
        expect(get).not.toHaveBeenCalled();
    });

    it("asks again when a file of the list changed while the list was on its way", async () => {
        const early = buildFile("n1", "m1", [ "early" ]);
        const late = buildFile("n2", "m2", [ "late" ]);
        const rename = (id: string) => change("notes", id, { type: "file", mime: "", title: "a" });
        const editor = await mount();

        // The list has a file that is no library any more, which the page cannot tell yet.
        files = [ early ];
        let release = holdList();
        await editor.open();
        files = [];
        await rename("n1");
        expect(get).toHaveBeenCalledTimes(1);
        await release();
        expect(updates).toEqual([ [] ]);
        expect(get).toHaveBeenCalledTimes(2);

        // The same with a later list, and a library that closes meanwhile.
        files = [ early, late ];
        release = holdList();
        await change("attributes", "x1", { name: "originalFileName", value: "a.excalidrawlib" });
        files = [ early ];
        await rename("n2");
        await editor.close();
        await release();
        get.mockRejectedValueOnce(new Error("offline"));
        await editor.open();
        expect(getNames(editor.library)).toEqual([ "early" ]);

        // Neither the change that made the page ask nor another one counts.
        get.mockClear();
        release = holdList();
        await change("notes", "n1");
        await rename("n9");
        await release();
        expect(get).toHaveBeenCalledOnce();
    });

    it("offers the protected files once the user enters the password", async () => {
        const login = { type: "protectedSessionLogin" };
        const open = buildFile("n1", "p1", [ "open" ]);
        const secret = buildFile("n2", "p2", [ "secret" ]);
        const editor = await mount();
        files = [ open, secret ];
        await send(login);
        expect(get).not.toHaveBeenCalled();

        files = [ open ];
        await editor.open();
        expect(updates.at(-1)).toEqual([ "open" ]);
        files = [ open, secret ];
        await send(login);
        expect(updates.at(-1)).toEqual([ "open", "secret" ]);

        // The library closes while a list from before the password is on its way.
        files = [ open ];
        await change("notes", "n2");
        const release = holdList();
        await change("notes", "n1");
        await editor.close();
        files = [ open, secret ];
        await send(login);
        await release();
        get.mockRejectedValueOnce(new Error("offline"));
        await editor.open();
        expect(getNames(editor.library)).toEqual([ "open", "secret" ]);
    });

    it("leaves the library alone once it closes or the editor is gone", async () => {
        for (const name of [ "close", "unmount" ] as const) {
            const editor = await mount();
            let answer: (list: CanvasLibraryFile[]) => void = () => {};
            get.mockImplementationOnce(() => new Promise((resolve) => {
                answer = resolve;
            }));
            files = [ buildFile("n1", `g-${name}`, [ name ]) ];
            await editor.open();
            updates = [];
            await editor[name]();
            answer(list());
            await settle();
            expect(updates).toEqual([]);

            // The next library to open has the items at once.
            const next = await mount();
            await next.open();
            expect(updates).toEqual([ [ name ] ]);
            await next.unmount();
            await editor.unmount();
            expect(editor.onChange).toBeUndefined();
        }
    });

    it("shows the newest list, whichever read or answer ends last", async () => {
        const off = () => change("attributes", "x1", { name: "disabled:canvasLibrary" });
        const reopenOffline = async (editor: Editor) => {
            get.mockRejectedValueOnce(new Error("offline"));
            await editor.close();
            await editor.open();
            return getNames(editor.library);
        };
        const editor = await mount();
        const slow = buildFile("n1", "h1", [ "slow" ]);
        const other = buildFile("n2", "h2", [ "x" ]);

        // The file is turned off while it is read.
        files = [ slow ];
        let finishRead = () => {};
        fetchFile.mockImplementationOnce(() => new Promise((resolve) => {
            finishRead = () => resolve(new Response(slow.items));
        }));
        await editor.open();
        files = [];
        await off();
        finishRead();
        await settle();
        expect(await reopenOffline(editor)).toEqual([]);

        // The first list arrives after the second one.
        let answer = () => {};
        get.mockImplementationOnce(() => new Promise((resolve) => {
            answer = () => resolve([ slow, other ].map(({ items: _, ...file }) => file));
        }));
        await off();
        files = [ other ];
        await off();
        expect(getNames(editor.library)).toEqual([ "x" ]);
        answer();
        await settle();
        expect(await reopenOffline(editor)).toEqual([ "x" ]);

        // A second editor asks before the first one has its answer.
        files = [ slow, other ];
        get.mockImplementationOnce(() => new Promise((resolve) => {
            answer = () => resolve([]);
        }));
        await off();
        const second = await mount();
        await second.open();
        answer();
        await settle();
        expect(getNames(second.library)).toEqual([ "slow", "x" ]);
        await editor.enter();
        expect(getNames(editor.library)).toEqual([ "slow", "x" ]);
        expect(fetchFile).toHaveBeenCalledTimes(3);
    });

    it("does not wait for a slow read to show the other changes", async () => {
        const editor = await mount();
        const other = buildFile("n2", "q2", [ "x" ]);
        files = [ buildFile("n1", "q1", [ "box", "arrow" ]), other ];
        await editor.open();
        const lastIds = editor.library.map(({ id }) => id);

        // One file gets a new version, which takes long to read, and the other one is turned off.
        let finishRead = () => {};
        const hold = new Promise<void>((resolve) => {
            finishRead = resolve;
        });
        const items = [ "box", "cloud" ];
        fetchFile.mockImplementationOnce(async () => {
            await hold;
            return new Response(JSON.stringify(items));
        });
        files = [ buildFile("n1", "q3", items), other ];
        await change("notes", "n1");
        expect(getNames(editor.library)).toEqual([ "box", "arrow", "x" ]);
        files = [ files[0] ];
        await change("notes", "n2");
        expect(getNames(editor.library)).toEqual([ "box", "arrow" ]);

        // An item that did not change keeps its ID, by which Excalidraw knows a selected one.
        finishRead();
        await settle();
        expect(getNames(editor.library)).toEqual([ "box", "cloud" ]);
        const ids = editor.library.map(({ id }) => id);
        expect(ids[0]).toBe(lastIds[0]);
        expect(lastIds).not.toContain(ids[1]);
    });

    it("offers an item once when several files have it, and never saves it", async () => {
        const editor = await mount();
        // Two files with the same content are one in the list. Then the listed one changes.
        files = [ buildFile("n1", "r1", [ "box", "arrow", "box" ]) ];
        await editor.open();
        editor.expectItems([ "box", "arrow" ]);
        const lastIds = editor.library.map(({ id }) => id);
        files = [ buildFile("n1", "r2", [ "cloud", "arrow" ]), buildFile("n2", "r1", []) ];
        await change("notes", "n1");
        editor.expectItems([ "cloud", "arrow", "box" ]);
        expect(lastIds).toContain(editor.library[1].id);

        // The other file changes too, and keeps its items until it is read.
        let finishRead = () => {};
        fetchFile.mockImplementationOnce(() => new Promise((resolve) => {
            finishRead = () => resolve(new Response(JSON.stringify([ "arrow", "circle" ])));
        }));
        files = [ files[0], buildFile("n2", "r3", []) ];
        await change("notes", "n2");
        editor.expectItems([ "cloud", "arrow", "box" ]);
        finishRead();
        await settle();
        editor.expectItems([ "cloud", "arrow", "circle" ]);

        // Without the first file, its item is still there, from the other one, and stays selected.
        const { id } = editor.library[1];
        files.shift();
        await change("notes", "n1");
        editor.expectItems([ "arrow", "circle" ]);
        expect(editor.library[0].id).toBe(id);
    });

    it("tells items apart that canvases have saved under one ID", async () => {
        const [ first, second ] = [ await mount([ buildItem("box") ]), await mount() ];
        await first.open();
        const [ box, wideBox ] = [ buildItem("box"), { ...buildItem("box 220"), id: "box" } ];
        await act(async () => showNoteLibrary(second.api, [ wideBox, buildItem("arrow") ]));
        await second.open();
        second.expectItems([ "box 220", "arrow" ], [ "box 220", "arrow" ]);
        // The canvas still saves the item under its own ID, and so keeps the attachment.
        expect(second.savedIds).toEqual([ "box: box 220", "arrow: arrow" ]);
        const [ { id } ] = second.library;
        expect(id).not.toBe("box");
        await second.close();
        await second.open();
        expect(second.library[0].id).toBe(id);

        // The same editor shows the note of the first one, and then its own one again.
        for (const [ item, name ] of [ [ box, "box" ], [ wideBox, "box 220" ] ] as const) {
            await act(async () => showNoteLibrary(second.api, [ item ]));
            second.expectItems([ name ], [ name ]);
            expect(second.savedIds).toEqual([ `box: ${name}` ]);
        }
        await first.enter();
        first.expectItems([ "box" ], [ "box" ]);
        expect(first.savedIds).toEqual([ "box: box" ]);
    });

    it("keeps an own item and an edited copy of it", async () => {
        const editor = await mount([ buildItem("box") ]);
        await editor.open();
        const edited = { ...buildItem("box 220"), id: "box", name: "box" };
        await editor.change({ libraryItems: [ edited ], merge: true });
        expect(editor.library.map(({ elements }) => elements[0].width)).toEqual([ 220, 100 ]);
        expect(editor.library[0].id).not.toBe(editor.library[1].id);
        expect(editor.savedIds[1]).toBe("box: box");
        expect(editor.savedIds[0]).toMatch(/^(?!box:).+: box$/);

        // Two items with one ID but different names have attachments of their own.
        const named = { ...buildItem("box"), name: "Named" };
        await act(async () => showNoteLibrary(editor.api, [ named, buildItem("box") ]));
        expect(editor.savedIds).toEqual([ "box: Named", "box: box" ]);
        const [ removed, kept ] = editor.library;
        expect(removed.id).not.toBe(kept.id);

        // An item keeps its ID when the library is put together again, and so stays selected.
        await editor.change({ libraryItems: [ removed ] });
        await editor.close();
        await editor.open();
        expect(editor.library.map(({ id }) => id)).toEqual([ removed.id ]);
        expect(editor.savedIds).toEqual([ "box: Named" ]);

        // A copy that is imported after the original was removed does not take a saved ID.
        await act(async () => showNoteLibrary(editor.api, [ named, buildItem("box") ]));
        const [ namedItem, boxItem ] = editor.library;
        await editor.change({ libraryItems: [ boxItem ] });
        await editor.change({ libraryItems: [ { ...namedItem, name: "box" } ], merge: true });
        expect(editor.savedIds).toEqual([ `${namedItem.id}: box`, "box: box" ]);
    });

    it("keeps the IDs of the items that stay when the library changes elsewhere", async () => {
        files = [ buildFile("n1", "r1", [ "arrow" ]) ];
        const editor = await mount();
        // Two of them have one ID and one drawing, so one gets another ID on the page.
        const twins = [ "One", "Two" ].map((name) => ({ ...buildItem("twin"), name }));
        await act(async () => showNoteLibrary(editor.api, [ ...twins, buildItem("box") ]));
        await editor.open();
        const [ one, two, , arrow ] = editor.library;
        expect(getNames(editor.library)).toEqual([ "One", "Two", "box", "arrow" ]);

        const refresh = (items: LibraryItem[] | null) => act(async () =>
            refreshNoteLibrary(editor.api, (ownItems) => {
                expect(ownItems).toEqual(getOwnItems(editor.api, editor.library));
                return items;
            }));
        const wideBox = { ...buildItem("box 220"), id: "box" };
        await refresh([ buildItem("new"), wideBox, ...structuredClone(twins) ]);
        expect(getNames(editor.library)).toEqual([ "new", "box 220", "One", "Two", "arrow" ]);
        expect(editor.library.slice(2).map(({ id }) => id)).toEqual([ one.id, two.id, arrow.id ]);
        expect(editor.savedIds).toEqual([ "new: new", "box: box 220", "twin: One", "twin: Two" ]);
        expect(editor.pictures.slice(0, 2)).toEqual([ "new", "box 220" ]);

        const { library } = editor;
        await refresh(null);
        expect(editor.library).toEqual(library);

        // Another page has imported an item that was exported here, under its ID on this page.
        const other = { ...buildItem("arrow 50"), id: one.id };
        expect(one.id).not.toBe("twin");
        await refresh([ other, ...structuredClone(twins) ]);
        expect(editor.savedIds).toEqual([ `${one.id}: arrow 50`, "twin: One", "twin: Two" ]);
        expect(editor.library.slice(1, 3).map(({ id }) => id)).toEqual([ one.id, two.id ]);
    });

    it("saves an imported copy under a title that no other item has", async () => {
        const [ one, two ] = [ "One", "Two" ].map((name) => ({ ...buildItem("twin"), name }));
        const editor = await mount();
        await act(async () => showNoteLibrary(editor.api, [ one, two ]));
        await editor.open();
        expect(editor.savedIds).toEqual([ "twin: One", "twin: Two" ]);

        // The page has the ID to give again, but the item that is left is saved under it.
        await editor.change({ libraryItems: [ editor.library[0] ] });
        await editor.change({ libraryItems: [ one ], merge: true });
        expect(getNames(editor.library)).toEqual([ "One", "One" ]);
        expect(editor.savedIds[0]).toMatch(/^(?!twin:).+: One$/);
        expect(editor.savedIds[1]).toBe("twin: One");
        expect(new Set(editor.library.map(({ id }) => id)).size).toBe(2);
    });

    it("corrects a library only once, if Excalidraw changes an item each time", async () => {
        const editor = await mount();
        const update = editor.update.bind(editor);
        editor.update = (change) => update({ libraryItems: () => {
            const items = typeof change.libraryItems === "function"
                ? change.libraryItems(editor.library) : change.libraryItems;
            return items.map(({ id }) => ({ ...buildItem(`x ${++randomId}`), id }));
        } });
        await act(async () => showNoteLibrary(editor.api, [ buildItem("x") ]));
        await settle();
        expect(updates.length).toBeLessThan(4);
    });

    it("reads a file from another note when the first one is gone meanwhile", async () => {
        const editor = await mount();
        let finishRead = () => {};
        fetchFile.mockImplementationOnce(() => new Promise((resolve) => {
            finishRead = () => resolve(new Response("", { status: 404 }));
        }));
        files = [ buildFile("n1", "s1", [ "box" ]) ];
        await editor.open();
        files = [ buildFile("n2", "s1", [ "box" ]) ];
        await change("notes", "n1");
        expect(fetchFile).toHaveBeenCalledOnce();
        finishRead();
        await settle();
        expect(getNames(editor.library)).toEqual([ "box" ]);

        // A file that cannot be read is not asked for again and again.
        files = [ buildFile("n2", "s2", []) ];
        files[0].items = "no JSON";
        get.mockClear();
        await change("notes", "n2");
        expect(get).toHaveBeenCalledOnce();
    });

    it("clears the selection once a selected item is gone", async () => {
        const editor = await mount([ buildItem("own") ]);
        /** Renders the counter of the menu, and the marked items. */
        const select = (count: number, marked: number) => {
            const checkbox = "<div class='library-unit__checkbox is-checked'></div>";
            editor.root.innerHTML =
                `<div class="library-actions-counter">${count}</div>${checkbox.repeat(marked)}`;
        };
        const update = async () => {
            await editor.change({ libraryItems: (items) => items });
            await new Promise((resolve) => requestAnimationFrame(resolve));
            return editor.shownTabs.splice(0);
        };
        document.body.append(editor.root);
        await editor.open();
        expect(await update()).toEqual([]);
        select(2, 2);
        expect(await update()).toEqual([]);
        select(2, 1);
        expect(await update()).toEqual([ "", "library" ]);
        expect(editor.appState.openSidebar).toEqual(LIBRARY);

        // A selection does not go over to another note, even if that has the same item.
        const showNote = async () => {
            await act(async () => showNoteLibrary(editor.api, [ buildItem("own") ]));
            return editor.shownTabs.splice(0);
        };
        select(1, 1);
        expect(await showNote()).toEqual([ "", "library" ]);
        editor.root.replaceChildren();
        expect(await showNote()).toEqual([]);
        select(1, 0);
        await editor.close();
        expect(await update()).toEqual([]);
        expect(await showNote()).toEqual([]);
        editor.root.remove();
    });

    it("reads a file once, however many changes arrive meanwhile", async () => {
        const editor = await mount();
        await editor.open();
        let finishReads = () => {};
        const hold = new Promise<void>((resolve) => {
            finishReads = resolve;
        });
        fetchFile.mockImplementation(async (url: string) => {
            await hold;
            return new Response(JSON.stringify([ url.split("=")[1] ]));
        });
        for (const id of [ "i1", "i2", "i3" ]) {
            files.push(buildFile(id, id, []));
            await change("notes", id, { title: `${id}.excalidrawlib` });
        }
        finishReads();
        await settle();
        expect(getNames(editor.library)).toEqual([ "i1", "i2", "i3" ]);
        expect(fetchFile).toHaveBeenCalledTimes(3);
    });

    it("keeps an item of a file that is exported and imported again", async () => {
        const editor = await mount();
        const file = buildFile("n1", "j1", [ "box", "no ID", "arrow" ]);
        files = [ file ];
        await editor.open();
        const exported = structuredClone(editor.library.slice(0, 2));

        const toggle = async (isOn: boolean) => {
            files = isOn ? [ file ] : [];
            await change("attributes", "x1", { name: "disabled:canvasLibrary" });
        };
        await toggle(false);
        await editor.change({ libraryItems: exported, merge: true });
        expect(editor.ownNames).toEqual([ "box", "no ID" ]);

        // The file is there again: only an item with IDs is recognized as a copy.
        await toggle(true);
        expect(getNames(editor.library)).toEqual([ "box", "no ID", "no ID", "arrow" ]);
        expect(editor.ownNames).toEqual([ "box", "no ID" ]);

        // Another canvas has saved the items, or imports them while the file is there.
        const other = await mount(structuredClone(exported));
        await other.open();
        expect(getNames(other.library)).toEqual([ "box", "no ID", "no ID", "arrow" ]);
        expect(other.ownNames).toEqual([ "box", "no ID" ]);
        await editor.change({ libraryItems: exported, merge: true });
        expect(editor.ownNames).toEqual([ "box", "no ID", "box", "no ID" ]);
    });

    it("keeps an item that is imported again while its file is there", async () => {
        const file = buildFile("n1", "o1", [ "box", "arrow" ]);
        for (const [ how, isEdited ] of [ "removed", "reset", "kept" ].flatMap((name) =>
            [ [ name, false ], [ name, true ] ] as const)) {
            const editor = await mount();
            files = [ file ];
            await editor.open();
            const [ exported ] = structuredClone(editor.library);
            // Another program changes the item, and keeps its ID.
            const imported = isEdited ? { ...buildItem("box 220"), id: exported.id } : exported;
            if (how !== "kept") await editor.remove(how === "removed" ? exported.id : undefined);
            expect(editor.ownNames).toEqual([]);

            const expectNames = (names: string[]) =>
                editor.expectItems(names, [ `${imported.name}` ]);
            const all = isEdited ? [ "box 220", "box", "arrow" ] : [ "box", "arrow" ];
            await editor.change({ libraryItems: [ imported ], merge: true });
            await settle();
            // After a reset, the other items are back at the next opening.
            expectNames(how === "reset" && !isEdited ? [ "box" ] : all);
            await editor.close();
            await editor.open();
            expectNames(all);
            // The item of the file has another ID since the import, and keeps that one.
            const ids = editor.library.map(({ id }) => id);
            await editor.close();
            await editor.open();
            expect(editor.library.map(({ id }) => id)).toEqual(ids);

            // The item stays when the one of the file is removed, and when the file is off.
            await editor.remove(editor.library[1].id);
            expect(editor.ownNames).toEqual([ imported.name ]);
            files = [];
            await change("notes", "n1");
            expectNames([ `${imported.name}` ]);
            await editor.close();
        }
    });

    it("adds the files to the items of the next note while the library is open", async () => {
        const editor = await mount([ buildItem("box") ]);
        files = [ buildFile("n1", "k1", [ "box", "arrow" ]) ];
        await editor.open();
        const showNote = (ownItems: LibraryItem[]) => {
            void showNoteLibrary(editor.api, ownItems);
            return getNames(editor.library);
        };
        expect(showNote([])).toEqual([ "box", "arrow" ]);
        expect(editor.ownNames).toEqual([]);
        expect(showNote([ buildItem("arrow"), buildItem("own") ]))
            .toEqual([ "arrow", "own", "box" ]);
        expect(editor.ownNames).toEqual([ "arrow", "own" ]);

        await editor.close();
        expect(showNote([ buildItem("own") ])).toEqual([ "own" ]);
        expect(editor.ownNames).toEqual([ "own" ]);
    });

    it("shows each open library in its own editor, whatever the others update", async () => {
        const first = await mount([ buildItem("1") ]);
        const second = await mount([ buildItem("2") ]);
        files = [ buildFile("n1", "l1", [ "box" ]) ];
        await first.open();
        // A canvas updates its library as it loads, which shows it in every editor.
        await second.change({ libraryItems: [ buildItem("2"), buildItem("3") ] });
        expect(getNames(shown)).toEqual([ "1", "box" ]);

        await second.open();
        expect(getNames(shown)).toEqual([ "2", "3", "box" ]);
        // The pointer returns to the first library, which stayed open.
        await first.enter();
        expect(getNames(shown)).toEqual([ "1", "box" ]);
        expect([ first.ownNames, second.ownNames ]).toEqual([ [ "1" ], [ "2", "3" ] ]);
        updates = [];
        await first.enter();
        expect(updates).toEqual([]);

        // Once it closes, a library is no longer shown again.
        await first.close();
        await second.change({ libraryItems: [ buildItem("4") ] });
        expect(getNames(shown)).toEqual([ "4" ]);
        await second.enter();
        expect(getNames(shown)).toEqual([ "4", "box" ]);
    });
});
