import {
    becca, BEtapiToken, cls, ForbiddenError, NotFoundError, user_service as userService
} from "@triliumnext/core";
import crypto from "crypto";

import { ETAPI_PERMISSIONS, type EtapiPermission } from "../etapi/etapi-interface.js";
import { fromBase64, randomSecureToken, constantTimeCompare } from "./utils.js";

const ALL_PERMISSIONS: ReadonlySet<EtapiPermission> = new Set(ETAPI_PERMISSIONS);

/** The tokens that the acting user manages. */
function getTokens() {
    return becca.getEtapiTokens().filter(isManagedByActor);
}

function getTokenHash(token: crypto.BinaryLike) {
    return crypto.createHash("sha256").update(token).digest("base64");
}

/** Creates a token of the acting user, or of the primary admin where a scope has no user. */
function createToken(tokenName: string) {
    const token = randomSecureToken(32);
    const tokenHash = getTokenHash(token);

    const etapiToken = new BEtapiToken({
        name: tokenName,
        tokenHash,
        userId: getActorId()
    }).save();

    return {
        authToken: `${etapiToken.etapiTokenId}_${token}`
    };
}

function parseAuthToken(auth: string | undefined) {
    if (!auth) {
        return null;
    }

    if (auth.startsWith("Basic ")) {
        // allow also basic auth format for systems which allow this type of authentication
        // expect ETAPI token in the password field, require "etapi" username
        // https://github.com/zadam/trilium/issues/3181
        const basicAuthStr = fromBase64(auth.substring(6)).toString("utf-8");
        const basicAuthChunks = basicAuthStr.split(":");

        if (basicAuthChunks.length !== 2) {
            return null;
        }

        if (basicAuthChunks[0] !== "etapi") {
            return null;
        }

        auth = basicAuthChunks[1];
    }

    if (auth.startsWith("Bearer ")) {
        // allow also bearer auth format
        auth = auth.substring(7);
    }

    const chunks = auth.split("_");

    if (chunks.length === 1) {
        return { token: auth }; // legacy format without etapiTokenId
    } else if (chunks.length === 2) {
        return {
            etapiTokenId: chunks[0],
            token: chunks[1]
        };
    } else {
        return null; // wrong format
    }
}

/**
 * The token that an `Authorization` header names, in any of its forms, or `null`. A token whose
 * owner cannot be told or is deleted is not valid.
 */
function getTokenByAuthHeader(auth: string | undefined): BEtapiToken | null {
    const token = findToken(auth);
    return token && getOwner(token) ? token : null;
}

function findToken(auth: string | undefined): BEtapiToken | null {
    const parsed = parseAuthToken(auth);

    if (!parsed) {
        return null;
    }

    const authTokenHash = getTokenHash(parsed.token);

    if (parsed.etapiTokenId) {
        const etapiToken = becca.getEtapiToken(parsed.etapiTokenId);

        if (!etapiToken) {
            return null;
        }

        return constantTimeCompare(etapiToken.tokenHash, authTokenHash) ? etapiToken : null;
    } else {
        // Check ALL tokens to prevent timing attacks - do not short-circuit
        let found: BEtapiToken | null = null;
        for (const etapiToken of becca.getEtapiTokens()) {
            if (constantTimeCompare(etapiToken.tokenHash, authTokenHash)) {
                found ??= etapiToken;
            }
        }
        return found;
    }
}

function isValidAuthHeader(auth: string | undefined) {
    return getTokenByAuthHeader(auth) !== null;
}

/**
 * Whom a token acts for, or `null` for a token that is no longer valid. An owner without a
 * `userId` is the instance itself: with a single user, a token synced from another instance can
 * name a user that this one does not know.
 */
function getOwner({ userId }: BEtapiToken): { userId?: string } | null {
    if (userId && userService.getUserById(userId)) {
        return { userId };
    }
    const isRefused = userService.hasSeveralUsers() || (userId && userService.isDeletedUser(userId));
    return isRefused ? null : {};
}

/** Runs `callback` in a new scope with the access of the token's owner. */
function runAsOwner<T>(token: BEtapiToken, callback: () => T): T {
    const owner = getOwner(token);
    if (!owner) {
        throw new ForbiddenError("The user of the token does not exist.");
    }
    return owner.userId ? cls.initAsUser(owner.userId, callback) : cls.initAsSystem(callback);
}

/**
 * The flags of a token, or of a request without one. Every token has both flags until tokens
 * store their own.
 */
function getPermissions(_token: BEtapiToken | null): ReadonlySet<EtapiPermission> {
    return ALL_PERMISSIONS;
}

function renameToken(etapiTokenId: string, newName: string) {
    const etapiToken = becca.getEtapiToken(etapiTokenId);

    if (!etapiToken || !isManagedByActor(etapiToken)) {
        throw new NotFoundError(`Token '${etapiTokenId}' does not exist`);
    }

    etapiToken.name = newName;
    etapiToken.save();
}

function deleteToken(etapiTokenId: string) {
    const etapiToken = becca.getEtapiToken(etapiTokenId);

    if (!etapiToken || !isManagedByActor(etapiToken)) {
        return; // ok, already deleted
    }

    etapiToken.markAsDeletedSimple();
}

/** Deletes every token of a user whose password or account goes, whoever the scope acts for. */
function deleteTokensOfUser(userId: string) {
    cls.runAsSystem(() => {
        for (const token of becca.getEtapiTokens().filter((candidate) => candidate.userId === userId)) {
            token.markAsDeletedSimple();
        }
    });
}

function getActorId() {
    return cls.getUserId() ?? userService.getAdminUserId();
}

/** Each user manages their own tokens, and the primary admin also those whose user is gone. */
function isManagedByActor({ userId }: BEtapiToken) {
    const actorId = getActorId();
    return userId === actorId || (actorId === userService.getAdminUserId()
        && (!userId || !userService.getUserById(userId)));
}

export default {
    getTokens,
    createToken,
    renameToken,
    deleteToken,
    deleteTokensOfUser,
    parseAuthToken,
    getTokenByAuthHeader,
    isValidAuthHeader,
    getOwner,
    runAsOwner,
    getPermissions
};
