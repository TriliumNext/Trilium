/**
 * Reads the entries of a Samsung Notes `.sdocx` archive that the importer converts: `note.note`,
 * which holds the note's title, its body text with character and paragraph styles and its
 * timestamps; `pageIdInfo.dat`, the order of the pages; and each `<page ID>.page`, of which only
 * the text boxes are read.
 *
 * The layout is little-endian and built from length-prefixed records. A rich-text object is three
 * typed frames: the object base (kind 0), the shape (kind 6) and the shape text (kind 7), whose
 * flexible data holds the text, its style spans and its paragraph records. Unknown record types are
 * kept with their raw payload so the converter can skip them.
 */

/** A character style applied to the UTF-16 range `[start, end)` of the text. */
export interface TextSpan {
    /** A {@link SpanType}, or a type the converter does not read. */
    type: number;
    start: number;
    end: number;
    /** The value after the span's interval type: a color, a size, a flag or a link. */
    payload: Uint8Array;
}

/** A paragraph style applied to the paragraphs `[start, end)`, counted by `\n` separators. */
export interface ParagraphRecord {
    /** A {@link ParagraphType}, or a type the converter does not read. */
    type: number;
    start: number;
    end: number;
    payload: Uint8Array;
}

export interface RichText {
    text: string;
    spans: TextSpan[];
    paragraphs: ParagraphRecord[];
    /** The space around the text, in text units (1/360 of the page width); absent in older files. */
    margins?: { left: number; top: number; right: number; bottom: number };
    /** The objects placed in the text, such as tables; absent when there are none. */
    objects?: EmbeddedObject[];
}

/** An object placed in the text at the UTF-16 offset `textIndex`. */
export interface EmbeddedObject {
    textIndex: number;
    /** The object type: 3 for an image, 10 for a voice recording, 22 for a table, others not read yet. */
    type: number;
    /** Set for a table. */
    table?: Table;
    /** Set for an image, and for a drawing (type 14) as the picture Samsung Notes renders of it. */
    image?: EmbeddedImage;
    /** Set for a voice recording; other object types are not read yet. */
    voice?: EmbeddedVoice;
    /** Set for a code block (type 23). */
    code?: EmbeddedCode;
}

export interface EmbeddedCode {
    /** The language as Samsung Notes names it, such as `plaintext`; empty when unset. */
    language: string;
    text: string;
}

export interface EmbeddedVoice {
    /** The bind ID of its audio file in `media/`. */
    mediaId: number;
    /** The name Samsung Notes shows, the note's title unless it was renamed; empty when unset. */
    name: string;
}

export interface EmbeddedImage {
    /** The bind ID of its file in `media/`, which `media/mediaInfo.dat` maps to a file name. */
    mediaId: number;
    /** The rotation around its middle, in degrees clockwise, when it is turned. */
    rotation?: number;
    /**
     * Where the image lies, upright, in page units down the stacked pages, for an image placed on
     * the page rather than in a line of the text.
     */
    bounds?: Bounds;
}

/** A rectangle in page units. */
export interface Bounds {
    left: number;
    top: number;
    right: number;
    bottom: number;
}

export interface Table {
    /** Whether the first row and the first column are headings. */
    headingRow: boolean;
    headingColumn: boolean;
    rows: TableCell[][];
}

export interface TableCell {
    columnIndex: number;
    rowSpan: number;
    columnSpan: number;
    /** ARGB, when the cell has a background of its own. */
    backgroundColor?: number;
    text: RichText;
}

export interface SamsungNote {
    title: string;
    body: RichText;
    /** The width of a new page, which sets the scale of the text; absent in older files. */
    pageWidth?: number;
    /** Microseconds since the Unix epoch. */
    createdUsec: bigint;
    modifiedUsec: bigint;
}

/** A text box placed on a page, with its bounds in page units. */
export interface TextBox {
    text: RichText;
    left: number;
    top: number;
    right: number;
    bottom: number;
    /** ARGB, set for a sticky memo. */
    backgroundColor?: number;
    /** The rotation around the middle of the bounds, in degrees clockwise, when the box is turned. */
    rotation?: number;
}

/**
 * A sticky memo on a page: a note of its own, saved as an `.sdocx` file in `media/`, shown as an
 * icon in the rectangle given, in page units.
 */
export interface StickyMemo {
    mediaId: number;
    /** ARGB, when the memo has a color. */
    backgroundColor?: number;
    left: number;
    top: number;
    right: number;
    bottom: number;
}

/** A pen stroke, with its points in page units and their pressure from 0 to 1. */
export interface Stroke {
    points: { x: number; y: number; pressure: number }[];
    /** ARGB, absent for the default color. */
    color?: number;
    /** The width of the pen, in page units; absent for the default one. */
    penSize?: number;
}

