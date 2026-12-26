import { afterEach, describe, expect, it, vi } from "vitest";

const appContext = vi.hoisted(() => ({
    tabManager: { openTabWithNoteWithHoisting: vi.fn(async () => {}) },
    triggerEvent: vi.fn(async () => {})
}));
vi.mock("../../../components/app_context.js", () => ({ default: appContext }));

import type FNote from "../../../entities/fnote.js";
import dateNoteService from "../../../services/date_notes.js";
import note_create from "../../../services/note_create.js";
import toast from "../../../services/toast.js";
import { buildNote } from "../../../test/easy-froca.js";
import {
    canSaveAsNote, canSaveToSubNote, saveMessageAsInboxNote, saveMessageToSubNote
} from "./chat_save.js";

describe("canSaveToSubNote", () => {
    it("offers the command in a note chat with no selection and a non-empty message", () => {
        expect(canSaveToSubNote("root/abc", false, "some reply text")).toBe(true);
    });

    it("hides the command when text is selected (the selection commands apply instead)", () => {
        expect(canSaveToSubNote("root/abc", true, "some reply text")).toBe(false);
    });

    it("hides the command outside a note chat (no parent note path)", () => {
        expect(canSaveToSubNote(undefined, false, "some reply text")).toBe(false);
        expect(canSaveToSubNote(null, false, "some reply text")).toBe(false);
    });

    it("hides the command when the message has no text to save", () => {
        expect(canSaveToSubNote("root/abc", false, "")).toBe(false);
        expect(canSaveToSubNote("root/abc", false, "   \n\t ")).toBe(false);
    });
});

describe("canSaveAsNote", () => {
    it("needs a message with text, and no selection", () => {
        expect(canSaveAsNote(false, "text")).toBe(true);
        expect(canSaveAsNote(true, "text")).toBe(false);
        expect(canSaveAsNote(false, " \n")).toBe(false);
    });
});

describe("saving a message", () => {
    const MARKDOWN = "> cats\n> (Quoted from <<mid:abc>>)\n\n**Yes**";

    afterEach(() => {
        vi.restoreAllMocks();
        vi.clearAllMocks();
    });

    function setup(note: FNote | null) {
        return {
            create: vi.spyOn(note_create, "createNote")
                .mockResolvedValue({ note, branch: undefined }),
            showError: vi.spyOn(toast, "showError").mockImplementation(() => {})
        };
    }

    it("opens the sub-note in place, holding the rendered reply without its quote source",
        async () => {
        const { create, showError } = setup(null);
        await saveMessageToSubNote("root/chat", MARKDOWN);
        expect(create).toHaveBeenCalledExactlyOnceWith("root/chat", {
            content: expect.stringContaining("<strong>Yes</strong>"), type: "text", focus: "title"
        });
        expect(create.mock.calls[0][1]?.content).not.toContain("mid:abc");
        expect(appContext.tabManager.openTabWithNoteWithHoisting).not.toHaveBeenCalled();
        expect(showError).not.toHaveBeenCalled();

        vi.spyOn(console, "error").mockImplementation(() => {});
        create.mockRejectedValueOnce(new Error("offline"));
        await saveMessageToSubNote("root/chat", MARKDOWN);
        expect(showError).toHaveBeenCalledOnce();
    });

    it("saves to the inbox in a new tab, whose title is then edited", async () => {
        const inbox = vi.spyOn(dateNoteService, "getInboxNote")
            .mockResolvedValue(buildNote({ id: "inbox", title: "Inbox" }));
        const { create, showError } = setup(buildNote({ id: "saved", title: "new note" }));
        await saveMessageAsInboxNote(MARKDOWN);
        expect(create).toHaveBeenCalledExactlyOnceWith("inbox", {
            content: expect.stringContaining("<strong>Yes</strong>"), type: "text", activate: false
        });
        const openTab = appContext.tabManager.openTabWithNoteWithHoisting;
        expect(openTab).toHaveBeenCalledExactlyOnceWith("saved", { activate: true });
        expect(appContext.triggerEvent)
            .toHaveBeenCalledExactlyOnceWith("focusAndSelectTitle", { isNewNote: true });
        expect(openTab.mock.invocationCallOrder[0])
            .toBeLessThan(appContext.triggerEvent.mock.invocationCallOrder[0]);
        expect(showError).not.toHaveBeenCalled();

        inbox.mockResolvedValueOnce(null);
        await saveMessageAsInboxNote(MARKDOWN);
        expect(showError).toHaveBeenCalledOnce();
        expect(create).toHaveBeenCalledOnce();

        // The server created no note, so there is none to open and no title to edit.
        create.mockResolvedValueOnce({ note: null, branch: undefined });
        await saveMessageAsInboxNote(MARKDOWN);
        expect(create).toHaveBeenCalledTimes(2);
        expect(openTab).toHaveBeenCalledOnce();
        expect(appContext.triggerEvent).toHaveBeenCalledOnce();
        expect(showError).toHaveBeenCalledOnce();
    });
});
