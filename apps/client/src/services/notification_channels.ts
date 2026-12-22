/**
 * @module
 *
 * The channels that forward notifications, on the client: the requests of the channels card, and
 * the run of a frontend channel whose delivery this tab claims or whose test it sends. Loaded with
 * the channels card and on the first `notification-forward` message.
 */
import type {
    NotificationChannelBundle, NotificationChannelConfigWidgetResponse,
    NotificationChannelCreateRequest, NotificationChannelEditRequest,
    NotificationChannelEnableRequest, NotificationChannelListResponse, NotificationChannelPayload,
    NotificationChannelResponse, NotificationChannelReview, NotificationChannelSecretDeleteRequest,
    NotificationChannelSecretPutRequest, NotificationChannelSecretView,
    NotificationChannelSettingsRequest, NotificationChannelSwitchResponse,
    NotificationChannelTestAnswer, NotificationChannelTestResponse, NotificationChannelTestRun,
    NotificationDeliveryClaimRequest,
    NotificationDeliveryClaimResponse, NotificationDeliveryResultRequest,
    NotificationEmailCheckResponse, NotificationEmailDeleteRequest, NotificationEmailHostView,
    NotificationEmailOAuthStartRequest, NotificationEmailOAuthState, NotificationEmailPutRequest,
    NotificationEmailView, NotificationForwardingResumeRequest, WebSocketMessage
} from "@triliumnext/commons";
import {
    EMAIL_OAUTH_CALLBACK_PATH
} from "@triliumnext/commons/src/lib/notification_channel_email.js";
import {
    getTestDiagnostic, NOTIFICATION_DELIVERY_DEADLINE_MS
} from "@triliumnext/commons/src/lib/notification_channels.js";

import { executeBundleWithoutErrorHandling } from "./bundle.js";
import { getErrorCode, NotificationRequestError, SILENT_REFUSALS } from "./notifications.js";
import server from "./server.js";
import { randomString } from "./utils.js";
import { logError } from "./ws.js";

/** How long a frontend channel runs before `api.delivery.signal` aborts. */
export const DELIVERY_TIMEOUT_MS = 30_000;
/** The profile ID of a tab that cannot open IndexedDB. */
export const FALLBACK_PROFILE_ID = "fallback";
const PROFILE_ID_LENGTH = 20;
const PROFILE_DATABASE = "trilium-notification-channels";
const PROFILE_STORE = "profiles";
const CHANNELS_URL = "notification-channels";

type ForwardMessage = Extract<WebSocketMessage, { type: "notification-forward" }>;

/**
 * Claims a delivery that the backend announced, and runs the channel's bundle when the claim is
 * granted. The result reports a failure by its code only.
 */
export async function runForwardedDelivery({ deliveryKey }: ForwardMessage) {
    const profileId = await getProfileId();
    const claimRequest: NotificationDeliveryClaimRequest = { deliveryKey, profileId };
    let claim: NotificationDeliveryClaimResponse;
    try {
        claim = await server.postWithSilentErrors<NotificationDeliveryClaimResponse>(
            `${CHANNELS_URL}/deliveries/claim`, claimRequest);
    } catch (e) {
        reportFailure("claim", e);
        return;
    }

    const { granted, bundle, payload } = claim;
    if (!granted || !bundle || !payload) {
        return;
    }

    const { durationMs, errorCode } = await runChannel(bundle, payload, {
        key: deliveryKey,
        attempt: claim.attempt ?? 1,
        channelSettings: claim.channelSettings ?? {}
    });
    const result: NotificationDeliveryResultRequest = errorCode
        ? { deliveryKey, profileId, durationMs, errorCode }
        : { deliveryKey, profileId, durationMs };
    try {
        await server.postWithSilentErrors(`${CHANNELS_URL}/deliveries/result`, result);
    } catch (e) {
        reportFailure("result", e);
    }
}

/** The ID of this browser profile, which the backend grants each frontend delivery to once. */
export function getProfileId() {
    profileIdPromise ??= readProfileId(globalThis.indexedDB, window.glob.documentIdHash);
    return profileIdPromise;
}

/**
 * Reads the profile ID that IndexedDB keeps for the database of `documentIdHash`, and creates it in
 * the transaction that reads it, so that tabs that start together get one ID. Resolves to
 * {@link FALLBACK_PROFILE_ID} where IndexedDB cannot be opened or the document ID hash is unknown.
 */
export async function readProfileId(
    factory: IDBFactory | undefined,
    documentIdHash: string | undefined
): Promise<string> {
    if (!factory || !documentIdHash) {
        return FALLBACK_PROFILE_ID;
    }

    try {
        return await readOrCreateProfileId(factory, `profile-${documentIdHash}`);
    } catch {
        return FALLBACK_PROFILE_ID;
    }
}

export async function listChannels() {
    return await request(() => server.getWithSilentErrors<NotificationChannelListResponse>(
        CHANNELS_URL));
}

export async function getReview(channelId: string) {
    return await request(() => server.getWithSilentErrors<NotificationChannelReview>(
        `${channelUrl(channelId)}/review`));
}