/** A page of a PDF file in `media/`, drawn on a Samsung Notes page in the rectangle given, in page units. */
export interface PdfPage {
    mediaId: number;
    /** Counted from zero. */
    pageIndex: number;
    left: number;
    top: number;
    right: number;
    bottom: number;
}

export interface SamsungPage {
    width: number;
    height: number;
    /** The page's background color as ARGB, when one is set. */
    backgroundColor?: number;
    /** The page's template, a {@link TemplateType} or another, when one is set. */
    templateType?: number;
    /** The pages of PDF files drawn on the page, from top to bottom. */
    pdfPages: PdfPage[];
    textBoxes: TextBox[];
    /** The sticky memos on the page; their content is in their own files. */
    memos: StickyMemo[];
    strokes: Stroke[];
    /** How many objects of each type the importer does not read, by type name. */
    skipped: Record<string, number>;
}

/** The templates with a pattern, as the app's `SpenWPage.TYPE_*` constants number them. */
export const TemplateType = {
    narrowLines: 1,
    lines: 2,
    wideLines: 3,
    narrowGrid: 4,
    grid: 5,
    wideGrid: 6,
    narrowDots: 7,
    dots: 8,
    wideDots: 9,
    oxford: 11
} as const;

export const SpanType = {
    foregroundColor: 1,
    fontSize: 3,
    bold: 5,
    italic: 6,
    underline: 7,
    hyperlink: 9,
    backgroundColor: 17,
    strikethrough: 20
} as const;

export const ParagraphType = {
    indentLevel: 2,
    alignment: 3,
    lineSpacing: 4,
    bullet: 5,
    spacingBefore: 8,
    spacingAfter: 9,
    predefinedStyle: 10
} as const;

const EMPTY_TEXT: RichText = { text: "", spans: [], paragraphs: [] };

/** The page object types the importer reads. */
const ObjectType = { stroke: 1, textBox: 2, image: 3, voice: 10, painting: 14, table: 22, code: 23 } as const;

/** The names of the other object types, which a page reports as skipped. */
const SKIPPED_OBJECT_NAMES: Record<number, string> = {
    3: "images",
    7: "shapes",
    8: "lines",
    10: "voice recordings",
    22: "tables",
    24: "attached files",
    // `SpenObjectBase.TYPE_STROKE_DEV_VERSION` and `TYPE_STROKE_BRUSH`, whose layout is not known.
    15: "strokes",
    18: "strokes"
};

/** Object types that draw on the page, which make a note a handwriting note. */
export const DRAWING_OBJECT_TYPES = [ "strokes", "shapes", "lines" ];

/** Each page object and layer ends with a hash of its content. */
const INTEGRITY_HASH_SIZE = 32;

/** Parses an uncompressed `note.note` entry. Throws on a truncated or malformed record. */
export function parseNoteFile(data: Uint8Array): SamsungNote {
    const header = new Reader(data);
    const fixedEnd = header.u32();
    if (fixedEnd < 4 || fixedEnd > data.length) {
        throw new Error("note.note: the fixed data ends outside the file");
    }

    const reader = new Reader(data.subarray(0, fixedEnd), 4);
    reader.mask();
    reader.mask();
    reader.u32(); // format version
    reader.nullableUtf16U16(); // note ID
    reader.u32(); // file revision
    const createdUsec = reader.i64();
    const modifiedUsec = reader.i64();
    reader.skip(5 * 4); // width, height, horizontal and vertical padding, minimum format version

    const title = parseTextObject(new Reader(reader.bytes(reader.u32())));
    const body = parseTextObject(new Reader(reader.bytes(reader.u32())));
    const pageWidth = reader.remaining() >= 8 ? reader.u32() || undefined : undefined;

    return { title: title.text.text, body: body.text, pageWidth, createdUsec, modifiedUsec };
}

/** Reads `pageIdInfo.dat`: a hash, the number of pages, then each page's ID followed by its hash. */
export function parsePageIds(data: Uint8Array): string[] {
    const reader = new Reader(data, INTEGRITY_HASH_SIZE);
    const ids: string[] = [];
    const count = reader.u16();
    for (let i = 0; i < count; i++) {
        ids.push(reader.utf16(reader.u16()));
        reader.skip(INTEGRITY_HASH_SIZE);
    }
    return ids;
}

/**
 * Reads the text boxes of a `.page` entry. The header holds the offset of the layers and the page's
 * size; each layer holds a tree of objects, each a type, a child count and a size that counts the
 * object's hash. The text boxes of every layer are read, hidden ones excepted.
 */
