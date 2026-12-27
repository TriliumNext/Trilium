# Checklists

What each kind of change must touch. Every change that a user can notice also updates the User
Guide (`Basic Concepts and Features/Notifications/Reminders.md` and the pages that link it) and
gets a changelog entry (writing-documentation skill).

## A value that two instances compute

The key or the notification ID and their inputs, the tag grammar, the grammar or the order of a
service label, the computed attribute IDs, the schedule's rules, the walk and its order, the end
rules of `event_dates.ts`, `parseSimpleRule()`, the duration grammar.

- [ ] It is a change of the sync protocol once released: bump `SYNC_VERSION` in `app_info.ts`, and
      say in the commit body what an instance of the version before does with the new values.
- [ ] Change the spec with fixed expected values on purpose, in the same commit, and say why the
      old value is wrong.
- [ ] Every hashed array starts with `"v1"`. A new formula writes another tag there, so its
      values never collide with the old ones, which then match no reminder.
- [ ] The calendar reads the same rules (`event_dates.ts`, `label_order.ts`,
      `recurrence_rules.ts`): run its specs, `recurrence_reference.spec.ts` included.
- [ ] A change of the schedule runs the schedule spec under both zones and the series stepped
      from wake to wake.
- [ ] The search by reminder date and by due date reads the same definitions and occurrences: run
      `reminder_comparison.spec.ts` and `due_date_comparison.spec.ts`, and the `matchesRange` cases
      of the schedule spec when the spans, the lead times or the ends of rules change.
- [ ] Update the Developer Guide pages that publish it, under
      `docs/Developer Guide/Developer Guide/`: `Interoperability/Interacting with reminders.md`
      (the key and the IDs with their test values, the tags, the card) and
      `Concepts/Synchronisation/Reminders in the sync protocol.md` (the service labels, their
      merge, the holds). Their test values are those of `identity.spec.ts`: change both together.

## A change of the definitions, the walk or the candidates

- [ ] `collectReminderNotes()` must list every note to which `readNoteReminders()` gives a
      reminder. A new way for a label to reach a note (a new kind of relation, a new step of the
      walk) is a new edge of `LabelReach` too, or the service misses the note after a restart and
      the search never finds it. `candidates.spec.ts` and the C17 cases of
      `reminder_comparison.spec.ts` compare the two.
- [ ] A definition stays cheap to read: the search reads every candidate in its input at each
      query. Something that steps through a series belongs behind a getter, as
      `schedule.lastOccurrence` is.
- [ ] Run the search workloads of `benchmark.spec.ts` (testing.md) when the cost of a read
      changes.
- [ ] The index of the list reads the same definitions, walk and reach: `reminder_index.spec.ts`
      compares it with a fresh read after random changes ([list.md](list.md)).

## A new parameter of a reminder

A longhand label, a shorthand item, or both.

- [ ] commons `reminders/classes.ts`: the name in `REMINDER_PARAMETERS`, and in the `parameters` of
      each class that has it. `REMINDER_GRANT_LABELS`, the predicates, the guards, the wait's list
      of read labels and what `removeLonghand()` deletes follow from the table.
- [ ] commons `builtin_attributes.ts`: an entry per class with `isDangerous`, `hasUserValue` when
      its value is the user's text, and `valueType` (`select` with `selectOptions` for a fixed set,
      so the attribute editor offers them). `builtin_attributes.spec.ts` fixes the number of grant
      labels, and asks for an entry of each.
- [ ] commons `shorthand.ts`: the name in `PROPERTIES` or `FLAGS`, `aliases` of the class for an old
      name, `readKnownItem()`, a field of `ShorthandReminder` with its default and of
      `ShorthandFields`, a fault code when its value can be wrong, and its place in the order of
      `formatReminderShorthand()`, which writes nothing for the default. A value grammar that two
      places read (`parseReminderNotice()`, `parseReminderPriority()`) lives in commons.
- [ ] core `definitions.ts`: read it for the longhand (`readLonghandParts()`, its row in `datedRows`
      when it decides a due time) and the shorthand; a field of
      `ReminderDefinition`. A value that switches something off needs a kind
      of activation record (`OFF_LABELS` and `KINDS` of `activation.ts`, `identity.ts`), or a
      notification is raised late for an event that ended under it.
