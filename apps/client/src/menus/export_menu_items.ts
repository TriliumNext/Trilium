import type { NoteType } from "@triliumnext/commons";
import { MIME_TYPES_DICT } from "@triliumnext/commons/src/lib/mime_type.js";
import {
    getNoteFileExtension, NOTE_TYPE_IMAGE_ATTACHMENTS
} from "@triliumnext/commons/src/lib/notes.js";

import appContext from "../components/app_context";
import type FNote from "../entities/fnote";
import { getPluginNoteTypeManifest, isPluginNoteTypeDrawn, isPluginNoteTypePrintable } from "../plugins/plugins";
import froca from "../services/froca";
import { t } from "../services/i18n";
import open, { downloadFileNote } from "../services/open";
import toast from "../services/toast";
import tree from "../services/tree";
import utils, { getSizeFromSvg } from "../services/utils";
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
 * The note's own entries are its formats, or for a note saved as it is the file it is saved as,
 * plus PDF on the desktop for a note that can be printed; a note map, a render note, a
 * collection or a web view has no content of its own, so PDF is all it can have. A Text note
 * without children can also be archived as a ZIP with its metadata. A note without
 * children whose only entry is its file offers it alone, as "Download", and one whose only entry
 * is PDF as "Export as PDF…"; one without entries gets "Export", disabled. Otherwise the entries
 * make the "Export" submenu, where the file is named by its format; for a note with children they
 * follow the subtree's formats, under "Only this note".
 *
 * A saved search gets "Export", disabled: its content is empty, and the children the tree shows
 * are its results, which the server does not hold as children to export.
 */
export function buildExportMenuItems<T>(
    note: FNote, notePath: string, enabled = true
): MenuItem<T>[] {
    const disabledExport: MenuCommandItem<T> = {
        title: t("export.export"), uiIcon: "bx bx-export", enabled: false
    };
    if (note.type === "search") return [ disabledExport ];

    const hasChildren = note.hasChildren();
    const { items: ownItems, downloadItem, pdfItem } = getOwnItems<T>(note, notePath, hasChildren, enabled);
    if (!hasChildren && ownItems.length === 0) return [ disabledExport ];
    if (!hasChildren && ownItems.length === 1) {
        if (pdfItem) pdfItem.title = t("export.export_as_pdf");
        return ownItems;
    }

    if (downloadItem) {
        downloadItem.title = getOriginalFormatName(note);
    }
    const ownSection: MenuItem<T>[] = ownItems.length ? [
        { kind: "separator" },
        { kind: "header", title: t("export.export_type_single") },
        ...ownItems
    ] : [];
    return [ {
        title: t("export.export"),
        uiIcon: "bx bx-export",
        enabled,
        items: hasChildren ? [
            { kind: "header", title: t("export.export_type_subtree") },
            ...formatItems<T>(notePath, "subtree", SUBTREE_FORMATS),
            ...ownSection
        ] : ownItems
    } ];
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
        case "search":
            return [ "list", "searchPreview" ].includes(resolveViewType(note, viewType) ?? "");
        case "file": return note.mime === "application/pdf";
        default: return false;
    }
}

/**
 * Opens the print preview of `note` with "Save as PDF" selected. The active tab prints the note it
 * shows, keeping a render note's state; any other note is rendered for the preview.
 */
export function exportNoteAsPdf(note: FNote, notePath: string) {
    const ntxId = getActiveNtxIdShowing(note);
    if (ntxId) {
        void appContext.triggerCommand("exportAsPdf", { ntxId });
        return;
    }

    void appContext.triggerCommand("showPrintPreview", { note, notePath, destination: "pdf" });
}

/**
 * Downloads a Mermaid diagram, a mind map, a canvas, a handwriting note or a plugin note drawn as a
 * picture as an SVG or PNG picture. The active tab draws the note it shows, with the changes not
 * saved yet, except a handwriting note. Any other note is drawn from what was saved: a diagram from
 * its source, a canvas from its scene, a handwriting note as it prints, a mind map or a plugin note
 * from the picture its last save wrote.
 */
