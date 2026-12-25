import { describe, expect, it } from "vitest";

import { parseNoteFile, parsePageFile } from "./format.js";

describe("Samsung Notes page format", () => {
    it("reads a stroke whose points are stored in full, as 64-bit or 32-bit floats", () => {
        const page = parsePageFile(buildPage([
            [ 1, rawStroke(8, [ [ 10.5, 20.25, 0.5 ], [ 30, 40, 0.75 ] ]) ],
            [ 1, rawStroke(4, [ [ 1.5, 2.5, 0.25 ], [ 3, 4, 1 ] ], true) ]
        ]));

        expect(page.strokes.map(({ points }) => points)).toEqual([
            [ { x: 10.5, y: 20.25, pressure: 0.5 }, { x: 30, y: 40, pressure: 0.75 } ],
            [ { x: 1.5, y: 2.5, pressure: 0.25 }, { x: 3, y: 4, pressure: 1 } ]
        ]);
        expect(page.strokes[0]).toMatchObject({ color: 0xff112233, penSize: 4 });
    });

    it("skips and reports a stroke it cannot read, and the stroke types it does not read", () => {
        const truncated = rawStroke(8, [ [ 1, 2, 0.5 ], [ 3, 4, 0.5 ] ]);
        const page = parsePageFile(buildPage([
            [ 1, truncated.subarray(0, truncated.length - 2) ],
            [ 1, rawStroke(8, [ [ 1, 2, 0.5 ], [ 3, 4, 0.5 ] ], false, false) ],
            [ 15, new Uint8Array() ],
            [ 18, new Uint8Array() ],
            [ 1, rawStroke(8, [ [ 1, 2, 0.5 ] ]) ]
        ]));

        expect(page.strokes).toHaveLength(1);
        expect(page.skipped).toEqual({ strokes: 4 });
    });

    it("finds the layers after the page properties when the header points at a trailer instead", () => {
        // The background color (bit 5), the template type (9), a canvas cache of one record (10) and bit 11.
        const properties = new Writer().u32(0xff6491af).u32(7)
            .u32(1).u16(49).bytes(new Array(49).fill(1)).u32(0).done();
        const objects: [number, Uint8Array][] = [ [ 1, rawStroke(8, [ [ 1, 2, 0.5 ], [ 3, 4, 0.5 ] ]) ] ];

        for (const trailer of [ false, true ]) {
            const page = parsePageFile(buildPage(objects, { mask: [ 0x20, 0x0e ], data: properties }, trailer));
            expect([ page.backgroundColor, page.templateType, page.strokes.length ]).toEqual([ 0xff6491af, 7, 1 ]);
        }
    });

    it("reads every page property it knows, the PDF pages of an older page as floats, and the sticky memos with a file", () => {
        const pdf = (mediaId: number, pageIndex: number, left: number, top: number, right: number, bottom: number) =>
            new Writer().u32(mediaId).u32(pageIndex).f32(left).f32(top).f32(right).f32(bottom).done();
        const properties = new Writer()
            .f64(0).f64(0).f64(0).f64(0)
            .u16(2).u16(1).utf16("a").u16(2).utf16("bc")
            .u16(1).utf16("t")
            .u32(0).u32(0)
            .u32(0xff6491af)
            .u32(1000).u32(0)
            // Out of order, then one without width and one without a file.
            .u16(4).bytes(pdf(2, 1, 0, 500, 1000, 1000)).bytes(pdf(1, 0, 0, 0, 1000, 500))
            .bytes(pdf(3, 0, 10, 0, 10, 500)).bytes(pdf(-1, 0, 0, 0, 1000, 500))
            .u32(4)
            .u32(0).u16(0)
            .u32(0).u32(0)
            .u32(4).bytes(memo([ [ "co_attach_file", 5 ] ], [ [ "skn_bg_color", "-6482" ] ]))
            .bytes(memo([ [ "co_attach_file", 6 ] ])).bytes(memo([])).bytes(memo([ [ "co_attach_file", -1 ] ]))
            .done();

        // Bits 0 to 12, and 18.
        const page = parsePageFile(buildPage([], { mask: [ 0xff, 0x1f, 0x04 ], data: properties }));
        expect(page.pdfPages).toEqual([
            { mediaId: 1, pageIndex: 0, left: 0, top: 0, right: 1000, bottom: 500 },
            { mediaId: 2, pageIndex: 1, left: 0, top: 500, right: 1000, bottom: 1000 }
        ]);
        expect([ page.backgroundColor, page.templateType ]).toEqual([ 0xff6491af, 4 ]);
        const icon = { left: 10, top: 20, right: 30, bottom: 40 };
        expect(page.memos).toEqual([ { mediaId: 5, backgroundColor: 0xffffe6ae, ...icon }, { mediaId: 6, ...icon } ]);

        // A field of unknown size (bit 13) leaves the memos unread; one after them (bit 19) does not.
        const memos = new Writer().u32(1).bytes(memo([ [ "co_attach_file", 5 ] ])).done();
        expect(parsePageFile(buildPage([], { mask: [ 0, 0x20, 0x04 ], data: memos })).memos).toEqual([]);
        expect(parsePageFile(buildPage([], { mask: [ 0, 0, 0x0c ], data: memos })).memos).toHaveLength(1);
    });

    it("reads the children of an object and the styles of strokes, skipping hidden strokes and those without points", () => {
        const page = parsePageFile(buildPage([
            [ 99, new Uint8Array(), 1 ],
            [ 1, rawStroke(8, [ [ 1, 2, 0.5 ] ]) ],
            [ 1, rawStroke(8, [ [ 1, 2, 0.5 ] ], false, true, { visible: false }) ],
            [ 1, rawStroke(8, []) ],
            // The legacy pen name and the pen settings, without a color or a pen size.
            [ 1, rawStroke(8, [ [ 1, 2, 0.5 ] ], false, true, { fields: 0b11, style: new Writer().u32(0).u32(0).done() }) ],
            [ 1, rawStroke(8, [ [ 1, 2, 0.5 ] ], false, true, { fields: 1 << 3, style: new Writer().f32(0).done() }) ],
            [ 1, rawStroke(8, [ [ Number.NaN, 2, 0.5 ] ]) ]
        ]));

        expect(page.strokes.map(({ color, penSize }) => [ color, penSize ])).toEqual([
            [ 0xff112233, 4 ], [ undefined, undefined ], [ undefined, undefined ]
        ]);
        // The stroke with a point that is not a number.
        expect(page.skipped).toEqual({ strokes: 1 });
    });

    it("rejects frames, records and objects whose data falls outside them", () => {
        const page = buildPage([ [ 2, textObject("Box") ] ]);
        const view = new DataView(page.buffer);
        // The object's size, after the layer count, current layer, layer header and object count, type and children.
        view.setUint32(view.getUint32(0, true) + 15, 4, true);
        expect(() => parsePageFile(page)).toThrow(/smaller than its hash/);

        expect(() => parsePageFile(buildPage([ [ 2, new Writer().u32(4).done() ] ]))).toThrow(/invalid frame size/);
        expect(() => parsePageFile(buildPage([ [ 2, frame(5, [], [], new Uint8Array()) ] ]))).toThrow(/expected frame 0/);
        expect(() => parsePageFile(buildPage([ [ 2, new Writer().u32(14).u16(0).u32(999).u8(0).u8(0).u16(0).done() ] ])))
            .toThrow(/flexible data outside the frame/);
        const record = new Writer().u32(999).u8(0).u8(0).done();
        expect(() => parsePageFile(buildPage([], { mask: [ 0, 0, 0x04 ], data: new Writer().u32(1).u32(0).u32(record.length).bytes(record).done() })))
            .toThrow(/flexible data outside the record/);
        expect(() => parseNoteFile(new Writer().u32(999).done())).toThrow(/ends outside the file/);
        expect(() => parseNoteFile(new Writer().u32(2).done())).toThrow(/ends outside the file/);
    });

    it("reads the objects placed in a text, and skips hidden ones and those without a file", () => {
        const fill = (kind: number, mediaId: number) => new Writer().u32(5).u8(kind).u8(0).u32(mediaId).done();
        const image = (fields: number, flexible: Uint8Array, visible = true) => new Uint8Array([
            ...frame(0, [ visible ? 1 << 3 : 0 ], [], objectBase()), ...frame(6, [], [], new Uint8Array()),
            ...frame(7, [], [ fields ], new Uint8Array(), flexible)
        ]);
        const framed = (kind: number, fields: number, flexible: Uint8Array, visible = true, properties = 0) => new Uint8Array([
            ...frame(0, [ visible ? 1 << 3 : 0 ], [], objectBase()), ...frame(kind, [ properties ], [ fields ], new Uint8Array(), flexible)
        ]);
        const sized = (data: Uint8Array) => new Writer().u32(data.length).bytes(data).done();
        const cell = new Writer().u32(0).u8(1).u8(1).u8(0).u32(1).u32(0).u32(0).u32(0xff0000ff).bytes(new Array(33).fill(0))
            .bytes(sized(textObject("A"))).done();
        const row = new Writer().u32(0).u8(0).u8(0).f32(10).u32(0).u32(1).bytes(sized(cell)).done();
        const table = new Uint8Array([
            ...frame(0, [], [], objectBase()), ...frame(6, [], [], new Uint8Array()),
            ...frame(22, [], [ 0b1011 ], new Uint8Array(), new Writer().f32(1).f32(1).u32(1).bytes(sized(row)).done())
        ]);
        const objects: [number, Uint8Array][] = [
            // Images: one with every optional shape field, then a hidden one, one with bit 3, one
            // without a fill, one with another fill and one without a file.
            [ 3, image(0x37, new Writer().u32(2).u16(0).u8(0).u32(0).u32(0).bytes(fill(2, 7)).done()) ],
            [ 3, image(0x20, fill(2, 7), false) ],
            [ 3, image(0x28, new Writer().u32(0).bytes(fill(2, 7)).done()) ],
            [ 3, image(0, new Uint8Array()) ],
            [ 3, image(0x20, fill(1, 7)) ],
            [ 3, image(0x20, fill(2, -1)) ],
            // Drawings: with their document and picture, hidden, without a picture, without a file.
            [ 14, framed(14, 0b11, new Writer().u32(3).u32(8).done()) ],
            [ 14, framed(14, 0b10, new Writer().u32(8).done(), false) ],
            [ 14, framed(14, 0b01, new Writer().u32(3).done()) ],
            [ 14, framed(14, 0b10, new Writer().u32(-1).done()) ],
            // Recordings: without a name, hidden, without a file field, without a file.
            [ 10, framed(10, 0b1, new Writer().u32(9).done()) ],
            [ 10, framed(10, 0b1, new Writer().u32(9).done(), false) ],
            [ 10, framed(10, 0, new Uint8Array()) ],
            [ 10, framed(10, 0b1, new Writer().u32(-1).done()) ],
            // Code: without a language, and hidden.
            [ 23, framed(23, 0b10, sized(textObject("x"))) ],
            [ 23, framed(23, 0, new Uint8Array(), false) ],
            [ 22, table ],
            [ 99, new Uint8Array() ],
            // A table without rows.
            [ 22, new Uint8Array([ ...frame(0, [], [], objectBase()), ...frame(22, [], [ 0 ], new Uint8Array()) ]) ]
        ];

        const page = parsePageFile(buildPage([ [ 2, textObject("\ufffc".repeat(objects.length), objectList(objects)) ] ]));
        const parsed = page.textBoxes[0]?.text.objects ?? [];
        expect(parsed.map(({ image, voice, code }) => image ?? voice ?? code)).toEqual([
            { mediaId: 7 }, undefined, undefined, undefined, undefined, undefined,
            { mediaId: 8 }, undefined, undefined, undefined,
            { mediaId: 9, name: "" }, undefined, undefined, undefined,
            { language: "", text: "x" }, undefined, undefined, undefined, undefined
        ]);
        expect(parsed[16]?.table).toEqual({ headingColumn: false, headingRow: false, rows: [
            [ { columnIndex: 1, rowSpan: 1, columnSpan: 1, backgroundColor: 0xff0000ff, text: { text: "A", spans: [], paragraphs: [] } } ]
        ] });
        expect(parsed[17]).toEqual({ textIndex: 17, type: 99 });
        expect(parsed[18]?.table).toEqual({ headingColumn: false, headingRow: false, rows: [] });
    });

    it("reads the rotation of a text box, and the place and rotation of an image placed freely", () => {
        // The object base stores the rotation in degrees as field 0, and field 18 marks an object
        // placed on the page rather than in the text.
        const turned = { fields: [ 1, 0, 1 << 2 ], flexible: new Writer().f32(-32).u32(3).done() };
        const fill = new Writer().u32(5).u8(2).u8(0).u32(7).done();
        const image = (base?: { fields: number[]; flexible: Uint8Array }) => new Uint8Array([
            ...frame(0, [ 1 << 3 ], base?.fields ?? [], objectBase(), base?.flexible),
            ...frame(6, [], [], new Uint8Array()), ...frame(7, [], [ 0x20 ], new Uint8Array(), fill)
        ]);
        const page = parsePageFile(buildPage([
            [ 2, textObject("\ufffc\ufffc", objectList([ [ 3, image(turned) ], [ 3, image() ] ]), true, {
                fields: [ 1 ], flexible: new Writer().f32(56).done()
            }) ],
            [ 2, textObject("Upright") ],
            [ 2, textObject("Unreadable", undefined, true, { fields: [ 1 ], flexible: new Writer().f32(Number.NaN).done() }) ]
        ]));

        // An angle that is not a number leaves the box upright.
        expect(page.textBoxes.map(({ rotation }) => rotation)).toEqual([ 56, undefined, undefined ]);
        expect(page.textBoxes[0].text.objects?.map(({ image }) => image)).toEqual([
            { mediaId: 7, rotation: -32, bounds: { left: 0, top: 0, right: 100, bottom: 100 } },
            { mediaId: 7 }
        ]);
    });

    it("reads a text without margins, or whose margins end it, as one without objects", () => {
        const margins = new Writer().f32(16).f32(10).f32(16).f32(10);
        const page = parsePageFile(buildPage([
            [ 2, textObject("a", margins.done()) ],
            [ 2, textObject("b", new Writer().bytes(margins.done()).u8(0).done()) ],
            [ 2, textObject("c", new Writer().bytes(margins.done()).u8(0).u16(0).done()) ]
        ]));

        expect(page.textBoxes.map(({ text }) => [ text.text, text.objects ])).toEqual([ [ "a", undefined ], [ "b", undefined ], [ "c", undefined ] ]);
    });

    it("reads a note without an ID, and its page width only when one is stored", () => {
        const note = (trailing: number[]) => parseNoteFile(noteFile(trailing));

        expect(note([])).toMatchObject({ title: "T", body: { text: "Body" }, pageWidth: undefined, createdUsec: 5n, modifiedUsec: 6n });
        expect(note([ 0, 0 ]).pageWidth).toBeUndefined();
        expect(note([ 1968, 0 ]).pageWidth).toBe(1968);
    });
});

