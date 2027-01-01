# Encryption and devices
In Sync v2, devices encrypt every change and blob before it leaves them, and identify themselves with a key of their own instead of the shared `documentSecret`.

## Keys

| Key | Purpose |
| --- | --- |
| Document key | A random key for the document. It derives the register keys and the entity handles, and encrypts the system scope. |
| Scope key | A random key for each <a class="reference-link" href="Scopes%20and%20partial%20sync.md">scope</a>. A document with one scope uses the document key. |
| Change key | A random key for each change, which encrypts its values. It is stored once for each scope, encrypted with the key of the scope. |
| Device key | An Ed25519 key pair for each device. It signs changes and the challenge of the relay. |

The content of protected notes keeps its own encryption with the password inside this one, until private subtrees replace it.

### Envelope encryption

A change is encrypted once, with its change key. Only the change key is encrypted for each scope. Moving an entity to another scope therefore encrypts small keys again, not the content.

### Segments

Each write of a change is a segment of its own, encrypted with the change key and a random nonce, with AES-GCM or XChaCha20-Poly1305.

*   **The associated data** of a segment holds its register key, the `deviceId` and the `clientChangeId`. A relay that copies a segment to another register, such as a title to another note, makes its decryption fail.
*   **Values are padded** to a few fixed sizes before encryption, so that the size of a segment doesn't reveal the length of a title.
*   **The nonce is random**, so the same title written twice gives different ciphertext, and the relay can't tell that two notes have the same title.
*   **The signature** covers the metadata of the change and the hash of each segment, so a segment that compaction dropped doesn't stop the rest from being verified.

### Protected notes

The title and the content of a protected note are encrypted with the key of protected notes, as today, and that ciphertext is the value of the segment. A protected title is therefore encrypted twice.

The blob of a protected note or attachment is encrypted twice in the same way: its bytes are the ciphertext that `saveContent()` stores today, and Sync v2 encrypts them again with the key of the scope before the upload. A device without the protected session stores and forwards them without reading them, as in v1. The outer layer is authenticated, so a relay can't alter them, although the inner layer, AES-128-CBC with a digest of 4 bytes, doesn't authenticate them.

### Blobs

A blob is encrypted like a change. Its ID on the relay is `HMAC(scopeKey, local blobId)`, so the relay can't confirm that it holds a known file. Blobs with the same content still share one ID inside a scope, but not across scopes.

The local blob ID is already a hash of the content: `hashedBlobId()` of the content, and for a protected blob of `PROTECTED_BLOB_PREFIX` and the decrypted content. Taking it as the input:

*   **Keeps the deduplication of protected blobs.** A hash of their ciphertext would differ at every save, because of its random IV.
*   **Reveals nothing new.** The relay doesn't have the key of the HMAC, so it can't test a guess of the content. It only learns which blobs are identical, and those already share one ID.
*   **Lets a converted v1 document match its blobs** by the IDs that its devices already hold. See <a class="reference-link" href="Setting%20up%20a%20document.md">Setting up a document</a>.

## Pairing a device

*   An existing device shows a QR code with the URL of the relay, the ID of the document, a single-use invitation and the document key. The document key never passes through the relay.
*   As an alternative, a short code typed on the new device agrees on a key over the relay with PAKE.
*   The relay stores the public key of the new device.

## Signing in to the relay

The relay sends a challenge, and the device signs it with its key. The relay knows which scopes each device can read and write.

## Revoking a device

An existing device removes the revoked device from the relay, and rotates the document key and the keys of its scopes, which starts a new epoch. The next compaction encrypts the stored state with the new keys.

A revoked device keeps what it has already downloaded. This is true of any device that was offline, in either mode.

## Crypto in core

Encryption goes through `getCrypto()`, so that core stays free of Node built-ins. WebCrypto must support AES-GCM, Ed25519 and X25519 on every target: Node, Electron, the worker of the standalone version and the WebViews of Android and iOS. A library loaded on demand covers a target that lacks one of them.

## Lost keys

If every device of a document is lost, its data is lost with them, unless a recovery key was exported. In trusted mode, an admin can hold such a key for the members, which is explicit trust.

## What the relay still sees

The time of each change, the padded size of each segment, how many registers it writes, how often each register is written, which registers belong to the same entity, which registers a change reads, and the size of each scope. The reads reveal which entities are related, such as a note and its parent, but not what they are. It doesn't see IDs, titles or content.

## A relay in bad faith

A relay can't read, forge or move values. It can still:

*   Withhold or delay changes.
*   Reject changes to slow a device down.
*   Show different histories to different devices.

Devices detect the last one, as every change carries the log hash of the device that made it, signed. A device that has another hash for the same sequence number knows that the relay forked the log. An incomplete snapshot is found in the same way, by the state hash. See <a class="reference-link" href="Checks.md">Checks</a>.

A relay that keeps two devices apart completely, so that none of them ever receives a change of the other, can't be detected by this. To the user, it looks like a device that no longer synchronizes.