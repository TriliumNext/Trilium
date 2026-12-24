/**
 * @module
 *
 * The kind of login that a session holds. The password and the OpenID login make an interactive
 * session, and the sync login makes a sync session, which reaches only the sync routes. A logged-in
 * session without a kind, from before the kinds existed, passes no route. Every reader of
 * `loggedIn` goes through this module, which a spec checks.
 */
import { user_service } from "@triliumnext/core";
import type { SessionData } from "express-session";

export type SessionKind = "interactive" | "sync";

type LoginState = Partial<Pick<SessionData, "loggedIn" | "sessionKind" | "userId">>;

/** An interactive session belongs to a user; a sync session acts for the instance. */
export function markLoggedIn(session: LoginState, kind: "interactive", userId: string): void;
export function markLoggedIn(session: LoginState, kind: "sync"): void;
export function markLoggedIn(session: LoginState, kind: SessionKind, userId?: string) {
    session.loggedIn = true;
    session.sessionKind = kind;
    if (userId) {
        session.userId = userId;
    } else {
        delete session.userId;
    }
}

export function markLoggedOut(session: LoginState) {
    session.loggedIn = false;
    delete session.sessionKind;
    delete session.userId;
}

/**
 * Whether a person logged the session in, with a password or OpenID. A session that names no user, or
 * one who was deleted, counts as logged out, so no request runs for nobody.
 */
export function isInteractiveSession(session: LoginState | null | undefined): boolean {
    return session?.loggedIn === true && session.sessionKind === "interactive"
        && !!session.userId && !!user_service.getUserById(session.userId);
}

/** Whether a sync client logged the session in. */
export function isSyncSession(session: LoginState | null | undefined): boolean {
    return session?.loggedIn === true && session.sessionKind === "sync";
}
