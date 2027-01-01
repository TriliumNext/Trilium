import { styleTags } from "@lezer/highlight";

import { dataTags } from "../../tags/index.js";

export const dataHighlighting = styleTags({
    ClassNames: dataTags.className,
    DiagramName: dataTags.diagramName,
    Keyword: dataTags.keyword,
    LineComment: dataTags.lineComment,
    Metadata: dataTags.metadata,
    Orientation: dataTags.orientation,
    Paths: dataTags.path,
    Styles: dataTags.styles
});
