---
name: developing-reminders
description: Use when changing, debugging or reviewing Trilium's reminders, the notifications that `#reminder` and `#due` labels raise, or when a reminder does not fire, fires twice, fires late or fires for a task that is done. Covers the classes of reminders (calendar events, due dates of tasks), the longhand on an event or a task and the shorthand value, their parameters (`notifyBeforeStart`, `priority`, `snooze`), the rules in `packages/commons/src/lib/reminders/` that the calendar shares, the service in `packages/trilium-core/src/services/reminders/`, what a closed task silences (`#taskState`), the labels that only the reminder code writes (`#reminder:state`, `#reminder:activated`, `#reminder:mark`) and their merge in sync, the wait for a complete sync, Snooze, Dismiss and _Mark as..._, the searches `note.hasReminderFor()` and `note.isDueOn()`, the methods of scripts, `GET /etapi/reminders`, the AI tools and the settings card. Also load it before changing code that writes attributes from outside input (an importer, an attribute route, ETAPI, an LLM tool, a bulk action), `BAttribute.save()`, the task states, the pull and push of sync, the calendar's dates, or the gate and the forwarder of notifications: each is part of the reminder contract, which the Developer Guide publishes.
---

# Developing reminders

A **reminder** is a notification that a note's labels define. `#reminder` on a calendar entry
reminds at the entry's start (the **longhand**); `#reminder="2027-03-16 14:30 | Call the dentist"`
defines one in its own value (a **shorthand**). `#due` does the same for the due date of a task: a
second **class** of reminders, with labels of its own ([classes](references/classes.md)). What this
skill says of `#reminder` holds for `#due` too, unless it names a class. A reminder notifies about
the start of its event, about its end, or about both: each notification time is a definition of its
own, with its **edge** `start` or `end`. Every instance (server, desktop, standalone, mobile) raises
the card by itself, with the same ID and, where the time-zone data of their runtimes agree, the same
`raisedAt`, so the instances agree without talking to each other and a device offline still reminds.
The card is a persistent notification with _Snooze_ and _Dismiss_, at the attention level that the
reminder's `priority` gives, `medium` by default. An answer writes a **state label** on the note,
which sync merges by its value. Until the service of an instance has read a card's reminder and
vouches for it, the card is **held**: no alert, no channel send.

This skill is for changing the reminder code itself and the code around it that the contract
reaches. To raise, read or forward notifications as a consumer, load `working-with-notifications`;
the reminder producer is one of its built-in producers.

What the user sees is in the User Guide: `Basic Concepts and Features/Notifications/Reminders.md`,
with the reminder parts of the _Notifications_, _Notification channels_, _Calendar_, _Labels_,
_Search_, AI, ETAPI and scripting pages (`docs.mjs impact "reminder"` of the writing-documentation
skill lists them), and on the _Task List_ page for due dates. The help entries of the labels
(`REMINDERS_HELP_PAGE` in `attr_help.ts`) and the settings card (its own `helpPage`) open the
_Reminders_ page. A change of behavior updates them in the same change.

What other programs rely on is in the Developer Guide, under
`docs/Developer Guide/Developer Guide/`: `Interoperability/Interacting with reminders.md` (the
cards, their tags, the answers, the search results, the recipe of the IDs with test values) and
`Concepts/Synchronisation/Reminders in the sync protocol.md` (the service labels, their merge, the
holds). ETAPI clients use them, and so do programs that pull through the sync protocol and call the
internal routes with a session, such as the Trinote iOS app. A change of a contract, of a route's
body, answer or code, or of the fields of a result updates those pages in the same change
([checklists](references/checklists.md)).

## The model

