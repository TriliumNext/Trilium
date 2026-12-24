import {
    getSystemLaunchBarNoteId, HOME_NOTE_ID_PREFIX, isPersonalShortcutContainer, type PersonalNoteIds, TASK_STATES_CONTAINER_ID,
    USER_HIDDEN_NOTE_ID_PREFIX, USERS_NOTE_ID
} from "@triliumnext/commons";
import { t } from "i18next";

import { ForbiddenError } from "../errors.js";
import { getUserId, isSystem } from "../services/context.js";
import NoteSet from "../services/search/note_set.js";
import { getSql } from "../services/sql/index.js";
import dateUtils from "../services/utils/date.js";
import type Becca from "./becca-interface.js";
import BAttribute from "./entities/battribute.js";
import BBranch from "./entities/bbranch.js";
import BNote from "./entities/bnote.js";

/**
 * The virtual note at the top of a member's tree that lists the notes they can see but not reach
 * from their tree: notes shared with them whose parents they cannot see, and their own notes left
 * under a grant they lost.
 */
export const SHARED_WITH_ME_NOTE_ID = "_sharedWithMe";

/**
 * The system notes of the tools that only admins can use, and the launcher of one of them, which
 * also stands for its counterpart in each user's own launch bar. A member sees none of them.
 */
const ADMIN_ONLY_NOTE_IDS = new Set([ "_sqlConsole", "_backendLog", "_lbBackendLog" ]);

/**
 * What one member sees of the Becca. Admins and system scopes have no view: they read the Becca
 * as it is. A member sees `root`, the `_` system notes except those of `ADMIN_ONLY_NOTE_IDS`, the
 * task states, and every note at or below a note they own or a note shared with them or with one of
 * their groups, as in `permission_service`. The owner of a note therefore sees what others add below it. Their launch bar is the exception: a note they
 * bookmark or drop there does not become theirs. A member writes the notes they own and every note
 * at or below a note they own or were granted write access to. The system notes are read-only, but
 * see `isOpenContainer()`.
 */
export class NoteView {
    readonly notes: Record<string, BNote>;
    readonly branches: Record<string, BBranch>;
    readonly attributes: Record<string, BAttribute>;
    readonly childParentToBranch: Record<string, BBranch>;

    private readonly visibleNoteIds: Set<string>;
    private readonly writableNoteIds: Set<string>;
    private readonly homeNoteId: string;
    private readonly homeBranch: BBranch | null;
    private readonly sharedWithMe: BNote | null;
    private readonly sharedWithMeRootBranch: BBranch | null;
    private readonly sharedWithMeBranches = new Map<string, BBranch>();
    private noteSet: NoteSet | null = null;

    constructor(private readonly becca: Becca, private readonly userId: string) {
        const noteIds = collectNoteIds(becca, userId);
        this.visibleNoteIds = noteIds.visible;
        this.writableNoteIds = noteIds.writable;
        this.homeNoteId = `${HOME_NOTE_ID_PREFIX}${userId}`;

        const home = becca.allNotes[this.homeNoteId];
        this.homeBranch = home && this.canSeeNote(this.homeNoteId) && !home.allParents.some((parent) => parent.noteId === "root")
            ? virtualBranch("root", this.homeNoteId, 0, true)
            : null;

        const unreachable = this.findUnreachableNotes();
        this.sharedWithMe = unreachable.length ? createSharedWithMeNote(becca) : null;
        this.sharedWithMeRootBranch = this.sharedWithMe ? virtualBranch("root", SHARED_WITH_ME_NOTE_ID, 1, true) : null;
        for (const [ index, note ] of unreachable.entries()) {
            this.sharedWithMeBranches.set(note.noteId, virtualBranch(SHARED_WITH_ME_NOTE_ID, note.noteId, (index + 1) * 10, false));
        }

        this.notes = filteredRecord(() => becca.allNotes, (note) => this.canSeeNote(note.noteId), this.overlayNotes());
        this.branches = filteredRecord(() => becca.allBranches, (branch) => this.canSeeBranch(branch), this.overlayBranches("branchId"));
        this.attributes = filteredRecord(() => becca.allAttributes, (attribute) => this.canSeeNote(attribute.noteId),
            Object.fromEntries((this.sharedWithMe?.ownedAttributes ?? []).map((attribute) => [ attribute.attributeId, attribute ])));
        this.childParentToBranch = filteredRecord(() => becca.allChildParentToBranch, (branch) => this.canSeeBranch(branch),
            this.overlayBranches("childParent"));
    }

