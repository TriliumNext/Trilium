import { describe, expect, it } from "vitest";

import { encodeIco } from "./ico.js";

describe("encodeIco", () => {
    it("lists every picture with its size, length and place, and keeps the bytes", () => {
        const small = Buffer.from("small picture");
        const large = Buffer.from("the large picture");
        const ico = encodeIco([ { size: 16, png: small }, { size: 256, png: large } ]);

        // Reserved, type 1 for an icon, two pictures.
        expect([ 0, 2, 4 ].map((at) => ico.readUInt16LE(at))).toEqual([ 0, 1, 2 ]);
        const entries = [ 6, 22 ].map((at) => ({
            width: ico[at], height: ico[at + 1], colors: ico[at + 2], reserved: ico[at + 3],
            planes: ico.readUInt16LE(at + 4), bits: ico.readUInt16LE(at + 6),
            length: ico.readUInt32LE(at + 8), offset: ico.readUInt32LE(at + 12)
        }));
        const common = { colors: 0, reserved: 0, planes: 1, bits: 32 };
        expect(entries).toEqual([
            { ...common, width: 16, height: 16, length: small.length, offset: 38 },
            // A size of 256 does not fit in its byte and is written as 0.
            { ...common, width: 0, height: 0, length: large.length, offset: 38 + small.length }
        ]);
        expect(ico.subarray(38)).toEqual(Buffer.concat([ small, large ]));
    });
});
