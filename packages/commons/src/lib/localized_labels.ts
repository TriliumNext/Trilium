import BUILTIN_ATTRIBUTES from "./builtin_attributes.js";
import { LOCALES, normalizeLocale } from "./i18n.js";

/** The start of the name of a translation: `locale:ro:greeting` is the Romanian `greeting`. */
const TRANSLATION_PREFIX = "locale:";

/** The name of a translation: the prefix, the language and the name of the label. */
const TRANSLATION_NAME = /^locale:([^:]+):(.+)$/;

/** Prefixes that give a label another meaning, so that its value is not a text to translate. */
const RESERVED_PREFIXES = [ TRANSLATION_PREFIX, "label:", "relation:", "child:", "disabled:" ];

/** The IDs of the display languages, by the form that they have in a label name. */
const LOCALE_IDS_BY_SEGMENT = new Map(LOCALES
    .filter((locale) => !locale.contentOnly)
    .map((locale) => [ toNameSegment(locale.id), locale.id ]));

/** Whether a built-in label can have translations, by its name. */
const BUILTIN_LABELS = new Map<string, boolean>(BUILTIN_ATTRIBUTES
    .filter((attribute) => attribute.type === "label")
    .map((label) => [ label.name, "isLocalizable" in label && label.isLocalizable === true ]));

interface LabelLike {
    noteId: string;
    type: string;
    name: string;
    value: string;
}

/**
 * Returns the translation of `label` for a display language: the one for the language itself, or
 * else for its base language, such as `pt` for `pt_br`. A translation without a value is none, and
 * a label without a value has nothing to translate.
 *
 * @param attributes the attributes of the note that owns `label`. Those it inherits do not count.
 */
export function findTranslation<T extends LabelLike>(
    label: T, attributes: readonly T[], localeId: string | undefined
): T | undefined {
    if (!localeId || !label.value || label.type !== "label" || !isLocalizableLabel(label.name)
            || !attributes.some(({ name }) => name.startsWith(TRANSLATION_PREFIX))) {
        return undefined;
    }

    for (const id of new Set([ localeId, localeId.split(/[-_]/)[0] ])) {
        const name = getTranslationName(label.name, id);
        const translation = attributes.find((attribute) => attribute.name === name
            && attribute.type === "label" && attribute.noteId === label.noteId && attribute.value);
        if (translation) {
            return translation;
        }
    }
}

/** The name of the label that holds the translation of the label `name`. */
export function getTranslationName(name: string, localeId: string) {
    return `${TRANSLATION_PREFIX}${toNameSegment(localeId)}:${name}`;
}

/**
 * Splits the name of a translation, or returns `null` for the name of any other attribute. One such
 * is `locale:ro:color`, as `color` cannot have translations.
 */
export function parseTranslationName(attributeName: string) {
    const match = TRANSLATION_NAME.exec(attributeName);
    const localeId = match && LOCALE_IDS_BY_SEGMENT.get(match[1]);
    return localeId && isLocalizableLabel(match[2]) ? { localeId, name: match[2] } : null;
}

/** Whether `attributeName` is `name` or a translation of it, so that a change of it matters. */
export function isLabelOrTranslation(attributeName: string, name: string) {
    return attributeName === name || parseTranslationName(attributeName)?.name === name;
}

/**
 * Finds a display language by what a person has typed: its ID, such as `RO` or `en-gb`, or its
 * standard code, such as `zh-CN` for `cn`.
 */
export function findDisplayLocaleId(text: string) {
    const segment = toNameSegment(text).toLowerCase();
    for (const [ candidate, localeId ] of LOCALE_IDS_BY_SEGMENT) {
        // Trilium's `pt` is the Portuguese of Portugal.
        const standardCode = localeId === "pt" ? "pt-PT" : normalizeLocale(localeId);
        if (candidate.toLowerCase() === segment
                || toNameSegment(standardCode).toLowerCase() === segment) {
            return localeId;
        }
    }
}

/**
 * Whether the label can have translations. A built-in label opts in, as most of them are settings.
 * Any other label can have them.
 */
export function isLocalizableLabel(name: string) {
    return BUILTIN_LABELS.get(name)
        ?? (name !== "" && !RESERVED_PREFIXES.some((prefix) => name.startsWith(prefix)));
}

/** Attribute names cannot have a hyphen. */
function toNameSegment(localeId: string) {
    return localeId.replaceAll("-", "_");
}
