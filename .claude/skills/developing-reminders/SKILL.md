---
name: developing-reminders
description: Use when changing, debugging or reviewing Trilium's reminders, the notifications that the `#reminder` label raises. Covers the definitions (the longhand `#reminder` on a calendar entry, `#reminder=off`, the `reminder:*` parameters, `#notificationGroup`, the shorthand value `<start> [-> <end>] [items] [| description]`), the shared rules in `packages/commons/src/lib/reminders/` that the calendar uses too (durations, shorthand, recurrence rules, event dates, the label walk and its order), the reminder service in `packages/trilium-core/src/services/reminders/` (the schedule, candidates, the commit with `decide()`, slots and the pace, holds and the gate, withdrawals, the summary alert, the notices), the labels that only the reminder code writes (`#reminder:state`, `#reminder:activated`, `#reminder:mark`) and their merge in sync, the wait for a complete sync (`reminderHolds` in a pull, `POST /api/sync/converged`, `SYNC_CONVERGED`), the answers to a card (`snoozeCard()`, `dismissCard()` with a new date, `readCard()`) and their adapters, the routes under `/api/reminders/` and the ETAPI routes `/etapi/notifications/{id}/reminder`, `.../snooze` and `.../dismiss`, the client's Snooze and Dismiss handler, the time zone and the settings card. Also load it before changing code that writes attributes from outside input (an attribute route, an import, ETAPI, the sender routes, an LLM tool, a bulk action), `BAttribute.save()` or `markAsDeleted()`, `updateNormalEntity()` or the pull and push of sync, the calendar's reading and writing of dates, or the gate and the shares of the notification service and the forwarder: each of these is part of the reminder contract. Explains which values are part of the sync protocol, the multi-instance harness (`ReminderInstances`), the specs and the traps.
---

# Developing reminders

A **reminder** is a notification that a note's labels define. `#reminder` on a calendar entry
reminds at the entry's start (the **longhand**); `#reminder="2027-03-16 14:30 | Call the dentist"`
defines one in its own value (a **shorthand**). A reminder notifies about the start of its event,
about its end, or about both: each notification time is a definition of its own, with its **edge**
`start` or `end`. Every instance (server, desktop, standalone,
mobile) raises the card by itself, with the same ID and the same `raisedAt`, so the instances agree
without talking to each other and a device offline still reminds. The card is a persistent
notification with _Snooze_ and _Dismiss_, at the attention level that the reminder's `priority`
gives, `medium` by default. An answer writes a **state label** on the note, which
sync merges by its value. Until the service of an instance has read a card's reminder and vouches
for it, the card is **held**: no alert, no channel send.

This skill is for changing the reminder code itself and the code around it that the contract
reaches. To raise, read or forward notifications as a consumer, load `working-with-notifications`;
the reminder producer is one of its built-in producers.

What the user sees is in the User Guide: `Basic Concepts and Features/Notifications/Reminders.md`,
with the reminder parts of the _Notifications_, _Calendar_, _Labels_ and AI pages. The thirteen label
help entries (`REMINDERS_HELP_PAGE` in `attr_help.ts`; twelve once the alias
`reminder:notifyInAdvance` goes) and the settings card (its own `helpPage`)
open that page. A change of behavior updates them in the same change (writing-documentation
skill).

## The model

