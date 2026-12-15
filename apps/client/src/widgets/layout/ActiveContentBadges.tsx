import BUILTIN_ATTRIBUTES, {
    isReminderGrantLabel
} from "@triliumnext/commons/src/lib/builtin_attributes.js";
import clsx from "clsx";
import { useEffect, useState } from "preact/hooks";

import FNote from "../../entities/fnote";
import attributes from "../../services/attributes";
import { t } from "../../services/i18n";
import { isElectron } from "../../services/utils";
import { BadgeWithDropdown } from "../react/Badge";
import { FormDropdownDivider, FormListItem } from "../react/FormList";
import FormToggle from "../react/FormToggle";
import { openHelpPageFor } from "../react/HelpButton";
import { useTriliumEvent } from "../react/hooks/events";
import { useNoteProperty } from "../react/hooks/note";
import { useNoteContext } from "../react/hooks/note_context";
import { WithLazyModule } from "../react/LazyComponent";
import type { BookProperty } from "../react/NotePropertyMenu";

const NON_DANGEROUS_ACTIVE_CONTENT = [ "appCss", "appTheme" ];
// Reminder labels are dangerous but are not code, so the switch does not toggle them.
const DANGEROUS_ATTRIBUTES = BUILTIN_ATTRIBUTES.filter((a) =>
    (a.isDangerous && !isReminderGrantLabel(a.name))
    || NON_DANGEROUS_ACTIVE_CONTENT.includes(a.name));
const activeContentLabels = [ "iconPack", "widget", "appCss", "appTheme" ] as const;

interface ActiveContentInfo {
    type: "iconPack" | "backendScript" | "customRequestHandler" | "frontendScript" | "widget" | "appCss" | "renderNote" | "webView" | "appTheme";
    isEnabled: boolean;
    canToggleEnabled: boolean;
}

const loadNotePropertyMenu = () => import("../react/NotePropertyMenu");

const buildExecuteOption = (): BookProperty => ({
    type: "button",
    icon: "bx bx-play",
    label: t("active_content_badges.menu_execute_now"),
    onClick: context => context.triggerCommand("runActiveNote", { ntxId: context.ntxId })
});

