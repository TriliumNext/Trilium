import {
    ActionHandlers, BulkAction, BulkActionData, evaluateTemplate, isReminderServiceLabel
} from "@triliumnext/commons";
import branchService from "./branches";
import eraseService from "./erase.js";

import becca from "../becca/becca.js";
import type BNote from "../becca/entities/bnote.js";
import cloningService from "./cloning.js";
import { ValidationError } from "../errors.js";
import { getLog } from "./log";
import noteFormatConversionService from "./note_format_conversion.js";
import { executeBundle } from "./script.js";
import { ensureCanRunBackendCode, ensureScriptTrusted } from "./script_trust.js";
import { assertScriptingEnabled } from "./scripting_guard.js";
import { randomString } from "./utils/index.js";

type ActionHandler<T> = (action: T, note: BNote) => void;

type ActionHandlerMap = {
    [K in keyof ActionHandlers]: ActionHandler<BulkActionData<K>>;
};

const ACTION_HANDLERS: ActionHandlerMap = {
    addLabel: (action, note) => {
        if (!isReminderServiceLabel(action.labelName)) {
            note.addLabel(action.labelName, action.labelValue);
        }
    },
    addRelation: (action, note) => {
        note.addRelation(action.relationName, action.targetNoteId);
    },
    deleteNote: (action, note) => {
        const deleteId = `searchbulkaction-${randomString(10)}`;

        note.deleteNote(deleteId);
    },
    saveRevision: (action, note) => {
        // Mirror forceSaveRevision: skip protected notes outside a protected session
        // rather than throwing and aborting the whole batch.
        if (!note.isContentAvailable()) {
            getLog().info(`Skipping saveRevision for protected note ${note.noteId}.`);
            return;
        }
        note.saveRevision({ description: action.revisionName ?? "", source: "manual" });
    },
    deleteRevisions: (action, note) => {
        const revisionIds = note
            .getRevisions()
            .map((rev) => rev.revisionId)
            .filter((rev) => !!rev) as string[];
        eraseService.eraseRevisions(revisionIds);
    },
    deleteLabel: (action, note) => {
        for (const label of getChangeableLabels(note, action.labelName)) {
            label.markAsDeleted();
        }
    },
    deleteRelation: (action, note) => {
        for (const relation of note.getOwnedRelations(action.relationName)) {
            relation.markAsDeleted();
        }
    },
    renameNote: (action, note) => {
        // "officially" injected value:
        // - note (the note being renamed)
        const newTitle = evaluateTemplate(action.newTitle, { note });

        if (note.title !== newTitle) {
            note.title = newTitle;
            note.save();
        }
    },
    renameLabel: (action, note) => {
        if (isReminderServiceLabel(action.newLabelName)) {
            return;
        }
        for (const label of getChangeableLabels(note, action.oldLabelName)) {
            // attribute name is immutable, renaming means delete old + create new
            const newLabel = label.createClone("label", action.newLabelName, label.value);

            newLabel.save();
            label.markAsDeleted();
        }
    },
    renameRelation: (action, note) => {
        for (const relation of note.getOwnedRelations(action.oldRelationName)) {
            // attribute name is immutable, renaming means delete old + create new
            const newRelation = relation.createClone("relation", action.newRelationName, relation.value);

            newRelation.save();
            relation.markAsDeleted();
        }
    },
    updateLabelValue: (action, note) => {
        for (const label of getChangeableLabels(note, action.labelName)) {
            label.value = action.labelValue;
            label.save();
        }
    },
    updateRelationTarget: (action, note) => {
        for (const relation of note.getOwnedRelations(action.relationName)) {
            relation.value = action.targetNoteId;
            relation.save();
        }
    },
    moveNote: (action, note) => {
        const targetParentNote = becca.getNote(action.targetParentNoteId);

        if (!targetParentNote) {
            getLog().info(`Cannot execute moveNote because note ${action.targetParentNoteId} doesn't exist.`);

            return;
        }

        let res;

        if (note.getParentBranches().length > 1) {
            res = cloningService.cloneNoteToParentNote(note.noteId, action.targetParentNoteId);
        } else {
            res = branchService.moveBranchToNote(note.getParentBranches()[0], action.targetParentNoteId);
        }

        // `moveBranchToNote()` answers a refused move with a `[status, validationResult]` array.
        if (Array.isArray(res) || !res.success) {
            getLog().info(`Moving/cloning note ${note.noteId} to ${action.targetParentNoteId} failed with error ${JSON.stringify(res)}`);
        }
    },
    convertNote: (action, note) => {
        // Only converts notes matching the conversion's expected source type; others are skipped.
        noteFormatConversionService.convertNoteByConversionId(note, action.conversion);
    },
    executeScript: (action, note) => {
        assertScriptingEnabled();
        if (!action.script || !action.script.trim()) {
            getLog().info("Ignoring executeScript since the script is empty.");
            return;
        }

        // Route through the script service's executeBundle instead of raw
        // new Function() to get proper CLS context, logging, and error handling.
        // The preamble provides access to `note` and `api` as the UI documents.
        // The user script runs inside an IIFE so that a top-level `return` (used to
        // exit early) only exits the user code; note.save() still runs afterwards,
        // matching the previous behavior where save() was called unconditionally.
        const noteId = note.noteId.replace(/[^a-zA-Z0-9_]/g, "");
        const preamble = `const api = apiContext.apis["${noteId}"] || {};\n` +
            `const note = apiContext.notes["${noteId}"];\n`;
        const scriptBody = `${preamble}(function() {\n${action.script}\n})();\nnote.save();`;

        executeBundle({
            note: note,
            script: scriptBody,
            html: "",
            allNotes: [note]
        });
    }
} as const;

