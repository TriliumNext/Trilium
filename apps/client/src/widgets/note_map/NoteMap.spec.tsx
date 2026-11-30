import { createRef } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import attributes from "../../services/attributes";
import { buildNote } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import { loadNotesAndRelations } from "./data";
import NoteMap from "./NoteMap";
import { setupRendering } from "./rendering";

vi.mock("force-graph", () => ({
    // Every setter of the graph returns the graph, so a proxy that answers each with itself stands
    // in for the whole chainable API.
    default: class {
        constructor() {
            const graph: object = new Proxy(this, {
                get: (target, key) => (key in target ? Reflect.get(target, key) : () => graph)
            });
            return graph;
        }
    }
}));
vi.mock("./data", () => ({ loadNotesAndRelations: vi.fn() }));
// i18next is never initialized for these tests, so each string is its key and its parameters.
vi.mock("../../services/i18n", () => ({
    t: (key: string, params?: Record<string, unknown>) => (params ? `${key} ${JSON.stringify(params)}` : key)
}));
vi.mock("./rendering", () => ({ setupRendering: vi.fn(() => ({ teardown: vi.fn() })) }));
vi.mock("../../services/icon_glyphs", () => ({
    warmIconFonts: vi.fn(async () => {}),
    resolveIconGlyphs: vi.fn(() => new Map())
}));

describe("NoteMap", () => {
    beforeEach(() => {
        vi.mocked(loadNotesAndRelations).mockResolvedValue({
            nodes: Array.from({ length: 1_001 }, (_, index) => ({
                id: `n${index}`, name: `Note ${index}`, type: "text", color: null, icon: "bx bx-file"
            })),
            links: [],
            noteIdToSizeMap: {}
        });
    });

    afterEach(() => {
        vi.mocked(setupRendering).mockClear();
        vi.restoreAllMocks();
    });

    it("keeps the controls over a map with too many notes, and can always show it", async () => {
        const container = await renderMap({ id: "tooMany", title: "Map", type: "noteMap" });

        expect(container.querySelector(".note-map-type-controls")).not.toBeNull();
        expect(container.querySelector(".note-map-layout-controls")).not.toBeNull();
        const warning = container.querySelector(".note-map-too-many-notes");
        expect(warning?.textContent).toContain("\"count\":1001");
        expect(setupRendering).not.toHaveBeenCalled();

        const setBoolean = vi.spyOn(attributes, "setBooleanWithInheritance").mockResolvedValue();
        const alwaysShow = findButton(container, "note_map.always-show");
        expect(alwaysShow).toBeDefined();
        await act(async () => alwaysShow?.click());
        expect(setBoolean).toHaveBeenCalledWith(expect.objectContaining({ noteId: "tooMany" }), "mapShowAllNotes", true);
    });

    it("draws a map with too many notes for this time only on Show map", async () => {
        const container = await renderMap({ id: "showOnce", title: "Map", type: "noteMap" });

        await act(async () => findButton(container, "note_map.show-anyway")?.click());
        await settle();
        expect(container.querySelector(".note-map-too-many-notes")).toBeNull();
        expect(setupRendering).toHaveBeenCalledTimes(1);
    });

    it("draws a map with too many notes straight away for a note with #mapShowAllNotes", async () => {
        const container = await renderMap({ id: "showAll", title: "Map", type: "noteMap", "#mapShowAllNotes": "" });

        expect(container.querySelector(".note-map-too-many-notes")).toBeNull();
        expect(setupRendering).toHaveBeenCalledTimes(1);
    });

    it("offers no lasting choice on a read-only note", async () => {
        const container = await renderMap({ id: "readOnlyMap", title: "Map", type: "noteMap", "#readOnly": "" });

        expect(container.querySelector(".note-map-too-many-notes")).not.toBeNull();
        expect(findButton(container, "note_map.show-anyway")).toBeDefined();
        expect(findButton(container, "note_map.always-show")).toBeUndefined();
    });
});

async function renderMap(noteDefinition: Parameters<typeof buildNote>[0]) {
    buildNote({ id: "root", title: "root", children: [ noteDefinition ] });
    const note = buildNote(noteDefinition);
    const parentRef = createRef<HTMLElement>();
    let container: HTMLDivElement | undefined;
    act(() => {
        container = renderInto(<NoteMap note={note} widgetMode="type" parentRef={parentRef} defaultRootNoteId="root" />);
    });
    await settle();
    if (!container) throw new Error("the map was not rendered");
    return container;
}

function findButton(container: HTMLElement, text: string) {
    return [ ...container.querySelectorAll("button") ].find((button) => button.textContent?.trim() === text);
}

/** The map's data and the icon fonts resolve, then the state they set commits. */
async function settle() {
    for (let round = 0; round < 3; round++) {
        await act(async () => {});
    }
}