    canSeeNote(noteId: string) {
        return this.visibleNoteIds.has(noteId) || (noteId === SHARED_WITH_ME_NOTE_ID && !!this.sharedWithMe);
    }

    /**
     * Whether the member can change the note: its row, content, attributes, attachments and
     * revisions, and the branches below it. A note they own counts before the view is rebuilt. Access
     * to a script lets them use it, not change it (`isScript()`).
     */
    canWriteNote(noteId: string) {
        const note = this.becca.allNotes[noteId];
        return note?.ownerId === this.userId
            || (this.writableNoteIds.has(noteId) && !(note && isScript(note)));
    }

    canSeeBranch(branch: Pick<BBranch, "noteId" | "parentNoteId">) {
        return this.canSeeNote(branch.noteId) && (branch.parentNoteId === "none" || this.canSeeNote(branch.parentNoteId));
    }

    parentBranchesOf(note: BNote): BBranch[] {
        const branches = note.allParentBranches.filter((branch) => this.canSeeBranch(branch));
        const extra = note.noteId === this.homeNoteId ? this.homeBranch : this.sharedWithMeBranches.get(note.noteId);
        if (extra) {
            branches.push(extra);
        }
        if (note.noteId === SHARED_WITH_ME_NOTE_ID && this.sharedWithMeRootBranch) {
            branches.push(this.sharedWithMeRootBranch);
        }

        return branches;
    }

    parentsOf(note: BNote): BNote[] {
        return this.parentBranchesOf(note)
            .map((branch) => this.notes[branch.parentNoteId])
            .filter((parent): parent is BNote => !!parent);
    }

    childrenOf(note: BNote): BNote[] {
        if (note.noteId === SHARED_WITH_ME_NOTE_ID) {
            return [ ...this.sharedWithMeBranches.keys() ].map((noteId) => this.becca.allNotes[noteId]);
        }

        const children = note.allChildren.filter((child) => this.canSeeNote(child.noteId));
        if (note.noteId === "root") {
            const home = this.homeBranch ? this.becca.allNotes[this.homeNoteId] : null;
            if (home) {
                children.unshift(home);
            }
            if (this.sharedWithMe) {
                children.splice(home ? 1 : 0, 0, this.sharedWithMe);
            }
        }

        return children;
    }

    /** The note set search starts from, which holds only what the member can see. */
    getAllNoteSet(allNoteSet: NoteSet) {
        this.noteSet ??= new NoteSet([
            ...allNoteSet.notes.filter((note) => this.canSeeNote(note.noteId)),
            ...Object.values(this.overlayNotes())
        ]);
        return this.noteSet;
    }

    private overlayNotes(): Record<string, BNote> {
        return this.sharedWithMe ? { [SHARED_WITH_ME_NOTE_ID]: this.sharedWithMe } : {};
    }

    private overlayBranches(keyedBy: "branchId" | "childParent"): Record<string, BBranch> {
        const branches = [ ...this.sharedWithMeBranches.values(), this.homeBranch, this.sharedWithMeRootBranch ]
            .filter((branch): branch is BBranch => !!branch);

        return Object.fromEntries(branches.map((branch) => [
            keyedBy === "branchId" ? branch.branchId : `${branch.noteId}-${branch.parentNoteId}`, branch
        ]));
    }

    /**
     * Visible notes none of whose parents the member can see, which their tree would otherwise not
     * show. What a former admin left in an admin-only note is not listed.
     */
    private findUnreachableNotes() {
        const unreachable: BNote[] = [];
        for (const noteId of this.visibleNoteIds) {
            if (noteId === "root" || noteId === this.homeNoteId || noteId.startsWith("_")) {
                continue;
            }

            const note = this.becca.allNotes[noteId];
            if (note && !note.allParentBranches.some((branch) => isPlaceInTree(branch)
                && (this.visibleNoteIds.has(branch.parentNoteId) || ADMIN_ONLY_NOTE_IDS.has(branch.parentNoteId)))) {
                unreachable.push(note);
            }
        }

        return unreachable.sort((a, b) => a.title.localeCompare(b.title));
    }
}

