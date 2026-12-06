# Definitions and the schedule

How labels become reminders (`definitions.ts`, `label_walk.ts`, commons `label_order.ts`,
`shorthand.ts`, `durations.ts`, `recurrence_rules.ts`, `event_dates.ts`) and which occurrence is
due (`schedule.ts`, `zone.ts`). Everything here is computed by every instance alike, so a change
of a rule after a release is a change of the sync protocol ([contracts.md](contracts.md)).

Local times are minutes since 1970 on the wall clock of the reminder zone, and dates are day
numbers (`local_time.ts`). Instants are milliseconds. Only `zone.ts` turns one into the other.

## Which notes have reminders

`readNoteReminders(noteId, settings, pass)` reads a note and answers its reminders, the faults of
its labels, or why it has none (`skipped`):

| `skipped` | When |
| --- | --- |
| `missing` | Becca has no such note |
| `hidden` | `isHiddenCompletely()`: every path of the note runs through `_hidden`. A bookmarked note has a clone under `_lbBookmarks` and still reminds, which is why the rule is not `isInHiddenSubtree()` |
| `unread` | the walk answers `null`: the note lies in a group of templates past its limits, or takes from one. Logged as `groupTooLarge`; no notice, since no label of the note is at fault |
| `template` | a `#template` label reaches the note |
| `archived` | an `#archived` label reaches the note |

The service reads only the notes that can have reminders (`collectReminderNotes()` of
`candidates.ts`), and the search by reminder date reads the same list. One `LabelReach` collects
it along the steps of the walk: from a note to the owners of `template` and `inherit` relations
to it, and to its children while the label is inheritable or an inheritable relation carries it.
The hidden root passes its own inheritable labels and relations to its children, as Becca does,
and takes nothing from the root; a search note passes nothing to its children. Each note is
expanded at most twice per reach. The list must hold every note to which `readNoteReminders()`
gives a reminder: a note missing from it never reminds after a restart and is never found by the
search. It may hold a few more (a note under the hidden root alone), which read as no reminder.
`markRows()` uses one reach per call, so a batch of changes walks each subtree once. A note with
a card, a candidate or a reminder that the last read found is read too.

## The walk and the order of labels

Every label is read through `walkAttributes()` of commons, over Becca (`label_walk.ts`) on the
backend and over Froca in the calendar; for a note that the walk does not read, the calendar keeps
Froca's own reading. Becca's and Froca's own lists keep the order of loading, which differs
between instances, so two values of one label could read differently on two devices. The walk's
order comes from synced data alone:

1. The note's own attributes, by `position`, then by attribute ID.
2. Then what each parent passes down (its inheritable attributes), parents by branch ID.
3. Then what its templates give, in the order of its `template` and `inherit` relations.

Each attribute is given once. The root and the hidden root take nothing from above, and a
template's `#template` and `#workspaceTemplate` are not given to the notes that take it.

