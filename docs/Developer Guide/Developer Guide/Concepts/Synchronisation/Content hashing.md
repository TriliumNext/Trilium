# Content hashing
Each entity change carries the hash of its row. At the end of a sync run, the content check compares the hashes of each sector with those of the sync server. The check is described in [Checking the content](https://docs.triliumnotes.org/developer-guide/concepts/sync#checking-the-content). <a class="reference-link" href="Sync%20client%20code/Computing%20and%20comparing%20hashes.md">Computing and comparing hashes</a> computes these hashes in TypeScript, Kotlin, Swift, Rust and Python.

## The hash of a row

The entity class of a table lists the values that the hash covers, in `hashedProperties`. `AbstractBeccaEntity.generateHash()`, in `packages/trilium-core/src/becca/entities/abstract_becca_entity.ts`, computes the hash in these steps:

1.  Write each value after a `|`, in the order of `hashedProperties`. A `NULL` value is written `null`, and a boolean `true` or `false`.
2.  For a deleted row, add `|deleted`.
3.  Normalize the text to the Unicode form NFC.
4.  Compute the SHA-1 hash of the text, written in UTF-8, and encode it in Base64.
5.  Keep the first 10 characters.

Most tables leave their dates out of the hash. The values of the notification tables are listed in [How the hash is computed](https://docs.triliumnotes.org/developer-guide/notifications-at-the-database-level#how-the-hash-is-computed).

A blob is the exception. `calculateContentHash()`, in `packages/trilium-core/src/services/blob.ts`, computes its hash in these steps:

1.  Convert the stored content to text with `toString()`. Text content stays as it is. On Node.js, which runs the server and the desktop app, binary content is a `Buffer`. Its `toString()` decodes it as UTF-8, with U+FFFD for each invalid sequence.
2.  Write `blobId`, a `|` and this text. If `textRepresentation` isn't empty, add a `|` and its value.
3.  Normalize the text to the Unicode form NFC.
4.  Compute the SHA-1 hash of the text, written in UTF-8, and encode it in Base64, keeping all 28 characters.

The hash comes from the stored content, not from its Base64 form in a pull. It also differs from the blob ID: `blobId` is the first 20 characters of the Base64 of the SHA-512 digest of the content, with `X` for `+` and `Y` for `/`.

For example, on Node.js 26, the 8 bytes `89 50 4E 47 0D 0A 1A 0A` have the blob ID `64tUiRYWcurEhWK5HkS5` and the hash `THW4NNumLMz7Tvf/Kdb2gYQ/Otc=`. In a plain `Uint8Array`, the same bytes give the hash `TFEFWaOVlLNzDmkEcv//en2vjBI=`, because its `toString()` writes their numbers, `137,80,78,71,13,10,26,10`.

The blob of a protected note, revision or attachment is an exception: its `blobId` comes from the digest of the prefix `t$[nvQg7q)&_ENCRYPTED_?M:Bf&j3jr_` followed by the unencrypted content. Its stored content is encrypted, and its hash comes from this encrypted content. A receiver keeps the `blobId` that comes with a blob, and doesn't compute it from the content.

## The hash of a sector

`getEntityHashes()`, in `packages/trilium-core/src/services/content_hash.ts`, computes the hash of each sector in these steps:

1.  Take the entity changes whose `isSynced` is `1`, except those of `note_reordering`, sorted by `entityId`.
2.  Group them by table, then by the first character of `entityId`, the sector.
3.  Write the `hash` of each entity change of the sector, followed by its `isErased`, `0` or `1`, one after another.
4.  Normalize the text of the sector to the Unicode form NFC.
5.  Compute the SHA-1 hash of the text, written in UTF-8, and encode it in Base64.

*   The hash of an erased row isn't updated, so `isErased` follows it.
*   Before it computes the hashes, each device erases its unused blobs, together with their entity changes. Erasing a blob doesn't synchronize.
*   Trilium computes the hashes again only after its entity changes change.
*   The four tables of notifications are hashed like the others. When a notification is removed, every device deletes the entity changes of its marks and its private text. They then leave the hashes on every device.