/**
 * The view the current scope reads the Becca through, or `null` for an admin or a system scope.
 * Throws for a scope that acts for no user, once members exist.
 */
export function getNoteView(becca: Becca): NoteView | null {
    if (!hasMembers() || isSystem()) {
        return null;
    }

    const userId = getUserId();
    if (!userId) {
        throw new Error("The Becca was read in a scope that acts for no user and is not a system scope.");
    }

    let cached = viewsByUser.get(userId);
    if (!cached || cached.version !== version || cached.becca !== becca) {
        if (isDeletedUser(userId)) {
            throw new ForbiddenError("The Becca was read for a deleted user.");
        }
        cached = { version, becca, view: isUserAdmin(userId) ? null : new NoteView(becca, userId) };
        viewsByUser.set(userId, cached);
    }

    return cached.view;
}

/**
 * Whether the scope acts for nobody on an instance with members, such as a request without a
 * session, so that a read of the Becca throws. A public page checks this to leave notes out.
 */
export function isVisitorScope() {
    return hasMembers() && !isSystem() && !getUserId();
}

/**
 * Whether the ID is of a system note where every user places notes of their own: the public shares,
 * and the notes that scripts keep. Adding or removing a branch there takes write access to the note
 * placed instead of to the container, which stays read-only for members.
 */
export function isOpenContainer(noteId: string) {
    return noteId === "_share" || noteId === "_userHidden";
}

/**
 * Whether the user can place the note below `parentNoteId`. The owner of a note has access to all
 * that is below it, so a user who does not own the note can only place it where nobody becomes an
 * owner of it or of a note above it. A user's launch bar and bookmarks give no access.
 */
export function canPlaceNote(becca: Becca, userId: string, noteId: string, parentNoteId: string) {
    if (becca.allNotes[noteId]?.ownerId === userId || isPersonalShortcutContainer(parentNoteId)) {
        return true;
    }

    const currentOwnerIds = collectOwnerIds(becca, noteId);
    for (const ownerId of collectOwnerIds(becca, parentNoteId)) {
        if (!currentOwnerIds.has(ownerId)) {
            return false;
        }
    }

    return true;
}

/**
 * Whether the system gives the ID a meaning of its own: the `_` system notes, and the notes derived
 * from a user, such as their home and launch bar. Members cannot create a note with such an ID.
 */
export function isReservedNoteId(noteId: string) {
    return noteId.startsWith("_") || /^lb.*_/.test(noteId) || [ "root", "none", USERS_NOTE_ID ].includes(noteId)
        || [ HOME_NOTE_ID_PREFIX, USER_HIDDEN_NOTE_ID_PREFIX, ...Object.keys(PERSONAL_NOTE_KINDS).map((kind) => `${kind}_`) ]
            .some((prefix) => noteId.startsWith(prefix));
}

const PERSONAL_NOTE_KINDS: Record<keyof PersonalNoteIds, true> = {
    llmChat: true, search: true, linkSearch: true, bulkAction: true, userHidden: true, customDictionary: true
};

/**
 * Whether Trilium can run the content of the note: a script, the markup that a script or a render
 * note shows, a template of published pages or an SQL console. Only its owner and admins can change
 * such a note, whatever access others have, so its owner alone decides where it can run
 * (`script_trust`).
 */
export function isScript({ type, mime }: Pick<BNote, "type" | "mime">) {
    return [ "code", "file", "render", "launcher" ].includes(type) && SCRIPT_MIME.test(mime);
}

const SCRIPT_MIME = /^(application\/javascript.*|application\/x-javascript|text\/javascript|text\/jsx|text\/html|application\/x-ejs|text\/x-sqlite;schema=trilium)$/;

/** Whether the note is `_share` or below it, through parents the current scope cannot see too. */
export function isPubliclyShared(becca: Becca, noteId: string, visited = new Set<string>()): boolean {
    if (noteId === "_share") {
        return true;
    }
    if (visited.has(noteId)) {
        return false;
    }

    visited.add(noteId);
    return !!becca.allNotes[noteId]?.allParents.some((parent) =>
        !isPersonalShortcutContainer(parent.noteId) && isPubliclyShared(becca, parent.noteId, visited));
}

