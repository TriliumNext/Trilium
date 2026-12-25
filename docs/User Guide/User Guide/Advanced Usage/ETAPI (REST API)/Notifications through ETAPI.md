# Notifications through ETAPI
Other programs can raise, read, mark and remove notifications using <a class="reference-link" href="../ETAPI%20(REST%20API).md">ETAPI (REST API)</a>. They can also show the progress of a running task, and wait until new notifications arrive. For example, a backup job can report that the backup failed.

For what the user sees, see <a class="reference-link" href="../../Basic%20Concepts%20and%20Features/Notifications.md">Notifications</a>. The <a class="reference-link" href="API%20Reference.md">API Reference</a> describes every field and every answer.

The examples below are Bash commands that use `curl` and `jq`. Before running them, set your ETAPI token and the address of your Trilium instance in two variables:

```sh
TOKEN=z1vA4fkGxjOR_ZXLrZeqHEFOv65yV3882iFCRtNIK9k9iWrHliITNSLQ=
SERVER=http://localhost:8080
```

## Raising a notification

```sh
curl -X POST "$SERVER/etapi/notifications" \
    -H "Authorization: $TOKEN" \
    -H "Content-Type: application/json" \
    -d '{"id": "backup", "tag": "backup", "title": "The backup failed", "description": "The disk is full.", "attentionLevel": "high"}'
```

The notification appears in the panel which opens after pressing the bell. A toast will also display it, unless _Silent_ is on. In the list, _Via ETAPI_ will be mentioned along with the name of the ETAPI token. It is recommended to use a different token for each program, with a name that you recognize.

The most used fields are:

| Field | Description |
| --- | --- |
| `title` | The title of the notification. It can be left out if `noteId` is set, in which case the title of the note is shown instead. |
| `description` | A longer text, shown under the title. |
| `id` | An ID of your choice, used to read, change or remove the notification later. If it is missing, Trilium generates one. |
| `tag` | A name shared by a group of notifications, used to list or remove them together. |
| `noteId` | The note that the notification is about. Clicking the notification opens this note. The note must exist. |
| `attentionLevel` | `low`, `medium` (the default) or `high`. |
| `category` | `general` (the default), `reminder` or `security`. The user can turn off each category in the settings. |
| `type` | `standard` (the default) or `persistent`. A persistent notification stays in the list until a request or its handler removes it. |

The other fields, such as `link`, `progress` and `actions`, work the same way as described in <a class="reference-link" href="../../Scripting/Notifications%20in%20scripts.md">Notifications in scripts</a>. Note that the buttons (`actions`) are shown only if a frontend script has registered their `handler`.

*   An ID or a tag can contain letters, digits and the characters `_ . : -`, up to 100 characters.
*   Raising a notification again with the same `id` replaces the old one with a new, unread notification.
*   If several programs raise notifications, it is recommended to start the IDs of each program with its name, such as `backup:failed`. Otherwise, two programs might replace each other's notifications.
*   A program might send the same request twice, for example after a network error. To make sure that the notification is stored only once, also send `raisedAt` with the time of the event, in the format shown in the next section.
*   Use `high` only for what really needs attention. The enabled <a class="reference-link" href="../../Basic%20Concepts%20and%20Features/Notifications/Notification%20channels.md">Notification channels</a> forward such notifications, for example to your phone. They also forward a persistent notification of the `reminder` category, whatever its `attentionLevel`. A forwarded notification doesn't mention which program raised it, so it is recommended to name the program in the title or in the description.

## Reading notifications

To read a single notification, use its ID:

```sh
curl "$SERVER/etapi/notifications/backup" -H "Authorization: $TOKEN"
```

```json
{
    "id": "backup",
    "raisedAt": "2026-12-01 09:30:00.000Z",
    "updatedAt": "2026-12-01 09:30:00.000Z",
    "state": "pending",
    "type": "standard",
    "category": "general",
    "attentionLevel": "high",
    "producer": "etapi:evnnmvHTCgIn",
    "tag": "backup",
    "title": "The backup failed",
    "description": "The disk is full."
}
```

*   `state` indicates what the user did with the notification: `pending` (new), `seen` or `read`.
*   `producer` indicates what raised the notification. For a program, it is `etapi:` followed by the ID of its token. Values that start with `trilium:` belong to Trilium's own notifications.

To list notifications, from newest to oldest:

```sh
curl "$SERVER/etapi/notifications?tag=backup" -H "Authorization: $TOKEN"
```

The notifications are in the `notifications` field of the answer. Without parameters, the list contains all the notifications. The parameters can be combined:

| Parameter | Lists only the notifications |
| --- | --- |
| `tag` | that have this tag |
| `category` | of this category |
| `state` | in this state: `pending`, `seen` or `read` |

## Marking notifications as seen or read

```sh
curl -X PATCH "$SERVER/etapi/notifications/backup" \
    -H "Authorization: $TOKEN" \
    -H "Content-Type: application/json" \
    -d '{"state": "read"}'
```

*   `seen` removes the notification from the number shown on the bell. `read` marks it as read, the same as clicking the dot next to it.
*   A notification can't go back to an earlier state. For example, a read notification can't become new again.
*   To mark a group of notifications, send the same request to the list, with the parameters that select the group, for example `"$SERVER/etapi/notifications?tag=backup"`. To mark all the notifications, use `?all=true`.
*   Trilium's own notifications, such as its security notices, can be read, but they can't be marked or removed. A request for a group skips them. Reminders are answered instead, as described in _Answering reminders_ below.

> [!NOTE]
> A notification channel waits a few minutes before it forwards a notification. If a program marks or removes the notification during this time, the channel will not forward it. For this reason, mark only the notifications that the user no longer needs to see.

## Changing a notification

The same request can also change the text, the icon, the progress and the buttons of a notification, as long as the notification was raised with the same token:

```sh
curl -X PATCH "$SERVER/etapi/notifications/backup" \
    -H "Authorization: $TOKEN" \
    -H "Content-Type: application/json" \
    -d '{"description": "The disk is full. The next try is at 22:00."}'
```

Changing a notification doesn't show a new toast, and a read notification stays read. An empty string clears a text. To change other fields, such as the attention level, raise the notification again.

## Removing notifications

To remove a single notification:

```sh
curl -X DELETE "$SERVER/etapi/notifications/backup" -H "Authorization: $TOKEN"
```

To remove a group of notifications, select it with the same parameters as for the list:

```sh
curl -X DELETE "$SERVER/etapi/notifications?tag=backup" -H "Authorization: $TOKEN"
```

*   A request for a group must select it with `tag`, `category` or `state`. To clear the whole list, the same as _Clear all_ does, use `?all=true`.
*   Removing a group doesn't remove the persistent notifications. To remove one of them, use its ID.

## Finding reminders

A program can find the <a class="reference-link" href="../../Basic%20Concepts%20and%20Features/Notifications/Reminders.md">Reminders</a> that have a date in a range of dates. For example, to list the reminders of the next seven days, including the dismissed ones:

```sh
curl -G "$SERVER/etapi/reminders" \
    -H "Authorization: $TOKEN" \
    --data-urlencode "range=TODAY -> TODAY+6" \
    --data-urlencode "includeDismissed=true"
```

```json
{
    "results": [
        {
            "noteId": "aBcDeFgHiJkL",
            "definition": "reminder:aBcDeFgHiJkL@2027-03-16 14:30 notifyBeforeStart=30m | Dentist",
            "notifyBefore": "start",
            "startDate": "2027-03-16",
            "startTime": "14:30",
            "description": "Dentist",
            "notifyBeforeStartMinutes": 30,
            "occurrence": {
                "date": "2027-03-16",
                "time": "14:30",
                "notifyDate": "2027-03-16",
                "notifyTime": "14:00",
                "isDismissed": false
            }
        }
    ]
}
```

*   The range is written the same way as the value of `note.hasReminderFor()` in the search, such as `2027-03-16`, `2027-03` or `TODAY -> TODAY+6`. `TODAY` and `NOW` follow the clock of the server.
*   `--data-urlencode` encodes the arrow and the `+` sign. A `+` that is sent as it is arrives as a space.
*   Each result is a reminder with the same fields as in scripts, and with the date that was found in `occurrence`. A reminder that notifies about the start and about the end of its event is returned as two results, one for each notification, and `notifyBefore` is `start` or `end`. Each result has the calculated date and time of its own notification in `occurrence.notifyDate` and `occurrence.notifyTime`. For the fields and the options `includeAdvanceNotification` and `startsAfter`, see the _Reminders in scripts_ section of <a class="reference-link" href="../../Basic%20Concepts%20and%20Features/Notifications/Reminders.md">Reminders</a>.
*   The results include the due dates that notify, which have `"class": "due"`. To get only these, add the parameter `class=due`, and to get only the other reminders, `class=reminder`.
*   A result with `"isSuppressed": true` belongs to a task that is done or canceled. It shows no notification until the task is open again.
*   The parameters `ancestorNoteId`, `ancestorDepth`, `orderBy`, `orderDirection` and `limit` work as in the search for notes. `limit` counts reminders, not notes.

