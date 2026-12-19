import "./plugins.css";

import type { ManagedPlugin, PluginManagementResponse, PluginManifest } from "@triliumnext/commons";
import { useCallback, useEffect, useState } from "preact/hooks";

import appContext from "../../../components/app_context";
import { readPluginPackageManifest } from "../../../plugins/plugin_package";
import dialog from "../../../services/dialog";
import { t } from "../../../services/i18n";
import type LoadResults from "../../../services/load_results";
import server from "../../../services/server";
import toast from "../../../services/toast";
import { escapeHtml, getErrorMessage, isElectron, isStandalone, reloadFrontendApp } from "../../../services/utils";
import ActionButton from "../../react/ActionButton";
import Admonition from "../../react/Admonition";
import Button from "../../react/Button";
import { Card, OptionCardSection } from "../../react/Card";
import { FormFileUploadButton } from "../../react/FormFileUpload";
import FormToggle from "../../react/FormToggle";
import { useTriliumEvent } from "../../react/hooks/events";
import NoItems from "../../react/NoItems";
import OptionsPageHeader from "./components/OptionsPageHeader";
import PluginInstallDialog, { type PendingPluginInstall } from "./plugin_install_dialog";

const PLUGIN_HELP_PAGE = "L62QA7B2XPUT";

export default function PluginSettings() {
    const [ response, setResponse ] = useState<PluginManagementResponse>();
    const [ isBusy, setIsBusy ] = useState(false);
    const [ isReloadNeeded, setIsReloadNeeded ] = useState(false);
    const [ pending, setPending ] = useState<PendingPluginInstall>();

    const refresh = useCallback(() => {
        server.get<PluginManagementResponse>("plugins/management").then(setResponse);
    }, []);

    useEffect(refresh, [ refresh ]);
    useTriliumEvent("entitiesReloaded", ({ loadResults }) => {
        if (touchesPlugins(loadResults)) {
            refresh();
            setIsReloadNeeded(true);
        }
    });

    const change = useCallback(async (action: () => Promise<void>) => {
        setIsBusy(true);
        try {
            await action();
            setIsReloadNeeded(true);
        } finally {
            setIsBusy(false);
            refresh();
        }
    }, [ refresh ]);

    const install = useCallback((file: File) => change(async () => {
        try {
            const manifest = await server.upload("plugins", file, undefined, "POST") as PluginManifest;
            toast.showMessage(t("plugin_settings.installed", { name: manifest.name, version: manifest.version }));
        } catch (e) {
            toast.showError(t("plugin_settings.install_failed", { message: getUploadErrorMessage(e) }));
        }
    }), [ change ]);

    const review = useCallback(async (file: File) => {
        try {
            setPending({ file, manifest: await readPluginPackageManifest(file) });
        } catch (e) {
            toast.showError(t("plugin_settings.install_failed", { message: getErrorMessage(e) }));
        }
    }, []);

    const pluginsEnabled = response?.pluginsEnabled ?? true;

    if (!pluginsEnabled) {
        return (
            <>
                <OptionsPageHeader helpUrl={PLUGIN_HELP_PAGE} />
                {isElectron() || isStandalone ? (
                    <NoItems icon="bx bx-extension" text={t("plugin_settings.disabled_in_settings")}>
                        <Button
                            text={t("plugin_settings.open_security_settings")}
                            icon="bx-shield"
                            onClick={() => appContext.triggerCommand("showOptions", { section: "_optionsSecurity" })}
                        />
                    </NoItems>
                ) : (
                    <NoItems icon="bx bx-extension" text={t("plugin_settings.disabled_in_config")} />
                )}
            </>
        );
    }

    return (
        <>
            <OptionsPageHeader
                helpUrl={PLUGIN_HELP_PAGE}
                below={
                    <div className="plugin-settings-header-row">
                        <p className="plugin-settings-description">{t("plugin_settings.description")}</p>

                        <FormFileUploadButton
                            name="install-plugin-button"
                            size="micro" icon="bx-upload"
                            text={t("plugin_settings.install")}
                            accept=".triliumplugin"
                            clearAfterChange
                            disabled={isBusy}
                            onChange={(files) => {
                                const file = files?.[0];
                                if (file) void review(file);
                            }}
                        />
                    </div>
                }
            />

            {isReloadNeeded && (
                <Admonition type="note" className="plugin-settings-reload">
                    <span>{t("plugin_settings.reload_required")}</span>
                    <Button
                        text={t("plugin_settings.reload")}
                        size="micro"
                        onClick={() => reloadFrontendApp("plugin settings changed")}
                    />
                </Admonition>
            )}

            {response && (
                <PluginList plugins={response.plugins} isBusy={isBusy} change={change} />
            )}

            <PluginInstallDialog
                pending={pending}
                installed={pending && response?.plugins.find(({ manifest }) => manifest.id === pending.manifest.id)}
                onConfirm={({ file }) => {
                    setPending(undefined);
                    void install(file);
                }}
                onHidden={() => setPending(undefined)}
            />
        </>
    );
}

