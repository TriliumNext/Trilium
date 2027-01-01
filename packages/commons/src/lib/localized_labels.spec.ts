import { describe, expect, it } from "vitest";

import BUILTIN_ATTRIBUTES from "./builtin_attributes.js";
import { LOCALES, toLanguageTag } from "./i18n.js";
import {
    findDisplayLocaleId, findTranslation, getTranslationName, isLabelOrTranslation,
    isLocalizableLabel, parseTranslationName
} from "./localized_labels.js";

const DISPLAY_LOCALE_IDS = LOCALES.filter((locale) => !locale.contentOnly).map(({ id }) => id);

describe("names of translations", () => {
    it("has a valid name for each display language, which parses back", () => {
        for (const localeId of DISPLAY_LOCALE_IDS) {
            const name = getTranslationName("dialog:title", localeId);
            expect(name).toMatch(/^[\p{L}\p{N}_:]+$/u);
            expect(parseTranslationName(name)).toEqual({ localeId, name: "dialog:title" });
        }
        expect(getTranslationName("greeting", "en-GB")).toBe("locale:en_GB:greeting");
    });

    it("parses no other name", () => {
        const others = [
            "locale", "locale:", "locale:ro", "locale:ro:", "locale::a", "ro:a",
            // No display language: one for content only, an unknown one, and Chinese in general.
            "locale:he:a", "locale:xx:a", "locale:zh:a", "locale:RO:a",
            // Labels that cannot have translations.
            "locale:ro:color", "locale:ro:run", "locale:ro:label:status", "locale:ro:child:a",
            // A translation that a new child gets, and one that is off.
            "child:locale:ro:a", "disabled:locale:ro:a"
        ];
        for (const name of others) {
            expect(parseTranslationName(name), name).toBeNull();
        }
    });

    it("tells whether a name is a label or one of its translations", () => {
        expect(isLabelOrTranslation("a", "a")).toBe(true);
        expect(isLabelOrTranslation("locale:en_GB:a", "a")).toBe(true);
        expect(isLabelOrTranslation("locale:en_GB:a", "b")).toBe(false);
    });
});

describe("findDisplayLocaleId()", () => {
    it("finds a language by its ID or its standard code, whatever the letter case", () => {
        const found = [ "RO", "EN-gb", "en_GB", "pt-BR", "pt", "pt-PT", "zh-CN", "zh_tw" ]
            .map(findDisplayLocaleId);
        expect(found).toEqual([ "ro", "en-GB", "en-GB", "pt_br", "pt", "pt", "cn", "tw" ]);

        for (const id of DISPLAY_LOCALE_IDS.filter((localeId) => localeId !== "en_rtl")) {
            expect(findDisplayLocaleId(toLanguageTag(id)), id).toBe(id);
        }
    });

    it("finds no language for content only, and none for a language or a script in general", () => {
        for (const text of [ "", "xx", "he", "zh", "zh-Hans", "zh-Hant", "fr-CA", "en-US" ]) {
            expect(findDisplayLocaleId(text), text).toBeUndefined();
        }
    });
});

describe("findTranslation()", () => {
    const label = (name: string, value: string, noteId = "own") =>
        ({ noteId, type: "label", name, value });
    const greeting = label("greeting", "Hello");

    it("finds the one for the language, then the one for its base language", () => {
        const attributes = [
            greeting, label("locale:pt:greeting", "Olá"), label("locale:en:greeting", "Hi")
        ];
        const find = (localeId?: string) => findTranslation(greeting, attributes, localeId)?.value;

        expect([ find("pt"), find("pt_br"), find("en-GB") ]).toEqual([ "Olá", "Olá", "Hi" ]);
        expect([ find("de"), find(undefined) ]).toEqual([ undefined, undefined ]);

        attributes.push(label("locale:pt_br:greeting", "Oi"));
        expect([ find("pt"), find("pt_br") ]).toEqual([ "Olá", "Oi" ]);
    });

    it("needs a text in the label and in the translation", () => {
        const empty = label("locale:ro:greeting", "");
        expect(findTranslation(greeting, [ greeting, empty ], "ro")).toBeUndefined();

        const translation = label("locale:ro:greeting", "Salut");
        expect(findTranslation(greeting, [ greeting, empty, translation ], "ro")).toBe(translation);
        expect(findTranslation(label("greeting", ""), [ translation ], "ro")).toBeUndefined();
    });

    it("takes only a label of the note that owns the default", () => {
        const others = [
            label("locale:ro:greeting", "Bună", "parent"),
            { ...label("locale:ro:greeting", "noteId"), type: "relation" }
        ];
        expect(findTranslation(greeting, [ greeting, ...others ], "ro")).toBeUndefined();

        const relation = { ...greeting, type: "relation" };
        expect(findTranslation(relation, [ label("locale:ro:greeting", "Salut") ], "ro"))
            .toBeUndefined();
    });

    it("finds none for a label that Trilium reads as a setting", () => {
        const attributes = [ label("locale:ro:color", "blue") ];
        expect(findTranslation(label("color", "red"), attributes, "ro")).toBeUndefined();
    });
});

describe("isLocalizableLabel()", () => {
    it("allows the labels of users, and the built-in ones that opt in", () => {
        const allowed = [
            "greeting", "dialog:title", "locale", "executeTitle", "executeDescription",
            "snippetDescription"
        ];
        for (const name of allowed) {
            expect(isLocalizableLabel(name), name).toBe(true);
        }
        const refused = [
            "", "run", "color", "shareAlias", "annotatedAttachment", "label:a", "relation:a",
            "child:a", "disabled:run", "locale:ro:a"
        ];
        for (const name of refused) {
            expect(isLocalizableLabel(name), name).toBe(false);
        }
    });

    it("never allows a label that runs code", () => {
        const dangerous = BUILTIN_ATTRIBUTES
            .filter((attribute) => "isDangerous" in attribute && attribute.isDangerous);
        expect(dangerous.length).toBeGreaterThan(0);
        expect(dangerous.filter((attribute) => "isLocalizable" in attribute)).toEqual([]);
    });
});