export async function exportNoteAsImage(note: FNote, format: PictureFormat) {
    const ntxId = note.isHandwriting() ? undefined : getActiveNtxIdShowing(note);
    if (ntxId) {
        appContext.triggerEvent(format === "svg" ? "exportSvg" : "exportPng", { ntxId });
        return;
    }

    await downloadPicture(note.title, () => getSavedPicture(note), format);
}

export type PictureFormat = "svg" | "png";

/**
 * Downloads the SVG `getSvg` draws, as it is or as a PNG, named `title`, and reports a picture
 * that could not be drawn, such as that of an empty canvas.
 */
export async function downloadPicture(
    title: string, getSvg: () => Promise<string | null | undefined>, format: PictureFormat
) {
    try {
        const svg = await getSvg();
        if (!svg) throw new Error(`'${title}' has no picture to export.`);

        if (format === "svg") {
            utils.downloadSvg(title, svg);
        } else {
            await utils.downloadSvgAsPng(title, svg, getPngScale(svg));
        }
    } catch (e) {
        console.warn(e);
        toast.showError(t(format === "svg" ? "svg.export_to_svg" : "svg.export_to_png"));
    }
}

/**
 * The scale a picture is rasterized at: twice its size, or less to keep each side of the PNG
 * within {@link MAX_PNG_SIDE}.
 */
export function getPngScale(svg: string) {
    const { width, height } = getSizeFromSvg(svg) ?? {};
    if (!width || !height) return PNG_SCALE;
    return Math.min(PNG_SCALE, MAX_PNG_SIDE / width, MAX_PNG_SIDE / height);
}

/** The scale of a PNG picture, which keeps it sharp on a high-density display. */
const PNG_SCALE = 2;
/** The longest side of a PNG picture in pixels, which the canvas of every browser can draw. */
const MAX_PNG_SIDE = 16_384;

/** The picture of a note that no tab shows, drawn from what its last save wrote. */
async function getSavedPicture(note: FNote) {
    if (note.isHandwriting()) {
        const { renderHandwritingExport } = await import(
            "../widgets/type_widgets/handwriting/handwriting_export");
        return renderHandwritingExport(await note.getContent() ?? "");
    }

    switch (note.type) {
        case "mermaid": {
            const { renderMermaidSvg } = await import("../services/mermaid");
            return renderMermaidSvg(await note.getContent() ?? "");
        }
        case "canvas": {
            const { renderSavedCanvasExport } = await import(
                "../widgets/type_widgets/canvas/persistence");
            return renderSavedCanvasExport(note);
        }
        default: {
            const pictureTitle = note.type === "plugin"
                ? NOTE_TYPE_IMAGE_ATTACHMENTS.plugin
                : NOTE_TYPE_IMAGE_ATTACHMENTS.mindMap;
            const attachment = (await note.getAttachments())
                .find(({ title }) => title === pictureTitle);
            return (await attachment?.getBlob())?.content;
        }
    }
}

/**
 * Downloads a spreadsheet as an Excel workbook or as CSV. The active tab exports the spreadsheet
 * it shows, saving pending edits first for Excel and taking the sheet in view for CSV; any other
 * is exported from its stored content.
 */
export async function exportSpreadsheet(note: FNote, format: SpreadsheetFormat) {
    const ntxId = getActiveNtxIdShowing(note);
    if (ntxId) {
        appContext.triggerEvent(format === "xlsx" ? "exportXlsx" : "exportCsv", { ntxId });
        return;
    }

    const exporter = await import("../widgets/type_widgets/spreadsheet/export");
    if (format === "xlsx") {
        exporter.downloadSpreadsheetAsXlsx(note);
    } else {
        await exporter.downloadSpreadsheetAsCsv(note, await note.getContent() ?? "");
    }
}

export type SpreadsheetFormat = "xlsx" | "csv";

