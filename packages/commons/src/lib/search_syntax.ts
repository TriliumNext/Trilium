/**
 * The property path a search query walks from a note: `note.title`, `note.parents.title`,
 * `~author.relations.son.title`. The segments are the ones `parseNoteProperty()` accepts.
 *
 * The search engine keeps the same property names in its own `PROP_MAPPING` tables; a spec in
 * `trilium-core` holds this list against what the engine actually accepts.
 */
export const SEARCH_NOTE_PATH = {
    /** Compared against a value, so an operator follows: `note.title = x`. */
    properties: [
        "noteId",
        "title",
        "type",
        "mime",
        "isProtected",
        "isArchived",
        "dateCreated",
        "dateModified",
        "utcDateCreated",
        "utcDateModified",
        "parentCount",
        "childrenCount",
        "attributeCount",
        "labelCount",
        "ownedLabelCount",
        "relationCount",
        "ownedRelationCount",
        "relationCountIncludingLinks",
        "ownedRelationCountIncludingLinks",
        "targetRelationCount",
        "targetRelationCountIncludingLinks",
        "contentSize",
        "contentAndAttachmentsSize",
        "contentAndAttachmentsAndRevisionsSize",
        "revisionCount"
    ],
    /** Matched against the note's text through a full-text expression rather than a property. */
    contentProperties: [ "content", "rawContent", "text" ],
    /** The search functions, called with their values in parentheses: `note.isEditedOn(TODAY)`. */
    functions: [ "isEditedOn", "hasReminderFor", "isDueOn" ],
    /** Step onto another note, so a further segment follows: `note.parents.title`. */
    traversals: [ "parents", "children", "ancestors", "links", "backlinks" ],
    /** Expect an attribute name next, which nothing can enumerate ahead of time. */
    attributeSegments: [ "labels", "relations" ]
} as const;

/** Every segment that can stand directly after a `.` in a property path. */
export const SEARCH_NOTE_PATH_SEGMENTS: readonly string[] = [
    ...SEARCH_NOTE_PATH.properties,
    ...SEARCH_NOTE_PATH.contentProperties,
    ...SEARCH_NOTE_PATH.functions,
    ...SEARCH_NOTE_PATH.traversals,
    ...SEARCH_NOTE_PATH.attributeSegments
];

/** Every comparison operator the grammar spells, in the order a reader meets them. */
export const SEARCH_OPERATORS: readonly string[] = [
    "=", "!=", "*=*", "=*", "*=", ">", ">=", "<", "<=", "%=", "~=", "~*"
];

/** A relation names a note; only a `.`, walking into a property of that note, continues it. */
export const NO_SEARCH_OPERATORS: ReadonlySet<string> = new Set();
/** `parseNoteProperty()` matches `note.text` and rejects every other operator outright. */
export const TEXT_SEARCH_OPERATORS: ReadonlySet<string> = new Set([ "*=*" ]);
/** `ALLOWED_OPERATORS` in `note_content_fulltext.ts`: content is matched, never ordered. */
export const CONTENT_SEARCH_OPERATORS: ReadonlySet<string> = new Set([
    "=", "!=", "*=*", "*=", "=*", "%=", "~=", "~*"
]);
/** `parseNoteProperty()` reads a function with its parentheses, and refuses every operator. */
export const FUNCTION_SEARCH_OPERATORS: ReadonlySet<string> = new Set();

/** The properties that take only some operators, by their name in lower case. */
const PROPERTY_OPERATORS = new Map<string, ReadonlySet<string>>([
    [ "text", TEXT_SEARCH_OPERATORS ],
    [ "content", CONTENT_SEARCH_OPERATORS ],
    [ "rawcontent", CONTENT_SEARCH_OPERATORS ],
    ...SEARCH_NOTE_PATH.functions.map((name): [ string, ReadonlySet<string> ] =>
        [ name.toLowerCase(), FUNCTION_SEARCH_OPERATORS ])
]);

/** What a path ends at, read as `parseNoteProperty()` reads it. */
export type SearchPathEnd =
    | { kind: "property"; name: string }
    | { kind: "label"; name: string }
    | { kind: "relation"; name: string };

/** The segments after which a path goes on. */
const PATH_STEPS: ReadonlySet<string> = new Set([
    ...SEARCH_NOTE_PATH.traversals, ...SEARCH_NOTE_PATH.attributeSegments
]);

/**
 * Reads a path from `note` or `~relation`, split at its dots. Steps and properties are read in any
 * case, and a property's name is given in lower case; the name of a label or a relation keeps its
 * case.
 */
export function readSearchPath(segments: readonly string[]): SearchPathEnd {
    if (segments[0].startsWith("~") && segments.length === 1) {
        return { kind: "relation", name: segments[0].slice(1) };
    }
    for (let index = 1; ; index++) {
        const segment = (segments[index] ?? "").toLowerCase();
        const isLast = index >= segments.length - 1;
        if (isLast || !PATH_STEPS.has(segment)) {
            return { kind: "property", name: segment };
        }
        if (segment === "labels") {
            return { kind: "label", name: segments[index + 1] };
        }
        if (segment === "relations") {
            if (index + 2 >= segments.length) {
                return { kind: "relation", name: segments[index + 1] };
            }
            // `relations.<name>`, after which the path goes on in the target.
            index++;
        }
    }
}