/** A sticky memo record with its integer and string properties, and an icon at 10, 20 - 30, 40. */
function memo(integers: [string, number][], strings: [string, string][] = []): Uint8Array {
    const record = new Writer().u32(0).u8(0).u8(0).u16(4).ascii("uuid").u32(integers.length);
    for (const [ key, value ] of integers) record.u32(key.length).ascii(key).u32(value);
    record.u32(strings.length);
    for (const [ key, value ] of strings) record.u32(key.length).ascii(key).u32(value.length).ascii(value);
    const data = record.f64(10).f64(20).f64(30).f64(40).done();
    return new Writer().u32(0).u32(data.length).bytes(data).done();
}

/**
 * A text object: the object base, with the fields and flexible data of `base`, a shape base and a
 * shape whose flexible data holds the text, then `tail` (the margins and the objects placed in the
 * text).
 */
function textObject(
    text: string, tail: Uint8Array = new Uint8Array(), visible = true,
    base: { fields: number[]; flexible: Uint8Array } = { fields: [], flexible: new Uint8Array() }
): Uint8Array {
    const common = new Writer().u32(text.length).utf16(text).u32(0).u32(0).bytes(tail).done();
    return new Uint8Array([
        ...frame(0, [ visible ? 1 << 3 : 0 ], base.fields, objectBase(), base.flexible),
        ...frame(6, [], [], new Uint8Array()),
        ...frame(7, [], [ 1 ], new Uint8Array(), new Writer().u32(common.length).bytes(common).done())
    ]);
}

