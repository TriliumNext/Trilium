# Answers, the card and the client

## The routes

The internal routes, `packages/trilium-core/src/routes/api/reminders.ts`, are registered in
`buildSharedApiRoutes()` of `routes/index.ts` (so they run in standalone too). The ETAPI routes
are in `apps/server/src/etapi/notifications.ts`. Both are adapters over `answers.ts`: they read
the body, name the source and map the outcome. Types in commons `reminders/api.ts`.

| Route | Body | Answer |
| --- | --- | --- |
| `GET /api/reminders/notification/:id` | query `raisedAt`, optional | `ReminderPromptInfo` from `readCardPrompt()`: `class`, `snooze` (the reminder's own delay, else `10m`), `asksForReschedule`, `isEntryDate`, the current `start` as `YYYY-MM-DD [HH:mm]` and the `end` as the shorthand writes it after its arrow (`formatReminderEnd()`), each left out without one; the defaults for an ID without a card that the view shows. With the `raisedAt` of a card that takes a state, also `mark` (`ReminderMarkInfo`) |
| `POST /api/reminders/snooze` | `{ id, raisedAt, duration }` | 204 |
| `POST /api/reminders/dismiss` | `{ id, raisedAt, start?, end? }`, `end` only with `start` | 204 |
| `POST /api/reminders/mark` | `ReminderMarkRequest`: the card, the two states, the other cards, the labels and their changes | `{ undo }`, the body of the next route |
| `POST /api/reminders/mark/undo` | `ReminderMarkUndoRequest`: `{ noteId, labels, restore, added }` | 204 |
| `POST /api/reminders/summary` | | 204, always, also where no service runs |
| `GET /etapi/notifications/:id/reminder` | | `ReminderCardInfo` from `readCard()` |
| `POST /etapi/notifications/:id/snooze` | `{ raisedAt, duration? }` | `ReminderAnswerResult`: `{ answer, occurrence, until }` |
| `POST /etapi/notifications/:id/dismiss` | `{ raisedAt, start? }` | `ReminderAnswerResult`: `{ answer, occurrence, start? }` |

| Code | Status | When |
| --- | --- | --- |
| `invalid-input` | 400 | a field of the wrong type or form; a snooze value that does not parse back; a plan of a state that names another label, a name twice, or an ID that the note lacks |
| `date-passed` | 400 | the new start, at its time or at the all-day time for a date alone, is not after now |
| `date-unwritable` | 400 | the planned move fails a check of `planNewStart()` |
| `not-initialized` | 409 | the database has not opened |
| `read-only` | 409 | the server is set read-only: an answer would look done and be lost at the next start. Every answer route, the `GET` too |
| `stale` | 409 | an internal `dismiss` with `start` whose card is `not-found` or `not-waiting`: another answer replaced it, or the reminder changed; an internal `snooze` of a card that counts no more (`isRetired`), which would never come back; a `mark` whose card takes no state, or whose plan was made from something that changed; an undo of labels that changed |
| `no-reschedule` | 409 | `start` for a reminder that takes no new date, such as one changed since the client read the prompt |
| `budget` | 429 | an answer of a program over its limits; never for `source: "user"` |
| `internal` | 500 | any other error, logged by its stack frames through `logRouteFailure()` and thrown again as `Error("internal")` so the route's transaction rolls back |

A refusal's body is `{ code }` alone, as for the notification routes. `internal` is a thrown error,
which the route wrapper answers as `{ message: "internal" }`; the client reads any body without a
known `code` as `internal`. ETAPI maps the outcomes and these codes to `REMINDER_*` codes
(`REMINDER_REFUSALS`), listed in the `errors-and-limits.md` of the `working-with-notifications`
skill.

- **The internal `snooze` and `dismiss` routes drop the outcome.** `not-found` and `not-waiting`
  answer 204 as an answer does, so their caller cannot tell whether its answer counted. A
  `dismiss` with `start` refuses them with `stale` instead, since its dates were not written, and a
  `snooze` only for a card that counts no more (`isRetired`), since it must not look as if it worked.
  ETAPI maps the two outcomes to 404 `REMINDER_NOT_FOUND` and 409 `REMINDER_NOT_WAITING`.
- **Other programs call the internal routes too**, with a session and a CSRF token. The Developer
  Guide page _Interacting with reminders_ documents the bodies, answers and codes of the answer
  routes and of `POST /api/reminders/search`, and how they differ from ETAPI. A change of them
  updates that page.

## The methods of scripts

`services/reminders/api.ts` holds the four primitives that scripts, the internal routes and ETAPI
share. A reminder stays its labels: the methods store nothing of their own, and no method writes a
service label. Every method takes a `class`, `reminder` without one, and leaves it out of a result
of that class. Types and codes in commons `reminders/api.ts`; the public declarations in
`script_api.ts` (`ScriptReminder` and the rest), which a drift guard of `backend_script_api.ts`
holds equal to the commons types.

| Primitive | Does |
| --- | --- |
| `createReminder(noteId, fields)` | Checks each field by its grammar (`no-end` for `notifyBeforeEndMinutes` on dates without an end, `no-notification` with both notices `false`), builds the value with `formatReminderShorthand()` of commons, reads it back (`too-long`, else `internal`), reads the note (a `SkipReason` as `note-*`), then rewrites the label that owns the keys of the value or adds a label after the note's own attributes (below). Reads the note again over the planned rows: `already-defined` before `reminder-limit`. Returns the first definition of the label, the edge `start` when it has one |
| `findReminders(range, params)` | A `ReminderComparisonExp` with `ReminderQueryOptions` under `applySearchContext()` of `parse.ts`, on one `ReminderQueryState`, so `NOW` names one minute and a note is read once. The comparison keeps the occurrence of each reminder (`getFound()`), from `findOccurrenceInRange()` of `schedule.ts`, which `matchesRange()` asks too |
| `listReminders(noteId)` | `readNoteReminders()`, projected |
| `removeReminder(definition)` | A shorthand definition deletes the owned labels of its exact value; a longhand one deletes the owned, not inheritable labels of the longhand and adds `#reminder=off` where an empty `#reminder` still reaches the note |
| `toReminderInfo(definition, occurrence?)` | The one projection, from `dates` and `shorthandValue` of `ReminderDefinition`: one object per definition, so a reminder with both notifications is two, told apart by `notifyBefore` |

- **The fields**: `notifyBeforeStartMinutes` and `notifyBeforeEndMinutes`, a whole number of minutes
  (each 1,440 a calendar day) or `false`, `0` meaning `on`; `priority`, `low`, `medium` or `high`;
  `class`, whose missing parts make their fields `invalid-input` (`FIELDS_OF_PARTS`). Without them:
  at the start, no end, `medium`. `notifyInAdvanceMinutes` has no alias: an unknown field is
  `invalid-input`. `notifyBefore` and `isSuppressed` are in `READ_ONLY_FIELDS`, so an object that
  was read is still a valid input.
- **A read object has the fields of the label as written, without an option it ignores.** A
  shorthand leaves out `notifyBeforeStartMinutes` for `0` and `notifyBeforeEndMinutes` for `false`
  or for an event without an end; the longhand puts the lead time of each object's own label in
  the field of its edge (an object of the end has `notifyBeforeStartMinutes: false`); `priority`
  is left out for `medium`. An edge of a label whose key another source owns gives that label no
  object, but stays in the fields of its other object. `compareFound()` orders two objects of one
  occurrence and one definition by the edge, `start` first, before the lead time.
- **The owners of the keys** (`readKeys()`, `findOwners()`): every key that the value gives
  alone, one or two, and their owners among the note's reminders, read before any plan. The call
  is `already-defined` when the keys have two owners (two labels, or a label and the longhand),
  when the one owner is the longhand, or when the one owner is a label of which another source
  owns a key. Otherwise the one owner is the label that the call rewrites, so adding the end to a
  reminder or switching its start off writes into its label; without an owner the call adds a
  label. `onlyIfNew` and `updates` test that reminder. A value without a key in common with a
  reminder of the note is another reminder: a change from the start to the end adds a label, and
  with `updates` is `reminder-changed`. After the plan, the label must own every key of its value,
  else `reminder-limit`. `checkRaised()` refuses a program's reminder as `date-passed` when none
  of its definitions would ever show.
- **The event's own reminder** (`createEventReminder()`, internal): `{ notifyBefore?, minutes?,
  alsoTurnOn?, class? }`, `start` and `0` when left out. With the class `due`, it turns on the
  notification about the due date of a task, by the flag and the labels of that class. It deletes
  the entry's own `#reminder=off` and its own `off` labels of the edge asked for (an `off` of that
  edge from another note is `reminder-off`); the edge `start` writes `#reminder:notifyBeforeStart`
  (`on` to keep the start), the edge `end` is `no-end` without an end and writes
  `#reminder:notifyBeforeEnd`. `checkEventReminders()` counts the 50 labels per edge and keeps the
  owner of every key that a shorthand owned (`already-defined`); `alsoTurnOn` and
  `other-reminders-off` name `{ notifyBefore, days, minutes }`. The priority is no field: one label
  serves every reminder of the event.
