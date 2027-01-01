# Diagnosing a reminder

Start from what the user saw: no card, a card without a toast or a send, two cards, a late card, or
a card that went away. Most causes are rules of the reminder contract, not defects, so read the
state of the note and of its cards before changing code. Each row names the reference that holds
the rule.

## Where to look

| Tool | Shows |
| --- | --- |
| The log: lines that start with `Reminders:` | Each read of every note (`read <n> notes at <reason> in <ms> ms of work, ...; <n> candidates`), a clock jump (`a tick found the clock moved by more than two minutes: wake.`), a note in a group of templates past the walk's limits (`groupTooLarge`), a label at fault (`cannot be read: <code>`, only together with its notice), a failed commit (`failed: internal`) |
| `api.getReminders(noteId)` in a script, `GET /api/reminders/note/:noteId` | The reminders of the note as the service reads them, one object per notification; none for a note that the service skips or whose labels define no reminder |
| `api.searchForReminders(range, { includeDismissed: true })`, `POST /api/reminders/search` | The occurrence of each reminder in a range, with its advance time (`notifyDate`, `notifyTime`) and `isDismissed`. The search bar's `note.hasReminderFor(<range>)` ignores answers |
| `GET /etapi/notifications/{id}/reminder` | The generation that the list shows of an ID: `isWaiting`, `isHeld` (true for every entry), the answer that covers it, and `start` and `notifyBefore` only while this instance has the reminder of the ID |
| The service labels | Hidden in the attribute editor. A development build lists them among the sidebar's internal attributes (`AttributeList.tsx`), and SQL reads them: `SELECT name, value, utcDateModified FROM attributes WHERE noteId = ? AND name IN ('reminder:state', 'reminder:activated', 'reminder:mark') AND isDeleted = 0` |
| The generations of the producer | `SELECT id, raisedAt, tag, attentionLevel FROM notifications WHERE producer = 'trilium:reminders' AND noteId = ? ORDER BY raisedAt`. The tag tells a card from an entry and names the key and the occurrence ([contracts.md](contracts.md), "The tags") |

A case that a spec can hold is reproduced in `scenarios.spec.ts` with `ReminderInstances`
([testing.md](testing.md)), which controls the clock, the sync and the service of each instance.

## No card

| Cause | How to tell | Reference |
| --- | --- | --- |
| No reminder zone | `reminderTimeZone` is empty, or unknown to the runtime: the schedule is `null`, and the _Reminders_ card of the settings shows a warning | [definitions-and-schedule.md](definitions-and-schedule.md), "The zone and the all-day time" |
| The category is off | `notificationDisabledCategories` holds `reminder`, and the commit raises nothing | [service.md](service.md), "The commit" |
| The note has no reminders | `api.getReminders()` gives none: the note is archived, a template, hidden on every path, or in a group of templates past the walk's limits (`groupTooLarge` in the log) | [definitions-and-schedule.md](definitions-and-schedule.md), "Which notes have reminders" |
| A label at fault | The fault notice and its log line come only for a label saved in the last ten minutes, so an older label at fault shows nowhere: read its value against the grammar. A rule without `RRULE:` is an unknown item in a shorthand, which then fires once, and `unsupported` in the longhand | [definitions-and-schedule.md](definitions-and-schedule.md), "The shorthand", "Faults and notices" |
| An opt-out | A `#reminder=off`, or an `off` of an edge, reaches the note from a parent, a template or its calendar; `off` wins whatever the order | [definitions-and-schedule.md](definitions-and-schedule.md), "The longhand" |
| The occurrence ended before `effectiveSince` | A row of the reminder is newer than the end of the occurrence: the label was added late, the note got a new parent or template, a calendar drag saved the date labels again, or an opt-out went (an activation record) | [definitions-and-schedule.md](definitions-and-schedule.md), "The schedule" |
| The task is closed | A `#taskState` that reaches the note is `cancelled` or a completed state: `isSuppressed` in the results, _Task closed_ in the reminders dialog. A due date that repeats notifies again at the first date that the closing does not cover | [classes.md](classes.md), "Which occurrences a closing covers" |
| The task moved on | `#taskSeries` names the current date, and `#dueDate` is after the date in question: a state of the Task List or of the notification moved the task, and the card of an earlier date goes | [classes.md](classes.md), "A series that moves" |
| The task was closed when the date passed | A `closing-ended` record among the service labels names the time | [classes.md](classes.md), "The records of a closing" |
| An answer covers it | `isDismissed` in a search with `includeDismissed`, or the state label of the key | [contracts.md](contracts.md), "The state label" |
| A block of the commit | The note waits for a sync; the first sync after a start or a wake holds a raise due over a minute ago, for 60 seconds at most; no slot is free (the notice `trilium:reminders:more`); the store holds 1,000 rows; the pace of 20 raises a minute is used | [service.md](service.md), "The commit", "Limits" |
| No service runs | The server is set read-only, or the device has not completed its first sync | [service.md](service.md), "Two lifetimes" |
| The note is no candidate | `readNoteReminders()` gives the note a reminder that `collectReminderNotes()` does not list: after a restart it never reminds, and the search never finds it. This is a defect of `LabelReach` | [definitions-and-schedule.md](definitions-and-schedule.md), "Which notes have reminders" |

