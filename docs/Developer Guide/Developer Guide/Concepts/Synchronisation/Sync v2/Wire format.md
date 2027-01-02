# Wire format
Messages and changes are sent as CBOR ([RFC 8949](https://www.rfc-editor.org/rfc/rfc8949.html)), a binary format with the same kinds of values as JSON, and with bytes. The code is in `packages/sync-protocol/src/wire_format.ts`.

## Why CBOR

Most of a change is random: register keys, hashes, nonces and encrypted values. JSON needs base64 for them, which adds a third, and compression can't remove much of it. These are the sizes of a push with one change, where the values have random content:

| The change | JSON | CBOR with the names of the fields | CBOR with numbers |
| --- | --- | --- | --- |
| A new title | 1,193 bytes | 855 bytes | 667 bytes |
| A text of 2 KB | 3,753 bytes | 2,776 bytes | 2,588 bytes |
| 500 registers | 224,297 bytes | 165,296 bytes | 146,146 bytes |

MessagePack and Protocol Buffers are binary formats too, but neither defines one encoding for each value. CBOR does, and a hash needs it.

## Values

Only five types are used: unsigned integers up to 2^53 - 1, byte strings, text, arrays and maps. There are no negative numbers, fractions, `null`, booleans or tags, also not in later versions, as an older version couldn't skip them.

Each value has exactly one valid encoding, by the rules of _Core Deterministic Encoding_ (section 4.2.1 of the RFC), and a reader refuses any other:

*   Integers and lengths have their shortest form, and lengths are always known.
*   The keys of a map are sorted by their encoded bytes, and none appears twice.
*   Text is valid UTF-8.

Register keys and entity handles are sent as 40 and 32 bytes, not as hexadecimal text. IDs are text.

## Objects

An object is written in one of two ways:

*   **By number.** A map from the number of each field to its value. A list or a map that is empty is left out. A newer version can add a field, and an older one skips it. The number of a field never changes, and is never used again for something else.
*   **By position.** An array with a fixed number of values. It can't be extended, but is smaller, and gives the same bytes when it is encoded again.

## Messages

A message is an array with the number of its type and an object by number:

| Number | Type | From | Fields |
| --- | --- | --- | --- |
| 1 | `push` | Device | 1 `changes` |
| 2 | `read` | Device | 1 `cursor`, as `[log, seq]`. Asks for the stream after the cursor. |
| 3 | `answer` | Relay | 1 `clientChangeId`, 2 `answer`, 3 `counter` of the copy that it answers |
| 4 | `stream` | Relay | 1 `part`, with 1 `from`, 2 `to`, 3 `entries`, 4 `end` |
| 5 | `challenge` | Relay | 1 `challenge`, 32 bytes. The first message of each connection. |
| 6 | `signIn` | Device | 1 `deviceId`, 2 `signature`, 3 `entries` with its own entry of the list of devices |
| 7 | `devices` | Both | 1 `entries` of the list of devices that the other side can lack |
| 8 | `invite` | Device | 1 `id` of an invitation, 32 bytes |
| 9 | `join` | New device | 1 `id`, 2 `data` for the device that made the invitation. It takes the place of `signIn`. |
| 10 | `pairing` | Both devices | 1 `id`, 2 `data`, which the relay forwards |
| 11 | `pairingEnded` | All | 1 `id` of an invitation that is no longer valid |
| 12 | `readSnapshots` | Device | None |
| 13 | `snapshots` | Relay | 1 `snapshots`, one for each scope that has one. The answer to both other messages about snapshots. |
| 14 | `publishSnapshot` | Device | 1 `snapshot`, whose chunks the relay already has |

An answer is an array of the same form, with the number of its type and an object:

| Number | Type | Fields |
| --- | --- | --- |
| 1 | `accepted` | 1 `seq` |
| 2 | `conflict` | 1 `conflicts`, each with 1 `registerKey`, 2 `head`, 3 `lastRead`. 2 `checkedUpTo` |
| 3 | `refused` | 1 `reason`: 1 `log`, 2 `counter`, 3 `invalid` |
| 4 | `missingChunks` | 1 `chunks`, the IDs of the chunks that the relay doesn't have, or that the device can't name |

An entry of the stream is `[seq, clientChangeId]` for a change of the device itself, and `[seq, [change]]` for a change of another one.

The messages for several scopes and for files don't exist yet. Chunks don't use messages, see [Chunks](#chunks).

## Changes

A change is an object by number, which holds its signed part as a byte string:

| Number | Field | Value |
| --- | --- | --- |
| 1 | `signedPart` | The encoded metadata, as bytes |
| 2 | `signature` | 64 bytes |
| 3 | `segments` | Each by position: `[registerKey, changeKey, chunks, nonce, ciphertext]`. The nonce has 12 bytes. |
| 4 | `changeKeys` | For each key, a map from the scope to `[generation, ephemeralKey, key]`, with 32 and 48 bytes |
| 5 | `addedKeys` | Each with 1 `deviceId`, 2 `clientChangeId`, 3 `changeKey`, 4 `keys`, a map like those in `changeKeys` |

The signed part is an object by number too:

| Number | Field | Value |
| --- | --- | --- |
| 0 | `format` | 1. See [New versions](#new-versions). |
| 1 | `deviceId` | Text |
| 2 | `clientChangeId` | Text |
| 3 | `counter` | Integer |
| 4 | `log` | Text |
| 5 | `seen` | Integer |
| 6 | `writes` | From the register key to `[base, hash of the segment]`. The base is a sequence number or a `clientChangeId`. |
| 7 | `reads` | From the register key to the base |
| 8 | `erases` | Entity handles |
| 9 | `scopes` | Text |
| 10 | `changeKeyHashes` | 32 bytes each |
| 11 | `checks` | From the scope to `[log, state]`, 32 bytes each |
| 12 | `recovers` | From the register key to `[log, seq]` |
| 13 | `dataVersion` | Integer |

The `base` of <a class="reference-link" href="Changes%20and%20registers.md">Changes and registers</a> is split into `writes` and `reads`. No key is then sent twice, and a write without a base can't be expressed. In an erasure, which has no segments, each hash is an empty byte string.

### Signing bytes, not values

The signature and the log hash cover the bytes of the signed part as the device made them. The relay and the other devices keep and forward these bytes, and never encode the metadata again.

If they did, a device would have to understand every field to verify a signature. An older version would drop a new field, get other bytes, and take a valid change for a forged one.

The hash of a segment is different. The relay keeps the parts of a segment in columns, so the hash is computed from the segment encoded again. This is why a segment is written by position, and can never get another field.

## The list of devices

An entry is an object by number, with its signed part as a byte string, as in a change:

| Number | Field | Value |
| --- | --- | --- |
| 1 | `signedPart` | The encoded record, as bytes |
| 2 | `signature` | 64 bytes, by the owner key |

The signed part has 0 `format`, which is 1, and 1 `record`. A new kind of record raises `format`, as an older version can't know what it means. The record is an array with the number of its type and an object:

| Number | Type | Fields |
| --- | --- | --- |
| 1 | `added` | 1 `deviceId`, 2 `author`, 3 `time`, 4 `signingKey`, 5 `encryptionKey` |
| 2 | `revoked` | 1 `deviceId`, 2 `author`, 3 `time` |

The `author` is the device on which the user did this, and the `time` is in milliseconds since 1970.

## Pairing

The steps are in <a class="reference-link" href="Encryption%20and%20devices.md">Encryption and devices</a>, and the code is in `packages/sync-protocol/src/pairing.ts`.

The QR code holds an object by number: 0 `format`, which is 1, 1 `relay`, 2 `secret` and 3 `inviterKey`. The ID of the invitation and the two keys of the channel are each an HMAC-SHA256 with the secret as the key and one of these texts: `trilium-sync2/invitation-id`, `trilium-sync2/pairing-to-inviter` and `trilium-sync2/pairing-to-joiner`.

The `data` of `join` and `pairing` is a random nonce of 12 bytes, followed by one of these messages, encrypted with AES-256-GCM:

| Number | Type | From | Fields |
| --- | --- | --- | --- |
| 1 | `request` | New device | 1 `request`, with 1 `deviceId`, 2 `signingKey`, 3 `encryptionKey`, 4 `name`, 5 `platform` |
| 2 | `random` | Existing device | 1 `random`, 32 bytes, 2 `signature` |
| 3 | `keys` | Existing device | 1 `ephemeralKey`, 2 `sealed`, 3 `signature` |
| 4 | `done` | New device | None |

What `sealed` encrypts with HPKE is an object with 1 `ownerKey`, 2 `nameKey`, 3 `scopeKeys`, 4 `log`, 5 `entry` and 6 `state`, which is `[seq, state hash]` of the existing device. Each scope key has 1 `scope`, 2 `generation`, 3 `publicKey` and 4 `privateKey`.

The signature of the random number and the confirmation code cover the same values, by position: `[inviterKey, deviceId, signingKey, encryptionKey, random]`. The code is the first six bytes of the HMAC as an integer, modulo 1,000,000, with zeros in front.

## Chunks

A chunk is sent over HTTP, as `PUT` or `GET` to `chunks/<chunkId>`. The ID is 32 lowercase hexadecimal digits. The body of an upload, and the answer to a download, are the nonce of 12 bytes and the encrypted bytes with their tag of 16 bytes, and nothing else. The requests are in `packages/sync-protocol/src/chunk_requests.ts`, and the chunks in `content.ts`.

What a chunk encrypts starts with one byte for its form:

| Form | What follows |
| --- | --- |
| 0 | The part of the blob, with its padding. At most 4 MB. |
| 1 | The same, compressed with DEFLATE (RFC 1951) without a header, followed by zeros up to the padded size of the result |

The `hash` of a chunk in the value of `content` is always that of form 0, without the byte for the form.

The header `Authorization` is `Trilium-Sync2`, a space, and an object by number in hexadecimal: 1 `deviceId` and 2 `signature`.

| Status | Meaning |
| --- | --- |
| 200 | The chunk is stored, or is in the answer |
| 403 | The signature is wrong, or the device isn't in the list or was revoked |
| 404 | There is no such chunk, or the device can't read it |
| 409 | The relay already has other bytes under this ID |
| 413 | The chunk is too large |

The value of a `content` register of a note, an attachment or a revision is JSON, as the values of registers are text. It has one of three forms:

```json
{ "blobId": "…", "text": "<p>Milk</p>" }
{ "blobId": "…", "data": "89504e47…" }
{ "blobId": "…", "size": 3481223, "chunks": [ { "chunkId": "…", "chunkKey": "…", "hash": "…" } ] }
```

The first two hold the blob itself: `text` if it is valid UTF-8, and otherwise `data`, its bytes in hexadecimal. A device writes them for a blob of up to 4,096 bytes, and for one of up to 64 KB that takes at most 4,096 bytes when it is compressed. It reads them at any size. The third one names the chunks of a larger blob. All hexadecimal digits are lowercase.

## Snapshots

The steps are in <a class="reference-link" href="Compaction%20and%20erasure.md">Compaction and erasure</a>, and the code is in `packages/sync-protocol/src/snapshot.ts`. A snapshot is an object by number with 1 `signedPart` and 2 `signature`, which has 64 bytes. The signed part is an object by number too:

| Number | Field | Value |
| --- | --- | --- |
| 0 | `format` | 1. It grows with every change of this object or of the rows. A device that doesn't know the format reads the stream instead. |
| 1 | `deviceId` | The device that made the snapshot |
| 2 | `scope` | Text |
| 3 | `generation` | The generation of the scope key for the index |
| 4 | `position` | `[log, seq]` of the last change in the snapshot |
| 5 | `chunks` | The IDs of the chunks of all blocks |
| 6 | `ephemeralKey` | 32 bytes |
| 7 | `index` | The index, encrypted with HPKE for the key of the scope |

The index has 1 `stateHash` and 2 `blocks`. Each block is `[size, chunks]`, and each of its chunks `[chunkId, chunkKey, hash]`, with 16, 32 and 32 bytes. The chunks are like those of a large blob, see [Chunks](#chunks).

A block is an array of rows by position: `[registerKey, name, value, time, minReaderVersion, migratedFrom, seq, deviceId, clientChangeId]`. The fields from the name to `migratedFrom` are those that a segment encrypts, and the last three name the change that wrote the value.

## Encryption

The reasons are in <a class="reference-link" href="Encryption%20and%20devices.md">Encryption and devices</a>, and the code is in `packages/sync-protocol/src/change_crypto.ts`. A test compares a change that is made from fixed keys with a known hash, so that the format can't change unnoticed.

Each use of a key or a hash has its own input, which names its purpose. Those in brackets are encoded by position:

| Use | Input |
| --- | --- |
| Signature of a change | The text `trilium-sync2/change`, a byte 0, and the bytes of the signed part |
| Signature of an entry of the list of devices | The text `trilium-sync2/device`, a byte 0, and the bytes of the signed part |
| Signature of a challenge | The text `trilium-sync2/sign-in`, a byte 0, and `[deviceId, challenge]` |
| Confirmation code (HMAC with the secret) | The text `trilium-sync2/pairing-code`, a byte 0, and the values above |
| Signature of the random number | The text `trilium-sync2/pairing-random`, a byte 0, and the values above |
| Signature of the keys of a pairing | The text `trilium-sync2/pairing-keys`, a byte 0, and `[id, ephemeralKey, sealed]` |
| `info` of HPKE for the keys of a pairing | `["trilium-sync2/pairing-keys", id, deviceId]` |
| Signature of a snapshot | The text `trilium-sync2/snapshot`, a byte 0, and the bytes of the signed part |
| `info` of HPKE for the index of a snapshot | `["trilium-sync2/snapshot", scope, generation, deviceId, [log, seq]]` |
| Key of the state hash (HMAC with the name key) | The text `trilium-sync2/state-hash` |
| Number of a register in the state hash (HMAC with this key) | `[registerKey, seq, deviceId, clientChangeId, [value]]`, with an empty list if the device can't read the value |
| Signature of a request for a chunk | The text `trilium-sync2/chunk-request`, a byte 0, and `[method, deviceId, chunkId, SHA-256 of the body]` |
| Nonce of a chunk (the first 12 bytes of an HMAC with the chunk key) | The text `trilium-sync2/chunk-nonce`, a byte 0, and what the chunk encrypts |
| Associated data of a chunk | `["trilium-sync2/chunk", chunkId]`, with the ID as 16 bytes |
| Associated data of a segment | `["trilium-sync2/segment", registerKey, deviceId, clientChangeId]` |
| `info` of HPKE for a change key | `["trilium-sync2/change-key", scope, generation, deviceId, clientChangeId]` |
| Hash of a change key (SHA-256) | `["trilium-sync2/change-key", key]` |

What a segment encrypts is an object by number, followed by zeros up to the padded size:

| Number | Field | Value |
| --- | --- | --- |
| 1 | `name` | The name of the register, such as `note:abc123/title` |
| 2 | `value` | Text, or `[size, data]`: the text compressed with DEFLATE, and the number of its bytes before that, at most 4 MB |
| 3 | `time` | The time of the write, in milliseconds since 1970 |
| 4 | `minReaderVersion` | Text |
| 5 | `migratedFrom` | A list with one position, `[log, seq]`, or left out |

A reader refuses any other byte than zero in the padding.

## New versions

*   **A field that an older version can ignore** gets a new number. It goes into the signed part: an older relay keeps only the fields that it knows of the rest of a change, and forwards it without the new one.
*   **A field that changes the meaning of a change** raises `format`. It is the first field of the signed part, so a reader checks it before all others. An older version doesn't try to apply such a change. It stops at this position, and asks the user to update.
*   **A value with a new format** changes neither, as the relay can't read it. See <a class="reference-link" href="Compatibility%20between%20versions.md">Compatibility between versions</a>.