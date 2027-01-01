import {
    type EditorState, type Range, StateEffect, StateField, type TransactionSpec
} from "@codemirror/state";
import {
    Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate
} from "@codemirror/view";

/**
 * Selects from `anchor` to `head` as a part of the selection of the host, which covers the whole
 * editor, as that of a text note covers a code block. The editor shows only its part as selected.
 */
export function selectInHost(state: EditorState, anchor: number, head: number): TransactionSpec {
    const effects: StateEffect<unknown>[] = [ setInHostSelection.of(true) ];
    if (state.field(inHostSelection, false) === undefined) {
        effects.push(StateEffect.appendConfig.of(inHostSelection));
    }
    return { selection: { anchor, head }, effects };
}

/** Selects from `anchor` to `head` for the editor alone. */
export function selectOutsideHost(anchor: number, head: number): TransactionSpec {
    return { selection: { anchor, head }, effects: setInHostSelection.of(false) };
}

/** Whether the selection of the editor is a part of the selection of the host. */
export function isInHostSelection(state: EditorState) {
    return state.field(inHostSelection, false) ?? false;
}

const setInHostSelection = StateEffect.define<boolean>();

/** Marks the code outside the selection of the editor, where the browser draws that of the host. */
const unselectedCode = ViewPlugin.fromClass(class {
    decorations: DecorationSet;

    constructor(view: EditorView) {
        this.decorations = markUnselectedCode(view);
    }

    update(update: ViewUpdate) {
        if (update.docChanged || update.selectionSet || update.viewportChanged
            || isInHostSelection(update.startState) !== isInHostSelection(update.state)) {
            this.decorations = markUnselectedCode(update.view);
        }
    }
}, { decorations: (plugin) => plugin.decorations });

const theme = EditorView.baseTheme({
    ".cm-unselected::selection, .cm-unselected *::selection": {
        backgroundColor: "transparent !important"
    },
    "&.cm-in-host-selection .cm-gutters *::selection": {
        backgroundColor: "transparent !important"
    }
});

const inHostSelection = StateField.define<boolean>({
    create: () => false,
    update(isIncluded, transaction) {
        for (const effect of transaction.effects) {
            if (effect.is(setInHostSelection)) return effect.value;
        }
        return isIncluded;
    },
    provide: (field) => [
        unselectedCode,
        theme,
        EditorView.editorAttributes.from(field, (isIncluded): Record<string, string> =>
            isIncluded ? { class: "cm-in-host-selection" } : {})
    ]
});

const unselectedLine = Decoration.line({ class: "cm-unselected" });
const unselectedText = Decoration.mark({ class: "cm-unselected" });

function markUnselectedCode({ state, visibleRanges }: EditorView) {
    if (!isInHostSelection(state)) return Decoration.none;

    const { from, to } = state.selection.main;
    const marks: Range<Decoration>[] = [];
    for (const range of visibleRanges) {
        for (let position = range.from; position <= range.to;) {
            const line = state.doc.lineAt(position);
            if (line.to < from || line.from >= to) {
                marks.push(unselectedLine.range(line.from));
            } else {
                if (line.from < from) marks.push(unselectedText.range(line.from, from));
                if (line.to > to) marks.push(unselectedText.range(to, line.to));
            }
            position = line.to + 1;
        }
    }
    return Decoration.set(marks, true);
}
