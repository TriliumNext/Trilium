import {
    attributes,
    cls,
    hasExistingData,
    isSetupAuthorized,
    options,
    password as passwordService,
    password_encryption as passwordEncryptionService,
    SEVERAL_USERS_MESSAGE,
    sync_options as syncOptions,
    user_service
} from "@triliumnext/core";
import { canOnlyAdminsEdit } from "@triliumnext/core/src/services/script_trust.js";
import type { NextFunction, Request, Response } from "express";
import { t } from "i18next";

import config from "./config.js";
import { isInternalElectronRequest } from "./electron_request.js";
import recoveryCodeService, { RECOVERY_CODE_SHAPE } from "./encryption/recovery_codes.js";
import etapiTokenService from "./etapi_tokens.js";
import { getLog } from "@triliumnext/core";
import { isInteractiveSession, isSyncSession, markLoggedOut } from "./login_session.js";
import openID from "./open_id.js";
import {
    countWrongCode,
    getSecondFactorCheck,
    getWaitUntil,
    hasResetWords,
    matchesResetWords,
    readWrongCodes,
    recordSignInAttempt
} from "./second_factor.js";
import sqlInit from "./sql_init.js";
import totp from "./totp.js";
import { isElectron } from "./utils.js";

let noAuthentication = false;
refreshAuth();

function checkAuth(req: Request, res: Response, next: NextFunction) {
    if (!sqlInit.isDbInitialized()) {
        // DB not initialized — let the request through so the client app
        // can show its setup UI based on the bootstrap response.
        return next();
    }

    if (!isElectron && !passwordService.isPasswordSet()) {
        // DB initialized but no password set yet — on the web/server the instance is
        // unprotected until the user sets one, so let the request through for the client
        // to fetch its bootstrap and render the set-password screen. Desktop never shows
        // this screen (it's handled by the internal-electron / session checks below), and
        // the API stays protected separately via checkApiAuth (which still requires a session).
        return next();
    }

    const currentTotpStatus = totp.isTotpEnabled();
    const currentSsoStatus = openID.isOpenIDEnabled();
    const lastAuthState = req.session.lastAuthState || { totpEnabled: false, ssoEnabled: false };

    if (isInternalElectronRequest(req) || noAuthentication) {
        next();
        return;
    } else if (!isInteractiveSession(req.session)) {
        // check redirectBareDomain option first

        // cannot use options.getOptionBool currently => it will throw an error on new installations
        // TriliumNextTODO: look into potentially creating an getOptionBoolOrNull instead
        const hasRedirectBareDomain = options.getOptionOrNull("redirectBareDomain") === "true";

        // The redirect targets only a bare document request for the root. The login
        // screen is served by the SPA at the root too, so an explicit login navigation
        // (GET /login redirects here with a `?login` marker) and SPA sub-requests such
        // as /bootstrap must fall through to it — otherwise enabling the option locks
        // the owner out of the instance entirely (#10552). A user's setup link lands on the root too.
        const isBareRootRequest = req.path === "/" && req.query.login === undefined
            && req.query.setupAccount === undefined;

        if (hasRedirectBareDomain && isBareRootRequest) {
            // Only redirect to the share page when a share root is actually configured.
            // Otherwise (e.g. the owner's session expired before they set one up) fall back
            // to the login screen rather than stranding the user on a 404. See #7869.
            // A share root that a member can edit is ignored, since the redirect affects every visitor.
            const hasShareRoot = cls.initAsSystem(() =>
                attributes.getNotesWithLabel("shareRoot").some((note) => canOnlyAdminsEdit(note.noteId)));
            if (hasShareRoot) {
                res.redirect("share");
                return;
            }
        }
        // Otherwise serve the SPA, which renders the login screen from the bootstrap
        // `loggedIn: false` payload. The API stays protected separately via checkApiAuth.
        return next();
    } else if (currentTotpStatus !== lastAuthState.totpEnabled || currentSsoStatus !== lastAuthState.ssoEnabled) {
        req.session.destroy((err) => {
            if (err) console.error('Error destroying session:', err);
            res.redirect('login');
        });
        return;
    } else if (currentSsoStatus) {
        if (req.oidc?.isAuthenticated()) {
            next();
            return;
        }
        // SSO is enabled but the OIDC session has lapsed while the Trilium session still
        // carries loggedIn:true — e.g. express-openid-connect's absolute-duration cap
        // (default 7d) expired on a still-live, rolling trilium.sid (default 21d). Redirecting
        // to /login here loops forever: loginPage 302s straight back to "." (the SPA root),
        // which lands right back in this branch (#10589 follow-up). Treat the session as logged
        // out and serve the SPA, which renders the login screen from the bootstrap
        // loggedIn:false payload. The API stays protected separately via checkApiAuth.
        //
        // Persist the flip explicitly before handing off: express-session's implicit save
        // only runs on res.end(), so with an async store the SPA's immediately-following
        // /bootstrap sub-request could otherwise read the still-loggedIn session and bounce
        // back through this branch instead of seeing loggedIn:false.
        markLoggedOut(req.session);
        req.session.save((err) => {
            if (err) console.error("Error saving session after OIDC session lapse:", err);
            next();
        });
        return;
    } else {
        next();
    }
}

