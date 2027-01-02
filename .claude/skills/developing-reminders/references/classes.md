# Classes, closed tasks and moved series

A **class** gives each part of a reminder the name of its label. `reminder` serves the entries of a
calendar, and `due` the tasks of a task list. The table is fixed: no script, option or label adds a
class, and a class is not a scheduler of its own. The walk, the schedule, the commit, the answers,
the sync and the list serve every class through one code path.

## The three tables

One row per class in each:

| Table | Holds |
| --- | --- |
| `REMINDER_CLASSES` of commons `reminders/classes.ts` | Names alone, no code: the label of each date and of the rule, the parameters with their aliases, and what the lookups of `buildReminderClass()` make of them (`labels`, `noticeLabels`, `grantLabels`, `dateLabels`, `renameLabels`) |
| `REMINDER_CLASS_BEHAVIOR` of core `reminders/class_behavior.ts` | The handler and the texts of a card (keys of `server.json`), whether the card of the longhand sets a state (`hasMarkAction`), and the callback that can hold notifications back |
| `REMINDER_CLASS_CAPTIONS` of the client's `services/reminder_classes.ts` | The words of the dialogs, the pane, the tree and the chat, and the icon |

- **Code asks for a role and never for a name.** `startDate`, `recurrence` or `notifyBeforeStart` is
  a role; the class gives its label, or `null` for a part that it lacks. The names of `EVENT_LABELS`
  are the roles of the dates, and also the labels of the class `reminder`.
- **`classes.ts` imports no code** and loads at the client's start, through
  `builtin_attributes.ts`. The captions load with the first view that shows a reminder:
  the note tree gets its tooltip text from `services/reminders.ts`, which `loadReminders()` in
  `note_tree.ts` imports lazily.
- **The default class is left out** of every answer and result (`class` is absent for `reminder`,
  and the key has no class part), so an instance and a program that know one class read them as
  before. Only a card's view has it always, and `null` while the instance lacks the reminder:
  `readCard()` takes it from the definition, not from the handler of the card.

| A class declares | `reminder` | `due` |
| --- | --- | --- |
| `dates` | the five event labels | `dueDate`, `dueTime`, `taskRecurrence`; no end |
| `exceptionLabel` | `recurrenceException` | none |
| `countsStart`: the start is an occurrence whatever the rule says, and counts towards `COUNT` | no | yes (`withCountedStart()`) |
| `seriesLabel` | none | `taskSeries` |
| `hasCalendarNames`: a `#calendar:` label renames the dates | yes | no |
| `parameters` | all seven | without `notifyBeforeEnd` and `trackOngoingProgress` |
| `searchFunction` | `hasReminderFor` | `isDueOn` |
| `texts` | `default-text`, and those of the two ends | `due-text`, above the description (`leadsWithDate`) |
| `callback`, the occurrences that a closed task pauses | `all` | `next` |
| `handler` of the cards | `trilium:reminders` | `trilium:reminders:due` |
| `hasMarkAction` | no | yes |

A class without an end takes no arrow in its shorthand (`misplaced`), and reads the items of a
parameter that it lacks as unknown words. `createReminder()` refuses their fields as
`invalid-input` (`FIELDS_OF_PARTS`).

**`note.isDueOn()`** (`DueDateComparisonExp`) finds the due dates of notes through
`readNoteDates()`: every `#dueDate`, whether `#due` makes it notify or not, whatever the state of
the task, without lead times. `note.hasReminderFor()` finds the reminders of the class `reminder`
alone. Neither reads answers.

## A series that moves

A state that closes a repeating task moves `#dueDate` to the next date, in the Task List and from
the notification, and the start is in the key. `#taskSeries` (`series_identity.ts`) keeps the identity:

```
taskSeries = identity " " current        identity, current = start " " rule
```

- The key of the longhand hashes `identity` in place of its own start and rule, while `current`
  equals what the labels of the dates give (`readSeriesForm()`), so the answers stay under one key.
  Any other edit of the date, the time or the rule makes another series. Only the note's own label
  counts, the first one that matches in the order of the walk.
- **Both sides read the dates through `readSeriesForm()`, in the order of the walk**:
  `planSeriesLabel()`, called by `planTaskSeries()` of `TaskRecurrence.tsx`, and `readIdentity()` of
  `definitions.ts`. The Task List reads no time from `9:00`, and a reminder does, and of two labels
  of a name its row can show another one than the reminders read, so a label built from the
  displayed values would not match. `TASK_MOVE_FIXTURES` of `event_date_fixtures.ts` holds both to
  one key.
- **The longhand of such a series takes two keys** (`key` and `fieldsKey`), so a shorthand with its
  present dates is dropped, and `createReminder()` answers `already-defined` for both.
- The label is no grant and no service label: any writer can write it, and its loss only makes the
  next card start afresh.

## The callback

A class can hold notifications back. The reader of definitions asks its callback
(`NotifyCallback`), and the schedule applies the answer as a pause, so every reader of a schedule
agrees: the raise, the tree, the list, the search, the answers, the outlook.

- **It answers from synced data alone**: the labels that it declares (`labels`, each with the date
  since which it reaches the note) and what its `shared` read. It reads no clock, no device option,
  no card and no answer, and it writes nothing. Two instances with the same notes must agree.
- **It answers with a time, not with a boolean**: since when the reminders of the note are held
  back, or `null`. The schedule needs the time to tell which occurrences the closing is about.
