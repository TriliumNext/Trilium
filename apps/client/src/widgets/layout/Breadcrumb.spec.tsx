import { act } from "preact/test-utils";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import appContext from "../../components/app_context";
import Component from "../../components/component";
import type NoteContext from "../../components/note_context";
import contextMenu, { type MenuCommandItem } from "../../menus/context_menu";
import link_context_menu from "../../menus/link_context_menu";
import branches from "../../services/branches";
import { copyTextWithToast } from "../../services/clipboard_ext";
import froca from "../../services/froca";
import hoisted_note from "../../services/hoisted_note";
import note_create from "../../services/note_create";
import options from "../../services/options";
import protectedSessionHolder from "../../services/protected_session_holder";
import { buildNote } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import { preloadDropdownPopups } from "../react/Dropdown";
import { ParentComponent } from "../react/react_utils";
import Breadcrumb, {
    BreadcrumbNoteTitle, BreadcrumbSeparator, buildChildNoteItems
} from "./Breadcrumb";

beforeAll(() => preloadDropdownPopups());

vi.mock("../../services/clipboard_ext", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../services/clipboard_ext")>()),
    copyTextWithToast: vi.fn(async () => {})
}));
vi.mock("../../services/i18n", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../services/i18n")>()),
    t: (key: string) => key
}));

describe("BreadcrumbNoteTitle", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    function renderTitle(isProtected: boolean, isUnlocked: boolean) {
        vi.spyOn(protectedSessionHolder, "isProtectedSessionAvailable").mockReturnValue(isUnlocked);
        const note = buildNote({ title: "R&D" });
        note.isProtected = isProtected;

        let container: HTMLElement | undefined;
        act(() => {
            container = renderInto(<BreadcrumbNoteTitle note={note} />);
        });
        return container;
    }

    it("reads Protected with a lock while the protected session is locked", () => {
        const container = renderTitle(true, false);
        const label = container?.querySelector(".protected-title");
        expect(label?.textContent).toBe("protected_session.locked_note_title");
        expect(container?.textContent).not.toContain("R&D");
        expect(container?.lastElementChild?.matches(".protected-icon.bx-lock-alt")).toBe(true);
    });

    it("ends the note's own title with a lock inside the protected session", () => {
        const container = renderTitle(true, true);
        expect(container?.textContent).toBe("R&D");
        expect(container?.querySelector(".protected-title")).toBeNull();
        expect(container?.lastElementChild?.matches(".protected-icon.bx-lock-alt")).toBe(true);
    });

    it("draws no lock for an unprotected note", () => {
        expect(renderTitle(false, false)?.querySelector(".protected-icon")).toBeNull();
    });
});

