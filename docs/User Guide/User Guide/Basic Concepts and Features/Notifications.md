# Notifications
Notifications tell you about things that need your attention, such as a security notice from Trilium or a reminder that you set on a note.

Click the <span class="tn-icon bx bx-bell"></span> bell near the right end of the tab bar to see your notifications. On a phone, tap the bell in the <a class="reference-link" href="UI%20Elements/Launch%20Bar.md">Launch Bar</a>. On a tablet, the bell is in the tab bar, as on the desktop.

You can also open and close the list with a keyboard shortcut, which has no keys by default. To set them, go to <a class="reference-link" href="UI%20Elements/Options.md">Options</a> → _Shortcuts_ and look for _Toggle Notification Panel_. The shortcut does nothing in <a class="reference-link" href="Zen%20mode.md">Zen mode</a>, which hides the bell.

A number on the bell counts the notifications you haven't seen yet. A dot means you've seen them all, but some are still unread.

## Reading and clearing notifications

*   Click a notification to open its note, when it has one. This also marks it as read.
*   To mark a notification as read, click the dot beside it.
*   To mark the whole list as read, press <span class="tn-icon bx bx-check-double"></span> _Mark all as read_.
*   To copy the title and the description of a notification, right-click it and select <span class="tn-icon bx bx-copy"></span> _Copy notification message_.
*   To remove a notification, right-click it and select <span class="tn-icon bx bx-trash"></span> _Remove_.
*   To remove all notifications, press <span class="tn-icon bx bx-trash"></span> _Clear all_. Notifications that need an answer stay in the list.

Trilium clears older notifications automatically, starting with the ones you've read.

A notification from a script can do something else when you click it, as the script decides.

## Notifications that need an answer

Some notifications stay until you answer them with one of their buttons, for example a reminder, with its _Snooze_ and _Dismiss_ buttons (see <a class="reference-link" href="Notifications/Reminders.md">Reminders</a>).

To remove one anyway, right-click it, select <span class="tn-icon bx bx-x-circle"></span> _Dismiss anyway_ and confirm with _Dismiss_. If the script behind its buttons doesn't run on this device, the notification shows a _Dismiss anyway_ button directly.

## Operations in progress

An operation that takes a while can show its progress at the top of the list, for example a script that processes many notes. These notifications show no toast, and they disappear when the operation ends. Until then, the bell fills up from the bottom as the operation progresses. While an operation can't tell how far along it is, a highlight runs around the bell's outline. In the desktop application, the Trilium icon in the taskbar of Windows or in the Dock of macOS shows the progress too.

## Keyboard navigation

*   <kbd>↑</kbd> and <kbd>↓</kbd> move between the notifications in the list, including the operations in progress. Pressing <kbd>↓</kbd> on the bell opens the list at the first notification.
*   <kbd>←</kbd> and <kbd>→</kbd> move between a notification, its buttons and the dot that marks it as read. Pressing <kbd>Enter</kbd> on one of them works like clicking it.
*   Pressing <kbd>Enter</kbd> on a notification opens its note, when it has one.
*   Pressing <kbd>Space</kbd> on a notification marks it as read.
*   Pressing <kbd>Delete</kbd> removes the notification. A notification that needs an answer stays in the list.

## Toasts and sound

New notifications can also pop up as a toast, with a sound:

*   Most notifications show a toast for a few seconds.
*   High-priority notifications show a toast with no timer. Close the toast or mark the notification as read to clear it. Enabled channels can also forward these notifications; see <a class="reference-link" href="Notifications/Notification%20channels.md">Notification channels</a>.
*   Low-priority notifications only appear in the bell.

The priority of a reminder is the one that you give it. Without one, a reminder shows a toast for a few seconds, like most notifications. Enabled channels forward the reminders whatever their priority. For more information, see <a class="reference-link" href="Notifications/Reminders.md">Reminders</a>.

Clicking a toast works like clicking the notification in the list. The sound plays unless you turn off _Sound alerts_ in the settings, and the bell shakes as it plays.

To pause toasts and sounds, turn on _Silent_ at the top of the list. Notifications still appear in the bell, which shows <span class="tn-icon bx bx-bell-off"></span> while _Silent_ is on and shakes in place of the sound. _Silent_ doesn't sync: browsers connected to the same server share it, and a desktop app has its own.

Reminders that came due while Trilium was closed don't show a toast each. A single toast says how many are waiting.

## System notifications

In the desktop application, new notifications pop up as notifications of the operating system instead of toasts. These system notifications also appear while Trilium is minimized or hidden in the tray.

System notifications are on by default. To show toasts instead, go to <a class="reference-link" href="UI%20Elements/Options.md">Options</a> → _Notifications_ and turn off _System notifications_ in the _Alerts_ card. This setting applies only to the desktop application where you change it. To see what a system notification looks like, press the <span class="tn-icon bx bx-send"></span> button next to the switch. It shows a test notification, even while the switch is off.

