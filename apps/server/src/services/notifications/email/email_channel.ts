/**
 * @module
 *
 * The email channel type: a plain text mail of each forwarded notification, over SMTP through
 * nodemailer, under the connection policy and the limits of the instance. An attempt counts from
 * its handoff, once its own socket is connected and before nodemailer has it.
 */
import type {
    NotificationChannelConfig,
    NotificationEmailCheckResponse
} from "@triliumnext/commons";
import { events as eventService, getKeyring } from "@triliumnext/core";
import {
    hashTemplate
} from "@triliumnext/core/src/services/notifications/channels/body_template.js";
import {
    ATTEMPT_TIMEOUT_MS,
    isForwardingInstance
} from "@triliumnext/core/src/services/notifications/channels/forwarder.js";
import { getRecords } from "@triliumnext/core/src/services/notifications/channels/records.js";
import {
    notifyAddressChanged
} from "@triliumnext/core/src/services/notifications/channels/registry.js";
import {
    ChannelSendError,
    type ChannelSendRequest,
    type NotificationChannelType
} from "@triliumnext/core/src/services/notifications/channels/types.js";
import { NotificationError } from "@triliumnext/core/src/services/notifications/model.js";
import { t } from "i18next";
import type net from "net";

import { forgetItem, isReadable, updateItem } from "../channel_secrets.js";
import {
    type Credentials,
    getAccountKey,
    getEmailLimits,
    HOLDS_LIMIT_MS,
    LimitRefusal,
    type Session,
    type SessionEffects,
    type SessionKind,
    type SignInRequest,
    type SignInSettlement,
    watchHolds
} from "./email_limits.js";
import {
    EMAIL_TYPE,
    type EmailEntry,
    getEmailEntry,
    getGrantId,
    getKeyringCode,
    getRelays,
    getSignInUser,
    isNetworkAllowed,
    toDestinationSettings,
    toEntry,
    toStoredEntry
} from "./email_settings.js";
import { buildMail, type MailContent } from "./message.js";
import {
    forgetTokens,
    getAccessToken,
    renewAccessToken,
    startKeepAlive
} from "./oauth_tokens.js";
import { getLocalRanges, isAllowedCombination } from "./policy.js";
import {
    connect,
    sendMail,
    type SmtpDestination,
    type SmtpOutcome,
    type SmtpSignIn,
    verify
} from "./smtp_client.js";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
/** An attempt and a test wait this long at most for the write of their counts. */
const COUNTS_WAIT_MS = 5 * SECOND;
/** The time that an attempt needs left at its handoff, for its whole SMTP session. */
const SESSION_MIN_MS = 15 * SECOND;
/** A check takes this long at most, from the resolution to the end of its sign-in. */
const CHECK_TIMEOUT_MS = 30 * SECOND;
/** A read of the counts that fails while the keyring is open is tried again after this time. */
const LOAD_RETRY_MS = MINUTE;
/** The check of the token of a sign-in tries again for its places after this time. */
const ROOM_RETRY_MS = 2 * SECOND;

export const emailChannelType: NotificationChannelType = {
    type: EMAIL_TYPE,
    get title() {
        return t("notifications.channel-type-email");
    },
    icon: "bx bx-envelope",
    reportsHandoff: true,
    isAvailable: () => true,
    checkConfig,
    getAddressState(channelId) {
        if (!isForwardingInstance()) {
            return null;
        }
        const entry = getEmailEntry(channelId);
        if (entry === "unknown" || !getEmailLimits().isLoaded()) {
            return "unknown";
        }
        return entry && {
            configurationId: entry.configurationId,
            templateHash: hashTemplate(undefined),
            changedAt: entry.changedAt
        };
    },
    send,
    forget(channelId) {
        void forgetItem(channelId, EMAIL_TYPE);
        forgetTokens(channelId);
        void import("./oauth_sign_in.js").then(({ cancelSignIn }) => cancelSignIn(channelId));
    },
    getProblem(channelId) {
        const entry = getEmailEntry(channelId);
        if (!entry || entry === "unknown") {
            return null;
        }
        if (!isAllowedCombination(toDestinationSettings(entry), getRelays())) {
            return "refused-destination";
        }
        if (!isSignedIn(entry)) {
            return "auth";
        }
        const signIn = toSignInRequest(channelId, entry);
        return signIn && getEmailLimits().isStopped(signIn.account) ? "auth" : null;
    }
};

let loadRetry: ReturnType<typeof setTimeout> | null = null;
let isSubscribed = false;

