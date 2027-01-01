import {
    ActionHandlers, BulkAction, BulkActionData, evaluateTemplate, getTranslationName,
    isLocalizableLabel, isReminderServiceLabel, parseTranslationName
} from "@triliumnext/commons";
import branchService from "./branches";
import eraseService from "./erase.js";

import becca from "../becca/becca.js";
import type BAttribute from "../becca/entities/battribute.js";
import type BNote from "../becca/entities/bnote.js";
import cloningService from "./cloning.js";
import { getLog } from "./log";
import noteFormatConversionService from "./note_format_conversion.js";
import { writeWhole } from "./reminders/label_writes.js";
import { executeBundle } from "./script.js";
import { assertScriptingEnabled } from "./scripting_guard.js";
import { randomString, sanitizeAttributeName } from "./utils/index.js";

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
        const labels = getChangeableLabels(note, action.labelName);
        const translations = action.keepTranslations
            ? []
            : getOwnedTranslations(note, action.labelName);
        writeWithTranslations(translations, () => {
            for (const label of [ ...labels, ...translations.map(({ label }) => label) ]) {
                label.markAsDeleted();
            }
        });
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
        const labels = getChangeableLabels(note, action.oldLabelName);
        if (labels.length === 0) {
            return;
        }
        // `createClone()` adds the label to Becca before `save()` checks its name.
        if (!action.newLabelName?.trim()) {
            throw new Error(`Cannot rename a label of note '${note.noteId}' to an empty name.`);
        }

        const newName = sanitizeAttributeName(action.newLabelName);
        // Under the name of another label, the translations would translate that one.
        const canMoveTranslations = isLocalizableLabel(newName) && !note.hasOwnedLabel(newName);
        const translations = canMoveTranslations
            ? getOwnedTranslations(note, action.oldLabelName)
            : [];
        // Left by an earlier label of the new name.
        const outdated = canMoveTranslations ? getOwnedTranslations(note, newName) : [];

        writeWithTranslations([ ...translations, ...outdated ], () => {
            for (const label of labels) {
                renameOwnedLabel(label, newName);
            }
            for (const { label } of outdated) {
                label.markAsDeleted();
            }
            for (const { label, localeId } of translations) {
                renameOwnedLabel(label, getTranslationName(newName, localeId));
            }
        });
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

function getActions(note: BNote) {
    return note
        .getLabels("action")
        .map((actionLabel) => {
            let action;

            try {
                action = JSON.parse(actionLabel.value);
            } catch (e) {
                getLog().error(`Cannot parse '${actionLabel.value}' into search action, skipping.`);
                return null;
            }

            if (!(action.name in ACTION_HANDLERS)) {
                getLog().error(`Cannot find '${action.name}' search action handler, skipping.`);
                return null;
            }

            return action as BulkAction;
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
    return executeActions(actions, noteIds);
}

function executeActions(actions: BulkAction[], noteIds: string[] | Set<string>) {
    for (const resultNoteId of noteIds) {
        let resultNote = becca.getNote(resultNoteId);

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
                // Becca can have loaded its notes again after a failed write.
                resultNote = becca.getNote(resultNoteId) ?? resultNote;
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

function renameOwnedLabel(label: BAttribute, newName: string) {
    // attribute name is immutable, renaming means delete old + create new
    const newLabel = label.createClone("label", newName, label.value);

    newLabel.save();
    label.markAsDeleted();
}

/**
 * Writes a label together with its translations: when a write fails, none of them stays, neither in
 * the database nor in Becca. A label without translations needs no transaction of its own.
 */
function writeWithTranslations(translations: unknown[], write: () => void) {
    if (translations.length > 0) {
        writeWhole(write);
    } else {
        write();
    }
}

/** The translations of the label `name` that the note owns, even without the label itself. */
function getOwnedTranslations(note: BNote, name: string) {
    return note.getOwnedAttributes("label").flatMap((label) => {
        const translation = parseTranslationName(label.name);
        return translation?.name === name ? [ { label, localeId: translation.localeId } ] : [];
    });
}
