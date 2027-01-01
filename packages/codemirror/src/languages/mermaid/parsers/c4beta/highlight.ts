import { styleTags } from "@lezer/highlight";

import { c4BetaTags } from "../../tags/index.js";

export const c4BetaHighlighting = styleTags({
    "Arrow": c4BetaTags.arrow,
    "Boolean": c4BetaTags.boolean,
    "Color": c4BetaTags.color,
    "DiagramName": c4BetaTags.diagramName,
    "Key": c4BetaTags.key,
    "Keyword": c4BetaTags.keyword,
    "LineComment": c4BetaTags.lineComment,
    "Name": c4BetaTags.name,
    "Orientation": c4BetaTags.orientation,
    "Step": c4BetaTags.number,
    "String": c4BetaTags.string,
    "Tag": c4BetaTags.tag,
    "TitleText AccText": c4BetaTags.titleText,
    "Value": c4BetaTags.value,
    "{ }": c4BetaTags.brace,
    ": ,": c4BetaTags.punctuation
});
