# Checks
Sync v2 doesn't need checks to make devices agree, as all of them apply the same changes in the same order. Checks exist to find what should never happen: a relay that shows different logs to different devices, a bug, or a damaged database.

These are two different questions, and one hash can't answer both:

|  | Log hash | State hash |
| --- | --- | --- |
| Question | Did two devices receive the same changes, in the same order? | Do two devices hold the same data? |
| Computed from | The accepted changes of a scope, one after the other | The current value of each register of a scope |
| Finds | A relay that forked its log, or lost a part of it | A change that was skipped or applied out of order, and a snapshot that isn't complete |
| Doesn't find | A change that arrived and was skipped | A fork that hasn't changed any value yet |

Before these, a device checks each change that it receives, so that the relay can't give it an old change as a new one. A last check, on each device alone, compares the database with the registers. It finds values that were written wrongly, changes that never reached the outbox, and damaged data.

## Checking each change

The signature of a change proves who made it, but not when the relay accepted it. The relay gives the sequence number, so the device that made the change can't sign it. A relay could therefore send an old title again with a new number. The log hash wouldn't find this, as all devices would receive the same.

Before a device applies a change, it checks that the relay was right to accept it:

1.  **The signature** is valid, and comes from a device in the list of devices.
2.  **The log** that the change names is the current one, or the one that was current at this position. Its sequence number is later than its `seen`.
3.  **The `counter`** is higher than that of the last change that it received from the same device in the same scope.
4.  **The base** of each register that the change writes is the head that the device has for it. A base that names a change by its `clientChangeId` must be the change that wrote this head. Only the first write to a register whose head was reset after a restore of the relay isn't checked in this way. See <a class="reference-link" href="Backups%20and%20restores.md">Backups and restores</a>.
5.  **The base** of each register that the change only reads is also the head, if the device holds the register. The target of a relation can be in a scope that the writer holds, but this device doesn't.

For its own changes, which the stream only names, the device checks that the change is still in its outbox, and uses its own copy for the other checks. An accepted change stays there until the stream names it, and the sequence number in the stream must be that of the acceptance. See _The cursor_ in <a class="reference-link" href="Transport.md">Transport</a>.

Writes up to the head that the device already has are skipped, not checked. This happens with a part of the stream that arrives twice, and after a restore.

### Wrong names

After it has decrypted a value, the device computes the register key from the name that is encrypted with it. It also checks that the home in the name is the right one for the entity, and that it doesn't already hold an entity with the same ID in another home. An option under a note of a shared scope fails this, for example.

The relay can't check this in blind mode, so such a write is the fault of the device that signed it, not of the relay. If the devices stopped as they do for the checks above, a person with one shared scope could stop all devices that hold it. The device therefore records the head, doesn't apply the value, continues, and tells the user which device wrote it.

### Keys that don't open

A device can receive a change whose change key doesn't open, doesn't match its hash in the signed part, or doesn't open the segment. It first tries the keys for the other scopes that it holds. If none works, it treats the values like a wrong name: it records the heads, doesn't apply the values, continues, and tells the user. The registers are read-only until a later write replaces them, as described in <a class="reference-link" href="Compatibility%20between%20versions.md">Compatibility between versions</a>.

*   **The relay can't check this**, as it can't open the key. A writer that doesn't hold the scope can't check it either, after it encrypted the key.
*   **The device can't tell who is at fault**, as the signature doesn't cover the encrypted keys. Either the writer or the relay can have sent a wrong one. The message names both.
*   **Nobody gains anything from it.** A writer could also have replaced the value, and a relay could have withheld it.

### Why the base and the counter

*   **The base** finds an old change of a register that was written since: a title based on 100 can't follow one at 118. It also finds a relay that accepted two conflicting changes, because of a bug or on purpose.
*   **The counter** finds the rest. After an entity was erased, the devices have no head for its registers and keep no tombstone. Its creation, with a base of 0, would pass the check of the base and bring the entity back.

The device keeps the counter for each other device and scope, as the scopes have separate cursors. For the heads, it keeps the `deviceId` and the `clientChangeId` of the last write in its table of registers.

### The counters of a new device

A new device has received no change yet, so it knows no counter. The snapshot can't tell it either, as the relay could name lower ones. The relay could then send it the creation of an erased note again, until each device has made another change.

The device that invites it therefore sends the last counter of every device in each scope, also of revoked ones, with its two hashes. Its signature covers all of them, and the sequence number at which it had them. How the new device uses them depends on its snapshot:

| The snapshot is | What the new device does |
| --- | --- |
| As new as the values of the inviter, or newer | It starts with these counters. |
| Older | It first receives the changes up to the sequence number of the inviter. Their counters aren't higher than those of the inviter, so it can't compare them yet. At this number, its log hash, its state hash and the last counters it has seen must match the signed values. It then takes over the counters, and is ready. |

Other devices that start from a snapshot have no inviter:

*   **A stale device** keeps the counters that it had, as they never go back.
*   **A device that subscribes to another scope, or was added with the recovery key**, starts without counters for it.

In these cases, the relay can send an old creation again that the device can't recognize. The other devices refuse it, so the relay can send it only to this one, and its log is then a fork. The log hash in the next change of another device reveals it.

### What this doesn't check

*   **A deletion of a note that another device edited.** The relay rejects it because of the last read, which the devices don't keep. A relay in bad faith could accept it. The note can still be restored from _Recent changes_.
*   **Values from a snapshot.** They come without the signatures of their authors, so the device trusts the one that made the snapshot. See [A device that starts from a snapshot](#a-device-that-starts-from-a-snapshot).
*   **Values from a note that moves into a scope.** They are old changes by nature. The state hash covers them, as soon as a change from another device arrives.
*   **A value that is withheld.** The relay can claim that compaction dropped it. If no later write brought a value when the device has reached the end of the stream, the device reports it.

## The log hash

Each scope has a chain of hashes. Each accepted change adds one. An erasure is a change too:

```
logHash(n) = hash( logHash(n - 1), seq, hash of the signed part of the change )
```

*   **One chain for each scope**, as a device can only compute the hash of changes that it receives. A change in several scopes is added to the chain of each.
*   **The ID of the log is part of it.** A new log, which starts when the relay is restored, adds its ID to each chain.
*   **The sequence number is part of it**, so the relay can't number the changes differently for two devices.
*   **The signed part holds the hash of each segment**, not the segments. Compaction can therefore drop old segments without changing the chain.
*   **For its own changes**, which the stream only names, a device uses the hash of what it sent. It keeps this hash until the stream confirms the change.
*   **A new device** can't compute the chain of changes from before its snapshot. The snapshot holds the log hash at its sequence number, and the device continues from there. The device that invites it also sends it both of its hashes and the [counters](#the-counters-of-a-new-device), signed, together with the keys. The new device compares them at the first sequence number that both have reached, so a relay can't give it an old snapshot.

The relay computes the chains too, to give new devices their first value.

## The state hash

The state hash of a scope is the sum, modulo 2^256, of one number for each of its registers that holds a value:

```
HMAC( key, [ registerKey, seq, deviceId and clientChangeId of the last write, value ] )
```

The key is made from the name key, so all devices have it, and the relay doesn't.

*   **It is updated, not computed again.** A write subtracts the number of the old value and adds that of the new one, and an erasure subtracts it. The cost doesn't grow with the document, unlike `getEntityHashes()` in v1, which reads and sorts all of `entity_changes`.
*   **It doesn't depend on the history.** A device that started from a snapshot has the same state hash as one that applied every change since the beginning.
*   **It is made from the value, not from the encrypted segment.** A snapshot holds values without their segments. A hash of the segments would say nothing about them, and a snapshot with altered values would pass the check.
*   **It uses the value as it was decrypted**, before anything is applied. All devices therefore have the same hash, even if an older version of Trilium can't apply a register yet, or a blob wasn't downloaded. A register whose value the device can't read counts as one without a value.
*   **Only accepted values count.** For a register with a write in the outbox, the device uses the accepted value.
*   **It needs a key.** The relay could otherwise test guesses of short titles with it.
*   **The time of the write isn't part of it**, nor is the oldest version that can read the value. In a snapshot, only the signature of its author covers these.
*   **It is only complete if the device has all values.** Compaction drops values that were replaced, so a device that catches up can lack some of them in the middle of the stream. It compares again once the later writes have brought the values.

The sum protects against bugs and damage, not against a device that lies about its own state.

### A device that starts from a snapshot

The device checks a snapshot in three ways:

*   **The snapshot itself.** It is signed by a device in the list that wasn't revoked, each block has the hash in the signed record, and each name fits its register key. After the last block, the state hash must be the one in the record. This finds a snapshot that isn't complete.
*   **The device that invited it** sends its own state hash and its sequence number together with the keys. The new device compares them at the same number, and stops if they differ. If the snapshot is newer than that number, there is nothing to compare.
*   **Every later change** holds the state hash of its author, like for any other device.

This leaves one case. If the same device made the snapshot and the invitation, or if there was no invitation, a wrong value is found only with the first change of another device. A device that can make a snapshot can also write to all registers of the scope, so it gains little: it could write the same value as a change. It could however claim that another device wrote it. With several users, a snapshot is therefore accepted only from a server in trusted mode, or from a device of the user who owns the scope.

## Comparing

Each change carries both hashes of its scopes, as the device had them at `seen`, and the signature covers them:

```
checks: { scopeId → { log, state } }
```

A device that receives the change compares them with its own hashes at the same sequence number. For this, it keeps both hashes of each sequence number of the last 90 days, about 70 bytes each.

*   **No message only for checks.** Every change checks the devices against each other, for about 64 bytes in each scope.
*   **The relay can't forge a match**, as the hashes are signed by the device that computed them. To hide a fork, it would have to keep the devices apart forever: the first change that crosses from one side to the other reveals it.
*   **A device that only reads** compares the hashes of the others, but the others can't check it, as it sends no changes.
*   **A device older than the 90 days**, or one that started later, has no hash for that sequence number, and skips the comparison.

When a device connects, it also sends its cursor with its log hash. A relay that has another hash for this sequence number, or doesn't know the number, has lost a part of its log, for example because it was restored from a backup. It then starts a new log, and the device brings back what was lost. See <a class="reference-link" href="Backups%20and%20restores.md">Backups and restores</a>.

The stored hashes also show how far the device and the relay had the same log. The hashes after that point are deleted, as they belong to the part that was lost.

## The local check

Each device keeps a table with the head, the change that wrote it, the hash of the encrypted segment and the hash of the decrypted value of each register. In the background, from time to time and with the consistency checks, it reads the rows of the entities and compares them with this table. Registers with a write in the outbox, those that need a newer version of Trilium, and those that the device migrated without the right to push them, are left out. So is `extractedText`, as several registers can share one column. See _Extracted text_ in <a class="reference-link" href="Changes%20and%20registers.md">Changes and registers</a>.

A difference has one of these causes:

*   **A change that didn't reach the outbox**, because another program wrote to the database, Trilium ran without Sync v2, or a row was deleted without an erasure. Trilium's own SQL is found by triggers. See _Finding what was written_ in <a class="reference-link" href="Changes%20and%20registers.md">Changes and registers</a>.
*   **A value that was written wrongly**, because of a bug in the code that applies changes.
*   **Damaged data.**

The table names the exact register, so there is no need to compare sectors, as in v1. Development builds and tests treat a difference as an error.

For `content`, only the blob ID is compared, as the rows of the entities don't hold the chunks on the relay. Blobs that the device has downloaded are checked by this ID, which is a hash of the content. This needs the protected session for the blobs of protected notes.

## When a check fails

| What differs | Meaning | What happens |
| --- | --- | --- |
| [A change](#checking-each-change) | The relay accepted a change that it should have rejected, or sent an old one again. | The device first runs the local check, to rule out a damaged table of registers. If the table is right, it doesn't apply the change, stops at this position, and tells the user. Local edits stay in the outbox. |
| [The name of a register](#wrong-names) and its key | The device that wrote it has a bug, or acts in bad faith. | The device doesn't apply the value, continues, and tells the user which device wrote it. |
| [The key of a change](#keys-that-dont-open) | The writer or the relay sent a wrong key. | The device doesn't apply the values, continues, and tells the user. |
| The log hash of another device, in the same log | The relay showed different logs. | The device stops pushing and applying, and tells the user. Neither device can know which log is right. |
| The log hash of the relay, when a device connects | The relay lost a part of its log. | The relay starts a new log, and the device brings back what was lost. See <a class="reference-link" href="Backups%20and%20restores.md">Backups and restores</a>. |
| The state hash, with the same log hash | One of the two devices applied something wrongly, or its snapshot wasn't complete. | Both devices run the local check, and compare the heads of their registers with those of the relay. |
| The database and the table of registers | See [The local check](#the-local-check). | The device tells the user which notes are affected, and offers to keep the local version, which pushes it as a change, or to take the accepted one. |

*   **The relay has the accepted values**, each signed by the device that wrote it. A device that is wrong downloads only the registers that differ, so no device has to trust another, or send its data again.
*   **A repair runs once.** If the same register differs again, the device only reports it. A repeated difference is a bug, and repairing it in a loop, as v1 can, hides it.
*   **Nothing is replaced silently.** A local value that differs could be an edit that wasn't recorded, so the user decides.