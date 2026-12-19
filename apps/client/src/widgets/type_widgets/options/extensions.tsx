import "./extensions.css";

import type { ExtensionList as ExtensionListData, ExtensionSettingDefinition, InstalledExtension } from "@triliumnext/commons";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";

import dialog from "../../../services/dialog";
import { t } from "../../../services/i18n";
import server from "../../../services/server";
import { applyThemeFromOptions } from "../../../services/theme";
import toast from "../../../services/toast";
import { reloadFrontendApp } from "../../../services/utils";
import Alert from "../../react/Alert";
import Button from "../../react/Button";
import { Card, CardSection } from "../../react/Card";
import Dropdown from "../../react/Dropdown";
import { FormListItem } from "../../react/FormList";
import FormSelect from "../../react/FormSelect";
import FormTextArea from "../../react/FormTextArea";
import FormTextBox from "../../react/FormTextBox";
import FormToggle from "../../react/FormToggle";
import { useTriliumEvent } from "../../react/hooks/events";
import { useTriliumOption } from "../../react/hooks/options";
import Modal from "../../react/Modal";
import NoItems from "../../react/NoItems";

/** Which installed extensions a list shows. */
export type ExtensionFilter = "plugins" | "themes" | "frontend" | "backend";

/**
 * The installed extensions that a Content Manager page is about, as cards in the style of the
 * settings pages: the logo where the extension has one, the name and the author, the description,
 * then the download count and the release date. Plugins have a switch, themes a button to use them.
 */
export function ExtensionList({ filter, heading, emptyText }: {
    filter: ExtensionFilter,
    heading?: string,
    /** Shown when nothing matches. Without it an empty list renders nothing. */
    emptyText?: string
}) {
    const data = useExtensions();
    const [ needsReload, setNeedsReload ] = useState(false);
    const [ settingsOf, setSettingsOf ] = useState<InstalledExtension>();

    if (!data) return null;
    const extensions = data.extensions.filter((extension) => matchesFilter(extension, filter));
    if (!extensions.length) {
        return emptyText ? <NoItems icon="bx bx-package" text={emptyText} /> : null;
    }
    const hasBackend = extensions.some(({ manifest }) => manifest.backend?.length);

    return (
        <div className="extension-list">
            {needsReload && (
                <Alert type="info" className="extension-list-reload">
                    <span>{t("extensions.reload_to_apply")}</span>
                    <Button text={t("extensions.reload")} size="small" onClick={() => reloadFrontendApp("extension changed")} />
                </Alert>
            )}
            {hasBackend && !data.backendScriptingEnabled && (
                <Alert type="warning">{t("extensions.backend_scripting_disabled")}</Alert>
            )}
            <Card heading={heading}>
                {extensions.map((extension) => (
                    <ExtensionItem
                        key={extension.manifest.id}
                        extension={extension}
                        onChanged={(reload) => {
                            if (reload) setNeedsReload(true);
                            notifyExtensionsChanged();
                        }}
                        onOpenSettings={() => setSettingsOf(extension)}
                    />
                ))}
            </Card>
            {settingsOf && (
                <ExtensionSettingsModal
                    extension={settingsOf}
                    onHidden={() => setSettingsOf(undefined)}
                    onSaved={() => {
                        if (settingsOf.manifest.type === "theme") {
                            void applyThemeFromOptions();
                        } else {
                            setNeedsReload(true);
                        }
                        notifyExtensionsChanged();
                    }}
                />
            )}
        </div>
    );
}

/** The button that installs an extension from a `.zip` or from a repository. */
export function InstallExtensionButton() {
    const fileRef = useRef<HTMLInputElement>(null);

    return (
        <>
            <Dropdown
                className="install-extension-button"
                text={<><span className="bx bx-plus" /> {t("extensions.install")}</>}
                title={t("extensions.install")}
                mobileBottomSheet
            >
                <FormListItem icon="bx bx-file" onClick={() => fileRef.current?.click()}>
                    {t("extensions.install_from_file")}
                </FormListItem>
                <FormListItem icon="bx bx-link" onClick={() => void installFromUrl()}>
                    {t("extensions.install_from_url")}
                </FormListItem>
            </Dropdown>
            <input
                ref={fileRef}
                type="file"
                accept=".zip,application/zip"
                className="install-extension-file"
                onChange={(e) => {
                    const input = e.currentTarget;
                    const file = input.files?.[0];
                    input.value = "";
                    if (file) void installFromFile(file);
                }}
            />
        </>
    );
}

