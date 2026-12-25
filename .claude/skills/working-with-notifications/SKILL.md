---
name: working-with-notifications
description: Use when code, a script or an ETAPI client raises, changes, reads or dismisses notifications, or changes what they show. Covers built-in features in `packages/trilium-core` (`getNotificationService().create()` with a `trilium:<area>` producer, a producer gate with `registerProducerGate()`), client code (`notificationStore`, `useNotifications()`), render hooks, which add changing information such as the time left to a card, a toast or a system notification (`registerRenderHook()`), core notification channels (`registerCoreChannel()`, the feed and its changes, alerts, presses by `ActionRef`, `trilium:panel`, `trilium:etapi`, `trilium:desktop`), scripts (`api.notifications`), ETAPI clients (`/etapi/notifications` with its long poll, the answers to reminders, `/etapi/transient-notifications`), progress cards (`createTransientNotification()`), buttons and their handlers (`registerActionHandler()`), notifications about protected notes (`protectedTitle`), and custom channels: script channels (`#notificationChannel`, `api.notification`, `api.delivery`, `~configWidget`) and built-in types (`NotificationChannelType`, the webhook, the email channel). Explains the field checks, IDs and generations, refusal codes, budgets and limits, retries and duplicates, and the spec fixtures. Not for changing the notification system itself (sync rules, marks, the delivery record, channel switchings).
---

# Working with notifications

The bell and its panel show notifications. A **stored notification** is a synced row that every
device shows. A **transient notification** is a progress card that lives in the memory of one
backend, or of one window. A **channel** forwards `high` notifications and reminders outside
Trilium.

This skill is the consumer side: how a built-in feature, client code, a script or an ETAPI client
raises, changes, reads and dismisses notifications, gives them buttons, shows progress, changes
what a card shows, and how to write a custom channel, as a script or as a built-in type. It does
not cover changing the system itself (the sync rules, marks, the delivery record, channel
switchings); for that, read `packages/trilium-core/src/services/notifications/` and its specs.
Trilium's reminders (`#reminder`) are the built-in producer `trilium:reminders`; to change them,
load the `developing-reminders` skill.

What the user sees is in the User Guide: `Basic Concepts and Features/Notifications.md`,
`Basic Concepts and Features/Notifications/Notification channels.md`,
`Scripting/Notifications in scripts.md` and
`Advanced Usage/ETAPI (REST API)/Notifications through ETAPI.md`; the ETAPI routes are also in
`apps/server/src/assets/etapi.openapi.yaml`. A change of behavior updates them in the same change
(writing-documentation skill).

## The model

| Term | Meaning |
| --- | --- |
| `id` | The caller's name for a notification: `[A-Za-z0-9_.:-]`, 1 to 100 characters. A raise refuses `.` and `..`, which a URL path cannot carry (`isPathSafeId()`). Generated when absent. |
| generation | One raise of an `id` at one `raisedAt`. Its key is `notificationId`. The view shows the newest generation of each `id`. |
| `state` | `pending`, then `seen`, then `read`. A mark is written once and never goes back. |
| `type` | `standard`, or `persistent`: _Remove_ and _Clear all_ leave it; its handler, the API's `dismiss()`, _Dismiss anyway_ and deleting its note remove it. |
| `attentionLevel` | `low` counts on the bell. `medium` adds a 10-second toast, and a sound with a shake of the bell. `high` adds a toast that stays, and channels forward it. |
| `category` | `general`, `reminder`, `security` or `softwareUpdate`. A raise in a category that the user turned off stores nothing. |
| sensitive | About a protected note, about a note that the instance lacks, or named so. Its text moves to an encrypted private text. |
| producer | Who raised it: `trilium:<area>` (built in), `script:<noteId>` of a backend or a frontend script (of the render note that runs one), `client`, or `etapi:<etapiTokenId>` of an ETAPI token (`etapi` for a request without a token). Only the raise writes it. It decides the budgets, which a client counts per session, the reserved names, the built-in handlers and what an ETAPI token reaches. |
| transient | A progress card, never stored, never synced. In the `shared` scope the backend keeps it and all its windows show it; in the `window` scope one window keeps and shows it. |
| channel | Forwards `high` notifications, and `persistent` ones of the category `reminder` at any level: a code note with `#notificationChannel`, or a built-in type: `webhook` or `email`. |

