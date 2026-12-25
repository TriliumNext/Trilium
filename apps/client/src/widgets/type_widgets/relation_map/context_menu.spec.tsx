import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import contextMenu, { type MenuItem } from "../../../menus/context_menu";
import link_context_menu from "../../../menus/link_context_menu";
import dialog from "../../../services/dialog";
import froca from "../../../services/froca";
import server from "../../../services/server";
import toast from "../../../services/toast";
import { buildNote } from "../../../test/easy-froca";
import type RelationMapApi from "./api";
import type { ClientRelation } from "./api";
import { buildNoteContextMenuHandler, showCanvasContextMenu, showRelationContextMenu } from "./context_menu";

describe("relation map note context menu", () => {
    let container: HTMLElement | undefined;
    const show = vi.spyOn(contextMenu, "show").mockImplementation(async () => {});
    const mapApiRef = { current: null as RelationMapApi | null };

    beforeEach(() => {
        show.mockClear();
        // Its items depend on the tab manager, which these tests do not build.
        vi.spyOn(link_context_menu, "getItems").mockReturnValue([]);
        buildNote({ id: "boxnote", title: "Specification" });
    });

    afterEach(() => {
        if (container) {
            render(null, container);
            container.remove();
            container = undefined;
        }
        mapApiRef.current = null;
    });

    /** Opens the menu of the box for `boxnote`, and returns the items it shows. */
    function openMenu(isReadOnly: boolean) {
        const handler = buildNoteContextMenuHandler(froca.notes["boxnote"], mapApiRef, isReadOnly);
        handler(new MouseEvent("contextmenu", { cancelable: true }));
        return (show.mock.calls.at(-1)?.[0].items ?? []) as (MenuItem<string> | null)[];
    }

    it("ends with a color picker for the note", async () => {
        const last = openMenu(false).at(-1);
        if (!last || !("kind" in last) || last.kind !== "custom") {
            throw new Error("expected the color picker as the last item");
        }

        container = document.createElement("div");
        document.body.appendChild(container);
        await act(async () => {
            render(h(last.componentFn, {}), container as HTMLElement);
        });

        expect(container.querySelector(".note-color-picker")).toBeTruthy();
    });

    it("offers only the link's own items on a read-only map", () => {
        vi.spyOn(link_context_menu, "getItems").mockReturnValue([ { title: "Open in a new tab" } ]);

        expect(openMenu(true)).toEqual([ { title: "Open in a new tab" } ]);
    });

    it("renames the note to the title given, and leaves it alone without one", async () => {
        const put = vi.spyOn(server, "put").mockResolvedValue(undefined);
        const prompt = vi.spyOn(dialog, "prompt").mockResolvedValue("");
        await choose("bx bx-pencil");
        expect(prompt.mock.calls[0][0]).toMatchObject({ defaultValue: "Specification" });
        expect(put).not.toHaveBeenCalled();

        prompt.mockResolvedValue("Design");
        await choose("bx bx-pencil");
        expect(put).toHaveBeenCalledExactlyOnceWith("notes/boxnote/title", { title: "Design" });
    });

    it("removes the note once confirmed, and from the tree only if asked", async () => {
        const removeItem = vi.fn();
        mapApiRef.current = {
            branchIdFor: () => "branch", removeItem
        } as unknown as RelationMapApi;
        const confirm = vi.spyOn(dialog, "confirmDeleteNoteBoxWithNote");

        confirm.mockResolvedValue({ confirmed: false, isDeleteNoteChecked: true });
        await choose("bx bx-trash");
        expect(confirm).toHaveBeenCalledWith("Specification", {
            noteId: "boxnote", branchId: "branch"
        });
        expect(removeItem).not.toHaveBeenCalled();

        for (const isDeleteNoteChecked of [ false, true ]) {
            confirm.mockResolvedValue({ confirmed: true, isDeleteNoteChecked });
            await choose("bx bx-trash");
            expect(removeItem).toHaveBeenLastCalledWith("boxnote", isDeleteNoteChecked);
        }
    });

    it("opens the note of the box through the link's own items", () => {
        const handle = vi.spyOn(link_context_menu, "handleLinkContextMenuItem")
            .mockReturnValue(false);
        openMenu(false);
        show.mock.lastCall?.[0].selectMenuItemHandler(
            { title: "New tab", command: "openNoteInNewTab" }, new MouseEvent("click")
        );

        expect(handle).toHaveBeenCalledExactlyOnceWith(
            "openNoteInNewTab", expect.any(MouseEvent), "boxnote"
        );
    });

    /** Opens the menu and chooses the item with `icon`, waiting for what it does. */
    async function choose(icon: string) {
        const item = openMenu(false).find((entry) => entry && "uiIcon" in entry
            && entry.uiIcon === icon);
        if (!item || !("handler" in item)) throw new Error(`no menu item with ${icon}`);
        await item.handler?.(item, new MouseEvent("click"));
    }
});

