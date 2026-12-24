import type { MermaidMimeType, NoteMimeCount } from "@triliumnext/commons";
import { MIME_TYPES_DICT } from "@triliumnext/commons/src/lib/mime_type.js";
import { getMimeIcon, NOTE_TYPE_ICONS } from "@triliumnext/commons/src/lib/notes.js";
import { ALLOWED_NOTE_TYPES } from "@triliumnext/commons/src/lib/rows.js";
import {
    allowedSearchOperators, blankSearchQuotes, readSearchFunction, readSearchPath, SEARCH_NOTE_PATH,
    type SearchFunctionName, type SearchPathEnd
} from "@triliumnext/commons/src/lib/search_syntax.js";

import { t } from "../../services/i18n";
import server from "../../services/server";
import type { CommandEntry } from "../react/NoteAutocomplete";

/**
 * What can be completed at the cursor of a search string: what a pick replaces, from `from` up to
 * the cursor, and which list offers it.
 *
 * - `notes`: the notes an `@` picks, listed as the note autocomplete lists them.
 * - `attributes`: the label or relation names in the database, listed as the attribute panel lists them.
 * - `entries`: everything else the syntax offers, listed as the command palette lists its commands.
 */
export type SearchCompletion = { from: number; query: string } & (
    | { kind: "notes" }
    | { kind: "attributes"; type: "label" | "relation" }
    | {
        kind: "entries";
        /** Identifies the entries among the others offered at the same place. */
        key: string;
        entries(): SearchEntry[] | Promise<SearchEntry[]>;
        /** Opens the list with the best match highlighted, so that Enter takes it. */
        preselect: boolean;
    }
);

/** An entry of the syntax, and the text a pick inserts for it. */
export interface SearchEntry extends CommandEntry {
    insert: string;
}

/**
 * Offers Trilium's search syntax at the end of `before`, the text of the line up to the cursor: the
 * notes picked with `@`, the `note` object, the keywords, the property path that hangs off `note`
 * or off a relation, the comparison operators — whose spellings (`*=*`, `=*`, `~=`) are the part of
 * the syntax hardest to recall — the label and relation names in the database, and the values a
 * label or a property is compared against. `explicit` is set where the user asked with Ctrl-Space.
 * `query` is the whole query up to the cursor, which the lexer reads across lines.
 * Between the parentheses of a search function, it offers the dates for the value.
 */
export function searchCompletionAt(
    before: string, explicit: boolean, query = before
): SearchCompletion | null {
    const context = { before, pos: before.length, explicit };

    // Read before the rest: `@` is a name character to the lexer, so the branches below would answer
    // for one typed inside an attribute name, and the value branches for the query after it.
    const mention = matchBefore(context, NOTE_MENTION);
    if (mention) {
        const at = mention.from + mention.text.indexOf("@");

        return { kind: "notes", from: at, query: before.slice(at + 1) };
    }

    const path = matchBefore(context, PROPERTY_PATH);
    if (path) {
        return pathCompletion(path.text, context.pos, orderingPosition(context) !== "none");
    }

    // `~=` and `~*` reach the operators below instead: an attribute name cannot be spelled with
    // either character, so the pattern finds nothing ending at the cursor.
    const attribute = matchBefore(context, ATTRIBUTE_PREFIX);
    if (attribute) {
        const from = attribute.from + (attribute.text[1] === "!" ? 2 : 1);

        return { kind: "attributes", type: attribute.text[0] === "#" ? "label" : "relation", from, query: before.slice(from) };
    }

    // Between the parentheses of a search function, only its values can be completed.
    const call = callBefore(query);
    if (call) {
        const dates = callValues(call);
        return dates && !dates.typed.includes("\n")
            ? entries(context, dates.key, context.pos - dates.typed.length, dates.entries) : null;
    }

    // A path decides by what it ends at; a `#label` operand is read on its own.
    const comparison = comparisonBefore(query);
    const value = comparison ? comparisonValues(comparison) : labelValueBeingTyped(query);
    // A value that started on an earlier line cannot be replaced from this one.
    if (value && !value.typed.includes("\n")) {
        return entries(context, value.key, context.pos - value.typed.length, value.entries);
    }

    // An ordering names a key and sorts on it, comparing nothing.
    const ordering = orderingPosition(context);
    const operators = () => (ordering === "none" ? operatorEntries(context) : []);

    const operator = matchBefore(context, OPERATOR_PREFIX);
    if (operator) {
        return operators().length ? entries(context, "operators", operator.from, operators) : null;
    }

    // A plain word is most often a search term, so the keywords wait for Ctrl-Space.
    const word = matchBefore(context, WORD_PREFIX);
    if (word) {
        return explicit ? entries(context, `words:${ordering}`, word.from, () => wordEntries(ordering)) : null;
    }

    // Ctrl-Space on empty space asks for everything on offer.
    if (explicit) {
        return entries(context, `all:${ordering}`, context.pos, () => [ ...wordEntries(ordering), ...operators() ]);
    }

    return null;
}

