import { createInstance, type Resource } from "i18next";

import { normalizeLocale, toDisplayLanguageTag } from "./i18n.js";
import type { ScriptTranslate, ScriptTranslationTexts } from "./script_api.js";

/** The content of a translation file, or the reason why the script does not get it. */
export type ScriptTranslationFile = string | { error: string };

/** The translation files that come with a frontend bundle, by note ID and name. */
export type ScriptTranslationFiles = Record<string, Record<string, ScriptTranslationFile>>;

/** The start of the name of a translation file that a relation points to: `rel:spanishTexts`. */
export const RELATION_FILE_PREFIX = "rel:";

export const DEFAULT_FALLBACK_LANGUAGE = "en";

/** What `api.useCustomTranslations()` needs from the API of a script note. */
export interface ScriptTranslationsHost {
    /** Returns the display language, as a locale ID. */
    getLanguage(): string;
    /** Returns the content of a translation file. Throws if the script note has no such file. */
    readFile(name: string): string;
    /** Logs why the script goes on without the file of a language. */
    warn(message: string): void;
}

/**
 * Creates `api.useCustomTranslations()` for a script note. The same arguments always return the
 * same `t()`, so a component can call it whenever it renders.
 */
export function createUseCustomTranslations(host: ScriptTranslationsHost) {
    const translators = new Map<string, ScriptTranslate>();

    return (
        files: Record<string, string | ScriptTranslationTexts>,
        fallbackLanguage = DEFAULT_FALLBACK_LANGUAGE
    ) => {
        const key = JSON.stringify([ files, fallbackLanguage ]);
        const translate = translators.get(key) ?? createTranslator(files, fallbackLanguage, host);
        translators.set(key, translate);
        return translate;
    };
}

/** The BCP 47 tag of a language as a script writes it: `pt-BR` for `pt_br`, `zh-CN` for `cn`. */
export function parseLanguage(language: string) {
    try {
        const [ tag ] = Intl.getCanonicalLocales(normalizeLocale(language.toLowerCase()));
        // `Intl` also accepts a longer word, such as `german`.
        if (/^[a-z]{2,3}(-|$)/.test(tag)) {
            return tag;
        }
    } catch {
        // `Intl` throws a RangeError for a text that is no language tag.
    }
    throw new Error(`"${language}" is not a language code, such as "en" or "pt-BR".`);
}

function createTranslator(
    files: Record<string, string | ScriptTranslationTexts>,
    fallbackLanguage: string,
    host: ScriptTranslationsHost
): ScriptTranslate {
    const fallback = parseLanguage(fallbackLanguage);
    const displayLanguages = getDisplayLanguages(host.getLanguage());

    // Two spellings of a language, such as `cn` and `zh-CN`, are one. The last one counts.
    const sources = new Map(Object.entries(files).map(([ language, source ]) =>
        [ parseLanguage(language), source ]));

    const texts = new Map<string, ScriptTranslationTexts>();
    for (const [ language, source ] of sources) {
        const isFallback = language === fallback;
        if (!source || !(isFallback || displayLanguages.includes(language))) {
            continue;
        }

        try {
            texts.set(language, readTexts(source, host));
        } catch (e) {
            if (isFallback) {
                throw e;
            }
            host.warn((e as Error).message);
        }
    }
    if (!texts.has(fallback)) {
        throw new Error(`There are no texts for the fallback language "${fallbackLanguage}".`);
    }

    // i18next takes the plural rules of the language that a text is stored under. For a user in
    // Portugal, the texts for `pt` are stored under `pt-PT-x-1`, which has the rules of `pt-PT`.
    const resources: Resource = {};
    for (const [ index, language ] of [ ...displayLanguages, fallback ].entries()) {
        const rules = index < displayLanguages.length ? displayLanguages[0] : fallback;
        resources[`${rules}-x-${index}`] = { translation: texts.get(language) ?? {} };
    }

    const [ lng, ...fallbackLng ] = Object.keys(resources);
    const instance = createInstance({
        lng,
        fallbackLng,
        load: "currentOnly",
        resources,
        // The texts have no namespaces, so a key can contain a colon.
        nsSeparator: false,
        interpolation: { escapeValue: false }
    });
    // With `resources`, the instance is ready when `init()` returns.
    void instance.init();
    return (key, options) => instance.t(key, { ...options });
}

/**
 * The languages that fit a display language, the best one first: `pt-BR` and `pt`. Chinese also has
 * its script: `zh-CN`, `zh-Hans` and `zh`.
 */
function getDisplayLanguages(localeId: string) {
    const tag = toDisplayLanguageTag(localeId);
    const { language, script } = new Intl.Locale(tag).maximize();
    return [ ...new Set([ tag, ...(language === "zh" ? [ `zh-${script}` ] : []), language ]) ];
}

/** The texts of a language: those that the script gives, or those in the file that it names. */
function readTexts(source: string | ScriptTranslationTexts, host: ScriptTranslationsHost) {
    if (typeof source !== "string") {
        return source;
    }

    // `JSON.parse()` refuses the byte order mark that some editors write.
    const content = host.readFile(source).replace(/^\u{FEFF}/u, "");
    let texts: unknown;
    try {
        texts = JSON.parse(content);
    } catch (e) {
        throw new Error(`Translation file "${source}" is not valid JSON: ${(e as Error).message}`);
    }
    if (!texts || typeof texts !== "object" || Array.isArray(texts)) {
        throw new Error(`Translation file "${source}" is not a JSON object with texts.`);
    }
    return texts as ScriptTranslationTexts;
}
