import type { BootstrapDefinition, CurrentUser } from "@triliumnext/commons";
import { attributes, BNote, getSharedBootstrapItems, options as optionService, password as passwordService, routes, sql_init, user_homes, user_service } from "@triliumnext/core";
import type { Request, Response } from "express";

import packageJson from "../../package.json" with { type: "json" };
import appPath from "../services/app_path.js";
import assetPath from "../services/asset_path.js";
import config from "../services/config.js";
import { getLog } from "@triliumnext/core";
import { isInternalElectronRequest } from "../services/electron_request.js";
import { isInteractiveSession } from "../services/login_session.js";
import port from "../services/port.js";
import openID from "../services/open_id.js";
import { isDev, isElectron, isMac, supportsBackgroundMaterial } from "../services/utils.js";
import { getSecondFactorCheck } from "../services/second_factor.js";
import { getKnownCpuArchMismatch } from "./api/system_info.js";
import { generateCsrfToken } from "./csrf_protection.js";

type View = "desktop" | "mobile" | "print";

export function bootstrap(req: Request, res: Response) {
    // csrf-csrf v4 binds CSRF tokens to the session ID via HMAC. With saveUninitialized: false,
    // a brand-new session is never persisted unless explicitly modified, so its cookie is never
    // sent to the browser — meaning every request gets a different ephemeral session ID, and
    // CSRF validation fails. Setting this flag marks the session as modified, which causes
    // express-session to persist it and send the session cookie in this response.
    if (!req.session.csrfInitialized) {
        req.session.csrfInitialized = true;
    }

    const view = getView(req);
    const isDbInitialized = sql_init.isDbInitialized();
    // When auth is disabled the user is implicitly authenticated, so the set-password
    // and login pre-auth screens never apply — fall through to the full payload.
    const noAuthentication = config.General?.noAuthentication === true;
    // Whether *this request* is the trusted desktop renderer (arriving via the
    // trilium-app:// custom protocol, which tags it — see electron_request.ts).
    // The pre-auth screens and the Electron-only window chrome are gated on this
    // per-request marker, not the process-wide `isElectron` flag: on a desktop
    // build, a browser hitting the same HTTP listener is NOT the renderer and must
    // still go through the login screen and get a real session (#10589). Using the
    // global flag told every such browser it was already logged in, so it skipped
    // login and then had every API call rejected with "Logged in session not found".
    const isElectronRenderer = isInternalElectronRequest(req);
    const sharedItems = getSharedBootstrapItems(assetPath, isDbInitialized);
    const commonItems = {
        ...sharedItems,
        // The setup wizard's password gate is exempted for exactly what `checkSetupAuth` exempts:
        // the trusted renderer, which is the application itself, and an instance already configured
        // to trust whoever can reach it. Asked for anywhere else, the screen would be holding out
        // for an answer the routes behind it were never going to want. The second factor rides on
        // the same exemption, since it is only ever asked for alongside the password.
        // Over the network the lock does not depend on the password row, which syncs.
        setupAuthRequired: sharedItems.hasExistingData === true && !isElectronRenderer
            && !noAuthentication,
        setupSecondFactorRequired: sharedItems.setupSecondFactorRequired && !isElectronRenderer && !noAuthentication,
        setupLockedWithoutPassword: sharedItems.hasExistingData === true && !isElectronRenderer
            && !noAuthentication && !passwordService.isPasswordSet(),
        baseApiUrl: "api/",
        appPath,
        isStandalone: false,
        // Reflects whether *this client* is the trusted desktop renderer, not whether
        // the server is a desktop build: a browser hitting the desktop's HTTP listener
        // is a plain web client and must not get the `electron` body class (which drops
        // web-only chrome like the login margins — #10589) or the renderer-only URLs below.
        isElectron: isElectronRenderer,
        isDev,
        platform: process.platform,
        arch: process.arch,
        triliumVersion: packageJson.version,
        device: view,
        TRILIUM_SAFE_MODE: !!process.env.TRILIUM_SAFE_MODE,
        instanceName: config.General ? config.General.instanceName : null,
        // The desktop renderer loads from trilium-app://, so location-based
        // ws:// URL derivation no longer works there. Send an absolute URL.
        // A browser has a real HTTP origin and derives its own, so only the
        // renderer gets this.
        wsBaseUrl: isElectronRenderer ? `ws://127.0.0.1:${port}/` : undefined,
        // Same reason for HTTP-origin-dependent UI (e.g. the MCP URL shown
        // in Options) — give the renderer a real loopback origin to display.
        httpBaseUrl: isElectronRenderer
            ? `${config["Network"]["https"] ? "https" : "http"}://127.0.0.1:${port}`
            : undefined
    };
    if (!isDbInitialized) {
        res.send({
            ...commonItems,
            hasNativeTitleBar: false,
            hasBackgroundEffects: isElectronRenderer && (supportsBackgroundMaterial || isMac),
            isMainWindow: true,
            appCssNoteIds: []
        } satisfies BootstrapDefinition);
        return;
    }

    if (!isElectronRenderer && !noAuthentication && !passwordService.isPasswordSet()) {
        // Pre-auth window: the DB is initialized but no password has been set yet.
        // The desktop renderer manages its protected-notes password through the options
        // UI and never gates the app on it — so we exclude only the trusted renderer here
        // (a browser hitting the desktop's HTTP listener still gets this screen), which
        // also means the Electron-only title-bar / background-effect flags are
        // unconditionally false. We serve a minimal payload (no CSRF token /
        // session data) carrying `passwordSet: false`; theme and icon-pack CSS still come
        // from commonItems so the screen matches the rest of the app.
        res.send({
            ...withoutInstanceState(commonItems),
            passwordSet: false,
            setPasswordInDesktopApp: isElectron,
            passwordRemoved: !!optionService.getOptionOrNull("encryptedDataKey"),
            // The font options belong to the user, who has not signed in yet.
            fontCss: undefined,
            hasNativeTitleBar: false,
            hasBackgroundEffects: false,
            isMainWindow: true
        } satisfies BootstrapDefinition);
        return;
    }

    // A sync session is treated as logged out, so it gets no CSRF token.
    if (!isElectronRenderer && !noAuthentication && !isInteractiveSession(req.session)) {
        // Pre-auth window: a password is set but the user hasn't logged in. Skipped only
        // for the trusted desktop renderer, which doesn't gate on a web session; a browser
        // reaching the desktop's HTTP listener still logs in here. Serve a minimal payload
        // (no CSRF token / session data) carrying `loggedIn: false` plus the login-screen
        // config, which the client uses to render the login screen. The one-shot SSO error
        // left by a failed OIDC round-trip is read and cleared here (previously done by the
        // login page).
        const ssoError = req.session.ssoError;
        if (ssoError) {
            delete req.session.ssoError;
        }
        // A round-trip that failed before the user was ever logged in lands here rather than on the
        // authenticated bootstrap below, so consume its one-shot detail too and surface it as a bare
        // flag — in SSO-only mode the login screen is the only place left to explain the bounce. The
        // technical detail is deliberately NOT forwarded: this payload is served pre-auth, and the
        // failure reason (TLS trust, DNS, refused connection) would leak infrastructure details to
        // anonymous visitors. It's already in the server log.
        const ssoConnectionFailed = Boolean(req.session.ssoConnectionFailed);
        delete req.session.ssoConnectionFailed;
        res.send({
            ...withoutInstanceState(commonItems),
            loggedIn: false,
            fontCss: undefined,
            login: {
                ssoEnabled: openID.isOpenIDEnabled(),
                ssoIssuerName: openID.getSSOIssuerName(),
                ssoIssuerIcon: openID.getSSOIssuerIcon(),
                // Also shown for a factor that cannot be checked and for the words of the
                // reset variable.
                totpEnabled: getSecondFactorCheck() !== "none",
                usernameEnabled: user_service.hasUsersWithOwnPassword(),
                ssoError,
                ssoConnectionFailed
            },
            hasNativeTitleBar: false,
            hasBackgroundEffects: false,
            isMainWindow: true
        } satisfies BootstrapDefinition);
        return;
    }


    const csrfToken = generateCsrfToken(req, res, {
        overwrite: false,
        validateOnReuse: false      // if validation fails, generate a new token instead of throwing an error
    });
    getLog().info(`CSRF token generation: ${csrfToken ? "Successful" : "Failed"}`);

    const options = optionService.getOptionMap();
    const nativeTitleBarVisible = options.nativeTitleBarVisible === "true";

    // One-shot: consume the enrollment flag set by the OIDC afterCallback so the client toasts the
    // successful connection exactly once after the post-enrollment redirect.
    const oauthJustEnrolled = req.session.ssoJustEnrolled === true;
    if (oauthJustEnrolled) {
        delete req.session.ssoJustEnrolled;
    }

    // Likewise one-shot: the counterpart detail set when the provider round-trip failed outright, so the
    // client can explain why the user was bounced back here instead of connecting.
    const oauthConnectionFailed = req.session.ssoConnectionFailed;
    if (oauthConnectionFailed) {
        delete req.session.ssoConnectionFailed;
    }

    res.send({
        ...commonItems,
        dbInitialized: true,
        passwordSet: true,
        loggedIn: true,
        csrfToken,
        oauthJustEnrolled,
        oauthConnectionFailed,
        // What the client would otherwise ask for as it starts, `/api/options` and `/api/system-checks`.
        options: routes.getClientOptions(),
        isCpuArchMismatch: getKnownCpuArchMismatch(),
        hasNativeTitleBar: isElectronRenderer && nativeTitleBarVisible,
        hasBackgroundEffects: options.backgroundEffects === "true"
            && options.eInkMode !== "true"
            && isElectronRenderer
            && (supportsBackgroundMaterial || isMac)
            && !nativeTitleBarVisible,
        isMainWindow: view === "mobile" ? true : !req.query.extraWindow,
        currentUser: getCurrentUser(req.session.userId),
        personalNoteIds: user_homes.getPersonalNoteIds(req.session.userId),
        launchBarUserId: user_homes.getLaunchBarUserId(req.session.userId)
    } satisfies BootstrapDefinition);
}

