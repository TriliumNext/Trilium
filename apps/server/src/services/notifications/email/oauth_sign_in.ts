/**
 * @module
 *
 * The sign-ins of the email channels with OAuth 2.0. A sign-in in progress lives in memory: one
 * per channel, five in the process, ten minutes, or as long as a device code lasts up to fifteen.
 * It runs the loopback flow of the desktop app, the device flow of Microsoft, or the redirect to
 * the server's callback for Google, checks the new token with the mail server, and writes the
 * tokens while it is still current: the pending sign-in of its channel, in the same installation
 * of the keyring, for the same `settingsRevision`. A change of the settings, a sign-out, a new
 * sign-in, a restore and a reset cancel it, and a restart forgets it. A check that has begun runs
 * to its end.
 */
import {
    EMAIL_OAUTH_CALLBACK_PATH,
    EMAIL_REDIRECT_PATH_MAX_LENGTH,
    type EmailDeviceCode,
    type EmailSignInFailure,
    type EmailSignInFlow,
    type NotificationEmailOAuthState
} from "@triliumnext/commons";
import {
    date_utils as dateUtils,
    events as eventService,
    getKeyring,
    utils
} from "@triliumnext/core";
import {
    notifyAddressChanged
} from "@triliumnext/core/src/services/notifications/channels/registry.js";
import { NotificationError } from "@triliumnext/core/src/services/notifications/model.js";

import { getLoopbackFlow, type LoopbackFlow, LoopbackError } from "../../oauth/loopback.js";
import oauth, {
    type DeviceCodeResponse,
    OAuthError,
    type OAuthProviderConfig,
    type TokenResponse
} from "../../oauth/oauth.js";
import { updateItem } from "../channel_secrets.js";
import { getEmailLimits } from "./email_limits.js";
import {
    EMAIL_TYPE,
    type EmailEntry,
    type EmailOAuthSignIn,
    getEmailEntry,
    getKeyringCode,
    toDestinationSettings,
    toEntry,
    toStoredEntry
} from "./email_settings.js";
import {
    forgetTokens,
    getLoopbackHost,
    getProviderConfig,
    getTokenRequestOptions,
    isTokenSize
} from "./oauth_tokens.js";
import { isAllowedCombination } from "./policy.js";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
/** A sign-in in progress ends after this time. */
const SIGN_IN_TIMEOUT_MS = 10 * MINUTE;
/** A device code is polled for this long at most. */
const DEVICE_TIMEOUT_MS = 15 * MINUTE;
/** The sign-ins in progress of the process. */
const MAX_SIGN_INS = 5;
const STARTS_PER_CHANNEL = 5;
const STARTS_PER_INSTANCE = 10;
const STARTS_WINDOW_MS = 10 * MINUTE;
/** The interval of the polls of a device code that names none, and what `slow_down` adds. */
const DEVICE_INTERVAL_S = 5;
/** A device code as the dialog shows it. */
const USER_CODE = /^[A-Za-z0-9-]{1,20}$/;
/** The hosts of the addresses where Microsoft takes a device code. */
const DEVICE_HOSTS = [
    "microsoft.com", "www.microsoft.com", "login.microsoft.com", "login.microsoftonline.com"
];
/** The address shown where the provider's one is not on its list. */
const DEVICE_URI = "https://microsoft.com/devicelogin";
/** Segments of the path that serves the page, in a redirect address. */
const PAGE_PATH = /^(?:\/[A-Za-z0-9._~-]+)*$/;

interface SignIn {
    id: string;
    channelId: string;
    installation: string;
    settingsRevision: number;
    flow: EmailSignInFlow;
    /** Ends the requests and the polls of the sign-in, and its loopback listener. */
    abort: AbortController;
    /** When the sign-in ends, and with it the wait of its check for places. */
    deadlineMs: number;
    timer: ReturnType<typeof setTimeout>;
    isChecking: boolean;
    device?: EmailDeviceCode;
    redirect?: Redirect;
}

