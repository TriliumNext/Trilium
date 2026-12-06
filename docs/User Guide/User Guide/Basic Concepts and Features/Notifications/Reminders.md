# Reminders
A reminder shows a notification at a date and time that you set on a note, for example for an appointment, a deadline or a birthday.

The notification appears in the panel which opens after pressing the <span class="tn-icon bx bx-bell"></span> bell, and a toast with a sound also displays it. It stays in the panel until you answer it. Each of your devices shows the reminders by itself, so they also work offline. For more information about notifications, see <a class="reference-link" href="../Notifications.md">Notifications</a>.

## Creating a reminder

For a calendar event, where `#startDate` is defined, just add the `#reminder` flag. The notification then comes at the start of the event.

For other notes, specify the date in the label:

```
#reminder="2027-03-16 09:00"
```

At 09:00 on 16 March 2027, Trilium shows a notification with the title of the note. For more information about adding labels, see <a class="reference-link" href="../../Advanced%20Usage/Attributes/Labels.md">Labels</a>.

A note can have several reminders. Add a `#reminder` label for each of them.

> [!WARNING]
> A reminder is stored in labels, which are not encrypted, even on a [protected note](../Notes/Protected%20Notes.md). For a protected note, a notification channel set to _Send the public text_ also sends the date of the reminder and its `#notificationGroup`. The labels of a [shared note](../../Advanced%20Usage/Sharing.md) can be read by its visitors too. For these reasons, it is recommended not to write private information in a reminder.

## Writing a reminder

The value of `#reminder` has these parts, in this order:

```
#reminder="<date> <time> -> <end> <options> | <description>"
```

Only the date is required. Every other part can be left out.

*   **Date**: the year, the month and the day, such as `2027-03-16`.
*   **Time**: the time in 24-hour format, such as `09:00` or `17:30`. A reminder without a time is shown at 09:00, which can be changed in the settings.
*   **End**: the end of the event, after an arrow, such as `-> 10:30`, or `-> 2027-03-18 17:00` for an end on another day. The arrow can also be written as `→`.
*   **Options**: words that change how the reminder works, separated by spaces. See the table below.
*   **Description**: the text after the `|` character, which becomes the text of the notification. Without a description, the notification shows the date and the time of the reminder, and its end, if it has one.

| Option | Example | Description |
| --- | --- | --- |
| `notifyInAdvance` | `notifyInAdvance=1d` | Shows the notification earlier, by the given duration. |
| `snooze` | `snooze=30m` | The duration that the _Snooze_ button suggests. Without it, the _Default snooze_ from the settings is suggested. |
| `askForReschedule` | `askForReschedule` | Asks for a new date after you press _Dismiss_. See _Moving a reminder to a new date_ below. |
| `RRULE:` | `RRULE:FREQ=WEEKLY` | Repeats the reminder. See _Repeating reminders_ below. |

A duration is a number followed by `m` for minutes, `h` for hours or `d` for days, such as `15m`, `2h` or `1d`. Units can be combined, such as `1h30m` or `1d12h`. Inside the value of `#reminder`, write a duration without spaces: `1h30m`, not `1h 30m`.

Trilium ignores the words that it doesn't recognize, so a misspelled option has no effect. If Trilium can't read a reminder at all, for example because its date doesn't exist, it shows the notification _A reminder of this note could not be read_ right after you save the label.

### Examples

To be reminded on 16 March 2027, at 09:00:

```
#reminder="2027-03-16"
```

To be reminded at 14:30, with a description:

```
#reminder="2027-03-16 14:30 | Call the dentist"
```

To be reminded at 14:00, half an hour before an appointment:

```
#reminder="2027-03-16 14:30 notifyInAdvance=30m | Dentist appointment"
```

To be reminded at 09:00 on the day before a deadline:

```
#reminder="2027-03-20 notifyInAdvance=1d | Send the report"
```

