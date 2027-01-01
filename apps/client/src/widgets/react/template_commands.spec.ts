import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import appContext from "../../components/app_context";
import contextMenu from "../../menus/context_menu";
import branches from "../../services/branches";
import froca from "../../services/froca";
import server from "../../services/server";
import ws from "../../services/ws";
import { buildNote } from "../../test/easy-froca";
import { duplicate, openTemplateMenu, remove, templateNoteId } from "./template_commands";

const platform = vi.hoisted(() => ({ isDesktop: true }));
vi.mock("../../services/i18n", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../services/i18n")>()),
    t: (key: string) => key
}));
vi.mock("../../services/utils", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../services/utils")>()),
    isDesktop: () => platform.isDesktop
}));

describe("the commands of a template", () => {
    const commands = { onDuplicated: vi.fn(), onDeleted: vi.fn() };
    let trigger: ReturnType<typeof vi.spyOn>;
    let show: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
        platform.isDesktop = true;
        vi.clearAllMocks();
        trigger = vi.spyOn(appContext, "triggerCommand").mockReturnValue(undefined);
        show = vi.spyOn(contextMenu, "show").mockResolvedValue(undefined);
        buildNote({ id: "templates", title: "Templates", children: [
            { id: "tpl", title: "Meeting" }
        ] });
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("open the template in the popup editor, or in a window where there are windows", () => {
        pick("bx-edit");
        expect(trigger).toHaveBeenLastCalledWith(
            "openInPopup", { noteIdOrPath: "tpl", showNoteTypeSwitcher: true });
        pick("bx-window-open");
        expect(trigger).toHaveBeenLastCalledWith("openInWindow", { notePath: "tpl" });
        expect(show).toHaveBeenLastCalledWith(expect.objectContaining({ x: 3, y: 4 }));

        platform.isDesktop = false;
        expect(itemOf("bx-window-open")).toBeUndefined();
        expect(itemOf("bx-edit")).toBeDefined();
    });

    it("duplicate the template beside itself, and report the copy once it can be read",
        async () => {
        const sync = vi.spyOn(ws, "waitForMaxKnownEntityChangeId").mockImplementation(async () => {
            buildNote({ id: "copy", title: "Meeting (dup)", "#iconClass": "bx bx-star" });
        });
        const post = vi.spyOn(server, "post").mockResolvedValue({ note: { noteId: "copy" } });
        pick("bx-outline");
        await vi.waitFor(() => expect(commands.onDuplicated).toHaveBeenCalled());
        expect(post).toHaveBeenCalledExactlyOnceWith("notes/tpl/duplicate/templates");
        expect(sync).toHaveBeenCalledOnce();
        const [ source, copy ] = commands.onDuplicated.mock.calls[0];
        expect(source).toBe("tpl");
        expect(copy).toMatchObject({ noteId: "copy", title: "Meeting (dup)" });
        expect(copy.icon).toContain("bx-star");
    });

    it("delete the template, and report it only once it is gone", async () => {
        const deleteNotes = vi.spyOn(branches, "deleteNotes").mockResolvedValueOnce(false);
        pick("bx-trash");
        await vi.waitFor(() =>
            expect(deleteNotes).toHaveBeenCalledWith([ "templates_tpl" ], false, false));
        await Promise.resolve();
        expect(commands.onDeleted).not.toHaveBeenCalled();

        deleteNotes.mockResolvedValueOnce(true);
        pick("bx-trash");
        await vi.waitFor(() =>
            expect(commands.onDeleted).toHaveBeenCalledExactlyOnceWith("tpl"));
    });

    it("do nothing to a template that is gone, and report no copy that cannot be read", async () => {
        const sync = vi.spyOn(ws, "waitForMaxKnownEntityChangeId").mockResolvedValue(undefined);
        const post = vi.spyOn(server, "post").mockResolvedValue({ note: { noteId: "unread" } });
        const deleteNotes = vi.spyOn(branches, "deleteNotes").mockResolvedValue(true);
        const known = froca.notes.tpl;
        const getNote = vi.spyOn(froca, "getNote").mockResolvedValue(null);
        await duplicate("tpl", commands);
        await remove("tpl", commands);
        expect(post).not.toHaveBeenCalled();
        expect(deleteNotes).not.toHaveBeenCalled();

        getNote.mockImplementation(async (noteId) => noteId === "tpl" ? known : null);
        await duplicate("tpl", commands);
        expect(post).toHaveBeenCalledOnce();
        expect(sync).toHaveBeenCalledOnce();
        expect(commands.onDuplicated).not.toHaveBeenCalled();
    });

    it("tell a template from a note type by its key", () => {
        expect(templateNoteId("text")).toBeUndefined();
        expect(templateNoteId("template:tpl")).toBe("tpl");
    });

    function itemOf(icon: string) {
        openTemplateMenu({ pageX: 3, pageY: 4 }, "tpl", commands);
        const { items } = show.mock.lastCall?.[0] as Parameters<typeof contextMenu.show>[0];
        return items.find((item) => "uiIcon" in item && item.uiIcon?.includes(icon));
    }

    function pick(icon: string) {
        const item = itemOf(icon);
        if (!item || !("handler" in item)) throw new Error(`The menu has no ${icon}.`);
        void (item.handler as () => void)();
    }
});
