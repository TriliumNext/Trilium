import { describe, expect, it } from "vitest";

import { compareBytes, fromHex, toHex } from "./bytes.js";
import { CborReader, CborType, CborWriter, WireFormatError } from "./cbor.js";
import { array, bytes, decode, encode, integer, map, names, positional, struct, text, variants } from "./codec.js";

const numbers = struct<{ first: number, list: number[] }>({
    first: { id: 1, codec: integer },
    list: { id: 2, codec: array(integer), empty: () => [] }
});

function expectInvalid(codec: Parameters<typeof decode>[0], ...encoded: string[]) {
    for (const hex of encoded) {
        expect(() => decode(codec, fromHex(hex)), hex).toThrow(WireFormatError);
    }
}

describe("the encoding of values", () => {
    // From appendix A of RFC 8949, and the limits at which the length of a number changes.
    it.each([
        [ 0, "00" ], [ 23, "17" ], [ 24, "1818" ], [ 255, "18ff" ], [ 256, "190100" ], [ 1000, "1903e8" ], [ 65535, "19ffff" ],
        [ 65536, "1a00010000" ], [ 1000000, "1a000f4240" ], [ 4294967295, "1affffffff" ], [ 4294967296, "1b0000000100000000" ],
        [ 1000000000000, "1b000000e8d4a51000" ], [ Number.MAX_SAFE_INTEGER, "1b001fffffffffffff" ]
    ])("writes the integer %d as %s", (value, hex) => {
        expect(toHex(encode(integer, value))).toBe(hex);
        expect(decode(integer, fromHex(hex))).toBe(value);
    });

    it.each([ [ "", "60" ], [ "IETF", "6449455446" ], [ "\u00fc", "62c3bc" ], [ "\ud800\udd51", "64f0908591" ], [ "\ufeffa", "64efbbbf61" ] ])("writes the text %j as %s", (value, hex) => {
        expect(toHex(encode(text, value))).toBe(hex);
        expect(decode(text, fromHex(hex))).toBe(value);
    });

    it("writes bytes and lists", () => {
        expect(toHex(encode(bytes(), fromHex("01020304")))).toBe("4401020304");
        expect(toHex(encode(array(integer), [ 1, 2, 3 ]))).toBe("83010203");
        const long = Uint8Array.from({ length: 70_000 }, (_, index) => index % 256);
        expect(decode(bytes(), encode(bytes(), long))).toEqual(long);
    });

    it("sorts a map by the bytes of its keys", () => {
        const codec = map(text, integer);
        const value = new Map([ [ "b", 2 ], [ "aa", 3 ], [ "a", 1 ] ]);
        expect(toHex(encode(codec, value))).toBe("a3616101616202" + "62616103");
        expect(decode(codec, encode(codec, value))).toEqual(value);
    });

    it("leaves out the fields of a struct that are empty", () => {
        expect(toHex(encode(numbers, { first: 5, list: [] }))).toBe("a10105");
        expect(toHex(encode(numbers, { list: [ 7 ], first: 5 }))).toBe("a20105028107");
        expect(decode(numbers, fromHex("a10105"))).toEqual({ first: 5, list: [] });
    });
});

describe("invalid data", () => {
    it("isn't written", () => {
        for (const value of [ -1, 1.5, NaN, 2 ** 53 ]) {
            expect(() => encode(integer, value)).toThrow(WireFormatError);
        }
        expect(() => encode(text, "a\ud800")).toThrow(WireFormatError);
        expect(() => encode(bytes(2), new Uint8Array(3))).toThrow(WireFormatError);
    });

    it("is refused if the same value has a shorter encoding", () => {
        expectInvalid(integer, "1817", "1900ff", "1a0000ffff", "1b00000000ffffffff");
    });

    it("is refused if a number is too large, or a length isn't known", () => {
        expectInvalid(integer, "1b0020000000000000", "1bffffffffffffffff", "1c", "1f");
        expectInvalid(array(integer), "9f01ff");
        expect(() => decode(integer, fromHex("1f"))).toThrow("must be known");
    });

    it("is refused if it ends too early or too late, or has another type", () => {
        expectInvalid(integer, "", "18", "1901", "0000", "6161", "20", "f5");
        // The length promises more than a computer has, which must not reserve any memory.
        expectInvalid(bytes(), "5b001fffffffffffff00");
        expectInvalid(array(integer), "9b001fffffffffffff00");
    });

    it("is refused if the text isn't UTF-8", () => {
        expectInvalid(text, "61ff", "62c328", "63eda080");
    });

    it("is refused if the keys of a map aren't sorted, or appear twice", () => {
        expectInvalid(map(text, integer), "a2616201616102", "a2616101616102");
        expectInvalid(numbers, "a2028101" + "0105", "a201050105");
    });

    it("is refused if the parts of a value are wrong", () => {
        expectInvalid(bytes(2), "4101");
        for (const hex of [ "8101", "83010203" ]) {
            expect(() => decode(positional({ a: integer, b: integer }), fromHex(hex))).toThrow("Expected 2 values");
        }
        expectInvalid(numbers, "a0", "a2010502" + "80");
        expectInvalid(names({ log: 1 }), "02");

        const variant = variants<{ type: "a", first: number }>({ a: { id: 1, codec: struct({ first: { id: 1, codec: integer } }) } });
        expectInvalid(variant, "8202a10105");
        for (const hex of [ "8101", "8301a1010500" ]) {
            expect(() => decode(variant, fromHex(hex))).toThrow("Expected a type and its content");
        }
    });
});

describe("fields of a newer version", () => {
    it("are skipped, whatever they hold", () => {
        const unknown = [ "1903e8", "4401020304", "6449455446", "82018102", "a2616101616202" ];
        for (const [ index, hex ] of unknown.entries()) {
            expect(decode(numbers, fromHex(`a201050${index + 3}${hex}`))).toEqual({ first: 5, list: [] });
        }
    });

    it("must be valid too", () => {
        // A negative number, a tag, `true`, a missing value, and arrays inside each other without an end.
        expectInvalid(numbers, "a201050320", "a2010503c100", "a2010503f5", "a201050382" + "01", `a2010503${"81".repeat(100)}00`);
        // Text that isn't UTF-8, and maps whose keys appear twice or aren't sorted, also inside an array.
        expectInvalid(numbers, "a201050361ff", "a2010503a201000100", "a2010503a202000100", "a201050381a202000100");
    });

    it("can be nested to some depth", () => {
        const skip = (depth: number) => new CborReader(fromHex(`${"81".repeat(depth)}00`)).skip();
        expect(() => skip(16)).not.toThrow();
        expect(() => skip(17)).toThrow("nested");
    });
});

it("compares bytes from the first one, and puts the shorter of two first", () => {
    const sorted = [ "", "00", "0001", "01", "ff" ].map(fromHex);
    expect(sorted.toReversed().sort(compareBytes)).toEqual(sorted);
    expect(compareBytes(fromHex("0102"), fromHex("0102"))).toBe(0);
});

it("keeps what it read independent of the message", () => {
    const writer = new CborWriter();
    writer.writeHead(CborType.bytes, 1);
    writer.writeRaw([ 7 ]);
    const message = writer.finish();
    const value = decode(bytes(), message);
    message.fill(0);
    expect(value).toEqual(new Uint8Array([ 7 ]));
});
