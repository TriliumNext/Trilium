# Task List
<figure class="image"><img style="aspect-ratio:1152/720;" src="Task List_demo.webp" width="1152" height="720"></figure>

> [!NOTE]
> The Task List is currently considered beta. This means that it might face some changes in behavior until it is stabilized.

The Task List is a collection that shows its child notes as a list of tasks, each with a checkbox, an optional due date, an optional priority and an optional reminder. The tasks are grouped by when they are due, or by priority, and a pane beside the list shows the details of the selected task.

## Creating a task list

Right-click an existing note in the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20Tree.md">Note Tree</a>, select _Insert child note_ → _Collection_ → _Task List_.

The tasks are not shown in the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20Tree.md">Note Tree</a> by default, since the collection already lists them (see <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20Tree/Hiding%20the%20subtree.md">Hiding the subtree</a>). To show them, open the collection's <span class="tn-icon bx bx-cog"></span> settings and turn off _Hide child notes in tree_.

Each child note of the collection is a task. Only the direct children are shown: the children of a task are not tasks of the list. A task is a regular note, so its content can hold any notes, links or attachments that go with it.

## Adding tasks

The bar at the bottom of the list adds a task:

1.  Type the title of the task in the _Add a task_ field.
2.  Optionally, press the <span class="tn-icon bx bx-calendar"></span> button to pick a due date, with or without a time, the <span class="tn-icon bx bx-sort"></span> button to pick a priority, and the <span class="tn-icon bx bx-bell"></span> button to pick when to be reminded.
3.  Press <kbd>Enter</kbd> or the <span class="tn-icon bx bx-up-arrow-alt"></span> button.

The field stays focused after a task is added, so several tasks can be typed one after the other.

The bar is not shown when the collection is a <a class="reference-link" href="../Note%20Types/Saved%20Search.md">Saved Search</a> or is <a class="reference-link" href="../Basic%20Concepts%20and%20Features/Notes/Read-Only%20Notes.md">read-only</a>.

## How the tasks are grouped

The tasks are shown in groups, each under its own heading. A group without tasks is left out. How the open tasks are grouped is picked under <span class="tn-icon bx bx-cog"></span> _Collection options_ → _Group by_:

| Group by | Groups of the open tasks |
| --- | --- |
| _Due date_ (default) | _Overdue_ (due before today), _Today_, _Tomorrow_, _Upcoming_ (due after tomorrow) and _No due date_. |
| _Priority_ | _High priority_, _Medium priority_, _Low priority_ and _No priority_. |
| _None_ | A single list without a heading. Overdue tasks still show their due date in red. |

Whatever the grouping, the tasks that are done or canceled are shown last, in the _Completed_ group.

The grouping can also be set by the `#tasks:groupBy` label on the collection, with the value `priority` or `none`. Without the label, the tasks are grouped by due date.

To hide the completed tasks, click the _Completed_ heading. The group folds under its heading, which still shows how many tasks are completed, and clicking the heading again shows the tasks. The collection remembers whether the group is folded, except in a read-only collection, where folding lasts only until the collection is opened again.

The <span class="tn-icon bx bx-dots-vertical-rounded"></span> button at the end of the _Completed_ heading acts on all the tasks of the group at once, including the canceled ones:

*   _Archive completed tasks_ marks them as <a class="reference-link" href="../Basic%20Concepts%20and%20Features/Notes/Archived%20Notes.md">Archived Notes</a>. They leave the list but stay under the collection and in search results; removing the `#archived` label brings a task back. With `#includeArchived` on the collection, archived tasks stay in the list, and the item is unavailable once all of them are archived.
*   _Delete completed tasks..._ opens the usual confirmation for deleting notes, listing the tasks. It can also delete their clones elsewhere in the tree, or erase the tasks so that they cannot be recovered.

The button is not shown in a read-only collection or in a <a class="reference-link" href="../Note%20Types/Saved%20Search.md">Saved Search</a>.

## Sorting

Within each group, the open tasks are sorted in the order picked under <span class="tn-icon bx bx-cog"></span> _Collection options_ → _Sort by_:

| Order | Tasks |
| --- | --- |
| _Due date_ (default) | By due date, the tasks without one last. On the same day, by priority, from _High_ to _Low_ and then the tasks without one, and then a task with a time before one without. In _No due date_, the tasks are therefore sorted by priority. |
| _Priority_ | By priority, from _High_ to _Low_ and then the tasks without one, and then by due date and time. When the tasks are grouped by priority, this is the same as _Due date_. |
| _Title_ | Alphabetically, with numbers in their natural order, so that "Task 2" comes before "Task 10". |
| _Creation date & time_ | The most recently created first. |
| _Manual_ | In the order of the notes in the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20Tree.md">Note Tree</a>, which can be changed with _Move up_ and _Move down_ in the menu of a task, or by moving them in the tree if it shows them. |

Tasks that tie keep the order of the notes in the tree. In a <a class="reference-link" href="../Note%20Types/Saved%20Search.md">Saved Search</a>, the order of the search results takes the place of the tree's.

Whatever the order, the _Completed_ group is sorted by when each task was completed, the most recent first. Tasks without that date, such as the canceled ones, come last.

The order can also be set by the `#tasks:sortBy` label on the collection, with the value `priority`, `title`, `dateCreated` or `manual`. Without the label, the tasks are sorted by due date.

## Task rows

A task's row shows, after its title:

*   The other labels of the task, except the ones the Task List manages itself (see _Under the hood_ below).
*   The priority, unless the task is completed: a <span class="tn-icon bx bxs-down-arrow"></span> blue triangle for _Low_, an orange bar for _Medium_ and a <span class="tn-icon bx bxs-up-arrow"></span> red triangle for _High_.
*   A <span class="tn-icon bx bx-repeat"></span> icon if the task repeats, unless it is completed. Hovering over it shows how often.
*   The due date, in red when the task is overdue. A completed task shows when it was completed instead, with a <span class="tn-icon bx bx-check"></span> icon; hovering over it also shows the due date.
*   The reminder, with a <span class="tn-icon bx bx-bell"></span> icon, faded once its time has passed. A repeating reminder shows its next date, and a reminder without a time fades after the time set for such reminders, 09:00 by default.

## Task states

Tasks use the same states as the to-do lists of text notes. By default they are:

*   _None_: an open task.
*   _Doing_.
*   _Done_.
*   _Maybe_.
*   _Cancelled_.

The states, their icons and colors, and which of them count as completed can be changed; see <a class="reference-link" href="../Advanced%20Usage/Customizing%20to-do%20task%20states.md">Customizing to-do task states</a>.

To change the state of a task, use its checkbox or the shaded area around it, which covers the whole start of the row:

*   Click the area to mark it as done, or to open it again.
*   Middle-click the area to move it to the next state, in the order of the states, coming back to _None_ after the last one. A state hidden from the toolbar is skipped, and so is a state that would move a repeating task to its next date (see _Repeating tasks_ below), such as _Done_ or _Cancelled_.
*   Right-click the area to pick a state from a menu. The menu ends with _Edit task states_, which opens the configuration of the states.

Without the checkbox, pick a state under _Status_ in the task menu (see below), or select the task and pick it under _Status_ in the details pane.

A task in a completed state (by default only _Done_) moves to the _Completed_ group and its title is struck through. So does a task in the _Cancelled_ state, whether or not that state counts as completed.

Trilium records when a task entered a completed state in `#taskCompletedDate`. Moving the task to another completed state keeps that date, and moving it back to an open state removes it.

A task that repeats stays open when it is marked as done or canceled, and moves to its next date (see _Repeating tasks_ below).

## The task details

Click a task to select it and show its details in a pane beside the list. A click with <kbd>Ctrl</kbd> (or another modifier) on the title opens the note as any link does, instead of selecting it.

The pane shows:

*   At the top, the buttons to open the task as a note, and the <span class="tn-icon bx bx-palette"></span> button to change its color.
*   _Status_: the state of the task.
*   _Completed_: when the task was completed, shown only for a completed task. It can be changed to correct the date, and emptying it removes the date without reopening the task.
*   _Due date_: the day the task is due, optionally with a time. Empty the field to remove the due date.
*   _Notify when due_: whether to be notified when the task is due, and when the notification comes (see _Due dates and reminders_ below). It is shown only for a task with a due date.
*   _Repeats_: how often the task repeats (see _Repeating tasks_ below).
*   _Priority_: _High_, _Medium_, _Low_ or _None_, each with its icon and color.
*   _Reminder_: the day and time to be reminded of the task. Empty the field to remove the reminder.
*   The content of the task's note, which can be edited in place. A link in it to another task of the list selects that task.

