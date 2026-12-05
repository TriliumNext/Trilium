import type { NoteType } from "@triliumnext/commons";
import { getNoteFileExtension } from "@triliumnext/commons/src/lib/notes.js";

import type FNote from "../entities/fnote";
import froca from "../services/froca";
import { t } from "../services/i18n";
import open, { downloadFileNote } from "../services/open";
import tree from "../services/tree";
import utils from "../services/utils";
import type { MenuCommandItem, MenuItem } from "./context_menu";

export type ExportType = "subtree" | "single";

interface ExportFormat {
    value: string;
    /** The key of the format's name, translated when the menu opens. */
    titleKey: string;
    /** The key of what the name leaves out about the export, shown on hover. */
    tooltipKey?: string;
    uiIcon: string;
    /** The extension of the file the export produces, shown at the end of the row. */
    extension: string;
    /** The note types the format is offered for; every type when left out. */
    noteTypes?: NoteType[];
    /** Marks the format with a "Beta" badge. */
    beta?: boolean;
}

/**
 * Returns the export items of `note`, reached through `notePath`, each starting its download as
 * soon as it is picked.
 *
 * A code note is saved as it is, so the note alone is a "Download" item naming the file's extension,
 * next to an "Export" submenu of its subtree's formats when it has children. Any other note gets an
 * "Export" submenu: with children, the formats of its whole subtree, then those of the note alone,
 * under their headings; without, only the latter, with no headings.
 */
export function buildExportMenuItems<T>(note: FNote, notePath: string, enabled = true): MenuItem<T>[] {
    if (note.type !== "code") {
        return [ buildExportSubmenu<T>(note, notePath, enabled) ];
    }

    const extension = getNoteFileExtension(note.type, note.mime);
    const downloadItem: MenuCommandItem<T> = {
        title: t("file_properties.download"),
        uiIcon: "bx bx-download",
        trailingText: extension && `.${extension}`,
        enabled: enabled && note.isContentAvailable(),
        handler: () => downloadFileNote(note, null, null)
    };

    if (!note.hasChildren()) {
        return [ downloadItem ];
    }

    return [ {
        title: t("export.export"),
        uiIcon: "bx bx-export",
        enabled,
        items: formatItems<T>(notePath, "subtree", SUBTREE_FORMATS)
    }, downloadItem ];
}

function buildExportSubmenu<T>(note: FNote, notePath: string, enabled: boolean): MenuCommandItem<T> {
    const singleFormats = SINGLE_FORMATS.filter(({ noteTypes }) =>
        !noteTypes || noteTypes.includes(note.type));
    const singleItems = formatItems<T>(notePath, "single", singleFormats);

    return {
        title: t("export.export"),
        uiIcon: "bx bx-export",
        enabled,
        items: note.hasChildren() ? [
            { kind: "header", title: t("export.export_type_subtree") },
            ...formatItems<T>(notePath, "subtree", SUBTREE_FORMATS),
            { kind: "separator" },
            { kind: "header", title: t("export.export_type_single") },
            ...singleItems
        ] : singleItems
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
    return formats.map(({ value, titleKey, tooltipKey, uiIcon, extension, beta }) => ({
        title: t(titleKey),
        tooltip: tooltipKey && t(tooltipKey),
        trailingText: extension,
        badges: beta ? [ { title: t("note_types.beta-feature") } ] : undefined,
        uiIcon,
        handler: () => void exportNote(notePath, type, value)
    }));
}

const SUBTREE_FORMATS: ExportFormat[] = [
    {
        value: "html", titleKey: "export.format_html_name",
        tooltipKey: "export.subtree_html_tooltip",
        uiIcon: "bx bxl-html5", extension: ".zip"
    },
    {
        value: "markdown", titleKey: "export.format_markdown_name",
        uiIcon: "bx bxl-markdown", extension: ".zip"
    },
    {
        value: "share", titleKey: "export.format_share_name", tooltipKey: "export.share_tooltip",
        uiIcon: "bx bx-globe", extension: ".zip"
    },
    {
        value: "opml", titleKey: "export.format_opml_name", tooltipKey: "export.opml_tooltip",
        uiIcon: "bx bx-list-ul", extension: ".opml"
    }
];

const SINGLE_FORMATS: ExportFormat[] = [
    {
        value: "html", titleKey: "export.format_html_name",
        tooltipKey: "export.single_html_tooltip",
        uiIcon: "bx bxl-html5", extension: ".html"
    },
    {
        value: "markdown", titleKey: "export.format_markdown_name",
        uiIcon: "bx bxl-markdown", extension: ".md"
    },
    {
        value: "docx", titleKey: "export.format_docx_name", tooltipKey: "export.docx_tooltip",
        uiIcon: "bx bxs-file-doc", extension: ".docx", noteTypes: [ "text" ], beta: true
    }
];