| Term | Meaning |
| --- | --- |
| class | `reminder` for calendar entries, `due` for the due dates of tasks: the names of the labels, the texts, and the callback that can hold notifications back. A fixed table, not an extension point. |
| longhand | An empty `#reminder` that reaches a note with a start date (`#startDate`, or the label that `#calendar:startDate` names), or an empty `#due` that reaches one with `#dueDate`. The start: one reminder per `#reminder:notifyBeforeStart` (or its alias `#reminder:notifyInAdvance`), at most 50, or one at the start without them. The end, for an event that has one: one reminder per `#reminder:notifyBeforeEnd`, at most 50, or none. An `off` among the labels of an edge switches that edge off; a `#reminder=off` that reaches the note switches the whole longhand off. |
| shorthand | A `#reminder` that the note owns, with a value other than empty or `off`, at most 50 labels. A label gives a reminder of the start unless `notifyBeforeStart=off`, and one of the end when `notifyBeforeEnd` is not `off` and the event has an end, so up to 100 per note. A label that gives neither defines nothing and is no fault. |
| key | 12 letters and digits: a hash of the anchor, the start, the rule and the lead time, for the edge `end` also `"end"` and the anchor of the end, and for another class than `reminder` its name. Another key is another reminder; the old one's state stops counting. |
| edge | `start` or `end`: which notification of its source a definition is. One source (a label or the longhand) can have both; the priority, the description and the snooze are the source's. |
| occurrence | One date of a reminder, `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm` on the wall clock of the reminder zone. |
| notification ID | `trilium:reminders:` and 20 letters and digits: a hash of the note, the key, the zone and, for a start without a time, the all-day time. One per reminder. |
| card | A stored generation of the reminder producer whose tag `parseReminderTag()` reads. **Live** forms: `due`, `return` (back from a snooze), `back` (back after a withdrawal). **Entries**: `dismissed`, `snoozed`, `withdrawn`. |
| answer | Snooze or Dismiss of a live card: a state label plus a demoted entry in the card's place. |
| state | `#reminder:state`, one per key, under a computed attribute ID. Only an answer writes it. |
| demotion | The entry that replaces an answered card: one millisecond after it, `standard`, `low`, marked read, its tag repeating the answer. |
| state choice | _Mark as..._ on the card of a task's own due date: one transaction writes a state of the task and dismisses the card, with the other cards that the state answers. A completed state or _Cancelled_ moves a repeating task to its next date instead of closing it. |
| status line | The time left to a due date with its date, such as "Due in 3 days (Dec 25, 2026)", in place of the date that the stored text of its card starts with. The notification panel computes it, and nothing stores it. |
| withdrawal | The entry that replaces a card whose reminder a change made here or a change of an option took away, or that was held without its reminder for an hour where the hold can end. Setting the change back brings the card back (`back`). |
| line | The time at which the first card of a line of withdrawals and returns was raised. Mark labels and the `back` and `withdrawn` tags name it. |
| mark label | `#reminder:mark`, the `seen` or `read` mark of a withdrawn card, so the card that comes back keeps it. |
| hold | A card that the service does not vouch for. The notification service asks the gate before an alert and a channel send. |
| activation record | `#reminder:activated`, written when a row that kept reminders off goes (`#reminder=off`, `#archived`, `#template`, a `template` or `inherit` relation that brought one), so an occurrence that ended meanwhile is not raised. The same label keeps the records of the closings of a task. |
| closing | The time in which a task is closed: its `#taskState` is `cancelled` or a completed state. It pauses the reminders of the note, all of them for `reminder` and those through the current date for `due`. |
| retired | A card or an answer whose occurrence counts no more, since a closing covers it, its series moved on, or its series lacks it: `#recurrenceException` skips the day, or an _Undo_ moved the end of the rule before it. The card is erased, without an entry; one of an occurrence that its series lacks is withdrawn, so that it comes back with its date. |
| `effectiveSince` | The newest date among the rows that make a reminder apply. An occurrence that ended before it is not raised, unless a snooze names it. |
| slot | One of 100 per instance, held by a reminder with a live card or a pending snooze. A source that notifies about the start and the end is two reminders and can hold two. |
| pace | At most 20 raises a minute that the service starts by itself. |
| wait | A note that a sync changed raises nothing, and none of its cards is vouched for, until that sync is complete. |

## Decided behavior

These were chosen by the maintainer. Do not re-propose them; change them only on request.

- **The label is the grant.** Whoever can write a grant label (`#reminder`, the eight `reminder:`
  parameters with the alias `notifyInAdvance`, `#due` and its five parameters,
  `#notificationGroup`) can raise a notification. They are marked `isDangerous`, ETAPI
  asks `notifications:write` for them, Safe import disables them, and the attribute tools of the
  AI save them disabled and delete none; the reminder tools write them through the primitives.
  The internal routes do not ask: a request of the client is the user's.
- **The AI writes reminders as a program.** The reminder tools (`reminder_tools.ts`) call the
  primitives with `source: "program"`: a reminder that the service would never raise is refused
  as `date-passed`, a call that would turn on other reminders of an event than the one asked for
  needs them in `alsoTurnOn`, and a Dismiss never takes a new date for an event's own reminder
  (`moves-event`), since that date would move the event.
- **The AI reads no excluded note.** The reminder tools look up every note through `getLlmNote()`,
  so a note with `#excludeFromLlm`, own or inherited, or a note of a notification channel reads as
  missing. A visible note's reminder can still carry dates, lead times, a priority or a text that
  it inherits from an excluded note, such as the calendar of an event; the AI's _Privacy_ page says
  so.
- **The state leaves the definition.** An answer never edits the user's labels (except the
  reschedule that the user asked for): it writes `#reminder:state`, which the editor hides.
- **`off` wins.** Any `#reminder=off` that reaches a note switches its longhand off, whatever the
  order. Inside an edge it is the same: an `off` among the labels of `reminder:notifyBeforeStart`
  (with its alias) or of `reminder:notifyBeforeEnd`, from wherever it comes, switches that edge
  off, so one event can opt out of what its calendar gives. Every other one-value label is read in the order of the walk (design 5.1), never in
  Becca's or Froca's order.
