# Reminders
A reminder shows a notification at a date and time that you set on a note, for example for an appointment, a deadline or a birthday. For an event that has an end, a reminder can also show a notification about the end. Trilium can also notify you when a task is due. See [Due dates](#due-dates) below.

The notification appears in the panel which opens after pressing the <span class="tn-icon bx bx-bell"></span> bell, and a toast with a sound also displays it. It stays in the panel until you answer it. Each of your devices shows the reminders by itself, so they also work offline. For more information about notifications, see <a class="reference-link" href="../Notifications.md">Notifications</a>.

## Creating a reminder

To set a reminder on a note, choose <span class="tn-icon bx bx-alarm"></span> _Set reminder…_ in the <a class="reference-link" href="../UI%20Elements/Note%20menu.md">Note menu</a>, under _Reminders_ in the <a class="reference-link" href="../UI%20Elements/Note%20Tree/Note%20tree%20contextual%20menu.md">Note tree contextual menu</a>, or in the menu that right-clicking a link to the note opens. The reminders dialog opens on a new reminder when the note has none, and on the list of its reminders otherwise. See [The reminders dialog](#the-reminders-dialog) below.

For a calendar event, where `#startDate` is defined, add the `#reminder` flag. The notification then comes at the start of the event. In the <a class="reference-link" href="../../Collections/Calendar.md">Calendar</a>, you can also click the event and turn on _Remind_ in its popup.

For other notes, specify the date in the label:

```
#reminder="2027-03-16 09:00"
```

At 09:00 on 16 March 2027, Trilium shows a notification with the title of the note. For more information about adding labels, see <a class="reference-link" href="../../Advanced%20Usage/Attributes/Labels.md">Labels</a>.

A note can have several reminders. Add a `#reminder` label for each of them.

> [!WARNING]
> A reminder is stored in labels, which are not encrypted, even on a [protected note](../Notes/Protected%20Notes.md). For a protected note, a notification channel set to _Send the public text_ also sends the date of the reminder and its `#notificationGroup`. The labels of a [shared note](../../Advanced%20Usage/Sharing.md) can be read by its visitors too. For these reasons, it is recommended not to write private information in a reminder.

## The reminders dialog

The dialog lists the reminders and the due dates of the note: the reminder of a calendar event and the due date of a task first, then the `#reminder` and `#due` labels of the note. Each row shows the date and time of the reminder, then how it repeats and, for a repeating reminder, its next date, and last its description, if it has one. Badges tell more about a reminder:

*   _Due date_: this is the due date of the note, and not another reminder. See [Due dates](#due-dates).
*   _Expired_: the last date of the reminder is over. The reminder stays in the list, so that you can move it to a new date.
*   _Dismissed_: you dismissed its notification, and no later date has come yet.
*   _Snoozed_: you snoozed its notification. The tooltip of the badge gives the time when the notification comes back.
*   _Task closed_: the task is done or canceled, so its reminder shows no notification. See [Reminders of tasks](#reminders-of-tasks).
*   _Not valid_: the value of the `#reminder` or `#due` label can't be read. The row shows the value in place of the date. Change it in the attributes of the note, or delete it.

A reminder whose notifications are all off shows a <span class="tn-icon bx bx-alarm-off"></span> icon. It stays on the note, but shows no notification.

To change a reminder, press its <span class="tn-icon bx bx-edit"></span> button, and to remove it, press its <span class="tn-icon bx bx-trash"></span> button. To add a reminder, press <span class="tn-icon bx bx-plus"></span> _Add another reminder_ at the end of the list.

At the top of the form of a new reminder, choose _Reminder_ or _Due date_. The form of a reminder has these fields:

*   _Start date_: the date and the time when the reminder starts. Without a time, the reminder lasts whole days.
*   _Repeats_: how the reminder repeats, with the same fields as for a calendar event. A new reminder supports only the rules that these fields can set.
*   _Notify at start_: when the notification about the start comes. It can be _Off_.
*   _End date_: the date and the time when the reminder ends. The end is optional, and it can't come before the start. A reminder that lasts whole days ends on a date, without a time. Changing the start moves the end by the same amount, keeping the duration.
*   _Notify at end_: when the notification about the end comes. It can be _Off_. This notification needs an end, and is _Off_ for a new reminder.
*   The description, which becomes the text of the notification. The description is optional.
*   _More options_, a row in a card of its own. Pressing it shows _Priority_ and _Request reschedule_, described in [Writing a reminder](#writing-a-reminder). _Track ongoing progress_ is an upcoming feature, so the form doesn't have it yet.

On desktop, the _Start date_ and _End date_ fields are side by side. The calendar under them changes the date and the time of the selected field. While _Start date_ is selected, _Repeats_ and _Notify at start_ are shown under the calendar. While _End date_ is selected, _Notify at end_ is shown instead.

A due date has no end. For this reason, its form has the _Due date_, _Repeats_ and _Notify_ fields, the description, and _Priority_ and _Request reschedule_ under _More options_.

_Create_ saves a new reminder, _Save_ saves the changes to an existing one, and _Delete_ removes it. A new reminder is saved as a `#reminder` label of the note, and a new due date as a `#due` label, written as described in [Writing a reminder](#writing-a-reminder).

The dialog also edits the reminder of a calendar event, through the labels of the event. For such a reminder, changing the date or the time also moves the event to the new date. _Delete_ removes the reminder labels of the event, and adds `#reminder=off` when the reminder comes from the calendar. The dates of the event stay. If the reminder changed in the meantime, or if other notes use its labels, Trilium shows a message and deletes nothing. The due date of a task works in the same way: a new date changes the due date of the task, and _Delete_ removes only its notification.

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
*   **Description**: the text after the `|` character, which becomes the text of the notification. Without a description, the notification shows the date and the time of the reminder.

| Option | Example | Description |
| --- | --- | --- |
| `notifyBeforeStart` | `notifyBeforeStart=1d` | Shows the notification about the start earlier, by the given duration. With `off`, the start has no notification. |
| `notifyBeforeEnd` | `notifyBeforeEnd=on` | Adds a notification about the end of the event: at the end with `on`, or earlier, by the given duration. |
| `priority` | `priority=high` | How much attention the notification asks for: `low`, `medium` or `high`. See _Priority_ below. |
| `snooze` | `snooze=30m` | The duration that _Custom_ starts from, in the list that _Snooze_ opens. Without it, _Custom_ starts from 10 minutes. |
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
#reminder="2027-03-16 14:30 notifyBeforeStart=30m | Dentist appointment"
```

To be reminded at 09:00 on the day before a deadline:

```
#reminder="2027-03-20 notifyBeforeStart=1d | Send the report"
```

To be reminded at 09:50 of a meeting from 10:00 to 11:30, and again when it ends:

```
#reminder="2027-03-16 10:00 -> 11:30 notifyBeforeStart=10m notifyBeforeEnd=on"
```

To be reminded 30 days before the end of a subscription, and not at its start:

```
#reminder="2027-01-01 -> 2027-12-31 notifyBeforeStart=off notifyBeforeEnd=30d | Renew the subscription"
```

This reminder shows its notification on 1 December 2027, at 09:00.

To be reminded of a concert on the evening before, and again 90 minutes before:

```
#reminder="2027-03-18 20:00 notifyBeforeStart=1d | Concert tomorrow evening"
#reminder="2027-03-18 20:00 notifyBeforeStart=1h30m | Leave for the concert"
```

To be reminded every Monday, Wednesday and Friday at 08:45, with _Snooze_ suggesting 5 minutes:

```
#reminder="2027-01-04 08:45 RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR snooze=5m | Stand-up meeting"
```

To be reminded every year on 7 March at 09:00, a week before a birthday:

```
#reminder="1990-03-14 RRULE:FREQ=YEARLY notifyBeforeStart=7d | Buy a gift for John"
```

To be reminded 30 days before a domain name expires, and asked for the next expiration date after _Dismiss_:

```
#reminder="2027-06-30 notifyBeforeStart=30d askForReschedule | Renew the domain name"
```

To be reminded with a toast that stays on the screen until you close it:

```
#reminder="2027-03-16 08:00 priority=high | Take the medication"
```

To put a word before the title of the notification, add the `#notificationGroup` label. On a note titled “Electricity”, these labels show the notification _Bills: Electricity_ on 22 March, at 09:00:

```
#reminder="2027-03-25 notifyBeforeStart=3d | Pay the electricity bill"
#notificationGroup=Bills
```

To give the same group to all the notes under a parent note, add `#notificationGroup(inheritable)=Bills` to the parent instead.

## Notifications for the start and the end

One reminder can show two notifications for an event: one about its start and one about its end. The `notifyBeforeStart` and `notifyBeforeEnd` options take the same values:

| Value | Notification |
| --- | --- |
| `on` | At the start of the event, or at its end. |
| A duration, such as `10m` or `1d` | Earlier, by that duration. |
| `off` | No notification. |

Without `notifyBeforeStart`, the notification about the start comes at the start of the event. The end has no notification unless you add `notifyBeforeEnd`. If both options are `off`, the reminder shows no notification.

`notifyBeforeEnd` works only for an event that has an end: the part after the arrow, or the `#endDate` or `#endTime` label of a calendar event. For an event without an end, Trilium ignores this option. When the start has no time, the event needs an end date after its start date, and Trilium doesn't use a time in the end. It then counts the notification about the end from 09:00 on the last day of the event, the time at which a reminder without a time is shown.

Without a description, the text of a notification says what it is about:

| The reminder notifies about | Notification | Text |
| --- | --- | --- |
| The start only | About the start | _Scheduled for Mar 16, 2027, 10:00 AM._ |
| The start and the end | About the start | _Starts at Mar 16, 2027, 10:00 AM._ |
| The start and the end, or the end only | About the end | _Ends at Mar 16, 2027, 11:30 AM._ |

When the reminder has no time, the text has the date only, such as _Ends on Dec 31, 2027._ The format of the date follows <a class="reference-link" href="../UI%20Elements/Options.md">Options</a> → _Language & Region_ → _Date & number format_.

With a description, a reminder that notifies only about the start shows the description alone. If the reminder also notifies about the end, each notification shows the text from the table first, and then the description, so that you can tell the two notifications apart.

## Priority

The `priority` option sets how much attention the notifications of a reminder ask for:

| Priority | Notification |
| --- | --- |
| `low` | Appears only in the notification panel, without a toast and without a sound. |
| `medium` | Shows a toast for 10 seconds, with a sound. This is the default. |
| `high` | Shows a toast that stays on the screen until you close it. |

Enabled notification channels forward the notifications of a reminder whatever its priority, for example by email. For more information, see <a class="reference-link" href="Notification%20channels.md">Notification channels</a>.

The priority is the same for both notifications of a reminder, the one about the start and the one about the end.

If you change the priority while a notification of the reminder is waiting for an answer, that notification keeps its priority. The new priority applies from the next notification of the reminder.

## Repeating reminders

To repeat a reminder, add a rule that starts with `RRULE:`. On a calendar event, the rule is the value of the `#recurrence` label, which the _Repeats_ dropdown of the <a class="reference-link" href="../../Collections/Calendar.md">Calendar</a> writes for you. On a task, the rule is the value of the `#taskRecurrence` label, which _Repeats_ in the details of the task writes.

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

Other rules don't remind yet, such as “the second Tuesday of every month”, a rule with `EXDATE` exceptions written into it, or a `#recurrence` label without the `RRULE:` prefix. The calendar still shows such an event. When you save such a rule for a reminder, Trilium shows the notification _The recurrence of a reminder of this note is not supported yet_. However, an event whose rule was written earlier doesn't show this notification. If a repeating event doesn't remind, check that its `#recurrence` label starts with `RRULE:`.

A repeating reminder shows one notification at a time. When you dismiss it, only that date is done, and the next date reminds as usual. If you don't answer the notification before the next date, the next date replaces it.

A calendar event skips the dates of its `#recurrenceException` labels, which _Skip occurrence_ in the <a class="reference-link" href="../../Collections/Calendar.md">Calendar</a> adds, and its reminder skips them too. Skipping the date of a notification that is already shown withdraws it. These labels apply only to the `#reminder` flag of an event, not to a reminder written in the value of `#reminder`, nor to a due date.

A reminder that repeats every month on the 29th, 30th or 31st skips the months that don't have that day. A reminder that repeats every year on 29 February comes only in leap years.

## Reminders for calendar events

On an event of a <a class="reference-link" href="../../Collections/Calendar.md">Calendar</a>, the `#reminder` flag uses the dates of the event, from its `#startDate`, `#startTime`, `#endDate`, `#endTime` and `#recurrence` labels. When you move the event in the calendar, the reminder moves with it. The flag also works outside a calendar, on any note where `#startDate` is defined.

The options of such a reminder are labels of their own. The popup of the event in the calendar sets the most common ones for you: _Remind_ and _Remind at end_ with their times, _Request reschedule_ and _Priority_, where _Normal_ is `medium`. _Track ongoing progress_ is an upcoming feature, so the popup doesn't have it yet.

| Label | Description |
| --- | --- |
| `#reminder:notifyBeforeStart` | When the notification about the start comes: `on` for the start itself, a duration such as `1d` for one day before, or `off` for no notification. To be notified more than once, add this label several times, such as `7d` and `on` for a week before and at the start. |
| `#reminder:notifyBeforeEnd` | Adds a notification about the end of the event: `on` for the end itself, or a duration before it. This label can also be added several times. |
| `#reminder:priority` | The priority of the notifications: `low`, `medium` or `high`. |
| `#reminder:snooze` | The duration that _Custom_ starts from, in the list that _Snooze_ opens. |
| `#reminder:askForReschedule` | Asks for a new date after you press _Dismiss_. The new date moves the event. |
| `#reminder:description` | The text of the notification. |
| `#reminder:trackOngoingProgress` | An upcoming feature, which will show how far an event has run. It has no effect yet. |

### Reminders for every event of a calendar

To make every event of a calendar remind, turn on _Start of every event_ or _End of every event_ under _Remind for_, in the settings of the calendar (see <a class="reference-link" href="../../Collections/Calendar.md">Calendar</a>). These switches add `#reminder` labels to the calendar note and make them inheritable. The _Reminder defaults_ section of the _Calendar properties_ dialog has the same switches, and also sets the time of the notifications, the title prefix, the priority and the other options for all the events.

These labels can also be added to the calendar note by hand, as inheritable labels (see <a class="reference-link" href="../../Advanced%20Usage/Attributes/Attribute%20Inheritance.md">Attribute Inheritance</a>). For example, for a calendar of birthdays:

```
#reminder(inheritable)
#reminder:notifyBeforeStart(inheritable)=1d
#notificationGroup(inheritable)=Birthday
```

An event “John Smith” on 14 March that repeats every year then shows the notification _Birthday: John Smith_ every year on 13 March, at 09:00.

Events that are already over when you add `#reminder` don't remind, so adding it to an existing calendar doesn't show notifications for its past events.

To stop a single event from reminding, add `#reminder=off` to its note.

To skip only one of the two notifications of a single event, add `#reminder:notifyBeforeStart=off` or `#reminder:notifyBeforeEnd=off` to its note. An `off` label takes effect wherever it is: if the calendar has one, a duration on the note of the event doesn't enable that notification again.

## Due dates

Trilium can notify you when a task is due. The notification says when, for example _Due on Dec 25, 2026._ In the panel which opens after pressing the <span class="tn-icon bx bx-bell"></span> bell, it shows how much time is left, together with the date, for example _Due in 3 days (Dec 25, 2026)_. At the due date, this changes to _Due now_, in orange. After that, the time that has passed is shown in red, for example _2 hours overdue (since Dec 25, 2026, 02:30 PM)_. Snoozing the notification doesn't move the due date, so the notification can already be overdue when it comes back.

Besides _Snooze_ and _Dismiss_, the notification has a button that sets the state of the task. See [Setting the state of a task](#setting-the-state-of-a-task) below.

A new <a class="reference-link" href="../../Collections/Task%20List.md">Task List</a> notifies you about the due dates of all its tasks. You can turn off the notifications of the whole list in its options, or the notification of a single task in the details of the task. For more information, see <a class="reference-link" href="../../Collections/Task%20List.md">Task List</a>.

These settings use the `#due` flag. It works on any note where `#dueDate` is defined, and uses the `#dueDate`, `#dueTime` and `#taskRecurrence` labels of the note. When you change the due date of the task, the notification moves with it.

For other notes, specify the date in the label, in the same way as for `#reminder`:

```
#due="2026-12-25 notifyBeforeStart=1d RRULE:FREQ=MONTHLY | Pay the invoice"
```

This due date shows a notification on the 24th of every month, at 09:00.

The options of the `#due` flag are labels of their own:

| Label | Description |
| --- | --- |
| `#due:notifyBeforeStart` | When the notification comes: `on` for the due date itself, a duration such as `1d` for one day before, or `off` for no notification. To be notified more than once, add this label several times. |
| `#due:priority` | The priority of the notification: `low`, `medium` or `high`. |
| `#due:snooze` | The duration that _Custom_ starts from, in the list that _Snooze_ opens. |
| `#due:askForReschedule` | Asks for a new due date after you press _Dismiss_. |
| `#due:description` | The text that the notification shows below the due date. |

A due date has no end. For this reason, an end after an arrow, `notifyBeforeEnd` and `trackOngoingProgress` can't be used with it.

To stop a single task from notifying when its Task List notifies about every task, add `#due=off` to the note of the task.

## Reminders of tasks

A task that is done or canceled shows no notifications, neither for its due date nor for its other reminders. This applies to any note with a `#taskState` label, when its state is _Cancelled_ or counts as completed. For more information about the states, see <a class="reference-link" href="../../Advanced%20Usage/Customizing%20to-do%20task%20states.md">Customizing to-do task states</a>.

*   When you complete or cancel a task whose notification waits for an answer, the notification disappears. A snoozed notification doesn't come back.
*   When you open the task again, its next notification comes as usual. The dates that passed in the meantime are not shown.
*   For a due date that repeats, only the current date is completed or skipped. The task notifies again at the next date, even if it is still marked as done or canceled.
*   Any other reminder that repeats shows no notification until the task is open again.

## When a reminder is due

When a reminder is due, its notification shows the title of the note and the description of the reminder. To answer it, use one of its buttons:

*   To be reminded again later, press _Snooze_ and choose a duration in the list that opens, from _5 minutes_ to _Next week_. The notification comes back after that time. _Tomorrow_ and _Next week_ bring it back at the same time of day. For another duration, choose _Custom_ and set a number of minutes, hours, days or months. It starts from the snooze duration of the reminder, or from 10 minutes if the reminder doesn't set one. A number of months brings the notification back on the same day of the month, at the same time of day. A duration picker opens under the number field. In the field, press <kbd>F4</kbd> to close the picker or open it again, and <kbd>Page Down</kbd> or <kbd>Page Up</kbd> to switch to the next or previous unit.
*   When you are done, press _Dismiss_.
*   When a task is due, you can also press _Mark as…_ and choose the new state of the task. See [Setting the state of a task](#setting-the-state-of-a-task) below.

In each case, the notification stays in the list as a read entry, which says until when the reminder is snoozed, or that it was dismissed.

If a reminder notifies about the start and about the end, it shows two notifications. Each of them has its own buttons, and answering one of them doesn't answer the other.

Other programs can also answer reminders, see <a class="reference-link" href="../../Advanced%20Usage/ETAPI%20(REST%20API)/Notifications%20through%20ETAPI.md">Notifications through ETAPI</a>.

To open the note, click the notification. This doesn't answer the reminder, so the notification keeps its buttons.

You can answer a reminder on any of your devices, and the answer applies to all of them.

For a protected note, the notification hides the title of the note and the description of the reminder until you enter the protected session. Until then, it shows only the date of the reminder and its `#notificationGroup`.

### Setting the state of a task

The notification about the due date of a task has a third button, <span class="tn-icon bx bx-checkbox-checked"></span> _Mark as…_. Press it and choose a state, for example _Done_ or _Doing_. Trilium sets the state of the task and dismisses the notification.

Under each state, the list shows what else happens when you choose it:

*   If the task repeats, _Done_ completes the date of the notification and _Cancelled_ skips it. In both cases, the task moves to its next date and is open again. For more information, see <a class="reference-link" href="../../Collections/Task%20List.md">Task List</a>.
*   If other notifications about the due date of the task are waiting, they can be dismissed too.
*   If the task stays open, for example with _Doing_, the list shows when the same due date will notify again. This happens when the task has a later notification, or one that you snoozed.

After the task moves to its next date, a message shows that date, with an _Undo_ button. _Undo_ restores the task, but the notification stays dismissed.

A notification about a date in a `#due` label, such as `#due="2026-12-25"`, doesn't have this button, because that date is separate from the due date of the task.

### Moving a reminder to a new date

With the `askForReschedule` option, pressing _Dismiss_ opens the _Reschedule reminder_ dialog. At its top, the _Renew the schedule for this reminder_ switch is on. Under it are the _Start date_ and _End date_ fields of [the reminders dialog](#the-reminders-dialog), without the other fields. Choose the new start and press _Save_. Trilium dismisses the notification and writes the new date into the label, and the reminder comes again at that date.

To dismiss the reminder without a new date, turn off _Renew the schedule for this reminder_ and press _Save_. While the switch is off, the date fields are hidden. If you close the dialog instead, the reminder is not dismissed: its notification stays in the list with its buttons, so you can answer it later.

For a reminder with an end, the _End date_ field is empty, and its placeholder shows the new start plus the length of the reminder. If you leave the field empty, the end moves by the same amount as the start, so the length stays the same. To give the reminder another end, set it in the field.

When a reminder notifies about the start and about the end, Trilium asks for the new date only after you dismiss the notification that is scheduled last. This is usually the notification about the end. Snoozing a notification doesn't change which one asks. The other notification doesn't come back if it is snoozed at that time, because the new date makes the reminder a new one.

If the new start has passed, Trilium says so and the dialog stays open, so that you can choose another date. The reminder is not dismissed until a new date is accepted. When you change only the end, for example to extend an event that has already started, the new end must not have passed. The dialog also stays open if the reminder can't be moved to the new date. This happens, for example, for a calendar event whose start and end dates are kept in the same label, when the new date would make it end on another day. Pressing _Save_ without changing the dates dismisses the reminder and keeps its dates, the same as turning off the switch.

This is useful for keeping track of expiration dates, such as those of a domain name or of a document like a passport. When the reminder comes, renew it, and then press _Dismiss_. The dialog asks you for the new expiration date, so you don't have to edit the note yourself.

For a calendar event, the new date moves the event too, with the other reminders that use its date. For the due date of a task, it changes the due date of the task. A repeating reminder doesn't ask for a new date, because its next date is already set.

If other notes use the dates of the calendar event, _Dismiss_ doesn't ask for a new date, because the new date would move those notes too. This is the case when the event has child notes and keeps its dates in inheritable labels, or when another note uses the event with the `template` or `inherit` relation. To move the event and those notes, change its dates in the calendar or in its attributes.

### Reminders that came due while Trilium was closed

If Trilium was closed, or the computer was asleep, when a reminder came due, the reminder is shown the next time you open Trilium. Instead of a toast and a sound for each of them, a single toast says how many reminders are waiting. This toast doesn't count the reminders with the `low` priority. For a repeating reminder, only the latest date is shown.

If you use a sync server, you can configure notification channels on it. The channels forward all the reminders, for example by email, or as push notifications on your phone through a webhook, even while Trilium is closed on your devices. For more information, see <a class="reference-link" href="Notification%20channels.md">Notification channels</a>.

A reminder that you add after its notification time appears in the notification panel right away, as long as the event hasn't started yet, or hasn't ended, if it has an end. For a reminder without a time, this works until the end of its day. For example, a reminder one day before an event that starts in a few hours appears at once.

## Changing or removing a reminder

To change or remove a reminder, use [the reminders dialog](#the-reminders-dialog), or change or delete its label.

Trilium treats a reminder as a new one when you change its date, its time, its repetition, or the time of its notification with `notifyBeforeStart` or `notifyBeforeEnd`. An earlier _Snooze_ or _Dismiss_ then no longer applies to it. For the notification about the end, this also happens when you change the end of the event. If the old reminder was waiting for an answer, its notification is replaced by an entry that says _This reminder changed_.

The same entry appears when you remove a reminder, archive its note, or change the time zone in the settings.

## Finding reminders

To see the reminders of all your notes in one list, open the <a class="reference-link" href="Reminder%20list.md">Reminder list</a>.

To find the notes that have a reminder on a date or in a range of dates, use `note.hasReminderFor()` in the search. For example, `note.hasReminderFor(TODAY -> TODAY+6)` finds the notes with a reminder in the next seven days. To find the notes that are due on a date, use `note.isDueOn()`. For more information, see <a class="reference-link" href="../Navigation/Search.md">Search</a>.

In the <a class="reference-link" href="../UI%20Elements/Note%20Tree.md">Note Tree</a> on desktop, a <span class="tn-icon bx bx-alarm"></span> icon follows the title of a note that has a reminder. The color of the icon shows the state of the reminder:

| Color | State |
| --- | --- |
| Green | The reminder is set, and waits for its next notification. |
| Red | The time of the notification has passed, and the reminder isn't snoozed or dismissed yet. |
| Yellow | The reminder is snoozed. |
| Gray | The reminder is dismissed. |

The tooltip of the icon gives the date and time of the notification. With `notifyBeforeStart=1d`, this is the day before the event. For a snoozed reminder, the tooltip also gives the time when the reminder comes back.

If a note has several reminders, the icon shows the one that needs attention first: red, then yellow, green and gray. A repeating reminder that was dismissed is green, because it waits for its next date. A note has no icon when all its reminders are off, or when you added them after their event. The due date of a task has the same icon, while its notification is on. A task that is done or canceled has no icon, unless its due date repeats.

## Reminders in scripts

[Scripts](../../Scripting.md) can create, find and remove reminders with four methods. Frontend and backend scripts have the same methods. In a frontend script, each method returns a promise, so use `await` before it.

*   `api.createReminder(noteId, fields)` adds a reminder to a note, as a `#reminder` label, or a due date, as a `#due` label.
*   `api.searchForReminders(range, options)` returns the reminders that have a date in a range of dates.
*   `api.getReminders(noteId)` returns the reminders of a note.
*   `api.removeReminder(reminder)` removes a reminder that one of the other methods returned.

To add a reminder to the current note from a backend script:

```javascript
const reminder = api.createReminder(api.currentNote.noteId, {
    startDate: "2027-03-16",
    startTime: "14:30",
    description: "Dentist appointment",
    notifyBeforeStartMinutes: 30
});

api.log("Created: " + reminder.definition);
```

The note gets the label `#reminder="2027-03-16 14:30 notifyBeforeStart=30m | Dentist appointment"`. If the note already has a reminder with the same date, time and repetition that notifies at one of the same times, that reminder is changed instead of adding a second one.

The fields of a reminder are:

| Field | Description |
| --- | --- |
| `class` | `"reminder"`, or `"due"` for a due date. The default is `"reminder"`. A due date has no end, so it doesn't accept `endDate`, `endTime`, `notifyBeforeEndMinutes` and `trackOngoingProgress`. |
| `startDate` | The date, such as `2027-03-16`. It is required. For a repeating reminder, this is its first date. |
| `startTime` | The time, such as `14:30`. |
| `endDate`, `endTime` | The end of the event. |
| `recurrence` | The rule that repeats the reminder, such as `RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR`. |
| `description` | The text of the notification. |
| `notifyBeforeStartMinutes` | How many minutes before the start the notification comes. The default is `0`, the start itself. `false` skips this notification. 1,440 minutes are one day, so `1440` means the same time on the day before. |
| `notifyBeforeEndMinutes` | How many minutes before the end the notification about the end comes, with `0` for the end itself. The default is `false`, which means no notification about the end. The reminder needs an end. |
| `priority` | `"low"`, `"medium"` or `"high"`. The default is `"medium"`. |
| `snoozeMinutes` | How many minutes _Custom_ starts from, in the list that _Snooze_ opens. |
| `askForReschedule` | `true` to ask for a new date after _Dismiss_. |
| `trackOngoingProgress` | An upcoming feature, which will show how far an event has run. It has no effect yet. |

To list the reminders of the next seven days from a frontend script:

```javascript
const reminders = await api.searchForReminders("TODAY -> TODAY+6");

for (const reminder of reminders) {
    const note = await api.getNote(reminder.noteId);
    api.log(reminder.occurrence.date + " " + note.title);
}
```

The range is written the same way as the value of `note.hasReminderFor()` in the search. Each result has the fields of the reminder and an `occurrence`, the date that was found. A repeating reminder appears only once, with its first date in the range. A reminder that notifies about the start and about the end appears twice, once for each notification. The `notifyBefore` field of a result is `"start"` or `"end"`. If the note is a task that is done or canceled, the `isSuppressed` field of the result is `true` while the reminder shows no notification. The options are:

*   `class` returns only the reminders, with `"reminder"`, or only the due dates, with `"due"`. Without it, both are returned.
*   `includeDismissed: true` also returns a date that was already dismissed.
*   `includeAdvanceNotification: true` also finds a reminder at the calculated time of its notification: the start minus `notifyBeforeStartMinutes`, or the end minus `notifyBeforeEndMinutes`.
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

A note can have two labels for the same reminder, for example two labels with the same date and time. Only the first one is used, and removing it brings the second one into effect. For this reason, the example reads the reminders again after each removal. Removing the reminder of a calendar event keeps the dates of the event. If the event gets its reminder from its calendar, `#reminder=off` is added to the event. In the same way, a task keeps its due date, and gets `#due=off` if its Task List notifies about every task.

If a method can't do what it is asked, it throws an error whose message says why, such as `invalid-date`. For every method, option and error, see the <a class="reference-link" href="../../Scripting/Script%20API/Frontend%20API.md">Frontend API</a> and the <a class="reference-link" href="../../Scripting/Script%20API/Backend%20API.md">Backend API</a>.

> [!WARNING]
> The description of a reminder is stored in a label, like any reminder, so it is not encrypted, even on a protected note. Also, a script that runs as a custom request handler and creates reminders allows anyone who can reach its address to show notifications on all your devices, and to send them to your notification channels.

## Configuration

To change the settings of reminders, go to <a class="reference-link" href="../UI%20Elements/Options.md">Options</a> → _Notifications_ and find the _Reminders_ card. These settings apply to all your devices.

*   _Time zone_: the time zone of the dates and times of all reminders. Trilium sets it automatically, from the time zone of the first device on which you open it. All your devices use this time zone, even when they are in another one. While no time zone is set, no reminder is shown.
*   _All-day reminders_: the time at which a reminder without a time is shown. The default is 09:00.

To disable all reminders, disable _Reminders_ in the _Notification categories_ card. When you enable it again, the reminders that came due meanwhile appear in the notification panel.

## Reminders in the AI chat

When _Note access_ is on, you can ask the AI chat to remind you of something, to list your reminders, to snooze or dismiss the reminders that wait, or to remove a reminder. You can also ask for a notification when a task is due or at the end of an event, or for a priority. Before each change, the chat asks for your approval, unless its permission mode lets the change run without asking. For more information, see <a class="reference-link" href="../../AI.md">AI</a>.

For a calendar event, the AI tells two kinds of requests apart:

*   "Remind me a day before the offsite" gives the event its own reminder. This reminder moves with the event.
*   "Remind me tomorrow about the offsite" adds a separate reminder for tomorrow, on the note of the event. The event keeps its date.

The AI doesn't change protected notes, so it can't add a reminder to a protected note.

## Reminders added by imports, scripts and AI

Anything that can add labels to your notes can also add reminders, such as a script, or a program that uses <a class="reference-link" href="../../Advanced%20Usage/ETAPI%20(REST%20API).md">ETAPI (REST API)</a>. Scripts can also use the methods described in _Reminders in scripts_ above. Imports and AI models have limits:

*   An import with _Safe import_ on saves the reminder labels of the archive, `#due` included, as disabled, with the `disabled:` prefix, such as `#disabled:reminder` (see <a class="reference-link" href="../Active%20content.md">Active content</a>). However, notes imported into a calendar that reminds will remind like its other events. In the same way, tasks imported into a Task List that notifies about every task will notify too.
*   A reminder label that an AI model sets as an attribute is also saved as disabled. To create or remove a reminder, the AI uses its reminder tools instead, as described in _Reminders in the AI chat_ above.

To enable a disabled reminder, edit its label and remove the `disabled:` prefix.

## Limitations

*   Reminders are shown inside Trilium, not as notifications of the operating system. On the mobile app, they are shown only while the app is open.
*   Up to 100 reminders can wait for an answer in the notification panel at the same time, including the snoozed ones. A reminder that notifies about the start and about the end counts twice while both of its notifications wait. This doesn't limit how many reminders you can create. When more are due, Trilium shows the notification _More reminders are due_. To see the others, dismiss some of the reminders in the panel.
*   [Archived notes](../Notes/Archived%20Notes.md) and [templates](../../Advanced%20Usage/Templates.md) with the `#template` label don't remind.