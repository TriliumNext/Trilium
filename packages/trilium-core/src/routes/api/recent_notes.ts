"use strict";

import BRecentNote from "../../becca/entities/brecent_note.js";
import { getSql } from "../../services/sql/index.js";
import userService from "../../services/user_service.js";
import dateUtils from "../../services/utils/date.js";

import type { Request } from "../../http_interface";

function addRecentNote(req: Request) {
    const userId = userService.getSeparateUserId();
    if (userId) {
        getSql().execute(/*sql*/`INSERT OR REPLACE INTO user_recent_notes (userId, noteId, notePath, utcDateCreated) VALUES (?, ?, ?, ?)`,
            [ userId, String(req.body.noteId), String(req.body.notePath), dateUtils.utcNowDateTime() ]);
    } else {
        new BRecentNote({
            noteId: req.body.noteId,
            notePath: req.body.notePath
        }).save();
    }

    if (Math.random() < 0.05) {
        // it's not necessary to run this every time ...
        const cutOffDate = dateUtils.utcDateTimeStr(new Date(Date.now() - 24 * 3600 * 1000));

        for (const table of [ "recent_notes", "user_recent_notes" ]) {
            getSql().execute(/*sql*/`DELETE FROM ${table} WHERE utcDateCreated < ?`, [cutOffDate]);
        }
    }
}

export default {
    addRecentNote
};
