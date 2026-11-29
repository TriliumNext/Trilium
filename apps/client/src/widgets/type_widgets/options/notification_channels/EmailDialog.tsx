import "./EmailDialog.css";

import type {
    EmailDeviceCode, EmailNetwork, EmailOAuthProvider, EmailOAuthSignInView, EmailRelay,
    EmailSecurity, EmailSignInFailure, NotificationEmailCheckResponse, NotificationEmailHostView,
    NotificationEmailOAuthState, NotificationEmailView, NotificationErrorCode
} from "@triliumnext/commons";
import {
    EMAIL_CLIENT_ID_MAX_LENGTH, EMAIL_DEFAULT_SUBJECT_LINE, EMAIL_DEFAULT_TENANT,
    EMAIL_LINE_MAX_LENGTH, EMAIL_OAUTH_PROVIDERS, EMAIL_OAUTH_SERVERS
} from "@triliumnext/commons/src/lib/notification_channel_email.js";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";

import { dayjs } from "../../../../services/dayjs";
import { t } from "../../../../services/i18n";
import { getKeyringStatus } from "../../../../services/keyring";
import {
    cancelEmailSignIn, changeSettings, checkEmail, createChannel, deleteEmail, editChannel,
    getEmail, getEmailHost, getEmailRedirectAddress, getEmailSignIn, putEmail, signOutEmail,
    startEmailSignIn
} from "../../../../services/notification_channels";
import { markBidiControls } from "../../../../services/notification_display";
import { openUrlExternally } from "../../../../services/open";
import { isElectron } from "../../../../services/utils";
import { formatDateTime } from "../../../../utils/formatters";
import Admonition, { PlainHttpSecretNotice } from "../../../react/Admonition";
import Button from "../../../react/Button";
import { Card, CardSection, OptionCardSection } from "../../../react/Card";
import FormCheckbox from "../../../react/FormCheckbox";
import FormSelect from "../../../react/FormSelect";
import FormTextBox from "../../../react/FormTextBox";
import LoadingSpinner from "../../../react/LoadingSpinner";
import Modal from "../../../react/Modal";
import { getOutcomeText, getRefusalCode, getRefusalText } from "./channel_messages";
import type { BuiltInDialogProps } from "./channel_types";
import { ChannelSettingsFields, getSettingsChange, useChannelSettings } from "./ChannelDialog";
import {
    CUSTOM_PRESET, EMAIL_PRESETS, type EmailEdit, type EmailMethod, formatServer,
    getEmailChange, getInitialEdit, getPresetName, getSecurities, isCheckNeeded, isReplacement,
    isSignInNeeded, isUnsetEdit, withMethod, withOAuthServer, withPreset, withProvider, withRelay,
    withSecurity
} from "./email_edit";

type CheckState =
    | { status: "running" }
    | { status: "done"; answer: NotificationEmailCheckResponse; method: EmailMethod }
    | { status: "refused"; message: string };

/** The refusals whose sentence for the mail settings is not the one for a webhook's address. */
const EMAIL_REFUSALS: NotificationErrorCode[] = [
    "address-required", "rate-limit", "keyring-locked", "keyring-unavailable", "not-forwarding"
];
const MAX_PORT = 65535;
/** How often the dialog reads the state of a sign-in in progress. */
const SIGN_IN_POLL_MS = 2000;
/** The redirect address that a Microsoft app registers for the sign-in of the desktop app. */
const LOOPBACK_ADDRESS = "http://localhost";

/**
 * Adds or edits an email channel: its title, its settings once it is enabled, and on the
 * forwarding instance its mail settings, which that instance keeps in its keyring. A save that
 * changes the mail server or the sign-in checks them and shows the outcome. A channel that signs in
 * with OAuth 2.0 signs in from the dialog once its settings are saved.
 */
