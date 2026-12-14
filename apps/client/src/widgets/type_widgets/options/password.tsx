import "./password.css";

import type {
    ChangePasswordResponse,
    DeviceRecordEntry,
    OAuthStatus,
    SignInRecords,
    TOTPStatus
} from "@triliumnext/commons";
import { type ComponentChildren, createPortal } from "preact";
import { useCallback, useEffect, useState } from "preact/hooks";

import dialog from "../../../services/dialog";
import { t } from "../../../services/i18n";
import { oauthAccountLabel, oauthProviderDisplayName } from "../../../services/oauth_status";
import protectedSessionService from "../../../services/protected_session";
import server, { type Credentials } from "../../../services/server";
import toast from "../../../services/toast";
import { isElectron, isStandalone } from "../../../services/utils";
import { ExtendedAdmonition } from "../../react/Admonition";
import Button from "../../react/Button";
import { Card, CardSection, OptionCardSection } from "../../react/Card";
import FormGroup from "../../react/FormGroup";
import FormSelect from "../../react/FormSelect";
import FormText from "../../react/FormText";
import FormTextBox from "../../react/FormTextBox";
import { useTriliumOption } from "../../react/hooks/options";
import Modal from "../../react/Modal";
import RawHtml from "../../react/RawHtml";
import { type CredentialsRequest, useCredentialsPrompt } from "./components/CredentialsModal";
import MfaStatusBadge, { MfaStatusTone } from "./components/MfaStatusBadge";
import OptionsPageHeader from "./components/OptionsPageHeader";
import TimeSelector from "./components/TimeSelector";
import { TotpSettings } from "./totp";

export default function PasswordSettings() {
    return (
        <>
            <OptionsPageHeader />
            {/* The sign-in method (and its two-factor / OAuth settings) is only available on the server
                build — the desktop app authenticates differently — matching the former MFA page's
                serverOnly scope. Standalone is served to no one, so it has no sign-in either, and its
                routes live on the server alone: asking for them there would only draw an error. */}
            {!isElectron() && !isStandalone && <SignInMethod />}
            <ChangePassword />
            <ProtectedSessionTimeout />
            {!isStandalone && <SecurityRecordsCard />}
        </>
    );
}

function ChangePassword() {
    const [showModal, setShowModal] = useState(false);

    return (<>
        <Card heading={t("password.heading")}>
            <OptionCardSection
                label={t("password.change_password")}
                description={t("password.change_password_description")}
            >
                <Button
                    name="change-password-button"
                    text={t("password.change_password_button")}
                    size="micro"
                    onClick={() => setShowModal(true)}
                />
            </OptionCardSection>

            <OptionCardSection
                label={t("password.reset_password")}
                description={t("password.reset_password_description")}
            >
                <Button
                    name="reset-password-button"
                    text={t("password.reset_password_button")}
                    size="micro"
                    onClick={async () => {
                        const confirmation = protectedSessionService.wasDataKeyUnreadable()
                            ? t("password.reset_confirmation_data_key_unreadable")
                            : t("password.reset_confirmation");
                        if (!await dialog.confirm(confirmation)) {
                            return;
                        }

                        await server.post("password/reset?really=yesIReallyWantToResetPasswordAndLoseAccessToMyProtectedNotes");
                        toast.showError(t("password.reset_success_message"));
                    }}
                />
            </OptionCardSection>
        </Card>

        {createPortal(
            <ChangePasswordModal show={showModal} onHidden={() => setShowModal(false)} />,
            document.body
        )}
    </>);
}

interface ChangePasswordModalProps {
    show: boolean;
    onHidden: () => void;
}

