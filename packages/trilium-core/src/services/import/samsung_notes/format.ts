/**
 * Reads `note.note`, the entry of a Samsung Notes `.sdocx` archive that holds the note's title, its
 * body text with character and paragraph styles, and its timestamps.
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
    /** Microseconds since the Unix epoch. */
    createdUsec: bigint;
    modifiedUsec: bigint;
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
    bullet: 5,
    predefinedStyle: 10
} as const;

const EMPTY_TEXT: RichText = { text: "", spans: [], paragraphs: [] };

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

    const title = parseTextObject(reader.bytes(reader.u32()));
    const body = parseTextObject(reader.bytes(reader.u32()));

    return { title: title.text, body, createdUsec, modifiedUsec };
}

function parseTextObject(data: Uint8Array): RichText {
    const reader = new Reader(data);
    readFrame(reader, 0);
    readFrame(reader, 6);
    const shapeText = readFrame(reader, 7);
    if (!shapeText.fields.has(0)) {
        return EMPTY_TEXT;
    }
    return parseTextCommon(new Reader(shapeText.flexible));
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
    fields: Mask;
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
        throw new Error(`note.note: invalid frame size ${size}`);
    }
    const data = reader.bytes(size - 4);
    const header = new Reader(data);
    const kind = header.i16();
    if (kind !== expectedKind) {
        throw new Error(`note.note: expected frame ${expectedKind}, found ${kind}`);
    }
    const flexibleOffset = header.u32();
    header.mask();
    const fields = header.mask();
    const fixedEnd = flexibleOffset === 0 && fields.isEmpty() ? size : flexibleOffset;
    if (fixedEnd < header.position + 4 || fixedEnd > size) {
        throw new Error(`note.note: frame ${kind} has its flexible data outside the frame`);
    }
    return { fields, flexible: data.subarray(fixedEnd - 4) };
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
            throw new Error("note.note: a record ends past the end of its data");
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
