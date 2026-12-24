import { ForbiddenError, getLog, password as passwordService, user_service, ValidationError } from "@triliumnext/core";
import type { NextFunction, Request, Response } from 'express';
import { rateLimit } from "express-rate-limit";

import { type LoginRefusal, verifyUserLogin } from "../services/auth.js";
import { isInternalElectronRequest } from "../services/electron_request.js";
import openIDEncryption from '../services/encryption/open_id_encryption.js';
import { markLoggedIn, markLoggedOut } from "../services/login_session.js";
import openID from '../services/open_id.js';
import totp from '../services/totp.js';
import { isElectron } from "../services/utils.js";
import { disconnectSession } from "./session_parser.js";

function loginPage(req: Request, res: Response) {
    // The login screen is served by the SPA at the root now (driven by the bootstrap
    // `loggedIn: false` payload, which also surfaces any one-shot SSO error left by a
    // failed OIDC round-trip); redirect any direct hits there. The `?login` marker
    // tells checkAuth this is an explicit login navigation, so it isn't mistaken for
    // a bare-domain hit and bounced to the share page (#10552). A direct hit on
    // "/login/" (trailing slash) needs ".." — "." would resolve onto itself and loop.
    res.redirect(req.path.endsWith("/") ? "../?login" : "./?login");
}

function setPasswordPage(req: Request, res: Response) {
    // The set-password screen is served by the SPA at the root now (driven by the
    // bootstrap `passwordSet: false` flag); redirect any direct hits there.
    res.redirect(".");
}

async function setPassword(req: Request, res: Response) {
    // A desktop instance takes its first password only from the app (`/api/password/change`),
    // so a client on the network cannot claim a knowledge base that has none.
    if (isElectron && !isInternalElectronRequest(req)) {
        throw new ForbiddenError("Set the password in the Trilium desktop app.");
    }

    if (passwordService.isPasswordSet()) {
        throw new ValidationError("Password has been already set");
    }

    let { password1, password2 } = req.body;
    password1 = password1.trim();
    password2 = password2.trim();

    // The client validates these before submitting; the server checks are a safety
    // net, so a violation here is an exceptional case rather than normal flow.
    if (password1 !== password2) {
        throw new ValidationError("Entered passwords don't match.");
    } else if (password1.length < 4) {
        throw new ValidationError("Password must be at least 4 characters long.");
    }

    // A refusal returns 400, which `loginRateLimiter` counts, since the route checks a password.
    const result = await passwordService.setPassword(password1);
    if (!result.success) {
        throw new ValidationError(result.message);
    }

    res.redirect("login");
}

async function login(req: Request, res: Response) {
    if (openID.isOpenIDEnabled()) {
        void res.oidc.login({ returnTo: '/' });
        return;
    }

    const submittedUsername = typeof req.body.username === "string" ? req.body.username.trim() : "";

    // The screen asks for no username while only the primary admin can sign in.
    if (!submittedUsername && user_service.hasUsersWithOwnPassword()) {
        sendLoginError(req, res, { factor: "password" });
        return;
    }

    const result = await verifyUserLogin(submittedUsername, req.body.password, req.body.totpToken);
    if ("refusal" in result) {
        sendLoginError(req, res, result.refusal);
        return;
    }

    const { userId } = result;
    const rememberMe = req.body.rememberMe;

    req.session.regenerate(() => {
        if (!rememberMe) {
            // unset default maxAge set by sessionParser
            // Cookie becomes non-persistent and expires
            // after current browser session (e.g. when browser is closed)
            req.session.cookie.maxAge = undefined;
        }

        req.session.lastAuthState = {
            totpEnabled: totp.isTotpEnabled(),
            ssoEnabled: openID.isOpenIDEnabled()
        };

        markLoggedIn(req.session, "interactive", userId);
        // The client submits via fetch (following this redirect, which applies the new
        // session cookie) and then navigates to the app. The 302 also keeps the login
        // rate limiter skipping successful attempts (it only counts >= 400 responses).
        res.redirect('.');
    });
}

function sendLoginError(req: Request, res: Response, { factor, reason, waitUntil }: LoginRefusal) {
    // note that logged IP address is usually meaningless since the traffic should come from a reverse proxy
    getLog().warn(`Wrong ${factor} from ${req.ip}, rejecting.`);

    // The client submits via fetch; report the failed factor as JSON. The 401 keeps the
    // login rate limiter counting failed attempts (it skips successful, <400 responses).
    res.status(401).json({ success: false, factor, reason, waitUntil });
}

function logout(req: Request, res: Response) {
    const endedSessionId = req.sessionID;
    req.session.regenerate(() => {
        markLoggedOut(req.session);
        disconnectSession(endedSessionId, "logged out");

        if (openID.isOpenIDEnabled() && openIDEncryption.isSubjectIdentifierSaved() && res.oidc) {
            // oidc.logout() already issues the redirect (to the provider's end-session
            // endpoint, or locally), so we must not send our own response afterwards.
            // res.oidc is only present once the OIDC middleware has initialised; if it
            // hasn't (e.g. a failed lazy init), fall through to the local redirect below.
            void res.oidc.logout({ returnTo: '/' });
            return;
        }

        res.redirect('login');
    });
}

/**
 * Refuses a credential sent by the page of another site, which could otherwise sign the browser in to
 * an account of its own choosing. There is no session yet to bind a CSRF token to. Clients other than
 * browsers don't send the header.
 */
export function rejectOtherSites(req: Request, res: Response, next: NextFunction) {
    const site = req.headers["sec-fetch-site"];
    if (site === "same-site" || site === "cross-site") {
        getLog().warn(`Refused ${req.path} from the page of another site.`);
        res.status(403).json({ message: "This request must come from Trilium itself." });
        return;
    }
    next();
}

/**
 * Caps password guessing per IP across every route that checks a credential: `/login`,
 * `/api/login/*`, `/api/password/change`, `/api/users/me/password`, `/api/setup/auth` and the ETAPI
 * login.
 *
 * `skipSuccessfulRequests` refunds the hit from a `res.on("finish")` handler, and
 * express-rate-limit decides what to refund with `requestWasSuccessful`, which defaults to
 * `response.statusCode < 400`. So every route behind this MUST answer a failed credential with a
 * status of 400 or above, or its attempts are refunded as fast as they are counted and the limit is
 * never reached. A successful login to `/login` is counted all the same: it redirects, and a 302 is
 * below 400.
 */
export function createLoginRateLimiter() {
    return rateLimit({
        windowMs: 15 * 60 * 1000, // 15 minutes
        max: 10, // limit each IP to 10 requests per windowMs
        skipSuccessfulRequests: true
    });
}

export default {
    loginPage,
    setPasswordPage,
    setPassword,
    login,
    logout
};
