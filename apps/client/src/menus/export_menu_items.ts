import froca from "../services/froca";
import { t } from "../services/i18n";
import open from "../services/open";
import tree from "../services/tree";
import utils from "../services/utils";
import type { MenuCommandItem, MenuItem } from "./context_menu";

export type ExportType = "subtree" | "single";

interface ExportFormat {
    value: string;
    /** The key of the format's name, translated when the menu opens. */
    titleKey: string;
    uiIcon: string;
}

/**
 * Returns the "Export" submenu of a note: the formats of its whole subtree, then those of the note
 * alone, each starting the download as soon as it is picked.
 */
export function buildExportMenuItem<T>(notePath: string, enabled = true): MenuCommandItem<T> {
    return {
        title: t("export.export"),
        uiIcon: "bx bx-export",
        enabled,
        items: [
            { kind: "header", title: t("export.export_type_subtree") },
            ...formatItems<T>(notePath, "subtree", SUBTREE_FORMATS),
            { kind: "separator" },
            { kind: "header", title: t("export.export_type_single") },
            ...formatItems<T>(notePath, "single", SINGLE_FORMATS)
        ]
    };
}

/** Exports the note at `notePath`, together with its descendants for a `subtree` export. */
export async function exportNote(notePath: string, type: ExportType, format: string) {
    const { noteId, parentNoteId } = tree.getNoteIdAndParentIdFromUrl(notePath);
    if (!noteId || !parentNoteId) {
        return;
    }

    const branchId = await froca.getBranchId(parentNoteId, noteId);
    if (!branchId) {
        return;
    }

    const title = await tree.getNoteTitle(noteId) || "export";
    const taskId = utils.randomString(10);

    // Electron's download manager buffers the whole response in memory, so the desktop app streams
    // a ZIP export straight to a file the user picks. OPML is a single file, so it downloads.
    if (utils.isElectron() && type === "subtree" && format !== "opml") {
        await window.electronApi?.nativeExport.exportSubtreeToFile({
            branchId, format, title, taskId
        });
        return;
    }

    const url = `api/branches/${branchId}/export/${type}/${format}/${taskId}`;
    open.download(open.getUrlForDownload(url));
}

function formatItems<T>(
    notePath: string, type: ExportType, formats: ExportFormat[]
): MenuItem<T>[] {
    return formats.map(({ value, titleKey, uiIcon }) => ({
        title: t(titleKey),
        uiIcon,
        handler: () => void exportNote(notePath, type, value)
    }));
}

const HTML_FORMAT: ExportFormat = {
    value: "html", titleKey: "export.format_html_name", uiIcon: "bx bxl-html5"
};
const MARKDOWN_FORMAT: ExportFormat = {
    value: "markdown", titleKey: "export.format_markdown_name", uiIcon: "bx bxl-markdown"
};
const SHARE_FORMAT: ExportFormat = {
    value: "share", titleKey: "export.format_share_name", uiIcon: "bx bx-globe"
};
const OPML_FORMAT: ExportFormat = {
    value: "opml", titleKey: "export.format_opml_name", uiIcon: "bx bx-list-ul"
};

const SUBTREE_FORMATS = [ HTML_FORMAT, MARKDOWN_FORMAT, SHARE_FORMAT, OPML_FORMAT ];
const SINGLE_FORMATS = [ HTML_FORMAT, MARKDOWN_FORMAT ];
