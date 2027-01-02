# Encryption and devices
In Sync v2, devices encrypt every change and blob before it leaves them, and identify themselves with a key of their own instead of the shared `documentSecret`.

## Keys

| Key | One for each | Changes | Purpose |
| --- | --- | --- | --- |
| Name key | Document | Never | Names registers and entities for the relay |
| Scope key | Scope | With each revocation | Encrypts the change keys of the scope |
| Change key | Note or branch that a change writes | Never, as each change has new ones | Encrypts the values of the change |
| Chunk key | Chunk | Never | Encrypts one chunk of a blob |
| Device keys | Device | Never | A signing pair (Ed25519) for changes and the challenge of the relay, and an encryption pair (X25519) to receive keys |

There is no key for the whole document that opens everything. A key either names things or encrypts them, never both:

*   **Names must stay the same.** The relay compares them with those it stored years ago. If a revocation changed them, every head, every handle and every base in an outbox would become invalid.
*   **Keys that encrypt must be replaceable**, or a revoked device could read everything written later.
*   **Names must be shared more widely.** Somebody who receives one scope needs the same names as everybody else, but must not be able to open the other scopes.

The content of protected notes keeps its own encryption with the password inside this one, until private subtrees replace it.

### The name key

A note can be in several scopes, but the relay keeps only one head for each register. The name of a register must therefore be the same in all scopes, so the name key belongs to the document, and everybody who holds any of its scopes has it.

It opens nothing. Somebody who has it can only compute the name of an entity whose ID they already know. Note IDs are random, but those of built-in notes and options are not. A person who received one scope, or a revoked device, could therefore find out together with the relay when an option was changed, but not its value.