function ChangePasswordModal({ show, onHidden }: ChangePasswordModalProps) {
    const [oldPassword, setOldPassword] = useState("");
    const [newPassword1, setNewPassword1] = useState("");
    const [newPassword2, setNewPassword2] = useState("");

    const handleSubmit = async () => {
        if (newPassword1 !== newPassword2) {
            toast.showError(t("password.password_mismatch"));
            return;
        }

        const result = await server.post<ChangePasswordResponse>("password/change", {
            current_password: oldPassword,
            new_password: newPassword1
        });

        if (result.success) {
            onHidden();
            setOldPassword("");
            setNewPassword1("");
            setNewPassword2("");
            toast.showMessage(t("password.password_changed_success"));
        } else if (result.code === "data-key-unreadable") {
            toast.showError(t("password.data_key_unreadable"));
        } else if (result.message) {
            toast.showError(result.message);
        }
    };

    const handleHidden = () => {
        setOldPassword("");
        setNewPassword1("");
        setNewPassword2("");
        onHidden();
    };

    return (
        <Modal
            show={show}
            onHidden={handleHidden}
            onSubmit={handleSubmit}
            title={t("password.change_password_heading")}
            className="change-password-modal"
            size="md"
            stackable
            footer={
                <>
                    <Button text={t("password.cancel")} onClick={handleHidden} />
                    <Button text={t("password.change_password")} kind="primary" />
                </>
            }
        >
            <FormGroup name="old-password" label={t("password.old_password")}>
                <FormTextBox
                    type="password"
                    currentValue={oldPassword}
                    onChange={setOldPassword}
                />
            </FormGroup>

            <FormGroup name="new-password1" label={t("password.new_password")}>
                <FormTextBox
                    type="password"
                    currentValue={newPassword1}
                    onChange={setNewPassword1}
                />
            </FormGroup>

            <FormGroup name="new-password2" label={t("password.new_password_confirmation")}>
                <FormTextBox
                    type="password"
                    currentValue={newPassword2}
                    onChange={setNewPassword2}
                />
            </FormGroup>
        </Modal>
    );
}

function ProtectedSessionTimeout() {
    return (
        <Card heading={t("password.protected_session_timeout")}>
            <OptionCardSection
                name="protected-session-timeout"
                label={t("password.protected_session_timeout_label")}
                description={<>{t("password.protected_session_timeout_description")} <a class="tn-link" href="https://triliumnext.github.io/Docs/Wiki/protected-notes.html">{t("password.wiki")}</a> {t("password.for_more_info")}</>}
            >
                <TimeSelector
                    name="protected-session-timeout"
                    optionValueId="protectedSessionTimeout"
                    optionTimeScaleId="protectedSessionTimeoutTimeScale"
                    minimumSeconds={60}
                />
            </OptionCardSection>
        </Card>
    );
}

/**
 * Two-factor authentication settings. Owns the live TOTP/OAuth status (the method selector needs
 * `totpStatus.set` to know whether to offer switching methods) and delegates the heavier TOTP UI to
 * its own module; OAuth is small and read-only, so it lives here.
 */
/**
 * Shows what this device recorded about sign-ins: the state of its second factor, wrong codes,
 * right passwords sent without a right code, and the device options a start repaired after a sync
 * peer wrote them. No route clears these records, so neither a peer nor a page script
 * can hide them.
 */
function SecurityRecordsCard() {
    const [ records, setRecords ] = useState<SignInRecords>();
    useEffect(() => {
        server.get<SignInRecords>("sign-in/records").then(setRecords);
    }, []);

    if (!records) {
        return null;
    }

    const stateNotice = describeSecondFactorState(records.secondFactorState);
    return (
        <Card className="security-records" heading={t("sign_in_records.title")}>
            {stateNotice && (
                <CardSection>
                    <FormText>{stateNotice}</FormText>
                </CardSection>
            )}

            {records.waitUntil !== null && (
                <CardSection>
                    <FormText>
                        {t("sign_in_records.waiting", {
                            count: records.wrongCodeCount,
                            time: formatRecordTime(records.waitUntil)
                        })}
                    </FormText>
                </CardSection>
            )}

            <OptionCardSection
                label={t("sign_in_records.attempts")}
                description={t("sign_in_records.attempts_description")}
            >
                <RecordList entries={records.attempts} describe={describeAttempt} />
            </OptionCardSection>

            <OptionCardSection
                label={t("sign_in_records.repairs")}
                description={t("sign_in_records.repairs_description")}
            >
                <RecordList
                    entries={records.repairs}
                    describe={({ name, lastAt }) => (
                        <><code>{name}</code> {formatRecordTime(lastAt)}</>
                    )}
                />
            </OptionCardSection>
        </Card>
    );
}

function RecordList({ entries, describe }: {
    entries: DeviceRecordEntry[];
    describe: (entry: DeviceRecordEntry) => ComponentChildren;
}) {
    if (!entries.length) {
        return <span>{t("sign_in_records.none")}</span>;
    }

    return (
        <ul className="security-records-list">
            {entries.map((entry) => <li key={entry.name}>{describe(entry)}</li>)}
        </ul>
    );
}

