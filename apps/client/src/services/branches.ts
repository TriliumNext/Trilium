import type { ProgressPhase } from "@triliumnext/commons";

import appContext from "../components/app_context.js";
import type FBranch from "../entities/fbranch.js";
import type { ResolveOptions } from "../widgets/dialogs/delete_notes.js";
import type { NoteTreeNode } from "../widgets/note_tree_view.js";
import froca from "./froca.js";
import hoistedNoteService from "./hoisted_note.js";
import { t } from "./i18n.js";
import server from "./server.js";
import toastService, { type ToastOptionsWithRequiredId } from "./toast.js";
import utils from "./utils.js";
import ws from "./ws.js";

// TODO: Deduplicate type with server
interface Response {
    success: boolean;
    message: string;
}

/** Moves the branches before `beforeBranchId`. Returns whether every move went through. */
async function moveBeforeBranch(branchIdsToMove: string[], beforeBranchId: string) {
    branchIdsToMove = filterRootNote(branchIdsToMove);
    branchIdsToMove = filterSearchBranches(branchIdsToMove);

    const beforeBranch = froca.getBranch(beforeBranchId);
    if (!beforeBranch) {
        return false;
    }

    if (beforeBranch.noteId === "root" || utils.isLaunchBarConfig(beforeBranch.noteId)) {
        toastService.showError(t("branches.cannot-move-notes-here"));
        return false;
    }

    // If the destination is one of them, it stays, and those that follow it go after it.
    const index = branchIdsToMove.indexOf(beforeBranchId);
    const following = index === -1 ? [] : branchIdsToMove.splice(index).slice(1);

    for (const branchIdToMove of branchIdsToMove) {
        const resp = await server.put<Response>(`branches/${branchIdToMove}/move-before/${beforeBranchId}`);

        if (!resp.success) {
            toastService.showError(resp.message);
            return false;
        }
    }
    return !following.length || await moveAfterBranch(following, beforeBranchId);
}

/** Moves the branches after `afterBranchId`. Returns whether every move went through. */
async function moveAfterBranch(branchIdsToMove: string[], afterBranchId: string) {
    branchIdsToMove = filterRootNote(branchIdsToMove);
    branchIdsToMove = filterSearchBranches(branchIdsToMove);

    const afterNote = await froca.getBranch(afterBranchId)?.getNote();
    if (!afterNote) {
        return false;
    }

    const forbiddenNoteIds = ["root", hoistedNoteService.getHoistedNoteId(), "_lbRoot", "_lbAvailableLaunchers", "_lbVisibleLaunchers"];

    if (forbiddenNoteIds.includes(afterNote.noteId)) {
        toastService.showError(t("branches.cannot-move-notes-here"));
        return false;
    }

    branchIdsToMove.reverse(); // need to reverse to keep the note order

    for (const branchIdToMove of branchIdsToMove) {
        const resp = await server.put<Response>(`branches/${branchIdToMove}/move-after/${afterBranchId}`);

        if (!resp.success) {
            toastService.showError(resp.message);
            return false;
        }
    }
    return true;
}

/**
 * Moves the movable branches under the note of `newParentBranchId`. Returns whether the move went through.
 * When the active note is moved, it follows to `newParentNotePath`, the parent's path as the user picked it.
 */
async function moveToParentNote(branchIdsToMove: string[], newParentBranchId: string, componentId?: string, newParentNotePath?: string) {
    const newParentBranch = froca.getBranch(newParentBranchId);
    if (!newParentBranch) {
        return false;
    }

    if (newParentBranch.noteId === "_lbRoot") {
        toastService.showError(t("branches.cannot-move-notes-here"));
        return false;
    }

    const activeContext = appContext.tabManager.getActiveContext();
    let movesActiveNote = false;
    const movableBranchIds: string[] = [];
    for (const branchIdToMove of filterRootNote(branchIdsToMove)) {
        const branchToMove = froca.getBranch(branchIdToMove);

        if (!branchToMove || branchToMove.noteId === hoistedNoteService.getHoistedNoteId() || (await branchToMove.getParentNote())?.type === "search") {
            continue;
        }

        movableBranchIds.push(branchIdToMove);
        movesActiveNote ||= branchToMove.noteId === activeContext?.noteId && branchToMove.parentNoteId === activeContext.parentNoteId;
    }

    if (movableBranchIds.length === 0) {
        return false;
    }

    const resp = await server.put<Response>(`branches/move-to/${newParentBranchId}`, { branchIds: movableBranchIds }, componentId);

    if (!resp.success) {
        toastService.showError(resp.message);
        return false;
    }

    if (activeContext && movesActiveNote && newParentNotePath) {
        await ws.waitForMaxKnownEntityChangeId();
        await activeContext.setNote(`${newParentNotePath}/${activeContext.noteId}`, { viewScope: activeContext.viewScope });
    }
    return true;
}