/** The ID of the active tab when it shows `note` in its default view, with its editor mounted. */
function getActiveNtxIdShowing(note: FNote) {
    const activeContext = appContext.tabManager.getActiveContext();
    const isShown = activeContext?.note?.noteId === note.noteId
        && (activeContext.viewScope?.viewMode ?? "default") === "default";
    return isShown ? activeContext.ntxId : undefined;
}

/**
 * The entries of the note alone: a note saved as it is offers its file and its pictures, any other
 * its formats; PDF follows where the desktop can print the note.
 */
function getOwnItems<T>(note: FNote, notePath: string, hasChildren: boolean, enabled: boolean) {
    const isSavedAsIs = SAVED_AS_IS_NOTE_TYPES.includes(note.type)
        || PICTURE_NOTE_TYPES.includes(note.type);
    const downloadItem = isSavedAsIs ? buildDownloadItem<T>(note, enabled) : undefined;
    const items: MenuCommandItem<T>[] = [];
    if (downloadItem) {
        items.push(downloadItem, ...buildSpreadsheetItems<T>(note, enabled));
    } else if (!CONTENTLESS_NOTE_TYPES.includes(note.type)) {
        items.push(...formatItems<T>(notePath, "single", SINGLE_FORMATS.filter(({ noteTypes }) =>
            !noteTypes || noteTypes.includes(note.type))));
        if (!hasChildren && note.type === "text") {
            items.push(...formatItems<T>(notePath, "subtree", [ LEAF_ARCHIVE_FORMAT ]));
        }
    }
    items.push(...buildImageItems<T>(note, enabled));

    let pdfItem: MenuCommandItem<T> | undefined;
    if (utils.isElectron() && note.type !== "file" && isNotePrintable(note)) {
        pdfItem = {
            title: t("export.format_pdf_name"),
            tooltip: t("export.pdf_tooltip"),
            uiIcon: "bx bxs-file-pdf",
            trailingText: ".pdf",
            handler: () => exportNoteAsPdf(note, notePath)
        };
        items.push(pdfItem);
    }

    return { items, downloadItem, pdfItem };
}

/**
 * The note types without content of their own to export: drawn from other notes, from a script, or
 * from a web page.
 */
const CONTENTLESS_NOTE_TYPES: NoteType[] = [ "noteMap", "render", "book", "webView" ];

/** The name of the format a note is saved in: a code note's language, or the note type. */
function getOriginalFormatName(note: FNote) {
    if (note.type === "mindMap") return t("note_types.mind-map");
    if (note.type === "mermaid") return t("note_types.mermaid-diagram");
    if (note.type === "canvas") return t("note_types.canvas");
    if (note.type === "spreadsheet") return t("note_types.spreadsheet");
    if (note.isHandwriting()) return t("note_types.handwriting");
    if (note.type === "llmChat") return t("note_types.llm-chat");
    if (note.type === "file") return t("note_types.file");
    if (note.type === "image") return t("note_types.image");
    if (note.type === "plugin") return getPluginNoteTypeManifest(note.mime)?.title ?? t("note_types.plugin");
    return MIME_TYPES_DICT.find(({ mime }) => mime === note.mime)?.title
        ?? t("export.format_original_name");
}

/** The note types exported as pictures, beside their own file. */
const PICTURE_NOTE_TYPES: NoteType[] = [ "mermaid", "mindMap", "canvas" ];

/**
 * Whether `note` is drawn as a picture, which it can be exported and copied as: a diagram, a mind
 * map, a canvas, a handwriting note or a note of a plugin note type drawn as a picture.
 */
export function isPictureNote(note: FNote) {
    return PICTURE_NOTE_TYPES.includes(note.type) || note.isHandwriting()
        || (note.type === "plugin" && isPluginNoteTypeDrawn(note.mime));
}

