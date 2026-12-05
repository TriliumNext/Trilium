# Answers, the card and the client

## The routes

`packages/trilium-core/src/routes/api/reminders.ts`, registered in `buildSharedApiRoutes()` of
`routes/index.ts` (so they run in standalone too). Types in commons `reminders/api.ts`.

| Route | Body | Answer |
| --- | --- | --- |
| `GET /api/reminders/notification/:id` | | `ReminderPromptInfo`: `snooze` (the reminder's own delay, else the option's, else `10m`), `asksForReschedule`, `isEntryDate` |
| `POST /api/reminders/snooze` | `{ id, raisedAt, duration }` | 204 |
| `POST /api/reminders/dismiss` | `{ id, raisedAt }` | `ReminderDismissResponse`: `{ reschedule? }` with the `reference` (`id`, `raisedAt`, `revision`), the current `start` as `YYYY-MM-DD [HH:mm]`, and `isEntryDate` |
| `POST /api/reminders/reschedule` | `{ reference, start }` | 204 |
| `POST /api/reminders/summary` | | 204, always, also where no service runs |

| Code | Status | When |
| --- | --- | --- |
| `invalid-input` | 400 | a field of the wrong type or form; a snooze value that does not parse back |
| `date-passed` | 400 | the new start, at its time or at the all-day time for a date alone, is not after now |
| `not-initialized` | 409 | the database has not opened |
| `read-only` | 409 | the server is set read-only: an answer would look done and be lost at the next start. All four answer routes, the `GET` too |
| `stale` | 409 | the reschedule's reminder changed (another revision) or its state no longer holds that dismissal |
| `internal` | 500 | any other error, logged by its stack frames through `logRouteFailure()` and thrown again as `Error("internal")` so the route's transaction rolls back |

A refusal's body is `{ code }` alone, as for the notification routes. `internal` is a thrown error,
which the route wrapper answers as `{ message: "internal" }`; the client reads any body without a
known `code` as `internal`.

## What an answer does

`answers.ts`. **An answer needs no definition**: the tag of the card names the key and the
occurrence. It acts only on the newest stored generation of the ID, when that is a live card of
the producer raised at the `raisedAt` of the request (`findAnsweredCard()`); otherwise it writes
nothing and answers as if done, since another device answered or the card changed already.

- **Snooze** (`snoozeCard()`): the state `snoozed`, with `answered` the card's `raisedAt`, `at`
  now, and `until` from `getSnoozeEnd()` in the reminder zone (UTC while the zone is not known,
  where nothing is raised anyway). The value is parsed back before it is written.
- **Dismiss** (`dismissCard()`): the state `dismissed`. When it was written and the reminder asks
  for a reschedule and does not repeat, the answer offers one.
- **`writeAnswer()`** writes the state, only when it wins over the stored one, and the demoted
  entry in the card's place, in one transaction: one millisecond after the card, marked read
  (`writeEntry()`). At the store's limit the card is erased first, so the entry takes its row; with
  the category off or the budget used up, the card is erased and no entry is written.
- **Reschedule** (`rescheduleReminder()`): refused as `stale` unless the note still gives the ID,
  its definition has the `revision` that the offer named (a hash of the defining rows with their
  dates), and the state still holds the dismissal of that generation. It writes the new start into
  the shorthand's own label (`replaceShorthandDates()`), or into the calendar entry's dates under
  the names that the note reads them by (`planEventDateWrites()` with `skipsUnchanged`, an owned
  label changed, an inherited one covered by an owned label), with the end moved by the same
  distance (`moveEventDates()`). The old key's state and mark labels go; for an entry, those of
  every longhand reminder of the note, which all use its dates.
- Answers do not count against the service's pace. The service hears them as any change: the
  state's save marks the note, and the new entry reaches it through `subscribeToChanges()`.

## The card

`payload.ts`, `buildLiveCard()`:

