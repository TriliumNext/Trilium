# Compaction and erasure
Every register write holds the whole new value, so the current state of a document is the latest write of each register. The relay compacts its log with this rule, without reading anything.

## Compaction

The relay keeps, for each register key, only the segment of the latest accepted write. It drops the older ones, as a device that is behind also needs only the latest value.

The signed part of a change, without its segments, stays until the cursors of all active devices that receive the change have passed it. It is small, and has three uses:

*   **A device that is behind follows every step.** It records the new head even if the value was dropped, as the value of a later write comes further on in the stream. Without the step, the base of the later write wouldn't match the head on the device. See _Checking each change_ in <a class="reference-link" href="Checks.md">Checks</a>.
*   **The device computes the log hash** from it.
*   **The relay recognizes a change that is sent again**, by its `deviceId` and `clientChangeId`. See _Retries_ in <a class="reference-link" href="Transport.md">Transport</a>.

The signature of a change covers the hashes of its segments, so the segments that remain can still be verified.

A chunk of a blob is deleted once no segment names it, after the grace period described in <a class="reference-link" href="Transport.md">Transport</a>. The content that an edit replaced is therefore deleted with its segment, unless a revision names the same chunks.

Compaction happens for each scope, and needs no key. It goes on unchanged after a revocation, as stored segments aren't encrypted again. See <a class="reference-link" href="Encryption%20and%20devices.md">Encryption and devices</a>.

## A new device

A new device downloads a snapshot, and then follows the live changes from its sequence number. A snapshot holds the current value of every register of a scope after a given change.

### Why a device makes the snapshot

The relay could pack the encrypted segments that it has, but the new device would then have to open each one by itself. A device can decrypt them once, and pack the values together. These are the measurements with a database of 513,834 registers, in Node on a desktop, with the relay on the same computer:

|  | Downloaded | Time until the device has all values |
| --- | --- | --- |
| The stream from its start | 199 MB | 24.8 s |
| A snapshot made by a device | 41 MB | 8.5 s |

Making the snapshot took 5.2 s. Larger blobs aren't part of these numbers, as both ways only bring their chunk IDs and keys.

### What it consists of

*   **Blocks** of about 1 MB of values, which are compressed and encrypted together. Next to each value are its register key and name, the time and the version that were encrypted with it, and the change that wrote it: its sequence number, `deviceId` and `clientChangeId`. A block is stored as a chunk, like a part of a large blob, and is uploaded before the snapshot.
*   **A record**, signed by the device that made the snapshot. It names the log and the sequence number, the scope and the chunks. The keys of the blocks and the state hash are encrypted in it for the key of the scope.

There is one snapshot for each scope, and it never holds anything of another one. It isn't a backup, as it lacks the larger blobs, and the next one replaces it. The bytes are described in <a class="reference-link" href="Wire%20format.md">Wire format</a>.

### Who makes it, and when

A desktop or a server makes it ahead of time, so that no other device needs to be online when a new one joins. A phone doesn't, as it would upload the whole state.

*   **Only a device that is up to date** and can read every value makes a snapshot. One unreadable value would otherwise be missing on every new device.
*   **The log must have grown** by at least 100 changes and by a quarter since the last snapshot. A new device reads the rest from the stream.
*   **Each device waits a random time** before it asks the relay for the current snapshot, so that one usually makes it for all.
*   **Changes aren't held up.** The device reads its registers in small parts and uploads the blocks in the background. If a change replaces a value that wasn't read yet, the device remembers the old one until then. Later changes therefore aren't part of the snapshot.

The relay replaces the old snapshot only with one that isn't older, whose chunks it has. It counts a snapshot like a register that names chunks, so the old blocks are deleted after the grace period. Only the chunks of the current snapshot can be downloaded by other devices.

An erasure also needs a new snapshot, as the old one still holds the erased values. The blocks of the old one must then be deleted without the grace period. This isn't built yet.

### Loading it

