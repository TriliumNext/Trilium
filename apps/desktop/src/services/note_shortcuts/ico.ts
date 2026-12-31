/** One picture of an icon: a square PNG, with its side in pixels. */
export interface IcoPicture {
    size: number;
    png: Buffer;
}

const HEADER_LENGTH = 6;
const ENTRY_LENGTH = 16;

/** Encodes the file of a Windows icon. Its pictures stay PNG, which Windows reads at every size. */
export function encodeIco(pictures: readonly IcoPicture[]) {
    const header = Buffer.alloc(HEADER_LENGTH + ENTRY_LENGTH * pictures.length);
    header.writeUInt16LE(1, 2); // an icon, not a cursor
    header.writeUInt16LE(pictures.length, 4);

    let offset = header.length;
    for (const [ index, { size, png } ] of pictures.entries()) {
        const entry = HEADER_LENGTH + ENTRY_LENGTH * index;
        // The size is a single byte, where 0 means 256.
        header.writeUInt8(size % 256, entry);
        header.writeUInt8(size % 256, entry + 1);
        header.writeUInt16LE(1, entry + 4); // color planes
        header.writeUInt16LE(32, entry + 6); // bits per pixel
        header.writeUInt32LE(png.length, entry + 8);
        header.writeUInt32LE(offset, entry + 12);
        offset += png.length;
    }
    return Buffer.concat([ header, ...pictures.map(({ png }) => png) ]);
}
