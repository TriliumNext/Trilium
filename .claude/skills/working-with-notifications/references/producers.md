# Producers: who raises, and through which API

Every raise names a producer. It is stored in the `producer` column, and the card shows it as the
source of the notification. Only the raise writes it: an update, a handler's result, a raise of
the same generation and the replacement of a transient notification keep it, and the client store
freezes what it holds. A later raise of the same `id` is a new generation with its own producer.

A script is named by its start note, or by the render note that runs it: `getScriptSourceNoteId()`
of commons takes the render note when its `~renderNote` points to the start note, which both
script APIs pass as `originEntity`. The card's link then opens the render note.

An ETAPI request is named by its token: `etapi:<etapiTokenId>`. A request without a token, which
only `[General] noAuthentication` lets through, is `etapi`, and all such requests share it. The
card shows _Via ETAPI: <name>_ from `etapiTokenName`, the current name of the token.

| | Built in | Backend script | Frontend script, client | ETAPI token |
| --- | --- | --- | --- | --- |
| `producer` value | `trilium:<area>` | `script:<noteId>` of the start note or the render note | `script:<noteId>` of the start note or the render note; `client` for a request that names no script | `etapi:<etapiTokenId>`; `etapi` without a token |
| IDs, tags, handlers starting with `trilium:` | allowed | `reserved-name` | `reserved-name` | `reserved-name` |
| Raises and updates in a minute | 30; then raises are queued, updates still apply | 30, then `budget` | 30 per session, then `budget` | 30 per token, then `budget` |
| All producers that are not built in, in a minute | not counted | 120 together | 120 together | 120 together |
| Raises and updates in a day | not counted | 500, then `daily-budget` | 500 per session | 500 per token |
| Stored notifications at which a new raise is `full` | 1,020; `trilium:reminders` stops its cards at 1,000 by itself | 800 | 800 | 800 |
| Runs a client handler named `trilium:…` | yes | no | no | no |
| Share of a channel's 30 sends an hour | first, up to 30; `trilium:reminders` within the 20 | 10 each, 20 together | 10 each, within the 20 | 10 each, within the 20 |

The budgets live in the memory of the service, so a restart resets them. The panel lists the
producers that reached their daily budget (`counts.dailyBudgetReached`). A client's budget is its
session's, whichever script it names, so the panel lists it as `client`. A token's budget is its
own, and the panel names it as an ETAPI client.

## Built-in features in core

The reminder service raises the card of a reminder's occurrence with these fields, shortened from
`buildLiveCard()` of `services/reminders/payload.ts`. Its commit (`commit.ts`) raises the card
inside a transaction and undoes the transaction on a refusal; this sketch logs it instead:

```ts
import { type NotificationAttentionLevel, REMINDER_HANDLER } from "@triliumnext/commons";
import { t } from "i18next";

import { getLog } from "../log.js";
import { getNotificationService } from "../notifications/index.js";
import { formatUtcDateTime, NotificationError } from "../notifications/model.js";
import type { NotificationProducer } from "../notifications/service.js";

const REMINDERS: NotificationProducer = { kind: "built-in", name: "trilium:reminders" };

/** Raises the card of one occurrence, once, at its due time and at the reminder's priority. */
export function raiseCard(card: {
    id: string; tag: string; noteId: string; dueMs: number; priority: NotificationAttentionLevel;
}) {
    try {
        const { outcome } = getNotificationService().create({
            id: card.id,
            raisedAt: formatUtcDateTime(card.dueMs),
            tag: card.tag,
            noteId: card.noteId,
            category: "reminder",
            type: "persistent",
            attentionLevel: card.priority,
            handler: REMINDER_HANDLER,
            actions: [
                { id: "snooze", caption: t("reminders.snooze"), icon: "bx bx-alarm-snooze" },
                { id: "dismiss", caption: t("reminders.dismiss"), icon: "bx bx-check" }
            ]
        }, REMINDERS, { whenOverBudget: "refuse" });
        return outcome;
    } catch (e) {
        const code = e instanceof NotificationError ? e.code : "internal";
        getLog().error(`Reminders: a card could not be raised: ${code}.`);
        return null;
    }
}
```

