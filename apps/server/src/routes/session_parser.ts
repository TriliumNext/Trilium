import { events, getLog, getMessagingProvider, isMessagingInitialized, user_service } from "@triliumnext/core";
import cookieParser from "cookie-parser";
import type express from "express";
import session, { Store } from "express-session";

import config from "../services/config.js";
import etapiTokens from "../services/etapi_tokens.js";
import { isInteractiveSession } from "../services/login_session.js";
import sessionSecret from "../services/session_secret.js";
import sql from "../services/sql.js";
import sqlInit from "../services/sql_init.js";
import { isHttpAttachableMessagingProvider } from "../services/ws_messaging_provider.js";

/**
 * The amount of time in milliseconds after which expired sessions are cleaned up.
 */
export const CLEAN_UP_INTERVAL = 60 * 60 * 1000; // 1 hour

/**
 * The amount of time in milliseconds after which a session cookie expires if "Remember me" is not checked.
 *
 * Note that the session is renewed on each request, so the session will last up to this time from the last request.
 */
export const SESSION_COOKIE_EXPIRY = 24 * 60 * 60 * 1000; // 24 hours

export class SQLiteSessionStore extends Store {

    /** The sessions of the running requests that have a row in the store, or had one. */
    private storedSessions = new WeakSet<object>();

    /** Called by `express-session` with what `get()` read. */
    createSession(req: express.Request, data: session.SessionData) {
        const session = super.createSession(req, data);
        this.storedSessions.add(session);
        return session;
    }

    get(sid: string, callback: (err: any, session?: session.SessionData | null) => void): void {
        if (!sqlInit.isDbInitialized()) {
            return callback(null, null);
        }

        try {
            const data = sql.getValue<string>(/*sql*/`SELECT data FROM sessions WHERE id = ?`, sid);
            let session = null;
            if (data) {
                session = JSON.parse(data);
            }
            return callback(null, session);
        } catch (e: unknown) {
            getLog().error(e);
            return callback(e);
        }
    }

    /**
     * Only a new session gets a row. One that was stored before is updated, so that a request which
     * was running when its session was revoked does not store it again.
     */
    set(id: string, session: session.SessionData, callback?: (err?: any) => void): void {
        if (!sqlInit.isDbInitialized()) {
            return callback?.();
        }

        try {
            const expires = session.cookie?.expires
                ? new Date(session.cookie.expires).getTime()
                : Date.now() + SESSION_COOKIE_EXPIRY;
            const data = JSON.stringify(session);

            if (this.storedSessions.has(session)) {
                sql.execute(/*sql*/`UPDATE sessions SET expires = ?, data = ? WHERE id = ?`, [expires, data, id]);
            } else {
                sql.upsert("sessions", "id", {
                    id,
                    expires,
                    data
                });
                this.storedSessions.add(session);
            }
            callback?.();
        } catch (e) {
            getLog().error(e);
            return callback?.(e);
        }
    }

    destroy(sid: string, callback?: (err?: any) => void): void {
        if (!sqlInit.isDbInitialized()) {
            return callback?.();
        }

        try {
            sql.execute(/*sql*/`DELETE FROM sessions WHERE id = ?`, sid);
            callback?.();
        } catch (e) {
            getLog().error(e);
            callback?.(e);
        }
    }

    touch(sid: string, session: session.SessionData, callback?: (err?: any) => void): void {
        if (!sqlInit.isDbInitialized()) {
            return callback?.();
        }

        // For now it's only for session cookies ("Remember me" unchecked).
        if (session.cookie?.expires) {
            callback?.();
            return;
        }

        try {
            const expires = Date.now() + SESSION_COOKIE_EXPIRY;
            sql.execute(/*sql*/`UPDATE sessions SET expires = ? WHERE id = ?`, [expires, sid]);
            callback?.();
        } catch (e) {
            getLog().error(e);
            callback?.(e);
        }
    }

    /**
     * Given a session ID, returns the expiry date of the session.
     *
     * @param sid the session ID to check.
     * @returns the expiry date of the session or null if the session does not exist.
     */
    getSessionExpiry(sid: string): Date | null {
        try {
            const expires = sql.getValue<number>(/*sql*/`SELECT expires FROM sessions WHERE id = ?`, sid);
            return expires !== undefined ? new Date(expires) : null;
        } catch (e) {
            getLog().error(e);
            return null;
        }
    }

}

export const sessionStore = new SQLiteSessionStore();

const SESSION_COOKIE_NAME = "trilium.sid";

const expressSessionParser: express.RequestHandler = session({
    secret: sessionSecret,
    resave: false, // true forces the session to be saved back to the session store, even if the session was never modified during the request.
    saveUninitialized: false, // true forces a session that is "uninitialized" to be saved to the store. A session is uninitialized when it is new but not modified.
    rolling: true, // forces the session to be saved back to the session store, resetting the expiration date.
    cookie: {
        path: "/",
        httpOnly: true,
        secure: config.Network.https,
        sameSite: "lax",
        maxAge: config.Session.cookieMaxAge * 1000 // needs value in milliseconds
    },
    name: SESSION_COOKIE_NAME,
    store: sessionStore
});

/**
 * Runs `express-session` after reducing duplicate `trilium.sid` cookies to the logged-in one.
 * `express-session` reads only the first cookie of a name, and the browser sends the cookie with
 * the longest path first, so a stale cookie left at a deeper path hides the current session.
 */
const sessionParser: express.RequestHandler = (req, res, next) => {
    keepLoggedInSessionCookie(req);
    expressSessionParser(req, res, next);
};

let duplicateCookiesReported = false;

