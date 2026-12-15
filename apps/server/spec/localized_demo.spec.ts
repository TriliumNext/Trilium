import becca from "@triliumnext/core/src/becca/becca.js";
import { getContext } from "@triliumnext/core/src/services/context.js";
import { getSql } from "@triliumnext/core/src/services/sql/index.js";
import sqlInit, { initDemoArchive } from "@triliumnext/core/src/services/sql_init.js";
import { describe, expect, it } from "vitest";

import { readDemoArchive, RESOURCE_DIR } from "../src/services/resource_dir.js";

describe("first start with packaged demos", () => {
    it.each([
        [ "ru", "Главная", "Демонстрационная база Trilium" ],
        [ "zz-unknown", "root", "Trilium Demo" ],
        [ "en", "root", "Trilium Demo" ]
    ])("imports the %s demo onto the existing root", async (locale, root, title) => {
        initDemoArchive(async selected => readDemoArchive(RESOURCE_DIR, selected));
        const sql = getSql();
        sql.execute("UPDATE options SET value = 'false' WHERE name = 'initialized'");
        sql.execute("DELETE FROM options WHERE name = 'zoomFactor'");
        await getContext().init(() => sqlInit.createInitialDatabase(false, locale));
        expect(becca.getNoteOrThrow("root").title).toBe(root);
        expect(becca.getNoteOrThrow("root").getChildNotes().map(note => note.title)).toContain(title);
        await expect(sqlInit.createInitialDatabase(false, locale)).rejects.toThrow("DB is already initialized");
    });
});
