import { describe, expect, it, vi } from "vitest";

import BNote from "./entities/bnote.js";
import BRevision from "./entities/brevision.js";
import entityConstructor from "./entity_constructor.js";

describe("entity_constructor.getEntityFromEntityName", () => {
    it("returns the matching entity class for known table names", () => {
        expect(entityConstructor.getEntityFromEntityName("notes")).toBe(BNote);
        expect(entityConstructor.getEntityFromEntityName("revisions")).toBe(BRevision);
    });

    it("throws for an unknown table name", () => {
        expect(() =>
            entityConstructor.getEntityFromEntityName("nonexistent" as "notes")
        ).toThrow();
    });

    // The modules import each other in a cycle, and `becca.js` first is how a bundle can enter it.
    it("knows every entity class when becca is the first module of the cycle to load", async () => {
        vi.resetModules();
        await import("./becca.js");
        const { default: reloaded } = await import("./entity_constructor.js");

        for (const [ entityName, primaryKeyName ] of [
            [ "attachments", "attachmentId" ],
            [ "attributes", "attributeId" ],
            [ "branches", "branchId" ],
            [ "notes", "noteId" ],
            [ "revisions", "revisionId" ]
        ]) {
            expect(reloaded.getEntityFromEntityName(entityName)?.primaryKeyName, entityName)
                .toBe(primaryKeyName);
        }
    });
});