/**
 * Rechecks whether authentication is needed or not by re-reading the config.
 * The value is cached to avoid reading at every request.
 *
 * Generally this method should only be called during tests.
 */
export function refreshAuth() {
    noAuthentication = (config.General && config.General.noAuthentication === true);
}

/**
 * Whether an uninitialized instance may let this request through unauthenticated.
 *
 * The bypass below exists because an instance with no database has nobody to authenticate and
 * nothing worth protecting. An instance sitting in the setup wizard with a knowledge base behind it
 * has both: the database is attached, and every route that reaches it through SQL rather than
 * through becca works exactly as it would on a running instance. Taking a backup of it and
 * downloading that backup are two such routes.
 *
 * So for the length of that window the bypass is conditional on the wizard's own token instead of
 * being granted outright. The exemptions are the ones `checkSetupAuth` makes, for the same reasons.
 */
function mayPassAsUninitialized(req: Request): boolean {
    if (sqlInit.isDbInitialized()) {
        return false;
    }
    if (!hasExistingData() || isInternalElectronRequest(req) || noAuthentication) {
        return true;
    }

    return isSetupAuthorized(readSetupAuthToken(req));
}

function readSetupAuthToken(req: Request): string | undefined {
    const token = req.headers["trilium-setup-auth"];

    return typeof token === "string" ? token : undefined;
}

/** The user a request acts for: the owner of its ETAPI token, or whoever signed in to its session. */
function getRequestUserId(req: Request): string | undefined {
    return isTokenClientRequest(req) ? getTokenClientUserId(req) : req.session?.userId;
}

/**
 * Whether a request without a user acts for the instance itself: the desktop app's own renderer, a
 * token client (`markAsTokenClientRequest()`), an instance without authentication, an instance
 * still being set up, or a sync peer.
 */
function isSystemRequest(req: Request): boolean {
    return isInternalElectronRequest(req) || isTokenClientRequest(req) || noAuthentication
        || isSyncSession(req.session) || mayPassAsUninitialized(req);
}

// for electron things which need network stuff
//  currently, we're doing that for file upload because handling form data seems to be difficult
function checkApiAuthOrElectron(req: Request, res: Response, next: NextFunction) {
    if (mayPassAsUninitialized(req)) {
        return next();
    }

    if (!isInteractiveSession(req.session) && !isInternalElectronRequest(req)
        && !noAuthentication) {
        console.warn(`Missing session with ID '${req.sessionID}'.`);
        reject(req, res, "Logged in session not found");
    } else {
        next();
    }
}

