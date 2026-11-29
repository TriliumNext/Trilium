import "./EmailDialog.css";

import type {
    EmailNetwork, EmailRelay, EmailSecurity, NotificationEmailCheckResponse,
    NotificationEmailHostView, NotificationEmailView, NotificationErrorCode
} from "@triliumnext/commons";
import {
    EMAIL_DEFAULT_SUBJECT_LINE, EMAIL_LINE_MAX_LENGTH
} from "@triliumnext/commons/src/lib/notification_channel_email.js";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";

import { dayjs } from "../../../../services/dayjs";
import { t } from "../../../../services/i18n";
import { getKeyringStatus } from "../../../../services/keyring";
import {
    changeSettings, checkEmail, createChannel, deleteEmail, editChannel, getEmail, getEmailHost,
    putEmail
} from "../../../../services/notification_channels";
import { markBidiControls } from "../../../../services/notification_display";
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
    withMethod, withPreset, withRelay, withSecurity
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

/**
 * Adds or edits an email channel: its title, its settings once it is enabled, and on the
 * forwarding instance its mail settings, which that instance keeps in its keyring. A save that
 * changes the mail server or the sign-in checks them and shows the outcome.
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

    async function save() {
        if (isBusy || !title.trim()) {
            return;
        }
        setNotice(undefined);
        setCheck(undefined);
        const change = host ? getEmailChange(edit, view, host.isNetworkAllowed) : null;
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
            if (change && isCheckNeeded(change)) {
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
                    isKeyUnprotected={isKeyUnprotected}
                    isBusy={isBusy}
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

    const showView = useCallback((shown: NotificationEmailView) => {
        setView(shown);
        setHost(shown);
        setEdit(getInitialEdit(shown));
        setLoadError(undefined);
    }, []);

    const loadView = useCallback(async (id: string) => {
        try {
            showView(await getEmail(id));
        } catch (e) {
            setLoadError(getRefusalCode(e));
        }
    }, [ showView ]);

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

    return { view, host, loadError, edit, setEdit, showView, loadView };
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

interface MailSettingsFieldsProps {
    view: NotificationEmailView | undefined;
    host: NotificationEmailHostView;
    edit: EmailEdit;
    isKeyUnprotected: boolean;
    isBusy: boolean;
    onChange(edit: EmailEdit): void;
    /** Removes the stored settings. Absent while none are stored. */
    onRemove?(): void;
}

/** The mail server, the sign-in and the message, which only the forwarding instance keeps. */
function MailSettingsFields(props: MailSettingsFieldsProps) {
    const isReplacing = isReplacement(props.edit, props.view);

    return <>
        <ServerCard {...props} />
        {props.edit.method === "password" && <PlainHttpSecretNotice />}
        <SignInCard {...props} isReplacing={isReplacing} />
        <MessageCard {...props} isReplacing={isReplacing} />
    </>;
}

/** A provider's mail server or the user's, or a relay that the host names, and its security. */
function ServerCard({ host, edit, isBusy, onChange, onRemove }: MailSettingsFieldsProps) {
    const isRelay = edit.method === "none";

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
            {isRelay ? (
                <OptionCardSection
                    name="email-relay"
                    stacked
                    label={t("notification_channels.email_relay")}
                    description={t("notification_channels.email_relay_description")}
                >
                    <FormSelect
                        required
                        values={getRelayChoices(host.relays, edit)}
                        keyProperty="value"
                        titleProperty="label"
                        currentValue={formatServer(edit.host, edit.port)}
                        onChange={(choice) => onChange(withRelay(edit, host.relays, choice))}
                    />
                </OptionCardSection>
            ) : <>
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
                        required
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
                        required
                        allowEmpty
                        min={1}
                        max={MAX_PORT}
                        currentValue={edit.port}
                        onChange={(port) => onChange({ ...edit, port })}
                    />
                </OptionCardSection>
            </>}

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

            {!isRelay && host.isNetworkAllowed && (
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

/** The sign-in method, and for a password the account, with what the password should be. */
function SignInCard(props: SignInCardProps) {
    const { view, host, edit, isKeyUnprotected, isReplacing, onChange } = props;
    const signIn = view?.signIn;
    const isPasswordKept = !isReplacing && signIn?.method === "password" && signIn.hasPassword;
    // Without a sign-in only a named relay takes the mail.
    const isRelayOffered = host.relays.length > 0 || edit.method === "none";

    return (
        <Card className="email-sign-in" heading={t("notification_channels.email_sign_in")}>
            {isRelayOffered && (
                <OptionCardSection
                    name="email-method"
                    label={t("notification_channels.email_method")}
                >
                    <FormSelect
                        values={getMethodChoices()}
                        keyProperty="value"
                        titleProperty="label"
                        currentValue={edit.method}
                        onChange={(method) => onChange(
                            withMethod(edit, method as EmailMethod, host.relays))}
                    />
                </OptionCardSection>
            )}

            {edit.method === "password" && <>
                <OptionCardSection
                    name="email-user"
                    stacked
                    label={t("notification_channels.email_user")}
                >
                    <FormTextBox
                        required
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
                        required={!isPasswordKept}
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
            </>}
        </Card>
    );
}

interface MessageCardProps extends MailSettingsFieldsProps {
    isReplacing: boolean;
}

/** The sender, the recipient and the subject line, with a sample of a mail. */
function MessageCard({ view, edit, isReplacing, onChange }: MessageCardProps) {
    const changedAt = isReplacing ? undefined : view?.changedAt;

    return (
        <Card className="email-message" heading={t("notification_channels.email_message")}>
            <OptionCardSection
                name="email-from-address"
                stacked
                label={t("notification_channels.email_from_address")}
            >
                <FormTextBox
                    required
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
                    required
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
                    required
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

function getMethodChoices() {
    return [ "password", "none" ].map((method) => ({
        value: method,
        label: t(`notification_channels.email_methods.${method}`)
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

