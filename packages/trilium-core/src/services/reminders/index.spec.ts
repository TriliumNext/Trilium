import { describe, expect, it } from "vitest";

import type { StoredAttributeRow } from "./hooks.js";
import { mergeServiceLabel } from "./index.js";

const SNOOZED = "k3Jd82LmQp0x 2026-12-14T09:00 snoozed 2026-12-13T07:00:00.000Z "
    + "2026-12-13T09:20:00Z 2026-12-13T07:20:04.512Z";
const DISMISSED = "k3Jd82LmQp0x 2026-12-14T09:00 dismissed 2026-12-13T07:00:00.000Z "
    + "2026-12-13T07:20:04.513Z";

describe("mergeServiceLabel", () => {
    it("lets a state win by the order of answers, and a record by its time", () => {
        expect(mergeServiceLabel(label("reminder:state", SNOOZED),
            label("reminder:state", DISMISSED))).toBe("incoming");
        expect(mergeServiceLabel(label("reminder:state", DISMISSED),
            label("reminder:state", SNOOZED))).toBe("local");
        expect(mergeServiceLabel(label("reminder:activated", "all 2026-12-04T11:00:00.000Z"),
            label("reminder:activated", "all 2026-12-04T10:00:00.000Z"))).toBe("local");
    });

    it("lets a value that counts win over one that does not", () => {
        expect(mergeServiceLabel(label("reminder:state", "forged"),
            label("reminder:state", SNOOZED))).toBe("incoming");
        expect(mergeServiceLabel(label("reminder:activated", "all 2026-12-04T10:00:00.000Z"),
            label("reminder:activated", ""))).toBe("local");
        const valueless = { ...label("reminder:state", ""), value: undefined };
        expect(mergeServiceLabel(valueless, label("reminder:state", SNOOZED))).toBe("incoming");
        expect(mergeServiceLabel(label("reminder:state", SNOOZED), valueless)).toBe("local");
    });

    it("leaves to the date rule two equal values, two that do not count, and other rows", () => {
        expect(mergeServiceLabel(label("reminder:state", SNOOZED),
            label("reminder:state", SNOOZED))).toBeNull();
        expect(mergeServiceLabel(label("reminder:state", "x"),
            label("reminder:state", "y"))).toBeNull();
        expect(mergeServiceLabel(label("reminder:mark", "a"), label("reminder:mark", "b")))
            .toBeNull();
        expect(mergeServiceLabel(label("reminder:state", SNOOZED),
            label("reminder:activated", "all 2026-12-04T10:00:00.000Z"))).toBeNull();
        expect(mergeServiceLabel({ ...label("reminder:state", SNOOZED), type: "relation" },
            label("reminder:state", DISMISSED))).toBeNull();
    });
});

function label(name: string, value: string): StoredAttributeRow {
    return { attributeId: "stateRow0001", noteId: "root", type: "label", name, value };
}