function checkApiAuth(req: Request, res: Response, next: NextFunction) {
    if (mayPassAsUninitialized(req)) {
        return next();
    }

    // The desktop renderer is trusted (it's our own UI). API requests come in
    // via the `trilium-app://` custom protocol where Express sessions don't
    // round-trip — those carry the internal-electron marker and bypass auth.
    // Requests that arrive over the desktop's TCP HTTP listener (LAN, DNS-
    // rebound browser, co-resident process) do NOT carry the marker and go
    // through the normal session check.
    if (isInternalElectronRequest(req) || noAuthentication) {
        return next();
    }

    if (!isInteractiveSession(req.session)) {
        console.warn(`Missing session with ID '${req.sessionID}'.`);
        reject(req, res, "Logged in session not found");
    } else {
        next();
    }
}

/**
 * Guards the routes that a sync client calls after its login, which accept only a sync session.
 * A first sync reaches them without a login, as it reaches every route while the database is not
 * initialized.
 */
function checkSyncAuth(req: Request, res: Response, next: NextFunction) {
    if (mayPassAsUninitialized(req)) {
        return next();
    }

    // Also ends the session of a sync client that logged in before the second user was added.
    if (syncOptions.isOffForSeveralUsers()) {
        res.setHeader("Content-Type", "text/plain").status(403).send(SEVERAL_USERS_MESSAGE);
        return;
    }

    if (isInternalElectronRequest(req) || noAuthentication) {
        return next();
    }

    if (!isSyncSession(req.session)) {
        reject(req, res, "Sync session not found");
    } else {
        next();
    }
}

function checkAppInitialized(_req: Request, _res: Response, next: NextFunction) {
    // Let the client app handle the uninitialized state via its setup UI.
    next();
}

function checkPasswordSet(req: Request, res: Response, next: NextFunction) {
    if (!isElectron && !passwordService.isPasswordSet()) {
        // The set-password screen is now served by the SPA at the root, driven by
        // the bootstrap `passwordSet: false` flag.
        res.redirect(".");
    } else {
        next();
    }
}

function checkPasswordNotSet(req: Request, res: Response, next: NextFunction) {
    if (!isElectron && passwordService.isPasswordSet()) {
        res.redirect("login");
    } else {
        next();
    }
}

function checkAppNotInitialized(req: Request, res: Response, next: NextFunction) {
    if (sqlInit.isDbInitialized()) {
        reject(req, res, "App already initialized.");
    } else {
        next();
    }
}

/**
 * Guards the setup routes that could replace or erase a knowledge base sitting behind the wizard.
 *
 * The rest of the authentication in this file stands down while the database is uninitialized, which
 * is exactly what an instance in setup mode reports, so nothing else here covers these routes. See
 * `setup_auth` in core for why the session cannot be used and what is used instead.
 *
 * Three ways past it, all of them cases where there is nothing to guard against: an instance with no
 * knowledge base behind the wizard, which is the ordinary first run; the desktop's own renderer,
 * which reaches the server over the custom protocol and is the application itself; and an instance
 * configured for no authentication, which has already said it trusts whoever can reach it.
 *
 * Over the network the lock does not depend on the password row, which syncs: when it is empty,
 * nothing unlocks the wizard.
 */
function checkSetupAuth(req: Request, res: Response, next: NextFunction) {
    if (!hasExistingData() || isInternalElectronRequest(req) || noAuthentication) {
        return next();
    }

    if (!isSetupAuthorized(readSetupAuthToken(req))) {
        reject(req, res, "The existing knowledge base has not been unlocked.");
        return;
    }

    next();
}

function checkEtapiToken(req: Request, res: Response, next: NextFunction) {
    const token = etapiTokenService.getTokenByAuthHeader(req.headers.authorization);
    const owner = token && etapiTokenService.getOwner(token);
    if (owner) {
        markAsTokenClientRequest(req, owner.userId);
        next();
    } else {
        reject(req, res, "Token not found");
    }
}

function reject(req: Request, res: Response, message: string) {
    getLog().info(`${req.method} ${req.path} rejected with 401 ${message}`);

    res.setHeader("Content-Type", "text/plain").status(401).send(message);
}

