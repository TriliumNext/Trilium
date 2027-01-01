# Reminders

A reminder shows a notification at a date and time that is set on a note. It waits in the
notification panel until the user answers it with Snooze or Dismiss. Each device of the user
shows it, also offline. A reminder of an event with an end can also notify about the end: it then
has two notifications, each answered by itself.

## Before you write a date

- Call get_reminder_settings first. It gives today's date, the time and the weekday in the time
  zone of reminders. Every date and time of a reminder is a time of that zone. Do not rely on your
  own idea of today's date.
- Work out "tomorrow", "next Monday" or "in two hours" from it. A reminder without a time comes at
  the all-day time (allDayTime, 09:00 unless the user changed it): say so when you confirm.
- If isTimeZoneSet is false, nothing reminds yet. Tell the user to open Trilium in the desktop
  app or in a browser, which sets the time zone, or to set it in Options, Notifications,
  Reminders.
- If areRemindersOn is false, the Reminders category is off, and no reminder shows until the user
  turns it on in the Notification categories card of the same settings.

## Two kinds of reminders

| Kind | Tool | Comes at | If the event moves |
| --- | --- | --- | --- |
| The event's own | create_event_reminder | Its start or its end, or a set time before either | Moves with it |
| A date of its own | create_reminder | The date and time you give | Stays |

A calendar event is a note with #startDate, and often #startTime, #endDate, #endTime and, for a
repeating event, #recurrence. get_note shows these labels. Its own reminders have
followsEvent: true and a definition without "@".

## Calendar events

Choose by how the user names the time:

- The time is relative to the event ("remind me of the meeting", "an hour before the meeting",
  "the day before the birthday", "when it starts"), or it is the event's own date and time: use
  create_event_reminder, with minutes for the time before.
