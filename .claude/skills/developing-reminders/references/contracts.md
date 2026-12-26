# Contracts: the values every instance computes alike

Every instance raises reminders by itself, so the IDs, the tags, the service labels and their
orders are computed from synced data alone, and two instances must get the same result. After a
release, a change of anything in this file changes what two versions compute: one raises a
generation that the other does not know, or keeps the other value of a merge. That is a change of
the sync protocol, which bumps `SYNC_VERSION` (`packages/trilium-core/src/services/app_info.ts`).
Each value has a spec with fixed inputs and fixed expected outputs (`identity.spec.ts`,
`tags.spec.ts`, `state.spec.ts`, `activation.spec.ts`, `closings.spec.ts`, `marks.spec.ts`,
`schedule.spec.ts`, `schedule_pauses.spec.ts`, `label_order.spec.ts` and the
`series_identity.spec.ts` of commons); a change that fails one is a protocol change, not a spec to
update.

The Developer Guide publishes these values to other programs: _Interacting with reminders_ (the
key, the IDs and the tags, with test values that `identity.spec.ts` fixes too) and _Reminders in
the sync protocol_ (the three service labels, their computed IDs and their merge). A change of a
value updates those pages in the same change.

The schedule and the walk are contracts too: see
[definitions-and-schedule.md](definitions-and-schedule.md). So are the class table, the identity of
a series that moves, what a closed task holds back and the states that close it: see
[classes.md](classes.md).

## Names

| What | Name |
| --- | --- |
| Classes | `reminder`, `due` (`REMINDER_CLASSES`); the name is also the flag label and the prefix of the parameters |
| Grant labels | `reminder`, `reminder:notifyBeforeStart`, `reminder:notifyInAdvance` (its alias, until it goes), `reminder:notifyBeforeEnd`, `reminder:priority`, `reminder:snooze`, `reminder:askForReschedule`, `reminder:trackOngoingProgress`, `reminder:description`, `due`, `due:notifyBeforeStart`, `due:priority`, `due:snooze`, `due:askForReschedule`, `due:description`, `notificationGroup` (`REMINDER_GRANT_LABELS`, built from the classes) |
| Label of a series that moves | `taskSeries`, neither a grant nor a service label |
| Service labels | `reminder:state`, `reminder:activated`, `reminder:mark` (`REMINDER_SERVICE_LABELS`; `STATE_LABEL`, `RECORD_LABEL`, `MARK_LABEL`) |
| Producer | `{ kind: "built-in", name: "trilium:reminders" }` (`REMINDER_PRODUCER` in `payload.ts`) |
| Handlers and actions | `trilium:reminders` (`REMINDER_HANDLER`) for the class `reminder`, `trilium:reminders:due` (`DUE_REMINDER_HANDLER`) for `due`; `snooze`, `dismiss`, and `mark` on the card of the longhand of `due` alone (`REMINDER_ACTIONS`) |
| Category | `reminder` |
| Notice of a label that defines no reminder | ID `trilium:reminders:fault:` and `hashedBlobId(noteId)`; `raisedAt` is the date of the newest owned label at fault saved within the last ten minutes, so every instance raises one generation |
| Notice at the cap | ID `trilium:reminders:more` (`CAP_NOTICE_ID`) |
| Synced options | `reminderTimeZone` (empty), `reminderAllDayTime` (`09:00`) |
| Device records | `reminderHeldSince`, `reminderPullHolds`, `reminderServerHolds`, `reminderPushHolds`, `reminderPushers`, `reminderAnnounced` |
| Event of a converged sync run | `SYNC_CONVERGED` in `events.ts` |
| Completion request, field of a pull | `POST /api/sync/converged` with `{ instanceId, lastSyncedPush }`; `reminderHolds` |
| Message of the summary | `{ type: "reminder-summary", id, count }`, with `claimed` when a core channel of the backend claimed it, and `isReoffer: true` when it is sent again after a release |
| Message of a changed status | `{ type: "reminder-status-changed", noteIds }`, which the client turns into the app event `reminderStatusChanged` |

