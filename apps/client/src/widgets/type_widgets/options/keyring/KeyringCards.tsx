import "./KeyringCards.css";

import type {
    KeyringAuthorityName, KeyringConfirmationRequest, KeyringStatusResponse, ScriptApprovalState,
    ScriptSecretsOwnerView, ScriptSecretView
} from "@triliumnext/commons";
import { useCallback, useEffect, useState } from "preact/hooks";

import dialog from "../../../../services/dialog";
import { t } from "../../../../services/i18n";
import {
    deleteScriptSecret, getKeyringStatus, listScriptSecrets, withdrawApproval
} from "../../../../services/keyring";
import toast from "../../../../services/toast";
import { escapeHtml, isStandalone } from "../../../../services/utils";
import ActionButton from "../../../react/ActionButton";
import { Badge } from "../../../react/Badge";
import Button from "../../../react/Button";
import { Card, CardSection, OptionCardSection } from "../../../react/Card";
import HelpButton from "../../../react/HelpButton";
import NoItems from "../../../react/NoItems";
import NoteLink from "../../../react/NoteLink";
import ConfirmationDialog from "./ConfirmationDialog";
import { describeSecret, getKeyringMessage } from "./keyring_messages";
import ReviewDialog from "./ReviewDialog";
import SecretDialog from "./SecretDialog";

const APPROVAL_ICONS: Record<ScriptApprovalState, string> = {
    "approved": "bx bx-check-shield",
    "waiting": "bx bx-time-five",
    "changed": "bx bx-error",
    "not-runnable": "bx bx-block"
};

type OpenDialog =
    | { kind: "confirmation"; request: KeyringConfirmationRequest; title?: string }
    | { kind: "review"; owner: ScriptSecretsOwnerView }
    | { kind: "secret"; owner: ScriptSecretsOwnerView; secret?: ScriptSecretView };

/**
 * The cards _Keyring_ and _Secrets of scripts_ of the advanced options. Standalone and mobile
 * have no keyring, and their cards say so.
 */
export default function KeyringCards() {
    if (isStandalone) {
        return <>
            <UnavailableCard heading={t("keyring.title")} />
            <UnavailableCard heading={t("keyring.scripts_title")} />
        </>;
    }
    return <KeyringOptions />;
}

function KeyringOptions() {
    const { status, statusError, owners, ownersError, reload } = useKeyring();
    const [ openDialog, setOpenDialog ] = useState<OpenDialog>();

    /** Runs a request of a card, shows why it failed, and loads both cards again. */
    async function run(request: () => Promise<unknown>) {
        try {
            await request();
        } catch (e) {
            toast.showError(getKeyringMessage(e));
        }
        await reload();
    }

    async function remove(owner: ScriptSecretsOwnerView, secret: ScriptSecretView) {
        const message = t("keyring.remove_confirm", {
            name: escapeHtml(secret.name), title: escapeHtml(owner.title)
        });
        if (await dialog.confirm(message)) {
            await run(() => deleteScriptSecret(owner.noteId, secret.name,
                { expected: secret.revision }));
        }
    }

    const close = () => setOpenDialog(undefined);

    return <>
        <KeyringCard
            status={status}
            error={statusError}
            onReset={() => setOpenDialog({ kind: "confirmation", request: { kind: "reset" } })}
        />
        <ScriptSecretsCard
            owners={owners}
            error={ownersError}
            authority={status?.authority ?? null}
            onReview={(owner) => setOpenDialog({ kind: "review", owner })}
            onApprove={(owner) => setOpenDialog({
                kind: "confirmation",
                request: { kind: "approve", noteId: owner.noteId },
                title: owner.title
            })}
            onWithdraw={(owner) => void run(() => withdrawApproval(owner.noteId))}
            onEdit={(owner, secret) => setOpenDialog({ kind: "secret", owner, secret })}
            onRemove={(owner, secret) => void remove(owner, secret)}
        />

        {openDialog?.kind === "confirmation" && (
            <ConfirmationDialog
                request={openDialog.request}
                title={openDialog.title}
                onConfirmed={() => void reload()}
                onClosed={close}
            />
        )}
        {openDialog?.kind === "review" && (
            <ReviewDialog owner={openDialog.owner} onClosed={close} />
        )}
        {openDialog?.kind === "secret" && (
            <SecretDialog
                owner={openDialog.owner}
                secret={openDialog.secret}
                onSaved={() => void reload()}
                onClosed={close}
            />
        )}
    </>;
}