export default function EmailDialog({
    channel, forwarding, onChanged, onClosed
}: BuiltInDialogProps) {
    const isForwarding = forwarding.isForwardingInstance;
    const isLockedHere = isForwarding && forwarding.isKeyringLocked;
    const [ isShown, setIsShown ] = useState(true);
    const [ title, setTitle ] = useState(
        () => channel?.title ?? t("notification_channels.email_default_title"));
    const [ settings, setSettings ] = useChannelSettings(channel);
    const mail = useMailSettings(isForwarding && !isLockedHere, channel?.channelId);
    const isKeyUnprotected = useIsKeyUnprotected(isForwarding);
    const [ check, setCheck ] = useState<CheckState>();
    const [ notice, setNotice ] = useState<string>();
    const [ isBusy, setIsBusy ] = useState(false);
    const [ isSaved, setIsSaved ] = useState(false);
    // The ID of a channel that this dialog created, before the card lists it.
    const createdId = useRef<string | undefined>(undefined);
    const savedTitle = useRef(channel?.title);
    const channelId = channel?.channelId ?? createdId.current;
    const loadError = isLockedHere ? "keyring-locked" : mail.loadError;
    const { view, edit } = mail;
    // Set while the fields of the mail settings show: on the forwarding instance, once read.
    const host = isForwarding && !loadError ? mail.host : undefined;
    // A new channel needs its mail settings. A channel that exists can be saved without them.
    const isMailUnset = !!channelId && isUnsetEdit(edit, view);
    const signIn = useSignInState(channelId, view, (id) => {
        void mail.refreshView(id);
        onChanged();
    });

    async function save() {
        if (isBusy || !title.trim()) {
            return;
        }
        setNotice(undefined);
        setCheck(undefined);
        const change = host && !isMailUnset
            ? getEmailChange(edit, view, host.isNetworkAllowed)
            : null;
        const { method } = edit;

        setIsBusy(true);
        let savedId = channelId;
        let isMailRequest = false;
        try {
            if (!savedId) {
                const created = await createChannel({ type: "email", title });
                savedId = created.channel.channelId;
                createdId.current = savedId;
                savedTitle.current = title;
            } else if (title !== savedTitle.current) {
                await editChannel(savedId, { title });
                savedTitle.current = title;
            }

            if (change) {
                isMailRequest = true;
                const expected = view?.version ?? (await getEmail(savedId)).version;
                mail.showView(await putEmail(savedId, { ...change, expected }));
                isMailRequest = false;
            }

            const settingsChange = channel?.state === "enabled"
                ? getSettingsChange(channel, settings)
                : null;
            if (settingsChange) {
                await changeSettings(savedId, settingsChange);
            }
            onChanged();
            if (change && isSignInNeeded(change)) {
                // The dialog stays open for the sign-in, which checks the token itself.
                setIsSaved(true);
            } else if (change && isCheckNeeded(change)) {
                setIsSaved(true);
                await runCheck(savedId, method);
            } else {
                setIsShown(false);
            }
        } catch (e) {
            const code = getRefusalCode(e);
            setNotice(isMailRequest ? getEmailRefusalMessage(code) : getRefusalText(code));
            onChanged();
            if (savedId && code === "stale-revision") {
                void mail.loadView(savedId);
            }
        } finally {
            setIsBusy(false);
        }
    }

    /** Signs in with the settings just saved, which sends nothing, and shows the outcome. */
    async function runCheck(id: string, method: EmailMethod) {
        setCheck({ status: "running" });
        try {
            setCheck({ status: "done", answer: await checkEmail(id), method });
        } catch (e) {
            setCheck({ status: "refused", message: getCheckRefusalMessage(getRefusalCode(e)) });
        }
    }

    async function removeSettings(id: string, shown: NotificationEmailView) {
        setIsBusy(true);
        setNotice(undefined);
        setCheck(undefined);
        try {
            mail.showView(await deleteEmail(id, { expected: shown.version }));
            onChanged();
        } catch (e) {
            setNotice(getEmailRefusalMessage(getRefusalCode(e)));
            void mail.loadView(id);
        } finally {
            setIsBusy(false);
        }
    }

    /** Runs a request of the sign-in, and shows why it was refused. */
    async function runSignInRequest(request: () => Promise<void>) {
        setIsBusy(true);
        setNotice(undefined);
        try {
            await request();
        } catch (e) {
            setNotice(getEmailRefusalMessage(getRefusalCode(e)));
        } finally {
            setIsBusy(false);
        }
    }

    /** The requests of the sign-in of a channel that exists. */
    function getSignInControls(id: string): SignInControls {
        return {
            state: signIn.state,
            onStart: () => void runSignInRequest(async () => {
                const started = await startEmailSignIn(id);
                signIn.show(started);
                // A sign-in by redirect continues at the provider, in a new tab.
                const url = started.status === "pending" ? started.authorizationUrl : undefined;
                if (url?.startsWith("https://")) {
                    openUrlExternally(url);
                }
            }),
            onCancel: () => void runSignInRequest(async () => {
                signIn.show(await cancelEmailSignIn(id));
            }),
            onSignOut: () => void runSignInRequest(async () => {
                mail.updateView(await signOutEmail(id));
                signIn.show({ status: "none" });
                onChanged();
            })
        };
    }

    return (
        <Modal
            className="email-dialog"
            size="lg"
            scrollable
            stackable
            portal
            title={channel
                ? t("notification_channels.edit_title", { title: markBidiControls(channel.title) })
                : t("notification_channels.add_email_title")}
            show={isShown}
            helpPageId="gzVTUaahZ8bL"
            onHidden={onClosed}
            onSubmit={() => void save()}
            footer={<>
                <Button
                    text={isSaved ? t("common.close") : t("common.cancel")}
                    onClick={() => setIsShown(false)}
                />
                <Button
                    name="save-email"
                    kind="primary"
                    text={t("common.save")}
                    disabled={isBusy}
                />
            </>}
        >
            <Card className="email-general">
                <OptionCardSection
                    name="email-title"
                    stacked
                    label={t("notification_channels.channel_title")}
                >
                    <FormTextBox required currentValue={title} onChange={setTitle} />
                </OptionCardSection>
            </Card>

            {!isForwarding && (
                <Card
                    className="email-elsewhere"
                    heading={t("notification_channels.email_settings")}
                >
                    <CardSection>
                        {channel?.isAddressSet
                            ? t("notification_channels.email_set_elsewhere")
                            : t("notification_channels.email_unset_elsewhere")}
                    </CardSection>
                </Card>
            )}
            {loadError && (
                <Admonition type="caution" className="email-load-error">
                    {getEmailRefusalMessage(loadError)}
                </Admonition>
            )}
            {isForwarding && !loadError && !mail.host && <LoadingSpinner />}
            {host && (
                <MailSettingsFields
                    view={view}
                    host={host}
                    edit={edit}
                    isRequired={!isMailUnset}
                    isKeyUnprotected={isKeyUnprotected}
                    isBusy={isBusy}
                    signIn={channelId ? getSignInControls(channelId) : null}
                    onChange={mail.setEdit}
                    onRemove={view?.isSet && channelId
                        ? () => void removeSettings(channelId, view)
                        : undefined}
                />
            )}

            {channel?.state === "enabled" && loadError !== "keyring-locked" && (
                <ChannelSettingsFields settings={settings} onChange={setSettings} />
            )}
            {check && <CheckResult check={check} />}
            {notice && <Admonition type="caution">{notice}</Admonition>}
        </Modal>
    );
}