A system notification shows the title and the description of the notification. A notification about a [protected note](Notes/Protected%20Notes.md) shows only its public text, or its category such as _Reminder_, with a hint to open Trilium for the details. Its private details never appear in a system notification, even while the protected session is open, because the operating system keeps its notifications in a history that remains after a crash or a power cut.

*   Clicking a system notification opens Trilium and works like clicking the notification in the list.
*   A system notification has the buttons of the notification, such as _Snooze_ and _Dismiss_ of a reminder. Pressing one of them opens Trilium, which can then ask for more, for example how long to snooze.
*   A system notification closes when you read or remove the notification in Trilium, also on another device.
*   On Windows, a high-priority notification stays on the screen until you close it.
*   _Silent_ pauses system notifications too, and _Sound alerts_ turns off their sound.
*   While a Trilium window is on the screen, Trilium plays its sound as usual. While all its windows are minimized or hidden, the operating system plays its own sound instead.

If the operating system refuses a notification, for example because notifications are turned off for Trilium in the system settings, Trilium shows a toast instead. For the next 10 minutes, new notifications pop up as toasts, and the _System notifications_ setting shows the error.

System notifications have these limitations:

*   They aren't available on macOS or in the Flatpak version.
*   On Windows, only the installed version of Trilium can show them. The `.zip` archive and the portable version can't.
*   On Linux, a high-priority notification disappears from the screen after a few seconds, like the others.
*   GNOME and KDE play no sound for system notifications, so new notifications are silent while all Trilium windows are minimized or hidden.
*   On KDE Plasma, a notification whose banner has disappeared stays in the history of the system, even after you read it in Trilium.

## Configuration

To change the notification settings, go to <a class="reference-link" href="UI%20Elements/Options.md">Options</a> → _Notifications_, or right-click the bell and select <span class="tn-icon bx bx-cog"></span> _Notification settings_. These settings apply to all your devices, except _System notifications_.

### Sound

_Sound alerts_ plays a sound with each toast or system notification and shakes the bell. To hear the sound, press the <span class="tn-icon bx bx-bell"></span> button next to the switch. To use a sound of your own, press _Browse..._ under _Custom sound_ and choose an MP3, OGG or WAV file of up to 1 MiB.

### Categories

_Notification categories_ lets you turn off whole groups of notifications: _General_, _Reminders_ and _Security_. Notifications of a category that is off are dropped, and turning the category on again doesn't bring them back. _Reminders_ is an exception: the reminders that came due while it was off are shown when you turn it on again.

> [!WARNING]
> _Security_ holds Trilium's security notices, such as a warning about wrong codes for the second factor or about a notification channel with a new destination. Turning it off drops these notices.

_Software updates_, at the end of the card, makes Trilium check GitHub for a new version every few hours. When one is out, a card at the top of the list announces it, with _See release notes_ and _Skip this version_. A skipped version isn't announced again on any device, but the next one is. Each device compares the new version with its own, so the card shows only where an older version runs. The web version and the Android app don't check for updates.

### Reminders

The _Reminders_ card sets the time zone of reminders and the time of the reminders without a time. See <a class="reference-link" href="Notifications/Reminders.md">Reminders</a>.

### Channels

Channels forward important notifications outside Trilium, for example by email or to your phone. See <a class="reference-link" href="Notifications/Notification%20channels.md">Notification channels</a>.

## Protected notes

A notification about a [protected note](Notes/Protected%20Notes.md) keeps its details private. Open the protected session to see them. Until then, Trilium shows a general message, or the public text that the script supplied. _Copy notification message_ copies the details only while the protected session is open.

## Using several devices

Notifications sync between your devices. A notification you read or remove on one device is read or removed on the others too.

## Notifications from scripts

Scripts can raise notifications, give them buttons and show the progress of their work. Such a notification names the script that raised it, with a link to the script's note, or to the <a class="reference-link" href="../Note%20Types/Render%20Note.md">Render Note</a> that runs the script. See <a class="reference-link" href="../Scripting/Notifications%20in%20scripts.md">Notifications in scripts</a>.

## Notifications from other programs

Other programs can also raise notifications, using <a class="reference-link" href="../Advanced%20Usage/ETAPI%20(REST%20API).md">ETAPI (REST API)</a>. For example, a backup job can report that the backup failed. In the list, these notifications mention _Via ETAPI_ along with the name of the ETAPI token that the program uses. For more information, see <a class="reference-link" href="../Advanced%20Usage/ETAPI%20(REST%20API)/Notifications%20through%20ETAPI.md">Notifications through ETAPI</a>.