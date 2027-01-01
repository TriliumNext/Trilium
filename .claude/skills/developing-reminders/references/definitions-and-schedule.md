# Definitions and the schedule

What this file says of `#reminder` and of the labels of an event holds for every class of
reminders under its own names, except for what a class lacks or declares
([classes.md](classes.md)).

How labels become reminders (`definitions.ts`, `label_walk.ts`, commons `label_order.ts`,
`shorthand.ts`, `durations.ts`, `recurrence_rules.ts`, `event_dates.ts`) and which occurrence is
due (`schedule.ts`, commons `zone.ts`). Everything here is computed by every instance alike, so a
change of a rule after a release is a change of the sync protocol ([contracts.md](contracts.md)).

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
- **One pass per reading.** A pass keeps every list that it computed, and what the callbacks of the
  classes read for every note (`shared`): the service makes one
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
| `#recurrenceException` | every label of the walk, no `#calendar:` rename; with a rule only, an existing `YYYY-MM-DD` each (`withExceptions()`), the rest ignored without a fault. Not in the key and not among the dated rows, so a skip moves neither the states nor `effectiveSince`; in the revision |
| `#reminder:notifyBeforeStart`, `#reminder:notifyInAdvance` (its alias) | as one list in the order of the walk, the first 50: one reminder of the edge `start` per notice; without any, one at the start (`0m`) |
| `#reminder:notifyBeforeEnd` | the same for the edge `end`, but without any, none; read only for an event with an end (below), so a value that does not read is no fault on an event without one |
| `#reminder:snooze` | the first; a value that is no snooze duration is a fault, and the note has no longhand |
| `#reminder:priority` | the first; `low`, `medium` or `high` in any case, empty as not set (`medium`); another value is a fault, and the note has no longhand |
| `#reminder:askForReschedule`, `#reminder:trackOngoingProgress` | the first: present with any value but `false` |
| `#reminder:description`, `#notificationGroup` | the first, when not empty (the group also for shorthands) |

- `#reminder:trackOngoingProgress` (and the shorthand flag `trackOngoingProgress`) is read into
  the definition; nothing uses it yet: it is the place of a later milestone's progress bar.
  Until then its switches are commented out, in `ReminderEditor.tsx` and `ReminderFields.tsx`.
- The dates go through `checkEventDates()` (below); a fault is `unreadable`. A `#recurrence` that
  `parseSimpleRule()` refuses is `unsupported`. A notice that does not read is a fault of that
  notification alone.
- **`off` wins inside an edge** as `#reminder=off` wins for the whole longhand: an `off` among the
  labels of an edge, from wherever it comes and at any place in the walk, gives that edge no
  reminder, and the other labels of the edge are not read. So a calendar can give every event a
  notification about the end and one event opts out with its own `#reminder:notifyBeforeEnd=off`;
  an event cannot switch on an edge that its calendar switches off, but a shorthand on it can.
  Removing such an `off` writes an activation record of the kind `start` or `end` (`OFF_LABELS` of
  `activation.ts`; see [contracts.md](contracts.md)).
- A longhand without a notification time (the start `off`, no end) defines nothing and is no
  fault.
- One reminder per key: two lead times that format alike (`1h30m`, `90m`) are one reminder, and
  a label under the alias and one under the new name with one lead time are one reminder.
- **The rows of a definition.** The notice label is in `datedRows`. A definition of the edge
  `end` also has, in `datedRows`, the rows of the end that its key reads: the end date, and the
  end time when the start has a time, so an end written after it has passed raises no card. A
  shorthand keeps `[ label ]`.
- **One source, one priority**: the notifications about the start and about the end of a source
  share its priority, its description, its snooze and its group. The priority is the
  `attentionLevel` of the live card (the entries and the notices stay `standard` and `low`), and
  it is not in the key: a card that waits keeps the level it was raised with, and the labels count
  for the next raise.

## The shorthand

A `#reminder` that the note **owns**, with any other value, defines up to two reminders: one of
the edge `start`, unless `notifyBeforeStart` is `off`, and one of the edge `end`, when
`notifyBeforeEnd` is not `off` and the event has an end (below). Up to 50 labels per note, so up
to 100 shorthand reminders. A label that gives neither defines nothing and is no fault. A shorthand
that reaches the note from a parent or a template defines nothing there.