/**
 * The mail settings of a channel on the forwarding instance, or what the host allows for a channel
 * that does not exist yet, and the fields of the dialog, which each load sets from the view.
 */
function useMailSettings(isEnabled: boolean, channelId: string | undefined) {
    const [ view, setView ] = useState<NotificationEmailView>();
    const [ host, setHost ] = useState<NotificationEmailHostView>();
    const [ loadError, setLoadError ] = useState<NotificationErrorCode>();
    const [ edit, setEdit ] = useState<EmailEdit>(() => getInitialEdit(undefined));
    // A channel that the dialog creates has no settings until its first save.
    const [ initialChannelId ] = useState(channelId);

    /** Shows a view and keeps what the fields hold, as after a sign-in or a sign-out. */
    const updateView = useCallback((shown: NotificationEmailView) => {
        setView(shown);
        setHost(shown);
        setLoadError(undefined);
    }, []);

    const showView = useCallback((shown: NotificationEmailView) => {
        updateView(shown);
        setEdit(getInitialEdit(shown));
    }, [ updateView ]);

    const loadView = useCallback(async (id: string) => {
        try {
            showView(await getEmail(id));
        } catch (e) {
            setLoadError(getRefusalCode(e));
        }
    }, [ showView ]);

    /** Reads the view again and keeps what the fields hold. */
    const refreshView = useCallback(async (id: string) => {
        try {
            updateView(await getEmail(id));
        } catch (e) {
            setLoadError(getRefusalCode(e));
        }
    }, [ updateView ]);

    useEffect(() => {
        if (!isEnabled) {
            return;
        }
        if (initialChannelId) {
            void loadView(initialChannelId);
        } else {
            getEmailHost().then(setHost, (e: unknown) => setLoadError(getRefusalCode(e)));
        }
    }, [ isEnabled, initialChannelId, loadView ]);

    return { view, host, loadError, edit, setEdit, showView, updateView, loadView, refreshView };
}

/**
 * The sign-in of a channel whose stored settings sign in with OAuth 2.0: read with each version of
 * the settings, and every two seconds while one is in progress. `onSignedIn` runs when a sign-in
 * that the dialog follows completes. Closing the dialog stops the reads, not the sign-in.
 */
function useSignInState(
    channelId: string | undefined,
    view: NotificationEmailView | undefined,
    onSignedIn: (channelId: string) => void
) {
    const [ state, setState ] = useState<NotificationEmailOAuthState>();
    const onSignedInRef = useRef(onSignedIn);
    onSignedInRef.current = onSignedIn;
    const isOAuth = view?.signIn?.method === "oauth2";
    const version = view?.version;
    const isPending = state?.status === "pending";

    useEffect(() => {
        setState(undefined);
        if (!channelId || !isOAuth) {
            return;
        }
        let isCancelled = false;
        getEmailSignIn(channelId).then((loaded) => {
            if (!isCancelled) {
                // `show()` can set a newer state while the read runs.
                setState((current) => current ?? loaded);
            }
        }, () => undefined);
        return () => {
            isCancelled = true;
        };
    }, [ channelId, isOAuth, version ]);

    useEffect(() => {
        if (!channelId || !isPending) {
            return;
        }
        let isCancelled = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const poll = async () => {
            let next: NotificationEmailOAuthState | undefined;
            try {
                next = await getEmailSignIn(channelId);
            } catch {
                // A read that fails is tried again two seconds later.
            }
            if (isCancelled) {
                return;
            }
            if (next) {
                setState(next);
            }
            if (next?.status === "signed-in") {
                onSignedInRef.current(channelId);
            } else if (!next || next.status === "pending") {
                timer = setTimeout(() => void poll(), SIGN_IN_POLL_MS);
            }
        };
        timer = setTimeout(() => void poll(), SIGN_IN_POLL_MS);
        return () => {
            isCancelled = true;
            clearTimeout(timer);
        };
    }, [ channelId, isPending ]);

    return { state, show: setState };
}

/** Whether the keyring of this device keeps its key unprotected, in its data folder. */
function useIsKeyUnprotected(isForwarding: boolean) {
    const [ isUnprotected, setIsUnprotected ] = useState(false);

    useEffect(() => {
        if (isForwarding) {
            getKeyringStatus().then(
                ({ status }) => setIsUnprotected(status.protector === "file"),
                () => setIsUnprotected(false));
        }
    }, [ isForwarding ]);

    return isUnprotected;
}