- **One event, one generation, on every device.** `card.id` is `trilium:reminders:` and a hash of
  the note, the reminder, the reminder zone and, for a start without a time, the all-day time
  (`getReminderNotificationId()`), and `raisedAt` is the due time, so every instance that raises
  the occurrence writes the same generation, where the time-zone data of their runtimes agree,
  and a dismissed one is not raised again. `card.tag` names the reminder and the occurrence
  (`formatReminderTag()`), which lets any instance read the card without its definition.
- **The attention level is the reminder's priority** (`#reminder:priority`, or `priority=` in a
  shorthand), `medium` by default. It decides the toast and the sound, not the channels: a card
  is `persistent` in the category `reminder`, so channels forward it at every level. The entries
  and the notices of the producer are `standard`, and channels do not forward them.
- **`whenOverBudget: "refuse"`** returns `overBudget` instead of queueing the raise. The queue
  writes a raise later as it was, without asking whether it still applies, and outside the
  caller's transaction; a feature that decides inside a transaction, or keeps its own retries,
  passes it.
- **The cards are held by a gate** until the reminder service vouches for them (below). To change
  the reminder code, load the `developing-reminders` skill.

- **Import `getNotificationService()` from `services/notifications/index.js` and call it inside a
  function.** The service is made at its first use, because the notification modules and
  `options`, `options_init`, `device_records` and `ws` import each other in a cycle.
- **`create(input, producer, options?)` is synchronous** and returns `{ outcome, notification }`:

  | `outcome` | `notification` | Meaning |
  | --- | --- | --- |
  | `new` | the new generation | written; the older generations of the `id` are erased; an alert is queued |
  | `stored` | the stored generation | the same `id` and `raisedAt` are stored already; only the producer of the stored row writes, and only a private text that a sensitive one lacks; another producer's raise writes nothing |
  | `erased` | `null` | that generation, or a later one, was dismissed |
  | `late` | `null` | a later generation of the `id` is stored |
  | `categoryOff` | `null` | the user turned the category off; nothing is stored |
  | `queued` | `null` | over the budget of 30 a minute; a timer raises it later |
  | `overBudget` | `null` | the same, for a call that passed `whenOverBudget: "refuse"`: nothing is stored or queued |

  A queued raise is written once the budget allows, in its order. Its outcome reaches nobody, and
  a refusal at that time is only logged as `Notification task queued-raise failed: <code>.`
- **It throws `NotificationError`**, whose `message` is its `code`, for a check that fails and for
  `full`. Every check runs before the first write, so a refusal leaves nothing behind.
- **It needs a CLS context.** A request handler has one. A timer, a scheduler job, an Electron IPC
  handler or startup code wraps the call in `cls.init(() => ...)` (`services/context.ts`).
- **It needs Becca.** The service reads the stored generations from Becca, so raise only once
  Becca has loaded. `startNotifications()` runs after `beccaLoaded` on the server, the desktop and
  in the standalone worker.
- **It joins the caller's transaction.** A rollback of the caller takes the raise with it. The
  alert is decided from what is stored after the transaction, so a rolled-back raise alerts nobody.
- **The text is stored as passed.** Translate it with `t()` from the server catalogue
  (`apps/server/src/assets/translations/en/server.json`) when raising. Every device then shows the
  language of the instance that raised it. With `noteId` and no `title`, the card shows the note's
  current title and nothing of the title is stored.
- **Names**: producer `trilium:<area>`, IDs `trilium:<area>:<key>`, the handler
  `trilium:<area>`, tags `trilium:<area>:<group>`. The producer name must be a token too, or the
  row fails its check (`invalid-row`).
- **Log refusals by code.** Never put input or row text into a log line or an error message: the
  notification code never builds a message from either.
- **The other methods of the service:** `update(id, patch, producer, expected?, options?)`
  returns the notification, or throws `not-found` or `stale-revision`; a built-in producer's
  update is never refused for its budget. `dismissById(id, options?)` erases the current
  generation. `dismiss(refs, reason)` returns `{ refused }`. `getById(id, options?)`,
  `getByTag(tag)`. `putTransient()` and `dismissTransient()` are in
  [transient-notifications.md](transient-notifications.md).