/**
 * Reads the counts of the limits once in the process, then carries out the flag-clears that they
 * hold and wakes the email channels. A database that opens later and a new installation of the
 * keyring read them again where the first read failed. Starts the keep-alive of the sign-ins.
 */
export async function startEmailChannels() {
    if (!isSubscribed) {
        isSubscribed = true;
        eventService.subscribe(
            [ eventService.DB_INITIALIZED, eventService.KEYRING_INSTALLATION_CHANGED ],
            () => void loadLimits());
    }
    startKeepAlive();
    await loadLimits();
}

/**
 * Connects and signs in with the stored settings of a channel, and sends nothing. The check runs
 * to the answer of the mail server or to its deadline, also when its request closes.
 *
 * @throws NotificationError `not-found` for a channel without an entry, `rate-limit` where the
 *         limits leave no room or the counts cannot be written, and the code of the keyring.
 */
export async function checkEmailChannel(
    channelId: string
): Promise<NotificationEmailCheckResponse> {
    const entry = getEmailEntry(channelId);
    if (entry === "unknown" || !getEmailLimits().isLoaded()) {
        throw new NotificationError(getKeyringCode());
    }
    if (!entry) {
        throw new NotificationError("not-found");
    }
    if (!isSignedIn(entry)) {
        return { code: "auth" };
    }
    let run: SessionRun;
    try {
        run = new SessionRun(channelId, entry, "check");
    } catch (e) {
        return toCheckRefusal(e);
    }
    if (!await run.confirm(null)) {
        throw new NotificationError("rate-limit");
    }

    const outcome = await runCheck(run, entry, null);
    if (outcome.error) {
        return toCheckAnswer(outcome.error);
    }
    notifyAddressChanged(channelId);
    return { code: "ok" };
}

/**
 * Signs in once with the token of a sign-in that just arrived, and sends nothing: the check of
 * the tokens before they are kept. They are new credentials, so the check takes a place among
 * the refused sign-ins; it waits for its places until `waitUntilMs`, and runs to the answer of
 * the mail server or its deadline, whatever happens to the sign-in meanwhile.
 *
 * @returns the outcome, or `null` when the limits left no room in time.
 */
export async function checkSignInToken(
    channelId: string,
    entry: EmailEntry,
    token: { accessToken: string; grantId: string },
    waitUntilMs: number
): Promise<SmtpOutcome | null> {
    // An OAuth entry always has a sign-in request.
    const stored = toSignInRequest(channelId, entry) as SignInRequest;
    const signIn: SignInRequest = {
        ...stored,
        credentials: { ...stored.credentials, grantId: token.grantId },
        isAccepted: false
    };
    // A user who signs in again need not wait for the stop of the account.
    getEmailLimits().allowTry(signIn.account);
    let run: SessionRun | null;
    try {
        run = await reserveUntil(() => new SessionRun(channelId, entry, "sign-in", signIn),
            waitUntilMs);
    } catch (e) {
        return { error: e as ChannelSendError, signIn: "before" };
    }
    if (!run || !await run.confirm(null)) {
        return null;
    }
    return runCheck(run, entry, { token: token.accessToken, isRefreshed: true });
}

/**
 * Takes the places of a session, and tries again every two seconds while the limits hold it back.
 *
 * @returns `null` when no room came before `untilMs`.
 */
async function reserveUntil(reserve: () => SessionRun, untilMs: number) {
    for (;;) {
        try {
            return reserve();
        } catch (e) {
            if (!(e instanceof LimitRefusal)) {
                throw e;
            }
            if (Date.now() + ROOM_RETRY_MS > untilMs) {
                return null;
            }
        }
        await new Promise((resolve) => setTimeout(resolve, ROOM_RETRY_MS));
    }
}

/**
 * Makes one attempt. The entry is read before the first `await`, so that a change of the settings
 * after the call cannot reach the mail.
 *
 * @throws ChannelSendError with the code of the failure, deferred for one that did not try to
 *         hand the mail over; ChannelHandoffRefusal when the forwarder refused the handoff.
 */