/** The margins of a text, then `objects`, each a type and its data, placed at their index in the text. */
function objectList(objects: [number, Uint8Array][]): Uint8Array {
    const list = new Writer().f32(16).f32(10).f32(16).f32(10).u8(0).u16(0).u32(1).u32(0).u32(objects.length);
    for (const [ index, [ type, data ] ] of objects.entries()) {
        const record = new Writer().u32(data.length).u32(type).bytes(data).u32(index).u32(0).u32(0).done();
        list.u32(record.length).bytes(record);
    }
    return list.done();
}

/** A `note.note` without an ID, titled "T" with the body "Body", followed by `trailing` 32-bit values. */
function noteFile(trailing: number[]): Uint8Array {
    const title = textObject("T");
    const body = textObject("Body");
    const fixed = new Writer().u8(0).u8(0).u32(1).u16(0xffff).u32(0).u32(5).u32(0).u32(6).u32(0)
        .bytes(new Array(20).fill(0)).u32(title.length).bytes(title).u32(body.length).bytes(body);
    for (const value of trailing) fixed.u32(value);
    const data = fixed.done();
    return new Writer().u32(data.length + 4).bytes(data).done();
}

/**
 * A stroke object whose points are stored in full: the object base, then the stroke's frame. The
 * point data is the count, the coordinates as `coordinateSize`-byte floats, then a pressure and a
 * time per point, two angles per point when `angles` is set, and a 2-byte tail unless `tail` is
 * unset, which leaves point data of neither size.
 */