To be reminded at 09:50 of a meeting from 10:00 to 11:30, with both times in the notification:

```
#reminder="2027-03-16 10:00 -> 11:30 notifyInAdvance=10m"
```

To be reminded of a concert on the evening before, and again 90 minutes before:

```
#reminder="2027-03-18 20:00 notifyInAdvance=1d | Concert tomorrow evening"
#reminder="2027-03-18 20:00 notifyInAdvance=1h30m | Leave for the concert"
```

To be reminded every Monday, Wednesday and Friday at 08:45, with _Snooze_ suggesting 5 minutes:

```
#reminder="2027-01-04 08:45 RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR snooze=5m | Stand-up meeting"
```

To be reminded every year on 7 March at 09:00, a week before a birthday:

```
#reminder="1990-03-14 RRULE:FREQ=YEARLY notifyInAdvance=7d | Buy a gift for John"
```

To be reminded 30 days before a domain name expires, and asked for the next expiration date after _Dismiss_:

```
#reminder="2027-06-30 notifyInAdvance=30d askForReschedule | Renew the domain name"
```

To put a word before the title of the notification, add the `#notificationGroup` label. On a note titled “Electricity”, these labels show the notification _Bills: Electricity_ on 22 March, at 09:00:

```
#reminder="2027-03-25 notifyInAdvance=3d | Pay the electricity bill"
#notificationGroup=Bills
```

To give the same group to all the notes under a parent note, add `#notificationGroup(inheritable)=Bills` to the parent instead.

## Repeating reminders

To repeat a reminder, add a rule that starts with `RRULE:`. On a calendar event, the rule is the value of the `#recurrence` label, which the _Repeats_ dropdown of the <a class="reference-link" href="../../Collections/Calendar.md">Calendar</a> writes for you.

Reminders support the rules that this dropdown creates:

| Rule | Repeats |
| --- | --- |
| `RRULE:FREQ=DAILY` | Every day. |
| `RRULE:FREQ=WEEKLY` | Every week, on the weekday of the date. |
| `RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR` | Every Monday, Wednesday and Friday. |
| `RRULE:FREQ=WEEKLY;INTERVAL=2` | Every two weeks. |
| `RRULE:FREQ=MONTHLY` | Every month, on the day of the date. |
| `RRULE:FREQ=YEARLY` | Every year, on the date. |
| `RRULE:FREQ=WEEKLY;COUNT=10` | Every week, 10 times. |
| `RRULE:FREQ=DAILY;UNTIL=20271231T235959` | Every day, until the end of 31 December 2027. |

The days of `BYDAY` are `MO`, `TU`, `WE`, `TH`, `FR`, `SA` and `SU`.

The `RRULE:` prefix is required. In the value of `#reminder`, a rule without it is ignored, like any word that Trilium doesn't recognize, and the reminder comes only once.

Other rules don't remind yet, such as “the second Tuesday of every month”, a rule with exceptions, or a `#recurrence` label without the `RRULE:` prefix. The calendar still shows such an event. When you save such a rule for a reminder, Trilium shows the notification _The recurrence of a reminder of this note is not supported yet_. However, an event whose rule was written earlier doesn't show this notification. If a repeating event doesn't remind, check that its `#recurrence` label starts with `RRULE:`.

A repeating reminder shows one notification at a time. When you dismiss it, only that date is done, and the next date reminds as usual. If you don't answer the notification before the next date, the next date replaces it.

A reminder that repeats every month on the 29th, 30th or 31st skips the months that don't have that day. A reminder that repeats every year on 29 February comes only in leap years.

## Reminders for calendar events

On an event of a <a class="reference-link" href="../../Collections/Calendar.md">Calendar</a>, the `#reminder` flag uses the dates of the event, from its `#startDate`, `#startTime`, `#endDate`, `#endTime` and `#recurrence` labels. When you move the event in the calendar, the reminder moves with it. The flag also works outside a calendar, on any note where `#startDate` is defined.