async function send({ channelId, payload, delivery }: ChannelSendRequest): Promise<void> {
    const deadlineMs = Date.now() + ATTEMPT_TIMEOUT_MS;
    const entry = getEmailEntry(channelId);
    if (!entry || entry === "unknown") {
        throw new ChannelSendError("secret");
    }
    if (!isSignedIn(entry)) {
        // A sign-in ends the hold of the channel.
        throw new ChannelSendError("auth", { isDeferred: true, retryAfterMs: HOUR });
    }
    const { messageIdDomain, messageIdKey } = entry;
    const mail = buildMail({ ...entry.message, messageIdDomain, messageIdKey }, payload, {
        bodies: {
            withDescription: t("notifications.email-body", { skipInterpolation: true }),
            withoutDescription: t("notifications.email-body-without-description",
                { skipInterpolation: true })
        },
        date: new Date(),
        offsetMinutes: getOffsetMinutes(payload.raisedAt)
    });
    let run: SessionRun;
    try {
        run = new SessionRun(channelId, entry, delivery.isTest ? "test" : "send");
    } catch (e) {
        throw toDeferral(e);
    }
    run.deadlineMs = deadlineMs;

    let outcome: SmtpOutcome;
    try {
        outcome = await handOver(run, mail, {
            signal: delivery.signal,
            deadlineMs,
            startHandoff: () => delivery.startHandoff()
        });
    } catch (e) {
        run.end(null);
        throw e;
    }
    // An abort well before the deadline is the forwarder's `stop()`, a crash for the attempt.
    const isStopped = delivery.signal.aborted && Date.now() < deadlineMs - SECOND;
    const effects = run.end(outcome, isStopped);
    if (outcome.error) {
        throw withHold(outcome.error, effects);
    }
}

/**
 * Connects once the counts are written and the access token is had, and hands the socket to
 * nodemailer once the forwarder allows the handoff.
 */
async function handOver(
    run: SessionRun,
    mail: MailContent,
    attempt: { signal: AbortSignal; deadlineMs: number; startHandoff(): void }
): Promise<SmtpOutcome> {
    if (!await run.confirm(COUNTS_WAIT_MS)) {
        throw new ChannelSendError("limit", { isDeferred: true, retryAfterMs: MINUTE });
    }
    const signIn = await run.getSmtpSignIn(attempt.signal);
    const socket = await connect(run.destination, attempt.signal);
    try {
        // A page that delayed the attempt must not place its deadline between a sign-in and the
        // refusal of the mail server.
        if (attempt.deadlineMs - Date.now() < SESSION_MIN_MS) {
            throw new ChannelSendError("limit", { isDeferred: true, retryAfterMs: MINUTE });
        }
        attempt.startHandoff();
    } catch (e) {
        socket.destroy();
        throw e;
    }
    run.session.markHandedOff();
    return await sendMail(socket, run.entry.server, signIn, mail, attempt.signal);
}

/**
 * Signs in over a connection of a check, and sends nothing. The 30 seconds of the check begin at
 * the resolution of the host.
 *
 * @param token the access token of a sign-in that just arrived; the stored one otherwise.
 */
async function runCheck(
    run: SessionRun,
    entry: EmailEntry,
    token: { token: string; isRefreshed: boolean } | null
): Promise<SmtpOutcome> {
    // A check has no request that ends it.
    const signal = new AbortController().signal;
    let signIn: SmtpSignIn | null;
    let socket: net.Socket;
    try {
        signIn = await run.getSmtpSignIn(signal, token);
        run.deadlineMs = Date.now() + CHECK_TIMEOUT_MS;
        socket = await connect(run.destination, signal);
    } catch (e) {
        run.end(null);
        return { error: e as ChannelSendError, signIn: "before" };
    }
    const outcome = await verify(socket, entry.server, signIn, run.deadlineMs);
    run.end(outcome);
    return outcome;
}

/** The places of one attempt, test or check, from their reservation to the end of the session. */
class SessionRun {

    readonly destination: SmtpDestination;
    readonly session: Session;
    /** The deadline of the session, which a second sign-in must leave 15 seconds before. */
    deadlineMs = Date.now() + ATTEMPT_TIMEOUT_MS;
    private readonly signIn: SignInRequest | null;
    private holds: ReturnType<typeof watchHolds> | null;
    /** What a refusal settled before the end of the session. */
    private renewalEffects: SessionEffects = {};

    /**
     * @param signIn the sign-in that the session takes its places for: that of the entry by
     *        default.
     * @throws ChannelSendError `refused-destination` for a sign-in that does not go with the mail
     *         server; LimitRefusal when the limits hold the session back.
     */
    constructor(
        private readonly channelId: string,
        readonly entry: EmailEntry,
        kind: SessionKind,
        signIn: SignInRequest | null = toSignInRequest(channelId, entry)
    ) {
        const settings = toDestinationSettings(entry);
        const relays = getRelays();
        if (!isAllowedCombination(settings, relays)) {
            throw new ChannelSendError("refused-destination");
        }
        this.destination = {
            server: entry.server,
            localRanges: getLocalRanges(settings, { isNetworkAllowed: isNetworkAllowed(), relays })
        };
        this.signIn = signIn;
        this.session = getEmailLimits().reserve(channelId, kind, signIn);
        // From the write of the sign-in to its end.
        this.holds = signIn ? watchHolds() : null;
    }

