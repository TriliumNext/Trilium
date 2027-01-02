import { compareBytes, decodeUtf8, encodeUtf8 } from "./bytes.js";

/**
 * The part of CBOR (RFC 8949) that the protocol uses: unsigned integers, byte strings, text, arrays and
 * maps. Each value has one valid encoding, by the rules of "Core Deterministic Encoding" (section
 * 4.2.1), and the reader refuses any other, also in a value that it skips.
 */

/** The types of CBOR, as the first 3 bits of a value give them. */
export const CborType = {
    integer: 0,
    bytes: 2,
    text: 3,
    array: 4,
    map: 5
} as const;

export type CborType = typeof CborType[keyof typeof CborType];

/** The bytes don't follow the format, so no correct device or relay sent them. */
export class WireFormatError extends Error {}

const INITIAL_CAPACITY = 256;
const TWO_POW_32 = 2 ** 32;
/** A number below this is part of the first byte. The values after it give the number of bytes that follow. */
const FIRST_LONG = 24;
const LONGEST = 27;
const MAX_SKIPPED_DEPTH = 16;

export class CborWriter {
    private buffer = new Uint8Array(INITIAL_CAPACITY);
    private length = 0;

    /** Writes an integer, or the type and the length of another value. */
    writeHead(type: CborType, value: number) {
        if (!Number.isSafeInteger(value) || value < 0) {
            throw new WireFormatError(`${value} isn't an unsigned integer that JavaScript can represent`);
        }

        if (value < FIRST_LONG) {
            this.writeRaw([ type << 5 | value ]);
            return;
        }

        const size = [ 1, 2, 4 ].find((bytes) => value < 2 ** (8 * bytes)) ?? 8;
        const bytes = [ type << 5 | (FIRST_LONG + Math.log2(size)) ];
        for (let index = size - 1; index >= 0; index--) {
            bytes.push(Math.floor(value / 2 ** (8 * index)) % 256);
        }
        this.writeRaw(bytes);
    }

    writeBytes(bytes: Uint8Array) {
        this.writeHead(CborType.bytes, bytes.length);
        this.writeRaw(bytes);
    }

    writeText(text: string) {
        // `TextEncoder` would replace half of a surrogate pair without an error.
        if (/\p{Surrogate}/u.test(text)) {
            throw new WireFormatError("The text isn't valid Unicode");
        }

        const bytes = encodeUtf8(text);
        this.writeHead(CborType.text, bytes.length);
        this.writeRaw(bytes);
    }

    /** Appends bytes that are already encoded. */
    writeRaw(bytes: ArrayLike<number>) {
        const length = this.length + bytes.length;
        if (length > this.buffer.length) {
            const buffer = new Uint8Array(Math.max(length, 2 * this.buffer.length));
            buffer.set(this.buffer);
            this.buffer = buffer;
        }

        this.buffer.set(bytes, this.length);
        this.length = length;
    }

    finish() {
        return this.buffer.slice(0, this.length);
    }
}

export class CborReader {
    private position = 0;

    constructor(private readonly bytes: Uint8Array) {}

    getPosition() {
        return this.position;
    }

    /** Returns the type of the next value without reading it. */
    peekType(): number {
        if (this.position >= this.bytes.length) {
            throw new WireFormatError("The data ends too early");
        }

        return this.bytes[this.position] >> 5;
    }

    /** Reads an integer, or the length of another value. */
    readHead(type: CborType) {
        const found = this.peekType();
        if (found !== type) {
            throw new WireFormatError(`Expected a value of type ${type}, not ${found}`);
        }

        const short = this.take(1)[0] & 31;
        if (short < FIRST_LONG) {
            return short;
        }
        if (short > LONGEST) {
            throw new WireFormatError("The length of a value must be known");
        }

        const size = 2 ** (short - FIRST_LONG);
        const value = this.take(size).reduce((result, byte) => result * 256 + byte, 0);
        const smallest = size === 1 ? FIRST_LONG : size === 8 ? TWO_POW_32 : 2 ** (4 * size);
        if (value < smallest || !Number.isSafeInteger(value)) {
            throw new WireFormatError("The number isn't in its shortest form, or is too large");
        }

        return value;
    }

    /** Returns a copy, so that a small value doesn't keep a whole message in memory. */
    readBytes() {
        return this.take(this.readHead(CborType.bytes)).slice();
    }

    readText() {
        const bytes = this.take(this.readHead(CborType.text));
        const text = decodeUtf8(bytes);
        if (text === null) {
            throw new WireFormatError("The text isn't valid UTF-8");
        }

        return text;
    }

    /** Reads a map. Its keys must be sorted by their bytes, and none can appear twice. */
    readMap<K>(readKey: () => K, readValue: (key: K) => void) {
        let previous: Uint8Array | undefined;
        for (let left = this.readHead(CborType.map); left > 0; left--) {
            const start = this.position;
            const key = readKey();
            const current = this.bytes.subarray(start, this.position);
            if (previous && compareBytes(previous, current) >= 0) {
                throw new WireFormatError("The keys of a map must be sorted, and none can appear twice");
            }

            previous = current;
            readValue(key);
        }
    }

    /** Skips a value that this version doesn't know. A newer version would refuse what isn't valid in it. */
    skip(depth = 0) {
        if (depth > MAX_SKIPPED_DEPTH) {
            throw new WireFormatError("The values are nested too deeply");
        }

        const type = this.peekType();
        switch (type) {
            case CborType.integer:
                this.readHead(type);
                break;
            case CborType.bytes:
                this.take(this.readHead(type));
                break;
            case CborType.text:
                this.readText();
                break;
            case CborType.array:
                for (let left = this.readHead(type); left > 0; left--) {
                    this.skip(depth + 1);
                }
                break;
            case CborType.map:
                this.readMap(() => this.skip(depth + 1), () => this.skip(depth + 1));
                break;
            default:
                throw new WireFormatError(`The protocol doesn't use values of type ${type}`);
        }
    }

    finish() {
        if (this.position < this.bytes.length) {
            throw new WireFormatError("There is more data after the end");
        }
    }

    private take(length: number) {
        const end = this.position + length;
        if (end > this.bytes.length) {
            throw new WireFormatError("The data ends too early");
        }

        const taken = this.bytes.subarray(this.position, end);
        this.position = end;
        return taken;
    }
}
