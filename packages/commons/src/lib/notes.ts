/**
 * @module notes Common logic for notes (across front-end and back-end)
 */

import { isFontMimeType } from "./font_mimes.js";
import { getExtensionForMime, MIME_TYPES_DICT, type MimeTypeDefinition } from "./mime_type.js";
import { isOfficeMimeType, XLSX_MIME } from "./office.js";
import { NoteType } from "./rows.js";

export const NOTE_TYPE_ICONS = {
    file: "bx bx-file",
    image: "bx bx-image",
    code: "bx bx-code",
    render: "bx bx-detail",
    search: "bx bx-file-find",
    relationMap: "bx bx-shape-polygon",
    book: "bx bx-book",
    noteMap: "bx bxs-network-chart",
    mermaid: "bx bx-selection",
    canvas: "bx bx-chalkboard",
    webView: "bx bx-globe-alt",
    launcher: "bx bx-link",
    doc: "bx bxs-file-doc",
    contentWidget: "bx bxs-widget",
    mindMap: "bx bx-sitemap",
    spreadsheet: "bx bx-table",
    llmChat: "bx bx-message-square-dots",
    plugin: "bx bx-extension",
    handwriting: "bx bx-pencil"
};

/** The disc of an icon whose note has no color. */
export const NEUTRAL_ICON_COLOR = "#6c757d";

/**
 * Note types that can be embedded as an image but are not images themselves, mapped to the title of
 * the attachment holding their rendered picture. The type widgets write these attachments, the
 * `api/images/<noteId>` routes serve them in place of the note's own content, the ZIP export writes
 * them out beside the note and the importer resolves them back, and note orphan-erasure exempts
 * them. Everything keys off this one table so those five places cannot drift apart.
 */
export const NOTE_TYPE_IMAGE_ATTACHMENTS = {
    canvas: "canvas-export.svg",
    mermaid: "mermaid-export.svg",
    mindMap: "mindmap-export.svg",
    spreadsheet: "spreadsheet-export.png",
    handwriting: "handwriting-export.svg",
    /** Only a plugin note whose plugin draws it as a picture has this attachment. */
    plugin: "plugin-export.svg"
} as const satisfies Partial<Record<NoteType | "handwriting", string>>;

/**
 * The title of the attachment holding the rendered image of the given note type, or `undefined` if
 * notes of that type carry their image as content and are served directly.
 *
 * Prefer indexing {@link NOTE_TYPE_IMAGE_ATTACHMENTS} directly when the note type is known
 * statically — it narrows to the exact title instead of `string | undefined`.
 */
export function getImageAttachmentTitle(
    type: NoteType | null | undefined, mime?: string | null
): string | undefined {
    if (!type) {
        return undefined;
    }
    if (isHandwritingNote(type, mime)) {
        return NOTE_TYPE_IMAGE_ATTACHMENTS.handwriting;
    }

    return (NOTE_TYPE_IMAGE_ATTACHMENTS as Partial<Record<NoteType, string>>)[type];
}

/** The media type of a GPX track, a file note that a geo map draws. */
export const GPX_MIME = "application/gpx+xml";

/** The media type of a canvas drawing saved in an attachment, such as one in a text note. */
export const CANVAS_ATTACHMENT_MIME = "application/vnd.excalidraw+json";

/** The media type of an Excalidraw library, a file whose items every canvas offers. */
export const CANVAS_LIBRARY_MIME = "application/vnd.excalidrawlib+json";

/** The label that keeps an Excalidraw library out of the canvases, set by the Content Manager. */
export const CANVAS_LIBRARY_OFF_LABEL = "disabled:canvasLibrary";

/**
 * Whether a file is an Excalidraw library, by its media type or by one of its `names`: browsers
 * upload such a file without a type.
 */
export function isCanvasLibrary(mime: string, ...names: (string | null | undefined)[]) {
    return mime === CANVAS_LIBRARY_MIME
        || names.some((name) => name?.toLowerCase().endsWith(".excalidrawlib"));
}

