# Transient notifications: progress of an operation

A transient notification is a card at the top of the panel for an operation that runs now. It shows
no toast, plays no sound, and is never stored or synced. Its scope decides who keeps it and which
windows show it:

| Scope | Kept by | Shown in | Created by |
| --- | --- | --- | --- |
| `shared`, the default | the backend, in memory | every window connected to that backend: the browsers of a server, or the desktop app's own windows | core, backend scripts, frontend scripts, client code, ETAPI clients |
| `window` | the client store of one window | that window only | frontend scripts, client code |

Both scopes apply the same rules, which are pure functions in
`packages/commons/src/lib/notification_rules.ts`: `checkTransientInput()`, `splitTransientText()`
and `toTransientView()`. The backend side is
`packages/trilium-core/src/services/notifications/transients.ts`. The client side is in
`apps/client/src/services/notifications.ts`: `SharedTransientHandle` and `WindowTransientHandle`,
both a `ClientTransientHandle`, and the store's `windowTransients`. The client handles and the
`ScriptTransientHandle` of core take their setters from `TransientNotificationSetters` in
`notification_rules.ts`.

## Pick the scope

- **`shared`** when the other windows should see that the work runs, such as an import that the
  user started in one window.
- **`window`** when the work belongs to one window, or when the same script runs in several windows
  at once (`#run=frontendStartup`): in the `shared` scope, every window shows the cards of all of
  them.
- **`window`** when the card must appear and move while the backend is busy: it sends no request
  and waits for no message of the backend.

```js
const progress = api.notifications.createTransientNotification(
    { title: "Indexing", progress: 0 }, { scope: "window" });
```

`readTransientScope()` reads the options. No options, or options without a `scope`, give `shared`.
Options that are not an object, and another value of `scope`, are `invalid-input`:
`createTransientNotification()` throws it at once, as `NotificationRequestError` in the client. A
backend has no window, so `api.notifications` of a backend script takes `shared` only and throws
`invalid-input` for `window`.

## Fields

`createTransientNotification(input)` takes `title`, `description`, `protectedTitle`,
`protectedDescription`, `icon`, `noteId`, `progress`, `progressLabel`, `actions`, `handler` and
`sensitive`. There is no `id` (the handle makes one of 16 characters), no `link`, `tag`,
`category`, `type`, `attentionLevel` or `raisedAt`; the card uses the icon and the title of the
note of `noteId` by default, and those of the `general` category without a note.

`checkTransientInput()` checks each field as for a raise
([stored-notifications.md](stored-notifications.md)), in both scopes. A title is required unless
`noteId`, private text or `sensitive: true` is given, and the whole notification, written as JSON,
is at most 2 KiB (`too-large`). A `noteId` of a protected note, or of a note that the backend
lacks, makes it sensitive ([sensitive-notifications.md](sensitive-notifications.md)).

## The handle

`id`, `setTitle()`, `setDescription()`, `setProtectedTitle()`, `setProtectedDescription()`,
`setIcon()`, `setProgress()`, `setProgressLabel()`, `setActions()` and `dismiss()`. A setter
replaces its field, and the whole notification goes out again. A setter after `dismiss()` does
nothing, and so does a second `dismiss()`.

```js
const progress = api.notifications.createTransientNotification({
    title: "Exporting notes",
    progress: 0
});
try {
    for (const [ index, note ] of notes.entries()) {
        await exportNote(note);
        progress.setProgress((index + 1) / notes.length);
        progress.setProgressLabel(`${index + 1} of ${notes.length}`);
    }
} finally {
    progress.dismiss();
}
```

## Limits and lifetime

- **A backend has at most 20 of the `shared` scope**, and one producer at most 10: a backend
  script counts by its start note, a client by its login session (all frontend scripts in every
  window of that session share it), an ETAPI token by its ID, a built-in feature by its name. The
  producers that are not built in hold at most 15 together, so `checkLimits()` keeps 5 for
  built-in producers. Beyond that: `transient-limit`.