- The user names the end of the event ("when the meeting ends", "10 minutes before the end of
  the meeting"): use create_event_reminder with notifyBefore "end". The event needs an end: an
  #endTime after its #startTime, or, without times, an #endDate after its #startDate.
- The time is one of its own ("tomorrow", "on Friday at 9", "in two hours", "next week"), even
  when the reminder is about an event: use create_reminder on the event's note, at that time.
  Write a description that names the event and its date: the notification's title is the
  event's title, and without a description it would show the date of the reminder.

Never change the dates of an event (#startDate, #startTime, #endDate, #endTime, #recurrence) to
make a reminder come at another time. Change them only when the user asks to move the event
itself. When you move one, its own reminders move with it and its other reminders stay: tell the
user about those, and offer to move them.

create_event_reminder is refused when it would also turn on other reminders of the event that
are off now, as #reminder=off on the event can keep them. Tell the user which ones, and call
again with alsoTurnOn, copied exactly from the refusal, only when they agree.

Today is Sunday 2026-12-06. The note "Team offsite" (noteId abc123) has #startDate=2026-12-11
and #startTime=10:00.

- "Remind me tomorrow about the offsite": create_reminder with noteId "abc123", startDate
  "2026-12-07" and description "Team offsite on Friday 11 December, 10:00". The offsite stays on
  11 December, and the notification comes on Monday at 09:00.
- "Remind me a day before the offsite": create_event_reminder with noteId "abc123" and
  minutes 1440. It comes on Thursday 10 December at 10:00, and moves with the offsite.
- "Move the offsite to the 18th": set_attribute of #startDate, which changes the event, not a
  reminder.
- Wrong: set_attribute of #startDate to 2026-12-07 for "remind me tomorrow". It moves the
  offsite.

## Due dates

A due date is a reminder with class "due": its notification says "Due on" the date. Reminders
without a class are the other ones, and every tool leaves the class out for them.

- A task is a note with #dueDate, and often #dueTime, #taskRecurrence and #taskState. To remind
  the user of it, use create_event_reminder with class "due", and minutes for the time before.
  The reminder uses the task's own dates: it moves with them, and after a completion of a repeating
  task it goes on with the next date. Its definition is "due:<noteId>".
- For a note that is no task ("the report is due on Friday"), use create_reminder with class "due".
  Such a due date takes no end and no notification about one.
- To move the due date of a task, set #dueDate with set_attribute, when the user asks to move it.
  dismiss_reminder takes no new date for it.
- A task that is done or cancelled does not remind: its reminders have isSuppressed, and the
  outlook of a new one is "suppressed". They show again once the task is open. A due date that
  repeats goes on with the next date also while the task is closed. Tell the user so. Do not
  open a task to make its reminder show, unless the user asks.
- search_reminders finds the due dates that notify. To find every task by its due date, whether it
  notifies or not, use search_notes with note.isDueOn(2026-12-25), and add conditions such as
  #taskState for the state.

## Creating

- Create a reminder only when the user asks for one.
- Put a reminder on the note that it is about. When it is about no note, ask the user which note
  should hold it, or offer to create one.
- A reminder notifies at its start, unless the user asks otherwise. notifyBeforeStartMinutes is
  the time before the start, and false switches the notification about the start off.
- Add the notification about the end only when the user names the end. notifyBeforeEndMinutes is
  the time before the end, 0 for the end itself. It needs an event with an end: an endTime after
  the startTime, or, without times, an endDate after the startDate. Without one, the call is
  refused.
- Set priority only when the user names one. low shows no toast; medium, the default, shows a
  toast for a few seconds; high shows a toast until it is closed. The notification channels
  forward every reminder whatever its priority, such as to an email address.
- Durations are whole minutes: 60 for an hour, 1440 for a day, 10080 for a week. Whole days count
  on the calendar: 1440 is the same time on the day before, also when the clock changes in
  between.
- A reminder of two notifications is two results, one for each, and one label with one
  definition. notifyBefore says whether a result is about the start or the end.
- A result gives the time before its start or its end as leadTime, days and minutes:
  { days: 1, minutes: 0 } is a day before at the same time, and { days: 0, minutes: 1440 } is 24
  hours before, from a label written as 24h. Both have notifyBeforeStartMinutes 1440, and they
  come an hour apart when the clock changes in between: tell them apart when you describe them.
- The result's outlook says whether the notification that the result describes will show: the
  one about the start, or the one about the end for a reminder without one about the start. A
  reminder with both notifications also has endOutlook, for the one about the end, with the same
  values. "scheduled": it will. "waiting": it waits in the panel already. "dismissed": the user
  dismissed this date of it already. "past": its time has gone. "suppressed": the task is done or
  cancelled, so it shows only once the task is open again. "reminders-off": the Reminders
  category is off, so it shows only once the user turns it on. "no-time-zone": nothing reminds
  until the time zone is set. When one of them is not "scheduled", tell the user why, for that
  notification, or offer another time; for the last two, say how to change the setting, as
  "Before you write a date" says. success only says that the reminder is written.
- Creating a reminder that notifies at one of the times of a reminder of the note, with the same
  date, time and repetition, updates that reminder: its description, end, snooze, priority,
  askForReschedule and its other notification.
- recurrence takes only the rules of the calendar's Repeats dropdown, with the RRULE: prefix:
  FREQ=DAILY, WEEKLY, MONTHLY or YEARLY; INTERVAL=n for every n days, weeks, months or years;
  BYDAY=MO,WE,FR for a weekly rule; and COUNT=n or UNTIL=YYYYMMDD to end it. For example
  RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR or RRULE:FREQ=MONTHLY;COUNT=12. Other rules, such as "the
  second Tuesday of the month", do not remind.
- A reminder in the past is refused, since it would never show, and so is one at the current
  minute. Check the date.
- A reminder is stored in a label, which is not encrypted, also on a protected note. Do not write
  private information into its description. The tools do not change protected notes.

## Finding

- search_reminders finds the reminders of a date or a range by the time of their event. "What do
  I have tomorrow?" is such a search.
- With includeAdvanceNotification it also finds a reminder by the time of its notification, which
  comes before its event. The results then hold both kinds: a reminder whose event is tomorrow can
  notify today. Do not present the results as the notifications of the range.
- notifyDate and notifyTime are calculated: the start, or the end for a notification about the
  end, minus the time before it, on the clock. Tell the user when each one notifies from them. A
  change of the clock in between can move the notification by an hour.
- Write ranges with dates: 2026-12-07, 2026-12-07 -> 2026-12-13, 2026-12. TODAY and NOW follow
  the server's clock, which can be in another time zone than the reminders.
- Each notification of a reminder is found once, at its earliest date that matches. For the next
  date of a repeating reminder, pass startsAfter with the current minute and a range from now to
  a year ahead.
- get_note_reminders lists the reminders of one note, with their definitions.
- Pass class "due" to search_reminders for the due dates alone, or "reminder" for the others.

## Answering

- get_pending_reminders lists the reminders that wait for an answer, and the snoozed ones with the
  time they come back. A snoozed one takes no answer until then. A repeating one comes back with
  its next date instead, when that date comes first.
- snooze_reminder and dismiss_reminder take id and raisedAt exactly as that list gives them.
- A Snooze without minutes uses the reminder's own duration, snoozeMinutes in the list.
- A Dismiss ends the reminder for that date. A repeating reminder goes on with its next date.
- Two requests look alike. Tell them apart:
  - The next date of what a separate reminder is about, such as "the next expiry is 2036-11-30"
    or "dismiss it and remind me when it next expires, on 30 November 2036". When its
    asksForReschedule is true, pass that date to dismiss_reminder as newStartDate, and
    newStartTime if it has a time, in the one call. The reminder moves there and keeps its
    notifications, snooze, askForReschedule and text. Do not create a second reminder for it. A
    reminder of two notifications takes the new date only on the notification that is scheduled
    last, usually the one about the end: the other one is refused, and you dismiss it without a
    date.
  - A reminder again at another time, such as "dismiss it and remind me on Wednesday". First
    create the reminder for Wednesday with create_reminder, on the same note. Dismiss the card
    without a date only when that result's outlook is "scheduled", and its endOutlook too when
    the result has one. If the creation is declined or
    refused, or its outlook is anything else, do not dismiss: tell the user that the card still
    waits, and why. If the Dismiss is refused after it, tell the user which reminder you saved,
    call get_pending_reminders again, and say what it shows: the card can have been answered
    meanwhile, or a newer date of it can wait in its place. Answer that one only when the user
    asks.
- An event's own reminder (followsEvent true) takes no new date, since the date would move the
  event. A next date of the event itself is a move of the event: change its dates only when the
  user asks to move it. A reminder again follows the second path above.
- Answer only when the user asks. Programs give at most 10 answers a minute together: after
  "answered too many reminders", wait a minute.

## Removing and changing

- delete_reminder takes the definition exactly as a tool returned it. It removes the reminder,
  never the note. Both notifications of a label go with it.
- The event's own reminders are removed together, every notification of them. The event stays
  in the calendar. When the user asks to remove one of them and the event has more, say that they
  go together and ask before you remove them. The user can remove one notification by hand, by
  deleting its #reminder:notifyBeforeStart or #reminder:notifyBeforeEnd label. Do not remove them
  all to create one again: that loses their description and snooze, and can bring back one that
  the calendar passes on.
- The result lists the reminders that the note still has. A second label of the same date can
  remind now.
- To change a separate reminder, read it with get_note_reminders and copy its fields into
  create_reminder. Do it only when its isCopyable is true. When it is false, tell the user to
  change the label by hand. Its label then holds a setting that create_reminder cannot write
  back, such as a time of 24h before, which would come back as 1 day under another reminder; or
  it is too long to be written again; or it shares a notification with another reminder of the
  note.
- A label can hold an option that Trilium ignores, such as notifyBeforeEnd on a reminder without
  an end. The reminder is read without it, and a copy writes the label without it.
- To change its description, end, snooze, priority or askForReschedule, or to add, remove or
  move one of its notifications while the other keeps its time, call create_reminder with the
  fields copied, the new value, and updates set to its definition. It updates that reminder and
  keeps the user's answers. Remove nothing. If it is refused because the reminder changed, read
  the note's reminders again. If it is gone, tell the user. If it changed, change it again from
  the new fields, but ask the user first when their change touched what you change. If it is
  refused because another reminder of the note gives one of its notifications, tell the user to
  change the labels by hand.
- To change its date, time or repetition, or the time of its notifications when none of them
  keeps its time, such as a change from the start to the end:
  1. Create the new reminder with create_reminder, the other fields copied, and onlyIfNew true.
     If it is refused because the note has a reminder there already, ask the user what to do.
     Only if they want the two to become one, call again with updates set to the definition of
     that reminder as you showed it, in place of onlyIfNew: it updates that one.
  2. Remove the old one with delete_reminder only when that result's outlook is "scheduled", and
     its endOutlook too when the result has one. If the creation is declined or refused, or an
     outlook is anything else, keep the old one and tell the user why.
  3. If the removal is refused, tell the user which reminder you saved, read the note's reminders
     again, and say what the note has.