/** A sign-in by redirect: what its callback must bring, and what its code is exchanged with. */
interface Redirect {
    /** `null` once a callback used it. */
    state: string | null;
    session: string;
    verifier: string;
    redirectUri: string;
    authorizationUrl: string;
}

/** Where a sign-in by redirect starts: the request's `Origin`, the page's path, the session. */
export interface RedirectStart {
    origin: unknown;
    path: string;
    /** The session of the request, `null` without one. */
    session: string | null;
}

/** What the provider's redirect brings to the callback, and the session of its request. */
export interface RedirectCallback {
    state?: string;
    code?: string;
    error?: string;
    session: string | null;
}

/** The tokens of an answer, checked. */
interface ArrivedTokens {
    accessToken: string;
    refreshToken: string;
    accessTokenExpiresAt: number;
}

const signIns = new Map<string, SignIn>();
const failures = new Map<string, { failure: EmailSignInFailure; smtpStatus?: string }>();
let starts: { at: number; channelId: string }[] = [];
let isSubscribed = false;

/** The sign-in of a channel: in progress, failed in this process, signed in, or none. */
export function getSignInState(channelId: string): NotificationEmailOAuthState {
    const pending = signIns.get(channelId);
    if (pending) {
        return {
            status: "pending",
            flow: pending.flow,
            isChecking: pending.isChecking,
            ...(pending.device ? { device: pending.device } : {}),
            ...(pending.redirect ? { authorizationUrl: pending.redirect.authorizationUrl } : {})
        };
    }
    const failed = failures.get(channelId);
    if (failed) {
        return { status: "failed", ...failed };
    }
    const entry = getEmailEntry(channelId);
    const tokens = entry && entry !== "unknown" && entry.signIn.method === "oauth2"
        ? entry.signIn.tokens
        : undefined;
    return tokens && !tokens.isRefused
        ? { status: "signed-in", signedInAt: tokens.signedInAt }
        : { status: "none" };
}

/**
 * Starts a sign-in of a channel with its stored OAuth settings, in place of the one in progress:
 * the loopback flow in the window of the desktop app, and elsewhere the device flow of Microsoft
 * or the redirect of Google to the server's callback.
 *
 * @param isDesktopWindow whether the request comes from the desktop's own window.
 * @param redirect where a sign-in by redirect starts.
 * @throws NotificationError `not-found` without an entry; `invalid-input` for an entry without
 *         OAuth, one whose mail server is not its provider's, or a redirect without a session or
 *         an `http` or `https` origin; `rate-limit` past the starts or the sign-ins in progress;
 *         the code of the keyring.
 */
export async function startSignIn(
    channelId: string,
    isDesktopWindow: boolean,
    redirect: RedirectStart | null = null
): Promise<NotificationEmailOAuthState> {
    subscribe();
    const entry = getEmailEntry(channelId);
    if (entry === "unknown" || !getEmailLimits().isLoaded()) {
        throw new NotificationError(getKeyringCode());
    }
    if (!entry) {
        throw new NotificationError("not-found");
    }
    const { signIn } = entry;
    if (signIn.method !== "oauth2" || !isAllowedCombination(toDestinationSettings(entry), [])) {
        throw new NotificationError("invalid-input");
    }
    const loopback = isDesktopWindow ? getLoopbackFlow() : null;
    const flow = loopback ? "loopback" : signIn.provider === "microsoft" ? "device" : "redirect";
    const pendingRedirect = flow === "redirect" ? createRedirect(signIn, redirect) : undefined;
    if (pendingRedirect === null) {
        throw new NotificationError("invalid-input");
    }
    takeStart(channelId);

    cancelSignIn(channelId);
    failures.delete(channelId);
    const pending: SignIn = {
        id: utils.randomString(16),
        channelId,
        installation: getKeyring().getStatus().installation,
        settingsRevision: entry.settingsRevision,
        flow,
        abort: new AbortController(),
        deadlineMs: Date.now() + SIGN_IN_TIMEOUT_MS,
        timer: setTimeout(() => fail(pending, "expired"), SIGN_IN_TIMEOUT_MS),
        isChecking: false,
        redirect: pendingRedirect
    };
    signIns.set(channelId, pending);
    if (loopback) {
        void runLoopback(pending, signIn, loopback);
    } else if (flow === "device") {
        await startDevice(pending, signIn);
    }
    return getSignInState(channelId);
}