```
value = start [ arrow end ] { item } [ "|" description ]
start = date [ time ] | date "T" time        date = YYYY-MM-DD, time = H:mm or HH:mm
arrow = "->" | "→"
end   = date [ time ] | time
item  = "RRULE:" ... | "EXDATE:" ... | "RDATE:" ... | "EXRULE:" ...
      | "notifyBeforeStart=" notice | "notifyInAdvance=" notice | "notifyBeforeEnd=" notice
      | "priority=" priority | "snooze=" duration | "anchorId=" [A-Za-z0-9_-]{1,32}
      | "notifyBeforeStart" | "notifyBeforeEnd" | "askForReschedule" | "trackOngoingProgress"
      | an unknown name, kept for a later version
notice   = "on" | "off" | duration     ; any case, trimmed; "on" is 0m
priority = "low" | "medium" | "high"   ; any case, trimmed
```

- `notifyInAdvance` is the alias of `notifyBeforeStart` (`aliases` of the class in `classes.ts`),
  read until it goes, written by nothing. A bare `notifyBeforeStart` or `notifyBeforeEnd` reads as
  `on`. Without the items, `ShorthandReminder` has `notifyBeforeStart` `0m`, `notifyBeforeEnd` `off`
  and `priority` `medium`.
- An item twice is `duplicate`; the alias counts as `notifyBeforeStart` and the bare word as its
  item, so `notifyInAdvance=1d notifyBeforeStart=2d` and `notifyBeforeEnd notifyBeforeEnd=10m` are
  both `duplicate`. An empty value (`notifyBeforeEnd=`) is `invalid-duration`.
- `formatReminderShorthand()` writes the three items in one form, after the rule and before
  `snooze=`: `notifyBeforeStart=off` or `=<duration>` and nothing for `on`; `notifyBeforeEnd=on`
  or `=<duration>` and nothing for `off`; `priority=low` or `=high` and nothing for `medium`. It
  never writes the alias.

- `parseReminderShorthand()` reads in one pass, splits at spaces, tabs and line breaks before the
  first `|`, never throws, and answers the reminder with the position of each token
  (`ShorthandToken`), or a fault with its position. Names are read in any case.
- Faults: `too-long` (over 1,000 characters), `no-start`, `invalid-date`, `invalid-time`,
  `invalid-end`, `end-before-start`, `misplaced` (a date, a time or an arrow among the items),
  `duplicate` (a known item twice), `invalid-duration`, `invalid-priority`, `invalid-anchor`, `unsupported-rule` (any
  rule line other than one simple `RRULE:`). `unsupported-rule` gives the `unsupported` fault of
  the note; the others give `unreadable`.
- **A rule needs its `RRULE:` prefix.** In a shorthand, `FREQ=DAILY` alone is an unknown item,
  ignored, and the reminder fires once without any notice. In the longhand, a `#recurrence`
  without the prefix is `unsupported`, and the note has no longhand reminder.
- `parseReminderStart()` reads a start alone, as a new date of a Dismiss takes it;
  `parseReminderDates()` reads a start with an end as the shorthand writes it after its arrow, as
  the internal Dismiss takes them, and `formatReminderEnd()` writes such an end.
  `replaceShorthandDates()` writes new dates into the tokens of a value and leaves every other
  character as it was.
- An unknown item is kept, so a value that a later version understands still defines a reminder
  here, without the item.

## One reminder per key

`readRemindersFrom()` reads the longhand of each class first, then the note's own shorthand labels
of every class in the order of the walk, and keeps the first definition of each key. The class is in
the key, so a reminder and a due date never take one from each other. A shorthand notification with
the key of a longhand one is therefore dropped, and the longhand's description, priority and snooze
count. The other notification of the same label still counts when its key differs. Beside the
longhand of a meeting on 16 March 2027 from 09:00 to 10:00, the label `#reminder="2027-03-16 09:00
-> 11:00 notifyBeforeEnd"` keeps its notification about the end and loses the one about the start.
`anchorId=` gives a label other keys. The methods of scripts refuse a write that would take a key
from another source (`already-defined`), and a read object of such a label keeps the dropped edge in
its fields ([answers-and-client.md](answers-and-client.md)).

## Durations

