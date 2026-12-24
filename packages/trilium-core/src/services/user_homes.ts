import {
    getPersonalLaunchBarNoteId, HIDDEN_USERS_NOTE_ID, HOME_NOTE_ID_PREFIX, LAUNCH_BAR_ROOT_NOTE_IDS, LINK_SEARCH_NOTE_ID, type PersonalNoteIds,
    USER_HIDDEN_NOTE_ID_PREFIX, USERS_NOTE_ID
} from "@triliumnext/commons";
import { t } from "i18next";

import becca from "../becca/becca.js";
import { hasMembers, isPlaceInTree, isPubliclyShared } from "../becca/note_visibility.js";
import type BBranch from "../becca/entities/bbranch.js";
import type BNote from "../becca/entities/bnote.js";
import { getUserId, runAsSystem } from "./context.js";
import eventService from "./events.js";
import hiddenSubtreeService from "./hidden_subtree.js";
import noteService from "./notes.js";
import optionService from "./options.js";
import permissionService from "./permission_service.js";
import { getSql } from "./sql/index.js";
import userService from "./user_service.js";
import ws from "./ws.js";

/** The ID of a user's home note, derived from the user so that no column has to store it. */
export function getHomeNoteId(userId: string) {
    return `${HOME_NOTE_ID_PREFIX}${userId}`;
}

/** The ID of the note below `_hidden` for what a user keeps out of their tree. */
export function getUserHiddenNoteId(userId: string) {
    return `${USER_HIDDEN_NOTE_ID_PREFIX}${userId}`;
}

/** The system notes that the primary admin uses while they are the only user. */
const SHARED_PERSONAL_NOTE_IDS: PersonalNoteIds = {
    llmChat: "_llmChat",
    search: "_search",
    linkSearch: LINK_SEARCH_NOTE_ID,
    bulkAction: "_bulkAction",
    userHidden: "_userHidden",
    customDictionary: "_customDictionary"
};

/** The ID of a personal note of the user, kept in their hidden note, or of the system note in its place. */
export function getPersonalNoteId(kind: keyof PersonalNoteIds, userId: string | undefined): string {
    const ownerId = getPersonalNotesOwnerId(userId);
    return ownerId ? getOwnPersonalNoteId(kind, ownerId) : SHARED_PERSONAL_NOTE_IDS[kind];
}

/** The note that stands in for the launch bar's system note in the launch bar of the user in CLS. */
export function getLaunchBarNoteId(systemNoteId: string): string {
    const ownerId = getPersonalNotesOwnerId(getUserId());
    return ownerId ? getPersonalLaunchBarNoteId(systemNoteId, ownerId) : systemNoteId;
}

/**
 * The note ID for a launcher that a script names `launcherId`. The same script can run for several
 * users, each with a launch bar of their own, so only the primary admin's launcher has the ID as given.
 */
export function getScriptedLauncherId(launcherId: string): string {
    const userId = getUserId();
    return !userId || userId === userService.getAdminUserId() ? launcherId : `${launcherId}_${userId}`;
}

/**
 * The user whose hidden note holds the personal notes of `userId`, or `undefined` when they use the
 * system notes. Work without a user is the primary admin's, who has no hidden note while they are
 * the only user.
 */
function getPersonalNotesOwnerId(userId: string | undefined): string | undefined {
    const adminUserId = userService.getAdminUserId();
    const ownerId = userId || adminUserId;
    return ownerId === adminUserId && !becca.getNote(getUserHiddenNoteId(adminUserId)) ? undefined : ownerId;
}

/**
 * Whether every user has a note of their own in place of this system note, which then stays deleted
 * instead of being restored with the hidden subtree. `_userHidden` is always restored, since scripts
 * name it.
 */
export function isReplacedByPersonalNotes(noteId: string): boolean {
    if (noteId === SHARED_PERSONAL_NOTE_IDS.userHidden) {
        return false;
    }

    if (!Object.values(SHARED_PERSONAL_NOTE_IDS).includes(noteId) && !LAUNCH_BAR_ROOT_NOTE_IDS.includes(noteId)) {
        return false;
    }

    // The hidden subtree of a new database is built before its admin exists.
    const adminUserId = optionService.getOptionOrNull("adminUserId");
    return !!adminUserId && !!becca.getNote(getUserHiddenNoteId(adminUserId));
}

