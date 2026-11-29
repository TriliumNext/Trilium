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
    getKeyringCode,
    getRelays,
    isNetworkAllowed,
    toEntry,
    toStoredEntry
} from "./email_settings.js";
import { buildMail, type MailContent } from "./message.js";
import { type DestinationSettings, getLocalRanges, isAllowedCombination } from "./policy.js";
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
/** An attempt and a test wait this long at most for the write of their counts. */
const COUNTS_WAIT_MS = 5 * SECOND;
/** The time that an attempt needs left at its handoff, for its whole SMTP session. */
const SESSION_MIN_MS = 15 * SECOND;
/** A check takes this long at most, from the resolution to the end of its sign-in. */
const CHECK_TIMEOUT_MS = 30 * SECOND;
/** A read of the counts that fails while the keyring is open is tried again after this time. */
const LOAD_RETRY_MS = MINUTE;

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
    },
    getProblem(channelId) {
        const entry = getEmailEntry(channelId);
        if (!entry || entry === "unknown") {
            return null;
        }
        if (!isAllowedCombination(toSettings(entry), getRelays())) {
            return "refused-destination";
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
 * keyring read them again where the first read failed.
 */
export async function startEmailChannels() {
    if (!isSubscribed) {
        isSubscribed = true;
        eventService.subscribe(
            [ eventService.DB_INITIALIZED, eventService.KEYRING_INSTALLATION_CHANGED ],
            () => void loadLimits());
    }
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
    let run: SessionRun;
    try {
        run = new SessionRun(channelId, entry, "check");
    } catch (e) {
        return toCheckRefusal(e);
    }
    if (!await run.confirm(null)) {
        throw new NotificationError("rate-limit");
    }

    const deadlineMs = Date.now() + CHECK_TIMEOUT_MS;
    let socket: net.Socket;
    try {
        socket = await connect(run.destination, new AbortController().signal);
    } catch (e) {
        run.end(null);
        return toCheckAnswer(e as ChannelSendError);
    }
    const outcome = await verify(socket, entry.server, toSmtpSignIn(entry), deadlineMs);
    run.end(outcome);
    if (outcome.error) {
        return toCheckAnswer(outcome.error);
    }
    notifyAddressChanged(channelId);
    return { code: "ok" };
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

    let outcome: SmtpOutcome;
    try {
        outcome = await handOver(run, entry, mail, {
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
 * Connects once the counts are written, and hands the socket to nodemailer once the forwarder
 * allows the handoff.
 */
async function handOver(
    run: SessionRun,
    entry: EmailEntry,
    mail: MailContent,
    attempt: { signal: AbortSignal; deadlineMs: number; startHandoff(): void }
): Promise<SmtpOutcome> {
    if (!await run.confirm(COUNTS_WAIT_MS)) {
        throw new ChannelSendError("limit", { isDeferred: true, retryAfterMs: MINUTE });
    }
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
    return await sendMail(socket, entry.server, toSmtpSignIn(entry), mail, attempt.signal);
}

/** The places of one attempt, test or check, from their reservation to the end of the session. */
class SessionRun {

    readonly destination: SmtpDestination;
    readonly session: Session;
    private readonly signIn: SignInRequest | null;
    private readonly holds: ReturnType<typeof watchHolds> | null;

    /**
     * @throws ChannelSendError `refused-destination` for a sign-in that does not go with the mail
     *         server; LimitRefusal when the limits hold the session back.
     */
    constructor(private readonly channelId: string, private readonly entry: EmailEntry,
        kind: SessionKind) {
        const settings = toSettings(entry);
        const relays = getRelays();
        if (!isAllowedCombination(settings, relays)) {
            throw new ChannelSendError("refused-destination");
        }
        this.destination = {
            server: entry.server,
            localRanges: getLocalRanges(settings, { isNetworkAllowed: isNetworkAllowed(), relays })
        };
        this.signIn = toSignInRequest(channelId, entry);
        this.session = getEmailLimits().reserve(channelId, kind, this.signIn);
        // From the write of the sign-in to its end.
        this.holds = this.signIn ? watchHolds() : null;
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
        const effects = this.session.end(settlement);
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
                || entry.settingsRevision !== credentials.settingsRevision) {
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

function toSettings(entry: EmailEntry): DestinationSettings {
    return { ...entry, hasSignIn: entry.signIn.method !== "none" };
}

function toSignInRequest(channelId: string, entry: EmailEntry): SignInRequest | null {
    if (entry.signIn.method === "none") {
        return null;
    }
    return {
        account: getAccountKey(entry.server.host, entry.signIn.user),
        credentials: {
            channelId,
            installation: getKeyring().getStatus().installation,
            settingsRevision: entry.settingsRevision
        },
        isAccepted: entry.isAccepted === true
    };
}

function toSmtpSignIn(entry: EmailEntry): SmtpSignIn | null {
    const { signIn } = entry;
    return signIn.method === "password" ? { user: signIn.user, password: signIn.password } : null;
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
