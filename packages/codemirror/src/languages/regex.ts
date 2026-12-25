import type { StreamParser } from "@codemirror/language";

interface RegexState {
    /** Whether the line is a literal, such as `/ab+c/i`. */
    isLiteral: boolean;
    /** The tokens of the open parentheses, up to 100. */
    parentheses: string[];
}

/**
 * The highlight tag and the pattern of each category. The first pattern that matches counts. The
 * tags are chosen by their colors: these differ in the most themes.
 */
const SYNTAX: [ token: string, pattern: RegExp ][] = [
    // Assertions
    [ "definitionKeyword", /^(?:[$^]|\\[ABZbz]|\(\?<?[!=])/ ],
    // Groups and alternatives
    [ "variableName.definition.function", /^(?:\(\?(?:<[$\p{ID_Continue}]+>|[-ims]*:)?|[()|])/u ],
    // Quantifiers
    [ "number", /^(?:[*+?]|\{\d+(?:,\d*)?\})\??/ ],
    // Backreferences
    [ "meta", /^\\(?:[1-9]\d*|k<[$\p{ID_Continue}]+>)/u ],
    // Character classes
    [ "className", /^(?:\.|\[|\\[DSWdsw]|\\[Pp]\{[\w=]+\})/ ],
    // Escaped characters
    [ "content", /^\\(?:x[\dA-Fa-f]{2}|u[\dA-Fa-f]{4}|u\{[\dA-Fa-f]+\}|c[A-Za-z]|.?)/u ]
];

/** A line from a slash to a slash and flags. A line that starts with two slashes is no literal. */
const LITERAL = /^\s*\/[^/].*\/[dgimsuvy]*\s*$/;

/** CodeMirror can stop before the end of a line that is longer than this. */
const MAX_LITERAL_LENGTH = 10_000;

/** Highlights regular expressions in the syntax that JavaScript has with the `u` flag. */
export const regex: StreamParser<RegexState> = {
    name: "regex",
    startState: () => ({ isLiteral: false, parentheses: [] }),
    token(stream, state) {
        if (stream.sol()) {
            const line = stream.string;
            // An escaped slash and a slash in a class do not end a literal.
            state.isLiteral = line.length <= MAX_LITERAL_LENGTH && LITERAL.test(line)
                && LITERAL.test(line.replace(/\\./g, "_").replace(/\[[^\]]*\]?/g, "_"));
            if (state.isLiteral && stream.match(/^\s*\//)) return "regexp";
        }
        if (state.isLiteral && stream.match(/^\/[dgimsuvy]*(?=\s*$)/)) return "regexp";

        const first = stream.peek();
        for (const [ token, pattern ] of SYNTAX) {
            if (!stream.match(pattern)) continue;

            // A class in brackets ends at its `]`, or with the line.
            while (first === "[" && !stream.eol() && !stream.eat("]")) {
                if (stream.next() === "\\") stream.next();
            }
            // The parser keeps many copies of the state, so its size needs a limit.
            if (first === "(") state.parentheses = [ ...state.parentheses.slice(-99), token ];
            // Bracket matching pairs only parentheses that have the same token.
            return first === ")" ? state.parentheses.pop() ?? token : token;
        }

        // Text: a character that no pattern in `SYNTAX` matches, and the word characters after it.
        stream.match(/^.\w*/s);
        return "string";
    }
};
