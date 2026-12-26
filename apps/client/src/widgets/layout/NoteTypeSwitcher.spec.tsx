import type { MimeType } from "@triliumnext/commons";
import { HANDWRITING_MIME } from "@triliumnext/commons/src/lib/notes.js";
import { type ComponentChildren, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import Component from "../../components/component.js";
import NoteContext, { type SaveState } from "../../components/note_context.js";
import type FNote from "../../entities/fnote.js";
import type { MenuCommandItem, MenuItem } from "../../menus/context_menu.js";
import type { TreeCommandNames } from "../../menus/tree_context_menu.js";
import dialog from "../../services/dialog.js";
import LoadResults from "../../services/load_results.js";
import options from "../../services/options.js";
import type { NoteTypeData } from "../../services/note_types.js";
import server from "../../services/server.js";
import { buildNote } from "../../test/easy-froca.js";
import { NoteTypeSwitcherBar } from "../note_title.js";
import { noteSavedDataStore } from "../react/NoteStore.js";
import { NoteContextContext, ParentComponent } from "../react/react_utils.js";
import NoteTypeSwitcher, {
    codeLanguageItems, NoteTypeBadges, toSwitcherItems, useNoteTypeData, useNoteTypeItems
} from "./NoteTypeSwitcher.js";

vi.mock("../../services/i18n.js", () => ({
    t: (key: string) => key
}));

let container: HTMLDivElement | undefined;

afterEach(() => {
    if (container) {
        const mounted = container;
        act(() => render(null, mounted));
        mounted.remove();
        container = undefined;
    }
    vi.restoreAllMocks();
});

describe("NoteTypeSwitcherBar", () => {
    it("carries the switcher of the compact title, in the note's default view only", async () => {
        vi.spyOn(server, "get").mockResolvedValue({ templateNoteIds: [], newTemplateNoteIds: [] });
        buildNote({ id: "_templates", title: "Templates" });
        const note = buildNote({ id: "barNote", title: "Note", type: "text" });
        noteSavedDataStore.set("barNote", "");
        const noteContext = new NoteContext("bar-ntx");
        noteContext.noteId = note.noteId;
        const switcherIn = (style: string, viewMode: "default" | "source") => {
            options.set("noteTitleStyle", style);
            noteContext.viewScope = { viewMode };
            return mount(<NoteContextContext.Provider value={noteContext}><NoteTypeSwitcherBar /></NoteContextContext.Provider>)
                .querySelector(".note-type-switcher-bar > .note-type-switcher");
        };

        // The switcher loads with the first text note; after that it shows from the first render.
        switcherIn("compact", "default");
        await vi.waitFor(() => expect(container?.querySelector(".note-type-switcher-bar > .note-type-switcher")).not.toBeNull());
        expect(switcherIn("compact", "default")).not.toBeNull();
        expect(switcherIn("large", "default")).toBeNull();
        expect(switcherIn("compact", "source")).toBeNull();
    });
});

describe("NoteTypeSwitcher", () => {
    it("offers a switch on a text note, and stays away from code notes", () => {
        expect(mount(<NoteTypeSwitcher note={buildNote({ id: "textNote", title: "Note", type: "text" })} />)
            .querySelector(".note-type-switcher")).not.toBeNull();
        expect(mount(<NoteTypeSwitcher note={buildNote({ id: "codeNote", title: "Script", type: "code", mime: "application/javascript;env=backend" })} />)
            .querySelector(".note-type-switcher")).toBeNull();
    });

    it("steps back while the note has changes not yet saved, which a switch would drop", async () => {
        vi.spyOn(server, "get").mockResolvedValue({ templateNoteIds: [], newTemplateNoteIds: [] });
        buildNote({ id: "_templates", title: "Templates" });
        const note = buildNote({ id: "pendingNote", title: "Note", type: "text" });
        noteSavedDataStore.set("pendingNote", "");
        const noteContext = new NoteContext("pending-ntx");
        const host = new Component();
        const intro = () => container?.querySelector(".note-type-switcher .intro");
        const deliver = (state: SaveState) => act(() => {
            host.handleEvent("contextDataChanged", { noteContext, key: "saveState", value: { state } });
        });

        mount(<NoteContextContext.Provider value={noteContext}><NoteTypeSwitcher note={note} /></NoteContextContext.Provider>, host);
        await flush();
        expect(intro()).not.toBeNull();

        for (const state of [ "unsaved", "saving", "error" ] as const) {
            deliver(state);
            expect(intro(), state).toBeNull();
        }

        // Saved and still empty, the note can be switched again.
        deliver("saved");
        expect(intro()).not.toBeNull();
    });

    it("offers Markdown, Canvas and Handwriting as pills, and the code languages, collections, templates and the rest from dropdowns", async () => {
        buildNote({
            id: "_templates",
            title: "Templates",
            children: [
                { id: "_board", title: "Board", "#template": "", "#collection": "" },
                { id: "_meeting", title: "Meeting", "#template": "" }
            ]
        });
        vi.spyOn(server, "get").mockResolvedValue({ templateNoteIds: [], newTemplateNoteIds: [] });

        const host = mount(<NoteTypeBadges noteId="someNote" />);
        await flush();

        const icons = [ ...host.querySelectorAll(".ext-badge > .bx:first-child, .ext-badge .bx:not(.arrow)") ]
            .map((icon) => [ ...icon.classList ].find((name) => name !== "bx"));
        expect(icons).toEqual([ "bxl-markdown", "bx-chalkboard", "bx-pencil", "bx-code", "bx-book", "bx-copy-alt", "bx-dots-vertical-rounded" ]);

        const put = vi.spyOn(server, "put").mockResolvedValue({});
        host.querySelector<HTMLElement>(".ext-badge:has(.bxl-markdown)")?.click();
        expect(put)
            .toHaveBeenCalledWith("notes/someNote/type", { type: "code", mime: "text/x-markdown" });
    });
});

describe("the templates of the switcher", () => {
    it("lists the user's own apart from the ones that come with Trilium", async () => {
        buildNote({ id: "_templates", title: "Templates", children: [
            { id: "_meeting", title: "Meeting", "#template": "" }
        ] });
        buildNote({ id: "ownTemplate", title: "Recipe", "#template": "" });
        const listTemplates = async (templateNoteIds: string[]) => {
            vi.spyOn(server, "get").mockResolvedValue({ templateNoteIds, newTemplateNoteIds: [] });
            const host = mount(<NoteTypeBadges noteId="someNote" />);
            await flush();
            const toggle = host.querySelector<HTMLElement>("button:has(.bx-copy-alt)");
            expect(toggle).not.toBeNull();
            await act(async () => {
                toggle?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
                toggle?.click();
            });
            const rows = await vi.waitFor(() => {
                const found = [ ...document.querySelectorAll<HTMLElement>(
                    ".tn-popup :is(li.dropdown-item, .dropdown-divider)") ];
                expect(found.length).toBeGreaterThan(0);
                return found;
            });
            const listed = rows.map((row) => row.textContent?.trim() || "---");
            act(() => render(null, host));
            return listed;
        };
        expect(await listTemplates([ "ownTemplate" ])).toEqual([ "Recipe", "---", "Meeting" ]);
        expect(await listTemplates([])).toEqual([ "Meeting" ]);
    });
});

describe("toSwitcherItems", () => {
    it("switches the note to the row's note type, template or preset, keeping rows of their own and leaving out what the note is or cannot become", async () => {
        const put = vi.spyOn(server, "put").mockResolvedValue({});
        const configure = vi.fn();
        const row = (item: Partial<MenuCommandItem<TreeCommandNames>>): MenuItem<TreeCommandNames> =>
            ({ title: item.type ?? "row", command: "insertNoteAfter", ...item });

        const items = toSwitcherItems([
            row({ type: "text" }),
            row({ type: "code", mime: "text/plain", items: [ row({ type: "code", mime: "text/x-python" }), { kind: "separator" }, row({ title: "Configure", handler: configure }) ] }),
            { kind: "separator" },
            row({ title: "More", items: [ row({ type: "search" }), row({ type: "webView", mime: "" }) ] }),
            row({ title: "Meeting", type: "text", templateNoteId: "_meeting" }),
            row({ title: "Task List", type: "book", templateNoteId: "_template_tasks" }),
            row({ title: "Custom CSS", type: "code", mime: "text/css", notePreset: "appCss" })
        ], "someNote");

        const commandItems = (list: MenuItem<unknown>[]) => list.filter((item): item is MenuCommandItem<unknown> => !("kind" in item));
        const run = (item: MenuCommandItem<unknown> | undefined) => item?.handler?.(item, new MouseEvent("click"));
        const [ code, more, template, taskList, preset ] = commandItems(items);

        // Text is what the note already is, and a text note does not become a saved search.
        expect(commandItems(items).map((item) => item.title))
            .toEqual([ "code", "More", "Meeting", "Task List", "Custom CSS" ]);
        expect(commandItems(more.items ?? []).map((item) => item.title)).toEqual([ "webView" ]);
        expect(commandItems(items).every((item) => item.command === undefined)).toBe(true);

        const [ python, configureRow ] = commandItems(code.items ?? []);
        run(python);
        expect(put).toHaveBeenCalledWith("notes/someNote/type", { type: "code", mime: "text/x-python" });
        run(configureRow);
        expect(configure).toHaveBeenCalled();

        /** The attributes that a row writes, in order, as `~name=value` or `#name=value`. */
        async function writesOf(item: MenuCommandItem<unknown>, count: number) {
            put.mockClear();
            run(item);
            await vi.waitFor(() => expect(put).toHaveBeenCalledTimes(count));
            return put.mock.calls.map(([ url, body ]) => {
                expect(url).toBe("notes/someNote/set-attribute");
                const { type, name, value } = body as { type: string; name: string; value: string };
                return `${type === "relation" ? "~" : "#"}${name}=${value}`;
            });
        }
        expect(await writesOf(template, 1)).toEqual([ "~template=_meeting" ]);
        // A task list notifies about its due tasks from the start.
        expect(await writesOf(taskList, 2)).toEqual([ "#due=", "~template=_template_tasks" ]);

        // A preset gives the note its type, then its label.
        put.mockClear();
        run(preset);
        await vi.waitFor(() => expect(put).toHaveBeenCalledTimes(2));
        expect(put).toHaveBeenNthCalledWith(1, "notes/someNote/type",
            { type: "code", mime: "text/css" });
        expect(put).toHaveBeenNthCalledWith(2, "notes/someNote/set-attribute",
            expect.objectContaining({ name: "appCss" }), undefined);
    });
});

describe("useNoteTypeData", () => {
    it("loads the templates again on frocaReloaded, for fresh FNote refs after a protected session starts", async () => {
        buildNote({ id: "_templates", title: "Templates" });
        buildNote({ id: "userTemplate1", title: "[protected]" });
        const serverGet = vi.spyOn(server, "get").mockResolvedValue({ templateNoteIds: [ "userTemplate1" ], newTemplateNoteIds: [] });

        const host = new Component();
        let data: NoteTypeData | undefined;
        function Harness() {
            data = useNoteTypeData();
            return null;
        }
        mount(<Harness />, host);
        await flush();
        expect(data?.userTemplateNotes.map((note) => note.title)).toEqual([ "[protected]" ]);

        // Entering the protected session rebuilds froca: same noteId, a new FNote with the decrypted title.
        buildNote({ id: "userTemplate1", title: "Meeting Notes" });
        serverGet.mockClear();
        await act(async () => { await host.handleEvent("frocaReloaded", {}); });
        await flush();
        expect(serverGet).toHaveBeenCalledWith("search-templates");
        expect(data?.userTemplateNotes.map((note) => note.title)).toEqual([ "Meeting Notes" ]);
    });

    it("loads the templates again once a note gains or loses #template, not on another label",
        async () => {
        buildNote({ id: "_templates", title: "Templates" });
        const serverGet = vi.spyOn(server, "get")
            .mockResolvedValue({ templateNoteIds: [], newTemplateNoteIds: [] });
        const host = new Component();
        function Harness() {
            useNoteTypeData();
            return null;
        }
        mount(<Harness />, host);
        await flush();
        serverGet.mockClear();

        const reload = (name: string, type = "label") => act(async () => {
            const loadResults = new LoadResults([ {
                entityName: "attributes", entityId: "attr",
                entity: { attributeId: "attr", noteId: "any", type, name }
            } as never ]);
            loadResults.addAttribute("attr", "cid");
            await host.handleEvent("entitiesReloaded", { loadResults });
        });
        await reload("color");
        await reload("template", "relation");
        expect(serverGet).not.toHaveBeenCalled();
        await reload("template");
        expect(serverGet).toHaveBeenCalledWith("search-templates");
    });
});

describe("useNoteTypeItems", () => {
    /** The rows for `note`, each with the heading it stands under. */
    function itemsFor(note: FNote | null, noCodeNotes: boolean, setModalShown = vi.fn()) {
        let items: MenuItem<unknown>[] = [];
        function Harness() {
            items = useNoteTypeItems({
                currentNoteType: note?.type, currentNoteMime: note?.mime, note, setModalShown,
                noCodeNotes
            });
            return null;
        }
        mount(<Harness />);
        const rows = items.filter((item): item is MenuCommandItem<unknown> => !("kind" in item));
        const run = async (title: string) => {
            const row = rows.find((item) => item.title === title);
            if (!row) throw new Error(`No row "${title}"`);
            await act(async () => { row.handler?.(row, new MouseEvent("click")); });
        };
        return { rows, run, checked: rows.filter((row) => row.checked).map((row) => row.title) };
    }

    it("switches an empty note at once, and one with content only once confirmed", async () => {
        const put = vi.spyOn(server, "put").mockResolvedValue({});
        const confirm = vi.spyOn(dialog, "confirm").mockResolvedValue(false);
        const empty = buildNote({ title: "Empty", type: "text", content: "  " });
        const first = itemsFor(empty, true);
        expect(first.checked).toEqual([ "note_types.text" ]);
        await first.run("note_types.text");
        expect(put).not.toHaveBeenCalled();
        await first.run("note_types.canvas");
        await vi.waitFor(() => expect(put).toHaveBeenCalledWith(`notes/${empty.noteId}/type`,
            { type: "canvas", mime: "application/json" }));
        expect(confirm).not.toHaveBeenCalled();

        put.mockClear();
        const written = buildNote({ title: "Written", type: "text", content: "<p>Hi</p>" });
        const second = itemsFor(written, true);
        await second.run("note_types.canvas");
        await vi.waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
        await flush();
        expect(put).not.toHaveBeenCalled();
        confirm.mockResolvedValue(true);
        await second.run("note_types.canvas");
        await vi.waitFor(() => expect(put).toHaveBeenCalledTimes(1));
    });

    it("lists the code languages under a heading, switching between them without a question",
        async () => {
        options.set("codeNotesMimeTypes", JSON.stringify([ "text/css", "application/json" ]));
        const put = vi.spyOn(server, "put").mockResolvedValue({});
        const confirm = vi.spyOn(dialog, "confirm").mockResolvedValue(false);
        const setModalShown = vi.fn();
        const code = buildNote({ title: "Style", type: "code", mime: "text/css", content: "a {}" });
        const { rows, run, checked } = itemsFor(code, false, setModalShown);
        const heading = rows.findIndex((row) => row.enabled === false);
        expect(rows[heading].title).toBe("<strong>note_types.code</strong>");
        expect(rows.findIndex((row) => row.title === "CSS")).toBeGreaterThan(heading);
        expect(checked).toEqual([ "CSS" ]);

        await run("JSON");
        await vi.waitFor(() => expect(put).toHaveBeenCalledWith(`notes/${code.noteId}/type`,
            { type: "code", mime: "application/json" }));
        expect(confirm).not.toHaveBeenCalled();
        await run("basic_properties.configure_code_notes");
        expect(setModalShown).toHaveBeenCalledWith(true);

        // Ink reads as JSON in another code note, so that switch asks.
        const ink = buildNote({
            title: "Ink", type: "code", mime: HANDWRITING_MIME, content: "{\"pages\":[]}"
        });
        put.mockClear();
        await itemsFor(ink, false).run("JSON");
        await vi.waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
        expect(put).not.toHaveBeenCalled();
    });
});

describe("codeLanguageItems", () => {
    const mimeTypes = [
        { title: "Plain text", mime: "text/plain", icon: "bx bx-file" },
        { title: "C++ <templates>", mime: "text/x-c++src" }
    ] as MimeType[];

    it("lists the languages, ticks the note's own, and ends with the options when asked", () => {
        const changeNoteType = vi.fn();
        const onConfigure = vi.fn();
        const items = codeLanguageItems({ currentMimeType: "text/x-c++src", mimeTypes, changeNoteType, onConfigure });

        // Titles are HTML in a menu, so a language's name is escaped.
        expect(items.map((item) => ("kind" in item ? item.kind : item.title))).toEqual([
            "Plain text", "C++ &lt;templates&gt;", "separator", "basic_properties.configure_code_notes"
        ]);
        expect(items.map((item) => "checked" in item && item.checked)).toEqual([ false, true, false, false ]);
        // A language's own icon, or the code note type's when it has none, as the note tree shows it.
        expect(items.slice(0, 2).map((item) => "uiIcon" in item && item.uiIcon)).toEqual([ "bx bx-file", "bx bx-code" ]);

        const [ plain, , , configure ] = items;
        if ("kind" in plain || "kind" in configure) throw new Error("expected rows");
        plain.handler?.(plain, new MouseEvent("click"));
        expect(changeNoteType).toHaveBeenCalledWith("code", "text/plain");
        configure.handler?.(configure, new MouseEvent("click"));
        expect(onConfigure).toHaveBeenCalledTimes(1);
        expect(configure.uiIcon).toBe("bx bx-cog");

        // Without a way to open the options, there is no row for them.
        expect(codeLanguageItems({ mimeTypes, changeNoteType })).toHaveLength(2);
    });
});

// Keep this block last so `vi.resetModules()` cannot invalidate spies used by earlier tests.
describe("NoteTypeBadges initialization order", () => {
    it("resolves the Markdown pill when MARKDOWN_NOTE_TYPE_MIME is undefined at module evaluation",
        async () => {
            vi.resetModules();
            let markdownMime: string | undefined;
            vi.doMock("../../services/note_types", async () => {
                const actual = await vi.importActual<typeof import("../../services/note_types.js")>(
                    "../../services/note_types.js"
                );
                return {
                    ...actual,
                    get MARKDOWN_NOTE_TYPE_MIME() {
                        return markdownMime;
                    }
                };
            });
            const host = document.createElement("div");
            document.body.appendChild(host);
            let unmount: (() => void) | undefined;
            try {
                const [
                    freshPreact, freshTestUtils, freshServer, freshFroca,
                    freshParent, freshComponent, freshSwitcher
                ] = await Promise.all([
                    import("preact"),
                    import("preact/test-utils"),
                    import("../../services/server.js"),
                    import("../../test/easy-froca.js"),
                    import("../react/react_utils.js"),
                    import("../../components/component.js"),
                    import("./NoteTypeSwitcher.js")
                ]);
                markdownMime = "text/x-markdown";
                freshFroca.buildNote({ id: "_templates", title: "Templates" });
                vi.spyOn(freshServer.default, "get").mockImplementation(async (url: string) => (
                    url === "search-templates"
                        ? { templateNoteIds: [], newTemplateNoteIds: [] }
                        : []
                ));
                const put = vi.spyOn(freshServer.default, "put").mockResolvedValue({});
                const parent = new freshComponent.default();
                unmount = () => freshTestUtils.act(() => freshPreact.render(null, host));
                freshTestUtils.act(() => freshPreact.render(
                    <freshParent.ParentComponent.Provider value={parent}>
                        <freshSwitcher.NoteTypeBadges noteId="someNote" />
                    </freshParent.ParentComponent.Provider>,
                    host
                ));
                for (let i = 0; i < 3; i++) {
                    await freshTestUtils.act(async () => {
                        await new Promise((resolve) => setTimeout(resolve));
                    });
                }
                const selector = ".ext-badge > .bx:first-child, .ext-badge .bx:not(.arrow)";
                const icons = [ ...host.querySelectorAll(selector) ]
                    .map((icon) => [ ...icon.classList ].find((name) => name !== "bx"));
                expect(icons.slice(0, 3)).toEqual([ "bxl-markdown", "bx-chalkboard", "bx-pencil" ]);

                host.querySelector<HTMLElement>(".ext-badge:has(.bxl-markdown)")?.click();
                expect(put).toHaveBeenCalledWith(
                    "notes/someNote/type",
                    { type: "code", mime: "text/x-markdown" }
                );
            } finally {
                unmount?.();
                host.remove();
                vi.doUnmock("../../services/note_types");
                vi.resetModules();
            }
        });
});

function mount(content: ComponentChildren, host = new Component()) {
    if (container) {
        const mounted = container;
        act(() => render(null, mounted));
        mounted.remove();
    }
    const element = document.createElement("div");
    container = element;
    document.body.appendChild(element);
    act(() => render(<ParentComponent.Provider value={host}>{content}</ParentComponent.Provider>, element));
    return element;
}

// Loading resolves the templates root, then its children and the user's templates; each async step
// needs its own act() round so that the state commits.
async function flush() {
    for (let i = 0; i < 3; i++) {
        await act(async () => { await new Promise((resolve) => setTimeout(resolve)); });
    }
}
