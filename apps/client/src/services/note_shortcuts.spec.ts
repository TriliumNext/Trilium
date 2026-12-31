import type { ElectronApi } from "@triliumnext/commons";
import { NEUTRAL_ICON_COLOR } from "@triliumnext/commons/src/lib/notes.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const drawIconPicture = vi.hoisted(() => vi.fn());
vi.mock("./note_icon_picture.js", () => ({ drawIconPicture }));
vi.mock("./i18n.js", async (importOriginal) => ({
    ...(await importOriginal<typeof import("./i18n.js")>()), t: (key: string) => key
}));

import { buildNote } from "../test/easy-froca.js";
import dialog from "./dialog.js";
import { createShortcutOnDesktop } from "./note_shortcuts.js";
import protectedSessionHolder from "./protected_session_holder.js";
import toast, { toasts } from "./toast.js";

describe("createShortcutOnDesktop", () => {
    const createOnDesktop = vi.fn();
    const note = (def: Partial<Parameters<typeof buildNote>[0]> = {}) =>
        buildNote({ title: "My note", ...def });

    beforeEach(() => {
        window.electronApi = {
            noteShortcuts: { getIconSizes: () => [ 16, 256 ], createOnDesktop }
        } as unknown as ElectronApi;
        createOnDesktop.mockReset().mockResolvedValue("created");
        drawIconPicture.mockReset().mockImplementation(async ({ size }) => `picture ${size}`);
        vi.spyOn(toast, "showMessage").mockImplementation(() => {});
        vi.spyOn(toast, "showError").mockImplementation(() => {});
        vi.spyOn(dialog, "prompt").mockResolvedValue("Chosen name");
    });

    afterEach(() => {
        delete window.electronApi;
        vi.restoreAllMocks();
    });

    it("sends the name and the icon in every size, and says that it worked", async () => {
        const star = note({ "#iconClass": "bx bx-star", "#color": "#ff0000" });
        await createShortcutOnDesktop(star, "root/note1");
        expect(drawIconPicture.mock.calls).toEqual([ 16, 256 ].map((size) =>
            [ { iconClass: star.getIcon(), color: "#ff0000", isNoteColor: true, size } ]));
        expect(createOnDesktop).toHaveBeenCalledExactlyOnceWith({
            notePath: "root/note1", name: "Chosen name", isTitleKnown: true,
            pictures: [ "picture 16", "picture 256" ]
        });
        expect(toast.showMessage).toHaveBeenCalledExactlyOnceWith("note_shortcuts.created");
    });

    it("asks for the name of every note, and suggests its title", async () => {
        const isOpen = vi.spyOn(protectedSessionHolder, "isProtectedSessionAvailable")
            .mockReturnValue(false);
        const texts = { title: "note_shortcuts.title", okLabel: "note_shortcuts.create" };
        const plain = { ...texts, message: "note_shortcuts.name", defaultValue: "My note" };
        await createShortcutOnDesktop(note(), "root/note1");
        expect(dialog.prompt).toHaveBeenLastCalledWith(plain);

        // The title of a protected note is not known while the protected session is closed.
        const secret = note();
        secret.isProtected = true;
        const hint = { ...texts, message: "note_shortcuts.name_protected" };
        await createShortcutOnDesktop(secret, "root/note1");
        expect(dialog.prompt).toHaveBeenLastCalledWith({ ...hint, defaultValue: "" });
        const sent = () => createOnDesktop.mock.lastCall?.[0];
        expect(sent()).toMatchObject({ isTitleKnown: false });
        isOpen.mockReturnValue(true);
        // The session ends after the title was suggested.
        vi.mocked(dialog.prompt).mockImplementationOnce(async () => {
            isOpen.mockReturnValue(false);
            return "My note";
        });
        await createShortcutOnDesktop(secret, "root/note1");
        expect(dialog.prompt).toHaveBeenLastCalledWith({ ...hint, defaultValue: "My note" });
        expect(sent()).toMatchObject({ isTitleKnown: true });
        expect(createOnDesktop).toHaveBeenCalledTimes(3);

        // Canceled.
        vi.mocked(dialog.prompt).mockResolvedValue(null);
        await createShortcutOnDesktop(note(), "root/note1");
        expect(createOnDesktop).toHaveBeenCalledTimes(3);
        expect(toast.showError).not.toHaveBeenCalled();
    });

    it("writes the name to no console, through the real toast", async () => {
        vi.mocked(toast.showMessage).mockRestore();
        vi.mocked(toast.showError).mockRestore();
        const TITLE = "Distinctive title";
        vi.mocked(dialog.prompt).mockResolvedValue(TITLE);
        const written: unknown[][] = [];
        for (const method of [ "debug", "log", "info", "warn", "error" ] as const) {
            vi.spyOn(console, method).mockImplementation((...args) => written.push(args));
        }
        for (const outcome of [ "created", "failed", "canceled" ]) {
            createOnDesktop.mockResolvedValue(outcome);
            await createShortcutOnDesktop(note({ title: TITLE }), "root/note1");
        }
        // The real toast ran: it logs its message.
        expect(JSON.stringify(written)).toContain("note_shortcuts.created");
        expect(JSON.stringify(written)).not.toContain(TITLE);
        expect(JSON.stringify(toasts.value)).not.toContain(TITLE);
        toasts.value = [];
    });

    it("draws a note without a color in gray", async () => {
        for (const color of [ {}, { "#color": "no color" } ]) {
            drawIconPicture.mockClear();
            await createShortcutOnDesktop(note(color), "root/note1");
            expect(drawIconPicture)
                .toHaveBeenCalledWith(expect.objectContaining({
                    color: NEUTRAL_ICON_COLOR, isNoteColor: false
                }));
        }
    });

    it("sends no pictures of an icon that no pack draws, and reports a failure", async () => {
        drawIconPicture.mockResolvedValueOnce(null);
        createOnDesktop.mockResolvedValue("failed");
        await createShortcutOnDesktop(note(), "root/note1");
        expect(createOnDesktop).toHaveBeenCalledWith(expect.objectContaining({ pictures: null }));
        expect(toast.showError).toHaveBeenCalledExactlyOnceWith("note_shortcuts.failed");
        expect(toast.showMessage).not.toHaveBeenCalled();
    });

    it("says nothing when the user declined", async () => {
        createOnDesktop.mockResolvedValue("canceled");
        await createShortcutOnDesktop(note(), "root/note1");
        expect(toast.showError).not.toHaveBeenCalled();
        expect(toast.showMessage).not.toHaveBeenCalled();
    });

    it("does nothing outside the desktop application", async () => {
        delete window.electronApi;
        await createShortcutOnDesktop(note(), "root/note1");
        expect(dialog.prompt).not.toHaveBeenCalled();
        expect(drawIconPicture).not.toHaveBeenCalled();
        expect(toast.showError).not.toHaveBeenCalled();
    });
});