- **A closed task does not notify**, in either class, and its card goes without an entry. A due date
  that repeats is paused through its current date alone: the next one notifies, although the task is
  still marked as done. Opening the task again brings back no date that passed.
- **A due date is always an occurrence**, also where its rule does not match it. It has no end, no
  skipped dates and no `#calendar:` names.
- **A task that moves to its next date keeps its reminder**, through `#taskSeries`: the answer to
  the next date still counts after the due date moved to it.
- **_Cancelled_ skips a date, and a completed state completes it.** Both move a repeating task to
  its next date, in the Task List and from the notification, and close the task at the last one.
- **A choice of a state answers the card**, only on the card of the longhand of `due`. A state that
  leaves the task open dismisses the cards about the same date, a move those about every earlier
  date, and a state that closes the task all of them (`isCoveredByAnswer()`).
- **The client plans a state, and core checks the plan.** The Task List and the notification share
  one planner (`planTaskState()`). `markCard()` writes a plan only while the states, the cards, the
  labels and the day that it was made from still hold, else it refuses as `stale`. The picker then
  opens again where the window has other choices, and else a message shows. ETAPI, the AI tools
  and a backend press choose no state: a program dismisses the card first, then writes
  `#taskState`.
- **_Undo_ gives the labels back, never the card.** The answer stays, and labels that changed
  meanwhile refuse the _Undo_.
- **The status line is no text of the notification.** Only a card of the panel shows it. A toast, a
  system notification, a channel and _Copy notification message_ have the stored text, which names
  the date. The card shows the date once: the status line has it in the format of the stored text,
  and takes the place of that line.
- **A new Task List notifies.** The list owns an inheritable `#due`, which the client writes when the
  user makes a note from the template `_template_tasks` (`TEMPLATE_ATTRIBUTES` of
  `apps/client/src/services/note_presets.ts`). The template itself has no such label: turning the
  switch of a list off would then need a `#due=off`, which wins over the `#due` of a single task, and
  any program could raise notifications with a `template` relation. A duplicate copies the choice of
  its original. A list that a program makes, and a collection switched to the view, start without it.
- **Recurrence is the calendar's.** Only the rules that the calendar's _Repeats_ editor writes,
  with the `RRULE:` prefix, computed directly. `rrule` stays a reference in a client spec. A rule
  outside them defines no reminder, and a label saved in the last ten minutes with such a rule
  raises the "not supported" notice.
- **Due times only grow.** Where a zone skips a date so that two occurrences are due at one
  instant, the later one counts and the earlier one is dropped.
- **A snooze is an instant.** `snooze` in a definition is the delay that the snooze dialog of
  _Custom_ starts from.
- **The snooze picker.** _Snooze_ opens the item picker without its search field: 5, 10, 15 and
  30 minutes, 1, 2 and 4 hours, _Tomorrow_ (`1d`) and _Next week_ (`7d`), then _Custom_, which
  opens the snooze dialog: a number of minutes (1 to 60), hours (to 23), days (to 31) or months
  (to 12). Months go to the route as the days to the same day of the month on the calendar of the
  reminder zone, since durations have no month. The presets ignore the reminder's `snooze`: it
  sets where _Custom_ starts, 10 minutes without it. The _Default snooze_ option was retired for
  the picker. The picker is a dropdown with an arrow below the button of a card in the
  notification panel on a desktop layout, and the dialog for a toast, a system notification, the
  mobile layout, or a panel that closed before the picker opened. The button has no dropdown
  arrow.
- **Opening a card marks it read and answers nothing.** Only the buttons answer.
- **Two snoozes of one card that both came back before a sync**: the later return stays.
- **Holds.** Every card is held unless the running service vouches for it, from before the
  notifications start. A card held without its reminder for an hour is withdrawn, on a client only
  at a converged sync.
- **Protected notes.** The card's description and its title with the group are private text. The
  labels stay readable, and the group and the date reach channels that send public text.
- **The summary alert.** After a start, a wake or a reconnect, one toast counts the reminders that
  wait, whose card is not `low`, and that this instance announced neither by an alert nor by an
  earlier summary.
- **The priority is the attention level.** `low` counts on the bell alone, and the summary leaves
  it out; `medium`, the default, adds a 10-second toast and the sound; `high` adds a toast that
  stays.
- **Channels forward every reminder, whatever its priority.** The forwarder identifies a reminder
  by its category: it takes a `persistent` notification of the category `reminder` at any level,
  from any producer (`isForwarded()` of `forwarder.ts`). That is every live card, and none of the
  entries (`dismissed`, `snoozed`, `withdrawn`) or the two notices, which are `standard` and
  `low`. A card that comes back (`return`, `back`) is a new generation and goes out again.