/**
 * Whether a parent that the member cannot see publishes the note, which their client could not tell
 * from the parents it knows. Undefined in a scope that sees every parent.
 */
export function isSharedByHiddenParent(becca: Becca, noteId: string): boolean | undefined {
    const view = becca.getView();
    return view ? !!becca.allNotes[noteId]?.allParents.some((parent) => !view.canSeeNote(parent.noteId)
        && isPubliclyShared(becca, parent.noteId)) : undefined;
}

/**
 * Whether the branch shows the note in the tree, unlike a bookmark or a public share
 * (`BBranch.isWeak`) and a note dropped onto the user's launch bar.
 */
export function isPlaceInTree(branch: BBranch) {
    return !branch.isWeak
        && (branch.childNote.type === "launcher" || !isPersonalShortcutContainer(branch.parentNoteId));
}

/**
 * Discards every member's view. Called on a change to which notes exist, where they sit or who may
 * see them.
 */
export function invalidateNoteVisibility() {
    version++;
}

/** Changes whenever `invalidateNoteVisibility()` is called, for caches that depend on the same. */
export function getNoteVisibilityVersion() {
    return version;
}

let version = 0;
const viewsByUser = new Map<string, { version: number; becca: Becca; view: NoteView | null }>();
let members: { version: number; exist: boolean } | null = null;

/**
 * Whether any user is not an admin; without one, no scope reads a filtered Becca. A database from
 * before migration 250 has no `users` table, and so no members.
 */
export function hasMembers() {
    if (members?.version !== version) {
        let exist = false;
        try {
            exist = !!getSql().getValue<number>("SELECT 1 FROM users WHERE isDeleted = 0 AND isAdmin = 0 LIMIT 1");
        } catch (e) {
            // Any other error would turn the filter off for everyone.
            if (!(e instanceof Error && e.message.includes("no such table: users"))) {
                throw e;
            }
        }
        members = { version, exist };
    }

    return members.exist;
}

/** The notes a member sees and the notes they write: the subtrees below their own notes and their grants. */
function collectNoteIds(becca: Becca, userId: string) {
    const visible = new Set<string>([ "root" ]);
    const owned: string[] = [];
    for (const [ noteId, note ] of Object.entries(becca.allNotes)) {
        if (note.ownerId === userId) {
            owned.push(noteId);
        } else if (noteId.startsWith("_")) {
            visible.add(noteId);
        }
    }

    const grants = getSql().getRows<{ noteId: string; canWrite: number }>(
        `SELECT noteId, canWrite FROM note_permissions
          WHERE (canRead = 1 OR canWrite = 1)
            AND (userId = ? OR groupId IN (SELECT groupId FROM user_group_members WHERE userId = ?))`,
        [ userId, userId ]
    ).filter((grant) => grant.noteId in becca.allNotes);

    const writable = collectSubtrees(becca, [ ...owned, ...grants.filter((grant) => grant.canWrite).map((grant) => grant.noteId) ]);
    // A task state that an admin adds has a random ID, and notes of every user refer to it by name.
    const readable = [ ...owned, ...grants.map((grant) => grant.noteId), TASK_STATES_CONTAINER_ID ];
    for (const noteId of collectSubtrees(becca, readable)) {
        visible.add(noteId);
    }
    for (const noteId of visible) {
        if (ADMIN_ONLY_NOTE_IDS.has(getSystemLaunchBarNoteId(noteId))) {
            visible.delete(noteId);
        }
    }

    return { visible, writable };
}

/**
 * The notes at or below `noteIds`, across every branch except those out of a user's own launch bar,
 * which `permission_service` leaves out as well.
 */
function collectSubtrees(becca: Becca, noteIds: string[]) {
    const pending = [ ...noteIds ];
    const collected = new Set<string>();
    while (pending.length) {
        const noteId = pending.pop() as string;
        if (collected.has(noteId)) {
            continue;
        }

        collected.add(noteId);
        if (isPersonalShortcutContainer(noteId)) {
            continue;
        }

        /* v8 ignore next -- every pending note ID comes from becca.allNotes or a note's allChildren. */
        for (const child of becca.allNotes[noteId]?.allChildren ?? []) {
            pending.push(child.noteId);
        }
    }

    return collected;
}