function ExtensionItem({ extension, onChanged, onOpenSettings }: {
    extension: InstalledExtension,
    onChanged: (needsReload: boolean) => void,
    onOpenSettings: () => void
}) {
    const { manifest } = extension;
    const [ theme, setTheme ] = useTriliumOption("theme");
    const [ enabled, setEnabled ] = useState(extension.enabled);
    useEffect(() => setEnabled(extension.enabled), [ extension.enabled ]);
    const isTheme = manifest.type === "theme";
    const isActiveTheme = isTheme && theme === extension.themeValue;
    const link = manifest.repository ?? extension.source.url;

    return (
        <CardSection className="extension-item">
            <ExtensionIcon extension={extension} />
            <div className="extension-item-body">
                <div className="extension-item-title">
                    <span className="extension-item-name">{manifest.name}</span>
                    {manifest.author && <span className="extension-item-author">{t("extensions.by_author", { author: manifest.author })}</span>}
                    <span className="extension-item-version">{manifest.version}</span>
                </div>
                {manifest.description && <div className="extension-item-description">{manifest.description}</div>}
                <div className="extension-item-meta">
                    <span title={t("extensions.downloads")}>
                        <span className="bx bx-download" />
                        {extension.downloads === undefined
                            ? t("extensions.downloads_unknown")
                            : t("extensions.download_count", { count: extension.downloads, formatted: extension.downloads.toLocaleString() })}
                    </span>
                    <span title={t("extensions.release_date")}>
                        <span className="bx bx-calendar" />
                        {formatDate(extension.releaseDate)}
                    </span>
                </div>
            </div>
            <div className="extension-item-actions">
                {isTheme ? (
                    isActiveTheme
                        ? <span className="extension-item-in-use">{t("extensions.theme_in_use")}</span>
                        : <Button text={t("extensions.use_theme")} size="small" onClick={() => extension.themeValue && void setTheme(extension.themeValue)} />
                ) : (
                    <FormToggle
                        switchOnName="" switchOffName=""
                        currentValue={enabled}
                        switchOnTooltip={t("content_manager.toggle_enable")}
                        switchOffTooltip={t("content_manager.toggle_disable")}
                        onChange={async (willEnable) => {
                            setEnabled(willEnable);
                            await server.put(`extensions/${manifest.id}/enabled`, { enabled: willEnable });
                            onChanged(true);
                        }}
                    />
                )}
                <Dropdown
                    className="extension-item-menu"
                    buttonClassName="bx bx-dots-vertical-rounded"
                    hideToggleArrow noSelectButtonStyle iconAction
                    mobileBottomSheet
                    title={t("extensions.menu")}
                >
                    {!!manifest.settings?.length && (
                        <FormListItem icon="bx bx-cog" onClick={onOpenSettings}>{t("extensions.settings")}</FormListItem>
                    )}
                    {extension.source.kind !== "file" && (
                        <FormListItem icon="bx bx-refresh" onClick={() => void update(extension, onChanged)}>
                            {t("extensions.update")}
                        </FormListItem>
                    )}
                    {link && (
                        <FormListItem icon="bx bx-link-external" onClick={() => window.open(link, "_blank", "noopener")}>
                            {t("extensions.open_repository")}
                        </FormListItem>
                    )}
                    <FormListItem
                        icon="bx bx-trash destructive-action-icon"
                        onClick={() => void uninstall(extension, isActiveTheme, onChanged)}
                    >{t("extensions.uninstall")}</FormListItem>
                </Dropdown>
            </div>
        </CardSection>
    );
}

/** The logo of an extension: its image, else its Boxicons class. An extension without one has none. */
function ExtensionIcon({ extension }: { extension: InstalledExtension }) {
    if (extension.iconUrl) {
        return <img className="extension-item-icon" src={extension.iconUrl} alt="" />;
    }
    const icon = extension.manifest.icon;
    if (icon && /^bx[sl]?-/.test(icon)) {
        return <span className={`extension-item-icon bx ${icon}`} />;
    }
    return null;
}

function ExtensionSettingsModal({ extension, onHidden, onSaved }: {
    extension: InstalledExtension,
    onHidden: () => void,
    onSaved: () => void
}) {
    const [ values, setValues ] = useState(extension.settings);
    const [ show, setShow ] = useState(true);

    return (
        <Modal
            className="extension-settings-modal"
            title={t("extensions.settings_title", { name: extension.manifest.name })}
            size="md"
            stackable
            portal
            show={show}
            onHidden={onHidden}
            onSubmit={async () => {
                await server.put(`extensions/${extension.manifest.id}/settings`, values);
                setShow(false);
                onSaved();
            }}
            footer={<Button text={t("extensions.save")} kind="primary" />}
        >
            {(extension.manifest.settings ?? []).map((setting) => (
                <div key={setting.key} className="extension-setting">
                    <label className="extension-setting-label">{setting.label}</label>
                    {setting.description && <div className="extension-setting-description">{setting.description}</div>}
                    <SettingControl
                        setting={setting}
                        value={values[setting.key]}
                        onChange={(value) => setValues({ ...values, [setting.key]: value })}
                    />
                </div>
            ))}
        </Modal>
    );
}