- **Reading and acting on a selection:** `list(filter?, options?)` returns the view, newest first,
  of the notifications that match a `NotificationFilter` (`tag`, `category`, `state`, combined),
  and `getByTag()` calls it. `markMatching(filter, state, reach?)` marks the selection as `seen` or
  `read` and returns its number, the ones marked already included. `dismissMatching(filter,
  reach?)` erases the standard notifications of the selection and returns `{ dismissed, kept }`,
  where `kept` counts the persistent ones. A `NotificationReach` narrows both: `producer` keeps
  the selection to what that producer raised, and `isBuiltInKept` leaves the notifications with a
  `trilium:` ID or a built-in producer as they are, counted in `kept`.
- **`ViewOptions`** of `create()`, `update()`, `getById()`, `dismissById()` and `list()`:
  `isPublicOnly: true` leaves the private text closed, also in a protected session, and `nowMs`
  is the moment at which the current generation of an ID is found, so that the calls of one
  request find the same one. `create()` also takes `whenStored: "return"`, which returns a stored
  generation of the same `id` and `raisedAt` before the category, the budgets and the limit are
  checked, and draws and writes nothing.
- **A producer with many raises** asks `getBudgetLeft(producer, nowMs)` before it raises, and
  `getBudgetWait(producer, nowMs, count)` for the milliseconds until its minute budget allows
  `count` raises, as the reminder service does. A raise past the budget is queued, or refused
  with `whenOverBudget: "refuse"`.
- **Watching the view:** `subscribeToChanges(listener)` calls the listener after each committed
  change of a notification, a mark, a private text, or a note that a stored notification refers
  to, and returns the function that ends the subscription. `ws.ts` calls `notifyChanged()` after
  each commit with entity changes, which calls the listeners when `seq` of the view grew since
  their last call. The view also changes by time alone, when a row dated ahead comes within the
  hour: `getViewStamp()` returns `{ seq, validFromMs, validUntilMs }`, and a reader that keeps a
  view reads again once `seq` differs or the clock leaves the span.
- **References in the code:** `raiseSecurityNotice()` (producer `trilium:security`, `security`,
  `high`, with a link to the sign-in settings) and `raiseChannelNotice()` (producer
  `trilium:notifications`, `medium`, `general` unless the `ChannelNotice` names a category) in
  `services/notifications/index.ts`; the reminder cards in `services/reminders/payload.ts`.

### Holding a producer's notifications: the gate

A built-in producer can keep the alerts and the channel sends of its generations waiting, while
they stay stored and shown in the panel. The reminders do this for every card until their service
has read the card's reminder on this instance:

```ts
getNotificationService().registerProducerGate(REMINDER_PRODUCER_NAME, {
    isHeld: (notification) => isCardHeld(notification),
    isAnnounced: (notification) => service?.isAnnounced(notification) ?? false,
    onAlerted: (notification) => service?.onAlerted(notification),
    onAlertPending: (notification) => service?.onAlertPending(notification),
    onAlertDropped: (notification) => service?.onAlertDropped(notification)
});

// Later, for the generations that can go out now:
getNotificationService().releaseHeld([ notificationId ]);
```

- **Register it where `initializeCore()` reaches**, before `startNotifications()`, so no generation
  alerts or sends before the gate exists. One gate per producer name; a second registration
  replaces the first.
- **They all answer from memory**: the service asks them at every alert, and the forwarder asks
  `isHeld()` at every check of a delivery.
- **`isHeld()` true**: no alert, and the forwarder answers the delivery `{ hold: true }`, which
  waits without holding its channel, until its deadline of 23 hours after `raisedAt`.
- **`releaseHeld(notificationIds)`** queues the alerts of the generations again and wakes the
  forwarder. Each alert is still decided as before: current, pending, not `low`, within 10 minutes
  of its `raisedAt`, not alerted yet.