A program creates a reminder by adding a `#reminder` label to a note with `POST /etapi/attributes`, and removes it by deleting that label. For a due date, it uses the `#due` label.

## Answering reminders

A program can answer the notifications of <a class="reference-link" href="../../Basic%20Concepts%20and%20Features/Notifications/Reminders.md">Reminders</a>, the same as with the _Snooze_ and _Dismiss_ buttons. For example, a program can show your reminders on a watch, and snooze them from there.

A reminder that waits for an answer has a `handler` that starts with `trilium:reminders`. To list these notifications:

```sh
curl -s "$SERVER/etapi/notifications?category=reminder" -H "Authorization: $TOKEN" \
    | jq '.notifications[] | select(.handler // "" | startswith("trilium:reminders")) | {id, raisedAt, title}'
```

To answer a reminder, send its `id` in the address and its `raisedAt` in the request. In the examples below, `ID` holds the `id` of the reminder:

```sh
ID=trilium:reminders:Xb7qkK2mWcZ1aP0yT4sE
```

If the reminder was answered in the meantime, for example on another device, Trilium refuses the request. This way, a program never answers a newer notification that the user hasn't seen, and never overrides an answer given elsewhere.

### Snoozing a reminder

```sh
curl -X POST "$SERVER/etapi/notifications/$ID/snooze" \
    -H "Authorization: $TOKEN" \
    -H "Content-Type: application/json" \
    -d '{"raisedAt": "2026-12-14 07:00:00.000Z", "duration": "1h"}'
```

```json
{ "answer": "snoozed", "occurrence": "2026-12-14T09:00", "until": "2026-12-14 08:00:01.000Z" }
```

*   Write `duration` as in the label, such as `10m`, `1h30m` or `2d`. Without it, the reminder is snoozed for its own snooze duration, or for 10 minutes if it has none.
*   `until` is the time when the reminder comes back.

### Dismissing a reminder

```sh
curl -X POST "$SERVER/etapi/notifications/$ID/dismiss" \
    -H "Authorization: $TOKEN" \
    -H "Content-Type: application/json" \
    -d '{"raisedAt": "2026-12-14 07:00:00.000Z"}'
```

A reminder with the `askForReschedule` option asks for a new date after _Dismiss_. A program can send the new date in the same request, as `start`:

```sh
curl -X POST "$SERVER/etapi/notifications/$ID/dismiss" \
    -H "Authorization: $TOKEN" \
    -H "Content-Type: application/json" \
    -d '{"raisedAt": "2026-12-14 07:00:00.000Z", "start": "2027-06-30 09:00"}'
```

*   Write `start` as the date in the label, `YYYY-MM-DD`, with a time, `HH:mm`, if needed. The time zone is the one of the reminders, set in the _Reminders_ card of the settings.
*   The new date must be in the future, and the reminder must be able to take it. For example, a calendar event whose start and end dates are kept in the same label can't be moved so that it ends on another day. If the date is refused, the reminder is not dismissed, so the program can ask for another date.
*   If `start` is the date that the reminder already has, the reminder is only dismissed, and the answer has no `start`.
*   A repeating reminder, or one without `askForReschedule`, doesn't accept `start`. Neither does a calendar event or a task whose dates other notes also use: one that has child notes and keeps its dates in inheritable labels, or one that another note uses with the `template` or `inherit` relation. A new date would move those notes too. Right after the reminder was changed, for example when its date was edited, `start` is refused too until Trilium has updated the notification. Read the reminder again: if it still waits, it can be dismissed without a new date.
*   For a reminder that notifies about the start and about the end, only the notification that is scheduled last accepts `start`, which is usually the one about the end. A snooze of the other one doesn't change this. To check a notification, read its `asksForReschedule`.

### Setting the state of a task

The notification about the due date of a task also has the _Mark as…_ button, listed as `mark` in its `actions`. A program can't press this button through ETAPI. Instead, dismiss the reminder, and then set the `#taskState` label of the note, for example to `done`. In the opposite order, Trilium refuses to dismiss the reminder, because a task that is done shows no notification.

### Reading a reminder

To find out what the buttons would do, read the reminder of the notification:

```sh
curl "$SERVER/etapi/notifications/$ID/reminder" -H "Authorization: $TOKEN"
```