function rawStroke(
    coordinateSize: 4 | 8, points: [number, number, number][], angles = false, tail = true,
    { visible = true, fields = (1 << 2) | (1 << 3), style = new Writer().u32(0xff112233).f32(4).done() } = {}
): Uint8Array {
    const data = new Writer().u16(points.length);
    for (const [ x, y ] of points) {
        if (coordinateSize === 8) data.f64(x).f64(y);
        else data.f32(x).f32(y);
    }
    for (const [ , , pressure ] of points) data.f32(pressure);
    for (let i = 0; i < points.length; i++) data.u32(i * 10);
    if (angles) for (let i = 0; i < points.length * 2; i++) data.f32(0);
    if (tail) data.u16(0);

    return new Uint8Array([
        ...frame(0, [ visible ? 1 << 3 : 0 ], [], objectBase()),
        ...frame(1, [ angles ? 1 << 2 : 0 ], [ fields ], data.done(), style)
    ]);
}

/** The object base's fixed data: format version, UUID, modification time, then the bounds. */
function objectBase(): Uint8Array {
    return new Writer().u32(1).u16(0).u32(0).u32(0).f64(0).f64(0).f64(100).f64(100).done();
}

/** A typed frame: its size, kind, the offset of its flexible data, two masks, then its data. */
function frame(kind: number, properties: number[], fields: number[], fixed: Uint8Array, flexible: Uint8Array = new Uint8Array()): Uint8Array {
    const header = 4 + 2 + 4 + 1 + properties.length + 1 + fields.length;
    const size = header + fixed.length + flexible.length;
    return new Writer().u32(size).u16(kind).u32(header + fixed.length)
        .u8(properties.length).bytes(properties).u8(fields.length).bytes(fields)
        .bytes(fixed).bytes(flexible).done();
}

