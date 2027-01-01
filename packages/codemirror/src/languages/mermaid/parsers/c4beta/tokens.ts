import { lineText } from "../line_text.js";
import { DiagramKind, TitleText } from "./parser.terms.js";

export const titleText = lineText(TitleText);
/** The kind after `c4-beta`, such as `container`, which is an element's kind on a later line. */
export const diagramKind = lineText(DiagramKind);