/** The search for the file notes that {@link isCanvasLibrary} accepts. */
export const CANVAS_LIBRARY_QUERY = "note.type = file AND ("
    + `note.mime = "${CANVAS_LIBRARY_MIME}" OR note.title *= ".excalidrawlib"`
    + ` OR #originalFileName *= ".excalidrawlib")`;

/** The title of the attachment a new canvas drawing is saved in. */
export const CANVAS_ATTACHMENT_TITLE = "Canvas.excalidraw";

/**
 * The title of the SVG image attachment that holds the picture of the canvas drawing saved in
 * attachment `attachmentId`. The note that owns the drawing owns the picture, and shared pages show
 * the picture in place of the drawing.
 */
export function getDrawingPictureTitle(attachmentId: string) {
    return `${attachmentId}.svg`;
}

/**
 * The part of a canvas drawing that its box shows: a rectangle in scene units, and the scale it
 * was drawn at, in pixels per scene unit. A drawing saves it as its top-level `frame`.
 */
export interface DrawingFrame {
    x: number;
    y: number;
    width: number;
    height: number;
    scale: number;
}

/** `value` as a frame, or `null` unless it has a position, a size and a scale. */
export function readDrawingFrame(value: unknown): DrawingFrame | null {
    if (!value || typeof value !== "object") return null;
    const { x, y, width, height, scale } = value as Record<string, unknown>;
    const fields = [ x, y, width, height, scale ];
    if (!fields.every((field) => typeof field === "number" && Number.isFinite(field))) return null;
    const frame = { x, y, width, height, scale } as DrawingFrame;
    return frame.width > 0 && frame.height > 0 && frame.scale > 0 ? frame : null;
}

/** The content of a new, empty canvas drawing. */
export const EMPTY_CANVAS_CONTENT = JSON.stringify({
    type: "excalidraw",
    version: 2,
    elements: [],
    files: {},
    appState: {}
});

/** The media type of a Mermaid diagram saved in an attachment, such as one in a text note. */
export const MERMAID_ATTACHMENT_MIME = "text/vnd.mermaid";

/** The title of the attachment a new Mermaid diagram is saved in. */
export const MERMAID_ATTACHMENT_TITLE = "Diagram.mmd";

/** The content of a new Mermaid diagram. */
export const NEW_MERMAID_CONTENT = "flowchart LR\n    A --> B\n";

/**
 * The media type of a file attached under `fileName`: {@link CANVAS_ATTACHMENT_MIME} for an
 * Excalidraw file, so that it shows as a canvas drawing, {@link CANVAS_LIBRARY_MIME} for an
 * Excalidraw library, else `mime`.
 */
export function getAttachedFileMime(fileName: string, mime: string) {
    if (isCanvasLibrary(mime, fileName)) return CANVAS_LIBRARY_MIME;
    return fileName.toLowerCase().endsWith(".excalidraw") ? CANVAS_ATTACHMENT_MIME : mime;
}

/**
 * The note a mind map node's link points at, or `null` where it points somewhere else entirely.
 *
 * A node carries one link of its own — Mind Elixir's `hyperLink` — which the editor writes as the
 * in-app address a note link wears everywhere else in Trilium, so that following it is answered by
 * the delegated link handler with nothing else to wire up. The whole value has to be that address:
 * a page whose own address happens to carry `#root/…` is a page, not a link between notes.
 *
 * Shared, so that what writes a link, what follows one, and what relates the two notes to each
 * other all agree on what a link is.
 */
export function parseMindMapNoteLink(link: unknown): { notePath: string; noteId: string } | null {
    if (typeof link !== "string" || !/^#root(\/[a-zA-Z0-9_]+)*$/.test(link)) {
        return null;
    }

    const notePath = link.slice(1);
    const segments = notePath.split("/");
    return {
        notePath,
        noteId: segments[segments.length - 1]
    };
}