- **`isAnnounced()`** is asked for the alert alone, after `isHeld()`: a generation that the producer
  announced another way (the reminders' summary toast) gets no alert. Channel sends and marks keep
  their rules. **`onAlerted()`** runs after an alert reached at least one client, or after a core
  channel of the backend showed it.
- **A claim of a backend channel** to show the alert (`claimed.isShown`, see
  [core channels](core-channels.md)) calls **`onAlertPending()`** at the send, whether a client is
  connected or not. Its end calls `onAlerted()` at the confirmation, or **`onAlertDropped()`** at
  the release, after which the clients get the alert again. The reminders reserve the card in
  memory meanwhile, so that no summary counts it twice and none loses it.

## Backend scripts

`api.notifications` of a backend script is `createScriptNotificationApi()` of
`services/notifications/script_api.ts`, with the start note as the producer
(`script:<startNote.noteId>`), or the render note that runs the script. A function that a frontend
script runs with `api.runOnBackend()` therefore counts as the frontend script's note, or its
render note, under the budgets of a script.

```js
api.notifications.create({
    id: `todo-count:${new Date().toISOString().slice(0, 10)}`,
    title: `${api.searchForNotes("#todo").length} notes still have a #todo label`,
    attentionLevel: "low"
}).catch((e) => api.log(`The notification was refused: ${e.message}`));
```

- **Each method returns a promise but acts at once.** A backend script cannot `await` at the top
  level and does not need to: the write is done when the call returns. A refusal rejects the
  promise, so add `.catch()`; without one, the server reports an unhandled promise rejection
  whose message is the bare code.
- `create()` resolves to the notification, or to `null` for a category that is off, an erased
  generation and a late one.
- `update()` resolves to `null` for `not-found` and `stale-revision` and rejects for the other
  codes.
- `dismiss(id)` erases the current generation, persistent ones too, and does nothing for an `id`
  without one. `dismiss({ id, raisedAt })` erases that generation only.
- **A run inside a transaction takes its notifications back when it throws.** The _Execute_
  button and `api.runOnBackend()` run a script in a transaction, so a throw after `create()`
  leaves no notification.
- `createTransientNotification()` and the setters of its handle throw synchronously
  ([transient-notifications.md](transient-notifications.md)). It creates the `shared` scope only,
  and throws `invalid-input` for `{ scope: "window" }`.
- There is no `registerActionHandler()`: a frontend script registers the handler of the buttons of
  a backend notification.
- Backend scripts run only with `backendScriptingEnabled` on.
- **A custom request handler opens the bell to the network.** A `#customRequestHandler` script that
  raises notifications lets whoever reaches its URL raise them, and a `high` one or a persistent
  reminder goes on through the channels to the user's phone. Check a secret of the request before raising.
- **A scheduled script runs on every device** (`#run=hourly`, `#run=daily`). Either restrict it
  with `#runOnInstance`, or give the event the same `id` and `raisedAt` on every device so that
  they store one generation.

## Frontend scripts

`api.notifications` of a frontend script is `createScriptNotifications()` in
`apps/client/src/services/frontend_script_api.ts`: the client store behind the REST routes, bound
to the start note, or to the render note that runs the script. A raise and a transient
notification send that note in the header
`trilium-script-note-id` (`NOTIFICATION_SCRIPT_HEADER`), and the backend records
`script:<noteId>`, as for a backend script.

- **The budgets are the session's**, whichever note a raise names: 30 a minute and 500 a day per
  session. All of them draw from the 120 a minute of the producers that are not built in.
- **The notifications that `getById()`, `getByTag()` and a handler's `notification` give are
  frozen** with their actions: they are the store's own objects, and a write throws a `TypeError`.
  Change a notification with `update()`.
- **`await create()` resolves once the store holds the notification**: the store waits for the
  entity changes of the write, so a `getById()` right after finds it. It resolves to `null` for a
  category that is off, an erased generation and a late one.
- A refusal rejects with `NotificationRequestError`. Its `code` is the code, and so is its
  `message`.
- **`getById()` and `getByTag()` read the store's view** of this backend, after its first load,
  and never ask the backend.
- `dismiss(id)` erases the generation that the store shows for the `id`. A generation that has not
  reached this backend yet is not dismissed. It erases persistent notifications too.
