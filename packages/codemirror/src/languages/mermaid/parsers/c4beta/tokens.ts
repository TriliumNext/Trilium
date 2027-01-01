import { blockText, lineText } from "../line_text.js";
import { accBlockText, AccText, DiagramKind, TitleText } from "./parser.terms.js";

export const titleText = lineText(TitleText);
export const accText = lineText(AccText);
export const accBlock = blockText(accBlockText);

/** The kind after `c4-beta`, such as `container`, which is an element's kind on a later line. */
export const diagramKind = lineText(DiagramKind);
