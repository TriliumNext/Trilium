# Guards: who can write which label

Two groups of labels are guarded, each by one predicate of `builtin_attributes.ts`:

| Group | Names | Predicate | Why |
| --- | --- | --- | --- |
| **Grant labels** | `reminder`, `reminder:notifyBeforeStart`, `reminder:notifyInAdvance` (its alias, until it goes), `reminder:notifyBeforeEnd`, `reminder:priority`, `reminder:snooze`, `reminder:askForReschedule`, `reminder:trackOngoingProgress`, `reminder:description`, `due` and its parameters (`due:notifyBeforeStart`, `due:priority`, `due:snooze`, `due:askForReschedule`, `due:description`), `notificationGroup` | `isReminderGrantLabel()` | Whoever writes one raises a notification on every device, which can reach a channel outside Trilium. The label is the grant (design 5.6). |
| **Service labels** | `reminder:state`, `reminder:activated`, `reminder:mark` | `isReminderServiceLabel()` | Only the reminder code writes them, under computed IDs. A forged state silences a reminder, a forged record hides an occurrence. |

Both predicates read a name trimmed, in lower case and without its leading `child:` prefixes,
as `isAttributeDangerous()` does, and both are name-only: a relation of such a name is guarded
too. The grant checks of ETAPI, the imports and the LLM tools apply to labels only.

- **The grant labels are marked `isDangerous`** in `BUILTIN_ATTRIBUTES`, like code: Safe import
  disables them (`disabled:` prefix), and the LLM tool `set_attribute` saves them disabled.
  `reminder`, `due`, their descriptions and `notificationGroup` have `hasUserValue`, so an
  anonymized database (`anonymization.ts`) scrubs their values as it scrubs a user's own labels.
- **`reminder:priority` is a grant label too**: a `high` priority keeps a toast on every device
  until it is closed, and `reminder:notifyBeforeEnd` adds a notification, which the channels forward
  like any card. The list is built from the class table (`grantLabels` of `classes.ts`), so a class
  or a parameter that is added there is covered at every reader of the list
  (`isReminderGrantLabel()`, `isReminderReadRow()`: ETAPI, Safe import, the attribute tools of the
  AI, `planEntryWrites()`, `ActiveContentBadges.tsx`, `READ_LABELS` of `sync_wait.ts`);
  `builtin_attributes.spec.ts` asks for an entry of each name, which is why the alias keeps its
  entry until it goes.
- **`#taskState` and `#taskSeries` need no grant**: the one can only hold a notification back or let
  a reminder of the note go on, and the other only names a key.
- **The internal routes do not ask about grant labels.** A request of the client is the user's.
- **A grant label behind `child:` stays allowed.** It is how a calendar gives its entries a
  reminder (`#child:reminder`), and Safe import disables it already.
- **`template` and `inherit` relations need no grant.** Any writer can make a cycle of templates
  of any size, which is why the walk has its own limits. For the same reason, no built-in template
  has a grant label: the `#due` of a new Task List is a label of the list, which the client writes as
  the user (`getTemplateAttributes()` of `note_presets.ts`).

## The backstop

`BAttribute.save(opts)` throws for a service label, and for a rename from one, unless
`opts.writer` is `REMINDER_WRITE`. `saveServiceLabel()` of `state.ts` writes every service label
with it, at position 0, deleting first a row of the computed ID that another path wrote on another
note or under another name or reach. The mark is an argument of `save()`, never a field of the
entity or of its row, which a request body or an archive could carry.

The only other caller that passes it is `restoreNoteAndDescendants()` of `notes.ts`, which puts
deleted rows back with their IDs: they are rows that the reminder code wrote.

`markAsDeleted()` is not guarded: a backend script can remove a forged state or record with it.

## Every writer that takes a name from outside

"Refuse" answers an error; "drop" leaves the label out and goes on.

