# Testing reminders

Run the narrowest suite that covers the change. Core specs run under **both** runners, against
node with `better-sqlite3` and against sqlite-wasm in a scope shaped like standalone's worker:

```bash
pnpm --filter commons test reminders/
pnpm --filter server test services/reminders/
pnpm --filter standalone test services/reminders/
pnpm --filter client test calendar/ reminder
```

A pattern is a substring of the spec paths: `services/reminders/` runs the whole folder, the
scenarios and the sends among them, which take minutes; name one file while you work.

Every new or changed file of commons, core and the client's `services/` stays at 100% coverage on
both core runners (`analyzing-coverage` skill). Write each spec before its fix, run it red, then
green, and check every assertion of the red run (CLAUDE.md, "See the spec fail").

## Where the specs are

| Spec | Covers |
| --- | --- |
| commons `reminders/tags`, `zone` | The tag forms with fixed expected values, a part of the sync protocol; gaps, repeated hours, a skipped day |
| commons `reminders/durations`, `shorthand`, `recurrence_rules`, `event_dates`, `label_order`, `local_time` | The grammars with each fault and its position; the bounds; the end rules on the shared fixtures; the walk under every order of input, cycles against a plain iteration, the group limits |
| commons `builtin_attributes.spec.ts` | The entries of the grant labels of every class (the alias among them) and of the three service labels, the two lists, the predicates with `child:` and capitals |
| commons `reminders/classes`, `reminders/series_identity`, `task_states` | The table and its lookups; the label of a series that moves; the closed states, whatever the order of the definitions |
| core `class_behavior`, `closings`, `schedule_pauses`, `state_change` | The callback; the records and their form; the dates that a closing covers, with a model over random closings; the records of every way to open a task, against an observer that asks after each write ([classes.md](classes.md)) |
| core `task_scenarios.spec.ts` | Tasks on one and two databases: a repeating due date through its closings, a completion in the Task List with its undo, a closing on another device, a definition that arrives in parts, and the choice of a state on two devices |
| core `answers_mark`, `mark_request` | `markCard()` and `undoMark()`: which cards take a state, every difference that makes a request `stale`, the cards that a state answers, a write that fails half way, the labels after an _Undo_; each field of the two bodies |
| core `api_classes.spec.ts`, `search/expressions/due_date_comparison.spec.ts` | The methods of scripts for the class `due`, and the reminders of closed tasks in their results; `note.isDueOn()` |
| core `identity`, `state`, `activation`, `marks` | Fixed expected values: the sync protocol ([contracts.md](contracts.md)) |
| core `schedule` | The rules, each under two zones; series stepped from wake to wake |
| core `label_walk`, `definitions`, `payload` | The order under two orders of loading; skip rules; both syntaxes; `effectiveSince` by each kind of row; faults; each card field |
| core `decide`, `commit`, `limits`, `candidates`, `service`, `summary` | Every row of the commit's table; slots, parking, the pace; what a row marks; the timer, the check, start and wake; announcements across a restart |
| core `sync_wait`, `local_records`, `index` | Both rows of a change; the pull set, the push holds, the list and its versions; the records; the hooks |
| core `answers`, `limits` | The lookup by the view's rule and the coverage for a program; the outcomes, with "the four tables unchanged" (`tableState()`) after every refusal; the view and the answer it shows in both orders; a new date: the three checks of the plan, the unchanged start, the cleanup, shared dates, the same rows as the client's two steps; the cap of programs and the producer's budget; `applyPlannedWrites()`; `AnswerBudget`; a press through `answerPress()`, as the actor of the port |
| commons `event_dates.spec.ts` | `listEventDateWriteNames()` against every name that `planEventDateWrites()` writes for the fixtures |
| core `sync.spec.ts` (in `services/reminders/`) | Merges and records between this version and an older one |
| core `scenarios.spec.ts` | The cases of design 8.3 on several databases, numbered in each test's name |
| core `sends.spec.ts` | One database with the real forwarder and a spec channel: what is held, what goes out, a pull in pages |
| core `benchmark.spec.ts` | Skipped by default (below) |
| core `search/services/date_range.spec.ts` | The range of every form of a value and its faults, on a fixed clock and on one with a change of time; the keywords against `resolveConstantOperand()` |
| core `search/services/search_functions.spec.ts` | The table of functions against `SEARCH_NOTE_PATH.functions`; the values read from the lexer's tokens (`readFunctionArguments()`); the detector `usesSearchFunction()` on every kind of path, value and sort key; each refusal of a call with its text |
| core `reminders/api.spec.ts`, `api_query.spec.ts` | The methods of scripts: each field code, the builder against its read-back (a spy on `formatReminderShorthand()`), rewrite or add by key, the limits, `shared-labels` and `calendar-labels` with "the tables unchanged", the object of each end, both removals, a failure injected into a write; the query on in-memory notes, with the rows of the search plan's appendix B against the search; `createEventReminder()` with each step of its plan, the program context (`date-passed` by the service's schedule, `onlyIfNew`, `updates`) and the entry variants |
| core `llm/tools/reminder_tools.spec.ts` | The nine AI tools through `toToolSet()`, as the chat runs them: each refusal with its sentence and the tables unchanged, excluded and protected notes, the cap of programs shared with ETAPI, an error that is no refusal thrown and rolled back |
| server `spec/etapi/reminders.spec.ts` | `GET /etapi/reminders` against the primitive, its codes, a token without flags |
| core `search/expressions/reminder_comparison.spec.ts` | Which notes the search finds, each against a read of every note without the candidates; the combinations with the rest of the search; every refusal through `findResultsWithQuery()`, `searchNotes()` and `validateSearchQuery()`; one state per query |
| core `schedule.spec.ts` (`matchesRange`), `candidates.spec.ts`, commons `recurrence_rules.spec.ts` (`isSurelyWithinCount`), core `definitions.spec.ts` (`LastOccurrenceMemo`) | The cases of a match, with the reads of the end of a counted rule; the reach of the candidates; the bound against the stepped occurrences; the memo and the getter |
| core `search/docs_examples.spec.ts` (_Search by reminder date_), server `spec/etapi/search.spec.ts` | Every example of the User Guide's search page; a query in error through ETAPI |
| core `battribute.spec.ts`, `sync_update.spec.ts`, `routes/api/reminders.spec.ts`, `routes/api/sync.spec.ts`, `sync.spec.ts`, `notifications/service.spec.ts`, `channels/forwarder.spec.ts`, `options_init.spec.ts`, `sql_init_resetup.spec.ts` | The backstop and records; the merges with carried and stored dates; the route codes through `CoreApiTester`; the list and the completion; the gate and the shares; the device records |
| core specs of the guarded writers | `routes/api/attributes`, `board`, `services/attributes`, `notes`, `bulk_actions`, `import/utils`, `import/zip`, `export/zip`, `llm/tools/attribute_tools`, `share/shaca/shaca_loader` |
| server `spec/etapi/create-entities`, `patch-attribute`, `delete-entities`, `permissions`, `import-zip`; `src/routes/api/sender.spec.ts`; `anonymization.spec.ts` | The flag and the reserved names |
| server `spec/etapi/notifications-reminders.spec.ts` | The three ETAPI routes of the answers: the reach, the bodies, the codes, the flags, the database, the cap, the long poll, A23's refusals |
| client `services/reminders.spec.ts`, `reminder_actions.spec.ts`, `components/app_startup.spec.ts`, `options/notifications.spec.tsx`, `notifications.spec.ts`, `notification_alerts.spec.ts` | The zone check, the prompts and codes, the card, the summary |
| client `services/reminder_mark.spec.ts`, `services/reminder_cards.spec.ts`, `collections/tasks/TaskState.spec.tsx`, `TaskRecurrence.spec.tsx` | The choices and their lines, the request of each, `stale`, a lost answer, the _Undo_; the status line at each boundary, on both sides of a change of the clock; the planner of a state, for the list and for a card |
| client `fattribute.spec.ts`, `attribute_detail.spec.tsx`, `ActiveContentBadges.spec.tsx`, the calendar's specs, `recurrence_reference.spec.ts` | Hidden labels, help entries, the switch; the calendar over the shared rules; the occurrences against `rrule` |
| core `status.spec.ts`, `reminder_index.spec.ts`, `list.spec.ts`; client `services/reminder_list.spec.ts`, `type_widgets/reminder_list/*.spec.ts(x)` | The list of reminders ([list.md](list.md)) |
| client `notification_presses.spec.ts`, `notification_core_channels.spec.ts`, `llm_chat/ReminderToolViews.spec.tsx` | A click on a reminder card opens its note, and the handler gets the buttons alone; the summary offered to the core channels; the chat's views of the nine AI tools |

