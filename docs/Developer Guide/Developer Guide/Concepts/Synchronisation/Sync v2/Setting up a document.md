# Setting up a document
A document starts on one device, and other devices join it by pairing. This page describes the first device, the devices that join, and the conversion of a document that synchronizes with v1.

## Creating a document on a relay

Only somebody allowed to create documents can create one on a relay, or anybody who finds a relay could fill it.

*   **Cloudflare relay.** The template asks for a secret when it is deployed, which the relay stores as a secret of the Worker. Trilium asks for it once, to create the document.
*   **Trusted server.** The server is a replica itself. Its user creates the document in the web interface, and the server is the first device.

The first device then:

1.  Creates a random document ID, its own device keys, the name key of the document, the owner key, the recovery key, and the scope key of the scope `root`. It asks for a password if none is set, and offers to save the recovery key. See <a class="reference-link" href="Encryption%20and%20devices.md">Encryption and devices</a>.
2.  Registers the document and its public keys on the relay, as the first entry of the list of devices, signed with the owner key.
3.  Uploads the current state as the start of the log: the latest value of each register, encrypted as described in <a class="reference-link" href="Encryption%20and%20devices.md">Encryption and devices</a>. For a new, empty document, this is the hidden subtree and the synced options. It is uploaded as files, as described under _Large changes_ in <a class="reference-link" href="Transport.md">Transport</a>.
4.  Uploads the larger blobs in the background. The small ones are already in the values, see _Small blobs_ in <a class="reference-link" href="Transport.md">Transport</a>.

### Blobs of the first upload

An ordinary change is accepted only when all chunks that it names are stored. The first upload is an exception: it is accepted before its blobs, which the relay marks as pending for the first device. Otherwise, a document with gigabytes of attachments couldn't be used on another device until the upload finished. A device that asks for a pending blob waits for it, or gets it later, like the deferred blobs of v1.

## Adding a device

### Pairing

1.  On a device of the document, the user chooses to add a device. The device creates a single-use invitation on the relay, which expires after a few minutes.
2.  It shows a QR code with the address of the document on the relay, the secret of the invitation and its own public signing key. For a device without a camera, it shows a short pairing code instead, which allows one attempt.
3.  The new device creates its device keys, and sends the public ones to the existing device over the relay.
4.  The new device shows a confirmation code. The user types it on the existing device, together with the password. Somebody who only photographed the QR code can therefore not join.
5.  The existing device adds the new device to the list of devices, in an entry signed with the owner key, and encrypts the keys of the document for it.

The keys never pass through the relay in plain text, and aren't in the QR code either. The steps are explained in <a class="reference-link" href="Encryption%20and%20devices.md">Encryption and devices</a>.

### The first download

The new device must be empty: merging two documents that were created separately isn't possible, as in v1. The only exception is a device that holds an older state of the same document. See [Converting a v1 document](#converting-a-v1-document).

1.  It downloads a snapshot of each of its scopes over HTTP, which another device made. A snapshot is split into blocks, so that an interrupted download continues where it stopped. Without a snapshot, the device reads the stream from its start. See _A new device_ in <a class="reference-link" href="Compaction%20and%20erasure.md">Compaction and erasure</a>.
2.  It decrypts and writes the snapshot into its database, and sets its cursor to the sequence number of the snapshot. The head of each register is the sequence number of its own last write, which the snapshot holds next to the value. A snapshot at 342 can hold a title last written at 118, and the relay accepts an edit of that title only with 118 as its base.
3.  It downloads the larger blobs that are needed at startup, such as a long script or theme. The snapshot already holds all small blobs, which includes most notes. The database is then ready, and the interface opens.
4.  It connects over the WebSocket from its cursor, and receives the changes made since the snapshot.
5.  It downloads the other large blobs in the background, or when a note is opened, according to what the device keeps offline.

A download that stops, because the app was closed or the connection lost, continues at the next start. The database counts as ready only after step 3, which replaces `setDbAsInitialized()` and the long initial sync of v1.

```mermaid
sequenceDiagram
    participant E as Existing device
    participant R as Relay
    participant N as New device
    E->>R: Create an invitation
    E-->>N: QR code: relay, document, secret, signing key
    N->>E: Public keys, encrypted with the secret (over the relay)
    E->>N: Random number, signed (over the relay)
    N-->>E: The user types the confirmation code and the password
    E->>R: New device in the list
    E->>N: Keys, encrypted for the new device (over the relay)
    N->>E: Done (over the relay)
    N->>R: Download the snapshot
    N->>R: Download the blobs for startup
    Note over N: Ready
    N->>R: WebSocket from the cursor of the snapshot
```

## Converting a v1 document

A document that synchronizes with v1 converts in three steps: v1 stops for all devices at the same point, one device uploads the document, and the other devices pair and compare what they hold.

Two kinds of edits must not be lost: those that the first device hasn't received yet, and those that another device hasn't pushed yet.

### Closing v1

The sync server needs a version of Trilium with Sync v2. The user starts the conversion on a device that holds the content of all blobs, which becomes the first device.

1.  The first device makes a backup, and synchronizes with v1 until nothing is left to pull or push and the content hashes match.
2.  It asks the sync server to close v1, and names the last change ID that it pulled. The server closes v1 only if it has no newer change. Otherwise, the first device synchronizes again.
3.  From then on, the server refuses every v1 login with a message that the document was converted. A device with an older version of Trilium shows it as a sync error.

After this point, every change is either in the data of the first device, or still waits on the device that made it. No change can reach a server from which nobody reads it any more. A refused device loses nothing, as v1 keeps what wasn't pushed.

If the server is the first device, as in trusted mode, it closes v1 by itself.