/**
 * The path of the page that `{ path? }`, the body of a start, names: `""` without one.
 *
 * @throws NotificationError `invalid-input` for another field, or a path outside the grammar:
 *         segments of letters, digits, `.`, `_`, `~` and `-`, none of them `.` or `..`, and 200
 *         characters at most.
 */
export function parseStartPath(body: unknown): string {
    if (body === undefined) {
        return "";
    }
    if (typeof body !== "object" || body === null || Array.isArray(body)) {
        throw new NotificationError("invalid-input");
    }
    const { path = "", ...rest } = body as Record<string, unknown>;
    if (Object.keys(rest).length > 0 || typeof path !== "string"
        || path.length > EMAIL_REDIRECT_PATH_MAX_LENGTH || !PAGE_PATH.test(path)
        || path.split("/").some((segment) => segment === "." || segment === "..")) {
        throw new NotificationError("invalid-input");
    }
    return path;
}

/**
 * The redirect address of a sign-in that a request of `origin` starts from a page under `path`,
 * or `null` for an origin that is not an `http` or `https` one.
 */
export function getRedirectUri(origin: unknown, path: string): string | null {
    if (typeof origin !== "string") {
        return null;
    }
    let url: URL;
    try {
        url = new URL(origin);
    } catch {
        return null;
    }
    const isOrigin = (url.protocol === "https:" || url.protocol === "http:")
        && url.origin === origin;
    return isOrigin ? `${origin}${path}${EMAIL_OAUTH_CALLBACK_PATH}` : null;
}

/**
 * Completes a sign-in by redirect: takes the sign-in by its `state`, once and for the session
 * that started it, and exchanges the code. A callback of another session, of a used `state` or of
 * no sign-in in progress changes nothing.
 */
export async function completeRedirect({ state, code, error, session }: RedirectCallback) {
    const taken = state && session ? takeRedirect(state, session) : undefined;
    if (!taken || !checkCurrent(taken.pending)) {
        return;
    }
    const { pending, redirect } = taken;
    if (error !== undefined || code === undefined) {
        fail(pending, error === "access_denied" ? "declined" : "exchange");
        return;
    }
    const { signIn } = getEmailEntry(pending.channelId) as EmailEntry;
    let answer: TokenResponse;
    try {
        answer = await oauth.exchangeCodeForToken(getProviderConfig(signIn as EmailOAuthSignIn),
            { code, verifier: redirect.verifier, redirectUri: redirect.redirectUri },
            getTokenRequestOptions(pending.abort.signal));
    } catch (e) {
        fail(pending, toFailure(e));
        return;
    }
    await complete(pending, answer);
}

/** Cancels the sign-in in progress of a channel. Its check, if begun, runs to its end. */
export function cancelSignIn(channelId: string) {
    const pending = signIns.get(channelId);
    if (pending) {
        end(pending);
    }
}

/** Forgets the failure of the last sign-in of a channel, as a change of its settings does. */
export function clearSignInFailure(channelId: string) {
    failures.delete(channelId);
}

/**
 * Signs a channel out: cancels a pending sign-in and drops the tokens. Nothing is sent to the
 * provider, since a revocation at Google ends every grant of the user's project.
 *
 * @throws NotificationError `not-found` without an OAuth entry, and the code of the keyring.
 */
