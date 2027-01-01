import { describe, expect, it, vi } from "vitest";

import { LOCALES } from "./i18n.js";
import { createUseCustomTranslations, type ScriptTranslationsHost } from "./script_translations.js";

const FILES: Record<string, string> = {
    "en.json": JSON.stringify({
        greet: "Hello, {{name}}!",
        dialog: { title: "Settings" },
        items_one: "{{count}} item",
        items_other: "{{count}} items",
        greet_evening: "Good evening, {{name}}!",
        onlyEnglish: "Only in English"
    }),
    "ro.json": JSON.stringify({
        greet: "Salut, {{name}}!",
        dialog: { title: "Setări" },
        items_one: "{{count}} element",
        items_few: "{{count}} elemente",
        items_other: "{{count}} de elemente"
    }),
    "pt.json": JSON.stringify({ greet: "Olá, {{name}}!" }),
    "zh.json": JSON.stringify({ greet: "你好，{{name}}！" }),
    "broken.json": "{ greet: }",
    "list.json": "[]",
    "bom.json": `\u{FEFF}{ "greet": "Hallo, {{name}}!" }`
};

describe("createUseCustomTranslations", () => {
    it("translates as the app's t() does", () => {
        const t = setup("ro").useCustomTranslations({ en: "en.json", ro: "ro.json" });

        expect(t("greet", { name: "Ada" })).toBe("Salut, Ada!");
        expect(t("dialog.title")).toBe("Setări");
        // Romanian has three plural forms.
        expect([ 1, 2, 20 ].map((count) => t("items", { count })))
            .toEqual([ "1 element", "2 elemente", "20 de elemente" ]);
        // A key that the language lacks comes from the fallback, with the plural rules of its own.
        expect(t("onlyEnglish")).toBe("Only in English");
        // A context without a text of its own keeps the language, and takes the text without it.
        expect(t("greet", { name: "Ada", context: "evening" })).toBe("Salut, Ada!");
        // A key that no language has is returned, or the default.
        expect(t("missing.key")).toBe("missing.key");
        expect(t("missing.key", { defaultValue: "Hi {{name}}", name: "Ada" })).toBe("Hi Ada");
    });

    it("takes a missing key from the base language before the fallback", () => {
        const t = setup("pt").useCustomTranslations({
            "en": { a: "en a", b: "en b", c: "en c" },
            "pt": { a: "pt a", b: "pt b" },
            "pt-PT": { a: "PT a" }
        });
        expect([ t("a"), t("b"), t("c") ]).toEqual([ "PT a", "pt b", "en c" ]);
    });

    it("inserts values as they are, and reads no key from them", () => {
        const t = setup("en").useCustomTranslations({ en: "en.json" });

        expect(t("greet", { name: "Ada", context: "evening" })).toBe("Good evening, Ada!");
        expect(t("greet", { name: "A/B & <b>C</b>" })).toBe("Hello, A/B & <b>C</b>!");
        expect(t("greet", { name: "$t(dialog.title)" })).toBe("Hello, $t(dialog.title)!");
    });

    it("takes a key with a colon, and a sentence as a key", () => {
        const t = setup("de").useCustomTranslations({
            en: {}, de: { "time:now": "Zeit", "Save. Then close": "Speichern" }
        });
        expect([ "time:now", "Save. Then close", "status:none" ].map((key) => t(key)))
            .toEqual([ "Zeit", "Speichern", "status:none" ]);
    });

    it.each([
        // Trilium's ID, the languages of the script, the text
        [ "pt_br", { en: "en.json", pt: "pt.json" }, "Olá, Ada!" ],
        [ "pt_br", { en: "en.json", pt_br: "pt.json" }, "Olá, Ada!" ],
        [ "pt_br", { "en": "en.json", "pt-BR": "pt.json" }, "Olá, Ada!" ],
        [ "pt_br", { "en": "en.json", "PT-br": "pt.json" }, "Olá, Ada!" ],
        // Another region of the language is not taken, as in i18next.
        [ "pt", { "en": "en.json", "pt-BR": "pt.json" }, "Hello, Ada!" ],
        // Trilium's `pt` is the one of Portugal.
        [ "pt", { "en": "en.json", "pt-PT": "pt.json" }, "Olá, Ada!" ],
        [ "pt", { "en": "en.json", "pt-PT": "pt.json", "pt": "ro.json" }, "Olá, Ada!" ],
        [ "pt", { en: "en.json", pt: "pt.json" }, "Olá, Ada!" ],
        [ "pt_br", { "en": "en.json", "pt-PT": "pt.json" }, "Hello, Ada!" ],
        [ "cn", { en: "en.json", cn: "zh.json" }, "你好，Ada！" ],
        [ "cn", { "en": "en.json", "zh-CN": "zh.json" }, "你好，Ada！" ],
        [ "cn", { "en": "en.json", "zh-Hans": "zh.json" }, "你好，Ada！" ],
        [ "cn", { en: "en.json", zh: "zh.json" }, "你好，Ada！" ],
        [ "tw", { "en": "en.json", "zh-Hant": "zh.json" }, "你好，Ada！" ],
        [ "tw", { en: "en.json", TW: "zh.json" }, "你好，Ada！" ],
        [ "tw", { "en": "en.json", "zh-CN": "zh.json" }, "Hello, Ada!" ],
        [ "en-GB", { ro: "ro.json", en: "en.json" }, "Hello, Ada!" ],
        [ "en_rtl", { ro: "ro.json", en: "en.json" }, "Hello, Ada!" ],
        [ "ja", { en: "en.json", ro: "ro.json" }, "Hello, Ada!" ],
        // Only Chinese has files for a script.
        [ "de", { "en": "en.json", "de-Latn": "ro.json" }, "Hello, Ada!" ]
    ])("for %s, picks from %o: %s", (language, files, text) => {
        const t = setup(language).useCustomTranslations(files as Record<string, string>);
        expect(t("greet", { name: "Ada" })).toBe(text);
    });

    it("counts by the rules of the display language, also with the file of its base", () => {
        const items = { items_one: "{{count}} item", items_other: "{{count}} itens" };
        const count = (language: string, files: Record<string, object>) => {
            const { useCustomTranslations } = setup(language);
            return useCustomTranslations({ en: {}, ...files } as never)("items", { count: 0 });
        };
        expect(count("pt_br", { pt: items })).toBe("0 item");
        expect(count("pt", { pt: items })).toBe("0 itens");
        expect(count("pt", { "pt-PT": items })).toBe("0 itens");
        // Also if the region has a file of its own that lacks the text, or has it empty.
        expect(count("pt", { "pt-PT": { greet: "Olá" }, "pt": items })).toBe("0 itens");
        expect(count("pt", { "pt-PT": { items_one: "", items_other: "" }, "pt": items }))
            .toBe("0 itens");
        // The fallback keeps its own rules.
        expect(count("de", { en: { items_one: "one", items_other: "other" } })).toBe("other");
        expect(setup("pt").useCustomTranslations({ fr: items }, "fr")("items", { count: 0 }))
            .toBe("0 item");
    });

    it("takes a fallback with any tag", () => {
        for (const tag of [
            "pt-PT-x-0", "pt-PT-x-1", "pt-PT-x-2", "pt-PT", "pt", "pt-x-1", "en", "fil"
        ]) {
            const { useCustomTranslations } = setup("pt");
            const t = useCustomTranslations({ [tag]: { greet: "Fallback" } }, tag);
            expect(t("greet")).toBe("Fallback");
        }
        // With texts in the display language, only the missing ones come from it.
        const t = setup("pt").useCustomTranslations({
            "pt-PT": { a: "PT" }, "pt": { b: "pt" }, "pt-PT-x-1": { a: "x", b: "x", c: "Fallback" }
        }, "pt-PT-x-1");
        expect([ t("a"), t("b"), t("c") ]).toEqual([ "PT", "pt", "Fallback" ]);
    });

    it("finds each display language under its own ID", () => {
        for (const { id } of LOCALES.filter((locale) => !locale.contentOnly && !locale.devOnly)) {
            const t = setup(id).useCustomTranslations({ en: "en.json", [id]: { greet: id } });
            expect(t("greet")).toBe(id);
        }
    });

    it("reads only the files of the languages that count", () => {
        const { readFile, useCustomTranslations } = setup("pt_br");
        useCustomTranslations({ en: "en.json", ro: "ro.json", pt: "pt.json" });
        expect(readFile.mock.calls.flat().sort()).toEqual([ "en.json", "pt.json" ]);
    });

    it("takes the texts themselves, and any language as the fallback", () => {
        const { useCustomTranslations, readFile } = setup("de");
        const t = useCustomTranslations({ fr: { greet: "Bonjour" }, de: { bye: "Tschüss" } }, "fr");
        expect([ t("greet"), t("bye") ]).toEqual([ "Bonjour", "Tschüss" ]);
        expect(readFile).not.toHaveBeenCalled();
    });

    it("goes on without a file that cannot be used, unless it is the fallback", () => {
        const { warn, useCustomTranslations } = setup("de");

        for (const file of [ "broken.json", "list.json", "missing.json" ]) {
            const t = useCustomTranslations({ en: "en.json", de: file });
            expect(t("dialog.title")).toBe("Settings");
        }
        expect(warn.mock.calls.flat()).toEqual([
            expect.stringMatching(/^Translation file "broken\.json" is not valid JSON: /),
            "Translation file \"list.json\" is not a JSON object with texts.",
            "No file missing.json"
        ]);

        expect(() => useCustomTranslations({ en: "broken.json" })).toThrow("is not valid JSON");
        expect(() => useCustomTranslations({ en: "missing.json" })).toThrow("No file missing.json");
    });

    it("refuses a list without the fallback, and a wrong language code", () => {
        const { readFile, useCustomTranslations } = setup("de");

        // A script can compute a value, and get none.
        const none = undefined as unknown as string;
        for (const files of [ { de: "ro.json" }, { en: none }, { en: "" }, {} ]) {
            expect(() => useCustomTranslations(files as Record<string, string>))
                .toThrow("There are no texts for the fallback language \"en\".");
        }
        readFile.mockClear();
        expect(useCustomTranslations({ en: "en.json", de: none })("dialog.title")).toBe("Settings");
        expect(readFile.mock.calls).toEqual([ [ "en.json" ] ]);

        for (const code of [ "d", "german", "", "de DE" ]) {
            const message = `"${code}" is not a language code, such as "en" or "pt-BR".`;
            expect(() => useCustomTranslations({ en: "en.json", [code]: "ro.json" }))
                .toThrow(message);
            expect(() => useCustomTranslations({ en: "en.json" }, code)).toThrow(message);
        }
    });

    it("takes the last one of two spellings of a language, and reads no other", () => {
        const { readFile, useCustomTranslations } = setup("ro");
        const texts = { greet: "Texts" };
        for (const [ files, fallback, text ] of [
            [ { "cn": "missing.json", "zh-CN": texts }, "zh-CN", "Texts" ],
            [ { "cn": "missing.json", "zh-cn": texts }, "cn", "Texts" ],
            [ { en: "missing.json", EN: texts, RO: "broken.json", ro: texts }, "en", "Texts" ]
        ] as const) {
            expect(useCustomTranslations(files as never, fallback)("greet")).toBe(text);
        }
        expect(readFile).not.toHaveBeenCalled();
        expect(() => useCustomTranslations({ "zh-CN": texts, "cn": "missing.json" }, "cn"))
            .toThrow("No file missing.json");
    });

    it("reads a file with a byte order mark", () => {
        const t = setup("de").useCustomTranslations({ en: "en.json", de: "bom.json" });
        expect(t("greet", { name: "Ada" })).toBe("Hallo, Ada!");
    });

    it("returns the same t() for the same arguments, and reads the files once", () => {
        const { readFile, useCustomTranslations } = setup("en");
        const t = useCustomTranslations({ en: "en.json" });
        expect(useCustomTranslations({ en: "en.json" }, "en")).toBe(t);
        expect(readFile).toHaveBeenCalledTimes(1);
        expect(useCustomTranslations({ en: "ro.json" })).not.toBe(t);
    });
});

function setup(language: string) {
    const readFile = vi.fn<ScriptTranslationsHost["readFile"]>((name) => {
        if (!(name in FILES)) {
            throw new Error(`No file ${name}`);
        }
        return FILES[name];
    });
    const warn = vi.fn<ScriptTranslationsHost["warn"]>();
    const useCustomTranslations =
        createUseCustomTranslations({ getLanguage: () => language, readFile, warn });
    return { readFile, warn, useCustomTranslations };
}