interface KeyringCardProps {
    status?: KeyringStatusResponse;
    error?: string;
    onReset(): void;
}

/** The store, the key and the state of the device's keyring, its items and its authority. */
function KeyringCard({ status, error, onReset }: KeyringCardProps) {
    if (status?.status.state === "unavailable") {
        return <UnavailableCard heading={t("keyring.title")} />;
    }

    return (
        <Card
            className="keyring-card"
            heading={t("keyring.title")}
            description={t("keyring.description")}
            actions={<HelpButton helpPage="d5QBXHlmyrSF" />}
        >
            {error && <ErrorSection text={error} />}
            {status && <KeyringStatusSections status={status} />}
            {status && (
                <OptionCardSection
                    label={t("keyring.reset")}
                    description={t("keyring.reset_description")}
                >
                    <Button
                        name="reset-keyring"
                        className="keyring-reset"
                        text={t("keyring.reset_button")}
                        size="micro"
                        onClick={onReset}
                    />
                </OptionCardSection>
            )}
        </Card>
    );
}

function KeyringStatusSections({ status: response }: { status: KeyringStatusResponse }) {
    const { status, itemCount, authority } = response;
    const { state, store, protector, reason, unreadable = 0 } = status;

    return <>
        <OptionCardSection
            className="keyring-state-row"
            label={t("keyring.state")}
            description={reason ? t(`keyring.reasons.${reason}`) : undefined}
        >
            <Badge
                className={`keyring-state ${state}`}
                text={t(`keyring.states.${state}`)}
                outline
            />
        </OptionCardSection>
        <OptionCardSection label={t("keyring.store")}>
            <span className="keyring-value">
                {store === "sealed-table" ? t("keyring.stores.sealed-table") : store}
            </span>
        </OptionCardSection>
        <OptionCardSection className="keyring-key" label={t("keyring.key")}>
            <span className="keyring-value">
                {protector ? t(`keyring.protectors.${protector}`) : t("keyring.no_key")}
            </span>
            <HelpButton helpPage="d5QBXHlmyrSF" />
        </OptionCardSection>
        <OptionCardSection
            label={t("keyring.items")}
            description={unreadable > 0
                ? t("keyring.unreadable", { count: unreadable })
                : undefined}
        >
            <span className="keyring-value">{t("keyring.item_count", { count: itemCount })}</span>
        </OptionCardSection>
        {authority && (
            <OptionCardSection
                className="keyring-authority"
                label={t("keyring.authority")}
                description={t(`keyring.authorities.${authority}`)}
            />
        )}
    </>;
}

interface ScriptSecretsCardProps {
    owners?: ScriptSecretsOwnerView[];
    error?: string;
    authority: KeyringAuthorityName | null;
    onReview(owner: ScriptSecretsOwnerView): void;
    onApprove(owner: ScriptSecretsOwnerView): void;
    onWithdraw(owner: ScriptSecretsOwnerView): void;
    /** Sets or replaces a secret, or adds one without `secret`. */
    onEdit(owner: ScriptSecretsOwnerView, secret?: ScriptSecretView): void;
    onRemove(owner: ScriptSecretsOwnerView, secret: ScriptSecretView): void;
}

/** The backend scripts that use secrets: their secrets and the approval of their code. */
function ScriptSecretsCard(props: ScriptSecretsCardProps) {
    const { owners, error } = props;

    return (
        <Card
            className="script-secrets-card"
            heading={t("keyring.scripts_title")}
            description={t("keyring.scripts_description")}
            actions={<HelpButton helpPage="e2SOG45X5ca2" />}
        >
            {error && <ErrorSection text={error} />}
            {owners?.length === 0 && (
                <CardSection>
                    <NoItems icon="bx bx-key" text={t("keyring.no_scripts")} size="small" />
                </CardSection>
            )}
            {owners?.map((owner) => <OwnerRow key={owner.noteId} owner={owner} {...props} />)}
        </Card>
    );
}

