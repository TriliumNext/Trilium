"use strict";

import becca from "../../becca/becca.js";
import keyboard_actions from "../../services/keyboard_actions";
import { isTrustedByCurrentUser } from "../../services/script_trust";
import userService from "../../services/user_service";

function getKeyboardActions() {
    const actions = keyboard_actions.getKeyboardActions();
    return userService.hasAdminAccess()
        ? actions
        : actions.filter((action) => !("isAdminOnly" in action && action.isAdminOnly));
}

function getShortcutsForNotes() {
    const labels = becca.findAttributes("label", "keyboardShortcut");

    // Launchers have different handling. The shortcut of another user would take a key of this one.
    return labels.filter((attr) => becca.getNote(attr.noteId)?.type !== "launcher"
        && isTrustedByCurrentUser(attr.noteId));
}

export default {
    getKeyboardActions,
    getShortcutsForNotes
};