- **Reminders show inside Trilium.** They are no notifications of the operating system, and a host
  that does not run raises nothing: the mobile app and standalone show reminders only while they
  are open. The User Guide says so for the operating system and the mobile app.
- **Limits.** 100 slots and 20 raises a minute per instance, first values. Past the cap the
  reminders wait in the order of their due times, and a notice says so.
- **The zone is a synced option that a client sets.** Nothing is raised before it is set.
- **Milestone 1 adds no table, no migration and no `SYNC_VERSION` bump.** Everything that two
  versions must compute alike is fixed by specs instead (see "Contracts").
- **Every answer goes through the primitives of `answers.ts`.** The internal routes answer as
  `source: "user"`, ETAPI and the AI tools as `source: "program"`, and a press of a button through
  a backend port (`answerPress()`) as the actor of that port. Every lookup takes the
  generation that the view shows. For a program, a card that a stored answer covers is
  answered already, and programs give at most 10 answers a minute together, none while the
  producer's budget is used up. A program names the generation by `raisedAt`, and needs both
  notification flags; marks and the `DELETE` of a card stay refused through ETAPI.
- **A new date is planned and checked whole before any write**, for every Dismiss with `start`:
  no date of a calendar entry into a label of reminders, the dates read back, and the note's
  reminders read again over the planned labels. The reminder's own start is a plain Dismiss. Only
  the keys that the move replaces lose their states and marks. A refused date answers nothing.
- **The reschedule dialog answers at Save.** A Dismiss of a reminder that asks for new dates
  reads the prompt (`GET /api/reminders/notification/:id`, with the dates) and opens the dialog
  without an answer. Its first card holds the switch _Renew the schedule for this reminder_, on
  at each open, and while it is off the other controls are hidden. Save sends one Dismiss: with
  `start` (and `end`) while the switch is on and the dates changed, else without dates. Closing
  the dialog leaves the card unanswered. The switch off removes no label: `askForReschedule`
  stays.
- **A new date moves the answered note alone.** A calendar entry whose dates another note can read
  (a `template` or `inherit` relation names it, or it has a child and owns an inheritable label
  under a name that a move writes) takes no new date.
- **A 200 counts on every device**, also where the list keeps no entry; a later 404 for the ID says
  nothing about that answer.
- **The search by reminder date** (`note.hasReminderFor(<range>)`) finds an occurrence by its span,
  the end excluded, and by its advance times, the anchor (the start, or the end for the edge `end`) minus the lead
  time on the wall clock, not the minute at which the scheduler rings. A reminder of the start
  matches by its advance time only with a lead time above zero; one of the end always does, since
  the span excludes the end. `TODAY`, `NOW` and a time alone follow the
  process clock, not the reminder zone; both ends take relative dates, and an end with a time
  alone takes the date of the start. It reads the reminders of `readNoteReminders()`: no
  answers, no `effectiveSince`, nothing on archived notes. Share pages refuse it. The methods of
  scripts and `GET /etapi/reminders` run the same comparison with options, and there an occurrence
  that the last answer covers does not count unless `includeDismissed` is set
  ([answers and client](references/answers-and-client.md)).

## Pick the reference

| You are changing | Read |
| --- | --- |
| A value that two instances must compute alike: key, IDs, tags, a service label, their merge | [contracts](references/contracts.md) |
| What a label defines: longhand, shorthand, durations, rules, zone, the walk, the schedule, faults | [definitions and schedule](references/definitions-and-schedule.md) |
| A class: its table, `#due`, `#taskSeries`, what a closed task silences and its records, the task states, `note.isDueOn()` | [classes](references/classes.md) |
| The service: events, the timer, candidates, the commit, holds, limits, start and wake, the summary | [service](references/service.md) |
| Sync: the merges, the records of synced removals, the wait, older versions | [sync](references/sync.md) |
| A writer of attributes, an import, ETAPI, an LLM tool, the share | [guards](references/guards.md) |
| Snooze, Dismiss, a new date, the state of a task, a press, the view of a card and its status line, the internal and ETAPI routes, the methods of scripts and their search, the client handler, the settings, the summary toast | [answers and client](references/answers-and-client.md) |
| The _Reminders_ page, `POST /api/reminders/list`, the index behind it, `reminder-list-changed` | [list](references/list.md) |
| Specs, the harness, benchmarks, red runs | [testing](references/testing.md) |
| A reminder that does not fire, fires twice or fires late, and the tools that show why | [diagnosing](references/diagnosing.md) |
| What else a change must touch | [checklists](references/checklists.md) |

## Rules that bite

1. **Some values are part of the sync protocol.** The key, the notification ID, the tags, the
   computed attribute IDs, the grammars and orders of the service labels, the schedule, the walk
   and its order: every instance computes them alone and must get the same result. Changing one
   after a release makes two versions raise different generations or merge differently, which
   needs a `SYNC_VERSION` bump. Each has a spec with fixed expected values; a change that breaks
   one is a protocol change, not a spec to update. ([contracts](references/contracts.md))