    /** Waits for the write of the counts; a failure ends the session as if it never began. */
    async confirm(timeoutMs: number | null) {
        const isConfirmed = await this.session.confirm(timeoutMs);
        if (!isConfirmed) {
            this.holds?.stop();
        }
        return isConfirmed;
    }

    /**
     * The sign-in of the session: a password, or an access token, which the stored one is while it
     * is valid for another minute.
     *
     * @param token an access token that the caller has already.
     * @throws ChannelSendError when no access token can be had.
     */
    async getSmtpSignIn(
        signal: AbortSignal,
        token: { token: string; isRefreshed: boolean } | null = null
    ): Promise<SmtpSignIn | null> {
        const { signIn } = this.entry;
        if (signIn.method === "none") {
            return null;
        }
        if (signIn.method === "password") {
            return { method: "password", user: signIn.user, password: signIn.password };
        }
        const access = token ?? await getAccessToken(this.channelId, this.entry, signal);
        return {
            method: "oauth2",
            user: signIn.user,
            accessToken: access.token,
            renew: () => this.renew(access.isRefreshed, signal)
        };
    }

    /**
     * Ends the session: settles its sign-in by how it ended, then writes what the settlement
     * changed of the entry.
     *
     * @param outcome `null` for a session that ended before its sign-in.
     * @param isCut whether `stop()` aborted it, which counts as a restart does.
     */
    end(outcome: SmtpOutcome | null, isCut = false): SessionEffects {
        const holdsMs = this.holds?.stop() ?? 0;
        const settlement = this.signIn
            ? toSettlement(outcome?.signIn ?? "before", holdsMs, isCut)
            : null;
        // The flag-clear of a refusal that the provision callback settled is written already.
        const effects = {
            stoppedUntil: this.renewalEffects.stoppedUntil,
            ...this.session.end(settlement)
        };
        const credentials = this.signIn?.credentials;
        if (credentials && settlement === "accepted" && !this.entry.isAccepted
            && !getEmailLimits().hasFlagClear(credentials)) {
            void writeAccepted(credentials, true);
        }
        if (effects.flagClear) {
            void clearFlag(effects.flagClear);
        }
        return effects;
    }

    /**
     * The provision callback: the mail server refused the token of this session. Settles that
     * refusal, and gives a refreshed token once, unless the refused one was just obtained, so that
     * no token crosses a connection twice. The second sign-in takes a place among the refused
     * sign-ins and is written before the token goes out.
     *
     * @throws when no token follows: the session ends with the refusal.
     */
    private async renew(isJustObtained: boolean, signal: AbortSignal): Promise<string> {
        this.holds?.stop();
        this.holds = null;
        this.renewalEffects = this.session.settleSignIn("refused");
        if (this.renewalEffects.flagClear) {
            void clearFlag(this.renewalEffects.flagClear);
        }
        if (isJustObtained) {
            throw new Error("The token was just obtained.");
        }
        const { token } = await renewAccessToken(this.channelId, this.entry, signal);
        // An OAuth sign-in always has a sign-in request.
        this.session.beginSignIn(this.signIn as SignInRequest);
        this.holds = watchHolds();
        if (!await this.session.confirmSignIn(COUNTS_WAIT_MS)) {
            throw new Error("The counts were not written.");
        }
        if (this.deadlineMs - Date.now() < SESSION_MIN_MS) {
            this.session.settleSignIn("returned");
            throw new Error("Too little of the session is left.");
        }
        return token;
    }

}

/**
 * How the limits settle a sign-in. An end without an answer counts as cut short when the
 * forwarder stopped, or when holds of the process of over five seconds in all came before it, since
 * they can let silence or a deadline come due before a refusal is read.
 */
function toSettlement(
    end: SmtpOutcome["signIn"],
    holdsMs: number,
    isCut: boolean
): SignInSettlement {
    if (end === "accepted" || end === "refused") {
        return end;
    }
    if (end === "unanswered" && (isCut || holdsMs > HOLDS_LIMIT_MS)) {
        return "cut";
    }
    return "returned";
}

/**
 * Reads the counts, carries out their flag-clears and wakes the email channels. A read that
 * fails while the keyring is open is tried again a minute later.
 */
