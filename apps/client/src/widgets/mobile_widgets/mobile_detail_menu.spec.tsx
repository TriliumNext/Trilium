import { render } from "preact";
import { act } from "preact/test-utils";
import { afterAll, describe, expect, it, onTestFinished, vi } from "vitest";

const menuItems = vi.hoisted(() => ({ requested: false }));
vi.mock("./mobile_detail_menu_items", async (importOriginal) => {
    menuItems.requested = true;
    return await importOriginal<typeof import("./mobile_detail_menu_items")>();
});
const noteContext = vi.hoisted(() => ({
    noteId: "",
    context: undefined as object | undefined,
    triggerCommand: () => {}
}));
vi.mock("../react/hooks/note_context", async (importOriginal) => {
    const original = await importOriginal<typeof import("../react/hooks/note_context")>();
    const { default: froca } = await import("../../services/froca");
    return {
        ...original,
        useNoteContext: () => ({
            note: froca.getNoteFromCache(noteContext.noteId),
            noteContext: noteContext.context,
            parentComponent: { triggerCommand: noteContext.triggerCommand },
            ntxId: "main",
            viewScope: { viewMode: "default" },
            hoistedNoteId: "root"
        })
    };
});

import Component from "../../components/component";
import note_create from "../../services/note_create";
import server from "../../services/server";
import { buildNote, buildNotes } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import { ParentComponent } from "../react/react_utils";
import MobileDetailMenu from "./mobile_detail_menu";

vi.mock("../../services/keyboard_actions", async (importOriginal) => {
    const original = await importOriginal<typeof import("../../services/keyboard_actions")>();
    const getAction = async () => ({ effectiveShortcuts: [] });
    return { ...original, default: { ...original.default, getAction } };
});

describe("MobileDetailMenu", () => {
    // The press only starts loading the rows and the popups of the dropdown.
    afterAll(() => vi.dynamicImportSettled(), 60_000);

    it("loads the menu's rows and dialogs once its toggle is pressed", async () => {
        noteContext.noteId = buildNote({ id: "menuNote", title: "Menu note" }).noteId;
        const container = renderInto(<MobileDetailMenu />);
        const toggle = container.querySelector<HTMLButtonElement>(".note-actions button");
        expect(toggle).toBeInstanceOf(HTMLButtonElement);
        await act(async () => { await new Promise((resolve) => setTimeout(resolve, 100)); });
        expect(menuItems.requested).toBe(false);

        act(() => { toggle?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); });
        await vi.waitFor(() => expect(menuItems.requested).toBe(true));
    });

    it("splits a tab only once, adds a child note, and lists the note's paths", async () => {
        const createNote = vi.spyOn(note_create, "createNote")
            .mockResolvedValue({ note: null, branch: undefined });
        vi.spyOn(server, "get").mockImplementation(async (url) => (
            url.endsWith("/attachments") ? [] : { count: 0 }
        ) as never);
        const triggerCommand = vi.spyOn(noteContext, "triggerCommand");
        buildNotes([ { id: "root", title: "root" }, { id: "other", title: "Other" } ]);
        const note = buildNote({ id: "menuNote", title: "Menu note" });
        note.isProtected = true;
        vi.spyOn(note, "isContentAvailable").mockReturnValue(true);
        vi.spyOn(note, "getSortedNotePathRecords").mockReturnValue([
            { notePath: [ "root", "menuNote" ], isHidden: false },
            { notePath: [ "root", "other", "menuNote" ], isHidden: false }
        ] as unknown as ReturnType<typeof note.getSortedNotePathRecords>);
        noteContext.noteId = note.noteId;
        let splits = 1;
        const context = {
            notePath: "root/menuNote",
            viewScope: { viewMode: "default" },
            isMainContext: () => true,
            isReadOnly: async () => false,
            getContextData: () => undefined,
            getMainContext: () => context,
            getSubContexts: () => Array.from({ length: splits }, () => context)
        };
        noteContext.context = context;
        onTestFinished(() => {
            noteContext.context = undefined;
            vi.restoreAllMocks();
        });

        let container: HTMLElement = document.body;
        const open = async () => {
            container = renderInto(
                <ParentComponent.Provider value={new Component()}>
                    <MobileDetailMenu />
                </ParentComponent.Provider>
            );
            await act(async () => container
                .querySelector<HTMLElement>(".note-actions button")?.click());
            const press = async (icon: string) => {
                const item = await vi.waitFor(() => {
                    const found = document
                        .querySelector<HTMLElement>(`.dropdown-menu.show .${icon}`)
                        ?.closest<HTMLElement>(".dropdown-item, .dropdown-item-tile, button");
                    // The paths load after the menu opens, and a disabled item ignores the click.
                    if (!found || found.matches(".disabled, :disabled")) {
                        throw new Error(`No enabled item ${icon}`);
                    }
                    return found;
                });
                await act(async () => item.click());
            };
            return press;
        };
        const pressAlone = await open();
        await pressAlone("bx-dock-right");
        expect(triggerCommand).toHaveBeenLastCalledWith("openNewNoteSplit", { ntxId: "main" });

        splits = 2;
        act(() => render(null, container));
        const press = await open();
        await press("bx-plus");
        expect(createNote).toHaveBeenLastCalledWith("root/menuNote", { isProtected: true });
        await act(async () => document
            .querySelector<HTMLElement>(".note-actions button")?.click());
        expect(document.querySelector(".dropdown-menu.show .bx-dock-right")).toBeNull();
        expect(document.querySelector(".note-paths-modal")).toBeNull();
        await press("bx-directions");
        await vi.waitFor(() =>
            expect(document.querySelector(".modal.note-paths-modal")?.textContent)
                .toContain("Other"));
    });
});