- [ ] If it decides when the reminder notifies, it belongs in the key: a protocol change (above).
      If it only changes the card, the next generation shows it and the card already raised
      stays as it is.
- [ ] `payload.ts` when the card shows it (`toLiveCard()` for a field of `LiveCard`); `server.json`
      for its text. `summary.ts` when it changes what the summary counts.
- [ ] The AI tools (`reminder_tools.ts`): a field of `create_reminder`'s schema when a model may
      set it, the field of `toToolReminder()`, and `isCopyable` false for a reminder whose label
      the fields cannot write back; the rules of the sheet `assets/llm/skills/reminders.md` (and
      `search_syntax.md` when the search reads it); the chat's `ReminderToolViews.tsx` with its
      `llm_chat.reminder_*` keys.
- [ ] Client: an entry in `ATTR_HELP` (`attr_help.ts`, with `helpPage: REMINDERS_HELP_PAGE`), its
      `attribute_detail.*` key; `attribute_detail.spec.tsx` asks for one entry per built-in name.
- [ ] The reminder row of the calendar's event popup and the _Reminder defaults_ card
      (`widgets/collections/reminder_model.ts`): a field of `EventReminder` and `ReminderDraft`
      with its read and its plan, when the row shows the parameter, or of `ReminderDefaults` and
      `ReminderDefaultsDraft` when only the card does. Switching the row off removes every
      `reminder:` grant label already.
- [ ] The LLM tool `delete_attribute` names the reminder labels in its description
      (`attribute_tools.ts`): keep it true.
- [ ] The methods of scripts: the builder `formatReminderShorthand()` (with its read-back in
      `isSameFields()` of `services/reminders/api.ts`), `INPUT_FIELDS` and `readFields()` there
      (a read-only field in `READ_ONLY_FIELDS`), `ReminderFields` and `ReminderInfo` of commons
      `reminders/api.ts` with the projection `toReminderInfo()` (left out at its default), a new
      refusal in `REMINDER_API_ERROR_CODES` with its status in `routes/api/reminders.ts` and its
      sentence in `reminder_tools.ts`, `ScriptReminderInput` and `ScriptReminder` with the
      comments of the methods in both declarations of `script_api.ts`, and the `Reminder` schema
      of `etapi.openapi.yaml`. The generated API pages follow at `docs.mjs sync`.
- [ ] Specs: the grammar with its faults, the definition, the guard cases, a scenario when sync or
      an answer is involved.
- [ ] Docs: the table of options of the _Reminders_ page, and the _Search_, ETAPI, _Calendar_ and
      AI pages where they name the parameters.
- [ ] The ZIP export format guide: _Disabled attributes_ on the page _Importing an archive_ lists the
      grant labels, because Safe import disables them. Updating it in the same PR is a mandatory
      acceptance criterion
      ([index of the guide](../../managing-exporters/references/zip-export-format-guide.md)).
- [ ] The database format guide: _Options of a reminder_ on the page _Calendars, tasks and reminders_, and
      _Reminders_ on the page _Attribute reference_, with the version since which the parameter exists.
      Updating it in the same PR is a mandatory acceptance criterion too
      ([index of the guide](../../evolving-the-data-model/references/database-format-guide.md)).
- [ ] A rename keeps the old name read until the release, in the registry (so the guards still
      cover it, and it has a help entry) and in `aliases` of its class, written by nothing.

## A new reminder class

Read [classes.md](classes.md) first. A class is a set of names and a callback; a class that needs
another schedule, another key or another state is not one.

- [ ] commons `classes.ts`: a row of `DECLARATIONS`. Its name is the flag label and the prefix, and
      is a value of the key, so it can never change after a release.
- [ ] commons `builtin_attributes.ts`: an entry of each label, as for a new parameter, and of the
      labels of its dates.
- [ ] core `class_behavior.ts`: a row with its handler, the texts of a card for each edge that the
      class has, in `server.json`, and a callback if something holds its notifications back.
- [ ] commons `notifications.ts`: the handler in `REMINDER_HANDLERS`, which the windows, the
      backend and the desktop application register or know by that list.
- [ ] The callback keeps its contract ([classes.md](classes.md), "The callback"): synced data alone,
      the time since when, every label that it reads in `labels` or `shared`, no write. A label of
      `labels` that is not `taskState` needs a look at `recordStateChange()`, which records what
      ends a pause for every callback.