## A card without a toast, a sound or a send

| Cause | How to tell | Reference |
| --- | --- | --- |
| The priority | `low` counts on the bell alone; `medium`, the default, shows its toast for 10 seconds; only `high` keeps its toast. The priority does not decide the channels | [SKILL.md](../SKILL.md), "Decided behavior" |
| The card is held | `isHeld` in the ETAPI view: its note waits for a sync, the service has not read the note since a change, or the card has no reminder | [service.md](service.md), "Vouching and holds" |
| A summary announced it | After a start, a wake or a reconnect, one toast counts the cards that wait, and a card that a summary counted gets no alert of its own | [answers-and-client.md](answers-and-client.md), "The client" |
| The device is silent | `notificationsSilent`: no toast and no sound | `working-with-notifications` skill |
| No channel sent it | A channel takes a live card at any level within 23 hours of its `raisedAt`, once the gate released it and unless it was seen or read within the grace time; a backend channel sends only from the instance without a sync server. An entry is never sent | `working-with-notifications` skill, rules 6 and 10 |

## Two cards for one occurrence

| Cause | How to tell |
| --- | --- |
| The start and the end of an event | Two reminders with two IDs, by design; their descriptions begin with "Starts at" and "Ends at" |
| Two classes | A `#reminder` and a `#due` of one date are two reminders, by design |
| Two keys | `1d` and `24h`, two shorthand labels that differ in `anchorId=`, or a shorthand beside the longhand with another lead time: each key is a reminder ([contracts.md](contracts.md)) |
| Time-zone data that differ | Two devices raised one occurrence an hour apart before they synced; after the sync the later generation stays ([contracts.md](contracts.md)) |
| A new zone or all-day time | Every reminder has a new ID: the old card is withdrawn, and the occurrence raises under the new ID unless its state covers it |
| Two builds | A build from before milestone 1.1 reads other reminders from labels that use the items of 1.1 ([sync.md](sync.md), "Builds from before milestone 1.1") |

## A late card

| Cause | How to tell |
| --- | --- |
| The first sync after a start or a wake | With a sync server, a raise due over a minute ago waits for a converged sync, 60 seconds at most |
| A sync that is not complete | A client holds the notes that a pull changed until a run converges; a server holds the notes of a push for an hour at most, until its pusher completes |
| The pace or the cap | 20 raises a minute; past 100 slots the rest wait by due time, under the notice `trilium:reminders:more` |
| The host did not run | A reminder that came due while Trilium was closed or the computer slept comes at the next start or wake, under the summary toast. The mobile app and standalone raise only while they are open |
| The timer | A tick reads the clock every 30 seconds at the latest, and a jump of more than two minutes runs a wake |

## A card that went away

| What the list shows | Means |
| --- | --- |
| A `withdrawn` entry, _This reminder changed_ | A change made here, or of an option, took away the card's reminder, or its date alone, as `#recurrenceException` and an _Undo_ do, or the card was held without them for an hour |
| A `dismissed` or `snoozed` entry | An answer, given here or brought by sync |
| Nothing | The card was erased. An answer erases it while the category is off or the producer's budget is used up, a withdrawal while the category is off or the store is at its limit, the closing of its task or its move to the next date, and a program with `POST /api/notifications/dismiss` and the reason `handler` or `force` |
