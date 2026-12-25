import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import appContext from "../../components/app_context";
import type FNote from "../../entities/fnote";
import options from "../../services/options";
import { buildNote } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import NoteMap from "./NoteMap";

const active = vi.hoisted(() => ({
    note: null as FNote | null, notePath: null as string | null
}));
vi.mock("../react/hooks/tree", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../react/hooks/tree")>()),
    useActiveNoteContext: () => active
}));
// The map draws on a canvas, which happy-dom does not have.
vi.mock("../note_map/NoteMap", () => ({
    default: ({ note, widgetMode }: { note: FNote; widgetMode: string }) =>
        <div className="map-stub">{`${note.noteId} ${widgetMode}`}</div>
}));

describe("the note map card", () => {
    afterEach(() => {
        vi.restoreAllMocks();
        active.note = null;
        active.notePath = null;
    });

    beforeEach(() => {
        options.set("rightPaneCollapsedItems", "[]");
    });

    async function mount() {
        let container = document.body;
        await act(async () => { container = renderInto(<NoteMap />); });
        return container;
    }

    it("maps the note being read, and opens the same map in a popup", async () => {
        const triggerCommand = vi.spyOn(appContext, "triggerCommand").mockReturnValue(undefined);
        active.note = buildNote({ id: "mapped", title: "Mapped" });
        active.notePath = "root/mapped";
        const container = await mount();
        await vi.waitFor(() =>
            expect(container.querySelector(".sidebar-note-map .map-stub")?.textContent)
                .toBe("mapped sidebar"));
        container.querySelector<HTMLElement>(".bx-expand-alt")?.click();
        expect(triggerCommand).toHaveBeenCalledExactlyOnceWith("openInPopup", {
            noteIdOrPath: "root/mapped", viewScope: { viewMode: "note-map" }
        });

        // Without a note there is no map and nothing to open.
        active.note = null;
        active.notePath = null;
        const without = await mount();
        await act(async () => { await import("./NoteMapGraph"); });
        expect(without.querySelector(".lazy-component")).not.toBeNull();
        expect(without.querySelector(".map-stub")).toBeNull();
        expect(without.querySelector(".bx-expand-alt")).toBeNull();
    });
});
