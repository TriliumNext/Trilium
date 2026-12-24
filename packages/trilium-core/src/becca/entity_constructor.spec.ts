import { describe, expect, it, vi } from "vitest";

import BNote from "./entities/bnote.js";
import BRevision from "./entities/brevision.js";
import entityConstructor from "./entity_constructor.js";

describe("entity_constructor.getEntityFromEntityName", () => {
    it("returns the matching entity class for known table names", () => {
        expect(entityConstructor.getEntityFromEntityName("notes")).toBe(BNote);
        expect(entityConstructor.getEntityFromEntityName("revisions")).toBe(BRevision);
    });

    it("knows every class whichever module of the import cycle loads first", async () => {
        const firstModules = [
            () => import("./entities/bnote.js"), () => import("./entities/battribute.js"),
            () => import("./entities/bbranch.js"), () => import("../services/notes.js")
        ];
        for (const [ index, loadFirst ] of firstModules.entries()) {
            vi.resetModules();
            await loadFirst();
            const { default: { getEntityFromEntityName } } = await import("./entity_constructor.js");
            for (const entityName of [ "attachments", "attributes", "blobs", "branches", "notes", "options", "revisions" ]) {
                expect(getEntityFromEntityName(entityName)?.entityName, `${index} ${entityName}`).toBe(entityName);
            }
        }
    });

    it("throws for an unknown table name", () => {
        expect(() =>
            entityConstructor.getEntityFromEntityName("nonexistent" as "notes")
        ).toThrow();
    });
});
