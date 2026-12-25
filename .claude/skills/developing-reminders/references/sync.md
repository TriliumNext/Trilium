# Sync

Cards are ordinary notifications: their rows, marks and private texts sync as the notification
system syncs them, and two instances that raise one occurrence write one generation (same ID,
same `raisedAt`), where their time-zone data agree ([contracts.md](contracts.md)). What sync does
for reminders on top of that:

1. It merges the state labels and the activation records by their values
   ([contracts.md](contracts.md), "The merge in sync").
2. It records the removals that it applies (`#reminder:activated`).
3. It collects both rows of every change of an attribute or a branch that it applies, and hands
   them to the wait, which passes the changes that count to the service.
4. It makes the notes of a sync that is not complete wait, on the client and on the server.

All four run through the rules of `hooks.ts` from `initializeCore()` on, whether the reminder
service runs or not.

The Developer Guide page _Reminders in the sync protocol_ describes them for programs that sync
with Trilium: the service labels and their merge, the wait, `reminderHolds` with
`reminderHoldsVersion`, and `POST /api/sync/converged`. A change of any of them updates that page.

## Where in the code

| Place | Does |
| --- | --- |
| `updateNormalEntity()` of `sync_update.ts` | reads the local row of `attributes` and `branches` before `sql.replace()` or an erasure; merges service labels (`mergeServiceLabels()`, `keepLocalWinner()`); records removals (`recordSyncedRemoval()`, `isOwnerGoingAway()`); collects applied changes (`noteAppliedChange()`) |
| `applyPullBatch()`, `applyPushBatch()` of `sync_update.ts` | apply a batch through `updateEntities()` inside `collectChanges()`, then call `takePullBatch()` or `takePushBatch()`, in the caller's transaction |
| `pullChangeBatches()` of `sync.ts` | sends `reminderHoldsVersion` with each request when it holds a list of that server, hands `reminderHolds` to `takeHeldList()` before anything else of the answer, applies each batch through `applyPullBatch()` |
| `pushChanges()` of `sync.ts` | adds the instance ID to `reminderPushers` before each request |
| `sync()` of `sync.ts` | after the content check of a converged run: `SYNC_CONVERGED`, then `sendCompletion()` |
| `getChanged()` of `routes/api/sync.ts` | adds `reminderHolds` from `getHeldList()` to every answer, an empty one too |
| `update()` of `routes/api/sync.ts` | applies a pushed batch through `applyPushBatch()` |
| `syncConverged()` of `routes/api/sync.ts` | `POST /api/sync/converged`, behind `checkSyncAuth`: releases the pusher's holds |
| `sync_wait.ts` | `SyncWait`, `getTouchedNotes()`, `isReminderReadRow()`, `SYNC_WAIT_RULES` |

## The records of synced removals

`recordSyncedRemoval(local, incoming, removedAt)` calls `recordRemoval()` for every applied change
of `attributes`:

- `before` is the local row read before the write. A deletion that finds no local row (the row
  never reached this instance) is compared with the deleted row that came, which keeps its name and
  value.
- `removedAt` is the carried date of the entity change, which the row carries too, so every
  instance writes the same record.
- **Sync cannot ask `isBeingDeleted`**, which only the deleting instance has. `isOwnerGoingAway()`
  asks the rows: for a deletion, the owner is deleted, or lost a branch under the row's `deleteId`
  and has no branch left; for an erasure, the owner is deleted or gone. The deleting instance
  deletes the last branch of a note before its attributes, so the branch arrives first. Whether the
  owner has a parent at all is not asked: on a first sync a note can lack its branch only because
  the branch comes in a later batch.

## The wait for a complete sync

A note that a sync changed raises nothing, and none of its cards is vouched for, until that sync is
complete. Half a sync could otherwise raise from half of a save: the new date of an entry that
arrived without its new opt-out.

### Which changes make a note wait

`isReminderReadRow(entityName, row)`:

- a label that the service reads: the grant labels, the service labels, `archived`, `template`,
  the labels of the dates of every class (`dateLabels`, with the `calendar:` renames), the labels
  that a callback declares (`taskState`), and any name that a `calendar:` label gives a date
  (`isRenamedEventLabel()` asks Becca's attribute index);
- a `template` or `inherit` relation;
- any branch. A row of `notes` never counts: a reminder comes from labels and from where the note
  lies.

**Both rows of a change count** (`getTouchedNotes()`): the change counts when either row is such a
row, and its **source notes** are the owners of both rows of an attribute, or the `noteId` (the
child) of both rows of a branch. The row after alone would miss a rename in place to a name that
the service does not read, a label moved to another note, and an erasure.

**A definition of a task state** has the note ID `_taskStates` as its source note
(`createSharedRowTest()` of `candidates.ts`): a label or a relation that decides which state is
completed, a branch, or the order of the definitions. Sync applies such an order as
`note_reordering`, which `updateNoteReordering()` hands over with the other changes.

### Which notes wait

`isNoteWaiting(noteId, nowMs)` walks upward from the note: the note itself, its parents, the targets
of its own `template` and `inherit` relations, and theirs. The note waits when any of them is a
source note that waits. A note of the walk that owns a `#taskState` also asks `_taskStates`. So a
hold names source notes alone and costs nothing for the notes below them. A pull set of `*` makes
every note wait without a walk.

### On a client

- `takePullBatch()` appends the new source notes of a pulled batch to `reminderPullHolds`, in
  one SQL statement, inside the batch's transaction. The set is exact at any size: no batch writes
  the whole set again.
- **The saved set is the evidence, not the log of changes.** The log holds one row per entity, and
  a local save replaces the row that a peer's change left, so after a restart the log no longer
  shows that a note waits for the rest of that pull.
- A database that is not initialized saves no set: its service starts only after its first
  converged sync, which empties the set anyway.
- `SYNC_CONVERGED` empties the set (`releasePulls()`), and the service reads the notes that
  waited.
- The first start of this version on a database with a sync server, left with `syncIncomplete`,
  makes every note wait (`*`), since nothing tells which notes that sync changed.

### On a server

- `takePushBatch(instanceId, position, changes)` adds one hold to `reminderPushHolds` for each
  pushed batch with a change that counts: the pusher, the highest change ID of the batch's records
  in the pusher's log, an end one hour ahead, and the source notes. Holds whose hour ended are
  dropped at the next write.
- `POST /api/sync/converged` with `{ instanceId, lastSyncedPush }` releases the holds of that
  instance at or below that position. The client sends it after the content check of a converged
  run. A request that fails ends nothing: the server's holds end with their hour. A server of an
  older version keeps no holds and answers 404.
- **The instance ID is new at each start of the client**, so the client saves the ID of each push
  that no completion followed (`reminderPushers`, the last 10) and sends one completion for each
  of them. With its own ID alone, a client that restarted in the middle of a sync would leave its
  earlier pushes held for their hour.

### The list in each answer of a pull

- `getHeldList(askingInstanceId, version)` answers `{ version, notes }`: each note held by
  another instance's push, with the milliseconds that its hold has left. The asker's own holds are
  left out, since a change made on an instance never waits there. The version is a random stamp of
  the server process and a number that grows with each change of the holds; for the version that
  the asker names, `notes` is left out.
- `takeHeldList(serverInstanceId, holds)` takes the list **before the rows of its answer**, which
  `pullChangeBatches()` applies after it sent the next request:
  - a hold that the list adds counts at once, with its end by the client's own clock (at most an
    hour), and takes the vouching from the cards of its note;
  - **a hold that the list drops makes its note wait until a run converges, whatever its end**:
    the note joins the pull set, in one transaction with the new record. The server drops a hold
    when the pusher completes, and the rows of that push can still be on their way to this client,
    in a later page;
  - a hold that the list still names ends at its end, also on a client that cannot reach the
    server.
- `reminderServerHolds` keeps the last list with its server and version. A list from another
  server replaces it the same way.

## Older versions

An instance of a version before reminders runs as if `hooks.ts` held `NO_REMINDER_RULES`: it
merges every row by its date, writes no record, keeps no hold, reads no list and sends no
completion. Milestone 1 needs no `SYNC_VERSION` bump: an older peer ignores the field and the
query parameter, and answers the completion with 404. What that costs:

- an older peer can replace the winner of a merge by date. The merge stores its winner again dated
  after the loser's carried date, so both rules pick it at the next exchange;
- a server of an older version keeps no holds, so its clients raise at once from half of another
  client's push;
- an older version's script that renames an opt-out in place leaves no record.

### Builds from before milestone 1.1

Milestone 1.1 (the notifications about the end, `notifyBeforeStart`, `notifyBeforeEnd`,
`priority`) is in no release either, so it bumps nothing; only two nightly builds can differ, until
both run the new code:

- An older build ignores the new items as unknown words and does not read the new labels, so for
  a label that uses them each build computes other reminders and raises its own cards. It reads a
  record of the kind `start` or `end` as one that does not count.
- For a start without a time, the end time no longer counts (see
  [definitions-and-schedule.md](definitions-and-schedule.md)): for `2027-03-16 -> 2027-03-18 17:00`,
  a `#reminder` added between midnight and 17:00 on 19 March raises the late card of the start on
  an older build, and nothing on the new one.
- **The priority is not in the key**, so for `priority=low` the older build computes the same key,
  notification ID and due time and raises that generation as `high`. Both builds write one row
  (the row's `notificationId` hashes the notification ID and the time of the generation) with two
  levels, and sync keeps the later write, so the toast follows the build that wrote last. The
  forwarder of this build takes the card at either level (`isForwarded()` of `forwarder.ts`). The
  forwarder of an older build takes only `high` rows, so while the instance with the enabled
  channels runs one, a card that the new build wrote as `low` or `medium` is not forwarded. The
  order of the upgrade avoids it: the instance with the enabled channels first (usually the sync
  server), then every other one.

## When you change sync

- `updateNormalEntity()` must read the local row of `attributes` and `branches` before it writes
  or erases, and collect only the changes that it applies, never those that it refuses.
- A new path that applies synced rows goes through `applyPullBatch()` or `applyPushBatch()`. A
  bare `updateEntities()` collects nothing, so its changes make no note wait and mark nothing.
- The list of an answer is taken before the check that ends the loop at an answer without
  changes, or a list that drops a hold is lost.
- A merge, a record or a hold that throws fails the batch, on every receiver, at every run. They
  throw only when the database fails.
- A merge must leave every instance with the same value, or the content check of the sector fails
  at every run ([contracts.md](contracts.md), "The merge in sync").
- `takeHeldList()` and `releasePush()` write inside a transaction; the route wraps the release in
  one.
