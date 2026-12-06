import { type EditorState, type Extension, RangeSetBuilder, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView } from "@codemirror/view";
import {
    blankSearchQuotes, readSearchPath
} from "@triliumnext/commons/src/lib/search_syntax.js";

/**
 * Highlighter for Trilium's search syntax, as entered in the `#searchString` of a saved search.
 *
 * It scans the query the way `lex()` does — left to right, one token at a time — but classifies
 * rather than parses: nothing here decides whether a query is valid, so a half-typed clause still
 * colours the part that is already there. Operators, quoting and the rule that `+`/`-` bind only
 * to digits follow the lexer, which is what keeps `today-30` three tokens rather than one word.
 *
 * Recognised tokens:
 *  - `#label` and `~relation`, either optionally negated with `!`
 *  - `note` and the dotted path after it or after a relation (`~author.relations.son.title`)
 *  - the comparison operators, including the fuzzy `~=` and `~*` that look like a relation prefix,
 *    and the arrows `->` and `→` of a range of dates
 *  - `and`, `or`, `not`, `orderBy`, `limit`, `asc`, `desc`
 *  - quoted operands, numbers, dates, months, times, and the smart date values `now`, `today`,
 *    `month` and `year`
 *
 * Words outside all of that are the full-text part of the query and stay unstyled.
 */

export type SearchTokenKind =
    | "label"
    | "relation"
    | "property"
    | "keyword"
    | "operator"
    | "string"
    | "literal"
    | "bracket";

export interface SearchToken {
    from: number;
    to: number;
    kind: SearchTokenKind;
}

const KEYWORDS = new Set([ "and", "or", "not", "orderby", "limit", "asc", "desc" ]);
/** Values `resolveConstantOperand()` turns into a date, optionally followed by `+`/`-` and a count. */
const DATE_VALUES = new Set([ "now", "today", "month", "year" ]);

/**
 * Characters that end an attribute name or a property-path segment. They are the structural ones
 * plus `+`/`-`, which `isSymbolAnOperator()` counts as operators and so splits a word on.
 */
const NAME = "[^\\s#~().,=<>*!%+\\-'\"`]";

