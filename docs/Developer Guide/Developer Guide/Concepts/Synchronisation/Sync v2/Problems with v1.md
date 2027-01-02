# Problems with v1
The current protocol, described in <a class="reference-link" href="../../Synchronisation.md">Synchronisation</a>, has the problems on this page. Most of them come from one decision: every device settles conflicts by itself, with the dates of its own clock, one row at a time.

## Conflicts lose edits

`updateNormalEntity()` and `isIncomingChangeTaken()` in `sync_update.ts` keep the change with the later `utcDateChanged` and drop the other.

*   **Concurrent edits of a note lose one of them.** The content of a note is one blob. If two devices edit the same note between two synchronizations, one version disappears, unless a revision happened to save it. The user isn't told.
*   **Rows are the unit.** A note is one row, so a new title on one device and a new type on another lose one of the two. The same applies to attributes and branches. Only `mergeServiceLabels()` merges, and only the labels of reminders.
*   **The clock decides.** The sync server accepts clocks that differ by up to five minutes (`login.ts`). Within that window, a device whose clock is behind loses every close conflict. `clampDate()` only handles clocks that are ahead.
*   **Each device decides with its own clock.** Incoming dates are clamped to the clock of the receiver, so two devices can pick different winners, and their data differs.

## The repairs are symptoms

Much of `sync.ts` exists to find devices that differ after the fact: the content check, the re-queued sectors, `MAX_SECTOR_RESYNC_ATTEMPTS`, `MAX_SECTOR_REPAIRS` with its detection of sync loops, and `MAX_SYNC_ROUNDS`. The limits stop endless syncing, but they don't make the data agree. The user gets a notification about a content hash mismatch, and has to run a consistency check or a full sync.

## The order of notes has no conflict handling

`updateNoteReordering()` writes the absolute `notePosition` of all children of a parent, without comparing dates. The last reordering that arrives wins, even an older one, and a reordering sent before a child was added can scatter the positions.

## The content check is coarse and expensive

*   A sector is the first character of an entity ID, so each entity kind has about 62 sectors. A single entity that differs sends about a 62nd of all entities of its kind again.
*   After any change, `getEntityHashes()` reads and sorts the whole `entity_changes` table again. The cache only helps when nothing changed.
*   The erasure of blobs isn't synchronized. Each device runs `eraseUnusedBlobs()` by itself, which is a known source of differences.

## Some differences can never be repaired

*   The sync server requires the same `syncVersion` (`login.ts`), so all devices must be updated together.
*   A row with columns that the receiver doesn't know is skipped, and so is an entity kind that it doesn't know. Either causes a mismatch that sync can't repair.
*   A change that a filter refuses, such as a device option or a notification that fails a check, needs the same filter on both sides. Otherwise it is a permanent mismatch.

## Transport

*   Sync runs every 60 seconds (`startSyncTimer()`), and a local change doesn't start a sync. A change can take up to a minute to leave the device, and up to another minute to reach the next one. The longer this takes, the more edits conflict.
*   Each round of a run logs in again.
*   The `catch` of `sync()` toggles `proxyToggle` for any error, not only for network errors.

## Trust and complexity

*   `documentSecret` is the only credential. A client that has it can push any row, and the server accepts it, limited only by the checks in `updateEntity()`.
*   `updateNormalEntity()` has separate paths for erasures that win, parts of notifications, the labels of reminders, lost extracted text, blob stubs, device options and the records of reminders. Each feature adds an exception to the rule that the later change wins, which makes it hard to know whether two devices always pick the same winner.

## What Sync v2 removes

| v1 | In Sync v2 |
| --- | --- |
| Conflicts by `utcDateChanged` | The order of the relay, and merges by the device that caused the conflict |
| Rows as the unit of conflict | Registers |
| Sector hashes and repair loops | A log hash and a state hash, which only find bugs, damage and a relay in bad faith |
| `note_reordering` | A `position` register for each branch, written only for those that move |
| Blob erasure on each device | Erasure on the relay |
| The same `syncVersion` everywhere | A minimum version for each change |
| `documentSecret` | A key for each device |
| The 60-second timer | Changes pushed by the relay |