- [ ] `identity.spec.ts`: fixed keys, IDs and record IDs for the class. No key of another class
      moves.
- [ ] Search: a function of its own in `SEARCH_FUNCTIONS` and commons `search_syntax.ts`, or none.
- [ ] `ReminderFields`, the declarations of `script_api.ts` and `etapi.openapi.yaml`: the new value
      of `class`, and which fields it refuses (`FIELDS_OF_PARTS`).
- [ ] The AI tools and their sheet name the class in the schemas and in their sentences.
- [ ] Client: a row of `REMINDER_CLASS_CAPTIONS`, the help entries, the place where the class is
      switched on (`ReminderEditor`, `reminderDefaultToggle()`), and the labels that a collection
      hides from its rows.
- [ ] Specs that loop over `REMINDER_CLASSES` cover it by themselves; the scenarios of its callback
      need their own.
- [ ] Docs: the section of the class on the _Reminders_ page, its collection's page, _Search_,
      _Labels_, and the class table of _Interacting with reminders_. Also the ZIP export format guide and
      the database format guide, as for a new parameter.

## A change of what closes a task

The states (`getClosedTaskStates()`, `readTaskStates()`), the dates that a closing covers, the
records, or the label that carries the state.

- [ ] It is a protocol change (above): two versions would raise different cards.
- [ ] The client reads the states through the same functions of commons, so the checkbox and the
      notification agree.
- [ ] A new way to open or close a task is a write of an attribute or a branch, or it needs a call
      of `recordStateChange()` before the write.
- [ ] A new label that decides whether a state is completed belongs in `shared.labels`.
- [ ] A new label that a state writes, or that its plan reads, belongs in `TASK_STATE_LABELS` or
      `TASK_PLAN_LABELS` of commons `reminders/api.ts`, in the order of the writes: the request, the
      comparison of `markCard()` and the _Undo_ follow the lists.
- [ ] Run `schedule_pauses`, `closings`, `state_change`, `task_scenarios`, `sync_wait` and
      `candidates`.

## A new service label

- [ ] commons: its entry, the name in `REMINDER_SERVICE_LABELS`, an `ATTR_HELP` entry.
- [ ] core `identity.ts`: a computed attribute ID from fixed values, so every writer writes one
      row; `saveServiceLabel()` is the only save.
- [ ] Sync: a label that every writer writes with one value under one ID needs no merge (like
      `#reminder:mark`). One whose values differ needs an order, a case in `mergeServiceLabel()`,
      and the steps of the merge ([contracts.md](contracts.md)).
- [ ] Who removes it, and when: only a change made on this instance, never what sync brought.
- [ ] `restoreNoteAndDescendants()` passes `REMINDER_WRITE` for every service label already.
- [ ] The ZIP export and the import leave it out: add it to _Attributes_ on the page _Importing an
      archive_ of the ZIP export format guide, in the same PR, as for a new parameter.
- [ ] The database keeps it: add it to _Reminders_ on the page _Attribute reference_ of the database format
      guide, in the same PR, as for a new parameter.

## A new device record

- [ ] `OptionDefinitions` in commons `options_interface.ts`.
- [ ] `defaultOptions` with `isSynced: false`, and the name in
      `DEVICE_OPTIONS_TAKING_THEIR_DEFAULT` (`options_init.ts`), which `DEVICE_OPTIONS` spreads, or
      an entry of `DEVICE_OPTIONS` with the value that a start writes.
      `repairPlantedDeviceOptions()` then resets a row that a peer stored as synced;
      `options_init.spec.ts` checks that every option that is not synced is a device option, and
      that a planted record of reminders is emptied.
- [ ] `createNotSyncedOption()` in `initNotSyncedOptions()`: a database made for sync writes its
      records before `initStartupOptions()` first runs, and `requireRow()` throws without the row.
- [ ] Read and write it in `local_records.ts`, by statement, never through `setOption()`. Append
      instead of rewriting when it grows with each batch.
- [ ] Decide what a value that does not parse means, on the safe side.

## A new synced option

- [ ] The recipe of CLAUDE.md, "Storing User Preferences": type, default, `ALLOWED_OPTIONS`, a
      control in the _Reminders_ card, its strings.
- [ ] A default that a start creates is dated at the epoch, so it does not replace another
      device's value.
