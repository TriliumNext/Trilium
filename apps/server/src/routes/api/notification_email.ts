/**
 * @module
 *
 * The settings routes of an email channel, served on the forwarding instance only, each with the
 * signed-in session alone: `GET` returns the settings without any secret, `PUT` and `DELETE`
 * change the channel's item of the keyring, and `POST .../check` signs in with the stored settings
 * and sends nothing. `.../oauth` reads, starts, cancels and ends a sign-in with OAuth 2.0. A
 * channel that does not exist or is not an email channel is `not-found`.
 * `GET /api/notification-channels/email-host` returns what the host allows every email channel.
 */
import { getKeyring } from "@triliumnext/core";
import { getDefinition } from "@triliumnext/core/src/services/notifications/channels/records.js";
import { NotificationError } from "@triliumnext/core/src/services/notifications/model.js";

import { isInternalElectronRequest } from "../../services/electron_request.js";
import { withKeyringCodes } from "../../services/notifications/channel_secrets.js";
import {
    ChangeRefusal,
    getAccountKey,
    getEmailLimits
} from "../../services/notifications/email/email_limits.js";
import {
    applyEmailPut,
    changeEmailEntry,
    EMAIL_TYPE,
    type EmailChange,
    type EmailEntry,
    getEmailEntry,
    getEmailHostView,
    getEmailView,
    getGrantId,
    getKeyringCode,
    getRelays,
    getSignInUser,
    parseEmailDelete,
    parseEmailPut
} from "../../services/notifications/email/email_settings.js";
import {
    answer,
    answerOnForwardingInstance,
    type ChannelRequest
} from "./notification_secrets.js";

/** What the host allows every email channel, for the dialog of a channel that does not exist. */
function getEmailHost() {
    return answerOnForwardingInstance(async () => getEmailHostView());
}

/** The settings without any secret, and the version that a change names. */
function getEmail(req: ChannelRequest) {
    return answer(req, () => getEmailView(req.params.channelId, isAcceptedNow));
}

/**
 * `{ server?, network?, signIn?, message?, expected }`. A request with `server` replaces the
 * destination, which the bell then reports for an enabled channel. The change is counted before
 * the entry is written.
 */
function putEmail(req: ChannelRequest) {
    return answer(req, async () => {
        const { channelId } = req.params;
        const { expected, change } = parseEmailPut(req.body);
        checkChannel(channelId);
        await countChange(channelId, getAccount(channelId, change));
        const relays = getRelays();
        await changeEmailEntry(channelId, expected,
            (current, revision) => applyEmailPut(current, change, { revision, relays }),
            { isReplaced: change.server !== undefined });
        await endSignIn(channelId);
        return await getEmailView(channelId, isAcceptedNow);
    });
}

/** `{ expected }`: removes the settings, counted as a change. */
function deleteEmail(req: ChannelRequest) {
    return answer(req, async () => {
        const { channelId } = req.params;
        const { expected } = parseEmailDelete(req.body);
        checkChannel(channelId);
        await countChange(channelId, null);
        await changeEmailEntry(channelId, expected, () => null);
        await endSignIn(channelId);
        return await getEmailView(channelId, isAcceptedNow);
    });
}

/** The sign-in with OAuth 2.0: in progress, failed, signed in or none. */
function getEmailOAuth(req: ChannelRequest) {
    return answer(req, async () => {
        checkChannel(req.params.channelId);
        const { getSignInState } = await import(
            "../../services/notifications/email/oauth_sign_in.js");
        return getSignInState(req.params.channelId);
    });
}

/**
 * Starts a sign-in with the stored OAuth settings, without a body: the loopback flow for the
 * window of the desktop app, the device flow of Microsoft elsewhere.
 */
function startEmailOAuth(req: ChannelRequest) {
    return answer(req, async () => {
        const { channelId } = req.params;
        checkEmptyBody(req.body);
        checkChannel(channelId);
        const { startSignIn } = await import(
            "../../services/notifications/email/oauth_sign_in.js");
        return await startSignIn(channelId, isInternalElectronRequest(req));
    });
}