/** The pictures a note drawn as a picture is downloaded as. */
function buildImageItems<T>(note: FNote, enabled: boolean): MenuCommandItem<T>[] {
    if (!isPictureNote(note)) return [];

    const formats: { format: PictureFormat; tooltipKey: string; uiIcon: string }[] = [
        { format: "svg", tooltipKey: "export.svg_tooltip", uiIcon: "bx bx-shape-polygon" },
        { format: "png", tooltipKey: "export.png_tooltip", uiIcon: "bx bx-image" }
    ];
    const items: MenuCommandItem<T>[] = formats.map(({ format, tooltipKey, uiIcon }) => ({
        title: format.toUpperCase(),
        tooltip: t(tooltipKey),
        uiIcon,
        trailingText: `.${format}`,
        enabled: enabled && note.isContentAvailable(),
        handler: () => void exportNoteAsImage(note, format)
    }));

    // Excalidraw's export dialog needs the canvas open in the active tab.
    const ntxId = note.type === "canvas" ? getActiveNtxIdShowing(note) : undefined;
    if (ntxId) {
        items.push({
            title: t("export.format_image_options_name"),
            tooltip: t("export.image_options_tooltip"),
            uiIcon: "bx bx-slider-alt",
            enabled: enabled && note.isContentAvailable(),
            handler: () => appContext.triggerEvent("showImageExportDialog", { ntxId })
        });
    }
    return items;
}

interface SpreadsheetExport {
    format: SpreadsheetFormat;
    titleKey: string;
    tooltipKey?: string;
    uiIcon: string;
}

/** The formats a spreadsheet is converted to: an Excel workbook and CSV. */
function buildSpreadsheetItems<T>(note: FNote, enabled: boolean): MenuCommandItem<T>[] {
    if (note.type !== "spreadsheet") return [];

    const formats: SpreadsheetExport[] = [
        { format: "xlsx", titleKey: "export.format_xlsx_name", uiIcon: "bx bxs-spreadsheet" },
        {
            format: "csv", titleKey: "export.format_csv_name", tooltipKey: "export.csv_tooltip",
            uiIcon: "bx bx-table"
        }
    ];
    return formats.map(({ format, titleKey, tooltipKey, uiIcon }) => ({
        title: t(titleKey),
        tooltip: tooltipKey && t(tooltipKey),
        uiIcon,
        trailingText: `.${format}`,
        enabled: enabled && note.isContentAvailable(),
        handler: () => void exportSpreadsheet(note, format)
    }));
}

/**
 * The note saved as it is, through the download API. When the active tab shows the note, its
 * type widget gets the `customDownload` event, so an open PDF saves pending annotations first.
 */
function buildDownloadItem<T>(note: FNote, enabled: boolean): MenuCommandItem<T> {
    const extension = getNoteFileExtension(note.type, note.mime)
        ?? (KEEPS_TITLE_EXTENSION.includes(note.type) ? getTitleExtension(note.title) : undefined)
        ?? (note.type === "plugin" ? getPluginNoteTypeManifest(note.mime)?.extensions?.[0] : undefined);
    return {
        title: t("file_properties.download"),
        uiIcon: "bx bx-download",
        trailingText: extension && `.${extension}`,
        enabled: enabled && note.isContentAvailable(),
        handler: () => {
            const ntxId = getActiveNtxIdShowing(note) ?? null;
            downloadFileNote(note, ntxId ? appContext : null, ntxId);
        }
    };
}

/** The note types downloaded as they are stored, beside the pictures of those drawn as pictures. */
const SAVED_AS_IS_NOTE_TYPES: NoteType[] = [
    "code", "spreadsheet", "relationMap", "llmChat", "file", "image", "plugin"
];

/** The note types whose file keeps the name it was uploaded with, extension included. */
const KEEPS_TITLE_EXTENSION: NoteType[] = [ "file", "image" ];

/** The extension at the end of `title`, without the dot and in lowercase, if it has one. */
function getTitleExtension(title: string) {
    return /\.([a-z0-9]{1,8})$/i.exec(title)?.[1]?.toLowerCase();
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

const LEAF_ARCHIVE_FORMAT: ExportFormat = {
    value: "html", titleKey: "export.format_html_archive_name",
    tooltipKey: "export.html_archive_tooltip",
    uiIcon: "bx bxl-html5", extension: ".zip"
};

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