/** A function of the search, as the guide spells it. */
export type SearchFunctionName = (typeof SEARCH_NOTE_PATH.functions)[number];

/** The function that a path ends at, matched case-insensitively: `note.parents.isEditedOn`. */
export function readSearchFunction(segments: readonly string[]): SearchFunctionName | undefined {
    const end = readSearchPath(segments);
    if (end.kind !== "property") {
        return undefined;
    }
    return SEARCH_NOTE_PATH.functions.find((name) => name.toLowerCase() === end.name);
}

/**
 * The operators `operand` can be compared with, `undefined` standing for no restriction. Shared by
 * the completion, which offers only these, and the linter, which marks the ones outside them.
 *
 * `operand` is the attribute or property path as it is written: `#book`, `~author`, `note.text`.
 */
export function allowedSearchOperators(operand: string): ReadonlySet<string> | undefined {
    const end = readSearchPath(operand.split("."));
    if (end.kind === "label") {
        // The name after `labels.` is the user's own, and restricts no operator.
        return undefined;
    }
    if (end.kind === "relation") {
        return NO_SEARCH_OPERATORS;
    }
    return PROPERTY_OPERATORS.get(end.name);
}

/** A query with what `lex()` reads as quoted blanked out, so that its structure can be read. */
export interface BlankedSearchQuery {
    /** The query with every quoted character, its quotes and every escape replaced by a space. */
    bare: string;
    /** Whether a quote is still open at the end of the query. */
    isQuoteOpen: boolean;
    /** Where the first token of the expression part starts, or the length of the query. */
    expressionStart: number;
}

/** The characters that `isSymbolAnOperator()` of `lex()` counts as operators. */
const OPERATOR_CHARS: ReadonlySet<string> = new Set([
    "=", "*", ">", "<", "!", "-", "+", "%", ","
]);
const QUOTE_CHARS: ReadonlySet<string> = new Set([ "\"", "'", "`" ]);
/** The characters that `lex()` makes a token of their own in the expression part. */
const STRUCTURE_CHARS: ReadonlySet<string> = new Set([ "(", ")", ".", "," ]);
/** Brackets that open a word starting with an attribute or `note.`, which start an expression. */
const GROUP_START = /^\(+\s*(?:#|~|note\.)/i;
const WHITESPACE = /\s/;

/**
 * Reads a query by the rules of `lex()` in core, which the editor cannot call: a `\` escapes the
 * next character, a quote opens at the start of a word or after an operator character and only the
 * same quote closes it, and the full-text part ends where `lex()` ends it. A spec of `lex()` keeps
 * the two equal.
 */
export function blankSearchQuotes(query: string): BlankedSearchQuery {
    const bare = query.split("");
    let quote = "";
    // The word being read, as `lex()` builds `currentWord`, and where it starts.
    let word = "";
    let wordStart = 0;
    let expressionStart = query.length;
    const isFulltext = () => expressionStart === query.length;
    const append = (char: string, at: number) => {
        if (word === "") {
            wordStart = at;
        }
        word += char;
    };

    // `lex()` drops a leading `=`, the prefix of an exact match.
    const start = query.startsWith("=") && query.length > 1 && query[1] !== "="
        && !WHITESPACE.test(query[1]) ? 1 : 0;
    for (let at = start; at < query.length; at++) {
        const char = query[at];
        if (char === "\\" && at + 1 < query.length) {
            append(query[at + 1], at);
            bare[at] = " ";
            bare[at + 1] = " ";
            at++;
            continue;
        }
        if (quote === "" && QUOTE_CHARS.has(char) && (word === "" || isOperatorChar(word.at(-1)))) {
            quote = char;
            word = "";
            bare[at] = " ";
            continue;
        }
        if (quote !== "") {
            if (char === quote) {
                quote = "";
                word = "";
            } else {
                append(char, at);
            }
            bare[at] = " ";
            continue;
        }
        if (QUOTE_CHARS.has(char)) {
            append(char, at);
            continue;
        }

        const isNoteDot = word.toLowerCase() === "note" && char === "." && at + 1 < query.length;
        if (isFulltext() && isNoteDot) {
            expressionStart = wordStart;
        }
        if (isFulltext() && word === "" && char === "(" && GROUP_START.test(query.slice(at))) {
            expressionStart = at;
        }
        if (char === "#" || char === "~") {
            // In the full-text part, `#` and `~` start an attribute only at the start of a word.
            if (isFulltext() && word !== "") {
                append(char, at);
                continue;
            }
            if (isFulltext()) {
                expressionStart = at;
            }
            word = char;
            wordStart = at;
        } else if ((word === "#" || word === "~") && char === "!") {
            append(char, at);
        } else if (word === "~" && (char === "=" || char === "*")) {
            append(char, at);
        } else if (WHITESPACE.test(char)) {
            word = "";
        } else if (!isFulltext() && STRUCTURE_CHARS.has(char)) {
            word = "";
        } else if (!isFulltext() && word !== "#!" && word !== "~!"
            && isOperatorChar(word.at(-1)) !== isOperatorChar(char)) {
            word = char;
            wordStart = at;
        } else if (char !== ",") {
            append(char, at);
        }
    }

    return { bare: bare.join(""), isQuoteOpen: quote !== "", expressionStart };
}

function isOperatorChar(char: string | undefined) {
    return char !== undefined && OPERATOR_CHARS.has(char);
}