## Pick the surface

| You are writing | Use | Read |
| --- | --- | --- |
| A built-in feature in core | `getNotificationService().create(input, { kind: "built-in", name: "trilium:<area>" })` | [producers](references/producers.md) |
| Alerts and sends of a built-in producer that wait for the feature | `registerProducerGate()`, `releaseHeld()` | [producers](references/producers.md) |
| A backend script | `api.notifications` | [producers](references/producers.md) |
| A frontend script | `api.notifications`, with `registerActionHandler()` | [producers](references/producers.md), [action handlers](references/action-handlers.md) |
| Client code that raises | `notificationStore` | [producers](references/producers.md) |
| A surface that shows notifications and acts on them: the panel, a system notification, a badge | a core channel, `registerCoreChannel()` of the host of its runtime, and the hooks of `widgets/react/hooks/notifications.ts` for the panel | [core channels](references/core-channels.md) |
| A program outside Trilium | the ETAPI routes `/etapi/notifications` and `/etapi/transient-notifications`; a reminder's card is answered with `/etapi/notifications/{id}/snooze` and `.../dismiss` | [producers](references/producers.md) |
| Answering a reminder's card from code | `snoozeCard()`, `dismissCard()` and `readCard()` of `services/reminders/answers.ts`; the state of a task (_Mark as..._) only from a window, `markReminderCard()` of `reminder_actions.ts` | [action handlers](references/action-handlers.md) |
| An AI model, in the chat or through `/mcp` | `snooze_reminder`, `dismiss_reminder` and `get_pending_reminders` of `services/llm/tools/reminder_tools.ts`, which answer as a program, as ETAPI does, and count against the same 10 answers a minute | [action handlers](references/action-handlers.md) |
| Progress of an operation | `createTransientNotification()`, with `{ scope: "window" }` for one window only | [transient notifications](references/transient-notifications.md) |
| Buttons on a notification | `actions`, `handler` and a registered handler | [action handlers](references/action-handlers.md) |
| Information that changes after the raise, such as the time left, on the cards of a feature | `notificationStore.registerRenderHook()` | [render hooks](references/render-hooks.md) |
| A notification about a protected note | `noteId`, `protectedTitle`, `sensitive` | [sensitive notifications](references/sensitive-notifications.md) |
| Forwarding with a script | a code note with `#notificationChannel` | [channel scripts](references/channel-scripts.md) |
| A new built-in channel type | `NotificationChannelType`, its registration and a dialog | [built-in channel types](references/built-in-channel-types.md) |
| Handling a refusal | `NotificationError.code`, `NotificationRequestError.code` | [errors and limits](references/errors-and-limits.md) |
| Specs | the core, forwarder and client fixtures | [testing](references/testing.md) |

## Reference files

- [references/producers.md](references/producers.md): the five ways to raise (core, backend
  script, frontend script, client code, ETAPI), what each returns and throws, CLS and
  transactions, the gate of a built-in producer, the REST routes, the ETAPI routes with the flags
  and what a token reaches, and the WebSocket messages.
- [references/stored-notifications.md](references/stored-notifications.md): each field and its
  check, IDs and generations, the outcomes of a raise, updates, dismissals, reads, alerts, the
  history and the limits of an instance.
- [references/sensitive-notifications.md](references/sensitive-notifications.md): what makes a
  notification sensitive, what stays public, the private text and the protected session, what a
  card and a channel show.
- [references/transient-notifications.md](references/transient-notifications.md): the two scopes,
  the handle, its limits and lifetime, and how a backend handle and the frontend handles differ on
  a refusal.
- [references/action-handlers.md](references/action-handlers.md): when buttons show, registering
  a handler, the default action, results, built-in handlers.
- [references/render-hooks.md](references/render-hooks.md): changing what a card, a toast and a
  system notification show without changing the notification: the filter, the patch and its checks,
  hooks that are live only, how the main process asks a window, and testing a hook.
- [references/core-channels.md](references/core-channels.md): surfaces that show notifications
  and act on them: the hosts and their ports, the feed and its changes, text scopes, the turns of
  an alert, presses by place, marks, `trilium:panel` and `trilium:etapi`, and how to write and
  test a new surface.
