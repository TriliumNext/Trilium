import { concatBytes, encodeUtf8, fromHex, toHex } from "./bytes.js";
import { WireFormatError } from "./cbor.js";
import type { LogPosition } from "./change.js";
import type { ScopePublicKey, WriteDetails } from "./change_crypto.js";
import { array, bytes, convert, decode, encode, field, integer, positional, struct, text } from "./codec.js";
import { CHUNK_ID_BYTES, type Compressor, type Content, type ContentChunk, countChunks, encryptChunk, getChunkIds, readChunk, splitIntoChunks } from "./content.js";
import { type ChunkTransport, downloadContent, InvalidChunkError } from "./contents.js";
import type { Crypto, KeyPair, PrivateKey } from "./crypto.js";
import type { DeviceList } from "./device_list.js";
import { createHpkeRecipient, createHpkeSender } from "./hpke.js";
import { createRegisterKeyMaker, type Hasher, type RegisterKey } from "./register_key.js";
import { formatRegisterName, parseRegisterName } from "./register_name.js";
import type { AcceptedWrite, ReplicaState } from "./replica.js";
import { formatField, logPosition, NewerFormatError, registerKey } from "./wire_format.js";

/** A snapshot as it is stored and sent. Its blocks are chunks, which are uploaded before it. */
export interface SignedSnapshot {
    /** The bytes that were signed. They are kept as they are, like those of a change. */
    signedPart: Uint8Array;
    /** Made with the key of the device that made the snapshot. */
    signature: Uint8Array;
}

/** What everybody can read of a snapshot. */
export interface SnapshotRecord {
    /** The device that made it, and that vouches for all values in it. */
    deviceId: string;
    scope: string;
    /** The generation of the scope key that `index` is encrypted for. */
    generation: number;
    /** The snapshot holds the result of all changes up to here. */
    position: LogPosition;
    /** All chunks of the blocks. The relay keeps them as long as it has the snapshot. */
    chunks: string[];
    ephemeralKey: Uint8Array;
    /** The encrypted `SnapshotIndex`. */
    index: Uint8Array;
}

export interface Snapshot extends SignedSnapshot {
    record: SnapshotRecord;
}

/** What is needed to open the blocks. */
export interface SnapshotIndex {
    /** The state hash of the device that made the snapshot, at its position. */
    stateHash: Uint8Array;
    blocks: Content[];
}

/** The current value of one register. */
export interface SnapshotRow {
    registerKey: RegisterKey;
    details: WriteDetails;
    write: AcceptedWrite & { value: string };
}

export interface SnapshotsOptions {
    crypto: Crypto;
    hasher: Hasher;
    compressor: Compressor;
    transport: ChunkTransport;
    devices: DeviceList;
    deviceId: string;
    signingKey: PrivateKey;
    nameKey: Uint8Array;
    /** The current key of the scope that the device synchronizes. */
    scopeKey: ScopePublicKey;
    /** A scope key that the device holds, or `undefined`. */
    getScopeKey(scope: string, generation: number): KeyPair | undefined;
    /** What was encrypted together with the accepted value of a register. */
    describe(key: RegisterKey): WriteDetails;
    /** Keeps the details of a block for `describe()`, before its values are stored. */
    remember(rows: readonly SnapshotRow[]): void;
}

/** The snapshot isn't what its author made, or its author isn't trusted. The stream takes its place. */
export class InvalidSnapshotError extends Error {}

/** It grows with each change of the record or the rows. An older version then reads the stream instead. */
export const SNAPSHOT_FORMAT = 1;
/** The approximate size of a block before its compression. */
export const BYTES_PER_BLOCK = 1024 * 1024;
/** What a row needs besides its value, approximately. */
const ROW_OVERHEAD = 200;
/** Fewer changes than this are one message. */
const FEWEST_CHANGES = 100;
/** A snapshot is replaced once the log has grown by this part. */
const GROWTH = 1 / 4;

const LABEL = "trilium-sync2/snapshot";
const SIGNATURE_PREFIX = encodeUtf8(`${LABEL}\0`);