The options of such a reminder are labels of their own:

| Label | Description |
| --- | --- |
| `#reminder:notifyInAdvance` | Shows the notification earlier, such as `1d` for one day before. To be reminded more than once, add this label several times, such as `7d` and `0m` for a week before and at the start. |
| `#reminder:snooze` | The duration that the _Snooze_ button suggests. |
| `#reminder:askForReschedule` | Asks for a new date after you press _Dismiss_. The new date moves the event. |
| `#reminder:description` | The text of the notification. |

### Reminders for every event of a calendar

To make every event of a calendar remind, add the labels to the calendar note and make them inheritable (see <a class="reference-link" href="../../Advanced%20Usage/Attributes/Attribute%20Inheritance.md">Attribute Inheritance</a>). For example, for a calendar of birthdays:

```
#reminder(inheritable)
#reminder:notifyInAdvance(inheritable)=1d
#notificationGroup(inheritable)=Birthday
```

An event “John Smith” on 14 March that repeats every year then shows the notification _Birthday: John Smith_ every year on 13 March, at 09:00.

Events that are already over when you add `#reminder` don't remind, so adding it to an existing calendar doesn't show notifications for its past events.

To stop a single event from reminding, add `#reminder=off` to its note.

## When a reminder is due

When a reminder is due, its notification shows the title of the note and the description of the reminder. To answer it, use one of its buttons:

*   To be reminded again later, press _Snooze_. Keep the suggested duration or enter another one, such as `10m`, `2h` or `1d`. The notification comes back after that time.
*   When you are done, press _Dismiss_.

Either way, the notification stays in the list as a read entry, which says until when the reminder is snoozed, or that it was dismissed.

Other programs can also answer reminders, see <a class="reference-link" href="../../Advanced%20Usage/ETAPI%20(REST%20API)/Notifications%20through%20ETAPI.md">Notifications through ETAPI</a>.

To open the note, click the notification. This doesn't answer the reminder, so the notification keeps its buttons.

You can answer a reminder on any of your devices, and the answer applies to all of them.

For a protected note, the notification hides the title of the note and the description of the reminder until you enter the protected session. Until then, it shows only the date of the reminder and its `#notificationGroup`.

### Moving a reminder to a new date

With the `askForReschedule` option, Trilium asks for a new date after you press _Dismiss_. Enter the date as in the label, such as `2028-06-30`, with a time if needed. Trilium writes the new date into the label, and the reminder comes again at that date. To leave the reminder dismissed, close the prompt instead.

If the reminder can't be moved to that date, Trilium says so and asks for another one. This happens, for example, for a calendar event whose start and end dates are kept in the same label, when the new date would make it end on another day. Keeping the date that the prompt shows leaves the reminder dismissed, the same as closing the prompt.

This is useful for keeping track of expiration dates, such as those of a domain name or of a document like a passport. When the reminder comes, renew it, and then press _Dismiss_. The prompt asks you for the new expiration date, so you don't have to edit the note yourself.

For a calendar event, the new date moves the event too, with the other reminders that use its date. A repeating reminder doesn't ask for a new date, since its next date is already set.

If other notes use the dates of the calendar event, _Dismiss_ doesn't ask for a new date, because the new date would move those notes too. This is the case when the event has child notes and keeps its dates in inheritable labels, or when another note uses the event with the `template` or `inherit` relation. To move the event and those notes, change its dates in the calendar or in its attributes.

### Reminders that came due while Trilium was closed

If Trilium was closed, or the computer was asleep, when a reminder came due, the reminder is shown the next time you open Trilium. Instead of a toast and a sound for each of them, a single toast says how many reminders are waiting. For a repeating reminder, only the latest date is shown.

If you use a sync server, you can set up notification channels on it, so that reminders reach you by email, or as push notifications on your phone through a webhook, even while Trilium is closed on your devices. For more information, see <a class="reference-link" href="Notification%20channels.md">Notification channels</a>.

