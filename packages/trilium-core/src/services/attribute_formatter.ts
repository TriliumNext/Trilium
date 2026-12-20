"use strict";

import type { AttributeRow } from "@triliumnext/commons";

function formatAttrForSearch(attr: AttributeRow, searchWithValue: boolean) {
    let searchStr = "";

    if (attr.type === "label") {
        searchStr += "#";
    } else if (attr.type === "relation") {
        searchStr += "~";
    } else {
        throw new Error(`Unrecognized attribute type ${JSON.stringify(attr)}`);
    }

    searchStr += attr.name;

    if (searchWithValue && attr.value) {
        if (attr.type === "relation") {
            searchStr += ".noteId";
        }

        searchStr += "=";
        searchStr += formatValue(attr.value);
    }

    return searchStr;
}

function formatValue(val: string) {
    if (!/[^\w]/.test(val)) {
        return val;
    }

    // The search lexer interprets `\` as an escape inside all quote styles.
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

export default {
    formatAttrForSearch
};