- **A window has at most 10 of the `window` scope** (`WINDOW_TRANSIENT_NOTIFICATION_LIMIT`),
  whichever script created them. They count apart from the backend's. Beyond that:
  `transient-limit`, logged, and the next change of the handle tries again.
- **A client's `shared` one ends a minute after its last change.** The client handle sends it again
  every 20 seconds while its page lives, so it ends about a minute after its window closes or
  crashes. An ETAPI one ends a minute after its last `PUT` too.
- **A `window` one ends with `dismiss()` or with its page**: a reload, a closed window, or the end
  of the protected session, which reloads the frontend. It has no expiry and no refresh.
- **A backend script's, or core's, lasts until `dismiss()` or until the process ends.** One that is
  never dismissed keeps its place until a restart.
- The backend sends changes to its clients at most every 300 ms, merged. A `shared` client handle
  sends at most four requests a second, merged, and drops what waits when it is dismissed. A
  `window` handle shows the changes of a task in a microtask, merged.

## Backend handle and frontend handles

| | Backend script | Frontend script, `shared` | Frontend script, `window` |
| --- | --- | --- | --- |
| A refused create | `createTransientNotification()` throws `NotificationError` | logs `A notification request failed: transient, <code>.` | logs `A transient notification of the window scope was refused: <code>.` |
| A refused change | the setter throws; the handle keeps its last accepted state | logged; the handle keeps the refused value, so every later send fails until a setter replaces it | logged; the handle keeps the refused value, so every later change fails until a setter replaces it |
| Shown | once the script's synchronous run has ended | after its first request, at once | in a microtask, at the end of the task of the call; one with a `noteId`, once froca has loaded the note |
| Ends | `dismiss()`, or the end of the process | `dismiss()`, or a minute after its last request | `dismiss()`, or the end of the page |

In a frontend script, in both scopes:

- **The changes of one task are merged and checked as one input**, so a script can clear the title
  and set the private title in two calls.
- **Pass only values that pass the checks.** Keep `progress` finite and at most 1, never pass an
  empty string to `setIcon()`, keep a `title` unless `noteId` is set, and stay under 2 KiB. A
  refused value stays in the handle. A `shared` card then fails every refresh and ends a minute
  later, and a `window` card stays as it was, until a setter replaces the value.
- Call `dismiss()` in `finally`, so that the card ends when the work fails.

In a backend script:

- **A transient notification is for work that goes on after the run**, such as a `fetch()` chain:
  the run is synchronous, so one created and dismissed in the same run never shows.
- Dismiss it in `.finally()` of that chain.
- Wrap the creation and the setters in `try`/`catch` when a refusal must not end the script.

## In core

```ts
const token = getNotificationService().putTransient(id, input, producer);
// A change needs the token that the creation returned.
getNotificationService().putTransient(id, { ...input, progress: 0.5 }, producer, token);
getNotificationService().dismissTransient(id, token);
```

- `putTransient()` creates with the token given, or makes one without it, and replaces with the
  owner token; it returns the owner token. A token is 32 letters and digits, anything else is
  `invalid-input`. An `id` that exists, with a missing or wrong token, is `not-owner`. The `id` is
  a token other than `.` and `..` (`isPathSafeId()`, else `invalid-input`), and only a built-in
  producer can start it with `trilium:`.
- A `shared` client handle makes its own owner token (`randomSecret()`) and sends it with every
  request, so a creation whose answer was lost is repeated by the next change, and its dismissal
  still ends it.
- A replacement keeps the producer and the sensitivity of the notification it replaces.
- A built-in producer's transient notification does not expire: end it in `finally`.
- `ScriptTransientHandle` in `services/notifications/script_api.ts` wraps these calls as a handle.
- Core creates the `shared` scope only.

## In client code

```ts
const progress = notificationStore.createTransientNotification(
    { title: t("my_feature.progress"), progress: 0 }, { scope: "window" });
```

- The third argument is the note of a script, which becomes the producer `script:<noteId>`.
  Without it the producer is `client`, in both scopes, and the card names a frontend script as
  its source.
