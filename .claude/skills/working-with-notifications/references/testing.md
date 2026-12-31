# Testing code that uses notifications

General patterns are in the writing-unit-tests skill; this file is what is special about
notifications. Core specs run under two runners, so a change to core runs both:

```bash
pnpm --filter server test notifications       # node + better-sqlite3
pnpm --filter standalone test notifications   # sqlite-wasm in a worker-shaped scope
pnpm --filter @triliumnext/client test notification
```

The trailing argument is a substring of the spec paths: pass the name of your own spec.

## Specs to read first

| Spec | Shows |
| --- | --- |
| `packages/trilium-core/src/services/notifications/service.spec.ts` | a private service with a recording transport, raises, budgets, alerts, sensitivity |
| `packages/trilium-core/src/services/notifications/transients.spec.ts` | transient notifications, tokens, limits, expiry |
| `packages/commons/src/lib/notification_rules.spec.ts` | the checks of fields, and the check, the scope and the view of a transient notification |
| `packages/commons/src/lib/notification_render_hooks.spec.ts` | the rules of render hooks, and the shared cases of `notification_render_fixtures.ts` |
| `packages/trilium-core/src/routes/api/notifications.spec.ts` | the routes through `CoreApiTester` |
| `packages/trilium-core/src/services/notifications/channels/forwarder.spec.ts` | a forwarder with a spec channel type, script channels, deliveries |
| `packages/trilium-core/src/services/notifications/scenarios.spec.ts` | two databases that sync, through `SyncInstances` (`src/test/sync_instances.ts`) |
| `apps/server/src/routes/api/notifications_http.spec.ts` | the routes over Express |
| `apps/server/src/services/notifications/webhook.spec.ts` | a built-in type's `send()` |
| `apps/server/spec/etapi/notifications.spec.ts` | the ETAPI routes of one notification, what a token reaches, read-only, the ID `.` |
| `apps/server/spec/etapi/notifications-list.spec.ts` | the list and its version, marking and clearing many |
| `apps/server/spec/etapi/notifications-wait.spec.ts` | the long poll against the real service, with its commit hook |
| `apps/server/spec/etapi/transient-notifications.spec.ts` | the transient routes, owner tokens, the 15 of 20 |
| `apps/server/spec/etapi/notifications-no-auth.spec.ts` | the routes with `noAuthentication`, which a file of its own sets before `buildApp()`, since `etapi_utils.ts` reads it at load |
| `apps/server/spec/etapi/permissions.spec.ts` | the flag of a route on an app of its own, 401 before 403, the log line of a refusal |
| `apps/server/spec/etapi/notification_utils.ts` | `raiseAs()`, `clearNotifications()`, `peerRow()` and `syncInRow()`, `storePeerToken()`, `loginPage()`, `setReadOnly()`, `spyOnOutput()` |
| `apps/server/src/etapi/notification_waits.spec.ts` | `NotificationWaits` with a fake service, a `FakeResponse` and fake timers |
| `apps/client/src/services/notifications.spec.ts` | the store, with `ws.js` mocked; both scopes of transient notifications, with `froca.getNote()` spied for the `window` scope |
| `apps/client/src/services/notification_display.spec.ts` | the base in both text scopes, render hooks, `describeNotification()` |
| `apps/client/src/services/notification_core_channels.spec.ts` | the host of a window: the feeds, the ports, the turns of an alert |
| `apps/client/src/services/notification_presses.spec.ts` | handlers, results, the default action |
| `apps/desktop/src/services/system_notifications/channel.spec.ts` | `trilium:desktop` with a fake `electron`, and a window that answers for its render hooks |
| `apps/client/src/test/notification_channels.ts` | `makeChannel()`, `makeWebhook()`, `makeForwarding()`, `makeList()` for the channels card |
| `apps/client/src/test/fake_backend.tsx` | `backend`, `mockServer()`, `mockI18n()` and `mockModal()` for the specs of the channels card and its dialogs, loaded in the factories of `vi.mock()` |
| `packages/trilium-core/src/test/notification_fixtures.ts` | `clearTables()`, `deleteReminderNotes()`, `codeOf()`, `fillNotificationStore()`, `failOnCall()` |

