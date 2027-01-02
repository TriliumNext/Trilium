"use strict";

import NoteSet from "../note_set.js";
import type SearchContext from "../search_context.js";

import Expression from "./expression.js";

/** Matches no notes; used when a search expression fails to parse so it cannot widen the query. */
class FalseExp extends Expression {
    execute(_inputNoteSet: NoteSet, _executionContext: {}, _searchContext: SearchContext): NoteSet {
        return new NoteSet();
    }
}

export default FalseExp;