export function parsePageFile(data: Uint8Array): SamsungPage {
    const header = new Reader(data);
    const layerOffset = header.u32();
    const propertyOffset = header.u32();
    const headerEnd = propertyOffset || layerOffset;
    header.mask();
    const properties = header.mask();
    header.u32(); // orientation
    const width = header.u32();
    const height = header.u32();
    header.skip(2 * 4); // offset
    header.skip(header.u16() * 2); // page ID
    // The modification time and the format version follow in files that have them.
    const formatVersion = header.position + 12 <= headerEnd ? (header.skip(8), header.u32()) : undefined;
    const { backgroundColor, templateType, pdfPages, memos, end } = propertyOffset
        ? readPageProperties(new Reader(data.subarray(propertyOffset)), properties, formatVersion)
        : { backgroundColor: undefined, templateType: undefined, pdfPages: [], memos: [], end: undefined };

    const page: SamsungPage = { width, height, backgroundColor, templateType, pdfPages, memos, textBoxes: [], strokes: [], skipped: {} };
    // Some pages end with a 60-byte trailer that the header points at instead of the layers, which
    // then follow the page properties.
    const propertiesEnd = end === undefined ? undefined : propertyOffset + end;
    try {
        readLayers(new Reader(data, layerOffset), page);
    } catch (error) {
        if (propertiesEnd === undefined || propertiesEnd === layerOffset) {
            throw error;
        }
        Object.assign(page, { textBoxes: [], strokes: [], skipped: {} });
        readLayers(new Reader(data, propertiesEnd), page);
    }
    return page;
}

function readLayers(reader: Reader, page: SamsungPage) {
    const layerCount = reader.u16();
    reader.u16(); // current layer
    for (let layer = 0; layer < layerCount; layer++) {
        reader.skip(reader.u32() - 4); // layer header, whose size counts its own size field
        const objectCount = reader.u32();
        for (let i = 0; i < objectCount; i++) {
            readPageObject(reader, page);
        }
        reader.skip(INTEGRITY_HASH_SIZE);
    }
}

/**
 * Reads the page properties, which follow the header in the order of the bits set in its field
 * mask: the content bounds (bit 0), tags (1), a template URI (2), a background image and its mode
 * (3, 4), the background color (5), the background's width and rotation (6, 7), the pages of PDF
 * files drawn on the page (8), the template type (9), the cached pictures of the page (10), two
 * fields of 4 bytes (11, 12), then the custom objects such as sticky memos (18). Each PDF page is its
 * media ID, its page index and its rectangle, whose edges are integers since format version 2034
 * and the bits of floats before. `end` is where the properties end, unless a field of unknown size
 * (bits 13 to 17, or from 19) is set.
 */
function readPageProperties(reader: Reader, fields: Mask, formatVersion: number | undefined) {
    const properties: {
        backgroundColor?: number; templateType?: number; pdfPages: PdfPage[]; memos: StickyMemo[]; end?: number;
    } = { pdfPages: [], memos: [] };
    if (fields.has(0)) {
        reader.skip(4 * 8);
    }
    if (fields.has(1)) {
        const tagCount = reader.u16();
        for (let i = 0; i < tagCount; i++) {
            reader.skip(reader.u16() * 2);
        }
    }
    if (fields.has(2)) {
        reader.skip(reader.u16() * 2);
    }
    if (fields.has(3)) {
        reader.u32();
    }
    if (fields.has(4)) {
        reader.u32();
    }
    if (fields.has(5)) {
        properties.backgroundColor = reader.u32();
    }
    if (fields.has(6)) {
        reader.u32();
    }
    if (fields.has(7)) {
        reader.u32();
    }
    if (fields.has(8)) {
        const count = reader.u16();
        const integers = (formatVersion ?? 0) >= 2034;
        for (let i = 0; i < count; i++) {
            const mediaId = reader.i32();
            const pageIndex = reader.i32();
            const [ left, top, right, bottom ] = [ 0, 1, 2, 3 ].map(() => integers ? reader.i32() : reader.f32());
            if (mediaId >= 0 && pageIndex >= 0 && right > left && bottom > top) {
                properties.pdfPages.push({ mediaId, pageIndex, left, top, right, bottom });
            }
        }
        properties.pdfPages.sort((a, b) => a.top - b.top);
    }
    if (fields.has(9)) {
        properties.templateType = reader.u32();
    }
    if (fields.has(10)) {
        const count = reader.u32();
        reader.skip(count * reader.u16());
    }
    if (fields.has(11)) {
        reader.u32();
    }
    if (fields.has(12)) {
        reader.u32();
    }
    // A page that has one of bits 13 to 17, whose sizes are not known, keeps its memos unread.
    if ([ 13, 14, 15, 16, 17 ].some((bit) => fields.has(bit))) {
        return properties;
    }
    if (fields.has(18)) {
        const count = reader.u32();
        for (let i = 0; i < count; i++) {
            reader.u32();
            const memo = parseStickyMemo(reader.bytes(reader.u32()));
            if (memo) {
                properties.memos.push(memo);
            }
        }
    }
    if (!fields.hasAbove(18)) {
        properties.end = reader.position;
    }
    return properties;
}

