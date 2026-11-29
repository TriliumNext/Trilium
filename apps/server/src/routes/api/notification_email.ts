/**
 * @module
 *
 * The settings routes of an email channel, served on the forwarding instance only, each with the
 * signed-in session alone: `GET` returns the settings without any secret, `PUT` and `DELETE`
 * change the channel's item of the keyring, and `POST .../check` signs in with the stored settings
 * and sends nothing. A channel that does not exist or is not an email channel is `not-found`.
 * `GET /api/notification-channels/email-host` returns what the host allows every email channel.
 */
import { getKeyring } from "@triliumnext/core";
import { getDefinition } from "@triliumnext/core/src/services/notifications/channels/records.js";
import { NotificationError } from "@triliumnext/core/src/services/notifications/model.js";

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
    getKeyringCode,
    getRelays,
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
        return await getEmailView(channelId, isAcceptedNow);
    });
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
        return signIn?.method === "password" ? getAccountKey(server.host, signIn.user) : null;
    }
    const current = getEmailEntry(channelId);
    return current && current !== "unknown" ? getStoredAccount(current) : null;
}

function getStoredAccount(entry: EmailEntry) {
    const { server, signIn } = entry;
    return signIn.method === "password" ? getAccountKey(server.host, signIn.user) : null;
}

/** Whether the credentials of an entry count as accepted, past the flag-clears in memory. */
function isAcceptedNow(channelId: string, entry: EmailEntry) {
    const installation = getKeyring().getStatus().installation;
    return entry.isAccepted === true && !getEmailLimits().hasFlagClear(
        { channelId, installation, settingsRevision: entry.settingsRevision });
}

export default {
    getEmailHost,
    getEmail,
    putEmail,
    deleteEmail,
    checkEmail
};
