# The list of reminders

The _Reminders_ page (`_reminderList`, a `contentWidget` in a tab) lists one entry per notification
of every reminder, on a timeline around _Now_. Its data comes from `POST /api/reminders/list`, which
reads an index that core keeps in memory beside the service. The Developer Guide documents the
route for other programs (_Interacting with reminders_ → _Listing reminders_); a change of its
body, its answer or its codes updates that section in the same change.

## The pieces

| Path | Holds |
| --- | --- |
| core `reminders/status.ts` | `readListReading()`: the status, time, occurrence, snooze and card of a definition at a moment, by the rows of the M0 plan's 3.1; `readOffReading()` for a reminder whose two notifications are off; `readStatus()`, `findShownCard()` and `toTarget()`, which `answers.ts` imports |
| core `reminders/schedule.ts` | `findNextOccurrence()` (the next occurrence that rule 1 keeps at its due time) and `getEndTime()`, called by the list alone |
| core `reminders/reminder_index.ts` | `ReminderIndex`: the entries of every note, the cards it copies, the marks, the background reads, the message; `getReminderIndex()` |
| core `reminders/list.ts` | `queryReminderList()`: the body, the subtree, the search, the counts, a page in either direction, the page check |
| core `routes/api/reminders.ts` | `list()` through `runAsyncMethod()`; `remove()` with `isUnscheduledIncluded` and `expectedLabels` |
| commons `reminders/api.ts` | `ReminderListRequest`, `ReminderListEntry`, `ReminderListPage`, `readReminderSearch()` |
| client `services/reminder_list.ts` | `loadReminderList()`: the request sent again after `LIST_WAIT_MS`, the notes loaded into froca, an abort; `countReminders()` of a period, for the menu of the launch bar's calendar; `getRefreshDelay()` |
| client `type_widgets/reminder_list/` | The page (`index.tsx`), `timeline_model.ts`, `use_reminder_pages.ts` (`ReminderPages` and its hook), `entry.tsx`, `entry_menu.tsx` |

## The index

- **One query at a time.** `query(select)` chains on a promise: a query waits for the build and the
  work that marks left, done in tasks of about 15 ms under `whenDatabaseFree()` and `cls.init()`,
  then runs `select(turn)` on the entries. States: `uninitialized`, `building`, `ready`, `invalid`.
- **Listeners only record.** `onAttributeWrite()`, `onEntityEvent()`, `onSyncedChange()`,
  `onSyncedDeletion()`, `onProtectedSession()` and `onBeccaReloaded()` add to `pendingReach` (with
  the flags of a branch row ORed in) and mark the takers stale; the next task expands the reach
  through `LabelReach` with `takersOf` from the reverse links, and `addVisibilityReach()` for a
  branch row. `index.ts` forwards every event that the service hears to the index as well.
- **Cards are copies.** The index keeps `ShownCardValues` of the generations that the view shows,
  read through `getChangesSince()` pages, never a `BNotification`: a rollback reloads Becca.
- **A silent entry** (`status: null`) is a reminder that shows nothing now, such as one that its
  closed task keeps back. It stays in the index for its validity, and no page and no count has it.
- **A kept `lastOccurrence`** survives a read under the same source hash; across a changed hash,
  only for the same shorthand label and the same ID (`findKept()` in `definitions.ts`).
- **Every 6 hours** a background task reads every note again; the 30 s tick marks everything when
  the clock went back, and `isClockJump()` arms the message.
- **Failure** makes the index `invalid`, sends the message once, and retries after 1 s, doubling to
  60 s; marks bring a retry forward while it waits less than the cap.
- **The message** `reminder-list-changed` goes out 1 s after the last mark, 5 s at most after the
  first (`MESSAGE_MAX_WAIT_MS`). The `revision` changes at every arm of the message and every
  change of an entry: two pages join only under one revision. The message names the revision, so a
  page whose answer has it reads nothing.
- **What arms the message** is what an answer can have read. A saved note arms it only when a
  search has read its title since the last message (`titles`, with `null` for a protected note,
  whose title is not kept) and the title is another one, or when it became a saved search or
  stopped being one. A change of the notifications arms it only when it names a card of a reminder
  (`onNotificationsChanged()`): a mark and a notification of another kind do not.

## The query

- The subtree is the body's `ancestorNoteId`, else the hoisted note read before the first `await`,
  else the root with `ignoreHoistedNote`; `hasAncestor()` counts the note itself.
