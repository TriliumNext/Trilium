import { lineText } from "../line_text.js";
import { MessageText, TitleText } from "./parser.terms.js";

export const lineTexts = lineText(TitleText);
export const messageTexts = lineText(MessageText);