/**
 * Shows the delete confirmation screen
 *
 * @param branchIdsToDelete the list of branch IDs to delete.
 * @param forceDeleteAllClones whether to check by default the "Delete also all clones" checkbox.
 * @param moveToParent whether to automatically go to the parent note path after a succesful delete. Usually makes sense if deleting the active note(s).
 * @returns promise that returns false if the operation was cancelled or there was nothing to delete, true if the operation succeeded.
 */
async function deleteNotes(branchIdsToDelete: string[], forceDeleteAllClones = false, moveToParent = true, componentId?: string) {
    branchIdsToDelete = filterRootNote(branchIdsToDelete);

    if (branchIdsToDelete.length === 0) {
        return false;
    }

    const { proceed, deleteAllClones, eraseNotes, noteCountToDelete } =
        await new Promise<ResolveOptions>((res) =>
            appContext.triggerCommand("showDeleteNotesDialog",
                { branchIdsToDelete, callback: res, forceDeleteAllClones })
        );

    if (!proceed) {
        return false;
    }

    if (moveToParent) {
        try {
            await activateNeighbouringNotePath(branchIdsToDelete, deleteAllClones);
        } catch (e) {
            console.error(e);
        }
    }

    // One request for the whole selection, so the backend deletes it in a single transaction
    // and the tree refreshes once instead of once per note.
    await server.post("delete-notes", {
        branchIdsToDelete,
        deleteAllClones,
        eraseNotes,
        totalCount: noteCountToDelete,
        taskId: utils.randomString(10)
    }, componentId);

    return true;
}

/**
 * Moves the active tab off a note that the deletion is about to remove from its path. The
 * destination is the nearest sibling that survives the deletion (the next one, else the previous
 * one), so the tree keeps its scroll position and the user stays where they were working; the
 * parent is the fallback when no sibling survives.
 */
async function activateNeighbouringNotePath(branchIdsToDelete: string[], deleteAllClones = false) {
    const activeContext = appContext.tabManager.getActiveContext();
    const activeNotePath = activeContext?.notePathArray ?? [];

    // Find the deleted branch that appears earliest in the active note's path
    let earliestIndex = activeNotePath.length;
    for (const branchId of branchIdsToDelete) {
        const branch = froca.getBranch(branchId);
        if (branch) {
            const index = activeNotePath.indexOf(branch.noteId);
            if (index !== -1 && index < earliestIndex) {
                earliestIndex = index;
            }
        }
    }

    if (earliestIndex >= activeNotePath.length) {
        return;
    }

    const parentPath = activeNotePath.slice(0, earliestIndex);
    if (parentPath.length === 0) {
        return;
    }

    const siblingNoteId = findSurvivingSibling(
        parentPath[parentPath.length - 1],
        activeNotePath[earliestIndex],
        branchIdsToDelete,
        deleteAllClones
    );
    const targetPath = siblingNoteId ? [ ...parentPath, siblingNoteId ] : parentPath;
    await activeContext?.setNote(targetPath.join("/"));
}

/**
 * Finds the child of `parentNoteId` closest to `noteId` that is still there once the given branches
 * are deleted: the next sibling, else the previous one. Archived siblings are skipped, since the
 * tree can be set to hide them, and so is `_hidden`, which the tree hides under root.
 */
function findSurvivingSibling(
    parentNoteId: string,
    noteId: string,
    branchIdsToDelete: string[],
    deleteAllClones: boolean
) {
    const parentNote = froca.getNoteFromCache(parentNoteId);
    if (!parentNote) {
        return null;
    }

    const siblingBranches = parentNote.getChildBranches();
    const index = siblingBranches.findIndex((branch) => branch.noteId === noteId);
    if (index === -1) {
        return null;
    }

    // Deleting all clones removes every branch of the deleted notes, not only the selected ones.
    const deletedNoteIds = new Set(
        branchIdsToDelete.map((branchId) => froca.getBranch(branchId)?.noteId)
    );
    const survives = (branch: FBranch) =>
        !branchIdsToDelete.includes(branch.branchId)
        && !(deleteAllClones && deletedNoteIds.has(branch.noteId))
        && branch.noteId !== "_hidden"
        && !froca.getNoteFromCache(branch.noteId)?.isArchived;

    const candidates = [
        ...siblingBranches.slice(index + 1),
        ...siblingBranches.slice(0, index).reverse()
    ];
    return candidates.find(survives)?.noteId ?? null;
}

async function moveNodeUpInHierarchy(node: NoteTreeNode) {
    const parent = node.getParent();
    if (!parent || hoistedNoteService.isHoistedNode(node)
        || hoistedNoteService.isTopLevelNode(node) || parent.data.noteType === "search") {
        return;
    }

    const targetBranchId = parent.data.branchId;
    const branchIdToMove = node.data.branchId;

    const resp = await server.put<Response>(`branches/${branchIdToMove}/move-after/${targetBranchId}`);

    if (!resp.success) {
        toastService.showError(resp.message);
        return;
    }
}

function filterSearchBranches(branchIds: string[]) {
    return branchIds.filter((branchId) => !branchId.startsWith("virt-"));
}

