import { ExternalTokenizer } from "@lezer/lr";

const whitespace = [ 9, 13, 32 ];

/**
 * A tokenizer for the text after a keyword on the same line, such as a `title` or the styles of a
 * `classDef`. The text ends at a `%%` comment or the line's end, without the spaces around it. The
 * tokenizer leaves leading whitespace to the grammar's skip, then looks back for a newline after
 * the keyword.
 */
export function lineText(term: number) {
    return new ExternalTokenizer((input) => {
        if (whitespace.includes(input.next)) return;
        for (let offset = -1; [ ...whitespace, 10 ].includes(input.peek(offset)); offset--) {
            if (input.peek(offset) === 10) return;
        }

        let length = 0;
        let end = 0;
        for (let next = input.peek(0); next !== 10 && next !== -1; next = input.peek(++length)) {
            if (next === 37 && input.peek(length + 1) === 37) break;
            if (!whitespace.includes(next)) end = length + 1;
        }
        if (end > 0) input.acceptToken(term, end);
    });
}

/** A tokenizer for the text of an `accDescr { … }`, which can span lines, up to its `}`. */
export function blockText(term: number) {
    return new ExternalTokenizer((input) => {
        let length = 0;
        while (input.peek(length) !== 125 && input.peek(length) !== -1) length++;
        if (length > 0) input.acceptToken(term, length);
    });
}
