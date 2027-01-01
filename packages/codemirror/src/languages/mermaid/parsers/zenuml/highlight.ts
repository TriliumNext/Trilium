import { styleTags } from "@lezer/highlight";

import { zenumlTags } from "../../tags/index.js";

export const zenumlHighlighting = styleTags({
    "Annotation": zenumlTags.annotation,
    "Arrow": zenumlTags.arrow,
    "BlockComment": zenumlTags.blockComment,
    "Boolean": zenumlTags.boolean,
    "Color": zenumlTags.color,
    "DiagramName": zenumlTags.diagramName,
    "Divider": zenumlTags.divider,
    "Keyword": zenumlTags.keyword,
    "LineComment": zenumlTags.lineComment,
    "MessageText": zenumlTags.messageText,
    "Name": zenumlTags.name,
    "Number": zenumlTags.number,
    "Stereotype": zenumlTags.stereotype,
    "String TitleText AccText": zenumlTags.string,
    "( ) { }": zenumlTags.bracket,
    "Symbol :": zenumlTags.punctuation
});