## Unit fixtures

- `src/test/reminder_fixtures.ts`: Becca entities in memory with the dates a spec gives
  (`resetTree()`, `makeNote()`, `makeBranch()`, `makeLabel()`, `makeRelation()`), under a root, so
  no note is hidden completely. Nothing is written to the database.
- `src/test/reminder_cards.ts`: notes with a `#reminder`, written to the test database at a time
  a spec gives (`createReminderNote()`), and their cards, raised through `commitReminder()` as the
  service does (`raiseReminderCards()`), under a faked `Date`, and the cards of a note
  (`getReminderGenerations()`). The answers spec and the ETAPI spec (`raiseReminderCard()` of
  `spec/etapi/notification_utils.ts`) use them. A spec that answers as a program empties the cap
  of programs first with `clearProgramAnswers()`.
- `src/test/notification_fixtures.ts`: `clearTables()` and `deleteReminderNotes()` for the
  `beforeEach` of a spec that writes, `fillNotificationStore()` to fill the store, `codeOf()` for
  the code that a call throws, and `failOnCall()` to make one call of a method throw.
- An ETAPI spec of the answers stops the reminder service that `buildApp()` starts and takes it out
  with `setReminderService(null)`: core exports `reminders` as a namespace, which a spy on
  `startReminders()` cannot reliably replace.