function describeSecondFactorState(state: string) {
    switch (state) {
        case "legacy":
            return t("sign_in_records.state_legacy");
        case "blocked":
            return t("sign_in_records.state_blocked");
        case "removed":
            return t("sign_in_records.state_removed");
        default:
            return null;
    }
}

function describeAttempt({ name, count, lastAt }: DeviceRecordEntry) {
    const time = formatRecordTime(lastAt);
    switch (name) {
        case "no-code":
            return t("sign_in_records.attempt_no_code", { count, time });
        case "wrong-code":
            return t("sign_in_records.attempt_wrong_code", { count, time });
        default:
            return t("sign_in_records.attempt_wrong_recovery_code", { count, time });
    }
}

function formatRecordTime(time: string | number) {
    return new Date(time).toLocaleString();
}

function SignInMethod() {
    // `mfaMethod` is the persisted choice: "oauth" means sign in via an OAuth provider, anything else
    // ("totp") means the local password (with TOTP as optional second factor). The dropdown speaks in
    // the user-facing "local"/"oauth" terms and maps back to the option here.
    const [ mfaMethod ] = useTriliumOption("mfaMethod");
    const [ totpStatus, setTotpStatus ] = useState<TOTPStatus>();
    const [ oauthStatus, setOauthStatus ] = useState<OAuthStatus>();
    const [ askCredentials, credentialsModal ] = useCredentialsPrompt();
    // Incremented when a change is canceled or fails, so the select shows the stored method again.
    const [ selectKey, setSelectKey ] = useState(0);

    const refreshTotpStatus = useCallback(() => {
        server.get<TOTPStatus>("totp/status").then(setTotpStatus);
    }, []);

    const refreshOauthStatus = useCallback(() => {
        server.get<OAuthStatus>("oauth/status").then(setOauthStatus);
    }, []);

    useEffect(() => {
        refreshTotpStatus();
        refreshOauthStatus();
    }, [ refreshTotpStatus, refreshOauthStatus ]);

    const usingOAuth = mfaMethod === "oauth";

    // The method decides which factor the login asks for, so its route asks for credentials.
    const changeMethod = async (value: string) => {
        const credentials = await askCredentials({
            title: t("multi_factor_authentication.signin_method"),
            isCodeAsked: totpStatus?.isCodeAsked ?? false
        });
        try {
            if (credentials) {
                await server.withCredentials(
                    "PUT",
                    "totp/method",
                    { method: value === "oauth" ? "oauth" : "totp" },
                    credentials
                );
                return;
            }
        } catch {
            // `server.withCredentials()` already showed the failure in a toast.
        }
        setSelectKey((key) => key + 1);
    };

    return (
        <>
            <Card className="signin-method" heading={t("multi_factor_authentication.authentication_title")}>
                <OptionCardSection name="signin-method" label={t("multi_factor_authentication.signin_method")}>
                    <FormSelect
                        key={selectKey}
                        values={[
                            { value: "local", label: t("multi_factor_authentication.signin_local") },
                            { value: "oauth", label: t("multi_factor_authentication.signin_oauth") }
                        ]}
                        keyProperty="value" titleProperty="label"
                        currentValue={usingOAuth ? "oauth" : "local"}
                        onChange={(value) => void changeMethod(value)}
                    />
                </OptionCardSection>

                {/* What the chosen method means, below the choice rather than above it — it
                    describes what was picked, not what is on offer. */}
                <CardSection className="signin-method-description">
                    <FormText>
                        { usingOAuth
                            ? <RawHtml html={t("multi_factor_authentication.oauth_description")} />
                            : t("multi_factor_authentication.signin_local_description") }
                    </FormText>
                </CardSection>
            </Card>

            { usingOAuth
                ? <OAuthStatusCard
                    status={oauthStatus}
                    refreshStatus={refreshOauthStatus}
                    askCredentials={askCredentials}
                />
                : <TotpSettings totpStatus={totpStatus} refreshTotpStatus={refreshTotpStatus} /> }
            {credentialsModal}
        </>
    );
}