describe("BreadcrumbSeparator", () => {
    /** Whether the menu of the separator after `noteId` offers a filter input. */
    function hasFilterInput(noteId: string) {
        let container: HTMLElement | undefined;
        act(() => {
            container = renderInto(
                <BreadcrumbSeparator
                    notePath={`root/${noteId}`} noteContext={undefined} hideArchivedNotes={false}
                />
            );
        });
        const toggle = container?.querySelector("button");
        expect(toggle).toBeTruthy();
        act(() => toggle?.click());
        expect(document.querySelector(".breadcrumb-child-list")).toBeTruthy();
        const hasInput = !!document.querySelector(".breadcrumb-child-list .tn-menu-filter-input");
        act(() => toggle?.click());
        return hasInput;
    }

    it("offers a filter input only for a note with children", () => {
        buildNote({ id: "parent", title: "Parent", children: [ { title: "Child" } ] });
        buildNote({ id: "leaf", title: "Leaf" });
        expect(hasFilterInput("parent")).toBe(true);
        expect(hasFilterInput("leaf")).toBe(false);
    });

    it("is left out after the last note of the path when that hides its subtree", () => {
        buildNote({
            id: "quiet", title: "Quiet", "#subtreeHidden": "", children: [ { title: "C" } ]
        });
        const isShown = (noteId: string, activeNotePath?: string) => {
            let container = document.body;
            act(() => {
                container = renderInto(
                    <BreadcrumbSeparator
                        notePath={`root/${noteId}`} activeNotePath={activeNotePath}
                        noteContext={undefined} hideArchivedNotes={false}
                    />
                );
            });
            return !!container.querySelector("button");
        };
        expect(isShown("quiet")).toBe(false);
        // Between two notes of the path it stays.
        expect(isShown("quiet", "root/quiet/child")).toBe(true);
        buildNote({ id: "open", title: "Open", children: [ { title: "C" } ] });
        expect(isShown("open")).toBe(true);
    });

    it("keeps the lock of a protected match and the dimming of an archived one", async () => {
        vi.spyOn(protectedSessionHolder, "isProtectedSessionAvailable").mockReturnValue(true);
        buildNote({
            id: "vault",
            title: "Vault",
            children: [
                { id: "plans", title: "Plans" },
                { id: "plays", title: "Plays", "#archived": "" }
            ]
        });
        const plans = froca.getNoteFromCache("plans");
        if (!plans) throw new Error("expected the protected child to be built");
        plans.isProtected = true;

        let container: HTMLElement | undefined;
        act(() => {
            container = renderInto(
                <BreadcrumbSeparator
                    notePath="root/vault" noteContext={undefined} hideArchivedNotes={false}
                />
            );
        });
        act(() => container?.querySelector("button")?.click());
        const input = document.querySelector<HTMLInputElement>(
            ".breadcrumb-child-list .tn-menu-filter-input"
        );
        if (!input) throw new Error("expected the menu to offer a filter");
        await act(async () => {
            input.value = "pla";
            input.dispatchEvent(new Event("input", { bubbles: true }));
        });

        const matches = await vi.waitFor(() => {
            const found = [ ...document.querySelectorAll<HTMLElement>(
                ".breadcrumb-child-list li.dropdown-item"
            ) ];
            expect(found.map((row) => row.querySelector(".tn-menu-filter-title")?.textContent))
                .toEqual([ "Plans", "Plays" ]);
            return found;
        });
        const lock = ".tn-menu-filter-title .protected-icon.bx-lock-alt";
        expect(matches.map((row) => !!row.querySelector(lock))).toEqual([ true, false ]);
        expect(matches.map((row) => row.classList.contains("archived"))).toEqual([ false, true ]);
        vi.restoreAllMocks();
    });
});