export async function signOut(channelId: string) {
    cancelSignIn(channelId);
    failures.delete(channelId);
    const entry = getEmailEntry(channelId);
    if (entry === "unknown") {
        throw new NotificationError(getKeyringCode());
    }
    if (entry?.signIn.method !== "oauth2") {
        throw new NotificationError("not-found");
    }
    await updateItem(channelId, EMAIL_TYPE, (current) => {
        const stored = toEntry(current);
        if (stored?.signIn.method !== "oauth2" || !stored.signIn.tokens) {
            return null;
        }
        const signIn = { ...stored.signIn, tokens: undefined };
        return toStoredEntry({ ...stored, signIn, isAccepted: undefined });
    });
    forgetTokens(channelId);
    notifyAddressChanged(channelId);
}

/** Cancels every sign-in and forgets every failure and start, as a new process would. */
export function resetSignIns() {
    for (const pending of [ ...signIns.values() ]) {
        end(pending);
    }
    failures.clear();
    starts = [];
}

/** A restore or a reset of the keyring starts another installation, which cancels every sign-in. */
function subscribe() {
    if (isSubscribed) {
        return;
    }
    isSubscribed = true;
    eventService.subscribe(
        [ eventService.DB_INITIALIZED, eventService.KEYRING_INSTALLATION_CHANGED ],
        () => {
            for (const pending of [ ...signIns.values() ]) {
                end(pending);
            }
        });
}

/**
 * Counts the start of a sign-in: five in ten minutes per channel and ten for the instance, and
 * five sign-ins in progress in the process.
 *
 * @throws NotificationError `rate-limit`.
 */
function takeStart(channelId: string) {
    const now = Date.now();
    starts = starts.filter((start) => start.at > now - STARTS_WINDOW_MS);
    const others = signIns.size - (signIns.has(channelId) ? 1 : 0);
    if (starts.length >= STARTS_PER_INSTANCE || others >= MAX_SIGN_INS
        || starts.filter((start) => start.channelId === channelId).length >= STARTS_PER_CHANNEL) {
        throw new NotificationError("rate-limit");
    }
    starts.push({ at: now, channelId });
}

/**
 * A sign-in by redirect, with its `state`, its PKCE verifier and the provider's page, or `null`
 * for a start without a session or a valid origin.
 */
function createRedirect(signIn: EmailOAuthSignIn, start: RedirectStart | null): Redirect | null {
    if (!start?.session) {
        return null;
    }
    const redirectUri = getRedirectUri(start.origin, start.path);
    if (!redirectUri) {
        return null;
    }
    const state = oauth.generateState();
    const { verifier, challenge } = oauth.generatePkce();
    const authorizationUrl = oauth.buildAuthorizationUrl(getProviderConfig(signIn),
        { redirectUri, state, challenge });
    return { state, session: start.session, verifier, redirectUri, authorizationUrl };
}

/** Takes the sign-in of a `state` for the session that started it, and uses up the `state`. */
function takeRedirect(state: string, session: string) {
    for (const pending of signIns.values()) {
        const { redirect } = pending;
        if (redirect?.state === state && redirect.session === session) {
            redirect.state = null;
            return { pending, redirect };
        }
    }
    return undefined;
}

async function runLoopback(pending: SignIn, signIn: EmailOAuthSignIn, loopback: LoopbackFlow) {
    let answer: TokenResponse;
    try {
        answer = await loopback(getProviderConfig(signIn), {
            redirectHost: getLoopbackHost(signIn.provider),
            signal: pending.abort.signal,
            request: getTokenRequestOptions(pending.abort.signal)
        });
    } catch (e) {
        fail(pending, toFailure(e));
        return;
    }
    await complete(pending, answer);
}

