import type { SyntaxTokenizer } from "@triliumnext/commons/src/lib/plugin_ui.js";
import { describe, expect, it } from "vitest";

import { tokenize } from "./plugin_frame_tokens.js";

/** Colors `key: value` lines, `%` comments, numbers and words, and keeps a state from one line to the next. */
const TOKENIZER: SyntaxTokenizer<{ inBlock: boolean }> = {
    startState: () => ({ inBlock: false }),
    token(stream, state) {
        if (stream.sol() && stream.match("[[")) {
            state.inBlock = true;
            return "bracket";
        }
        if (state.inBlock) {
            if (stream.match("]]")) {
                state.inBlock = false;
                return "bracket";
            }
            stream.next();
            return "string";
        }
        if (stream.eatSpace()) return null;
        if (stream.match("%")) {
            stream.skipToEnd();
            return "comment";
        }
        if (stream.sol() && stream.match(/^[A-Z]:/)) return "keyword";
        if (stream.match("TRUE", true, true)) return "atom";
        if (stream.eatWhile(/\d/)) return "number";
        if (stream.eat((char) => char === "|")) return stream.current() === "|" && stream.peek() === "|" ? "operator" : "punctuation";
        stream.eatWhile(/[a-z]/i);
        return null;
    }
};

describe("tokenize", () => {
    it("gives the offsets of each token in the document, line after line", () => {
        const text = "T: 12 true\n  % note\nab|x||";
        const ranges = tokenize(text, TOKENIZER);
        expect(ranges.map(({ from, to, style }) => [ text.slice(from, to), style ])).toEqual([
            [ "T:", "keyword" ], [ "12", "number" ], [ "true", "atom" ],
            [ "% note", "comment" ],
            [ "|", "punctuation" ], [ "|", "operator" ], [ "|", "punctuation" ]
        ]);
        // Offsets count the line breaks, which no token holds.
        expect(ranges[3]).toEqual({ from: 13, to: 19, style: "comment" });
    });

    it("keeps the state of the tokenizer across lines, and joins the tokens of one style", () => {
        const text = "[[ab\n\ncd]] 7";
        expect(tokenize(text, TOKENIZER).map(({ from, to, style }) => [ text.slice(from, to), style ])).toEqual([
            // The opening bracket, then the block as one range per line, as a range never spans a line break.
            [ "[[", "bracket" ], [ "ab", "string" ], [ "cd", "string" ], [ "]]", "bracket" ], [ "7", "number" ]
        ]);
    });

    it("gets past a tokenizer that reads nothing or fails to advance, and one without a state", () => {
        const stuck: SyntaxTokenizer = { token: () => "error" };
        expect(tokenize("ab\nc", stuck)).toEqual([ { from: 0, to: 2, style: "error" }, { from: 3, to: 4, style: "error" } ]);
        expect(tokenize("", stuck)).toEqual([]);

        const lookahead: SyntaxTokenizer = {
            token(stream) {
                // Looks without reading, then reads.
                if (stream.match(/^a/, false)) {
                    stream.next();
                    return "atom";
                }
                stream.skipToEnd();
                return null;
            }
        };
        expect(tokenize("ab", lookahead)).toEqual([ { from: 0, to: 1, style: "atom" } ]);
    });

    it("reads nothing past the end of a line, and matches only at the position of the stream", () => {
        const seen: unknown[] = [];
        tokenize("ab", {
            token(stream) {
                const lookahead = stream.match(/^a/, false);
                seen.push(stream.match("a", false), stream.pos, stream.match(/b/), Array.isArray(lookahead) && lookahead[0], stream.pos);
                stream.skipToEnd();
                seen.push(stream.next(), stream.peek(), stream.eat(() => true), stream.eat(/./), stream.eat("b"));
                return null;
            }
        });
        expect(seen).toEqual([ true, 0, null, "a", 0, undefined, undefined, undefined, undefined, undefined ]);
    });
});