1.  The device asks for the snapshot right after it has signed in, and checks the signature and the author.
2.  It downloads four blocks at once, and stores them in their order. Each block and the number of stored blocks are written in one transaction, so an interrupted download continues with the next block.
3.  It compares its state hash with that in the record, sets its cursor to the sequence number of the snapshot, and reads the stream from there.

If a newer snapshot replaced this one in the meantime, the device starts with the newer one. If the snapshot is damaged, has a newer format or comes from a revoked device, or if there is none, it reads the stream from its start.

Only an empty device loads a snapshot. Changes that it made before can wait in its outbox, as long as none was sent: the relay could have accepted one without the device knowing, and the stream would tell it.

## Deletions

Deleting a note writes "deleted" to its `existence` register, and to those of everything that is deleted with it. The note stays restorable on every device, as today, and its registers are live data. The value also holds the `deleteId`, which tells what to restore together. See _Deletions_ in <a class="reference-link" href="Changes%20and%20registers.md">Changes and registers</a>.

## Erasure

Erasing an entity, after `eraseEntitiesAfterTimeInSeconds` or by hand, is a change like any other, but with a list of entities instead of values. Once it is accepted, the relay drops every segment of the entity, and with them the chunks that no other segment names. Only a marker remains: the handle of the entity and the sequence number of the erasure, about 50 bytes. Erasing a note also erases its branches, attributes, revisions and attachments, each with a marker of its own.

### The change that erases

```
{
    deviceId, clientChangeId, counter, log, seen, scopes, checks, …
    base: { the existence register of each entity → seq },
    erases: [ entityHandle, … ],
    signature
}
```

It has no segments. The relay and the devices treat it as a write of every register in its base, so the usual rules protect it:

*   **The base holds the `existence` of each entity.** If another device restored the note in the meantime, this register was written, and the relay rejects the erasure.
*   **The last read must not be later than `seen`**, as for a deletion. If another device added something to the note, the erasure is rejected as well.
*   **An unused attachment** isn't deleted before it is erased. Its erasure therefore also has `scheduledErasure` in its base. If another device uses the attachment again, this register was written, and the attachment stays.
*   **It is signed and has a counter**, so a relay can't make up an erasure or send an old one again. See _Checking each change_ in <a class="reference-link" href="Checks.md">Checks</a>.

After a rejection, the device applies what it missed, and erases what is still due. The user isn't told.

The relay must know which registers belong to an entity, to drop their segments. Each register key starts with the handle of its entity. See _Register keys_ in <a class="reference-link" href="Changes%20and%20registers.md">Changes and registers</a>.

### Who erases

Each device that can write to the scopes of an entity checks from time to time what is due, as today. It no longer deletes the rows at once, but pushes the change, and deletes them when it is accepted:

*   **Only a device that is up to date** erases. See _When a device is up to date_ in <a class="reference-link" href="Transport.md">Transport</a>. A device that returns after a week first receives the erasures of the others, and usually finds nothing left to do.
*   **It waits a random time of up to an hour.** One device then usually erases for all. If two do it at the same time, the second is rejected and drops its change, as the entities are already gone.
*   **The time counts from the deletion**, but at the earliest from when this device received it. A device with a wrong clock could otherwise write a deletion dated years ago, which the others would erase at once.
*   **Erasing by hand**, such as _Erase deleted notes now_, pushes the same change at once. Offline, it waits in the outbox, and the rows stay until it is accepted.

Blobs on a device aren't erased with a change. Each device deletes the local blobs that nothing uses any more, which doesn't concern the others, as a blob isn't an entity in Sync v2.

In v1, the erasure of blobs isn't synchronized at all.

## Tombstones

A marker is the tombstone of Sync v2. Unlike those of v1, described in <a class="reference-link" href="../Entity%20change%20tombstones.md">Entity change tombstones</a>, it is collected.

### Why collection is safe

*   **Holding old data resurrects nothing.** A device pushes only the changes of its outbox, never the rows it holds. A change also has the `existence` of every entity it writes in its base, so an edit of an erased entity is rejected.
*   **The relay knows what each device has seen**, from the cursor of each device.
*   **A new device starts from a snapshot**, which holds only live data.
*   **No check compares tombstones.** The log hash is computed when a change is accepted, so dropping an old change doesn't alter it, and the state hash holds only live registers. See <a class="reference-link" href="Checks.md">Checks</a>.