/**
 * OAuth status card, shown when OAuth is the selected sign-in method. The provider credentials are
 * configured server-side (env vars / config.ini), but binding an account is an explicit in-app step —
 * mirroring TOTP's verify-before-enable. Three states:
 *  - **not configured** → show the config hint (the server vars are missing);
 *  - **configured, not enrolled** → offer "Connect account", which runs the provider round-trip and
 *    binds the returned identity. SSO only becomes the live login method once this completes;
 *  - **enrolled** → show the connected account and a "Disconnect" action.
 */
function OAuthStatusCard({ status, refreshStatus, askCredentials }: {
    status?: OAuthStatus,
    refreshStatus: () => void,
    askCredentials: (request: CredentialsRequest) => Promise<Credentials | null>
}) {
    // "Configured" is purely about the server-side variables being present (the server's `enabled` flag
    // additionally requires mfaMethod === 'oauth', which is implied here since this card only renders then).
    const configured = (status?.missingVars?.length ?? 1) === 0;
    const enrolled = status?.enrolled ?? false;

    // The status badge mirrors the card's three states: an account is bound (green "Connected"),
    // the server is set up but no account is bound yet (amber "Not connected"), or the server-side
    // variables are missing entirely (muted "Not configured").
    const badge: { tone: MfaStatusTone, text: string } = enrolled
        ? { tone: "active", text: t("multi_factor_authentication.oauth_status_connected") }
        : configured
            ? { tone: "pending", text: t("multi_factor_authentication.oauth_status_not_connected") }
            : { tone: "inactive", text: t("multi_factor_authentication.oauth_status_not_configured") };

    // Enrollment is a full-page provider round-trip (not an XHR): navigate to the OIDC login route,
    // which on return binds the identity to this still-authenticated session (see open_id afterCallback).
    // The return lands on the app root and drops this modal; the resulting "connected" toast is driven by
    // a one-shot bootstrap flag (see showOAuthEnrollmentResultToast), so nothing is tracked here.
    const connectAccount = useCallback(() => {
        window.location.href = "authenticate";
    }, []);

    const disconnectAccount = useCallback(async () => {
        if (!await dialog.confirm(t("multi_factor_authentication.oauth_disconnect_confirm"))) {
            return;
        }

        // With OpenID as the sign-in method, the server asks for the password only.
        const credentials = await askCredentials({
            title: t("multi_factor_authentication.oauth_disconnect_label"),
            isCodeAsked: false
        });
        if (!credentials) {
            return;
        }

        // Resolve the labels before disconnecting, while the account is still bound.
        const account = oauthAccountLabel(status);
        const provider = oauthProviderDisplayName(status);

        await server.withCredentials("POST", "oauth/disconnect", {}, credentials);
        toast.showMessage(t("multi_factor_authentication.oauth_disconnected", { account, provider }));
        refreshStatus();
    }, [ status, refreshStatus, askCredentials ]);

    return (
        <Card
            heading={t("multi_factor_authentication.oauth_title")}
            actions={<MfaStatusBadge tone={badge.tone} text={badge.text} />}
        >
            { !configured ? (
                <CardSection className="mfa-notice">
                    <ExtendedAdmonition
                        type="note"
                        icon="bx bx-info-circle"
                        title={t("multi_factor_authentication.oauth_not_configured_title")}
                        detailsLabel={t("multi_factor_authentication.oauth_how_to_enable")}
                        details={<OAuthConfigInstructions />}
                    >
                        <p>{t("multi_factor_authentication.oauth_not_configured_hint")}</p>

                        { status?.missingVars && status.missingVars.length > 0 && (
                            <p>
                                {t("multi_factor_authentication.oauth_missing_vars", {
                                    variables: status.missingVars.map(v => `"${v}"`).join(", ")
                                })}
                            </p>
                        )}
                    </ExtendedAdmonition>
                </CardSection>
            ) : enrolled ? (
                <>
                    <OAuthProviderRows status={status} />
                    <OptionCardSection label={t("multi_factor_authentication.oauth_user_account")}>
                        <span>{status?.name ?? t("multi_factor_authentication.oauth_user_not_logged_in")}</span>
                    </OptionCardSection>
                    <OptionCardSection label={t("multi_factor_authentication.oauth_user_email")}>
                        <span>{status?.email ?? t("multi_factor_authentication.oauth_user_not_logged_in")}</span>
                    </OptionCardSection>

                    <OptionCardSection
                        label={t("multi_factor_authentication.oauth_disconnect_label")}
                        description={t("multi_factor_authentication.oauth_disconnect_description")}
                    >
                        <Button
                            name="oauth-disconnect-button"
                            className="oauth-disconnect-button"
                            icon="bx-trash"
                            text={t("multi_factor_authentication.oauth_disconnect_button")}
                            size="micro"
                            onClick={() => void disconnectAccount()}
                        />
                    </OptionCardSection>
                </>
            ) : (
                <>
                    <CardSection className="mfa-notice">
                        <ExtendedAdmonition
                            type="note"
                            icon="bx bx-info-circle"
                            title={t("multi_factor_authentication.oauth_not_enrolled_title")}
                            detailsLabel={t("multi_factor_authentication.oauth_not_enrolled_details_label")}
                            details={t("multi_factor_authentication.oauth_not_enrolled_details")}
                        >
                            {t("multi_factor_authentication.oauth_not_enrolled_hint")}
                        </ExtendedAdmonition>
                    </CardSection>

                    <OAuthProviderRows status={status} />

                    <OptionCardSection
                        label={t("multi_factor_authentication.oauth_connect_label")}
                        description={t("multi_factor_authentication.oauth_connect_description")}
                    >
                        <Button
                            name="oauth-connect-button"
                            icon="bx-log-in"
                            text={t("multi_factor_authentication.oauth_connect_button")}
                            size="micro"
                            onClick={connectAccount}
                        />
                    </OptionCardSection>
                </>
            )}
        </Card>
    );
}