- [references/channel-scripts.md](references/channel-scripts.md): writing a backend or a frontend
  channel script and its `~configWidget`: what qualifies, the payload, retries, budgets, duplicates,
  what stops a channel. Two complete examples.
- [references/built-in-channel-types.md](references/built-in-channel-types.md): the
  `NotificationChannelType` contract, registration per runtime, addresses and secrets, the
  handoff, deferred and permanent failures, generations and notices, the client dialog, with the
  webhook and the email channel as the references.
- [references/errors-and-limits.md](references/errors-and-limits.md): every error code with its
  HTTP status, ETAPI code and cause, the delivery codes and skip reasons, every limit and where it
  is defined.
- [references/testing.md](references/testing.md): the fixtures of the core, forwarder, client and
  ETAPI specs, and their traps.

## Rules that bite

1. **A raise without `raisedAt` is always new.** It is dated after the newest generation of its
   `id`, dismissed ones included, so a reminder raised again at every run comes back after the user
   dismissed it. To raise an event once, pass its own time as `raisedAt`: after a dismissal, the
   same `id` and `raisedAt` give `null`.
   ([stored notifications](references/stored-notifications.md))
2. **`raisedAt` is `YYYY-MM-DD HH:mm:ss.SSSZ`, with a space.** `toISOString()` writes a `T` and is
   refused as `invalid-input`; `.replace("T", " ")` fixes it. More than an hour ahead is
   `raised-ahead`.
3. **A `noteId` that the instance does not hold makes the notification sensitive** (a typo, or a
   note that has not synced yet), and the mark syncs to every device. Its text moves to the private
   text, which is dropped without a protected session. ETAPI refuses such a `noteId` instead.
   ([sensitive notifications](references/sensitive-notifications.md))
4. **`update()` is not for progress.** Each call syncs and draws from the producer's budget of 30 a
   minute. Show progress with a transient notification.
5. **`update()` changes the text, icon, progress and actions only.** `type`, `category`,
   `attentionLevel`, `noteId`, `link`, `tag` and `handler` need a new raise, and an icon or a
   progress bar cannot be removed. A patch with another field is accepted and the field ignored.
6. **Only `high` notifications and reminders are forwarded**, and only within 23 hours of their
   `raisedAt`. A reminder is a `persistent` notification of the category `reminder`, at any level
   (`isForwarded()` of `forwarder.ts`): the category identifies it, whatever the producer, and the
   `standard` entries and notices of that category stay out. The grace time counts from
   `raisedAt`, not from the raise. ([channel scripts](references/channel-scripts.md))
7. **Buttons show only where a handler of that name is registered**, window by window. A `trilium:`
   handler runs only for a notification with a `trilium:` ID from a built-in producer.
   ([action handlers](references/action-handlers.md))
8. **A backend script's methods return promises but act at once**, and a refusal rejects, so add
   `.catch()`. Its transient handle throws synchronously instead. A frontend transient handle never
   throws, and keeps a refused value, so every later change fails until a setter replaces it.
   ([transient notifications](references/transient-notifications.md))
9. **A frontend channel runs once per browser profile on every device**, never retries, and skips a
   delivery while no window is open. Make the receiver ignore repeats of `api.notification.key`.
10. **A backend channel forwards only from the forwarding instance** (the one without a sync
    server), needs backend scripting there, and must `return` its promise and pass
    `api.delivery.signal`. A test send runs it on the backend of the window that pressed it.
11. **Any change to a channel's bundle stops the channel** until the user reviews it and enables it
    again: the content, title or attributes of its note or of any child note that the bundle
    includes.
12. **The `trilium:` prefix belongs to built-in producers** (IDs, tags, handlers). Client code
    raises as `client`, or as the note of the script that calls it, never as a built-in
    producer, so a built-in feature raises its notifications in core.
13. **At 800 stored notifications, an instance takes nothing new from scripts, clients and ETAPI
    tokens** (from built-in producers at 1,020), not even the replacement of an existing `id`.
    Persistent notifications are never trimmed, so they fill it. The cards of reminders stop at
    1,000, so that the last 20 rows stay free for the notices of Trilium.

## Where the code is

