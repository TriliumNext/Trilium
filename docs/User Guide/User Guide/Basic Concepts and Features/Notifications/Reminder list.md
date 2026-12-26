# Reminder list
The reminder list shows the reminders of all your notes in one place, in the order of their notifications. It opens in a separate tab, so you can keep it open beside your notes. The due dates that notify are listed too. For more information about reminders and due dates, see <a class="reference-link" href="Reminders.md">Reminders</a>.

## Opening the reminder list

*   In the <a class="reference-link" href="../UI%20Elements/Global%20menu.md">Global menu</a>, choose <span class="tn-icon bx bx-alarm-exclamation"></span> _Reminders_. On mobile, _Reminders_ is the fourth card at the top of the menu.
*   In the <a class="reference-link" href="../UI%20Elements/Launch%20Bar.md">Launch Bar</a>, press the <span class="tn-icon bx bx-alarm-exclamation"></span> _Reminders_ button. It is hidden by default: to show it, move the _Reminders_ launcher from _Available Launchers_ to _Visible Launchers_.
*   To list only the reminders of a note and its descendants, right-click the note in the <a class="reference-link" href="../UI%20Elements/Note%20Tree.md">Note Tree</a> and choose _Reminders_ → _Reminders in subtree_.
*   To open the list at a certain day, month or year, right-click it in the calendar of the <a class="reference-link" href="../UI%20Elements/Launch%20Bar.md">Launch Bar</a> and choose _Reminders for this day_, _Reminders for this month_ or _Reminders for this year_. For more information about the calendar, see <a class="reference-link" href="../../Advanced%20Usage/Advanced%20Showcases/Day%20Notes.md">Day Notes</a>.
*   The _Show Reminders_ action has no keyboard shortcut by default. To assign one, see <a class="reference-link" href="../Keyboard%20Shortcuts.md">Keyboard Shortcuts</a>.

The list opens in a new tab each time. If a note is [hoisted](../Navigation/Note%20Hoisting.md) in the current tab, the list shows only the reminders of the hoisted note and its descendants.

## The header

*   The search field finds the reminders whose note title or description contains all the words that you type. A search can have at most 10 words.
*   _All_, _Upcoming_, _Overdue_ and _Dismissed_ filter the list. Each of them shows how many reminders it lists.
    *   _Upcoming_ lists the reminders whose notification is still ahead.
    *   _Overdue_ lists the reminders whose notification came and hasn't been answered yet.
    *   _Dismissed_ lists the reminders whose notification was dismissed, while no later date has come yet.
    *   _All_ lists all of them, and also the reminders whose two notifications are off.
*   The <span class="tn-icon bx bx-calendar"></span> button groups the list by day, by month or by year. Trilium remembers the selected grouping.

A list opened with _Reminders in subtree_ says so under the header, with a link to the note whose subtree it lists. To list all the reminders again, press the _Show all reminders_ button at the right of this message.

If reminder notifications are turned off in the settings, a message above the list says so. The list still shows the reminders.

## The list

Each reminder is shown at the time of its notification, in the time zone of the reminders. The time zone is set in the _Configuration_ section of <a class="reference-link" href="Reminders.md">Reminders</a>. A reminder that notifies about the start and about the end of its event appears twice, once for each notification.

The row of a reminder shows:

*   The path and the title of the note. Clicking the title opens the note in <a class="reference-link" href="../Navigation/Quick%20edit.md">Quick edit</a>. Clicking it with the middle mouse button opens the note in a new tab.
*   The dates of the event. For a repeating reminder, these are the dates of the occurrence that the notification is about.
*   A _Due date_ badge after the title, if the notification is about the due date of a task.
*   The description of the reminder, if it has one.
*   Badges: _Expired_ when the last date of the reminder is over, _Snoozed_ with the time when the notification comes back in its tooltip, _Dismissed_, how the reminder repeats, its priority, _Track ongoing progress_ (an upcoming feature) and _Request reschedule_.

For a reminder that notifies about both ends, _Start_ or _End_ after the title says which notification the row is about. A link after the dates leads to the row of the other notification.

A reminder whose two notifications are off shows a <span class="tn-icon bx bx-bell-off"></span> icon after its title. It is listed only under _All_.

The reminders of a task that is done or canceled are not listed until the task is open again. However, a due date that repeats stays in the list with its next date.

The dot of each row has the color of the reminder icon in the note tree: green for a notification that is ahead, red for one that waits for an answer, yellow for a snoozed one and gray for a dismissed one. For more information, see the _Finding reminders_ section of <a class="reference-link" href="Reminders.md">Reminders</a>.

### Now

The _Now_ line separates the notifications that already came from those that are still ahead. When the list opens, it scrolls to _Now_. If you open it from the calendar, it scrolls to the first reminder of the selected day, month or year instead, or to the next reminder if there is none in that period. If you scroll away from _Now_, the <span class="tn-icon bx bx-chevron-up"></span> or <span class="tn-icon bx bx-chevron-down"></span> button at the bottom of the list goes back to _Now_. Its arrow points in the direction of _Now_.

### The menu of a reminder

To open the menu of a reminder, press the <span class="tn-icon bx bx-dots-vertical-rounded"></span> button of its row, or right-click the row.

*   The first items open the note in a new tab, in a new split, in a new window or in Quick edit.
*   _Dismiss_ and _Snooze…_ are shown when the notification of the reminder waits for an answer, and _Mark as…_ also for the due date of a task. They work like the buttons of the notification. For a reminder that asks for a new date, the item reads _Dismiss…_.
*   _Edit reminder…_ opens the reminder in the reminders dialog, which is described in <a class="reference-link" href="Reminders.md">Reminders</a>.
*   _Delete reminder…_ removes the reminder, after asking for confirmation. For a calendar event or the due date of a task, only the reminder labels are removed, and the dates stay.

_Edit reminder…_ and _Delete reminder…_ are disabled when the reminder changed after the list was read. The list is updated a moment later.

## Collapsing the groups

To find a day, a month or a year quickly, the list can show only the headings of its groups.

*   To collapse the groups, press the <span class="tn-icon bx bx-collapse-alt"></span> button at the bottom right of the list. Holding <kbd>Ctrl</kbd> and scrolling down with the mouse wheel, or pinching on a touchpad or a touch screen, also collapses them.
*   To expand the groups again, click a heading. The reminders of that group are then shown at the top of the list. The <span class="tn-icon bx bx-expand-alt"></span> button, holding <kbd>Ctrl</kbd> and scrolling up, or spreading two fingers also expands the groups.

On mobile, the button is not shown. Pinching collapses the groups, and spreading two fingers expands them.

## Keyboard navigation

The keys of the list are the same as those of <a class="reference-link" href="../UI%20Elements/Recent%20Changes.md">Recent Changes</a>, described in its _Keyboard navigation_ section. Pressing <kbd>Enter</kbd> opens the note of the selected reminder in Quick edit.