- `removeReminder()` takes every notification time of a definition text. `removeLonghand()` deletes
  every parameter of the class (`grantLabels`), the aliases included, and adds the flag with `off`
  where an empty one still reaches the note.
- **Every check comes before the first write.** `read-only` first (`config.General.readOnly`, also
  for a call that writes nothing), then the fields, the note, `shared-labels`
  (`isTakenAsTemplate()`, or an inheritable label on a note with a child) and `calendar-labels`
  (`keepsEventLabels()` over the walked and the planned rows). Both helpers live in
  `definitions.ts`, which the script API reaches early, not in `answers.ts`.
- **The writes of a call go into one `transactional()`**, a savepoint inside a caller's. When they
  throw, the call emits `WRITE_ROLLED_BACK`, on which `becca_loader.ts` runs
  `recoverFromRollback({ isReloadForced: true })`, then throws the error on. The event keeps
  `becca_loader.ts` out of the import chain of the script API: imported from there, it evaluates
  `entity_constructor.ts` while `bnote.ts` is still loading, and the sync listener loses `BNote`.
- **`recoverFromRollback()`** keeps the entity changes of the context whose rows survived, loads
  Becca when the context held one or when forced, and reads the highest entity change ID again. The
  rollback hooks of the server (`core_init.ts`) and the desktop app (`main.ts`) call it at once,
  since a later call takes the changes that the context made meanwhile for those of the rolled
  back transaction, and loads Becca for nothing. The hook of standalone does nothing.
- **The search of the methods** (`findReminders()`, `readQueryParams()`): `includeDismissed` lets
  an occurrence count that the last answer covers (without it, `queryReminders()` reads the state
  of each key and starts after the answered occurrence), `includeAdvanceNotification` also matches
  by the advance time, and `startsAfter` gives each reminder its first occurrence that starts after
  the last minute of that date or time, `NOW` on the process clock. `class` keeps the reminders of
  one class. A snooze that came back while the task was closed counts as a Dismiss, and
  `isSuppressed` marks a reminder that its closed task keeps from notifying. `ancestorNoteId`,
  `ancestorDepth` and `ignoreHoistedNote` work as for notes; archived notes come in and have no
  reminders. `limit` counts results, and `0` is no limit.
- **One result per definition**, with its earliest occurrence in the range that counts: a daily
  reminder appears once in a week, and the two notifications of an event are two results whose
  occurrences can differ. `compareFound()` orders them by the start of the occurrence, a reminder
  without a time first on its day, then by note ID, definition text, edge (`start` first) and lead
  time; `orderDirection` turns that order around, and `orderBy` orders by a property of the notes
  instead, the results of one note together.
- **The definition text** (`formatReminderDefinition()`, `parseReminderDefinition()` of commons
  `reminders/api.ts`): `reminder:<noteId>` for the longhand, `reminder:<noteId>@<value>` for the
  note's `#reminder` labels with that exact value, and the same with `due:` for a due date. Both
  notifications of a reminder share it, `removeReminder()` takes it, and it changes with the label.

