# Backups and restores
A backup can bring back an old relay, an old device or an old document. These are three different cases:

| Case | What the user wants | What happens |
| --- | --- | --- |
| [The relay is restored](#a-restored-relay) | To synchronize again after a disk failure | The devices bring back what the relay lost. |
| [A device is restored or copied](#a-restored-or-copied-device) | To use the device again | It gets a new device ID, and receives what it missed. |
| [The document returns to a backup](#returning-to-a-backup) | To undo changes on all devices | One device writes the old values as new changes. |

A restored relay therefore never decides what the document contains. Only a change can undo a change.

## A restored relay

A relay that went back gives sequence numbers a second time. Without a way to notice this, a device at 500 would miss the new changes 451 to 500, as it believes that it has them.

### The ID of the log

Each log has a random ID. A relay that went back closes its log and starts a new one, which continues its data and its numbers:

| Log | Follows |
| --- | --- |
| `L1` | Nothing, as it is the first one |
| `L2` | `L1`, from 450 |

A cursor is therefore a log ID and a sequence number. Each change also names the log that its base and its `seen` belong to, so a push that was sent before the restore is refused, and sent again for the new log. Up to the point where the new log starts, the numbers mean the same in both, so the heads that a device keeps need no log ID. Later heads belong to the lost part, and are [reset](#resetting-the-heads).

The ID of the new log is added to the chain of each log hash. See <a class="reference-link" href="Checks.md">Checks</a>.

### Noticing the restore

*   **A backup restored by Trilium** starts a new log at once.
*   **A database file copied by hand, or a host that went back to an older state**, isn't noticed by the relay itself. When a device connects, the relay compares the cursor and the log hash of the device with its own. If it doesn't know the number in its current log, or has another hash for it, it starts a new log at its current end.

In the second case, the relay can have accepted changes in the old log after the restore. The log hash tells them apart from the lost ones with the same numbers.

### The last common point

The device and the relay look for the last sequence number at which both have the same log hash. The hashes are the same before this point and differ after it, so a binary search finds it in a few steps. A device keeps its hashes for 90 days, and the relay keeps them until all active devices have passed them. The cursors in the backup are older too, so the relay still has the hashes that the devices need.

If there is no common point, for example because the device wasn't connected for more than 90 days, the device continues as a stale device. See <a class="reference-link" href="Compaction%20and%20erasure.md">Compaction and erasure</a>.

### Bringing back what was lost

The device moves its cursor back to the common point, and downloads the register keys of its scopes with their heads and the hashes of their segments on the relay. It compares them with its own table of registers:

| The register | What the device does |
| --- | --- |
| Has the same head on both sides, up to the common point | Nothing. This is almost always the case. |
| Has a head after the common point on the device | The relay lost a write. The device adds its value to the outbox, and resets the head. |
| Exists only on the relay, up to the common point | The device had erased it, as it had applied everything up to this point. It erases the entity again, unless it was edited after the restore. |
| Was written on the relay after the common point | The device receives this write with the stream. If the relay also lost a write of this register, both rows apply. |

For a lost write, the device also downloads the value of the relay, which is the base value for a merge. The database isn't changed, so the user keeps seeing the newest version during the whole procedure.

The lost values are now changes that wait in the outbox, as if the device had been offline when it made them. Everything after that follows the usual rules:

*   **If nobody wrote the register after the restore**, the change is accepted.
*   **If another device wrote it after the restore**, this is a conflict, and is resolved as one. The relay can have dropped the value that both started from. Without it, a merge isn't possible, and the lost value becomes a revision marked as a conflict.
*   **Changes that already waited in the outbox** are still based on the same values. If such a change is based on a lost write, it now names the change that brings this write back. A change that was already sent is signed again for the new log, with a new `counter`, as another device can have received it in the lost part. This includes a change that was accepted in the lost part, but that the stream hadn't brought yet: it waits for an answer again.

The changes are sent in this order:

1.  The list of devices and the newest keys of the scopes. See [Devices and keys](#devices-and-keys) below.
2.  The notes that were created, deleted or moved, with their branches and the `tree` register, in one change. Another device therefore never sees half of a move.
3.  The other values, in one change for each note.

The device then tells the user: _The sync server was restored from an older state. 38 changes were brought back from this device._ It asks nothing, as this loses nothing.

### Resetting the heads

A head from the lost part must not stay in the table of registers. A device with a title at 490 would skip a new write at 451, as it skips every write that isn't later than its head. See _Deliveries of the stream_ in <a class="reference-link" href="Transport.md">Transport</a>.

In the same transaction that fills the outbox and moves the cursor back, the device replaces each head after the common point. The old position goes into `recovers`, described below. The new head depends on the relay:

| The head on the relay | The head on the device | The base of the lost value |
| --- | --- | --- |
| Up to the common point | The head of the relay, with the hash of its segment | The same head |
| The register doesn't exist there | None | 0 |
| After the common point | Unknown, until the stream brings the first write | None, as this is a conflict |

*   **The device doesn't take a head from after the common point.** It would skip this write in the stream, and push the lost value as if it had seen the new one. The newer edit would be replaced without a conflict.
*   **The first write to a register with an unknown head** sets it. The device can't check the base of this write, but still makes all other checks.
*   **Nothing is pushed until the stream has reached the end of the log**, as after any connection. By then, each register has a head again.
*   **The hashes go back too.** The log hash continues from the one that the device stored for the common point. The state hash is computed again from the table of registers at the end of the stream, and isn't compared before that.

### Several devices bring back the same change

Most lost changes are on more than one device, and these devices can have stopped at different points. A change that brings back lost writes therefore names where they came from:

```
recovers: { registerKey → { log, seq } }
```

If a device finds that the head on the relay is such a write, it compares the position with that of its own value, and not the values:

*   **The same position:** it is the same write. The device takes the new head, and pushes nothing.
*   **The device has a later one in the same log:** its value replaced the other one before the restore. The device pushes it. This isn't a conflict.
*   **The device has an earlier one in the same log:** its value was already replaced, and is dropped.

The old order is therefore restored, no matter which device connects first. Any other write, or a position from a part of the log that the device doesn't share, follows the usual rules.

### Devices and keys

The relay also lost what happened to devices and keys after the backup:

*   **A device that was paired after the backup** is unknown to the relay. Its entry in the list of devices is signed with the owner key, so it can present the entry itself, and the relay accepts it. If the owner key was replaced after the backup, the device also presents the entries that lead to the new one.
*   **A device that was revoked after the backup** can connect again, until a device that knows of the revocation brings it back. This is why the list of devices comes first. The user who restores a relay is asked to check the list.
*   **A newer generation of a scope key** is known to the devices that received it. They encrypt it again for each remaining device. A device never encrypts a change with an older generation than the newest one it knows, even if the relay names an older one.

### Blobs

Small blobs are restored with the values that hold them. The chunks of the larger ones aren't always restored with the database. On the <a class="reference-link" href="Cloudflare%20relay.md">Cloudflare relay</a>, they are in R2, which doesn't go back with the Durable Object. A chunk that the restored state needs can therefore have been deleted after the backup.

After a restore, the relay compares the chunks that its segments name with those that it stores, and lists the missing ones. A device that holds such a blob uploads the chunk again with the same ID and the same chunk key, which it takes from the value of `content`. No new change is needed, and the device that downloads it verifies its hash. Until then, the blob is pending, as in the first upload of a document. See <a class="reference-link" href="Setting%20up%20a%20document.md">Setting up a document</a>.

For the values that they bring back, devices first upload the blobs, as for any change.

### Forwarded notifications

A server in trusted mode also forwards notifications by email or to a webhook. Its table of deliveries, `notification_deliveries`, is never synchronized, so after a restore no device can tell it what it has already sent. As in v1, it therefore pauses the forwarding, and the user chooses in the notification settings whether to send or to skip what is due.

| v1 pauses when | Sync v2 pauses when |
| --- | --- |
| A device logs in with a `pullCursor` above the newest entity change (`rollback`) | The server starts a new log because of the cursor or the log hash of a device. This also finds a server that has already accepted new changes after the restore, whose numbers are as high as before. |
| The database is behind the mark in the delivery record, a file outside the database (`restore`) | The same. The mark is the ID of the log with the last sequence number and its log hash. |
| The delivery record is missing (`move`) | The same |

*   **The pause is stored before the device gets its answer**, so the marks and notifications that it brings back can't trigger a delivery.
*   **Each new log pauses once.** A device that connects later with the old log isn't a new sign of a restore, as the server knows where this log ended. The 48 hours in which v1 ignores the confirmed cursor aren't needed.
*   **The user should wait for the other devices** before sending what is due. They bring back which notifications were seen or dismissed, and which channels were disabled. The settings show which devices haven't connected since the restore.
*   **Until the first device connects, the server can't notice** that its whole data directory went back, as the delivery record went back too. It can send a notification twice in this time, as in v1.
*   **A blind relay forwards nothing**, so its restore pauses nothing. The devices still have their own data.

A device that forwards notifications itself does the same when it is [restored or copied](#a-restored-or-copied-device), and gets a new ID.

### What can't be brought back

*   **Which notifications were already forwarded.** See [Forwarded notifications](#forwarded-notifications).
*   **A change that no device received**, except the one that made it, if that device never returns.
*   **A change in a scope that no remaining device can write.** A device that can only read the scope takes the value of the relay, and keeps the lost content of a note as a copy. See _Changes that aren't allowed_ in <a class="reference-link" href="Conflicts%20and%20merges.md">Conflicts and merges</a>.
*   **The author.** The change is signed by the device that brings it back.

### A relay without a backup

If the relay is lost completely, a device creates the document again on a new relay, and the other devices pair with it and compare their data. This is the same procedure as for a v1 document, described in <a class="reference-link" href="Setting%20up%20a%20document.md">Setting up a document</a>.

## A restored or copied device

A backup of a device also holds its device ID, its cursor and its outbox. If the device continued with this ID, it would miss data: the stream names the device's own changes without their values, as the device is expected to have them. After a restore, it no longer has those that it made after the backup. Two copies with the same ID would miss each other's changes in the same way.

### Noticing it

The relay counts the connections of each device. At each connection, it sends the device the next number, together with a random value. The device stores both in its database, and shows them when it connects again:

| The device shows | Meaning |
| --- | --- |
| The last number, with the right value | The device continues. |
| The number before it | The same, if the device never confirmed that it stored the last one. Otherwise, it was restored or copied. |
| An older number, or a wrong value | The device was restored or copied. |
| A later number | The relay went back, not the device. See [A restored relay](#a-restored-relay). |

If a data directory was copied and both copies are in use, the first one to connect keeps the ID, and the other one gets a new one. It doesn't matter which of them is the original.

### Getting a new ID

1.  The device creates a new device ID and new device keys, and signs the new entry in the list of devices with its old key, without the password of the user. A device that was revoked can't do this, as the relay refuses it.
2.  The entry names the old device. The list shows the two together, as the old one can be a copy that is still in use. If it isn't, it becomes stale after 90 days, or the user removes it.
3.  The device continues from the cursor in the backup. As it has a new ID, the stream now holds its own earlier changes in full. If the relay has already collected markers after this cursor, the device starts from a snapshot, as a stale device does.
4.  If the stream names a change that is still in the outbox of the backup, by the old device ID and the `clientChangeId`, this change had been accepted. The device removes it from the outbox.
5.  The device pushes the other changes in its outbox, based on what they were based on. If a register changed since, this is a conflict like any other.

The user isn't asked, but gets a notification: _This device was restored from a backup or copied. It synchronizes as a new device._

A device pushes only its outbox, never the rows that it holds. Its old data therefore never looks like a new edit, and a note missing from the backup never looks like a deletion.

The backup doesn't hold the old key in a form that opens by itself. On the same machine, the keyring or the browser still has what opens it. On another one, the device can't sign the new entry, and must be paired again, unless `keyring.json` was copied too and can be opened there. See _Where a device keeps its keys_ in <a class="reference-link" href="Encryption%20and%20devices.md">Encryption and devices</a>.

## Returning to a backup

Restoring a backup on a device doesn't undo anything elsewhere: the device receives the newer changes again. The screen that restores a backup says this, and offers a separate action, _Return the document to this backup_, for a user who wants to undo changes on all devices.

It is an ordinary edit, made by one device that is up to date:

1.  The device makes a backup of the current state.
2.  It opens a copy of the chosen backup, and migrates the copy if it comes from an older version of Trilium.
3.  It compares the registers of both, and shows how many notes will change, return or be deleted.
4.  After the user confirms, it writes each value that differs as a new change, based on the current heads:

| In the backup and now | What is written |
| --- | --- |
| The value differs | The value of the backup. The current content of a note is saved as a revision. |
| The entity was created after the backup | Its deletion. It can be restored from _Recent changes_, together with the notes below it, as they get the same `deleteId`. |
| The entity was deleted after the backup | Its `existence`, and the values that differ |
| The entity was erased after the backup | The entity is created again, and its blobs are uploaded. |

*   **The relay doesn't go back.** The other devices receive these changes like any others, and no log is replaced.
*   **Edits made at the same time aren't lost.** A device that was offline finds a conflict when it returns, as with any other edit.
*   **It can be undone**, by returning to the backup of step 1.
*   **Devices, keys and the password stay as they are**, the owner key included. Otherwise, a revoked device or a deleted ETAPI token would work again. The registers of erased notifications stay too, so that old ones aren't shown again, and so do the records of notification channels, so that a disabled channel isn't enabled again. Forwarding isn't paused, as the server keeps its table of deliveries.
*   **Registers that need a newer version of Trilium stay as they are**, and the user is told how many.
*   **It covers only what the device can read and write**, so a device with some of the scopes returns only these to the backup.

## Example

Alice's relay is at 500, in the log `L1`. Her phone is at 500, and her desktop was closed at 480. The disk of the relay fails, and she restores a backup that ends at 450.

These writes are lost:

| Number | Write | On the desktop | On the phone |
| --- | --- | --- | --- |
| 470 | The title of a note, _Trip_ → _Trip to Rome_ | Yes | Yes |
| 490 | The same title, → _Trip to Rome in May_ | No | Yes |
| 495 | A new note, _Packing list_ | No | Yes |

1.  The relay starts the log `L2`, which follows `L1` from 450.
2.  The desktop connects with `L1` and 480. The last common point is 450. The relay has the title _Trip_ with the head 120, and the desktop has _Trip to Rome_ with the head 470. It pushes its title, based on 120, with `recovers: L1, 470`. It is accepted as 451.
3.  Alice edits the content of another note on the desktop, which is accepted as 452.
4.  The phone connects with `L1` and 500. The last common point is 450 again. The phone receives 451 and 452.
5.  The write 451 comes from `L1` and 470, and the title on the phone from `L1` and 490. The phone therefore pushes _Trip to Rome in May_, based on 451, without a conflict. It also pushes _Packing list_, based on 0.

If the phone had connected first, it would have pushed the title with `recovers: L1, 490`. The desktop would then have dropped its own, older title.

If Alice had changed the title to _Holiday_ on the desktop in step 3, the head would be a new edit without `recovers`. The phone would find an edit conflict: the note keeps _Holiday_, and _Trip to Rome in May_ becomes a revision.

## Why it works this way

*   **A new ID for a restored log is common practice.** Active Directory gives a restored domain controller a new `invocationID`. Without it, its partners [skip the changes with repeated numbers, and report no error](https://learn.microsoft.com/en-us/windows-server/identity/ad-ds/introduction-to-active-directory-domain-services-ad-ds-virtualization-level-100). Syncthing [needs a new index ID](https://docs.syncthing.net/specs/bep-v1.html) when an index is reset, and CouchDB looks for the [last session that both sides have in common](https://docs.couchdb.org/en/stable/replication/protocol.html).
*   **Bringing back changes needs no question.** v1 also does it on its own, with its content hashes. However, the newest date wins there, so an edit made after the restore can replace another without a conflict.
*   **Nobody has to choose a side.** With Anki or Joplin, the user picks the copy to keep, and changes that exist only in the other one are lost.
*   **Undoing is a change, not a state of the relay.** In v1, a server that was restored to undo something receives the newer changes again from the other devices, unless each of them is restored too. A change has no such problem, is checked for conflicts, and can be undone itself.