- **A card is told from a notice by its tag.** Only a card has a tag that `parseReminderTag()`
  reads. The gate holds cards alone, and both notices are `low`, which nothing alerts for or
  forwards.
- **Both predicates read a name as `isAttributeDangerous()` does**: trimmed, in lower case,
  without its leading `child:` prefixes. `isReminderServiceLabel("child:Reminder:State")` is true.
  They are name-only, so a relation with such a name is guarded too.

## The key and the IDs

`identity.ts` (`getReminderKey()`, `getReminderNotificationId()`, `getStateAttributeId()`,
`getActivationAttributeId()`, `getMarkAttributeId()`). Each is
`hashedBlobId(JSON.stringify(array))`, 20 letters and digits, so no value can run into its
neighbor:

```
key             = first 12 characters of
                  hash([ "v1", anchorId ?? "", start, rule, leadTime ])               edge start
                  hash([ "v1", anchorId ?? "", start, rule, leadTime, "end", end ])   edge end
                  a class other than the default appends  "class", name             either edge
notification ID = "trilium:reminders:" + hash([ "v1", noteId, key, zone, allDayTime ?? "" ])
state ID        = hash([ "v1", "reminder:state", noteId, key ])
record ID       = hash([ "v1", "reminder:activated", noteId, kind, isInheritable ])
closing ID      = hash([ "v1", "reminder:activated", noteId, value, false ])
mark ID         = hash([ "v1", "reminder:mark", noteId, key, occurrence, line, mark ])
```

| Input | Form |
| --- | --- |
| `anchorId` | as the shorthand's `anchorId=` gives it, `""` without one |
| `start`, `occurrence` | `2026-12-16` or `2026-12-16T09:00`, as `formatLocalDateTime()` writes it: an hour typed with one digit gets its zero |
| `rule` | the rule line trimmed and in upper case, `""` without one |
| `leadTime` | as `formatReminderDuration()` writes it: `0m`, `1d`, `1d30m`; `on` is `0m` |
| `end` | the anchor of the end of the first occurrence, without the all-day time: `2027-03-16T11:30` for a start with a time, the last day `2027-03-18` for one without (`getEndAnchor()` of `definitions.ts`) |
| `zone` | `reminderTimeZone` as stored |
| `allDayTime` | `reminderAllDayTime` as stored, for a start without a time; `null` (hashed as `""`) for a start with one |
| `kind`, `isInheritable` | `all`, `self`, or `longhand`, `start` or `end`, with the prefix `due:` for that class; a JSON boolean |
| `value` | the whole value of a `closing-ended` or `closing-began` record |
| `line` | the nine base-36 digits of `formatTimeKey()` |
| `mark` | `seen` or `read` |

- **The key is what decides when a reminder notifies.** Editing the description, the snooze or
  the flags keeps it; editing the start, the rule, the lead time or the anchor makes a new
  reminder. The old key's state then stops counting, and its card is found without its reminder.
  The priority is not in the key either: a change of it gives no new reminder and withdraws no
  card.
- **The class is in the key**, so a reminder and a due date of one date are two reminders with their
  own answers. The class `reminder` adds nothing, which keeps its keys. `identity.spec.ts` fixes
  `gevispsAxOGp` for a due date on `2026-12-25` and `8Sf9WaJ4vZO5` with `1d`.
- **A series that moves keeps its key**: `start` and `rule` are those of `#taskSeries` where it
  matches the dates ([classes.md](classes.md)).
- **`1d` and `24h` are two reminders.** A day of a lead time is a calendar day in the reminder
  zone and an hour is real time, so the two keys differ, and across a change of the clock the due
  times differ by an hour. The fields of the methods of scripts count both as 1,440 minutes
  (`reminderDurationToMinutes()`), so an object read back cannot tell them apart: the AI tools
  mark a reminder whose lead time or snooze has a day or more in hours and minutes as not copyable
  (`isCopyable`).
