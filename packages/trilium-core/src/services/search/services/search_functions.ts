/**
 * @module
 *
 * The functions of the search: a name with its values in parentheses, as `note.isEditedOn(TODAY)`,
 * that is true or false for a note and is compared with nothing. Also the reading of the tokens
 * that the parser needs for one: the arguments between the parentheses, and whether a query calls
 * a function anywhere.
 */

import {
    DEFAULT_REMINDER_CLASS,
    REMINDER_CLASSES
} from "@triliumnext/commons/src/lib/reminders/classes.js";
import {
    readSearchPath,
    SEARCH_NOTE_PATH,
    SEARCH_OPERATORS,
    type SearchFunctionName
} from "@triliumnext/commons/src/lib/search_syntax.js";
import { t } from "i18next";

import DueDateComparisonExp from "../expressions/due_date_comparison.js";
import EditedOnExp from "../expressions/edited_on.js";
import type Expression from "../expressions/expression.js";
import ReminderComparisonExp, {
    type ReminderQueryState
} from "../expressions/reminder_comparison.js";
import type SearchContext from "../search_context.js";
import { type DateRange, parseDateRange } from "./date_range.js";
import type { TokenData, TokenStructure } from "./types.js";

export interface SearchFunction {
    /** The name as the guide spells it. */
    name: SearchFunctionName;
    /** An example call, for the error messages. */
    example: string;
    /** The expression of a call, or `null` after it reported what is wrong with the arguments. */
    build(call: SearchFunctionCall): Expression | null;
}

/** A call as the parser read it. */
export interface SearchFunctionCall {
    searchFunction: SearchFunction;
    /** The values in the order written. An omitted one, as the second of `a(1,,"x")`, is `null`. */
    args: (string | null)[];
    searchContext: SearchContext;
    /** What the calls of one query share: the clock and the reminders read so far. */
    reminders: ReminderQueryState;
}

/** The functions by their name in lower case, which is how `lex()` gives it. */
export const SEARCH_FUNCTIONS: ReadonlyMap<string, SearchFunction> = new Map(([
    { name: "isEditedOn", example: "note.isEditedOn(TODAY-1)", build: buildIsEditedOn },
    {
        name: "hasReminderFor",
        example: "note.hasReminderFor(TODAY -> TODAY+7)",
        build: buildHasReminderFor
    },
    { name: "isDueOn", example: "note.isDueOn(TODAY -> TODAY+7)", build: buildIsDueOn }
] satisfies SearchFunction[]).map((searchFunction): [ string, SearchFunction ] =>
    [ searchFunction.name.toLowerCase(), searchFunction ]));

/**
 * The arguments of a call, from the tokens between its parentheses: one for each side of an
 * unquoted comma, `null` for a side without a token, and none for empty parentheses. The tokens of
 * an argument are joined back: those whose indices touch go together, the others with one space.
 * `null` when the tokens contain parentheses.
 */
export function readFunctionArguments(group: TokenStructure): (string | null)[] | null {
    if (group.length === 0) {
        return [];
    }

    const args: (string | null)[] = [];
    let text: string | null = null;
    let previous: TokenData | null = null;
    for (const token of group) {
        if (Array.isArray(token)) {
            return null;
        }
        if (token.token === "," && !token.inQuotes) {
            args.push(text);
            text = null;
            previous = null;
            continue;
        }
        const touches = previous !== null && !previous.inQuotes && !token.inQuotes
            && previous.endIndex !== undefined && token.startIndex === previous.endIndex + 1;
        text = (text === null ? "" : text + (touches ? "" : " ")) + token.token;
        previous = token;
    }
    args.push(text);
    return args;
}

/**
 * Whether the tokens of a query's expression part contain a call of a function. The tokens are
 * read as `getExpression()` reads clauses: the segments, the operator and the value of a path or
 * of a label belong to its clause, and the top level's sort keys contain no clause.
 */
export function usesSearchFunction(tokens: TokenData[]) {
    let depth = 0;
    // The last token of the clause being read, whose tokens start no clause.
    let clauseEnd = -1;
    for (const [ index, { token } ] of tokens.entries()) {
        // As `handleParens()`: a `(` opens a group, and a `)` closes one only while one is open.
        if (token === "(") {
            depth++;
        } else if (token === ")" && depth > 0) {
            depth--;
        }
        if (index <= clauseEnd) {
            continue;
        }
        if (depth === 0 && SORT_START.has(token)) {
            return false;
        }
        if (isPathStart(token)) {
            const segments = readPath(tokens, index);
            if (reachesFunction(tokens, index, segments)) {
                return true;
            }
            const end = readSearchPath(segments);
            const pathEnd = index + 2 * (segments.length - 1);
            const takesOffset = end.kind === "label" || !TEXT_PROPERTIES.has(end.name);
            // A relation takes no operator, so one after it starts no value.
            clauseEnd = end.kind === "relation"
                ? pathEnd
                : readValueEnd(tokens, pathEnd, takesOffset);
        } else if (token.startsWith("#") && token.length > 1) {
            clauseEnd = readValueEnd(tokens, index, true);
        }
    }
    return false;
}

