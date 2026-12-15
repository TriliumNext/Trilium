/**
 * @module
 *
 * The approvals of backend scripts that use secrets: what an approval names and what its review
 * shows, the state of an approval on this device, and the scripts that the options list.
 */
import type {
    ScriptApprovalState, ScriptSecretsOwnerView, ScriptSecretView
} from "@triliumnext/commons";

import becca from "../../becca/becca.js";
import type BNote from "../../becca/entities/bnote.js";
import { formatReviewText } from "../notifications/channels/script_channels.js";
import optionService from "../options.js";
import { collectScriptRecord, digestOfRecord, type ScriptRecordNote } from "../script.js";
import { getKeyring, isIdentifier } from "./keyring.js";
import {
    approvalStateName,
    getApprovedDigest,
    getCallingNoteIds,
    parseStoredSecret,
    SCRIPT_OWNER_PREFIX,
    scriptOwnerOf
} from "./script_secrets.js";

/** The owned label of a script's note that names a secret it uses. */
export const SECRET_LABEL = "secret";

/** What an approval of a backend bundle names, and what its review shows. */
export interface ApprovalSubject {
    noteId: string;
    title: string;
    owner: string;
    digest: string;
    reviewText: string;
    /** The values of the note's owned `#secret` labels. */
    secretNames: string[];
    /** Whether a note of the bundle is protected: the review text then holds its content. */
    hasProtectedNote: boolean;
    /** The entry of device state that holds the approved digest. */
    approvalName: string;
}

/**
 * Collects what an approval of a note's backend bundle names, from the bundle as it runs now.
 *
 * @returns `null` for a note that is not a backend script, or whose content is not available.
 */
export function getApprovalSubject(noteId: string): ApprovalSubject | null {
    const note = becca.getNote(noteId);
    if (!note || note.isDeleted) {
        return null;
    }
    let record: ScriptRecordNote | undefined;
    try {
        record = collectScriptRecord(note, "backend", true, new Map<string, BNote | null>());
    } catch {
        return null;
    }
    if (!record || record.env !== "backend") {
        return null;
    }
    return {
        noteId,
        title: note.getTitleOrProtected(),
        owner: scriptOwnerOf(noteId),
        digest: digestOfRecord(record),
        reviewText: formatReviewText({ script: record }),
        secretNames: getDeclaredSecretNames(note),
        hasProtectedNote: hasProtectedNote(record),
        approvalName: approvalStateName(optionService.getOption("documentId"), noteId)
    };
}

/** Whether this device approved the bundle of the subject as it is now. */
export async function getApprovalState(subject: ApprovalSubject | null, noteId: string)
    : Promise<ScriptApprovalState> {
    if (!subject) {
        return "not-runnable";
    }
    const approved = await getApprovedDigest(noteId);
    if (approved === null) {
        return "waiting";
    }
    return approved === subject.digest ? "approved" : "changed";
}

/** Withdraws the approval of a note's bundle. Answers whether one was there. */
export async function withdrawApproval(noteId: string): Promise<boolean> {
    const keyring = getKeyring();
    const name = approvalStateName(optionService.getOption("documentId"), noteId);
    if (await keyring.getDeviceState(name) === null) {
        return false;
    }
    await keyring.setDeviceState(name, null);
    return true;
}

/**
 * The backend scripts that use secrets, by title: the notes with an owned `#secret` label, those
 * whose owner holds an item, and those that called `api.secrets` since the start.
 */
export async function listScriptSecretOwners(): Promise<ScriptSecretsOwnerView[]> {
    const keyring = getKeyring();
    const noteIds = new Set<string>();
    for (const label of becca.findAttributes("label", SECRET_LABEL)) {
        noteIds.add(label.noteId);
    }
    for (const noteId of getCallingNoteIds()) {
        if (becca.getNote(noteId)) {
            noteIds.add(noteId);
        }
    }
    for (const owner of await keyring.getOwners(SCRIPT_OWNER_PREFIX)) {
        noteIds.add(owner.slice(SCRIPT_OWNER_PREFIX.length));
    }

    const views: ScriptSecretsOwnerView[] = [];
    for (const noteId of noteIds) {
        views.push(await getScriptSecretsOwnerView(noteId));
    }
    return views.sort((a, b) => a.title.localeCompare(b.title) || a.noteId.localeCompare(b.noteId));
}

/** One script of the card: its secrets by name, set or not, and the state of its approval. */
export async function getScriptSecretsOwnerView(noteId: string): Promise<ScriptSecretsOwnerView> {
    const keyring = getKeyring();
    const owner = scriptOwnerOf(noteId);
    const note = becca.getNote(noteId);
    const subject = getApprovalSubject(noteId);
    const declared = note ? getDeclaredSecretNames(note) : [];
    const names = [ ...new Set([ ...declared, ...await keyring.getNames(owner) ]) ].sort();

    const secrets: ScriptSecretView[] = [];
    for (const name of names) {
        const text = await keyring.get(owner, name);
        const binding = text === null ? undefined : parseStoredSecret(text)?.binding;
        secrets.push({
            name,
            isSet: text !== null,
            isDeclared: declared.includes(name),
            revision: await keyring.getRevision(owner, name),
            ...(binding ? { binding } : {})
        });
    }
    return {
        noteId,
        title: note?.getTitleOrProtected() ?? noteId,
        approval: await getApprovalState(subject, noteId),
        hasProtectedNote: subject?.hasProtectedNote ?? false,
        secrets
    };
}

/** The names of the note's owned `#secret` labels that can name an item. */
function getDeclaredSecretNames(note: BNote): string[] {
    const names = note.getOwnedLabels(SECRET_LABEL).map((label) => label.value);
    return [ ...new Set(names.filter(isIdentifier)) ];
}

function hasProtectedNote(record: ScriptRecordNote): boolean {
    return becca.getNoteOrThrow(record.noteId).isProtected
        || record.children.some(hasProtectedNote);
}
