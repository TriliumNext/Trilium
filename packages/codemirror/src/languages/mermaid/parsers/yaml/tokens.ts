import { ExternalTokenizer, type InputStream } from "@lezer/lr";

import { blockText, lineText } from "../line_text.js";
import {
    accBlockText, accDescrKeyword, AccText, accTitleKeyword, classDefKeyword, classKeyword,
    directionKeyword, foldPath, styleKeyword, Styles, YamlBody
} from "./parser.terms.js";

const whitespace = [ 9, 10, 13, 32 ];

const KEYWORDS: Record<string, number> = {
    accTitle: accTitleKeyword,
    accDescr: accDescrKeyword,
    direction: directionKeyword,
    classDef: classDefKeyword,
    class: classKeyword,
    style: styleKeyword
};

const ACCESSIBILITY = /^(accTitle(?=[ \t]*:)|accDescr(?=[ \t]*[:{]))/;
/** A statement, unlike a YAML key of the same name, as in `style: bold`. */
const STATEMENT = /^(direction|classDef|class|style)(?=[ \t\r]*$|[ \t]*%%|[ \t]+[^ \t:#])/;
const FOLD_PATH = /^(?:[^\s@"{]|"(?:[^"\\]|\\.)*")+(?=@\{)/;

export const stylesText = lineText(Styles);
export const accText = lineText(AccText);
export const accBlock = blockText(accBlockText);

/** Reads the start of a statement, or else the document, to the end of the input. */
export const statementStart = new ExternalTokenizer((input) => {
    const isComment = input.next === 37 && input.peek(1) === 37;
    if (input.next === -1 || whitespace.includes(input.next) || isComment) return;

    const line = readLine(input);
    const keyword = (ACCESSIBILITY.exec(line) ?? STATEMENT.exec(line))?.[1];
    const path = FOLD_PATH.exec(line)?.[0];
    if (keyword) {
        input.acceptToken(KEYWORDS[keyword], keyword.length);
    } else if (path) {
        input.acceptToken(foldPath, path.length);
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
