/**
 * @module
 *
 * The routes of the secrets of backend scripts, for the options card. Setting, replacing and
 * removing a secret, and withdrawing an approval, need the signed-in session alone; no route
 * answers a value. An approval goes through the confirmations of the keyring routes.
 */
import type {
    ScriptSecretReview,
    ScriptSecretsListResponse,
    ScriptSecretsOwnerView
} from "@triliumnext/commons";
import { becca, getKeyring, KeyringError, utils } from "@triliumnext/core";
import {
    getApprovalSubject,
    getScriptSecretsOwnerView,
    listScriptSecretOwners,
    withdrawApproval as withdrawScriptApproval
} from "@triliumnext/core/src/services/keyring/script_approvals.js";
import {
    MAX_SECRETS_PER_OWNER,
    scriptOwnerOf,
    serializeSecret
} from "@triliumnext/core/src/services/keyring/script_secrets.js";
import type { Request } from "express";

import { ConfirmationError } from "../../services/keyring/confirmations.js";
import { answer } from "./keyring.js";

type NoteRequest = Request<{ noteId: string }>;
type SecretRequest = Request<{ noteId: string; name: string }>;

const PUT_FIELDS = new Set([ "value", "binding", "expected" ]);

/** Every script with a `#secret` label or a stored secret: names, bindings and approvals. */
function list() {
    return answer(async (): Promise<ScriptSecretsListResponse> => ({
        owners: await listScriptSecretOwners()
    }));
}

/** `{ value, binding?, expected }`: sets or replaces a secret of `script:<noteId>`. */
function putSecret(req: SecretRequest) {
    return answer(async (): Promise<ScriptSecretsOwnerView> => {
        const owner = getOwner(req.params.noteId);
        const body = req.body as Record<string, unknown> | null;
        if (!isPlainObject(body) || Object.keys(body).some((field) => !PUT_FIELDS.has(field))) {
            throw new KeyringError("invalid-input");
        }
        const text = serializeSecret(body.value, body.binding);
        const keyring = getKeyring();
        const names = await keyring.getNames(owner);
        if (!names.includes(req.params.name) && names.length >= MAX_SECRETS_PER_OWNER) {
            throw new KeyringError("too-large");
        }
        await keyring.set(owner, req.params.name, text, { revision: parseExpected(body.expected) });
        return await getScriptSecretsOwnerView(req.params.noteId);
    });
}

/** `{ expected }`: removes a secret of `script:<noteId>`. */
function deleteSecret(req: SecretRequest) {
    return answer(async (): Promise<ScriptSecretsOwnerView> => {
        const owner = getOwner(req.params.noteId);
        const body = req.body as Record<string, unknown> | null;
        if (!isPlainObject(body) || Object.keys(body).some((field) => field !== "expected")) {
            throw new KeyringError("invalid-input");
        }
        const isRemoved = await getKeyring().delete(owner, req.params.name,
            { revision: parseExpected(body.expected) });
        if (!isRemoved) {
            throw new ConfirmationError("not-found");
        }
        return await getScriptSecretsOwnerView(req.params.noteId);
    });
}

/** Withdraws the approval of the bundle of `script:<noteId>`, at once. */
function withdrawApproval(req: NoteRequest) {
    return answer(async (): Promise<ScriptSecretsOwnerView> => {
        getOwner(req.params.noteId);
        await withdrawScriptApproval(req.params.noteId);
        return await getScriptSecretsOwnerView(req.params.noteId);
    });
}

/** The review text and the digest of the bundle, for the page's own view. */
function getReview(req: NoteRequest) {
    return answer(async (): Promise<ScriptSecretReview> => {
        getOwner(req.params.noteId);
        const subject = getApprovalSubject(req.params.noteId);
        if (!subject) {
            throw new ConfirmationError("not-runnable");
        }
        return {
            noteId: subject.noteId,
            title: subject.title,
            digest: subject.digest,
            reviewText: subject.reviewText,
            secretNames: subject.secretNames,
            hasProtectedNote: subject.hasProtectedNote
        };
    });
}

/** The owner of a note that exists. */
function getOwner(noteId: string): string {
    const note = utils.isValidEntityId(noteId) ? becca.getNote(noteId) : null;
    if (!note || note.isDeleted) {
        throw new ConfirmationError("not-found");
    }
    return scriptOwnerOf(noteId);
}

function parseExpected(value: unknown): number {
    if (!Number.isSafeInteger(value) || (value as number) < 0) {
        throw new KeyringError("invalid-input");
    }
    return value as number;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

export default {
    list,
    putSecret,
    deleteSecret,
    withdrawApproval,
    getReview
};
