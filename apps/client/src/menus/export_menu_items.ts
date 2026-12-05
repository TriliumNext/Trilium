import type { NoteType } from "@triliumnext/commons";
import { MIME_TYPES_DICT } from "@triliumnext/commons/src/lib/mime_type.js";
import { getNoteFileExtension } from "@triliumnext/commons/src/lib/notes.js";

import appContext from "../components/app_context";
import type FNote from "../entities/fnote";
import { isPluginNoteTypePrintable } from "../plugins/plugins";
import froca from "../services/froca";
import { t } from "../services/i18n";
import open, { downloadFileNote } from "../services/open";
import tree from "../services/tree";
import utils from "../services/utils";
import { resolveViewType } from "../widgets/collections/interface";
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
 * Returns the export items of `note`, reached through `notePath`, each starting its download, or
 * for PDF the print preview, as soon as it is picked.
 *
 * The note's own entries are its formats, or for a code note the file it is saved as, plus PDF on
 * the desktop for a note that can be printed. A single entry stands alone, as a code note's
 * "Download", beside an "Export" submenu of the subtree's formats when the note has children.
 * Several entries make the "Export" submenu, listed under "Only this note" after the subtree's
 * formats when the note has children.
 */
export function buildExportMenuItems<T>(note: FNote, notePath: string, enabled = true): MenuItem<T>[] {
    const ownItems = getOwnItems<T>(note, notePath, enabled);
    const exportSubmenu = (items: MenuItem<T>[]): MenuCommandItem<T> => ({
        title: t("export.export"),
        uiIcon: "bx bx-export",
        enabled,
        items
    });

    if (!note.hasChildren()) {
        return ownItems.length === 1 ? ownItems : [ exportSubmenu(ownItems) ];
    }

    const subtreeItems = formatItems<T>(notePath, "subtree", SUBTREE_FORMATS);
    if (ownItems.length === 1) {
        return [ exportSubmenu(subtreeItems), ...ownItems ];
    }

    return [ exportSubmenu([
        { kind: "header", title: t("export.export_type_subtree") },
        ...subtreeItems,
        { kind: "separator" },
        { kind: "header", title: t("export.export_type_single") },
        ...ownItems
    ]) ];
}

/**
 * Whether `note` can be printed, and so saved as PDF: the note types and collection views the
 * print preview renders, a render note with something to render and a PDF file.
 */
export function isNotePrintable(note: FNote) {
    if (!note.isContentAvailable()) return false;

    const viewType = note.getLabelValue("viewType");
    switch (note.type) {
        case "text":
        case "code":
        case "spreadsheet":
        case "llmChat": return true;
        case "render": return !!note.getRelationValue("renderNote");
        case "plugin": return isPluginNoteTypePrintable(note.mime);
        case "book": return [ "presentation", "list", "table" ].includes(viewType ?? "");
        case "search": return [ "list", "searchPreview" ].includes(resolveViewType(note, viewType) ?? "");
        case "file": return note.mime === "application/pdf";
        default: return false;
    }
}

/**
 * Opens the print preview of `note` with "Save as PDF" selected. The active tab prints the note it
 * shows, keeping a render note's state; any other note is rendered for the preview.
 */
export function exportNoteAsPdf(note: FNote, notePath: string) {
    const activeContext = appContext.tabManager.getActiveContext();
    if (activeContext?.ntxId && activeContext.note?.noteId === note.noteId) {
        void appContext.triggerCommand("exportAsPdf", { ntxId: activeContext.ntxId });
        return;
    }

    void appContext.triggerCommand("showPrintPreview", { note, notePath, destination: "pdf" });
}

/** The entries of the note alone: its formats or its file, and PDF where the desktop can print it. */
function getOwnItems<T>(note: FNote, notePath: string, enabled: boolean): MenuCommandItem<T>[] {
    const items = note.type === "code"
        ? [ buildDownloadItem<T>(note, enabled) ]
        : formatItems<T>(notePath, "single", SINGLE_FORMATS.filter(({ noteTypes }) =>
            !noteTypes || noteTypes.includes(note.type)));

    if (utils.isElectron() && note.type !== "file" && isNotePrintable(note)) {
        items.push({
            title: t("export.format_pdf_name"),
            tooltip: t("export.pdf_tooltip"),
            uiIcon: "bx bxs-file-pdf",
            trailingText: ".pdf",
            handler: () => exportNoteAsPdf(note, notePath)
        });
    }

    // Beside other formats, the file is named by its own format rather than by the action.
    if (note.type === "code" && items.length > 1) {
        items[0].title = MIME_TYPES_DICT.find(({ mime }) => mime === note.mime)?.title
            ?? t("export.format_original_name");
    }

    return items;
}

/** The note saved as it is, through the download API. */
function buildDownloadItem<T>(note: FNote, enabled: boolean): MenuCommandItem<T> {
    const extension = getNoteFileExtension(note.type, note.mime);
    return {
        title: t("file_properties.download"),
        uiIcon: "bx bx-download",
        trailingText: extension && `.${extension}`,
        enabled: enabled && note.isContentAvailable(),
        handler: () => downloadFileNote(note, null, null)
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
): MenuCommandItem<T>[] {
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