- **`anchorId=` separates two reminders that would share a key**: two shorthand labels with one
  start, rule and lead time, or a shorthand beside the longhand, which wins a shared key
  ([definitions-and-schedule.md](definitions-and-schedule.md), "One reminder per key"). The fields
  of the methods of scripts have no `anchorId`, though the `definition` text keeps it. The User
  Guide leaves it out; the Developer Guide describes it.
- **The key of the edge `end` hashes the end**, since the end decides when that notification
  comes: an event made longer after its "Ends at" card was dismissed notifies again at its new end.
  A change of the end leaves the key of the edge `start` as it is, and the keys of milestone 1 do
  not move. The two arrays differ in length, so no definition of one edge has the key of the
  other. Two ends with one anchor give one key: `2027-03-16 -> 2027-03-18` and
  `2027-03-16 -> 2027-03-18 17:00` both hash `2027-03-18`. `identity.spec.ts` fixes
  `9MjwJ3tk1lDC` for `2027-03-16T10:00` to `2027-03-16T11:30` without a lead time, and
  `1I1UqiwnmF41` for `2027-01-01` to `2027-12-31` with `30d`.
- **The occurrence that a tag and a state name is the start of the occurrence** for both edges, so
  the notification ID, the tags and the IDs of the state and of the marks keep their formulas.
- **The zone and the all-day time are in the notification ID**, as stored. Changing the zone gives
  every reminder a new ID, and changing the all-day time every reminder without a time: the old
  cards are withdrawn (a change of an option) and the occurrences raise under the new IDs. A value
  rewritten without a change of meaning (`9:00` for `09:00`) does the same.
- **The due time depends on the time-zone data of the runtime** (Node's or the browser's). Where
  the data of two devices differ, for example after a country changed its rules, they raise one
  occurrence at two instants: two generations of one ID. After a sync the later one stays on every
  device, a Dismiss of either covers the occurrence on both, and a snooze covers the other only
  when it ends after it. `scenarios.spec.ts` (case 48) fixes this with `withOtherZoneData()`. No
  rule can assume one `raisedAt` per occurrence across devices.
- The notification ID has 38 characters, of the 100 that an ID can hold. The routes check
  `^trilium:reminders:[A-Za-z0-9]{20}$`.

## The tags

Commons `reminders/tags.ts`, as the client reads the occurrence of a card too:

```
card          = "trilium:reminders:" key ":" occurrence
live, due     = card
live, return  = card ":" at
live, back    = ( card | card ":" at ) ":back:" line
dismissed     = card ":dismissed:" at
snoozed       = card ":snoozed:" until ":" at
withdrawn     = ( card | card ":" at ) ":withdrawn:" line [ ":seen" | ":read" ]

key           = 12 letters and digits
occurrence    = YYYYMMDD | YYYYMMDD "T" HHmm         (a date that exists)
at, until,
line          = nine base-36 digits: the milliseconds of an instant (formatTimeKey())
```

| Form | Written by | `raisedAt` |
| --- | --- | --- |
| `due` | the commit, for the current occurrence | its due time; but where the newest generation of the ID is of an earlier occurrence and not older than that, 2 ms after it for a live card (the entry of an answer takes the first), or 1 ms after it for an entry. An erased card counts as a live one there: the one that the state answers, by its `answered`, and one back from the snooze of the state, by its `until`, where that is the newest generation of the ID and later than the due time: one of the same instant can be the card of the occurrence itself |
| `return` | the commit, when a snooze ends; `at` is the time of the snooze | the snooze's `until`, or the next whole second after a newer generation of an earlier occurrence, as for `due` |
| `back` | the commit, when a withdrawn card's reminder gives its occurrence again; keeps the line and, for a return, `at` | the entry's time plus 1 ms |
| `dismissed`, `snoozed` | an answer (`writeAnswer()`), or the commit when sync brings a state that covers the card | the card's time plus 1 ms |
| `withdrawn` | the commit, for a card whose reminder, or whose occurrence alone (`isSkipped()`), a change made here or a change of an option took away, or that was held without it for an hour where the hold can end; keeps the card's mark | the card's time plus 1 ms |