const FILE_MIME_MAPPINGS: Record<string, string> = {
    "application/pdf": "bx bxs-file-pdf",
    "application/vnd.oasis.opendocument.text": "bx bxs-file-doc",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "bx bxs-file-doc",
    "application/gpx+xml": "bx bx-trip",
    // Workbooks kept as file notes or attachments, which `convertOfficeToHtml` previews as a grid.
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "bx bx-spreadsheet",
    "application/vnd.oasis.opendocument.spreadsheet": "bx bx-spreadsheet",
    "application/vnd.ms-excel": "bx bx-spreadsheet",
    "text/csv": "bx bx-spreadsheet",
    [CANVAS_ATTACHMENT_MIME]: NOTE_TYPE_ICONS.canvas,
    [CANVAS_LIBRARY_MIME]: "bx bx-library",
    [MERMAID_ATTACHMENT_MIME]: NOTE_TYPE_ICONS.mermaid
};

const IMAGE_MIME_MAPPINGS: Record<string, string> = {
    "image/gif": "bx bxs-file-gif",
};

/** The labels a note carries to stand on a geo map, read by {@link getNoteIcon}. */
export const GEO_LOCATION_ATTRIBUTE = "geolocation";
export const GEO_SHAPE_ATTRIBUTE = "geoShape";

/** The same two labels on a map drawn over an image, in the map's own coordinates rather than
 *  degrees. */
export const MAP_POSITION_ATTRIBUTE = "mapPosition";
export const MAP_SHAPE_ATTRIBUTE = "mapShape";

/** The icon a note on a geo map is drawn under where it has none of its own. */
export const GEO_MARKER_ICON = "bx bx-pin";

/**
 * The icon for a drawn shape, keyed by the kind its `#geoShape` label names (see the client's
 * geomap/shapes.ts for the format). An unreadable label falls back to the line icon.
 */
export const GEO_SHAPE_ICONS: Record<string, string> = {
    line: "bx bx-vector",
    polygon: "bx bx-shape-polygon",
    circle: "bx bx-shape-circle"
};

/**
 * The icon of a note made by the web clipper or the PWA share target, keyed by its `#clipType`
 * label.
 */
export const CLIP_TYPE_ICONS: ReadonlyMap<string, string> = new Map([
    [ "clippings", "bx bx-paperclip" ],
    [ "page", "bx bx-globe" ],
    [ "note", "bx bx-bookmark" ],
    [ "tabs", "bx bx-window-alt" ],
    [ "share", "bx bx-share" ]
]);

/** The icon of a calendar event, a text note with a start date (see {@link getEventStartDate}). */
export const CALENDAR_EVENT_ICON = "bx bx-calendar-event";

/** The label on a note created by the "Record meeting" launcher. It has no value. */
export const MEETING_RECORDING_LABEL = "meetingRecording";

/** The icon of a note carrying {@link MEETING_RECORDING_LABEL}. */
export const MEETING_RECORDING_ICON = "bx bx-conversation";

/**
 * The icon a note is drawn under: its own `#iconClass` where it has one, and a default read off
 * what the note is otherwise.
 *
 * A note carrying a non-empty `#geolocation` or `#mapPosition` is drawn as a pin, and one carrying
 * a `#geoShape` or `#mapShape` as the shape it names, where neither has anything more specific.
 * The geo map therefore writes no `#iconClass` onto a marker or a shape it creates, so an icon it
 * hands down through
 * `#child:iconClass` or a template still applies, and redrawing a shape as another kind changes the
 * icon with it. A note the web clipper made is drawn by its `#clipType` ({@link CLIP_TYPE_ICONS}),
 * a recorded meeting by {@link MEETING_RECORDING_ICON}, and a calendar event by
 * {@link CALENDAR_EVENT_ICON}.
 * `iconClass` stays an argument rather than being read here because the share tree
 * narrows it to the prefixes an icon pack supplies. `workspaceIconClass` is the legacy label for the
 * icon of a workspace, which the icon picker no longer writes. An `iconClass` or `workspaceIconClass` that is
 * not a list of {@link CSS_CLASS_NAME_PATTERN} class names is ignored, because callers put the
 * result into HTML without escaping it.
 */