- One pass counts every status of the subtree, the search and the period, takes the earliest
  `validUntil` (with the cards' `validUntilMs`, also of the entries outside the period, as the
  clock can move one into it) and keeps the `limit` nearest entries in a `NearestHeap`.
- `period` and an `anchor` that is a period are `YYYY-MM-DD`, `YYYY-MM` or `YYYY`, read by
  `parseDatePeriod()` of the search. The backend turns them into instants in the reminder zone
  (`toInstants()`), so a client sends the text and never converts it. A period as the anchor stands
  for its start and takes no `anchorId`.
- The order is time, then ID. A cursor is exclusive; `anchorId` makes the anchor a place (forward
  takes it, backward stops before it); an anchor alone gives forward `>=`, backward `<`.
- **The page check** reads the notes of the page again (`readWhole`) when a source hash, a locator
  or a reading differs, twice at most; a third difference throws. So a spec that wants to see a
  stale index counts with `statuses: []` (no page) or compares the raw entries, not a page.

## The page

- `buildReminderGroups()` keys an entry by its notification ID and groups by the wall clock of the
  reminder zone (`WallClockCache`, one formatter read per time), one group per period. _Now_ (key
  `now`) goes after the entries at or before the clock, only where the loaded entries reach the
  clock on both sides (`findNowIndex()`). It runs for every loaded entry at each page and each
  minute, so an item (`ReminderRowItem`) formats its time and tooltip only when its row is drawn.
- `ReminderPages` loads two pages at once around an anchor (the clock plus 1 ms, a period, a jump's
  time and ID, or the first entry in view), joins them only under one revision, asks a page within
  20 items of an end, reads again at a message of another revision than it shows, at `validUntil`
  (1 s after a reading at least) and after a write of the page, retries failures after 1 s doubling
  to 60 s, and aborts every load of an old query. While its tab is hidden, it reads again once the
  tab shows (`useWhenShown()`). A load from the clock that misses _Now_ loads again at the
  backend's clock, twice at most. `readClock()` is the last answer's `evaluatedAt` plus the time
  since it came.
- `showReminderList` takes a `period`, which the view scope of the tab keeps (`?period=` in its
  URL). The first load of the page is then around the start of that period (`firstReplacement`)
  instead of the clock, and `useScrollAfterLoad()` puts the first entry at or after it at the top of
  the view, or the end of the list after the last entry. The list still has every other entry; a new
  query, a filter or _Now_ loads around the clock as usual.
- The row reads its dates through `describeEntryDates()` (the occurrence at the reminder's length)
  and _Expired_ through `LastOccurrenceEnds`, kept per source. Its menu enables _Edit_ and _Delete_
  only while froca holds the source that the row was read from: the label with the definition's
  value, or a longhand equal to the snapshot of its class taken when its page arrived, labels
  compared whole.
- The menu of a card that waits has the answers of its buttons: _Dismiss_, _Snooze..._ and, for the
  longhand of `due`, _Mark as..._. The pickers of the last two show below the button of the row
  where it opened the menu, and else in the dialog, as after a right click and on mobile. The page
  reads its list again after the answer and after an _Undo_.
- _Delete reminder..._ removes a shorthand through `POST /api/reminders/remove` with its definition,
  and the longhand with `isUnscheduledIncluded: true`, as the reminders dialog does, and the
  snapshot's reminder labels as `expectedLabels`: `removeLonghand()` keeps a longhand whose labels
  changed before the request arrived, and the client shows `reminders.delete_changed`.

## Specs

| Spec | Covers |
| --- | --- |
| core `status.spec.ts`, `schedule.spec.ts` | Every row of the reading, a snooze that gives way, rows dated ahead, off readings; the next occurrence against an enumeration |
| core `reminder_index.spec.ts` | Marks of each event, the cards' copies, the message timing, failures and retries; random changes compared with a fresh read of the raw entries |
| core `list.spec.ts`, `routes/api/reminders.spec.ts` | The body's codes, the subtree and the search, both directions, `anchorId`, the page check; the route's statuses |
| client `services/reminder_list.spec.ts` | The resend, the first answer of any request, the abort, `notes-changed`, the refresh delay |
| client `reminder_list/*.spec.ts(x)` | The model, the pages controller on fake timers, the page with a stubbed `Timeline`, the row and its menu |

Traps already hit: `becca.notes["undefined"]` keeps the last note that `BNote.init()` added before
it had an ID, so a fresh read of every note skips a key that is not its `noteId`; a red copy of
`reminder_index.ts` needs the module's getters re-exported from the real module (a transform of
the mutation script), or the events reach the real index.