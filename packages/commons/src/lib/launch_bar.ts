/**
 * @module launch_bar The note IDs of launch bars (across front-end and back-end)
 *
 * The launch bar of a database with one user is made of system notes, such as `_lbVisibleLaunchers`.
 * On a server with several users, each has a launch bar of their own below their hidden note, whose
 * IDs name the system note they stand in for and the user: `lbVisibleLaunchers_<userId>`. They have
 * no `_` prefix, since every member sees the system notes.
 */

/** The system note at the top of each launch bar: the desktop's and the mobile one. */
export const LAUNCH_BAR_ROOT_NOTE_IDS: readonly string[] = [ "_lbRoot", "_lbMobileRoot" ];

/** The system notes that hold the launchers of a launch bar. */
const LAUNCHERS_NOTE_IDS: readonly string[] = [
    "_lbAvailableLaunchers", "_lbVisibleLaunchers", "_lbMobileAvailableLaunchers", "_lbMobileVisibleLaunchers"
];

/** The system note whose children are the bookmarks. */
export const BOOKMARKS_NOTE_ID = "_lbBookmarks";

const PERSONAL_NOTE_ID_PATTERN = /^(lb[A-Z][a-zA-Z0-9]*)_(.+)$/;

/** The ID of the note that stands in for the launch bar's system note in the launch bar of the user. */
export function getPersonalLaunchBarNoteId(systemNoteId: string, userId: string) {
    const name = systemNoteId.replace(/^_(lb)?/, "");
    return `lb${name.charAt(0).toUpperCase()}${name.slice(1)}_${userId}`;
}

/** Whether the ID is of a built-in note in a user's own launch bar. */
export function isPersonalLaunchBarNoteId(noteId: string) {
    return PERSONAL_NOTE_ID_PATTERN.test(noteId);
}

/**
 * The system note that a note of a user's own launch bar stands in for, so that one comparison
 * covers every launch bar. Any other ID is returned as it is. Only for the notes whose system ID
 * starts with `_lb`, as those of every container do.
 */
export function getSystemLaunchBarNoteId(noteId: string) {
    const match = PERSONAL_NOTE_ID_PATTERN.exec(noteId);
    return match ? `_${match[1]}` : noteId;
}

/** The note that stands in for `systemNoteId` in the launch bar that the built-in note `noteId` is part of. */
export function getNoteIdInSameLaunchBar(noteId: string, systemNoteId: string) {
    const match = PERSONAL_NOTE_ID_PATTERN.exec(noteId);
    return match ? getPersonalLaunchBarNoteId(systemNoteId, match[2]) : systemNoteId;
}

/** Whether the ID is of the root of a launch bar or of a note that holds its launchers. */
export function isLaunchBarContainer(noteId: string) {
    const systemNoteId = getSystemLaunchBarNoteId(noteId);
    return LAUNCH_BAR_ROOT_NOTE_IDS.includes(systemNoteId) || LAUNCHERS_NOTE_IDS.includes(systemNoteId);
}

/** SQL `GLOB` patterns of the IDs that `isPersonalShortcutContainer()` recognizes. */
export const PERSONAL_SHORTCUT_CONTAINER_GLOBS: readonly string[] =
    [ BOOKMARKS_NOTE_ID, ...LAUNCHERS_NOTE_IDS ].map((noteId) => getPersonalLaunchBarNoteId(noteId, "?*"));

/**
 * Whether the ID is of a note in a user's own launch bar that holds shortcuts to notes: bookmarks,
 * or notes dropped among the launchers. Owning it gives no access to the notes below it.
 */
export function isPersonalShortcutContainer(noteId: string) {
    const systemNoteId = getSystemLaunchBarNoteId(noteId);
    return systemNoteId !== noteId
        && (systemNoteId === BOOKMARKS_NOTE_ID || LAUNCHERS_NOTE_IDS.includes(systemNoteId));
}
