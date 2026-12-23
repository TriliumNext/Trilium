import { getPersonalLaunchBarNoteId, HIDDEN_USERS_NOTE_ID, USERS_NOTE_ID } from "@triliumnext/commons";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import becca from "../becca/becca.js";
import { ForbiddenError } from "../errors.js";
import branchService from "./branches.js";
import cloningService from "./cloning.js";
import * as cls from "./context.js";
import hiddenSubtreeService from "./hidden_subtree.js";
import noteService from "./notes.js";
import oneTimeTimer from "./one_time_timer.js";
import permissionService from "./permission_service.js";
import specialNotes from "./special_notes.js";
import { getSql } from "./sql/index.js";
import treeService from "./tree.js";
import userHomes, { ensureActingUserPersonalNote, getHomeNoteId, getPersonalNoteId, getUserHiddenNoteId, isPersonalNote } from "./user_homes.js";
import userService from "./user_service.js";
import ws from "./ws.js";

const SHARED_WITH_ME_NOTE_ID = "_sharedWithMe";

describe("user homes", () => {
    it("creates nothing while the primary admin is the only user", () => {
        const adminId = cls.initAsSystem(() => userService.getAdminUserId());
        getSql().execute("UPDATE users SET isDeleted = 1 WHERE userId != ?", [ adminId ]);

        cls.initAsSystem(() => userHomes.ensureUserHomes());

        expect(cls.initAsSystem(() => becca.getNote(USERS_NOTE_ID))).toBeNull();
        expect(cls.initAsSystem(() => becca.getNote(HIDDEN_USERS_NOTE_ID))).toBeNull();
        for (const userId of [ adminId, undefined ]) {
            expect(cls.initAsSystem(() => userHomes.getPersonalNoteIds(userId)))
                .toEqual({ llmChat: "_llmChat", search: "_search", linkSearch: "_linkSearch", bulkAction: "_bulkAction",
                    userHidden: "_userHidden", customDictionary: "_customDictionary" });
        }

        // The only user keeps the system notes, so they come back when deleted.
        cls.initAsSystem(() => {
            deleteAndCheckHiddenSubtree([ "_llmChat", "_search" ]);
            expect(becca.getNote("_llmChat")).not.toBeNull();
            expect(becca.getNote("_search")).not.toBeNull();
        });
    });

    it("gives every other user a home under the admin-owned Users note", () => {
        const adminId = cls.initAsSystem(() => userService.getAdminUserId());
        const memberId = cls.initAsSystem(() => userService.createUser("home-member-spec", null, false));
        const otherAdminId = cls.initAsSystem(() => userService.createUser("home-admin-spec", null, true));

        cls.initAsSystem(() => {
            userHomes.ensureUserHomes();

            const usersNote = becca.getNoteOrThrow(USERS_NOTE_ID);
            expect(usersNote.ownerId).toBe(adminId);
            expect(usersNote.getParentNotes().map((parent) => parent.noteId)).toEqual([ "root" ]);

            const memberHome = becca.getNoteOrThrow(getHomeNoteId(memberId));
            expect(memberHome).toMatchObject({ title: "home-member-spec", ownerId: memberId });
            expect(memberHome.getParentNotes().map((parent) => parent.noteId)).toEqual([ USERS_NOTE_ID ]);
            expect(becca.getNote(getHomeNoteId(otherAdminId))?.ownerId).toBe(otherAdminId);
            expect(becca.getNote(getHomeNoteId(adminId))).toBeNull();

            // A second pass, as on every startup, finds nothing to add.
            const childCount = usersNote.getChildNotes().length;
            userHomes.ensureUserHomes();
            expect(usersNote.getChildNotes()).toHaveLength(childCount);
        });
    });

    it("gives every user with a home a hidden note of their own, which follows their name", () => {
        const adminId = cls.initAsSystem(() => userService.getAdminUserId());
        const memberId = cls.initAsSystem(() => userService.createUser("hidden-member-spec", null, false));

        cls.initAsSystem(() => {
            // A user whose home predates the hidden notes gets one at the next startup.
            userHomes.ensureUserHome(memberId, "hidden-member-spec");
            expect(becca.getNote(getUserHiddenNoteId(memberId))).toBeNull();
            userHomes.ensureUserHomes();

            const container = becca.getNoteOrThrow(HIDDEN_USERS_NOTE_ID);
            expect(container.ownerId).toBe(adminId);
            expect(container.getParentNotes().map((parent) => parent.noteId)).toEqual([ "_hidden" ]);

            const hidden = becca.getNoteOrThrow(getUserHiddenNoteId(memberId));
            expect(hidden).toMatchObject({ title: "hidden-member-spec", ownerId: memberId });
            expect(hidden.getParentNotes().map((parent) => parent.noteId)).toEqual([ HIDDEN_USERS_NOTE_ID ]);
            // Unlike a home, the primary admin gets one too.
            expect(becca.getNote(getUserHiddenNoteId(adminId))?.ownerId).toBe(adminId);

            const childCount = container.getChildNotes().length;
            userHomes.ensureUserHomes();
            expect(container.getChildNotes()).toHaveLength(childCount);

            userHomes.renameUserNotes(memberId, "hidden-renamed-spec");
            expect(hidden.title).toBe("hidden-renamed-spec");
        });
    });

    it("gives every user, the primary admin included, an AI chat history and a search history in their hidden note", () => {
        const adminId = cls.initAsSystem(() => userService.getAdminUserId());
        const memberId = cls.initAsSystem(() => userService.createUser("chat-member-spec", null, false));

        cls.initAsSystem(() => {
            userHomes.ensureUserNotes(memberId, "chat-member-spec");

            for (const userId of [ memberId, adminId ]) {
                expect(userHomes.getPersonalNoteIds(userId)).toEqual({
                    llmChat: `llmChat_${userId}`, search: `search_${userId}`, linkSearch: `linkSearch_${userId}`,
                    bulkAction: `bulkAction_${userId}`,
                    userHidden: `userHidden_${userId}`, customDictionary: `customDictionary_${userId}`
                });
                const history = becca.getNoteOrThrow(`llmChat_${userId}`);
                expect(history).toMatchObject({ type: "book", ownerId: userId });
                expect(history.getLabelValue("viewType")).toBe("grid");
                const searches = becca.getNoteOrThrow(`search_${userId}`);
                expect(searches.ownerId).toBe(userId);
                const bulkAction = becca.getNoteOrThrow(`bulkAction_${userId}`);
                expect(bulkAction.ownerId).toBe(userId);
                const userHidden = becca.getNoteOrThrow(`userHidden_${userId}`);
                expect(userHidden).toMatchObject({ type: "doc", ownerId: userId });
                expect(userHidden.getLabelValue("docName")).toBe("user_hidden");
                const dictionary = becca.getNoteOrThrow(`customDictionary_${userId}`);
                expect(dictionary).toMatchObject({ type: "code", mime: becca.getNoteOrThrow("_customDictionary").mime, ownerId: userId });
                for (const note of [ history, searches, bulkAction, userHidden, dictionary ]) {
                    expect(note.getParentNotes().map((parent) => parent.noteId)).toEqual([ getUserHiddenNoteId(userId) ]);
                }
            }
            // Work without a user is the primary admin's.
            expect(getPersonalNoteId("llmChat", undefined)).toBe(`llmChat_${adminId}`);
        });
    });

    it("starts every user on an empty dictionary and leaves the words of the shared one in place", () => {
        cls.initAsSystem(() => {
            const adminId = userService.getAdminUserId();
            const memberId = userService.createUser("words-member-spec", null, false);
            const shared = becca.getNoteOrThrow("_customDictionary");
            becca.getNote(`customDictionary_${adminId}`)?.deleteNote();
            shared.setContent("Trilium\nBecca");

            userHomes.ensureUserNotes(memberId, "words-member-spec");
            for (const userId of [ adminId, memberId ]) {
                expect(becca.getNoteOrThrow(`customDictionary_${userId}`).getContent()).toBe("");
            }
            expect(shared.getContent()).toBe("Trilium\nBecca");
        });
    });

    it("lets the system notes that the users' own replaced stay deleted, but restores the others", () => {
        const memberId = cls.initAsSystem(() => userService.createUser("replaced-member-spec", null, false));

        cls.initAsSystem(() => {
            userHomes.ensureUserNotes(memberId, "replaced-member-spec");
            // Nothing is deleted on its own, since the notes can hold older chats and searches.
            hiddenSubtreeService.checkHiddenSubtree();
            expect(becca.getNote("_llmChat")).not.toBeNull();

            deleteAndCheckHiddenSubtree([ "_llmChat", "_search", "_bulkAction", "_customDictionary", "_userHidden", "_lbMobileRoot", "_globalNoteMap" ]);
            expect(becca.getNote("_customDictionary")).toBeNull();
            // Scripts name this one.
            expect(becca.getNote("_userHidden")).not.toBeNull();
            expect(becca.getNote("_lbMobileRoot")).toBeNull();
            expect(becca.getNote("_lbMobileVisibleLaunchers")).toBeNull();
            expect(becca.getNote("_llmChat")).toBeNull();
            expect(becca.getNote("_search")).toBeNull();
            expect(becca.getNote("_bulkAction")).toBeNull();
            expect(becca.getNote("_globalNoteMap")).not.toBeNull();
        });
    });

    it("restores the personal notes and the hidden note of a user soon after they are deleted", async () => {
        const memberId = cls.initAsSystem(() => userService.createUser("restored-member-spec", null, false));
        cls.initAsSystem(() => userHomes.ensureUserNotes(memberId, "restored-member-spec"));
        const scheduleExecution = vi.spyOn(oneTimeTimer, "scheduleExecution").mockImplementation(() => {});
        onTestFinished(() => scheduleExecution.mockRestore());

        for (const noteId of [ ...Object.values(userHomes.getPersonalNoteIds(memberId)), getUserHiddenNoteId(memberId) ]) {
            if (noteId.startsWith("linkSearch_")) {
                continue;
            }

            scheduleExecution.mockClear();
            // Only an admin can delete the hidden note itself.
            const deleterId = noteId === getUserHiddenNoteId(memberId) ? userService.getAdminUserId() : memberId;
            await asUser(deleterId, () => becca.getNoteOrThrow(noteId).deleteNote());
            expect(cls.initAsSystem(() => becca.getNote(noteId)), noteId).toBeNull();

            const restore = scheduleExecution.mock.calls.find(([ name ]) => name === "hidden-subtree-check")?.[2];
            expect(restore, noteId).toBeDefined();
            cls.initAsSystem(() => restore?.());
            expect(cls.initAsSystem(() => becca.getNote(noteId)?.ownerId), noteId).toBe(memberId);
        }
        expect(cls.initAsSystem(() => becca.getNote(`bulkAction_${memberId}`))).not.toBeNull();

        expect(isPersonalNote({ noteId: getUserHiddenNoteId(memberId), ownerId: null })).toBe(false);

        // An ordinary note of the user schedules nothing.
        const note = createOwnedNote(getHomeNoteId(memberId), memberId, "ordinary");
        scheduleExecution.mockClear();
        await asUser(memberId, () => note.deleteNote());
        expect(scheduleExecution).not.toHaveBeenCalled();
    });

    it("creates a missing personal note again when it is used, for a user that exists", async () => {
        const adminId = cls.initAsSystem(() => userService.getAdminUserId());
        const memberId = cls.initAsSystem(() => userService.createUser("used-member-spec", null, false));
        cls.initAsSystem(() => userHomes.ensureUserNotes(memberId, "used-member-spec"));
        const deleteBulkAction = (userId: string) => cls.initAsSystem(() => becca.getNoteOrThrow(`bulkAction_${userId}`).deleteNote());

        deleteBulkAction(memberId);
        expect(await asUser(memberId, () => ensureActingUserPersonalNote("bulkAction"))).toBe(`bulkAction_${memberId}`);
        expect(cls.initAsSystem(() => becca.getNote(`bulkAction_${memberId}`)?.ownerId)).toBe(memberId);

        // Work without a user is the primary admin's.
        deleteBulkAction(adminId);
        cls.initAsSystem(() => {
            expect(ensureActingUserPersonalNote("bulkAction")).toBe(`bulkAction_${adminId}`);
            expect(becca.getNote(`bulkAction_${adminId}`)?.ownerId).toBe(adminId);
        });

        await asUser("no-such-user", () => ensureActingUserPersonalNote("bulkAction"));
        expect(cls.initAsSystem(() => becca.getNote("bulkAction_no-such-user"))).toBeNull();
    });

    it("skips what is not a user's hidden note when it checks the launch bars", () => {
        cls.initAsSystem(() => {
            const memberId = userService.createUser("stray-member-spec", null, false);
            userHomes.ensureUserNotes(memberId, "stray-member-spec");
            const stray = createOwnedNote(HIDDEN_USERS_NOTE_ID, userService.getAdminUserId(), "stray");
            const checkLaunchBar = () => becca.getNoteOrThrow(`lbCalendar_${memberId}`);

            checkLaunchBar().deleteNote();
            hiddenSubtreeService.checkHiddenSubtree();
            expect(checkLaunchBar().ownerId).toBe(memberId);
            expect(stray.getChildNotes()).toEqual([]);
            stray.deleteNote();
        });
    });

    it("names the home at the top of the tree for members only", () => {
        const memberId = cls.initAsSystem(() => userService.createUser("home-top-member-spec", null, false));
        const adminId = cls.initAsSystem(() => userService.createUser("home-top-admin-spec", null, true));
        cls.initAsSystem(() => userHomes.ensureUserHome(memberId, "home-top-member-spec"));
        cls.initAsSystem(() => userHomes.ensureUserHome(adminId, "home-top-admin-spec"));
        const homelessId = cls.initAsSystem(() => userService.createUser("home-top-homeless-spec", null, false));

        expect(cls.initAsSystem(() => userHomes.getTopLevelHomeNoteId(memberId))).toBe(getHomeNoteId(memberId));
        // An admin sees the whole tree, where their home sits under the Users note.
        expect(cls.initAsSystem(() => userHomes.getTopLevelHomeNoteId(adminId))).toBeUndefined();
        expect(cls.initAsSystem(() => userHomes.getTopLevelHomeNoteId(homelessId))).toBeUndefined();
    });

    it("renames a home along with its user", () => {
        const memberId = cls.initAsSystem(() => userService.createUser("home-rename-spec", null, false));
        cls.initAsSystem(() => userHomes.ensureUserHome(memberId, "home-rename-spec"));

        cls.initAsSystem(() => userHomes.renameUserNotes(memberId, "home-renamed-spec"));

        expect(cls.initAsSystem(() => becca.getNoteOrThrow(getHomeNoteId(memberId)).title)).toBe("home-renamed-spec");
    });

    it("creates a user's top-level notes in their home, but the primary admin's under root", async () => {
        const memberId = cls.initAsSystem(() => userService.createUser("home-create-spec", null, false));
        const memberHome = cls.initAsSystem(() => userHomes.ensureUserHome(memberId, "home-create-spec"));

        const [ intoRoot, afterHome ] = await asUser(memberId, () => [
            noteService.createNewNote({ parentNoteId: "root", title: "into root", content: "", type: "text" }).note,
            noteService.createNewNoteWithTarget("after", `root_${memberHome.noteId}`, {
                parentNoteId: "root", title: "after home", content: ""
            }).note
        ]);
        expect(cls.initAsSystem(() => intoRoot.getParentNotes().map((parent) => parent.noteId))).toEqual([ memberHome.noteId ]);
        expect(cls.initAsSystem(() => afterHome.getParentNotes().map((parent) => parent.noteId))).toEqual([ memberHome.noteId ]);

        const adminNote = cls.initAsSystem(() => noteService.createNewNote({
            parentNoteId: "root", title: "admin into root", content: "", type: "text"
        }).note);
        expect(cls.initAsSystem(() => adminNote.getParentNotes().map((parent) => parent.noteId))).toEqual([ "root" ]);

    });

    it("refuses to move or clone a user's note to the top level", async () => {
        const memberId = cls.initAsSystem(() => userService.createUser("home-move-spec", null, false));
        const memberHome = cls.initAsSystem(() => userHomes.ensureUserHome(memberId, "home-move-spec"));
        const note = cls.initAsSystem(() => noteService.createNewNote({
            parentNoteId: memberHome.noteId, ownerId: memberId, title: "movable", content: "", type: "text"
        }).note);

        const [ move, clone ] = await asUser(memberId, () => [
            treeService.validateParentChild("root", note.noteId),
            cloningService.cloneNoteToParentNote(note.noteId, "root")
        ]);
        expect(move.success).toBe(false);
        expect(clone.success).toBe(false);
        expect(cls.initAsSystem(() => note.getParentNotes().map((parent) => parent.noteId))).toEqual([ memberHome.noteId ]);

        expect(cls.initAsSystem(() => treeService.validateParentChild("root", note.noteId).success)).toBe(true);
    });

    it("refuses a member's new note that reuses the ID of a note they cannot see", async () => {
        const aliceId = cls.initAsSystem(() => userService.createUser("forced-alice-spec", null, false));
        const bobId = cls.initAsSystem(() => userService.createUser("forced-bob-spec", null, false));
        const aliceHome = cls.initAsSystem(() => userHomes.ensureUserHome(aliceId, "forced-alice-spec"));
        const bobHome = cls.initAsSystem(() => userHomes.ensureUserHome(bobId, "forced-bob-spec"));
        const secret = createOwnedNote(bobHome.noteId, bobId, "bob secret");

        await expect(asUser(aliceId, () => noteService.createNewNote({
            noteId: secret.noteId, parentNoteId: aliceHome.noteId, title: "taken", content: "", type: "text"
        }))).rejects.toThrow(`Note '${secret.noteId}' already exists.`);
        const row = cls.initAsSystem(() => getSql().getRow(
            "SELECT title, ownerId FROM notes WHERE noteId = ?", [ secret.noteId ]
        ));
        expect(row).toEqual({ title: "bob secret", ownerId: bobId });
    });
});