- `registerActionHandler(name, handler)` throws `NotificationRequestError` synchronously for a
  name that is not a token (`invalid-input`) and for one that starts with `trilium:`
  (`reserved-name`) ([action-handlers.md](action-handlers.md)).
- `createTransientNotification(input, options)` returns its handle at once. With
  `{ scope: "window" }`, only the window of the script shows the card, and no request is sent. It
  throws `NotificationRequestError` (`invalid-input`) for options without a valid scope, and
  nothing else ([transient-notifications.md](transient-notifications.md)).

## Client code

Code that raises goes through the store, `apps/client/src/services/notifications.ts`. UI that shows
notifications is a core channel instead ([core-channels.md](core-channels.md)): the bell, the panel,
the card and the toasts are the channel `trilium:panel`, which reads the feed of its port and never
imports the store.

```ts
import notificationStore from "../services/notifications";
```

- The store module loads at startup. The store starts after the tabs load, loads the view in pages
  of 200, follows the entity changes that `froca_updater.ts` hands it, and tells the host of core
  channels (`notification_core_channels.ts`) of each publication, with its cause.
- Signals: `notifications` (newest first), `counts`, `isLoaded`, `transients`, `actionHandlers`.
  The counts and the progress of the bell are the feed's (`summarizeFeed()` of commons).
- Beyond `NotificationApi`: `setState(refs, state)` (the view shows the mark at once, the requests
  go out after 500 ms, and a failure reloads the view), `markSelection()` and `dismissSelection()`
  (both wait for the whole view and write nothing when it failed to load), `dismissRefs(refs,
  reason)`, `whenLoaded()`, `waitFor(notificationId, timeoutMs)`, `reload()`, `subscribe()` and
  `getOwnTransient(id)`. A surface reaches them through its port.
- The hooks of `widgets/react/hooks/notifications.ts` read `trilium:panel`: `useNotifications()`,
  `useNotificationCount()`, `useNotificationProgress()`, `useBellShakes()`,
  `useTransientNotifications()`, `useNotificationSilent()` and `useNotificationPort()`.
- Imports follow the Shared Types Policy of `CLAUDE.md`: types through `import type` from
  `@triliumnext/commons`, values from `@triliumnext/commons/src/lib/notifications.js`,
  `notification_core_channels.js` and `notification_channels.js`.
- `notification_display.ts`, `notification_presses.ts`, `notification_alerts.ts` and
  `notification_channels.ts` load on first use. A static import of one of them from a module that
  loads at startup adds requests that `pnpm dev:check-startup` reports (measure-startup-requests
  skill); import them with `import()`.
- **Client code raises as `client`**, unless it passes the note of the script that calls it:
  `create(input, scriptNoteId)` and `createTransientNotification(input, options, scriptNoteId)`.
  It cannot use `trilium:` IDs, and its notifications never run a built-in handler. When the user
  starts a built-in feature in the client, the feature's own route raises its notifications in
  core.
- A built-in handler registers on the store itself; the store does not check the prefix, the
  script API does ([action-handlers.md](action-handlers.md)).
- For a request of your own to a notification route, pass `SILENT_REFUSALS` (exported by the store
  module) to the `server.*` call so that a refusal shows no error toast, and read its code with
  `getErrorCode()`.

## REST routes

All are under `/api` and shared by core, so they run in standalone too. A refusal answers
`{ code }`: 404 for `not-found`, 409 for the codes in `STATUS_OF_CODE` of
`routes/api/notifications.ts`, 400 for the others. An unexpected failure is thrown again as
`internal`: the server answers 500 with `{ message: "internal" }`, which `getErrorCode()` of the
client reads as the code `internal`. Every route answers `not-initialized` (409) until the
database has opened. These routes write only `client` and `script:<noteId>` producers; programs
outside Trilium use the ETAPI routes below.

| Route | Body | Answer |
| --- | --- | --- |
| `GET notifications?after=<notificationId>` | | a page of 200, newest first, with `next` and `changeId`; the first page adds `counts`, `transients` and `transientSeq` |
| `POST notifications` | `NotificationInput` | `{ notification }`, `null` when none is stored; 409 `category-off` |
| `PATCH notifications/:id` | `{ patch, expected? }` | `{ notification }` |
| `POST notifications/state` | `{ refs, state }`, `state` is `seen` or `read` | 204 |
| `POST notifications/dismiss` | `{ refs, reason }`, `reason` is `user`, `handler` or `force` | `{ refused }` |
| `PUT notifications/transient/:id` | `{ notification, token? }` | `{ token }` |
| `DELETE notifications/transient/:id` | `{ token }` | 204 |

