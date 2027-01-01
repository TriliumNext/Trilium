import { styleTags } from "@lezer/highlight";

import { yamlTags } from "../../tags/index.js";

export const yamlHighlighting = styleTags({
    "ClassNames": yamlTags.className,
    "DiagramName": yamlTags.diagramName,
    "Keyword": yamlTags.keyword,
    "LineComment": yamlTags.lineComment,
    "Metadata": yamlTags.metadata,
    "Orientation": yamlTags.orientation,
    "Paths": yamlTags.path,
    "Styles AccText": yamlTags.string,
    ": { }": yamlTags.punctuation
});