/**
 * Reads a sticky memo record: a header (flexible-data offset and two masks), the memo's UUID, its
 * integer properties (`co_attach_file` names its file by media ID), its string properties
 * (`skn_bg_color` is its color as a signed ARGB), then its icon's rectangle as four doubles.
 */
function parseStickyMemo(data: Uint8Array): StickyMemo | undefined {
    const record = readRecord(data).fixed;
    record.skip(record.u16()); // UUID, in ASCII
    const integers = new Map<string, number>();
    const integerCount = record.u32();
    for (let i = 0; i < integerCount; i++) {
        integers.set(record.ascii(record.u32()), record.i32());
    }
    const strings = new Map<string, string>();
    const stringCount = record.u32();
    for (let i = 0; i < stringCount; i++) {
        strings.set(record.ascii(record.u32()), record.ascii(record.u32()));
    }
    const [ left, top, right, bottom ] = [ record.f64(), record.f64(), record.f64(), record.f64() ];
    const mediaId = integers.get("co_attach_file");
    if (mediaId === undefined || mediaId < 0) {
        return undefined;
    }
    const color = Number.parseInt(strings.get("skn_bg_color") ?? "", 10);
    return { mediaId, ...(Number.isFinite(color) && { backgroundColor: color >>> 0 }), left, top, right, bottom };
}

function readPageObject(reader: Reader, page: SamsungPage) {
    const type = reader.u8();
    const childCount = reader.u16();
    const size = reader.u32();
    if (size < INTEGRITY_HASH_SIZE) {
        throw new Error(`sdocx: page object size ${size} is smaller than its hash`);
    }
    const payload = reader.bytes(size - INTEGRITY_HASH_SIZE);
    reader.skip(INTEGRITY_HASH_SIZE);

    if (type === ObjectType.textBox) {
        const { text, base } = parseTextObject(new Reader(payload));
        if (base.visible) {
            page.textBoxes.push({ text, ...base.bounds, ...(base.rotation && { rotation: base.rotation }) });
        }
    } else if (type === ObjectType.stroke) {
        const stroke = readStroke(payload);
        if (stroke === null) {
            page.skipped.strokes = (page.skipped.strokes ?? 0) + 1;
        } else if (stroke) {
            page.strokes.push(stroke);
        }
    } else if (SKIPPED_OBJECT_NAMES[type]) {
        const name = SKIPPED_OBJECT_NAMES[type];
        page.skipped[name] = (page.skipped[name] ?? 0) + 1;
    }
    for (let i = 0; i < childCount; i++) {
        readPageObject(reader, page);
    }
}

interface ObjectBase {
    visible: boolean;
    bounds: Bounds;
    /** The rotation around the middle of `bounds`, in degrees clockwise, or 0. */
    rotation: number;
    /** Whether the object is placed on the page rather than in a line of the text. */
    placedFreely: boolean;
}

function parseTextObject(reader: Reader): { text: RichText; base: ObjectBase } {
    const base = parseObjectBase(readFrame(reader, 0));
    readFrame(reader, 6);
    const shapeText = readFrame(reader, 7);
    const text = shapeText.fields.has(0) ? parseTextCommon(new Reader(shapeText.flexible)) : EMPTY_TEXT;
    return { text, base };
}

/**
 * Reads a stroke, or returns `null` for one that cannot be read, which the page reports as skipped
 * instead of failing the note. The stroke's payload is bounded by its object's size, so the
 * objects after it are read either way.
 */
function readStroke(payload: Uint8Array): Stroke | undefined | null {
    try {
        return parseStroke(new Reader(payload));
    } catch {
        return null;
    }
}

/**
 * Reads a stroke: the object base, then a frame of kind 1 whose fixed data holds the point count
 * and the points by channel (positions, pressures, timestamps, then tilt and orientation from a
 * stylus when property bit 2 is set, and a 2-byte tail), and whose flexible data holds the style.
 * Compressed channels (property bit 0) store the first value in full and each next one as a 16-bit
 * delta: bit 15 is the sign, the rest the magnitude in 1/32 of a unit for positions and 1/4096 for
 * the pressure. Other channels store every value in full, positions as 64-bit or 32-bit floats,
 * which only the size of the point data tells apart. Returns `undefined` for a hidden stroke and
 * one without points, and `null` for point data of neither size.
 */