A reminder that you add after its notification time appears in the notification panel right away, as long as the event hasn't started yet, or hasn't ended, if it has an end. For a reminder without a time, this works until the end of its day. For example, a reminder one day before an event that starts in a few hours appears at once.

## Changing or removing a reminder

Trilium treats a reminder as a new one when you change its date, its time, its repetition or its advance notice, so an earlier _Snooze_ or _Dismiss_ no longer applies to it. If the old reminder was waiting for an answer, its notification is replaced by an entry that says _This reminder changed_.

The same entry appears when you remove a reminder, archive its note, or change the time zone in the settings.

## Finding reminders

To find the notes that have a reminder on a date or in a range of dates, use `note.reminder` in the search. For example, `note.reminder = TODAY -> TODAY+6` finds the notes with a reminder in the next seven days. For more information, see <a class="reference-link" href="../Navigation/Search.md">Search</a>.

## Reminders in scripts

[Scripts](../../Scripting.md) can create, find and remove reminders with four methods. Frontend and backend scripts have the same methods. In a frontend script, each method returns a promise, so use `await` before it.

*   `api.createReminder(noteId, fields)` adds a reminder to a note, as a `#reminder` label.
*   `api.searchForReminders(range, options)` returns the reminders that have a date in a range of dates.
*   `api.getReminders(noteId)` returns the reminders of a note.
*   `api.removeReminder(reminder)` removes a reminder that one of the other methods returned.

To add a reminder to the current note from a backend script:

```javascript
const reminder = api.createReminder(api.currentNote.noteId, {
    startDate: "2027-03-16",
    startTime: "14:30",
    description: "Dentist appointment",
    notifyInAdvanceMinutes: 30
});

api.log("Created: " + reminder.definition);
```

The note gets the label `#reminder="2027-03-16 14:30 notifyInAdvance=30m | Dentist appointment"`. If the note already has a reminder with the same date, time, repetition and advance notice, that reminder is changed instead of adding a second one.

The fields of a reminder are:

| Field | Description |
| --- | --- |
| `startDate` | The date, such as `2027-03-16`. It is required. For a repeating reminder, this is its first date. |
| `startTime` | The time, such as `14:30`. |
| `endDate`, `endTime` | The end of the event. |
| `recurrence` | The rule that repeats the reminder, such as `RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR`. |
| `description` | The text of the notification. |
| `notifyInAdvanceMinutes` | How many minutes earlier the notification comes. 1,440 minutes are one day, so `1440` means the same time on the day before. |
| `snoozeMinutes` | How many minutes the _Snooze_ button suggests. |
| `askForReschedule` | `true` to ask for a new date after _Dismiss_. |
| `trackOngoingProgress` | It has no effect yet. A later version of Trilium will use it. |

To list the reminders of the next seven days from a frontend script:

```javascript
const reminders = await api.searchForReminders("TODAY -> TODAY+6");

for (const reminder of reminders) {
    const note = await api.getNote(reminder.noteId);
    api.log(reminder.occurrence.date + " " + note.title);
}
```

The range is written the same way as `note.reminder` in the search. Each result has the fields of the reminder and an `occurrence`, the date that was found. A repeating reminder appears only once, with its first date in the range. The options are:

*   `includeDismissed: true` also returns a date that was already dismissed.
*   `includeAdvanceNotification: true` also finds a reminder at the time of its notification, which is earlier than its date when it has `notifyInAdvanceMinutes`.
*   `startsAfter` returns, for each reminder, the first date that starts after the given time. For example, `startsAfter: "NOW"` returns the next date of each reminder, and skips an event that has already started. `NOW` and `TODAY` follow the clock of the device that runs the script, which is the server when you open Trilium in a browser from a server.

To remove every reminder of the current note from a backend script:

