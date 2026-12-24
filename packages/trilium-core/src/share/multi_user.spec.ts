import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import becca from "../becca/becca.js";
import BBranch from "../becca/entities/bbranch.js";
import * as cls from "../services/context.js";
import noteService from "../services/notes.js";
import { getSql } from "../services/sql/index.js";
import userService from "../services/user_service.js";
import { encodeBase64 } from "../services/utils/binary.js";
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

    const openRoot = () => readShownNote(request("/share/", { path: "/share/" }));

    it("opens the note of an ID, then the alias of an admin's note, then the oldest alias", () => {
        publish("shareBobPage", bob, { shareAlias: "bobs" });
        publish("shareBobDocs", bob, { shareAlias: "docs" });
        publish("shareAlice1", alice, { shareAlias: "shareBobPage" });
        publish("aShareAlice", alice, { shareAlias: "docs" });
        publish("zShareAlice", alice, { shareAlias: "docs" });
        publish("shareAlice2", alice, { shareAlias: "handbook" });
        publish("shareHandbook", admin, { shareAlias: "handbook" });
        publish("zShareAlice2", alice, { shareAlias: "handbook" });

        expect([ "shareBobPage", "bobs", "docs", "handbook" ].map(open))
            .toEqual([ "shareBobPage", "shareBobPage", "shareBobDocs", "shareHandbook" ]);
        // The others stay at the address of their ID.
        const others = [ "shareAlice1", "aShareAlice", "zShareAlice", "shareAlice2", "zShareAlice2" ];
        expect(others.map(open)).toEqual(others);
    });

    it("takes the landing page and the index only from notes that admins alone can edit", () => {
        publish("aShareRoot", alice, { shareRoot: "", shareIndex: "" });
        const listShare = () => JSON.parse(String(
            request("/share/api/tree", { query: { noteIds: "_share" } }).body));
        expect(openRoot()).toBe(404);
        expect(open("aShareRoot")).toBe("aShareRoot");
        expect(request("/share/api/notes/:noteId", { params: { noteId: "_share" } }).status).toBe(403);
        expect(listShare().notes).toEqual([]);
        expect(String(request("/share/:shareId", { params: { shareId: "aShareRoot" } }).body))
            .not.toContain(`id="index"`);

        publish("mShareRoot", admin, { shareRoot: "", shareIndex: "" });
        publish("zShareRoot", bob, { shareRoot: "" });
        expect(openRoot()).toBe("mShareRoot");
        expect(open("zShareRoot")).toBe("zShareRoot");
        expect(listShare().notes.map((note: { noteId: string }) => note.noteId)).toContain("aShareRoot");
    });

    it("runs the scripts of a member's page apart from the app", () => {
        publish("shareRawAlice", alice, { shareRaw: "" });
        publish("shareRawAdmin", admin, { shareRaw: "" });
        publish("shareScriptAlice", alice);
        publish("shareScriptAdmin", admin);
        publish("shareSnippetAlice", alice);
        publish("sharePlainAlice", alice);
        cls.initAsSystem(() => {
            becca.getNoteOrThrow("shareScriptAlice").addRelation("shareJs", "shareScriptAdmin");
            becca.getNoteOrThrow("shareScriptAdmin").addRelation("shareJs", "shareRawAdmin");
            becca.getNoteOrThrow("shareSnippetAlice").addRelation("shareHtml", "sharePlainAlice");
        });
        const policyOf = (shareId: string, query = {}) =>
            request("/share/:shareId", { params: { shareId }, query }).headers["Content-Security-Policy"];
        for (const policy of [ policyOf("shareRawAlice"), policyOf("sharePlainAlice", { raw: "" }),
            policyOf("shareScriptAlice"), policyOf("shareSnippetAlice") ]) {
            expect(policy).toMatch(/^sandbox allow-scripts/);
            expect(policy).not.toContain("allow-same-origin");
        }
        for (const noteId of [ "shareRawAdmin", "shareScriptAdmin", "sharePlainAlice" ]) {
            expect(policyOf(noteId), noteId).toBeUndefined();
        }
    });

    it("hands out the script of a render note only when it is of an admin", () => {
        for (const [ noteId, ownerId, mime ] of [
            [ "shareCodeAlice", alice, "text/html" ], [ "shareJsxAlice", alice, "text/jsx" ], [ "shareCodeAdmin", admin, "text/html" ]
        ]) {
            cls.initAsSystem(() => noteService.createNewNote({
                noteId, ownerId, parentNoteId: "_share", title: noteId, type: "code", mime, content: "<b>1</b>"
            }));
            noteIds.push(noteId);
        }
        const statusOf = (noteId: string) => request("/share/api/script/bundle/:noteId", { params: { noteId } }).status;
        expect([ "shareCodeAlice", "shareJsxAlice", "shareCodeAdmin" ].map(statusOf)).toEqual([ 404, 404, 200 ]);
    });

    it("does not list the shares to a page that names the share root while the index is off", () => {
        publish("shareUnlisted", bob);
        publish("shareProbe", alice);
        cls.initAsSystem(() => becca.getNoteOrThrow("shareProbe").addRelation("probe", "_share"));

        const reply = String(request("/share/api/tree", { query: { noteIds: "shareProbe" } }).body);
        expect(reply).toContain("Title of shareProbe");
        expect(reply).not.toContain("shareUnlisted");
    });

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

    it("redirects to another site only from a note that admins alone can edit", () => {
        publish("shareAliceLink", alice, { shareExternalLink: "https://example.com/" });
        publish("shareAdminLink", admin, { shareExternalLink: "https://example.com/" });

        expect(open("shareAliceLink")).toBe("shareAliceLink");
        expect(request("/share/:shareId", { params: { shareId: "shareAdminLink" } }))
            .toMatchObject({ status: 302, redirect: "https://example.com/" });
    });

    it("counts a guess that another user registered as a password of their own", () => {
        publish("shareLocked", bob, { shareCredentials: "bob:secret" });
        publish("shareLocked2", bob, { shareCredentials: "bob:other" });
        publish("shareAliceLocked", alice, { shareCredentials: "alice:own" });
        publish("shareGuess", alice, { shareCredentials: "bob:guess" });
        publish("shareAdminLocked", admin, { shareCredentials: "admin:secret" });

        const countGuesses = (noteId: string, credentials: string) => {
            const onCredentialGuess = vi.fn();
            request("/share/api/tree", {
                query: { noteIds: noteId }, onCredentialGuess,
                getHeader: () => `Basic ${encodeBase64(credentials)}`
            });
            return onCredentialGuess.mock.calls.length;
        };
        expect(countGuesses("shareLocked", "bob:guess")).toBe(1);
        // A refusal that counts nothing does not cover the ones after it.
        expect(countGuesses("shareAliceLocked,shareLocked,shareLocked2", "bob:guess")).toBe(1);
        // Passwords of the same user's and of the admins' shares are no guesses.
        expect(countGuesses("shareLocked", "bob:other")).toBe(0);
        expect(countGuesses("shareLocked", "admin:secret")).toBe(0);
        expect(countGuesses("shareLocked", "bob:secret")).toBe(0);
    });
});

function request(path: ShareRoutePath, overrides: Partial<ShareRequest>) {
    return handleShareRequest(getShareRoute(path),
        { path, params: {}, query: {}, getHeader: () => undefined, ...overrides });
}

function readShownNote({ status, body }: ReturnType<typeof request>) {
    return /<body data-note-id="([^"]+)"/.exec(String(body))?.[1] ?? status;
}
