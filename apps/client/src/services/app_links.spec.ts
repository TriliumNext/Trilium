import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    getTodayNote: vi.fn(),
    getDayNote: vi.fn(),
    searchForNotes: vi.fn(),
    showError: vi.fn(),
    showPersistent: vi.fn()
}));

vi.mock("./date_notes.js", () => ({
    default: { getTodayNote: mocks.getTodayNote, getDayNote: mocks.getDayNote }
}));
vi.mock("./i18n.js", () => ({ t: (key: string) => key }));
vi.mock("./search.js", () => ({ default: { searchForNotes: mocks.searchForNotes } }));
vi.mock("./toast.js", () => ({
    default: { showPersistent: mocks.showPersistent },
    showError: mocks.showError
}));

import appContext from "../components/app_context.js";
import type FNote from "../entities/fnote.js";
import { openAppLink } from "./app_links.js";
import froca from "./froca.js";

describe("openAppLink", () => {
    const originalTabManager = appContext.tabManager;
    const activateOrOpenNote = vi.fn();

    beforeEach(() => {
        vi.clearAllMocks();
        appContext.tabManager = { activateOrOpenNote } as unknown as typeof appContext.tabManager;
    });

    afterEach(() => {
        appContext.tabManager = originalTabManager;
        vi.restoreAllMocks();
    });

    it("opens a note with the place it points to, and reports one that is not in the database", async () => {
        const getNote = vi.spyOn(froca, "getNote")
            .mockImplementation(async (noteId) => (noteId === "known" ? {} as FNote : null));
        const openNote = (notePath: string, viewScope: Record<string, string> = {}) =>
            openAppLink({ kind: "note", notePath, viewScope });

        await openNote("root/known");
        expect(activateOrOpenNote).toHaveBeenLastCalledWith("root/known", undefined);
        await openNote("root/known", { block: "s1:e1" });
        expect(activateOrOpenNote).toHaveBeenLastCalledWith("root/known", { block: "s1:e1" });
        await openNote("root/known", { page: "3", heading: "h1" });
        expect(activateOrOpenNote).toHaveBeenLastCalledWith("root/known", { page: "3", heading: "h1" });
        expect(mocks.showError).not.toHaveBeenCalled();

        await openNote("root/missing");
        expect(getNote).toHaveBeenLastCalledWith("missing", true);
        expect(mocks.showError).toHaveBeenCalledExactlyOnceWith("app_links.note_not_found");
        expect(activateOrOpenNote).toHaveBeenCalledTimes(3);
    });

    it("runs a search in the one search note of links", async () => {
        const triggerCommand = vi.spyOn(appContext, "triggerCommand").mockResolvedValue(undefined);

        await openAppLink({ kind: "search", query: "meeting notes" });

        expect(triggerCommand)
            .toHaveBeenCalledExactlyOnceWith("openLinkSearch", { searchString: "meeting notes" });
        expect(activateOrOpenNote).not.toHaveBeenCalled();
    });

    it("opens today's note, created when missing, and another day only if it exists", async () => {
        mocks.getTodayNote.mockResolvedValue({ noteId: "today01" });
        await openAppLink({ kind: "day", date: "today" });
        expect(activateOrOpenNote).toHaveBeenLastCalledWith("today01");

        mocks.searchForNotes.mockResolvedValueOnce([ { noteId: "day0101" } ]);
        await openAppLink({ kind: "day", date: "2026-01-01" });
        expect(mocks.searchForNotes).toHaveBeenLastCalledWith("#dateNote=\"2026-01-01\"");
        expect(activateOrOpenNote).toHaveBeenLastCalledWith("day0101");
        expect(mocks.getDayNote).not.toHaveBeenCalled();

        // Nothing opens when the server has no note to give.
        mocks.getTodayNote.mockResolvedValue(null);
        await openAppLink({ kind: "day", date: "today" });
        expect(activateOrOpenNote).toHaveBeenCalledTimes(2);
    });

    it("offers to create the note of a day the journal does not have", async () => {
        mocks.searchForNotes.mockResolvedValueOnce([]);
        mocks.getDayNote.mockResolvedValue({ noteId: "day0202" });

        await openAppLink({ kind: "day", date: "2026-02-02" });
        expect(mocks.getDayNote).not.toHaveBeenCalled();
        expect(activateOrOpenNote).not.toHaveBeenCalled();
        expect(mocks.showPersistent).toHaveBeenCalledOnce();

        const [ { buttons, message } ] = mocks.showPersistent.mock.calls[0];
        expect(message).toBe("app_links.day_note_missing");
        const dismissToast = vi.fn();
        await buttons[0].onClick({ dismissToast });
        expect(dismissToast).toHaveBeenCalledOnce();
        expect(mocks.getDayNote).toHaveBeenCalledExactlyOnceWith("2026-02-02");
        expect(activateOrOpenNote).toHaveBeenLastCalledWith("day0202");

        mocks.getDayNote.mockResolvedValue(null);
        await buttons[0].onClick({ dismissToast });
        expect(activateOrOpenNote).toHaveBeenCalledOnce();
    });
});
