import { HANDWRITING_MIME } from "@triliumnext/commons/src/lib/notes.js";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";

import appContext from "../../components/app_context";
import Component from "../../components/component";
import FBranch from "../../entities/fbranch";
import FNote from "../../entities/fnote";
import branches from "../../services/branches";
import * as clipboard from "../../services/clipboard_ext";
import dialog from "../../services/dialog";
import froca from "../../services/froca";
import LoadResults from "../../services/load_results";
import options from "../../services/options";
import protectedSession from "../../services/protected_session";
import server from "../../services/server";
import sync from "../../services/sync";
import toast from "../../services/toast";
import ws from "../../services/ws";
import NoteContext from "../../components/note_context";
import type TabManager from "../../components/tab_manager";
import Dropdown from "../react/Dropdown";
import { NoteContextContext, ParentComponent } from "../react/react_utils";
import { buildNote } from "../../test/easy-froca";
import NoteActions, { CommandItem, NoteContextMenu } from "./NoteActions";

const ctrl = vi.hoisted(() => ({ mobile: false, electron: false }));
vi.mock("../../services/utils", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../services/utils")>()),
    isMobile: () => ctrl.mobile,
    isElectron: () => ctrl.electron
}));

// A dialog's focus trap would pull focus out of a menu portaled over it.
vi.mock("../../plugins/plugins", async (importOriginal) => ({
    ...await importOriginal<typeof import("../../plugins/plugins")>(),
    isPluginNoteTypePrintable: (mime: string) => mime === "text/vnd.abc",
    isPluginNoteTypeDrawn: (mime: string) => mime === "text/vnd.abc"
}));
const createShortcutOnDesktop = vi.hoisted(() => vi.fn());
vi.mock("../../services/note_shortcuts", () => ({ createShortcutOnDesktop }));
vi.mock("../react/modal_focustrap", () => ({ suspendModalFocusTraps: () => () => {} }));

// The rows are read by their keys.
const translate = vi.hoisted(() => vi.fn((key: string) => key));
vi.mock("../../services/i18n", () => ({ t: translate }));

// The tiles look up their shortcuts for their tooltips; a spec loads no keyboard actions.
vi.mock("../../services/keyboard_actions", async (importOriginal) => {
    const original = await importOriginal<typeof import("../../services/keyboard_actions")>();
    return { ...original, default: { ...original.default, getAction: async () => ({ effectiveShortcuts: [] }) } };
});

describe("CommandItem", () => {
    const host = document.createElement("div");
    document.body.append(host);

    afterEach(() => {
        render(null, host);
    });

    it("runs its command on the component the menu stands in, on a click and on Enter", async () => {
        const parent = new Component();
        const triggerCommand = vi.spyOn(parent, "triggerCommand").mockReturnValue(undefined);
        render((
            <ParentComponent.Provider value={parent}>
                <Dropdown text="Actions">
                    <CommandItem command="showRevisions" icon="bx bx-history" text="Revisions" />
                </Dropdown>
            </ParentComponent.Provider>
        ), host);
        const toggle = host.querySelector<HTMLButtonElement>("button");
        if (!toggle) throw new Error("expected the toggle to render");
        const popup = () => document.querySelector<HTMLElement>(".tn-popup");
        const row = () => popup()?.querySelector<HTMLElement>("li.dropdown-item");

        toggle.click();
        await vi.waitFor(() => expect(row()).toBeTruthy());
        row()?.click();
        expect(triggerCommand).toHaveBeenCalledExactlyOnceWith("showRevisions", { ntxId: undefined });
        await vi.waitFor(() => expect(popup()).toBeNull());

        toggle.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
        await vi.waitFor(() => expect(row()?.classList.contains("tn-menu-active")).toBe(true));
        popup()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
        expect(triggerCommand).toHaveBeenCalledTimes(2);
        expect(triggerCommand).toHaveBeenLastCalledWith("showRevisions", { ntxId: undefined });
    });

    it("passes the ntxId of the surrounding note context", async () => {
        const parent = new Component();
        const triggerCommand = vi.spyOn(parent, "triggerCommand").mockReturnValue(undefined);
        render((
            <ParentComponent.Provider value={parent}>
                <NoteContextContext.Provider value={{ ntxId: "_popup-editor" } as NoteContext}>
                    <Dropdown text="Actions">
                        <CommandItem command="printActiveNote" icon="bx bx-printer" text="Print" />
                    </Dropdown>
                </NoteContextContext.Provider>
            </ParentComponent.Provider>
        ), host);
        host.querySelector<HTMLButtonElement>("button")?.click();
        const row = () => document.querySelector<HTMLElement>(".tn-popup li.dropdown-item");
        await vi.waitFor(() => expect(row()).toBeTruthy());

        row()?.click();
        expect(triggerCommand).toHaveBeenCalledExactlyOnceWith("printActiveNote", { ntxId: "_popup-editor" });
    });
});