const snapshotRecord = struct<SnapshotRecord & { format: number }>({
    format: formatField(SNAPSHOT_FORMAT, "The snapshot"),
    deviceId: field(1, text),
    scope: field(2, text),
    generation: field(3, integer),
    position: field(4, logPosition),
    chunks: field(5, array(text)),
    ephemeralKey: field(6, bytes(32)),
    index: field(7, bytes())
});

const chunk = positional<ContentChunk>({
    chunkId: convert(bytes(CHUNK_ID_BYTES), fromHex, toHex), chunkKey: bytes(32), hash: bytes(32)
});
const block = convert(positional<Pick<Content, "size" | "chunks">>({ size: integer, chunks: array(chunk) }), (value: Content) => value, ({ size, chunks }) => {
    if (chunks.length !== countChunks(size)) {
        throw new WireFormatError(`A block of ${size} bytes can't have ${chunks.length} chunks`);
    }

    return { blobId: "", size, data: null, chunks };
});
const snapshotIndex = struct<SnapshotIndex>({ stateHash: field(1, bytes(32)), blocks: field(2, array(block)) });

const indexContext = positional<Pick<SnapshotRecord, "scope" | "generation" | "deviceId" | "position"> & { label: string }>({
    label: text, scope: text, generation: integer, deviceId: text, position: logPosition
});

interface WireRow extends Omit<WriteDetails, "name" | "migratedFrom"> {
    registerKey: RegisterKey;
    name: string;
    value: string;
    migratedFrom: LogPosition[];
    seq: number;
    deviceId: string;
    clientChangeId: string;
}

const rows = array(positional<WireRow>({
    registerKey, name: text, value: text, time: integer, minReaderVersion: text, migratedFrom: array(logPosition),
    seq: integer, deviceId: text, clientChangeId: text
}));

/** Makes snapshots of a device, and opens those of others. */
export class Snapshots {
    constructor(private readonly options: SnapshotsOptions) {}

    /**
     * Encrypts and uploads a state, one block after the other. Returns `null` if `isCancelled` says so.
     * Throws if the device can't read a value, as a new device would never get it.
     */
    async make({ cursor, stateHash, accepted }: ReplicaState, isCancelled: () => boolean): Promise<SignedSnapshot | null> {
        const { crypto, hasher, deviceId, signingKey, scopeKey: { scope, generation, publicKey } } = this.options;
        const blocks: Content[] = [];
        for (const data of this.encodeBlocks(accepted)) {
            const content = { blobId: "", size: data.length, data: null, chunks: splitIntoChunks(data, this.options) };
            for (const [ index, { chunkId } ] of content.chunks.entries()) {
                if (isCancelled()) {
                    return null;
                }
                await this.options.transport.upload(chunkId, await encryptChunk(this.options, content, index, readChunk(data, index)));
            }
            blocks.push(content);
        }

        const context = { scope, generation, deviceId, position: cursor };
        const sender = await createHpkeSender({ crypto, hasher }, publicKey, getIndexContext(context));
        const signedPart = encode(snapshotRecord, {
            ...context,
            format: SNAPSHOT_FORMAT,
            chunks: blocks.flatMap(getChunkIds),
            ephemeralKey: sender.ephemeralKey,
            index: await sender.seal(0, encode(snapshotIndex, { stateHash, blocks }))
        });
        return { signedPart, signature: await crypto.sign(signingKey, concatBytes(SIGNATURE_PREFIX, signedPart)) };
    }

    /** Returns the snapshot of the scope of this device that its author and this version allow to use. */
    find(snapshots: readonly SignedSnapshot[]): Snapshot | undefined {
        return snapshots.map(parseSnapshot).filter((snapshot) => snapshot !== null)
            .find(({ record }) => record.scope === this.options.scopeKey.scope && !this.options.devices.getRevocation(record.deviceId));
    }

    /** Checks who made a snapshot, and opens its index. Throws `InvalidSnapshotError` if this isn't possible. */
    async open(snapshot: Snapshot): Promise<SnapshotIndex> {
        const { crypto, devices, getScopeKey } = this.options;
        const { record } = snapshot;
        const signingKey = devices.getSigningKey(record.deviceId);
        if (!signingKey || !await verifySnapshot(crypto, signingKey, snapshot)) {
            throw new InvalidSnapshotError(`The device ${record.deviceId} didn't sign the snapshot, or isn't in the list`);
        }

        const pair = getScopeKey(record.scope, record.generation);
        const recipient = pair && await createHpkeRecipient(this.options, pair, record.ephemeralKey, getIndexContext(record));
        const index = await recipient?.open(0, record.index);
        if (!index) {
            throw new InvalidSnapshotError("No key of the device opens the snapshot");
        }

        return asInvalid(() => decode(snapshotIndex, index));
    }