- `parseReminderTag()` reads a tag by the first form that it fits, or answers `null`. A
  generation of the producer whose tag does not parse is no card: the gate never holds it and the
  commit writes nothing for it.
- **A tag makes a card readable without its definition.** An answer needs only the tag (key and
  occurrence), and a demoted card repeats its answer, so an instance that lacks the state label
  still knows what was answered.
- **The answer that a tag stands for** (`getAnswerOfTag()`): `dismissed` and `snoozed` give their
  answer with `answered` one millisecond before the entry; a `return` gives the snooze whose
  `until` is its own time, which is a whole second for this; a `back` or `withdrawn` tag with
  `at` gives the snooze whose `until` is its line. The last two cannot tell `answered`.
- The longest tag, a withdrawn snooze return with a mark, has 79 characters; `tags.spec.ts`
  builds it.

## The state label

`state.ts`. One label per key, `#reminder:state`, under the state ID, not inheritable, position 0:

```
value       = key " " occurrence " dismissed " answered " " at
            | key " " occurrence " snoozed " answered " " until " " at

occurrence  = YYYY-MM-DD | YYYY-MM-DD "T" HH:mm
answered    = the raisedAt of the answered card, YYYY-MM-DDTHH:mm:ss.SSSZ
at          = when the answer was given, YYYY-MM-DDTHH:mm:ss.SSSZ
until       = when the snooze ends, a whole second, YYYY-MM-DDTHH:mm:ssZ
```

- **A value counts by itself alone.** `parseReminderState()` reads no option and no clock, so two
  instances never differ about one value, which the merge needs. A snooze counts when `until` is
  a whole second, at least a second after `answered`, and at most 368 days after `at`.
- **368 days after `at`** covers every snooze that the route writes: the longest duration is 366
  calendar days in the reminder zone, a zone that sets its clock back makes that up to 26 hours
  longer, and the bound counts from the answer, so a card raised a year late can still be snoozed.
- **The order of answers** (`compareStates()`): the later occurrence, then the later `at`, then
  the key and the kind, then the whole value as text, by UTF-16 code units. `compareAnswers()`
  is the same order for answers read from tags, and answers `null` when it would turn on an
  `answered` that a tag cannot tell.
- **What a state covers** (`isCardCovered()`): a live card of its key and of an earlier
  occurrence; of the same occurrence when the state is `dismissed`, or `snoozed` and the card was
  raised before `until`. A card back from a snooze is covered only by an answer that wins over
  that snooze, so a later return of a snooze is never erased by its own answer.
- **The snooze end** (`getSnoozeEnd()`): the days of the duration are calendar days in the reminder
  zone, its hours and minutes are added to the instant that they give, the result is at least a
  second after the answered card, rounded up to a whole second. The route parses the value that
  it built before it writes; one that does not parse is `invalid-input`.
- `readState()` counts only the label under the computed ID, on its own note, whose key matches.
  `writeState()` saves only a value that wins over the stored one.
- **A value far ahead counts until it is removed.** The order puts a later occurrence first, so a
  state forged for the year 9999 silences its reminder for good. The reader bounds neither the
  occurrence nor `at`: a bound would compare a date of the definition with the clock of the
  answering device. A backend script removes such a row with `markAsDeleted()`, and a state stops
  counting once its reminder has a new key.
- **Only an answer writes a state, and only a change made here removes one** (`remove-state` of
  the commit, the new date of a Dismiss). No instance deletes a state that sync brought.

### The merge in sync

`updateNormalEntity()` asks `mergeServiceLabel()` (`index.ts`) when the incoming row and the
local row of one ID are both labels of the same service name and neither is deleted. It merges
states by `compareStates()` and records by `compareRecords()`; it returns `null` for every other
pair, which goes by the date rule as before. A deletion on either side always goes by its date.

1. A value that parses wins over one that does not. Two that do not parse, and two equal values,
   go by the date rule.