### Collection

The relay drops a marker once the cursors of all active devices have passed it.

### Leases

A device that the relay hasn't seen for **90 days** is stale, and collection doesn't wait for it. Otherwise, a single lost phone would stop collection forever, as in v1. The list of paired devices shows a stale device, with a note that it downloads the document again when it returns.

### The horizon

The relay keeps a horizon: the highest sequence number whose markers it dropped. A push whose base has a sequence number below the horizon, for a register the relay doesn't know, comes from a stale device, and the relay rejects it as such. A base of 0 names a register that doesn't exist yet, so the relay still accepts the creation of an entity.

### Creating an erased entity again

Most IDs are random, and never return after an erasure. Some are fixed: the ID of a branch is made of its parent and its note, and built-in notes and options have the same ID on every device. Moving a note back to a parent that it left long ago therefore creates a branch whose marker the relay can still hold.

A device that applied the erasure no longer has a head for these registers, so its change has 0 in its base. The relay compares the marker with the `seen` of the change:

*   **The marker isn't later than `seen`.** The device knew about the erasure and creates the entity again. The relay accepts the change, and drops the marker.
*   **The marker is later than `seen`.** The device didn't know about it. The relay rejects the change, and the device pushes it again after it applied the erasure, if it still makes sense.

### A stale device returns

A stale device downloads a new snapshot, as in <a class="reference-link" href="Setting%20up%20a%20document.md">Setting up a document</a>, and replaces its data with it. It first sends the changes that it had already sent before, as a snapshot doesn't name its own changes: the relay still recognizes those that it accepted, because the cursor of the device never passed them. The other changes in its outbox are then merged against the snapshot, like changes after any rejection. An edit of an entity erased in the meantime becomes a revision marked as a conflict, or a question to restore the entity. Nothing is lost without the user knowing, and nothing erased comes back by itself.

A relay that was restored from a backup holds entities again that were erased after it. The devices erase them again. See <a class="reference-link" href="Backups%20and%20restores.md">Backups and restores</a>.

### On the devices

A device deletes the rows of an erased entity, and keeps no tombstone. Stale writes are rejected by the relay, so a local database doesn't grow with deletions.

### Features that rely on tombstones

A feature that needs to remember that something was removed stores it as live data, not as a tombstone. v1 notifications read the tombstones of erased generations in `classifyRaise()`, so that a dismissed notification isn't raised again. In Sync v2, each notification ID has a register with its newest erased generations.

*   **Every erasure of the newest generation writes it**, not only a dismissal. `trimHistory()` erases the oldest notifications above the limit of 200, and `runHousekeeping()` those of deleted notes. A producer that raises the same event again, such as a reminder on a device that was off, must not bring them back either.
*   **It is written in the same change as the erasure.** The generation and its marks are erased, and the register stays.
*   **A generation that was replaced needs no entry**, as the newer one already blocks it. Once the newer one is erased, the register holds it.
*   **Trimming follows the rules of [Who erases](#who-erases).** A device that raises a notification offline can hold more than 200 until it is connected.
*   **The register is never collected**, like the tombstones of notifications in v1. There is one for each notification ID, not one for each generation.

Conflicts are described under _Reminders and notifications_ in <a class="reference-link" href="Conflicts%20and%20merges.md">Conflicts and merges</a>.

### Converting a v1 document

The first device first turns the tombstones of notifications into live data. For each notification ID, it writes the newest erased generations to the register described above. Without this step, a producer could raise a dismissed notification again. The first 12 characters of a `notificationId` are a hash of the ID and the rest is the time of the generation, so the tombstones hold all that is needed, and the register is named by that hash. A generation dated ahead of the clock is left out, as `classifyRaise()` ignores it and it would only take the place of a valid one.

The first upload then holds only live data, so converting a document drops all the tombstones of v1. A database with 165,000 entity changes for 12,000 live entities starts Sync v2 with about 12,000, and one register for each notification ID with an erased generation.