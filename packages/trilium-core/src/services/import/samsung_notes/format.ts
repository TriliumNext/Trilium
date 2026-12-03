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
}

export interface SamsungPage {
    width: number;
    height: number;
    /** The page's background color as ARGB, when one is set. */
    backgroundColor?: number;
    textBoxes: TextBox[];
}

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
const ObjectType = { textBox: 2 } as const;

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
    header.mask();
    const properties = header.mask();
    header.u32(); // orientation
    const width = header.u32();
    const height = header.u32();
    const backgroundColor = propertyOffset
        ? readPageBackground(new Reader(data.subarray(propertyOffset, layerOffset)), properties)
        : undefined;

    const reader = new Reader(data, layerOffset);
    const layerCount = reader.u16();
    reader.u16(); // current layer
    const textBoxes: TextBox[] = [];
    for (let layer = 0; layer < layerCount; layer++) {
        reader.skip(reader.u32() - 4); // layer header, whose size counts its own size field
        const objectCount = reader.u32();
        for (let i = 0; i < objectCount; i++) {
            readPageObject(reader, textBoxes);
        }
        reader.skip(INTEGRITY_HASH_SIZE);
    }
    return { width, height, backgroundColor, textBoxes };
}

/**
 * Reads the background color from the page properties, which follow the header in the order of the
 * bits set in its field mask: the content bounds (bit 0), tags (1), a template URI (2), a
 * background image and its mode (3, 4), then the background color (5).
 */
function readPageBackground(reader: Reader, fields: Mask): number | undefined {
    if (!fields.has(5)) {
        return undefined;
    }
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
    return reader.u32();
}

function readPageObject(reader: Reader, textBoxes: TextBox[]) {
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
            textBoxes.push({ text, ...base.bounds });
        }
    }
    for (let i = 0; i < childCount; i++) {
        readPageObject(reader, textBoxes);
    }
}

interface ObjectBase {
    visible: boolean;
    bounds: { left: number; top: number; right: number; bottom: number };
}

function parseTextObject(reader: Reader): { text: RichText; base: ObjectBase } {
    const base = parseObjectBase(readFrame(reader, 0));
    readFrame(reader, 6);
    const shapeText = readFrame(reader, 7);
    const text = shapeText.fields.has(0) ? parseTextCommon(new Reader(shapeText.flexible)) : EMPTY_TEXT;
    return { text, base };
}

/** The object base's fixed data: format version, UUID, modification time, then the bounds. */
function parseObjectBase(frame: Frame): ObjectBase {
    const fixed = new Reader(frame.fixed);
    fixed.u32();
    fixed.skip(fixed.u16()); // UUID, in UTF-8
    fixed.i64();
    const bounds = { left: fixed.f64(), top: fixed.f64(), right: fixed.f64(), bottom: fixed.f64() };
    return { visible: frame.properties.has(3), bounds };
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

    return { text, spans, paragraphs };
}

interface Frame {
    properties: Mask;
    fields: Mask;
    fixed: Uint8Array;
    flexible: Uint8Array;
}

/**
 * Reads one typed frame: its size (counting the size field), kind, the offset of its flexible data
 * (from the frame's start), a property mask and a field mask. A zero offset with no fields set means
 * the frame has no flexible data.
 */
function readFrame(reader: Reader, expectedKind: number): Frame {
    const size = reader.u32();
    if (size < 12) {
        throw new Error(`sdocx: invalid frame size ${size}`);
    }
    const data = reader.bytes(size - 4);
    const header = new Reader(data);
    const kind = header.i16();
    if (kind !== expectedKind) {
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
}

/** A bounds-checked little-endian reader over a byte range. */
class Reader {
    private readonly view: DataView;

    constructor(private readonly data: Uint8Array, public position = 0) {
        this.view = new DataView(data.buffer, data.byteOffset, data.byteLength);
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
