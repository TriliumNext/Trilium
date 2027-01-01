import {
    type AttributeType, isReminderGrantLabel, isReminderServiceLabel, type TaskData
} from "@triliumnext/commons";
import { demoteHeadings } from "@triliumnext/commons/src/lib/markdown_renderer.js";

import { startsForeignScript } from "../../becca/entities/battribute.js";
import type BNote from "../../becca/entities/bnote.js";
import attributeService from "../attributes.js";
import { unescapeHtml } from "../utils";

function handleH1(content: string, title: string) {
    // Reserve <h1> for the note title and shift the content hierarchy to fit the
    // editor's <h2>–<h6> range (see #8383). Pass our own `unescapeHtml`, which —
    // unlike the markdown renderer's — only decodes the five basic HTML entities.
    return demoteHeadings(content, title, unescapeHtml);
}

function extractHtmlTitle(content: string): string | null {
    const titleMatch = content.match(/<title[^>]*>([^<]+)<\/title>/i);
    return titleMatch ? titleMatch[1].trim() : null;
}

/** What decides the name of an imported attribute, as the data of an import gives it. */
export type ImportRules =
    Pick<NonNullable<TaskData<"importNotes">>, "safeImport" | "canSetReminders">;

/**
 * Returns the name an imported attribute is saved under, or `null` for a label of the reminder
 * service, which no import brings. With Safe import on, a dangerous attribute (see
 * `isAttributeDangerous()`) is prefixed with `disabled:`, so it is kept but has no effect, and so
 * is a label that defines a reminder for an importer that cannot set reminders.
 */
export function importedAttributeName(
    type: AttributeType,
    name: string,
    rules: ImportRules | null | undefined
): string | null {
    if (isReminderServiceLabel(name)) {
        return null;
    }
    const isDisabled = (rules?.safeImport && attributeService.isAttributeDangerous(type, name))
        || (rules?.canSetReminders === false && type === "label" && isReminderGrantLabel(name));
    return isDisabled ? `disabled:${name}` : name;
}

/**
 * Adds an imported attribute under the name that {@link importedAttributeName} gives it. A relation
 * that the user cannot set, as it starts a script of someone else, is disabled too.
 */
export function addImportedAttribute(
    note: BNote,
    type: AttributeType,
    name: string,
    value: string,
    rules: ImportRules | null | undefined
) {
    const importedName = importedAttributeName(type, name, rules);
    if (importedName !== null) {
        const isRefused = startsForeignScript({ type, name: importedName, value });
        note.addAttribute(type, isRefused ? `disabled:${importedName}` : importedName, value);
    }
}

export default {
    handleH1,
    extractHtmlTitle
};