const OPERATORS: ReadonlySet<string> = new Set(SEARCH_OPERATORS);
/** The top level's sort keys and limit, which `parseOrderByAndLimit()` reads. */
const SORT_START = new Set([ "orderby", "limit" ]);
/** The keywords that `resolveConstantOperand()` reads with an offset. */
const DATE_KEYWORDS = new Set([ "now", "today", "month", "year" ]);
/** The properties whose value `parseNoteProperty()` takes as written, without an offset. */
const TEXT_PROPERTIES = new Set([ "content", "rawcontent", "text" ]);
const TRAVERSALS: ReadonlySet<string> = new Set(SEARCH_NOTE_PATH.traversals);

function buildIsEditedOn(call: SearchFunctionCall) {
    const range = readDates(call);
    return range && new EditedOnExp(range);
}

function buildHasReminderFor(call: SearchFunctionCall) {
    if (call.searchContext.noteFilter) {
        call.searchContext.addError(t("search.error.reminder-not-available"));
        return null;
    }
    const range = readDates(call);
    return range && new ReminderComparisonExp(range, call.reminders,
        { reminderClass: getClassOf(call).name });
}

function buildIsDueOn(call: SearchFunctionCall) {
    if (call.searchContext.noteFilter) {
        call.searchContext.addError(t("search.error.due-date-not-available"));
        return null;
    }
    const range = readDates(call);
    return range && new DueDateComparisonExp(range, call.reminders, getClassOf(call));
}

/** The class of reminders whose dates a function searches. */
function getClassOf({ searchFunction }: SearchFunctionCall) {
    /* v8 ignore next -- each function that takes dates belongs to a class */
    return REMINDER_CLASSES.find((reminderClass) =>
        reminderClass.searchFunction === searchFunction.name) ?? DEFAULT_REMINDER_CLASS;
}

/**
 * The one value of a function that takes a date or a range of dates, in every form that
 * `parseDateRange()` reads. `null` after it reported what is wrong with the arguments.
 */
function readDates(
    { searchFunction, args, searchContext, reminders }: SearchFunctionCall
): DateRange | null {
    const { name } = searchFunction;
    const [ first, second ] = args;
    if (args.length > 1) {
        // For two dates with a comma between them, the error shows the same dates as a range.
        const example = args.length === 2 && first && second
            ? `note.${name}(${first.toUpperCase()} -> ${second.toUpperCase()})`
            : searchFunction.example;
        searchContext.addError(t("search.error.function-one-date", { name, example }));
        return null;
    }
    if (!first?.trim()) {
        const { example } = searchFunction;
        searchContext.addError(t("search.error.function-date-missing", { name, example }));
        return null;
    }

    const parsed = parseDateRange(first, reminders.getClock());
    if ("fault" in parsed) {
        const value = first.toUpperCase();
        searchContext.addError(parsed.fault === "end-before-start"
            ? t("search.error.reminder-end-before-start", { value })
            : t("search.error.function-dates", { value, example: searchFunction.example }));
        return null;
    }
    return parsed.range;
}

/**
 * Whether the path that starts at `from` ends at a function, as `parseNoteProperty()` reads it: a
 * segment that names a function, or one with a `(` after it.
 */
function reachesFunction(tokens: TokenData[], from: number, segments: string[]) {
    for (let at = 1; at < segments.length; at++) {
        const segment = segments[at];
        if (SEARCH_FUNCTIONS.has(segment) || tokens[from + 2 * at + 1]?.token === "(") {
            return true;
        }
        if (segment === "relations") {
            // The name of the relation, after which the path goes on in its target.
            at++;
        } else if (!TRAVERSALS.has(segment)) {
            return false;
        }
    }
    return false;
}

/** The segments of the path that starts at `from`, as the lexer split them. */
function readPath(tokens: TokenData[], from: number) {
    const segments = [ tokens[from].token ];
    for (let at = from + 1; tokens[at]?.token === "." && tokens[at + 1] !== undefined; at += 2) {
        segments.push(tokens[at + 1].token);
    }
    return segments;
}

/**
 * The last token of the comparison whose left side ends at `last`: its operator and its value,
 * with the offset of a date keyword as `resolveConstantOperand()` reads it, or `last` without an
 * operator. An offset that starts a path is left to be read as a clause.
 */
function readValueEnd(tokens: TokenData[], last: number, takesOffset: boolean) {
    const value = tokens[last + 2];
    if (!value || !OPERATORS.has(tokens[last + 1].token)) {
        return last;
    }
    const sign = tokens[last + 3]?.token;
    const offset = tokens[last + 4];
    const hasOffset = takesOffset && !value.inQuotes && DATE_KEYWORDS.has(value.token)
        && (sign === "+" || sign === "-") && offset !== undefined && !isPathStart(offset.token);
    return hasOffset ? last + 4 : last + 2;
}

function isPathStart(token: string) {
    return token === "note" || token.startsWith("~");
}