/** Built as the badge renders, once the translations its labels take have loaded. */
const buildTypeMappings = (): Record<ActiveContentInfo["type"], {
    title: string;
    icon: string;
    helpPage: string;
    apiDocsPage?: string;
    electronApiDocsPage?: string;
    isExecutable?: boolean;
    additionalOptions?: BookProperty[];
}> => ({
    iconPack: {
        title: t("active_content_badges.type_icon_pack"),
        icon: "bx bx-package",
        helpPage: "g1mlRoU8CsqC",
    },
    backendScript: {
        title: t("active_content_badges.type_backend_script"),
        icon: "bx bx-server",
        helpPage: "SPirpZypehBG",
        apiDocsPage: "MEtfsqa5VwNi",
        isExecutable: true,
        additionalOptions: [
            buildExecuteOption(),
            {
                type: "combobox",
                bindToLabel: "run",
                label: t("active_content_badges.menu_run"),
                icon: "bx bx-rss",
                options: [
                    { value: null, label: t("active_content_badges.menu_run_disabled") },
                    { value: "backendStartup", label: t("active_content_badges.menu_run_backend_startup") },
                    { value: "daily", label: t("active_content_badges.menu_run_daily") },
                    { value: "hourly", label: t("active_content_badges.menu_run_hourly") }
                ]
            }
        ]
    },
    customRequestHandler: {
        title: t("active_content_badges.type_custom_request_handler"),
        icon: "bx bx-world",
        helpPage: "J5Ex1ZrMbyJ6",
        apiDocsPage: "MEtfsqa5VwNi",
    },
    frontendScript: {
        title: t("active_content_badges.type_frontend_script"),
        icon: "bx bx-window",
        helpPage: "yIhgI5H7A2Sm",
        apiDocsPage: "Q2z6av6JZVWm",
        electronApiDocsPage: "GFXVHyblVN3d",
        isExecutable: true,
        additionalOptions: [
            buildExecuteOption(),
            {
                type: "combobox",
                bindToLabel: "run",
                label: t("active_content_badges.menu_run"),
                icon: "bx bx-rss",
                options: [
                    { value: null, label: t("active_content_badges.menu_run_disabled") },
                    { value: "frontendStartup", label: t("active_content_badges.menu_run_frontend_startup") },
                    { value: "mobileStartup", label: t("active_content_badges.menu_run_mobile_startup") },
                ]
            },
            { type: "separator" },
            {
                type: "button",
                label: t("active_content_badges.menu_change_to_widget"),
                icon: "bx bxs-widget",
                onClick: ({ note }) => attributes.setLabel(note.noteId, "widget")
            }
        ]
    },
    widget: {
        title: t("active_content_badges.type_widget"),
        icon: "bx bxs-widget",
        helpPage: "MgibgPcfeuGz",
        apiDocsPage: "Q2z6av6JZVWm",
        electronApiDocsPage: "GFXVHyblVN3d",
        additionalOptions: [
            {
                type: "button",
                label: t("active_content_badges.menu_change_to_frontend_script"),
                icon: "bx bx-window",
                onClick: ({ note }) => {
                    attributes.removeOwnedLabelByName(note, "widget");
                    attributes.removeOwnedLabelByName(note, "disabled:widget");
                }
            }
        ]
    },
    appCss: {
        title: t("active_content_badges.type_app_css"),
        icon: "bx bxs-file-css",
        helpPage: "AlhDUqhENtH7"
    },
    renderNote: {
        title: t("active_content_badges.type_render_note"),
        icon: "bx bx-detail",
        helpPage: "HcABDtFCkbFN"
    },
    webView: {
        title: t("active_content_badges.type_web_view"),
        icon: "bx bx-globe",
        helpPage: "1vHRoWCEjj0L"
    },
    appTheme: {
        title :t("active_content_badges.type_app_theme"),
        icon: "bx bx-palette",
        helpPage: "7NfNr5pZpVKV",
        additionalOptions: [
            {
                type: "combobox",
                bindToLabel: "appThemeBase",
                label: t("active_content_badges.menu_theme_base"),
                icon: "bx bx-layer",
                options: [
                    { label: t("theme.auto_theme"), value: null },
                    { type: "separator" },
                    { label: t("theme.triliumnext"), value: "next" },
                    { label: t("theme.triliumnext-light"), value: "next-light" },
                    { label: t("theme.triliumnext-dark"), value: "next-dark" }
                ]
            }
        ]
    }
});

export function ActiveContentBadges() {
    const { note, ntxId } = useNoteContext();
    const info = useActiveContentInfo(note);

    return (note && info &&
        <>
            {info.canToggleEnabled && <ActiveContentToggle info={info} note={note} />}
            <ActiveContentBadge info={info} note={note} ntxId={ntxId} />
        </>
    );
}

function ActiveContentBadge({ info, note, ntxId }: { note: FNote, info: ActiveContentInfo, ntxId: string | null | undefined }) {
    const { title, icon, helpPage, apiDocsPage, electronApiDocsPage, additionalOptions } = buildTypeMappings()[info.type];
    return (
        <BadgeWithDropdown
            className={clsx("active-content-badge", info.canToggleEnabled && !info.isEnabled && "disabled")}
            icon={icon}
            text={title}
            dropdownProps={{ mobileBottomSheet: true }}
        >
            {additionalOptions?.length && (
                <>
                    <WithLazyModule load={loadNotePropertyMenu}>
                        {({ ViewProperty }) => additionalOptions.map((property, i) => (
                            <ViewProperty key={i} note={note} property={property} />
                        ))}
                    </WithLazyModule>
                    <FormDropdownDivider />
                </>
            )}

            <FormListItem
                icon="bx bx-help-circle"
                onClick={() => openHelpPageFor(helpPage, ntxId)}
            >{t("active_content_badges.menu_docs")}</FormListItem>

            {apiDocsPage && <FormListItem
                icon="bx bx-book-content"
                onClick={() => openHelpPageFor(apiDocsPage, ntxId)}
            >{t("code_buttons.trilium_api_docs_button_title")}</FormListItem>}

            {electronApiDocsPage && isElectron() && <FormListItem
                icon="bx bx-window-alt"
                onClick={() => openHelpPageFor(electronApiDocsPage, ntxId)}
            >{t("code_buttons.electron_api_docs_button_title")}</FormListItem>}
        </BadgeWithDropdown>
    );
}

