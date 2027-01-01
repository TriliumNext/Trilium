import type { NoteBootstrapItems } from "@triliumnext/commons";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { EventData } from "../components/app_context";

vi.mock("./icon_pack_glyphs", () => ({ loadIconPackGlyphs: vi.fn(async () => {}) }));

const ITEMS: NoteBootstrapItems = {
    iconPacks: [ { prefix: "my", name: "Mine", icon: "my my-icon" } ],
    iconPackCss: ".my {}", iconPackGlyphCssUrl: "glyphs.css", appCssNoteIds: [ "css1" ]
};

describe("note bootstrap items", () => {
    beforeEach(() => {
        vi.resetModules();
        vi.useFakeTimers();
        glob.areNotesLoading = true;
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
        document.head.replaceChildren();
        glob.areNotesLoading = false;
    });

    it("applies the custom icon packs and stylesheets, once", async () => {
        const { get, items } = await load();
        const { loadIconPackGlyphs } = await import("./icon_pack_glyphs");
        await Promise.all([ items.loadNoteBootstrapItems(), items.loadNoteBootstrapItems() ]);
        await items.loadNoteBootstrapItems();

        expect(get).toHaveBeenCalledExactlyOnceWith("bootstrap/notes");
        expect(glob.iconPacks).toEqual(ITEMS.iconPacks);
        expect(document.head.querySelector("style")?.textContent).toBe(".my {}");
        expect(document.head.querySelector("link")?.getAttribute("href"))
            .toBe("api/notes/download/css1");
        expect(loadIconPackGlyphs).toHaveBeenCalledExactlyOnceWith("glyphs.css");
        expect(glob.areNotesLoading).toBe(false);
    });

    it("asks again after a failure, and never when the notes were already loaded", async () => {
        const { get, items } = await load();
        const error = vi.spyOn(console, "error").mockImplementation(() => {});
        get.mockRejectedValueOnce(new Error("offline"));
        await items.loadNoteBootstrapItems();
        expect(error).toHaveBeenCalled();
        await items.loadNoteBootstrapItems();
        expect(get).toHaveBeenCalledTimes(2);

        get.mockClear();
        await items.loadNoteBootstrapItems();
        expect(get).not.toHaveBeenCalled();
    });

    it("waits until the active note is drawn", async () => {
        const { get, items } = await load();
        const loader = new items.NoteBootstrapItemsLoader();
        const report = async (isActive: boolean, data: Record<string, unknown>) => {
            const noteContext = { isActive: () => isActive, getContextData: (key: string) => data[key] };
            loader.contextDataChangedEvent(
                { noteContext } as unknown as EventData<"contextDataChanged">);
            await vi.advanceTimersByTimeAsync(100);
        };

        await report(true, { contentLoad: { state: "loading" } });
        await report(true, { typeWidgetNote: { noteId: "a" }, contentLoad: { state: "loading" } });
        await report(false, { typeWidgetNote: { noteId: "b" } });
        expect(get).not.toHaveBeenCalled();
        await report(true, { typeWidgetNote: { noteId: "a" }, contentLoad: { state: "loaded" } });
        expect(get).toHaveBeenCalledOnce();
    });

    it("asks again when a note is drawn after a failure, and not after a success", async () => {
        const { get, items } = await load();
        const error = vi.spyOn(console, "error").mockImplementation(() => {});
        get.mockRejectedValueOnce(new Error("offline"));
        const loader = new items.NoteBootstrapItemsLoader();
        const noteContext = {
            isActive: () => true,
            getContextData: (key: string) => key === "typeWidgetNote" ? { noteId: "a" } : undefined
        };
        const drawNote = async () => {
            loader.contextDataChangedEvent(
                { noteContext } as unknown as EventData<"contextDataChanged">);
            await vi.advanceTimersByTimeAsync(100);
        };

        await drawNote();
        expect(error).toHaveBeenCalledOnce();
        await drawNote();
        expect(get).toHaveBeenCalledTimes(2);
        expect(glob.areNotesLoading).toBe(false);

        await drawNote();
        await vi.advanceTimersByTimeAsync(5_000);
        expect(get).toHaveBeenCalledTimes(2);
    });

    it("stops waiting for a note after a while", async () => {
        const { get, items } = await load();
        new items.NoteBootstrapItemsLoader();
        await vi.advanceTimersByTimeAsync(4_900);
        expect(get).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(200);
        expect(get).toHaveBeenCalledOnce();
    });
});

/** Loads the module anew, as it keeps its request, and the `server` that it calls. */
async function load() {
    const { default: freshServer } = await import("./server");
    const get = vi.spyOn(freshServer, "get").mockResolvedValue(ITEMS);
    return { get, items: await import("./note_bootstrap_items") };
}