function parseStroke(reader: Reader): Stroke | undefined | null {
    const base = parseObjectBase(readFrame(reader, 0));
    const frame = readFrame(reader, 1);
    const channels = new Reader(frame.fixed);
    const count = channels.u16();
    if (!base.visible || count === 0) {
        return undefined;
    }

    const compressed = frame.properties.has(0);
    const xs: number[] = [];
    const ys: number[] = [];
    if (compressed) {
        let x = channels.f64();
        let y = channels.f64();
        xs.push(x);
        ys.push(y);
        for (let i = 1; i < count; i++) {
            x += signedDelta(channels.u16(), 32);
            y += signedDelta(channels.u16(), 32);
            xs.push(x);
            ys.push(y);
        }
    } else {
        const otherChannels = count * (frame.properties.has(2) ? 16 : 8) + 2;
        const coordinateSize = (channels.remaining() - otherChannels) / (2 * count);
        if (coordinateSize !== 4 && coordinateSize !== 8) {
            return null;
        }
        for (let i = 0; i < count; i++) {
            xs.push(coordinateSize === 8 ? channels.f64() : channels.f32());
            ys.push(coordinateSize === 8 ? channels.f64() : channels.f32());
        }
    }
    let pressure = channels.f32();
    const pressures = [ pressure ];
    for (let i = 1; i < count; i++) {
        pressure = compressed ? pressure + signedDelta(channels.u16(), 4096) : channels.f32();
        pressures.push(pressure);
    }

    const style = new Reader(frame.flexible);
    if (frame.fields.has(0)) style.u32(); // legacy pen name
    if (frame.fields.has(1)) style.u32(); // pen settings
    const color = frame.fields.has(2) ? style.u32() : undefined;
    const penSize = frame.fields.has(3) ? style.f32() : undefined;

    const points = xs.map((x, i) => ({ x, y: ys[i], pressure: Math.min(1, Math.max(0, pressures[i])) }));
    if (points.some(({ x, y }) => !Number.isFinite(x) || !Number.isFinite(y))) {
        throw new Error("sdocx: a stroke has a point outside the page");
    }
    return { points, color, penSize: penSize !== undefined && penSize > 0 ? penSize : undefined };
}

function signedDelta(raw: number, divisor: number): number {
    const magnitude = (raw & 0x7fff) / divisor;
    return raw & 0x8000 ? -magnitude : magnitude;
}

/**
 * Reads the object base: its fixed data holds a format version, the UUID, the modification time and
 * the bounds, upright. Its flexible data starts with the rotation around the middle of the bounds,
 * in degrees, when field 0 is set; the points of a stroke are stored turned already. Field 18 is
 * set on an object placed on the page, and not on an object in a line of the text.
 */
function parseObjectBase(frame: Frame): ObjectBase {
    const fixed = new Reader(frame.fixed);
    fixed.u32();
    fixed.skip(fixed.u16()); // UUID, in UTF-8
    fixed.i64();
    const bounds = { left: fixed.f64(), top: fixed.f64(), right: fixed.f64(), bottom: fixed.f64() };
    const degrees = frame.fields.has(0) ? new Reader(frame.flexible).f32() : 0;
    return {
        visible: frame.properties.has(3),
        bounds,
        rotation: Number.isFinite(degrees) ? degrees % 360 : 0,
        placedFreely: frame.fields.has(18)
    };
}

function parseTextCommon(outer: Reader): RichText {
    const reader = new Reader(outer.bytes(outer.u32()));
    const text = reader.utf16(reader.u32());

    const spans: TextSpan[] = [];
    const spanCount = reader.u32();
    for (let i = 0; i < spanCount; i++) {
        const record = new Reader(reader.bytes(reader.u16()));
        const type = record.u32();
        const start = record.u32();
        const end = record.u32();
        record.u32(); // interval type: whether text typed at either end takes the style
        spans.push({ type, start, end, payload: record.rest() });
    }

    const paragraphs: ParagraphRecord[] = [];
    const paragraphCount = reader.u32();
    for (let i = 0; i < paragraphCount; i++) {
        const record = new Reader(reader.bytes(reader.u16()));
        const type = record.u32();
        const start = record.u32();
        const end = record.u32();
        paragraphs.push({ type, start, end, payload: record.rest() });
    }
    const margins = reader.remaining() >= 16
        ? { left: reader.f32(), top: reader.f32(), right: reader.f32(), bottom: reader.f32() }
        : undefined;
    const objects = margins ? readEmbeddedObjects(reader) : [];

    return { text, spans, paragraphs, ...(margins && { margins }), ...(objects.length && { objects }) };
}

/**
 * Reads the objects after the margins: the text's alignment in its box, the sections of the text,
 * then a flags word whose bit 0 says that a list of objects follows. Each object is its size, type
 * and data, then the text offset it sits at and two layout fields.
 */