/** The sign-in of an OAuth channel as the dialog shows it, and what can be done about it. */
interface SignInControls {
    state: NotificationEmailOAuthState | undefined;
    onStart(): void;
    onCancel(): void;
    onSignOut(): void;
}

interface MailSettingsFieldsProps {
    view: NotificationEmailView | undefined;
    host: NotificationEmailHostView;
    edit: EmailEdit;
    /** Whether the fields must be filled in before a save. */
    isRequired: boolean;
    isKeyUnprotected: boolean;
    isBusy: boolean;
    /** The sign-in of the channel, or `null` before the channel exists. */
    signIn: SignInControls | null;
    onChange(edit: EmailEdit): void;
    /** Removes the stored settings. Absent while none are stored. */
    onRemove?(): void;
}

/** The mail server, the sign-in and the message, which only the forwarding instance keeps. */
function MailSettingsFields(props: MailSettingsFieldsProps) {
    const isReplacing = isReplacement(props.edit, props.view);

    return <>
        <ServerCard {...props} />
        {props.edit.method !== "none" && <PlainHttpSecretNotice />}
        <SignInCard {...props} isReplacing={isReplacing} />
        <MessageCard {...props} isReplacing={isReplacing} />
    </>;
}

/**
 * A provider's mail server or the user's, a mail server of the provider for OAuth 2.0, or a relay
 * that the host names, and its security.
 */
function ServerCard({
    host, edit, isRequired, isBusy, onChange, onRemove
}: MailSettingsFieldsProps) {
    const isRelay = edit.method === "none";
    const isOAuth = edit.method === "oauth2";

    return (
        <Card
            className="email-server"
            heading={t("notification_channels.email_server")}
            actions={onRemove && (
                <Button
                    name="remove-email-settings"
                    size="micro"
                    text={t("notification_channels.email_remove")}
                    disabled={isBusy}
                    onClick={onRemove}
                />
            )}
        >
            {isRelay && (
                <OptionCardSection
                    name="email-relay"
                    stacked
                    label={t("notification_channels.email_relay")}
                    description={t("notification_channels.email_relay_description")}
                >
                    <FormSelect
                        required={isRequired}
                        values={getRelayChoices(host.relays, edit)}
                        keyProperty="value"
                        titleProperty="label"
                        currentValue={formatServer(edit.host, edit.port)}
                        onChange={(choice) => onChange(withRelay(edit, host.relays, choice))}
                    />
                </OptionCardSection>
            )}
            {isOAuth && (
                <OptionCardSection
                    name="email-oauth-server"
                    stacked
                    label={t("notification_channels.email_oauth_server")}
                    description={t("notification_channels.email_oauth_server_description")}
                >
                    <FormSelect
                        values={getOAuthServerChoices(edit.provider)}
                        keyProperty="value"
                        titleProperty="label"
                        currentValue={formatServer(edit.host, edit.port)}
                        onChange={(choice) => onChange(withOAuthServer(edit, choice))}
                    />
                </OptionCardSection>
            )}
            {!isRelay && !isOAuth && <>
                <OptionCardSection
                    name="email-preset"
                    label={t("notification_channels.email_preset")}
                >
                    <FormSelect
                        values={getPresetChoices()}
                        keyProperty="value"
                        titleProperty="label"
                        currentValue={getPresetName(edit.host)}
                        onChange={(name) => onChange(withPreset(edit, name))}
                    />
                </OptionCardSection>
                <OptionCardSection
                    name="email-host"
                    stacked
                    label={t("notification_channels.email_host")}
                >
                    <FormTextBox
                        required={isRequired}
                        autocomplete="off"
                        spellcheck={false}
                        placeholder="smtp.example.com"
                        currentValue={edit.host}
                        onChange={(value) => onChange({ ...edit, host: value })}
                    />
                </OptionCardSection>
                <OptionCardSection name="email-port" label={t("notification_channels.email_port")}>
                    <FormTextBox
                        type="number"
                        required={isRequired}
                        allowEmpty
                        min={1}
                        max={MAX_PORT}
                        currentValue={edit.port}
                        onChange={(port) => onChange({ ...edit, port })}
                    />
                </OptionCardSection>
            </>}

            {!isOAuth && (
                <OptionCardSection
                    name="email-security"
                    label={t("notification_channels.email_security")}
                >
                    <FormSelect
                        values={getSecurities(edit.method).map((security) => ({
                            value: security,
                            label: t(`notification_channels.email_securities.${security}`)
                        }))}
                        keyProperty="value"
                        titleProperty="label"
                        currentValue={edit.security}
                        onChange={(security) => onChange(
                            withSecurity(edit, security as EmailSecurity))}
                    />
                </OptionCardSection>
            )}

            {edit.method === "password" && host.isNetworkAllowed && (
                <NetworkSection
                    network={edit.network}
                    onChange={(network) => onChange({ ...edit, network })}
                />
            )}
        </Card>
    );
}

interface NetworkSectionProps {
    network: EmailNetwork;
    onChange(network: EmailNetwork): void;
}

