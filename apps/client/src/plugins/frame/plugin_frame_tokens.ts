/**
 * @module
 * Runs the `highlight` tokenizer of a sandboxed plugin over a document, in the frame. The code
 * editor is in the page, where the tokenizer must not run, so the frame sends back where each
 * token is and the page colors it. Part of the script of the frame (`plugin_frame.tsx`).
 */

import type { SyntaxTokenizer, SyntaxTokenStream } from "@triliumnext/commons/src/lib/plugin_ui.js";

/** A token of the document: its offsets, and the style names that the tokenizer gave it. */
export interface TokenRange {
    from: number;
    to: number;
    style: string;
}

/**
 * The tokens of `text`, in order. A run of tokens with one style is one range, and text without a
 * style has none.
 */
export function tokenize(text: string, tokenizer: SyntaxTokenizer): TokenRange[] {
    const ranges: TokenRange[] = [];
    const state = tokenizer.startState?.();
    let lineStart = 0;
    for (const line of text.split("\n")) {
        const stream = new TokenStream(line);
        while (!stream.eol()) {
            stream.start = stream.pos;
            const style = tokenizer.token(stream, state);
            // A tokenizer that reads nothing would never reach the end of the line.
            if (stream.pos <= stream.start) stream.pos = stream.start + 1;
            if (!style) continue;

            const from = lineStart + stream.start;
            const to = lineStart + stream.pos;
            const last = ranges.at(-1);
            if (last && last.to === from && last.style === style) last.to = to;
            else ranges.push({ from, to, style });
        }
        lineStart += line.length + 1;
    }
    return ranges;
}

/** One line of the document as a tokenizer reads it, with the behavior of the stream of CodeMirror. */
class TokenStream implements SyntaxTokenStream {
    pos = 0;
    /** Where the token that is being read starts. */
    start = 0;

    constructor(readonly string: string) {}

    sol() {
        return this.pos === 0;
    }

    eol() {
        return this.pos >= this.string.length;
    }

    peek() {
        return this.string.charAt(this.pos) || undefined;
    }

    next() {
        if (this.pos < this.string.length) return this.string.charAt(this.pos++);
    }

    eat(match: string | RegExp | ((char: string) => boolean)) {
        const char = this.string.charAt(this.pos);
        const isMatch = typeof match === "string" ? char === match
            : !!char && (match instanceof RegExp ? match.test(char) : match(char));
        if (isMatch) {
            this.pos++;
            return char;
        }
    }

    eatWhile(match: string | RegExp | ((char: string) => boolean)) {
        const start = this.pos;
        while (this.eat(match)) {
            // Each call moves past one character.
        }
        return this.pos > start;
    }

    eatSpace() {
        return this.eatWhile(/[\s ]/);
    }

    skipToEnd() {
        this.pos = this.string.length;
    }

    match(pattern: string | RegExp, consume?: boolean, caseInsensitive?: boolean) {
        if (typeof pattern === "string") {
            const cased = (text: string) => (caseInsensitive ? text.toLowerCase() : text);
            if (cased(this.string.slice(this.pos, this.pos + pattern.length)) !== cased(pattern)) return null;
            if (consume !== false) this.pos += pattern.length;
            return true;
        }

        const found = this.string.slice(this.pos).match(pattern);
        if (!found || (found.index ?? 0) > 0) return null;
        if (consume !== false) this.pos += found[0].length;
        return found;
    }

    current() {
        return this.string.slice(this.start, this.pos);
    }
}
