import { compareBytes } from "./bytes.js";
import { CborReader, CborType, CborWriter, WireFormatError } from "./cbor.js";

/** Describes how a value is written and read, so that both always match. */
export interface Codec<T> {
    /** The type of CBOR with which each value starts. */
    type: CborType;
    write(writer: CborWriter, value: T): void;
    read(reader: CborReader): T;
}

/** A field of a struct. Its number never changes, and is never used again for something else. */
export interface Field<T> {
    id: number;
    codec: Codec<T>;
    /** The value of a field that is left out. A field without it is required. */
    empty?: () => T;
}

export function field<T>(id: number, codec: Codec<T>): Field<T> {
    return { id, codec };
}

export function encode<T>(codec: Codec<T>, value: T): Uint8Array {
    const writer = new CborWriter();
    codec.write(writer, value);
    return writer.finish();
}

export function decode<T>(codec: Codec<T>, bytes: Uint8Array): T {
    const reader = new CborReader(bytes);
    const value = codec.read(reader);
    reader.finish();
    return value;
}

export const integer: Codec<number> = {
    type: CborType.integer,
    write: (writer, value) => writer.writeHead(CborType.integer, value),
    read: (reader) => reader.readHead(CborType.integer)
};

export const text: Codec<string> = {
    type: CborType.text,
    write: (writer, value) => writer.writeText(value),
    read: (reader) => reader.readText()
};

/** @param length is required of each value. Without it, any length is valid. */
export function bytes(length?: number): Codec<Uint8Array> {
    const check = (value: Uint8Array) => {
        if (length !== undefined && value.length !== length) {
            throw new WireFormatError(`Expected ${length} bytes, not ${value.length}`);
        }

        return value;
    };
    return {
        type: CborType.bytes,
        write: (writer, value) => writer.writeBytes(check(value)),
        read: (reader) => check(reader.readBytes())
    };
}

/** Uses another form of the value in memory. */
export function convert<Wire, T>(codec: Codec<Wire>, toWire: (value: T) => Wire, fromWire: (wire: Wire) => T): Codec<T> {
    return {
        type: codec.type,
        write: (writer, value) => codec.write(writer, toWire(value)),
        read: (reader) => fromWire(codec.read(reader))
    };
}

/** Writes each of the given names as its number. */
export function names<Name extends string>(ids: Record<Name, number>): Codec<Name> {
    const byId = new Map(Object.entries<number>(ids).map(([ name, id ]) => [ id, name as Name ]));
    return convert(integer, (name) => ids[name], (id) => {
        const name = byId.get(id);
        if (name === undefined) {
            throw new WireFormatError(`The number ${id} has no meaning`);
        }

        return name;
    });
}

export function array<T>(item: Codec<T>): Codec<T[]> {
    return {
        type: CborType.array,
        write(writer, values) {
            writer.writeHead(CborType.array, values.length);
            for (const value of values) {
                item.write(writer, value);
            }
        },
        read(reader) {
            const values: T[] = [];
            for (let left = reader.readHead(CborType.array); left > 0; left--) {
                values.push(item.read(reader));
            }

            return values;
        }
    };
}

/** A map whose keys are data. They are sorted by their bytes, so the order in memory has no effect. */
export function map<K, V>(key: Codec<K>, value: Codec<V>): Codec<ReadonlyMap<K, V>> {
    return {
        type: CborType.map,
        write(writer, entries) {
            const sorted = [ ...entries ]
                .map(([ name, content ]) => ({ bytes: encode(key, name), content }))
                .sort((a, b) => compareBytes(a.bytes, b.bytes));
            writer.writeHead(CborType.map, sorted.length);
            for (const { bytes, content } of sorted) {
                writer.writeRaw(bytes);
                value.write(writer, content);
            }
        },
        read(reader) {
            const entries = new Map<K, V>();
            readEntries(reader, key, (name) => entries.set(name, value.read(reader)));
            return entries;
        }
    };
}

/**
 * An array with the values of an object, in the order of `fields`, which can never change. It can't be
 * extended either, so encoding what was read again gives the same bytes.
 */