/** Whether the note is a user's hidden note or one of the personal notes that `ensureUserHomes()` creates in it. */
export function isPersonalNote({ noteId, ownerId }: Pick<BNote, "noteId" | "ownerId">): boolean {
    if (!ownerId) {
        return false;
    }

    const kinds = Object.keys(SHARED_PERSONAL_NOTE_IDS) as (keyof PersonalNoteIds)[];
    return noteId === getUserHiddenNoteId(ownerId) || kinds.some((kind) => noteId === getOwnPersonalNoteId(kind, ownerId));
}

function getPersonalNoteIds(userId: string | undefined): PersonalNoteIds {
    return {
        llmChat: getPersonalNoteId("llmChat", userId),
        search: getPersonalNoteId("search", userId),
        linkSearch: getPersonalNoteId("linkSearch", userId),
        bulkAction: getPersonalNoteId("bulkAction", userId),
        userHidden: getPersonalNoteId("userHidden", userId),
        customDictionary: getPersonalNoteId("customDictionary", userId)
    };
}

/** The ID of a personal note of the user in CLS, creating the note when missing. */
export function ensureActingUserPersonalNote(kind: Exclude<keyof PersonalNoteIds, "linkSearch">): string {
    const noteId = getPersonalNoteId(kind, getUserId());
    if (noteId !== SHARED_PERSONAL_NOTE_IDS[kind] && !becca.getNote(noteId)) {
        const user = userService.getUserById(getUserId() ?? userService.getAdminUserId());
        if (user) {
            ensureUserHiddenNotes(user.userId, user.username);
        }
    }

    return noteId;
}

/**
 * The home of the user in CLS, which stands in for `root` as the parent of their top-level notes.
 * Returns `null` for the primary admin and for work without a user in CLS, which both keep `root`.
 */
export function getActingUserHomeNoteId(): string | null {
    const userId = getUserId();
    if (!userId || userId === userService.getAdminUserId()) {
        return null;
    }

    return becca.getNote(getHomeNoteId(userId))?.noteId ?? null;
}

/**
 * Creates the user's home and their hidden notes where missing, and returns the home. The primary
 * admin gets hidden notes along with the first other user.
 */
function ensureUserNotes(userId: string, username: string): BNote {
    const admin = userService.getUserById(userService.getAdminUserId());
    /* v8 ignore else -- the primary admin cannot be deleted */
    if (admin) {
        ensureUserHiddenNotes(admin.userId, admin.username);
    }

    ensureUserHiddenNotes(userId, username);
    return ensureUserHome(userId, username);
}

/** Returns the user's home note, creating it (and the Users note) when missing. */
function ensureUserHome(userId: string, username: string): BNote {
    const existing = becca.getNote(getHomeNoteId(userId));
    if (existing) {
        return existing;
    }

    return getSql().transactional(() => noteService.createNewNote({
        noteId: getHomeNoteId(userId),
        parentNoteId: getOrCreateUsersNote().noteId,
        ownerId: userId,
        title: username,
        type: "text",
        content: "",
        attributes: [{ type: "label", name: "iconClass", value: "bx bx-user" }]
    }).note);
}

/**
 * Gives every user except the primary admin a home, whose notes stay under `root`, and every user a
 * hidden note. A single-user instance gets none of them.
 */
function ensureUserHomes() {
    const users = getSql().getRows<{ userId: string; username: string }>(
        "SELECT userId, username FROM users WHERE isDeleted = 0 AND userId != ? ORDER BY dateCreated",
        [userService.getAdminUserId()]
    );

    for (const { userId, username } of users) {
        ensureUserNotes(userId, username);
    }
}

/** Names the user's home and hidden note after them. */
function renameUserNotes(userId: string, username: string) {
    for (const noteId of [ getHomeNoteId(userId), getUserHiddenNoteId(userId) ]) {
        const note = becca.getNote(noteId);
        if (note && note.title !== username) {
            note.title = username;
            note.save();
        }
    }
}

/**
 * The home at the top of the user's tree, which their client shows as "My notes": only members have
 * one, since an admin sees the whole tree, with their home under the Users note.
 */
