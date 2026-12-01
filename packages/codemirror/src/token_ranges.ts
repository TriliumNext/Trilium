import { highlightingFor } from "@codemirror/language";
import { type EditorState, type Range, StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView } from "@codemirror/view";
import { type Tag, tags } from "@lezer/highlight";

/** A token of the document: its offsets, and one or more stream style names separated by spaces. */
export interface TokenRange {
    from: number;
    to: number;
    style: string;
}

/**
 * The tag of each style name that a stream tokenizer returns. These are the names and the tags
 * that `StreamLanguage` of CodeMirror pairs, so that tokens colored from ranges look the same as
 * tokens that a stream tokenizer colors in the editor.
 */
const STYLE_TAGS: Record<string, Tag> = {
    comment: tags.comment,
    string: tags.string,
    "string-2": tags.special(tags.string),
    number: tags.number,
    keyword: tags.keyword,
    atom: tags.atom,
    variable: tags.variableName,
    "variable-2": tags.special(tags.variableName),
    def: tags.definition(tags.variableName),
    type: tags.typeName,
    builtin: tags.standard(tags.variableName),
    operator: tags.operator,
    bracket: tags.bracket,
    punctuation: tags.punctuation,
    meta: tags.meta,
    tag: tags.tagName,
    attribute: tags.attributeName,
    property: tags.propertyName,
    qualifier: tags.modifier,
    header: tags.heading,
    link: tags.link,
    quote: tags.quote,
    error: tags.invalid
};

const setTokenRanges = StateEffect.define<TokenRange[]>();

/**
 * The tokens that {@link tokenRangesEffect} last gave, as decorations in the colors of the theme.
 * They move with the edits made since, so the text keeps its colors until the next tokens arrive.
 */
export const tokenRangeField = StateField.define<DecorationSet>({
    create: () => Decoration.none,
    update(decorations, transaction) {
        let updated = decorations.map(transaction.changes);
        // The classes are the ones of the theme, which a change of theme replaces.
        if (transaction.reconfigured) updated = buildDecorations(transaction.state, readRanges(updated));
        for (const effect of transaction.effects) {
            if (effect.is(setTokenRanges)) updated = buildDecorations(transaction.state, effect.value);
        }
        return updated;
    },
    provide: (field) => EditorView.decorations.from(field)
});

/** Colors the document by `ranges`, which replace the ones given before. */
export function tokenRangesEffect(ranges: TokenRange[]) {
    return setTokenRanges.of(ranges);
}

/** The ranges that `decorations` color, where they are now. */
export function readRanges(decorations: DecorationSet) {
    const ranges: TokenRange[] = [];
    const cursor = decorations.iter();
    while (cursor.value) {
        ranges.push({ from: cursor.from, to: cursor.to, style: cursor.value.spec.tokenStyle });
        cursor.next();
    }
    return ranges;
}

function buildDecorations(state: EditorState, ranges: TokenRange[]) {
    const { length } = state.doc;
    const marks: Range<Decoration>[] = [];
    for (const { from, to, style } of ranges) {
        // A range from outside the editor can be for a document that has changed since.
        if (!(from >= 0 && from < to && to <= length)) continue;
        const styleTags = style.split(" ").flatMap((name) => STYLE_TAGS[name] ?? []);
        const className = styleTags.length ? highlightingFor(state, styleTags) : null;
        marks.push(Decoration.mark({ class: className ?? undefined, tokenStyle: style }).range(from, to));
    }
    return Decoration.set(marks, true);
}