    /** Returns the rows of a block, or `null` if the relay no longer has it, as a newer snapshot replaced it. */
    async download({ position }: SnapshotRecord, content: Content): Promise<SnapshotRow[] | null> {
        let data: Uint8Array | null;
        try {
            data = await downloadContent(this.options, content);
        } catch (error) {
            throw error instanceof InvalidChunkError ? new InvalidSnapshotError(error.message) : error;
        }

        const encoded = data;
        return encoded && asInvalid(() => decode(rows, encoded)).map(this.createRowReader(position));
    }

    remember(block: readonly SnapshotRow[]) {
        this.options.remember(block);
    }

    private* encodeBlocks(accepted: ReplicaState["accepted"]) {
        let pending: WireRow[] = [];
        let size = 0;
        for (const [ registerKey, { value, ...write } ] of accepted) {
            const { name, migratedFrom, time, minReaderVersion } = this.options.describe(registerKey);
            if (value === undefined) {
                throw new Error(`The device can't read the value of ${formatRegisterName(name)}, so it can't make a snapshot`);
            }

            pending.push({
                registerKey, ...write, value, time, minReaderVersion, name: formatRegisterName(name), migratedFrom: migratedFrom ? [ migratedFrom ] : []
            });
            size += value.length + ROW_OVERHEAD;
            if (size >= BYTES_PER_BLOCK) {
                yield encode(rows, pending);
                [ pending, size ] = [ [], 0 ];
            }
        }
        if (pending.length > 0) {
            yield encode(rows, pending);
        }
    }

    private createRowReader(position: LogPosition) {
        const computeKey = createRegisterKeyMaker(this.options.hasher, this.options.nameKey);
        return ({ registerKey, name: nameText, value, seq, deviceId, clientChangeId, migratedFrom: [ migratedFrom ], time, minReaderVersion }: WireRow): SnapshotRow => {
            const name = parseRegisterName(nameText);
            if (!name || computeKey(name) !== registerKey || seq > position.seq) {
                throw new InvalidSnapshotError(`The snapshot has a wrong name or number for the register ${registerKey}`);
            }

            return {
                registerKey,
                details: { name, time, minReaderVersion, ...(migratedFrom && { migratedFrom }) },
                write: { seq, deviceId, clientChangeId, value }
            };
        };
    }
}

/** Returns `null` if this version can't read the snapshot. Everybody can do without one. */
export function parseSnapshot({ signedPart, signature }: SignedSnapshot): Snapshot | null {
    try {
        const { format, ...record } = decode(snapshotRecord, signedPart);
        return { signedPart, signature, record };
    } catch (error) {
        if (error instanceof WireFormatError || error instanceof NewerFormatError) {
            return null;
        }
        throw error;
    }
}

export function verifySnapshot(crypto: Crypto, signingKey: Uint8Array, { signedPart, signature }: SignedSnapshot) {
    return crypto.verify(signingKey, signature, concatBytes(SIGNATURE_PREFIX, signedPart));
}

/**
 * Whether a device should replace the current snapshot. A new device reads what came after it from the
 * stream, so this part stays small compared with the whole log.
 */
export function isSnapshotDue(current: Snapshot | undefined, { log, seq }: LogPosition) {
    const last = current?.record.position.log === log ? current.record.position.seq : 0;
    return seq - last >= Math.max(FEWEST_CHANGES, last * GROWTH);
}

function getIndexContext({ scope, generation, deviceId, position }: Pick<SnapshotRecord, "scope" | "generation" | "deviceId" | "position">) {
    return encode(indexContext, { label: LABEL, scope, generation, deviceId, position });
}

function asInvalid<T>(read: () => T): T {
    try {
        return read();
    } catch (error) {
        throw error instanceof WireFormatError ? new InvalidSnapshotError(error.message) : error;
    }
}