`parseReminderDuration(text, "lead" | "snooze")`: pairs of a whole number and `d`, `h` or `m`,
each unit once, in any order, with or without spaces between the pairs (`1d`, `24h30m`,
`24h 30m`). At most 366
days; a snooze lasts at least a minute, a lead time can be `0m`. Days are calendar days in the
reminder zone, kept apart from the minutes. `formatReminderDuration()` writes days and minutes
only (`1d30m`, `90m`), the form that the key hashes.

`parseReminderNotice(text)` reads a notice: `on` is the lead time `0m`, `off` is `"off"`, and
anything else is a lead duration, or `null`. `true`, `false`, `yes` and `no` are no notices.

## Recurrence

`parseSimpleRule()` reads only what the calendar's _Repeats_ editor writes: one line
`RRULE:FREQ=DAILY|WEEKLY|MONTHLY|YEARLY` with `INTERVAL` (1 to 1,000), `BYDAY` for a weekly rule,
and `COUNT` (1 to 10,000) or `UNTIL` (years 1900 to 9999, a `Z` read as local time). Anything
else (a rule set, another parameter, a second line) is `null`. Occurrences are local times at the
start's time of day, as `rrule` gives them: a date that does not exist is skipped, and a start
that the rule does not match is no occurrence, except for a class with `countsStart`
(`withCountedStart()`). Each question takes constant time, except
`getLastOccurrence()` of a rule with `COUNT`, which steps through every occurrence: up to about
10 ms for a monthly rule of 10,000. So `schedule.lastOccurrence` of a definition is a getter,
which steps at its first read and keeps the value, and `lastOccurrences` of `definitions.ts`
keeps the answers of counted rules by start and rule for every reader: up to 10,000 keys, the
one read longest ago dropped first. Its value is a pure function of its key, so it never goes
stale. The key includes the rule's `exceptions`: the days that `#recurrenceException` skips,
which `getOccurrenceAtOrBefore()` and `getOccurrenceAfter()` step over and which still count
towards `COUNT`, as an `EXDATE` does. `isSurelyWithinCount()` tells without stepping that an occurrence lies inside the count,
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

## When an event has an end

A reminder of the edge `end` needs an event with an end, which **is an end after the start**,
with `EventTimes` of `checkEventDates()`:

- A start with a time: `end !== null && end > start`.
- A start without a time: its last day comes after its first day. The last day is
  `Math.floor(end / MINUTES_PER_DAY) - 1`: the end date as written, or the day of the start.

A start without a time uses no end time: `2027-03-16 -> 2027-03-18` and
`2027-03-16 -> 2027-03-18 17:00` both end on 18 March, and `2027-03-16 -> 17:00` has no end.
`2027-03-16 -> 2027-03-16` is one day and has none either. `getEndAnchor(times)` of
`definitions.ts` gives the anchor that the key hashes (the date and time of the end, or the last
day), or `null`; the methods of scripts read the same test for `no-end`. The test itself is
`getAnchorDistance(times)` of commons `event_dates.ts`: the local minutes from the anchor of the
start to that of the end, or `null`. The calendar's reminder row reads it too, to offer the end
and to limit its lead time, so a notification about the end never comes before the start there.

`applyEndRules()` still adds the end time to the midnight that ends the last day, because the
calendar draws with it. The end time must not count for a reminder, so `toDefinition()` gives
`schedule.end` of a start without a time the midnight after the last day,
`(lastDay + 1) * MINUTES_PER_DAY`, in the definitions of both edges: rule 1, rule 7 and the span
of the search read it.

## The zone and the all-day time

Commons `reminders/zone.ts`. `getReminderZone(name)` keeps one `ReminderZone` per name, or answers
`null` for an empty name or one that the runtime does not know: then the schedule is `null` and
nothing is raised. `reminderTimeZone` is empty until a client writes the browser's zone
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
4. Its `raisedAt` is its due time: the anchor of the occurrence minus the lead time, its days on
   the local clock and then its minutes. The anchor is `getAnchorOffset(definition, allDayTime)`
   local minutes after the start of the occurrence: for the edge `start` (or no end), `0`, or the
   all-day time for a whole day; for the edge `end`, `end - start` for a timed start, and for a
   whole day the all-day time of the last day, `lastDay * MINUTES_PER_DAY - start + allDayTime`.
   `getDueTime(definition, occurrence, { zone, allDayTime })` gives the due time of one
   occurrence, which `isScheduledLast()` of `answers.ts` compares. The commit raises it later only
   after a newer generation of an earlier occurrence ([service.md](service.md)).
