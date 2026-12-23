import { type Tag, tagHighlighter, tags } from "@lezer/highlight";

import { type PreviewTheme, toDeclarations } from "./preview_theme.js";

/**
 * The scopes of highlight.js, as selectors, and the tags of CodeMirror that color them: the first
 * one that a theme styles. A scope whose tags have no style keeps the color around it.
 */
const SCOPE_TAGS: readonly (readonly [ selector: string, tags: readonly Tag[] ])[] = [
    [ ".hljs-comment", [ tags.comment ] ],
    [ ".hljs-quote", [ tags.quote, tags.comment ] ],
    [ ".hljs-keyword, .hljs-template-tag", [ tags.keyword ] ],
    [ ".hljs-literal", [ tags.bool, tags.keyword ] ],
    [ ".hljs-number", [ tags.number ] ],
    [ ".hljs-symbol", [ tags.atom, tags.number ] ],
    [ ".hljs-string", [ tags.string ] ],
    [ ".hljs-char.escape_", [ tags.escape ] ],
    [ ".hljs-regexp", [ tags.regexp ] ],
    [ ".hljs-operator", [ tags.operator ] ],
    [ ".hljs-punctuation", [ tags.punctuation ] ],
    [ ".hljs-built_in", [ tags.standard(tags.variableName), tags.typeName ] ],
    [ ".hljs-type", [ tags.typeName ] ],
    [ ".hljs-title", [ tags.function(tags.variableName) ] ],
    [ ".hljs-title.class_", [ tags.className, tags.typeName ] ],
    [ ".hljs-variable, .hljs-template-variable", [ tags.variableName ] ],
    [ ".hljs-variable.constant_", [ tags.constant(tags.variableName) ] ],
    [ ".hljs-variable.language_", [ tags.self, tags.keyword ] ],
    [ ".hljs-property, .hljs-attribute", [ tags.propertyName ] ],
    [ ".hljs-attr", [ tags.attributeName ] ],
    [ ".hljs-tag", [ tags.angleBracket ] ],
    [ ".hljs-name, .hljs-selector-tag", [ tags.tagName ] ],
    [ ".hljs-selector-class, .hljs-selector-pseudo", [ tags.className, tags.tagName ] ],
    [ ".hljs-selector-id", [ tags.labelName, tags.className ] ],
    [ ".hljs-selector-attr", [ tags.attributeName ] ],
    [ ".hljs-meta", [ tags.meta, tags.keyword ] ],
    [ ".hljs-section", [ tags.heading ] ],
    [ ".hljs-bullet", [ tags.list, tags.keyword ] ],
    [ ".hljs-code", [ tags.monospace, tags.string ] ],
    [ ".hljs-emphasis", [ tags.emphasis ] ],
    [ ".hljs-strong", [ tags.strong ] ],
    [ ".hljs-link", [ tags.link, tags.url ] ],
    [ ".hljs-addition", [ tags.inserted, tags.string ] ],
    [ ".hljs-deletion", [ tags.deleted, tags.invalid ] ]
];

/**
 * Returns the CSS that colors code highlighted by highlight.js as `theme` colors it in CodeMirror.
 * The `--code-block-background-*` variable of the theme replaces its background, as in the code
 * blocks that CodeMirror shows.
 */
export function buildHighlightJsCss({ id, styles, colors }: PreviewTheme) {
    const highlighter = tagHighlighter(styles.map((style, index) => ({
        tag: style.tag,
        class: String(index)
    })));
    const { foreground, background } = colors;
    const declarations = [
        ...(foreground ? [ `color: ${foreground};` ] : []),
        ...(background
            ? [ `background: var(--code-block-background-${id}, ${background});` ]
            : [])
    ];
    // Outranks the colors that the stylesheets of the app give a `<pre>`.
    const rules = [ `.hljs, .ck-content pre.hljs { ${declarations.join(" ")} }` ];
    for (const [ selector, candidates ] of SCOPE_TAGS) {
        const index = candidates
            .map((tag) => highlighter.style([ tag ]))
            .find((match) => match !== null);
        if (index) {
            rules.push(`${selector} { ${toDeclarations(styles[Number(index)])} }`);
        }
    }
    if (foreground) {
        // The code in a template string.
        rules.push(`.hljs-subst { color: ${foreground}; }`);
    }
    return rules.join("\n");
}