/**
 * A note picked with `@`, which opens only where a value can stand — at the start, or after
 * whitespace, an opening bracket or an operator. `@` is a name character to the lexer, so one
 * typed inside an attribute name is left alone. A pick replaces the mention, so the spaces of a
 * title are part of it until an attribute, a bracket, a quote or a line break ends it.
 */
const NOTE_MENTION = /(?:^|[\s(=!*<>%~])@(?:[^\s#~()'"`@]| )*/;
/** The characters an operator is spelled with, so typing any of them starts offering them. */
const OPERATOR_PREFIX = /[=!*<>%~]+/;
const WORD_PREFIX = /[a-zA-Z]+/;
/** A name runs until whitespace or a structural character, as it does in the lexer. */
const SEGMENT = "[^\\s#~().,=<>*!%+\\-'\"`]";
/** The `note` object or a relation, followed by the dotted path walked from it. */
const PROPERTY_PATH = new RegExp(`(?:^|[\\s(])(?:note|~${SEGMENT}+)(?:\\.${SEGMENT}*)+`);
/** Matches once an `orderBy` has been opened anywhere before the cursor. */
const ORDER_BY_BEFORE = /orderby[^]*/i;
/** A `#label` or `~relation`, either optionally negated with `!`. */
const ATTRIBUTE_PREFIX = new RegExp(`[#~]!?${SEGMENT}*`);
/**
 * The attribute or property path an operator is being typed against. The operator characters are
 * matched along with it so the pattern ends at the cursor, and only the operand is captured.
 */
const COMPARISON_OPERAND = new RegExp(`((?:[#~]!?)?${SEGMENT}+(?:\\.${SEGMENT}+)*)\\s*[=!*<>%~]*`);
/**
 * A `#label` compared with an operator, and the text between that operator and the cursor. The
 * tail stops at the characters that open another clause, so in a query with several comparisons
 * the one being typed is the one that matches.
 */
const LABEL_COMPARISON = new RegExp(`#(${SEGMENT}+)\\s*[=!*<>%~]+([^#~()]*)$`);
/**
 * The last comparison along a path up to the cursor, read on the text with its quotes blanked: what
 * comes before it, its path, which starts a word, its operator, and its operand so far.
 */
const COMPARISON_BEFORE = new RegExp(
    // The lexer drops a `=` that starts the query, the prefix of an exact match.
    `^([^]*)(?:(?<![^\\s(])|(?<=^=))((?:note|~${SEGMENT}+)(?:\\.${SEGMENT}+)*)\\s*([=!*<>%~]+)`
        + "([^=#~()]*)$",
    "i"
);
/**
 * The last call of a search function up to the cursor, read on the text with its quotes blanked:
 * what comes before it, its path, which starts a word, and its values so far.
 */
const CALL_BEFORE = new RegExp(
    `^([^]*)(?:(?<![^\\s(])|(?<=^=))((?:note|~${SEGMENT}+)(?:\\.${SEGMENT}+)*)\\s*\\(([^#~()]*)$`,
    "i"
);
/** The arrows of a range of dates. */
const ARROW = /->|→/;
/** `orderBy` or `limit` as a word; right after an operator it is a value, after `.` a segment. */
const SORT_WORD = /(?<![^\s()]|[=!*<>%~.]\s*)(?:orderby|limit)(?![^\s()])/iy;
const QUOTES = [ "\"", "'", "`" ];
/** What the lexer reads as structure, so a value holding one of these only survives in quotes. */
const VALUE_NEEDS_QUOTES = /[\s"'`\\#~().=*<>!%+,-]/;
/**
 * Operands the parser reads as something other than the text they spell: `now`, `today`, `month`
 * and `year` resolve to a date, and `note` is rejected as a keyword. The lexer lowercases the
 * query, so the spelling does not matter.
 */
const RESERVED_VALUES = new Set([ "note", "now", "today", "month", "year" ]);

/** The text before the cursor, and whether the user asked with Ctrl-Space. */
interface Context {
    before: string;
    pos: number;
    explicit: boolean;
}

/** Where `expr` matches ending at the cursor, and what it matches there. */
function matchBefore({ before }: Context, expr: RegExp) {
    const match = new RegExp(`(?:${expr.source})$`, expr.flags).exec(before);

    return match ? { from: match.index, text: match[0] } : null;
}

function entries(context: Context, key: string, from: number, list: () => SearchEntry[] | Promise<SearchEntry[]>): SearchCompletion {
    return { kind: "entries", key, from, query: context.before.slice(from), entries: list, preselect: context.explicit };
}

/** The comparison along a path that the cursor is in, read as the lexer reads it. */
interface Comparison {
    /** The path as written, from `note` or a relation. */
    path: string;
    operator: string;
    /** What the path ends at, read as `parseNoteProperty()` reads it. */
    end: SearchPathEnd;
    /** The operand up to the cursor, as written. */
    operand: string;
    /** The operand with what the lexer reads as quoted blanked out, at the same length. */
    bareOperand: string;
}

/** The call of a search function that the cursor is in, read as the lexer reads it. */
interface FunctionCall {
    name: SearchFunctionName;
    /** The values up to the cursor, as written. */
    values: string;
    /** The values with what the lexer reads as quoted blanked out, at the same length. */
    bareValues: string;
}

/** A list of values and the part of a value typed so far, which a pick replaces. */
interface ValueBeingTyped {
    key: string;
    typed: string;
    quote: string;
    entries: () => SearchEntry[] | Promise<SearchEntry[]>;
}

/**
 * The last comparison along a path up to the cursor. It is a comparison only where the lexer reads
 * one: outside a quoted value, in the expression part and before the sort keys of the top level.
 */
function comparisonBefore(before: string): Comparison | null {
    const { bare, expressionStart } = blankSearchQuotes(before);
    const match = COMPARISON_BEFORE.exec(bare);
    if (!match) {
        return null;
    }
    // Before `expressionStart` the lexer reads full text, as in `not(note.type = te`; after the
    // sort start `parse()` reads sort keys, as in `orderBy note.type = te`.
    const pathStart = match[1].length;
    if (pathStart < expressionStart || pathStart > sortStart(before, bare, expressionStart)) {
        return null;
    }
    const [ , , path, operator, bareOperand ] = match;
    return {
        path,
        operator,
        end: readSearchPath(path.split(".")),
        operand: before.slice(before.length - bareOperand.length),
        bareOperand
    };
}

/**
 * The last call of a search function up to the cursor, whose bracket is still open. It is a call
 * only where the lexer reads one, as for `comparisonBefore()`.
 */
function callBefore(before: string): FunctionCall | null {
    const { bare, expressionStart } = blankSearchQuotes(before);
    const match = CALL_BEFORE.exec(bare);
    if (!match) {
        return null;
    }
    const pathStart = match[1].length;
    if (pathStart < expressionStart || pathStart > sortStart(before, bare, expressionStart)) {
        return null;
    }
    const [ , , path, bareValues ] = match;
    const name = readSearchFunction(path.split("."));
    return name
        ? { name, values: before.slice(before.length - bareValues.length), bareValues }
        : null;
}

/** Where the sort keys of the top level start, as `parse()` reads them, or the text's length. */
function sortStart(before: string, bare: string, expressionStart: number) {
    let depth = 0;
    for (let at = expressionStart; at < bare.length; at++) {
        // As `handleParens()`: a `)` closes a group only while one is open.
        if (bare[at] === "(") {
            depth++;
        } else if (bare[at] === ")" && depth > 0) {
            depth--;
        }
        // `bare` tells whether the word is quoted; `before` keeps a quoted value before it.
        SORT_WORD.lastIndex = at;
        if (depth === 0 && bare[at] !== " " && SORT_WORD.test(before)) {
            return at;
        }
    }
    return bare.length;
}

/** The values that the end of a path offers: a label's, a property's, or none for a relation. */
function comparisonValues(comparison: Comparison): ValueBeingTyped | null {
    const { path, operator, end, operand } = comparison;
    // Values follow only an operator that the path takes.
    if (allowedSearchOperators(path)?.has(operator) === false) {
        return null;
    }
    if (end.kind === "property") {
        return propertyValueBeingTyped(end.name, comparison);
    }
    const value = end.kind === "label" ? valueBeingTyped(operand) : null;
    if (!value) {
        return null;
    }
    const { name } = end;
    return { ...value, key: `values:${name}`, entries: () => labelValues(name, value.quote) };
}

/**
 * Reads the name of a `#label` and the part of its value typed so far out of the query before the
 * cursor, or `null` where the cursor is not in a value. Read on the text with its quotes blanked,
 * and only in the expression part, as the lexer reads it.
 */
function labelValueBeingTyped(query: string): ValueBeingTyped | null {
    const { bare, expressionStart } = blankSearchQuotes(query);
    const match = LABEL_COMPARISON.exec(bare);
    if (!match || match.index < expressionStart) {
        return null;
    }

    const [ , name, bareTail ] = match;
    const value = valueBeingTyped(query.slice(query.length - bareTail.length));

    if (!value) {
        return null;
    }
    return { ...value, key: `values:${name}`, entries: () => labelValues(name, value.quote) };
}

/**
 * The values that a note property is compared against, for a property with a closed set of
 * values. Returns `null` for the other properties, such as a title or a count.
 */
function propertyValueBeingTyped(property: string, comparison: Comparison): ValueBeingTyped | null {
    const fetched = FETCHED_PROPERTY_VALUES.get(property);
    const values = PROPERTY_VALUES.get(property);
    const value = (fetched || values) && valueBeingTyped(comparison.operand);
    if (!value) {
        return null;
    }
    const key = `property:${property}`;
    if (fetched) {
        return { ...value, key, entries: () => fetched(value.quote) };
    }
    if (!values) {
        return null;
    }

    const offered = toEntries(values(), value.quote);
    return offered.length ? { ...value, key, entries: () => offered } : null;
}

/**
 * The dates offered for the value of a search function: the start of a range of dates, or its end
 * after an arrow.
 */
function callValues({ name, values, bareValues }: FunctionCall): ValueBeingTyped | null {
    // Each function takes one value, so nothing is offered after a comma.
    const side = bareValues.includes(",") ? null : rangeSide(values, bareValues);
    if (!side) {
        return null;
    }
    // The dates are offered right after the bracket or an arrow, before a character is typed.
    const value = side.tail === "" ? { typed: "", quote: "" } : valueBeingTyped(side.tail);
    if (!value) {
        return null;
    }

    const dates = FUNCTION_DATES[name]().filter(({ label }) => !side.isEnd || !ARROW.test(label));
    const offered = toEntries(dates, value.quote);
    const key = side.isEnd ? `function:${name}:end` : `function:${name}`;
    return offered.length ? { ...value, key, entries: () => offered } : null;
}

/** The tail of a range of dates that values are offered for, and whether it is the end. */
function rangeSide(values: string, bareValues: string) {
    const unicode = bareValues.lastIndexOf("→");
    const ascii = bareValues.lastIndexOf("->");
    if (unicode < 0 && ascii < 0) {
        return { isEnd: false, tail: values };
    }
    // A range has one arrow, with a start before it.
    const arrowAt = Math.max(unicode, ascii);
    if (values.slice(0, arrowAt).trim() === "" || ARROW.test(bareValues.slice(0, arrowAt))) {
        return null;
    }
    return { isEnd: true, tail: values.slice(unicode > ascii ? unicode + 1 : ascii + 2) };
}

/**
 * The entries of a property's values. A quote the user opened is a value they are spelling out, so
 * the values that mean anything only bare are dropped. For a date that leaves nothing to offer.
 */
function toEntries(values: PropertyValue[], quote: string): SearchEntry[] {
    return values
        .filter(({ verbatim }) => !(verbatim && quote))
        .map(({ label, detail, icon, verbatim }) => ({
            id: label,
            title: label,
            description: detail,
            icon,
            insert: verbatim ? label : applyValue(label, quote)
        }));
}

/**
 * Reads the part of a value typed so far out of what stands between the operator and the cursor,
 * and answers nothing where the cursor no longer stands in that value.
 */
function valueBeingTyped(tail: string) {
    // An operator with nothing after it is still being typed, and the operators are the better offer.
    if (tail === "") {
        return null;
    }

    const rest = tail.trimStart();
    const quote = QUOTES.includes(rest.charAt(0)) ? rest.charAt(0) : "";
    const typed = rest.slice(quote.length);
    // A value ends at its closing quote, or at the whitespace after a bare one; past either the
    // cursor stands in whatever follows the comparison.
    const isFinished = quote ? typed.includes(quote) : /\s/.test(typed);

    return isFinished ? null : { typed, quote };
}

/**
 * The values each enumerable property holds, keyed lower-case as `PROP_MAPPING` is because the
 * lexer lowercases the query. The note types are the list the note row already uses, so a type added
 * there is offered here as well.
 */
const PROPERTY_VALUES = new Map<string, () => PropertyValue[]>([
    [ "type", () => ALLOWED_NOTE_TYPES.map((noteType) => ({ label: noteType, icon: noteTypeIcon(noteType) })) ],
    [ "isprotected", booleanValues ],
    [ "isarchived", booleanValues ],
    [ "datecreated", dateValues ],
    [ "datemodified", dateValues ],
    [ "utcdatecreated", dateValues ],
    [ "utcdatemodified", dateValues ]
]);

/**
 * The values of the properties that are looked up in the database, keyed as `PROPERTY_VALUES` is.
 * A lookup runs when the list opens, not on each keystroke.
 */
const FETCHED_PROPERTY_VALUES = new Map<string, (quote: string) => Promise<SearchEntry[]>>([
    [ "mime", mimeValues ]
]);

interface PropertyValue {
    label: string;
    detail?: string;
    icon: string;
    /** Inserted as it stands, the parser reading it as something other than the text it spells. */
    verbatim?: boolean;
}

function noteTypeIcon(noteType: string) {
    return (NOTE_TYPE_ICONS as Record<string, string>)[noteType] ?? "bx bx-note";
}

/**
 * The MIME types the user's notes carry, the most used first. A code language is shown with its
 * name and icon from `MIME_TYPES_DICT`, any other type with the icon `getMimeIcon()` gives it.
 */
async function mimeValues(quote: string): Promise<SearchEntry[]> {
    let mimes: NoteMimeCount[];
    try {
        mimes = await server.get<NoteMimeCount[]>("search/note-mimes");
    } catch {
        // A failed lookup offers no values, and the query is typed as usual.
        return [];
    }

    return mimes.map(({ mime }) => {
        const language = MIME_TYPES_DICT.find((definition) => definition.mime === mime);
        return {
            id: mime,
            title: mime,
            description: language?.title,
            icon: language ? (language.icon ?? NOTE_TYPE_ICONS.code) : mimeIcon(mime),
            insert: applyValue(mime, quote)
        };
    });
}

function mimeIcon(mime: string) {
    return MERMAID_MIMES.has(mime) ? NOTE_TYPE_ICONS.mermaid : getMimeIcon(mime);
}

const MERMAID_MIMES: ReadonlySet<string> = new Set<MermaidMimeType>([ "text/mermaid", "text/vnd.mermaid" ]);

function booleanValues(): PropertyValue[] {
    return [ { label: "true", icon: "bx bx-toggle-right" }, { label: "false", icon: "bx bx-toggle-left" } ];
}

/**
 * The dates `resolveConstantOperand` resolves. Nothing else in the app names them, so this is the
 * only place to find them. Each is offered with an offset as well, counted in the unit that date
 * steps in, so the form arrives as text to edit rather than as something to read and retype.
 */
function dateValues(): PropertyValue[] {
    return [
        { label: "now", detail: t("search_completion.date_now") },
        { label: "now-60", detail: t("search_completion.date_now_offset") },
        { label: "today", detail: t("search_completion.date_today") },
        { label: "today-30", detail: t("search_completion.date_today_offset") },
        { label: "month", detail: t("search_completion.date_month") },
        { label: "month-1", detail: t("search_completion.date_month_offset") },
        { label: "year", detail: t("search_completion.date_year") },
        { label: "year-1", detail: t("search_completion.date_year_offset") }
    ].map((value) => ({ ...value, icon: "bx bx-calendar", verbatim: true }));
}

/** The dates that each search function is called with. A range is offered for the start alone. */
const FUNCTION_DATES: Record<SearchFunctionName, () => PropertyValue[]> = {
    isEditedOn: editDates,
    hasReminderFor: reminderDates
};

/** The dates offered for `note.isEditedOn()`: the current ones and offsets into the past. */
function editDates(): PropertyValue[] {
    return [
        { label: "today", detail: t("search_completion.date_today") },
        { label: "today-1", detail: t("search_completion.date_today_offset") },
        { label: "today-6 -> today", detail: t("search_completion.reminder_range") },
        { label: "month", detail: t("search_completion.date_month") },
        { label: "month-1", detail: t("search_completion.date_month_offset") },
        { label: "year", detail: t("search_completion.date_year") },
        { label: "year-1", detail: t("search_completion.date_year_offset") }
    ].map((value) => ({ ...value, icon: "bx bx-calendar", verbatim: true }));
}

/** The dates offered for `note.hasReminderFor()`: the current ones and offsets into the future. */
function reminderDates(): PropertyValue[] {
    return [
        { label: "now", detail: t("search_completion.date_now") },
        { label: "today", detail: t("search_completion.date_today") },
        { label: "today+7", detail: t("search_completion.date_today_ahead") },
        { label: "today -> today+6", detail: t("search_completion.reminder_range") },
        { label: "month", detail: t("search_completion.date_month") },
        { label: "month+1", detail: t("search_completion.date_month_ahead") },
        { label: "year", detail: t("search_completion.date_year") }
    ].map((value) => ({ ...value, icon: "bx bx-calendar", verbatim: true }));
}

/**
 * The values `name` already holds across the database. Only labels reach here: a relation's value
 * is a note ID, and the endpoint behind this collects label values alone.
 */
async function labelValues(name: string, quote: string): Promise<SearchEntry[]> {
    let values: string[];
    try {
        values = await server.get<string[]>(`attribute-values/${encodeURIComponent(name)}`);
    } catch {
        // A failed lookup offers no values, and the query is typed as usual.
        return [];
    }

    return values.map((value) => ({ id: value, title: value, icon: "bx bx-purchase-tag-alt", insert: applyValue(value, quote) }));
}

/**
 * The text a value is inserted as: closing the quote the user opened, or adding a pair of them
 * around a value the parser would otherwise read as something else — one the lexer splits into
 * several tokens, or one spelled like a reserved operand.
 */
function applyValue(value: string, quote: string) {
    if (quote) {
        return escapeInQuotes(value, quote) + quote;
    }

    const needsQuotes = VALUE_NEEDS_QUOTES.test(value) || RESERVED_VALUES.has(value.toLowerCase());

    return needsQuotes ? `"${escapeInQuotes(value, "\"")}"` : value;
}

/** The lexer reads the character after a backslash literally, the quote and the backslash included. */
function escapeInQuotes(value: string, quote: string) {
    return value.replace(new RegExp(`[\\\\${quote}]`, "g"), "\\$&");
}

/**
 * Completes the segment being typed at the end of `path`. After `note.labels.` or
 * `note.relations.` that is an attribute name; after `note.title.` it is nothing at all, a
 * terminal property having nothing to walk onto.
 */
function pathCompletion(path: string, pos: number, sortKey: boolean): SearchCompletion | null {
    const segments = path.split(".");
    const typed = segments[segments.length - 1];
    const previous = segments[segments.length - 2];
    const beforeThat = segments[segments.length - 3];
    const from = pos - typed.length;

    if (previous === "labels" || previous === "relations") {
        return { kind: "attributes", type: previous === "labels" ? "label" : "relation", from, query: typed };
    }

    // A segment follows the root, a traversal, or the relation name reached through `relations`.
    const isAllowed = segments.length === 2
        || (SEARCH_NOTE_PATH.traversals as readonly string[]).includes(previous)
        || beforeThat === "relations";

    if (!isAllowed) {
        return null;
    }

    const key = sortKey ? "segments:sort" : "segments";
    return { kind: "entries", key, from, query: typed, entries: () => segmentEntries(sortKey), preselect: false };
}

/**
 * Everything spelled as a word: the `note` object and the keywords that join, order and cut down a
 * query. Built per request rather than once, so the entries read the catalogue after i18n has
 * loaded and follow a language switched while the app is running.
 */
function wordEntries(ordering: OrderingPosition): SearchEntry[] {
    // Both complete with what has to follow them: a bare `note`, or a `not` without its
    // parenthesised sub-expression, is never a clause on its own. The list then opens on that.
    const noteObject = entry("note", t("search_completion.note"), "bx bx-note", "note.");
    const limit = entry("limit", t("search_completion.keyword_limit"), "bx bx-list-ol");
    // The characters the whole syntax turns on, and the only part of it a reader cannot arrive at
    // by typing a word, so they lead. `ValueExtractor` rewrites either into a path, so a sort key
    // takes them too.
    const attributeMarkers = [
        entry("#", t("search_completion.label_marker"), "bx bx-hash"),
        entry("#!", t("search_completion.label_marker_negated"), "bx bx-hash"),
        entry("~", t("search_completion.relation_marker"), "bx bx-transfer"),
        entry("~!", t("search_completion.relation_marker_negated"), "bx bx-transfer")
    ];
    // A sort key names the value to order by, which a negated marker has none of: `ValueExtractor`
    // reads `#!foo` as a label named `!foo` and would quietly order by one no note carries.
    const sortKeyMarkers = attributeMarkers.filter(({ title }) => !title.endsWith("!"));

    if (ordering === "key") {
        return [ ...sortKeyMarkers, noteObject ];
    }

    if (ordering === "sorted") {
        return [
            entry("asc", t("order_by.asc"), "bx bx-sort-up"),
            entry("desc", t("order_by.desc"), "bx bx-sort-down"),
            limit
        ];
    }

    return [
        ...attributeMarkers,
        noteObject,
        entry("and", t("search_completion.keyword_and"), "bx bx-git-merge"),
        entry("or", t("search_completion.keyword_or"), "bx bx-git-merge"),
        entry("not", t("search_completion.keyword_not"), "bx bx-block", "not("),
        entry("orderBy", t("search_completion.keyword_order_by"), "bx bx-sort-alt-2"),
        limit
    ];
}

function entry(title: string, description: string | undefined, icon: string, insert = title): SearchEntry {
    return { id: title, title, description, icon, insert };
}

/**
 * Where the cursor stands in an `orderBy`, which decides what can follow it.
 * `parseOrderByAndLimit()` reads a property path, then an optional `asc` or `desc`, then either a
 * comma and another key or the `limit` that ends the query.
 */
type OrderingPosition = "none" | "key" | "sorted";

function orderingPosition(context: Context): OrderingPosition {
    const ordering = matchBefore(context, ORDER_BY_BEFORE);
    if (!ordering) {
        return "none";
    }

    // Each key is ordered on its own, so only what follows the last comma counts.
    const key = ordering.text.slice(ordering.text.lastIndexOf(",") + 1).replace(/^\s*orderby/i, "");
    // What is being typed is not a key yet, and says nothing about what can follow one.
    const written = key.replace(new RegExp(`${WORD_PREFIX.source}$`), "").trim();

    if (/(^|\s)limit(\s|$)/i.test(written)) {
        return "none";
    }

    return written ? "sorted" : "key";
}

/** The traversals `ValueExtractor.validate()` accepts in an `orderBy` key; it reads no content either. */
const SORT_KEY_TRAVERSALS: ReadonlySet<string> = new Set([ "parents", "children" ]);

function segmentEntries(sortKey: boolean): SearchEntry[] {
    const segments = sortKey
        ? [
            ...SEARCH_NOTE_PATH.properties,
            ...SEARCH_NOTE_PATH.traversals.filter((segment) => SORT_KEY_TRAVERSALS.has(segment)),
            ...SEARCH_NOTE_PATH.attributeSegments
        ]
        : Object.values(SEARCH_NOTE_PATH).flat();

    return segments.map((segment) => {
        const { icon, detail } = SEGMENTS[segment];
        // A function is inserted with its opening bracket, where the list of its dates opens.
        const insert = FUNCTION_SEGMENTS.has(segment) ? `${segment}(` : segment;
        return entry(segment, detail ? t(detail) : undefined, `bx ${icon}`, insert);
    });
}

const FUNCTION_SEGMENTS: ReadonlySet<string> = new Set(SEARCH_NOTE_PATH.functions);

type NotePathSegment = (typeof SEARCH_NOTE_PATH)[keyof typeof SEARCH_NOTE_PATH][number];

/**
 * The icon of each segment, and a gloss for the segments whose name does not already say what they
 * hold. Several glosses are the labels the order-by dropdown offers for the same properties, which
 * read the same way here. The label and relation segments carry the icons of `#` and `~`.
 */
const SEGMENTS: Record<NotePathSegment, { icon: string; detail?: string }> = {
    noteId: { icon: "bx-fingerprint" },
    title: { icon: "bx-heading" },
    type: { icon: "bx-category" },
    mime: { icon: "bx-code-alt" },
    isProtected: { icon: "bx-lock-alt" },
    isArchived: { icon: "bx-archive" },
    dateCreated: { icon: "bx-calendar" },
    dateModified: { icon: "bx-calendar" },
    utcDateCreated: { icon: "bx-calendar" },
    utcDateModified: { icon: "bx-calendar" },
    parentCount: { icon: "bx-sitemap", detail: "order_by.parent_count" },
    childrenCount: { icon: "bx-sitemap", detail: "order_by.children_count" },
    attributeCount: { icon: "bx-purchase-tag-alt", detail: "search_completion.property_attribute_count" },
    labelCount: { icon: "bx-hash", detail: "search_completion.property_label_count" },
    ownedLabelCount: { icon: "bx-hash", detail: "order_by.owned_label_count" },
    relationCount: { icon: "bx-transfer", detail: "search_completion.property_relation_count" },
    ownedRelationCount: { icon: "bx-transfer", detail: "order_by.owned_relation_count" },
    relationCountIncludingLinks: {
        icon: "bx-transfer",
        detail: "search_completion.property_relation_count_including_links"
    },
    ownedRelationCountIncludingLinks: {
        icon: "bx-transfer",
        detail: "search_completion.property_owned_relation_count_including_links"
    },
    targetRelationCount: { icon: "bx-transfer", detail: "order_by.target_relation_count" },
    targetRelationCountIncludingLinks: {
        icon: "bx-transfer",
        detail: "search_completion.property_target_relation_count_including_links"
    },
    contentSize: { icon: "bx-data", detail: "order_by.content_size" },
    contentAndAttachmentsSize: { icon: "bx-data", detail: "order_by.content_and_attachments_size" },
    contentAndAttachmentsAndRevisionsSize: {
        icon: "bx-data",
        detail: "order_by.content_and_attachments_and_revisions_size"
    },
    revisionCount: { icon: "bx-history", detail: "order_by.revision_count" },
    content: { icon: "bx-file", detail: "search_completion.property_content" },
    rawContent: { icon: "bx-code", detail: "search_completion.property_raw_content" },
    text: { icon: "bx-text", detail: "search_completion.property_text" },
    isEditedOn: { icon: "bx-calendar-edit", detail: "search_completion.function_is_edited_on" },
    hasReminderFor: { icon: "bx-alarm", detail: "search_completion.property_reminder" },
    parents: { icon: "bx-up-arrow-alt", detail: "search_completion.property_parents" },
    children: { icon: "bx-sitemap", detail: "search_completion.property_children" },
    ancestors: { icon: "bx-git-branch", detail: "search_completion.property_ancestors" },
    links: { icon: "bx-link", detail: "search_completion.property_links" },
    backlinks: { icon: "bx-link-alt", detail: "search_completion.property_backlinks" },
    labels: { icon: "bx-hash", detail: "search_completion.property_labels" },
    relations: { icon: "bx-transfer", detail: "search_completion.property_relations" }
};

/** The operators the operand standing before the cursor can be compared with. */
function operatorEntries(context: Context): SearchEntry[] {
    const allowed = allowedOperators(context);
    // The server refuses regular expressions from members.
    const isRegexAllowed = window.glob?.currentUser?.isAdmin !== false;

    return [
        entry("=", t("search_completion.operator_equal"), "bx bx-math"),
        entry("!=", t("search_completion.operator_not_equal"), "bx bx-math"),
        entry("*=*", t("search_completion.operator_contains"), "bx bx-math"),
        entry("=*", t("search_completion.operator_starts_with"), "bx bx-math"),
        entry("*=", t("search_completion.operator_ends_with"), "bx bx-math"),
        entry(">", t("search_completion.operator_greater_than"), "bx bx-math"),
        entry(">=", t("search_completion.operator_greater_or_equal"), "bx bx-math"),
        entry("<", t("search_completion.operator_less_than"), "bx bx-math"),
        entry("<=", t("search_completion.operator_less_or_equal"), "bx bx-math"),
        entry("%=", t("search_completion.operator_regex"), "bx bx-math"),
        entry("~=", t("search_completion.operator_fuzzy_equal"), "bx bx-math"),
        entry("~*", t("search_completion.operator_fuzzy_contains"), "bx bx-math")
    ].filter(({ title }) => (!allowed || allowed.has(title)) && (title !== "%=" || isRegexAllowed));
}

/**
 * What the operand restricts the comparison to, `undefined` standing for no restriction. Offering
 * more would build a query the parser rejects.
 */
function allowedOperators(context: Context): ReadonlySet<string> | undefined {
    const comparison = matchBefore(context, COMPARISON_OPERAND);
    const operand = comparison && COMPARISON_OPERAND.exec(comparison.text)?.[1];
    if (!operand) {
        return undefined;
    }

    return allowedSearchOperators(operand);
}