| Field | Value |
| --- | --- |
| `id`, `raisedAt`, `tag`, `noteId` | the notification ID, the due time, the tag, the note |
| `title` | `<group>: <note title>` (`reminders.group-title`) with a `#notificationGroup`; none without one, so the card shows the note's current title |
| `description` | `#reminder:description` or the shorthand's text after `|`, else the default text: "Reminder set to <start>" or "... until <end>" |
| `category`, `type`, `attentionLevel` | `reminder`, `persistent`, `high` |
| `handler`, `actions` | `trilium:reminders`; `snooze` (`bx bx-alarm-snooze`), `dismiss` (`bx bx-check`) |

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
- **Entries** (`buildEntry()`): `standard`, `low`, no buttons, the card's title; "Dismissed",
  "Snoozed until <time in the reminder zone>" or "This reminder changed".

## The client

| Module | Does |
| --- | --- |
| `components/app_startup.ts` | `registerReminderHandler()`: registers a small handler for `trilium:reminders` in every window before the store starts, which imports `reminder_actions.ts` at the first press. `checkReminderZone()`: loads `services/reminders.ts` only when no zone is set |
| `services/reminders.ts` | `ensureReminderZone()`: on a writable database with an empty zone, writes the browser's zone (`Intl.DateTimeFormat().resolvedOptions().timeZone`). With a sync server it first waits for `sync-finished` (60 seconds at most) and reads the options again, so a new device takes the zone that the others have |
| `services/reminder_actions.ts` | `handleReminderAction()`: the prompts and the requests |
| `services/notifications.ts`, `notification_alerts.ts` | the summary request and its toast |
| `widgets/type_widgets/options/notifications.tsx` | `ReminderSettings`: the _Reminders_ card of the _Notifications_ options |
| `entities/fattribute.ts`, `widgets/attribute_widgets/attr_help.ts`, `widgets/layout/ActiveContentBadges.tsx` | hidden service labels; the ten help entries (`REMINDERS_HELP_PAGE`); the switch that leaves grant labels alone |

- **Two modules, for the start.** `services/reminders.ts` loads at start when no zone is set, and
  `reminder_actions.ts` imports `dialog.ts`, which the desktop's start does not load. The startup
  allowlists of `measure-startup-requests` have an optional line for `services/reminders.ts`. A
  new import into either from a module that loads at start shows in `pnpm dev:check-startup`.
- **The handler takes the default click.** A registered handler gets the click on the card and on
  the toast as `action: null`; for it `handleReminderAction()` calls `openNotification()`, which
  opens the note and marks the generation read, and answers nothing.
- **Snooze**: `GET` the prompt info, then the prompt with the offered delay; an answer that
  `parseReminderDuration(answer, "snooze")` refuses shows a toast and opens the prompt again with
  the typed text; then `POST` snooze. The route checks again.
- **Dismiss**: `POST` dismiss; with a `reschedule` offer, the prompt with the current start,
  checked with `parseReminderStart()`; `date-passed` shows a toast and asks again. Closing a
  prompt leaves the reminder dismissed.
- **Refusals**: the requests are silent (`postWithSilentErrors()`, silent `GET`), and the handler
  shows its own toast from `REFUSAL_MESSAGES` (`reminders.*` of the client catalogue), once.
- **The settings card**: the zone from `Intl.supportedValuesOf("timeZone")` with `UTC` and the
  stored value added; a warning while the zone is empty or unknown to the browser; the all-day
  time, checked as `HH:mm`; the default snooze, checked with the shared duration grammar; a help
  button to the _Reminders_ page.
- **The summary**: after the first load of the store and after the reload of each reconnect, the
  client posts `reminders/summary`. Every window shows one persistent toast for a
  `reminder-summary` message (id `reminder-summary`, which a later summary replaces), unless the
  device is silent. While the notification sound is on, one tab of the browser profile claims the
  message's `id` through `AlertClaims` and rings the bell. `subscribeToReconnect()` fires only
  over a WebSocket, so the desktop app and standalone ask once per load.