function getTopLevelHomeNoteId(userId: string): string | undefined {
    if (userService.isUserAdmin(userId)) {
        return undefined;
    }

    return getSql().getValue<string>(
        "SELECT noteId FROM notes WHERE noteId = ? AND isDeleted = 0", [getHomeNoteId(userId)]
    ) ?? undefined;
}

/**
 * Whether the note is the Users note, a user's home or their hidden note. Access to them cannot be
 * given: a grant covers everything below, so it would hand over a user's notes, or everyone's,
 * including those yet to come.
 */
function isUserOrUsersNote(noteId: string): boolean {
    return noteId === USERS_NOTE_ID || isUserNote(noteId);
}

/**
 * Whether the note is a user's home or hidden note, looked up among the users since a note ID can be
 * forced. Its title follows the username (`renameUserNotes()`), so it cannot be renamed by hand.
 */
function isUserNote(noteId: string): boolean {
    return !!getSql().getValue<number>(
        "SELECT 1 FROM users WHERE ? IN (? || userId, ? || userId)",
        [noteId, HOME_NOTE_ID_PREFIX, USER_HIDDEN_NOTE_ID_PREFIX]
    );
}

export default {
    ensureUserNotes, ensureUserHome, ensureUserHomes, renameUserNotes, getTopLevelHomeNoteId, getPersonalNoteId, getPersonalNoteIds,
    getLaunchBarNoteId, getLaunchBarUserId: getPersonalNotesOwnerId,
    isUserOrUsersNote, isUserNote
};

/**
 * Creates the user's hidden note and the personal notes in it, where missing. It runs as the system,
 * since the user cannot write the system note that holds the hidden notes.
 */
function ensureUserHiddenNotes(userId: string, username: string) {
    runAsSystem(() => getSql().transactional(() => {
        if (!becca.getNote(getUserHiddenNoteId(userId))) {
            noteService.createNewNote({
                noteId: getUserHiddenNoteId(userId),
                parentNoteId: getOrCreateHiddenUsersNote().noteId,
                ownerId: userId,
                title: username,
                type: "book",
                content: "",
                attributes: [{ type: "label", name: "iconClass", value: "bx bx-user" }]
            });
        }

        if (!becca.getNote(getOwnPersonalNoteId("search", userId))) {
            noteService.createNewNote({
                noteId: getOwnPersonalNoteId("search", userId),
                parentNoteId: getUserHiddenNoteId(userId),
                ownerId: userId,
                title: t("hidden-subtree.search-history-title"),
                type: "doc",
                content: ""
            });
        }

        if (!becca.getNote(getOwnPersonalNoteId("bulkAction", userId))) {
            noteService.createNewNote({
                noteId: getOwnPersonalNoteId("bulkAction", userId),
                parentNoteId: getUserHiddenNoteId(userId),
                ownerId: userId,
                title: t("hidden-subtree.bulk-action-title"),
                type: "doc",
                content: ""
            });
        }

        if (!becca.getNote(getOwnPersonalNoteId("llmChat", userId))) {
            noteService.createNewNote({
                noteId: getOwnPersonalNoteId("llmChat", userId),
                parentNoteId: getUserHiddenNoteId(userId),
                ownerId: userId,
                title: t("hidden-subtree.llm-chat-history-title"),
                type: "book",
                content: "",
                attributes: [
                    { type: "label", name: "viewType", value: "grid" },
                    { type: "label", name: "iconClass", value: "bx bx-message-square-dots" }
                ]
            });
        }

        if (!becca.getNote(getOwnPersonalNoteId("userHidden", userId))) {
            noteService.createNewNote({
                noteId: getOwnPersonalNoteId("userHidden", userId),
                parentNoteId: getUserHiddenNoteId(userId),
                ownerId: userId,
                title: t("hidden-subtree.user-hidden-title"),
                type: "doc",
                content: "",
                attributes: [{ type: "label", name: "docName", value: "user_hidden" }]
            });
        }

        if (!becca.getNote(getOwnPersonalNoteId("customDictionary", userId))) {
            noteService.createNewNote({
                noteId: getOwnPersonalNoteId("customDictionary", userId),
                parentNoteId: getUserHiddenNoteId(userId),
                ownerId: userId,
                title: t("hidden-subtree.custom-dictionary-title"),
                type: "code",
                content: "",
                attributes: [{ type: "label", name: "iconClass", value: "bx bx-book" }]
            });
        }

        if (!becca.getNote(getPersonalLaunchBarNoteId("_lbRoot", userId))) {
            hiddenSubtreeService.checkUserLaunchBar(userId);
        }
    }));
}