| Place | Grant labels | Service labels |
| --- | --- | --- |
| `BAttribute.save()` | | Refuses without `REMINDER_WRITE` (the backstop) |
| `updateNoteAttribute()`, `setNoteAttribute()`, `addNoteAttribute()`, `deleteNoteAttribute()`, `createRelation()`, `deleteRelation()` of `routes/api/attributes.ts` | | Refuse (`checkWritable()`), also a rename from or to such a name |
| `markCard()` and `undoMark()` of `reminders/answers.ts`, over `label_writes.ts` | Written for the user: a plan can change a `#reminder` that repeats a due date with its task | Refuse a plan or an _Undo_ that names a label outside `TASK_STATE_LABELS` |
| `updateNoteAttributes()`, the bulk save of the attribute editor | | Drops a submitted one, and keeps the stored ones out of its matching and its deletion pass |
| `getAttributeNames()` (`services/attributes.ts`), `getValuesForAttribute()` | | Left out of the names; no values listed |
| `createNewNote()` with `attributes`, `copyChildAttributes()` (`child:`), the duplicate of a note (`notes.ts`) | | Dropped |
| `bulk_actions.ts` | | The label actions skip them, as target and as new name; the relation actions meet the backstop |
| `routes/api/board.ts`, the rename of a board column | | Skipped |
| `importedAttributeName()` of `import/utils.ts`, and `addImportedAttribute()` over it, which every importer calls for a name that comes from its data (ZIP, ENEX, Notion, Anytype, Obsidian, the sender routes); a name that the importer chooses itself (`iconClass`, `color`) needs neither | `disabled:` with Safe import, and for an import whose data has `canSetReminders: false` (set by the ETAPI ZIP import and the sender routes; the Notion and Anytype importers pass only `safeImport`) | `null`: dropped, whoever imports |
| The ZIP importer (`import/zip.ts`) | | Builds each attribute from type, name, value, position and `isInheritable` alone, never from an `attributeId` in the archive |
| The ZIP export (`export/zip.ts`) | | Left out of the metadata |
| ETAPI `POST`, `PATCH` and `DELETE` of an attribute (`apps/server/src/etapi/attributes.ts`) | 403 `PERMISSION_DENIED` without `notifications:write` | 400 `ATTRIBUTE_RESERVED_NAME` |
| ETAPI `POST /etapi/notes/:noteId/import` | Saved `disabled:` for a token without `notifications:write` | Dropped |
| The new date of a Dismiss, `writeNewStart()` of `answers.ts`, for the internal and the ETAPI `dismiss` with `start` | A calendar entry whose plan names one is refused as `date-unwritable` before any write; a shorthand rewrites only its own `#reminder` label, found by `shorthandAttributeId` | The same check refuses a plan that names one, before the backstop would throw |
| `POST /api/sender/note`, `/api/sender/image` (`apps/server/src/routes/api/sender.ts`) | Saved `disabled:` for a token without `notifications:write` | Dropped |
| LLM tools (`attribute_tools.ts`, `helpers.ts`), also served by `/mcp` | `set_attribute` adds the label disabled beside the active ones, which it leaves alone, and points to the reminder tools; `delete_attribute` refuses and names `delete_reminder` | Not listed by `get_attributes`; refused by `set_attribute` and `delete_attribute` |
| The reminder tools (`reminder_tools.ts`), also served by `/mcp` | Written only through `createReminderEntry()`, `createEventReminder()`, `removeReminder()` and the answers, as `source: "program"`, with every check of the primitives; refused on a protected note | Never written: the primitives write none |
| `shaca_loader.ts` | | Not loaded: no shared page and no share API gives them |
| The client: `isAutoLinkAttribute()` of `fattribute.ts` | | True: hidden in the attribute editor, the sidebar lists and the status bar's count; a development build lists them among the sidebar's internal attributes |
| The client: the switch of `ActiveContentBadges.tsx` | Left alone: the switch of a script note does not toggle them | |

- `/mcp` serves the LLM tools to every valid ETAPI token and reads no flag, so the attribute
  tools guard grant labels by themselves: a model arms and disarms a reminder only through the
  reminder tools. Without this, `set_attribute` in its default mode would delete every active
  `#reminder` of a note before it saved the disabled one.
- Once a token can lack a notification flag, `/mcp` must hold the reminder tools to the flags as
  ETAPI holds its routes: `create_reminder`, `create_event_reminder` and `delete_reminder` need
  `notifications:write`, the pending list and the two answers need both flags. Whichever of the
  token permissions and this lands second builds that check, with a spec per flag.
- The clipper routes need no guard: they write four fixed names (`CLIPPER_LABELS`), none of them a
  grant label.
- An ETAPI token's flags: every token holds both today, so the check refuses nobody yet. Specs take
  the flag away with a spy on `etapiTokenService.getPermissions()`.
- The answers to a card through ETAPI need both notification flags. Once tokens can lack note
  rights, a Dismiss with `start` also needs the right to change the card's note, taken from the
  server's own row, before `dismissCard()` runs: the change that brings limited tokens builds that
  check.
- Every label of a shared note is public through the share API and the data of a shared
  collection, so a reminder's description on a shared note is as public as its dates. Only the
  service labels are kept out.

## Adding a writer of attributes

A new route, importer, tool, bulk operation or copy that saves attributes under a name it was
given:

1. Drop or refuse service labels with `isReminderServiceLabel()` before the save. The backstop
   throws anyway, but a throw inside a transaction of many rows fails all of them, and a refusal
   with a code is what a caller can show.
2. If the writer is reached from outside the signed-in client (a token, an archive, a model, a
   script that acts for someone else), decide what it does with grant labels: refuse them, or
   save them `disabled:` as the importers do.
3. Add a case for each group to its spec, and a row to the table above.
4. A writer that only copies a note's own rows (a duplicate, a restore) keeps service labels out,
   except a restore, which puts back the rows that the reminder code wrote.

An importer does steps 1 and 2 by passing each name from its data through `addImportedAttribute()`
with the import's rules (`taskContext.data`), as the writing-importers skill says. An AI tool that
writes attributes follows `attribute_tools.ts` (adding-llm-mcp-tools skill).