function SettingControl({ setting, value, onChange }: {
    setting: ExtensionSettingDefinition,
    value: string | number | boolean | undefined,
    onChange: (value: string | number | boolean) => void
}) {
    switch (setting.type) {
        case "boolean":
            return <FormToggle switchOnName="" switchOffName="" currentValue={value === true} onChange={onChange} />;
        case "number":
            return (
                <FormTextBox
                    type="number" min={setting.min} max={setting.max} step={setting.step}
                    currentValue={String(value ?? "")}
                    onChange={(text) => {
                        const number = Number(text);
                        if (text !== "" && Number.isFinite(number)) onChange(number);
                    }}
                />
            );
        case "select":
            return (
                <FormSelect
                    values={setting.options ?? []} keyProperty="value" titleProperty="label"
                    currentValue={String(value ?? "")} onChange={onChange}
                />
            );
        case "textarea":
            return <FormTextArea currentValue={String(value ?? "")} onChange={onChange} rows={4} />;
        case "color":
            return <FormTextBox type="color" currentValue={String(value ?? "#000000")} onChange={onChange} />;
        default:
            return <FormTextBox currentValue={String(value ?? "")} onChange={onChange} />;
    }
}

/** The lists on screen, read again after an install: froca reports no change to notes it has not loaded. */
const listeners = new Set<() => void>();

function notifyExtensionsChanged() {
    for (const listener of listeners) listener();
}

/** The installed extensions, read again after an install and whenever a loaded extension note changes. */
function useExtensions() {
    const [ data, setData ] = useState<ExtensionListData>();
    const refresh = useCallback(async () => setData(await server.get<ExtensionListData>("extensions")), []);
    useEffect(() => {
        void refresh();
        const listener = () => void refresh();
        listeners.add(listener);
        return () => { listeners.delete(listener); };
    }, [ refresh ]);
    useTriliumEvent("entitiesReloaded", ({ loadResults }) => {
        if (loadResults.getNoteIds().some((noteId) => noteId.startsWith("_extension"))) {
            void refresh();
        }
    });
    return data;
}

function matchesFilter({ manifest }: InstalledExtension, filter: ExtensionFilter) {
    switch (filter) {
        case "themes": return manifest.type === "theme";
        case "plugins": return manifest.type === "plugin";
        case "frontend": return !!(manifest.frontend?.length || manifest.widgets?.length || manifest.styles?.length);
        case "backend": return !!manifest.backend?.length;
    }
}

async function installFromFile(file: File) {
    if (!await confirmInstall()) return;
    try {
        const { manifest } = await server.upload("extensions/upload", file, undefined, "POST") as { manifest: { name: string } };
        notifyExtensionsChanged();
        toast.showMessage(t("extensions.installed", { name: manifest.name }));
    } catch (e) {
        toast.showError(t("extensions.install_failed", { message: describeError(e) }));
    }
}

async function installFromUrl() {
    const url = await dialog.prompt({
        title: t("extensions.install_from_url"),
        message: t("extensions.install_from_url_message")
    });
    if (!url?.trim() || !await confirmInstall()) return;
    toast.showMessage(t("extensions.downloading"), 3000, "bx bx-download");
    const { manifest } = await server.post<{ manifest: { name: string } }>("extensions/install-url", { url });
    notifyExtensionsChanged();
    toast.showMessage(t("extensions.installed", { name: manifest.name }));
}

async function update(extension: InstalledExtension, onChanged: (needsReload: boolean) => void) {
    toast.showMessage(t("extensions.downloading"), 3000, "bx bx-download");
    const { manifest } = await server.post<{ manifest: { version: string } }>(`extensions/${extension.manifest.id}/update`);
    toast.showMessage(manifest.version === extension.manifest.version
        ? t("extensions.up_to_date", { name: extension.manifest.name })
        : t("extensions.updated", { name: extension.manifest.name, version: manifest.version }));
    onChanged(true);
}

async function uninstall(extension: InstalledExtension, isActiveTheme: boolean, onChanged: (needsReload: boolean) => void) {
    if (!await dialog.confirm(t("extensions.uninstall_confirm", { name: extension.manifest.name }))) return;
    await server.remove(`extensions/${extension.manifest.id}`);
    onChanged(extension.manifest.type === "plugin" || isActiveTheme);
}

function confirmInstall() {
    return dialog.confirm(t("extensions.install_warning"));
}

function describeError(e: unknown) {
    const response = (e as { responseText?: string })?.responseText;
    if (response) {
        try {
            return JSON.parse(response).message ?? response;
        } catch {
            return response;
        }
    }
    return e instanceof Error ? e.message : String(e);
}

function formatDate(date: string) {
    const parsed = new Date(date);
    return Number.isNaN(parsed.getTime()) ? date : parsed.toLocaleDateString();
}
