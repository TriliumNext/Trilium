import "./plugin_install_dialog.css";

import type {
    ManagedPlugin, PluginManifest, PluginNoteTypeManifest, PluginPermission, PluginResourceManifest
} from "@triliumnext/commons";
import { isBundledResource } from "@triliumnext/commons/src/lib/plugin_manifest.js";
import type { ComponentChildren } from "preact";

import { t } from "../../../services/i18n";
import { formatSize } from "../../../services/utils";
import Button from "../../react/Button";
import { Card, CardSection, OptionCardSection } from "../../react/Card";
import Icon from "../../react/Icon";
import Modal from "../../react/Modal";

/** A package that the user chose, waiting for them to confirm its installation. */
export interface PendingPluginInstall {
    file: File;
    manifest: PluginManifest;
}

interface PluginInstallDialogProps {
    pending: PendingPluginInstall | undefined;
    /** The installed plugin of the same ID, which the package replaces. */
    installed: ManagedPlugin | undefined;
    onConfirm: (pending: PendingPluginInstall) => void;
    onHidden: () => void;
}

/** Shows what the manifest of a plugin package declares, before the package is uploaded. */
export default function PluginInstallDialog({ pending, installed, onConfirm, onHidden }: PluginInstallDialogProps) {
    const manifest = pending?.manifest;
    return (
        <Modal
            className="plugin-install-dialog"
            title={t("plugin_settings.install_dialog.title")}
            size="lg"
            show={!!pending}
            stackable
            scrollable
            portal
            onHidden={onHidden}
            footer={<>
                <Button text={t("plugin_settings.install_dialog.cancel")} onClick={onHidden} />
                <Button
                    name="confirm-plugin-install"
                    kind="primary"
                    text={installed
                        ? t("plugin_settings.install_dialog.replace")
                        : t("plugin_settings.install_dialog.install")}
                    onClick={() => pending && onConfirm(pending)}
                />
            </>}
        >
            {manifest && <>
                <Card>
                    <OptionCardSection
                        label={manifest.name}
                        description={`${t("plugin_settings.version", { version: manifest.version })} · ${manifest.id}`}
                    />
                    {installed && <ReplacementNotice manifest={manifest} installed={installed} />}
                    <Notice kind="note" icon="bx bx-shield-quarter">{t("plugin_settings.install_dialog.trust")}</Notice>
                </Card>

                <Card heading={t("plugin_settings.install_dialog.note_types")}>
                    {manifest.noteTypes?.length
                        ? manifest.noteTypes.map((noteType) => <NoteTypeSection key={noteType.mime} noteType={noteType} />)
                        : <Notice kind="warning" icon="bx bx-error">{t("plugin_settings.install_dialog.no_note_types")}</Notice>}
                </Card>

                <Card heading={t("plugin_settings.install_dialog.permissions")}>
                    {manifest.permissions?.length
                        ? manifest.permissions.map((permission) => <PermissionSection key={permission} permission={permission} />)
                        : <Notice kind="muted" icon="bx bx-check-shield">{t("plugin_settings.install_dialog.no_permissions")}</Notice>}
                </Card>

                {!!manifest.resources?.length && (
                    <Card heading={t("plugin_settings.install_dialog.resources")}>
                        {manifest.resources.map((resource) => <ResourceSection key={resource.id} resource={resource} />)}
                    </Card>
                )}
            </>}
        </Modal>
    );
}

/** A statement about the package as a whole, marked by its icon and color. */
function Notice({ kind, icon, children }: { kind: "warning" | "note" | "muted"; icon: string; children: ComponentChildren }) {
    return (
        <CardSection className={`plugin-install-notice plugin-install-notice-${kind}`}>
            <Icon icon={icon} />
            <span>{children}</span>
        </CardSection>
    );
}

function ReplacementNotice({ manifest, installed }: { manifest: PluginManifest; installed: ManagedPlugin }) {
    const message = installed.manifest.version === manifest.version
        ? t("plugin_settings.install_dialog.replace_same_version", { version: manifest.version })
        : t("plugin_settings.install_dialog.replace_version", {
            installedVersion: installed.manifest.version, version: manifest.version
        });
    return (
        <Notice kind="warning" icon="bx bx-error">
            {message}
            {installed.disabled && ` ${t("plugin_settings.install_dialog.stays_disabled")}`}
        </Notice>
    );
}

function NoteTypeSection({ noteType }: { noteType: PluginNoteTypeManifest }) {
    const facts = [
        noteType.mime,
        noteType.extensions?.length && t("plugin_settings.install_dialog.extensions", {
            extensions: noteType.extensions.map((extension) => `.${extension}`).join(", ")
        }),
        noteType.editor === "split"
            ? t("plugin_settings.install_dialog.split_editor")
            : t("plugin_settings.install_dialog.own_editor"),
        noteType.highlight && t("plugin_settings.install_dialog.highlight")
    ].filter((fact): fact is string => !!fact);

    return (
        <OptionCardSection
            className="plugin-install-item"
            label={<><Icon icon={`bx ${noteType.icon ?? "bx-extension"}`} />{noteType.title}</>}
            description={facts.join(" · ")}
        />
    );
}

const PERMISSIONS: Record<PluginPermission, { icon: string; title: () => string; description: () => string }> = {
    downloads: {
        icon: "bx bx-download",
        title: () => t("plugin_settings.install_dialog.permission_downloads_title"),
        description: () => t("plugin_settings.install_dialog.permission_downloads")
    }
};

function PermissionSection({ permission }: { permission: PluginPermission }) {
    const { icon, title, description } = PERMISSIONS[permission];
    return (
        <OptionCardSection
            className="plugin-install-item"
            label={<><Icon icon={icon} />{title()}</>}
            description={description()}
        />
    );
}

function ResourceSection({ resource }: { resource: PluginResourceManifest }) {
    if (isBundledResource(resource)) {
        return (
            <OptionCardSection
                className="plugin-install-item"
                label={<><Icon icon="bx bx-package" />{resource.id}</>}
                description={t("plugin_settings.install_dialog.bundled_resource", { file: resource.file })}
            />
        );
    }
    return (
        <OptionCardSection
            className="plugin-install-item"
            label={<><Icon icon="bx bx-cloud-download" />{resource.title}</>}
            description={<>
                {resource.description}
                <br />
                {t("plugin_settings.install_dialog.downloaded_resource", {
                    work: resource.work, author: resource.author, license: resource.license,
                    size: formatSize(resource.size), host: new URL(resource.url).host
                })}
            </>}
        />
    );
}
