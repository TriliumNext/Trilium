/**
 * @module
 *
 * The routes of the keyring on the server and the desktop app: its status, and the confirmations
 * of an approval or a reset by the device's authority. The body of a refusal is its code alone.
 */
import type {
    KeyringConfirmationTicket,
    KeyringRouteErrorBody,
    KeyringRouteErrorCode,
    KeyringStatusResponse
} from "@triliumnext/commons";
import {
    getKeyring,
    getLog,
    KeyringError,
    password as passwordService,
    sql_init as sqlInit,
    utils
} from "@triliumnext/core";
import {
    getApprovalSubject,
    listScriptSecretOwners
} from "@triliumnext/core/src/services/keyring/script_approvals.js";
import type { Request } from "express";

import { isInternalElectronRequest } from "../../services/electron_request.js";
import {
    carryOut,
    ConfirmationError,
    type ConfirmationProof,
    describeApproval,
    describeReset,
    getConfirmations,
    type PendingOperation,
    type Ticket
} from "../../services/keyring/confirmations.js";
import { getSecondFactorCheck } from "../../services/second_factor.js";

/** The status of each refusal. Every other code is a malformed request, with status 400. */
const STATUS_OF_CODE: Partial<Record<KeyringRouteErrorCode, number>> = {
    "not-found": 404,
    "not-initialized": 409,
    "locked": 409,
    "unavailable": 409,
    "stale": 409,
    "busy": 409,
    "expired": 409,
    "wrong-code": 409,
    "stopped": 409,
    "protected-bundle": 409,
    "refused": 409,
    "not-runnable": 409,
    "not-allowed": 409,
    "failed": 500
};

/** The status of the keyring, the items that it opens and the authority of this instance. */
function getStatus() {
    return answer(async (): Promise<KeyringStatusResponse> => ({
        status: getKeyring().getStatus(),
        itemCount: await countItems(),
        authority: getConfirmations().authority.name
    }));
}

/** `{ kind: "reset" }` or `{ kind: "approve", noteId }`: registers it, and answers its ticket. */
function requestConfirmation(req: Request) {
    return answer(async (): Promise<KeyringConfirmationTicket> => {
        const operation = await getOperation(req.body);
        const confirmations = getConfirmations();
        const { authority } = confirmations;
        if (authority.name === "page" && !passwordService.isPasswordSet()) {
            throw new ConfirmationError("not-allowed");
        }
        const ticket = await confirmations.request(getSessionId(req), operation);
        return describeTicket(ticket, authority.name);
    });
}

/**
 * Has the authority decide a ticket of this session: a code in the body, or the password in the
 * `trilium-cred` header and the code of the second factor in `trilium-totp`. Carries it out once.
 */
function confirm(req: Request<{ ticket: string }>) {
    return answer(async (): Promise<KeyringStatusResponse> => {
        await getConfirmations().confirm(getSessionId(req), req.params.ticket, getProof(req),
            carryOut);
        return {
            status: getKeyring().getStatus(),
            itemCount: await countItems(),
            authority: getConfirmations().authority.name
        };
    });
}

/**
 * Runs a handler of a keyring route on an opened database. A refusal answers its code; any other
 * error is logged by its stack frames alone and answered as `failed`.
 */
export async function answer<T>(
    run: () => Promise<T>
): Promise<T | [ number, KeyringRouteErrorBody ]> {
    if (!sqlInit.isDbInitialized()) {
        return refuse("not-initialized");
    }
    try {
        return await run();
    } catch (e) {
        if (e instanceof ConfirmationError || e instanceof KeyringError) {
            return refuse(e.code);
        }
        getLog().error(`A route of the keyring failed.${getStackFrames(e)}`);
        return refuse("failed");
    }
}

export function refuse(code: KeyringRouteErrorCode): [ number, KeyringRouteErrorBody ] {
    return [ STATUS_OF_CODE[code] ?? 400, { code } ];
}

/** The operation that a request names, with the guard and the text of this moment. */
async function getOperation(body: unknown): Promise<PendingOperation> {
    const keyring = getKeyring();
    const { installation, state } = keyring.getStatus();
    if (state === "unavailable") {
        throw new KeyringError("unavailable");
    }
    const request = body as { kind?: unknown; noteId?: unknown } | null;
    if (request?.kind === "reset" && Object.keys(request).length === 1) {
        return describeReset(installation, state === "locked" ? null : await countForReset());
    }
    if (request?.kind !== "approve" || Object.keys(request).length !== 2
        || typeof request.noteId !== "string" || !utils.isValidEntityId(request.noteId)) {
        throw new ConfirmationError("invalid-input");
    }
    const subject = getApprovalSubject(request.noteId);
    if (!subject) {
        throw new ConfirmationError("not-runnable");
    }
    const revision = await keyring.getDeviceStateRevision(subject.approvalName);
    return describeApproval(subject, revision, installation);
}

/** What the page learns of a ticket: never the code. */
function describeTicket(ticket: Ticket, authority: KeyringConfirmationTicket["authority"])
    : KeyringConfirmationTicket {
    const view: KeyringConfirmationTicket = {
        ticketId: ticket.id,
        authority,
        expiresAt: new Date(ticket.expiresAtMs).toISOString()
    };
    if (authority === "console") {
        view.fileName = ticket.fileName;
    } else if (authority === "page") {
        view.text = ticket.operation.text;
        view.isCodeAsked = getSecondFactorCheck() !== "none";
    }
    return view;
}

/** The items that the keyring opens, 0 while it is locked. */
async function countItems() {
    const keyring = getKeyring();
    if (keyring.getStatus().state !== "unlocked") {
        return 0;
    }
    let count = 0;
    for (const owner of await keyring.getOwners("")) {
        count += (await keyring.getNames(owner)).length;
    }
    return count;
}

/** What a reset removes: the items, and the approvals of the scripts that the options list. */
async function countForReset() {
    const owners = await listScriptSecretOwners();
    const approvals = owners.filter(({ approval }) =>
        approval === "approved" || approval === "changed");
    return { items: await countItems(), approvals: approvals.length };
}

/** The session that a ticket belongs to. The desktop app's own requests carry no session. */
function getSessionId(req: Request) {
    return isInternalElectronRequest(req) ? "desktop-app" : req.sessionID;
}

function getProof(req: Request): ConfirmationProof {
    const body = (req.body ?? {}) as { code?: unknown };
    const credentials = req.headers["trilium-cred"];
    const totp = req.headers["trilium-totp"];
    const decoded = typeof credentials === "string"
        ? Buffer.from(credentials, "base64").toString()
        : "";
    // The name before the colon is ignored, as `checkCredentials()` ignores it.
    const colonIndex = decoded.indexOf(":");
    return {
        code: typeof body.code === "string" ? body.code : undefined,
        password: colonIndex === -1 ? undefined : decoded.slice(colonIndex + 1),
        totp: typeof totp === "string" ? totp : undefined
    };
}

/** The frames of an error's stack, without its message. */
function getStackFrames(error: unknown) {
    const lines = String((error as Error).stack).split("\n");
    return lines.filter((line) => line.trimStart().startsWith("at "))
        .map((frame) => `\n${frame}`)
        .join("");
}

export default {
    getStatus,
    requestConfirmation,
    confirm
};