| Term | Meaning |
| --- | --- |
| longhand | An empty `#reminder` that reaches a note with a start date (`#startDate`, or the label that `#calendar:startDate` names). The start: one reminder per `#reminder:notifyBeforeStart` (or its alias `#reminder:notifyInAdvance`), at most 50, or one at the start without them. The end, for an event that has one: one reminder per `#reminder:notifyBeforeEnd`, at most 50, or none. An `off` among the labels of an edge switches that edge off; a `#reminder=off` that reaches the note switches the whole longhand off. |
| shorthand | A `#reminder` that the note owns, with a value other than empty or `off`, at most 50 labels. A label gives a reminder of the start unless `notifyBeforeStart=off`, and one of the end when `notifyBeforeEnd` is not `off` and the event has an end, so up to 100 per note. A label that gives neither defines nothing and is no fault. |
| key | 12 letters and digits: a hash of the anchor, the start, the rule and the lead time, and for the edge `end` also `"end"` and the anchor of the end. Another key is another reminder; the old one's state stops counting. |
| edge | `start` or `end`: which notification of its source a definition is. One source (a label or the longhand) can have both; the priority, the description and the snooze are the source's. |
| occurrence | One date of a reminder, `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm` on the wall clock of the reminder zone. |
| notification ID | `trilium:reminders:` and 20 letters and digits: a hash of the note, the key, the zone and, for a start without a time, the all-day time. One per reminder. |
| card | A stored generation of the reminder producer whose tag `parseReminderTag()` reads. **Live** forms: `due`, `return` (back from a snooze), `back` (back after a withdrawal). **Entries**: `dismissed`, `snoozed`, `withdrawn`. |
| answer | Snooze or Dismiss of a live card: a state label plus a demoted entry in the card's place. |
| state | `#reminder:state`, one per key, under a computed attribute ID. Only an answer writes it. |
| demotion | The entry that replaces an answered card: one millisecond after it, `standard`, `low`, marked read, its tag repeating the answer. |
| withdrawal | The entry that replaces a card whose reminder a change made here or a change of an option took away, or that was held without its reminder for an hour where the hold can end. Setting the change back brings the card back (`back`). |
| line | The time at which the first card of a line of withdrawals and returns was raised. Mark labels and the `back` and `withdrawn` tags name it. |
| mark label | `#reminder:mark`, the `seen` or `read` mark of a withdrawn card, so the card that comes back keeps it. |
| hold | A card that the service does not vouch for. The notification service asks the gate before an alert and a channel send. |
| activation record | `#reminder:activated`, written when a row that kept reminders off goes (`#reminder=off`, `#archived`, `#template`, a `template` or `inherit` relation that brought one), so an occurrence that ended meanwhile is not raised. |
| `effectiveSince` | The newest date among the rows that make a reminder apply. An occurrence that ended before it is not raised, unless a snooze names it. |
| slot | One of 100 per instance, held by a reminder with a live card or a pending snooze. A source that notifies about the start and the end is two reminders and can hold two. |
| pace | At most 20 raises a minute that the service starts by itself. |
| wait | A note that a sync changed raises nothing, and none of its cards is vouched for, until that sync is complete. |

## Decided behavior

These were chosen by the maintainer. Do not re-propose them; change them only on request.

- **The label is the grant.** Whoever can write a grant label (`#reminder`, the eight `reminder:`
  parameters with the alias `notifyInAdvance`, `#notificationGroup`) can raise a notification. They are marked `isDangerous`, ETAPI
  asks `notifications:write` for them, Safe import disables them, and the attribute tools of the
  AI save them disabled and delete none; the reminder tools write them through the primitives.
  The internal routes do not ask: a request of the client is the user's.
- **The AI writes reminders as a program.** The reminder tools (`reminder_tools.ts`) call the
  primitives with `source: "program"`: a reminder that the service would never raise is refused
  as `date-passed`, a call that would turn on other reminders of an event than the one asked for
  needs them in `alsoTurnOn`, and a Dismiss never takes a new date for an event's own reminder
  (`moves-event`), since that date would move the event.
- **The state leaves the definition.** An answer never edits the user's labels (except the
  reschedule that the user asked for): it writes `#reminder:state`, which the editor hides.
- **`off` wins.** Any `#reminder=off` that reaches a note switches its longhand off, whatever the
  order. Inside an edge it is the same: an `off` among the labels of `reminder:notifyBeforeStart`
  (with its alias) or of `reminder:notifyBeforeEnd`, from wherever it comes, switches that edge
  off, so one event can opt out of what its calendar gives. Every other one-value label is read in the order of the walk (design 5.1), never in
  Becca's or Froca's order.
