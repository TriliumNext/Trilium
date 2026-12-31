/** The counts of a text, as word processors show them. */
export interface TextStatistics {
    words: number;
    /** The characters as the reader sees them, with spaces and without line breaks. */
    characters: number;
    charactersWithoutSpaces: number;
}

/**
 * Chinese and Japanese characters, their punctuation and full-width forms. `Script_Extensions=Han`
 * is wrong here: it includes the middle dot of Catalan words such as "col·legi".
 */
const CJ = String.raw`\p{Script=Han}\u3001-\u312F\uFF01-\uFF9F\uFFE0-\uFFE6`;

/** What ends a word: spaces, dashes, and Chinese and Japanese characters, which are words. */
const SEPARATORS = String.raw`\s\u2013\u2014${CJ}`;

/** The first character of each word. The whole word can be too long for a regular expression. */
const WORD_START = new RegExp(`[${CJ}]|(?<![^${SEPARATORS}])[^${SEPARATORS}]`, "gu");

/** What is no word of its own: marks on Chinese and Japanese characters, invisible characters. */
const PART_OF_WORD = new RegExp(`(?<=[${CJ}])\\p{M}{1,1000}|\\p{DI}`, "gu");

/** The spaces, with the one that has no width. */
const SPACE = /[^\S\n]|\u200B/g;

/**
 * What can form one character with others: combining marks, joiners, signs that enclose numbers,
 * the parts of Hangul syllables and emoji. It includes all of `PART_OF_WORD`.
 */
const JOINING = String.raw`\p{M}\p{Cf}\p{DI}\u0D4E\u0E33\u0EB3\u1100-\u11FF\uA960-\uA97F`
    + String.raw`\uD7B0-\uD7FF\uFF9E\uFF9F\u{10000}-\u{10FFFF}`;

const HAS_JOINING = new RegExp(`[${JOINING}]`, "u");

/** Characters that do not join each other. The limit keeps the regular expression in its stack. */
const SEPARATE = new RegExp(`[^${JOINING}]{3,1000}`, "gu");

let graphemes: Intl.Segmenter | undefined;

/** Counts the words and the characters of `text`, as LibreOffice does. */
export function countText(text: string): TextStatistics {
    const lines = text.replace(/\r\n?/g, "\n");
    // Most texts have no joining characters, and then their length is the number of characters.
    const hasJoining = HAS_JOINING.test(lines);
    const characters = (hasJoining ? countCharacters(lines) : lines.length)
        - countMatches(lines, /\n/g);
    return {
        words: countMatches(hasJoining ? lines.replace(PART_OF_WORD, "") : lines, WORD_START),
        characters,
        charactersWithoutSpaces: characters - countMatches(lines, SPACE)
    };
}

/** Counts the `text` of a block in a text note. The editor saves an empty line as one space. */
export function countBlockText(text: string): TextStatistics {
    return countText(text.replace(/^[ \u00A0]$/gm, ""));
}

/** Counts a `text` selected in a block. Alone, one space is a part of a line, not an empty line. */
export function countSelectedText(text: string): TextStatistics {
    return text.includes("\n") ? countBlockText(text) : countText(text);
}

/** The counts of a whole text from those of its parts. */
export function addStatistics(parts: Iterable<TextStatistics>): TextStatistics {
    const total = { words: 0, characters: 0, charactersWithoutSpaces: 0 };
    for (const part of parts) {
        total.words += part.words;
        total.characters += part.characters;
        total.charactersWithoutSpaces += part.charactersWithoutSpaces;
    }
    return total;
}

/** The characters of `text` as the reader sees them, and its line breaks. */
function countCharacters(text: string) {
    // Finding characters is slow, so a line break replaces the middle of each separate stretch.
    let count = 0;
    const rest = text.replace(SEPARATE, (stretch) => {
        count += stretch.length - 3;
        return `${stretch[0]}\n${stretch.at(-1)}`;
    });

    graphemes ??= new Intl.Segmenter(undefined, { granularity: "grapheme" });
    for (const _character of graphemes.segment(rest)) {
        count++;
    }
    return count;
}

function countMatches(text: string, pattern: RegExp) {
    return text.match(pattern)?.length ?? 0;
}