It never names anything by its content. Otherwise, a person who received one scope could find out together with the relay whether another scope contains a known file. The chunks of blobs therefore have random IDs. See [Blobs](#blobs).

### Envelope encryption

A change is encrypted once, and its keys are encrypted for each scope:

1.  Each note that the change writes gets a change key. It encrypts all values of the note, its attributes and its attachments, which are always in the same scopes.
2.  Each branch that the change writes gets a change key of its own. A branch is in the scopes of its parent, and a note can have parents in different scopes. With a single key, somebody who received the note could also open its branches in other scopes. See <a class="reference-link" href="Scopes%20and%20partial%20sync.md">Scopes and partial sync</a>.
3.  Each change key is encrypted with the current key of each scope that holds the note or the branch.

Moving a note to another scope therefore encrypts small keys again, not the content.

One key for the whole change would be simpler, but a change can write notes of different scopes. Somebody who holds one of the scopes could then open the values of the others, and only the relay, which doesn't send them, would prevent it.

The signature of the change doesn't cover the encrypted change keys, as a later move adds one for the new scope. They need no signature: each is authenticated with the scope key, and its associated data holds the scope, the `deviceId` and the `clientChangeId`. If the relay replaced one, the decryption would fail.

### Segments

Each write of a change is a segment of its own, encrypted with the change key and a random nonce, with AES-GCM or XChaCha20-Poly1305.

*   **The associated data** of a segment holds its register key, the `deviceId` and the `clientChangeId`. A relay that copies a segment to another register, such as a title to another note, makes its decryption fail.
*   **The name of the register is encrypted with the value.** The device compares its HMAC with the register key, so the two can't differ.
*   **Values are padded** to a few fixed sizes before encryption, so that the size of a segment doesn't reveal the length of a title.
*   **The nonce is random**, so the same title written twice gives different ciphertext, and the relay can't tell that two notes have the same title.
*   **The signature** covers the metadata of the change and the hash of each segment, so a segment that compaction dropped doesn't stop the rest from being verified.

### Protected notes

The title and the content of a protected note are encrypted with the key of protected notes, as today, and that ciphertext is the value of the segment. A protected title is therefore encrypted twice.

The blob of a protected note or attachment is encrypted twice in the same way: its bytes are the ciphertext that `saveContent()` stores today, and Sync v2 encrypts them again with the chunk key before the upload. A device without the protected session stores and forwards them without reading them, as in v1. The outer layer is authenticated, so a relay can't alter them, although the inner layer, AES-128-CBC with a digest of 4 bytes, doesn't authenticate them.

### Blobs

The relay stores a blob as one or more **chunks**. Each chunk has a random ID, and is encrypted with a chunk key of its own. A blob of up to 4 MB has a single chunk. The ID of the chunk is the associated data, so a relay that returns another chunk makes the decryption fail.

The value of a `content` register tells a device which chunks to download, and how to open them:

```
{
    blobId: the local blob ID,
    size: the size of the blob without its padding,
    chunks: [ { chunkId, chunkKey, hash }, … ]
}
```

This value is encrypted in its segment, like a title. Outside the encryption, the segment only lists the IDs of its chunks, so that the relay knows which chunks are still needed.

*   **Nothing about a blob depends on a scope.** Who can open the `content` register can open the chunk. If a note moves to another scope, or a scope gets a new generation of its key, neither the chunks nor their IDs change.
*   **The relay can't recognize a known file by its ID**, as the ID isn't made from the content. The local blob ID, which is a hash of the content, never leaves the encryption.
*   **The same content is uploaded once.** A device keeps the value of each blob it knows. If a revision or a copy of a note has the same blob, its `content` names the same chunks. The relay then sees that the two share a chunk.
*   **Two devices can upload the same content at the same time.** It is then stored twice, which wastes some space but is otherwise harmless. Two values with the same `blobId` count as equal, whatever chunks they name.

An ID made from the content with a key, such as an HMAC, would also avoid the second copy. However, a key for the whole document lets a person who holds one scope test the others for a known file. A key for each scope gives a blob one ID in each scope, and a change couldn't sign them, as a later move adds one.

#### Padding

Encryption doesn't hide the size of a blob. An exact size is enough to recognize many known files, and shows how much a note grew or shrank at each save. A device therefore adds zeros to the end of a blob before it encrypts it, and cuts them off after a download, at the `size` in the value of `content`:

| Size of the blob | Padded to | Extra space |
| --- | --- | --- |
| Up to 4 KB | 4 KB | Up to 4 KB |
| From 4 KB to 64 KB | The next multiple of a step that grows with the size, such as 512 bytes for 10 KB | At most 6.3% |
| From 64 KB | The same, such as 64 KB for 3 MB, up to a step of 4 MB | At most 3.2% |

A PDF of 3,481,223 bytes, for example, is stored with 3,538,944 bytes, like every other blob in the same range of 64 KB.

The steps are those of Padmé, a padding scheme that Etebase also uses. For a blob of `L` bytes, with `E = floor(log2(L))` and `S = floor(log2(E)) + 1`, the step is `2^(E - S)` bytes. Sync v2 limits it to 4 MB, so that padding never adds more than one chunk.

*   **The whole blob is padded, not each chunk.** Otherwise, a small last chunk would reveal the size of a large file almost exactly.
*   **Padding is part of the format from the start.** If it came later, the blobs that are already stored would have to be uploaded again.
*   **It doesn't hide everything.** Few very large files have a similar size, and several files uploaded together can still form a pattern.

#### Large blobs

A blob of more than 4 MB is split into chunks of 4 MB, after the padding. An interrupted upload continues with the next chunk. In a new version of the blob, a chunk with the same hash as in the old one is used again, so adding to the end of a large file uploads only the end. This can happen, for example, when a PDF with new annotations is saved.

Chunks that start at boundaries chosen by the content would also be found again after an insertion in the middle. However, their sizes form a pattern by which the relay could recognize a known file. Images, videos and compressed documents wouldn't gain anything from them either.

The chunks of a protected blob are never used again, as its ciphertext differs at each save.

## Pairing a device

The new device needs the keys of the document, and the other devices need its public keys. Both pass through the relay, which must not be able to read the first or replace the second.

1.  An existing device creates a random secret for the invitation, and registers only a hash of it on the relay.
2.  It shows a QR code with the URL of the relay, the ID of the document, the secret and its own public signing key.
3.  The new device creates its key pairs, and sends the public keys to the relay, together with their HMAC with the secret. The relay can't replace them, as it doesn't know the secret.
4.  The existing device verifies the HMAC. It adds the public keys to the list of devices, in a change that it signs, and encrypts the name key and the keys of the scopes for the new device. It also sends its log hash and its state hash, signed, so that the relay can't give the new device an old snapshot.
5.  The new device opens the keys, and verifies that they are signed by the device that showed the QR code.

As an alternative to the QR code, a short code typed on the new device agrees on the secret over the relay with PAKE.

The QR code holds no key of the document. A photo of it is useless once the invitation was used or has expired. The existing device must stay open until the pairing ends.

### The list of devices

The relay stores the list to check signatures, but the devices don't take it from the relay. Each entry is signed by the device that added it, back to the first device of the document. Otherwise, the relay could add a device of its own, and the next new scope key would be encrypted for it.

## Signing in to the relay

The relay sends a challenge, and the device signs it with its key. The relay knows which scopes each device can read and write.

## Revoking a device

1.  An existing device removes the revoked device from the relay, which then refuses its connections. It also writes this to the list of devices.
2.  It creates a new **generation** of the key of each scope that the revoked device held.
3.  It encrypts each new key for the encryption key of every remaining device, and signs the result.
4.  It also encrypts the previous key of the scope with the new one. A device that has the newest key can therefore open all older ones, and a new device needs only the newest.
5.  From then on, the relay accepts only changes whose keys are encrypted with the new generation.

What stays as it is:

*   **The names.** Register keys, handles, chunk IDs, heads and the bases in every outbox stay valid.
*   **The stored data.** Old changes and blobs aren't encrypted again. The revoked device was allowed to read them, and can have copies of them.
*   **Changes that wait in an outbox.** A device encrypts the change keys when it sends a change. If a change arrives with an old generation, the relay rejects it for this reason. The device gets the new key, encrypts the change keys again, and sends the change again. This isn't a conflict.

A device that was offline finds its copy of the new key on the relay when it returns.

### Two devices revoke at the same time

A new generation names the one that it replaces and the last entry of the list of devices that its author knew. The relay accepts it only if both are current. Otherwise, a device that was added or revoked in the meantime could be forgotten, and the second device starts again from the current state.

### What a revoked device keeps

It keeps what it has already downloaded. This is true of any device that was offline, in either mode. It also keeps the name key, which opens nothing. See [The name key](#the-name-key).

If the relay is restored from a backup made before the revocation, the device can connect again until another device brings the revocation back. See <a class="reference-link" href="Backups%20and%20restores.md">Backups and restores</a>.

## Crypto in core

Encryption goes through `getCrypto()`, so that core stays free of Node built-ins. WebCrypto must support AES-GCM, Ed25519 and X25519 on every target: Node, Electron, the worker of the standalone version and the WebViews of Android and iOS. A library loaded on demand covers a target that lacks one of them.

## Lost keys

If every device of a document is lost, its data is lost with them, unless a recovery key was exported. A recovery key can be an encryption pair in the list of devices that belongs to no device, so that it receives every new generation too. In trusted mode, an admin can hold such a key for the members, which is explicit trust.

## What the relay still sees

The time of each change, the padded size of each segment, the padded size of each blob, which registers share a chunk, how many registers it writes, how often each register is written, which registers belong to the same entity, which registers a change reads, and the size of each scope. The reads reveal which entities are related, such as a note and its parent, but not what they are. It doesn't see IDs, titles or content.

## A relay in bad faith

A relay can't read, forge or move values. It can't send an old change as a new one either: the change is signed together with its base and its counter, which no longer match what the devices have. See _Checking each change_ in <a class="reference-link" href="Checks.md">Checks</a>.

It can still:

*   Withhold or delay changes.
*   Reject changes to slow a device down.
*   Show different histories to different devices.
*   Claim that it was restored from a backup, to drop recent changes. The devices bring them back, and tell the user each time.

Devices detect different histories, as every change carries the log hash of the device that made it, signed. A device that has another hash for the same sequence number knows that the relay forked the log. An incomplete snapshot is found in the same way, by the state hash. See <a class="reference-link" href="Checks.md">Checks</a>.

A relay that keeps two devices apart completely, so that none of them ever receives a change of the other, can't be detected by this. To the user, it looks like a device that no longer synchronizes.