async function loadLimits() {
    const limits = getEmailLimits();
    const wasLoaded = limits.isLoaded();
    if (!await limits.load()) {
        scheduleLoadRetry();
        return;
    }
    for (const flagClear of limits.getFlagClears()) {
        await clearFlag(flagClear);
    }
    if (!wasLoaded) {
        for (const { channelId, content } of getRecords("channel")) {
            if (content.type === EMAIL_TYPE && !content.isDeleted) {
                notifyAddressChanged(channelId);
            }
        }
    }
}

function scheduleLoadRetry() {
    if (getKeyring().getStatus().state === "locked" || loadRetry !== null) {
        return;
    }
    loadRetry = setTimeout(() => {
        loadRetry = null;
        void loadLimits();
    }, LOAD_RETRY_MS);
}

/**
 * Writes `isAccepted` of an entry, while the entry still has the credentials that a session
 * read. A write that the keyring refuses is dropped: the flag spares a place, nothing more.
 */
async function writeAccepted(credentials: Credentials, isAccepted: boolean) {
    try {
        return await updateItem(credentials.channelId, EMAIL_TYPE, (current, installation) => {
            const entry = toEntry(current);
            if (!entry || !!entry.isAccepted === isAccepted
                || installation !== credentials.installation
                || entry.settingsRevision !== credentials.settingsRevision
                || getGrantId(entry) !== credentials.grantId) {
                return null;
            }
            return toStoredEntry({ ...entry, isAccepted: isAccepted || undefined });
        });
    } catch {
        return null;
    }
}

/**
 * Carries out a flag-clear: clears `isAccepted` of its entry, and retires it once that is
 * written, or once the entry has other credentials. One that the keyring refuses stays for a
 * later read of the counts.
 */
async function clearFlag(credentials: Credentials) {
    const limits = getEmailLimits();
    if (getKeyring().getStatus().installation === credentials.installation) {
        if (!isReadable() || await writeAccepted(credentials, false) === null) {
            return;
        }
    }
    limits.retireFlagClear(credentials);
}

/** Checks the configuration that syncs: always `{}`, the settings stay in the keyring. */
function checkConfig(value: unknown): NotificationChannelConfig {
    if (value === undefined || (typeof value === "object" && value !== null
        && !Array.isArray(value) && Object.keys(value).length === 0)) {
        return {};
    }
    throw new NotificationError("invalid-input");
}

/** Whether an entry can sign in: an OAuth one needs tokens that the provider did not refuse. */
function isSignedIn(entry: EmailEntry) {
    const { signIn } = entry;
    return signIn.method !== "oauth2" || (!!signIn.tokens && !signIn.tokens.isRefused);
}

function toSignInRequest(channelId: string, entry: EmailEntry): SignInRequest | null {
    const user = getSignInUser(entry.signIn);
    if (user === null) {
        return null;
    }
    return {
        account: getAccountKey(entry.server.host, user),
        credentials: toCredentials(channelId, entry),
        isAccepted: entry.isAccepted === true
    };
}

/** The credentials of an entry: its channel, installation, revision and grant. */
function toCredentials(channelId: string, entry: EmailEntry): Credentials {
    const installation = getKeyring().getStatus().installation;
    const grantId = getGrantId(entry);
    const { settingsRevision } = entry;
    return grantId === undefined
        ? { channelId, installation, settingsRevision }
        : { channelId, installation, settingsRevision, grantId };
}

/** The deferral of an attempt that the limits held back before its connection. */
function toDeferral(error: unknown) {
    if (error instanceof LimitRefusal) {
        return new ChannelSendError(error.reason === "stop" ? "auth" : "limit",
            { isDeferred: true, retryAfterMs: error.retryAfterMs });
    }
    return error;
}

/** After a refused sign-in, the channel waits until the stop of its account ends. */
function withHold(error: ChannelSendError, effects: SessionEffects) {
    if (effects.stoppedUntil === undefined) {
        return error;
    }
    return new ChannelSendError(error.code,
        { ...error.details, retryAfterMs: effects.stoppedUntil - Date.now() });
}

function toCheckRefusal(error: unknown): NotificationEmailCheckResponse {
    if (error instanceof LimitRefusal) {
        if (error.reason === "stop") {
            return { code: "auth" };
        }
        throw new NotificationError("rate-limit");
    }
    return toCheckAnswer(error as ChannelSendError);
}

function toCheckAnswer(error: ChannelSendError): NotificationEmailCheckResponse {
    const { smtpStatus } = error.details;
    return smtpStatus === undefined ? { code: error.code } : { code: error.code, smtpStatus };
}

/** The offset of the local time of this instance from UTC at a time, in minutes. */
function getOffsetMinutes(raisedAt: string) {
    return -new Date(Date.parse(raisedAt.replace(" ", "T"))).getTimezoneOffset();
}