2. The winner is the greater by the order of its label.
3. When the winner's carried date (the `utcDateChanged` of its entity change) is later than the
   loser's, the date rule agrees: an incoming winner is applied as usual, a local winner stays and
   is queued again for the other instances.
4. Otherwise the winner is stored under a new date: one millisecond after the loser's carried
   date, or the clock reading of the batch if that is later. The row and a new entity change of
   this instance carry that date, so the next push sends it, and an instance of an older version,
   which compares dates alone, takes it too.
5. `ENTITY_CHANGE_SYNCED` is emitted with the row that stays, except when the local row wins
   under its own date, which changes nothing here.

- **The new date counts from the carried date, never from the stored one.** This version dates
  the entity change of an incoming row that lies ahead by its own clock (`clampDate()`), while a
  peer of an older version keeps the date as sent. Counted from the stored date, a winner would
  lose on that peer at every push.
- The new date can lie ahead of this clock. Until the clock reaches it, the date rule lets every
  incoming change of the row win here, which changes nothing for the values, since steps 1 to 4
  decide by them.
- **Every instance must end with the same value.** The rows are hashed like any attribute, so a
  merge that leaves two instances with different values fails the content check of their sector:
  sync sends the sector again, up to three times in a run (`MAX_SECTOR_RESYNC_ATTEMPTS` of
  `sync.ts`), then reports a divergence that it cannot resolve.

## The activation record

`activation.ts`. `#reminder:activated` on the owner of a removed row, under the record ID,
position 0:

```
value = kind " " time
kind  = "all" | "self" | [ class ":" ] ( "longhand" | "start" | "end" )
time  = YYYY-MM-DDTHH:mm:ss.SSSZ       (the date of the write that removed the row)
```

| Removed row | Kind | Inheritable |
| --- | --- | --- |
| `#reminder=off` (any case, trimmed), and the flag of another class | `longhand`, `due:longhand` | as the label |
| `#reminder:notifyBeforeStart` or `#reminder:notifyInAdvance` whose value reads as `off`, and the label of that parameter in another class | `start`, `due:start` | as the label |
| `#reminder:notifyBeforeEnd` whose value reads as `off` | `end` | as the label |
| `#archived` | `all` | as the label |
| `#template` | `self` | no |
| `~template` or `~inherit` | what the old target gave its takers: `longhand` for an opt-out, `start` or `end` for an `off` of an edge, `all` for `#archived`, the kind of an activation record that it brought (`self` left out); none when it gave none | when the relation was, or when an attribute of that kind that the target gave is |
| `~template` or `~inherit` to a target that the walk does not read | `all` | yes |

- **A row is removed** when it was a live row of the table and the write leaves no row of the same
  kind with the same reach (`isKept()`): deleted, erased, given another value or target, renamed,
  moved to another note, or made not inheritable.
- **The time is the date of the write**, as the row carries it afterwards (`getUtcDateChanged()`),
  and for a change that sync applies, the carried date of its entity change. Every instance that
  records one removal therefore writes one value into one row. A record is written only when it is
  later than the one stored (`writeRecord()`).
- **The walk sees the tree as it stood before the removal** (`RemovalView`): the removed row as it
  was before the write, whatever the write did to it, and for a deletion under a `deleteId` every
  label, relation and branch deleted under that `deleteId`. Becca has dropped those rows by then:
  `deleteBranch()` deletes a template's branches and labels before the relations to it, a caller
  sets a relation's new target before `save()`, and sync changes Becca in the event of the row.
