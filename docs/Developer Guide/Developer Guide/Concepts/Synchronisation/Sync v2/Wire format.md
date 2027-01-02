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
| 3 | `answer` | Relay | 1 `clientChangeId`, 2 `answer` |
| 4 | `stream` | Relay | 1 `part`, with 1 `from`, 2 `to`, 3 `entries`, 4 `end` |

An answer is an array of the same form, with the number of its type and an object:

| Number | Type | Fields |
| --- | --- | --- |
| 1 | `accepted` | 1 `seq` |
| 2 | `conflict` | 1 `conflicts`, each with 1 `registerKey`, 2 `head`, 3 `lastRead`. 2 `checkedUpTo` |
| 3 | `refused` | 1 `reason`: 1 `log`, 2 `counter`, 3 `invalid` |

An entry of the stream is `[seq, clientChangeId]` for a change of the device itself, and `[seq, [change]]` for a change of another one.

The messages for signing in, several scopes, chunks and files don't exist yet.

## Changes

A change is an object by number, which holds its signed part as a byte string:

| Number | Field | Value |
| --- | --- | --- |
| 1 | `signedPart` | The encoded metadata, as bytes |
| 2 | `signature` | 64 bytes |
| 3 | `segments` | Each by position: `[registerKey, changeKey, chunks, nonce, ciphertext]` |
| 4 | `changeKeys` | For each key, a map from the scope to `[generation, key]` |
| 5 | `addedKeys` | Each with 1 `deviceId`, 2 `clientChangeId`, 3 `changeKey`, 4 `keys` |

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

## New versions

*   **A field that an older version can ignore** gets a new number. It goes into the signed part: an older relay keeps only the fields that it knows of the rest of a change, and forwards it without the new one.
*   **A field that changes the meaning of a change** raises `format`. It is the first field of the signed part, so a reader checks it before all others. An older version doesn't try to apply such a change. It stops at this position, and asks the user to update.
*   **A value with a new format** changes neither, as the relay can't read it. See <a class="reference-link" href="Compatibility%20between%20versions.md">Compatibility between versions</a>.