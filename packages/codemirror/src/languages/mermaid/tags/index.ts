import { Tag, tags as t } from "@lezer/highlight";

export const mermaidTags = {
    diagramName: Tag.define(t.keyword),
    frontMatterDelimiter: Tag.define(t.meta),
    directive: Tag.define(t.processingInstruction),
    lineComment: Tag.define(t.lineComment)
};

export const c4BetaTags = {
    arrow: Tag.define(t.operator),
    boolean: Tag.define(t.bool),
    brace: Tag.define(t.brace),
    color: Tag.define(t.color),
    diagramName: Tag.define(mermaidTags.diagramName),
    key: Tag.define(t.propertyName),
    keyword: Tag.define(t.keyword),
    lineComment: Tag.define(t.lineComment),
    name: Tag.define(t.variableName),
    number: Tag.define(t.number),
    orientation: Tag.define(t.modifier),
    punctuation: Tag.define(t.punctuation),
    string: Tag.define(t.string),
    tag: Tag.define(t.className),
    titleText: Tag.define(t.string),
    value: Tag.define(t.atom)
};

export const zenumlTags = {
    annotation: Tag.define(t.annotation),
    arrow: Tag.define(t.operator),
    blockComment: Tag.define(t.blockComment),
    boolean: Tag.define(t.bool),
    bracket: Tag.define(t.bracket),
    color: Tag.define(t.color),
    diagramName: Tag.define(mermaidTags.diagramName),
    divider: Tag.define(t.contentSeparator),
    keyword: Tag.define(t.keyword),
    lineComment: Tag.define(t.lineComment),
    messageText: Tag.define(t.string),
    name: Tag.define(t.variableName),
    number: Tag.define(t.number),
    punctuation: Tag.define(t.punctuation),
    stereotype: Tag.define(t.annotation),
    string: Tag.define(t.string)
};

export const yamlTags = {
    className: Tag.define(t.className),
    diagramName: Tag.define(mermaidTags.diagramName),
    keyword: Tag.define(t.keyword),
    lineComment: Tag.define(t.lineComment),
    metadata: Tag.define(t.meta),
    orientation: Tag.define(t.modifier),
    path: Tag.define(t.variableName),
    punctuation: Tag.define(t.punctuation),
    string: Tag.define(t.string)
};