export function positional<T extends object>(fields: { [K in keyof T]-?: Codec<T[K]> }): Codec<T> {
    const entries = Object.entries(fields) as [ keyof T, Codec<T[keyof T]> ][];
    return {
        type: CborType.array,
        write(writer, value) {
            writer.writeHead(CborType.array, entries.length);
            for (const [ name, codec ] of entries) {
                codec.write(writer, value[name]);
            }
        },
        read(reader) {
            const length = reader.readHead(CborType.array);
            if (length !== entries.length) {
                throw new WireFormatError(`Expected ${entries.length} values, not ${length}`);
            }

            return Object.fromEntries(entries.map(([ name, codec ]) => [ name, codec.read(reader) ])) as T;
        }
    };
}

/**
 * A map with the numbers of its fields as keys. Later versions can add fields, and a reader skips those
 * that it doesn't know. Encoding what was read again therefore doesn't always give the same bytes.
 */
export function struct<T extends object>(fields: { [K in keyof T]-?: Field<T[K]> }): Codec<T> {
    const sorted = (Object.entries(fields) as [ keyof T, Field<T[keyof T]> ][]).sort(([ , a ], [ , b ]) => a.id - b.id);
    const byId = new Map(sorted.map(([ name, field ]) => [ field.id, { ...field, name } ]));
    return {
        type: CborType.map,
        write(writer, value) {
            const written = sorted.filter(([ name, field ]) => !field.empty || !isEmpty(value[name]));
            writer.writeHead(CborType.map, written.length);
            for (const [ name, { id, codec } ] of written) {
                integer.write(writer, id);
                codec.write(writer, value[name]);
            }
        },
        read(reader) {
            const value: Partial<T> = {};
            readEntries(reader, integer, (id) => {
                const field = byId.get(id);
                if (!field) {
                    reader.skip();
                    return;
                }

                value[field.name] = field.codec.read(reader);
                if (field.empty && isEmpty(value[field.name])) {
                    throw new WireFormatError(`The field ${String(field.name)} is empty, and must be left out`);
                }
            });
            for (const [ name, { empty } ] of sorted) {
                if (!(name in value)) {
                    if (!empty) {
                        throw new WireFormatError(`The field ${String(name)} is missing`);
                    }
                    value[name] = empty();
                }
            }

            return value as T;
        }
    };
}

/** One of several structs, by its `type`: an array with the number of the type and the struct. */
export function variants<T extends { type: string }>(
    options: { [K in T["type"]]: { id: number, codec: Codec<Omit<Extract<T, { type: K }>, "type">> } }
): Codec<T> {
    const entries = Object.entries(options) as [ T["type"], { id: number, codec: Codec<object> } ][];
    const type = names(Object.fromEntries(entries.map(([ name, { id } ]) => [ name, id ])) as Record<T["type"], number>);
    const codecs = new Map(entries.map(([ name, { codec } ]) => [ name, codec ]));
    const getCodec = (name: T["type"]) => codecs.get(name) as Codec<object>;
    return {
        type: CborType.array,
        write(writer, value) {
            writer.writeHead(CborType.array, 2);
            type.write(writer, value.type);
            getCodec(value.type).write(writer, value);
        },
        read(reader) {
            const length = reader.readHead(CborType.array);
            if (length !== 2) {
                throw new WireFormatError(`Expected a type and its content, not ${length} values`);
            }

            const name = type.read(reader);
            return { type: name, ...getCodec(name).read(reader) } as T;
        }
    };
}

/** One of two values that differ in their type of CBOR. */
export function either<A, B>(first: Codec<A>, second: Codec<B>, isFirst: (value: A | B) => value is A): Codec<A | B> {
    return {
        type: first.type,
        write: (writer, value) => isFirst(value) ? first.write(writer, value) : second.write(writer, value as B),
        read: (reader) => reader.peekType() === first.type ? first.read(reader) : second.read(reader)
    };
}

function readEntries<K>(reader: CborReader, key: Codec<K>, readValue: (key: K) => void) {
    let previous: Uint8Array | undefined;
    for (let left = reader.readHead(CborType.map); left > 0; left--) {
        const start = reader.getPosition();
        const name = key.read(reader);
        const current = reader.getBytesSince(start);
        if (previous && compareBytes(previous, current) >= 0) {
            throw new WireFormatError("The keys of a map must be sorted, and none can appear twice");
        }

        previous = current;
        readValue(name);
    }
}

function isEmpty(value: unknown) {
    return value instanceof Map ? value.size === 0 : (value as ArrayLike<unknown>).length === 0;
}