To give the task more room, press the <span class="tn-icon bx bx-expand-alt"></span> button next to the close button. The pane grows into a large card over the list. Press <span class="tn-icon bx bx-collapse-alt"></span> or click outside the card to put the pane back beside the list.

To close the pane, press the <span class="tn-icon bx bx-x"></span> button or <kbd>Esc</kbd>. <kbd>Esc</kbd> inside a field or a popup of the pane first closes that.

## The task menu

Right-click a task, or press the <span class="tn-icon bx bx-dots-vertical-rounded"></span> button at the end of its row, to open its menu. Besides the usual items of a note link (such as opening it in a new tab), it holds:

*   <span class="tn-icon bx bx-rename"></span>_Rename_, which edits the title of the task in its row. Press <kbd>Enter</kbd> or click elsewhere to save the title, or <kbd>Esc</kbd> to keep the old one.
*   <span class="tn-icon bx bx-checkbox-checked"></span>_Status_, which picks the state of the task, as the menu of its checkbox does.
*   <span class="tn-icon bx bx-calendar"></span>_Due date_, which picks the due date of the task.
*   <span class="tn-icon bx bx-sort"></span>_Priority_, which picks the priority of the task.
*   <span class="tn-icon bx bx-up-arrow-alt"></span>_Move up_ and <span class="tn-icon bx bx-down-arrow-alt"></span>_Move down_, which move an open task past the one before or after it in its group. They are offered only when the tasks are sorted by _Manual_ (see _Sorting_ above), and not in a Saved Search or in a collection whose children are sorted by `#sorted`.
*   <span class="tn-icon bx bx-outline"></span>_Duplicate_, which adds a copy of the task, with its content, right after it.
*   <span class="tn-icon bx bx-archive"></span>_Archive note_, or _Unarchive note_ for an archived task.
*   <span class="tn-icon bx bx-trash"></span>_Delete..._, which deletes the task after a confirmation.
*   A palette to change the color of the task.

These items, except the usual ones of a note link, are left out when the collection is read-only.

Right-click with <kbd>Ctrl</kbd> opens the task in a popup, as on any link.

## Due dates and reminders

A due date is a day, optionally with a time. Picking it in the bar, the pane or the menu opens a calendar with buttons for today, tomorrow and next week. If you pick only a time, the day is set to today. To remove the due date, press _No date_, and then the <span class="tn-icon bx bx-check"></span> button.

A new task list notifies you when its tasks are due. If a task has no time, the notification comes at 09:00 on the day it is due. If you add a task for the same day after that time, the notification comes at once.

The state of a task can also be set from its notification, by pressing <span class="tn-icon bx bx-checkbox-checked"></span> _Mark as..._. For more information, see <a class="reference-link" href="../Basic%20Concepts%20and%20Features/Notifications/Reminders.md">Reminders</a>.

To turn off the notification of a single task, select the task and turn off _Notify when due_, the switch next to the <span class="tn-icon bx bx-alarm"></span> icon in the details pane. To be notified earlier, select a time in the list after the switch. The <span class="tn-icon bx bx-dots-vertical-rounded"></span> button after the list opens a menu with the priority of the notification and _Request reschedule_, which asks for a new due date after you press _Dismiss_.

To turn off the notifications of all the tasks, turn off _Notify when tasks are due_ under <span class="tn-icon bx bx-cog"></span> _Collection options_. You can then turn on _Notify when due_ for single tasks. In a collection that you switch to the Task List view, the option is off until you turn it on. It is not available when the collection is a <a class="reference-link" href="../Note%20Types/Saved%20Search.md">Saved Search</a>.

To be notified earlier about every task, for example one day before, add this label to the Task List collection, not to each task:

```
#due:notifyBeforeStart(inheritable)=1d
```

A reminder is separate from the due date: it notifies at the day and time it names, whether or not the task has a due date, and needs a time. It is stored as a <a class="reference-link" href="../Basic%20Concepts%20and%20Features/Notifications/Reminders.md">Reminders</a> shorthand on the task, so it notifies, can be snoozed or dismissed, and shows in the list of reminders as any other reminder. Removing a task's reminder from the Task List keeps the rest of the label's value, such as a description, when another field of the reminder remains.

A task that is done or canceled shows no notifications, neither for its due date nor for its reminder. If a notification of the task is waiting for an answer, it disappears. For more information about these notifications, see <a class="reference-link" href="../Basic%20Concepts%20and%20Features/Notifications/Reminders.md">Reminders</a>.

