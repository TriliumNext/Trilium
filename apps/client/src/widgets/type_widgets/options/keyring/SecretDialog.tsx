import "./SecretDialog.css";

import type { ScriptSecretsOwnerView, ScriptSecretView, SecretBinding } from "@triliumnext/commons";
import { useState } from "preact/hooks";

import { t } from "../../../../services/i18n";
import { putScriptSecret } from "../../../../services/keyring";
import Admonition, { PlainHttpSecretNotice } from "../../../react/Admonition";
import Button from "../../../react/Button";
import FormCheckbox from "../../../react/FormCheckbox";
import FormGroup from "../../../react/FormGroup";
import FormSelect from "../../../react/FormSelect";
import FormTextBox from "../../../react/FormTextBox";
import Modal from "../../../react/Modal";
import { getKeyringMessage } from "./keyring_messages";

interface SecretDialogProps {
    owner: ScriptSecretsOwnerView;
    /** The secret to set or replace, or none to add one by its name. */
    secret?: ScriptSecretView;
    onSaved(): void;
    onClosed(): void;
}

/** The fields of a binding as the form holds them. */
export interface BindingFields {
    origin: string;
    placement: "header" | "query";
    header: string;
    prefix: string;
    query: string;
    pathPrefix: string;
    methods: string;
    allowPrivate: boolean;
    allowLoopback: boolean;
}

/**
 * Sets or replaces a secret of a script, with the destination that `api.secrets.fetch()` sends it
 * to. The destination changes only together with the value, and no value is ever shown.
 */
export default function SecretDialog({ owner, secret, onSaved, onClosed }: SecretDialogProps) {
    const [ isShown, setIsShown ] = useState(true);
    const [ name, setName ] = useState(secret?.name ?? "");
    const [ value, setValue ] = useState("");
    const [ isBound, setIsBound ] = useState(!!secret?.binding);
    const [ fields, setFields ] = useState(() => toBindingFields(secret?.binding));
    const [ error, setError ] = useState<string>();
    const [ isBusy, setIsBusy ] = useState(false);
    const change = (update: Partial<BindingFields>) => setFields({ ...fields, ...update });

    async function submit() {
        if (isBusy) {
            return;
        }
        setIsBusy(true);
        setError(undefined);
        const current = owner.secrets.find((candidate) => candidate.name === name);
        try {
            await putScriptSecret(owner.noteId, name, {
                value,
                ...(isBound ? { binding: toBinding(fields) } : {}),
                expected: current?.revision ?? 0
            });
            onSaved();
            setIsShown(false);
        } catch (e) {
            setError(getKeyringMessage(e));
        } finally {
            setIsBusy(false);
        }
    }

    return (
        <Modal
            className="keyring-secret-dialog"
            size="md"
            scrollable
            stackable
            portal
            title={t("keyring.secret_dialog_title", { title: owner.title })}
            show={isShown}
            onHidden={onClosed}
            onSubmit={() => void submit()}
            footer={<>
                <Button text={t("common.cancel")} onClick={() => setIsShown(false)} />
                <Button
                    name="save-secret"
                    kind="primary"
                    text={t("common.save")}
                    disabled={isBusy || !name}
                />
            </>}
        >
            <PlainHttpSecretNotice />
            <FormGroup
                name="secret-name"
                label={t("keyring.secret_name")}
                description={secret ? undefined : t("keyring.secret_name_description")}
            >
                <FormTextBox
                    currentValue={name}
                    onChange={setName}
                    disabled={!!secret}
                    autocomplete="off"
                    spellcheck={false}
                />
            </FormGroup>
            <FormGroup
                name="secret-value"
                label={t("keyring.secret_value")}
                description={t("keyring.secret_value_description")}
            >
                <FormTextBox
                    type="password"
                    autocomplete="new-password"
                    currentValue={value}
                    onChange={setValue}
                    autoFocus
                />
            </FormGroup>
            <FormCheckbox
                name="secret-binding"
                label={t("keyring.binding")}
                hint={t("keyring.binding_description")}
                currentValue={isBound}
                onChange={setIsBound}
            />
            {isBound && <BindingFieldsGroup fields={fields} onChange={change} />}
            {error && <Admonition type="caution">{error}</Admonition>}
        </Modal>
    );
}

interface BindingFieldsGroupProps {
    fields: BindingFields;
    onChange(update: Partial<BindingFields>): void;
}

