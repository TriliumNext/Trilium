import { act } from "preact/test-utils";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import type NoteContext from "../../components/note_context";
import type { MenuCommandItem } from "../../menus/context_menu";
import froca from "../../services/froca";
import note_create from "../../services/note_create";
import protectedSessionHolder from "../../services/protected_session_holder";
import { buildNote } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import { preloadDropdownPopups } from "../react/Dropdown";
import {
    BreadcrumbNoteTitle, BreadcrumbSeparator, buildChildNoteItems
} from "./Breadcrumb";

beforeAll(() => preloadDropdownPopups());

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
