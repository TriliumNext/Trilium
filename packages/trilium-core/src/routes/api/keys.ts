"use strict";

import becca from "../../becca/becca.js";
import keyboard_actions from "../../services/keyboard_actions";
import userService from "../../services/user_service";

function getKeyboardActions() {
    const actions = keyboard_actions.getKeyboardActions();
    return userService.hasAdminAccess()
        ? actions
        : actions.filter((action) => !("isAdminOnly" in action && action.isAdminOnly));
}

function getShortcutsForNotes() {
    const labels = becca.findAttributes("label", "keyboardShortcut");

    // launchers have different handling
    return labels.filter((attr) => becca.getNote(attr.noteId)?.type !== "launcher");
}

export default {
    getKeyboardActions,
    getShortcutsForNotes
};