- **No record** for a row whose owner goes away: locally `isBeingDeleted`, in sync the rows (the
  owner is deleted, or lost a branch under the row's `deleteId` and has none left). None for a
  virtual note, whose attributes `beforeSaving()` refuses. A removed **branch** leaves none, also
  one that frees notes from an archived place or from a group of templates past the walk's limits.
- **Position 0** keeps the save from reading the owner: a first sync can bring a deleted label
  before its note.
- **It throws only when the database fails.** A throw fails the caller's write, or the sync batch
  on every receiver of the row, again at every run.
- **Where it counts** (`getEffectiveSince()` of `definitions.ts`): `all` for every reminder of the
  notes it reaches, `longhand` for their longhand reminders of both edges, `start` and `end` for
  their longhand reminders of that edge alone, `self` only on its own note. The record of one edge
  must not date the other: a notification about the start that still waits would be dropped by
  rule 1 when an `off` of the end goes. `identity.spec.ts` fixes the record IDs of the two new
  kinds (`g0GQB3mCVxmMG4buTUK6` for `start`, inheritable, and `RRTSXXpYXKp8c1FRXOJX` for `end`,
  not inheritable, on `johnSmith001`); those of the three older kinds do not move.
- **A row keeps off what its kind says** (`getBlockingRow()`), so `isKept()` counts a rename from a
  row of one kind to one of another as a removal. A label edited from `off` to another value is the
  notice label of the definition, so its new date is in `datedRows`; the record written all the same
  changes nothing. A shorthand needs no record: its items are in its own label.
- **The same label keeps the records of the closings of a task** (`closing-ended`,
  `closing-began`), which are no records of a removal: `parseActivationRecord()` returns `null` for
  them, their ID hashes the whole value, and nothing changes or removes one
  ([classes.md](classes.md), "The records of a closing").
- A build from before milestone 1.1 reads a record of the kind `start` or `end` as a value that
  does not count (`parseActivationRecord()` returns `null`). Only a
  record under its computed ID on its own owner counts (`readActivationRecord()`).
- **Sync merges records by their time** (`compareRecords()`: the later time, then the value as
  text), with the steps of the state merge. The date rule alone would let an instance that applied
  an earlier removal late carry the earlier time to everyone.

## The mark label

`marks.ts`. `#reminder:mark`, one per note, key, occurrence, line and mark, under the mark ID:

```
value = key " " occurrence " " line " " ( "seen" | "read" )
```

- Written in the transaction of a withdrawal or an erasure that keeps a mark (`writeMark()`),
  unless the note holds the same row. Every instance that withdraws the same card writes the same
  row with the same value, so sync keeps the union of the marks, whatever the date rule picks.
- The commit gives a live card the strongest mark that a mark label of its occurrence and line
  names (`findMarkLabel()`), so a card that comes back after a withdrawal, on any instance, keeps
  the mark that the user gave it.
- `removeStateAndMarks()` deletes them with the state, where a change made here removed the
  reminder of their key.

## Device records

`local_records.ts`. Six device options, written as `lastSyncedPull` is: a statement on the
option's row and on the Becca object, with no entity change.

```
reminderHeldSince    {"<id>": <ms>, ...}                  by the ID of a card
reminderPullHolds    "*" | ,"<noteId>","<noteId>"...      appended per pulled batch
reminderServerHolds  {"server": "<instanceId>", "version": "...", "notes": {"<noteId>": <endMs>}}
reminderPushHolds    one JSON hold per line                appended per pushed batch
reminderPushers      ["<instanceId>", ...]                 the pushes that no completion followed
reminderAnnounced    ["<notificationId>", ...]            by the key of a generation
```

In the notification system, `id` is the name that every generation of a card shares
(`trilium:reminders:` and 20 characters), and `notificationId` is the key of one generation.

- **Never through `setOption()`**, which sends every option value to every client and writes an
  entity change. Sync refuses a device option from a peer (`isOptionRowTaken()`).
- A record is read from the table, which a rolled back transaction leaves right. A value that
  cannot be read means "every note waits" for `reminderPullHolds`, and "nothing" for the others.
- **`requireRow()` throws when the option row does not exist**, which fails the caller's write.
  A start creates the rows from `defaultOptions` (`initStartupOptions()`), and
  `initNotSyncedOptions()` creates them in a database made for sync, whose first sync writes
  records before `initStartupOptions()` first runs.
- The default of `reminderPullHolds` is `*` when the database was left with `syncIncomplete` and
  has a sync server: nothing tells which notes that sync changed, so every note waits until a run
  converges.
