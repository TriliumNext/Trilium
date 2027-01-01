import { parseTranslationName } from "@triliumnext/commons/src/lib/localized_labels.js";

import ws from "./ws.js";
import froca from "./froca.js";
import type FAttribute from "../entities/fattribute.js";
import type FNote from "../entities/fnote.js";

async function renderAttribute(attribute: FAttribute, renderIsInheritable: boolean) {
    const isInheritable = renderIsInheritable && attribute.isInheritable ? `(inheritable)` : "";
    const $attr = $("<span>");

    if (attribute.isAutoLink) {
        return $attr;
    }

    if (attribute.type === "label") {
        const text = formatLabel(attribute.name, attribute.value, isInheritable);
        $attr.append(document.createTextNode(text));
    } else if (attribute.type === "relation") {

        // when the relation has just been created, then it might not have a value
        if (attribute.value) {
            $attr.append(document.createTextNode(`~${attribute.name}${isInheritable}=`));

            const link = await createLink(attribute.value);
            if (link) {
                $attr.append(link);
            }
        }
    } else {
        ws.logError(`Unknown attr type: ${attribute.type}`);
    }

    return $attr;
}

/**
 * A label as the parser reads it back: a translation as `#name=<ro>value`, any other label under
 * its stored name.
 *
 * @param suffix what follows the name, which is `(inheritable)` or nothing.
 */
export function formatLabel(name: string, value: string | undefined, suffix = "") {
    // The parser refuses `#name=` and `#name=<ro>`, so an empty label is its stored name alone.
    if (!value) {
        return `#${name}${suffix}`;
    }
    const translation = parseTranslationName(name);
    return translation
        ? `#${translation.name}${suffix}=<${translation.localeId}>${formatValue(value)}`
        : `#${name}${suffix}=${formatValue(value)}`;
}

/** A value as the lexer reads it back: bare where it can be, quoted with whichever quote it spares. */
export function formatValue(val: string) {
    if (/^[\p{L}\p{N}\-_,.]+$/u.test(val)) {
        return val;
    }

    // The lexer reads a backslash as an escape inside quotes too.
    const escaped = val.replace(/\\/g, "\\\\");
    if (!val.includes('"')) {
        return `"${escaped}"`;
    } else if (!val.includes("'")) {
        return `'${escaped}'`;
    } else if (!val.includes("`")) {
        return `\`${escaped}\``;
    } else {
        return `"${escaped.replace(/"/g, '\\"')}"`;
    }
}

async function createLink(noteId: string) {
    const note = await froca.getNote(noteId);

    if (!note) {
        return;
    }

    return $("<a>", {
        href: `#root/${noteId}`,
        class: "reference-link"
    }).text(note.title);
}

async function renderAttributes(attributes: FAttribute[], renderIsInheritable: boolean) {
    const $container = $('<span class="rendered-note-attributes">');

    for (let i = 0; i < attributes.length; i++) {
        const attribute = attributes[i];

        const $attr = await renderAttribute(attribute, renderIsInheritable);
        $container.append($attr.html()); // .html() to get only inner HTML, we don't want any spans

        if (i < attributes.length - 1) {
            $container.append(" ");
        }
    }

    return $container;
}

const HIDDEN_ATTRIBUTES = [
    "originalFileName",
    "fileSize",
    "template",
    "inherit",
    "cssClass",
    "iconClass",
    "pageSize",
    "viewType",
    "geolocation",
    "mapPosition",
    "docName",
    "webViewSrc",
    "archived",
    "clipType",
    "pageDescription",
    "pageAuthor",
    "publishedDate",
    "modifiedDate"
];

/**
 * The attributes a summary of the note shows: the ones its promoted definitions cover, or else its own
 * labels and relations short of definitions, auto-links, translations and
 * {@link HIDDEN_ATTRIBUTES}.
 */
export function getNormalAttributes(note: FNote) {
    const promotedDefinitionAttributes = note.getPromotedDefinitionAttributes();
    const attrs = note.getAttributes();

    if (promotedDefinitionAttributes.length > 0) {
        return attrs.filter((attr) => !!promotedDefinitionAttributes.find((promAttr) => promAttr.isDefinitionFor(attr)));
    }
    return attrs.filter((attr) => !attr.isDefinition() && !attr.isAutoLink
        && !HIDDEN_ATTRIBUTES.includes(attr.name) && !parseTranslationName(attr.name)
        && attr.noteId === note.noteId);
}

async function renderNormalAttributes(note: FNote) {
    const attrs = getNormalAttributes(note);
    const $renderedAttributes = await renderAttributes(attrs, false);

    return {
        count: attrs.length,
        $renderedAttributes
    };
}

export default {
    renderAttribute,
    renderAttributes,
    renderNormalAttributes
};
