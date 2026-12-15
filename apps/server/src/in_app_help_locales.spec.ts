import becca from "@triliumnext/core/src/becca/becca.js";
import { load } from "@triliumnext/core/src/becca/becca_loader.js";
import { getContext } from "@triliumnext/core/src/services/context.js";
import { initInAppHelp } from "@triliumnext/core/src/services/in_app_help.js";
import { getSql } from "@triliumnext/core/src/services/sql/index.js";
import sqlInit, { initDemoArchive } from "@triliumnext/core/src/services/sql_init.js";
import { CoreApiTester } from "@triliumnext/core/src/test/api_tester.js";
import i18next from "i18next";
import { beforeAll, describe, expect, it } from "vitest";

import NodejsInAppHelpProvider from "./in_app_help_provider.js";
import { readDemoArchive, RESOURCE_DIR } from "./services/resource_dir.js";

describe("localized help from the shipped artifacts", () => {
    const provider = new NodejsInAppHelpProvider();

    beforeAll(() => {
        initInAppHelp(provider);
        getContext().init(() => load());
    });

    it("shares the English cache across unsupported locales", () => {
        for (const locale of [ "unknown", "zz-other", "de" ]) {
            expect(provider.getHelpHiddenSubtreeData(locale))
                .toBe(provider.getHelpHiddenSubtreeData("en"));
            expect(provider.getHelpContent(locale)).toBe(provider.getHelpContent("en"));
        }
    });

    it("switches a page to English and back without changing the active language", async () => {
        const api = CoreApiTester.build();
        const previous = i18next.language;
        try {
            await i18next.changeLanguage("ru");
            getContext().init(() => load());
            const id = "_help_BOCnjTMBCoxW";
            const url = `/api/notes/${id}/blob`;
            type Blob = { content: string; blobId: string; contentLength: number };
            const ru = await api.get<Blob>(url);
            const en = await api.get<Blob>(url, { query: { locale: "en" } });
            const back = await api.get<Blob>(url, { query: { locale: "" } });
            expect(ru.status).toBe(200);
            expect(en.status).toBe(200);
            expect(back.status).toBe(200);
            expect(ru.body.content).not.toBe("");
            expect(en.body.content).not.toBe("");
            expect(ru.body.blobId).not.toBe(en.body.blobId);
            expect(en.body.contentLength).toBe(en.body.content.length);
            expect(back.body.content).toBe(ru.body.content);
            expect(back.body.blobId).toBe(ru.body.blobId);
            expect(i18next.language).toBe("ru");
            const unknown = await api.get<Blob>(url, { query: { locale: "unknown" } });
            expect(unknown.body.content).toBe(en.body.content);
        } finally {
            await i18next.changeLanguage(previous);
            getContext().init(() => load());
        }
    });
});

// These cases re-create the in-memory fixture, so they run after the help checks.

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
        const children = becca.getNoteOrThrow("root").getChildNotes();
        expect(children.map(note => note.title)).toContain(title);
        await expect(sqlInit.createInitialDatabase(false, locale))
            .rejects.toThrow("DB is already initialized");
    });
});