/**
 * A page 1000 × 1000 with one layer holding `objects`, each a type, its payload and how many of the
 * objects after it are its children, after the page
 * `properties` if given. With `trailer` set, a 60-byte trailer ends the page and the header's first
 * field points at it instead of at the layers.
 */
function buildPage(objects: [number, Uint8Array, number?][], properties?: { mask: number[]; data: Uint8Array }, trailer = false): Uint8Array {
    const mask = properties?.mask ?? [];
    const header = new Writer().u32(0).u32(0).u8(0).u8(mask.length).bytes(mask)
        .u32(0).u32(1000).u32(1000).u32(0).u32(0).u16(0).done();
    const propertyData = properties?.data ?? new Uint8Array();
    const children = objects.reduce((sum, [ , , count = 0 ]) => sum + count, 0);
    const layers = new Writer().u16(1).u16(0).u32(4).u32(objects.length - children);
    for (const [ type, payload, children = 0 ] of objects) {
        layers.u8(type).u16(children).u32(payload.length + 32).bytes(payload).bytes(new Array(32).fill(0));
    }
    layers.bytes(new Array(32).fill(0));
    const layerData = layers.done();
    const page = new Uint8Array([ ...header, ...propertyData, ...layerData, ...(trailer ? new Array(60).fill(0xff) : []) ]);
    const layerOffset = header.length + propertyData.length;
    const view = new DataView(page.buffer);
    view.setUint32(0, trailer ? layerOffset + layerData.length : layerOffset, true);
    view.setUint32(4, properties ? header.length : 0, true);
    return page;
}

class Writer {
    private readonly data: number[] = [];

    u8(value: number) { this.data.push(value & 0xff); return this; }
    u16(value: number) { return this.u8(value).u8(value >>> 8); }
    u32(value: number) { return this.u16(value & 0xffff).u16(value >>> 16); }
    f32(value: number) { return this.view(4, (view) => view.setFloat32(0, value, true)); }
    f64(value: number) { return this.view(8, (view) => view.setFloat64(0, value, true)); }
    bytes(values: ArrayLike<number>) { this.data.push(...Array.from(values)); return this; }
    ascii(value: string) { return this.bytes(Array.from(value, (char) => char.charCodeAt(0))); }
    utf16(value: string) {
        for (const char of value) this.u16(char.charCodeAt(0));
        return this;
    }
    done() { return new Uint8Array(this.data); }

    private view(size: number, write: (view: DataView) => void) {
        const bytes = new Uint8Array(size);
        write(new DataView(bytes.buffer));
        return this.bytes(bytes);
    }
}