describe("relation map canvas context menu", () => {
    it("pastes notes or adds one where it opened", () => {
        const show = vi.spyOn(contextMenu, "show").mockImplementation(async () => {});
        const onPaste = vi.fn();
        const onAddNote = vi.fn();
        const event = new MouseEvent("contextmenu", { cancelable: true });

        showCanvasContextMenu(event, { onPaste, onAddNote });
        expect(event.defaultPrevented).toBe(true);

        const items = (show.mock.calls.at(-1)?.[0].items ?? []) as MenuItem<string>[];
        const choose = (index: number) => {
            const item = items[index];
            if (item && "handler" in item) item.handler?.(item, event);
        };
        expect(items.map((item) => ("kind" in item ? item.kind : item.uiIcon))).toEqual([ "bx bx-paste", "separator", "bx bx-note" ]);

        choose(0);
        expect([ onPaste.mock.calls.length, onAddNote.mock.calls.length ]).toEqual([ 1, 0 ]);
        choose(2);
        expect(onAddNote).toHaveBeenCalledTimes(1);
    });
});

describe("relation map relation context menu", () => {
    const relation: ClientRelation = {
        attributeId: "rel", sourceNoteId: "a", targetNoteId: "b", name: "author", type: "uniDirectional", render: true
    };
    const renameRelation = vi.fn(async () => true);
    const removeRelation = vi.fn();
    const mapApiRef = { current: { getRelationName: () => "author", renameRelation, removeRelation } as unknown as RelationMapApi };
    const askRelationName = vi.fn<(defaultValue: string) => Promise<string | null>>();

    /** Opens the menu and chooses `command`, waiting for what it does. */
    async function choose(command: string) {
        const show = vi.spyOn(contextMenu, "show").mockImplementation(async () => {});
        const event = new MouseEvent("contextmenu", { cancelable: true });
        showRelationContextMenu(event, relation, mapApiRef, askRelationName, false);
        expect(event.defaultPrevented).toBe(true);

        const options = show.mock.calls.at(-1)?.[0];
        await options?.selectMenuItemHandler({ title: command, command }, event);
    }

    beforeEach(() => {
        for (const mock of [ renameRelation, removeRelation, askRelationName ]) mock.mockClear();
    });

    afterEach(() => vi.restoreAllMocks());

    it("renames the relation to a new name asked for next to it, and reports a name already taken", async () => {
        const showError = vi.spyOn(toast, "showError").mockImplementation(() => {});

        askRelationName.mockResolvedValueOnce("editor");
        await choose("rename");
        expect(askRelationName).toHaveBeenCalledWith("author");
        expect(renameRelation).toHaveBeenCalledWith("rel", "editor");

        for (const answer of [ null, "  ", "author" ]) {
            askRelationName.mockResolvedValueOnce(answer);
            await choose("rename");
        }
        expect(renameRelation).toHaveBeenCalledTimes(1);

        askRelationName.mockResolvedValueOnce("taken");
        renameRelation.mockResolvedValueOnce(false);
        await choose("rename");
        expect(showError).toHaveBeenCalledTimes(1);
    });

    it("offers nothing to do to a relation on a read-only map", () => {
        const show = vi.spyOn(contextMenu, "show").mockImplementation(async () => {});
        const event = new MouseEvent("contextmenu", { cancelable: true });
        showRelationContextMenu(event, relation, mapApiRef, askRelationName, true);

        expect(show).not.toHaveBeenCalled();
        expect(event.defaultPrevented).toBe(false);
    });

    it("removes the relation once confirmed", async () => {
        const confirm = vi.spyOn(dialog, "confirm").mockResolvedValueOnce(false).mockResolvedValueOnce(true);

        await choose("remove");
        expect(removeRelation).not.toHaveBeenCalled();
        await choose("remove");
        expect(confirm).toHaveBeenCalledTimes(2);
        expect(removeRelation).toHaveBeenCalledWith("rel");
    });
});
