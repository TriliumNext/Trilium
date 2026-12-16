import { beforeEach, describe, expect, it, vi } from "vitest";

import openService from "../services/open.js";
import utils from "../services/utils.js";
import { buildNote } from "../test/easy-froca.js";
import appContext from "./app_context.js";
import type NoteContext from "./note_context.js";
import RootCommandExecutor from "./root_command_executor.js";
import type TabManager from "./tab_manager.js";

describe("openNoteCustomCommand", () => {
    const executor = new RootCommandExecutor();

    beforeEach(() => {
        vi.restoreAllMocks();
    });

    it("opens the command context's note with the application chooser", () => {
        const note = buildNote({ title: "Report", type: "file", mime: "application/pdf" });
        const contexts: Record<string, NoteContext> = { ntx1: { note } as NoteContext };
        appContext.tabManager = {
            getCommandContext: (ntxId?: string | null) => (ntxId ? contexts[ntxId] : undefined)
        } as unknown as TabManager;
        const openNoteCustom = vi.spyOn(openService, "openNoteCustom").mockResolvedValue(undefined);

        executor.openNoteCustomCommand({ ntxId: "ntx1" });
        expect(openNoteCustom).toHaveBeenCalledExactlyOnceWith(note.noteId);

        executor.openNoteCustomCommand({ ntxId: "missing" });
        expect(openNoteCustom).toHaveBeenCalledOnce();
    });
});

describe("showLaunchBarSubtreeCommand", () => {
    it("opens the launch bar of the layout in use, hoisted", async () => {
        vi.spyOn(utils, "getLaunchBarRootId").mockReturnValue("_lbRoot");
        const triggerCommand = vi.spyOn(appContext, "triggerCommand").mockResolvedValue(undefined);

        await new RootCommandExecutor().showLaunchBarSubtreeCommand();
        expect(triggerCommand).toHaveBeenCalledExactlyOnceWith(
            "openInTreePopup", { noteIdOrPath: "_lbRoot", hoistedNoteId: "_lbRoot" });
    });
});

describe("toggleRibbonTabNoteMapCommand", () => {
    it("opens the link map of the active note in the quick edit popup", () => {
        vi.spyOn(utils, "isMobile").mockReturnValue(false);
        const triggerCommand = vi.spyOn(appContext, "triggerCommand").mockResolvedValue(undefined);
        const triggerEvent = vi.spyOn(appContext, "triggerEvent").mockResolvedValue(undefined);
        let notePath: string | null = "root/note";
        appContext.tabManager = {
            getActiveContext: () => ({ notePath }) as NoteContext
        } as unknown as TabManager;

        new RootCommandExecutor().toggleRibbonTabNoteMapCommand();
        expect(triggerCommand).toHaveBeenCalledExactlyOnceWith(
            "openInPopup", { noteIdOrPath: "root/note", viewScope: { viewMode: "note-map" } });
        expect(triggerEvent).not.toHaveBeenCalled();

        notePath = null;
        new RootCommandExecutor().toggleRibbonTabNoteMapCommand();
        expect(triggerCommand).toHaveBeenCalledOnce();
    });
});
