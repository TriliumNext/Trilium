import { ExternalTokenizer, type InputStream } from "@lezer/lr";

import { lineText } from "../line_text.js";
import {
    classDefKeyword, classKeyword, directionKeyword, foldPath, JsonBody, styleKeyword, Styles,
    YamlBody
} from "./parser.terms.js";

const whitespace = [ 9, 10, 13, 32 ];

const KEYWORDS: Record<string, number> = {
    direction: directionKeyword,
    classDef: classDefKeyword,
    class: classKeyword,
    style: styleKeyword
};

export const stylesText = lineText(Styles);

/**
 * Reads the start of a statement, or else the document: one JSON value, or YAML to the end of the
 * input. YAML can start with a key named like a statement, as in `style: bold`.
 */
export const statementStart = new ExternalTokenizer((input, stack) => {
    const isComment = input.next === 37 && input.peek(1) === 37;
    if (input.next === -1 || whitespace.includes(input.next) || isComment) return;

    const line = readLine(input);
    const keyword = /^(direction|classDef|class|style)(?=[ \t\r]*$|[ \t]*%%|[ \t]+[^ \t:#])/
        .exec(line)?.[1];
    const path = /^(?:[^\s@"{]|"(?:[^"\\]|\\.)*")+(?=@\{)/.exec(line)?.[0];
    if (keyword) {
        input.acceptToken(KEYWORDS[keyword], keyword.length);
    } else if (path) {
        input.acceptToken(foldPath, path.length);
    } else if (stack.canShift(JsonBody)) {
        const isCollection = input.next === 123 || input.next === 91;
        input.acceptToken(JsonBody, isCollection ? collectionLength(input) : line.length);
    } else {
        let length = line.length;
        while (input.peek(length) !== -1) length++;
        input.acceptToken(YamlBody, length);
    }
});

/** The text from the stream position to the end of its line. */
function readLine(input: InputStream) {
    let line = "";
    for (let next = input.next; next !== 10 && next !== -1; next = input.peek(line.length)) {
        line += String.fromCharCode(next);
    }
    return line;
}

/**
 * The length of the JSON object or array at the stream position, up to its closing bracket, or to
 * the end of the input when it has none. Brackets in strings do not count.
 */
function collectionLength(input: InputStream) {
    let depth = 0;
    let inString = false;
    let length = 0;
    for (let next = input.next; next !== -1; next = input.peek(length)) {
        length++;
        if (inString && next === 92) {
            length++;
        } else if (next === 34) {
            inString = !inString;
        } else if (next === 10) {
            inString = false;
        } else if (!inString && (next === 123 || next === 91)) {
            depth++;
        } else if (!inString && (next === 125 || next === 93) && --depth === 0) {
            break;
        }
    }
    return length;
}
