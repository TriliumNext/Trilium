import type { SyntaxTokenizer, SyntaxTokenStyle } from "@triliumnext/plugin-sdk";

interface AbcState {
    /** How the rest of the line is colored, on a line that starts with an information field. */
    field: SyntaxTokenStyle | null;
}

/** How the value of each information field is colored. A field not listed here is free text. */
const FIELD_STYLES: Record<string, SyntaxTokenStyle> = {
    X: "number",
    T: "header",
    K: "atom", L: "atom", M: "atom", Q: "atom", V: "atom", P: "atom", I: "atom", U: "atom", m: "atom"
};

/** Colors ABC notation: fields, comments, chord symbols, decorations, bar lines, pitches and durations. */
const ABC_HIGHLIGHT: SyntaxTokenizer<AbcState> = {
    startState: () => ({ field: null }),

    token(stream, state) {
        if (stream.sol()) {
            state.field = null;
            if (stream.match(/^%%.*/)) return "meta";

            // A letter and a colon start a field, unless a bar line follows, as in `d:|`.
            const field = stream.match(/^[A-Za-z+]:(?![|:\]])/);
            if (field && field !== true) {
                state.field = FIELD_STYLES[field[0][0]] ?? "string";
                return "keyword";
            }
        }

        if (stream.match(/^%.*/)) return "comment";
        if (state.field) {
            stream.match(/^[^%]+/);
            return state.field;
        }
        if (stream.eatSpace()) return null;

        // Chord symbols and annotations.
        if (stream.match(/^"(?:[^"\\]|\\.)*"?/)) return "string";
        // Decorations, by name and by shorthand.
        if (stream.match(/^![^!\s]*!/) || stream.match(/^\+[^+\s]+\+/) || stream.match(/^[~.HLMOPSTuv]/)) return "builtin";
        // Inline fields, such as `[K:G]`.
        if (stream.match(/^\[[A-Za-z]:[^\]]*\]?/)) return "keyword";
        // Bar lines and repeats with their ending numbers, then first and second endings.
        if (stream.match(/^(?::*\|[\]|:]*|\[\||::+)(?:[1-9][0-9,-]*)?/) || stream.match(/^\[[1-9][0-9,-]*/)) return "operator";
        // Tuplets.
        if (stream.match(/^\([2-9](?::[0-9]*){0,2}/)) return "number";
        // Chords, slurs and grace notes.
        if (stream.match(/^(?:\{\/?|[[\](){}])/)) return "bracket";
        // Accidentals.
        if (stream.match(/^(?:\^\^|__|[\^_=])/)) return "atom";
        // Pitches with their octave marks, then rests and spacers.
        if (stream.match(/^[A-Ga-g][,']*/)) return "variable";
        if (stream.match(/^[zxZX]/)) return "variable-2";
        // Note lengths.
        if (stream.match(/^(?:[0-9]+\/*[0-9]*|\/+[0-9]*)/)) return "number";
        // Ties and broken rhythm.
        if (stream.match(/^[-<>]+/)) return "operator";

        stream.next();
        return null;
    }
};

export default ABC_HIGHLIGHT;
