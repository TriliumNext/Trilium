import {
    getNoteIdInSameLaunchBar, getPersonalLaunchBarNoteId, getSystemLaunchBarNoteId
} from "@triliumnext/commons/src/lib/launch_bar.js";

/**
 * The note that stands in for the launch bar's system note, such as `_lbBookmarks`, in the launch
 * bar of the signed-in user: the system note itself while there is only one user.
 */
export function getLaunchBarNoteId(systemNoteId: string) {
    const userId = window.glob.launchBarUserId;
    return userId ? getPersonalLaunchBarNoteId(systemNoteId, userId) : systemNoteId;
}

/** Whether the note holds the launchers that its launch bar shows. */
export function isVisibleLaunchersRoot(noteId: string | undefined) {
    return !!noteId && [ "_lbVisibleLaunchers", "_lbMobileVisibleLaunchers" ].includes(getSystemLaunchBarNoteId(noteId));
}

/** Whether the note holds the launchers that its launch bar leaves out. */
export function isAvailableLaunchersRoot(noteId: string | undefined) {
    return !!noteId && [ "_lbAvailableLaunchers", "_lbMobileAvailableLaunchers" ].includes(getSystemLaunchBarNoteId(noteId));
}

/**
 * The note that holds the visible or the available launchers of the launch bar that the launchers
 * under `parentNoteId` are in, and the branch that places it there. The IDs of these branches are
 * predictable: `${parentNoteId}_${noteId}`.
 */
export function getLaunchersRoot(parentNoteId: string, section: "Visible" | "Available") {
    const layout = getSystemLaunchBarNoteId(parentNoteId).startsWith("_lbMobile") ? "Mobile" : "";
    const noteId = getNoteIdInSameLaunchBar(parentNoteId, `_lb${layout}${section}Launchers`);
    return { noteId, branchId: `${getNoteIdInSameLaunchBar(parentNoteId, `_lb${layout}Root`)}_${noteId}` };
}