## Core: a feature that raises

```ts
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import becca from "../../becca/becca.js";
import { clearTables } from "../../test/notification_fixtures.js";
import * as cls from "../context.js";
import { getNotificationService } from "../notifications/index.js";
import { getSql } from "../sql/index.js";
import ws from "../ws.js";

const NOW = Date.UTC(2026, 10, 27, 12, 0, 0, 0);
const TABLES = [
    "notifications", "notification_marks", "notification_private_texts",
    "notification_channel_records"
];

beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
    cls.init(() => getSql().transactional(() => clearTables(TABLES)));
    becca.notifications = {};
    becca.notificationMarks = {};
    becca.notificationPrivateTexts = {};
    becca.notificationChannelRecords = {};
});

afterEach(() => {
    getNotificationService().stop();
    vi.useRealTimers();
    vi.restoreAllMocks();
});

it("raises the notice once and alerts", () => {
    const send = vi.spyOn(ws, "sendMessageToAllClients");
    const note = createNote();
    expect(cls.init(() => raiseNotice(note, NOW))).toBe("new");
    expect(cls.init(() => raiseNotice(note, NOW))).toBe("stored");

    vi.advanceTimersByTime(0);
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: "notification-alert" }));
});
```

`raiseNotice()` stands for the feature's function: a raise as in [producers.md](producers.md), with
the feature's own `trilium:<area>` producer, an `id` of the note and `raisedAt` the time of its
event. `createNote()` stands for a helper that calls `noteService.createNewNote()` inside
`cls.init()`.

- **Reminder cards are held in every core spec that raises through `getNotificationService()`.**
  `initializeCore()`, which the setup of both runners calls, registers the gate of
  `trilium:reminders` on that service. A generation of that producer whose tag is a card's gets no
  alert and no channel send until a running `ReminderService` vouches for it. A service that a
  spec builds itself has no gate unless the spec registers one. Spec the reminder code with its
  own harness (developing-reminders skill).

- **Clear the four tables, their entity changes and the four Becca maps** before each test, as
  above. An erasure is an entity change, so a table emptied without its entity changes still
  turns a raise of the same `id` and `raisedAt` into `erased`.
- **Stop the service after each test.** `getNotificationService()` is one object for the whole
  file: its budgets, its queue of built-in raises, its alerts and its transient notifications
  outlive a test until `stop()` clears them.
- **Fake the clock.** Budgets, the default `raisedAt`, the 10-minute window of alerts and the ages
  of the history read `Date.now()`. An alert goes out from a `setTimeout(0)` after the write:
  advance the timers before you assert on the `notification-alert` message.
- **Wrap every call in `cls.init()`.** A write outside a CLS context throws.
- **Create the note** that `noteId` names. A note that the test database lacks makes the
  notification sensitive, and its text disappears without a protected session.
- **Assert codes**, never messages: catch the error and compare `e.code`, as `codeOf()` of
  `src/test/notification_fixtures.ts` does.
- **A protected session**: `protectedSessionService.setDataKey(key)` with a 16-byte
  `Uint8Array`, and `protectedSessionService.resetDataKey()` in `afterEach`.
- **A category turned off**: `optionService.setOption("notificationDisabledCategories",
  JSON.stringify([ "reminder" ]))` inside `cls.init()`.
- **To test the service's rules on their own**, build a private one, as `makeService()` in
  `service.spec.ts` does: `new NotificationService({ store, transport, settings,
  getLastSyncedBatchTime })` with a transport that records its messages and a `settings` whose
  `isCategoryOff()` the test controls.
- Format a `raisedAt` with `formatUtcDateTime(ms)` of `model.ts`.