export async function enableChannel(channelId: string, body: NotificationChannelEnableRequest) {
    return await request(() => server.postWithSilentErrors<NotificationChannelSwitchResponse>(
        `${channelUrl(channelId)}/enable`, body));
}

/** Disables a channel. The route never refuses it. */
export async function disableChannel(channelId: string) {
    return await request(() => server.remove<NotificationChannelSwitchResponse>(
        `${channelUrl(channelId)}/enable`, undefined, undefined, SILENT_REFUSALS));
}

export async function changeSettings(channelId: string, body: NotificationChannelSettingsRequest) {
    await request(() => server.patch(
        `${channelUrl(channelId)}/settings`, body, undefined, SILENT_REFUSALS));
}

export async function createChannel(body: NotificationChannelCreateRequest) {
    return await request(() => server.postWithSilentErrors<NotificationChannelResponse>(
        CHANNELS_URL, body));
}

export async function editChannel(channelId: string, body: NotificationChannelEditRequest) {
    await request(() => server.patch(channelUrl(channelId), body, undefined, SILENT_REFUSALS));
}

export async function deleteChannel(channelId: string) {
    await request(() => server.remove(channelUrl(channelId), undefined, undefined,
        SILENT_REFUSALS));
}

/** The bundle of a script channel's `~configWidget` at the reviewed `revision`. */
export async function getConfigWidget(channelId: string, revision: string) {
    const query = `revision=${encodeURIComponent(revision)}`;
    const { bundle } = await request(() =>
        server.getWithSilentErrors<NotificationChannelConfigWidgetResponse>(
            `${channelUrl(channelId)}/config-widget?${query}`));
    return bundle;
}

/**
 * Sends a test notification. The test of a frontend channel runs in this tab, with the bundle and
 * the payload that the backend answers once the checks of the test passed.
 */
export async function sendTestNotification(
    channelId: string
): Promise<NotificationChannelTestResponse> {
    const answer = await request(() => server.postWithSilentErrors<NotificationChannelTestAnswer>(
        `${channelUrl(channelId)}/test`));
    return "run" in answer ? await runTest(answer.run) : answer;
}

/** Ends the pause of forwarding, and sends or skips what is still due. */
export async function resumeForwarding(sendDue: boolean) {
    const body: NotificationForwardingResumeRequest = { sendDue };
    await request(() => server.postWithSilentErrors(`${CHANNELS_URL}/resume`, body));
}

export async function getSecret(channelId: string) {
    return await request(() => server.getWithSilentErrors<NotificationChannelSecretView>(
        `${channelUrl(channelId)}/secret`));
}

export async function putSecret(channelId: string, body: NotificationChannelSecretPutRequest) {
    await request(() => server.put(`${channelUrl(channelId)}/secret`, body, undefined,
        SILENT_REFUSALS));
}

export async function deleteSecret(
    channelId: string,
    body: NotificationChannelSecretDeleteRequest
) {
    await request(() => server.remove(`${channelUrl(channelId)}/secret`, undefined, body,
        SILENT_REFUSALS));
}

/** What the host allows every email channel, readable before a channel exists. */
export async function getEmailHost() {
    return await request(() => server.get<NotificationEmailHostView>(
        `${CHANNELS_URL}/email-host`, undefined, undefined, SILENT_REFUSALS));
}

/** The mail settings without any secret. A locked keyring is a refusal that the caller shows. */
export async function getEmail(channelId: string) {
    return await request(() => server.get<NotificationEmailView>(emailUrl(channelId),
        undefined, undefined, SILENT_REFUSALS));
}

/** Changes the mail settings, and returns them as they are after the change. */
export async function putEmail(channelId: string, body: NotificationEmailPutRequest) {
    return await request(() => server.put<NotificationEmailView>(emailUrl(channelId), body,
        undefined, SILENT_REFUSALS));
}

export async function deleteEmail(channelId: string, body: NotificationEmailDeleteRequest) {
    return await request(() => server.remove<NotificationEmailView>(emailUrl(channelId),
        undefined, body, SILENT_REFUSALS));
}

/** Signs in to the mail server with the stored settings, and sends nothing. */
export async function checkEmail(channelId: string) {
    return await request(() => server.postWithSilentErrors<NotificationEmailCheckResponse>(
        `${emailUrl(channelId)}/check`));
}

/** The sign-in of an email channel with OAuth 2.0: none, pending, signed in or failed. */
export async function getEmailSignIn(channelId: string) {
    return await request(() => server.get<NotificationEmailOAuthState>(oauthUrl(channelId),
        undefined, undefined, SILENT_REFUSALS));
}

/**
 * Starts a sign-in with the stored OAuth settings, by the flow that the backend runs here, with
 * the path of the page for a sign-in by redirect.
 */
export async function startEmailSignIn(channelId: string) {
    const body: NotificationEmailOAuthStartRequest = { path: getPagePath() };
    return await request(() => server.postWithSilentErrors<NotificationEmailOAuthState>(
        oauthUrl(channelId), body));
}

