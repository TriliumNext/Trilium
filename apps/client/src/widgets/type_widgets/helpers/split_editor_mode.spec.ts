import { describe, expect, it } from "vitest";

import { resolveDisplayMode } from "./split_editor_mode";

describe("resolveDisplayMode", () => {
    it("uses the #displayMode label when it names a valid mode, regardless of read-only", () => {
        expect(resolveDisplayMode("source", false)).toBe("source");
        expect(resolveDisplayMode("split", true)).toBe("split");
        expect(resolveDisplayMode("preview", false)).toBe("preview");
    });

    it("falls back to preview when read-only and split otherwise if the label is absent or invalid", () => {
        expect(resolveDisplayMode(undefined, true)).toBe("preview");
        expect(resolveDisplayMode(undefined, false)).toBe("split");
        expect(resolveDisplayMode(null, true)).toBe("preview");
        expect(resolveDisplayMode("", false)).toBe("split");
        expect(resolveDisplayMode("bogus", true)).toBe("preview");
    });
});