/** Asks for a device code, keeps what passes the checks of the dialog, and polls for the tokens. */
async function startDevice(pending: SignIn, signIn: EmailOAuthSignIn) {
    const config = getProviderConfig(signIn);
    let device: DeviceCodeResponse;
    try {
        device = await oauth.requestDeviceCode(config,
            getTokenRequestOptions(pending.abort.signal));
    } catch (e) {
        fail(pending, toFailure(e));
        return;
    }
    if (!checkCurrent(pending)) {
        return;
    }
    const userCode = typeof device.user_code === "string" && USER_CODE.test(device.user_code)
        ? device.user_code
        : null;
    if (!userCode || typeof device.device_code !== "string") {
        fail(pending, "exchange");
        return;
    }
    const lifetimeMs = Math.min(toSeconds(device.expires_in, DEVICE_TIMEOUT_MS / SECOND) * SECOND,
        DEVICE_TIMEOUT_MS);
    pending.deadlineMs = Date.now() + lifetimeMs;
    clearTimeout(pending.timer);
    pending.timer = setTimeout(() => fail(pending, "expired"), lifetimeMs);
    pending.device = {
        verificationUri: toDeviceUri(device.verification_uri),
        userCode,
        expiresAt: dateUtils.utcDateTimeStr(new Date(pending.deadlineMs))
    };
    void pollDevice(pending, config, device.device_code,
        toSeconds(device.interval, DEVICE_INTERVAL_S));
}

/**
 * Polls for the tokens of a device code at the interval of the provider, five seconds longer
 * after each `slow_down`. Stops at an OAuth error, and polls on after a request that failed.
 */
async function pollDevice(
    pending: SignIn,
    config: OAuthProviderConfig,
    deviceCode: string,
    intervalS: number
) {
    let waitS = intervalS;
    for (;;) {
        await sleep(waitS * SECOND, pending.abort.signal);
        if (!checkCurrent(pending)) {
            return;
        }
        let answer: TokenResponse;
        try {
            const result = await oauth.pollDeviceToken(config, deviceCode,
                getTokenRequestOptions(pending.abort.signal));
            if (result.status === "pending") {
                if (result.error) {
                    fail(pending, "exchange");
                    return;
                }
                waitS += result.slowDown ? DEVICE_INTERVAL_S : 0;
                continue;
            }
            answer = result.tokens;
        } catch (e) {
            fail(pending, toFailure(e));
            return;
        }
        await complete(pending, answer);
        return;
    }
}

/**
 * Takes the tokens of a sign-in: checks the answer, checks the token with the mail server, and
 * writes the tokens under a new grant while the sign-in is still current.
 */
async function complete(pending: SignIn, answer: TokenResponse) {
    if (!checkCurrent(pending)) {
        return;
    }
    const tokens = checkAnswer(answer);
    if (typeof tokens === "string") {
        fail(pending, tokens);
        return;
    }
    clearTimeout(pending.timer);
    pending.isChecking = true;
    const entry = getEmailEntry(pending.channelId) as EmailEntry;
    const grantId = utils.randomString(16);
    const { checkSignInToken } = await import("./email_channel.js");
    const outcome = await checkSignInToken(pending.channelId, entry,
        { accessToken: tokens.accessToken, grantId }, pending.deadlineMs);
    if (!checkCurrent(pending)) {
        return;
    }
    if (outcome === null) {
        fail(pending, "limit");
        return;
    }
    if (outcome.error) {
        if (outcome.signIn === "refused") {
            fail(pending, "account", outcome.error.details.smtpStatus);
        } else {
            fail(pending, "unverified");
        }
        return;
    }
    await writeTokens(pending, tokens, grantId);
}

/** Writes the tokens of a sign-in whose check the mail server accepted, while it is current. */
async function writeTokens(pending: SignIn, tokens: ArrivedTokens, grantId: string) {
    let isWritten: boolean;
    try {
        isWritten = await updateItem(pending.channelId, EMAIL_TYPE, (current, installation) => {
            const stored = toEntry(current);
            if (!isCurrent(pending) || stored?.signIn.method !== "oauth2"
                || installation !== pending.installation
                || stored.settingsRevision !== pending.settingsRevision) {
                return null;
            }
            const now = dateUtils.utcNowDateTime();
            return toStoredEntry({
                ...stored,
                signIn: {
                    ...stored.signIn,
                    tokens: { grantId, ...tokens, signedInAt: now, refreshedAt: now }
                },
                // The check of the sign-in was accepted.
                isAccepted: true
            });
        });
    } catch {
        fail(pending, "keyring");
        return;
    }
    if (!isWritten) {
        return;
    }
    end(pending);
    forgetTokens(pending.channelId);
    notifyAddressChanged(pending.channelId);
}