function NetworkSection({ network, onChange }: NetworkSectionProps) {
    return (
        <OptionCardSection
            stacked
            label={t("notification_channels.network")}
            description={t("notification_channels.email_network_description")}
        >
            <div className="email-network">
                <FormCheckbox
                    name="email-allow-private"
                    label={t("notification_channels.network_private")}
                    currentValue={network.allowPrivate}
                    onChange={(allowPrivate) => onChange({ ...network, allowPrivate })}
                />
                <FormCheckbox
                    name="email-allow-loopback"
                    label={t("notification_channels.network_loopback")}
                    currentValue={network.allowLoopback}
                    onChange={(allowLoopback) => onChange({ ...network, allowLoopback })}
                />
            </div>
        </OptionCardSection>
    );
}

interface SignInCardProps extends MailSettingsFieldsProps {
    /** Whether the save replaces the whole entry, which needs the password again. */
    isReplacing: boolean;
}

/** The sign-in method, and the fields of the method. */
function SignInCard(props: SignInCardProps) {
    const { host, edit, onChange } = props;
    // Without a sign-in only a named relay takes the mail.
    const isRelayOffered = host.relays.length > 0 || edit.method === "none";

    return (
        <Card className="email-sign-in" heading={t("notification_channels.email_sign_in")}>
            <OptionCardSection name="email-method" label={t("notification_channels.email_method")}>
                <FormSelect
                    values={getMethodChoices(isRelayOffered)}
                    keyProperty="value"
                    titleProperty="label"
                    currentValue={edit.method}
                    onChange={(method) => onChange(
                        withMethod(edit, method as EmailMethod, host.relays))}
                />
            </OptionCardSection>
            {edit.method === "password" && <PasswordFields {...props} />}
            {edit.method === "oauth2" && <OAuthFields {...props} />}
        </Card>
    );
}

/** The account of a password, with what the password should be. */
function PasswordFields(props: SignInCardProps) {
    const { view, host, edit, isRequired, isKeyUnprotected, isReplacing, onChange } = props;
    const signIn = view?.signIn;
    const isPasswordKept = !isReplacing && signIn?.method === "password" && signIn.hasPassword;

    return <>
        <OptionCardSection
            name="email-user"
            stacked
            label={t("notification_channels.email_user")}
        >
            <FormTextBox
                required={isRequired}
                autocomplete="off"
                spellcheck={false}
                currentValue={edit.user}
                onChange={(user) => onChange({ ...edit, user })}
            />
        </OptionCardSection>
        <OptionCardSection
            name="email-password"
            stacked
            label={t("notification_channels.email_password")}
            description={isPasswordKept
                ? t(view?.isAccepted
                    ? "notification_channels.email_password_accepted"
                    : "notification_channels.email_password_set")
                : undefined}
        >
            <FormTextBox
                type="password"
                autocomplete="new-password"
                required={isRequired && !isPasswordKept}
                currentValue={edit.password}
                onChange={(password) => onChange({ ...edit, password })}
            />
        </OptionCardSection>
        {isReplacing && view?.isSet && (
            <CardSection className="email-password-again">
                <Admonition type="note">
                    {t("notification_channels.email_password_again")}
                </Admonition>
            </CardSection>
        )}
        <CardSection className="email-credential-notes">
            <Admonition type="note">
                <p>{t("notification_channels.email_password_advice")}</p>
                {isKeyUnprotected && (
                    <p className="email-key-unprotected">
                        {t("notification_channels.email_key_unprotected")}
                    </p>
                )}
                {host.runsBackendScripts && (
                    <p className="email-backend-scripts">
                        {t("notification_channels.email_backend_scripts")}
                    </p>
                )}
            </Admonition>
        </CardSection>
    </>;
}

/**
 * The provider, the account and the client of a sign-in with OAuth 2.0, what to register at the
 * provider, and the state of the sign-in.
 */