- [ ] If it changes what the service computes, `onOptionChange()` marks the notes it reaches,
      with the reason `option`. If it enters an ID, it is a protocol change, and every card is
      withdrawn and raised again under the new ID when it changes.

## A new writer of attributes

See [guards.md](guards.md), "Adding a writer of attributes".

## A new path that applies synced rows

- [ ] Go through `applyPullBatch()` or `applyPushBatch()`, in the transaction that moves the
      cursor, so the changes make their notes wait and mark them.
- [ ] Read the local row before writing or erasing, so both rows of each change are known.

## A new event that the service hears

- [ ] Subscribe once, in `subscribeService()` of `index.ts`, and forward to the running service
      and to the index of the list (`findReminderIndex()`).
- [ ] The handler only marks notes and arms the timer: it runs inside the writer's transaction.
- [ ] Choose the reason: `local` withdraws a card whose reminder it took away, `sync` holds it.

## A change of the commit

- [ ] A new write is a `CommitWrite` kind, a rule of `decide()`, and a case of `CommitWriter`.
- [ ] Nothing it does can throw inside the transaction: read its capacity before, through the
      service, and decide by it. A refusal of the store throws `RefusedRaise`.
- [ ] A write that the service starts counts against the pace (`result.raises`).
- [ ] A row of `decide.spec.ts`, and a case where a missing input writes nothing: no row writes
      because an input is missing that can still come (a state, a card, a converged sync).

## A change of an answer, a route or the results

- [ ] Every caller answers through `answers.ts`: the internal routes, ETAPI's routes, the AI tools
      and `answerPress()`. A new action, or a new input of a press, is a case of `answerPress()`
      and of its spec in `answers.spec.ts`.
- [ ] A new button of a card: its ID in `REMINDER_ACTIONS`, its caption and icon in `ACTIONS` of
      `payload.ts`, its case in `handleReminderAction()`, and the menu of the _Reminders_ page
      (`entry_menu.tsx`). It comes last, since a press names a button by its place too. A card that
      was raised before keeps its buttons until its next generation.
- [ ] Every check comes before the first write, and nothing awaits: an AI tool and a backend press
      run synchronously.
- [ ] The internal `snooze` and `dismiss` routes drop the outcome, and ETAPI maps it to a code;
      other programs rely on both.
- [ ] A new input of the planner of a state goes into `ReminderMarkRequest` and into
      `isUpToDate()`, with a case of `answers_mark.spec.ts` where it alone differs.
- [ ] The Developer Guide page `Interoperability/Interacting with reminders.md` documents the
      bodies, answers and codes of the internal routes and of ETAPI, the parameters, fields and
      order of the search results, and the `definition` text: update it in the same change, and
      `etapi.openapi.yaml` for ETAPI.

## A change of the gate or the forwarder

- [ ] `isAlertDue()` asks `isHeld()` before `isAnnounced()`; the forwarder asks `isHeld()` before
      a send and answers `{ hold: true }`, which waits without holding the channel.
- [ ] A held delivery still ends at its deadline; after a release, the checks of a mark and of the
      grace time run as before.
- [ ] Reminders draw from the common share of a channel's sends, with scripts and tokens; Trilium's
      own notices go first. Run `sends.spec.ts` with `service.spec.ts` and `forwarder.spec.ts`.

## A change of the calendar's dates

- [ ] `event_dates.ts`, `label_order.ts`, `recurrence_rules.ts` are shared: the service raises from
      what the calendar draws. Keep `normalizeEventDates()` equal to what the calendar draws and
      `checkEventDates()` for what only reminders need.
- [ ] `recurrence.ts` loads at the client's start through `attr_help.ts`: it imports nothing. The
      editor's model is `recurrence_model.ts`.
- [ ] The calendar reads its date labels through the walk over Froca, one pass per build; other
      labels stay on `getLabelValue()`.
- [ ] A name that `planEventDateWrites()` starts to write is one that `listEventDateWriteNames()`
      lists, or `hasSharedDates()` misses a note whose dates another note reads. The spec of
      `listEventDateWriteNames()` plans moves of every fixture and checks each written name.
- [ ] A new way to apply a plan of dates to Becca writes as `writeLabels()` does, one write after
      the other, or `applyPlannedWrites()` models it no longer.
