import { foldService, type StreamParser, type StringStream } from "@codemirror/language";

interface IniState {
    /** The part of the line that the next token is in. */
    part: "lineStart" | "key" | "valueStart" | "value";
    /** Whether the line ends with a backslash, so that the next line continues it if indented. */
    isContinued: boolean;
}

const SPACE = /\s+/y;
const SECTION = /\[[^\]]*\]*/y;
// A word of a key, with the spaces before the next one.
const KEY = /[^=:\s]+(?:\s+(?=[^=:\s]))?/y;
// A number is the whole value: only a comment can follow it.
const NUMBER = /[+-]?(?:0x[\da-f]+|\d+(?:\.\d+)?(?:e[+-]?\d+)?)(?=\s*$|\s+[;#])/iy;
const WORD = /\S+/y;
// The spaces before the next word of a value, unless that word starts a comment.
const GAP = /\s+(?=[^\s;#])/y;

/**
 * Highlights INI files with the tags of JSON, and of TypeScript for a comment and for a section,
 * which gets the tag of the name of a function declaration.
 */
export const ini: StreamParser<IniState> = {
    name: "ini",
    startState: () => ({ part: "lineStart", isContinued: false }),
    token(stream, state) {
        const isLineStart = stream.sol();
        const isSpace = eat(stream, SPACE);
        if (isLineStart) {
            state.part = state.isContinued && isSpace ? "value" : "lineStart";
            state.isContinued = false;
        }
        if (isSpace) return null;

        if (state.part === "lineStart") return readLineStart(stream, state);
        if (state.part === "key") return readKey(stream, state);
        return readValue(stream, state);
    },
    blankLine(state) {
        state.isContinued = false;
    },
    languageData: { commentTokens: { line: ";" } }
};

/** Folds a section, without the blank lines and the comments directly above the next one. */
export const foldSections = foldService.of(({ doc }, lineStart) => {
    const header = doc.lineAt(lineStart);
    let number = header.number;
    let previousLine = number > 1 ? doc.line(number - 1).text : "";
    if (number === doc.lines || !isHeader(header.text, previousLine)) return null;

    let lastLine = number;
    // The last line, without the comments directly above the line that is read next.
    let lastLineBeforeComments = number;
    previousLine = header.text;
    for (const line of doc.iterLines(number + 1)) {
        if (isHeader(line, previousLine)) {
            lastLine = lastLineBeforeComments;
            break;
        }
        number++;
        const text = line.trimStart();
        if (text) lastLine = number;
        if (!/^[;#]/.test(text)) lastLineBeforeComments = lastLine;
        previousLine = line;
    }
    return lastLine > header.number ? { from: header.to, to: doc.line(lastLine).to } : null;
});

function readLineStart(stream: StringStream, state: IniState) {
    if (eatComment(stream)) return "lineComment";

    if (stream.peek() === "[") {
        eat(stream, SECTION);
        state.part = "value";
        return "variableName.definition.function";
    }
    state.part = "key";
    return readKey(stream, state);
}

function readKey(stream: StringStream, state: IniState) {
    if (eat(stream, KEY)) return "propertyName";

    // Only a delimiter is left: KEY reads everything else.
    stream.next();
    state.part = "valueStart";
    return null;
}

function readValue(stream: StringStream, state: IniState) {
    const isStart = state.part === "valueStart";
    state.part = "value";
    if (isStart && eat(stream, NUMBER)) return "number";
    if (!isStart && eatComment(stream)) return "lineComment";

    // One word per call: `StreamLanguage` stops after 10,000 characters of a line, between calls.
    if (!eatQuoted(stream)) eat(stream, WORD);
    eat(stream, GAP);
    state.isContinued = stream.eol() && isEscaped(stream.string, stream.pos);
    return "string";
}

function eatComment(stream: StringStream) {
    const first = stream.peek();
    if (first !== ";" && first !== "#") return false;

    stream.skipToEnd();
    return true;
}

/** Moves `stream` past a quoted string, if one starts here and is closed on the line. */
function eatQuoted(stream: StringStream) {
    const quote = stream.peek();
    if (quote !== "\"" && quote !== "'") return false;

    let end = stream.pos;
    do {
        end = stream.string.indexOf(quote, end + 1);
    } while (isEscaped(stream.string, end));
    if (end < 0) return false;

    stream.pos = end + 1;
    return true;
}

/**
 * Moves `stream` past the text that `pattern`, a sticky expression, matches at its position.
 * `stream.match()` copies the rest of the line on each call.
 */
function eat(stream: StringStream, pattern: RegExp) {
    pattern.lastIndex = stream.pos;
    if (!pattern.test(stream.string)) return false;

    stream.pos = pattern.lastIndex;
    return true;
}

/** Whether `line` is a section header, and not an indented line that continues a value. */
function isHeader(line: string, previousLine: string) {
    if (!line.trimStart().startsWith("[")) return false;
    return line.startsWith("[") || !isEscaped(previousLine, previousLine.length);
}

/** Whether a backslash escapes what is at `position`, and is not escaped itself. */
function isEscaped(line: string, position: number) {
    let start = position;
    while (line[start - 1] === "\\") start--;
    return (position - start) % 2 === 1;
}
