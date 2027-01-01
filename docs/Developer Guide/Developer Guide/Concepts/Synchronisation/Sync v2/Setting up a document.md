# Setting up a document
A document starts on one device, and other devices join it by pairing. This page describes the first device, the devices that join, and the conversion of a document that synchronizes with v1.

## Creating a document on a relay

Only somebody allowed to create documents can create one on a relay, or anybody who finds a relay could fill it.

*   **Cloudflare relay.** The template asks for a secret when it is deployed, which the relay stores as a secret of the Worker. Trilium asks for it once, to create the document.
*   **Trusted server.** The server is a replica itself. Its user creates the document in the web interface, and the server is the first device.

The first device then:

1.  Creates a random document ID, its own device keys, the name key of the document, and the scope key and the blob name key of the scope `root`. See <a class="reference-link" href="Encryption%20and%20devices.md">Encryption and devices</a>.
2.  Registers the document and its public keys on the relay, as the first entry of the list of devices.
3.  Uploads the current state as the start of the log: the latest value of each register, encrypted as described in <a class="reference-link" href="Encryption%20and%20devices.md">Encryption and devices</a>. For a new, empty document, this is the hidden subtree and the synced options.
4.  Uploads the blobs in the background.

### Blobs of the first upload

An ordinary change is accepted only when all its blobs are stored. The first upload is an exception: it is accepted before its blobs, which the relay marks as pending for the first device. Otherwise, a document with gigabytes of attachments couldn't be used on another device until the upload finished. A device that asks for a pending blob waits for it, or gets it later, like the deferred blobs of v1.

## Adding a device

### Pairing

1.  On a device of the document, the user chooses to add a device. It creates a single-use invitation on the relay, which expires after a few minutes.
2.  It shows a QR code with the URL of the relay, the document ID, the secret of the invitation and its own public signing key. On a device without a camera, a short code agrees on the same secret over the relay with PAKE.
3.  The new device creates its device keys, and registers the public ones on the relay with the invitation.
4.  The existing device verifies them, adds the new device to the list of devices, which is a change that it signs, and encrypts the keys of the document for it.

The keys never pass through the relay in plain text, and aren't in the QR code either. The steps are explained in <a class="reference-link" href="Encryption%20and%20devices.md">Encryption and devices</a>.

### The first download

The new device must be empty: merging two documents that were created separately isn't possible, as in v1.

1.  It downloads the compacted state of its scopes as a snapshot over HTTP, from R2 on the Cloudflare relay. A snapshot is split into parts listed by a manifest, so that an interrupted download continues where it stopped.
2.  It decrypts and writes the snapshot into its database, and sets its cursor to the sequence number of the snapshot. The head of each register is the sequence number of its own last write, which the snapshot holds next to the value. A snapshot at 342 can hold a title last written at 118, and the relay accepts an edit of that title only with 118 as its base.
3.  It downloads the blobs that are needed at startup, such as those of the hidden subtree and the launchers. The database is then ready, and the interface opens.
4.  It connects over the WebSocket from its cursor, and receives the changes made since the snapshot.
5.  It downloads the other blobs in the background, or when a note is opened, according to what the device keeps offline.

A download that stops, because the app was closed or the connection lost, continues at the next start. The database counts as ready only after step 3, which replaces `setDbAsInitialized()` and the long initial sync of v1.

```mermaid
sequenceDiagram
    participant E as Existing device
    participant R as Relay
    participant N as New device
    E->>R: Create an invitation
    E-->>N: QR code: relay, document, secret, signing key
    N->>R: Register the public keys with the invitation
    R->>E: Public keys of the new device
    Note over E: Verifies them
    E->>R: New device in the list, keys encrypted for it
    R->>N: Encrypted keys
    N->>R: Download the snapshot
    N->>R: Download the blobs for startup
    Note over N: Ready
    N->>R: WebSocket from the cursor of the snapshot
```

## Converting a v1 document

A document that synchronizes with v1 converts once all its devices run a version of Trilium with Sync v2.

1.  On one device, the user chooses to convert the document. This device is the first device: it creates the document on the relay and uploads its state, as above.
2.  v1 stops for the document on that device.
3.  Each other device pairs with the new document. It already holds the data, so it compares its local state with the snapshot instead of downloading it: a register whose value matches is kept and takes its head from the snapshot, and only the values of the others are downloaded. Blob IDs are computed from the content, so a device can compute them for its own blobs and skip the downloads of those it holds.
4.  Before it pairs, each device pushes its last v1 changes to the v1 sync server, so that the first device receives them before the conversion. A change made on a device after the conversion started and before it paired is kept in its outbox, and pushed after the pairing.

A device that isn't updated stays on v1 and no longer receives changes from the others. It shows that the document was converted.

## Trusted servers

On a server in trusted mode, the server holds the keys of the document as a replica, except those of private subtrees. A desktop or mobile app pairs with it through a QR code or a short code shown in the web interface, as with any other device. With several users, each member pairs their own devices, and receives only what they can see. See <a class="reference-link" href="Multiple%20users.md">Multiple users</a>.

## What replaces the setup of v1

| v1 | Sync v2 |
| --- | --- |
| Setup from a server or a desktop, with a password | Pairing with a QR code or a short code |
| `documentSecret`, copied from the sync server | Keys for each device, and the keys of the document encrypted for it |
| Seeding the sync server (`sendSeedToSyncServer()`) | Creating the document on the relay |
| Initial sync of every entity change | Snapshot in parts, then the live changes |
| The database is ready after a full sync | The database is ready after the snapshot and the startup blobs |