```javascript
const noteId = api.currentNote.noteId;

let reminders = api.getReminders(noteId);
while (reminders.length > 0) {
    const isRemoved = api.removeReminder(reminders[0]);
    if (!isRemoved) {
        break;
    }
    reminders = api.getReminders(noteId);
}
```

A note can have two labels for the same reminder, for example two labels with the same date and time. Only the first one is used, and removing it brings the second one into effect. For this reason, the example reads the reminders again after each removal. Removing the reminder of a calendar event keeps the dates of the event. If the event gets its reminder from its calendar, `#reminder=off` is added to the event.

If a method can't do what it is asked, it throws an error whose message says why, such as `invalid-date`. For every method, option and error, see the <a class="reference-link" href="../../Scripting/Script%20API/Frontend%20API.md">Frontend API</a> and the <a class="reference-link" href="../../Scripting/Script%20API/Backend%20API.md">Backend API</a>.

> [!WARNING]
> The description of a reminder is stored in a label, like any reminder, so it is not encrypted, even on a protected note. Also, a script that runs as a custom request handler and creates reminders allows anyone who can reach its address to show notifications on all your devices, and to send them to your notification channels.

## Configuration

To change the settings of reminders, go to <a class="reference-link" href="../UI%20Elements/Options.md">Options</a> → _Notifications_ and find the _Reminders_ card. These settings apply to all your devices.

*   _Time zone_: the time zone of the dates and times of all reminders. Trilium sets it automatically, from the time zone of the first device on which you open it. All your devices use this time zone, even when they are in another one. While no time zone is set, no reminder is shown.
*   _All-day reminders_: the time at which a reminder without a time is shown. The default is 09:00.
*   _Default snooze_: the duration that the _Snooze_ button suggests, when the reminder doesn't set its own. The default is 10 minutes.

To turn off all reminders, turn off _Reminders_ in the _Notification categories_ card. When you turn it on again, the reminders that came due meanwhile appear in the notification panel.

## Reminders in the AI chat

When _Note access_ is on, you can ask the AI chat to remind you of something, to list your reminders, to snooze or dismiss the reminders that wait, or to remove a reminder. Before each change, the chat asks for your approval, unless its permission mode lets the change run without asking. For more information, see <a class="reference-link" href="../../AI.md">AI</a>.

For a calendar event, the AI tells two kinds of requests apart:

*   "Remind me a day before the offsite" gives the event its own reminder. This reminder moves with the event.
*   "Remind me tomorrow about the offsite" adds a separate reminder for tomorrow, on the note of the event. The event keeps its date.

The AI doesn't change protected notes, so it can't add a reminder to a protected note.

## Reminders added by imports, scripts and AI

Anything that can add labels to your notes can also add reminders, such as a script, or a program that uses <a class="reference-link" href="../../Advanced%20Usage/ETAPI%20(REST%20API).md">ETAPI (REST API)</a>. Scripts can also use the methods described in _Reminders in scripts_ above. Imports and AI models have limits:

*   An import with _Safe import_ on saves the reminder labels of the archive as disabled, with the `disabled:` prefix, such as `#disabled:reminder` (see <a class="reference-link" href="../Active%20content.md">Active content</a>). However, notes imported into a calendar that reminds will remind like its other events.
*   A reminder label that an AI model sets as an attribute is also saved as disabled. To create or remove a reminder, the AI uses its reminder tools instead, as described in _Reminders in the AI chat_ above.

To turn on a disabled reminder, edit its label and remove the `disabled:` prefix.

## Limitations

*   Reminders are shown inside Trilium, not as notifications of the operating system. On the mobile app, they are shown only while the app is open.
*   Up to 100 reminders can wait for an answer in the notification panel at the same time, including the snoozed ones. This doesn't limit how many reminders you can create. When more are due, Trilium shows the notification _More reminders are due_. To see the others, dismiss some of the reminders in the panel.
*   [Archived notes](../Notes/Archived%20Notes.md) and [templates](../../Advanced%20Usage/Templates.md) with the `#template` label don't remind.