/** A script: its approval and what can be done with it, and a row for each of its secrets. */
function OwnerRow({ owner, authority, onReview, onApprove, onWithdraw, onEdit, onRemove }:
    ScriptSecretsCardProps & { owner: ScriptSecretsOwnerView }) {
    const { approval, hasProtectedNote } = owner;
    const isConsoleRefused = hasProtectedNote && authority === "console";
    const isApprovable = (approval === "waiting" || approval === "changed") && !isConsoleRefused;
    const description = hasProtectedNote
        ? t(isConsoleRefused ? "keyring.protected_console" : "keyring.protected_note")
        : undefined;

    return (
        <OptionCardSection
            className="script-secrets-owner"
            label={
                <span className="script-secrets-title">
                    <NoteLink notePath={owner.noteId} title={owner.title} showNoteIcon noPreview />
                    <Badge
                        className={`script-secrets-approval ${approval}`}
                        icon={APPROVAL_ICONS[approval]}
                        text={t(`keyring.approval.${approval}`)}
                        outline
                    />
                </span>
            }
            description={description}
            subSections={owner.secrets.map((secret) => (
                <SecretRow
                    key={secret.name}
                    secret={secret}
                    onEdit={() => onEdit(owner, secret)}
                    onRemove={() => onRemove(owner, secret)}
                />
            ))}
            subSectionsVisible={owner.secrets.length > 0}
        >
            <span className="tn-card-option-actions">
                <ActionButton
                    icon="bx bx-plus"
                    text={t("keyring.add_secret")}
                    onClick={() => onEdit(owner)}
                />
                {approval !== "not-runnable" && (
                    <ActionButton
                        icon="bx bx-show"
                        text={t("keyring.review")}
                        onClick={() => onReview(owner)}
                    />
                )}
                {(approval === "approved" || approval === "changed") && (
                    <ActionButton
                        icon="bx bx-shield-x"
                        text={t("keyring.withdraw")}
                        onClick={() => onWithdraw(owner)}
                    />
                )}
            </span>
            {isApprovable && (
                <Button
                    name={`approve-${owner.noteId}`}
                    className="script-secrets-approve"
                    text={t("keyring.approve")}
                    size="micro"
                    onClick={() => onApprove(owner)}
                />
            )}
        </OptionCardSection>
    );
}

interface SecretRowProps {
    secret: ScriptSecretView;
    onEdit(): void;
    onRemove(): void;
}

/** A secret of a script: set or not, where it goes, and its field. */
function SecretRow({ secret, onEdit, onRemove }: SecretRowProps) {
    return (
        <OptionCardSection
            className="script-secret"
            label={
                <span className="script-secret-name">
                    <code>{secret.name}</code>
                    <Badge
                        className={`script-secret-state ${secret.isSet ? "set" : "not-set"}`}
                        text={t(secret.isSet ? "keyring.secret_set" : "keyring.secret_not_set")}
                        outline
                    />
                </span>
            }
            description={describeSecret(secret) || undefined}
        >
            <span className="tn-card-option-actions">
                <ActionButton
                    icon="bx bx-edit"
                    text={t(secret.isSet ? "keyring.replace_secret" : "keyring.set_secret")}
                    onClick={onEdit}
                />
                {secret.isSet && (
                    <ActionButton
                        className="destructive-action-icon"
                        icon="bx bx-trash"
                        text={t("keyring.remove_secret")}
                        onClick={onRemove}
                    />
                )}
            </span>
        </OptionCardSection>
    );
}

function UnavailableCard({ heading }: { heading: string }) {
    return (
        <Card className="keyring-unavailable" heading={heading}>
            <CardSection>
                <NoItems icon="bx bx-lock-alt" text={t("keyring.not_available")} size="small" />
            </CardSection>
        </Card>
    );
}

function ErrorSection({ text }: { text: string }) {
    return (
        <CardSection>
            <NoItems icon="bx bx-error-circle" text={text} size="small" />
        </CardSection>
    );
}

/** The status of the keyring and the list of scripts, loaded together, each with its error. */
function useKeyring() {
    const [ status, setStatus ] = useState<KeyringStatusResponse>();
    const [ statusError, setStatusError ] = useState<string>();
    const [ owners, setOwners ] = useState<ScriptSecretsOwnerView[]>();
    const [ ownersError, setOwnersError ] = useState<string>();

    const reload = useCallback(async () => {
        const [ statusAnswer, listAnswer ] = await Promise.allSettled([
            getKeyringStatus(), listScriptSecrets()
        ]);
        if (statusAnswer.status === "fulfilled") {
            setStatus(statusAnswer.value);
            setStatusError(undefined);
        } else {
            setStatusError(getKeyringMessage(statusAnswer.reason));
        }
        if (listAnswer.status === "fulfilled") {
            setOwners(listAnswer.value.owners);
            setOwnersError(undefined);
        } else {
            setOwners(undefined);
            setOwnersError(getKeyringMessage(listAnswer.reason));
        }
    }, []);

    useEffect(() => {
        void reload();
    }, [ reload ]);

    return { status, statusError, owners, ownersError, reload };
}