A request can name the note of the frontend script that sends it in the header
`trilium-script-note-id`. A raise and a new transient notification record it as
`script:<noteId>`, and the budgets stay the session's. A note ID whose `script:<noteId>` is longer
than 100 characters is recorded as `client`, and a value that is not a note ID is refused with
`invalid-input`. The two transient routes serve the `shared` scope: a transient notification of
the `window` scope sends no request.

`refs` holds at most 500 `{ id, raisedAt }` pairs. The channel routes are in
`routes/api/notification_channels.ts`; [built-in-channel-types.md](built-in-channel-types.md) lists
the ones that a new type uses.

## ETAPI

`apps/server/src/etapi/notifications.ts` is an adapter over the service: a route checks the token
and its flag, names the token as the producer, calls the service and maps its answer.

| Route | Flag | Calls | Answer |
| --- | --- | --- | --- |
| `POST /etapi/notifications` | write | `create()` with `whenStored: "return"` | 201 with the notification; 200 with the stored one for a raise sent again |
| `GET /etapi/notifications` | read | `list()`, or `NotificationWaits` | 200 with `{ notifications, version }`; 204 while the selection has the `version` named |
| `GET /etapi/notifications/:id` | read | `getById()` | 200 with the notification; 404 |
| `PATCH /etapi/notifications/:id` | write | `update()`, then `setState()` | 200 with the notification; 404 |
| `DELETE /etapi/notifications/:id` | write | `dismissById()` | 204, also for an ID without a notification |
| `PATCH /etapi/notifications` | write | `markMatching()` | 200 with `{ marked }` |
| `DELETE /etapi/notifications` | write | `dismissMatching()` | 200 with `{ dismissed, kept }` |
| `GET /etapi/notifications/:id/reminder` | read | `readCard()` of `reminders/answers.ts` | 200 with the reminder of the card; 404 `REMINDER_NOT_FOUND` |
| `POST /etapi/notifications/:id/snooze` | write, and read to reach a card | `snoozeCard()` with `source: "program"` | 200 with `{ answer, occurrence, until }` |
| `POST /etapi/notifications/:id/dismiss` | write, and read to reach a card | `dismissCard()` with `source: "program"` | 200 with `{ answer, occurrence, start? }` |
| `PUT /etapi/transient-notifications/:id` | write | `putTransient()` | 204 ([transient-notifications.md](transient-notifications.md)) |
| `DELETE /etapi/transient-notifications/:id` | write | `dismissTransient()` | 204, also for one that ended |

The rules of the module:

- **A route calls the service and nothing below it.** What ETAPI needs and the service lacks
  becomes a method of the service, written once for every caller. `notificationRoute()` wraps
  every route: the flag, `not-initialized`, the read-only check, one `nowMs` for every call of
  the request, and `toEtapiError()` ([errors-and-limits.md](errors-and-limits.md)).
- **Each property is checked by the table of its field** in core (`toValidatorMap()`), so a wrong
  value is refused by its name with `PROPERTY_VALIDATION_ERROR`, and the service checks it again
  with the same table. `noteId` and the note of `link` must exist on the instance.
- **The private text neither enters nor leaves.** `protectedTitle`, `protectedDescription` and
  `sensitive` are refused with `PROPERTY_NOT_ALLOWED`. Every call passes `isPublicOnly: true`, and
  `mapNotificationToPojo()` of `mappers.ts` leaves out `notificationId`, `revision`,
  `etapiTokenName` and the private text. Every answer with a notification or the list has
  `Cache-Control: no-store`.
- **No fixed word stands where an ID stands.** Under `/etapi/notifications/` the next segment is
  always an ID that a caller chose.