function keepLoggedInSessionCookie(req: express.Request) {
    const header = req.headers.cookie;
    if (!header) {
        return;
    }

    const pairs = header.split(";").map((pair) => pair.trim());
    const sessionPairs = pairs.filter((pair) => cookieName(pair) === SESSION_COOKIE_NAME);
    if (sessionPairs.length < 2) {
        return;
    }

    if (!duplicateCookiesReported) {
        duplicateCookiesReported = true;
        getLog().warn(`Received ${sessionPairs.length} "${SESSION_COOKIE_NAME}" cookies in one request. `
            + "The browser holds session cookies for several paths, usually left behind by a changed "
            + "reverse proxy `proxy_cookie_path`; clearing the site's cookies in the browser removes them.");
    }

    const loggedInPair = sessionPairs.find((pair) => isLoggedInSessionCookie(pair));
    if (loggedInPair) {
        const otherPairs = pairs.filter((pair) => cookieName(pair) !== SESSION_COOKIE_NAME);
        req.headers.cookie = [ ...otherPairs, loggedInPair ].join("; ");
    }
}

function cookieName(pair: string) {
    const separator = pair.indexOf("=");
    return (separator === -1 ? pair : pair.slice(0, separator)).trim();
}

function isLoggedInSessionCookie(pair: string) {
    let value: string;
    try {
        value = decodeURIComponent(pair.slice(pair.indexOf("=") + 1).trim());
    } catch {
        return false;
    }

    // Like `express-session`, accept only a signed value whose signature verifies.
    if (!value.startsWith("s:")) {
        return false;
    }
    const sid = cookieParser.signedCookie(value, sessionSecret);
    if (!sid || !sqlInit.isDbInitialized()) {
        return false;
    }

    const data = sql.getValue<string>(/*sql*/`SELECT data FROM sessions WHERE id = ?`, sid);
    try {
        return !!data && isInteractiveSession(JSON.parse(data));
    } catch {
        return false;
    }
}

export function startSessionCleanup() {
    setInterval(() => {
        if (!sqlInit.isDbInitialized()) return;

        // Clean up expired sessions.
        const now = Date.now();
        const result = sql.execute(/*sql*/`DELETE FROM sessions WHERE expires < ?`, now);
        console.log("Cleaning up expired sessions: ", result.changes);
    }, CLEAN_UP_INTERVAL);
}

/**
 * Logs out every session when `passwordVerificationHash` changes, whether the password is changed
 * or reset here or the new hash arrives by sync. A changed password must also cut off a stolen
 * session cookie, including its open WebSocket connection. Beside other users, it also revokes the
 * ETAPI tokens of the primary admin, who signs in with this password.
 *
 * A row with the hash last seen logs nobody out: sync applies every row of the same date, so a
 * repair of the options sector or a sync peer would otherwise log everyone out.
 */
export function startSessionRevocationOnPasswordChange() {
    let lastSeenHash = sqlInit.isDbInitialized()
        ? sql.getValue<string>(
            /*sql*/`SELECT value FROM options WHERE name = 'passwordVerificationHash'`
        )
        : undefined;
    const revokeOnAnotherHash = (hash: string) => {
        if (hash !== lastSeenHash) {
            lastSeenHash = hash;
            revokeAllSessions();
            // With a single user, tokens outlive the password, as scripts have always relied on.
            if (user_service.hasSeveralUsers()) {
                etapiTokens.deleteTokensOfUser(user_service.getAdminUserId());
            }
        }
    };

    events.subscribe(events.ENTITY_CHANGED, ({ entityName, entity }) => {
        if (entityName === "options" && entity.name === "passwordVerificationHash") {
            revokeOnAnotherHash(entity.value);
        }
    });

    events.subscribe(events.ENTITY_CHANGE_SYNCED, ({ entityName, entityRow }) => {
        if (entityName === "options" && entityRow.name === "passwordVerificationHash") {
            revokeOnAnotherHash(entityRow.value);
        }
    });
}

function revokeAllSessions() {
    const result = sql.execute(/*sql*/`DELETE FROM sessions`);
    getLog().info(`Password changed, logged out ${result.changes} session(s).`);

    const messaging = isMessagingInitialized() ? getMessagingProvider() : null;
    if (messaging && isHttpAttachableMessagingProvider(messaging)) {
        messaging.disconnectAllClients("password changed");
    }
}

/**
 * Logs out every session of one user, and drops their open WebSocket connections, which only check
 * the session when they open. For a user who was deleted or whose password was reset or changed.
 *
 * @param ownSessionId the session that asked for it, whose page is not told to reload. The caller
 *        signs the user in again in a new session.
 */
export function revokeUserSessions(userId: string, reason: string, ownSessionId?: string) {
    const result = sql.execute(
        /*sql*/`DELETE FROM sessions WHERE json_extract(data, '$.userId') = ?`, [ userId ]
    );
    getLog().info(`${reason}: logged out ${result.changes} session(s) of user ${userId}.`);

    const messaging = isMessagingInitialized() ? getMessagingProvider() : null;
    if (messaging && isHttpAttachableMessagingProvider(messaging)) {
        messaging.disconnectUserClients(userId, reason, ownSessionId);
    }
}

/** Drops the WebSocket connections of a session that ended, and has its pages reload. */
export function disconnectSession(sessionId: string, reason: string) {
    const messaging = isMessagingInitialized() ? getMessagingProvider() : null;
    if (messaging && isHttpAttachableMessagingProvider(messaging)) {
        messaging.disconnectSessionClients(sessionId, reason);
    }
}

export default sessionParser;