function readEmbeddedObjects(reader: Reader): EmbeddedObject[] {
    if (reader.remaining() < 1) {
        return [];
    }
    reader.u8(); // gravity
    if (reader.remaining() >= 2) {
        reader.skip(reader.u16() * 8); // sections: start and length
    }
    if (reader.remaining() < 8) {
        return [];
    }
    const flags = reader.u32();
    reader.u32();
    if (!(flags & 1)) {
        return [];
    }

    const objects: EmbeddedObject[] = [];
    const count = reader.u32();
    for (let i = 0; i < count; i++) {
        const record = new Reader(reader.bytes(reader.u32()));
        const size = record.u32();
        const type = record.u32();
        const data = record.bytes(size);
        const textIndex = record.u32();
        if (type === ObjectType.table) {
            objects.push({ textIndex, type, table: parseTable(new Reader(data)) });
        } else if (type === ObjectType.painting) {
            const image = parsePainting(new Reader(data));
            objects.push({ textIndex, type, ...(image && { image }) });
        } else if (type === ObjectType.image) {
            const image = parseImage(new Reader(data));
            objects.push({ textIndex, type, ...(image && { image }) });
        } else if (type === ObjectType.voice) {
            const voice = parseVoice(new Reader(data));
            objects.push({ textIndex, type, ...(voice && { voice }) });
        } else if (type === ObjectType.code) {
            const code = parseCode(new Reader(data));
            objects.push({ textIndex, type, ...(code && { code }) });
        } else {
            objects.push({ textIndex, type });
        }
    }
    return objects;
}

/**
 * Reads an image: the object base, a shape base (kind 6), a shape (kind 7) and the image's own
 * settings (kind 3: crop, border). The shape's flexible data holds, by field bit, its text (0), the
 * text area type (1), a pen name (2), a pen setting (4) and its fill (5); a fill of kind 2 is an
 * image fill, whose mode byte is followed by the media ID. Bit 3 is a field the image layout does
 * not use. Returns `undefined` for a hidden image and one without a file.
 */
function parseImage(reader: Reader): EmbeddedImage | undefined {
    const base = parseObjectBase(readFrame(reader, 0));
    readFrame(reader, 6);
    const shape = readFrame(reader, 7);
    const fields = new Reader(shape.flexible);
    if (!base.visible || shape.fields.has(3) || !shape.fields.has(5)) {
        return undefined;
    }
    if (shape.fields.has(0)) {
        fields.skip(fields.u32());
    }
    if (shape.fields.has(1)) {
        fields.u8();
    }
    if (shape.fields.has(2)) {
        fields.u32();
    }
    if (shape.fields.has(4)) {
        fields.u32();
    }
    const fillSize = fields.u32();
    const fillKind = fields.u8();
    const fill = new Reader(fields.bytes(fillSize));
    if (fillKind !== 2) {
        return undefined;
    }
    fill.u8(); // fill mode
    const mediaId = fill.i32();
    if (mediaId < 0) {
        return undefined;
    }
    return {
        mediaId,
        ...(base.rotation && { rotation: base.rotation }),
        ...(base.placedFreely && { bounds: base.bounds })
    };
}

/**
 * Reads a drawing made with the drawing tool: the object base, then a frame of kind 14 whose
 * flexible data holds, by field bit, the media ID of the drawing's own document (0, an `.spp`
 * archive whose painting is a bitmap) and of its rendered picture (1, a JPEG). Only the picture is
 * read. Returns `undefined` for a hidden drawing and one without a picture.
 */
function parsePainting(reader: Reader): EmbeddedImage | undefined {
    const base = parseObjectBase(readFrame(reader, 0));
    const frame = readFrame(reader, ObjectType.painting);
    if (!base.visible || !frame.fields.has(1)) {
        return undefined;
    }
    const fields = new Reader(frame.flexible);
    if (frame.fields.has(0)) {
        fields.i32();
    }
    const mediaId = fields.i32();
    return mediaId >= 0 ? { mediaId } : undefined;
}

/**
 * Reads a voice recording: the object base, then a frame of kind 10 whose flexible data holds, by
 * field bit, the media ID of the audio file (0), the recording's name (1) and its length as text
 * (2), followed by the colors of its player. Returns `undefined` for a hidden recording and one
 * without a file.
 */
function parseVoice(reader: Reader): EmbeddedVoice | undefined {
    const base = parseObjectBase(readFrame(reader, 0));
    const frame = readFrame(reader, ObjectType.voice);
    if (!base.visible || !frame.fields.has(0)) {
        return undefined;
    }
    const fields = new Reader(frame.flexible);
    const mediaId = fields.i32();
    const name = frame.fields.has(1) ? fields.utf16(fields.u16()) : "";
    return mediaId >= 0 ? { mediaId, name } : undefined;
}

