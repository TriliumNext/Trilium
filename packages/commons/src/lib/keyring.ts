/**
 * @module
 *
 * The keyring's status and error codes, shared by the backend and the client.
 */

export type KeyringState = "uninitialized" | "unlocked" | "locked" | "unavailable";

/** Why a keyring is locked. Each is a code that the options card turns into words. */
export const KEYRING_LOCK_REASONS = [
    "key-missing", "key-unreadable", "version-unsupported", "kdf-unsupported",
    "password-missing", "password-wrong", "password-weak",
    "os-keyring", "configuration", "no-document"
] as const;
export type KeyringLockReason = typeof KEYRING_LOCK_REASONS[number];

/** How the sealed table keeps its data key in `keyring.json`. */
export const KEYRING_PROTECTORS = [ "file", "password", "os" ] as const;
export type KeyringProtectorName = typeof KEYRING_PROTECTORS[number];

export interface KeyringStatus {
    state: KeyringState;
    /** The implementation: `sealed-table`, `unavailable` or the name of another store. */
    store: string;
    /** Of the sealed table: `file`, `password` or `os`, while it has a key file. */
    protector?: KeyringProtectorName;
    /** Why the keyring is locked: a code, never a path or a value. */
    reason?: KeyringLockReason;
    /** How many items exist that the current key and document do not open. */
    unreadable?: number;
    /** A random ID that changes with every swap of the database and every reset. */
    installation: string;
}

/** `not-allowed` and `not-approved` come from `api.secrets` alone. */
export const KEYRING_ERROR_CODES = [
    "locked", "unavailable", "invalid-input", "too-large", "stale", "failed",
    "not-allowed", "not-approved"
] as const;
export type KeyringErrorCode = typeof KEYRING_ERROR_CODES[number];

/** Who confirms an approval or a reset: the desktop app, the server's output, or the page. */
export type KeyringAuthorityName = "native" | "console" | "page";

/** The refusals of the keyring's routes: the codes of the keyring, and those of a confirmation. */
export const KEYRING_ROUTE_ERROR_CODES = [
    ...KEYRING_ERROR_CODES,
    /** No such note, secret or ticket, or a ticket of another session. */
    "not-found",
    "not-initialized",
    /** A session or the device holds or made the most tickets that it can. */
    "busy",
    /** The ticket's five minutes are over, or five wrong codes ended it. */
    "expired",
    "wrong-code",
    /** Ten wrong codes in 15 minutes stopped every confirmation on this device for 15 minutes. */
    "stopped",
    /** A bundle with a protected note cannot be approved through a file of the data directory. */
    "protected-bundle",
    /** The person at the device declined. */
    "refused",
    /** The note is not a backend script whose code can be read now. */
    "not-runnable"
] as const;
export type KeyringRouteErrorCode = typeof KEYRING_ROUTE_ERROR_CODES[number];

export interface KeyringRouteErrorBody {
    code: KeyringRouteErrorCode;
}

/** `GET /api/keyring/status`. */
export interface KeyringStatusResponse {
    status: KeyringStatus;
    /** The items that the keyring opens. */
    itemCount: number;
    /** Who confirms an approval or a reset here, `null` without a keyring. */
    authority: KeyringAuthorityName | null;
}

/** `POST /api/keyring/confirmations`: the whole operation that the device is asked to confirm. */
export type KeyringConfirmationRequest =
    | { kind: "reset" }
    | { kind: "approve"; noteId: string };

/** A pending confirmation, of the session that asked for it. */
export interface KeyringConfirmationTicket {
    ticketId: string;
    authority: KeyringAuthorityName;
    expiresAt: string;
    /** With `console`: the file of the data directory that holds the text of the operation. */
    fileName?: string;
    /** With `page`: the text of the operation, as the server wrote it. */
    text?: string;
    /** With `page`: whether a code of the second factor goes with the password. */
    isCodeAsked?: boolean;
}

/**
 * `POST /api/keyring/confirmations/:ticket`. The page authority sends the sign-in data in
 * headers.
 */
export interface KeyringConfirmationAnswer {
    /** With `console`: the code that the server's output shows beside the file. */
    code?: string;
}

/** Where a secret of a script goes when `fetch` sends it, set together with its value. */
export interface SecretBinding {
    origin: string;
    placement: { header: string; prefix?: string } | { query: string };
    pathPrefix?: string;
    methods?: string[];
    network?: { allowPrivate: boolean; allowLoopback: boolean };
}

/** A secret of a script, as the options show it: its name and destination, never its value. */
export interface ScriptSecretView {
    name: string;
    isSet: boolean;
    /** Whether an owned `#secret` label of the note names it. */
    isDeclared: boolean;
    /** The revision of its item, which a change names: 0 for one that never existed. */
    revision: number;
    binding?: SecretBinding;
}

/** Whether this device approved the code that runs now. */
export type ScriptApprovalState = "approved" | "waiting" | "changed" | "not-runnable";

/** A backend script that uses secrets, for the card of the options. */
export interface ScriptSecretsOwnerView {
    noteId: string;
    title: string;
    approval: ScriptApprovalState;
    /** Whether a note of its bundle is protected, which the `console` authority cannot show. */
    hasProtectedNote: boolean;
    secrets: ScriptSecretView[];
}

/** `GET /api/script-secrets`. */
export interface ScriptSecretsListResponse {
    owners: ScriptSecretsOwnerView[];
}

/** `PUT /api/script-secrets/script/:noteId/secrets/:name`. */
export interface ScriptSecretPutRequest {
    value: string;
    binding?: SecretBinding;
    expected: number;
}

/** `DELETE /api/script-secrets/script/:noteId/secrets/:name`. */
export interface ScriptSecretDeleteRequest {
    expected: number;
}

/** `GET /api/script-secrets/script/:noteId/review`: the page's own copy of the review. */
export interface ScriptSecretReview {
    noteId: string;
    title: string;
    digest: string;
    reviewText: string;
    secretNames: string[];
    hasProtectedNote: boolean;
}