## Repeating tasks

To make a task repeat, select it and press the button next to the <span class="tn-icon bx bx-repeat"></span> icon in the details pane. A task can repeat every number of days, weeks, months or years, and a weekly task on several days of the week. It repeats without an end, until a date or for a number of times.

Marking a repeating task as done, or moving it to any other completed state, does not complete it. Instead:

*   The due date moves to the next date after today, or after the due date if the task is done early. An overdue task skips the dates it missed.
*   If the notification about the old due date is waiting for an answer, it disappears. The next notification comes at the new due date.
*   The reminder moves by the same number of days.
*   The task goes back to the _None_ state.
*   If the task repeats for a number of times, one less is left. Missed dates do not count.

A message shows the next date, with an _Undo_ button that puts everything back.

The last repetition is completed as any other task. No copy of the task is kept for the times it was done.

Moving a repeating task to the _Cancelled_ state skips its current date. The task moves to its next date in the same way, but if it repeats for a number of times, the number stays the same.

To end a repeating task before its last repetition, set _Repeats_ to _Does not repeat_, and then mark the task as done or canceled.

When you choose the state from a notification, it applies to the date that the notification is about, and not to the date in the list, which can be an earlier one. The notifications about earlier dates are dismissed too.

If a task repeats for a number of times, its notifications stop after as many dates, even if you didn't complete the task on all of them. Marking the task as done then moves it to its next date, which notifies again.

A repeating task without a due date counts from the day of its reminder, or from today if it has none, and gets a due date the first time it is done. A task that repeats every month on the 31st skips the shorter months. If the due date is not on one of the selected weekdays, the task is still due on that date, and repeats on the selected weekdays after it.

> [!NOTE]
> Only the Task List and the notification about the due date move a task to its next date. Changing `#taskState` in another way (such as from a script or a <a class="reference-link" href="Kanban%20Board.md">Kanban Board</a>) completes the task. If such a task repeats and notifies about its due date, it still notifies at the next date.

## Showing the tasks in a calendar

A <a class="reference-link" href="Calendar.md">Calendar</a> looks for a start date, so it does not show the tasks of a Task List by default. To show each task on the day it is due, and at its time if it has one, add these labels to the Task List collection, not to each task:

```
#calendar:startDate(inheritable)=dueDate #calendar:startTime(inheritable)=dueTime
```

Moving a task in the calendar changes its due date. Completed and canceled tasks are shown as well, until they are archived.

With the labels in place, there are two ways of showing the tasks:

*   To see the tasks of one list, switch the view of the collection from _Task List_ to _Calendar_. Switch back to get the list again.
*   To see the tasks next to other events, or those of several lists together, place the Task Lists, each with the labels, inside a calendar collection, by moving or [cloning](../Basic%20Concepts%20and%20Features/Notes/Cloning%20Notes.md) them there. The calendar also looks for events in the notes below its child notes, except when it is used for the Journal.

## Colors

A task's color tints its icon and title in the list. Its due date and reminder keep their own colors, so an overdue task still shows its date in red. To change the color, use the palette in the task's menu or the <span class="tn-icon bx bx-palette"></span> button in the details pane.

## Keyboard and mouse

| Action | Where | Result |
| --- | --- | --- |
| Click | A task | Selects the task and shows its details. |
| <kbd>Ctrl</kbd>+Click | The title of a task | Opens the note, as a link does. |
| Right-click | A task | Opens the task menu. |
| <kbd>Ctrl</kbd>+Right-click | A task | Opens the note in a popup. |
| Click | A checkbox or its shaded area | Marks the task as done, or open again. |
| Middle-click | A checkbox or its shaded area | Moves the task to the next state. |
| Right-click | A checkbox or its shaded area | Opens the menu of states. |
| <kbd>↑</kbd> / <kbd>↓</kbd> | A task | Moves to the previous or next task. <kbd>↓</kbd> on the last task moves to the _Add a task_ field. |
| <kbd>Home</kbd> / <kbd>End</kbd> | A task | Moves to the first or last task. |
| <kbd>Enter</kbd> | A task | Selects the task and shows its details. |
| <kbd>Space</kbd> | A task | Marks the task as done, or open again. |
| <kbd>F2</kbd> | A task | Renames the task in its row. |
| <kbd>Ctrl</kbd>+<kbd>↑</kbd> / <kbd>↓</kbd> | An open task | Moves the task up or down in its group, where the task menu offers _Move up_ and _Move down_. |
| <kbd>Delete</kbd> | A task | Deletes the task after a confirmation. |
| <kbd>Enter</kbd> | The _Add a task_ field | Adds the task. |
| <kbd>↑</kbd> | The _Add a task_ field | Moves to the last task. |
| <kbd>Esc</kbd> | The details pane | Closes the pane. |
| <kbd>F4</kbd> or <kbd>↓</kbd> | A date field | Opens the date picker. |
| <kbd>Enter</kbd> | A date field | Saves the typed date. |