describe("buildChildNoteItems", () => {
    const children = () => [
        buildNote({ id: "_hidden", title: "Hidden" }),
        buildNote({ id: "rnd", title: "R&D" }),
        buildNote({ id: "old", title: "Old", "#archived": "" })
    ];
    const titles = (items: ReturnType<typeof buildChildNoteItems>) =>
        items.map((item) => ("title" in item ? item.title : item.kind));

    it("lists the children in order, the one on the path in bold, then a create row", () => {
        const setNote = vi.fn();
        const noteContext = { setNote } as unknown as NoteContext;
        const items = buildChildNoteItems(children(), {
            notePath: "root/parent", activeNotePath: "root/parent/rnd",
            noteContext, hideArchivedNotes: false
        });
        expect(titles(items)).toEqual([
            "<strong>R&amp;D</strong>", "Old", "separator", "breadcrumb.create_new_note"
        ]);
        expect(items[1]).toMatchObject({ className: "archived" });

        const first = items[0] as MenuCommandItem<unknown>;
        first.handler?.(first, new MouseEvent("click"));
        expect(setNote).toHaveBeenCalledWith("root/parent/rnd");
    });

    it("gives a protected child its lock apart from its title, which the filter matches", () => {
        vi.spyOn(protectedSessionHolder, "isProtectedSessionAvailable").mockReturnValue(true);
        const secret = buildNote({ id: "secret", title: "Secret" });
        secret.isProtected = true;
        const props = { notePath: "root/parent", noteContext: undefined, hideArchivedNotes: false };
        const items = buildChildNoteItems([ secret, ...children().slice(1, 2) ], props);
        expect(items.slice(0, 2)).toEqual([
            expect.objectContaining({
                title: "Secret", titleIcon: "bx bx-lock-alt protected-icon"
            }),
            expect.objectContaining({ title: "R&amp;D", titleIcon: undefined })
        ]);
        vi.restoreAllMocks();
    });

    it("creates the new note protected when the note before the separator is", () => {
        const createNote = vi.spyOn(note_create, "createNote").mockResolvedValue({ note: null, branch: undefined });
        const parent = buildNote({ id: "lockedParent", title: "Locked" });
        parent.isProtected = true;
        for (const [ notePath, isProtected ] of [ [ "root/lockedParent", true ], [ "root/parent", false ] ] as const) {
            const items = buildChildNoteItems([], { notePath, noteContext: undefined, hideArchivedNotes: false });
            const create = items.at(-1) as MenuCommandItem<unknown>;
            expect(create.title).toBe("breadcrumb.create_new_note");
            create.handler?.(create, new MouseEvent("click"));
            expect(createNote).toHaveBeenLastCalledWith(notePath, { activate: true, isProtected });
        }
        vi.restoreAllMocks();
    });

    it("leaves out hidden archived notes, and the separator once no child is left", () => {
        const props = { notePath: "root/parent", noteContext: undefined, hideArchivedNotes: true };
        expect(titles(buildChildNoteItems(children(), props)))
            .toEqual([ "R&amp;D", "separator", "breadcrumb.create_new_note" ]);
        expect(titles(buildChildNoteItems(children().slice(2), props)))
            .toEqual([ "breadcrumb.create_new_note" ]);
    });
});