async function checkCredentials(req: Request, res: Response, next: NextFunction) {
    if (!sqlInit.isDbInitialized()) {
        res.setHeader("Content-Type", "text/plain").status(400).send("Database is not initialized yet.");
        return;
    }

    if (!passwordService.isPasswordSet()) {
        res.setHeader("Content-Type", "text/plain").status(400).send("Password has not been set yet. Please set a password and repeat the action");
        return;
    }

    const header = req.headers["trilium-cred"] || "";
    if (typeof header !== "string") {
        res.setHeader("Content-Type", "text/plain").status(400).send("Invalid data type for trilium-cred.");
        return;
    }

    const auth = Buffer.from(header, "base64").toString();
    const colonIndex = auth.indexOf(":");
    const password = colonIndex === -1 ? "" : auth.substr(colonIndex + 1);
    // username is ignored

    // Checked before the password so that the answer says nothing about the password.
    const totpToken = req.headers["trilium-totp"];
    if (getSecondFactorCheck() !== "none" && (typeof totpToken !== "string" || !totpToken)) {
        res.setHeader("Content-Type", "text/plain").status(401).send("TOTP token is required");
        getLog().warn(`Missing TOTP token from ${req.ip}, rejecting.`);
        return;
    }

    // Middleware runs before the route opens a CLS context, and `verifyTOTP()` and
    // `verifyRecoveryCode()` write options when they accept a code.
    const refusal = await cls.initAsSystem(() => verifyLoginCredentials(password, totpToken));
    if (refusal?.factor === "password") {
        res.setHeader("Content-Type", "text/plain").status(401).send("Incorrect password");
        getLog().warn(`Wrong password from ${req.ip}, rejecting.`);
    } else if (refusal) {
        res.setHeader("Content-Type", "text/plain").status(401).send(describeRefusal(refusal));
        getLog().warn(`Wrong TOTP token from ${req.ip}, rejecting.`);
    } else {
        next();
    }
}

/** Returns the message that `checkCredentials()` sends for a refused second factor. */
export function describeRefusal({ reason, waitUntil }: LoginRefusal): string {
    const time = waitUntil ? new Date(waitUntil).toISOString() : "";
    switch (reason) {
        case "wait":
            return t("second_factor.refused-wait", { time });
        case "step-ahead":
            return t("second_factor.refused-step-ahead", { time });
        case "unreadable":
            return t("second_factor.refused-unreadable");
        case "removed":
            return t("second_factor.refused-removed");
        default:
            // `getRefusedFactor()` in `setup.tsx` matches this text, "Incorrect password" and
            // "TOTP token is required", so the three stay English.
            return "Incorrect TOTP token";
    }
}

export type LoginFactor = "password" | "totp";

/**
 * Why a second factor was refused other than a wrong code: a wait after wrong codes, a stored time
 * step ahead of the clock, a factor that cannot be checked, or a factor that
 * `TRILIUM_RESET_SECOND_FACTOR` removed at an earlier start.
 */
export type SecondFactorRefusal = "wait" | "step-ahead" | "unreadable" | "removed";

export interface LoginRefusal {
    factor: LoginFactor;
    reason?: SecondFactorRefusal;
    /**
     * When codes are accepted again, for `wait` and `step-ahead`, in milliseconds since the epoch.
     */
    waitUntil?: number;
}

/**
 * Verifies submitted login credentials, returning what was refused or `null` when they are all
 * valid. A right password sent without a right code is recorded for the security records card.
 *
 * The password is checked BEFORE the TOTP / recovery-code second factor on purpose: verifying a
 * recovery code consumes it (codes are single-use, see {@link recoveryCodeService.verifyRecoveryCode}).
 * Checking the second factor first would burn a recovery code on a login attempt that then fails on a
 * wrong password — silently wasting one of the user's limited codes. Password-first guarantees a
 * recovery code is only ever consumed once the rest of the login is known to succeed.
 */
