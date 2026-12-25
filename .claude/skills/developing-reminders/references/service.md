# The reminder service

`ReminderService` (`service.ts`) keeps candidates, indexes the cards of the producer, decides
which cards it vouches for, and runs the commit for each reminder that needs one. It writes cards,
entries, state labels and mark labels only through the commit (`commit.ts`), whose decision is
the pure `decide()` (`decide.ts`). The two notices and its two device records it writes itself.

## Two lifetimes

| | `initReminders()` | `startReminders()` |
| --- | --- | --- |
| Called by | `initializeCore()`, on every host | `buildApp()` of the server (the desktop app goes through it) and `local-server-worker.ts` of standalone, after `startNotifications()` |
| Does | fills the rules of `hooks.ts`, subscribes the sync wait and the event forwarding, registers the gate of `trilium:reminders` and `answerPress()` as the backend handler of the actions of both classes (`REMINDER_HANDLERS`) | builds the one `ReminderService` of the app and calls `start()` |
| Skipped | never | on a server set read-only (`[General] readOnly`), and at a second call |

- **Where it runs.** In the process that opens the database: the server, the desktop app (through
  `buildApp()`), and the worker of standalone, which only the tab that owns the database starts; a
  tab promoted after it starts the service again in its own worker. A browser that opens a server
  runs none. Nothing raises while the host is stopped, so the mobile app shows reminders only while
  it is open.
- **Records, merges and holds work without the service.** `BAttribute` and sync call the rules of
  `hooks.ts` from `initializeCore()` on, so an instance whose service has not started (a new
  device before its first converged sync, a read-only server) still records removals and merges
  service labels. A read-only server also saves the notes that wait; a new device saves none until
  its database is initialized.
- **Until the service runs and reads a card, the gate holds it** (`isCardHeld()`: no service, any
  parseable tag). A read-only server therefore never alerts or forwards a reminder card.
- `beccaLoaded` resolves only for an initialized database, which a new device has after its
  first converged sync, so its service starts after that sync.
- `getReminderService()` answers the running service or `null`; `setReminderService()` puts
  another in place, as the harness does for each instance.

`ReminderServiceDependencies` holds everything the service touches outside Becca and the store:
the notification service, the sync wait, whether a sync server is set, whether the category is
off, the two records it owns (`reminderHeldSince`, `reminderAnnounced`), a way to send to the
clients and to count them. A spec builds a service with its own dependencies.

## What it keeps

Everything in memory, rebuilt by `start()`, and only IDs: a rollback reloads Becca, so a kept
entity goes stale.

| Field | Holds |
| --- | --- |
| `queue` (`CandidateQueue`) | reminders with a due time ahead, by next wake; at most 500 |
| `cards`, `cardsByNote` | the newest generation of each ID of the producer whose tag is a card's |
| `found` | of each note, the IDs and keys of the reminders that its last read found with a card, or with a state of a reminder that is not over |
| `vouched` | the generations that the service vouches for |
| `marked`, `pending` | notes to read, with the strongest reason; notes to read in the next slice |
| `changedNotes` | the notes whose reminder status the slice can have changed; `finishSlice()` sends and empties it |
| `deferred` | notes waiting for a sync, the first sync, the category, or a retry |
| `paced` | notes whose writes wait for the pace, by due time |
| `takenAwayBy` | per ID, the kind of the change that took the reminder away, while its withdrawal waits for the pace or a retry |
| `limits` (`ReminderLimits`) | slots, reminders parked at the cap or at the store's limit, the pace |
| `heldSince` | since when each card has been held without its reminder; saved in `reminderHeldSince` |
| `erasedUpTo` | per ID, the latest time that the store refused as erased |

## Marking

Listeners run inside the transaction of the write that emits the event, so they only mark: they
add the notes to `marked`, take the vouching from their cards at once, and arm the timer. The
notes are read a second after the last mark (`MARK_QUIET_MS`).

| Source | Marks | Reason |
| --- | --- | --- |
| `BAttribute.save()`, `markAsDeleted()` through `takeAttributeWrite(before, after)`; none for an attribute of a note being deleted, whose own event marks it | what both rows reach | `local` |
| `ENTITY_CREATED`, `ENTITY_CHANGED`, `ENTITY_DELETED` of a branch or a note; none for a branch that was only expanded or collapsed (`isExpansion` of the event) | what the row reaches; the note | `local` |
| The sync wait's `applied` event, both rows of each change that a batch applied | what both rows reach | `sync` |
| `ENTITY_DELETE_SYNCED` of a note | the note | `sync` |
| A change of `reminderTimeZone` or `reminderAllDayTime`, local or synced | every note that can have reminders | `option` |
| `subscribeToChanges()` of the notification service: a committed change of notifications | the notes whose cards changed, without the card of the commit that runs (`committingId`), which `commit()` takes into the index itself | `cards` |
| A change of a definition of a task state, or of the order of the definitions (`createSharedRowTest()`) | every note with a reminder and a `#taskState`, once between two slices (`markPausableNotes()`) | `local` or `sync` |