function filterRootNote(branchIds: string[]) {
    const hoistedNoteId = hoistedNoteService.getHoistedNoteId();

    return branchIds.filter((branchId) => {
        const branch = froca.getBranch(branchId);
        if (!branch) {
            return false;
        }

        return branch.noteId !== "root" && branch.noteId !== hoistedNoteId;
    });
}

function makeToast(id: string, message: string): ToastOptionsWithRequiredId {
    return {
        id,
        message,
        icon: "trash",
        // This toast replaces the in-progress one (same id), and showPersistent merges fields
        // rather than swapping the object, so clear the bar and restore the × that
        // makeDeleteProgressToast took away.
        progress: undefined,
        dismissible: true
    };
}

/**
 * Builds the persistent "deleting notes" toast. The delete dialog knows how many notes the deletion
 * takes down and passes that along, so the bar is there from the first count; a deletion asked for
 * from elsewhere has no total and shows a bare running count.
 *
 * The progress ratio is clamped because the two numbers count different things: the backend counts
 * every branch it walks, while the total counts the notes that go — and a note whose clone survives
 * the deletion is walked without being counted.
 */
function makeDeleteProgressToast(
    taskId: string,
    progressCount: number,
    totalCount?: number,
    phase?: ProgressPhase
): ToastOptionsWithRequiredId {
    const hasTotal = typeof totalCount === "number" && totalCount > 0;

    if (phase === "erasing") {
        return {
            id: taskId,
            icon: "bx bx-loader-circle bx-spin",
            message: t("branches.erasing-notes"),
            dismissible: false,
            progress: undefined
        };
    }

    return {
        id: taskId,
        icon: "bx bx-loader-circle bx-spin",
        message: hasTotal
            ? t("branches.delete-notes-in-progress-with-total",
                { progress: progressCount, total: totalCount })
            : t("branches.delete-notes-in-progress", { count: progressCount }),
        // The deletion runs to completion regardless of the toast, so don't offer a × that looks
        // like "cancel".
        dismissible: false,
        ...(hasTotal ? { progress: Math.min(1, progressCount / totalCount) } : {})
    };
}

ws.subscribeToMessages(async (message) => {
    if (!("taskType" in message) || message.taskType !== "deleteNotes") {
        return;
    }

    if (message.type === "taskError") {
        toastService.closePersistent(message.taskId);
        toastService.showError(message.message);
    } else if (message.type === "taskProgressCount") {
        toastService.showPersistent(makeDeleteProgressToast(
            message.taskId, message.progressCount, message.totalCount, message.phase
        ));
    } else if (message.type === "taskSucceeded") {
        const toast = makeToast(message.taskId, t("branches.delete-finished-successfully"));
        toast.timeout = 5000;

        toastService.showPersistent(toast);
    }
});

ws.subscribeToMessages(async (message) => {
    if (!("taskType" in message) || message.taskType !== "undeleteNotes") {
        return;
    }

    if (message.type === "taskError") {
        toastService.closePersistent(message.taskId);
        toastService.showError(message.message);
    } else if (message.type === "taskProgressCount") {
        toastService.showPersistent(makeToast(message.taskId, t("branches.undeleting-notes-in-progress", { count: message.progressCount })));
    } else if (message.type === "taskSucceeded") {
        const toast = makeToast(message.taskId, t("branches.undeleting-notes-finished-successfully"));
        toast.timeout = 5000;

        toastService.showPersistent(toast);
    }
});

async function cloneNoteToBranch(childNoteId: string, parentBranchId: string, prefix?: string) {
    const resp = await server.put<Response>(`notes/${childNoteId}/clone-to-branch/${parentBranchId}`, {
        prefix
    });

    if (!resp.success) {
        toastService.showError(resp.message);
    }
}

async function cloneNoteToParentNote(childNoteId: string, parentNoteId: string, prefix?: string) {
    const resp = await server.put<Response>(`notes/${childNoteId}/clone-to-note/${parentNoteId}`, {
        prefix
    });

    if (!resp.success) {
        toastService.showError(resp.message);
    }
}

// beware that the first arg is noteId and the second is branchId!
async function cloneNoteAfter(noteId: string, afterBranchId: string) {
    const resp = await server.put<Response>(`notes/${noteId}/clone-after/${afterBranchId}`);

    if (!resp.success) {
        toastService.showError(resp.message);
    }
}

// beware that the first arg is noteId and the second is branchId!
async function cloneNoteBefore(noteId: string, beforeBranchId: string) {
    const resp = await server.put<Response>(`notes/${noteId}/clone-before/${beforeBranchId}`);

    if (!resp.success) {
        toastService.showError(resp.message);
    }
}

export default {
    moveBeforeBranch,
    moveAfterBranch,
    moveToParentNote,
    deleteNotes,
    moveNodeUpInHierarchy,
    cloneNoteAfter,
    cloneNoteBefore,
    cloneNoteToBranch,
    cloneNoteToParentNote
};