/**
 * Reads a code block: the object base, then a frame of kind 23 whose flexible data holds, by field
 * bit, the language (0) and the code (1), each a sized rich-text object. Returns `undefined` for a
 * hidden code block.
 */
function parseCode(reader: Reader): EmbeddedCode | undefined {
    const base = parseObjectBase(readFrame(reader, 0));
    const frame = readFrame(reader, ObjectType.code);
    if (!base.visible) {
        return undefined;
    }
    const fields = new Reader(frame.flexible);
    const readText = (bit: number) => frame.fields.has(bit)
        ? parseTextObject(new Reader(fields.bytes(fields.u32()))).text.text
        : "";
    const language = readText(0);
    return { language, text: readText(1) };
}

/**
 * Reads `media/mediaInfo.dat`, which maps the media IDs of the objects to the files of `media/`: a
 * format version and a count, then per file a sized record starting with its ID and its name.
 */
export function parseMediaInfo(data: Uint8Array): Map<number, string> {
    const reader = new Reader(data);
    reader.u32();
    const files = new Map<number, string>();
    const count = reader.u16();
    for (let i = 0; i < count; i++) {
        const record = new Reader(reader.bytes(reader.u32()));
        const id = record.u32();
        files.set(id, record.utf16(record.u16()));
    }
    return files;
}

/**
 * Reads a table: the object base, then a frame of kind 22 whose flexible data holds, by field bit,
 * the minimum column width (0) and row height (1), the column widths (2) and the rows (3). Its
 * property bits 0 and 1 make the first column and the first row headings.
 */
function parseTable(reader: Reader): Table {
    readFrame(reader, 0);
    let frame = readFrame(reader);
    while (frame.kind !== ObjectType.table) {
        frame = readFrame(reader);
    }
    const fields = new Reader(frame.flexible);
    if (frame.fields.has(0)) {
        fields.f32();
    }
    if (frame.fields.has(1)) {
        fields.f32();
    }
    if (frame.fields.has(2)) {
        fields.skip(fields.u32() * 4);
    }
    const rows: TableCell[][] = [];
    if (frame.fields.has(3)) {
        const rowCount = fields.u32();
        for (let i = 0; i < rowCount; i++) {
            rows.push(parseTableRow(fields.bytes(fields.u32())));
        }
    }
    return { headingColumn: frame.properties.has(0), headingRow: frame.properties.has(1), rows };
}

/** A row's fixed data: its height and index, then its cells, each preceded by its size. */
function parseTableRow(data: Uint8Array): TableCell[] {
    const { fixed } = readRecord(data);
    fixed.f32(); // height
    fixed.u32(); // index
    const cells: TableCell[] = [];
    const cellCount = fixed.u32();
    for (let i = 0; i < cellCount; i++) {
        cells.push(parseTableCell(fixed.bytes(fixed.u32())));
    }
    return cells;
}

/**
 * A cell's fixed data: its column index, row and column spans, background color, bounds, an
 * editable flag, then its text as a sized rich-text object. Property bit 0 says the background is
 * the cell's own rather than the table's.
 */
function parseTableCell(data: Uint8Array): TableCell {
    const { properties, fixed } = readRecord(data);
    const columnIndex = fixed.u32();
    const rowSpan = fixed.u32();
    const columnSpan = fixed.u32();
    const backgroundColor = fixed.u32();
    fixed.skip(4 * 8); // bounds
    fixed.u8(); // editable
    const { text } = parseTextObject(new Reader(fixed.bytes(fixed.u32())));
    return {
        columnIndex,
        rowSpan: Math.max(rowSpan, 1),
        columnSpan: Math.max(columnSpan, 1),
        ...(properties.has(0) && { backgroundColor }),
        text
    };
}

/**
 * Reads a table, row, cell or memo record: the offset of its flexible data (from the record's start), a
 * property mask and a field mask, then the fixed data up to that offset.
 */
function readRecord(data: Uint8Array): { properties: Mask; fixed: Reader } {
    const header = new Reader(data);
    const flexibleOffset = header.u32();
    const properties = header.mask();
    const fields = header.mask();
    const fixedEnd = flexibleOffset === 0 && fields.isEmpty() ? data.length : flexibleOffset;
    if (fixedEnd < header.position || fixedEnd > data.length) {
        throw new Error("sdocx: a record has its flexible data outside the record");
    }
    return { properties, fixed: new Reader(data.subarray(0, fixedEnd), header.position) };
}

interface Frame {
    kind: number;
    properties: Mask;
    fields: Mask;
    fixed: Uint8Array;
    flexible: Uint8Array;
}

