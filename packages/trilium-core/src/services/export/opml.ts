import type { Response } from "../../http_interface";

import becca from "../../becca/becca.js";
import type BBranch from "../../becca/entities/bbranch.js";
import type TaskContext from "../task_context.js";
import { getContentDisposition } from "../utils/index.js";

function exportToOpml(taskContext: TaskContext<"export">, branch: BBranch, res: Response) {
    const note = branch.getNote();

    function exportNoteInner(branchId: string) {
        const branch = becca.getBranch(branchId);
        if (!branch) {
            throw new Error("Unable to find branch.");
        }

        const note = branch.getNote();
        /* v8 ignore next 3 -- unreachable: BBranch.getNote() resolves through becca's childNote
           getter, which materialises a skeleton note rather than ever returning a falsy value. */
        if (!note) {
            throw new Error("Unable to find note.");
        }

        if (note.hasOwnedLabel("excludeFromExport")) {
            return;
        }

        const title = `${branch.prefix ? `${branch.prefix} - ` : ""}${note.title}`;
        const preparedTitle = escapeXmlAttribute(title);
        const preparedContent = note.hasStringContent() ? escapeXmlAttribute(note.getContent() as string) : "";

        res.write(`<outline text="${preparedTitle}" _note="${preparedContent}">\n`);

        taskContext.increaseProgressCount();

        for (const child of note.getChildBranches()) {
            if (child?.branchId) {
                exportNoteInner(child.branchId);
            }
        }

        res.write("</outline>");
    }

    const filename = `${branch.prefix ? `${branch.prefix} - ` : ""}${note.title}.opml`;

    res.setHeader("Content-Disposition", getContentDisposition(filename));
    res.setHeader("Content-Type", "text/x-opml");

    res.write(`<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0">
<head>
<title>Trilium export</title>
</head>
<body>`);

    if (branch.branchId) {
        exportNoteInner(branch.branchId);
    }

    res.write(`</body>
</opml>`);
    res.end();

    taskContext.taskSucceeded(null);
}

// Characters disallowed anywhere in XML 1.0 documents (control chars except tab/LF/CR, plus U+FFFE/U+FFFF).
const ILLEGAL_XML_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

function escapeXmlAttribute(text: string) {
    return text
        .replace(ILLEGAL_XML_CHARS, "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&apos;")
        .replace(/\r/g, "&#13;")
        .replace(/\n/g, "&#10;")
        .replace(/\t/g, "&#9;");
}

export default {
    exportToOpml
};