describe("Breadcrumb", () => {
    const { tabManager } = appContext;

    beforeAll(() => {
        // A chain of seven notes under the root, `bc1` to `bc7`.
        let chain: Parameters<typeof buildNote>[0] = { id: "bc7", title: "T7" };
        for (let i = 6; i > 0; i--) chain = { id: `bc${i}`, title: `T${i}`, children: [ chain ] };
        buildNote({ id: "root", title: "root", children: [ chain ] });
    });

    afterEach(() => {
        appContext.tabManager = tabManager;
        vi.restoreAllMocks();
    });

    /** The path from the root to the note `depth` levels below it. */
    function pathTo(depth: number) {
        return [ "root", ...Array.from({ length: depth }, (_, i) => `bc${i + 1}`) ].join("/");
    }

    async function mount(notePath: string, hoistedNoteId = "root") {
        const setNote = vi.fn();
        const noteContext = {
            ntxId: "bcNtx", notePath, hoistedNoteId, setNote, getSubContexts: () => [ noteContext ],
            note: froca.getNoteFromCache(notePath.split("/").at(-1) ?? "")
        } as unknown as NoteContext;
        appContext.tabManager = {
            activeNtxId: "bcNtx",
            getActiveContext: () => noteContext,
            getActiveContextNotePath: () => notePath
        } as unknown as typeof tabManager;
        const parent = new Component();
        let container = document.body;
        await act(async () => {
            container = renderInto(
                <ParentComponent.Provider value={parent}>
                    <Breadcrumb />
                </ParentComponent.Provider>
            );
        });
        await act(async () => {});
        const links = () => [ ...container.querySelectorAll<HTMLElement>(".breadcrumb a") ];
        const separators = container.querySelectorAll<HTMLElement>(".breadcrumb-separator");
        return { container, links, parent, setNote, separators };
    }

    it("shows a short path whole, ending in the open note", async () => {
        const { container, links, setNote, separators } = await mount(pathTo(3));
        expect(links().map((link) => link.textContent)).toEqual([ "T1", "T2", "T3" ]);
        expect(links().map((link) => link.classList.contains("breadcrumb-last-item")))
            .toEqual([ false, false, true ]);
        expect(separators).toHaveLength(4);
        expect(container.querySelector(".bx-dots-horizontal-rounded")).toBeNull();

        container.querySelector<HTMLElement>(".root-note")?.click();
        expect(setNote).toHaveBeenCalledWith("root");
    });

    it("folds the middle of a long path into a menu that opens its notes", async () => {
        const { container, links, setNote, separators } = await mount(pathTo(7));
        expect(links().map((link) => link.textContent)).toEqual([ "T1", "T5", "T6", "T7" ]);
        expect(separators).toHaveLength(6);

        const fold =
            container.querySelector<HTMLElement>("button:has(.bx-dots-horizontal-rounded)");
        act(() => fold?.click());
        const rows = await vi.waitFor(() => {
            const found = [ ...document.querySelectorAll<HTMLElement>(
                ".breadcrumb-child-list li.dropdown-item") ];
            expect(found.map((row) => row.textContent?.trim())).toEqual([ "T2", "T3", "T4" ]);
            return found;
        });
        act(() => rows[1].click());
        expect(setNote).toHaveBeenCalledWith(pathTo(3));

        // The separator after the fold lists the children of the last folded note.
        act(() => separators[2].click());
        await vi.waitFor(() => expect(
            document.querySelector(".breadcrumb-child-list li.dropdown-item")?.textContent
        ).toContain("T5"));
    });

    it("starts at the hoisted note, with a badge that unhoists", async () => {
        const unhoist = vi.spyOn(hoisted_note, "unhoist").mockResolvedValue(undefined);
        const { container, links } = await mount(pathTo(4), "bc2");
        expect(links().map((link) => link.textContent)).toEqual([ "T2", "T3", "T4" ]);
        expect(container.querySelector(".root-note")).toBeNull();
        const badge = container.querySelector<HTMLElement>(".badge-hoisted");
        expect(badge?.textContent).toBe("breadcrumb.hoisted_badge");
        badge?.click();
        expect(unhoist).toHaveBeenCalledTimes(1);
    });

    it("shows a hoisted workspace with its own icon and a readable text over its color",
        async () => {
        const cases = [ [ "bcDark", "#000000", "#fff" ], [ "bcLight", "#ffff00", "#000" ] ];
        for (const [ id, background, text ] of cases) {
            buildNote({ id: "root", title: "root", children: [ {
                id, title: "Work", "#workspace": "",
                "#iconClass": "bx bx-briefcase", "#workspaceIconClass": "bx bx-star",
                "#workspaceTabBackgroundColor": background,
                children: [ { id: `${id}Task`, title: "Task" } ]
            } ] });
            const badge = (await mount(`root/${id}/${id}Task`, id))
                .container.querySelector<HTMLElement>(".badge-hoisted");
            expect(badge?.textContent).toBe("breadcrumb.workspace_badge");
            expect(badge?.querySelector(".bx-briefcase")).not.toBeNull();
            expect(badge?.style.getPropertyValue("--color")).toBe(background);
            expect(badge?.style.color).toBe(text);
        }
    });

    it("dims an archived note, and keeps the icon of a workspace set by its legacy label",
        async () => {
        buildNote({ id: "root", title: "root", children: [ {
            id: "bcPlain", title: "Work", "#workspace": "", "#workspaceIconClass": "bx bx-star",
            children: [
                { id: "bcOld", title: "Old", "#archived": "" }, { id: "bcNew", title: "New" }
            ]
        } ] });
        const old = await mount("root/bcPlain/bcOld", "bcPlain");
        expect(old.container.querySelector(".badge-hoisted .bx-star")).not.toBeNull();
        expect(old.links().at(-1)?.classList.contains("archived")).toBe(true);
        const { links } = await mount("root/bcPlain/bcNew", "bcPlain");
        expect(links().at(-1)?.classList.contains("archived")).toBe(false);
    });

    it("scrolls the active split to its top from the last item", async () => {
        const { links } = await mount(pathTo(2));
        const buildSplit = (ntxId: string) => {
            const split = document.createElement("div");
            split.dataset.ntxId = ntxId;
            const scroller = document.createElement("div");
            scroller.className = "scrolling-container";
            const scrollTo = vi.fn();
            scroller.scrollTo = scrollTo;
            split.append(scroller);
            document.body.append(split);
            return { split, scrollTo };
        };
        const other = buildSplit("otherNtx");
        const active = buildSplit("bcNtx");
        links().at(-1)?.click();
        other.split.remove();
        active.split.remove();
        expect(active.scrollTo).toHaveBeenCalledWith({ top: 0, behavior: "smooth" });
        expect(other.scrollTo).not.toHaveBeenCalled();
    });

    it("opens a menu of its own over the root, a note and the empty area", async () => {
        const showMenu = vi.spyOn(contextMenu, "show").mockResolvedValue(undefined);
        const showLinkMenu = vi.spyOn(link_context_menu, "openContextMenu")
            .mockResolvedValue(undefined);
        const { container, links } = await mount(pathTo(3));
        const press = (element: Element | null | undefined) => {
            const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
            element?.dispatchEvent(event);
            return event.defaultPrevented;
        };
        const commands = () => (showMenu.mock.lastCall?.[0].items ?? [])
            .flatMap((item) => ("command" in item && item.command ? [ item.command ] : []));

        expect(press(container.querySelector(".root-note"))).toBe(true);
        await vi.waitFor(() =>
            expect(showLinkMenu).toHaveBeenCalledWith("root", expect.anything()));

        expect(press(links()[0])).toBe(true);
        await vi.waitFor(() => expect(showMenu).toHaveBeenCalledTimes(1));
        expect(commands()).toContain("moveNotesTo");

        expect(press(container.querySelector(".filler"))).toBe(true);
        await vi.waitFor(() => expect(showMenu).toHaveBeenCalledTimes(2));
        expect(commands()).toContain("copyNotePathToClipboard");
        expect(commands()).not.toContain("moveNotesTo");
    });

    it("acts on the branch of the note pressed, or on the open note from the empty area",
        async () => {
        const showMenu = vi.spyOn(contextMenu, "show").mockResolvedValue(undefined);
        const deleteNotes = vi.spyOn(branches, "deleteNotes").mockResolvedValue(true);
        const save = vi.spyOn(options, "save").mockResolvedValue(undefined);
        const { container, links, parent } = await mount(pathTo(3));
        const pickFrom = async (element: Element | null, isPicked: (item: object) => boolean) => {
            showMenu.mockClear();
            element?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
            await vi.waitFor(() => expect(showMenu).toHaveBeenCalledOnce());
            const item = showMenu.mock.calls[0][0].items.find((entry) => entry && isPicked(entry));
            if (!item || !("handler" in item)) throw new Error("expected the entry");
            await item.handler?.(item, {} as never);
        };
        const byCommand = (command: string) => (item: object) =>
            "command" in item && item.command === command;

        await pickFrom(links()[0], byCommand("deleteNotes"));
        expect(deleteNotes).toHaveBeenCalledExactlyOnceWith([ "root_bc1" ]);

        const filler = container.querySelector(".filler");
        await pickFrom(filler, byCommand("copyNotePathToClipboard"));
        expect(copyTextWithToast).toHaveBeenCalledExactlyOnceWith(`#${pathTo(3)}`);

        // The tree does not follow the option by itself.
        const triggerEvent = vi.spyOn(parent, "triggerEvent").mockResolvedValue(undefined);
        await pickFrom(filler, (item) => "checked" in item);
        expect(save).toHaveBeenCalledExactlyOnceWith("hideArchivedNotes_main", "true");
        expect(triggerEvent).toHaveBeenCalledWith("frocaReloaded", {});
    });
});