- **What a row reaches** (`collectMarkedNotes()`): only a row that `isReminderReadRow()` names
  counts (a label that the service reads, a name that a `calendar:` label gives a date, a
  `template` or `inherit` relation, any branch). A label marks its owner and the notes that take
  the owner as template; an inheritable label, a relation and a branch mark the whole subtree with
  templated notes (`getSubtreeNotesIncludingTemplated()`).
- **The strongest reason counts**: `sync` over `option` over `local` over `cards`. A note that a
  change of cards alone marked reads as `sync`: cards show no change of a definition, so the read
  holds what it finds missing instead of withdrawing it.
- Attribute events are not taken from `ENTITY_CHANGED`: the event carries the row after the write
  alone, and the Becca loader has already dropped the old one. `BAttribute` hands both rows.
- A change of `notificationDisabledCategories` reads the notes that waited for the category.
- The sync wait's `grew` event (a server's list added holds or dropped some) takes the vouching
  from every card of a note that now waits; `released` reads the notes that waited.

## The timer and the slices

One timer, armed for the earliest work, 30 seconds at the latest (`TICK_MAX_MS`), so a tick reads
the wall clock at least every 30 seconds: the head of the queue, the end of the quiet second
after a mark, now when notes are pending, the end of the first-sync wait, the end of a hold that a
note waits for, the time the pace frees, a retry, the end of a held card's hour, the next full
check, the next refill.

A tick (`onTimer()`) runs inside `cls.init()`:

1. **A clock jump is a wake.** A tick more than two minutes after the time the timer was armed
   for, or more than two minutes before the time it was armed at (`CLOCK_JUMP_MS`), means the
   computer slept or the clock was set, and the tick runs `wake()` first.
2. `runSlice()` gathers what is due (`gatherDue()`), then reads pending notes, one walk pass for
   the slice, until 15 ms of work are used (`SLICE_MS`).
3. `finishSlice()` sends `reminder-status-changed` to the clients with the notes of the slice
   whose reminder came due (a candidate taken from the queue, raised or not) or whose commit
   wrote, writes `reminderHeldSince` when it changed, and logs a build that ended. A read of every
   note also sends the notes whose current occurrence came due at or after the horizon that the
   read began with (`BuildStats.horizonMs`): the limit kept them out of the queue, so no
   `takeDue()` sent them. The message is not logged (`UNLOGGED_MESSAGE_TYPES`).
4. `updateCapNotice()` raises or dismisses the cap notice. While notes are left to read or the
   first sync is pending, it leaves the notice as it is: the reminders that wait are not all
   counted then, and a device that starts would dismiss the notice that another one keeps.
5. The timer is armed again: at once when notes are left, else for the earliest work.

`runDue()` runs everything that is due without the timer, slice after slice. The harness and the
specs call it.

## Candidates, the check and the refill

- **A candidate** is a reminder with a due time ahead, by notification ID (`CandidateQueue`).
  The queue keeps at most 500 (`CANDIDATE_LIMIT`): past the limit it keeps the earliest three
  quarters and moves its horizon back to the first wake it dropped. A candidate at or after the
  horizon is not kept: when three quarters of the limit share the earliest wake, the horizon is
  that wake and the queue keeps none of them, so the refill at the horizon reads them as they come
  due.
- **A refill** reads every note again ten minutes before the horizon (`REFILL_LEAD_MS`), at least
  ten minutes after the last such read, and at the horizon at the latest.
- **The full check** reads every note that can have reminders every six hours
  (`CHECK_INTERVAL_MS`), and runs the commit for every stored card, as a start does. It repairs
  what a missed event left, and logs the number of notes whose candidates or cards differed. A
  refill counts as the check.
- **A build logs what it cost**: `Reminders: read <n> notes at <reason> in <ms> ms of work,
  <slices> slices, the longest <ms> ms; <n> candidates.` The benchmarks read their numbers from
  this line.

## Reading a note

`readNote()` runs for one note:

1. The marked reason becomes `removedBy`, and a withdrawal that waited for the pace or a retry
   keeps its own (`takenAwayBy`), which only a `sync` mark outranks; a hold without the reminder
   can end when there is no sync server or a sync converged for the note (`canEndUnresolved`).
2. A note that waits for a sync (`isNoteWaiting()`) is deferred and read again when the wait ends;
   the commit still runs, and holds its cards.
3. `readNoteReminders()` gives the definitions. The targets are every ID that a definition gives,
   every ID that the last read found, and every card of the note, so a reminder that went away
   still gets its commit.