function getCurrentUser(userId: string | undefined): CurrentUser | undefined {
    const user = user_service.getSignedInUser(userId);
    return user && userId ? { ...user, homeNoteId: user_homes.getTopLevelHomeNoteId(userId) } : user;
}

export function getView(req: Request): View {
    // Special override for printing.
    if ("print" in req.query) {
        return "print";
    }

    // The trusted Electron renderer always uses the desktop view. This must key
    // off the per-request marker, not the process-wide `isElectron` flag: on a
    // desktop build a plain browser hits the same HTTP listener, and forcing
    // "desktop" for it ignored the `trilium-device=mobile` cookie set by
    // "Switch to Mobile Version" (#10720). Same per-request vs. global fix as #10589.
    if (isInternalElectronRequest(req)) {
        return "desktop";
    }

    // Respect user's manual override via URL.
    if ("desktop" in req.query) {
        return "desktop";
    } else if ("mobile" in req.query) {
        return "mobile";
    }

    // Respect user's manual override via cookie.
    const cookie = req.cookies?.["trilium-device"];
    if (cookie === "mobile" || cookie === "desktop") {
        return cookie;
    }

    // Try to detect based on user agent.
    const userAgent = req.headers["user-agent"];
    if (userAgent) {
        // TODO: Deduplicate regex with client-side login.ts.
        const mobileRegex = /\b(Android|iPhone|iPad|iPod|Windows Phone|BlackBerry|webOS|IEMobile)\b/i;
        if (mobileRegex.test(userAgent)) {
            return "mobile";
        }
    }

    return "desktop";
}

/** The items for a browser without a session, which is not told what goes on in the instance. */
function withoutInstanceState<T extends object>(items: T) {
    return {
        ...items,
        isProtectedSessionAvailable: false,
        maxEntityChangeIdAtLoad: undefined,
        maxEntityChangeSyncIdAtLoad: undefined,
        documentIdHash: undefined
    };
}