- **Recurrence is the calendar's.** Only the rules that the calendar's _Repeats_ editor writes,
  with the `RRULE:` prefix, computed directly. `rrule` stays a reference in a client spec. A rule
  outside them defines no reminder, and a label saved in the last ten minutes with such a rule
  raises the "not supported" notice.
- **Due times only grow.** Where a zone skips a date so that two occurrences are due at one
  instant, the later one counts and the earlier one is dropped.
- **A snooze is an instant.** `snooze` in a definition is the delay that the prompt offers first.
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
- **Limits.** 100 slots and 20 raises a minute per instance, first values. Past the cap the
  reminders wait in the order of their due times, and a notice says so.
- **The zone is a synced option that a client sets.** Nothing is raised before it is set.
- **Milestone 1 adds no table, no migration and no `SYNC_VERSION` bump.** Everything that two
  versions must compute alike is fixed by specs instead (see "Contracts").
- **Every answer goes through the primitives of `answers.ts`.** The internal routes answer as
  `source: "user"`, ETAPI and the AI tools as `source: "program"`. Every lookup takes the
  generation that the view shows. For a program, a card that a stored answer covers is
  answered already, and programs give at most 10 answers a minute together, none while the
  producer's budget is used up. A program names the generation by `raisedAt`, and needs both
  notification flags; marks and the `DELETE` of a card stay refused through ETAPI.
- **A new date is planned and checked whole before any write**, for a Dismiss with `start` and the
  client's reschedule alike: no date of a calendar entry into a label of reminders, the dates read
  back, and the note's reminders read again over the planned labels. The reminder's own start is
  a plain Dismiss. Only the keys that the move replaces lose their states and marks.
- **A new date moves the answered note alone.** A calendar entry whose dates another note can read
  (a `template` or `inherit` relation names it, or it has a child and owns an inheritable label
  under a name that a move writes) takes no new date.
- **A 200 counts on every device**, also where the list keeps no entry; a later 404 for the ID says
  nothing about that answer.
- **The search by reminder date** (`note.reminder = <range>`) finds an occurrence by its span,
  the end excluded, and by its advance times, the anchor (the start, or the end for the edge `end`) minus the lead
  time on the wall clock, not the minute at which the scheduler rings. A reminder of the start
  matches by its advance time only with a lead time above zero; one of the end always does, since
  the span excludes the end. `TODAY`, `NOW` and a time alone follow the
  process clock, not the reminder zone; both ends take relative dates, and an end with a time
  alone takes the date of the start. It reads the reminders of `readNoteReminders()`: no
  answers, no `effectiveSince`, nothing on archived notes. Share pages refuse it.

## Pick the reference

| You are changing | Read |
| --- | --- |
| A value that two instances must compute alike: key, IDs, tags, a service label, their merge | [contracts](references/contracts.md) |
| What a label defines: longhand, shorthand, durations, rules, zone, the walk, the schedule, faults | [definitions and schedule](references/definitions-and-schedule.md) |
| The service: events, the timer, candidates, the commit, holds, limits, start and wake, the summary | [service](references/service.md) |
| Sync: the merges, the records of synced removals, the wait, older versions | [sync](references/sync.md) |
| A writer of attributes, an import, ETAPI, an LLM tool, the share | [guards](references/guards.md) |
| Snooze, Dismiss, a new date, the view of a card, the internal and ETAPI routes, the client handler, the settings, the summary toast | [answers and client](references/answers-and-client.md) |
| Specs, the harness, benchmarks, red runs | [testing](references/testing.md) |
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

## Where the code is