To start using the keyboard, click a task or press <kbd>Tab</kbd> until one is outlined. The arrow keys go through the tasks of all the groups, except those of a folded _Completed_ group. When a task leaves its group, such as when it is marked as done, the focus moves to the next task, so several tasks can be marked one after the other.

In a read-only collection, the keys that change a task do nothing.

> [!NOTE]
> <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Enter</kbd>, which cycles the state of a to-do item in a text note, does not apply to the tasks of a Task List.

## Mobile support

On a narrow screen, the due date, the reminder and the labels of a task are shown on a second line, under its title.

On a phone or a tablet, the details of a task open in a dialog instead of a pane beside the list. On a phone, the pickers of the due date and the reminder open as a sheet from the bottom of the screen, whether from a task's row, its details or the _Add a task_ field, with the day and the time on separate pages.

## Under the hood

The Task List stores everything as <a class="reference-link" href="../Advanced%20Usage/Attributes/Labels.md">Labels</a> on the task notes, so they can be searched, edited or set by scripts:

| Label | Description |
| --- | --- |
| `#taskState` | The identifier of the task's state, such as `done`. An open task has none. |
| `#taskCompletedDate` | When the task entered a completed state, as `YYYY-MM-DDTHH:mm:ss` followed by the offset from UTC, such as `2026-12-21T09:30:00+02:00`. Without an offset, it is read in the time zone of the device. |
| `#dueDate` | The day the task is due, as `YYYY-MM-DD`. |
| `#dueTime` | The time the task is due, as `HH:mm`. |
| `#taskRecurrence` | How the task repeats, as an iCalendar rule, such as `RRULE:FREQ=WEEKLY;BYDAY=MO,FR`. It is separate from the `#recurrence` of calendar events, so a calendar shows only the next date of the task. |
| `#due` | Turns on the notification about the due date. A new Task List has this label as `#due(inheritable)`, for all its tasks. With the value `off`, it turns off the notification of a single task. See <a class="reference-link" href="../Basic%20Concepts%20and%20Features/Notifications/Reminders.md">Reminders</a>. |
| `#due:*` | The options of this notification, such as `#due:notifyBeforeStart`. See <a class="reference-link" href="../Basic%20Concepts%20and%20Features/Notifications/Reminders.md">Reminders</a>. |
| `#taskSeries` | Added when a repeating task that notifies about its due date moves to its next date, so that the notifications continue from the new date. It is recommended not to change it. |
| `#taskPriority` | The priority of the task: `low`, `medium` or `high`. A task without one has none. |
| `#reminder` | The reminder of the task, as `YYYY-MM-DD HH:mm`. See <a class="reference-link" href="../Basic%20Concepts%20and%20Features/Notifications/Reminders.md">Reminders</a>. |
| `#color` | The color of the task. |

These labels are not shown in the row of a task, as the row already displays most of them as a checkbox, a date, a repeat icon, a priority icon, a reminder and a color. A `#taskPriority` with any other value, such as `5`, counts as no priority and is shown as a regular label. So is a `#taskRecurrence` that the task cannot follow, such as a rule for every second Tuesday of the month; such a task is completed normally.

The collection itself is a note with `#viewType=tasks`, created from the _Task List_ template or by switching the view of another collection.

## See also

*   <a class="reference-link" href="../Advanced%20Usage/Customizing%20to-do%20task%20states.md">Customizing to-do task states</a>
*   <a class="reference-link" href="../Basic%20Concepts%20and%20Features/Notifications/Reminders.md">Reminders</a>
*   <a class="reference-link" href="Calendar.md">Calendar</a>
*   <a class="reference-link" href="Kanban%20Board.md">Kanban Board</a>