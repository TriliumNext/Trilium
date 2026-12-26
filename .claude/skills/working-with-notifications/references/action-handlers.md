# Action handlers: buttons and clicks

A notification gets buttons from its `actions` and the name of its `handler`. A handler is a
function registered in a window of the client; it runs when a button, the card or the toast is
pressed. A press goes through the port of a core channel ([core-channels.md](core-channels.md)):
`getActions()` and `hasDefaultAction()` of the host in
`apps/client/src/services/notification_core_channels.ts` decide what shows, and `runPress()` of
`notification_presses.ts` runs it and applies the result.

## When buttons show

A card or a toast shows the actions only where a handler of the notification's name is registered
in that window. Otherwise they stay hidden, and the console says why, once per notification:

- `Notification actions are available only when the "handler" property is specified`
- `Notification action handler <name> not registered`

A persistent notification without a handler in the window shows _Dismiss anyway_ on its card,
which asks for a confirmation and then dismisses it with the reason `force`.

## Registering

```js
api.notifications.registerActionHandler("tasks:reminder", async ({ action, notification }) => {
    if (action === null) {
        await api.activateNote(notification.noteId);
        return;
    }
    if (action.id === "done") {
        await api.setLabel(notification.noteId, "status", "Done");
        return { dismiss: true };
    }
});
```

- **The name is a token**, and a name that starts with `trilium:` is refused: `invalid-input` or
  `reserved-name`, thrown synchronously as `NotificationRequestError`.
- **One handler per name and window.** Registering a name again replaces its handler. Buttons
  appear as soon as a handler is registered, on cards already shown too; a toast keeps the buttons
  it was shown with until its notification changes.
- **It lives in its window until the window reloads.** To register it in every window at every
  start, give its note `#run=frontendStartup` and `#run=mobileStartup`.
- **Name it after the script, not after one notification.** One handler serves every notification
  that names it: tell them apart by `notification.id`, `notification.tag` or `action.id`.
- **Check the producer before acting.** Any producer can name a handler that does not start with
  `trilium:`: another script, a page, or a program outside Trilium through ETAPI, with a title, a
  `noteId` and action IDs of its choice. A handler that changes notes acts only for the producers
  it expects, such as `script:<noteId>` of the script that raises its notifications, and ignores
  the rest.

## What the handler receives

`{ action, notification, actionButton }`:

- `action` is the pressed `{ id, caption, icon? }`, or `null` for a click on the card or the
  toast, the default action.
- `notification` is the notification as this window's store has it (`TriliumNotification`), or a
  transient one, whose `type` is `"transient"`.
- `actionButton` is the pressed button when a card of the notification panel ran the action, and
  `undefined` for a toast, a system notification, a press by a ref and the default action. The
  card passes it through `invoke()` of its port (`FrontendInvokeOptions`). Frontend scripts
  receive it too, but `ScriptNotificationActionContext` of `script_api.ts` does not declare it.

Both are frozen, the notification with its actions: a write throws a `TypeError`, so a handler
cannot change what the window shows, its `producer` included. To change the notification, return
`{ update }`, which changes its text and buttons, never its producer.

**With a handler, the default action is the handler's.** A click on the card no longer opens the
note or the link; the handler decides, for example with `api.activateNote(notification.noteId)`.
Without a handler, a click opens the link, or the note, in a tab that shows it or a new one, and
marks the notification read.

## What it returns

| Result | Standard | Persistent | Transient |
| --- | --- | --- | --- |
| nothing, or anything else | marked read | unchanged | unchanged |
| `{ dismiss: true }` | the generation it received is dismissed | the same | ended, through its own handle |
| `{ update: patch }` | changed, unless it changed in between | the same | changed, through its own handle |

- **A dismissal names the generation that the handler received.** When the notification was
  raised again in the meantime, the new generation stays.
- **An update is dropped when the notification changed while the handler ran**: its `revision` is
  compared, so another device, another handler, or a raise that filled its private text drops the
  patch. The console says so.
- With `{ dismiss: true, update: … }` the dismissal wins.
- **A handler that throws** leaves the notification as it was; a toast says that the action
  failed, and the error is in the console. A refused result of a stored notification, such as a
  patch that fails its check or a budget, shows the same toast, with the code in the console. For
  a transient notification the patch goes through the handle's setters, so a refusal is only
  logged ([transient-notifications.md](transient-notifications.md)).
- A result syncs: a press on one device changes the notification on all of them.

## Asking for an item

A handler that needs a choice before it acts, such as the delay of a snooze, calls
`pickItemForAction(actionButton, options)` of `notification_presses.ts` with the options of the
item picker (`ItemPickerOptions`: items or groups, `title`, `placeholder`, `isSearchable`, and a
`description` and a `notice` above the list). An item can say what it does in its `detail`, a line
per fact, and mark the current choice with `isCurrent`, as _Mark as..._ of a due date does
(`services/reminder_mark.ts`). It resolves to the item picked, or `null` when the picker was closed,
wherever the picker shows:

- **A dropdown below the button**, with an arrow (`ItemPickerPopup` of `dialogs/item_picker.tsx`),
  when the button is one of a card in the notification panel, on a desktop layout. The button has
  no dropdown arrow, since the handler decides whether a picker opens.
- **The item picker dialog** (`dialog.pickSingleItem()`) for any other press: a toast, a system
  notification, the mobile layout. The dialog closes the open popups (`closeOpenPopups()`), the
  panel included, since a phone draws every dropdown at z-index 3000, above the dialog's 2000. A
  request that comes while the dialog is open, as from a toast over it, takes its place, and the one
  before resolves to `null`. One that comes while the dialog closes shows once it has closed.

The helper decides when it is called. The card registers each action button with
`hostItemPickers()` while it is mounted, so a call after the panel closed, as after a slow
request, gets the dialog. The dropdown is a `Popup` drawn inside the panel's popup, so a press in
it keeps the panel open and Escape closes the dropdown first. A second press of the button closes
the dropdown and runs no handler, as for a dropdown's toggle, and a second call for the same button
while its dropdown is open takes the place of the first, which resolves to `null`. A card that
goes, with its panel or its notification, answers `null` too. A handler that asks after a request
checks that no later press took its place, as `markReminderCard()` does.

The helper is not on the script API.

## Built-in handlers

A built-in feature registers its handler on the store, which does not check the prefix. The
reminders do it in `registerReminderHandler()` of `apps/client/src/components/app_startup.ts`, in
every window, before the store starts, under one name for each class of their cards
(`trilium:reminders` and `trilium:reminders:due`):

```ts
for (const name of REMINDER_HANDLERS) {
    notificationStore.registerActionHandler(name, async (context) => {
        const { handleReminderAction } = await import("../services/reminder_actions.js");
        await handleReminderAction(context);
    });
}
```

A name of its own lets a render hook select the cards of a class, since its filter reads the
`handler` ([render-hooks.md](render-hooks.md)). The desktop application has the buttons of reminders
before a window reports its handlers, so `ALWAYS_PRESENT_HANDLERS` of its `channel.ts` takes
`REMINDER_HANDLERS` too.

- A `trilium:` handler runs only for a notification whose `id` starts with `trilium:` **and**
  whose producer is built in. A script's notification that names a `trilium:` handler gets no
  buttons and no console message, so a script cannot borrow a built-in handler.
- Register it from a module that loads at startup anyway: a new eager import shows in
  `pnpm dev:check-startup` (measure-startup-requests skill). Keep the handler itself light, and load
  heavy code inside it with `import()`, as above: `reminder_actions.ts` imports the dialogs, which
  the desktop's start does not load.
- **A registered handler also takes the default click**, with `action: null`, and the note is not
  opened for it. The cards of reminders are the exception: `runPress()` opens their note itself
  (`openNotification()`), and their handler gets the buttons alone.
- **The handler is one of several ways to answer a reminder.** Its buttons call the internal
  routes under `/api/reminders/`, which call `snoozeCard()`, `dismissCard()` and `markCard()` of
  `services/reminders/answers.ts`; the ETAPI routes `/etapi/notifications/{id}/snooze` and
  `.../dismiss` call the first two for programs ([producers.md](producers.md)). A new way to
  answer a card calls them too, and never writes the state or the entry itself.
- The core side raises with `handler: "trilium:<area>"` and IDs `trilium:<area>:<key>`
  ([producers.md](producers.md)).

## Buttons on a backend notification

A backend script, core or an ETAPI client raises the notification with `actions` and `handler`,
and the client registers the handler: a frontend script, or the store for a built-in one. On a
device where no window registered it, the buttons stay hidden.

## Sensitive notifications

When the raise passed no private text, the captions are not public: the buttons show "Action 1",
"Action 2" by their position, and the handler still receives each `action.id`
([sensitive-notifications.md](sensitive-notifications.md)).

## Edge cases

- **A second press runs the handler again.** Buttons are not disabled while a handler runs, so a
  handler that writes must tolerate a repeat: check the state it is about to change first.
- **A handler registered in one window only**: other windows show the card without buttons, and a
  persistent notification offers _Dismiss anyway_ there.
- **A `shared` transient notification's buttons show in every window of its backend** that has the
  handler. When only the owner should act, create it in the `window` scope, or give the handler a
  name unique to the window ([transient-notifications.md](transient-notifications.md)).
- **A handler that only navigates** and returns nothing marks a standard notification read. An
  empty `{ update: {} }` leaves it unread, but still rewrites the row, which syncs and draws from
  the client's budget. A notification that must stay until it is answered is better persistent.
- **A notification without `noteId`, `link` or a handler** is not clickable at all.
- **Errors in a patch**: `{ update: { icon: "" } }` is refused as `invalid-input`. For a stored
  notification a toast says that the action failed; for a transient one the refusal is only
  logged, and the handle keeps the empty icon until a setter replaces it.
- **A handler of a notification that was dismissed elsewhere** while it ran: its dismissal does
  nothing, and its update is refused as `not-found` and dropped.