/**
 * Reads one typed frame: its size (counting the size field), kind, the offset of its flexible data
 * (from the frame's start), a property mask and a field mask. A zero offset with no fields set means
 * the frame has no flexible data. Throws when the kind is not `expectedKind`, if given.
 */
function readFrame(reader: Reader, expectedKind?: number): Frame {
    const size = reader.u32();
    if (size < 12) {
        throw new Error(`sdocx: invalid frame size ${size}`);
    }
    const data = reader.bytes(size - 4);
    const header = new Reader(data);
    const kind = header.i16();
    if (expectedKind !== undefined && kind !== expectedKind) {
        throw new Error(`sdocx: expected frame ${expectedKind}, found ${kind}`);
    }
    const flexibleOffset = header.u32();
    const properties = header.mask();
    const fields = header.mask();
    const fixedEnd = flexibleOffset === 0 && fields.isEmpty() ? size : flexibleOffset;
    if (fixedEnd < header.position + 4 || fixedEnd > size) {
        throw new Error(`sdocx: frame ${kind} has its flexible data outside the frame`);
    }
    return {
        kind,
        properties,
        fields,
        fixed: data.subarray(header.position, fixedEnd - 4),
        flexible: data.subarray(fixedEnd - 4)
    };
}

class Mask {
    constructor(private readonly data: Uint8Array) {}

    has(bit: number): boolean {
        return ((this.data[bit >> 3] ?? 0) & (1 << (bit & 7))) !== 0;
    }

    isEmpty(): boolean {
        return this.data.every((byte) => byte === 0);
    }

    /** Whether a bit above `bit` is set. */
    hasAbove(bit: number): boolean {
        for (let other = bit + 1; other < this.data.length * 8; other++) {
            if (this.has(other)) return true;
        }
        return false;
    }
}

/** A bounds-checked little-endian reader over a byte range. */
class Reader {
    private readonly view: DataView;

    constructor(private readonly data: Uint8Array, public position = 0) {
        this.view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    }

    f32(): number {
        this.ensure(4);
        const value = this.view.getFloat32(this.position, true);
        this.position += 4;
        return value;
    }

    u8(): number {
        this.ensure(1);
        return this.view.getUint8(this.position++);
    }

    u16(): number {
        this.ensure(2);
        const value = this.view.getUint16(this.position, true);
        this.position += 2;
        return value;
    }

    i32(): number {
        this.ensure(4);
        const value = this.view.getInt32(this.position, true);
        this.position += 4;
        return value;
    }

    i16(): number {
        this.ensure(2);
        const value = this.view.getInt16(this.position, true);
        this.position += 2;
        return value;
    }

    u32(): number {
        this.ensure(4);
        const value = this.view.getUint32(this.position, true);
        this.position += 4;
        return value;
    }

    f64(): number {
        this.ensure(8);
        const value = this.view.getFloat64(this.position, true);
        this.position += 8;
        return value;
    }

    i64(): bigint {
        this.ensure(8);
        const value = this.view.getBigInt64(this.position, true);
        this.position += 8;
        return value;
    }

    bytes(length: number): Uint8Array {
        this.ensure(length);
        const value = this.data.subarray(this.position, this.position + length);
        this.position += length;
        return value;
    }

    remaining(): number {
        return this.data.length - this.position;
    }

    rest(): Uint8Array {
        return this.bytes(this.data.length - this.position);
    }

    skip(length: number) {
        this.bytes(length);
    }

    /** A bit mask preceded by its length in bytes. */
    mask(): Mask {
        return new Mask(this.bytes(this.u8()));
    }

    ascii(length: number): string {
        return String.fromCharCode(...this.bytes(length));
    }

    utf16(units: number): string {
        return new TextDecoder("utf-16le").decode(this.bytes(units * 2));
    }

    /** A UTF-16 string with a 16-bit unit count, where `0xffff` stands for no string. */
    nullableUtf16U16(): string | null {
        const units = this.u16();
        return units === 0xffff ? null : this.utf16(units);
    }

    private ensure(length: number) {
        if (length < 0 || this.position + length > this.data.length) {
            throw new Error("sdocx: a record ends past the end of its data");
        }
    }
}

/** Reads the unsigned 32-bit value at `offset` of a span or paragraph payload. */
export function payloadU32(payload: Uint8Array, offset: number): number | undefined {
    if (offset + 4 > payload.length) {
        return undefined;
    }
    return new DataView(payload.buffer, payload.byteOffset, payload.byteLength).getUint32(offset, true);
}

/** Reads the 32-bit float at `offset` of a span or paragraph payload. */
export function payloadF32(payload: Uint8Array, offset: number): number | undefined {
    if (offset + 4 > payload.length) {
        return undefined;
    }
    return new DataView(payload.buffer, payload.byteOffset, payload.byteLength).getFloat32(offset, true);
}
