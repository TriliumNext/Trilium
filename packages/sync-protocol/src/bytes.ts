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