**The producer** is the token of the request (`getProducer()`). `etapi:<etapiTokenId>` must pass
the row check, which `isEtapiTokenId()` of `service.ts` decides. Every ID that Trilium makes
passes; a token with another ID, which only a sync peer makes, gets 403 `PERMISSION_DENIED` for
every write, transient ones included, and still reads.

**The flags.** A route declares its flag with the fifth argument of `eu.route()`, and a request
without it gets 403 `PERMISSION_DENIED` before the handler runs. `notifications:read` guards the
three `GET` routes, `notifications:write` the others. The flags come from `getPermissions(token)`
of `apps/server/src/services/etapi_tokens.ts`, which gives every token both: tokens cannot hold
their own flags yet. For a token without the read flag, an answer that would carry a
notification has the status and an empty body.

**What a token reaches**, checked by `findReached()`, `checkRaiseOwner()` and `getReach()` before
the service is called. The owner is the producer of the current generation.

| The notification | With both flags | With the write flag alone |
| --- | --- | --- |
| raised by the token | its text, its marks, its dismissal | the same |
| raised by another token, a script or a page | its marks and its dismissal; a change of its text is 409 `NOTIFICATION_NOT_OWNER` | treated as absent: 404 for a `PATCH`, 204 for a `DELETE`, outside every selection; a raise of its ID is 409 `NOTIFICATION_NOT_OWNER` |
| of Trilium itself: a `trilium:` ID or a built-in producer | a `PATCH` or a `DELETE` of it is 400 `NOTIFICATION_RESERVED_NAME`; a request for many leaves it, and a `DELETE` counts it in `kept` | the same |

A `GET` reads every notification, Trilium's own too.

- **A raise sent again** with the same `id` and `raisedAt` gets 200 with the stored generation
  before the category, the budgets and the limit are checked: nothing is drawn or written, so a
  client that lost an answer repeats its request. A raise that stores nothing answers 409:
  `NOTIFICATION_DISMISSED` for `erased`, `NOTIFICATION_SUPERSEDED` for `late`,
  `NOTIFICATION_CATEGORY_OFF`. Without `raisedAt`, each request is a new raise.
- **`PATCH /etapi/notifications/:id`** takes `title`, `description`, `icon`, `progress`,
  `progressLabel` and `actions`, which go to `update()` and draw from the token's budget, and
  `state` (`seen` or `read`), which draws from none. The update runs first. A body without
  properties returns the notification as it is. `DELETE` of one dismisses a persistent one too.
- **A request for many** selects with `tag`, `category` and `state`, or `all=true`. One without
  any is 400 `NOTIFICATION_SELECTION_REQUIRED`, so that a `DELETE` to a path whose ID is empty
  clears nothing. `PATCH /etapi/notifications?state=pending` with `{ "state": "seen" }` marks what
  is new. A `DELETE` of many leaves persistent notifications, counted in `kept`.
- **The list** is the view, newest first, not paged. An unknown parameter is
  `PROPERTY_NOT_ALLOWED`, and one given twice `PROPERTY_VALIDATION_ERROR`. `version`, 20
  characters, is a hash of the answer: it changes when the answer does and for nothing else, so
  neither a protected session nor a renamed token changes it.
- **The long poll.** A request with the `version` it holds gets 204 at once while the selection
  has it. With `wait` too, from 1 to 60 seconds, `NotificationWaits` of `notification_waits.ts`
  holds it until the selection has another version, and answers 204 when the time ends. `wait`
  without `version`, or with an empty one, is answered at once. One read of the view serves every
  waiting request. They are compared 100 ms after the first change of a burst
  (`subscribeToChanges()`), and when a generation or an erasure dated ahead comes within the hour
  (`getViewStamp()`). A token holds 10 waiting requests, the server 100; one more is 429
  `NOTIFICATION_WAIT_LIMIT` with `Retry-After`, and the waiting ones stay. A waiting request whose
  token was deleted or lost the read flag gets 401 or 403 at its next wake or deadline.
- **A read-only server** (`[General] readOnly`) answers the seven routes that write stored
  notifications with 409 `NOTIFICATION_READ_ONLY`. Reads, the long poll and the transient routes
  still work.