| Route | Body | Answer |
| --- | --- | --- |
| `POST /api/reminders/create` | `{ noteId, reminder }` | The reminder |
| `POST /api/reminders/search` | `{ range, params }` | An array of reminders |
| `GET /api/reminders/note/:noteId` | | An array of reminders |
| `POST /api/reminders/remove` | `{ definition, isUnscheduledIncluded?, expectedLabels? }` | `{ isRemoved }` |
| `POST /api/reminders/status` | `{ noteIds }` | `ReminderStatuses`: for each note with a status, the `ReminderStatusInfo` of `readReminderStatuses()`: `status`, `time` and `until` for a snooze, in UTC to the millisecond |
| `GET /api/reminders/note/:noteId/answers` | | `ReminderNoteAnswer[]` of `readNoteAnswers()`: per notification, the class, its label (`null` for the longhand), the edge, `dismissed` or `snoozed` with the occurrence and `until`, or `suppressed` for a reminder that its closed task keeps back |
| `GET /etapi/reminders` | query `range`, the two options, `startsAfter` and the parameters of `GET /etapi/notes` | `{ results }`, `Cache-Control: no-store`; `REMINDER_RANGE_MANDATORY`, `REMINDER_RANGE_INVALID`, `SEARCH_PARAM_VALIDATION_ERROR` |

The internal routes refuse `not-initialized` themselves (409) and answer the codes of
`ReminderApiErrorCode` as `{ code }`: 404 `note-not-found`, 409 `read-only`, `shared-labels` and
`calendar-labels`, 400 the rest; `internal` and any other error are logged and become a 500. The
frontend methods reject with `Error(code)` and wait for `ws.waitForMaxKnownEntityChangeId()` after a
write. ETAPI asks no notification flag: it reads what every token reads through the note routes.

## What an answer does

`answers.ts` holds the one way to answer a card, for every caller: the internal routes, ETAPI, the
AI tools and a press through a backend port. A caller passes values: a `CardRef`
(`{ id, raisedAtMs }`, from `toCardRef()`), the options of the answer, and an `AnswerContext` with
`nowMs`, `notifications` and the required `source`, `user` or `program`. An outcome comes back:
`answered` with a `ReminderAnswerResult`, `not-found` or `not-waiting`. A refusal that the caller
can correct throws `ReminderAnswerError`. Every check comes before the first write, and nothing
awaits, since an AI tool that writes must run synchronously. **Snooze and Dismiss need no
definition**: the tag of the card names the key and the occurrence.

Four reads of the module serve the AI tools, the tree and the reminders dialog, and read the facts
of a notification ID through `readScheduleFacts()` of `commit.ts`, which `commitReminder()` calls
too, so that they count as the commit counts:

- `listPendingSnoozes({ nowMs })`: the snoozes that have not ended, from the state labels and the
  stored entries, since an answer can leave no entry. A later date that has come ends a snooze.
- `readRaiseOutlook(definition, { nowMs })`: whether the service shows a reminder: `scheduled`,
  `waiting`, `dismissed`, `past`, `suppressed` (the task is closed, and nothing is left that
  notifies until it is open again), `reminders-off` (in place of `scheduled` alone) or
  `no-time-zone` (before all).
- `readReminderStatuses(noteIds, { nowMs })`: the status of each note's reminders, from the same
  facts: `due` while `schedule.current` is set (a snooze that ended included), `snoozed` for a
  snooze that has not ended, `scheduled` with a `nextWakeMs` ahead (a repeating reminder that was
  dismissed included), `dismissed` for a Dismiss with nothing ahead. `timeMs` is the due time of
  that occurrence (`getDueTime()`, never the return of a snooze), `untilMs` the snooze end. A note
  shows the first status of `STATUS_ORDER` (`due`, `snoozed`, `scheduled`, `dismissed`), and of one
  status the reminder nearest to now (`isShownBefore()`). A note is left out when none of its
  reminders notified or ever notifies (off, written after its event, kept back by a closed task, a
  skipped note) and without a zone. The category switch does not count. The tree's icon reads it
  through `POST /api/reminders/status`.
- `readNoteAnswers(noteId, { nowMs })`: the answer that counts for each notification of a note's
  reminders: a dismissal until a later occurrence is current, a snooze until it ends (both while
  `schedule.current` is `null`). Empty without a zone. The badges of the reminders dialog read it.

- **The lookup** (`findShownCard()`): the newest generation of the ID that `isShownRow()` admits
  under `getViewContext(nowMs)`, the rule of `getCurrent()`, so the list, the `GET` of a
  notification, the view and an answer take one generation. It is a generation of the producer
  with a reminder tag and a note, else `not-found`; an ID outside the pattern of a card is
  `not-found` too. `findCard()` answers `not-waiting` for another generation than the
  named one and for an entry, and for `source: "program"` also for a live card that the stored
  state covers (`isCardCovered()`), whatever order sync brought the state and its entry in. The
  user's press keeps the order of answers: its later `at` wins.
- **A card that counts no more** (`isCardGone()`: its task is closed, its series moved on or lacks
  its date) takes no snooze, no new date and no answer of a program: `not-waiting` with
  `isRetired`. Until the commit has erased or withdrawn it, a plain Dismiss of the user answers it
  ([classes.md](classes.md)).
- **Snooze** (`snoozeCard()`): the state `snoozed`, with `answered` the card's `raisedAt`, `at`
  now, and `until` from `getSnoozeEnd()` in the reminder zone (UTC while the zone is not known,
  where nothing is raised anyway). Without `duration`: the reminder's `snooze`, else 10 minutes.
  The value is parsed back before it is written.
- **Dismiss** (`dismissCard()`): the state `dismissed`. With `start`: `no-reschedule` unless
  `asksForReschedule()` holds, a plain Dismiss for the reminder's own dates, `date-passed`, then
  the plan, and the move in the transaction of the state and the entry. An `end`
  (`parseReminderDates()`: as the shorthand writes it after its arrow) replaces the end; without
  one, the end moves as far as the start (`moveDates()`). `end` without `start` is
  `invalid-input`. Only the internal route takes an end: ETAPI, the AI tools and a press send a
  start.
- **The answers of programs** (`checkProgram()`): before any write, `AnswerBudget` of
  `limits.ts`, 10 answers a minute for all programs together, kept in the module
  (`clearProgramAnswers()` empties it for a spec), and `checkBudget()` of the notification service
  for `trilium:reminders`. Over either: `budget`. Only an answer that wrote draws.
