import { isReminderServiceLabel, PERSONAL_SHORTCUT_CONTAINER_GLOBS } from "@triliumnext/commons";

import { getNoteVisibilityVersion } from "../../becca/note_visibility.js";
import eventService from "../../services/events.js";
import { getLog } from "../../services/log.js";
import shareRoot from "../share_root.js";
import sql from "../sql.js";
import type { SAttachmentRow, SAttributeRow, SBranchRow, SNoteRow } from "./entities/rows.js";
import SAttachment from "./entities/sattachment.js";
import SAttribute from "./entities/sattribute.js";
import SBranch from "./entities/sbranch.js";
import SNote from "./entities/snote.js";
import shaca from "./shaca.js";

/**
 * Leaves out the branches of a user's bookmarks and launch bar, as `permission_service` does: a
 * shortcut to a note does not publish it.
 */
const NOT_A_SHORTCUT = PERSONAL_SHORTCUT_CONTAINER_GLOBS
    .map((glob) => `AND branches.parentNoteId NOT GLOB '${glob}'`).join(" ");

function load() {
    const start = Date.now();
    shaca.reset();

    // using a raw query and passing arrays to avoid allocating new objects

    const noteIds = sql.getColumn(
        `
        WITH RECURSIVE
        tree(noteId) AS (
            SELECT ?
            UNION
            SELECT branches.noteId FROM branches
            JOIN tree ON branches.parentNoteId = tree.noteId
            WHERE branches.isDeleted = 0 ${NOT_A_SHORTCUT}
        )
        SELECT noteId FROM tree`,
        [shareRoot.SHARE_ROOT_NOTE_ID]
    );

    const noteIdsJson = JSON.stringify(noteIds);

    const rawNoteRows = sql.getRawRows<SNoteRow>(`
        SELECT noteId, title, type, mime, blobId, utcDateModified, isProtected
        FROM notes
        WHERE isDeleted = 0
        AND noteId IN (SELECT value FROM json_each(?))`, [ noteIdsJson ]);

    for (const row of rawNoteRows) {
        new SNote(row);
    }

    const rawBranchRows = sql.getRawRows<SBranchRow>(`
        SELECT branchId, noteId, parentNoteId, prefix, isExpanded, utcDateModified
        FROM branches
        WHERE isDeleted = 0 ${NOT_A_SHORTCUT}
        AND parentNoteId IN (SELECT value FROM json_each(?))
        ORDER BY notePosition`, [ noteIdsJson ]);

    for (const row of rawBranchRows) {
        new SBranch(row);
    }

    const rawAttributeRows = sql.getRawRows<SAttributeRow>(`
        SELECT attributeId, noteId, type, name, value, isInheritable, position, utcDateModified
        FROM attributes
        WHERE isDeleted = 0
        AND noteId IN (SELECT value FROM json_each(?))`, [ noteIdsJson ]);

    for (const row of rawAttributeRows) {
        // The labels of the reminder service are no content, and no shared page gives them.
        if (!isReminderServiceLabel(row[3])) {
            new SAttribute(row);
        }
    }

    const rawAttachmentRows = sql.getRawRows<SAttachmentRow>(`
        SELECT attachmentId, ownerId, role, mime, title, blobId, utcDateModified
        FROM attachments
        WHERE isDeleted = 0
        AND ownerId IN (SELECT value FROM json_each(?))`, [ noteIdsJson ]);

    for (const row of rawAttachmentRows) {
        // Defense-in-depth for GHSA-xmv9-3v98-7gq8: protected notes cannot be
        // shared, so their attachments must never enter the share cache. The
        // note was loaded above (attachments are scoped to the same subtree).
        const [, ownerId] = row;
        if (shaca.notes[ownerId].isProtected) {
            continue;
        }

        new SAttachment(row);
    }

    shaca.loaded = true;
    shaca.loadedVersion = getNoteVisibilityVersion();

    getLog().info(`Shaca loaded ${rawNoteRows.length} notes, ${rawBranchRows.length} branches, ${rawAttachmentRows.length} attributes took ${Date.now() - start}ms`);
}

/** Loads the cache when it is empty, or when who can edit the notes changed since it was loaded. */
function ensureLoad() {
    const isOutdated = shaca.loadedVersion !== undefined
        && shaca.loadedVersion !== getNoteVisibilityVersion();
    if (!shaca.loaded || isOutdated) {
        load();
    }
}

eventService.subscribe(
    [eventService.ENTITY_CREATED, eventService.ENTITY_CHANGED, eventService.ENTITY_DELETED, eventService.ENTITY_CHANGE_SYNCED, eventService.ENTITY_DELETE_SYNCED],
    () => {
        shaca.reset();
    }
);

export default {
    load,
    ensureLoad
};
