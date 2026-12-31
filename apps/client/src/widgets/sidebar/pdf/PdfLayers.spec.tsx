import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { NoteContextDataMap } from "../../../components/note_context";
import type FNote from "../../../entities/fnote";
import options from "../../../services/options";
import PdfLayers from "./PdfLayers";

// The panel reads the note in view and what the viewer published about it through hooks that need
// the whole app, so both are given to it directly.
const shown = vi.hoisted(() => ({
    note: { noteId: "pdf", type: "file", mime: "application/pdf" },
    data: null as NoteContextDataMap["pdfLayers"] | null
}));
vi.mock("../../../services/i18n", () => ({
    t: (key: string, params?: { count?: number }) =>
        params?.count === undefined ? key : `${key}:${params.count}`
}));
vi.mock("../../react/hooks/note", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../react/hooks/note")>()),
    useNoteProperty: (note: FNote, property: "type" | "mime") => note[property]
}));
vi.mock("../../react/hooks/tree", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../react/hooks/tree")>()),
    useActiveNoteContext: () => ({ note: shown.note }),
    useGetContextData: () => shown.data
}));

let container: HTMLDivElement;

beforeEach(() => {
    options.set("rightPaneCollapsedItems", "[]");
    container = document.createElement("div");
    document.body.append(container);
});

afterEach(() => {
    act(() => render(null, container));
    container.remove();
    shown.data = null;
});

function show(data: NoteContextDataMap["pdfLayers"]) {
    shown.data = data;
    act(() => render(null, container));
    act(() => render(<PdfLayers />, container));
}

describe("PdfLayers", () => {
    it("tells the shown layers from the hidden ones, and turns the pressed one over", () => {
        const toggleLayer = vi.fn();
        show({
            status: "ready", loadToken: "load", toggleLayer,
            layers: [
                { id: "l1", name: "Drawing", visible: true },
                { id: "l2", name: "Notes", visible: false }
            ]
        });
        const items = [ ...container.querySelectorAll<HTMLElement>(".pdf-layer-item") ];
        expect(items.map((item) => item.textContent?.trim())).toEqual([ "Drawing", "Notes" ]);
        expect(items.map((item) => item.classList.contains("visible"))).toEqual([ true, false ]);
        expect(items.map((item) => !!item.querySelector(".bx-hide"))).toEqual([ false, true ]);

        items[0].click();
        items[1].click();
        expect(toggleLayer.mock.calls).toEqual([ [ "l1", false ], [ "l2", true ] ]);
    });

    it("counts the layers in its title, and is absent for a document without any", () => {
        const layer = { id: "l1", name: "Drawing", visible: true };
        show({ status: "ready", loadToken: "load", toggleLayer: vi.fn(), layers: [ layer ] });
        expect(container.querySelector(".card-header-title")?.textContent).toBe("pdf.layers:1");
        show({ status: "ready", loadToken: "load", toggleLayer: vi.fn(), layers: [] });
        expect(container.childElementCount).toBe(0);
    });
});