5. The next wake is the earliest due time ahead that can change the current occurrence: the next
   occurrence, or the `until` of a snooze that has not ended.
6. A reminder with nothing current and nothing ahead is finished.
7. A finished reminder whose last occurrence has ended is over. The service keeps such a reminder
   only for its card: its state decides no raise.
8. A pause of the callback of a class silences occurrences: a silent one is never current, and the
   next wake is that of a later one. A snooze that counts no more, as a pause ended it or the
   series lacks its occurrence, counts as a Dismiss ([classes.md](classes.md)).

- **The end of an occurrence**: its end when the event has one (a whole day always has one, at the
  midnight after its last day), else its start. It is about the event, not the notification, so
  `getEnd()` and `getLastEnd()` of `Series` keep `timeOfDay`.
- **For the edge `end`**: a label written after the end raises no card, and one written during
  the event raises the card of the end when it is due. A reminder about the end that came due
  while Trilium was closed is raised late, as one of the start is; when both came due, both cards
  come. A lead time longer than the event puts the notification about the end before the start,
  which nothing forbids. So a timed occurrence without an end, added after its start, is never raised, and
  one with an end is raised until the end.
- **`effectiveSince`** (`getEffectiveSince()`): the newest date among the rows of the reminder
  (for the longhand: its start date, start time and rule labels with their `#calendar:` renames,
  its notice label, the end date and time for the edge `end`, and every `#reminder` label that reaches the note, a shorthand one too;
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

`note.hasReminderFor(<range>)` is a search function: an entry of `SEARCH_FUNCTIONS`
(`search/services/search_functions.ts`), whose expression is in
`search/expressions/reminder_comparison.ts`. It finds the notes whose reminders, as
`readNoteReminders()` gives them, have an occurrence in the range:

- **The range** is two local times, both included, from `parseDateRange()`
  (`search/services/date_range.ts`), which `note.isEditedOn()` reads too: a date, a date
  and time, a time, a month, a year or `NOW`/`TODAY`/`MONTH`/`YEAR` with an offset, alone or two
  joined by `->` or `→`. "Today" and "now" are those of the process clock (`readProcessClock()`),
  as `resolveConstantOperand()` reads them for the other comparisons, not the reminder zone.
  `NOW ± n` adds its seconds to the instant; the others count on the calendar. An end with a
  time alone is on the date of the start, or on the day after when it comes before the start.
- **A match** (`matchesRange()` of `schedule.ts`): an occurrence matches when its span
  `[start, start + length)` overlaps the range, the end excluded and a length of one minute at
  least, or when its advance time lies in the range: the anchor of the definition (`getAnchorOffset()`)
  minus the lead time, on the wall clock. The edge `start` matches by its advance time only with
  a lead time above zero, since a notification at the start lies in the span; the edge `end`
  always does, since the span excludes the end, so `note.hasReminderFor(2027-03-16 11:30)` finds a
  meeting from 10:00 to 11:30 that notifies at its end. The advance time is not the due time,
  which counts the minutes of a lead time as real time: the two differ across a clock change. The scheduler can ring at another minute on the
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
- **A query in error finds no note** once it calls a search function: `parseFunction()` of
  `parse.ts` counts the call in `SearchContext.strictClauseCount` before it refuses, and
  `usesSearchFunction()` reads the lexer's tokens for the calls that the parser never reaches (a
  bracket without its pair, an error earlier in the level). `findResultsWithQuery()` compares
  `errorCount` before and after, so the error of an earlier query on a reused context refuses
  nothing.
- **The call takes the range as one value.** An operator after the name or after the brackets, a
  second value after a comma and brackets inside the value are each an error of the query.
- **Share pages** (`noteFilter` set) refuse the function (`buildHasReminderFor()`), and with it
  the whole query.
- `note.isDueOn(<range>)` finds the due dates of notes, those that do not notify among them
  ([classes.md](classes.md)). It shares the range and the state of the query.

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
- A reminder past the limits (50 notices per edge, 50 shorthand labels) is left out without a
  notice.