/** The actions of the note, inherited ones included, each with the note that holds its label. */
function getActions(note: BNote) {
    return note
        .getLabels("action")
        // An action changes notes with the rights of whoever runs it, also when a template or a
        // parent brings it in.
        .map((actionLabel) => {
            if (actionLabel.noteId !== note.noteId) {
                ensureScriptTrusted({ noteId: actionLabel.noteId }, "frontend");
            }
            return actionLabel;
        })
        .map((actionLabel) => {
            let action;

            try {
                action = JSON.parse(actionLabel.value);
            } catch (e) {
                getLog().error(`Cannot parse '${actionLabel.value}' into search action, skipping.`);
                return null;
            }

            if (!isActionName(action?.name)) {
                getLog().error(`Cannot find '${action?.name}' search action handler, skipping.`);
                return null;
            }

            return { action: action as BulkAction, sourceNoteId: actionLabel.noteId };
        })
        .filter((a) => !!a);
}

/**
 * Executes the bulk actions defined in the note against the provided search result note IDs.
 * @param note the note containing the bulk actions, read from the `action` label.
 * @param noteIds the IDs of the notes to apply the actions to.
 */
function executeActionsFromNote(note: BNote, noteIds: string[] | Set<string>) {
    const actions = getActions(note);
    for (const { action, sourceNoteId } of actions) {
        if (action.name === "executeScript") {
            ensureScriptTrusted(note, "backend");
            ensureScriptTrusted({ noteId: sourceNoteId }, "backend");
        }
    }
    return executeActions(actions.map(({ action }) => action), noteIds);
}

/** Whether the name is one of an action. An array would pass as a key while no comparison matches it. */
function isActionName(name: unknown): name is BulkAction["name"] {
    return typeof name === "string" && Object.hasOwn(ACTION_HANDLERS, name);
}

function executeActions(actions: BulkAction[], noteIds: string[] | Set<string>) {
    for (const action of actions) {
        const name: unknown = action?.name;
        if (!isActionName(name)) {
            throw new ValidationError(`Unknown bulk action '${String(name)}'.`);
        }
    }
    if (actions.some((action) => action.name === "executeScript")) {
        ensureCanRunBackendCode();
    }

    for (const resultNoteId of noteIds) {
        const resultNote = becca.getNote(resultNoteId);

        if (!resultNote) {
            continue;
        }

        for (const action of actions) {
            try {
                getLog().info(`Applying action handler to note ${resultNote.noteId}: ${JSON.stringify(action)}`);

                const handler = ACTION_HANDLERS[action.name] as (a: typeof action, n: BNote) => void;
                handler(action, resultNote);
            } catch (e: any) {
                getLog().error(`ExecuteScript search action failed with ${e.message}`);
            }
        }
    }
}

export default {
    executeActions,
    executeActionsFromNote
};

/** The labels of a name that a bulk action changes, which no label of the reminder service is. */
function getChangeableLabels(note: BNote, name: string) {
    return isReminderServiceLabel(name) ? [] : note.getOwnedLabels(name);
}