- **The answers to a reminder's card** call the primitives of `reminders/answers.ts`, which the
  client's routes call too, with `source: "program"`:
  - An ID outside the pattern of a card (`isReminderCardId()`), and any ID for a token without
    the read flag, is 404 `REMINDER_NOT_FOUND` before the body is read: a card is never a
    token's own.
  - `raisedAt` is required and names the generation. An answer to a generation that the view no
    longer shows, to an entry, to a card that a stored answer covers, or to one whose occurrence
    counts no more is 409 `REMINDER_NOT_WAITING`, so a repeat after a lost response gets 409, never
    200.
  - `duration` and `start` are checked with the grammar of commons (`parseReminderDuration()`,
    `parseReminderStart()`). A new date is planned and checked before any write: 409
    `REMINDER_NO_RESCHEDULE`, 400 `REMINDER_DATE_PASSED`, 400 `REMINDER_DATE_UNWRITABLE`.
  - Programs together answer 10 cards a minute (`AnswerBudget`), and none while the budget of
    `trilium:reminders` is used up (`checkBudget()`): 429 `REMINDER_BUDGET`, nothing written.
  - A 200 counts on every device even where the list keeps no entry (the category off), so a
    later 404 for the ID says nothing about it. A `PATCH` or a `DELETE` of a card stays 400
    `NOTIFICATION_RESERVED_NAME`.
  - The Developer Guide page _Interacting with reminders_ (under
    `docs/Developer Guide/Developer Guide/Interoperability/`) tells programs how to find the card
    of a reminder, compute its ID and answer it; a change of these routes updates it.
- **A mark holds back a channel.** A notification that is marked or dismissed within the grace
  time of a channel is not forwarded, so a token that marks what it handled can hold back the
  `high` notifications and the reminders of other producers.
- **What a script and the card see.** The view of an ETAPI notification has
  `producer: "etapi:<etapiTokenId>"` and `etapiTokenName`, which `getEtapiTokenName()` of
  `store.ts` looks up at each read: the name in Becca, else in the row of a deleted token, and
  only as a line of text, cut to 200 characters. commons reads the value with
  `isEtapiNotificationProducer()` and `getEtapiTokenIdOfProducer()`.

## WebSocket messages

`packages/commons/src/lib/ws_api.ts` declares the four messages of notifications, which the store
handles; it also loads the view again on `protectedSessionLogin`, so that private texts show. A
component reads the store, never the socket.

| Message | Meaning |
| --- | --- |
| `notification-alert` | Show the toast of one generation, and play the sound in one tab of each browser profile. `claimed` is what the core channels of the backend claimed, which binds a window of the desktop application; `isReoffer` marks the second offer after their release. |
| `notifications-due` | A row dated ahead came within the hour; the store loads the view again. |
| `transient-notifications` | Changed and ended transient notifications of the `shared` scope, with a `seq`; a gap loads the list again. |
| `notification-forward` | A delivery of a frontend channel that a tab can claim. |

## Edge cases

- **A raise inside a loop draws from the budget of a minute.** 30 raises, or updates, of one
  script in a minute, and the 31st is refused with `budget`. Raise one summary notification
  instead, or spread the raises.
- **The budget toast.** A raise refused for a budget sends one toast to every window, at most once
  a minute, and one log line. A script that ignores the refusal keeps hitting it silently after
  that.
- **Several sessions of one user** (two browsers) each have their own client budget, but share the
  120 a minute.
- **A built-in raise in a category that is off** is dropped like any other. No category is exempt:
  turning _Security_ off drops Trilium's security notices. Pick the category whose switch the
  user would expect to silence the feature: `security` for a notice about the sign-in, secrets,
  or a change that the user might not have made, such as the `replaced` notice of a channel.
- **A built-in producer over its budget never throws**: the raise waits in a queue that a restart
  loses.
- **A script's note as the producer is a claim, not a proof.** Page code can send any note in the
  header, as `api.runOnBackend()` can pass any start note. The source tells the reader where a
  notification came from, so gate nothing on it. Two producer values grant something, and no
  client or script can produce either: the `trilium:` prefix grants the built-in handlers, and
  `etapi:<etapiTokenId>` grants that token the text of its notifications.