- **Groups.** Notes that reach each other through their parents and their own `template` and
  `inherit` relations form a group (Tarjan's algorithm over what the pass reaches). Each note of a
  group gets the least fixed point of the three ways, computed from the group alone, so the result
  does not depend on which note was read first. Becca's own lists, which cut a cycle where the walk
  began, lack a label inside a cycle of templates.
- **Limits.** A group of more than 50 notes (`WALK_GROUP_MAX_NOTES`), or whose attributes take
  more than 20,000 offers (`WALK_GROUP_MAX_OFFERS`, one attribute offered to one note), is not
  read: `null` for its notes and for every note that takes from them. Any writer of attributes can
  build such a group (`template` relations need no grant), and the walk runs inside a write and a
  sync batch, so it must stay bounded.
- **One pass per reading.** A pass keeps every list that it computed: the service makes one
  `createLabelWalkPass()` per slice, the calendar one `createWalkPass()` per build of its events.
- **`createLabelReader(list)`** reads the first label of a name, the reader that
  `event_dates.ts` takes.
- **The date of a way.** `walkNoteAttributes()` gives each attribute the date since which a way
  carries it to the note: the latest date among the rows of the way (branches, relations, the
  attribute itself), and of several ways the earliest. `effectiveSince` is built from these dates.

## The longhand

An empty `#reminder` (`getReminderMode()` gives `longhand`) that reaches the note, no
`#reminder=off` that reaches it (any case, trimmed), and a start date. The labels, read through
the walk:

| Label | Read |
| --- | --- |
| `#startDate`, `#startTime`, `#endDate`, `#endTime`, `#recurrence` | the first label of the name that `#calendar:<name>` names when that label has a value, else the stock name; only a value counts |
| `#reminder:notifyInAdvance` | every label that reaches the note, up to 50: one reminder per lead time; without any, one reminder with a lead time of `0m` |
| `#reminder:snooze` | the first; a value that is no snooze duration is a fault, and the note has no longhand |
| `#reminder:askForReschedule`, `#reminder:trackOngoingProgress` | the first: present with any value but `false` |
| `#reminder:description`, `#notificationGroup` | the first, when not empty (the group also for shorthands) |

- `#reminder:trackOngoingProgress` (and the shorthand flag `trackOngoingProgress`) is read into
  the definition, and its label into the revision that a reschedule checks; nothing else uses it
  yet: it is the place of a later milestone's progress bar.
- The dates go through `checkEventDates()` (below); a fault is `unreadable`. A `#recurrence` that
  `parseSimpleRule()` refuses is `unsupported`. A lead time that does not read is a fault of that
  lead time alone.
- One reminder per key: two lead times that format alike (`1h30m`, `90m`) are one reminder.

## The shorthand

A `#reminder` that the note **owns**, with any other value, defines one reminder; up to 50 per
note. A shorthand that reaches the note from a parent or a template defines nothing there.

```
value = start [ arrow end ] { item } [ "|" description ]
start = date [ time ] | date "T" time        date = YYYY-MM-DD, time = H:mm or HH:mm
arrow = "->" | "→"
end   = date [ time ] | time
item  = "RRULE:" ... | "EXDATE:" ... | "RDATE:" ... | "EXRULE:" ...
      | "notifyInAdvance=" duration | "snooze=" duration | "anchorId=" [A-Za-z0-9_-]{1,32}
      | "askForReschedule" | "trackOngoingProgress" | an unknown name, kept for a later version
```

- `parseReminderShorthand()` reads in one pass, splits at spaces, tabs and line breaks before the
  first `|`, never throws, and answers the reminder with the position of each token
  (`ShorthandToken`), or a fault with its position. Names are read in any case.
- Faults: `too-long` (over 1,000 characters), `no-start`, `invalid-date`, `invalid-time`,
  `invalid-end`, `end-before-start`, `misplaced` (a date, a time or an arrow among the items),
  `duplicate` (a known item twice), `invalid-duration`, `invalid-anchor`, `unsupported-rule` (any
  rule line other than one simple `RRULE:`). `unsupported-rule` gives the `unsupported` fault of
  the note; the others give `unreadable`.
- **A rule needs its `RRULE:` prefix.** In a shorthand, `FREQ=DAILY` alone is an unknown item,
  ignored, and the reminder fires once without any notice. In the longhand, a `#recurrence`
  without the prefix is `unsupported`, and the note has no longhand reminder.
- `parseReminderStart()` reads a start alone, as the reschedule prompt takes it.
  `replaceShorthandDates()` writes new dates into the tokens of a value and leaves every other
  character as it was.
- An unknown item is kept, so a value that a later version understands still defines a reminder
  here, without the item.

## Durations

`parseReminderDuration(text, "lead" | "snooze")`: pairs of a whole number and `d`, `h` or `m`,
each unit once, in any order, with or without spaces between the pairs (`1d`, `24h30m`,
`24h 30m`). At most 366
days; a snooze lasts at least a minute, a lead time can be `0m`. Days are calendar days in the
reminder zone, kept apart from the minutes. `formatReminderDuration()` writes days and minutes
only (`1d30m`, `90m`), the form that the key hashes.

## Recurrence

`parseSimpleRule()` reads only what the calendar's _Repeats_ editor writes: one line
`RRULE:FREQ=DAILY|WEEKLY|MONTHLY|YEARLY` with `INTERVAL` (1 to 1,000), `BYDAY` for a weekly rule,
and `COUNT` (1 to 10,000) or `UNTIL` (years 1900 to 9999, a `Z` read as local time). Anything
else (a rule set, another parameter, a second line) is `null`. Occurrences are local times at the
start's time of day, as `rrule` gives them: a date that does not exist is skipped, and a start
that the rule does not match is no occurrence. Each question takes constant time, except
`getLastOccurrence()` of a rule with `COUNT`, which steps through every occurrence: up to about
10 ms for a monthly rule of 10,000. So `schedule.lastOccurrence` of a definition is a getter,
which steps at its first read and keeps the value, and `lastOccurrences` of `definitions.ts`
keeps the answers of counted rules by start and rule for every reader: up to 10,000 keys, the
one read longest ago dropped first. Its value is a pure function of its key, so it never goes
stale. `isSurelyWithinCount()` tells without stepping that an occurrence lies inside the count,
from the periods before it; `false` means only the last occurrence can tell. The client spec
`recurrence_reference.spec.ts` checks the occurrences against `rrule`.

## The dates of an event

`event_dates.ts` holds the calendar's rules as arithmetic on local times:

- `normalizeEventDates()` repeats what the calendar draws, case by case. `checkEventDates()` adds
  what a reminder needs: the dates exist, the times are `H:mm` or `HH:mm`, the end is not before
  the start. The calendar does not call it, so it keeps drawing what it drew.
- End rules of both: an end time without an end date is on the start's day; a whole day ends at
  the start of the day after its end date, or after its own date; a timed end before the start
  counts for the next day. `checkEventDates()` alone adds that a timed event whose end has no time
  ends at the end of its end date.
- `planEventDateWrites()` gives the label writes that turn a note's dates into a draft: under the
  name that `#calendar:` gives each date, `null` to remove a label that the note owns, an empty
  value over a label that reaches it from another note, which it cannot remove. The calendar's
  `api.ts` applies a plan through its routes; the new date of an answer applies it through Becca,
  with `writeNewStart()` of `answers.ts`, after the checks of `planNewStart()`. `skipsUnchanged`
  skips a value that does not change.
- `listEventDateWriteNames()` lists every name that `planEventDateWrites()` can write for a note:
  the four date names and the names that `#calendar:` gives them, the stock ones included, since
  clearing a date writes both. `hasSharedDates()` of `answers.ts` reads it.
- `moveEventDates()` moves the start and the end by the same distance.

## The zone and the all-day time

`zone.ts`. `getReminderZone(name)` keeps one `ReminderZone` per name, or answers `null` for an
empty name or one that the runtime does not know: then the schedule is `null` and nothing is
raised. `reminderTimeZone` is empty until a client writes the browser's zone
([answers-and-client.md](answers-and-client.md)).

- One `Intl.DateTimeFormat` per zone. The offset of a UTC day is kept when its first and its last
  instant have the same offset; on the day of a change, every instant asks the formatter. This
  takes it that no zone changes its offset twice within one UTC day.
- `toInstant()`: a local time that exists twice counts the first time; a time in a gap counts
  later by the length of the gap, as a browser counts both.
- `reminderAllDayTime` is the time of day of a start without a time, 09:00 when the option does
  not read (`readAllDayTime()`).

## The schedule

`getReminderSchedule(definition, context)` is one pure function of the definition, the zone, the
all-day time, the answer, `effectiveSince` and now:

1. An occurrence is raised only if its end comes after `effectiveSince`, or if a snooze names it.
   `effectiveSince` later than now counts as now.
2. A state removes occurrences: `dismissed` those up to its own, `snoozed` those before its own,
   which is due at `until` instead.
3. The current occurrence is the latest one left whose due time has come. Of two occurrences due
   at one instant, where a zone skipped a date, it is the later one.
4. Its `raisedAt` is its due time: the start at the all-day time for a whole day, minus the lead
   time, its days on the local clock and then its minutes.
5. The next wake is the earliest due time ahead that can change the current occurrence: the next
   occurrence, or the `until` of a snooze that has not ended.
6. A reminder with nothing current and nothing ahead is finished.
7. A finished reminder whose last occurrence has ended is over. The service keeps such a reminder
   only for its card: its state decides no raise.

- **The end of an occurrence**: its end when the event has one (a whole day always has one), else
  its start. So a timed occurrence without an end, added after its start, is never raised, and
  one with an end is raised until the end.
- **`effectiveSince`** (`getEffectiveSince()`): the newest date among the rows of the reminder
  (for the longhand: its start date, start time and rule labels with their `#calendar:` renames,
  its lead time label, and every `#reminder` label that reaches the note, a shorthand one too;
  for a shorthand: its own label), every `template` and `inherit` relation of the walk, and the
  times of the activation records that count for it. Each row counts by the date of the way
  that carried it first. So adding a reminder, a template or a parent never raises occurrences
  that ended before, and removing an opt-out does not raise those that ended under it.
- **A row dated ahead** of the clock counts as now. A timed occurrence without an end or a lead
  time then stays silent while that row lies ahead. Sync dates only the entity change of such a
  row by its own clock (`clampDate()`), never the row's `utcDateModified`, so the row counts as
  now on every device that receives it, until the clocks reach its date.
- **Saving a row again moves `effectiveSince`.** A reminder that came due while no instance ran is
  not raised if one of its rows is saved again before an instance raised it, or, for a reminder
  whose rows reach the note from a parent, if the note moved. `changeEvent()` of the calendar
  saves every date label that has a value at every drag and resize, unchanged ones too.

## The search by reminder date

`note.reminder = <range>` (`search/services/reminder_range.ts`,
`search/expressions/reminder_comparison.ts`) finds the notes whose reminders, as
`readNoteReminders()` gives them, have an occurrence in the range:

- **The range** is two local times, both included, from `parseReminderRange()`: a date, a date
  and time, a time, a month, a year or `NOW`/`TODAY`/`MONTH`/`YEAR` with an offset, alone or two
  joined by `->` or `→`. "Today" and "now" are those of the process clock (`readProcessClock()`),
  as `resolveConstantOperand()` reads them for the other comparisons, not the reminder zone.
  `NOW ± n` adds its seconds to the instant; the others count on the calendar. An end with a
  time alone is on the date of the start, or on the day after when it comes before the start.
- **A match** (`matchesRange()` of `schedule.ts`): an occurrence matches when its span
  `[start, start + length)` overlaps the range, the end excluded and a length of one minute at
  least, or when its advance time lies in the range: the start, at the all-day time for a whole
  day, minus the lead time, on the wall clock. The scheduler can ring at another minute on the
  night of a clock change; the search answers the calculation that the User Guide describes.
  All occurrences have the same length and the same distance to their advance time, so two
  windows of starts decide, whatever the length of the range. `matchesRange()` asks
  `findOccurrenceInRange()`, which also serves the query of scripts: the earliest start in each
  window at or after a cutoff (`getOccurrenceAfter()`), the earlier of the two, then checked
  against the end of its series: `rule.until` directly, the end of a counted rule only where
  `isSurelyWithinCount()` cannot place the candidate.
- **What counts**: answers and `effectiveSince` do not, nor the category switch or an unset
  zone. An archived note, a template and a note hidden on every path have no reminders, also
  when the search includes them. Two labels with the same key are one reminder, the first.
- **One state per query** (`ReminderQueryState`, made by `parse()`): the clock, the candidates,
  the options and the reminders of each note are read once, at their first use, for every
  comparison of the query and both passes of a progressive search. An empty input reads none.
- **A query in error finds no note** once it compares `reminder`: the branch counts itself in
  `SearchContext.strictClauseCount` before it refuses, and `usesReminderProperty()` reads the
  lexer's tokens for the comparisons that the parser never reaches (a bracket without its pair,
  an error earlier in the level). `findResultsWithQuery()` compares `errorCount` before and
  after, so the error of an earlier query on a reused context refuses nothing.
- **Share pages** (`noteFilter` set) refuse the property, and with it the whole query.

A change of the schedule, the definitions, the walk or the candidates changes what the search
finds as well as what the service raises (see [checklists.md](checklists.md)).

## Faults and notices

- A label that defines no reminder is a fault: `unreadable` or `unsupported`. The service raises
  the notice `trilium:reminders:fault:<hash>` of the note (`low`, `standard`) only for a label at
  fault that the note owns and that was saved within the last ten minutes (and less than an hour
  ahead), dated at that label: every instance raises one generation, and a label that arrives
  with an old date, by sync or in a restored database, raises nothing. An importer saves its
  labels under the current date, so a faulty label in an import raises the notice. The notice
  goes once the note has no fault.
- More reminders due than slots: the notice `trilium:reminders:more`, raised while more reminders
  wait at the cap than slots are free, dismissed when that ends.
- A reminder past the limits (50 lead times, 50 shorthands) is left out without a notice.