export function getNoteIcon({
    noteId, type, mime, iconClass, workspaceIconClass, isFolder, getLabelValue, pluginIcon
}: {
    noteId: string;
    type: NoteType;
    mime: string;
    iconClass: string | undefined;
    workspaceIconClass: string | undefined;
    isFolder: () => boolean;
    /** One of the note's labels, inherited ones included, as every note entity resolves them. */
    getLabelValue: (name: string) => string | null;
    /** The icon that an installed plugin gives to notes of this MIME type, for a note of type `plugin`. */
    pluginIcon?: string;
}) {
    if (iconClass && isCssClassList(iconClass)) {
        return iconClass;
    } else if (workspaceIconClass && isCssClassList(workspaceIconClass)) {
        return workspaceIconClass;
    } else if (noteId === "root") {
        return "bx bx-home-alt-2";
    }
    if (noteId === "_share") {
        return "bx bx-share-alt";
    } else if (type === "text") {
        // A place on a map is written onto a note deliberately, so it outranks the folder icon the
        // note picks up from having children.
        if (getLabelValue(GEO_LOCATION_ATTRIBUTE) || getLabelValue(MAP_POSITION_ATTRIBUTE)) {
            return GEO_MARKER_ICON;
        }
        const shape = getLabelValue(GEO_SHAPE_ATTRIBUTE) || getLabelValue(MAP_SHAPE_ATTRIBUTE);
        if (shape) {
            return GEO_SHAPE_ICONS[shape.split(":", 1)[0]] ?? GEO_SHAPE_ICONS.line;
        }
        const clipIcon = CLIP_TYPE_ICONS.get(getLabelValue("clipType") ?? "");
        if (clipIcon) {
            return clipIcon;
        }
        if (getLabelValue(MEETING_RECORDING_LABEL) !== null) {
            return MEETING_RECORDING_ICON;
        }
        if (getEventStartDate(getLabelValue)) {
            return CALENDAR_EVENT_ICON;
        }
        if (isFolder()) {
            return "bx bx-folder";
        }
        return "bx bx-note";
    } else if (isHandwritingNote(type, mime)) {
        return NOTE_TYPE_ICONS.handwriting;
    } else if (type === "code") {
        return getCodeLanguageIcon(MIME_TYPES_DICT.find(m => m.mime === mime));
    } else if (type === "file") {
        return getFileMimeIcon(mime);
    } else if (type === "image") {
        return getImageMimeIcon(mime);
    } else if (type === "plugin" && pluginIcon) {
        return pluginIcon;
    }

    return NOTE_TYPE_ICONS[type];
}

/**
 * The characters a CSS class name can hold without escaping: letters, digits, `-`, `_` and any
 * code point at or above U+0080. Icon classes and icon pack prefixes are interpolated into HTML
 * attributes and CSS selectors, so a value outside this set is rejected rather than escaped.
 */
export const CSS_CLASS_NAME_PATTERN = /^[a-zA-Z0-9_\u0080-￿-]+$/;

/** Whether `value` is a whitespace-separated list of {@link CSS_CLASS_NAME_PATTERN} class names. */
function isCssClassList(value: string) {
    const classNames = value.split(/\s+/).filter(Boolean);
    return classNames.length > 0 && classNames.every((name) => CSS_CLASS_NAME_PATTERN.test(name));
}

/**
 * The start date of a calendar event: the value of the label `#calendar:startDate` names, falling
 * back to `#startDate`, as the calendar collection reads it.
 */
export function getEventStartDate(getLabelValue: (name: string) => string | null) {
    const customLabelName = getLabelValue("calendar:startDate");
    return (customLabelName && getLabelValue(customLabelName)) || getLabelValue("startDate");
}

/**
 * The icon for something known only by its media type — an attachment, or anything else the app holds
 * that is not a note and so has no type to ask about.
 *
 * A note of the same content gets the same icon, which is the point of routing both through here: a PDF
 * is a PDF whether it was uploaded as a note or attached to one.
 */
export function getMimeIcon(mime: string | undefined | null): string {
    if (!mime) {
        return NOTE_TYPE_ICONS.file;
    }

    return mime.startsWith("image/") ? getImageMimeIcon(mime) : getFileMimeIcon(mime);
}

