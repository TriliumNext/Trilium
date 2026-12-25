# Interacting with reminders
A reminder is a notification that the labels of a note define, such as `#reminder="2026-12-09 21:40 | Call the dentist"`. The due date of a task becomes a reminder too, with the `#due` label. When the reminder is due, Trilium raises a notification with the _Snooze_ and _Dismiss_ buttons. Other programs can show these notifications, answer them, and search for the reminders of a range of dates before they are due. For how a user writes a reminder and what the user sees, see [Reminders](https://docs.triliumnotes.org/user-guide/concepts/notifications/reminders) in the User Guide.

No single device raises the reminders. The server and each desktop app or mobile app raise them by themselves, from the same synchronized labels, so reminders also work offline. When the devices apply the same rules of the time zone, the copies of a notification are identical, and they merge into one. A program that knows how Trilium builds these notifications can recognize them, answer them, and find the one that a search result predicts.

> [!TIP]
> To answer reminders from a program, ETAPI is the simplest way. For more information, see [Notifications through ETAPI](https://docs.triliumnotes.org/user-guide/advanced-usage/etapi/notifications) in the User Guide.

## Reminders and due dates

Each reminder has a _class_, which determines the names of its labels:

| Labels | Class `reminder` | Class `due` |
| --- | --- | --- |
| Used for | Calendar events, and reminders with a date of their own | The due dates of tasks |
| The reminder | `#reminder` | `#due` |
| Its dates | `#startDate`, `#startTime`, `#endDate`, `#endTime` | `#dueDate`, `#dueTime` |
| Its repetition rule | `#recurrence` | `#taskRecurrence` |
| Its options | `#reminder:notifyBeforeStart` and the other `reminder:` labels | `#due:notifyBeforeStart`, `#due:priority`, `#due:snooze`, `#due:askForReschedule` and `#due:description` |

On this page, _reminder_ stands for both classes, unless the text names a class. A due date differs from the other reminders in these points:

*   A due date has no end, so it has no notification about the end. An arrow in the value of a `#due` label is an error.
*   The first date of a repeating due date is always an occurrence, and counts towards `COUNT`. For the class `reminder`, the first date is an occurrence only if the rule matches it. For example, 25 December 2026 is a Friday. With this first date and the rule `RRULE:FREQ=WEEKLY;BYDAY=MO`, the first occurrence of a due date is on 25 December, and the first occurrence of another reminder is on Monday, 28 December.
*   The `#recurrenceException` and `#calendar:` labels have no effect on a due date.

## Longhand and shorthand

A note defines a reminder with one of two syntaxes:

*   The _longhand_ is a `#reminder` label without a value, on a calendar event: a note with the `#startDate` label. The reminder takes its dates from the labels of the event: `#startDate`, `#startTime`, `#endDate`, `#endTime` and `#recurrence`, and skips the dates of its `#recurrenceException` labels (`YYYY-MM-DD`, one per date). A skipped date still counts towards `COUNT`, and the exceptions are not part of the key, so skipping a date keeps the states of the other occurrences. Its options are labels of their own, such as `#reminder:notifyBeforeStart=1d`. The note can also inherit these labels, for example a `#reminder` that a calendar gives to all its events.
*   The _shorthand_ is a `#reminder` label with a value, such as `#reminder="2027-03-16 14:30 | Call the dentist"`. The value has the dates and the options of the reminder. Only the note that owns the label has this reminder.

The class `due` has the same two syntaxes: a `#due` label without a value, on a note with the `#dueDate` label, and a `#due` label with a value, such as `#due="2026-12-25 | Pay the invoice"`. A Task List that the user creates in Trilium has an inheritable `#due` label, so a task that a program adds to it notifies as soon as it has a `#dueDate` label. A Task List that a program creates doesn't get this label.

It is recommended to use the longhand when the date of the reminder is shared with a collection, such as an event of a [calendar](https://docs.triliumnotes.org/user-guide/collections/calendar). The calendar and the reminder then read the same labels. When the user moves the event in the calendar, the reminder moves with it, and a new date given at a _Dismiss_ moves the event.

For a reminder that the user creates explicitly, and that must not change a collection, the shorthand is recommended. The calendar doesn't read the value of a `#reminder` label, so it doesn't show the reminder. A new date given at a _Dismiss_ changes only this label, also on the note of an event.

The two syntaxes answer different requests about a meeting:

*   "Remind me a day before the meeting" is the longhand with `#reminder:notifyBeforeStart=1d`. It moves with the meeting.
*   "Remind me tomorrow about the meeting" is a shorthand with the date of tomorrow, on the note of the meeting. The meeting keeps its date.

A note can have both syntaxes. Trilium keeps one notification for each [key](#how-the-ids-are-computed), and it reads the longhand first. Two notifications about the start have the same key if they have the same class, start, repetition rule and lead time, and no `anchorId=` item. For notifications about the end, the end must be the same too. When a notification of a shorthand has the key of a notification of the longhand, Trilium keeps the notification of the longhand, with its description, priority and snooze, and ignores the notification of the shorthand. The other notification of the shorthand still counts if its key differs. For example, next to the longhand of an event from 09:00 to 10:00, a shorthand from 09:00 to 11:00 keeps its notification about the end, but not the one about the start. To keep all the notifications of a shorthand, give it other lead times, or an `anchorId=` item, such as `anchorId=call`, which changes its keys.

For more information, see [Writing a reminder](https://docs.triliumnotes.org/user-guide/concepts/notifications/reminders#writing-a-reminder) and [Reminders for calendar events](https://docs.triliumnotes.org/user-guide/concepts/notifications/reminders#reminders-for-calendar-events) in the User Guide.

## How Trilium raises reminders

Each instance of Trilium runs a _reminder service_: a server installation, each desktop app, the mobile app, and the standalone version that runs in a browser. A browser that opens a server runs no reminder service. It shows the notifications of the server.

The reminder service reads the reminder labels of the notes. It computes when each reminder is due, in the time zone of the reminder settings. When a reminder is due, the service raises a _card_: a notification with the _Snooze_ and _Dismiss_ buttons. After an answer, an _entry_ without buttons takes the place of the card.

The labels and the reminder settings are synchronized, so every instance computes the same card, with the same `id`. It also computes the same `raisedAt`, unless the rules of the time zone differ between the devices. Each instance raises the card in its own database. The sync then exchanges the card like any other notification:

```mermaid
flowchart TD
    Labels[("Reminder labels and settings,<br/>synchronized to every instance")]

    subgraph Instance["Each instance: the server, a desktop app, the mobile app"]
        Read["The reminder service reads<br/>the reminders of a note"]
        Due{"Is an occurrence due?"}
        Stored{"Is its card, or a later<br/>generation, already stored?"}
        Raise["Raise the card:<br/>id from the note and the reminder,<br/>raisedAt = the due time"]
        Wait["Wait until it is due"]
        Keep["Keep the stored card"]
    end

    Others["The other instances"]

    Labels --> Read
    Read --> Due
    Due -- "No" --> Wait
    Due -- "Yes" --> Stored
    Stored -- "Yes" --> Keep
    Stored -- "No" --> Raise
    Raise -- "Sync" --> Others
    Others -- "Sync: the same card, with the same<br/>notificationId if the rules of<br/>the time zone are the same" --> Stored
```

These rules keep the copies of a card together:

*   **One row for all the copies.** Trilium computes the key of a generation, `notificationId`, from `id` and `raisedAt`. All the copies of a card therefore have the same key, and the sync stores them as one row. The copies also have the same date, the `raisedAt` of the card. If two instances raised the card before they synchronized, the row that the sync brings replaces the local one, which describes the same card.
*   **Two generations when the rules of the time zone differ.** A device converts the due time with the time-zone data of its runtime, such as Node.js or the browser. If that data is older or newer than on another device, for example after a country changed its rules, the two devices can raise the same occurrence an hour apart. Both copies have the same `id`, but different `raisedAt` values, so they are two generations, and their entries have different keys too. After a sync, every device keeps the later generation. A _Dismiss_ of either generation covers the occurrence on all of them. A snooze covers the other generation only if the snooze ends after that generation was raised.
*   **No second raise.** Before it raises a card, the service reads the stored generations of its `id`. If the card is already stored, for example because a sync brought it, or if a later generation is stored, the service raises nothing. The one exception is a later generation of an earlier date. A repeating task can move to a date whose due time passed while the card of the date before it was snoozed. The new card then follows that generation by one or two milliseconds, and a card that comes back from a snooze at the next whole second.
*   **One answer for all the copies.** An answer writes the label `reminder:state` on the note. The sync merges the values of this label instead of comparing their dates, so every instance keeps the same answer. Each instance then replaces its own card with an entry, one millisecond after the card. The entries of all the copies have the same key too.
*   **No raise from an incomplete sync.** An instance raises nothing for a note that a sync changed, until the sync is complete. After a start, or when the computer wakes up, an instance with a sync server waits up to one minute for a sync. Until then, it doesn't raise a reminder that came due more than a minute ago, because another device might have answered it.
*   **No alert before a check.** A card is _held_ while the reminder service of the instance hasn't confirmed it, for example a card that a sync brought before the service read its note. The instance lists a held card, but shows no toast, plays no sound, and doesn't send the card to the notification channels.

A program that talks to one instance, through ETAPI or the internal API, sees the cards of that instance. Through the sync protocol, a program receives the cards from the sync server, as rows of the `notifications` table, and the labels of the answers. For more information, see <a class="reference-link" href="../Concepts/Synchronisation/Reminders%20in%20the%20sync%20protocol.md">Reminders in the sync protocol</a>.

## Closed tasks

A note is a _closed_ task while its `#taskState` label has the state `cancelled`, or a state that counts as completed. The note can own this label or inherit it. The states are described in [Customizing to-do task states](https://docs.triliumnotes.org/user-guide/advanced-usage/customizing-to-do-task-states), in the User Guide.

While a task is closed, Trilium raises no occurrence of its reminders of the class `reminder`. For a due date, closing the task completes only the occurrences up to the latest of these three:

*   The first occurrence. A due date that doesn't repeat has no other occurrence.
*   The last occurrence on or before the day on which the task was closed, in the reminder time zone.
*   The last occurrence whose due time had passed when the task was closed. With a lead time, the date of this occurrence can be later than that day.

Trilium raises the later occurrences as usual, even if the task is still closed. For example, a task is due every Friday from 25 December 2026, without a time and without a lead time:

| The task is closed | The next card is due |
| --- | --- |
| On Wednesday, 23 December | On 1 January, at 09:00 |
| On Monday, 28 December | On 1 January, at 09:00 |
| On Friday, 1 January, at 08:00 | On 8 January, at 09:00 |

When the user opens the task again, Trilium doesn't raise the occurrences that it left out and that ended in the meantime.

A closed task also affects the cards of the occurrences that Trilium leaves out:

*   Trilium erases the card that waits for an answer, and writes no entry in its place. It doesn't raise this card again, even if the user opens the task again.
*   A snoozed card comes back only if the task is open when the snooze ends.

Trilium doesn't close a repeating task that the user completes or cancels in the Task List or [from the card of its due date](#setting-the-state-of-a-task), as long as the task has a next date. Instead, it writes this date to the `#dueDate` label. Trilium then erases the card of an earlier date in the same way. The due date keeps its key and its `id`, as described in [Tasks that move to their next date](#tasks-that-move-to-their-next-date).

## Recognizing a reminder notification

The cards and the entries of reminders have these fields, through ETAPI, through the internal API and in the database:

| Field | Value |
| --- | --- |
| `producer` | `trilium:reminders` |
| `id` | `trilium:reminders:` followed by 20 letters and digits. See [The notification ID](#the-notification-id). |
| `tag` | The reminder and its occurrence. See [Generations of a card](#generations-of-a-card). |
| `category` | `reminder` |
| `noteId` | The note whose labels define the reminder. |
| `type` | `persistent` for a card, `standard` for an entry. |
| `attentionLevel` | For a card, the priority of the reminder: `low`, `medium` (the default) or `high`. For an entry, `low`. |
| `handler`, `actions` | For a card, the handler of its class and its buttons. An entry has neither. |

There are three kinds of cards:

| Card | `handler` | `actions` |
| --- | --- | --- |
| A reminder of the class `reminder` | `trilium:reminders` | `snooze`, `dismiss` |
| A due date that a `#due` label defines in its value | `trilium:reminders:due` | `snooze`, `dismiss` |
| The due date of a task, which the `#dueDate` label of the note defines | `trilium:reminders:due` | `snooze`, `dismiss`, `mark` |

A program that looks for cards tests whether the `handler` starts with `trilium:reminders`. The action `mark` [sets the state of the task](#setting-the-state-of-a-task).

The producer `trilium:reminders` also raises two notices, which have no `tag`:

| `id` | Trilium raises it when |
| --- | --- |
| `trilium:reminders:fault:` followed by 20 letters and digits | A reminder label of the note can't be read, or it uses a repetition rule that reminders don't support. Trilium raises it only for a label saved in the last ten minutes. |
| `trilium:reminders:more` | More reminders are due than the 100 that can wait for an answer at the same time. |

Both notices are `standard` and `low`. A generation of the producer `trilium:reminders` is a card or an entry only if its `tag` has the format described in [Generations of a card](#generations-of-a-card).

The notification channels forward a notification of the level `high`, and a `persistent` notification of the category `reminder` at any level. They therefore forward every card, whatever the priority of its reminder, but no entry and no notice. A program that raises its own `persistent` notifications in the category `reminder` has them forwarded the same way.

This card was due at 21:38 in Bucharest, as the internal API lists it:

```json
{
    "notificationId": "YKvQX2gAtpUk0mxgj611c",
    "id": "trilium:reminders:BLV3KNthUpAgyXYHh3mX",
    "raisedAt": "2026-12-09 19:38:00.000Z",
    "updatedAt": "2026-12-09 19:38:00.000Z",
    "revision": "UfXFT+JOrjxK+mO/T0EgzeXacwA=",
    "category": "reminder",
    "type": "persistent",
    "attentionLevel": "medium",
    "state": "pending",
    "producer": "trilium:reminders",
    "tag": "trilium:reminders:5xoGSdjpyw4u:20261209T2138",
    "noteId": "a67axFRB64BQ",
    "description": "Starts at Dec 9, 2026, 09:38 PM.\nWeekly planning",
    "actions": [
        { "id": "snooze", "caption": "Snooze", "icon": "bx bx-alarm-snooze" },
        { "id": "dismiss", "caption": "Dismiss", "icon": "bx bx-check" }
    ],
    "handler": "trilium:reminders"
}
```

*   ETAPI lists the same fields, without `notificationId` and `revision`.
*   The card has no `title`, because its note has no `#notificationGroup`. See [The content of a card](#the-content-of-a-card).
*   The `handler` depends on the class of the reminder. The requests that read a card, described in [Answering a card](#answering-a-card), also return the `class`.

## The notification ID

Each notification of a reminder has one `id`. All of its occurrences, and all of their generations, share this `id`. For example, yesterday's entry of a daily reminder and today's card have the same `id`, and today's card replaces yesterday's entry in the list.

A reminder that notifies about the start and about the end of an event has two `id`s, one for each of its notifications.

Every instance computes the `id` from the same synchronized values, so all the instances compute the same `id`. These values change it:

*   The note, and the class of the reminder.
*   The start of the reminder, its repetition rule, and its lead time, `notifyBeforeStart` or `notifyBeforeEnd`.
*   The `anchorId=` item of a `#reminder` label, if the label has one.
*   For the notification about the end, the end of the event.
*   The time zone of the reminders, and, for a reminder without a time, the time of the all-day reminders. Both are in the _Reminders_ card of the settings.

The description, the priority, the snooze duration, the group and the `askForReschedule` option don't change the `id`.

When the `id` changes, Trilium replaces a card of the old `id` that still waits for an answer with an entry that says _This reminder changed_. A change of the key also starts a new reminder, without the answers of the old one. A change of the time zone or of the all-day time keeps the key, so the answers of the reminder still count.

For how Trilium computes the `id`, see [How the IDs are computed](#how-the-ids-are-computed).

## Generations of a card

Trilium writes a new generation of a notification each time the notification changes, with the same `id`, as described in [Generations of a notification](https://docs.triliumnotes.org/developer-guide/notifications-at-the-database-level#generations-of-a-notification). For a reminder, Trilium writes a new generation when it raises a card, when the user answers it, when a snooze ends, and when the reminder changes. A list shows the newest generation of each `id`, as described in [Finding the current generations](https://docs.triliumnotes.org/developer-guide/notifications-at-the-database-level#finding-the-current-generations).

The `tag` of a generation tells what the generation is:

```
card      = "trilium:reminders:" key ":" occurrence
due       = card
return    = card ":" at
back      = card [ ":" at ] ":back:" line
snoozed   = card ":snoozed:" until ":" at
dismissed = card ":dismissed:" at
withdrawn = card [ ":" at ] ":withdrawn:" line [ ":seen" | ":read" ]
```

| Part | Content |
| --- | --- |
| `key` | 12 letters and digits that identify the reminder in its note. See [How the IDs are computed](#how-the-ids-are-computed). |
| `occurrence` | The start of the occurrence, on the clock of the reminder time zone: `YYYYMMDD`, or `YYYYMMDDTHHmm` for a reminder with a time. The notification about the end of an event also has the start of the event here. |
| `at` | When the user answered. In a `return` tag, and in a `back` or `withdrawn` tag that has it, when the user snoozed the card. |
| `until` | When the snooze ends. |
| `line` | The `raisedAt` of the card that was withdrawn first. A card that comes back keeps it. |

`at`, `until` and `line` are times in the format of the end of a `notificationId`: the milliseconds since 1970, in base 36, with zeros in front up to 9 characters.

| Form | Is | `raisedAt` | Trilium writes it when |
| --- | --- | --- | --- |
| `due` | a card | The due time of the occurrence, or a time right after a later generation of an earlier date. | The occurrence is due. |
| `return` | a card | `until`, or the next whole second after a later generation of an earlier date. | A snooze ends. |
| `back` | a card | One millisecond after the `withdrawn` entry. | A withdrawn card is valid again, for example because the user set its date back. |
| `snoozed` | an entry | One millisecond after the card. | The card is snoozed. |
| `dismissed` | an entry | One millisecond after the card. | The card is dismissed. |
| `withdrawn` | an entry | One millisecond after the card. | The reminder of a waiting card changed or was removed, a `#recurrenceException` skips the date of the card, an _Undo_ took the date of the card from a repeating task, the reminder settings changed, or Trilium held the card without its reminder for at least an hour. `seen` or `read` keeps the mark of the card. |

*   Only a card waits for an answer. An entry has no buttons, and Trilium marks it as read.
*   When the task of a card is closed or moves to its next date, Trilium erases the card instead of writing an entry. See [Closed tasks](#closed-tasks).
*   The tag of an entry repeats the answer, so a program can read the answer without reading the label of the answer.
*   An instance also writes a `snoozed` or `dismissed` entry when a sync brings an answer that another device gave. Every instance writes its entry one millisecond after its card, so the entries of the copies of a card have the same key.

A card of a reminder of 21:40, with a lead time of 5 minutes, went through these generations:

| Event | `raisedAt` | `tag` |
| --- | --- | --- |
| The card is due. | `2026-12-09 19:35:00.000Z` | `trilium:reminders:1lJsrbW1KHOK:20261209T2140` |
| The user snoozes it for a minute, at 19:36:03.051 UTC. | `2026-12-09 19:35:00.001Z` | `trilium:reminders:1lJsrbW1KHOK:20261209T2140:snoozed:0mxgj4tts:0mxgj3isr` |
| The snooze ends. | `2026-12-09 19:37:04.000Z` | `trilium:reminders:1lJsrbW1KHOK:20261209T2140:0mxgj3isr` |
| The user dismisses the card. | `2026-12-09 19:37:04.001Z` | `trilium:reminders:1lJsrbW1KHOK:20261209T2140:dismissed:0mxgj6bjn` |

`0mxgj4tts` is 19:37:04 UTC, and `0mxgj3isr` is 19:36:03.051 UTC. Trilium rounded the end of the snooze up to a whole second.

## The content of a card

| Field | Content |
| --- | --- |
| `title` | With a `#notificationGroup` label, the group and the title of the note, such as `Work: Team meeting`. Without a group, the card has no title, and Trilium shows the title of the note instead. It is recommended that a program does the same. |
| `description` | The description of the reminder. Without one, a sentence with the date of the event, such as _Scheduled for Dec 9, 2026, 09:43 PM._ For a reminder that also notifies about the end, this sentence always comes first, such as _Starts at …_ or _Ends at …_, followed by the description on a new line. For a due date, the sentence _Due on Dec 25, 2026._ comes first in the same way. |

The description of an entry is _Snoozed until_ and the time in the reminder time zone, _Dismissed_, or _This reminder changed_.

*   The instance that raises a card writes the title and the description in the language of the `locale` option, with the dates formatted for `formattingLocale`. It is recommended not to read dates from the description. The dates are in the `tag`.
*   Trilium cuts the description of the reminder to 500 characters, the group to 100 characters and the title of the note to 200 characters.
*   For a [protected note](https://docs.triliumnotes.org/user-guide/concepts/notes/protected-notes), the title of the note and the description of the reminder are private. The public `title` has only the group, and the public `description` only the text with the date. The other text is in `protectedTitle` and `protectedDescription`, which ETAPI never returns. The labels of the reminder aren't encrypted, so the group and the date can still reach the notification channels. For more information, see [Sensitive notifications](https://docs.triliumnotes.org/developer-guide/notifications-at-the-database-level#sensitive-notifications).
*   A [search](#searching-for-reminders) reads the labels, so for a protected note it returns the description of the reminder, which the public card leaves out. A program that shows the public card, such as an app on a watch, shows the text of the card, and doesn't complete it from a search.

## Answering a card

To answer a card, a program names its generation, with its `id` and its `raisedAt`, as the instance that receives the answer lists them. A `raisedAt` that the program computed, or read on another device, can name another generation. Trilium then writes, in one transaction:

1.  The answer, in the label `reminder:state` of the note.
2.  An entry in place of the card, one millisecond after it, marked as read.
3.  For a _Dismiss_ with a new date, the new date of the reminder. Trilium checks the new date before it writes anything.

A refused new date answers nothing: the card stays as it was, and the reminder keeps its old date. For this reason, Trilium's own client keeps its dialog open after `date-passed` or `date-unwritable`, so that the user can choose other dates. Through the `/api/` requests, a _Dismiss_ with a new date for a card that no longer waits fails with `stale`: another answer replaced the card, or the reminder changed. The program then reads the card and the reminder again.

`GET /api/reminders/notification/{id}` gives the `class` of the reminder, `reminder` or `due`. The `class` is `null` while the instance doesn't have the reminder of the card, for example because the user removed it. The answer also has the `start` of the reminder, such as `2026-12-16 14:30`, and for a reminder with an end, its `end`, written as after the arrow of a `#reminder` label: `15:00`, `2026-12-18` or `2026-12-18 09:00`. `POST /api/reminders/dismiss` takes its new dates in the same forms, and `end` only with `start`. Without `end`, the end moves by as much as the start, as through ETAPI. The new start must not have passed. A request that keeps the start and changes only the end needs a new end that has not passed. For a due date, a request with an `end` fails with `invalid-input`.

The answer applies on every instance, the same as pressing the buttons. Trilium removes the card instead of replacing it if the user turned off the _Reminders_ category. An answer through the `/api/` requests also removes the card if the reminders already wrote 30 notifications in the last minute. In both cases, the answer still counts. ETAPI refuses an answer while the reminders have written 30 notifications in the last minute, and Trilium then writes nothing.

A snooze ends after the given duration. Its days are calendar days in the reminder time zone, and its hours and minutes are real time. Trilium rounds the end up to a whole second. A snooze lasts from one minute to 366 days. The card doesn't come back if the reminder has lost its date by then, for example because a `#recurrenceException` skips it, or because an _Undo_ took it from a repeating task.

These requests answer a card:

| Request | Body | Answer |
| --- | --- | --- |
| `GET /etapi/notifications/{id}/reminder` |  | What the buttons of the card would do. |
| `POST /etapi/notifications/{id}/snooze` | `raisedAt`, and optionally `duration` | `{ "answer": "snoozed", "occurrence", "until" }` |
| `POST /etapi/notifications/{id}/dismiss` | `raisedAt`, and optionally `start` | `{ "answer": "dismissed", "occurrence" }`, and `start` when the reminder moved |
| `GET /api/reminders/notification/{id}` |  | `{ "class", "snooze", "asksForReschedule", "isEntryDate" }`, and the `start` and the `end` of the reminder. With the `raisedAt` of the card in the query, also `mark`, for a card that takes a state. |
| `POST /api/reminders/snooze` | `id`, `raisedAt` and `duration` | Status 204. |
| `POST /api/reminders/dismiss` | `id` and `raisedAt`, and optionally `start` and `end` | Status 204. |
| `POST /api/reminders/mark` | `id`, `raisedAt`, the states, the labels and their changes. See [Setting the state of a task](#setting-the-state-of-a-task). | `{ "undo" }` |
| `POST /api/reminders/mark/undo` | The `undo` of that answer | Status 204. |

The ETAPI requests are described in [Answering reminders](https://docs.triliumnotes.org/user-guide/advanced-usage/etapi/notifications#answering-reminders), in the User Guide. An answer needs both notification permissions of the token, `notifications:read` and `notifications:write`. Without `notifications:read`, an answer gets 404 `REMINDER_NOT_FOUND`, even for a card that waits. Without `notifications:write`, it gets 403 `PERMISSION_DENIED`.

The `/api/` requests are those of Trilium's own client. They need the session of a signed-in user and a CSRF token, as described in the [Internal API reference](https://docs.triliumnotes.org/user-guide/advanced-usage/internal-api/api-reference).

The two kinds of requests answer differently:

| Case | ETAPI | `/api/` |
| --- | --- | --- |
| The list shows no generation of a reminder under this `id`. | 404 `REMINDER_NOT_FOUND` | Status 204, or 409 `stale` for `mark` and for a _Dismiss_ with a new date. Nothing is answered. |
| The list shows another generation, or an entry. | 409 `REMINDER_NOT_WAITING` | Status 204, or 409 `stale` for `mark` and for a _Dismiss_ with a new date. Nothing is answered. |
| A sync brought an answer to this card, and the instance hasn't replaced the card yet. | 409 `REMINDER_NOT_WAITING` | 409 `stale` for `mark`. A snooze or a _Dismiss_ answers the card. Of the two answers, the later one counts. |
| The task of the card was closed or moved to its next date, or the reminder lost the date of the card, and the instance hasn't removed the card yet. | 409 `REMINDER_NOT_WAITING` | 409 `stale` for a snooze, for `mark` and for a _Dismiss_ with a new date. Nothing is answered. A _Dismiss_ without a new date answers the card. |
| Limit | 10 answers per minute, for all the programs together. No answer while the reminders have written 30 notifications in the last minute. Over a limit, 429 `REMINDER_BUDGET`, and nothing is answered. | None. |
| `duration` of a snooze | Optional. Without it, the `snooze` duration of the reminder, or 10 minutes. | Required. |
| A new date | `start` in the request of _Dismiss_. | `start` in the request of _Dismiss_, and optionally a new `end`. |

Status 200 of `POST /api/reminders/mark` means that Trilium set the state and answered the card. A snooze or a _Dismiss_ through `/api/` doesn't tell whether it answered, except for `stale`. For example, a server answered `204` to this request, because the card that it names was raised at 19:35:00.000, not at 19:34:00.000. The card stayed as it was:

```
POST /api/reminders/snooze
{"id":"trilium:reminders:te2m5S0sMV2N10UrNXn5","raisedAt":"2026-12-09 19:34:00.000Z","duration":"1m"}
```

A read of the list after such a request shows the current state, which all the devices share, not the outcome of the request. Another device might have answered the card in the meantime, and the entry in the list is then its answer. An answer can also remove the card without an entry, when the _Reminders_ category is off or the reminders already wrote 30 notifications in the last minute. So a program can't always tell whether its own answer counted. Through ETAPI, the status of the request gives the outcome.

It is recommended that a program answers a card in these steps:

1.  Find the card. For an answer that the user gave on a card that the program shows, it is that card: keep its `id` and its `raisedAt`, also when the program sends the answer again later. For an alarm that isn't bound to a card yet, find the current card as described in [Finding the card of a search result](#finding-the-card-of-a-search-result).
2.  Through ETAPI, read `GET /etapi/notifications/{id}/reminder` first. Answer only if `isWaiting` is `true` and `raisedAt` is the generation that the program found. A sync can bring an answer that covers a card before the instance replaces the card, and the tag of the card doesn't show it. For an automatic answer, such as the answer to a local alarm, also check that `isHeld` is `false` and that the response has `start` and `notifyBefore`. It has them only while the instance has the reminder of this `id`. Otherwise, check again later. The `/api/` view has no such fields, so through the `/api/` requests, answer automatically only an `id` that the program computed with the current options of the instance.
3.  Answer the card with its `id` and its `raisedAt`.
4.  Check the outcome. Through ETAPI, status 200 means that the answer counted, and 409 `REMINDER_NOT_WAITING` that the card was answered elsewhere or changed. 429 `REMINDER_BUDGET` means that nothing was answered. Wait, check the card again as in step 2, and send the same answer again, with the same `raisedAt`. Through the `/api/` requests, the outcome of a snooze or a _Dismiss_ can stay unknown.
5.  If the card was answered elsewhere, drop the program's own answer. The other answer counts on every device. If the list shows a newer card of the same `id`, such as a card back from a snooze, show it instead, and let the user answer it.

### Setting the state of a task

The action `mark` is the _Mark as…_ button of Trilium, on the card of the due date of a task. It sets the state of the task and dismisses the card in one transaction. A state that closes the task moves a repeating task to its next date instead, as long as it has one.

ETAPI doesn't run this action. A program that uses ETAPI dismisses the card, and then sets the `#taskState` label of the note. The order matters, because a card doesn't wait for an answer after its task was closed: ETAPI then refuses the dismissal with 409 `REMINDER_NOT_WAITING`. For a repeating task, the program writes the next date to the `#dueDate` label, as described in [Tasks that move to their next date](#tasks-that-move-to-their-next-date).

Through the `/api/` requests, the client plans the new labels, and Trilium writes them only if the task is still as the client read it:

1.  `GET /api/reminders/notification/{id}?raisedAt={raisedAt}` returns `mark` if the card takes a state.
2.  The client reads the labels of the task, plans the changes for the chosen state, and sends both with `POST /api/reminders/mark`.
3.  Trilium compares what the client sent with the task, the states and the cards. If something is different, it writes nothing and answers with 409 `stale`. The client then starts again from step 1, and the user chooses again.
4.  Otherwise, Trilium writes the answers and the labels, and returns `undo`. `POST /api/reminders/mark/undo` with this value restores the labels, unless they changed in the meantime. The card stays dismissed.

`mark` has these fields:

| Field | Content |
| --- | --- |
| `day` | The current day in the reminder time zone. The next date of a repeating task is after this day, and after the date of the card. |
| `otherCards` | The other cards of the due date of the task that wait for an answer, with their `id`, `raisedAt` and `occurrence`. |
| `nextAt` | The time when the date of the card notifies again if the task stays open: a later notification time, or the end of a snooze. It is missing if there is none. |

This request marks a task as done that is due every day and has three repetitions left. The `labels` are shortened here to one of four:

```json
{
    "id": "trilium:reminders:7UhEbKJN70VaHLIn8MYr",
    "raisedAt": "2026-12-24 21:00:00.000Z",
    "from": { "id": "_taskStateNone", "name": "none", "isCompleted": false },
    "to": { "id": "_taskStateDone", "name": "done", "isCompleted": true },
    "otherCards": [],
    "labels": [
        {
            "attributeId": "PTJuWCniZ7Oy",
            "name": "dueDate",
            "value": "2026-12-25",
            "position": 10,
            "isInheritable": false,
            "isOwned": true
        }
    ],
    "changes": [
        { "name": "dueDate", "value": "2026-12-26" },
        { "name": "taskRecurrence", "value": "RRULE:FREQ=DAILY;COUNT=2" },
        {
            "name": "taskSeries",
            "value": "2026-12-25T11:00 RRULE:FREQ=DAILY;COUNT=3 2026-12-26T11:00 RRULE:FREQ=DAILY;COUNT=2"
        },
        { "name": "taskCompletedDate", "value": null },
        { "name": "taskState", "value": null }
    ],
    "day": "2026-12-25"
}
```

| Field | Content |
| --- | --- |
| `from`, `to` | The state that the task has, and the chosen one. `id` is the note that defines the state, or `null` if no note defines it. |
| `otherCards` | The `id` and the `raisedAt` of the `otherCards` of `mark`. |
| `nextAt` | The `nextAt` of `mark`, or `null` without one. Only for a state that leaves the task open. |
| `labels` | All the labels `dueDate`, `dueTime`, `taskRecurrence`, `taskSeries`, `reminder`, `due`, `taskCompletedDate` and `taskState` that the note owns or inherits, in the order in which Trilium reads the labels of a reminder. |
| `changes` | The labels to write, each name once, in this order: `dueDate`, `taskRecurrence`, `taskSeries`, `reminder`, `taskCompletedDate`, `taskState`. The value `null` removes the labels of this name that the note owns. A change of `reminder` can name one of several labels with its `attributeId`. If the task keeps its state, the list leaves out `taskState` and `taskCompletedDate`, and is usually empty. |
| `day` | The `day` of `mark`. Only with a change of `dueDate`. |

The request also dismisses the `otherCards` that the state answers:

*   A state that leaves the task open dismisses the cards about the same date.
*   A move to a next date, which leaves the task open, dismisses the cards about every earlier date.
*   A state that closes the task dismisses all of them. If the recurrence rule ends at a later date than `#dueDate`, the client also writes this last date to `#dueDate`. Otherwise, the closed task could still notify about the dates that are left.

### Other requests

*   **Marking.** ETAPI doesn't mark Trilium's own notifications. Trilium's client marks a card as seen or read with `POST /api/notifications/state`, as for any notification. A mark doesn't answer the card, which keeps its buttons.
*   **Removing.** ETAPI doesn't remove Trilium's own notifications. `POST /api/notifications/dismiss` with the reason `user` removes entries, but it refuses cards, which are persistent. With the reason `handler` or `force`, it removes a card without an answer. No instance then raises that generation again, and no answer is stored. It is recommended to answer a card instead.
*   **Writing the labels of answers.** Only Trilium writes the labels `reminder:state`, `reminder:activated` and `reminder:mark`. ETAPI refuses them with 400 `ATTRIBUTE_RESERVED_NAME`, the `/api/` routes of attributes refuse them too, and the editor of attributes leaves them out. To read them, see <a class="reference-link" href="../Concepts/Synchronisation/Reminders%20in%20the%20sync%20protocol.md">Reminders in the sync protocol</a>.

## Held cards

An instance holds a card while its reminder service hasn't confirmed it:

*   A sync that changed the note of the card isn't complete yet.
*   The card came by sync, and the service hasn't read its note yet.
*   A sync removed the reminder of the card. The rest of the sync might bring the reminder back, so Trilium holds the card. It withdraws the card after an hour, or, on a device with a sync server, at the first complete sync after that hour.

The instance shows a held card in its list, but without a toast or a sound, and its notification channels don't forward it. ETAPI returns this state in the `isHeld` field of `GET /etapi/notifications/{id}/reminder`. An entry always has `"isHeld": true`, because the service confirms only cards. The `/api/` list has no such field.

It is recommended that a program which alerts the user, such as an app on a phone or a watch, skips the held cards and checks them again later.

## Searching for reminders

A search returns the reminders that have an occurrence in a range of dates, before Trilium raises their cards. Trilium computes the results from the labels alone. A result tells when a reminder notifies, not whether Trilium will raise a card.

Labels aren't encrypted, so a result has the description of a reminder even on a protected note: in `description`, and in the `definition` of a `#reminder` label. The public card of that note leaves this text out, as described in [The content of a card](#the-content-of-a-card).

| Request | Parameters | Answer |
| --- | --- | --- |
| `GET /etapi/reminders` | In the query string. | `{ "results": [...] }` |
| `POST /api/reminders/search` | `range`, and the others in `params`. | An array of results. |
| `api.searchForReminders(range, params)` in a script |  | An array of results. |

The three requests run the same search, so their results are the same. The parameters are:

| Parameter | Description |
| --- | --- |
| `range` | Required. The dates, written as the value of a [search function](https://docs.triliumnotes.org/user-guide/concepts/navigation/search#search-functions), such as `2026-12-09 -> 2026-12-15`. |
| `class` | `reminder` or `due`: returns only the reminders of this class. Without it, the search returns both. |
| `includeDismissed` | `true` also returns an occurrence that the last answer covers. |
| `includeAdvanceNotification` | `true` also finds an occurrence by the time of its notification, not only by the time of its event. |
| `startsAfter` | Returns, for each reminder, the first occurrence that starts after the last minute of this date or time. |
| `ancestorNoteId`, `ancestorDepth` | Limit the search to a subtree, as in the search for notes. |
| `orderBy`, `orderDirection` | Order the results by a property of their notes, instead of by their occurrences. |
| `limit` | The largest number of results. It counts results, not notes. `0` means no limit. |

These rules decide what a search returns:

*   **One result for each notification of a reminder.** A result has the earliest occurrence in the range that counts. A daily reminder appears once in a range of a week. To find its next occurrences, search again, with `startsAfter` set to the occurrence that the previous result has.
*   **Events that overlap the range.** An occurrence is in the range if its event overlaps the range. The event lasts from its start to its end, without the end itself, and at least one minute. The range includes both of its ends. A result can therefore start before the range: a search of 16 and 17 March returns a trip from 10 to 20 March, with its occurrence of 10 March. Its notification time is before the range too, so a program that schedules alarms compares `notifyDate` and `notifyTime` with its own window.
*   **Two notifications of one event.** A reminder that notifies about the start and about the end of an event has a result for each notification, with `notifyBefore` set to `start` or `end`. Each notification has its own answers and finds its own earliest occurrence, so the two results can have different occurrences, and one of them can be missing. For example, the user dismissed the notification about the start of a daily meeting on 16 March. A search of 16 and 17 March then returns the end of 16 March and the start of 17 March. A program that pairs the two results of an event compares their `occurrence`.
*   **The clock of the instance.** `TODAY` and `NOW` follow the clock of the instance that runs the search, not the reminder time zone. A program in another time zone uses dates instead, such as `2026-12-09 -> 2026-12-22`.
*   **Answers.** Without `includeDismissed`, an occurrence doesn't count if the last answer of the reminder covers it: the dismissed occurrence and the earlier ones, or the occurrences before a snoozed one. A snoozed occurrence still counts. However, a snooze that ended while the task was [closed](#closed-tasks) covers its occurrence as a _Dismiss_ does.
*   **Due dates.** The search returns the due dates of the notes with a `#due` label. The search function [`note.isDueOn()`](https://docs.triliumnotes.org/user-guide/concepts/navigation/search#search-by-due-date) also finds the tasks that have only a `#dueDate` label.
*   **The order.** The results are ordered by the start of their occurrence, and a reminder without a time comes first on its day. Results with the same start are ordered by note, then by definition, then with the notification about the start first, and then by lead time.
*   **Notes without reminders.** An archived note, a template and a note that is hidden on every path have no reminders, so the search never returns them.

A search between 9 and 10 December ran at 21:28 in Bucharest. Among its results were these two, for a meeting from 21:38 to 21:48 that notifies at the start and 5 minutes before the end:

```json
{
    "noteId": "a67axFRB64BQ",
    "definition": "reminder:a67axFRB64BQ@2026-12-09 21:38 -> 2026-12-09 21:48 notifyBeforeEnd=5m | Weekly planning",
    "notifyBefore": "start",
    "startDate": "2026-12-09",
    "startTime": "21:38",
    "endDate": "2026-12-09",
    "endTime": "21:48",
    "description": "Weekly planning",
    "notifyBeforeEndMinutes": 5,
    "occurrence": {
        "date": "2026-12-09",
        "time": "21:38",
        "notifyDate": "2026-12-09",
        "notifyTime": "21:38",
        "isDismissed": false
    }
}
```

```json
{
    "noteId": "a67axFRB64BQ",
    "definition": "reminder:a67axFRB64BQ@2026-12-09 21:38 -> 2026-12-09 21:48 notifyBeforeEnd=5m | Weekly planning",
    "notifyBefore": "end",
    "startDate": "2026-12-09",
    "startTime": "21:38",
    "endDate": "2026-12-09",
    "endTime": "21:48",
    "description": "Weekly planning",
    "notifyBeforeEndMinutes": 5,
    "occurrence": {
        "date": "2026-12-09",
        "time": "21:38",
        "notifyDate": "2026-12-09",
        "notifyTime": "21:43",
        "isDismissed": false
    }
}
```

The same search also returned a daily reminder at 08:00, with its occurrence of 9 December. Trilium raised no card for that occurrence, because the reminder was added later that day. For the occurrence of 10 December, the search needed `startsAfter`:

```json
"occurrence": {
    "date": "2026-12-10",
    "time": "08:00",
    "notifyDate": "2026-12-10",
    "notifyTime": "08:00",
    "isDismissed": false
}
```

### The fields of a result

| Field | Description |
| --- | --- |
| `noteId` | The note of the reminder. |
| `notifyBefore` | `start` or `end`: the notification that the result is about. |
| `class` | `due` for a due date. Without the field, `reminder`. |
| `definition` | The labels that define the reminder: `reminder:<noteId>` for the longhand, and `reminder:<noteId>@<value>` for the shorthand labels with that value. For a due date, `due:<noteId>` and `due:<noteId>@<value>`. Both notifications of a reminder have the same `definition`. It changes when the label changes, so it is recommended not to store it. |
| `startDate`, `startTime`, `endDate`, `endTime` | The dates of the reminder as its labels write them. For a repeating reminder, `startDate` is the first date of the series. |
| `recurrence` | The repetition rule, with its `RRULE:` prefix. |
| `description` | The description of the reminder. |
| `notifyBeforeStartMinutes`, `notifyBeforeEndMinutes` | The lead time of each notification, in minutes, with 1,440 minutes for each day. `false` means that the notification is off. Without the field, the notification about the start comes at the start, and there is no notification about the end. A result of the longhand has only the lead time of its own notification: the field of the other notification is missing, or `false`. |
| `priority` | `low` or `high`. Without the field, `medium`. |
| `snoozeMinutes`, `askForReschedule`, `trackOngoingProgress` | The other options of the reminder, when it has them. |
| `isSuppressed` | `true` if the task is [closed](#closed-tasks) and the reminder has no occurrence left that Trilium raises. The field is missing otherwise. |
| `occurrence.date`, `occurrence.time` | The start of the occurrence that the search found. A reminder without a time has no `time`. |
| `occurrence.notifyDate`, `occurrence.notifyTime` | The _notification time_: the start, or the end for the notification about the end, minus the lead time. |
| `occurrence.isDismissed` | `true` if the last answer of the reminder covers the occurrence. |

A result has no field for the `id` of the card that Trilium raises for it. To find that card, see [Finding the card of a search result](#finding-the-card-of-a-search-result).

### What a result doesn't promise

The search reads only the labels and the answers. Trilium can still raise no card, or raise it later:

*   Trilium never raises an occurrence that ended before the reminder applied, for example before the label was added, as with the daily reminder above. A reminder added after its notification time still appears, as long as its event hasn't started, or hasn't ended if it has an end.
*   Trilium raises no card for the occurrences that a [closed task](#closed-tasks) leaves out. For a due date that repeats, the result of such an occurrence has no `isSuppressed`, because later occurrences are still raised.
*   Trilium raises nothing while no reminder time zone is set, or while the _Reminders_ category is off.
*   A card can come late, after a sync or when more than 100 reminders wait, or when Trilium raises more than 20 cards in a minute.

## Listing reminders

`POST /api/reminders/list` returns the reminders of the list that Trilium shows on its _Reminders_ page, in the order of their notifications, a page at a time. Unlike a search, the list tells what Trilium does with each notification: whether it is ahead, waits for an answer or was dismissed, and which card waits. The route only reads, so it also answers on a read-only database. Every field of the body is optional:

| Field | Description |
| --- | --- |
| `statuses` | The statuses to list, among `upcoming`, `overdue`, `dismissed` and `off`. Without it, all four. An empty array lists nothing, but still counts. |
| `search` | Words that must each occur in the title of the note or in the description of the reminder. The case and the accents are ignored. At most 10 distinct words and 1,000 characters. |
| `ancestorNoteId` | The subtree to list. Without it, the list reads the hoisted note, as the search does. |
| `ignoreHoistedNote` | `true` lists the whole tree when `ancestorNoteId` is missing. |
| `direction` | `forward`, the default, lists the later entries; `backward` lists the earlier ones. |
| `cursor` | The `time` and the `id` of an entry. The page begins after this entry, or before it for `backward`. |
| `anchor` | Where a page without a cursor begins: a UTC time such as `2027-03-16 07:00:00.000Z`, or a day, a month or a year in the format of `period`, which stands for its start. Without it, the clock of the instance. A forward page takes the entries at or after the anchor, and a backward page the entries before it. |
| `anchorId` | With an `anchor` in UTC, the `id` of an entry at that time. A forward page then begins with this entry, and a backward page ends just before it. |
| `period` | A day (`2027-03-16`), a month (`2027-03`) or a year (`2027`) on the clock of the reminder time zone. The list then has only the entries whose `time` is in it. To count them without reading them, also send an empty `statuses`. |
| `limit` | The largest number of entries, from 1 to 500. Without it, 100. |

The answer has these fields:

| Field | Description |
| --- | --- |
| `entries` | The entries of the page, from the earliest. |
| `hasMore` | `true` if more entries follow the page in its direction. |
| `anchor` | The anchor of the page. A page in the other direction from the same anchor continues it, with no entry in both pages or in neither. |
| `counts` | The number of entries of each status in the subtree, the search and the period, whatever `statuses` selects. |
| `revision` | Changes each time the answer to the same request can change. Join two pages only if they have the same `revision`; otherwise, read both again. |
| `validUntil` | When the clock alone can change the answer, in UTC. Without it, only a change of the data can. |
| `evaluatedAt` | The clock of the instance when it read the page, in UTC. |
| `zone` | The reminder time zone. While none is set, the field is missing and the list is empty. |
| `isCategoryOff` | `true` while the _Reminders_ category is off. The list still shows the reminders. |

Each entry is one notification of a reminder:

| Field | Description |
| --- | --- |
| `id` | The `id` of the notification, as its cards have it. A reminder whose two notifications are off has `off:` followed by its `definition`. |
| `noteId` | The note of the reminder. |
| `status` | `upcoming`, `overdue`, `dismissed` or `off`, described below. |
| `time` | The time of the entry, in UTC, described below. |
| `occurrence` | The occurrence that the notification is about: `YYYY-MM-DD`, or `YYYY-MM-DDTHH:mm` for a reminder with a time, on the clock of the reminder time zone. |
| `snoozedUntil` | The end of a snooze, when it is the time of the entry. |
| `card` | The `id` and the `raisedAt` of the card that waits for an answer, only for an `overdue` entry. To answer it, see [Answering a card](#answering-a-card). |
| `attributeId` | The `#reminder` or `#due` label of a shorthand. Missing for the longhand. |
| `group` | The `#notificationGroup` of the reminder. |
| `hasBothNotifications` | `true` if the reminder notifies about the start and about the end of its event. |
| `otherEdge` | The `id`, the `time` and the `status` of the entry about the other end of the same reminder, which can be about another occurrence. |
| `reminder` | The reminder, with the fields of a search result, without `occurrence`. |

The status of an entry and its time:

*   `upcoming`: the notification is ahead. Its time is the due time of the next occurrence, or the end of a snooze that comes first, with `snoozedUntil`.
*   `overdue`: the notification came and has no answer. Its time is the `raisedAt` of its card. The entry stays overdue until the user answers it or a later occurrence replaces it.
*   `dismissed`: the last notification was dismissed and nothing is ahead. Its time is the `raisedAt` of the dismissed card.
*   `off`: both notifications of the reminder are off. Its time is the start of its current occurrence, at the time of the all-day reminders for a reminder without a time. The labels of one value give one entry.

The list leaves out a reminder of a [closed task](#closed-tasks) that has no occurrence left that Trilium raises.

The entries are ordered by their time, then by `id`. A cursor or an anchor with an `anchorId` is a place in this order, so a page continues exactly where the previous one stopped, even when many entries share one time.

To read the list around a time, send two requests with the same `anchor`, one `forward` and one `backward`, and join them if their `revision` is the same. After `validUntil`, read the pages again. A request can wait while Trilium builds the list after its start, so it is recommended to allow it a few minutes.

A refused request answers 400 `invalid-input`, 404 `note-not-found` for an `ancestorNoteId` that doesn't exist, or 409 `not-initialized`. Whenever the list can change, the instance sends a message such as `{ "type": "reminder-list-changed", "revision": "Zr8KpQ2x.41" }` to the WebSocket of every client. A program that shows the list then reads it again, unless the pages that it shows have this `revision` already.

## Times

All the dates of reminders are on the clock of the reminder time zone, the `reminderTimeZone` option, such as `Europe/Bucharest`. Trilium takes it from the first device on which the user opens Trilium, and the user can change it in the _Reminders_ card of the settings. Every device uses it. The occurrences, the notification times of the search results and the occurrences of the tags are written on this clock.

A reminder without a time notifies at the time of the all-day reminders, the `reminderAllDayTime` option, 09:00 by default. Its notification about the end comes at that time on the last day of the event.

Two times describe when a notification comes:

*   The _notification time_ is `notifyDate` and `notifyTime` of a search result. It is the start, or the end for the notification about the end, minus the lead time, on the clock of the reminder time zone. For a reminder without a time, the start is the all-day time of its first day, and the end the all-day time of its last day.
*   The _due time_ is the moment at which the reminder is due. It is the `raisedAt` of the `due` generation, except [after a later generation of an earlier date](#generations-of-a-card). Trilium subtracts the days of the lead time on the clock of the reminder time zone. It then converts this time to UTC, and subtracts the hours and minutes of the lead time as real time.

The two times are equal, except when the clock of the reminder time zone changes between them. For example, in Bucharest the clock moves from 03:00 to 04:00 on 28 March 2027. A meeting from 04:30 to 05:30 that notifies 3 hours before its end has the notification time 02:30. The due time is 3 real hours before 05:30, which is 01:30 on the clock of Bucharest, `2027-03-27 23:30:00.000Z`.

*   A time on the clock that exists twice, when the clock moves back, counts the first time. A time that doesn't exist, when the clock moves forward, counts later by the length of the gap.
*   A result gives a lead time in minutes, so a lead time of `1d` and one of `24h` both give 1,440. However, `1d` is a calendar day and `24h` is 24 real hours, so across a change of the clock their due times differ by an hour. The result alone can't tell them apart. The `definition` of a result shows the value of a `#reminder` label as written.

## Finding the card of a search result

A result has no `id` of its card. Before a program answers a card for a result, or keeps its `id`, it must identify the card with certainty. The note, the occurrence and the due time narrow the candidates, but they don't always leave one:

*   Two `#reminder` labels of a note can differ only by their `anchorId=` item, such as `2027-03-16 10:00 anchorId=a1` and `2027-03-16 10:00 anchorId=a2`. Their results have the same occurrence, the same notification time and the same `notifyBefore`. Only their keys differ: `BWrgXJlYsIgG` and `hJGs8el0seZ1`.
*   The notifications about the start and about the end of an event have the same occurrence in their tags. Their due times can be equal too, for example for the notification at the start of a meeting from 10:00 to 11:00, and the one an hour before its end.
*   A reminder and a due date of the same note can have the same occurrence and the same due time. Only the `class` of their results and the keys of their cards differ.
*   Two lead times of the longhand can give the same number of minutes, such as `#reminder:notifyBeforeStart=1d` and `#reminder:notifyBeforeStart=24h`. Their results are equal in every field, but their keys differ.
*   After a change of the reminder time zone, or of the time of the all-day reminders, the `id` of a reminder changes, but its key and its occurrences stay the same. Until Trilium withdraws it, a card of the old `id` can stay in the list, held, with the same key and occurrence as the result. An answer to that card counts for the new `id` too, because Trilium stores the answers of a reminder by its key.

Two things identify a card with certainty:

*   **Its `id`, computed from its key.** The key is in the `tag`, after `trilium:reminders:`. For a result of a shorthand, the `definition` has the value of its label. Reading this value as described in [Writing a reminder](https://docs.triliumnotes.org/user-guide/concepts/notifications/reminders#writing-a-reminder) gives the values from which Trilium computes the key, as described in [How the IDs are computed](#how-the-ids-are-computed). The other fields of a result aren't enough: they have no `anchorId`, and their lead time in minutes doesn't tell `1d` from `24h`, which give different keys. The longhand has no value in its `definition`, so its keys come from the labels of the event or of the task. A result has one of these keys with certainty only if no other notification of the event gives an equal result. From the key, the program computes the `id` with the `reminderTimeZone` and `reminderAllDayTime` options of the instance that receives the answer.
*   **An `id` that the program identified earlier**, by computing it or because the user chose the card. The `id` stays the same for all the generations of a notification, as long as the reminder and the two options of the instance don't change.

To find the card of a result:

1.  Take the generations of the producer `trilium:reminders` whose `noteId` is the `noteId` of the result.
2.  Keep the generations whose `tag` has the occurrence of the result: its `date` and its `time`, without `-` and `:`. For example, `2026-12-09` and `21:38` give `20261209T2138`.
3.  Keep the generations whose `id` is the `id` of the result, computed from its key or identified earlier.
4.  If one generation is left and it is a card, `due`, `return` or `back`, check that it waits, as described in [Answering a card](#answering-a-card), and answer it with its `raisedAt`. From then on, the alarm is bound to this card, and a retry sends the same `raisedAt`. If it is an entry, the occurrence was answered, or the reminder changed.
5.  If the program has no `id` for the result, or if several generations are left, don't answer automatically. Show the cards to the user to choose one, or leave the alarm unanswered. Computing the keys of a note isn't always enough. For the lead times `1d` and `24h` of the longhand, the program computes both keys, but can't tell which one a result has.
6.  If no generation is left, the list shows no match at this read. Trilium might raise the card later, for example after a sync. It might also never raise it: the occurrence might have been skipped because it ended before the reminder applied, removed without an answer, or replaced by a later generation or a later occurrence.

Don't answer a card before it exists. ETAPI refuses the answer with 404 `REMINDER_NOT_FOUND`, and the `/api/` requests ignore it.

For the two results of the meeting in [Searching for reminders](#searching-for-reminders), the `definition` has the value `2026-12-09 21:38 -> 2026-12-09 21:48 notifyBeforeEnd=5m | Weekly planning`. The notification about the start has the key of `["v1","","2026-12-09T21:38","","0m"]`, `5xoGSdjpyw4u`. The notification about the end has the key of `["v1","","2026-12-09T21:38","","5m","end","2026-12-09T21:48"]`, `Q068ABu6PyJn`. With the time zone `Europe/Bucharest`, the `id` of the first is the hash of `["v1","a67axFRB64BQ","5xoGSdjpyw4u","Europe/Bucharest",""]`, and the same recipe gives the `id` of the second. The server raised these two cards:

| `notifyBefore` | `id` | `raisedAt` | `tag` |
| --- | --- | --- | --- |
| `start` | `trilium:reminders:BLV3KNthUpAgyXYHh3mX` | `2026-12-09 19:38:00.000Z` | `trilium:reminders:5xoGSdjpyw4u:20261209T2138` |
| `end` | `trilium:reminders:ktdSKvmnRbxriIUO319j` | `2026-12-09 19:43:00.000Z` | `trilium:reminders:Q068ABu6PyJn:20261209T2138` |

## Reference

### How the IDs are computed

Trilium computes the key of a reminder and the `id` of its notification with the same hash. To compute the hash of a list of values:

1.  Write the list as a JSON array without spaces, as `JSON.stringify()` writes it in JavaScript. For example, `["v1","","2026-12-09T21:40","","5m"]`.
2.  Compute the SHA-512 hash of this text, written in UTF-8.
3.  Encode the first 15 bytes of the hash in Base64.
4.  Replace `+` with `X` and `/` with `Y`. The result has 20 characters.

These are the first steps of the key of a generation, described in [How the key is computed](https://docs.triliumnotes.org/developer-guide/notifications-at-the-database-level#how-the-key-is-computed). From this hash:

```
key   = first 12 characters of hash([ "v1", anchorId, start, rule, leadTime ])
        for the notification about the start
key   = first 12 characters of hash([ "v1", anchorId, start, rule, leadTime, "end", end ])
        for the notification about the end
key   = first 12 characters of hash([ "v1", anchorId, start, rule, leadTime, "class", "due" ])
        for a due date
id    = "trilium:reminders:" + hash([ "v1", noteId, key, zone, allDayTime ])
```

| Value | Format |
| --- | --- |
| `anchorId` | The `anchorId=` item of a `#reminder` or `#due` label, or `""` without one. |
| `start` | The start of the reminder, `2026-12-09` or `2026-12-09T21:40`, with two digits for the hour. For a repeating reminder, its first date. |
| `rule` | The repetition rule with its `RRULE:` prefix, without spaces around it and in uppercase, or `""` without one. |
| `leadTime` | The lead time in days and minutes, as Trilium writes it: `0m` at the start or at the end, `5m`, `90m` for `1h30m`, `1d`, `1d30m`. |
| `end` | For the notification about the end, the end of the first occurrence: `2027-03-16T11:30` for a reminder with a time, and the last day, such as `2027-03-18`, for a reminder without a time. |
| `noteId` | The note of the reminder. |
| `zone` | The `reminderTimeZone` option, as stored. |
| `allDayTime` | For a reminder without a time, the `reminderAllDayTime` option, as stored. For a reminder with a time, `""`. |

Trilium reads these values from the labels, after it applies the rules of reminders, such as inheritance and the labels of calendars. This page doesn't describe those rules, so a program that computes a key from the labels must follow the same rules.

### Tasks that move to their next date

When the user completes or cancels a repeating task in the Task List or from the card of its due date, Trilium writes the next date to the `#dueDate` label. The start is a part of the key, so with the new date alone, the due date would have a new key, and the answers to its earlier cards would no longer count. For this reason, if the due date notifies, Trilium also writes a `#taskSeries` label, which keeps the dates that the key was computed from:

```
taskSeries = first " " current
first      = start " " rule
current    = start " " rule
```

| Part | Content |
| --- | --- |
| `first` | The start and the rule that the task had before it moved for the first time. The key is computed from these values. |
| `current` | The start and the rule after the last move. |
| `start`, `rule` | The same formats as in the key. |

For example, a task that is due every Monday was completed twice. Its due date has the key of 21 December:

```
#dueDate=2027-01-04
#taskRecurrence="RRULE:FREQ=WEEKLY"
#taskSeries="2026-12-21 RRULE:FREQ=WEEKLY 2027-01-04 RRULE:FREQ=WEEKLY"
```

*   The label counts only if `current` is equal to the start and the rule that the other labels of the task give. After any other change of the date, the time or the rule, the due date has the key of its new values, like any other reminder.
*   Only a `#taskSeries` label that the task owns counts. If several labels match, the first one counts, by the order of their positions.
*   The label applies only to the longhand. Trilium ignores a shorthand of the class `due` that has the same key as the longhand, or the key of its current values.
*   It is recommended that a program which moves a repeating task to its next date writes this label in the same way. Otherwise, a card that the user already answered can appear again.

### Test values

| Values | Result |
| --- | --- |
| `hash(["v1","","2026-12-14T09:00","RRULE:FREQ=WEEKLY","1d"])` | `Ti1BW4YRgX2k1X69oUVQ`, so the key is `Ti1BW4YRgX2k`. |
| `hash(["v1","johnSmith001","Ti1BW4YRgX2k","Europe/Bucharest",""])` | `LqsYCpX8a1kYYuwOgOao`, so the `id` is `trilium:reminders:LqsYCpX8a1kYYuwOgOao`. |
| `hash(["v1","johnSmith001","Ti1BW4YRgX2k","Europe/Bucharest","09:00"])` | `9Q0Bszs1Ibp6oKWmpdgj` |
| `hash(["v1","","2027-03-16T10:00","","0m","end","2027-03-16T11:30"])` | `9MjwJ3tk1lDCBvWNu9k6`, so the key of the notification about the end is `9MjwJ3tk1lDC`. |
| `hash(["v1","","2026-12-09T21:40","","5m"])` | `1lJsrbW1KHOKyNMMNsv9`, so the key of the card in [Generations of a card](#generations-of-a-card) is `1lJsrbW1KHOK`. |
| `hash(["v1","U6SdJmLKsbXd","1lJsrbW1KHOK","Europe/Bucharest",""])` | `te2m5S0sMV2N10UrNXn5`, the `id` of that card. |
| `hash(["v1","","2026-12-25","","0m","class","due"])` | `gevispsAxOGpp0YaN7BK`, so the key of this due date is `gevispsAxOGp`. |
| `hash(["v1","johnSmith001","gevispsAxOGp","Europe/Bucharest","09:00"])` | `wJ2ssVlOgPNxlhhUbODE`, so the `id` of this due date is `trilium:reminders:wJ2ssVlOgPNxlhhUbODE`. |
| `hash(["v1","","2026-12-21","RRULE:FREQ=WEEKLY","0m","class","due"])` | `1ZjEpTxn5eYGp4GJqykQ`, so the key of the task in [Tasks that move to their next date](#tasks-that-move-to-their-next-date) is `1ZjEpTxn5eYG`. |

### Codes of the `/api/` requests

A refused `/api/` request of reminders answers with a `code` alone, such as `{"code":"read-only"}`:

| Status | `code` | Meaning |
| --- | --- | --- |
| 400 | `invalid-input` | A field is missing, or it has a wrong type or format. |
| 400 | `date-passed` | The new date of a reminder has passed. |
| 400 | `date-unwritable` | The reminder can't be moved to this date. |
| 404 | `note-not-found` | The `ancestorNoteId` of a list doesn't exist. |
| 409 | `not-initialized` | The database isn't ready yet. |
| 409 | `read-only` | The database is read-only, so an answer would be lost. |
| 409 | `stale` | The card of a _Dismiss_ with a new date no longer waits: another answer replaced it, or the reminder changed. For a snooze, the task of the card was closed or moved to its next date, or the reminder lost the date of the card. For `mark`, the card takes no state, or the task, the states or the cards changed after the client read them. For `mark/undo`, the labels of the task changed. |
| 409 | `no-reschedule` | The reminder doesn't take a new date. |
| 500 |  | Another error, which Trilium writes to its log. |

## See also

*   [Reminders](https://docs.triliumnotes.org/user-guide/concepts/notifications/reminders) and [Notifications through ETAPI](https://docs.triliumnotes.org/user-guide/advanced-usage/etapi/notifications), in the User Guide.
*   <a class="reference-link" href="Interacting%20with%20notifications%20at%20the%20database%20level.md">Interacting with notifications at the database level</a>, for the tables and the generations of notifications.
*   <a class="reference-link" href="../Concepts/Synchronisation/Reminders%20in%20the%20sync%20protocol.md">Reminders in the sync protocol</a>, for the labels of answers and how the sync merges them.