/** The destination of a secret: the origin, where the credential goes, and the limits. */
function BindingFieldsGroup({ fields, onChange }: BindingFieldsGroupProps) {
    const placements = [
        { value: "header", label: t("keyring.placement_header") },
        { value: "query", label: t("keyring.placement_query") }
    ];

    return (
        <div className="secret-binding-fields">
            <FormGroup
                name="secret-origin"
                label={t("keyring.origin")}
                description={t("keyring.origin_description")}
            >
                <FormTextBox
                    type="url"
                    spellcheck={false}
                    currentValue={fields.origin}
                    onChange={(origin) => onChange({ origin })}
                />
            </FormGroup>
            <FormGroup name="secret-placement" label={t("keyring.placement")}>
                <FormSelect
                    values={placements}
                    keyProperty="value"
                    titleProperty="label"
                    currentValue={fields.placement}
                    onChange={(placement) => onChange({
                        placement: placement === "query" ? "query" : "header"
                    })}
                />
            </FormGroup>
            {fields.placement === "header" ? <>
                <FormGroup name="secret-header" label={t("keyring.header_name")}>
                    <FormTextBox
                        spellcheck={false}
                        currentValue={fields.header}
                        onChange={(header) => onChange({ header })}
                    />
                </FormGroup>
                <FormGroup
                    name="secret-prefix"
                    label={t("keyring.header_prefix")}
                    description={t("keyring.header_prefix_description")}
                >
                    <FormTextBox
                        spellcheck={false}
                        currentValue={fields.prefix}
                        onChange={(prefix) => onChange({ prefix })}
                    />
                </FormGroup>
            </> : (
                <FormGroup name="secret-query" label={t("keyring.query_name")}>
                    <FormTextBox
                        spellcheck={false}
                        currentValue={fields.query}
                        onChange={(query) => onChange({ query })}
                    />
                </FormGroup>
            )}
            <FormGroup
                name="secret-path-prefix"
                label={t("keyring.path_prefix")}
                description={t("keyring.path_prefix_description")}
            >
                <FormTextBox
                    spellcheck={false}
                    currentValue={fields.pathPrefix}
                    onChange={(pathPrefix) => onChange({ pathPrefix })}
                />
            </FormGroup>
            <FormGroup
                name="secret-methods"
                label={t("keyring.methods")}
                description={t("keyring.methods_description")}
            >
                <FormTextBox
                    spellcheck={false}
                    currentValue={fields.methods}
                    onChange={(methods) => onChange({ methods })}
                />
            </FormGroup>
            <div className="secret-network">
                <FormCheckbox
                    name="secret-allow-private"
                    label={t("keyring.allow_private")}
                    currentValue={fields.allowPrivate}
                    onChange={(allowPrivate) => onChange({ allowPrivate })}
                />
                <FormCheckbox
                    name="secret-allow-loopback"
                    label={t("keyring.allow_loopback")}
                    currentValue={fields.allowLoopback}
                    onChange={(allowLoopback) => onChange({ allowLoopback })}
                />
                <small className="form-text">{t("keyring.network_description")}</small>
            </div>
        </div>
    );
}

/** The fields of a stored binding, or the defaults of a token in the `Authorization` header. */
export function toBindingFields(binding?: SecretBinding): BindingFields {
    const header = binding && "header" in binding.placement ? binding.placement : null;
    const query = binding && "query" in binding.placement ? binding.placement.query : null;
    return {
        origin: binding?.origin ?? "",
        placement: query === null ? "header" : "query",
        header: header?.header ?? (query === null ? "Authorization" : ""),
        prefix: header ? header.prefix ?? "" : (query === null ? "Bearer " : ""),
        query: query ?? "",
        pathPrefix: binding?.pathPrefix ?? "",
        methods: binding?.methods?.join(", ") ?? "",
        allowPrivate: binding?.network?.allowPrivate ?? false,
        allowLoopback: binding?.network?.allowLoopback ?? false
    };
}

/** The binding of the fields, which the server checks. The prefix keeps its spaces. */
export function toBinding(fields: BindingFields): SecretBinding {
    const placement = fields.placement === "header"
        ? { header: fields.header.trim(), ...(fields.prefix ? { prefix: fields.prefix } : {}) }
        : { query: fields.query.trim() };
    const methods = fields.methods.split(/[\s,]+/).filter(Boolean)
        .map((method) => method.toUpperCase());
    const pathPrefix = fields.pathPrefix.trim();
    const isLocal = fields.allowPrivate || fields.allowLoopback;
    return {
        origin: fields.origin.trim(),
        placement,
        ...(pathPrefix ? { pathPrefix } : {}),
        ...(methods.length > 0 ? { methods } : {}),
        ...(isLocal ? {
            network: { allowPrivate: fields.allowPrivate, allowLoopback: fields.allowLoopback }
        } : {})
    };
}
