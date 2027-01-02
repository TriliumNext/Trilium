// The global class of every platform, which `tsconfig.lib.json` leaves out.
declare const TextEncoder: new () => { encode(text: string): Uint8Array };
declare const TextDecoder: new (label: string, options: { fatal: boolean, ignoreBOM: boolean }) => { decode(bytes: Uint8Array): string };

const HEX_PER_BYTE = 2;
const HEX = Array.from({ length: 256 }, (_, byte) => byte.toString(16).padStart(HEX_PER_BYTE, "0"));

export function toHex(bytes: Uint8Array) {
    let hex = "";
    for (const byte of bytes) {
        hex += HEX[byte];
    }

    return hex;
}

/** @param hex must have an even number of hexadecimal digits. */
export function fromHex(hex: string) {
    const bytes = new Uint8Array(hex.length / HEX_PER_BYTE);
    for (let index = 0; index < bytes.length; index++) {
        bytes[index] = parseInt(hex.slice(index * HEX_PER_BYTE, (index + 1) * HEX_PER_BYTE), 16);
    }

    return bytes;
}

/** Compares byte by byte. If one starts with the other, the shorter one comes first. */
export function compareBytes(a: Uint8Array, b: Uint8Array) {
    const end = Math.min(a.length, b.length);
    for (let index = 0; index < end; index++) {
        if (a[index] !== b[index]) {
            return a[index] - b[index];
        }
    }

    return a.length - b.length;
}

export function isSameBytes(a: Uint8Array, b: Uint8Array) {
    return compareBytes(a, b) === 0;
}

export function encodeUtf8(text: string) {
    return new TextEncoder().encode(text);
}

/** Returns `null` if the bytes aren't valid UTF-8. Encoding the result gives the same bytes again. */
export function decodeUtf8(bytes: Uint8Array) {
    try {
        return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch {
        return null;
    }
}

export function concatBytes(...parts: Uint8Array[]) {
    const result = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
    let position = 0;
    for (const part of parts) {
        result.set(part, position);
        position += part.length;
    }

    return result;
}