## Core: channels

`forwarder.spec.ts` shows the whole set-up; in short:

- `clearChannelTypes()` and `registerChannelType(SPEC_TYPE)`, a type whose `send()` records its
  requests and whose `getAddressState()` returns
  `{ configurationId: "conf1", templateHash: hashTemplate(undefined), changedAt }`.
- `optionService.setOption("syncServerHost", "")`, so that the instance forwards.
- `new NotificationForwarder({ record: new DeliveryRecord(port, getEntityChangeMark), transport,
  notices, getLastSyncedBatchTime })`, with `MemoryRecordPort` (or a subclass that can fail its
  reads and writes) and a transport that records messages and counts clients; then
  `await forwarder.start()`. Return `0` from `getLastSyncedBatchTime` so that nothing waits for
  sync to settle.
- Clear `notification_deliveries` with the four tables: the ledger is a table of its own.
- For a built-in channel, write its `channel` record first, with `writeDefinition(channelId, { v:
  1, type, title, config: {}, configurationId: "conf1" })`, so that its `configurationId` matches
  the type's address state.
- Enable a channel through `forwarder.switchOn(channelId, (activationId, sequence) =>
  writeActivation(…))`, with the revision of `getBuiltInRevision(definition)` for a built-in
  channel, or for a script one the `revision` that `getCurrentRevision()` gives for the channel of
  `getChannel(noteId)`, both of which can be `null` (`enable()` and `enableScript()` in the
  spec).
- A script channel is a code note with `note.setLabel("notificationChannel")`; backend scripting
  follows `config.Security.backendScriptingEnabled`, which a test sets and puts back.
- Raise with `attentionLevel: "high"`, or as a reminder with `category: "reminder"` and
  `type: "persistent"` at any level, then advance the fake clock past the grace time, and past
  1, 5 and 30 minutes for retries. Read the outcome from the `notification_deliveries` table
  (`status`, `reason`).
- Stop both the forwarder and the service in `afterEach`.

## Client

- Mock `./ws.js` with `subscribeToMessages`, `subscribeToReconnect`,
  `waitForMaxKnownEntityChangeId` and `logError`, as `notifications.spec.ts` does, and mock the lazy
  modules by path (`./notification_channels.js`).
- Answer the pages of `GET notifications` through a spy on `server.getWithSilentErrors`, and build
  notifications with a helper like `makeNotification()` of that spec: a `notificationId` of 12
  characters and the time in nine digits of base 36, a `raisedAt` with a space.
- A refusal of the backend reaches the store as the body `{ code }`; `getErrorCode()` reads it, and
  the API throws `NotificationRequestError`.
- A handler: register it with `notificationStore.registerActionHandler()`, call
  `runPress(notificationStore, notification, notification, { index, id })` of
  `notification_presses.ts`, and assert the outcome and the store's `update()` or `dismiss()` calls.
- The host of a window: a `CoreChannelHost` over a `NotificationStore` of the spec, with channels
  that record the changes they get (`notification_core_channels.spec.ts`). Two hosts in one spec
  stand for two windows.
- The bell, the panel, the card and the toasts: mock `services/notification_core_channels` with
  `apps/client/src/test/fake_notification_host.ts`. `fakeHost.setFeed()` sets the feed,
  `fakeHost.registerHandler()` a handler name, `fakeHost.offer()` offers an alert to the panel, and
  `fakePort` is the port, a spy per call. A spec that loads the modules again takes the fake host
  through the mocked path, as `notification_alerts.spec.ts` does.
- A render hook: [render-hooks.md](render-hooks.md) has the ways to test one.
- The channels card and its dialogs: the fixtures of `apps/client/src/test/notification_channels.ts`.

## ETAPI

The ETAPI specs build the server with `buildApp()` and send requests with supertest. The
notifications specs run under `pnpm --filter server test notifications`, which leaves out
`notification_waits.spec.ts` and `permissions.spec.ts`.