/** The address that a sign-in by redirect returns to, which the user registers at the provider. */
export function getEmailRedirectAddress() {
    return `${location.origin}${getPagePath()}${EMAIL_OAUTH_CALLBACK_PATH}`;
}

/** Cancels the sign-in in progress of an email channel. */
export async function cancelEmailSignIn(channelId: string) {
    return await request(() => server.remove<NotificationEmailOAuthState>(
        `${oauthUrl(channelId)}/pending`, undefined, undefined, SILENT_REFUSALS));
}

/** Signs out: drops the tokens, and returns the mail settings as they are after it. */
export async function signOutEmail(channelId: string) {
    return await request(() => server.remove<NotificationEmailView>(oauthUrl(channelId),
        undefined, undefined, SILENT_REFUSALS));
}

let profileIdPromise: Promise<string> | undefined;

/** How a run of a channel's bundle ended. */
interface ChannelRunOutcome {
    durationMs: number;
    /** `timeout` when the signal had aborted before the script threw. */
    errorCode?: "timeout" | "script-error";
    /** What the script threw. Only a test send shows its message. */
    error?: unknown;
}

/**
 * Runs a channel's bundle with the payload, the attempt and the channel's settings in its API, and
 * returns how long it ran and how it failed.
 */
async function runChannel(
    bundle: NotificationChannelBundle,
    payload: NotificationChannelPayload,
    { key, attempt, channelSettings }: {
        key: string;
        attempt: number;
        channelSettings: Record<string, string>;
    }
): Promise<ChannelRunOutcome> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DELIVERY_TIMEOUT_MS);
    const startMs = performance.now();
    let isFailed = false;
    let error: unknown;
    try {
        await executeBundleWithoutErrorHandling(bundle, null, undefined, {
            notification: payload,
            delivery: { key, attempt, signal: controller.signal },
            channelSettings
        });
    } catch (e) {
        isFailed = true;
        error = e;
    } finally {
        clearTimeout(timer);
    }

    // The result route refuses a duration over the deadline of a delivery.
    const durationMs = Math.min(Math.round(performance.now() - startMs),
        NOTIFICATION_DELIVERY_DEADLINE_MS);
    if (!isFailed) {
        return { durationMs };
    }
    return {
        durationMs,
        errorCode: controller.signal.aborted ? "timeout" : "script-error",
        error
    };
}

/** Runs the test of a frontend channel, and answers as the test of a backend channel does. */
async function runTest({
    bundle, payload, channelSettings
}: NotificationChannelTestRun): Promise<NotificationChannelTestResponse> {
    const { errorCode, error } = await runChannel(bundle, payload,
        { key: payload.key, attempt: 1, channelSettings });
    return errorCode === "script-error"
        ? { code: errorCode, diagnostic: getTestDiagnostic(error) }
        : { code: errorCode ?? "sent" };
}

function readOrCreateProfileId(factory: IDBFactory, key: string) {
    return new Promise<string>((resolve, reject) => {
        const opening = factory.open(PROFILE_DATABASE, 1);
        opening.onupgradeneeded = () => opening.result.createObjectStore(PROFILE_STORE);
        opening.onerror = () => reject(opening.error);
        opening.onsuccess = () => {
            const database = opening.result;
            const transaction = database.transaction(PROFILE_STORE, "readwrite");
            const store = transaction.objectStore(PROFILE_STORE);
            let profileId = "";

            const reading = store.get(key);
            reading.onsuccess = () => {
                if (typeof reading.result === "string" && reading.result) {
                    profileId = reading.result;
                } else {
                    profileId = randomString(PROFILE_ID_LENGTH);
                    store.add(profileId, key);
                }
            };

            // Resolves only after the commit: an ID whose write failed is not this profile's.
            transaction.oncomplete = () => {
                database.close();
                resolve(profileId);
            };
            const fail = () => {
                database.close();
                reject(transaction.error);
            };
            transaction.onerror = fail;
            transaction.onabort = fail;
        };
    });
}

/** Sends a request of the card, and throws a refusal as a {@link NotificationRequestError}. */
async function request<T>(send: () => Promise<T>): Promise<T> {
    try {
        return await send();
    } catch (e) {
        throw new NotificationRequestError(getErrorCode(e));
    }
}

function channelUrl(channelId: string) {
    return `${CHANNELS_URL}/${encodeURIComponent(channelId)}`;
}

function emailUrl(channelId: string) {
    return `${channelUrl(channelId)}/email`;
}

function oauthUrl(channelId: string) {
    return `${emailUrl(channelId)}/oauth`;
}

/** The path that serves the page: `""` at the root of the host, `/trilium` below one. */
function getPagePath() {
    return new URL(".", location.href).pathname.replace(/\/$/, "");
}

/** Logs a failure by a fixed text and its code: nothing of a delivery reaches the log. */
function reportFailure(task: string, error: unknown) {
    logError(`A notification channel request failed: ${task}, ${getErrorCode(error)}.`);
}