/**
 * Identifies the configured OAuth provider: its icon and display name, plus the issuer URL. Shown
 * whenever OAuth is configured so the owner can confirm which server they'll be redirected to.
 */
function OAuthProviderRows({ status }: { status?: OAuthStatus }) {
    const displayName = oauthProviderDisplayName(status);
    return (
        <>
            <OptionCardSection label={t("multi_factor_authentication.oauth_provider")}>
                <span className="oauth-provider">
                    <OAuthProviderIcon src={status?.issuerIcon} />
                    <span>{displayName}</span>
                </span>
            </OptionCardSection>
            { status?.issuerUrl && (
                <OptionCardSection label={t("multi_factor_authentication.oauth_provider_url")}>
                    <span>{status.issuerUrl}</span>
                </OptionCardSection>
            )}
        </>
    );
}

/**
 * Provider icon for the OAuth status card. Renders the configured/derived issuer icon, falling back
 * to a neutral key glyph when no icon is available or the image fails to load (e.g. a derived
 * favicon URL that the issuer doesn't actually serve).
 */
function OAuthProviderIcon({ src }: { src?: string }) {
    const [ failed, setFailed ] = useState(false);

    // Reset the fallback flag when the source changes (e.g. the user switches providers), otherwise a
    // previously-failed load would keep showing the key glyph even when the new URL is perfectly valid.
    useEffect(() => setFailed(false), [src]);

    if (!src || failed) {
        return <span className="bx bx-key oauth-provider-icon" />;
    }

    return <img className="oauth-provider-icon" src={src} alt="" onError={() => setFailed(true)} />;
}

/**
 * "How to enable" instructions for OAuth, shown in the not-configured admonition's collapsible. Lists
 * the config.ini section and the equivalent environment variables the server reads — OAuth has no
 * in-app setup, so this is the only place the values are documented in the UI.
 */
function OAuthConfigInstructions() {
    // oauthBaseUrl is the app's externally-reachable base URL, which for the user reading this is
    // exactly the origin they're browsing from — so prefill it as a sensible example value.
    const baseUrl = window.location.origin;
    return (
        <>
            <p>{t("multi_factor_authentication.oauth_server_config_hint")}</p>
            <pre><code>{`[MultiFactorAuthentication]\noauthBaseUrl=${baseUrl}\noauthClientId=\noauthClientSecret=`}</code></pre>
            <p>{t("multi_factor_authentication.oauth_server_env_hint")}</p>
            <pre><code>{`TRILIUM_OAUTH_BASE_URL=${baseUrl}\nTRILIUM_OAUTH_CLIENT_ID=\nTRILIUM_OAUTH_CLIENT_SECRET=`}</code></pre>
        </>
    );
}
