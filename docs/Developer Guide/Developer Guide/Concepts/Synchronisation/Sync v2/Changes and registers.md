# Changes and registers
Sync v2 splits each entity into **registers**, fields that are independent units of conflict, and synchronizes **changes**, groups of register writes that the relay accepts or rejects together.

## Registers

| Entity | Registers |
| --- | --- |
| Note | `title`, `type` and `mime` together, `content` (a `blobId`), `protection`, `existence` |
| Branch | `placement` (the parent and the position), `prefix`, `existence` |
| Attribute | `value`, `position`, `existence`. A new name is a deletion and a creation. |
| Attachment | Like a note |
| Synced option | `value`. Device options never leave the device. |
| Revision | None. Revisions are only added, so they never conflict. |

A new title on one device and new content on another are then two writes to different registers, and don't conflict.

State that belongs to a device or a user, such as whether a branch is expanded, isn't a register of the entity. It stays on the device, or becomes a register of the user.

## Register keys

The key of a register is `HMAC(documentKey, "note:abc123/title")`. The relay can compare keys, but can't tell which entity or field they name.

## Changes

A change is a group of register writes that must succeed or fail together. Creating a note, for example, writes the note, its branch, its attributes and its blob in one change.

```
{
    deviceId, clientChangeId,
    base: { registerKey → seq it is based on },
    writes: [ registerKey, … ],
    entityHandles: [ HMAC(documentKey, entityId), … ],
    blobRefs: [ blobId, … ],
    scopes: [ scopeId, … ],
    wrappedKeys: { scopeId → change key, encrypted with the key of the scope },
    ciphertext,
    minReaderVersion,
    signature
}
```

*   `base` holds, for each register the change writes, the head that the device knew.
*   `ciphertext` holds the new values, encrypted with a key of its own for the change. `wrappedKeys` holds that key, once for each scope. See <a class="reference-link" href="Encryption%20and%20devices.md">Encryption and devices</a>.
*   `entityHandles` lets the relay know to which entity the writes belong, for <a class="reference-link" href="Scopes%20and%20partial%20sync.md">Scopes and partial sync</a>.
*   `blobRefs` lists the blobs that the change needs. The relay accepts the change only when all of them are stored.
*   `minReaderVersion` is the oldest version of Trilium that can apply the change. See <a class="reference-link" href="Compatibility%20between%20versions.md">Compatibility between versions</a>.
*   `signature` is made with the key of the device, so the relay and the other devices know who made the change.

A register write always holds the whole new value, never a difference. The latest write of a register is therefore its current value, which makes <a class="reference-link" href="Compaction%20and%20erasure.md">Compaction and erasure</a> possible without reading the content.

## On a replica

*   **Writing.** The layer that saves entities compares the old and the new row, and writes one change with the registers that differ into an outbox, in the same transaction as the entity.
*   **Applying.** A replica applies accepted changes in the order of the relay, without writing changes of its own, and emits the same `ENTITY_CHANGE_SYNCED` and `ENTITY_DELETE_SYNCED` events as today. Froca and the interface stay as they are.
*   **Applying is trivial.** It writes the values in order, and contains no rules. All rules run before a change is accepted.