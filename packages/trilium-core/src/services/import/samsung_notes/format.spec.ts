import { describe, expect, it } from "vitest";

import { parsePageFile } from "./format.js";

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
});

/**
 * A stroke object whose points are stored in full: the object base, then the stroke's frame. The
 * point data is the count, the coordinates as `coordinateSize`-byte floats, then a pressure and a
 * time per point, two angles per point when `angles` is set, and a 2-byte tail unless `tail` is
 * unset, which leaves point data of neither size.
 */
function rawStroke(coordinateSize: 4 | 8, points: [number, number, number][], angles = false, tail = true): Uint8Array {
    const data = new Writer().u16(points.length);
    for (const [ x, y ] of points) {
        if (coordinateSize === 8) data.f64(x).f64(y);
        else data.f32(x).f32(y);
    }
    for (const [ , , pressure ] of points) data.f32(pressure);
    for (let i = 0; i < points.length; i++) data.u32(i * 10);
    if (angles) for (let i = 0; i < points.length * 2; i++) data.f32(0);
    if (tail) data.u16(0);

    const style = new Writer().u32(0xff112233).f32(4);
    return new Uint8Array([
        ...frame(0, [ 1 << 3 ], [], objectBase()),
        ...frame(1, [ angles ? 1 << 2 : 0 ], [ (1 << 2) | (1 << 3) ], data.done(), style.done())
    ]);
}

/** The object base's fixed data: format version, UUID, modification time, then the bounds. */
function objectBase(): Uint8Array {
    return new Writer().u32(1).u16(0).u32(0).u32(0).f64(0).f64(0).f64(100).f64(100).done();
}

/** A typed frame: its size, kind, the offset of its flexible data, two masks, then its data. */
function frame(kind: number, properties: number[], fields: number[], fixed: Uint8Array, flexible = new Uint8Array()): Uint8Array {
    const header = 4 + 2 + 4 + 1 + properties.length + 1 + fields.length;
    const size = header + fixed.length + flexible.length;
    return new Writer().u32(size).u16(kind).u32(header + fixed.length)
        .u8(properties.length).bytes(properties).u8(fields.length).bytes(fields)
        .bytes(fixed).bytes(flexible).done();
}

/**
 * A page 1000 × 1000 with one layer holding `objects`, each a type and its payload, after the page
 * `properties` if given. With `trailer` set, a 60-byte trailer ends the page and the header's first
 * field points at it instead of at the layers.
 */
function buildPage(objects: [number, Uint8Array][], properties?: { mask: number[]; data: Uint8Array }, trailer = false): Uint8Array {
    const mask = properties?.mask ?? [];
    const header = new Writer().u32(0).u32(0).u8(0).u8(mask.length).bytes(mask)
        .u32(0).u32(1000).u32(1000).u32(0).u32(0).u16(0).done();
    const propertyData = properties?.data ?? new Uint8Array();
    const layers = new Writer().u16(1).u16(0).u32(4).u32(objects.length);
    for (const [ type, payload ] of objects) {
        layers.u8(type).u16(0).u32(payload.length + 32).bytes(payload).bytes(new Array(32).fill(0));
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
    done() { return new Uint8Array(this.data); }

    private view(size: number, write: (view: DataView) => void) {
        const bytes = new Uint8Array(size);
        write(new DataView(bytes.buffer));
        return this.bytes(bytes);
    }
}