4. The commit runs for each target; the service keeps what it leaves: candidates, slots, parking,
   vouching, `heldSince`.
5. The fault notice of the note is raised, kept or dismissed.

## The commit

`commitReminder(target, env)` reads the facts of one ID again (the newest generation of the ID
with the reminder's key, the state, the mark labels, the schedule, the note), asks `decide()`, and
applies the writes in one transaction. A decision never rests on what was read before: work that
waited (a retry, a parked reminder, a late tick) reads the labels again first.

**With a reminder that gives the ID:**

| `decide()` finds | It writes |
| --- | --- |
| A current occurrence with no card of it or a later one, not erased, nothing blocking | `raise`: a `due` card, or a `return` at the end of a snooze. After a newer generation of an earlier occurrence (`getEarliestRaise()`): a move can add a date that was due before the card of the date before it came back from a snooze. That card and its entry can be erased by then, so the `answered` of the state, or the end of a snooze whose card was the newest generation (`returnedMs`), gives the same time. A `return` takes the next whole second, since its time stands for `until` |
| The newest generation is the withdrawn entry of that occurrence, and no answer covers it | `raise` of a `back` card one millisecond after the entry, with its line, its `at` and the strongest mark of the entry and of the mark labels |
| A live card that the answer covers | `demote`; `erase` instead while the category is off |
| A live card whose occurrence counts no more (`isCardRetired`), since its task is closed or its series moved on, and that no Dismiss covers | `erase` for a change made here or of an option, else held, as a card without its reminder. No entry and no mark label ([classes.md](classes.md)) |
| The same for an occurrence that the series lacks (`isCardSkipped`): the rule's `exceptions` now skip its day, or it comes after the `lastOccurrence` | as a card without its reminder (below): `withdraw` for a change made here or of an option, else held, and withdrawn after an hour where a hold can end (`decideTakenAwayCard()`). Nothing is raised meanwhile: the card is newer than any occurrence before it |
| A live card with a weaker mark than a mark label of its occurrence and line | `mark` |
| A live card of a protected note without private text, in a protected session | `complete`: the card raised again with its private text |

A raise is blocked, in this order, by: the category being off (`category`), the note waiting for
a sync (`sync`), the first sync after a start or a wake for an occurrence due over a minute ago
(`first-sync`), no free slot for a reminder that holds none (`cap`), the store's limit when no
generation of the ID with the reminder's key is stored, entries included (`store`), and the pace
when its writes outnumber what is left (`pace`).

**With no reminder that gives the ID:**

| `decide()` finds | It writes |
| --- | --- |
| The last read found the reminder, and a change made here removed it | `remove-state`: the state and the mark labels of the key |
| A live card whose reminder a change made here, or a change of an option, took away | `withdraw`: an entry with the card's mark, and its mark label; `erase` instead while the category is off |
| Any other live card | nothing: it is held from now (`heldSinceMs`) |
| A card held for an hour (`UNRESOLVED_HOLD_MS`) where a hold can end | `withdraw`; `erase` instead while the category is off, the store holds its limit, or reminders are parked at it |

- **Nothing throws inside the transaction.** The service reads the capacity before the commit
  (free slot, store full, pace left, category), `decide()` plans by it, and `create()` gets
  `whenOverBudget: "refuse"`. A refusal of a live card's raise that the capacity did not foresee
  (`categoryOff`, `overBudget`, `full`, or a thrown error) throws `RefusedRaise`; any other failed
  write throws its own error, which the commit logs as `failed`. Either undoes the whole commit.
  The reminder is then parked at the store, deferred for the category, or retried after a minute.
- **A raise answers** `new` or `stored`: counted against the pace; `late`: a later generation is
  stored, nothing to do; `erased`: the generation was dismissed, and `erasedUpTo` keeps the
  occurrence from being raised again.
- **An entry** (`writeEntry()`) is raised one millisecond after the card and marked read. At the
  store's limit the card is dismissed first, since the store counts its rows before it replaces
  one; an entry that cannot be stored erases the card instead.
- **A withdrawn card comes back** when its reminder gives its occurrence again: the schedule of a
  withdrawn entry is read with `effectiveSince` before the entry's line (`getSchedule()`), so the
  change that withdrew the card does not keep its own occurrence back.

## Vouching and holds

- `isHeld(notification)`: a parseable tag and not in `vouched`. The notification service asks it
  before an alert, and the forwarder before a channel send.
- **Only a commit vouches**, for the live card that stays: vouched unless its note waits for a
  sync, a write that replaces or demotes it waits for the pace, or a refusal undid the commit. A
  card without its reminder is never vouched. A card that becomes vouched is released at once
  (`releaseHeld()`), the card that the commit itself raised too: the forwarder checks the gate
  while the commit's transaction writes the card, and without the release the delivery waits for
  the forwarder's next due run, up to an hour (`DUE_TIMER_MAX_MS` of `forwarder.ts`).
- **Marking a note takes the vouching away** from its cards at once, before the read: a change
  that removed a reminder must not let its card alert in the second before the read.
- **A card held without its reminder** counts from `heldSinceMs`, kept in `reminderHeldSince`
  across restarts, and takes no slot. After an hour it is withdrawn: on an instance without a sync
  server at the end of the hour, on a client at the next converged sync (`onSyncConverged()` reads
  the notes of held cards).

## Limits

`limits.ts` (design 7.6, first values):

- **Slots**: 100 (`SLOT_CAP`), held by a reminder with a live card or a snooze whose return has not
  come, or is blocked (`holdsSnoozeSlot()`). A raise that needs a new slot while none is free parks
  at the cap, by due time, and the cap notice shows while more wait there than slots are free. A
  stored card whose reminder is found again and a snooze take their slot even above the cap, and
  the return of a snooze never asks for one: parked at the cap, it would come after every reminder
  that was due before it. `start()` counts the slots of the live cards and of the snoozes
  (`countSlots()`) before it reads the first note, since that read raises what is overdue.
- **The pace**: at most 20 raises a minute that the service starts by itself (`PACE_PER_MINUTE`),
  entries and notices included; answers through the routes do not count. It starts no more than the
  minute budget of the producer has left either (`getRaisesLeft()`): the entries of those answers
  draw from the 30 raises of that budget too, and a raise past it is a refusal that costs a
  rollback. Notes whose writes need no slot wait in `paced`, earliest due first, and are woken
  before those parked at the cap. A raise counted ahead of now (the clock was set back) is dropped
  from the pace (`prunePace()`).
- **The store's limit** (`NOTIFICATION_LIVE_LIMIT`, 1,000 stored notifications): a raise that
  needs a new row parks at the store, and is woken as rows free, as many as fit: when
  `subscribeToChanges()` reports a change, or when one of the service's own commits lowers the
  count. The cap notice shows then too, in one of the 20 rows (`NOTIFICATION_NOTICE_ROWS`) that
  the store keeps past the limit for the notices of Trilium. The service keeps its cards out of
  those rows, and raises no notice once they are full.

## Start, wake and the first sync

- `start()` reads `reminderHeldSince` and `reminderAnnounced`, subscribes to the sync wait and to
  the changes of notifications, indexes the cards, counts the slots, forgets the holds of cards
  erased while it was stopped, and reads every note.
- `wake()` reads every note again. A tick calls it after a clock jump.
- **With a sync server, overdue reminders wait for the first sync** after a start or a wake: a
  raise due more than a minute ago (`OVERDUE_MS`) waits until a run converges, 60 seconds at most
  (`FIRST_SYNC_WAIT_MS`). Another device can have answered it meanwhile.
- **A start or a wake owes a summary** ([answers-and-client.md](answers-and-client.md)): it is
  sent once the first-sync wait ended and no note waits to be read, if a client is connected or a
  core channel of the backend presents alerts (`hasAlertPresenter()`). Without either, the first
  client that connects asks for it.

## The summary record

`ReminderAnnouncements` (`summary.ts`) keeps `reminderAnnounced`, the generations that this
instance announced, cut to the stored ones at every write, and in memory the generations whose
display a core channel of the backend claimed (reserved). `onAlerted()` records the generation of
an alert that reached a client or that a backend channel showed (`commit()`), `onAlertPending()`
reserves it while a backend channel shows it, and `onAlertDropped()` frees it. `isAnnounced()`
keeps a recorded or reserved generation from alerting. `announce()` counts the generations of the
category `reminder` (of any producer) that are current, pending, above `low` (a `low` card never
alerts), not held, neither recorded nor reserved, however old. It offers the summary to the
backend channels first: a claim of `isShown` reserves the generations until the claim ends, which
records them or frees them and sends the summary again. Without such a claim, it records them
while a client is connected. It sends `reminder-summary` to every client, with what the backend
channels claimed. With the category off it does nothing. A restart forgets the reservations, so a
generation whose display had not ended counts in the next summary: the user can see it twice, and
never misses it.

## Protected notes

A card of a protected note is public only as its group, when it has one, and a default text with
the date; the description and the title with the group are private text (`buildLiveCard()`).
Without a protected session, the private text is not written. `onProtectedSessionOpened()` (from
`ENTER_PROTECTED_SESSION`) reads the notes of protected cards again, and the commit's `complete`
raises each card again with its private text, as the pace allows and while its note waits for no
sync.

## The log

Lines start with `Reminders:` and name a reason or a code, never the value of a label:
`groupTooLarge`, `cannot be read: <code>`, `a commit of note <id> failed: internal`, the build
line, `a tick found the clock moved by more than two minutes: wake.`