function PluginList({ plugins, isBusy, change }: {
    plugins: ManagedPlugin[];
    isBusy: boolean;
    change: (action: () => Promise<void>) => Promise<void>;
}) {
    if (!plugins.length) {
        return <NoItems icon="bx bx-extension" text={t("plugin_settings.no_plugins")} />;
    }

    return (
        <Card filterExtraKeywords={t("plugin_settings.description")}>
            {plugins.map(({ manifest, disabled }) => (
                <OptionCardSection
                    key={manifest.id}
                    className={disabled ? "plugin-disabled" : undefined}
                    label={manifest.name}
                    description={describePlugin(manifest)}
                    actions={
                        <ActionButton
                            className="destructive-action-icon"
                            icon="bx bx-trash"
                            text={t("plugin_settings.remove")}
                            disabled={isBusy}
                            onClick={async () => {
                                const message = t("plugin_settings.remove_confirmation", { name: escapeHtml(manifest.name) });
                                if (await dialog.confirm(message)) {
                                    await change(() => server.remove(`plugins/${manifest.id}`));
                                }
                            }}
                        />
                    }
                >
                    <FormToggle
                        currentValue={!disabled}
                        disabled={isBusy}
                        switchOnTooltip={t("plugin_settings.enable")}
                        switchOffTooltip={t("plugin_settings.disable")}
                        onChange={(enabled) => change(() => server.patch(`plugins/${manifest.id}`, { disabled: !enabled }))}
                    />
                </OptionCardSection>
            ))}
        </Card>
    );
}

function describePlugin(manifest: PluginManifest) {
    const version = t("plugin_settings.version", { version: manifest.version });
    const noteTypes = (manifest.noteTypes ?? []).map((noteType) => noteType.title);
    return noteTypes.length
        ? `${version} · ${t("plugin_settings.note_types", { noteTypes: noteTypes.join(", ") })}`
        : version;
}

/** Whether a sync or another window changed an installed plugin. */
function touchesPlugins(loadResults: LoadResults) {
    return loadResults.getNoteIds().some(isPluginNoteId)
        || loadResults.getAttributeRows().some(({ noteId }) => !!noteId && isPluginNoteId(noteId));
}

function isPluginNoteId(noteId: string) {
    return noteId.startsWith("_plugin_");
}

/** `server.upload()` rejects with the response, whose JSON body carries the server's message. */
function getUploadErrorMessage(e: unknown) {
    const responseText = (e as { responseText?: unknown } | null)?.responseText;
    if (typeof responseText === "string") {
        try {
            const { message } = JSON.parse(responseText) as { message?: unknown };
            if (typeof message === "string") return message;
        } catch {
            return responseText;
        }
    }
    return e instanceof Error ? e.message : String(e);
}