- commons `event_date_fixtures.ts`: `EVENT_DATE_FIXTURES` (labels and the start and end they mean)
  and `EVENT_TREE_FIXTURES` (trees in which two values of one date label reach a note), shared by
  the commons, core and calendar specs, so the backend and the calendar read them alike.
  `TASK_MOVE_FIXTURES` holds what a move to the next date writes and the key that core must give
  before and after it, shared by the client and core. A core spec has no planner:
  `planTaskMove()` of `src/test/reminder_cards.ts` stands for that of the client.
- A spec builds its own `ReminderService` with dependencies it controls, and its own
  `NotificationService` (`new NotificationService({ store, transport, settings,
  getLastSyncedBatchTime })`) with a transport that records its messages.

## The harness: `ReminderInstances`

`src/test/reminder_instances.ts` extends `SyncInstances`, which runs several databases in one
process: it swaps the database, loads Becca again and sets each instance's clock. On top of that:

| Method | Does |
| --- | --- |
| `run(instance, fn)` | Runs `fn` on the instance with its wait, its reminder service and its timers as those of the process, and calls `notifyChanged()` of its notification service at each commit, as a host's commit hook does |
| `startServices(instance)` | Builds a `NotificationService` and a `ReminderService` for the instance, registers the gate, starts both and runs what is due. `getServices()` gives them with the messages they `sent` |
| `tick(instance)` | One second later: runs the service and the instance's timers |
| `wakeUp(instance)` | Runs the instance's timers first, which find the clock moved on as after a suspend, then the service |
| `push()`, `pull()` | Each batch through `applyPushBatch()` or `applyPullBatch()`; a pull hands the client the server's list of each answer, also of an answer without changes |
| `fetchPage()`, `arrive()`, `commit()` | One answer of a pull in three steps: a spec can stop between the arrival of a list and the commit of its rows |
| `pushSelected()`, `pullSelected()` | Only the changes that a predicate takes, without moving the cursor: half of a save |
| `converge(client)` | Syncs until nothing moves, emits `SYNC_CONVERGED` on the client and releases its pushes on the server |
| `restartServices()`, `stopServices()`, `restart()` | A process that ends and starts again: empty memory, the same database |
| `dispose()` | Stops every service, puts back the wait of the process and the spec's database |

- **The server has no sync server, every other instance has one** (`hasSyncServer` of each
  service), so the server ends holds at their hour and clients at a converged sync.
- **Timers are per instance.** While an instance runs, its timers replace the process's, and only
  a `tick()` or a `wakeUp()` of that instance runs those that are due. A timer that arms itself
  for now again and again throws after 10,000 runs: that is a defect of the code under test.
- **Listeners are bound to their instance.** The notification service subscribes through a wrapper
  that ignores events of other instances.
- **A peer of an older version** is an instance whose runs see `hooks.ts` replaced by
  `NO_REMINDER_RULES` (`withRules()` in `scenarios.spec.ts` and `sync.spec.ts`): it merges by date,
  writes no record, keeps no hold. Turning the rules back on for an instance with data is its
  upgrade. A write that only an old client makes, such as a state label saved again with a new
  date, is made by SQL with its entity change.
- **`scenarios.spec.ts` has helpers worth reusing**: `createNote()`, `moveTo()` (moves the clock and
  ticks the instances), `settle()`, `endFirstSyncWait()`, `cardsOf()`, `alertsOf()`,
  `answerAfterDue()`, `answerOn()` (an answer as its route runs it, in one transaction on the
  instance's own services), `setZone()`, `setMark()`, `withOtherZoneData()` (zone data that differ
  between two instances), `countOwnChanges()`.
