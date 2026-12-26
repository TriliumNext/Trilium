/**
 * @module
 *
 * The requests of the keyring's option cards: the status of the device's keyring, the
 * confirmations of its authority, and the secrets of backend scripts. No answer holds a value.
 */
import type {
    KeyringConfirmationRequest, KeyringConfirmationTicket, KeyringRouteErrorCode,
    KeyringStatusResponse, ScriptSecretDeleteRequest, ScriptSecretPutRequest, ScriptSecretReview,
    ScriptSecretsListResponse, ScriptSecretsOwnerView
} from "@triliumnext/commons";
import { KEYRING_ROUTE_ERROR_CODES } from "@triliumnext/commons/src/lib/keyring.js";

import server, { type Credentials } from "./server.js";

/** How long the desktop app's window can take to answer: the lifetime of a ticket, and a margin. */
export const WINDOW_CONFIRMATION_TIMEOUT_MS = 5 * 60_000 + 15_000;
const SILENT_REFUSALS = { silentBadRequest: true, silentNotFound: true, silentConflict: true };
const SCRIPT_SECRETS_URL = "script-secrets";

/** A refusal of a keyring route, by its code. */
export class KeyringRequestError extends Error {

    constructor(readonly code: KeyringRouteErrorCode) {
        super(code);
        this.name = "KeyringRequestError";
    }

}

export async function getKeyringStatus() {
    return await request(() => server.get<KeyringStatusResponse>(
        "keyring/status", undefined, undefined, SILENT_REFUSALS));
}

/** Asks the device's authority to confirm an approval or a reset, and answers its ticket. */
export async function requestConfirmation(body: KeyringConfirmationRequest) {
    return await request(() => server.postWithSilentErrors<KeyringConfirmationTicket>(
        "keyring/confirmations", body));
}

/** Confirms a ticket of the `console` authority with the code that the server printed. */
export async function confirmWithCode(ticketId: string, code: string) {
    return await request(() => server.postWithSilentErrors<KeyringStatusResponse>(
        ticketUrl(ticketId), { code }));
}

/** Confirms a ticket of the `page` authority with the sign-in data. */
export async function confirmWithCredentials(ticketId: string, credentials: Credentials) {
    return await request(() => server.withCredentials<KeyringStatusResponse>(
        "POST", ticketUrl(ticketId), {}, credentials, SILENT_REFUSALS));
}

/** Waits for the answer of the `native` authority, which the desktop app's own window gives. */
export async function confirmInWindow(ticketId: string) {
    return await request(() => server.postWithTimeout<KeyringStatusResponse>(
        ticketUrl(ticketId), WINDOW_CONFIRMATION_TIMEOUT_MS, {}, undefined, SILENT_REFUSALS));
}

export async function listScriptSecrets() {
    return await request(() => server.get<ScriptSecretsListResponse>(
        SCRIPT_SECRETS_URL, undefined, undefined, SILENT_REFUSALS));
}

export async function putScriptSecret(noteId: string, name: string, body: ScriptSecretPutRequest) {
    return await request(() => server.put<ScriptSecretsOwnerView>(
        secretUrl(noteId, name), body, undefined, SILENT_REFUSALS));
}

export async function deleteScriptSecret(
    noteId: string, name: string, body: ScriptSecretDeleteRequest
) {
    return await request(() => server.remove<ScriptSecretsOwnerView>(
        secretUrl(noteId, name), undefined, body, SILENT_REFUSALS));
}

/** Withdraws the approval of a script at once: no confirmation guards a withdrawal. */
export async function withdrawApproval(noteId: string) {
    return await request(() => server.remove<ScriptSecretsOwnerView>(
        `${ownerUrl(noteId)}/approval`, undefined, undefined, SILENT_REFUSALS));
}

export async function getScriptReview(noteId: string) {
    return await request(() => server.get<ScriptSecretReview>(
        `${ownerUrl(noteId)}/review`, undefined, undefined, SILENT_REFUSALS));
}

/** The code of a failed request of the keyring routes, `failed` for one that has none. */
export function getKeyringErrorCode(error: unknown): KeyringRouteErrorCode {
    if (error instanceof KeyringRequestError) {
        return error.code;
    }
    let body: unknown = error;
    if (typeof error === "string") {
        try {
            body = JSON.parse(error);
        } catch {
            return "failed";
        }
    }
    const code = (body as { code?: unknown } | null)?.code;
    return (KEYRING_ROUTE_ERROR_CODES as readonly unknown[]).includes(code)
        ? code as KeyringRouteErrorCode
        : "failed";
}

async function request<T>(send: () => Promise<T>): Promise<T> {
    try {
        return await send();
    } catch (e) {
        throw new KeyringRequestError(getKeyringErrorCode(e));
    }
}

function ticketUrl(ticketId: string) {
    return `keyring/confirmations/${encodeURIComponent(ticketId)}`;
}

function ownerUrl(noteId: string) {
    return `${SCRIPT_SECRETS_URL}/script/${encodeURIComponent(noteId)}`;
}

function secretUrl(noteId: string, name: string) {
    return `${ownerUrl(noteId)}/secrets/${encodeURIComponent(name)}`;
}
