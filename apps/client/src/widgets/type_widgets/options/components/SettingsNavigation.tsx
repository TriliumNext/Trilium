import "./SettingsNavigation.css";

import clsx from "clsx";

import type FNote from "../../../../entities/fnote";
import { t } from "../../../../services/i18n";
import { useOptionPages } from "../../../dialogs/OptionsDialog";
import { Badge } from "../../../react/Badge";

interface SettingsNavigationProps {
    /** Note ID of the settings page currently being displayed (e.g. `_optionsAppearance`). */
    activeNoteId: string;
}

/**
 * In-content selector for the settings pages, rendered alongside the active options page. A page
 * labeled `#beta` in the hidden subtree carries a "Beta" badge.
 *
 * It mirrors the list of pages otherwise reached through the note tree, reading them straight from
 * the `_options` subtree so titles, icons and ordering stay in sync. Each entry is a plain internal
 * link; navigation within the quick-edit popup is handled by the popup's own link interceptor, while
 * modified clicks (ctrl/middle/shift) fall through to the global handler to open a new tab/window.
 */
export default function SettingsNavigation({ activeNoteId }: SettingsNavigationProps) {
    const pages = useOptionPages();

    return (
        <nav className="settings-navigation">
            {pages.map((page) => {
                const isActive = page.noteId === activeNoteId;
                return (
                    <a
                        key={page.noteId}
                        href={getOptionPageHref(page)}
                        className={clsx("settings-navigation-item no-tooltip-preview", {
                            active: isActive, "settings-sub-page": isSubPage(page)
                        })}
                        aria-current={isActive ? "page" : undefined}
                    >
                        <span className={page.getIcon()} />
                        <span className="settings-navigation-title">{page.title}</span>
                        {page.hasLabel("beta") && (
                            <Badge text={t("common.beta")} className="settings-navigation-beta-badge" outline />
                        )}
                    </a>
                );
            })}
        </nav>
    );
}

/** Whether the settings page `page` stands under another page rather than in the list of `_options` itself. */
export function isSubPage(page: FNote) {
    return !page.getParentNoteIds().includes("_options");
}

/** The address of the settings page `page`, under the page it belongs to. */
export function getOptionPageHref(page: FNote) {
    const parents = isSubPage(page) ? `_options/${page.getParentNoteIds()[0]}` : "_options";
    return `#root/_hidden/${parents}/${page.noteId}`;
}