function ActiveContentToggle({ note, info }: { note: FNote, info: ActiveContentInfo }) {
    const { title } = buildTypeMappings()[info.type];

    return info && <FormToggle
        switchOnName="" switchOffName=""
        currentValue={info.isEnabled}
        switchOffTooltip={t("active_content_badges.toggle_tooltip_disable_tooltip", { type: title })}
        switchOnTooltip={t("active_content_badges.toggle_tooltip_enable_tooltip", { type: title })}
        onChange={async (willEnable) => {
            await Promise.all(note.getOwnedAttributes()
                .map(attr => ({ name: attributes.getNameWithoutDangerousPrefix(attr.name), type: attr.type }))
                .filter(({ name, type }) => DANGEROUS_ATTRIBUTES.some(item => item.name === name && item.type === type))
                .map(({ name, type }) => attributes.toggleDangerousAttribute(note, type, name, willEnable)));
        }}
    />;
}

function useActiveContentInfo(note: FNote | null | undefined) {
    const [ info, setInfo ] = useState<ActiveContentInfo | null>(null);
    const noteType = useNoteProperty(note, "type");
    const noteMime = useNoteProperty(note, "mime");

    function refresh() {
        let type: ActiveContentInfo["type"] | null = null;
        let isEnabled = false;
        let canToggleEnabled = false;

        if (!note) {
            setInfo(null);
            return;
        }

        if (noteType === "render") {
            type = "renderNote";
            isEnabled = note.hasRelation("renderNote");
        } else if (noteType === "webView") {
            type = "webView";
            isEnabled = note.hasLabel("webViewSrc");
        } else if (noteType === "code" && noteMime === "application/javascript;env=backend") {
            if (note.hasLabelOrDisabled("customRequestHandler")) {
                // A custom request handler takes precedence over the generic backend script badge:
                // it's invoked via the /custom/* route with req/res, so the run/execute controls
                // (which provide no req/res) don't apply.
                type = "customRequestHandler";
                isEnabled = note.hasLabel("customRequestHandler");
                canToggleEnabled = true;
            } else {
                type = "backendScript";
                for (const backendLabel of [ "run", "customRequestHandler", "customResourceProvider" ]) {
                    isEnabled ||= note.hasLabel(backendLabel);

                    if (!canToggleEnabled && note.hasLabelOrDisabled(backendLabel)) {
                        canToggleEnabled = true;
                    }
                }
            }
        } else if (noteType === "code" && noteMime === "application/javascript;env=frontend") {
            type = "frontendScript";
            isEnabled = note.hasLabel("widget") || note.hasLabel("run");
            canToggleEnabled = note.hasLabelOrDisabled("widget") || note.hasLabelOrDisabled("run");
        } else if (noteType === "code" && note.hasLabelOrDisabled("appTheme")) {
            isEnabled = note.hasLabel("appTheme");
            canToggleEnabled = true;
        }

        for (const labelToCheck of activeContentLabels) {
            if (note.hasLabel(labelToCheck)) {
                type = labelToCheck;
                isEnabled = true;
                canToggleEnabled = true;
                break;
            } else if (note.hasLabel(`disabled:${labelToCheck}`)) {
                type = labelToCheck;
                isEnabled = false;
                canToggleEnabled = true;
                break;
            }
        }

        if (type) {
            setInfo({ type, isEnabled, canToggleEnabled });
        } else {
            setInfo(null);
        }
    }

    // Refresh on note change.
    useEffect(refresh, [ note, noteType, noteMime ]);

    useTriliumEvent("entitiesReloaded", ({ loadResults }) => {
        if (loadResults.getAttributeRows().some(attr => attributes.isAffecting(attr, note))) {
            refresh();
        }
    });

    return info;
}