/**
 * The icon of a code note in `language`: the language's own, or the code note type's for a language
 * without one or a mime `MIME_TYPES_DICT` does not know.
 */
export function getCodeLanguageIcon(language: Pick<MimeTypeDefinition, "icon"> | undefined): string {
    return language?.icon ?? NOTE_TYPE_ICONS.code;
}

/**
 * Whether a note of `type` and `mime` always takes the full width of the content, whatever its
 * `#fullContentWidth` label says: canvas-like types, and files shown in a viewer (PDF, video, audio).
 */
export function isFullWidthNoteType(type: string, mime: string) {
    if (FULL_WIDTH_NOTE_TYPES.includes(type)) {
        return true;
    }

    return type === "file"
        && (mime === "application/pdf" || mime.startsWith("video/") || mime.startsWith("audio/")
            || mime === XLSX_MIME);
}

/**
 * Whether the content of a note of `type` and `mime` adapts to a dark theme, and can therefore be
 * kept light with the `#alwaysLight` label.
 */
export function isAlwaysLightNoteType(type: string, mime: string) {
    return type === "canvas" || type === "spreadsheet" || isHandwritingNote(type, mime);
}

/**
 * The media type of a handwriting note. A handwriting note is a `code` note of this media type, as
 * a Markdown note is a `code` note of a Markdown one: an instance that does not know handwriting
 * notes then shows the note as code, where its consistency check would turn a note of a type it
 * does not know into a file.
 */
export const HANDWRITING_MIME = "application/vnd.triliumnotes.handwriting+json";

/**
 * The MIME type of a `.triliummind` file, a mind map as Trilium stores it. Only the import reads
 * it: a mind map note's own MIME type is `application/json`.
 */
export const MIND_MAP_FILE_MIME = "application/vnd.triliumnotes.mindmap+json";

/**
 * The MIME type of a `.triliumrelmap` file, a relation map as Trilium stores it. Only the
 * import reads it: a relation map note's own MIME type is `application/json`.
 */
export const RELATION_MAP_FILE_MIME = "application/vnd.triliumnotes.relationmap+json";

/**
 * The MIME type of a `.triliumchat` file, an AI chat as Trilium stores it. Only the import reads
 * it: an AI chat note's own MIME type is `application/json`.
 */
export const CHAT_FILE_MIME = "application/vnd.triliumnotes.chat+json";

/** Whether a note of `type` and `mime` is a handwriting note. */
export function isHandwritingNote(type: string | null | undefined, mime: string | null | undefined) {
    return type === "code" && mime === HANDWRITING_MIME;
}

/**
 * The extension, without the dot, of a file holding the stored content of a note of the given type,
 * as a download names it; `undefined` for a code language without one of its own and for a type
 * whose file is named by its MIME type alone, such as a file or an image note.
 */
export function getNoteFileExtension(type: string | null | undefined, mime: string) {
    if (isHandwritingNote(type, mime)) return "triliumink";

    switch (type) {
        case "text": return "html";
        case "code": return getExtensionForMime(mime) ?? MARKDOWN_EXTENSIONS[mime];
        case "canvas": return "excalidraw";
        case "mermaid": return "mermaid";
        case "spreadsheet": return "triliumsheet";
        case "mindMap": return "triliummind";
        case "relationMap": return "triliumrelmap";
        case "llmChat": return "triliumchat";
        case "search": return "json";
        default: return undefined;
    }
}

/** The extension of the Markdown MIME types missing from `MIME_TYPES_DICT`. */
const MARKDOWN_EXTENSIONS: Partial<Record<string, string>> = {
    "text/markdown": "md"
};

/** Whether a `code` note of `mime` holds Markdown, which renders as text rather than as code. */
export function isMarkdownMime(mime: string) {
    return MARKDOWN_MIME_TYPES.includes(mime);
}

/**
 * The format of the content of a note of `type` and `mime`, which a save checks before it writes:
 * the type, with Markdown and handwriting apart from other code. The language of other code is
 * not part of it.
 */
