import { blockText, lineText } from "../line_text.js";
import { accBlockText, AccText, MessageText, TitleText } from "./parser.terms.js";

export const lineTexts = lineText(TitleText);
export const messageTexts = lineText(MessageText);
export const accText = lineText(AccText);
export const accBlock = blockText(accBlockText);