| Path | Holds |
| --- | --- |
| `packages/commons/src/lib/reminders/local_time.ts` | Dates as day numbers, local times as minutes since 1970 on the wall clock; parsing and formatting |
| `packages/commons/src/lib/reminders/durations.ts` | `parseReminderDuration()` for a lead time or a snooze, `parseReminderNotice()` for `on`, `off` or a lead time, `formatReminderDuration()`, the limits |
| `packages/commons/src/lib/reminders/shorthand.ts` | `getReminderMode()`, `parseReminderShorthand()`, `parseReminderStart()`, `parseReminderPriority()`, `replaceShorthandDates()`, the alias `notifyInAdvance` |
| `packages/commons/src/lib/reminders/recurrence_rules.ts` | `parseSimpleRule()`, the occurrence functions, `getLastOccurrence()`, `isSurelyWithinCount()`, the bounds |
| `packages/commons/src/lib/reminders/event_dates.ts` | `EVENT_LABELS`, `readEventLabels()`, `normalizeEventDates()`, `checkEventDates()`, `planEventDateWrites()`, `moveEventDates()` |
| `packages/commons/src/lib/reminders/label_order.ts` | `walkAttributes()`, `createWalkPass()`, `createLabelReader()`, the group limits |
| `packages/commons/src/lib/reminders/event_date_fixtures.ts` | Date and tree fixtures that the commons, core and calendar specs share |
| `packages/commons/src/lib/reminders/api.ts` | The bodies, answers and `ReminderErrorCode` of the routes |
| `packages/commons/src/lib/builtin_attributes.ts` | The thirteen entries (twelve once the alias goes), `REMINDER_GRANT_LABELS`, `REMINDER_SERVICE_LABELS`, `isReminderGrantLabel()`, `isReminderServiceLabel()` |
| `packages/commons/src/lib/notifications.ts` | `REMINDER_PRODUCER_NAME`, `REMINDER_HANDLER`, `REMINDER_ACTIONS` |
| `packages/trilium-core/src/services/reminders/index.ts` | `initReminders()`, `startReminders()`, `getReminderService()`, `isCardHeld()`, `mergeServiceLabel()`, `isReminderCategoryOff()` |
| `.../reminders/hooks.ts` | The rules that `BAttribute` and sync call, `NO_REMINDER_RULES`; imports nothing |
| `.../reminders/identity.ts`, `tags.ts` | Key, notification ID, computed attribute IDs; the six tag forms |
| `.../reminders/state.ts`, `activation.ts`, `marks.ts` | The three service labels, `saveServiceLabel()`, `recordRemoval()` |
| `.../reminders/zone.ts`, `schedule.ts` | `ReminderZone`, `getReminderZone()`; `getReminderSchedule()`, `getAnchorOffset()`, `getDueTime()`, `matchesRange()` of the search |
| `.../reminders/label_walk.ts`, `definitions.ts` | The walk over Becca with the date of each way; `readNoteReminders()`, `getEndAnchor()`, `lastOccurrences` |
| `.../reminders/candidates.ts`, `limits.ts` | `CandidateQueue`, `WakeQueue`, `LabelReach`: the candidates and what a change marks; slots, parking, the pace |
| `packages/trilium-core/src/services/search/services/reminder_range.ts`, `search/expressions/reminder_comparison.ts` | The search by reminder date: `parseReminderRange()`, `joinOperandTokens()`, `usesReminderProperty()`; `ReminderQueryState`, `ReminderComparisonExp` |
| `packages/commons/src/lib/search_syntax.ts`, codemirror `trilium_search_highlighter.ts`, `trilium_search_lint.ts`, client `search/search_completions.ts` | The search editor: `readSearchPath()`, `blankSearchQuotes()`, `REMINDER_SEARCH_OPERATORS`; the arrow and the dates coloured; the rule of `=`; the values of a range |
| `.../reminders/decide.ts`, `commit.ts`, `payload.ts` | The commit: pure decision, the writes, the inputs of each raise (`toLiveCard()`) |
| `.../reminders/service.ts` | `ReminderService`: listeners, the timer, vouching, start, wake, the check of six hours |
| `.../reminders/sync_wait.ts`, `local_records.ts` | `SyncWait`, `getTouchedNotes()`; the five device records |
| `.../reminders/answers.ts`, `summary.ts` | The primitives of every answer: the lookup, `readCard()`, `snoozeCard()`, `dismissCard()`, `rescheduleReminder()`, the plan of a new date; `listPendingSnoozes()` and `readRaiseOutlook()`, which read through `readScheduleFacts()` of `commit.ts` as the commit does; `ReminderAnnouncements` |
| `.../reminders/api.ts` | The methods of scripts: `createReminder()`, `findReminders()`, `listReminders()`, `removeReminder()`, the projection `toReminderInfo()`, `ReminderApiError`; for programs, the entry variants `createReminderEntry()` (with `ReminderWriteContext`: the `date-passed` check, `onlyIfNew`, `updates`), `findReminderEntries()` and `listReminderEntries()`, and `createEventReminder()`, the inverse of the removal of the longhand |
| `packages/trilium-core/src/services/llm/tools/reminder_tools.ts` | The nine AI tools of reminders, adapters over `api.ts` and `answers.ts`, with the sheet `assets/llm/skills/reminders.md` |
| `packages/trilium-core/src/routes/api/reminders.ts` | The routes of the answers and of the methods, and their codes |
| `apps/server/src/etapi/reminders.ts` | `GET /etapi/reminders`, over `findReminders()` |
| `packages/trilium-core/src/becca/entities/battribute.ts` | `REMINDER_WRITE`, the backstop, records and marks from `save()` and `markAsDeleted()` |
| `packages/trilium-core/src/services/sync_update.ts`, `sync.ts`, `routes/api/sync.ts` | The merges, the records of synced removals, `applyPullBatch()`, `applyPushBatch()`, the held list, the completion |
| `packages/trilium-core/src/services/notifications/service.ts`, `channels/forwarder.ts` | `ProducerGate`, `releaseHeld()`, `whenOverBudget`; the `hold` outcome and the shares |
| `packages/trilium-core/src/test/reminder_instances.ts`, `reminder_fixtures.ts`, `reminder_cards.ts` | The multi-instance harness; Becca entities with dates for unit specs; notes and cards in the test database for the specs of the answers |
| `apps/server/src/app.ts`, `apps/standalone/src/local-server-worker.ts` | `startReminders()` after `startNotifications()` |
| `apps/server/src/etapi/attributes.ts`, `etapi/notes.ts`, `routes/api/sender.ts` | The ETAPI flag and the guards of the server-only writers |
| `apps/server/src/etapi/notifications.ts` | The ETAPI answers: `getReminder()`, `snoozeReminder()`, `dismissReminder()`, `REMINDER_REFUSALS` |
| `apps/server/src/assets/translations/en/server.json` | The group `reminders`: captions, card texts, notices |
| `apps/client/src/components/app_startup.ts` | `registerReminderHandler()`, `checkReminderZone()` |
| `apps/client/src/services/reminders.ts`, `reminder_actions.ts` | `ensureReminderZone()`; `handleReminderAction()` with the prompts |
| `apps/client/src/services/notifications.ts`, `notification_alerts.ts` | The summary request, `showSummary()` |
| `apps/client/src/widgets/type_widgets/options/notifications.tsx` | `ReminderSettings`, the _Reminders_ card |
| `apps/client/src/widgets/collections/calendar/` | `utils.ts`, `event_builder.ts`, `api.ts`, `recurrence_model.ts` over the shared rules |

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

Related skills: `working-with-notifications` (the producer side, the gate's callers, channels),
`evolving-the-data-model` (a change that does need a migration), `adding-internal-api-route` (the
route wrappers), `building-client-ui` (the settings card), `measure-startup-requests` (the
reminder lines of the startup allowlists), `writing-unit-tests` (both core runners, fixtures),
`working-with-translations` (the `reminders` groups of both catalogues).