The first device then creates the document on the relay and uploads its state, as above. Until the upload ends, the user can cancel the conversion, and the server opens v1 again.

### The conversion record

As the last change of its first upload, the first device stores a record that tells the other devices which of their data is old:

*   The `documentId` of the v1 document. A device with another one can't pair in this way.
*   The instance ID of the sync server.
*   For each entity, the ID of its last change on the server. This includes the entities that were erased in v1.

The record is encrypted like any other value, and is small: one number for each entity. With it, the other devices don't need the v1 server, which can be switched off after the conversion.

The position of the record in the log separates the two versions: every write up to it comes from v1, and every later one was made in v2. Edits that the user makes on the first device during the upload therefore wait in the outbox until the record is accepted.

### Comparing the data

A device that pairs already holds the data. It makes a backup, downloads the snapshot and the record, and answers two questions for each entity:

*   **Did this device change it?** v1 knows the changes that wait for a push: those after `lastSyncedPush` that don't come from the server, as in `pushChanges()`.
*   **Did somebody else change it?** They did in one of these cases:
    *   **In v1**, if its change ID in the record is higher than the `lastSyncedPull` of this device.
    *   **In v2**, if the head of the register in the snapshot is later than the record. This is answered for each register, not for the whole entity.

The second case matters for a device that pairs late. Without it, an old edit would be pushed with the newest head as its base, although the device never saw that value. The relay would accept it, and it would replace the newer edit without a conflict.

Registers with the same value on both sides take their head from the snapshot, and nothing else happens. This is almost always the case. For the others, the answers decide:

| Changed here | Changed elsewhere | What happens to a register that differs |
| --- | --- | --- |
| No | Yes | The device takes the value of the document. |
| Yes | No | The device keeps its value and adds it to the outbox, based on the head in the snapshot. The relay accepts it like any other edit. |
| Yes | Yes | This is a conflict. |
| No | No | The two databases already differed in v1, without either of them knowing. This is treated as a conflict too. |

An entity that only one side holds follows the same answers:

| The entity | Changed here | What happens |
| --- | --- | --- |
| Exists only in the document | No | It is new, and the device downloads it. |
| Exists only on the device, and isn't in the record | Yes | It is new, and the device adds it to the outbox. |
| Exists only on the device, and is in the record | Yes | It was erased elsewhere. This is a dependency conflict. |
| Exists only on the device | No | It was erased elsewhere, and the device erases it. |

*   **A conflict has no base.** v1 doesn't keep the value that both edits started from, or which field of an entity changed. The device therefore can't merge. The value of the document stays, and a title or content of the device becomes a revision marked as a conflict. A note that one side deleted and the other edited is a dependency conflict. See <a class="reference-link" href="Conflicts%20and%20merges.md">Conflicts and merges</a>.
*   **The user gets one notification** with the number of notes that have a conflict, not one for each.
*   **Blobs are compared by their local ID**, which the value of `content` holds, and which is the same on every device. A device skips the downloads of the blobs it holds.
*   **The title of a protected note is compared decrypted**, as v1 encrypts it again at each save. If it differs, the device needs the protected session to decide, and keeps its own title until then.
*   **The result is written in one transaction**: the values, the heads and the outbox. If the app stops before that, the device starts the comparison again, and the user can keep writing until then.

### An example

The laptop was offline for a week, while the desktop converted the document:

| Note | On the laptop | In the document | Result |
| --- | --- | --- | --- |
| _Groceries_ | Edited offline | Unchanged | The edit of the laptop is pushed. |
| _Recipes_ | Unchanged | Edited on the phone before the conversion | The laptop takes the edit of the phone. |
| _Holiday_ | Edited offline | Edited on the phone before the conversion | The content of the phone stays. The content of the laptop becomes a revision marked as a conflict. |
| _Ideas_ | Created offline | Missing | The note is pushed as a new one. |
| _Budget_ | Edited offline | Edited on the phone after the conversion | The same as for _Holiday_, as the head of the content is later than the record. |

With a comparison of values alone, the laptop would see that _Groceries_ and _Recipes_ differ, but not which side is newer. Taking the value of the document would lose the edit of _Groceries_.

### Devices that are left

A device that isn't updated can't synchronize any more, but keeps its changes. It can be updated and paired at any time, even months later, and then compares its data in the same way.

### A document whose relay was lost

A document that is created again on a new relay uses the same comparison. Its devices know more than those of v1: the record holds the old log ID and the head of each register, and each device has its own heads and an outbox with base values. Conflicts can therefore be merged. See <a class="reference-link" href="Backups%20and%20restores.md">Backups and restores</a>.

## Trusted servers

On a server in trusted mode, the server holds the keys of the document as a replica, except those of private subtrees. A desktop or mobile app pairs with it through a QR code or a pairing code shown in the web interface, as with any other device, and the user types the confirmation code there. The login to the server takes the place of the owner key. See _In trusted mode_ in <a class="reference-link" href="Encryption%20and%20devices.md">Encryption and devices</a>. With several users, each member pairs their own devices, and receives only what they can see. See <a class="reference-link" href="Multiple%20users.md">Multiple users</a>.

## What replaces the setup of v1

| v1 | Sync v2 |
| --- | --- |
| Setup from a server or a desktop, with a password | Pairing with a QR code or a pairing code. The confirmation code and the password are typed on a device that is already paired. |
| `documentSecret`, copied from the sync server | Keys for each device, and the keys of the document encrypted for it |
| Seeding the sync server (`sendSeedToSyncServer()`) | Creating the document on the relay |
| Initial sync of every entity change | Snapshot in parts, then the live changes |
| The database is ready after a full sync | The database is ready after the snapshot and the startup blobs |