describe("NoteContextMenu", () => {
    const host = document.createElement("div");
    document.body.append(host);

    beforeAll(() => {
        // The export submenu of a canvas asks which tab shows it; the app sets the manager up at startup.
        appContext.tabManager = { getActiveContext: () => null } as unknown as TabManager;
    });

    afterEach(() => {
        render(null, host);
    });

    it("leaves out of the quick edit popup the actions that act outside it", async () => {
        const text = buildNote({ title: "Text", type: "text", content: "<p>Hi</p>" });
        // Only an image with a single parent can be converted into an attachment.
        const parent = buildNote({ title: "Parent", children: [ { title: "Diagram", type: "image", content: "img" } ] });
        const image = froca.getNoteFromCache(parent.children[0]);
        expect(image?.type).toBe("image");

        const shownIn = async (ntxId: string, note: FNote) => {
            const noteContext = new NoteContext(ntxId);
            noteContext.noteId = note.noteId;
            noteContext.viewScope = { viewMode: "default" };
            render((
                <ParentComponent.Provider value={new Component()}>
                    <NoteContextContext.Provider value={noteContext}>
                        <NoteContextMenu note={note} noteContext={noteContext} />
                    </NoteContextContext.Provider>
                </ParentComponent.Provider>
            ), host);
            host.querySelector<HTMLButtonElement>("button")?.click();
            await vi.waitFor(() => expect(document.querySelector(".tn-popup li.dropdown-item")).toBeTruthy());
            // A row, or a tile in the strip at the top.
            const items = [ ...document.querySelectorAll<HTMLElement>(".tn-popup li.dropdown-item, .tn-popup .tn-menu-action") ];
            const hasIcon = (icon: string) => items.some((li) => li.querySelector(`.${icon}`));
            const state = {
                search: hasIcon("bx-file-find"),
                noteMap: hasIcon("bxs-network-chart"),
                fullWidth: hasIcon("bx-expand-horizontal"),
                // The attachments item carries the same icon, above the convert item.
                paperclips: items.filter((li) => li.querySelector(".bx-paperclip")).length
            };
            render(null, host);
            return state;
        };

        expect(await shownIn("ntx-tab", text)).toEqual({ search: true, noteMap: true, fullWidth: true, paperclips: 1 });
        expect(await shownIn("_popup-editor", text)).toEqual({ search: true, noteMap: false, fullWidth: false, paperclips: 1 });
        if (image) {
            expect((await shownIn("ntx-tab", image)).paperclips).toBe(2);
            expect((await shownIn("_popup-editor", image)).paperclips).toBe(1);
        }
    });

    it("ends with Set reminder above Delete note, which opens the note's reminders", async () => {
        const note = buildNote({ title: "Text", type: "text", content: "<p>Hi</p>" });
        const parentComponent = new Component();
        const triggerCommand = vi.spyOn(parentComponent, "triggerCommand")
            .mockReturnValue(undefined);
        const noteContext = new NoteContext("ntx-tab");
        noteContext.noteId = note.noteId;
        noteContext.viewScope = { viewMode: "default" };
        render((
            <ParentComponent.Provider value={parentComponent}>
                <NoteContextContext.Provider value={noteContext}>
                    <NoteContextMenu note={note} noteContext={noteContext} />
                </NoteContextContext.Provider>
            </ParentComponent.Provider>
        ), host);
        host.querySelector<HTMLButtonElement>("button")?.click();
        await vi.waitFor(() =>
            expect(document.querySelector(".tn-popup li.dropdown-item")).toBeTruthy());

        const rows = [ ...document.querySelectorAll<HTMLElement>(".tn-popup li.dropdown-item") ];
        expect(rows.slice(-2).map((row) => row.textContent?.trim()))
            .toEqual([ "reminder_dialog.set_reminder", "note_actions.delete_note" ]);
        rows.at(-2)?.click();
        expect(triggerCommand).toHaveBeenCalledWith("showReminderDialog", { noteId: note.noteId });
    });

    it("offers to keep a canvas light, and sets the label when turned on", async () => {
        const put = vi.spyOn(server, "put").mockResolvedValue({});
        onTestFinished(() => put.mockRestore());

        const alwaysLightItem = async (note: FNote) => {
            const noteContext = new NoteContext("ntx-tab");
            noteContext.noteId = note.noteId;
            noteContext.viewScope = { viewMode: "default" };
            render((
                <ParentComponent.Provider value={new Component()}>
                    <NoteContextContext.Provider value={noteContext}>
                        <NoteContextMenu note={note} noteContext={noteContext} />
                    </NoteContextContext.Provider>
                </ParentComponent.Provider>
            ), host);
            host.querySelector<HTMLButtonElement>("button")?.click();
            await vi.waitFor(() => expect(document.querySelector(".tn-popup li.dropdown-item")).toBeTruthy());
            return [ ...document.querySelectorAll<HTMLElement>(".tn-popup li.dropdown-item") ]
                .find((li) => li.querySelector(".bx-sun"));
        };

        expect(await alwaysLightItem(buildNote({ title: "Text", type: "text", content: "<p>Hi</p>" }))).toBeUndefined();
        render(null, host);
        const ink = buildNote({ title: "Ink", type: "code", mime: HANDWRITING_MIME, content: "" });
        expect(await alwaysLightItem(ink)).toBeDefined();
        render(null, host);

        const canvas = buildNote({ title: "Drawing", type: "canvas", content: "{}" });
        const item = await alwaysLightItem(canvas);
        expect(item).toBeDefined();
        expect(item?.textContent).toContain("always_light_switch.title");
        await act(async () => item?.click());
        await vi.waitFor(() => expect(put).toHaveBeenCalledWith(
            `notes/${canvas.noteId}/set-attribute`,
            expect.objectContaining({ type: "label", name: "alwaysLight", value: "" }),
            undefined
        ));
    });

    it("offers Word wrap on the notes that edit their source in a code editor", async () => {
        const hasWordWrap = async (note: FNote) => {
            const noteContext = new NoteContext("ntx-wrap");
            noteContext.noteId = note.noteId;
            noteContext.viewScope = { viewMode: "default" };
            render((
                <ParentComponent.Provider value={new Component()}>
                    <NoteContextContext.Provider value={noteContext}>
                        <NoteContextMenu note={note} noteContext={noteContext} />
                    </NoteContextContext.Provider>
                </ParentComponent.Provider>
            ), host);
            host.querySelector<HTMLButtonElement>("button")?.click();
            await vi.waitFor(() => expect(document.querySelector(".tn-popup li.dropdown-item")).toBeTruthy());
            // The Word wrap menu loads lazily, after the other rows.
            const found = await vi.waitFor(() => {
                const item = document.querySelector(".tn-popup li.dropdown-item:has(.bx-align-justify)");
                if (!item) throw new Error("no Word wrap row yet");
                return true;
            }, { timeout: 300 }).catch(() => false);
            render(null, host);
            return found;
        };

        expect(await hasWordWrap(buildNote({ title: "Code", type: "code", mime: "text/javascript" }))).toBe(true);
        expect(await hasWordWrap(buildNote({ title: "Diagram", type: "mermaid" }))).toBe(true);
        expect(await hasWordWrap(buildNote({ title: "Sheet", type: "plugin", mime: "text/vnd.abc" }))).toBe(true);

        expect(await hasWordWrap(buildNote({ title: "Text", type: "text", content: "<p>Hi</p>" }))).toBe(false);
        expect(await hasWordWrap(buildNote({ title: "Ink", type: "code", mime: HANDWRITING_MIME, content: "" }))).toBe(false);
        expect(await hasWordWrap(buildNote({ title: "Other", type: "plugin", mime: "application/x-other" }))).toBe(false);
    });

    it("offers the properties dialog of the collections that have one", async () => {
        const hasPropertiesItem = async (viewType: string, labels: Record<string, string> = {}) => {
            const note = buildNote({
                title: viewType, type: "book", "#viewType": viewType, ...labels
            });
            const noteContext = new NoteContext("ntx-collection");
            noteContext.noteId = note.noteId;
            noteContext.viewScope = { viewMode: "default" };
            render((
                <ParentComponent.Provider value={new Component()}>
                    <NoteContextContext.Provider value={noteContext}>
                        <NoteContextMenu note={note} noteContext={noteContext} />
                    </NoteContextContext.Provider>
                </ParentComponent.Provider>
            ), host);
            host.querySelector<HTMLButtonElement>("button")?.click();
            await vi.waitFor(() => expect(document.querySelector(".tn-popup li.dropdown-item")).toBeTruthy());
            const item = document.querySelector(".tn-popup li.dropdown-item:has(.bx-cog)");
            render(null, host);
            return !!item;
        };

        expect(await hasPropertiesItem("table")).toBe(true);
        expect(await hasPropertiesItem("geoMap")).toBe(true);
        expect(await hasPropertiesItem("list")).toBe(false);

        // The board opens its dialog on a read-only note; the other views do not.
        for (const viewType of [ "table", "geoMap", "calendar" ]) {
            expect(await hasPropertiesItem(viewType, { "#readOnly": "" })).toBe(false);
        }
        expect(await hasPropertiesItem("calendar")).toBe(true);
        expect(await hasPropertiesItem("board", { "#readOnly": "" })).toBe(true);
    });

    it("offers to print the note types and views that have a print renderer", async () => {
        const isPrintEnabled = async (note: FNote) => {
            const noteContext = new NoteContext("ntx-render");
            noteContext.noteId = note.noteId;
            noteContext.viewScope = { viewMode: "default" };
            render((
                <ParentComponent.Provider value={new Component()}>
                    <NoteContextContext.Provider value={noteContext}>
                        <NoteContextMenu note={note} noteContext={noteContext} />
                    </NoteContextContext.Provider>
                </ParentComponent.Provider>
            ), host);
            host.querySelector<HTMLButtonElement>("button")?.click();
            const printItem = await vi.waitFor(() => {
                const item = document.querySelector<HTMLElement>(".tn-popup li.dropdown-item:has(.bx-printer)");
                expect(item).toBeTruthy();
                return item;
            });
            const enabled = !printItem?.classList.contains("disabled");
            render(null, host);
            return enabled;
        };

        const script = buildNote({ title: "Script", type: "code" });
        expect(await isPrintEnabled(buildNote({ title: "Render", type: "render", "~renderNote": script.noteId }))).toBe(true);
        expect(await isPrintEnabled(buildNote({ title: "Unset", type: "render" }))).toBe(false);
        expect(await isPrintEnabled(buildNote({ title: "Disabled", type: "render", "~disabled:renderNote": script.noteId }))).toBe(false);

        expect(await isPrintEnabled(buildNote({ title: "Search", type: "search" }))).toBe(true);
        expect(await isPrintEnabled(buildNote({ title: "Search list", type: "search", "#viewType": "list" }))).toBe(true);
        expect(await isPrintEnabled(buildNote({ title: "Search grid", type: "search", "#viewType": "grid" }))).toBe(false);

        // The manifest of its plugin says whether a plugin note prints.
        expect(await isPrintEnabled(buildNote({ title: "Sheet", type: "plugin", mime: "text/vnd.abc" }))).toBe(true);
        expect(await isPrintEnabled(buildNote({ title: "Other", type: "plugin", mime: "application/x-other" }))).toBe(false);
    });

    it("draws the actions that look into the note as a strip of tiles, or a row where one is left", async () => {
        const note = buildNote({ title: "Text", type: "text", content: "<p>Hi</p>" });
        const parentComponent = new Component();
        const triggerCommand = vi.spyOn(parentComponent, "triggerCommand").mockImplementation(() => Promise.resolve());
        const popup = () => document.querySelector<HTMLElement>(".tn-popup");
        const openIn = async (ntxId: string) => {
            const noteContext = new NoteContext(ntxId);
            noteContext.noteId = note.noteId;
            noteContext.viewScope = { viewMode: "default" };
            render((
                <ParentComponent.Provider value={parentComponent}>
                    <NoteContextContext.Provider value={noteContext}>
                        <NoteContextMenu note={note} noteContext={noteContext} />
                    </NoteContextContext.Provider>
                </ParentComponent.Provider>
            ), host);
            host.querySelector<HTMLButtonElement>("button")?.click();
            await vi.waitFor(() => expect(popup()?.querySelector("li.dropdown-item")).toBeTruthy());
        };

        await openIn("ntx-tiles");
        const tiles = [ ...popup()?.querySelectorAll<HTMLElement>(".tn-menu-scroll > li.tn-menu-actions:first-child .tn-menu-action") ?? [] ];
        expect(tiles.map((tile) => tile.textContent?.trim())).toEqual([ "note_actions.search_in_note_short", "note_actions.note_attachments_short", "note_actions.note_map" ]);
        expect(popup()?.querySelector("li.dropdown-item:has(.bx-file-find)")).toBeNull();

        await act(async () => tiles[0]?.click());
        expect(triggerCommand).toHaveBeenCalledWith("findInText", expect.objectContaining({ ntxId: "ntx-tiles" }));
        await vi.waitFor(() => expect(popup()).toBeNull());
        render(null, host);

        // The quick edit popup searches its own note, and opens no note map.
        await openIn("_popup-editor");
        const popupTiles = [ ...popup()?.querySelectorAll<HTMLElement>(".tn-menu-actions .tn-menu-action") ?? [] ];
        expect(popupTiles.map((tile) => tile.textContent?.trim())).toEqual([ "note_actions.search_in_note_short", "note_actions.note_attachments_short" ]);
        await act(async () => popupTiles[0]?.click());
        expect(triggerCommand).toHaveBeenCalledWith("findInText", expect.objectContaining({ ntxId: "_popup-editor" }));
        await vi.waitFor(() => expect(popup()).toBeNull());
        render(null, host);

        // On a phone the popup leaves only Find, which a strip of one would not suit.
        ctrl.mobile = true;
        try {
            await openIn("_popup-editor");
            expect(popup()?.querySelector(".tn-menu-actions")).toBeNull();
            expect(popup()?.querySelector("li.dropdown-item:has(.bx-file-find)")?.textContent?.trim()).toBe("note_actions.search_in_note");
        } finally {
            ctrl.mobile = false;
        }
    });

    it("folds the revisions into one row that opens them, with the saving actions beside it", async () => {
        const note = buildNote({ title: "Text", type: "text", content: "<p>Hi</p>" });
        const noteContext = new NoteContext("ntx-revisions");
        noteContext.noteId = note.noteId;
        noteContext.viewScope = { viewMode: "default" };
        const parentComponent = new Component();
        const triggerCommand = vi.spyOn(parentComponent, "triggerCommand").mockImplementation(() => Promise.resolve());
        const popup = () => document.querySelector<HTMLElement>(".tn-popup");
        const open = async () => {
            host.querySelector<HTMLButtonElement>("button")?.click();
            await vi.waitFor(() => expect(popup()?.querySelector("li.dropdown-item")).toBeTruthy());
            return popup()?.querySelector<HTMLElement>(".tn-menu-scroll > li.dropdown-item:has(.bx-history)");
        };
        render((
            <ParentComponent.Provider value={parentComponent}>
                <NoteContextContext.Provider value={noteContext}>
                    <NoteContextMenu note={note} noteContext={noteContext} />
                </NoteContextContext.Provider>
            </ParentComponent.Provider>
        ), host);

        const row = await open();
        expect(row?.classList.contains("tn-menu-split")).toBe(true);
        expect(popup()?.querySelectorAll(".tn-menu-scroll > li.dropdown-item:is(:has(.bx-save), :has(.bx-purchase-tag))")).toHaveLength(0);

        await act(async () => row?.querySelector<HTMLElement>(".dropdown-toggle")?.click());
        expect(triggerCommand).toHaveBeenCalledWith("showRevisions", expect.objectContaining({ ntxId: "ntx-revisions" }));
        await vi.waitFor(() => expect(popup()).toBeNull());

        const reopened = await open();
        await act(async () => {
            reopened?.dispatchEvent(new PointerEvent("pointerenter"));
        });
        const submenu = await vi.waitFor(() => {
            const layer = popup()?.querySelector(":scope > div.dropdown-submenu > .dropdown-menu");
            expect(layer).toBeTruthy();
            return layer;
        });
        expect(submenu?.querySelector("li.dropdown-item:has(.bx-save)")).toBeTruthy();
        expect(submenu?.querySelector("li.dropdown-item:has(.bx-purchase-tag)")).toBeTruthy();
    });

    it("names the print item for what it does: printing alone on the desktop, which exports PDF elsewhere", async () => {
        onTestFinished(() => { ctrl.electron = false; });
        const printLabel = async () => {
            const note = buildNote({ title: "Printable", type: "text", content: "<p>Hi</p>" });
            const noteContext = new NoteContext("ntx-print");
            noteContext.noteId = note.noteId;
            noteContext.viewScope = { viewMode: "default" };
            render((
                <ParentComponent.Provider value={new Component()}>
                    <NoteContextContext.Provider value={noteContext}>
                        <NoteContextMenu note={note} noteContext={noteContext} />
                    </NoteContextContext.Provider>
                </ParentComponent.Provider>
            ), host);
            host.querySelector<HTMLButtonElement>("button")?.click();
            const item = await vi.waitFor(() => {
                const printItem = document.querySelector<HTMLElement>(".tn-popup li.dropdown-item:has(.bx-printer)");
                expect(printItem).toBeTruthy();
                return printItem;
            });
            const label = item?.textContent;
            render(null, host);
            return label;
        };

        expect(await printLabel()).toContain("note_actions.print_or_export_to_pdf");
        ctrl.electron = true;
        expect(await printLabel()).toContain("note_actions.print");
        expect(await printLabel()).not.toContain("export_to_pdf");
    });

    it("copies a link to the note of the pane, by its note path", async () => {
        const copy = vi.spyOn(clipboard, "copyNoteLinkWithToast").mockResolvedValue(undefined);
        onTestFinished(() => copy.mockRestore());
        const note = buildNote({ title: "Linked", type: "text", content: "<p>Hi</p>" });
        const noteContext = new NoteContext("ntx-copy-link");
        noteContext.noteId = note.noteId;
        noteContext.notePath = `root/${note.noteId}`;
        noteContext.viewScope = { viewMode: "default" };
        const host = document.createElement("div");
        document.body.append(host);
        render((
            <ParentComponent.Provider value={new Component()}>
                <NoteContextContext.Provider value={noteContext}>
                    <NoteContextMenu note={note} noteContext={noteContext} />
                </NoteContextContext.Provider>
            </ParentComponent.Provider>
        ), host);
        host.querySelector<HTMLButtonElement>("button")?.click();
        const item = await vi.waitFor(() => {
            const copyItem = document.querySelector<HTMLElement>(".tn-popup li.dropdown-item:has(.bx-link)");
            expect(copyItem?.textContent).toContain("tree-context-menu.copy-link-to-note");
            return copyItem;
        });

        item?.click();
        expect(copy).toHaveBeenCalledExactlyOnceWith(`root/${note.noteId}`);
        render(null, host);
    });

    it("offers to export a help page, but not an options page", async () => {
        const isExportEnabled = async (note: FNote) => {
            const noteContext = new NoteContext("ntx-export");
            noteContext.noteId = note.noteId;
            noteContext.viewScope = { viewMode: "default" };
            render((
                <ParentComponent.Provider value={new Component()}>
                    <NoteContextContext.Provider value={noteContext}>
                        <NoteContextMenu note={note} noteContext={noteContext} />
                    </NoteContextContext.Provider>
                </ParentComponent.Provider>
            ), host);
            host.querySelector<HTMLButtonElement>("button")?.click();
            const exportItem = await vi.waitFor(() => {
                const item = document.querySelector<HTMLElement>(".tn-popup li.dropdown-item:has(.bx-export)");
                expect(item).toBeTruthy();
                return item;
            });
            const enabled = !exportItem?.classList.contains("disabled");
            render(null, host);
            return enabled;
        };

        expect(await isExportEnabled(buildNote({ id: "_helpExportPage", title: "Help page" }))).toBe(true);
        expect(await isExportEnabled(buildNote({ id: "_optionsExportPage", title: "Options page" }))).toBe(false);
    });

    it("puts the strip of tiles first on a phone, around the tiles it is given, and folds the note settings into one row", async () => {
        ctrl.mobile = true;
        const note = buildNote({ title: "Text", type: "text", content: "<p>Hi</p>" });
        const noteContext = new NoteContext("ntx-phone");
        noteContext.noteId = note.noteId;
        noteContext.viewScope = { viewMode: "default" };
        const createChild = vi.fn();
        try {
            render((
                <ParentComponent.Provider value={new Component()}>
                    <NoteContextContext.Provider value={noteContext}>
                        <NoteContextMenu note={note} noteContext={noteContext}
                            leadingViewActions={[ { title: "split", uiIcon: "bx bx-dock-right", handler: () => {} } ]}
                            trailingViewActions={[ { title: "child", uiIcon: "bx bx-plus", handler: createChild } ]}
                            itemsAtStart={<CommandItem icon="bx bx-link" text="start" command={() => {}} />}
                            itemsNearNoteSettings={<CommandItem icon="bx bx-info-circle" text="near" command={() => {}} />} />
                    </NoteContextContext.Provider>
                </ParentComponent.Provider>
            ), host);
            host.querySelector<HTMLButtonElement>("button")?.click();
            const popup = () => document.querySelector<HTMLElement>(".tn-popup");
            await vi.waitFor(() => expect(popup()?.querySelector("li.dropdown-item")).toBeTruthy());

            const first = popup()?.querySelector(".tn-menu-scroll > :first-child");
            const tiles = [ ...first?.querySelectorAll<HTMLElement>(".tn-menu-action") ?? [] ];
            expect(tiles.map((tile) => tile.textContent?.trim())).toEqual([ "split", "note_actions.note_map", "note_actions.search_in_note_short", "child" ]);
            expect(first?.classList.contains("note-actions-strip")).toBe(true);
            const start = popup()?.querySelector("li.dropdown-item:has(.bx-link)");
            expect(start).toBeTruthy();
            expect(first?.compareDocumentPosition(start as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);

            // The settings a note is given once are one row, which opens them.
            const topRows = [ ...popup()?.querySelectorAll(".tn-menu-scroll > li.dropdown-item") ?? [] ].map((row) => row.textContent ?? "");
            expect(topRows.some((text) => text.includes("note_actions.note_settings"))).toBe(true);
            expect(topRows.some((text) => [ "basic_properties.note_type", "template_switch.template", "shared_switch.shared", "bookmark_switch.bookmark" ]
                .some((key) => text.includes(key)))).toBe(false);
            expect(topRows.some((text) => text.includes("protect_note.toggle-on"))).toBe(true);
            // The rows given to sit near the settings join their group, with a divider only after them.
            const near = popup()?.querySelector("li.dropdown-item:has(.bx-info-circle)");
            expect(near?.previousElementSibling?.textContent).toContain("note_actions.note_settings");
            expect(near?.nextElementSibling?.classList.contains("dropdown-divider")).toBe(true);

            // Its page lists the editability choices under a heading, not behind a further row.
            await act(async () => [ ...popup()?.querySelectorAll<HTMLElement>(".tn-menu-scroll > li.dropdown-item") ?? [] ]
                .find((row) => row.textContent?.includes("note_actions.note_settings"))?.click());
            await vi.waitFor(() => expect(document.body.textContent).toContain("editability_select.auto"));
            expect([ ...document.querySelectorAll(".tn-popup .dropdown-header") ].map((header) => header.textContent)).toContain("basic_properties.editable");

            await act(async () => tiles[3]?.click());
            expect(createChild).toHaveBeenCalledOnce();
        } finally {
            ctrl.mobile = false;
        }
    });

    it("opens on the Basic Properties shortcut only for its own note context", async () => {
        const note = buildNote({ title: "Text", type: "text", content: "<p>Hi</p>" });
        const noteContext = new NoteContext("ntx-split-2");
        noteContext.noteId = note.noteId;
        noteContext.viewScope = { viewMode: "default" };
        const parent = new Component();
        render((
            <ParentComponent.Provider value={parent}>
                <NoteContextContext.Provider value={noteContext}>
                    <NoteContextMenu note={note} noteContext={noteContext} />
                </NoteContextContext.Provider>
            </ParentComponent.Provider>
        ), host);
        const popup = () => document.querySelector(".tn-popup");

        await act(async () => { await parent.handleEvent("toggleRibbonTabBasicProperties", { ntxId: "ntx-split-1" }); });
        expect(popup()).toBeNull();

        await act(async () => { await parent.handleEvent("toggleRibbonTabBasicProperties", { ntxId: "ntx-split-2" }); });
        await vi.waitFor(() => expect(popup()).not.toBeNull());
    });

    it("rebuilds the rows when the same note leaves the attachments view", async () => {
        const note = buildNote({ title: "Text", type: "text", content: "<p>Hi</p>" });
        const noteContext = new NoteContext("ntx-attachment-view");
        noteContext.noteId = note.noteId;
        noteContext.notePath = `root/${note.noteId}`;
        noteContext.viewScope = { viewMode: "attachments" };
        // The production path: the context comes from the surrounding legacy widget, not a provider.
        const parent = new Component();
        (parent as unknown as { noteContext: NoteContext }).noteContext = noteContext;
        render((
            <ParentComponent.Provider value={parent}>
                <NoteActions paneButtons={false} />
            </ParentComponent.Provider>
        ), host);

        const popup = () => document.querySelector(".tn-popup");
        const hasNoteTypeRow = () => [ ...popup()?.querySelectorAll("li.dropdown-item") ?? [] ]
            .some((row) => row.textContent?.includes("basic_properties.note_type"));
        const toggleMenu = async () => {
            host.querySelector<HTMLButtonElement>("button.bx-dots-horizontal-rounded")?.click();
            await vi.waitFor(() => expect(popup()?.querySelector("li.dropdown-item")).toBeTruthy());
        };

        await toggleMenu();
        expect(hasNoteTypeRow()).toBe(false);

        noteContext.viewScope = { viewMode: "default" };
        await act(async () => { await parent.handleEvent("noteSwitched", { noteContext, notePath: noteContext.notePath }); });
        await toggleMenu();
        expect(hasNoteTypeRow()).toBe(true);
    });

    it("says how many block references a change of format lost or moved, if any", async () => {
        const note = buildNote({ title: "Text", type: "text", content: "<p>Hi</p>" });
        const noteContext = new NoteContext("ntx-convert");
        noteContext.noteId = note.noteId;
        noteContext.viewScope = { viewMode: "default" };
        onTestFinished(() => {
            vi.restoreAllMocks();
        });
        vi.spyOn(dialog, "confirm").mockResolvedValue(true);
        vi.spyOn(ws, "waitForMaxKnownEntityChangeId").mockResolvedValue(undefined);
        const post = vi.spyOn(server, "post");
        const showMessage = vi.spyOn(toast, "showMessage").mockImplementation(() => {});
        const findRow = (icon: string) => vi.waitFor(() => {
            const row = document.querySelector<HTMLElement>(
                `.tn-popup li.dropdown-item:has(.${icon})`);
            expect(row).toBeTruthy();
            return row;
        });

        /** Converts the note on a server that reports these block ids, and returns the toasts. */
        async function convert(lostBlockIds: string[], movedBlockIds: string[]) {
            post.mockResolvedValueOnce({ lostBlockIds, movedBlockIds });
            showMessage.mockClear();
            render((
                <ParentComponent.Provider value={new Component()}>
                    <NoteContextContext.Provider value={noteContext}>
                        <NoteContextMenu note={note} noteContext={noteContext} />
                    </NoteContextContext.Provider>
                </ParentComponent.Provider>
            ), host);
            host.querySelector<HTMLButtonElement>("button")?.click();
            const advanced = await findRow("bx-wrench");
            await act(async () => {
                advanced?.dispatchEvent(new PointerEvent("pointerenter"));
            });
            const convertRow = await findRow("bxl-markdown");
            await act(async () => convertRow?.click());
            await vi.waitFor(() => expect(showMessage).toHaveBeenCalled());
            render(null, host);
            return showMessage.mock.calls.map(([ message ]) => message);
        }

        expect(await convert([ "b1" ], [ "b2", "b3" ])).toEqual([
            "note_actions.convert_to_markdown_successful",
            "note_actions.convert_block_references_changed"
        ]);
        expect(post).toHaveBeenCalledWith(`notes/${note.noteId}/convert-format`);
        expect(translate).toHaveBeenCalledWith(
            "note_actions.convert_block_references_changed", { lost: 1, moved: 2 });
        expect(await convert([], [ "b2" ])).toHaveLength(2);
        expect(await convert([], [])).toEqual([ "note_actions.convert_to_markdown_successful" ]);
    });

    it("converts a word-processing document into a text note, and only such a document", async () => {
        onTestFinished(() => {
            vi.restoreAllMocks();
        });
        vi.spyOn(dialog, "confirm").mockResolvedValue(true);
        vi.spyOn(ws, "waitForMaxKnownEntityChangeId").mockResolvedValue(undefined);
        const post = vi.spyOn(server, "post").mockResolvedValue(undefined);
        const showMessage = vi.spyOn(toast, "showMessage").mockImplementation(() => {});

        /** Opens the menu of a file note and returns its "Convert to text note" row, if any. */
        async function openMenu(mime: string) {
            const note = buildNote({ title: "Document", type: "file", mime });
            const noteContext = new NoteContext(`ntx-document-${mime}`);
            noteContext.noteId = note.noteId;
            noteContext.viewScope = { viewMode: "default" };
            render(null, host);
            render((
                <ParentComponent.Provider value={new Component()}>
                    <NoteContextContext.Provider value={noteContext}>
                        <NoteContextMenu note={note} noteContext={noteContext} />
                    </NoteContextContext.Provider>
                </ParentComponent.Provider>
            ), host);
            host.querySelector<HTMLButtonElement>("button")?.click();
            const rows = await vi.waitFor(() => {
                const found = [ ...document.querySelectorAll<HTMLElement>(".tn-popup li.dropdown-item") ];
                expect(found.length).toBeGreaterThan(0);
                return found;
            });
            return { note, row: rows.find((row) => row.textContent?.trim() === "note_actions.convert_to_text") };
        }

        expect((await openMenu("application/pdf")).row).toBeUndefined();

        const { note, row } = await openMenu("application/vnd.openxmlformats-officedocument.wordprocessingml.document");
        expect(row).toBeTruthy();
        await act(async () => row?.click());
        await vi.waitFor(() => expect(showMessage).toHaveBeenCalledWith("note_actions.convert_to_text_successful"));
        expect(post).toHaveBeenCalledWith(`notes/${note.noteId}/convert-to-text`);
        render(null, host);
    });

    it("converts a canvas into a handwriting note, and says how many elements were left out", async () => {
        onTestFinished(() => {
            vi.restoreAllMocks();
        });
        const confirm = vi.spyOn(dialog, "confirm").mockResolvedValue(true);
        vi.spyOn(ws, "waitForMaxKnownEntityChangeId").mockResolvedValue(undefined);
        const post = vi.spyOn(server, "post");
        const showMessage = vi.spyOn(toast, "showMessage").mockImplementation(() => {});

        /** Opens the menu of a note of `type` and returns its conversion row, if any. */
        async function openMenu(type: "canvas" | "mindMap") {
            const note = buildNote({ title: "Drawing", type, content: "{}" });
            const noteContext = new NoteContext(`ntx-handwriting-${type}`);
            noteContext.noteId = note.noteId;
            noteContext.viewScope = { viewMode: "default" };
            render(null, host);
            render((
                <ParentComponent.Provider value={new Component()}>
                    <NoteContextContext.Provider value={noteContext}>
                        <NoteContextMenu note={note} noteContext={noteContext} />
                    </NoteContextContext.Provider>
                </ParentComponent.Provider>
            ), host);
            host.querySelector<HTMLButtonElement>("button")?.click();
            const rows = await vi.waitFor(() => {
                const found = [ ...document.querySelectorAll<HTMLElement>(".tn-popup li.dropdown-item") ];
                expect(found.some((row) => row.querySelector(".bx-wrench"))).toBe(true);
                return found;
            });
            const row = rows.find((item) => item.textContent?.trim() === "note_actions.convert_to_handwriting");
            return { note, row };
        }

        expect((await openMenu("mindMap")).row).toBeUndefined();

        /** Converts a canvas on a server that left out `skippedElements`, and returns the toasts. */
        async function convert(skippedElements: number) {
            post.mockResolvedValueOnce({ skippedElements });
            showMessage.mockClear();
            const { note, row } = await openMenu("canvas");
            expect(row).toBeTruthy();
            await act(async () => row?.click());
            await vi.waitFor(() => expect(showMessage).toHaveBeenCalled());
            expect(post).toHaveBeenCalledWith(`notes/${note.noteId}/convert-to-handwriting`);
            return showMessage.mock.calls.map(([ message ]) => message);
        }

        expect(await convert(3)).toEqual([
            "note_actions.convert_to_handwriting_successful",
            "note_actions.convert_to_handwriting_skipped"
        ]);
        // One message of several paragraphs, shown with its line breaks.
        const warning = confirm.mock.lastCall?.[0];
        expect(warning).toBeInstanceOf(HTMLParagraphElement);
        expect(warning).toHaveProperty("className", "pre-wrap-text");
        expect(warning).toHaveProperty("textContent", "note_actions.convert_to_handwriting_warning");
        expect(translate).toHaveBeenCalledWith("note_actions.convert_to_handwriting_skipped", { count: 3 });
        expect(await convert(0)).toEqual([ "note_actions.convert_to_handwriting_successful" ]);

        // Declining the confirmation leaves the note alone.
        confirm.mockResolvedValue(false);
        post.mockClear();
        const { row } = await openMenu("canvas");
        await act(async () => row?.click());
        await vi.waitFor(() => expect(confirm).toHaveBeenCalledTimes(3));
        expect(post).not.toHaveBeenCalled();
        render(null, host);
    });
});

describe("the actions of the note menu", () => {
    const host = document.createElement("div");
    let parentComponent: Component;

    beforeAll(() => {
        document.body.append(host);
        appContext.tabManager = { getActiveContext: () => null } as unknown as TabManager;
    });

    afterEach(() => {
        act(() => render(null, host));
        vi.restoreAllMocks();
    });

    function buildChild(def: Omit<Parameters<typeof buildNote>[0], "title">) {
        const parent = buildNote({ title: "Parent", children: [ { title: "Child", ...def } ] });
        const child = froca.getNoteFromCache(parent.children[0]);
        if (!child) throw new Error("expected the child to be built");
        return child;
    }

    /** Opens the menu of `note`, and returns a lookup of its rows by their key. */
    async function openMenu(note: FNote, isReadOnly = false, notePath?: string) {
        act(() => render(null, host));
        const noteContext = new NoteContext("ntx-actions");
        noteContext.noteId = note.noteId;
        noteContext.viewScope = { viewMode: "default" };
        noteContext.isReadOnly = async () => isReadOnly;
        noteContext.notePath = notePath;
        parentComponent = new Component();
        await act(async () => render((
            <ParentComponent.Provider value={parentComponent}>
                <NoteContextContext.Provider value={noteContext}>
                    <NoteContextMenu note={note} noteContext={noteContext} />
                </NoteContextContext.Provider>
            </ParentComponent.Provider>
        ), host));
        await act(async () => host.querySelector<HTMLButtonElement>("button")?.click());

        const findRow = (key: string) =>
            [ ...document.querySelectorAll<HTMLElement>(".tn-popup li.dropdown-item") ]
                .find((item) => item.textContent?.includes(key));
        const row = (key: string) => vi.waitFor(() => {
            const found = findRow(key);
            if (!found) throw new Error(`No row "${key}"`);
            return found;
        });
        await row("note_actions.delete_note");
        const click = async (key: string) => {
            const found = await row(key);
            await act(async () => found.click());
        };
        const openSubmenu = async (key: string) => {
            const found = await row(key);
            await act(async () => { found.dispatchEvent(new PointerEvent("pointerenter")); });
        };
        return { noteContext, row, findRow, click, openSubmenu };
    }

    it("converts a note into an attachment once confirmed, and opens it on its owner", async () => {
        const image = buildChild({ type: "image", mime: "image/png" });
        const confirm = vi.spyOn(dialog, "confirm").mockResolvedValue(false);
        const post = vi.spyOn(server, "post").mockResolvedValue({ attachment: null });
        const showMessage = vi.spyOn(toast, "showMessage").mockImplementation(() => {});
        const setNote = vi.fn();
        const label = "note_actions.convert_into_attachment";

        await (await openMenu(image)).click(label);
        await vi.waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
        await act(async () => {});
        expect(post).not.toHaveBeenCalled();

        confirm.mockResolvedValue(true);
        await (await openMenu(image)).click(label);
        await vi.waitFor(() =>
            expect(showMessage)
                .toHaveBeenCalledWith("note_actions.convert_into_attachment_failed"));

        appContext.tabManager = {
            getActiveContext: () => ({ setNote, getSubContexts: () => [] })
        } as unknown as TabManager;
        post.mockResolvedValue({
            attachment: { attachmentId: "att1", ownerId: "owner1", title: "Child" }
        });
        await (await openMenu(image)).click(label);
        await vi.waitFor(() => expect(setNote).toHaveBeenCalledWith("owner1", {
            viewScope: { viewMode: "attachments", attachmentId: "att1" }
        }));
        expect(post).toHaveBeenLastCalledWith(`notes/${image.noteId}/convert-to-attachment`);
        expect(showMessage)
            .toHaveBeenLastCalledWith("note_actions.convert_into_attachment_successful");
        appContext.tabManager = { getActiveContext: () => null } as unknown as TabManager;
    });

    it("deletes the note from its first place, and imports files into it", async () => {
        const deleteNotes = vi.spyOn(branches, "deleteNotes").mockResolvedValue(true);
        const note = buildChild({});
        const [ first ] = note.getParentBranches();
        const second = buildNote({ title: "Second parent" });
        const branchId = `${second.noteId}_${note.noteId}`;
        froca.branches[branchId] = new FBranch(froca, {
            branchId, noteId: note.noteId, parentNoteId: second.noteId, notePosition: 0,
            fromSearchNote: false
        });
        note.addParent(second.noteId, branchId, false);
        expect(note.getParentBranches()).toHaveLength(2);
        await (await openMenu(note)).click("note_actions.delete_note");
        expect(deleteNotes).toHaveBeenCalledExactlyOnceWith([ first.branchId ]);

        const { click } = await openMenu(note);
        const triggerCommand = vi.spyOn(parentComponent, "triggerCommand")
            .mockReturnValue(undefined);
        await click("note_actions.import_files");
        expect(triggerCommand).toHaveBeenCalledWith("showImportDialog", { noteId: note.noteId });

        const search = await openMenu(buildChild({ type: "search" }));
        expect((await search.row("note_actions.import_files")).classList.contains("disabled"))
            .toBe(true);
        const options = await openMenu(buildChild({ id: "_optionsActions" }));
        expect((await options.row("note_actions.delete_note")).classList.contains("disabled"))
            .toBe(true);
    });

    it("offers to edit a read-only note, but not one that cannot be written", async () => {
        const triggerEvent = vi.spyOn(appContext, "triggerEvent").mockResolvedValue(undefined);
        const note = buildChild({ "#readOnly": "" });
        const { noteContext, click } = await openMenu(note, true);
        await click("read-only-info.edit-note");
        expect(noteContext.viewScope?.readOnlyTemporarilyDisabled).toBe(true);
        expect(triggerEvent).toHaveBeenCalledWith("readOnlyTemporarilyDisabled", { noteContext });

        expect((await openMenu(buildChild({}))).findRow("read-only-info.edit-note"))
            .toBeUndefined();
        const locked = buildChild({ "#readOnly": "" });
        locked.isContentWritable = false;
        expect((await openMenu(locked, true)).findRow("read-only-info.edit-note")).toBeUndefined();
    });

    it("sets the editability through its two labels, the one in force ticked", async () => {
        const put = vi.spyOn(server, "put").mockResolvedValue({});
        const remove = vi.spyOn(server, "remove").mockResolvedValue(undefined);
        const isTicked = (row: HTMLElement) => !!row.querySelector(".bx-check");
        const reopenEditability = async (of: FNote) => {
            const opened = await openMenu(of);
            await opened.openSubmenu("basic_properties.editable");
            return opened;
        };

        const note = buildChild({ "#readOnly": "" });
        const menu = await openMenu(note);
        await menu.openSubmenu("basic_properties.editable");
        expect(isTicked(await menu.row("editability_select.read_only"))).toBe(true);
        expect(isTicked(await menu.row("editability_select.auto"))).toBe(false);
        await menu.click("editability_select.always_editable");
        await vi.waitFor(() => expect(put).toHaveBeenCalledWith(
            `notes/${note.noteId}/set-attribute`,
            expect.objectContaining({ name: "autoReadOnlyDisabled", value: "" }), undefined));
        await vi.waitFor(() => expect(remove).toHaveBeenCalledWith(
            `notes/${note.noteId}/attributes/${note.getOwnedLabel("readOnly")?.attributeId}`));

        // The other two states leave no label that keeps the note editable.
        put.mockClear();
        remove.mockClear();
        await (await reopenEditability(note)).click("editability_select.auto");
        await vi.waitFor(() => expect(remove).toHaveBeenCalledOnce());
        expect(put).not.toHaveBeenCalled();
        const editable = buildChild({ "#autoReadOnlyDisabled": "" });
        await (await reopenEditability(editable)).click("editability_select.read_only");
        await vi.waitFor(() => expect(remove).toHaveBeenLastCalledWith(
            `notes/${editable.noteId}/attributes/`
                + editable.getOwnedLabel("autoReadOnlyDisabled")?.attributeId));
        expect(put).toHaveBeenCalledExactlyOnceWith(
            `notes/${editable.noteId}/set-attribute`,
            expect.objectContaining({ name: "readOnly" }), undefined);

        // Neither state is in force where the labels contradict each other.
        const both = await openMenu(buildChild({ "#readOnly": "", "#autoReadOnlyDisabled": "" }));
        await both.openSubmenu("basic_properties.editable");
        for (const state of [ "auto", "read_only", "always_editable" ]) {
            expect(isTicked(await both.row(`editability_select.${state}`)), state).toBe(false);
        }
    });

    it("protects and shares the note through their switches, except a system note", async () => {
        const protect = vi.spyOn(protectedSession, "protectNote").mockResolvedValue(undefined);
        vi.spyOn(sync, "syncNow").mockResolvedValue(undefined);
        const clone = vi.spyOn(branches, "cloneNoteToParentNote").mockResolvedValue(undefined);
        const note = buildChild({});
        await (await openMenu(note)).click("protect_note.toggle-on");
        await vi.waitFor(() => expect(protect).toHaveBeenCalledWith(note.noteId, true, false));
        await (await openMenu(note)).click("shared_switch.shared");
        await vi.waitFor(() => expect(clone).toHaveBeenCalledWith(note.noteId, "_share"));

        const system = await openMenu(buildChild({ id: "_optionsShared" }));
        expect((await system.row("shared_switch.shared")).classList.contains("disabled"))
            .toBe(true);
    });

    it("bookmarks the note, and shows why the server refused", async () => {
        const put = vi.spyOn(server, "put").mockResolvedValue({ success: true });
        const showError = vi.spyOn(toast, "showError").mockImplementation(() => {});
        const note = buildChild({});
        const url = `notes/${note.noteId}/toggle-in-parent/_lbBookmarks/true`;
        await (await openMenu(note)).click("bookmark_switch.bookmark");
        await vi.waitFor(() => expect(put).toHaveBeenCalledWith(url));
        expect(showError).not.toHaveBeenCalled();

        put.mockResolvedValue({ success: false, message: "Refused" });
        await (await openMenu(note)).click("bookmark_switch.bookmark");
        await vi.waitFor(() => expect(showError).toHaveBeenCalledWith("Refused"));
    });

    it("ticks the bookmark once its branch arrives, and not for the branch of another",
        async () => {
        const note = buildChild({});
        const { row } = await openMenu(note);
        const isOn = async () => !!(await row("bookmark_switch.bookmark"))
            .querySelector<HTMLInputElement>("input")?.checked;
        expect(await isOn()).toBe(false);

        buildNote({ id: "_lbBookmarks", title: "Bookmarks" });
        const branchId = "_lbBookmarks_child";
        froca.branches[branchId] = new FBranch(froca, {
            branchId, noteId: note.noteId, parentNoteId: "_lbBookmarks", notePosition: 0,
            fromSearchNote: false
        });
        note.addParent("_lbBookmarks", branchId, false);
        const reload = (noteId: string) => act(async () => {
            const loadResults = new LoadResults([ {
                entityName: "branches", entityId: branchId,
                entity: { branchId, noteId, parentNoteId: "_lbBookmarks" }
            } as never ]);
            loadResults.addBranch(branchId, "cid");
            await parentComponent.handleEvent("entitiesReloaded", { loadResults });
        });
        await reload("another");
        expect(await isOn()).toBe(false);
        await reload(note.noteId);
        expect(await isOn()).toBe(true);
    });

    it("converts between text and Markdown once confirmed, with the warning of its direction",
        async () => {
        const confirm = vi.spyOn(dialog, "confirm").mockResolvedValue(false);
        const post = vi.spyOn(server, "post")
            .mockResolvedValue({ lostBlockIds: [], movedBlockIds: [] });
        const showMessage = vi.spyOn(toast, "showMessage").mockImplementation(() => {});
        vi.spyOn(ws, "waitForMaxKnownEntityChangeId").mockResolvedValue(undefined);
        const convert = async (note: FNote, row: string) => {
            confirm.mockClear();
            const menu = await openMenu(note);
            await menu.openSubmenu("note_actions.advanced");
            await menu.click(row);
            await vi.waitFor(() => expect(confirm).toHaveBeenCalledOnce());
            await act(async () => {});
            return confirm.mock.calls[0][0];
        };
        const markdown = buildChild({ type: "code", mime: "text/x-markdown", content: "# Hi" });
        const text = buildChild({ type: "text", content: "<p>Hi</p>" });
        expect(await convert(text, "note_actions.convert_to_markdown"))
            .toBe("note_actions.convert_format_warning_risky");
        expect(await convert(markdown, "note_actions.convert_to_text"))
            .toBe("note_actions.convert_format_warning");
        expect(post).not.toHaveBeenCalled();

        confirm.mockResolvedValue(true);
        await convert(markdown, "note_actions.convert_to_text");
        await vi.waitFor(() => expect(showMessage)
            .toHaveBeenCalledExactlyOnceWith("note_actions.convert_to_text_successful"));
        expect(post).toHaveBeenCalledExactlyOnceWith(`notes/${markdown.noteId}/convert-format`);
    });

    it("leaves a document as it is when its conversion is not confirmed", async () => {
        const confirm = vi.spyOn(dialog, "confirm").mockResolvedValue(false);
        const post = vi.spyOn(server, "post").mockResolvedValue(undefined);
        const mime = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
        await (await openMenu(buildChild({ type: "file", mime })))
            .click("note_actions.convert_to_text");
        await vi.waitFor(() => expect(confirm).toHaveBeenCalledOnce());
        await act(async () => {});
        expect(post).not.toHaveBeenCalled();

        const locked = buildChild({ type: "file", mime });
        locked.isProtected = true;
        expect((await openMenu(locked)).findRow("note_actions.convert_to_text")).toBeUndefined();
    });

    it("offers a desktop shortcut first in Advanced, where the system has them", async () => {
        const label = "note_actions.create_desktop_shortcut";
        const note = buildChild({});
        const path = `root/${note.noteId}`;
        const getIconSizes = vi.fn((): number[] => [ 256 ]);
        window.electronApi = { noteShortcuts: { getIconSizes } } as never;
        onTestFinished(() => {
            delete window.electronApi;
        });
        const openAdvanced = async (notePath?: string) => {
            const menu = await openMenu(note, false, notePath);
            // The main process is asked only once the submenu opens.
            expect(getIconSizes).not.toHaveBeenCalled();
            await menu.openSubmenu("note_actions.advanced");
            const source = await menu.row("note_actions.note_source");
            getIconSizes.mockClear();
            return { ...menu, first: source.parentElement?.querySelector("li") };
        };

        const menu = await openAdvanced(path);
        expect(menu.first?.textContent).toContain(label);
        await menu.click(label);
        await vi.waitFor(() =>
            expect(createShortcutOnDesktop).toHaveBeenCalledExactlyOnceWith(note, path));

        expect((await openAdvanced()).first?.classList.contains("disabled")).toBe(true);
        getIconSizes.mockReturnValue([]);
        expect((await openAdvanced(path)).findRow(label)).toBeUndefined();
    });

    it("opens the note on the server only from a desktop app that syncs with one", async () => {
        const hasRow = async (isElectron: boolean, host: string) => {
            ctrl.electron = isElectron;
            options.set("syncServerHost", host);
            const menu = await openMenu(buildChild({}));
            await menu.openSubmenu("note_actions.advanced");
            await menu.row("note_actions.note_source");
            return !!menu.findRow("note_actions.open_note_on_server");
        };
        try {
            expect(await hasRow(true, "https://notes.example.com")).toBe(true);
            expect(await hasRow(true, "")).toBe(false);
            expect(await hasRow(false, "https://notes.example.com")).toBe(false);
        } finally {
            ctrl.electron = false;
            options.set("syncServerHost", "");
        }
    });
});