/** The owners of the note and of every note above it, leaving out the parents that give no access. */
function collectOwnerIds(becca: Becca, noteId: string) {
    const pending = [ noteId ];
    const collected = new Set<string>();
    const ownerIds = new Set<string>();
    while (pending.length) {
        const currentNoteId = pending.pop() as string;
        if (collected.has(currentNoteId)) {
            continue;
        }

        collected.add(currentNoteId);
        const note = becca.allNotes[currentNoteId];
        if (note?.ownerId) {
            ownerIds.add(note.ownerId);
        }

        for (const parent of note?.allParents ?? []) {
            if (!isPersonalShortcutContainer(parent.noteId)) {
                pending.push(parent.noteId);
            }
        }
    }

    return ownerIds;
}

/** Reads the role directly: `user_service` goes through options, which would close an import cycle with the Becca. */
function isUserAdmin(userId: string) {
    return !!getSql().getValue<number>("SELECT isAdmin FROM users WHERE userId = ? AND isDeleted = 0", [ userId ]);
}

function isDeletedUser(userId: string) {
    return !!getSql().getValue("SELECT 1 FROM users WHERE userId = ? AND isDeleted = 1", [ userId ]);
}

/**
 * A record whose reads see only the entries `canSee` lets through, plus `overlay`, and whose writes
 * go to the Becca's own record, which `source` returns.
 */
function filteredRecord<T>(source: () => Record<string, T>, canSee: (value: T) => boolean, overlay: Record<string, T>) {
    const isVisible = (key: string | symbol) => {
        if (typeof key !== "string") {
            return false;
        }
        if (Object.hasOwn(overlay, key)) {
            return true;
        }
        const value = source()[key];
        return value !== undefined && Object.hasOwn(source(), key) && canSee(value);
    };

    return new Proxy({} as Record<string, T>, {
        get: (_target, key) => typeof key === "string" && isVisible(key)
            ? (Object.hasOwn(overlay, key) ? overlay[key] : source()[key])
            : undefined,
        has: (_target, key) => isVisible(key),
        ownKeys: () => [ ...Object.keys(source()).filter(isVisible), ...Object.keys(overlay).filter((key) => !Object.hasOwn(source(), key)) ],
        getOwnPropertyDescriptor: (_target, key) => isVisible(key)
            ? { configurable: true, enumerable: true, writable: true, value: Object.hasOwn(overlay, key as string) ? overlay[key as string] : source()[key as string] }
            : undefined,
        set: (_target, key, value) => {
            source()[key as string] = value;
            return true;
        },
        deleteProperty: (_target, key) => {
            delete source()[key as string];
            return true;
        }
    });
}

function virtualBranch(parentNoteId: string, noteId: string, notePosition: number, isExpanded: boolean) {
    const branch = new BBranch().update([ `${parentNoteId}_${noteId}`, noteId, parentNoteId, null, notePosition, isExpanded, dateUtils.utcNowDateTime() ]);
    branch.isVirtual = true;
    return branch;
}

function createSharedWithMeNote(becca: Becca) {
    const now = dateUtils.utcNowDateTime();
    const note = new BNote().update([
        SHARED_WITH_ME_NOTE_ID, t("user_homes.shared-with-me-title"), "book", "", false, null,
        dateUtils.localNowDateTime(), dateUtils.localNowDateTime(), now, now, null
    ]);
    note.initRelations();
    note.isVirtual = true;
    // `BNote.isHiddenCompletely()` reads the unfiltered parents, and search leaves out hidden notes.
    note.allParents.push(becca.allNotes["root"]);

    const icon = new BAttribute().update([
        `v_${SHARED_WITH_ME_NOTE_ID}_liconClass`, SHARED_WITH_ME_NOTE_ID, "label", "iconClass", "bx bx-group", false, 10, now
    ]);
    icon.isVirtual = true;
    note.ownedAttributes.push(icon);

    return note;
}
