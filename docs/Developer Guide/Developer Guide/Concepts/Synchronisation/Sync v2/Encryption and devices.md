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

### Blobs

A blob is encrypted like a change. Its ID is `HMAC(key, hash of the content)`, so the relay can't confirm that it holds a known file. Blobs with the same content still share one ID inside a scope, but not across scopes.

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

The time and size of each change, how many registers it writes, which registers belong to the same entity, and the size of each scope. It doesn't see IDs, titles or content.