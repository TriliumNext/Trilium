# Reminders in the sync protocol
Reminders add no table to the sync protocol. Their cards are notifications, which travel in the tables of notifications. Their answers are labels of the notes, which travel in `attributes`. Two of these labels, `reminder:state` and `reminder:activated`, follow a rule of their own: the sync merges their values, instead of comparing their dates. Also, while a sync is incomplete, the instances raise no reminder for the notes that the sync changes.

How Trilium raises reminders, and what their notifications contain, is described in <a class="reference-link" href="../../Interoperability/Interacting%20with%20reminders.md">Interacting with reminders</a>.

> [!TIP]
> This page is for programs that synchronize with Trilium. A program that only reads or answers reminders doesn't need the sync protocol. For such a program, it is recommended to use ETAPI, as described in [Notifications through ETAPI](https://docs.triliumnotes.org/user-guide/advanced-usage/etapi/notifications) in the User Guide.

## Cards in the sync protocol

Every instance that runs a reminder service raises its cards by itself: the server, each desktop app and the mobile app. The instances compute the same `id`. When they apply the same rules of the time zone, they also compute the same `raisedAt`. The copies of a card then have the same key, `notificationId`, and the sync stores them as one row of `notifications`. A generation is dated at its `raisedAt`, so the copies also have the same `utcDateChanged`. On equal dates, the row that the sync brings replaces the local one, as for any table. The rules of [Applying a change](https://docs.triliumnotes.org/developer-guide/concepts/sync/notifications-in-the-sync-protocol#applying-a-change) of notifications apply to cards as to other notifications.

The time-zone data of the runtime of a device can be older or newer than on another device, for example after a country changed its rules. Two such devices can raise the same occurrence an hour apart: two generations of the same `id`, with two keys. After a sync, every device keeps the later generation. A _Dismiss_ of either generation covers the occurrence on all of them. A snooze covers the other generation only if the snooze ends after that generation was raised.

This is a card as the server stored it, which a pull carries in `entity`:

```json
{
  "notificationId": "DSZJL4N7v1l30mxgjcgio",
  "id": "trilium:reminders:ktdSKvmnRbxriIUO319j",
  "raisedAt": "2026-12-09 19:43:00.000Z",
  "tag": "trilium:reminders:Q068ABu6PyJn:20261209T2138",
  "noteId": "a67axFRB64BQ",
  "category": "reminder",
  "type": "persistent",
  "attentionLevel": "medium",
  "isSensitive": 0,
  "producer": "trilium:reminders",
  "content": "{\"v\":1,\"description\":\"Ends at Dec 9, 2026, 09:48 PM.\\nWeekly planning\",\"handler\":\"trilium:reminders\",\"actions\":[{\"id\":\"snooze\",\"caption\":\"Snooze\",\"icon\":\"bx bx-alarm-snooze\"},{\"id\":\"dismiss\",\"caption\":\"Dismiss\",\"icon\":\"bx bx-check\"}]}",
  "utcDateCreated": "2026-12-09 19:43:00.000Z",
  "utcDateModified": "2026-12-09 19:43:00.000Z"
}
```

*   A sync client receives the cards that any instance raised, and the entries that replaced them.
*   These rows are Trilium's own notifications, so a client stores them as it receives them, and doesn't raise, change or remove them. For this rule, see [Writing to the database](https://docs.triliumnotes.org/developer-guide/notifications-at-the-database-level#writing-to-the-database).
*   To answer a card, a sync client sends the answer to an instance, through ETAPI or through the internal API, with the `raisedAt` that this instance lists. That instance writes the answer, and the next sync brings it to the client.

## The labels of the reminder service

The reminder service writes three labels, on the note of the reminder:

| Label | Trilium writes it when | One label for each |
| --- | --- | --- |
| `reminder:state` | The user answers a card. | Reminder key. |
| `reminder:activated` | A label or a relation that turned reminders off is removed, such as `#reminder=off` or `#archived`. Trilium also writes it when a [closed task](https://docs.triliumnotes.org/developer-guide/interacting-with-reminders#closed-tasks) is opened again. | Kind of record, and whether the record is inheritable. For a closed task, each record. |
| `reminder:mark` | Trilium withdraws a card that the user marked as seen or read. | Occurrence, line and mark of a reminder key. |

*   Each of these labels has a computed `attributeId`, so every instance that writes the same label writes the same row.
*   Their `position` is 0. Only an activation record can be inheritable, as the label that it records was.
*   Only Trilium writes them. A sync client must not write, change or remove them: a forged state can silence a reminder on every device, and a forged record can hide an occurrence.

The key, the occurrences and the times in these values are described in [Generations of a card](https://docs.triliumnotes.org/developer-guide/interacting-with-reminders#generations-of-a-card), and the hash in [How the IDs are computed](https://docs.triliumnotes.org/developer-guide/interacting-with-reminders#how-the-ids-are-computed).

### The state label

`reminder:state` stores the last answer to the cards of a reminder key:

```
value       = key " " occurrence " dismissed " answered " " at
            | key " " occurrence " snoozed " answered " " until " " at

occurrence  = YYYY-MM-DD | YYYY-MM-DD "T" HH:mm
answered    = YYYY-MM-DDTHH:mm:ss.SSSZ
at          = YYYY-MM-DDTHH:mm:ss.SSSZ
until       = YYYY-MM-DDTHH:mm:ssZ

attributeId = hash([ "v1", "reminder:state", noteId, key ])
```

| Part | Content |
| --- | --- |
| `occurrence` | The start of the answered occurrence, on the clock of the reminder time zone. |
| `answered` | The `raisedAt` of the answered card. |
| `until` | When the snooze ends, as a whole second. |
| `at` | When the user answered. |

This is the label of a reminder after a _Dismiss_:

```json
{
  "attributeId": "qAr6qE3QaDizmTYGaPcC",
  "noteId": "U6SdJmLKsbXd",
  "type": "label",
  "name": "reminder:state",
  "value": "1lJsrbW1KHOK 2026-12-09T21:40 dismissed 2026-12-09T19:37:04.000Z 2026-12-09T19:38:13.619Z",
  "position": 0,
  "utcDateModified": "2026-12-09 19:38:13.620Z",
  "isDeleted": 0,
  "deleteId": null,
  "isInheritable": 0
}
```

Before the _Dismiss_, the same row had the value of a snooze of one minute:

```
1lJsrbW1KHOK 2026-12-09T21:40 snoozed 2026-12-09T19:35:00.000Z 2026-12-09T19:37:04Z 2026-12-09T19:36:03.051Z
```

*   A value counts only if it has this format. A snooze also counts only if `until` is at least a second after `answered`, and at most 368 days after `at`.
*   Trilium reads only the label under the computed `attributeId`, on its own note, with the key of the reminder.
*   A reminder with a new key, for example after a change of its date, has a new state label. The old one no longer counts.

To find the _later answer_ of two values, Trilium compares, in this order:

1.  The occurrences: the later one wins.
2.  `at`: the later one wins.
3.  The keys, and then the kinds, as text: the greater one wins. For example, `snoozed` wins over `dismissed`.
4.  The whole values as text, by UTF-16 code units: the greater one wins.

An answer covers the cards of its key whose occurrence is earlier than the answered one. It also covers the card of the answered occurrence, if the answer is a _Dismiss_, or a snooze whose `until` is later than the card. Trilium replaces the cards that an answer covers with entries.

A card that came back from a snooze, with a `return` tag or a `back` tag that has `at`, is covered only by an answer that is later than that snooze, by the order above. For example, a _Dismiss_ with the same `at` as the snooze doesn't cover the card, because `snoozed` wins over `dismissed`. A _Dismiss_ one millisecond later covers it. The tag of such a card has no `answered`, so step 4 of the order can't apply. An answer that is equal to the snooze in steps 1 to 3, such as another snooze with the same `at`, doesn't cover the card, even if it ends later.

### The activation record

`reminder:activated` records when a label or a relation that turned reminders off was removed. Trilium then doesn't raise an occurrence of the reminders concerned that ended before this time, so removing `#reminder=off` doesn't bring back the reminders that came due while it was there.

```
value       = kind " " time
kind        = "longhand" | "all" | "self" | "start" | "end"
            | "due:longhand" | "due:start"
time        = YYYY-MM-DDTHH:mm:ss.SSSZ

attributeId = hash([ "v1", "reminder:activated", noteId, kind, isInheritable ])
```

`isInheritable` is the JSON value `true` or `false`, and `time` is the date of the write that removed the row.

| Removed row | Kind | The record covers |
| --- | --- | --- |
| `#reminder=off` | `longhand` | The reminders of calendar events, about the start and about the end. |
| `#reminder:notifyBeforeStart=off` | `start` | The reminders of calendar events, about the start. |
| `#reminder:notifyBeforeEnd=off` | `end` | The reminders of calendar events, about the end. |
| `#due=off` | `due:longhand` | The due dates that come from the `#dueDate` label. |
| `#due:notifyBeforeStart=off` | `due:start` | The due dates that come from the `#dueDate` label. |
| `#archived` | `all` | All the reminders. |
| `#template` | `self` | The reminders of its own note only. |
| `~template` or `~inherit` | What the old target gave the note | The same as the kind. |

### The records of a closed task

While a task is closed, its `#taskState` label shows this, and the date of the label shows since when. When the task is opened again, no label shows that the task was closed. Trilium therefore records it, also in the `reminder:activated` label:

```
value        = "closing-ended " began " " ended
             | "closing-began " began
began, ended = YYYY-MM-DDTHH:mm:ss.SSSZ

attributeId  = hash([ "v1", "reminder:activated", noteId, value, false ])
```

| Record | Meaning |
| --- | --- |
| `closing-ended` | The task was closed from `began` to `ended`. Trilium doesn't raise the occurrences that it left out and that ended in this time. A snooze that ended in this time counts as a _Dismiss_. |
| `closing-began` | The task is closed since `began`, although the label that closes it is older. For example, the user removes the open state of a task, and the task then takes a closed state from its project. |

*   The `attributeId` is computed from the whole value, so each record has a row of its own. No write changes a record, and Trilium doesn't remove the records of earlier times.
*   These records are never inheritable, and count only on the note that owns them.
*   Trilium writes a record in the same transaction as the change of the task, and before this change, so a sync sends the record first.

### The mark label

`reminder:mark` keeps the `seen` or `read` mark of a withdrawn card, so the card keeps its mark if it comes back:

```
value       = key " " occurrence " " line " " mark
mark        = "seen" | "read"

attributeId = hash([ "v1", "reminder:mark", noteId, key, occurrence, line, mark ])
```

`occurrence` is written as in the state label, and `line` as in a tag: nine base-36 digits.

## Applying a change of these labels

When a sync brings a row of `reminder:state` or `reminder:activated`, Trilium compares it with the local row of the same `attributeId`, by these steps:

1.  If one of the rows is deleted, or if the two rows aren't both labels of the same name, the [later change wins](https://docs.triliumnotes.org/developer-guide/concepts/sync#the-later-change-wins).
2.  A value that counts wins over one that doesn't. Two values that don't count, and two equal values, go by the date rule.
3.  Otherwise, the greater value wins: for the state label, the later answer, and for the activation record, the later time, then the greater value as text.
4.  If the winner also has the later `utcDateChanged`, the date rule agrees. An incoming winner is stored as usual, and a local winner stays.
5.  Otherwise, Trilium stores the winner under a new date: one millisecond after the date of the other row, or the time of the sync, if that is later. The row and a new entity change of the receiving instance carry this date, so the next push sends the winner to the other instances.

*   The mark labels and the records of a closed task need no merge: every instance that writes one writes the same value into the same row.
*   A sync client that never writes these labels can store them by the date rule. The sync server dates a merged value later than the value that it replaced, so the later change is always the merged one.
*   These rows are hashed like any attribute, so the content check compares them too. A client that keeps another value than the sync server fails the content check of their sector.

## Waiting for a complete sync

Half of a sync might bring the new date of an event without the label that turned its reminder off. To avoid raising a reminder from such a state, an instance raises nothing for a note that a sync changed, until the sync is complete. A change of these rows makes a note wait:

*   The labels of reminders: `#reminder` and its `reminder:` parameters, `#due` and its `due:` parameters, `#notificationGroup`, and the three labels of the reminder service.
*   `#archived` and `#template`.
*   The labels of the dates of an event: `#startDate`, `#startTime`, `#endDate`, `#endTime` and `#recurrence`, the `#calendar:` labels that rename them, such as `#calendar:startDate`, and the labels that these name, as well as `#recurrenceException`.
*   The labels of a task: `#dueDate`, `#dueTime`, `#taskRecurrence`, `#taskSeries` and `#taskState`.
*   The `template` and `inherit` relations.
*   The branches.

Changes of the `notes` table never make a note wait.

A change makes its _source notes_ wait: the owners of the attribute before and after the change, or the child note of the branch before and after the change. A note also waits while one of its parents waits, or a note that it takes with a `template` or `inherit` relation, and so on upward. For example, when a change of a template waits, every note that uses the template waits too.

The definitions of the task states are notes under the note `_taskStates`. A change of a definition can close or open many tasks at once. For this reason, `_taskStates` is a source note when one of these changes arrives, and every note with a `#taskState` label, owned or inherited, waits with it:

*   A change of the `#stateId`, `#isCompleted`, `#markdownSymbol`, `#iconClass` or `#archived` label, or of a `template` or `inherit` relation, on a definition or on a note from which a definition takes its labels.
*   A change of the branches of these notes, or of the order of the definitions.

On the sync server, a push with such a change holds the reminders of its source notes, and of the notes that wait with them, for up to an hour. The hold ends when the client that pushed sends `POST /api/sync/converged`, with the `instanceId` of the push and its `lastSyncedPush`, after the content check of its run passed. The sync server raises no card for a held note, and holds the cards of that note: no toast, and no send to the notification channels.

An answer of `GET /api/sync/changed` has `reminderHolds`, the notes that the pushes of other clients hold:

```json
"reminderHolds": {
  "version": "5Zu946ky.1",
  "notes": []
}
```

*   `notes` lists each held source note as a pair of its `noteId` and the milliseconds that its hold has left, such as `["U6SdJmLKsbXd", 3540000]`. The pushes of the asking client are left out.
*   The notes below a listed note, and the notes that take it with a `template` or `inherit` relation, wait too, although the list doesn't name them. When `_taskStates` is in the list, every note with a `#taskState` label waits.
*   When the `notes` of a later answer leave out a note that an earlier answer listed, the client keeps that note waiting until its own sync is complete, whatever the time left. The rows of the push that the hold covered can still be on their way, in a later answer. An empty `notes` array keeps every note of the earlier list waiting in this way.
*   With the query parameter `reminderHoldsVersion`, set to the `version` that it received last, a client gets an answer without `notes` while the list doesn't change. Such an answer leaves out no note: the client keeps its list, and the end of each hold.
*   A sync server of a version without reminders sends no `reminderHolds`, and holds no note.
*   A client that alerts the user from the data that it synchronizes applies these rules. Otherwise, it can alert on a change that is only partly applied. Without alerts, a client can ignore `reminderHolds`.
*   A client that pushes changes sends `POST /api/sync/converged` at the end of each run. Otherwise, the sync server raises no reminder of the notes of its pushes for an hour. A client that chooses a new `instanceId` at each start, as Trilium does, keeps the ID of each start that pushed. At the end of the next run, it sends the request once for each of these IDs.

## See also

*   <a class="reference-link" href="../../Interoperability/Interacting%20with%20reminders.md">Interacting with reminders</a>, for the cards, their tags, the answers and the search results.
*   <a class="reference-link" href="Notifications%20in%20the%20sync%20protocol.md">Notifications in the sync protocol</a>, for the rules of the tables of notifications.
*   [Reminders](https://docs.triliumnotes.org/user-guide/concepts/notifications/reminders), in the User Guide.