import { describe, expect, it, vi } from "vitest";

const drawn = vi.hoisted(() => [] as { widgetMode: string; note: unknown }[]);
vi.mock("../note_map/NoteMap", () => ({
    default: (props: { widgetMode: string; note: unknown }) => {
        drawn.push(props);
        return null;
    }
}));

import { buildNote } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import NoteMap from "./NoteMap";
import type { TypeWidgetProps } from "./type_widget";

describe("Note map type widget", () => {
    it("draws the map of an ordinary note as the expanded card, and a map note as itself", () => {
        const note = buildNote({ title: "Note" });
        const modeIn = (noteContext: object | undefined) => {
            const props = { note, noteContext } as unknown as TypeWidgetProps;
            renderInto(<NoteMap {...props} />);
            return drawn.at(-1)?.widgetMode;
        };

        expect(modeIn({ viewScope: { viewMode: "note-map" } })).toBe("expanded");
        expect(modeIn({ viewScope: { viewMode: "default" } })).toBe("type");
        expect(modeIn(undefined)).toBe("type");
        expect(drawn.every((map) => map.note === note)).toBe(true);
    });
});