2. **Only the reminder code writes the service labels.** `saveServiceLabel()` saves them with
   `REMINDER_WRITE`, and a restore of deleted rows passes it too; any other `BAttribute.save()` of
   such a name, or a rename from one, throws. Every writer that takes a name from outside also
   drops or refuses them on its own, and every new one must. ([guards](references/guards.md))
3. **A change counts by both of its rows.** The Becca loader hears every entity event first, so a
   later listener finds Becca changed: the old name and owner of an attribute are gone.
   `BAttribute.save()` and `markAsDeleted()` read the stored row before they write, and sync
   collects both rows of each change it applies. Never mark from the event's row alone.
4. **Listeners only mark.** An entity event arrives inside the writer's transaction. The service
   marks notes and takes the vouching from their cards; it reads a second later, from its one
   timer, inside `cls.init()`, in slices of about 15 ms.
5. **Nothing throws inside the commit's transaction.** A throw inside a nested transaction runs the
   host's rollback hook, which reloads Becca. The service reads the capacity before the commit,
   `decide()` plans by it, `create()` gets `whenOverBudget: "refuse"`, and only `RefusedRaise`
   rolls the commit back on purpose.
6. **Keep IDs, never entities, between two runs.** A rollback reloads Becca, and so does the test
   harness: a kept `BNote` or `BAttribute` goes stale.
7. **Who made a change decides withdraw or hold.** A change made here or of an option withdraws the
   card of the reminder it took away; a change that sync brought only holds it, since the rest of
   that sync can bring the reminder back. A note marked both ways counts as synced.
8. **A card that becomes vouched for is released**, through `releaseHeld()`, also a card that the
   commit itself raised: the forwarder checks the gate while the commit's transaction writes it.
9. **Local records are device options written by a statement**, never by `setOption()`, which
   sends the value to every client. Each needs its row from `initNotSyncedOptions()`, since sync
   writes before `initStartupOptions()` runs. ([checklists](references/checklists.md))
10. **The calendar shares the rules.** `event_dates.ts`, `label_order.ts` and
    `recurrence_rules.ts` decide what the calendar draws and writes too. The calendar's
    `recurrence.ts` loads at the client's start through `attr_help.ts`, so it imports nothing.
11. **A reminder is hidden only by a note that is hidden on every path.** The skip rule is
    `isHiddenCompletely()`: `isInHiddenSubtree()` is also true for a bookmarked note.
12. **Nothing depends on the machine's zone.** The reminder zone is an option; a spec names it and
    the schedule specs run under two zones. CI runs in UTC.
13. **Core specs run twice**, under the server and the standalone runners.
    ([testing](references/testing.md))
14. **The first label of a name is the walk's first, also for a write.** Becca's lists keep the
    order of loading. Code that rewrites the first owned label of a name sorts the labels with
    `byPositionAndId()` of `label_order.ts` first, as `writeLabels()` of `label_writes.ts` does: in
    Becca's order a new date can land on a label that the walk reads second, and the reminder keeps
    its old date.
15. **A name of a label serves one class.** The reminder code asks the class for the label of a role
    (`dates.startDate`, `labels.priority`, `noticeLabels.start`). A label name written into it
    leaves the other class out without a failing spec. ([classes](references/classes.md))
16. **What a callback reads must mark the note**: a label in `labels`, a definition in `shared`.
    Otherwise the reminder of a task that was closed still rings, until the next full read.

## Where the code is