function OAuthFields(props: SignInCardProps) {
    const {
        view, host, edit, isRequired, isKeyUnprotected, isReplacing, isBusy, signIn, onChange
    } = props;
    const stored = view?.signIn?.method === "oauth2" ? view.signIn : undefined;
    const isSecretKept = !isReplacing && !!stored?.hasClientSecret;
    const canSignIn = !!stored && !isReplacing && !edit.clientSecret;
    const notes = getOAuthNotes(edit.provider, isKeyUnprotected, host.runsBackendScripts);

    return <>
        <OptionCardSection
            name="email-provider"
            label={t("notification_channels.email_oauth_provider")}
        >
            <FormSelect
                values={getProviderChoices()}
                keyProperty="value"
                titleProperty="label"
                currentValue={edit.provider}
                onChange={(provider) => onChange(
                    withProvider(edit, provider as EmailOAuthProvider))}
            />
        </OptionCardSection>
        <OptionCardSection
            name="email-user"
            stacked
            label={t("notification_channels.email_user")}
            description={t("notification_channels.email_oauth_user_description")}
        >
            <FormTextBox
                required={isRequired}
                autocomplete="off"
                spellcheck={false}
                currentValue={edit.user}
                onChange={(user) => onChange({ ...edit, user })}
            />
        </OptionCardSection>
        <OptionCardSection
            name="email-client-id"
            stacked
            label={t("notification_channels.email_client_id")}
        >
            <FormTextBox
                required={isRequired}
                autocomplete="off"
                spellcheck={false}
                maxLength={EMAIL_CLIENT_ID_MAX_LENGTH}
                currentValue={edit.clientId}
                onChange={(clientId) => onChange({ ...edit, clientId })}
            />
        </OptionCardSection>
        <OptionCardSection
            name="email-client-secret"
            stacked
            label={t("notification_channels.email_client_secret")}
            description={isSecretKept
                ? t("notification_channels.email_client_secret_set")
                : t("notification_channels.email_client_secret_description")}
        >
            <FormTextBox
                type="password"
                autocomplete="new-password"
                currentValue={edit.clientSecret}
                onChange={(clientSecret) => onChange({ ...edit, clientSecret })}
            />
        </OptionCardSection>
        {edit.provider === "microsoft" && (
            <OptionCardSection
                name="email-tenant"
                stacked
                label={t("notification_channels.email_tenant")}
                description={t("notification_channels.email_tenant_description")}
            >
                <FormTextBox
                    autocomplete="off"
                    spellcheck={false}
                    maxLength={EMAIL_CLIENT_ID_MAX_LENGTH}
                    placeholder={EMAIL_DEFAULT_TENANT}
                    currentValue={edit.tenant}
                    onChange={(tenant) => onChange({ ...edit, tenant })}
                />
            </OptionCardSection>
        )}
        <CardSection className="email-oauth-registration">
            <Admonition type="note">{getRegistrationText(edit.provider, isElectron())}</Admonition>
        </CardSection>
        {isReplacing && view?.isSet && (
            <CardSection className="email-sign-in-again">
                <Admonition type="note">
                    {stored?.hasClientSecret
                        ? t("notification_channels.email_oauth_secret_again")
                        : t("notification_channels.email_oauth_sign_in_again")}
                </Admonition>
            </CardSection>
        )}
        {signIn ? (
            <SignInStateSection
                stored={stored}
                controls={signIn}
                canSignIn={canSignIn}
                isBusy={isBusy}
            />
        ) : (
            <CardSection className="email-sign-in-state">
                <p className="email-sign-in-status">
                    {t("notification_channels.email_sign_in_save_first")}
                </p>
            </CardSection>
        )}
        {notes.length > 0 && (
            <CardSection className="email-credential-notes">
                <Admonition type="note">
                    {notes.map(({ className, text }) => (
                        <p key={className} className={className}>{text}</p>
                    ))}
                </Admonition>
            </CardSection>
        )}
    </>;
}

interface SignInStateSectionProps {
    /** The stored OAuth sign-in, or none while the fields hold another method. */
    stored: EmailOAuthSignInView | undefined;
    controls: SignInControls;
    /** Whether the OAuth settings are stored as the fields show them. */
    canSignIn: boolean;
    isBusy: boolean;
}

/** Signed in or not, a sign-in in progress, or the failure of the last sign-in. */
function SignInStateSection({ stored, controls, canSignIn, isBusy }: SignInStateSectionProps) {
    const { state } = controls;
    if (state?.status === "pending") {
        return (
            <CardSection className="email-sign-in-state">
                <PendingSignIn state={state} />
                <div className="email-sign-in-actions">
                    <Button
                        name="cancel-email-sign-in"
                        size="small"
                        text={t("notification_channels.email_cancel_sign_in")}
                        disabled={isBusy}
                        onClick={controls.onCancel}
                    />
                </div>
            </CardSection>
        );
    }

    const isSignedIn = state?.status === "signed-in" || !!stored?.isSignedIn;
    return (
        <CardSection className="email-sign-in-state">
            {canSignIn && state?.status === "failed" && (
                <SignInFailure failure={state.failure} smtpStatus={state.smtpStatus} />
            )}
            <p className="email-sign-in-status">
                {canSignIn
                    ? getSignInStatus(state, stored)
                    : t("notification_channels.email_sign_in_save_first")}
            </p>
            <div className="email-sign-in-actions">
                <Button
                    name="start-email-sign-in"
                    size="small"
                    text={t("notification_channels.email_start_sign_in")}
                    disabled={!canSignIn || isBusy}
                    onClick={controls.onStart}
                />
                {canSignIn && isSignedIn && (
                    <Button
                        name="sign-out-email"
                        size="small"
                        text={t("notification_channels.email_sign_out")}
                        disabled={isBusy}
                        onClick={controls.onSignOut}
                    />
                )}
            </div>
        </CardSection>
    );
}

type PendingState = Extract<NotificationEmailOAuthState, { status: "pending" }>;

/** A sign-in in progress: in the browser, by a device code, or checked by the mail server. */
function PendingSignIn({ state }: { state: PendingState }) {
    if (state.isChecking) {
        return (
            <p className="email-sign-in-status">
                <LoadingSpinner /> {t("notification_channels.email_sign_in_checking")}
            </p>
        );
    }
    if (state.device) {
        return <DeviceCode device={state.device} />;
    }
    if (state.authorizationUrl) {
        return <RedirectSignIn authorizationUrl={state.authorizationUrl} />;
    }
    return (
        <p className="email-sign-in-status">
            <LoadingSpinner /> {t("notification_channels.email_sign_in_browser")}
        </p>
    );
}