export async function verifyLoginCredentials(
    password: unknown,
    totpToken: unknown
): Promise<LoginRefusal | null> {
    if (typeof password !== "string" || !(await passwordEncryptionService.verifyPassword(password))) {
        return { factor: "password" };
    }

    const answer = typeof totpToken === "string" ? totpToken : "";
    const refusal = verifySecondFactor(answer);
    if (refusal) {
        recordSignInAttempt(!answer ? "no-code"
            : RECOVERY_CODE_SHAPE.test(answer) ? "wrong-recovery-code" : "wrong-code");
    }
    return refusal;
}

/**
 * Verifies the login of the user with `username`, or of the primary admin without one. Users other
 * than the primary admin have a password of their own and no second factor, since the TOTP of the
 * instance is on the admin's device.
 */
export async function verifyUserLogin(
    username: string,
    password: unknown,
    totpToken: unknown
): Promise<{ userId: string } | { refusal: LoginRefusal }> {
    const adminUserId = user_service.getAdminUserId();
    if (!username || user_service.getUserById(adminUserId)?.username === username) {
        const refusal = await verifyLoginCredentials(password, totpToken);
        return refusal ? { refusal } : { userId: adminUserId };
    }

    const user = typeof password === "string"
        ? await user_service.verifyUserPassword(username, password)
        : null;
    return user ? { userId: user.userId } : { refusal: { factor: "password" } };
}

/**
 * Checks what the login asks for after a right password. Wrong TOTP codes are counted for the whole
 * server, and five in a row start a wait. A value shaped like a recovery code is neither counted
 * nor held back by a wait, since it carries 128 bits.
 */
function verifySecondFactor(answer: string): LoginRefusal | null {
    const check = getSecondFactorCheck();
    if (check === "none") {
        return null;
    }
    if (check === "unreadable") {
        return { factor: "totp", reason: "unreadable" };
    }
    if (check === "words" && !hasResetWords()) {
        return { factor: "totp", reason: "removed" };
    }
    if (!answer) {
        return { factor: "totp" };
    }
    if (check === "code" && RECOVERY_CODE_SHAPE.test(answer)) {
        return recoveryCodeService.verifyRecoveryCode(answer) ? null : { factor: "totp" };
    }

    const waitUntil = getWaitUntil(readWrongCodes());
    if (waitUntil !== null) {
        return { factor: "totp", reason: "wait", waitUntil };
    }

    if (check === "words" ? matchesResetWords(answer) : totp.verifyTOTP(answer)) {
        return null;
    }

    // No time step was tried, so the code is not counted as a guess.
    const stepWaitUntil = check === "code" ? totp.getStepWaitUntil() : null;
    if (stepWaitUntil !== null) {
        return { factor: "totp", reason: "step-ahead", waitUntil: stepWaitUntil };
    }

    countWrongCode();
    return { factor: "totp" };
}

export default {
    checkAuth,
    checkApiAuth,
    checkAppInitialized,
    checkPasswordSet,
    checkPasswordNotSet,
    checkAppNotInitialized,
    checkSetupAuth,
    checkApiAuthOrElectron,
    checkSyncAuth,
    checkEtapiToken,
    checkCredentials,
    getRequestUserId,
    isSystemRequest
};

/** Keyed by a symbol so that no header or body a client sends can set it. */
const TOKEN_CLIENT_REQUEST = Symbol("trilium-token-client-request");

/**
 * Marks a request that authenticates without a session: the clipper or the sender with an ETAPI
 * token, which acts for `userId`, the owner of the token. Without a `userId` it acts for the
 * instance, as the desktop clipper on this computer does.
 */
export function markAsTokenClientRequest(req: Request, userId?: string) {
    (req as unknown as Record<symbol, unknown>)[TOKEN_CLIENT_REQUEST] = { userId };
}

function isTokenClientRequest(req: Request) {
    return TOKEN_CLIENT_REQUEST in req;
}

function getTokenClientUserId(req: Request) {
    const client = (req as unknown as Record<symbol, { userId?: string } | undefined>)[TOKEN_CLIENT_REQUEST];
    return client?.userId;
}