/** Standalone has no users, so every scope there acts for the instance and nothing is filtered. */
const isBrowserRuntime = typeof self !== "undefined";

describe.skipIf(isBrowserRuntime)("user homes as members see them", () => {
    it("refuses a member who has no home yet a note at the top level, which they cannot write", async () => {
        const homelessId = cls.initAsSystem(() => userService.createUser("home-create-homeless-spec", null, false));
        await expect(asUser(homelessId, () => noteService.createNewNote({
            parentNoteId: "root", title: "homeless into root", content: "", type: "text"
        }))).rejects.toThrow(ForbiddenError);
    });

    it("shows a member their own hidden note only", async () => {
        const aliceId = cls.initAsSystem(() => userService.createUser("hidden-alice-spec", null, false));
        const bobId = cls.initAsSystem(() => userService.createUser("hidden-bob-spec", null, false));
        cls.initAsSystem(() => userHomes.ensureUserHomes());

        await asUser(aliceId, () => {
            const own = getUserHiddenNoteId(aliceId);
            expect(becca.getNoteOrThrow(HIDDEN_USERS_NOTE_ID).getChildNotes().map((note) => note.noteId)).toEqual([ own ]);
            expect(becca.getNote(getUserHiddenNoteId(bobId))).toBeNull();
            // It is reachable below `_hidden`, so Shared with me does not list it.
            expect(becca.getNote(SHARED_WITH_ME_NOTE_ID)).toBeNull();

            const { note } = noteService.createNewNote({ parentNoteId: own, title: "hidden draft", content: "", type: "text" });
            expect(note.isHiddenCompletely()).toBe(true);
        });
    });

    it("keeps the AI chats of each user apart, the primary admin's included", async () => {
        const adminId = cls.initAsSystem(() => userService.getAdminUserId()) ?? "";
        const aliceId = cls.initAsSystem(() => userService.createUser("chat-alice-spec", null, false));
        const bobId = cls.initAsSystem(() => userService.createUser("chat-bob-spec", null, false));
        cls.initAsSystem(() => userHomes.ensureUserHomes());

        const chatIds: Record<string, string> = {};
        // The admin comes after a member: they see the member's folder of the month, and must not use it.
        for (const userId of [ aliceId, adminId, bobId ]) {
            chatIds[userId] = await asUser(userId, () => specialNotes.createLlmChat().noteId);
        }

        for (const userId of [ aliceId, adminId, bobId ]) {
            await asUser(userId, () => {
                expect(specialNotes.getRecentLlmChats().map((chat) => chat.noteId)).toEqual([ chatIds[userId] ]);
                expect(specialNotes.getMostRecentLlmChat()?.noteId).toBe(chatIds[userId]);
                expect(becca.getNoteOrThrow(chatIds[userId]).hasAncestor(getPersonalNoteId("llmChat", userId))).toBe(true);
            });
        }
        await asUser(aliceId, () => {
            expect(becca.getNote(chatIds[adminId])).toBeNull();
            expect(becca.getNote(chatIds[bobId])).toBeNull();
        });
    });

    it("keeps the search history and the link search of each user apart, the primary admin's included", async () => {
        const adminId = cls.initAsSystem(() => userService.getAdminUserId()) ?? "";
        const aliceId = cls.initAsSystem(() => userService.createUser("search-alice-spec", null, false));
        const bobId = cls.initAsSystem(() => userService.createUser("search-bob-spec", null, false));
        cls.initAsSystem(() => userHomes.ensureUserHomes());

        const searchIds: Record<string, string> = {};
        for (const userId of [ aliceId, adminId, bobId ]) {
            searchIds[userId] = await asUser(userId, () => {
                specialNotes.openLinkSearchNote(`link of ${userId}`, undefined);
                return specialNotes.createSearchNote("secret query", "").noteId;
            });
        }

        for (const userId of [ aliceId, adminId, bobId ]) {
            await asUser(userId, () => {
                const history = getPersonalNoteId("search", userId);
                expect(becca.getNoteOrThrow(searchIds[userId]).hasAncestor(history)).toBe(true);

                const linkSearch = becca.getNoteOrThrow(getPersonalNoteId("linkSearch", userId));
                expect(linkSearch.getLabelValue("searchString")).toBe(`link of ${userId}`);
                expect(linkSearch.getParentNotes().map((parent) => parent.noteId)).toEqual([ history ]);
            });
        }
        await asUser(aliceId, () => {
            for (const userId of [ adminId, bobId ]) {
                expect(becca.getNote(searchIds[userId])).toBeNull();
                expect(becca.getNote(getPersonalNoteId("linkSearch", userId))).toBeNull();
            }
        });
    });

    it("saves a copy of a member's link search and keeps the note for the next link", async () => {
        const memberId = cls.initAsSystem(() => userService.createUser("search-save-spec", null, false));
        const home = cls.initAsSystem(() => userHomes.ensureUserNotes(memberId, "search-save-spec"));
        cls.initAsSystem(() => home.addLabel("searchHome"));

        await asUser(memberId, () => {
            const linkSearch = specialNotes.openLinkSearchNote("kept query", undefined);
            expect(specialNotes.saveSearchNote(linkSearch.noteId).success).toBe(true);

            expect(home.getChildNotes().map((note) => note.getLabelValue("searchString"))).toEqual([ "kept query" ]);
            expect(home.getChildNotes()).not.toContain(linkSearch);
            expect(specialNotes.openLinkSearchNote("next query", undefined)).toBe(linkSearch);
        });
    });

    it("creates a missing AI chat history with the first chat, and saves a chat out of it", async () => {
        const memberId = cls.initAsSystem(() => userService.createUser("chat-first-spec", null, false));
        const home = cls.initAsSystem(() => userHomes.ensureUserHome(memberId, "chat-first-spec"));
        cls.initAsSystem(() => home.addLabel("llmChatHome"));

        await asUser(memberId, () => {
            expect(becca.getNote(getPersonalNoteId("llmChat", memberId))).toBeNull();
            expect(specialNotes.getRecentLlmChats()).toEqual([]);

            const chat = specialNotes.createLlmChat();
            expect(chat.hasAncestor(getPersonalNoteId("llmChat", memberId))).toBe(true);

            expect(specialNotes.saveLlmChat(chat.noteId).success).toBe(true);
            expect(chat.getParentNotes().map((parent) => parent.noteId)).toEqual([ home.noteId ]);
            expect(specialNotes.getRecentLlmChats()).toEqual([]);
        });
    });

    it("gives every user, the primary admin included, a launch bar of their own in the default layout", async () => {
        const adminId = cls.initAsSystem(() => userService.getAdminUserId());
        const memberId = cls.initAsSystem(() => userService.createUser("bar-member-spec", null, false));
        const systemLauncherId = cls.initAsSystem(() => {
            const { note } = specialNotes.createLauncher({ parentNoteId: "_lbVisibleLaunchers", launcherType: "script" });
            userHomes.ensureUserNotes(memberId, "bar-member-spec");
            return note.noteId;
        });

        cls.initAsSystem(() => {
            for (const userId of [ memberId, adminId ]) {
                for (const root of [ "lbRoot", "lbMobileRoot" ]) {
                    const bar = becca.getNoteOrThrow(`${root}_${userId}`);
                    expect(bar.ownerId).toBe(userId);
                    expect(bar.isLaunchBarConfig()).toBe(true);
                    expect(bar.getParentNotes().map((parent) => parent.noteId)).toEqual([ getUserHiddenNoteId(userId) ]);
                    expect(bar.getSubtreeNoteIds().every((noteId) => becca.getNoteOrThrow(noteId).ownerId === userId)).toBe(true);
                }

                const visible = becca.getNoteOrThrow(`lbVisibleLaunchers_${userId}`);
                const noteIds = visible.getChildNotes().map((launcher) => launcher.noteId);
                expect(noteIds).toContain(`lbBookmarks_${userId}`);
                // What the primary admin added to the bar they used so far is not handed out.
                expect(noteIds).not.toContain(systemLauncherId);

                const search = becca.getNoteOrThrow(`lbSearch_${userId}`);
                expect(search.type).toBe("launcher");
                expect(search.getLabelValue("command")).toBe("searchNotes");
                expect(search.getLabelValue("launcherType")).toBe("command");
                expect(becca.getNote(`lbZenMode_${userId}`)?.getParentNotes()[0].noteId).toBe(`lbAvailableLaunchers_${userId}`);
            }
        });

        await asUser(memberId, () => {
            expect(becca.getNote(`lbVisibleLaunchers_${memberId}`)).not.toBeNull();
            expect(becca.getNote(`lbVisibleLaunchers_${adminId}`)).toBeNull();
            expect(() => noteService.createNewNote({
                parentNoteId: `lbVisibleLaunchers_${memberId}`, title: "x", content: "", type: "text"
            })).toThrow("Only 'launcher' notes");
            expect(treeService.validateParentChild(getHomeNoteId(memberId), `lbRoot_${memberId}`).success).toBe(false);
        });
    });

    it("keeps how a user arranged their launch bar, and rebuilds what they reset", async () => {
        const memberId = cls.initAsSystem(() => userService.createUser("bar-reset-spec", null, false));
        cls.initAsSystem(() => userHomes.ensureUserNotes(memberId, "bar-reset-spec"));
        const scheduleExecution = vi.spyOn(oneTimeTimer, "scheduleExecution").mockImplementation(() => {});
        onTestFinished(() => scheduleExecution.mockRestore());
        const calendarId = `lbCalendar_${memberId}`;

        await asUser(memberId, () => {
            const zenMode = becca.getNoteOrThrow(`lbZenMode_${memberId}`);
            branchService.moveBranchToNote(zenMode.getParentBranches()[0], `lbVisibleLaunchers_${memberId}`);
            specialNotes.resetLauncher(calendarId);
            expect(becca.getNote(calendarId)).toBeNull();
        });
        expect(scheduleExecution).toHaveBeenCalledWith("hidden-subtree-check", expect.any(Number), expect.any(Function));

        cls.initAsSystem(() => {
            hiddenSubtreeService.checkHiddenSubtree();
            expect(becca.getNote(calendarId)?.ownerId).toBe(memberId);
            expect(becca.getNoteOrThrow(`lbZenMode_${memberId}`).getParentNotes().map((parent) => parent.noteId))
                .toEqual([ `lbVisibleLaunchers_${memberId}` ]);
        });

        // The root itself stays, since it can be hoisted; only what is in it goes.
        await asUser(memberId, () => specialNotes.resetLauncher(`lbRoot_${memberId}`));
        cls.initAsSystem(() => {
            expect(becca.getNote(`lbRoot_${memberId}`)?.getChildNotes()).toEqual([]);
            hiddenSubtreeService.checkHiddenSubtree();
            expect(becca.getNoteOrThrow(`lbZenMode_${memberId}`).getParentNotes().map((parent) => parent.noteId))
                .toEqual([ `lbAvailableLaunchers_${memberId}` ]);
        });
    });

    it("puts the launchers that a script adds in the launch bar of the user who runs it", async () => {
        const adminId = cls.initAsSystem(() => userService.getAdminUserId());
        const memberId = cls.initAsSystem(() => userService.createUser("bar-script-spec", null, false));
        cls.initAsSystem(() => userHomes.ensureUserNotes(memberId, "bar-script-spec"));

        const launchers: string[] = [];
        for (const userId of [ memberId, adminId ]) {
            await asUser(userId, () => {
                for (const title of [ "First", "Second" ]) {
                    const launcher = specialNotes.createOrUpdateScriptLauncherFromApi({ id: "sharedId", title, action: "() => 1" });
                    expect(launcher).toMatchObject({ title, ownerId: userId });
                    expect(launcher.getParentNotes().map((parent) => parent.noteId)).toEqual([ `lbVisibleLaunchers_${userId}` ]);
                    launchers.push(launcher.noteId);
                }
            });
        }
        // Each user has one, which the second run updates.
        expect(new Set(launchers).size).toBe(2);

        // A launcher from when the primary admin was the only user moves to the launch bar they now see.
        cls.initAsSystem(() => specialNotes.createLauncher({ parentNoteId: "_lbVisibleLaunchers", launcherType: "script", noteId: "earlierId" }));
        await asUser(adminId, () => {
            const launcher = specialNotes.createOrUpdateScriptLauncherFromApi({ id: "earlierId", title: "Earlier", action: "() => 1" });
            expect(launcher.getParentNotes().map((parent) => parent.noteId)).toEqual([ `lbVisibleLaunchers_${adminId}` ]);
        });
    });

    it("takes a note off Shared with me once a member pastes it into their home", async () => {
        const aliceId = cls.initAsSystem(() => userService.createUser("paste-alice-spec", null, false));
        const bobId = cls.initAsSystem(() => userService.createUser("paste-bob-spec", null, false));
        const aliceHome = cls.initAsSystem(() => userHomes.ensureUserHome(aliceId, "paste-alice-spec"));
        const bobHome = cls.initAsSystem(() => userHomes.ensureUserNotes(bobId, "paste-bob-spec"));
        const project = createOwnedNote(bobHome.noteId, bobId, "pasted project");
        // Alice's own note stays under Shared with me, as she has no access to the project around it.
        const contribution = createOwnedNote(project.noteId, aliceId, "pasted contribution");
        // Bob's bookmark is no place in Alice's tree, so it does not stop the reload below.
        await asUser(bobId, () => cloningService.cloneNoteToParentNote(contribution.noteId, getPersonalLaunchBarNoteId("_lbBookmarks", bobId)));

        const reload = vi.spyOn(ws, "reloadFrocaForUser");
        onTestFinished(() => reload.mockRestore());
        // A note created in the home was never listed, so it changes nothing the client cannot see.
        await asUser(aliceId, () => noteService.createNewNote({ parentNoteId: aliceHome.noteId, title: "paste draft", content: "", type: "text" }));
        expect(reload).not.toHaveBeenCalled();

        const result = await asUser(aliceId, () => {
            expect(becca.getNote(SHARED_WITH_ME_NOTE_ID)?.getChildNotes().map((child) => child.noteId))
                .toEqual([ contribution.noteId ]);
            return cloningService.cloneNoteToParentNote(contribution.noteId, aliceHome.noteId);
        });
        expect(result.success).toBe(true);
        expect(reload.mock.calls.map(([ userId ]) => userId)).toEqual([ aliceId ]);

        const [ sharedWithMe, parentNoteIds ] = await asUser(aliceId, () => [
            becca.getNote(SHARED_WITH_ME_NOTE_ID),
            contribution.getParentNotes().map((parent) => parent.noteId)
        ]);
        expect(sharedWithMe).toBeNull();
        expect(parentNoteIds).toEqual([ aliceHome.noteId ]);
    });

    it("deletes a member's notes and notes inside a shared one, but only their copy of a shared note", async () => {
        const aliceId = cls.initAsSystem(() => userService.createUser("unclone-alice-spec", null, false));
        const bobId = cls.initAsSystem(() => userService.createUser("unclone-bob-spec", null, false));
        const aliceHome = cls.initAsSystem(() => userHomes.ensureUserHome(aliceId, "unclone-alice-spec"));
        const bobHome = cls.initAsSystem(() => userHomes.ensureUserHome(bobId, "unclone-bob-spec"));
        const draft = createOwnedNote(aliceHome.noteId, aliceId, "alice draft");
        const project = createOwnedNote(bobHome.noteId, bobId, "uncloned project");
        const spec = createOwnedNote(project.noteId, bobId, "uncloned spec");
        const event = createOwnedNote(project.noteId, bobId, "uncloned event");
        cls.initAsSystem(() => {
            permissionService.setUserAccess(project.noteId, aliceId, true);
            cloningService.cloneNoteToParentNote(project.noteId, aliceHome.noteId);
        });

        const reload = vi.spyOn(ws, "reloadFrocaForUser");
        onTestFinished(() => reload.mockRestore());
        const [ draftDeleted, eventDeleted, projectDeleted, remaining ] = await asUser(aliceId, () => {
            const copy = becca.getBranchFromChildAndParent(project.noteId, aliceHome.noteId);
            expect(project.getParentBranches()).toEqual([ copy ]);
            return [
                becca.getBranchFromChildAndParent(draft.noteId, aliceHome.noteId)?.deleteBranch(),
                becca.getBranchFromChildAndParent(event.noteId, project.noteId)?.deleteBranch(),
                copy?.deleteBranch(),
                [ draft.noteId, event.noteId, project.noteId ].filter((noteId) => becca.getNote(noteId))
            ];
        });
        expect(draftDeleted).toBe(true);
        expect(eventDeleted).toBe(true);
        expect(projectDeleted).toBe(false);
        expect(remaining).toEqual([ project.noteId ]);
        // Only the project moves to Shared with me; the draft and the event are gone.
        expect(reload.mock.calls.map(([ userId ]) => userId)).toEqual([ aliceId ]);

        const deletedNoteIds = cls.initAsSystem(() => getSql().getColumn<string>(
            "SELECT noteId FROM notes WHERE noteId IN (?, ?) AND isDeleted = 1", [ draft.noteId, event.noteId ]
        ));
        expect(deletedNoteIds.sort()).toEqual([ draft.noteId, event.noteId ].sort());
        const live = cls.initAsSystem(() => getSql().getColumn<string>(
            "SELECT noteId || ' in ' || parentNoteId FROM branches WHERE noteId IN (?, ?) AND isDeleted = 0 ORDER BY noteId",
            [ project.noteId, spec.noteId ]
        ));
        expect(live).toEqual([
            `${project.noteId} in ${bobHome.noteId}`, `${spec.noteId} in ${project.noteId}`
        ].sort());
    });

    it("keeps a child that another user keeps elsewhere when a member deletes its parent", async () => {
        const aliceId = cls.initAsSystem(() => userService.createUser("child-alice-spec", null, false));
        const bobId = cls.initAsSystem(() => userService.createUser("child-bob-spec", null, false));
        const aliceHome = cls.initAsSystem(() => userHomes.ensureUserHome(aliceId, "child-alice-spec"));
        const bobHome = cls.initAsSystem(() => userHomes.ensureUserHome(bobId, "child-bob-spec"));
        const draft = createOwnedNote(aliceHome.noteId, aliceId, "child draft");
        const child = createOwnedNote(draft.noteId, aliceId, "child of draft");
        const bobPrivate = createOwnedNote(bobHome.noteId, bobId, "bob keeps the child");
        cls.initAsSystem(() => cloningService.cloneNoteToParentNote(child.noteId, bobPrivate.noteId));

        const [ childrenSeen, bobPrivateSeen ] = await asUser(aliceId, () => {
            const seen = draft.getChildNotes().map((note) => note.noteId);
            const isBobPrivateSeen = !!becca.getNote(bobPrivate.noteId);
            becca.getBranchFromChildAndParent(draft.noteId, aliceHome.noteId)?.deleteBranch();
            return [ seen, isBobPrivateSeen ];
        });
        // Every child of a note a member sees is in their view, since visibility covers the subtree.
        expect(childrenSeen).toEqual([ child.noteId ]);
        expect(bobPrivateSeen).toBe(false);

        const live = cls.initAsSystem(() => getSql().getColumn<string>(
            "SELECT noteId || ' in ' || parentNoteId FROM branches WHERE noteId IN (?, ?) AND isDeleted = 0",
            [ draft.noteId, child.noteId ]
        ));
        expect(live).toEqual([ `${child.noteId} in ${bobPrivate.noteId}` ]);
    });
});

function deleteAndCheckHiddenSubtree(noteIds: string[]) {
    for (const noteId of noteIds) {
        becca.getNoteOrThrow(noteId).deleteNote();
    }
    hiddenSubtreeService.checkHiddenSubtree();
}

function createOwnedNote(parentNoteId: string, ownerId: string, title: string) {
    return cls.initAsSystem(() => noteService.createNewNote({ parentNoteId, ownerId, title, content: "", type: "text" }).note);
}

/** Runs `fn` as a request by the user would: with their `userId` in CLS. */
function asUser<T>(userId: string, fn: () => T): Promise<T> {
    return cls.init(async () => {
        cls.set("userId", userId);
        return fn();
    });
}