function getOwnPersonalNoteId(kind: keyof PersonalNoteIds, userId: string) {
    return `${kind}_${userId}`;
}

function getOrCreateHiddenUsersNote(): BNote {
    return becca.getNote(HIDDEN_USERS_NOTE_ID) ?? noteService.createNewNote({
        noteId: HIDDEN_USERS_NOTE_ID,
        parentNoteId: "_hidden",
        ignoreForbiddenParents: true,
        ownerId: userService.getAdminUserId(),
        title: t("user_homes.users-title"),
        type: "book",
        content: "",
        attributes: [{ type: "label", name: "iconClass", value: "bx bx-group" }]
    }).note;
}

function getOrCreateUsersNote(): BNote {
    const existing = becca.getNote(USERS_NOTE_ID);
    if (existing) {
        return existing;
    }

    return noteService.createNewNote({
        noteId: USERS_NOTE_ID,
        parentNoteId: "root",
        ownerId: userService.getAdminUserId(),
        title: t("user_homes.users-title"),
        type: "book",
        content: "",
        attributes: [{ type: "label", name: "iconClass", value: "bx bx-group" }]
    }).note;
}

// Shared with me exists only in the member's view, so a branch that moves a note onto or off it
// produces no entity change their client could apply; the client reloads its tree instead.
for (const event of [ eventService.ENTITY_CREATED, eventService.ENTITY_DELETED ]) {
    eventService.subscribe(event, ({ entityName, entity }) => {
        const userId = getUserId();
        if (entityName === "branches" && userId && changesSharedWithMe(entity as BBranch, userId)) {
            ws.reloadFrocaForUser(userId, "shared with me changed");
        }
    });
}

// A client is not sent a branch when its member cannot see one of the two notes, so it does not learn
// that the branch publishes notes below it, or no longer does. It reloads its tree instead.
for (const event of [ eventService.ENTITY_CREATED, eventService.ENTITY_DELETED ]) {
    eventService.subscribe(event, ({ entityName, entity }) => {
        if (entityName === "branches" && hasMembers()) {
            for (const userId of getMembersPublishedUnseen(entity as BBranch)) {
                ws.reloadFrocaForUser(userId, "published through a hidden parent");
            }
        }
    });
}

/** The members who can see a note at or below the public `branch`, but not the branch itself. */
function getMembersPublishedUnseen({ noteId, parentNoteId }: BBranch) {
    const note = becca.allNotes[noteId];
    if (!note || !isPubliclyShared(becca, parentNoteId)) {
        return [];
    }

    const { canUserAccessNote } = permissionService;
    const noteIds = runAsSystem(() => note.getSubtreeNoteIds());
    return userService.listUsers().filter(({ userId, isAdmin }) => {
        const isBranchVisible = canUserAccessNote(noteId, userId)
            && (parentNoteId === "_share" || canUserAccessNote(parentNoteId, userId));
        return !isAdmin && !isBranchVisible && noteIds.some((id) => canUserAccessNote(id, userId));
    }).map(({ userId }) => userId);
}

/**
 * Whether adding or removing `branch` changes what Shared with me lists: the note keeps other
 * branches, and the member can see none of their parents. As in the list itself, only a place in the
 * tree counts.
 */
function changesSharedWithMe(branch: BBranch, userId: string) {
    const view = becca.getView();
    const note = becca.allNotes[branch.noteId];
    if (!view || !note || !isPlaceInTree(branch) || note.noteId.startsWith("_") || note.noteId === getHomeNoteId(userId)
            || !view.canSeeNote(note.noteId) || !view.canSeeNote(branch.parentNoteId)) {
        return false;
    }

    const others = note.allParentBranches.filter((other) => other.branchId !== branch.branchId && !other.isDeleted && isPlaceInTree(other));
    return others.length > 0 && !others.some((other) => view.canSeeNote(other.parentNoteId));
}