- **`writeAnswer()`** writes the state, only when it wins over the stored one (else `not-waiting`),
  the demoted entry in the card's place, and a planned start, in one transaction: the entry one
  millisecond after the card, marked read (`writeEntry()`). At the store's limit the card is erased
  first, so the entry takes its row; with the category off or the budget used up, the card is
  erased and no entry is written. The answer counts either way.
- **The view** (`readCard()`): the shown generation, `isWaiting` for a live card that counts
  (`isCardGone()`) and that no stored state covers, `answer` and `until` from `getAnswer()` of `commit.ts` and only for the
  generation's own occurrence, `isHeld` from `isCardHeld()` (true for every entry, since the
  service vouches for live cards alone), and from the definition `snooze`,
  `asksForReschedule`, `isEntryDate`, `start` and `notifyBefore`, left out without one. `null` where the view
  shows no card of a reminder.
- **The prompt** (`readCardPrompt()`): the generation that the view shows, read for the client
  before a Snooze of _Custom_ and before every Dismiss: the fields that `describePrompts()` gives
  `readCard()` too (`snooze`, `asksForReschedule`, `isEntryDate`), then `start` and `end`
  (`formatReminderEnd()`) of the definition, each left out without one. The defaults where the
  view shows no card of a reminder.
- **The checks of new dates** (`planStart()`): the reminder's own dates, the end compared by
  `isSameTimes()`, are a plain Dismiss. Otherwise `date-passed` unless the anchor of the edge that
  moves is after now, as `getAnchorOffset()` of the schedule places it: the start (at the all-day
  time for a date alone), or the end when the request keeps the start, at the all-day time of the
  last day for whole days. So the end of an event that has started can move later.
- **The state of a task** (`markCard()`): a request of the client alone, which carries the plan of a
  state and all that it was made from (`readMarkRequest()` checks its form). One transaction
  (`writeWhole()`) dismisses the card and the other cards that the state answers
  (`isCoveredByAnswer()`), then writes the labels in the order given (`writeLabels()`).
  - `takesState()` decides which card takes one: a live card of the longhand of a class with
    `hasMarkAction`, whose occurrence counts, that no stored answer covers and that a Dismiss now
    would win. `describeMark()` gives the client the day of the reminder zone, the other cards of
    this kind, and when the date notifies again while the task is open (`readNextNotice()`).
  - `readNextNotice()` asks each notification time of the due date about the date of the card
    (`findNextOccurrence()` after the dates before it), as it will be once the answer ends a closing
    (`withPauseEndedAt()`). What waits, or is snoozed, for an earlier date does not matter: this
    date replaces it. A snooze of the date counts until a later date takes its place. A time whose
    card waits is left out, also one ahead of this clock: the state dismisses that card.
  - A new due date is a move when the changes leave the task open. A state that closes the task
    comes with the last date of its rule (`planLastDate()` of `TaskRecurrence.tsx`), also when the
    task has the state already: a closing covers the first date of a series at each of its
    notification times, but not every date after the day on which the task was closed.
  - `isUpToDate()` compares the request with these again: what each state means
    (`describeTaskState()`), the other cards, every label of `TASK_PLAN_LABELS` that reaches the
    task, field by field in the order of the walk, and, where the plan relies on them, the day and
    the next notification. A new input of the planner belongs in the request and in this
    comparison, or a plan from old data is written.
  - `undo` has the labels of the task after the writes, the rows that they changed and the IDs of
    those that they added. `undoMark()` refuses it once a label of the plan differs, gives each row
    its value, position and reach back under its own ID (`restoreTaskLabels()`), and touches no
    state label of an answer.
- **A press** (`answerPress()`): the backend handler of the cards of both classes, which
  `initReminders()` registers for each name of `REMINDER_HANDLERS` with
  `registerActionHandler()`. A backend core channel that presses _Snooze_ or _Dismiss_
  (`invokeBackendAction()`) reaches it, with `input.duration` or `input.start` as text and the
  actor of the channel as `source`. `answered` becomes `handled`, `not-waiting` becomes `stale`,
  and `not-found` stays; another action, `mark` included since only a window plans a state, or an
  input that is no text, is `invalid-input`. No backend port presses a reminder's button yet: ETAPI
  answers through its own routes, and a window runs its own handler ("The client", below).
- **The plan of a new start** (`planNewStart()`), refused as `date-unwritable` unless all three
  hold:
  - for a calendar entry, no write of `planEventDateWrites()` (with `skipsUnchanged`) names a grant
    label or a service label; a shorthand writes only its own label, the one of
    `shorthandAttributeId`, with `replaceShorthandDates()`;
  - the planned labels give back the dates of `moveDates()` (the end given, else the one that
    `moveEventDates()` moved), as `checkEventDates()` reads them; `replaceShorthandDates()` adds
    an arrow for an end that a shorthand lacked;
  - the note's reminders, read again over the planned labels (`applyPlannedWrites()`, then
    `readRemindersFrom()` of `definitions.ts`), have no fault that the note lacks now, and
    `keepsReminders()` holds: every definition of the moved source has one after the move with
    the same edge and lead time at the new start (`isMovedWhole()`), and every key that another
    source owns keeps that owner (`keepsOwners()`). The count alone would miss a move that takes
    a key and brings another back, and the first condition refuses a new date that takes the end
    from the event.

  `applyPlannedWrites()` models `writeLabels()` of `label_writes.ts`, with which `writeNewStart()`
  and `markCard()` write, one write after the other: a value on the first owned label of its name,
  in the order of `byPositionAndId()`, or on a new label after the note's own ones, `null` removing
  the owned labels of the name. Keep the two in step.
- **Which reminders take a new date** (`asksForReschedule()`): those with `askForReschedule`, no
  recurrence, and scheduled last in their source (`isScheduledLast()`). A source of one edge
  offers it on every card. Of a source with both edges, only the definition due last does: the
  definitions of its `shorthandAttributeId` ordered by `getDueTime()` of the occurrence, then
  `end` after `start`, then the key as text. Every other card of such a source has
  `asksForReschedule` false, and a Dismiss with `start` is
  `no-reschedule`. The rule reads labels, no state, so every instance names the same definition;
  a snooze does not move the prompt. For a calendar entry, only one whose dates are its own
  (`hasSharedDates()`) takes a new date: no `template` or `inherit` relation names the note, and a note with a child owns no inheritable
  label under a name of `listEventDateWriteNames()`, read over the note's walk, since a
  `#calendar:` label can reach it from an ancestor. A move writes the answered note alone; the
  rule keeps other notes' dates, and refuses some notes whose children own their dates.