/** Cancels a pending sign-in. */
function cancelEmailOAuth(req: ChannelRequest) {
    return answer(req, async () => {
        const { channelId } = req.params;
        checkChannel(channelId);
        const { cancelSignIn, getSignInState } = await import(
            "../../services/notifications/email/oauth_sign_in.js");
        cancelSignIn(channelId);
        return getSignInState(channelId);
    });
}

/** Signs out: drops the tokens and sends nothing to the provider. */
function signOutEmail(req: ChannelRequest) {
    return answer(req, async () => {
        const { channelId } = req.params;
        checkEmptyBody(req.body);
        checkChannel(channelId);
        const { signOut } = await import("../../services/notifications/email/oauth_sign_in.js");
        await signOut(channelId);
        return await getEmailView(channelId, isAcceptedNow);
    });
}

/** A change of the settings cancels a pending sign-in and forgets the last failure. */
async function endSignIn(channelId: string) {
    const { cancelSignIn, clearSignInFailure } = await import(
        "../../services/notifications/email/oauth_sign_in.js");
    cancelSignIn(channelId);
    clearSignInFailure(channelId);
}

/** @throws NotificationError `invalid-input` for a body with a field. */
function checkEmptyBody(body: unknown) {
    const isEmpty = body === undefined || (typeof body === "object" && body !== null
        && !Array.isArray(body) && Object.keys(body).length === 0);
    if (!isEmpty) {
        throw new NotificationError("invalid-input");
    }
}

/** `{ code, smtpStatus? }`, with status 200: a sign-in with the stored settings. */
function checkEmail(req: ChannelRequest) {
    return answer(req, async () => {
        checkChannel(req.params.channelId);
        const { checkEmailChannel } = await import(
            "../../services/notifications/email/email_channel.js");
        return await checkEmailChannel(req.params.channelId);
    });
}

/** @throws NotificationError `not-found` unless an email channel of the ID exists. */
function checkChannel(channelId: string) {
    const definition = getDefinition(channelId);
    if (!definition || definition.isDeleted || definition.type !== EMAIL_TYPE) {
        throw new NotificationError("not-found");
    }
}

/**
 * Counts a change of the settings and writes the count before the entry.
 *
 * @throws NotificationError `rate-limit` past the changes of an hour or a day, and the code of
 *         the keyring where the counts cannot be read or written.
 */
async function countChange(channelId: string, account: string | null) {
    const limits = getEmailLimits();
    if (!limits.isLoaded()) {
        throw new NotificationError(getKeyringCode());
    }
    const change = takeChange(channelId, account);
    await withKeyringCodes(() => change.confirm());
}

function takeChange(channelId: string, account: string | null) {
    try {
        return getEmailLimits().takeChange(channelId, account);
    } catch (e) {
        throw e instanceof ChangeRefusal ? new NotificationError("rate-limit") : e;
    }
}

/** The account that the entry signs in with after a change, which a stop allows one more try. */
function getAccount(channelId: string, change: EmailChange): string | null {
    const { server, signIn } = change;
    if (server) {
        const user = signIn ? getSignInUser(signIn) : null;
        return user === null ? null : getAccountKey(server.host, user);
    }
    const current = getEmailEntry(channelId);
    return current && current !== "unknown" ? getStoredAccount(current) : null;
}

function getStoredAccount(entry: EmailEntry) {
    const user = getSignInUser(entry.signIn);
    return user === null ? null : getAccountKey(entry.server.host, user);
}

/** Whether the credentials of an entry count as accepted, past the flag-clears in memory. */
function isAcceptedNow(channelId: string, entry: EmailEntry) {
    const installation = getKeyring().getStatus().installation;
    const grantId = getGrantId(entry);
    return entry.isAccepted === true && !getEmailLimits().hasFlagClear({
        channelId,
        installation,
        settingsRevision: entry.settingsRevision,
        ...(grantId === undefined ? {} : { grantId })
    });
}

export default {
    getEmailHost,
    getEmail,
    putEmail,
    deleteEmail,
    checkEmail,
    getEmailOAuth,
    startEmailOAuth,
    cancelEmailOAuth,
    signOutEmail
};