| Path | Holds |
| --- | --- |
| `packages/commons/src/lib/notifications.ts` | types, constants, error codes, `NotificationApi`, `FrontendNotificationApi` |
| `packages/commons/src/lib/notification_core_channels.ts` | the contract of core channels, and the rules both hosts share: `diffNotificationFeeds()`, `summarizeFeed()`, `readNotificationText()`, `checkPress()`, `canRunHandler()` |
| `packages/commons/src/lib/notification_render_hooks.ts` | render hooks: the types, `applyRenderHooks()`, the checks of a filter and a patch, the patch that a window answers with |
| `packages/commons/src/lib/notification_channels.ts` | payload, delivery, channel views, delivery codes, limits |
| `packages/commons/src/lib/script_api.ts` | the `Script*` types of the script API reference, drift-guarded against the above |
| `packages/trilium-core/src/services/notifications/index.ts` | `getNotificationService()`, the built-in notices |
| `packages/trilium-core/src/services/notifications/service.ts` | raises, updates, dismissals, budgets, alerts, housekeeping |
| `packages/commons/src/lib/notification_rules.ts` | the rules that a backend and a window share: the checks of fields (`FieldCheck`, `hasValidFields()`, `isPathSafeId()`), `matchesNotificationFilter()`, `makeTextPrivate()`, and `TRANSIENT_NOTIFICATION_CHECKS`, `checkTransientInput()`, `readTransientScope()`, `splitTransientText()` and `toTransientView()` of transient notifications |
| `packages/trilium-core/src/services/notifications/model.ts` | the tables of field checks (`NOTIFICATION_INPUT_CHECKS`, `NOTIFICATION_PATCH_CHECKS`, `NOTIFICATION_FILTER_CHECKS`), the checks (`checkInput()`, `checkPatch()`, `checkFilter()`), `NotificationError` |
| `packages/trilium-core/src/services/notifications/script_api.ts` | `api.notifications` of backend scripts |
| `packages/trilium-core/src/services/notifications/transients.ts` | the transient notifications of a backend |
| `packages/trilium-core/src/services/notifications/channels/` | channel types and registry, script channels, payload, body template, forwarder |
| `packages/trilium-core/src/routes/api/notifications.ts` | the notification routes, `STATUS_OF_CODE` |
| `packages/trilium-core/src/routes/api/notification_channels.ts` | the channel routes |
| `apps/server/src/services/notifications/` | the webhook and email types (`email/`), their entries in the keyring (`channel_secrets.ts`), the delivery record file |
| `packages/trilium-core/src/services/reminders/answers.ts` | the one way to answer a reminder's card, for the internal routes, ETAPI and the AI tools: `snoozeCard()`, `dismissCard()`, `readCard()`; `markCard()` for the internal route alone |
| `apps/server/src/etapi/notifications.ts` | the ETAPI routes: the flag of each route, the producer of a token, what a token reaches, `toEtapiError()`, the answers to reminders |
| `apps/server/src/etapi/notification_waits.ts` | `NotificationWaits`, the long poll of the ETAPI list |
| `apps/client/src/services/notifications.ts` | the client store, the registries of handlers and of render hooks, `NotificationRequestError` |
| `apps/client/src/services/notification_core_channels.ts` | the host of core channels in a window: feeds, ports, the turns of an alert |
| `apps/client/src/services/notification_presses.ts` | the run of a press in a window, `runPress()`; `pickItemForAction()` and `hostItemPickers()`, the item picker of a handler beside the pressed button (lazy) |
| `apps/client/src/services/notification_display.ts` | what a surface of a window shows: the base with its text and icon, the render hooks, captions, `describeNotification()` (lazy) |
| `apps/client/src/services/notification_alerts.ts` | the toasts and the sound of `trilium:panel` (lazy) |
| `apps/desktop/src/services/system_notifications/` | `trilium:desktop`, the system notifications of the desktop application, in its main process |
| `apps/client/src/services/desktop_notifications.ts` | `trilium:desktop-companion`, which runs the clicks and buttons of system notifications in a window, draws their icons and applies the render hooks |
| `apps/client/src/services/notification_channels.ts` | the frontend channel runner and the card's requests (lazy) |
| `apps/client/src/services/frontend_script_api.ts` | `api.notifications` of frontend scripts |
| `apps/client/src/widgets/notifications/` | the bell, the panel, the card, and `panel_channel.ts`, the channel `trilium:panel` |
| `apps/client/src/widgets/type_widgets/options/notification_channels/` | the channels card and its dialogs |