/** A sign-in at the provider in a new tab, with a link for a browser that blocked the tab. */
function RedirectSignIn({ authorizationUrl }: { authorizationUrl: string }) {
    return (
        <div className="email-redirect">
            <p className="email-sign-in-status">
                <LoadingSpinner /> {t("notification_channels.email_sign_in_redirect")}
            </p>
            {authorizationUrl.startsWith("https://") && (
                <a
                    className="tn-link external email-redirect-link"
                    href={authorizationUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                >
                    {t("notification_channels.email_sign_in_open_page")}
                </a>
            )}
        </div>
    );
}

/** The code that the user enters at the provider, and where. */
function DeviceCode({ device }: { device: EmailDeviceCode }) {
    const { verificationUri, userCode, expiresAt } = device;

    return (
        <div className="email-device">
            <p>{t("notification_channels.email_device_instructions")}</p>
            {verificationUri.startsWith("https://") ? (
                <a
                    className="tn-link external email-device-address"
                    href={verificationUri}
                    target="_blank"
                    rel="noopener noreferrer"
                >
                    {verificationUri}
                </a>
            ) : (
                <span className="email-device-address">{verificationUri}</span>
            )}
            <code className="email-device-code">{userCode}</code>
            <p className="email-device-expiry">
                {t("notification_channels.email_device_expires", {
                    time: formatDateTime(expiresAt, "none", "short")
                })}
            </p>
        </div>
    );
}

/** The failure of the last sign-in, with the SMTP status of a refused check. */
function SignInFailure({ failure, smtpStatus }: {
    failure: EmailSignInFailure;
    smtpStatus?: string;
}) {
    return (
        <Admonition type="caution" className="email-sign-in-failure">
            <span>{t(`notification_channels.email_sign_in_failures.${failure}`)}</span>
            {smtpStatus && (
                <code className="email-sign-in-smtp-status">
                    {t("notification_channels.test_status_smtp", { status: smtpStatus })}
                </code>
            )}
        </Admonition>
    );
}

/** The line of a sign-in that is not in progress: signed in, refused by the provider, or none. */
function getSignInStatus(
    state: NotificationEmailOAuthState | undefined,
    stored: EmailOAuthSignInView | undefined
) {
    const signedInAt = state?.status === "signed-in" ? state.signedInAt : stored?.signedInAt;
    if (state?.status === "signed-in" || stored?.isSignedIn) {
        return t("notification_channels.email_signed_in", { time: formatDateTime(signedInAt) });
    }
    return stored?.isRefused
        ? t("notification_channels.email_sign_in_refused")
        : t("notification_channels.not_signed_in");
}

/**
 * The notes beside a sign-in with OAuth 2.0: what a Google token opens, and who else can read the
 * tokens on this device.
 */
function getOAuthNotes(
    provider: EmailOAuthProvider,
    isKeyUnprotected: boolean,
    runsBackendScripts: boolean
) {
    const notes: { className: string; text: string }[] = [];
    if (provider === "google") {
        notes.push({
            className: "email-oauth-google",
            text: t("notification_channels.email_oauth_google_advice")
        });
    }
    if (isKeyUnprotected) {
        notes.push({
            className: "email-key-unprotected",
            text: t("notification_channels.email_oauth_key_unprotected")
        });
    }
    if (runsBackendScripts) {
        notes.push({
            className: "email-backend-scripts",
            text: t("notification_channels.email_oauth_backend_scripts")
        });
    }
    return notes;
}

/**
 * What to register at the provider for the sign-in that this device runs: the client of the
 * desktop app, the loopback address, the callback of a server, or the public client flows of the
 * device code.
 */
function getRegistrationText(provider: EmailOAuthProvider, isDesktop: boolean) {
    if (provider === "google") {
        return isDesktop
            ? t("notification_channels.email_oauth_google_desktop")
            : t("notification_channels.email_oauth_register_redirect",
                { address: getEmailRedirectAddress() });
    }
    return isDesktop
        ? t("notification_channels.email_oauth_register_loopback", { address: LOOPBACK_ADDRESS })
        : t("notification_channels.email_oauth_public_client");
}

interface MessageCardProps extends MailSettingsFieldsProps {
    isReplacing: boolean;
}

/** The sender, the recipient and the subject line, with a sample of a mail. */
function MessageCard({ view, edit, isRequired, isReplacing, onChange }: MessageCardProps) {
    const changedAt = isReplacing ? undefined : view?.changedAt;

    return (
        <Card className="email-message" heading={t("notification_channels.email_message")}>
            <OptionCardSection
                name="email-from-address"
                stacked
                label={t("notification_channels.email_from_address")}
            >
                <FormTextBox
                    required={isRequired}
                    autocomplete="off"
                    spellcheck={false}
                    currentValue={edit.fromAddress}
                    onChange={(fromAddress) => onChange({ ...edit, fromAddress })}
                />
            </OptionCardSection>
            <OptionCardSection
                name="email-from-name"
                stacked
                label={t("notification_channels.email_from_name")}
                description={t("notification_channels.email_from_name_description")}
            >
                <FormTextBox
                    maxLength={EMAIL_LINE_MAX_LENGTH}
                    currentValue={edit.fromName}
                    onChange={(fromName) => onChange({ ...edit, fromName })}
                />
            </OptionCardSection>
            <OptionCardSection
                name="email-to"
                stacked
                label={t("notification_channels.email_to")}
                description={changedAt
                    ? t("notification_channels.email_to_changed", {
                        time: formatDateTime(changedAt)
                    })
                    : undefined}
            >
                <FormTextBox
                    required={isRequired}
                    autocomplete="off"
                    spellcheck={false}
                    currentValue={edit.to}
                    onChange={(to) => onChange({ ...edit, to })}
                />
            </OptionCardSection>
            <OptionCardSection
                name="email-subject-line"
                stacked
                label={t("notification_channels.email_subject_line")}
                description={t("notification_channels.email_subject_line_description")}
            >
                <FormTextBox
                    required={isRequired}
                    maxLength={EMAIL_LINE_MAX_LENGTH}
                    currentValue={edit.subjectLine}
                    onChange={(subjectLine) => onChange({ ...edit, subjectLine })}
                />
            </OptionCardSection>
            <OptionCardSection
                className="email-sample"
                stacked
                label={t("notification_channels.email_sample")}
            >
                <pre className="email-sample-text">{getSampleText(edit.subjectLine)}</pre>
            </OptionCardSection>
        </Card>
    );
}

/** The outcome of the check after a save, with its code and the SMTP status of a failure. */
function CheckResult({ check }: { check: CheckState }) {
    if (check.status === "running") {
        return (
            <p className="email-check">
                <LoadingSpinner /> {t("notification_channels.email_checking")}
            </p>
        );
    }
    if (check.status === "refused") {
        return <Admonition type="caution" className="email-check">{check.message}</Admonition>;
    }

    const { method, answer: { code, smtpStatus } } = check;
    const isOk = code === "ok";
    const outcome = isOk
        ? t(method === "none"
            ? "notification_channels.email_check_ok_relay"
            : "notification_channels.email_check_ok")
        : getOutcomeText(code);
    return (
        <Admonition type={isOk ? "note" : "caution"} className="email-check">
            <span>{t("notification_channels.email_check_result", { outcome })}</span>
            <code className="email-check-code">{code}</code>
            {smtpStatus && (
                <code className="email-check-status">
                    {t("notification_channels.test_status_smtp", { status: smtpStatus })}
                </code>
            )}
        </Admonition>
    );
}

/** The sentence of a refusal of the mail settings. */
function getEmailRefusalMessage(code: NotificationErrorCode) {
    return EMAIL_REFUSALS.includes(code)
        ? t(`notification_channels.email_refusals.${code}`)
        : getRefusalText(code);
}

/** The sentence of a check that was refused: past its limits, or as a refusal of the settings. */
function getCheckRefusalMessage(code: NotificationErrorCode) {
    return code === "rate-limit"
        ? t("notification_channels.email_check_limit")
        : getEmailRefusalMessage(code);
}

/** A mail of a made-up notification, as the channel sends it. */
function getSampleText(subjectLine: string) {
    const title = t("notification_channels.email_sample_title");
    const now = dayjs();
    return t("notification_channels.email_sample_text", {
        subject: `${subjectLine.trim() || EMAIL_DEFAULT_SUBJECT_LINE} - ${title}`,
        title,
        description: t("notification_channels.email_sample_description"),
        date: `${now.format("YYYY-MM-DD HH:mm")} (UTC${now.format("Z")})`
    });
}

function getPresetChoices() {
    return [ CUSTOM_PRESET, ...EMAIL_PRESETS.map(({ name }) => name) ].map((name) => ({
        value: name,
        label: t(`notification_channels.email_presets.${name}`)
    }));
}

/** The sign-in methods: no sign-in only where a relay is offered. */
function getMethodChoices(isRelayOffered: boolean) {
    const methods: EmailMethod[] = isRelayOffered
        ? [ "password", "oauth2", "none" ]
        : [ "password", "oauth2" ];
    return methods.map((method) => ({
        value: method,
        label: t(`notification_channels.email_methods.${method}`)
    }));
}

function getProviderChoices() {
    return EMAIL_OAUTH_PROVIDERS.map((provider) => ({
        value: provider,
        label: t(`notification_channels.email_oauth_providers.${provider}`)
    }));
}

/** The mail servers of a provider, named with their security. */
function getOAuthServerChoices(provider: EmailOAuthProvider) {
    return EMAIL_OAUTH_SERVERS[provider].map(({ host, port, security }) => ({
        value: formatServer(host, port),
        label: t("notification_channels.email_oauth_server_choice", {
            server: formatServer(host, port),
            security: t(`notification_channels.email_securities.${security}`)
        })
    }));
}

/** The relays that the host names, and an empty choice while the server is none of them. */
function getRelayChoices(relays: EmailRelay[], edit: EmailEdit) {
    const choices = relays.map(({ host, port }) => {
        const value = formatServer(host, port);
        return { value, label: value };
    });
    const current = formatServer(edit.host, edit.port);
    return choices.some(({ value }) => value === current)
        ? choices
        : [ { value: "", label: t("notification_channels.email_relay_choose") }, ...choices ];
}