- **The cleanup**: the states and marks of the keys that the move replaces, the keys of the
  note's reminders that the read of the planned labels no longer gives. A calendar entry replaces
  every longhand key, a shorthand its own; the reminder's own start replaces none.
- Answers do not count against the service's pace. The service hears them as any change: the
  state's save marks the note, and the new entry reaches it through `subscribeToChanges()`.

## The card

`payload.ts`, `buildLiveCard()`:

| Field | Value |
| --- | --- |
| `id`, `raisedAt`, `tag`, `noteId` | the notification ID, the due time, the tag, the note |
| `title` | `<group>: <note title>` (`reminders.group-title`) with a `#notificationGroup`; none without one, so the card shows the note's current title |
| `description` | the text of the description label of the class or the shorthand's text after `|`, else the default text. For a due date, the default text and then the description (`leadsWithDate`). For a source that also notifies about the end (`hasEndNotification`), the default text, a line break and the description, so the two cards of one event read apart |
| `category`, `type`, `attentionLevel` | `reminder`, `persistent`, the definition's `priority` (`medium` by default) |
| `handler`, `actions` | the handler of the class (`class_behavior.ts`); `snooze` (`bx bx-alarm-snooze`), `dismiss` (`bx bx-check`), and for the longhand of `due` (`isLonghand`) `mark` (`bx bx-checkbox-checked`) as the last one, so the places of the others stay |