- **What it reads marks the note.** A change of a label in `labels` reads the note again and makes
  it wait for a complete sync (`READ_LABELS`). A row that `shared` reads concerns every note with
  such a label (`createSharedRowTest()`, `collectPausableNotes()`).
- A callback that throws holds nothing back, and logs
  `the callback of class <name> failed on note <id>`.

Both classes use `pauseClosedTask()`: the first `#taskState` that reaches the note is a closed
state, which is `cancelled` or a state that counts as completed (`getClosedTaskStates()` of commons
`task_states.ts`). The definitions of the states are read once per pass, through the same
`readTaskStates()` as the client: ordered by position and then by branch ID, archived ones left out.

## Which occurrences a closing covers

`ReminderPause` of `schedule.ts`. For `all`, every occurrence. For `next`, those through the latest
of:

1. the first occurrence of the series;
2. the last one on or before the day of the closing, in the reminder zone;
3. the last one whose due time had come by the closing (`getLatestDue()`), which a lead time puts on
   a later day.

The next one notifies although the task is still closed, as after a move to it.
Without rule 1, closing a task before its first date would leave that date armed; without rule 3,
closing it after an early card would raise the card again at once.

- While the closing lasts, all that it covers is silent. Once it has ended, only what passed in it
  stays silent: a covered occurrence that ended after `sinceMs` and by `untilMs`, and a snooze that
  came back in that time.
- A pause does not enter `effectiveSince`, and it changes no key.
- `isSuppressed()` says that a lasting pause leaves nothing that notifies. Then the note has no
  status in the tree, the list has no entry (a silent one), `isSuppressed` is set on the results,
  and `readRaiseOutlook()` answers `suppressed`.
- A closing whose date cannot be read covers every occurrence.

## The records of a closing

While a task is closed, its label tells since when. Once it is open again, nothing would, so the
write that ends a closing leaves a record on the note (`closings.ts`, written by
`recordStateChange()` of `state_change.ts`), in a `#reminder:activated` of its own:

```
"closing-ended " began " " ended      the task was closed in that time
"closing-began " began                it is closed since then, by a label that is older
```

- **The hook runs before the write**, inside its transaction: from `beforeSaving()` and
  `markAsDeleted()` of `BAttribute` and `BBranch`, and from the sort of the children of
  `_taskStates` in `tree.ts`. It compares since when each note is held back before and after the
  write, reading the tree twice through a walk pass with replaced rows (`ReplacedRows`). A write
  that changes that time without opening the task leaves a `closing-ended` too, and a new closing
  begins.
- **The record comes before the change in the log of changes**, so a push, which reads the log in
  the order of its IDs, sends it first. The repair of a sector sends its rows in another order; the
  note waits for the complete sync then, as after any change of `#taskState`.
- **No write changes or removes a record.** Its ID hashes the whole value, so sync has nothing to
  merge. They stay as long as the note: a device that was offline for a month needs the old ones.
- Only the instance that makes the change writes records. Sync writes none for a change that it
  brings, unlike the records of removals.
- A record is written only for a note that has a reminder of a class with a callback after the
  write, and that keeps a way to the root.

## Cards and answers that count no more

`isRetired()` of `schedule.ts`: the occurrence comes before the start of a series that moved on, the
series lacks it, a pause covers it, or its snooze came back in a pause. A series lacks an occurrence
that the rule skips, and one after its end, as when an _Undo_ takes back the date that a skip added
(`isSkipped()`). One test serves every reader:

| Reader | For a retired card or answer |
| --- | --- |
| `decide()` | Erases the card, without an entry and a mark: to the user, the task is done, not changed. An erasure is final, so a task that is opened again does not raise the card again. A card of an occurrence that the series lacks (`isCardSkipped`) is withdrawn instead, so that it comes back with its date. A change that sync brought holds either first, as any card |
| `countAnswer()` of `commit.ts` | A snooze counts as a Dismiss: it does not return and holds no slot. The answer as given (`answer`) still decides a demotion, and `countedAnswer` the schedule |
| `readCard()` | `isWaiting` is `false`, without an `answer` |
| `snoozeCard()`, and a Dismiss with a new date or by a program | `not-waiting` with `isRetired`, which the internal routes answer as `stale` |
| `markCard()` | `stale`: the card takes no state (`takesState()`), and the prompt has no `mark` |
| A plain Dismiss of a user | Answers it, which puts the entry in its place |
| `readCardPrompt()` | `asksForReschedule` is `false` |

For a live card that a genuine Dismiss covers, the demotion comes before the erasure.

## The definitions of the task states

The answers of the callbacks depend on the notes below `_taskStates`, and on the notes from which
these take their labels. `createSharedRowTest()` tells such a row by one test per write or per
batch: a label of `shared.labels`, a `template` or `inherit` relation, a branch, or the order of the
children (`note_reordering`).

- The service and the index then read every note with a reminder and a `#taskState`
  (`collectPausableNotes()`), once between two slices, and the clients hear of each.
- The sync wait takes `_taskStates` as a source note, for which every note with a `#taskState`
  waits.
- `recordStateChange()` writes the closings of the tasks whose state the change opens.

## Traps

- **A label in the order of Becca is not the label that counts.** Read `#taskState` through the walk
  (`readLabel()` of the callback, `getFirst()`), never through `getLabelValue()`.
- **A new date is a new closing.** A state label saved again with its value, a branch that moves
  within a closed project or a new order of the parents gives the state another date, so one closing
  ends with its record and another begins.
- **The user can delete the definition of `cancelled`.** Its name still closes a task.
- **A spec of a closed task names its state and its zone.** The day of a closing is a day of the
  reminder zone.