/**
 * The tokens of an answer: an access token, a refresh token and a lifetime, each token within its
 * size, or the failure of the sign-in.
 */
function checkAnswer(answer: TokenResponse): ArrivedTokens | EmailSignInFailure {
    const { access_token: accessToken, refresh_token: refreshToken, expires_in: lifetime } = answer;
    if (typeof refreshToken !== "string" || !refreshToken) {
        return "no-refresh-token";
    }
    if (typeof lifetime !== "number" || !(lifetime > 0)
        || !isTokenSize(accessToken, refreshToken)) {
        return "exchange";
    }
    return { accessToken, refreshToken, accessTokenExpiresAt: Date.now() + lifetime * SECOND };
}

/** Ends a sign-in that is no longer current, with no failure. Returns whether it is current. */
function checkCurrent(pending: SignIn) {
    const isCurrentNow = isCurrent(pending);
    if (!isCurrentNow) {
        end(pending);
    }
    return isCurrentNow;
}

/** Whether a sign-in is the pending one of its channel, for the settings that it started with. */
function isCurrent(pending: SignIn) {
    if (signIns.get(pending.channelId) !== pending) {
        return false;
    }
    const entry = getEmailEntry(pending.channelId);
    return !!entry && entry !== "unknown" && entry.signIn.method === "oauth2"
        && entry.settingsRevision === pending.settingsRevision
        && getKeyring().getStatus().installation === pending.installation;
}

/** Ends a sign-in with a failure, or with none for one that was cancelled. */
function fail(pending: SignIn, failure: EmailSignInFailure | null, smtpStatus?: string) {
    if (signIns.get(pending.channelId) !== pending) {
        return;
    }
    end(pending);
    if (failure) {
        failures.set(pending.channelId, smtpStatus ? { failure, smtpStatus } : { failure });
    }
}

/** Removes a sign-in, its timer, and its requests and listener. */
function end(pending: SignIn) {
    clearTimeout(pending.timer);
    pending.abort.abort();
    if (signIns.get(pending.channelId) === pending) {
        signIns.delete(pending.channelId);
    }
}

/** The failure of a flow that ended without tokens, `null` for one that was cancelled. */
function toFailure(error: unknown): EmailSignInFailure | null {
    if (error instanceof LoopbackError) {
        return error.code === "cancelled" ? null : error.code;
    }
    if (!(error instanceof OAuthError)) {
        return "exchange";
    }
    switch (error.code) {
        case "aborted":
            return null;
        case "network":
        case "declined":
        case "expired":
            return error.code;
        default:
            return "exchange";
    }
}

/** The address of a device code: an `https` one of the provider's hosts, or the constant one. */
function toDeviceUri(value: unknown): string {
    if (typeof value !== "string") {
        return DEVICE_URI;
    }
    try {
        const url = new URL(value);
        const isListed = url.protocol === "https:" && DEVICE_HOSTS.includes(url.hostname)
            && !url.username && !url.password && !url.port;
        return isListed ? url.href : DEVICE_URI;
    } catch {
        return DEVICE_URI;
    }
}

/** A number of seconds of an answer, or `fallback` for one that is not a positive number. */
function toSeconds(value: unknown, fallback: number) {
    return typeof value === "number" && value > 0 ? value : fallback;
}

/** Waits `ms`, or until `signal` aborts. */
function sleep(ms: number, signal: AbortSignal) {
    return new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, ms);
        signal.addEventListener("abort", () => {
            clearTimeout(timer);
            resolve();
        }, { once: true });
    });
}
