import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import becca from "../becca/becca.js";
import BBranch from "../becca/entities/bbranch.js";
import * as cls from "../services/context.js";
import noteService from "../services/notes.js";
import { getSql } from "../services/sql/index.js";
import userService from "../services/user_service.js";
import { stubShareSql } from "../test/shaca_mocking.js";
import { getShareRoute, handleShareRequest, type ShareRequest } from "./handlers.js";
import type { ShareRoutePath } from "./route_paths.js";
import shaca from "./shaca/shaca.js";

/** Standalone has no users, so nobody there publishes for others. */
const isBrowserRuntime = typeof self !== "undefined";

describe.skipIf(isBrowserRuntime)("the shares of several users", () => {
    let alice: string;
    let bob: string;
    let admin: string;
    const noteIds: string[] = [];
    let restoreSql: () => void;

    beforeAll(() => cls.initAsSystem(() => {
        restoreSql = stubShareSql({
            getRow: (query, params) => getSql().getRow(query, params),
            getColumn: (query, params) => getSql().getColumn(query, params),
            getRawRows: (query, params) => getSql().getRawRows(query, params)
        });
        for (const fixture of becca.getNoteOrThrow("_share").getChildBranches()) {
            fixture.deleteBranch();
        }
        alice = userService.createUser("share-alice", null, false);
        bob = userService.createUser("share-bob", null, false);
        admin = userService.createUser("share-admin", null, true);
    }));

    afterEach(() => cls.initAsSystem(() => {
        for (const noteId of noteIds.splice(0).reverse()) {
            becca.allNotes[noteId]?.deleteNote();
        }
    }));

    afterAll(() => cls.initAsSystem(() => {
        restoreSql();
        for (const userId of [ alice, bob, admin ]) {
            userService.deleteUser(userId);
        }
    }));

    /** Publishes a note, whose labels are dated in the order of the calls. */
    function publish(noteId: string, ownerId: string, labels: Record<string, string> = {},
        { parentNoteId = "_share" } = {}) {
        cls.initAsSystem(() => {
            const { note } = noteService.createNewNote({
                noteId, ownerId, parentNoteId, title: `Title of ${noteId}`, type: "text",
                content: `<p>Body of ${noteId}</p>`
            });
            for (const [ name, value ] of Object.entries(labels)) {
                const { attributeId } = note.addLabel(name, value);
                getSql().execute("UPDATE attributes SET utcDateModified = ? WHERE attributeId = ?",
                    [ `2026-01-01 00:00:${String(noteIds.length).padStart(2, "0")}.000Z`, attributeId ]);
            }
        });
        noteIds.push(noteId);
    }

    /** The note that a page shows, after a redirect inside the share, or the answer without one. */
    function open(shareId: string) {
        const reply = request("/share/:shareId", { params: { shareId } });
        const redirected = reply.redirect?.startsWith("./")
            ? request(reply.redirect === "./" ? "/share/" : "/share/:shareId",
                { path: "/share/", params: { shareId: reply.redirect.slice(2) } })
            : reply;
        return readShownNote(redirected);
    }

    it("does not publish what a user's bookmarks or launch bar hold", () => {
        cls.initAsSystem(() => {
            noteService.createNewNote({
                noteId: "sharePrivate", ownerId: bob, parentNoteId: "root", title: "Private",
                type: "text", content: "Private"
            });
        });
        noteIds.push("sharePrivate");
        for (const container of [ "lbBookmarks_spec", "lbVisibleLaunchers_spec", "lbMobileAvailableLaunchers_spec" ]) {
            publish(container, alice);
            cls.initAsSystem(() => new BBranch({ noteId: "sharePrivate", parentNoteId: container }).save());

            expect(open(container), container).toBe(container);
            expect(open("sharePrivate"), container).toBe(404);
            expect(shaca.hasNote("sharePrivate"), container).toBe(false);
        }
    });
});

function request(path: ShareRoutePath, overrides: Partial<ShareRequest>) {
    return handleShareRequest(getShareRoute(path),
        { path, params: {}, query: {}, getHeader: () => undefined, ...overrides });
}

function readShownNote({ status, body }: ReturnType<typeof request>) {
    return /<body data-note-id="([^"]+)"/.exec(String(body))?.[1] ?? status;
}