| Path | Holds |
| --- | --- |
| `packages/commons/src/lib/reminders/classes.ts` | `REMINDER_CLASSES`, `getReminderClass()`, `findReminderClass()`, `hasReminderFlag()`; imports no code |
| `packages/commons/src/lib/reminders/series_identity.ts` | `readSeriesForm()`, `findSeriesIdentity()`, `planSeriesLabel()`: the key of a due date that moves to the next one |
| `packages/commons/src/lib/reminders/tags.ts`, `zone.ts` | The six tag forms (`formatReminderTag()`, `parseReminderTag()`); `ReminderZone`, `getReminderZone()`: the wall clock of the reminder zone. Core and the client read both |
| `packages/commons/src/lib/reminders/local_time.ts` | Dates as day numbers, local times as minutes since 1970 on the wall clock; parsing and formatting |
| `packages/commons/src/lib/reminders/durations.ts` | `parseReminderDuration()` for a lead time or a snooze, `parseReminderNotice()` for `on`, `off` or a lead time, `formatReminderDuration()`, the limits |
| `packages/commons/src/lib/reminders/shorthand.ts` | `getReminderMode()`, `parseReminderShorthand()`, `parseReminderStart()`, `parseReminderDates()`, `formatReminderEnd()`, `parseReminderPriority()`, `replaceShorthandDates()`, the alias `notifyInAdvance` |
| `packages/commons/src/lib/reminders/recurrence_rules.ts` | `parseSimpleRule()`, `withCountedStart()`, the occurrence functions, `getLastOccurrence()`, `isSurelyWithinCount()`, the bounds |
| `packages/commons/src/lib/reminders/event_dates.ts` | `EVENT_LABELS`, `readEventLabels()`, `normalizeEventDates()`, `checkEventDates()`, `planEventDateWrites()`, `moveEventDates()` |
| `packages/commons/src/lib/reminders/label_order.ts` | `walkAttributes()`, `createWalkPass()`, `createLabelReader()`, the group limits |
| `packages/commons/src/lib/reminders/event_date_fixtures.ts` | Date and tree fixtures that the commons, core and calendar specs share |
| `packages/commons/src/lib/reminders/api.ts` | The bodies, answers and `ReminderErrorCode` of the routes; the `definition` text of a reminder (`formatReminderDefinition()`, `parseReminderDefinition()`); `TASK_STATE_LABELS` and `TASK_PLAN_LABELS`, the labels that a state writes and those that its plan reads; `isCoveredByAnswer()` |
| `packages/commons/src/lib/task_states.ts` | `readTaskStates()`, `getClosedTaskStates()`, `describeTaskState()`, `isClosingState()`: the states of tasks, read alike by core and the client |
| `packages/commons/src/lib/builtin_attributes.ts` | The entries of the labels, `REMINDER_GRANT_LABELS` (built from the classes), `REMINDER_SERVICE_LABELS`, `isReminderGrantLabel()`, `isReminderServiceLabel()` |
| `packages/commons/src/lib/notifications.ts` | `REMINDER_PRODUCER_NAME`, `REMINDER_HANDLERS` (`REMINDER_HANDLER` and `DUE_REMINDER_HANDLER`, one per class), `REMINDER_ACTIONS` |
| `packages/trilium-core/src/services/reminders/index.ts` | `initReminders()` (the rules of `hooks.ts`, the gate, `answerPress()` as the backend handler of `REMINDER_HANDLERS`), `startReminders()`, `getReminderService()`, `isCardHeld()`, `mergeServiceLabel()`, `isReminderCategoryOff()` |
| `.../reminders/hooks.ts` | The rules that `BAttribute` and sync call, `NO_REMINDER_RULES`; imports nothing |
| `.../reminders/identity.ts` | `getReminderKey()`, `getReminderNotificationId()`, the computed attribute IDs (`getStateAttributeId()`, `getActivationAttributeId()`, `getMarkAttributeId()`) |
| `.../reminders/state.ts`, `activation.ts`, `marks.ts` | The three service labels, `saveServiceLabel()`, `recordRemoval()` |
| `.../reminders/class_behavior.ts`, `closings.ts`, `state_change.ts` | The handler, the texts and the callback of each class, and whether the card of its longhand takes a state; the pauses of a note and the records of its closings; `recordStateChange()`, which writes them before a write that opens a task |
| `.../reminders/schedule.ts` | `getReminderSchedule()`, `getAnchorOffset()`, `getDueTime()`, `matchesRange()` of the search |
| `.../reminders/label_walk.ts`, `definitions.ts` | The walk over Becca with the date of each way; `readNoteReminders()`, `getEndAnchor()`, `lastOccurrences` |
| `.../reminders/candidates.ts`, `limits.ts` | `CandidateQueue`, `WakeQueue`, `LabelReach`: the candidates and what a change marks; slots, parking, the pace |
| `packages/trilium-core/src/services/search/services/search_functions.ts`, `date_range.ts`, `search/expressions/reminder_comparison.ts` | The search by reminder date: the search function `hasReminderFor` of `SEARCH_FUNCTIONS`, `readFunctionArguments()`, `usesSearchFunction()`; `parseDateRange()`; `ReminderQueryState`, `ReminderComparisonExp`. `isDueOn` beside it, in `expressions/due_date_comparison.ts` |
| `packages/commons/src/lib/search_syntax.ts`, codemirror `trilium_search_highlighter.ts`, `trilium_search_lint.ts`, client `search/search_completions.ts` | The search editor: `readSearchFunction()`, `blankSearchQuotes()`, `FUNCTION_SEARCH_OPERATORS`; the arrow and the dates coloured between the brackets of a function; the rule that no operator follows its name; the dates of its value |
| `.../reminders/decide.ts`, `commit.ts`, `payload.ts` | The commit: pure decision, the writes, the inputs of each raise (`toLiveCard()`) |
| `.../reminders/service.ts` | `ReminderService`: listeners, the timer, vouching, start, wake, the check of six hours, the message `reminder-status-changed` |
| `.../reminders/sync_wait.ts`, `local_records.ts` | `SyncWait`, `getTouchedNotes()`; the six device records |
| `.../reminders/status.ts`, `reminder_index.ts`, `list.ts` | `readListReading()` and the readings that the icon and the answers share, `readSnoozedReminders()` among them, which the start of the service also counts slots by; `ReminderIndex`, the entries that the list reads; `queryReminderList()` ([list](references/list.md)) |
| `.../reminders/answers.ts`, `summary.ts` | The primitives of every answer: the lookup, `readCard()`, `readCardPrompt()`, `snoozeCard()`, `dismissCard()`, `markCard()` with `undoMark()`, `answerPress()` for a press through a backend port, the plan of a new date; `listPendingSnoozes()`, `readRaiseOutlook()` and `readReminderStatuses()`, which read through `readScheduleFacts()` of `commit.ts` as the commit does; `ReminderAnnouncements` |
| `.../reminders/mark_request.ts`, `label_writes.ts` | The checks of the bodies of `mark` and `mark/undo`, and the labels of a task in the form of a body; `writeWhole()`, `writeLabels()` and `restoreTaskLabels()`, the writes of a state and the way back |
| `.../reminders/api.ts` | The methods of scripts: `createReminder()`, `findReminders()`, `listReminders()`, `removeReminder()`, the projection `toReminderInfo()`, `ReminderApiError`; for programs, the entry variants `createReminderEntry()` (with `ReminderWriteContext`: the `date-passed` check, `onlyIfNew`, `updates`), `findReminderEntries()` and `listReminderEntries()`, and `createEventReminder()`, the inverse of the removal of the longhand |
| `packages/trilium-core/src/services/llm/tools/reminder_tools.ts` | The nine AI tools of reminders, adapters over `api.ts` and `answers.ts`, with the sheet `assets/llm/skills/reminders.md` and the chat's views in `apps/client/src/widgets/type_widgets/llm_chat/ReminderToolViews.tsx` |
| `apps/client/src/services/frontend_script_api.ts`, `packages/trilium-core/src/services/backend_script_api.ts`, commons `script_api.ts` | `api.createReminder()`, `api.searchForReminders()`, `api.getReminders()` and `api.removeReminder()` over `createReminder()`, `findReminders()`, `listReminders()` and `removeReminder()`; the public declarations |
| `packages/trilium-core/src/routes/api/reminders.ts` | The routes of the answers, of the methods and of the tree's statuses, and their codes |
| `apps/server/src/etapi/reminders.ts` | `GET /etapi/reminders`, over `findReminders()` |
| `packages/trilium-core/src/becca/entities/battribute.ts` | `REMINDER_WRITE`, the backstop, records and marks from `save()` and `markAsDeleted()` |
| `packages/trilium-core/src/services/sync_update.ts`, `sync.ts`, `routes/api/sync.ts` | The merges, the records of synced removals, `applyPullBatch()`, `applyPushBatch()`, the held list, the completion |
| `packages/trilium-core/src/services/notifications/service.ts`, `channels/forwarder.ts` | `ProducerGate`, `releaseHeld()`, `whenOverBudget`; `isForwarded()`, the `hold` outcome and the shares |
| `packages/trilium-core/src/test/reminder_instances.ts`, `reminder_fixtures.ts`, `reminder_cards.ts` | The multi-instance harness; Becca entities with dates for unit specs; notes and cards in the test database for the specs of the answers |
| `apps/server/src/app.ts`, `apps/standalone/src/local-server-worker.ts` | `startReminders()` after `startNotifications()` |
| `apps/server/src/etapi/attributes.ts`, `etapi/notes.ts`, `routes/api/sender.ts` | The ETAPI flag and the guards of the server-only writers |
| `apps/server/src/etapi/notifications.ts` | The ETAPI answers: `getReminder()`, `snoozeReminder()`, `dismissReminder()`, `REMINDER_REFUSALS` |
| `apps/server/src/assets/translations/en/server.json` | The group `reminders`: captions, card texts, notices |
| `apps/client/src/components/app_startup.ts` | `registerReminderHandler()`, `checkReminderZone()` |
| `apps/client/src/services/reminder_classes.ts` | `REMINDER_CLASS_CAPTIONS`: the words of each class |
| `apps/client/src/widgets/collections/tasks/` | `TaskDueNotificationField` (the row of the details pane); `readTaskLabels()` and `planTaskState()` of `TaskState.tsx`, `planTaskMove()` and `showTaskMove()` of `TaskRecurrence.tsx`: the plan of a state, for the list and the notification |
| `apps/client/src/services/reminders.ts`, `reminder_actions.ts` | `ensureReminderZone()`, `getReminderStatus()`; `handleReminderAction()` with the snooze picker, its _Custom_ dialog and the reschedule dialog; `markReminderCard()`, which loads `reminder_mark.ts` |
| `apps/client/src/services/reminder_mark.ts` | `markTask()`: the picker of the states with what each one does, the request, its _Undo_ and the messages |
| `apps/client/src/services/reminder_cards.ts` | `DUE_CARD_HOOK`, the render hook of the status line; `describeDeadline()` and `formatDeadline()` |
| `apps/client/src/widgets/note_tree.ts`, `fancytree_note_tree.ts`, `preact_note_tree.tsx`, `services/ws.ts` | The reminder icon after a title, colored by its status: `addReminderRefreshes()` and `reminderStatusChangedEvent()` for both note trees, `addReminderIndicator()` and `readReminderStatus()` for the one of Fancytree, `ReminderSign` for the experimental one in Preact; the app event `reminderStatusChanged`, which `ws.ts` triggers from the message and after a reconnect |
| `apps/client/src/services/notification_presses.ts` | `runPress()`: opens the note of a click on a reminder card itself, and gives the handler the buttons alone, with the pressed button; `pickItemForAction()`, the snooze picker beside that button or in the dialog |
| `apps/client/src/services/notifications.ts`, `notification_core_channels.ts`, `notification_alerts.ts`, `widgets/notifications/panel_channel.ts` | The summary: its request, the `reminder-summary` message offered to every core channel as an alert, the panel's turn and its toast (`presentPanelAlert()`) |
| `apps/client/src/widgets/type_widgets/options/notifications.tsx` | `ReminderSettings`, the _Reminders_ card |
| `apps/client/src/widgets/collections/calendar/` | `utils.ts`, `event_builder.ts`, `api.ts`, `recurrence_model.ts` over the shared rules; the reminder row of the event popup, `ReminderEditor.tsx` |
| `apps/client/src/services/reminder_list.ts`, `widgets/type_widgets/reminder_list/` | `loadReminderList()`; the _Reminders_ page: `timeline_model.ts`, `use_reminder_pages.ts`, `entry.tsx`, `entry_menu.tsx` |
| `apps/client/src/widgets/dialogs/reminders/` | The reminders dialog that _Set reminder..._ opens: the list with its badges, the form of a reminder, `reminder_items.ts`; the reschedule dialog that a Dismiss opens, `reschedule_dialog.tsx`; the snooze dialog of _Custom_, `snooze_dialog.tsx` |
| `apps/client/src/widgets/collections/reminder_model.ts`, `widgets/react/ReminderFields.tsx`, `ReminderDefaultOptions.tsx` | The longhand model that the popup and the _Reminder defaults_ card of a collection share, with the queued writes of the defaults; the shared time and priority fields; the card, which the calendar's properties dialog shows after _General_, and whose model also plans the _Remind for_ switches of the calendar's settings |