- **Spy on the forwarder before `buildApp()`**:
  `vi.spyOn(notifications.getNotificationForwarder(), "start").mockResolvedValue()`. `buildApp()`
  starts the forwarder once Becca has loaded, and it raises notices of its own, such as
  `trilium:forwarding:paused`, seconds later, in the middle of a test.
- **Two tokens**: call `login(app)` of `spec/etapi/utils.ts` twice. The producer of a token is
  `` `etapi:${token.split("_")[0]}` ``. A token with a name comes from `POST /etapi/auth/login`
  with `tokenName`, and one whose ID cannot name a producer from `storePeerToken()`, as a peer
  sends it.
- **A token without a flag**: every token has both, so spy on
  `etapiTokenService.getPermissions` with `mockReturnValue(new Set([ "notifications:write" ]))`,
  and restore the mocks in `afterEach`.
- **Stop the service in `beforeEach` and `afterEach`**, and clear the tables with
  `clearNotifications()`: the budgets of a token and its transient notifications outlive a test.
- **The commit hook of a spec that waits.** `spec/setup.ts` gives the database an empty
  `onTransactionCommit()`, and `ws` calls `notifyChanged()` only once it has a messaging
  provider. `notifications-wait.spec.ts` calls `initMessaging()` with a fake provider and
  `ws.init()` once, and spies on `getSql().params.onTransactionCommit` to call
  `ws.sendTransactionEntityChangesToAllClients()`, as `core_init.ts` does. Without both, a
  waiting request gets its answer only at its deadline. It also stubs
  `consistency_checks.startConsistencyChecks` and waits for a quiet event loop
  (`waitForQuietEventLoop()`), since the checks and the work after the start of the app block the
  event loop in the middle of the timed answers.
- **A path sent as it is.** A client such as `fetch()` resolves `.` and `..` segments before it
  sends a request, so `/etapi/notifications/.` reaches the collection. `getAsIs()` of
  `notifications.spec.ts` writes the request on a `net` socket with `Connection: close` and reads
  until the server ends it. Send it with `socket.write()`, not `socket.end(data)`: a socket that
  ends its side makes the server drop the answer.
- **Rows of other producers**: `peerRow()` with `syncInRow()` or `syncInRows()` applies rows as a
  pull does, also with an ID such as `.` or a time dated ahead; `raiseAs()` raises through the
  service as a script or Trilium itself.
- **Read-only**: `setReadOnly()` sets both `config.General.readOnly` and the SQL service's flag.
- **The log**: `spyOnOutput()` collects the log and the console. A refusal is one info line,
  `<METHOD> <route path> refused with <status> <code>`; assert that no value of the request
  reaches `written()`.

## Scripts and channel scripts

A user script is not tested by a spec. For a channel script, _Send test notification_
(`POST /api/notification-channels/:channelId/test`) runs it once with a made-up payload and answers
`{ code, diagnostic? }`, with the message of a thrown error as `diagnostic`; it needs the channel
enabled and unchanged. A backend script runs on the backend of the window that pressed it; for a
frontend script the route answers `{ run }`, which `sendTestNotification()` runs in that window.
Per `CLAUDE.md`, the user exercises the running app; a spec covers the code that the change
touched.

## Traps

- A raise without `title`, `noteId`, `link`, private text or `sensitive: true` is
  `invalid-input`: spec helpers add a `title` by default.
- Over 30 raises of one producer within one fake minute is `budget` for a script or a client, and
  queued for a built-in producer.
- A standard raise beyond the 200th erases the oldest read one, then seen, then pending: a test
  that raises many reads back fewer.
- The client store follows messages and entity changes only after `start()`, which
  `app_startup.ts` calls in the app and a spec calls itself; `whenLoaded()` starts a load if none
  ran.
- Server specs run one file at a time against a shared database; the standalone runner resolves
  dependencies through their browser builds. A spec that passes on one runner can fail on the
  other.