```json
{
    "id": "trilium:reminders:Xb7qkK2mWcZ1aP0yT4sE",
    "raisedAt": "2026-12-14 07:00:00.000Z",
    "noteId": "Kq2PSoZsLnPx",
    "class": "reminder",
    "occurrence": "2026-12-14T09:00",
    "isWaiting": true,
    "isHeld": false,
    "snooze": "10m",
    "asksForReschedule": true,
    "isEntryDate": false,
    "notifyBefore": "start",
    "start": "2026-12-14 09:00",
    "zone": "Europe/Bucharest"
}
```

| Field | Description |
| --- | --- |
| `class` | `reminder`, or `due` for a due date. `null` if the reminder was changed or removed after it was shown. |
| `isWaiting` | `true` if the reminder waits for an answer. It can be `false` while the list still shows the buttons, when an answer from another device has just arrived, when the task of the reminder was just completed, or when the reminder just lost this date, for example through `#recurrenceException`. |
| `snooze` | The duration used when a snooze request has no `duration`. |
| `asksForReschedule` | `true` if a dismiss request accepts `start`. For a reminder that notifies about the start and about the end, only the notification that is scheduled last accepts it. |
| `start` | The current date of the reminder. |
| `notifyBefore` | `start` or `end`: whether the notification is about the start or about the end of the event. |
| `isEntryDate` | `true` if the date belongs to a calendar event or is the due date of a task. A new date then moves the event or the due date, with all of its reminders. |
| `answer`, `until` | For a reminder that was already answered: `snoozed` with the time when it comes back, or `dismissed`. |
| `isHeld` | `true` while Trilium holds the reminder back from toasts and notification channels, for example in the middle of a sync. A reminder that was answered always has `true`. |

*   The answers apply to all devices, the same as pressing the buttons.
*   Usually the notification stays in the list as a read entry that says how it was answered. If the _Reminders_ category is turned off, the notification is removed instead. The answer still counts, but a later request for this notification will find nothing.
*   If two devices answer the same reminder at the same time, the entry in the list can show the answer that didn't win. `answer` always shows the answer that counts.
*   Reminders can't be marked or removed through ETAPI. Answer them instead.
*   It is recommended that a program which forwards reminders to another place, such as a phone, skips the ones with `"isHeld": true` and checks them again later.
*   All programs together can answer up to 10 reminders per minute, and fewer while Trilium shows many reminders at once.

## Waiting for new notifications

A program that reacts to notifications doesn't need to ask for the list every few seconds. Instead, it can ask once, and Trilium will answer as soon as something changes:

1.  Every answer that contains the list also has a `version`.
2.  Send this `version` with the next request, and add `wait` with a number of seconds, up to 60.
3.  Trilium answers as soon as the list changes. If nothing changes during that time, it answers with the status `204` and no content.
4.  Repeat from step 2.

The script below prints the new notifications each time they change:

```sh
#!/usr/bin/env bash

# Configuration
TOKEN=z1vA4fkGxjOR_ZXLrZeqHEFOv65yV3882iFCRtNIK9k9iWrHliITNSLQ=
SERVER=http://localhost:8080

if ! command -v jq > /dev/null; then
    echo "This script needs jq. Please install it first." >&2
    exit 1
fi

# The version of the list that the script saw last. Empty at the start.
VERSION=""

while true; do
    # Ask for the new notifications. Trilium waits up to 50 seconds for a change.
    STATUS=$(curl -s -o answer.json -w "%{http_code}" --max-time 60 \
        -H "Authorization: $TOKEN" \
        "$SERVER/etapi/notifications?state=pending&version=$VERSION&wait=50")

    if [ "$STATUS" = "200" ]; then
        # The list changed. Remember its version, then print the notifications.
        VERSION=$(jq -r '.version' answer.json)
        jq -r '.notifications[] | "\(.raisedAt)  \(.title // "(no title)")"' answer.json
    elif [ "$STATUS" = "204" ]; then
        # Nothing changed in 50 seconds. Ask again.
        continue
    else
        # Trilium could not be reached, or it refused the request. Try again later.
        echo "The request failed with status $STATUS. Trying again in 30 seconds." >&2
        sleep 30
    fi
done
```

Make sure to replace the values of `TOKEN` and `SERVER`.

*   The answer always contains the whole list selected by the parameters, not only the new notifications.
*   A notification that is marked as seen no longer appears in the `state=pending` list. However, this doesn't guarantee that a program handles each notification only once, since another copy of the program might have received it already. If this matters, store the `id` and `raisedAt` of each notification that the program has handled.
*   Keep `wait` below the timeout of any reverse proxy in front of Trilium, which is often 60 seconds. Give the request itself a bit more time than `wait`, as `--max-time 60` does in the script.
*   If the status is anything other than `200` or `204`, wait a while before the next request, as the script does.

