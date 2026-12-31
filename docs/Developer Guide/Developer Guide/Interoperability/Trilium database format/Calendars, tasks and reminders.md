# Calendars, tasks and reminders
Calendar events, tasks and day notes are ordinary notes. [Labels](Attributes.md) give them their dates, their states and the rules by which they repeat. The content of such a note can be anything, and Trilium never reads a date out of it.

These labels have the same meaning on every note, whether or not it is below a calendar or a Task List. [Calendars](Note%20types/Collections.md?bookmark=calendars) and [Task Lists](Note%20types/Collections.md?bookmark=task-lists) are ways to show the notes that have these labels. Unless this page says otherwise, a label also counts when the note [inherits](Attributes.md?bookmark=inheritance) it. For example, a calendar can give a reminder to all its events.

## Dates and times in labels

| Value | Form | Example |
| --- | --- | --- |
| Date | `YYYY-MM-DD` | `2026-12-26` |
| Time | `HH:mm`, from `00:00` to `23:59` | `09:30` |
| Date and time, in `taskCompletedDate` | `YYYY-MM-DDTHH:mm:ss`, followed by the offset from UTC | `2026-12-26T13:03:22+02:00` |

*   **Dates and times have no time zone.** They are what the calendar and the clock of the user show. An event with `#startTime=09:00` is at nine o'clock on every device, even after the user travels to another time zone. A program must not convert these values to UTC or from it. Only `taskCompletedDate` is a point in time.
*   Only [reminders](#reminders) need the point in time of such a date. For them, Trilium uses the time zone in the [option](Options.md) `reminderTimeZone`, such as `Europe/Bucharest`.
*   A writer uses two digits for the month, the day, the hour and the minute. A reader also accepts an hour with one digit, such as `9:30`. Trilium's Task List doesn't show such a time.
*   A date, a time, a rule or a state with an empty value is the same as a missing label. Trilium writes the empty value when the user clears something that the note inherits, because the note can't remove an inherited label.
*   A reader treats a value in another form as missing, and also a date that doesn't exist, such as `2026-02-30`. It still shows or exports the text of the value, because the user might have typed it. Trilium differs here: its calendar doesn't show an event with an unreadable `startTime`, and shows `2026-02-30` on 2 March. An event or a task with an unreadable date or time has no reminder.

### Which label counts

A note can have or inherit the same label several times. For most labels of events and reminders, Trilium then uses the first one in a fixed order, which is the same on every device:

1.  The labels of the note itself, by `position`, then by `attributeId`.
2.  The inheritable labels from its parents, by the `branchId` of the branch to each parent. For the labels of each parent, these three steps apply again.
3.  The labels from its templates, which are the targets of the relations `~template` and `~inherit`. The relations with these two names are sorted together, in the same way as the labels in steps 1 and 2.

So a label of the note itself with the position 20 counts before an inherited one with the position 10. Only the sort keys differ from the [rules of the inheritance](Attributes.md?bookmark=inheritance), which sort attributes by `utcDateModified` and parents by `notePosition`. IDs are compared by the codes of their characters, as SQLite does.

The order applies to these labels:

*   `startDate`, `startTime`, `endDate`, `endTime` and `recurrence` of an [event](#events). The order also applies to the five labels that [give them other names](#labels-with-other-names), such as `calendar:startDate`, and to the labels that their values name.
*   The [options of a reminder](#options-of-a-reminder), such as `reminder:priority` and `notificationGroup`. All the labels `reminder` and `due` count, and so do all the labels for `notifyBeforeStart` and `notifyBeforeEnd`. For these, the order only decides which 50 Trilium reads when there are more, and which one it keeps when two of them give the same reminder.
*   `dueDate`, `dueTime`, `taskRecurrence` and `taskState` of a [task](#tasks), but only for its notifications and for the [search function](Note%20types/Saved%20searches.md?bookmark=search-functions) `isDueOn`.

A Task List, a board and a table read the labels of a task in the [usual order](Attributes.md?bookmark=several-attributes-with-the-same-name). With two labels `dueDate`, the list can therefore show one date, and the notification can come on the other.

## Day notes

A _journal_ has a note for each day, under notes for the months and the years. The user writes in the note of the day, and can put other notes under it. Trilium creates each of these notes when it is needed. This journal has one day:

```
Journal                    #calendarRoot        #sorted
    2026                   #yearNote=2026       #sorted
        12 - December      #monthNote=2026-12   #sorted
            26 - Saturday  #dateNote=2026-12-26
```

Each level has a label of its own, which identifies the note:

| Note | Label | Value | Parent |
| --- | --- | --- | --- |
| Year | `yearNote` | `2026` | The root of the journal |
| Quarter, only when the root has the label `enableQuarterNote` | `quarterNote` | `2026-Q4` | The year |
| Month | `monthNote` | `2026-12` | The quarter, or the year |
| Week, only when the root has the label `enableWeekNote` | `weekNote` | `2026-W52`: see [Week numbers](#week-numbers) | The month |
| Day | `dateNote` | `2026-12-26` | The week, or the month |

*   **The root** is the note with the [flag](Attributes.md?bookmark=values) `calendarRoot`. It can have any title and any type, and a document needs only one. If there are several, Trilium uses the note whose own label is the first in the [usual order](Attributes.md?bookmark=several-attributes-with-the-same-name). A workspace, which is a note with the label `workspace`, can have a journal of its own below it. The root of that journal has the flag `workspaceCalendarRoot`. When Trilium looks for the journal itself, for example to open today's note, it uses this one only while the user has [hoisted](Attribute%20reference.md?bookmark=opening-a-note) the workspace. The [calendar view](Note%20types/Collections.md?bookmark=calendars) of a journal always uses its own day notes.
*   **The label counts, and not the title or the parent.** Users rename the notes and move them. In the demo document, the day note with `#dateNote=2021-12-24` has the title `24 - Sunday - Christmas Eve!`, although this day was a Friday.
*   The five labels must be on the note itself, and must not be inheritable. Otherwise, every note below would count as a note of the same date.
*   Trilium creates these notes with the type `text`, the MIME type `text/html` and no content, unless the root has [templates](#templates-for-new-notes) for them.
*   Notes with these labels can also be outside of a journal, as in the demo document. Trilium doesn't find them when it looks for a date, but the label still names their day, month or year.
*   `calendarRoot`, `workspaceCalendarRoot`, `enableQuarterNote` and `enableWeekNote` are on with every value, even with `false`. Only the view of a [calendar](Note%20types/Collections.md?bookmark=calendars) is different: with the value `false` in one of the first two labels, it shows events instead of the day notes.
*   A week that begins in one month and ends in the next one is in both. It is one note with two branches, so its days also appear in both months.

This is a journal with quarters and weeks, after Trilium created the notes for 26 and 31 December 2026. Each box shows the value of the label. The second week begins in December and ends in January, so it is in both months:

```mermaid
flowchart TD
    root["Journal"] --> y2026["2026"]
    root --> y2027["2027"]
    y2026 --> q4["2026-Q4"]
    y2027 --> q1["2027-Q1"]
    q4 --> dec["2026-12"]
    q1 --> jan["2027-01"]
    dec --> w52["2026-W52"]
    dec --> w1["2027-W01"]
    jan --> w1
    w52 --> d26["2026-12-26"]
    w1 --> d31["2026-12-31"]
```

### Finding a day note

Trilium looks for the label and the value, anywhere below the root. For the `+`, see [Index selection in large documents](Reading%20a%20database.md?bookmark=index-selection-in-large-documents):

```sql
SELECT notes.noteId, notes.title
FROM attributes
JOIN notes ON notes.noteId = attributes.noteId
WHERE attributes.type = 'label' AND attributes.name = 'dateNote' AND attributes.value = :date
  AND +attributes.isDeleted = 0 AND +notes.isDeleted = 0;
```

*   In a document with several journals, take the note that is below the root of the right one.
*   Write only one note for each date. If there are several, Trilium uses one of them, but a reader must not leave out the others.
*   Don't archive the notes of a journal. Trilium doesn't find a note that has or inherits the label `archived`, and creates a second note for the same date.
*   To list the days in their order, sort by the value of `dateNote`. The positions in the tree follow the titles. For example, in the week from 31 March to 6 April 2025, `01 - Tuesday` comes before `31 - Monday`.

### Adding a day note

1.  Find the root. If there is none, add a note under `root`, with the labels `calendarRoot` and `sorted`. Trilium gives it the title `Calendar`, the type `text`, the MIME type `text/html` and no content.
2.  Go through the levels of the journal, from the year down to the day. For each one, look below the root for the note with the right label and value. Use an existing note wherever it is.
3.  [Add the note](Notes%20and%20branches.md?bookmark=adding-a-note) if it is missing, under the note of the level above, with its label. Every note except the day note also gets the label `sorted`.
4.  Give each new note its [title](#titles-of-new-notes), its [position](Sorted%20children.md) and, if the root has one for this level, its [template](#templates-for-new-notes).

The parent of a new week is the month of its first day. If the last day is in another month, add a second branch under that month, and create the month first if it is missing.

### Titles of new notes

The root can have a pattern for the titles of each level. A pattern is a label of the root itself, and an inherited one has no effect:

| Label of the root | Default pattern | Example |
| --- | --- | --- |
| None: the title of a year is always the year. The label `yearPattern`, which some documents have, has no effect. | `{year}` | `2026` |
| `quarterPattern` | `Quarter {quarterNumber}` | `Quarter 4` |
| `monthPattern` | `{monthNumberPadded} - {month}` | `12 - December` |
| `weekPattern` | `Week {weekNumber}` | `Week 52` |
| `datePattern` | `{dateNumberPadded} - {weekDay}` | `26 - Saturday` |

A pattern can use the placeholders of its own level and of the levels above it. Trilium copies all other text into the title, including an unknown placeholder. These are the placeholders:

| Placeholder | For 5 February 2026 | First level that can use it |
| --- | --- | --- |
| `{year}` | `2026` | Year |
| `{quarterNumber}`, `{shortQuarter}` | `1`, `Q1` | Quarter |
| `{isoMonth}`, `{monthNumber}`, `{monthNumberPadded}` | `2026-02`, `2`, `02` | Month |
| `{month}`, `{shortMonth3}`, `{shortMonth4}`: the name, and its first three or four characters | `February`, `Feb`, `Febr` | Month |
| `{weekNumber}`, `{weekNumberPadded}`, `{shortWeek}`, `{shortWeek3}` | `6`, `06`, `W6`, `W06` | Week |
| `{isoDate}`, `{dateNumber}`, `{dateNumberPadded}`, `{ordinal}` | `2026-02-05`, `5`, `05`, `5th` | Day |
| `{weekDay}`, `{weekDay3}`, `{weekDay2}`: the name, and its first three or two characters | `Thursday`, `Thu`, `Th` | Day |

*   In the title of a week, `{year}` is the year of the week number. The other placeholders belong to the first day of the week.
*   The names of the months and the days, `{ordinal}`, and the words `Quarter` and `Week` are in the language that was set in the option `locale` when Trilium created the note. In German, for example, `{ordinal}` is `5.`.
*   A changed pattern has no effect on existing notes.

### Templates for new notes

The root can have the relations `yearTemplate`, `quarterTemplate`, `monthTemplate`, `weekTemplate` and `dateTemplate`. As with the patterns, an inherited one has no effect. Each one points to a template. A new note of this level gets a relation `~template` to it, with everything else that belongs to a [note made from a template](Attributes.md?bookmark=templates): the type, the content and the children of the template.

### Week numbers

A week is `<year>-W<number>`, with two digits for the number. Which week is the first one of a year depends on three options:

| Option | Values | Default |
| --- | --- | --- |
| `firstDayOfWeek` | `1` for Monday to `7` for Sunday. An older value `0` also means Sunday. | `1` |
| `firstWeekOfYear` | `0`: the week with 1 January. `1`: the first week with at least 4 days in the year. `2`: the first week with at least `minDaysInFirstWeek` days in the year. | `0` |
| `minDaysInFirstWeek` | `1` to `7`. It only counts when `firstWeekOfYear` is `2`. | `4` |

To compute the week of a date, let `start(d)` be the day on which the week of the day `d` begins. It is the latest day, not later than `d`, that falls on the weekday `firstDayOfWeek`.

1.  Week 1 of a year Y begins on `start(1 January Y)` when `firstWeekOfYear` is `0`, and on `start(4 January Y)` when it is `1`. When it is `2`, week 1 begins on `start(1 January Y)` if at least `minDaysInFirstWeek` days of this week are in the year Y, and 7 days later otherwise.
2.  The year of the week is the latest year whose week 1 doesn't begin after `start(d)`. It can differ from the year of the date.
3.  The number is the number of days from the beginning of week 1 to `start(d)`, divided by 7, plus 1.

| Date | With the default options | With `firstWeekOfYear` set to `1` |
| --- | --- | --- |
| 26 December 2026 | `2026-W52` | `2026-W52` |
| 31 December 2026 | `2027-W01` | `2026-W53` |
| 4 January 2027 | `2027-W02` | `2027-W01` |

The last column is ISO 8601, but the default isn't. When the user changes the options, the existing notes keep their numbers, so a journal can have both kinds.

## Events

An event is a note with the label `startDate`:

```
Trip calendar          #viewType=calendar
    Dentist            #startDate=2026-05-07  #startTime=10:30  #endTime=11:15
    Trip to Rome       #startDate=2026-05-12  #endDate=2026-05-15
    Book club          #startDate=2026-05-05  #startTime=19:00  #recurrence="RRULE:FREQ=WEEKLY;INTERVAL=2"
```

| Label | Value | When it is missing |
| --- | --- | --- |
| `startDate` | Date | The note isn't an event. |
| `startTime` | Time | The event lasts whole days. |
| `endDate` | Date: the last day of the event. This day is still part of it. | The event ends on the day of its start. |
| `endTime` | Time | The event has a start and no length. |
| `recurrence` | A [rule](#recurrence) | The event takes place once. |
| `recurrenceException` | Date: a day that the series [skips](#skipped-and-moved-dates). One label for each date. | The series skips no date. |

*   Without `startTime`, an `endTime` has no meaning.
*   If `endTime` is earlier than `startTime`, and there is no later `endDate`, the event ends on the next day.
*   A writer that gives an `endDate` to an event with a `startTime` must write the `endTime` too. Without it, a calendar ends the event at the beginning of the last day, and a reminder about the end comes at the end of this day.
*   An `endDate` before `startDate` is an error. A reader ignores the end, as Trilium's calendar does, and the event has no reminder. There is one exception: when `endDate` is the day before, and `endTime` isn't earlier than `startTime`, the event ends at `endTime` on the day of its start.
*   When the user removes an event from the calendar but keeps the note, Trilium removes only `startDate`. The other labels stay, and the note isn't an event anymore.
*   A note with the label `template` is a [template](Attributes.md?bookmark=templates) for new events, and not an event.
*   A calendar that is the root of a [journal](#day-notes) shows the day notes and their children, each on the date of the day note. It doesn't read `startDate`.
*   Of these labels, only `recurrenceException` can occur several times. When a note has or inherits another one twice, [the first one counts](#which-label-counts).

This statement lists all events of the document, from their own labels. A calendar shows only the ones [below it](Note%20types/Collections.md?bookmark=the-items). The statement needs SQLite 3.25 or later, and it finds neither inherited labels nor [labels with other names](#labels-with-other-names):

```sql
WITH labels AS (
    SELECT noteId, name, value,
           row_number() OVER (PARTITION BY noteId, name ORDER BY position, attributeId) AS number
    FROM attributes
    WHERE type = 'label' AND +isDeleted = 0
)
SELECT notes.noteId, notes.title,
       max(CASE WHEN labels.name = 'startDate' THEN labels.value END) AS startDate,
       max(CASE WHEN labels.name = 'startTime' THEN labels.value END) AS startTime,
       max(CASE WHEN labels.name = 'endDate' THEN labels.value END) AS endDate,
       max(CASE WHEN labels.name = 'endTime' THEN labels.value END) AS endTime,
       max(CASE WHEN labels.name = 'recurrence' THEN labels.value END) AS recurrence
FROM notes
JOIN labels ON labels.noteId = notes.noteId AND labels.number = 1
WHERE +notes.isDeleted = 0
GROUP BY notes.noteId
HAVING startDate <> '' AND max(labels.name = 'template') = 0
ORDER BY startDate, startTime;
```

### Labels with other names

A calendar can take the dates of its events from other labels. The value of `calendar:startDate`, `calendar:endDate`, `calendar:startTime`, `calendar:endTime` or `calendar:recurrence` is the name of the label to read instead of the usual one, without the `#`. These five are usually inheritable labels of the calendar.

For example, when a Task List has the inheritable labels `#calendar:startDate=dueDate` and `#calendar:startTime=dueTime`, a calendar above it in the tree shows its tasks on their due dates. When the label with the other name is missing or empty, the usual label counts. A program that changes the date of such an event writes it into the label with the other name, as Trilium does. The label `reminder` of an event uses the same dates, but the label `due` of a task always uses `dueDate` and `dueTime`.

### The title of an event

A calendar shows the title of the note, unless one of these labels changes it:

*   **`calendar:title`** is the name of a label or of a relation of the note. The value of the named label is then the title. For a relation, it is the title of the target note, and several relations with this name give several events. If the target note itself has a `calendar:title` that names a label, the value of that label is used. For an event without the named label or relation, or with an empty label, the calendar shows the title of the note.
*   **`calendar:titleTemplate`** is text with placeholders, which gives each date of a series its own title. It works for an event without a rule too. `${title}` is the title that the event has without this template, `${years}` the number of whole years since `startDate`, and `${date.format("DD.MM.YYYY")}` the date in a [format of Day.js](https://day.js.org/docs/en/display/format). `startDate` can replace `date` there. When Trilium can't read a placeholder, such as `${years + 1}`, it shows the plain title.

For example, a birthday with `#calendar:titleTemplate="${title} (${years})"` has the title _Ana (7)_ seven years after `startDate`.

A calendar can also show the values of other labels and relations with an event. The label `calendar:displayedAttributes` has their names, separated by commas and without spaces, such as `weight,mood`. It takes the place of the [`promotedAttributes`](Note%20types/Collections.md?bookmark=attributes-on-cards-and-events) of the calendar.

These three labels can be on the event, or on the calendar as inheritable labels.

## Recurrence

The label `recurrence` repeats an event, and `taskRecurrence` repeats a [task](#repeating-tasks). The value is an `RRULE` line of iCalendar, as in [RFC 5545](https://www.rfc-editor.org/rfc/rfc5545#section-3.3.10), such as `RRULE:FREQ=WEEKLY;BYDAY=MO,FR`.

The rule has no start of its own. The first date of the series is the date of the note: `startDate` and `startTime` of an event, or `dueDate` and `dueTime` of a task. All other dates have the same time, and an event has the same length on each date.

### The basic rule

Trilium writes only rules of this form, the _basic rule_, with the parts in this order:

```
RRULE:FREQ=<frequency>[;INTERVAL=<n>][;BYDAY=<days>][;UNTIL=<end>]
RRULE:FREQ=<frequency>[;INTERVAL=<n>][;BYDAY=<days>][;COUNT=<n>]
```

| Part | Value | When it is missing |
| --- | --- | --- |
| `FREQ` | `DAILY`, `WEEKLY`, `MONTHLY` or `YEARLY` | It is required, and so is the prefix `RRULE:`. |
| `INTERVAL` | A number from 1 to 1000: every n-th day, week, month or year. Trilium leaves out `INTERVAL=1`. | `1` |
| `BYDAY` | Only with `WEEKLY`: one or more of `MO`, `TU`, `WE`, `TH`, `FR`, `SA` and `SU`, separated by commas. Trilium writes them in this order. | The weekday of the first date |
| `UNTIL` | The end of the last day of the series, as `YYYYMMDDT235959` | The series has no end, unless it has a `COUNT`. |
| `COUNT` | A number from 1 to 10000: how many dates the series has | The series has no end, unless it has an `UNTIL`. |

*   A writer writes everything in upper case, without spaces, and without a `;` at the end.
*   For a reader, the order of the parts and the case have no meaning, except for the `T` and the `Z` in `UNTIL`, which must be upper case. Each part can occur only once, and `UNTIL` never together with `COUNT`. Trilium can't read a rule with a `;` at the end, and its calendar can't read the days of `BYDAY` in lower case.
*   `UNTIL` is local time, as all dates in labels, even when it has a `Z` at the end. The time can differ from `235959`, and the short form `YYYYMMDD` means 00:00 on this day.

### The dates of a series

| Frequency | Dates |
| --- | --- |
| `DAILY` | The first date, and every n-th day after it |
| `WEEKLY` | The days of `BYDAY` in the week of the first date, and in every n-th week after it. A week begins on Monday. |
| `MONTHLY` | The same day of the month, in every n-th month. A month without this day has no date. |
| `YEARLY` | The same month and day, in every n-th year. For 29 February, this is only in leap years. |

*   No date is before the first one.
*   For an event, the first date counts only when the rule matches it. An event that starts on a Friday, with `BYDAY=MO`, takes place for the first time on the Monday after it. For a task, the due date always counts, and is the first of the `COUNT` dates.
*   No date is after `UNTIL`, except the due date of a task. A date at exactly this time is still part of the series. With `UNTIL=20261231`, a daily event at 09:00 takes place on 30 December for the last time, and a daily event without a time on 31 December.
*   A date that the series skips still counts for `COUNT`.

You can test an implementation with these examples:

| First date | Rule | Dates |
| --- | --- | --- |
| Friday, 25 December 2026 | `RRULE:FREQ=WEEKLY;BYDAY=MO,FR;COUNT=4` | 25 and 28 December, 1 and 4 January |
| Tuesday, 1 December 2026 | `RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TU;COUNT=4` | 1, 14, 15 and 28 December |
| 31 October 2026 | `RRULE:FREQ=MONTHLY;COUNT=4` | 31 October, 31 December, 31 January, 31 March |
| 31 October 2026 | `RRULE:FREQ=MONTHLY;INTERVAL=2;COUNT=3` | 31 October, 31 December, 31 August 2027 |
| 29 February 2028 | `RRULE:FREQ=YEARLY;UNTIL=20361231T235959` | 29 February 2028, 2032 and 2036 |
| Friday, 25 December 2026 | `RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=2` | An event: 28 December and 4 January. A due date: 25 and 28 December. |

### Skipped and moved dates

Each label `recurrenceException` is one date that the series of an event skips. Its value is only the day, even for an event with a time. It has no effect on the due date of a task.

When the user moves one date of a series, Trilium adds an exception for the old date, and creates a child note of the series with the new date. The child has the title of the series, and copies of the labels and relations that the series itself has, except for the inheritable ones. The child inherits those anyway. The child has no content, no `recurrenceException` and no rule. If it inherits a rule, for example from a template, it has its own `recurrence` with an empty value. Nothing else connects the two notes, so a reader treats the child as an event of its own:

```
Standup          #startDate=2026-12-15  #startTime=09:00  #endTime=10:00
                 #recurrence="RRULE:FREQ=WEEKLY"  #recurrenceException=2026-12-22
    Standup      #startDate=2026-12-23  #startTime=09:00  #endTime=10:00
```

When the user changes a date together with all following ones, Trilium divides the series into two notes with the same parent. The first series ends with an `UNTIL` on the day before, and the second one starts on the changed date. If the rule has a `COUNT`, the second series gets the number that is left. The second note is a copy of the first one, with its content, its attachments and its labels. Each `recurrenceException` belongs to the series that has its date, and the child notes stay with the first series.

### Other rules

The user can also type a rule by hand. Calendars then understand these other forms:

*   The other parts of RFC 5545: `BYMONTH`, `BYMONTHDAY`, `BYYEARDAY`, `BYWEEKNO`, `BYSETPOS`, `BYHOUR`, `BYMINUTE`, `BYSECOND` and `WKST`, the days with a number such as `BYDAY=2TU` or `BYDAY=-1FR`, and the frequencies `HOURLY`, `MINUTELY` and `SECONDLY`.
*   A rule without the prefix `RRULE:`.
*   Several lines in one value: more than one `RRULE:`, and the lines `RDATE:`, `EXDATE:` and `EXRULE:`. Their dates have the form `20261209`, or `20261209T080000` for an event with a time. A line `DTSTART:` has no effect.

Reminders and tasks understand only the basic rule. With any other one, the dates of the event or of the task don't notify. The task doesn't repeat either, and the [search function](Note%20types/Saved%20searches.md?bookmark=search-functions) `isDueOn` ignores its `dueDate`.

If a calendar can't read the rule at all, it doesn't show the event, not even on its first date. A reader should still show the event on its first date, with the text of the rule.

## Tasks

A Task List shows its child notes as tasks. The title of the note is what the user has to do, and the content of the note can have the details:

```
Errands                     #viewType=tasks  #due (inheritable)
    Book the hotel          #dueDate=2026-12-30  #dueTime=17:00  #taskPriority=high
    Pay the rent            #dueDate=2026-12-30  #taskRecurrence="RRULE:FREQ=MONTHLY"
    Pack the suitcase       #taskState=doing
    Reserve the gallery     #taskState=done  #taskCompletedDate=2026-12-26T13:03:22+02:00
```

| Label | Value | When it is missing |
| --- | --- | --- |
| `taskState` | The identifier of a [task state](#task-states) | The task is open. |
| `taskCompletedDate` | Date and time: when the task was completed | It is unknown when the task was completed. |
| `dueDate` | Date | The task has no due date. |
| `dueTime` | Time. It only counts together with `dueDate`. | The task is due on this day, without a time. |
| `taskPriority` | `low`, `medium` or `high`. Any other value is no priority. | The task has no priority. |
| `taskRecurrence` | A [basic rule](#the-basic-rule). With any other value, the task doesn't repeat, and its due date doesn't notify. | The task doesn't repeat. |
| `taskSeries` | Written by Trilium: see [Repeating tasks](#repeating-tasks) |  |
| `reminder` | A date and a time, such as `2026-12-28 09:00`: see [Reminders](#reminders) | The task has no reminder of its own. |
| `due` | Whether the due date notifies: see [Reminders](#reminders) | The due date doesn't notify. |

*   `taskCompletedDate` can also have no offset. It is then the local time of the device. It can also have only a date, or a space in place of the `T`.
*   The labels also work on notes outside a Task List, for example on the cards of a [board](Note%20types/Collections.md?bookmark=boards). The column of a card is usually the label `status`, which has nothing to do with `taskState`.
*   Give a task each of these labels only once, except for `reminder` and `due`. With two labels of the same name, the Task List and the notification can [use different ones](#which-label-counts).
*   The labels `task`, `todoDate` and `doneDate`, which many documents have, belong to a script of the demo document. Trilium gives them no meaning.

### Changing the state of a task

Write the two labels in one transaction:

| New state | `taskCompletedDate` | `taskState` |
| --- | --- | --- |
| A completed state, when the old one isn't completed | The current time | The identifier |
| A completed state, when the old one is completed too | Unchanged | The identifier |
| Any other state, including `cancelled` | Remove the label | The identifier, or remove the label for the state `none` |

A label that the note inherits can't be removed. Instead, give the note its own `#taskCompletedDate` with an empty value, or its own `#taskState=none`.

### Repeating tasks

A repeating task is a single note. `dueDate` is its next date, and Trilium doesn't record the dates that were done before. When the user completes such a task, Trilium moves it to the next date and leaves it open. This task, which inherits `#due` from its Task List, was completed on 26 December 2026:

```
Before    #dueDate=2026-12-30  #dueTime=09:00  #taskRecurrence="RRULE:FREQ=MONTHLY;COUNT=2"
          #reminder="2026-12-29 18:00 | Check the account"

After     #dueDate=2027-01-30  #dueTime=09:00  #taskRecurrence="RRULE:FREQ=MONTHLY;COUNT=1"
          #reminder="2027-01-29 18:00 | Check the account"
          #taskSeries="2026-12-30T09:00 RRULE:FREQ=MONTHLY;COUNT=2 2027-01-30T09:00 RRULE:FREQ=MONTHLY;COUNT=1"
```

To complete or cancel a repeating task, follow these steps:

1.  Find the first date of the series after `dueDate` and after the current day. An overdue task skips the dates that it missed. Ignore `COUNT` in this step, but not `UNTIL`.
2.  If there is no such date, or if the task is completed and the rule has `COUNT=1`, this was the last date. Change the state as for any other task.
3.  Otherwise, write the date into `dueDate`. If the rule has a `COUNT` and the task is completed, write the rule with a `COUNT` that is lower by 1. A canceled date doesn't lower it.
4.  If the task itself has a `reminder` with a date and without a rule, move its dates by the same number of days. If the task has several `reminder` labels with a date, move only the dates of the first readable one, by `position`. If this one has a rule, move none.
5.  Remove `taskState` and `taskCompletedDate`.
6.  If the due date notifies, write `taskSeries`. It has four parts with single spaces between them: the start and the rule from before the first move, and the start and the rule after this move. Without it, a notification that the user already answered can come again. For the exact form, see [Tasks that move to their next date](../Interacting%20with%20reminders.md?bookmark=tasks-that-move-to-their-next-date).

`COUNT` is therefore the number of dates that remain, including the current one. A repeating task without a `dueDate` starts on the date of its `reminder`, or on the current day.

A program can also write `#taskState=done` and leave the dates as they are. The whole series is then closed, but its due date still notifies on the next dates.

### Tasks in text notes

An item of a [to-do list](Note%20types/Text%20notes.md?bookmark=to-do-lists) in a text note isn't a note. It has only text and a [state](#task-states): no labels, no due date, no priority and no reminder. The same applies to the tasks in a [Markdown note](Note%20types/Code%20notes.md?bookmark=markdown-notes), which are written as `- [ ]` and `- [x]`. The labels of the note don't show that it has such items, so a program that collects all the open tasks of a document also has to read the content of these notes.

## Task states

The states of tasks and of to-do lists are notes under the [built-in note](Built-in%20notes.md) `_taskStates`. The labels of such a note define one state. A task names its state by the _identifier_, the value of the label `stateId`, and never by the ID of the note.

These states exist in a new document:

| State | Identifier | Markdown symbol | Completed | Closed | Note |
| --- | --- | --- | --- | --- | --- |
| None | `none` | A space | No | No | `_taskStateNone` |
| Doing | `doing` | `/` | No | No | `_taskStateDoing` |
| Done | `done` | `x` | Yes | Yes | `_taskStateDone` |
| Maybe | `maybe` | `?` | No | No | `_taskStateMaybe` |
| Canceled | `cancelled` | `-` | No | Yes | `_taskStateCancelled` |

*   `none` and `done` are fixed. Their notes have no `stateId`, and Trilium ignores the other labels and the titles of these two. Only their position among the states counts.
*   The user can change and delete the other three, and add more. So a reader takes the states from the notes, and not from this table.
*   A task is _closed_ when its state is completed, or when the identifier is `cancelled`. Closed tasks are at the end of a Task List, under _Completed_. They no longer notify, except on the next dates of a [repeating task](#repeating-tasks).
*   Tasks can have an identifier that belongs to no state, for example because the user deleted the state. Then `cancelled` still closes the task, and every other identifier except `done` means an open task. A reader shows the identifier in place of the name.
*   When the user deletes all the states except `none` and `done`, the document has only these two. The five states of the table apply only when `_taskStates` is missing or has no valid state at all, not even these two.

How a state is written depends on where it is:

| Where | `none` | `done` | Every other state |
| --- | --- | --- | --- |
| The label `taskState` of a task | No label | `done` | The identifier |
| A [to-do list](Note%20types/Text%20notes.md?bookmark=states-of-tasks) in a text note | An unchecked box, without an attribute | A checked box, without an attribute | The identifier, in the attribute `data-trilium-task-state` |
| Markdown | `- [ ]` | `- [x]` | The symbol, as in `- [/]` |

In a Markdown note, the symbols that the user defined [have a limited effect](Note%20types/Code%20notes.md?bookmark=tasks).

### Defining a state

A state is a child note of `_taskStates` with these labels:

| Label | Value | When it is missing or invalid |
| --- | --- | --- |
| `stateId` | The identifier: letters from `A` to `Z` and `a` to `z`, digits, `_` and `-`. It must be unique, and not `none` or `done`. | Trilium ignores the state. |
| `iconClass` | The [icon](Attribute%20reference.md?bookmark=state-and-look-of-a-note), such as `bx bx-loader` | Trilium ignores the state. |
| `markdownSymbol` | One character up to U+FFFF, so not an emoji, and not `[`, `]`, a space, `x` or `X`. It must be unique. | Without a symbol, the state can't be written in Markdown. With an invalid one, Trilium ignores the state. |
| `isCompleted` | `true` or `false`: whether the state completes a task. Only `true` in lower case counts as yes. | `false` |
| `color` | A CSS color, such as `#e6a23c` | No color |
| `isHidden` | `true`: the menus don't offer the state, but the tasks that have it keep it | `false` |

*   The title of the note is the name of the state. The titles of the default states are in the language of the document, for example `Canceled` or `Abgebrochen`, so a program must not recognize a state by its title.
*   The states are in the order of their positions. If two of them have the same identifier or the same symbol, only the first one counts. The case matters: `doing` and `Doing` are different identifiers, and `w` and `W` are different symbols.
*   Trilium ignores the type of the note. Its own states have the type `doc`, and the ones that users add have the type `text`.
*   A note with the label `archived` is no longer a state.
*   Start an identifier with `_` or `-`, because the states that a later version of Trilium adds then don't collide with it.

A program adds a state as a child note with the type `text`. The form in which the user edits the state also needs five [attribute definitions](Built-in%20notes.md?bookmark=task-states). These labels define a new state:

```
Waiting    #stateId=_waiting  #iconClass="bx bx-time"  #markdownSymbol=w  #isCompleted=false  #color=#4d99e6
```

> [!IMPORTANT]
> A program that defines a state of its own in a [new database](Built-in%20notes.md?bookmark=in-a-new-database) must also write the built-in notes above it. When `_taskStates` already exists, Trilium adds only `none` and `done`, so the program must also write `doing`, `maybe` and `cancelled` if the user needs them. A program that only gives the default states to tasks needs none of these notes.

## Reminders

A reminder notifies the user about an event, about the due date of a task, or at a date of its own. It consists only of labels. The notifications that come from it are in the [tables of notifications](Tables.md?bookmark=notifications), and each device creates them itself.

The label `reminder` is for events and for reminders with a date of their own, and the label `due` is for the due dates of tasks. An event or a due date without its label doesn't notify. Both labels have the same three forms:

| Value | Meaning |
| --- | --- |
| Empty | The dates come from the labels of the [event](#events), or from `dueDate` and `dueTime` of the [task](#tasks). A calendar or a Task List can give this label to all its notes, as an inheritable label. A Task List that the user creates has an inheritable `due`. |
| `off`, in upper or lower case | The dates of the event or of the task don't notify, even when the note has or inherits the empty label. |
| Any other text | A [reminder with its own date](#a-reminder-with-its-own-date), such as `2026-12-28 09:00 \| Call the dentist`. It counts only for the note that has the label itself. A note can have up to 50 of them for `reminder`, and 50 for `due`. Trilium ignores the ones [after the first 50](#which-label-counts). |

*   The value `false` doesn't switch a reminder off. Trilium takes it for the third form, and [can't read it](#a-reminder-with-its-own-date).
*   A note with the label `archived` or `template`, own or inherited, has no reminders. The same is true for a note that isn't in the [visible tree](Built-in%20notes.md), for example when it is only under `_share`. One branch in the visible tree is enough, so a [bookmarked](Built-in%20notes.md?bookmark=bookmarks) or [shared](Built-in%20notes.md?bookmark=shared-notes) note has its reminders like any other note.
*   A [closed task](#task-states) keeps its labels. Its `due` notifies only on the next dates of the series, and its `reminder` doesn't notify until the task is open again.
*   A date without a time notifies at the time in the option `reminderAllDayTime`, `09:00` by default. While the option `reminderTimeZone` is empty, nothing notifies. Trilium writes the time zone of the first client that connects, such as a browser, into this option.

<a class="reference-link" href="../Interacting%20with%20reminders.md">Interacting with reminders</a> describes how Trilium turns the labels into notifications, how a program recognizes and answers these, and how their IDs are computed. That page calls the empty value and its options _longhand_, and a reminder with its own date _shorthand_.

### Options of a reminder

The options of the first form are labels of their own. In the third form, they are in the text instead:

| Labels | In the text | Value | When it is missing |
| --- | --- | --- | --- |
| `reminder:notifyBeforeStart`, `due:notifyBeforeStart` | `notifyBeforeStart=` | How long before the start the notification comes: a duration, `on` for the start itself, or `off` | `on` |
| `reminder:notifyBeforeEnd` | `notifyBeforeEnd=` | The same for a notification about the end. There is none for an event without an end after its start, and none for an event of one whole day. | `off` |
| `reminder:priority`, `due:priority` | `priority=` | `low`, `medium` or `high` | `medium` |
| `reminder:snooze`, `due:snooze` | `snooze=` | The duration that Trilium proposes to snooze the notification | `10m` |
| `reminder:askForReschedule`, `due:askForReschedule` | `askForReschedule` | A flag: Trilium asks for a new date when the user dismisses the notification | No |
| `reminder:description`, `due:description` | After the first `\|` | The text of the notification | A sentence with the date |
| `notificationGroup`, for both forms | None | The text before the title of the note, as in _Bills: Electricity_ | Only the title |
| `reminder:trackOngoingProgress` | `trackOngoingProgress` | A flag without an effect in this version | No |
| None | `anchorId=` | 1 to 32 letters, digits, `_` and `-`, which make two reminders with the same dates different | None |

*   A duration has whole numbers with the units `d`, `h` and `m`, each unit at most once and in any order: `2d` is two days, and `1h30m` is an hour and 30 minutes. The longest duration is 366 days. A `snooze` is at least `1m`. In the value of a label, a reader also accepts spaces, as in `1h 30m`.
*   Only the value `false` turns the label of a [flag](Attributes.md?bookmark=values) off, so `#reminder:askForReschedule=no` is on. For a reader, `on`, `off`, `false`, the priorities and the units of a duration can be in upper or lower case.
*   The labels for `notifyBeforeStart` and `notifyBeforeEnd` can occur several times, for several notifications. The labels of the note itself and the inherited ones count together, so a label of the note itself doesn't replace the one that a calendar gives to its events. A single `off` turns off all the labels with the same name. An empty value means `on`. Of each other label in the table, only [the first one](#which-label-counts) counts.
*   With an invalid value in the label for `priority` or `snooze`, the dates of the event or of the task don't notify at all. An empty `priority` or `snooze` label counts as missing. An invalid `notifyBeforeStart` or `notifyBeforeEnd` prevents only its own notification, but the default doesn't replace it: when it is the only label for the start, there is no notification about the start.

### A reminder with its own date

The text of such a label has this form. Only the start is required. The `->` belongs to the end, and the `|` to the description:

```
<start> -> <end> <rule> <options> | <description>
2026-12-28 10:00 -> 11:30 RRULE:FREQ=WEEKLY notifyBeforeEnd=on | Team meeting
```

*   The start is a date, or a date, a space and a time. The end is a date, a time or both. A `due` has no end.
*   The dates follow the rules for [events](#events). So `2026-12-28 10:00 -> 2026-12-30` lasts until the end of 30 December. In `2026-12-28 -> 2026-12-30 11:30`, the time has no effect, because the start has no time.
*   The rule is a [basic rule](#the-basic-rule). It can also come after the options, which can be in any order.
*   Instead of `->`, a reader also accepts the character `→`, U+2192.
*   Spaces separate all parts, and the `->` needs one on each side. For this reason, no space can be inside the rule or an option. `10:00->11:00` is one word that has no meaning, so `2026-12-28 10:00->11:00` is a reminder for this day without a time.
*   `askForReschedule` and `trackOngoingProgress` are words without a value: `askForReschedule=true` has no effect. For a reader, the names of the options can be in any case, and `notifyBeforeStart` or `notifyBeforeEnd` without a value means `on`. A `T` can join the date and the time of the start, but not the date and the time of the end.
*   For a second notification about the start, write a second label with the same dates and another value for `notifyBeforeStart=`, because each option can occur only once in a text.
*   An unknown word has no effect.

Each of these mistakes makes the whole text unreadable:

*   The first word isn't a date, as in `2026-12-28->2026-12-30`.
*   A date or a time doesn't exist, such as `24:00`, or is missing after the `->`.
*   A known option occurs twice, as in `notifyBeforeStart notifyBeforeStart=30m`, or has an invalid value.
*   There is a second rule, or a rule that isn't a basic rule.
*   A date, a time or a `->` is in the wrong position.
*   The end is before the start.
*   A `due` has an end.
*   The text has more than 1000 characters.

There is then no reminder. If the `utcDateModified` of the label is at most ten minutes old, Trilium also notifies the user that it can't read the label.

### Writing a reminder

*   Write the current time into the `utcDateModified` of the labels, as for every other change. Trilium doesn't notify about an event or a date that was already over at this time. With an earlier `utcDateModified`, the user gets notifications for dates that passed long ago.
*   Never write, change or copy the labels `reminder:state`, `reminder:activated` and `reminder:mark`. Trilium records in them what the user did with the notifications, and when reminders were turned on again, as described in <a class="reference-link" href="../../Concepts/Synchronisation/Reminders%20in%20the%20sync%20protocol.md">Reminders in the sync protocol</a>. A reader can ignore them.

## Converting to iCalendar

Trilium itself has no import or export of iCalendar. When a program converts the notes, an event becomes a `VEVENT` of [RFC 5545](https://www.rfc-editor.org/rfc/rfc5545), and a task a `VTODO`. These rules apply to both:

*   **Time zone**: write the values of the labels without one. RFC 5545 calls such times _floating_, and they mean the same as in Trilium. When another program needs a time zone, use the one in the [option](Options.md) `reminderTimeZone`.
*   **Whole days**: write each value as a date, such as `DTSTART;VALUE=DATE:20261228`, including the values of `EXDATE` and `RDATE`.
*   **Identifier**: the note ID can be the `UID`, because it is random and doesn't show who the user is, as [RFC 7986](https://www.rfc-editor.org/rfc/rfc7986) requires. Use the same one in every export, so that another program replaces its copy instead of adding a second one. When a note gives several components, such as an event and a task, each one needs a `UID` of its own.

| In Trilium | In iCalendar | What changes or is lost |
| --- | --- | --- |
| The latest `utcDateModified` of the note and its labels | `DTSTAMP`, which is required and must be in UTC |  |
| The [title of the event](#the-title-of-an-event) | `SUMMARY` | All dates of a series have the same title, so `calendar:titleTemplate` is lost. |
| `startDate`, `startTime` | `DTSTART`. When the rule doesn't match this date, use the first date that matches, because RFC 5545 doesn't define the series otherwise. |  |
| `endDate`, `endTime` | `DTEND`. For whole days, it is the day after the last day. Leave it out when it isn't later than `DTSTART`. |  |
| `recurrence` | `RRULE`. Add the prefix if it is missing. `UNTIL` must have the form of `DTSTART`: a date for whole days, and otherwise a date and a time without a `Z`. If `DTSTART` has a time zone, `UNTIL` must be in UTC, with a `Z`. |  |
| `recurrence` with [several lines](#other-rules) | `RDATE` and `EXDATE` with the same dates. Write an event for each `RRULE`, and an `EXDATE` for each date that an `EXRULE` excludes. | RFC 5545 has no `EXRULE`, and doesn't define a series with several `RRULE`. |
| `recurrenceException` | `EXDATE`, with the time of the start |  |
| `reminder` without a value | A `VALARM` for each notification | The priority, `snooze`, `askForReschedule`, and the answers of the user |
| `reminder` with [its own date](#a-reminder-with-its-own-date) | An event of its own, with the description as `SUMMARY` and with a `VALARM` |  |
| `color` | `COLOR`, from RFC 7986 | Only the names of CSS colors are allowed, such as `orange`. Use the nearest one. |
| `geolocation` | `GEO`, with a `;` between the numbers |  |
| A label that the user made for the location, such as `#location=Rome` | `LOCATION` |  |
| The content of the note | `DESCRIPTION`, as plain text | The formatting and the pictures |

For example, an event with `#startDate=2026-12-25`, `#startTime=18:00`, `#recurrence="RRULE:FREQ=WEEKLY;BYDAY=MO"` and `#recurrenceException=2027-01-04` has these lines, because 25 December 2026 is a Friday:

```
DTSTART:20261228T180000
RRULE:FREQ=WEEKLY;BYDAY=MO
EXDATE:20270104T180000
```

The `TRIGGER` of a `VALARM` is the lead time, such as `-PT30M` for `30m`, and `PT0S` for `on`. For `notifyBeforeEnd`, it has the parameter `RELATED=END`. For whole days, a `TRIGGER` counts from midnight, but Trilium notifies at the time in the option `reminderAllDayTime`. So with `09:00` in this option, a notification on the first day has `TRIGGER:PT9H`, and one a day earlier `TRIGGER:-PT15H`. A notification on the last day has `TRIGGER;RELATED=END:-PT15H`, because `DTEND` is the day after it.

For a task, the title, the content, the color and the location have the same properties. The other labels become these:

| In Trilium | In iCalendar | What changes or is lost |
| --- | --- | --- |
| `dueDate`, `dueTime` | `DUE`, or `DTSTART` for a task that repeats | By RFC 5545, a task with a `DUE` without a time is overdue when this day begins. In Trilium, it is overdue when the day ends. |
| `taskRecurrence` | `RRULE`. It requires a `DTSTART`, and a `DUE` would have to be later than that. | The date is no longer marked as a due date. Other programs might not show the task on `DTSTART` when the rule doesn't match this date. |
| `taskState` | `STATUS`: `COMPLETED` for a completed state, `CANCELLED` for `cancelled`, `IN-PROCESS` for `doing`, and `NEEDS-ACTION` for the others | The other states |
| `taskCompletedDate` | `COMPLETED`, in UTC |  |
| `taskPriority` | `PRIORITY`: `1` for `high`, `5` for `medium` and `9` for `low` |  |
| `due` without a value | `VALARM`. With `DUE`, the `TRIGGER` needs `RELATED=END`. |  |

## Older forms

| Form | Written by | What a reader does |
| --- | --- | --- |
| `UNTIL=20261231T235959Z` in a rule | v0.105 and v0.106 | It ignores the `Z`: the time is local. |
| `~child:template` and `~child:child:template` on the root or on the notes of a journal | Users before v0.93, for the templates of new notes | Nothing. The notes have a `~template` of their own. |
| `#sorted="priority desc, dueDate"`, with names of labels without `#` | Users of v0.106 | It uses the stored positions, and doesn't sort the children again. Trilium now sorts such children by title. |
| `reminder:notifyInAdvance`, and `notifyInAdvance=` in the text of a `reminder` | Test versions of v0.109.0 | It reads both as `notifyBeforeStart`. |
| `calendar:color` on an event | Users before v0.100 | It can use the value as the color, which is `color` today. |