- **Sends are asserted on one database** (`sends.spec.ts`), with the real forwarder, a
  `MemoryRecordPort` and a spec channel type. The rows of a peer arrive through `applyPullBatch()`,
  each page with a server list that the spec writes. The scenarios assert what is stored, held and
  pushed; a case that speaks of both has a spec of each kind.

## Traps

- **No case depends on the machine's zone.** Every spec names the zone that the option holds;
  CI runs in UTC.
- **The suites commit without telling `ws`**, so `subscribeToChanges()` reports nothing by itself.
  A host reports each commit at once, in the middle of a slice too. The harness does the same in
  `run()`, and `service.spec.ts` through the `onTransactionCommit` of the database. Another spec
  calls `notifyChanged()` itself, or its listeners never hear of a commit.
- **`setDataKey()` emits no event.** A spec that opens a protected session calls
  `onProtectedSessionOpened()` itself (inside a CLS context) or emits `ENTER_PROTECTED_SESSION`,
  and resets the key in `afterEach`.
- **An erasure is an entity change**: it turns the next raise of the same generation into
  `erased`. Clear the notification tables with their entity changes and the Becca maps before each
  test, or start every instance from the harness's copy of the database.
- **The budgets, the alerts and the queue of a notification service live in its object.** Give
  each instance its own and stop them after each test.
- **The fake clock**: `SyncInstances` fakes `Date`, and the harness installs the timers. A unit
  spec fakes the timers itself and advances them before it asserts on an alert, which goes out from
  a `setTimeout(0)` after the write.
- **Generators take a seed** (`shorthand.spec.ts`, `label_order.spec.ts`), and a failing case
  prints it.
- **Becca's `invalidateSubTree()` walks every path through a cycle of templates**, a number that
  grows with the factorial of the cycle's size, so a spec of a large group builds a ring, not
  notes that each take all the others.
- **An ETAPI token's flag** is taken away with a spy on `etapiTokenService.getPermissions()`.
- **`buildApp()` starts the forwarder**, which raises its own notice seconds later: a server spec
  that counts notifications spies on its start, as the ETAPI specs do.

## Red runs

A spec that passes against correct code can pass for the wrong reason. Run it red first:

- Before a fix, write the spec and run it against the code as it is.
- After a fix, revert it with a targeted edit of the one file, or mutate a temporary copy, run the
  spec, and restore. Never `git stash` or `git checkout --`: the user edits the same tree.
- **The scenario suites take minutes.** For a mutant, run only the spec file and the test names
  that cover it.
- **Some defenses are doubled.** The notification store refuses an erased generation both when it
  classifies a raise and when it raises, so a mutant of one leaves the other refusing; such a case
  needs a mutant of the data (an erasure removed by SQL) instead.

## Benchmarks

`benchmark.spec.ts` holds two references of 100,000 notes: entries of one calendar that all come
due on one day, and reminders over ten years of use, nearly all answered. It is skipped
(`describe.skip`). To run it, take the `skip` away locally, run the file under both runners with
`NODE_OPTIONS=--expose-gc` for exact heap figures, and put the `skip` back. Each workload prints one
line that starts with `Reminder benchmark`; a build's cost also shows in the service's log line.
The notes are written by SQL and Becca is loaded from them: saving them as entities takes minutes.

The targets of design 7.7, for 100,000 notes with reminders: a build at start under two seconds of
work in total, in slices of at most 15 ms; under 150 bytes of the service's memory per candidate,
nothing for a finished reminder; a tick with nothing due in constant time; 100,000 shorthand values
parsed in under 200 ms. Measure on one machine before and after a change, under both runners, and
put the numbers in the commit body, not in the code or this skill.

The block _Reminder benchmarks of tasks_ loads 10,000 tasks in four states, each with a due date and
a reminder, and times `note.hasReminderFor()` beside `note.isDueOn()`, then a build at start.

The block _Reminder search benchmarks_ times `note.hasReminderFor()` queries (lines that start with
`Reminder search benchmark`): W1 and W2, the calendar queried whole and through ten notes, each
query also taken apart (the candidates, the walk, the definitions, the two hashes, the match);
W3, counted rules for a range of one month beside the same series with `UNTIL`, which must stay
within twice that reference and step through no count; W4, ten queries in a row; W5 to W7,
counted rules past the reach of their counts, cold and warm, and after the service read other
rules; W8, nested folders that each pass a `#reminder` on, with the expansions of the reach. A
miss of `lastOccurrences` is counted by a spy on its `step`. These workloads use literal dates
and no fake clock: the fake `Date` of `vi.useFakeTimers()` makes the date arithmetic of the walk
and of the rules several times slower.