- The store keeps the `window` scope in `windowTransients` and merges it into the `transients`
  signal, so `useTransientNotifications()`, the panel and the progress of the bell show both
  scopes.

## Through ETAPI

`PUT /etapi/transient-notifications/:id` creates the transient notification with that ID, or
replaces it, and answers 204. `DELETE` of the same path ends it, and answers 204 also when it
ended already. Both need the write flag, and both work on a read-only server
([producers.md](producers.md)).

- The body takes `title`, `description`, `icon`, `noteId`, `progress`, `progressLabel`, `actions`
  and `handler`. `protectedTitle`, `protectedDescription` and `sensitive` are refused with
  `PROPERTY_NOT_ALLOWED`, and `noteId` must name a note of the instance.
- **The token owns it.** `getOwnerToken()` of `apps/server/src/etapi/notifications.ts` makes the
  owner token from the ETAPI token: an HMAC of its ID under a key that the module makes at start.
  The caller sends nothing more than its `Authorization` header. Another token, or a page, gets
  `not-owner` for the same ID, and a token gets `not-owner` for a page's ID. The requests without
  a token share one owner token.
- **It ends a minute after its last `PUT`**, so a client sends it again every 20 to 30 seconds
  while it has no change to send.
- **It shows only in the windows of the backend that the request reached**: it does not sync, so
  a client of a sync server shows nothing on a desktop app that syncs with it.
- No route reads transient notifications. Its view carries `producer: "etapi:<etapiTokenId>"`
  and `etapiTokenName` for the card.

## Actions on a transient notification

A handler receives `notification.type === "transient"`. Its `{ dismiss: true }` or `{ update }`
applies only through the handle of the window that created the notification
(`notificationStore.getOwnTransient()`); elsewhere it is dropped with a console warning.

- **In the `window` scope, the window that shows the card is the one that has its handle**, so a
  result always applies. Register the handler in the script that creates the card, as the Cancel
  example of `Scripting/Notifications in scripts.md` does.
- **In the `shared` scope, every window of the backend shows the card**, and shows its buttons
  wherever a handler of its name is registered. When only the owner should act, give the handler
  a name unique to the window ([action-handlers.md](action-handlers.md)).
- **No window has the handle of a transient notification of a backend script, of core or of
  ETAPI**, so a handler's result for one is always dropped with that warning.

## Reconnects and restarts

- After a reconnect, the client loads the list of the `shared` scope again.
- A backend that restarted has none of the earlier ones. A `shared` client handle sends its
  notification again at its next change or refresh, and the backend takes it as new, with the
  handle's token.
- A reconnect drops the transient messages that waited for a list, and the answer of a list asked
  before it: their counter belongs to the backend before the restart.
- A backend script's handle does not survive its process: after a restart, nothing ends the
  notification it made, since the notification is gone too.
- A `window` notification is in no list and no message of the backend: a reconnect, a restart of
  the backend and a list loaded again leave it as it is.

## Edge cases

- **`setProgress(NaN)`, `setProgress(1.5)`, `setIcon("")`, or `setTitle("")` without `noteId`** are
  refused as `invalid-input`.
- **`getById()` never finds a transient notification**: they are not in the stored view. Client
  UI lists them with `useTransientNotifications()`.
- **Ten long tasks of one login session**, across all its windows, take the producer's share of the
  `shared` scope: an eleventh is refused until one ends.
- **A frontend script that throws with no `finally` around its work** leaves its card as long as
  its window stays open. A `shared` one ends about a minute after the window closes. A backend
  script's card stays until a restart.
- **A transient notification about a protected note** shows its private text only during a
  protected session.
- **A `window` card with a `noteId` waits for `froca.getNote()`**, which tells whether the note is
  protected or missing. While the backend does not answer that request, the card does not show.
  One without a `noteId` shows at the end of the task of the call.
- **The same script in two windows** shows one `window` card in each, and each window counts its
  own limit.
