import type {
    EmailDeviceCode, EmailOAuthSignInView, NotificationChannelListResponse,
    NotificationChannelReview, NotificationChannelSecretView, NotificationChannelTypeView,
    NotificationChannelView, NotificationEmailHostView, NotificationEmailOAuthState,
    NotificationEmailView, NotificationForwardingState
} from "@triliumnext/commons";

/** A channel as the list route returns it: by default an enabled backend script. */
export function makeChannel(
    overrides: Partial<NotificationChannelView> = {}
): NotificationChannelView {
    return {
        channelId: "c1",
        kind: "script",
        title: "Channel",
        icon: "bx bx-broadcast",
        runsOn: "backend",
        state: "enabled",
        activationId: "a1",
        settings: { graceTime: 300, protectedNotes: "none" },
        settingsRecordIds: [],
        ...overrides
    };
}

/** A webhook as the list route returns it: by default found, its address bound to its template. */
export function makeWebhook(overrides: Partial<NotificationChannelView> = {}) {
    return makeChannel({
        channelId: "w1",
        kind: "built-in",
        type: "webhook",
        title: "Webhook",
        icon: "bx bx-link",
        state: "found",
        activationId: undefined,
        config: { template: "" },
        isAddressSet: true,
        isTemplateBound: true,
        ...overrides
    });
}

/** An email channel as the list route returns it: by default found, with its settings set. */
export function makeEmailChannel(overrides: Partial<NotificationChannelView> = {}) {
    return makeChannel({
        channelId: "e1",
        kind: "built-in",
        type: "email",
        title: "Email",
        icon: "bx bx-envelope",
        state: "found",
        activationId: undefined,
        config: {},
        isAddressSet: true,
        isTemplateBound: true,
        ...overrides
    });
}

/** What the host allows every email channel: by default the local network, and no relay. */
export function makeEmailHost(
    overrides: Partial<NotificationEmailHostView> = {}
): NotificationEmailHostView {
    return { isNetworkAllowed: true, relays: [], runsBackendScripts: false, ...overrides };
}

/** The view of an email channel whose settings are set, with a password for Gmail. */
export function makeEmailSettings(
    overrides: Partial<NotificationEmailView> = {}
): NotificationEmailView {
    return {
        ...makeEmailHost(),
        isSet: true,
        version: "installation1:2",
        server: { host: "smtp.gmail.com", port: 465, security: "tls" },
        network: { allowPrivate: false, allowLoopback: false },
        signIn: { method: "password", user: "alerts@example.com", hasPassword: true },
        message: {
            fromAddress: "alerts@example.com", to: "me@example.org", subjectLine: "Trilium Notes"
        },
        changedAt: "2026-11-28 10:00:00.000Z",
        isAccepted: false,
        ...overrides
    };
}

/** The view of an email channel signed in with OAuth 2.0 at Google, on its server for TLS. */
export function makeOAuthEmailSettings(
    signIn: Partial<EmailOAuthSignInView> = {},
    overrides: Partial<NotificationEmailView> = {}
): NotificationEmailView {
    return makeEmailSettings({
        signIn: {
            method: "oauth2",
            provider: "google",
            user: "alerts@example.com",
            clientId: "client-1.apps.googleusercontent.com",
            hasClientSecret: true,
            isSignedIn: true,
            isRefused: false,
            signedInAt: "2026-11-29 10:00:00.000Z",
            ...signIn
        },
        isAccepted: true,
        ...overrides
    });
}

/** A sign-in that waits for a device code to be entered at Microsoft. */
export function makeDeviceSignIn(
    device: Partial<EmailDeviceCode> = {}
): NotificationEmailOAuthState {
    return {
        status: "pending",
        flow: "device",
        isChecking: false,
        device: {
            verificationUri: "https://microsoft.com/devicelogin",
            userCode: "ABCD-EFGH",
            expiresAt: "2026-11-29 10:15:00.000Z",
            ...device
        }
    };
}

/** The forwarding of an instance without a sync server, with nothing that stops it. */
export function makeForwarding(
    overrides: Partial<NotificationForwardingState> = {}
): NotificationForwardingState {
    return {
        isForwardingInstance: true,
        off: null,
        pause: null,
        isRecordReadable: true,
        recordName: "notification-deliveries.json",
        runsBackendScripts: true,
        isKeyringLocked: false,
        ...overrides
    };
}

/** A built-in type as the list route lists it: by default the webhook, available here. */
export function makeType(
    overrides: Partial<NotificationChannelTypeView> = {}
): NotificationChannelTypeView {
    return {
        type: "webhook", title: "Webhook", icon: "bx bx-link", isAvailable: true, ...overrides
    };
}

export function makeList(
    channels: NotificationChannelView[],
    forwarding: Partial<NotificationForwardingState> = {},
    types: NotificationChannelTypeView[] = [ makeType() ]
): NotificationChannelListResponse {
    return { channels, forwarding: makeForwarding(forwarding), types };
}

export function makeReview(
    overrides: Partial<NotificationChannelReview> = {}
): NotificationChannelReview {
    return {
        revision: "r1",
        runsOn: "backend",
        text: "Note c1 \"Channel\"\n#notificationChannel\napi.log(api.notification.title);",
        isRunnable: true,
        forwardingRunsBackendScripts: true,
        hasConfigWidget: false,
        ...overrides
    };
}

/** The secret view of a webhook whose address is set. */
export function makeSecret(
    overrides: Partial<NotificationChannelSecretView> = {}
): NotificationChannelSecretView {
    return {
        isSet: true,
        version: "installation1:3",
        label: "ntfy on the NAS",
        headers: [ "Authorization" ],
        values: [ "token" ],
        hasSigningSecret: false,
        network: { allowPrivate: false, allowLoopback: false },
        changedAt: "2026-11-27 10:00:00.000Z",
        templateHash: "",
        isNetworkAllowed: true,
        ...overrides
    };
}