- **The default text** (`getDefaultText()`, `reminders.*` of `server.json`): `default-text`,
  "Scheduled for <start>.", for the start of a source without an end notification (`due-text`, "Due
  on <start>.", for a due date: `texts` of `class_behavior.ts`); `starts-at` or
  `starts-on` (a start without a time) for the start of one with it; `ends-at` or `ends-on` for
  the end, the last day for an event without times. It names the time of the event, not that of
  the notification. `toLiveCard()` fills the fields of a `LiveCard` that come from a definition
  (`edge`, `hasEndNotification`, `priority`) for both callers, `buildCard()` of `commit.ts`
  and `describeReturn()` of `answers.ts`.
- **A protected note's card**: the public title is the group alone (none without a group), the
  public description the default text; `protectedTitle` (the group with the title, while the
  title can be read) and `protectedDescription` hold the rest. The labels themselves stay
  readable, so the group and the date reach channels that send public text.
- Text from labels is cleaned (`cleanText()`, `cleanLine()`): the description up to 500
  characters, keeping its line feeds; the group up to 100 and the title up to 200, on one line.
- The default text writes the occurrence as the wall clock shows it, in `formattingLocale` (else
  `locale`, else English). A whole day's end shows as the day before the next midnight, and only
  when that is another day.
- The text is written by the instance that raises, in its language, from the server catalogue
  (`reminders.*` of `server.json`).
- **The priority** is not in the key: a card that waits keeps the level that it was raised with,
  and the labels count for the next raise (the next occurrence, a return from a snooze or after a
  withdrawal).
- **Entries** (`buildEntry()`): `standard`, `low`, no buttons, the card's title; "Dismissed",
  "Snoozed until <time in the reminder zone>" or "This reminder changed".

## The client

| Module | Does |
| --- | --- |
| `components/app_startup.ts` | `registerReminderHandler()`: registers a small handler for each name of `REMINDER_HANDLERS` in every window before the store starts, which imports `reminder_actions.ts` at the first press. `checkReminderZone()`: loads `services/reminders.ts` only when no zone is set |
| `services/reminders.ts` | `ensureReminderZone()`: on a writable database with an empty zone, writes the browser's zone (`Intl.DateTimeFormat().resolvedOptions().timeZone`). With a sync server it first waits for `sync-finished` (60 seconds at most) and reads the options again, so a new device takes the zone that the others have. `getReminderStatus(noteId)`: the status of `POST /api/reminders/status` with the tooltip of the tree's icon in the words of its class (`NoteReminderStatus`), one request for the notes asked in one task, `null` for a note left out; rejects when the request fails |
| `widgets/note_tree.ts`, `fancytree_note_tree.ts`, `preact_note_tree.tsx` | The reminder icon (`.reminder-indicator`, `bx-alarm`) after the title of a note that the flag of a class (`#reminder`, `#due`) reaches and that has a status, with the class of its status (`reminder-scheduled` green, `reminder-due` red, `reminder-snoozed` yellow, `reminder-dismissed` gray: the `--tree-reminder-*-color` variables of `style.css`, over the admonition accents, which the dots of the list use too). `addReminderIndicator()` adds the icon in the render of the row, never after it, since a later insertion into the tree costs a restyle of its own; until its read answers, the icon shows the last status read for the note (the widget's `reminderStatuses`), or stays hidden (`reminder-pending`). A due icon is a gray glyph under a red copy (`::after`, in the same grid cell) whose `opacity` pulses (`tree-reminder-due-pulse`), so that the compositor runs the pulse: a pulse of `color` restyles every due icon on every frame, out of view too. It stays red under `motion-disabled` (the motion option and e-ink mode) and `prefers-reduced-motion`. The tooltip is that of `NoteReminderStatus`. No timer reads a status again: the reminder service sends `reminder-status-changed` with the notes whose reminder came due (its due time or the end of its snooze, raised or not) or whose cards a read wrote, one message per slice, and `ws.ts` triggers the app event `reminderStatusChanged` with them, and with `noteIds: null` after a reconnect, which loses the messages sent meanwhile; `reminderStatusChangedEvent()` reads the status of their icons again in place (`readReminderStatus()`), or of every note with such a flag for `null`, and renders a title again only where it has no icon. An answer changes the status through its `#reminder:state` label, and the read after it sends nothing. A failed read leaves the icon as it is, and a read without a status removes it. A changed grant label (`isReminderGrantLabel()`), or any label of a note with a reminder, updates the node (its subtree when inheritable); a change of `reminderTimeZone` or `reminderAllDayTime` reads the reminder icons again. The mobile navigator shows no icon. The experimental note tree (`preact_note_tree.tsx`) draws the same icon with `ReminderSign`, which stays out of the page until a status is known, and reads it again with each change of the node's `version` |
| `services/reminder_classes.ts` | `REMINDER_CLASS_CAPTIONS`: the words of each class, for the dialogs, the rows, the badges, the tree's tooltip and the chat |
| `services/reminder_actions.ts` | `handleReminderAction()`: the snooze picker and its _Custom_ dialog, the reschedule dialog and the requests; `answerReminderCard()` and `markReminderCard()`, the same answers for a menu |
| `services/reminder_mark.ts` | `markTask()`: _Mark as..._ (below). `markReminderCard()` imports it at the press, since it imports the planner of the Task List |
| `services/reminder_cards.ts` | `DUE_CARD_HOOK`: the status line of the card of a due date (below) |
| `services/notification_presses.ts` | `runPress()`: a click opens the note of a reminder card itself, and the handler gets the buttons alone |
| `services/notifications.ts`, `notification_core_channels.ts`, `widgets/notifications/panel_channel.ts`, `notification_alerts.ts` | the summary: its request, the message offered to every core channel as an alert, the panel's turn, the toast |
| `widgets/type_widgets/options/notifications.tsx` | `ReminderSettings`: the _Reminders_ card of the _Notifications_ options |
| `widgets/collections/reminder_model.ts` | The longhand model of the event popup, of the form of a new event and of the reminder defaults of a collection: the labels read through the walk (`toWalkNote()`), the plans of a draft, `writeReminderLabels()` and the queued `writeReminderDefaults()` |
| `widgets/collections/calendar/ReminderEditor.tsx`, `widgets/react/ReminderFields.tsx` | The reminder row of the event popup and of the form of a new event (below); the list of lead times, `ReminderDurationInput` (the duration field of a custom time or snooze) and the priorities, shared with the defaults card and the reminders dialog; `useReminderDraft()`, the draft and its writes, shared with the defaults card; `ReminderFlagSections`, the rows of the two flags in the defaults card and the reminders dialog. `api.ts` writes the row's plans with `writeEventReminder()` and `newEvent()` |
| `widgets/react/ReminderDefaultOptions.tsx` | The _Reminder defaults_ card of a collection's properties dialog (below) |
| `widgets/dialogs/reminders/` | The reminders dialog of _Set reminder..._ (below): `reminder_items.ts` (the items, the form draft, its faults and writes), the list, the form, the shell; `reschedule_dialog.tsx`, the reschedule dialog of a Dismiss; and `snooze_dialog.tsx`, the snooze dialog of _Custom_ |
| `entities/fattribute.ts`, `widgets/attribute_widgets/attr_help.ts`, `widgets/layout/ActiveContentBadges.tsx` | hidden service labels; a help entry for each grant and service label (`REMINDERS_HELP_PAGE`; the alias shows the text of `reminder:notifyBeforeStart`); the switch that leaves grant labels alone |

- **Two modules, for the start.** `services/reminders.ts` loads at start when no zone is set or
  when the tree renders a note that a `#reminder` label reaches (a dynamic import), and
  `reminder_actions.ts` imports `dialog.ts` through `notification_presses.ts`, which the desktop's
  start does not load. The startup
  allowlists of `measure-startup-requests` have an optional line for `services/reminders.ts`, and
  the desktop one for `/api/reminders/status`. A new import into either from a module that loads at
  start shows in `pnpm dev:check-startup`.
- **The handler never sees the default click.** `runPress()` of `notification_presses.ts` opens a
  click on a reminder card or toast through `openNotification()` itself, also with the handler
  registered, which marks the generation read and answers nothing, and returns the outcome
  `opened`, as for a card without a handler. Only the buttons reach `handleReminderAction()`.
- **Snooze**: the item picker, `pickItemForAction()` of `notification_presses.ts` with the
  press's `actionButton` and `isSearchable: false`: a dropdown below the button of a card in the
  notification panel on a desktop layout, else the dialog of `dialog.pickSingleItem()`, which
  closes the open popups ([action handlers](../../working-with-notifications/references/action-handlers.md)). It offers
  the items of `getSnoozeChoices()`: 5, 10, 15 and 30 minutes, 1, 2 and 4 hours, _Tomorrow_ and
  _Next week_, each keyed by the duration that `POST` snooze sends (`1d` and `7d` end at the same time
  of day, since `getSnoozeEnd()` adds days on the wall clock), then _Custom_. A preset sends no
  `GET`, so the reminder's `snooze` does not count for it. _Custom_ is the snooze
  dialog (`snooze_dialog.tsx`, `showSnoozeReminderDialog`, `SnoozeDialogOptions`): `GET` the
  prompt info, then the dialog, which starts from the offered delay and reports a duration or
  `null`; then `POST` snooze. The dialog holds a number and a unit (`PickedDuration` of
  `react/DurationPicker.tsx`): `DurationInput` on desktop, whose picker opens with the dialog, as
  the dialog focuses its number, and `DurationPicker` itself on mobile, a bottom sheet on a phone.
  `toPickedDuration()` shows the offered delay in the largest unit that it
  fills exactly, else as the nearest amount of the first unit whose range is long enough (`90m`
  is 2 hours). `toSnoozeDuration()` writes `m`, `h` or `d`; months go as the days from today on the
  clock of the reminder zone (`getWallClockNow()`) to the same day of the month (`addMonths()`,
  both in commons `local_time.ts`), since durations have no month. The modal is at z-index 1100,
  under the popover of the field, and closes the open popups as the reschedule dialog does.
- **Dismiss**: `GET` the prompt info; without `asksForReschedule` (or a `start`), `POST` dismiss.
  Otherwise the reschedule dialog opens (`showRescheduleReminderDialog`,
  `RescheduleDialogOptions`) with nothing answered yet, and the handler waits until it closes
  (`onClosed`). It has the modal props of the reminders dialog (`REMINDER_MODAL_PROPS`) and closes
  the open popups (`closeOpenPopups()`), since the bell's panel lies above its z-index. Its first
  card holds the switch _Renew the schedule for this reminder_ (`isRenewed`, on at each open);
  under it, while the switch is on, the form of the reminders dialog with `isDatesOnly`, which
  unmounts while it is off (its date fields report their checks again when it mounts). The end
  field starts empty, its placeholder the end moved with the start (`getMovedEnd()`, the server's
  `moveEventDates()`), and `toRescheduleDates()` sends an `end` only for an end that the field
  has. Save calls `onSave()`, one `POST` dismiss: with the dates while the switch is on, else with
  `null`, as also for the offered dates sent unchanged (`getNewDates()`). `onSave` answers whether
  the dialog closes: `date-passed` and `date-unwritable` show a toast and keep it open, any other
  refusal shows its toast and closes it. Closing the dialog answers nothing, so the card stays
  live. A second open closes the first one.
- **Mark as...** (`markTask()`): `GET` the prompt with `raisedAt`, wait for the changes that froca
  lacks (2 seconds at most), then plan every state that the task can take with `planTaskState()`,
  whose `round` has the occurrence of the card and the day of the prompt. The picker opens after a
  request, so only the last press opens one (`lastPress` of `reminder_actions.ts`): a press on
  another card or a Snooze takes its place, and so does a Dismiss of the same card. The card takes
  no other press while its choices load or its answer is sent.
  - The item picker (`pickItemForAction()`) has a row per state of `listTaskStates()`, with the
    colors of its checkbox, a check on the current one, and what it does as its `detail`, a line per
    fact: the date that it completes or skips, the next date, the end of the series, when the date
    notifies again, and the other dates whose cards it dismisses. Its `notice` counts the
    notifications of the date, names the reminder zone where the clock of the device differs at
    a time of the items, and says that the choices changed after a `stale`. The `description`, which
    a dropdown hides, has the zone beside its own time where the notice names none.
  - `stale` loads the task again, since a window without live updates still has its old labels,
    and opens the picker with the new choices. Where the new offer was made from the same labels
    and states and the same `mark` of the prompt (`isSameOffer()`), core would refuse it again: the
    reload brings no removal of a label and no new definition of a state. Then, and after a later
    press, a message shows instead, so that no pick is lost without a word.
  - `internal`, as after a lost connection, asks the prompt again: a card that still takes a state
    was not answered (`reportLostAnswer()`). A card that takes no state, or that this window has in
    a newer generation, shows `reminders.mark_gone` with _Open task_. A window that lacks the card
    trusts the prompt.
  - A move shows the toast of the Task List (`showTaskMove()`) with _Undo_. `onUndone` lets the
    _Reminders_ page read its list again.
  - Every text of a date goes through `formatDateWithWeekday(date, today)` with the day of the
    prompt, never with the clock of the device.
  - The plan reads the first label of a name in the order of the walk, as the card does, and the
    Task List the first one that froca has, as its row does (`toPlanLabels()`). In both,
    `#taskSeries` names the dates in the order of the walk (`walked`), and the task's own reminder
    is the first shorthand by position, as in the row (`findShorthand()` of `TaskReminder.tsx`).
- **The status line** (`DUE_CARD_HOOK`): a render hook on the handler of the class `due`, live only,
  that `NotificationPanel.tsx` registers when it loads. It reads the occurrence from the tag and the
  zone from the option, so it needs no request, and writes "Due in 3 days (<date>)", "Due now
  (<date>)" or "2 hours overdue (since <date>)" in place of the stored date; its class colors that
  line alone. The date is the occurrence on the wall clock of the zone, written by
  `formatShortDate()` with the `Intl` options of `getFormatter()` of `payload.ts`. The hook drops
  the first line of a stored text alone (`readTextBelowDate()`), which is the date by
  `leadsWithDate`: the card of a note that was protected after the raise has the hint of a hidden
  private text there, and keeps it. `describeDeadline()` is pure: a deadline with a time counts from the instant of `toInstant()`, one
  without a time counts days of the calendar, both round down, and months are those of the
  calendar. The panel draws at each whole minute of the clock (`useMinuteTick()`), and a card gives
  its hooks a time that is not before its `raisedAt`.
- **Refusals**: the requests are silent (`postWithSilentErrors()`, silent `GET`), and the handler
  shows its own toast from `REFUSAL_MESSAGES` (`reminders.*` of the client catalogue), once.
- **The reminder row of the event popup** edits the longhand of a calendar entry: _Remind_ and
  _Remind at end_ with a lead time each (a preset, or a custom one in the duration field on a
  line of its own, _Remind before_), and a ⋮ menu with _Request reschedule_
  (`askForReschedule`) and _Priority_, which is disabled while both switches are off. It stands
  with the dates, above the note's content. `reminder_model.ts` reads the labels through
  the walk, as core reads the longhand, and plans the writes of a draft on the note's own labels:
  the flag comes last when the longhand turns on, and both switches off remove the longhand as
  `removeLonghand()` does, the flag first. A lead time from another note, or one of several, is
  locked, since only an `off` can change it; the switch then adds or removes an `off` of the
  note's own. The row writes through the attribute routes as the user, with no route of its own.
- **The row of a task** (`TaskDueNotificationField` of `collections/tasks/TaskDueDate.tsx`) is the
  same `ReminderEditor` with `reminderClass="due"`: _Notify when due_ alone, without the end and the
  progress. The tooltip of the row's icon names its only switch, so no label stands beside it
  (`hasLabel` of `EdgeField`). It shows only for a task with a due date, and is keyed by the note, so
  that an edit that waits is written into the task that it was made on.
- **The form of a new event** (`GhostPopover.tsx`) has the same row, `NewEventReminderEditor`.
  It reads the labels that will reach the note through a walk over a note that does not exist
  yet, with the calendar as its parent and a `template` relation to the chosen template
  (`readNewEventReminderLabels()`), so a calendar's inheritable `#reminder` shows. The form
  hands over a draft only once the row is changed. `newEvent()` creates the note, reads the draft
  against the labels that the note got (`readNewEventReminder()`) and writes it
  (`writeEventReminder()`). When that request fails, the event stays without the reminder, and
  `server` shows the error. A `child:` label that the calendar copies at creation is not in that
  walk.
- **The _Remind for_ switches** of a calendar's settings menu (`CALENDAR_REMINDER_GROUP` in
  `note_bars/collection-properties-config.tsx`, `toggle` properties of `NotePropertyMenu.tsx` in a
  `group`) give every event the longhand through inheritable labels of the calendar note.
  `readReminderDefaultLabels()` walks a new child of the calendar, with the calendar's inheritable
  labels as owned, and `planReminderDefaultWrites()` plans the switched edge through
  `planLonghand()`, as `planReminderWrites()` does, so the labels are the popup's: the flag, `on`
  for the end, `off` for the start while only the end is on. The start keeps its lead time while it
  is off (`planStartLeadTime()`): beside its `off` while only the end is on, and alone once both are
  off, where it reaches the events that turn on their own `#reminder`. The `off` goes in before a
  new lead time, and the flag goes before the `off`, so the start never reads on in between. The end
  keeps no lead time, since core reads every `reminder:notifyBeforeEnd` that reaches an event as a
  notification. Both off removes the calendar's own flags, the start's `off` and the end's notice
  labels, keeps its other parameters, and adds `#reminder=off` where a flag of an ancestor still
  reaches. `writeReminderDefaults()` writes as inheritable and queues each call behind the last,
  which plans from the labels that it left. An `off` from another note disables a switch, and a
  search note gets no group, since its results inherit nothing from it. _Notify when tasks are due_
  of a task list is the same toggle (`reminderDefaultToggle("due", "start", ...)`), and is on in a
  new list. The properties dialog leaves the group out, since its _Reminder defaults_ card has the
  same switches.
- **The _Reminder defaults_ card** (`ReminderDefaultOptions`, after _General_ in the calendar's
  properties dialog, and meant for any collection) edits the same inheritable labels: the two
  switches with a _Notify_ time each (the popup's list, with the field of a custom time after it
  rather than on a line of their own; the start's always, the end's only while it is on),
  `#notificationGroup` as _Notification title prefix_, _Priority_, the two flags, and
  `#reminder:snooze` (_Default_, a preset, or a custom duration). `ReminderDurationInput` reports
  every step of an edit, so the card and the event popup write a label only once the edit has rested
  for half a second, or when they close (`applyAtRest()` of `useReminderDraft()`). It takes a change
  of the draft, not a draft, so that the write keeps what changed elsewhere since the step. Of the
  changes made while a write runs, `apply()` writes only the last. The form of a new event takes
  each step at once, since the event can be created at any time.
  `readReminderDefaults()` adds the group and the snooze to `readEventReminder()`.
  `toReminderDefaultsDraft()` reads the start's lead time and the other values from the labels,
  which keep them while the switches are off, and remembers the end's lead time, which the labels
  drop, as the popup does. To clear a group or a snooze that the note inherits, the plan writes
  an empty label of its own, which core reads as none. A search note shows no card.
- **The reminders dialog** (`showReminderDialog { noteId }`, from the tree's context menu, the note
  menu and the link context menu) lists the longhand of each class and the note's own shorthand
  labels, edits one in a form or adds a shorthand. The form of a new one begins with the choice of
  its class (`switchDraftClass()` keeps a start that the user changed), and has no field for a part
  that the class lacks. A shorthand is rebuilt with `formatReminderShorthand()` from the draft plus
  its kept `snooze` and `anchorId` (the anchor is in the key) and written into its own label by ID;
  a value that does not read, or with an unsupported rule, has no draft and can only be deleted. The
  longhand writes the event's dates and rule where they changed, then plans its labels with
  `planReminderWrites(..., isKeptOff)` and `planDescriptionWrites()`: both notifications off keep
  the longhand as an `off` of the note's own. _Expired_ and the next occurrence are computed on the
  client in the wall clock of the reminder zone (`getWallClockNow()`); _Dismissed_, _Snoozed_ and
  _Task closed_ come from `GET .../answers`, asked again at `reminderStatusChanged`. The modal is
  `stackable` at z-index 1100, over the quick edit popup and under the panels of dropdowns. The list
  and the form are pages of `SlidePages` (`inFlow`); the last form shown stays in a ref, so that it
  is drawn while it slides out after `setForm(null)`. The priority and the two flags are in a second
  card, under the _More options_ row (`ExpandableCardSection` of `Card.tsx`), which starts
  collapsed. The description comes last, in no card. A custom time of _Notify at start_ or _Notify
  at end_ is `ReminderDurationInput` of `ReminderFields.tsx`: the duration field (`DurationInput`)
  in minutes, hours or days, which a lead time has instead of months, up to the limit of the edge
  (`maxAmounts`). The number box takes any amount up to that limit, such as `90m` or `45d`, while
  the picker, the only way to edit the field on mobile, stops at 60 minutes, 24 hours and 31 days.
  The field keeps the unit picked, so 60 minutes stay minutes. The event popup and the _Reminder
  defaults_ card use the same field. Its range starts at 1 minute, so _Custom_ picked for the time
  of the event itself writes `1m` (`getCustomLeadTime()`).
- **The settings card**: the zone from `Intl.supportedValuesOf("timeZone")` with `UTC` and the
  stored value added; a warning while the zone is empty or unknown to the browser; the all-day
  time, checked as `HH:mm`; a help button to the _Reminders_ page.
- **The summary**: after the first load of the store and after the reload of each reconnect, the
  client posts `reminders/summary`; the backend counts the waiting cards that are not `low`
  (`findUnannounced()` of `summary.ts`), offers the summary to its own core channels, and sends
  `reminder-summary` to every window with what they claimed (`claimed`). Each window's host offers
  the message to its core channels as an alert of kind `summary`, keyed by its `id`, one turn each
  by `alertRank` (`offerAlert()` of `notification_core_channels.ts`), as it offers the alert of a
  notification; a window of the desktop application starts from `claimed`, and a second offer
  (`isReoffer`) after a release shows the toast without the ring. The panel's turn
  (`panel_channel.ts`) shows one persistent toast
  (id `reminder-summary`, which a later summary replaces) unless the device is silent or an
  earlier channel showed it, and rings the bell while the sound is on; one tab of the browser
  profile claims the ring through `AlertClaims`. `subscribeToReconnect()` fires only over a
  WebSocket, so the desktop app and standalone ask once per load.