## Showing progress

For a task that takes a while, a program can show a progress notification. It appears at the top of the list, with a progress bar. It doesn't show a toast, and it is never stored.

```sh
# Show the notification, or update it. The last part of the address is an ID of your choice.
curl -X PUT "$SERVER/etapi/transient-notifications/photo-import" \
    -H "Authorization: $TOKEN" \
    -H "Content-Type: application/json" \
    -d '{"title": "Importing photos", "progress": 0.4, "progressLabel": "40 of 100"}'

# Remove it when the task is done.
curl -X DELETE "$SERVER/etapi/transient-notifications/photo-import" -H "Authorization: $TOKEN"
```

*   `progress` goes from `0` to `1`. A negative value, such as `-1`, shows an animated bar, for work whose length isn't known.
*   The notification disappears one minute after the last `PUT`. While the task is running, send it again every 20 to 30 seconds, even if nothing has changed.
*   It is shown only in the windows connected to the server or the desktop app that received the request. It is not synced to other devices.
*   Only the token that created it can change or remove it.

## Protected notes

ETAPI never returns the private text of a notification about a [protected note](../../Basic%20Concepts%20and%20Features/Notes/Protected%20Notes.md). Such notifications have `"sensitive": true`.

To raise a notification about a protected note, send only its `noteId`, without a title or a description. The notification will then show the title of the note while the protected session is open. If you do send a title or a description, they are shown only in the protected session, and they are lost if the protected session isn't open when the request arrives.

## Limits and errors

*   Each token can raise or change up to 30 notifications per minute, and 500 per day. Marking and removing notifications doesn't count toward these limits.
*   A notification can contain up to 8 KiB of text and buttons. A progress notification can contain up to 2 KiB.
*   Each token can show up to 10 progress notifications at the same time, and have up to 10 requests waiting for new notifications.
*   All programs together can answer up to 10 reminders per minute, and fewer while Trilium shows many reminders at once.

When a request fails, the answer contains a `code` and a `message`. The most common codes are:

| Status | Code | Meaning |
| --- | --- | --- |
| 400 | `PROPERTY_NOT_ALLOWED`, `PROPERTY_VALIDATION_ERROR` | A field or a parameter is unknown, or its value is wrong. The message mentions which one. |
| 400 | `NOTIFICATION_INVALID_INPUT` | The notification has no `title`, `noteId` or `link`. |
| 400 | `NOTIFICATION_RESERVED_NAME` | The ID, the tag or the handler starts with `trilium:`, or the request tries to mark, change or remove one of Trilium's own notifications, a reminder included. |
| 400 | `REMINDER_DATE_PASSED` | The new date of a reminder is in the past. |
| 400 | `REMINDER_DATE_UNWRITABLE` | The reminder can't be moved to this date. |
| 404 | `NOTIFICATION_NOT_FOUND` | There is no notification with this ID. |
| 404 | `REMINDER_NOT_FOUND` | There is no reminder with this ID, or it was answered and removed from the list. |
| 409 | `NOTIFICATION_CATEGORY_OFF` | The user has turned off the category of the notification, so it was not stored. |
| 409 | `NOTIFICATION_NOT_OWNER` | The notification was raised by something else, so its text can't be changed. For a progress notification, it means that another token already uses this ID. |
| 409 | `NOTIFICATION_TRANSIENT_LIMIT` | Too many progress notifications are shown at the moment. |
| 409 | `REMINDER_NOT_WAITING` | The reminder was already answered, or it changed. Read it again. |
| 409 | `REMINDER_NO_RESCHEDULE` | The reminder doesn't accept a new date, or it was just changed. Read it again. |
| 429 | `NOTIFICATION_BUDGET`, `NOTIFICATION_DAILY_BUDGET`, `NOTIFICATION_WAIT_LIMIT`, `REMINDER_BUDGET` | Too many requests. Wait a while before sending the next one. |

The <a class="reference-link" href="API%20Reference.md">API Reference</a> lists all the possible answers of each request.

## See also

*   <a class="reference-link" href="../../Scripting/Notifications%20in%20scripts.md">Notifications in scripts</a> for the other fields of a notification, its buttons and their handlers.
*   <a class="reference-link" href="../../Basic%20Concepts%20and%20Features/Notifications/Notification%20channels.md">Notification channels</a> to send important notifications outside Trilium.