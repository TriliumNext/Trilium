import xml2js from "xml2js";

import type BNote from "../../becca/entities/bnote.js";
import * as cls from "../context.js";
import noteService from "../../services/notes.js";
import protectedSessionService from "../protected_session.js";
import type TaskContext from "../task_context.js";
import { sanitizeHtml } from "../sanitizer.js";
import { escapeHtml } from "../utils/index.js";
const parseString = xml2js.parseString;

interface OpmlXml {
    opml?: OpmlBody;
}

interface OpmlBody {
    $?: {
        version?: string;
    };
    body?: Array<OpmlOutline | string>;
}

interface OpmlOutline {
    $?: {
        title?: string;
        text?: string;
        _note?: string;
    };
    outline?: OpmlOutline[];
}

async function importOpml(taskContext: TaskContext<"importNotes">, fileBuffer: string | Uint8Array, parentNote: BNote) {
    const xml = await new Promise<OpmlXml>((resolve, reject) => {
        parseString(fileBuffer, (err: any, result: OpmlXml) => {
            if (err) {
                reject(err);
            } else {
                resolve(result);
            }
        });
    });

    const version = xml?.opml?.$?.version;
    if (!version || !["1.0", "1.1", "2.0"].includes(version)) {
        return [400, `Unsupported OPML version ${version}, 1.0, 1.1 or 2.0 expected instead.`];
    }

    const opmlVersion = parseInt(version);

    function importOutline(outline: OpmlOutline, parentNoteId: string) {
        const attrs = outline?.$ ?? {};
        let title: string;
        let content: string;

        if (opmlVersion === 1) {
            title = attrs.title ?? "";
            content = toHtml(attrs.text ?? "");

            if (!title || !title.trim()) {
                // https://github.com/zadam/trilium/issues/1862
                title = attrs.text ?? "";
                content = "";
            }
        } else if (opmlVersion === 2) {
            title = attrs.text ?? "";
            content = attrs._note ?? ""; // _note is already HTML
            /* v8 ignore start -- unreachable: the version check above admits only 1.0/1.1/2.0, so parseInt is always 1 or 2 */
        } else {
            throw new Error(`Unrecognized OPML version ${opmlVersion}`);
        }
        /* v8 ignore stop */

        content = sanitizeHtml(content || "");

        const { note } = noteService.createNewNote({
            parentNoteId,
            title,
            content,
            type: "text",
            isProtected: parentNote.isProtected && protectedSessionService.isProtectedSessionAvailable()
        });

        taskContext.increaseProgressCount();

        for (const childOutline of outline.outline || []) {
            importOutline(childOutline, note.noteId);
        }

        return note;
    }

    const body = xml.opml?.body?.[0];
    const outlines = (body && typeof body === "object" ? body.outline : undefined) || [];
    let returnNote: BNote | null = null;

    // Unlike the other importers, OPML has no single wrapper root — its top-level outlines are imported
    // directly under the target. So order-preservation covers the whole import (including those top-level
    // outlines), otherwise an inherited #newNotesOnTop would reverse them. See cls.setImportOrderPreserved.
    cls.setImportOrderPreserved(true);

    for (const outline of outlines) {
        const note = importOutline(outline, parentNote.noteId);

        // the first created note will be activated after import
        returnNote = returnNote || note;
    }

    return returnNote;
}

function toHtml(text: string) {
    if (!text) {
        return "";
    }

    return `<p>${escapeHtml(text).replace(/(?:\r\n|\r|\n)/g, "</p><p>")}</p>`;
}

export default {
    importOpml
};