## Reading the comments

Comments cite the milestone 1 design ("design 6.1"), its implementation plan ("plan 3.4"), its
decisions ("R21") and requirements ("requirement 38"). Those documents are not in the repository;
the references of this skill restate what binds. The design's sections, for orientation:

| Design | Topic |
| --- | --- |
| 4.1 to 4.5 | Parameters, dates and times, the reminder zone, durations, recurrence |
| 4.6, 4.7, 4.8 | The key; the state and the order of answers; the options |
| 5.1 to 5.6 | Which notes have reminders and the label order; longhand; shorthand; unreadable definitions; `#notificationGroup`; who can set a reminder |
| 6.1 | Which occurrence is due, `effectiveSince`, activation records |
| 6.2, 6.3 | The notification and its tag; the text |
| 6.4, 6.5 | Snooze, Dismiss, the reschedule; demotion |
| 6.6, 6.7, 6.8 | A changed definition: withdrawals, holds, marks; protected notes; channels |
| 7.1 to 7.8 | The service: where it runs, what it keeps, time, the commit, start and wake, limits, performance, failures |
| 8.1 to 8.4 | Sync: the date rule, the writes, the cases, what can still go wrong |
| 9 | What the notification system and sync provide for reminders |

The plan's section 3 gives the contracts in the form that the code takes. Its sections, as the
comments cite them:

| Plan | Topic | Reference |
| --- | --- | --- |
| 3.1 to 3.6 | Names; the key and the IDs; the tags; the state label and its merge; the activation record; the mark label | [contracts](references/contracts.md) |
| 3.7 | The gate, and the raise that is not queued | [service](references/service.md) |
| 3.8 | The wait for a complete sync | [sync](references/sync.md) |
| 3.9 | Where the labels are guarded | [guards](references/guards.md) |
| 3.10 | The summary alert | [service](references/service.md), [answers and client](references/answers-and-client.md) |

Related skills: `working-with-notifications` (the producer side, the gate's callers, channels),
`evolving-the-data-model` (a change that does need a migration), `adding-internal-api-route` (the
route wrappers), `building-client-ui` (the settings card), `measure-startup-requests` (the
reminder lines of the startup allowlists), `writing-unit-tests` (both core runners, fixtures),
`working-with-translations` (the `reminders` groups of both catalogues), `writing-importers` and
`adding-llm-mcp-tools` (writers of attributes that the guards reach).
