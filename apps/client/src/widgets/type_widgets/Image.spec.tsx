import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

// The viewer measures its boxes, which happy-dom cannot do.
vi.mock("../react/ImageViewer", () => ({
    default: ({ src, alt }: { src: string, alt: string }) => <img src={src} alt={alt} />
}));
vi.mock("../react/SiblingNavigator", () => ({ default: () => null }));

import Component from "../../components/component";
import type FNote from "../../entities/fnote";
import imageContextMenu from "../../menus/image_context_menu";
import LoadResults from "../../services/load_results";
import { buildNote } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import { ParentComponent } from "../react/react_utils";
import Image from "./Image";

afterEach(() => {
    vi.restoreAllMocks();
});

describe("Image", () => {
    it("shows the picture afresh when its own note is reloaded, and only then", () => {
        const { container, parent, note } = mount();
        const picture = () => container.querySelector("img");
        const first = picture();
        expect(first?.getAttribute("src")).toContain(note.noteId);
        expect(first?.alt).toBe("Holiday");

        reload(parent, "elsewhere");
        expect(picture()).toBe(first);

        reload(parent, note.noteId);
        expect(picture()).not.toBeNull();
        expect(picture()).not.toBe(first);
    });

    it("sets up the image menu on its own content", () => {
        const setup = vi.spyOn(imageContextMenu, "setupContextMenu");
        const { container } = mount();

        expect(setup).toHaveBeenCalledOnce();
        expect(setup.mock.calls[0][0][0])
            .toBe(container.querySelector(".note-detail-image-wrapper"));
    });
});

function mount() {
    const parent = new Component();
    const note: FNote = buildNote({ title: "Holiday", type: "image", mime: "image/png" });
    let container = document.createElement("div");
    act(() => {
        container = renderInto(
            <ParentComponent.Provider value={parent}>
                <Image
                    note={note} viewScope={undefined} ntxId="pane"
                    parentComponent={parent} noteContext={undefined}
                />
            </ParentComponent.Provider>
        );
    });
    return { container, parent, note };
}

function reload(parent: Component, noteId: string) {
    const loadResults = new LoadResults([]);
    loadResults.addNote(noteId, "other");
    act(() => void parent.handleEvent("entitiesReloaded", { loadResults }));
}