const SPACE = /\s+/y;
// Runs to the matching quote, or to the end of the query while the closing quote is still missing.
const STRING = /(['"`])(?:\\[^]|(?!\1)[^])*(?:\1|$)/y;
const ESCAPE = /\\[^]/y;
const ATTRIBUTE = new RegExp(`([#~])!?${NAME}+`, "y");
// The segment is allowed to be empty so a trailing `note.` colours while it is being typed.
const PATH_SEGMENT = new RegExp(`\\.${NAME}*`, "y");
const NOTE_PREFIX = /note(?=\.)/iy;
const OPERATOR = /->|→|\*=\*|~=|~\*|!=|>=|<=|%=|\*=|=\*|[=><]|[+\-](?=\d)/y;
const BRACKET = /[()]/y;
// A date, a month and a time, not followed by a word character, `:` or a `-` other than an arrow's.
const DATE_LITERAL = /\d{4}-\d{2}-\d{2}(?:[Tt]\d{1,2}:\d{2})?(?![\w:]|-(?!>))/y;
const MONTH_LITERAL = /\d{4}-\d{2}(?![\w:]|-(?!>))/y;
const TIME_LITERAL = /\d{1,2}:\d{2}(?![\w:]|-(?!>))/y;
const NUMBER = /\d+(?:\.\d+)?/y;
/** Tried in this order, so a date is read before the numbers it starts with. */
const LITERALS = [ DATE_LITERAL, MONTH_LITERAL, TIME_LITERAL, NUMBER ];
const WORD = /[^\s#~().,=<>*!%+\-'"`]+/y;
// Matches text that ends at the start of a word, or after grouping `(`s that open one.
const WORD_START = /(?:^|\s)\(*$/;
/** The segment `reminder` with an arrow written right after it, in place of the operator. */
const REMINDER_SEGMENT = /\.reminder(?=→)/iy;
/** A word of a reminder comparison, which ends before `→` as `parseReminderRange()` splits. */
const REMINDER_WORD = /[^\s#~().,=<>*!%+\-'"`→]+/y;
const QUOTES = new Set([ "\"", "'", "`" ]);

/** Splits a search query into the tokens worth colouring, skipping over everything else. */
export function tokenizeSearchQuery(text: string): SearchToken[] {
    const tokens: SearchToken[] = [];
    // A quote that the lexer opens is blanked here; any other quote is a character of a word.
    const { bare } = blankSearchQuotes(text);
    let pos = 0;
    // Set by `note` and by a relation, both of which a dotted property path can follow.
    let inPath = false;
    // The segments of the path being read, from `note` or the relation on.
    let segments: string[] = [];
    // Set by a path that ends at `reminder`, until a keyword, an attribute, a path or a bracket.
    let inReminder = false;
    // Set by the first attribute or `note.`, which end the full-text part as they do in `lex()`.
    let fulltextEnded = false;

    const match = (pattern: RegExp) => {
        pattern.lastIndex = pos;
        return pattern.exec(text);
    };
    const take = (kind: SearchTokenKind, pattern: RegExp) => {
        tokens.push({ from: pos, to: pattern.lastIndex, kind });
        pos = pattern.lastIndex;
    };

    while (pos < text.length) {
        if (match(SPACE)) {
            pos = SPACE.lastIndex;
            continue;
        }

        if (inPath) {
            if (match(REMINDER_SEGMENT) && isReminderPath([ ...segments, "reminder" ])) {
                take("property", REMINDER_SEGMENT);
                inPath = false;
                inReminder = true;
                continue;
            }
            if (match(PATH_SEGMENT)) {
                segments.push(text.slice(pos + 1, PATH_SEGMENT.lastIndex));
                take("property", PATH_SEGMENT);
                inReminder = isReminderPath(segments);
                continue;
            }
            inPath = false;
        }

        if (QUOTES.has(text[pos]) && bare[pos] !== text[pos] && match(STRING)) {
            take("string", STRING);
            continue;
        }

        if (match(ESCAPE)) {
            // An escaped `#`, `~` or `note.` is full text, so it carries no colour of its own.
            pos = ESCAPE.lastIndex;
            continue;
        }

        const attribute = match(ATTRIBUTE);
        if (attribute && !fulltextEnded && !WORD_START.test(text.slice(0, pos))) {
            // Inside a full-text word, `#` and `~` are text: `c#`, `towers#book`.
            pos++;
            continue;
        }

        if (attribute) {
            const isLabel = attribute[1] === "#";
            segments = [ attribute[0] ];
            take(isLabel ? "label" : "relation", ATTRIBUTE);
            inPath = !isLabel;
            inReminder = false;
            fulltextEnded = true;
            continue;
        }

        if (match(NOTE_PREFIX)) {
            segments = [ "note" ];
            take("property", NOTE_PREFIX);
            inPath = true;
            inReminder = false;
            fulltextEnded = true;
            continue;
        }

        if (match(OPERATOR)) {
            take("operator", OPERATOR);
            continue;
        }

        if (match(BRACKET)) {
            take("bracket", BRACKET);
            inReminder = false;
            continue;
        }

        const literal = LITERALS.find((pattern) => match(pattern));
        if (literal) {
            take("literal", literal);
            continue;
        }

        const wordPattern = inReminder ? REMINDER_WORD : WORD;
        const word = match(wordPattern);
        if (word) {
            const lowerCased = word[0].toLowerCase();
            if (KEYWORDS.has(lowerCased)) {
                take("keyword", wordPattern);
                inReminder = false;
            } else if (DATE_VALUES.has(lowerCased)) {
                take("literal", wordPattern);
            } else {
                pos = wordPattern.lastIndex;
            }
            continue;
        }

        // A structural character carrying no meaning where it stands, such as a stray `.` or `,`.
        pos++;
    }

    return tokens;
}

/** Whether a path, from `note` or a relation on, ends at the property `reminder`. */
function isReminderPath(segments: string[]) {
    const end = readSearchPath(segments);
    return end.kind === "property" && end.name === "reminder";
}

const MARKS: Record<SearchTokenKind, Decoration> = {
    label: Decoration.mark({ class: "cm-search-label" }),
    relation: Decoration.mark({ class: "cm-search-relation" }),
    property: Decoration.mark({ class: "cm-search-property" }),
    keyword: Decoration.mark({ class: "cm-search-keyword" }),
    operator: Decoration.mark({ class: "cm-search-operator" }),
    string: Decoration.mark({ class: "cm-search-string" }),
    literal: Decoration.mark({ class: "cm-search-literal" }),
    bracket: Decoration.mark({ class: "cm-search-bracket" })
};

/**
 * The `!` of `#!fiction`, drawn apart from the attribute it negates so the one character that
 * inverts a clause is not read as part of the name. It is a decoration rather than a token of its
 * own: the linter reads the same stream and takes an attribute to be one token.
 */
const NEGATION_MARK = Decoration.mark({ class: "cm-search-negation" });

/**
 * The Next themes own the palette (`--search-*` in theme-next-light.css / theme-next-dark.css).
 * The fallbacks below are what the legacy themes — which don't define those variables — render
 * with, so they are mid-tones that hold up on a light and a dark background alike.
 */
export const searchHighlightTheme = EditorView.baseTheme({
    ".cm-search-label": { color: "var(--search-label-color, #539bf5)" },
    ".cm-search-relation": { color: "var(--search-relation-color, #8957e5)" },
    ".cm-search-negation": { color: "var(--search-negation-color, #e5534b)" },
    ".cm-search-property": { color: "var(--search-property-color, #268a8a)" },
    ".cm-search-keyword": { color: "var(--search-keyword-color, #bf3989)", fontWeight: "bold" },
    ".cm-search-operator": { color: "var(--search-operator-color, var(--muted-text-color))" },
    ".cm-search-string": { color: "var(--search-string-color, #2ea043)" },
    ".cm-search-literal": { color: "var(--search-literal-color, #d29922)" },
    ".cm-search-bracket": { color: "var(--search-bracket-color, var(--muted-text-color))" }
});

const searchHighlightField = StateField.define<DecorationSet>({
    create: (state) => buildSearchDecorations(state),
    update: (decorations, tr) => (tr.docChanged ? buildSearchDecorations(tr.state) : decorations),
    provide: (field) => EditorView.decorations.from(field)
});

/**
 * The extension to register on an editor holding a search query.
 *
 * The decorations live in a {@link StateField} rather than a view plugin so they paint the moment
 * the extension enters the configuration instead of only after the next edit — the same reason
 * `triliumLogHighlighter` uses one. A query is one short line, so every change rescans all of it.
 */
export const triliumSearchHighlighter: Extension = [ searchHighlightField, searchHighlightTheme ];

function buildSearchDecorations(state: EditorState): DecorationSet {
    const builder = new RangeSetBuilder<Decoration>();
    decorateSearchQuery(builder, state.doc.toString());
    return builder.finish();
}

/**
 * Adds the marks of the search query `text`, which starts at `offset` in the document, to
 * `builder`. The marks need {@link searchHighlightTheme} for their colors.
 */
export function decorateSearchQuery(
    builder: RangeSetBuilder<Decoration>, text: string, offset = 0
) {
    for (const token of tokenizeSearchQuery(text)) {
        const from = offset + token.from;
        const to = offset + token.to;

        if (ATTRIBUTE_KINDS.has(token.kind) && text[token.from + 1] === "!") {
            builder.add(from, from + 1, MARKS[token.kind]);
            builder.add(from + 1, from + 2, NEGATION_MARK);
            builder.add(from + 2, to, MARKS[token.kind]);
            continue;
        }

        builder.add(from, to, MARKS[token.kind]);
    }
}

/** The tokens spelled with a marker, which is the only place a `!` can negate. */
const ATTRIBUTE_KINDS: ReadonlySet<SearchTokenKind> = new Set([ "label", "relation" ]);