export function getContentFormat(type: string, mime: string) {
    if (type !== "code") {
        return type;
    }
    if (isHandwritingNote(type, mime)) {
        return "handwriting";
    }
    return isMarkdownMime(mime) ? "markdown" : "code";
}

/**
 * The kind of content a note renders as, which picks its renderer: `iconPack` for an icon pack's
 * manifest, `markdown` for a Markdown code note, `handwriting` for a handwriting note, else what
 * {@link getFileContentType} names.
 *
 * @param hasIconPackLabel whether the note carries `#iconPack`, disabled or not.
 */
export function getNoteContentType(type: string, mime: string, hasIconPackLabel: boolean) {
    if ((type === "code" || type === "file") && mime === "application/json" && hasIconPackLabel) {
        return "iconPack";
    }
    if (type === "code" && isMarkdownMime(mime)) {
        return "markdown";
    }
    if (isHandwritingNote(type, mime)) {
        return "handwriting";
    }
    return getFileContentType(type, mime);
}

/**
 * Narrows a file, or a `viewConfig` or `tocCache` attachment, to the kind of file its media type
 * names.
 */
export function getFileContentType(type: string, mime: string) {
    if (type === "file" && mime === "application/pdf") return "pdf";
    if (type === "file" && mime === CANVAS_ATTACHMENT_MIME) return "canvasDrawing";
    if (type === "file" && mime === MERMAID_ATTACHMENT_MIME) return "mermaidDiagram";
    if ((type === "file" || type === "viewConfig" || type === "tocCache")
        && mime === "application/json") return "code";
    if (type === "file" && mime.startsWith("audio/")) return "audio";
    if (type === "file" && mime.startsWith("video/")) return "video";
    if (type === "file" && isOfficeMimeType(mime)) return "office";
    return type;
}

/**
 * The group of the share theme's manifest, `content:<group>`, that holds the renderer the app
 * loads on demand for each kind of content {@link getNoteContentType} names. A kind it renders
 * with nothing loaded on demand, such as text or code, has none. Each group is a key of the
 * client's `CONTENT_RENDERERS`.
 */
export const CONTENT_RENDERER_GROUPS: Readonly<Record<string, string>> = {
    iconPack: "iconPack",
    markdown: "markdown",
    image: "image",
    canvasDrawing: "file",
    mermaidDiagram: "file",
    pdf: "file",
    audio: "file",
    video: "file",
    render: "render",
    webView: "webView",
    llmChat: "llmChat"
};

/** The group {@link CONTENT_RENDERER_GROUPS} names for content of `kind`, or `undefined` for none. */
export function getContentRendererGroup(kind: string) {
    return lookUpMime(CONTENT_RENDERER_GROUPS, kind);
}

const MARKDOWN_MIME_TYPES = [ "text/markdown", "text/x-markdown", "text/x-gfm" ];

const FULL_WIDTH_NOTE_TYPES = [
    "code", "image", "mermaid", "book", "render", "canvas", "webView", "noteMap", "relationMap",
    "mindMap", "spreadsheet"
];

function getFileMimeIcon(mime: string): string {
    if (mime.startsWith("video/")) return "bx bx-video";
    if (mime.startsWith("audio/")) return "bx bx-music";
    if (isFontMimeType(mime)) return "bx bx-font";
    return lookUpMime(FILE_MIME_MAPPINGS, mime) ?? NOTE_TYPE_ICONS.file;
}

function getImageMimeIcon(mime: string): string {
    return lookUpMime(IMAGE_MIME_MAPPINGS, mime) ?? NOTE_TYPE_ICONS.image;
}

/**
 * `hasOwn` rather than a plain lookup: the media type is whatever was stored, so `"constructor"` reaches
 * these tables, and reading it off one would answer with something from its prototype — a function, which
 * survives the `??` and is handed on as an icon class.
 */
function lookUpMime(mappings: Record<string, string>, mime: string): string | undefined {
    return Object.hasOwn(mappings, mime) ? mappings[mime] : undefined;
}
