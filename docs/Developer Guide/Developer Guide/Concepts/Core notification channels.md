# Core notification channels
A core notification channel is a surface that has the notifications of an instance as they are now, and acts on them: it follows every change, marks notifications seen or read, dismisses them and runs their buttons. The bell with its panel and its toasts is one, and so are the ETAPI adapter and the system notifications of the desktop app.

## Two kinds of channel

Trilium has two kinds of notification channel, which answer two different questions:

|  | Plain channel | Core channel |
| --- | --- | --- |
| Question | Whom to tell when nobody looked | What is there now, to show and to answer |
| Examples | The webhook, the email channel, a code note with `#notificationChannel` | `trilium:panel` in each window, `trilium:etapi` on the server, `trilium:desktop` in the desktop app |
| Notifications | `high` ones and the `persistent` ones of the category `reminder`, once each, at most 23 hours after their `raisedAt` | The whole view and the transient notifications, with every change |
| Direction | One way, to a receiver outside Trilium | Both ways: it marks, dismisses and presses |
| Created by | The user, as a synced record, or a script | Built-in code, when its runtime starts |
| Text | Public | Public, or also the private text for the panel |

The plain channels are described in the User Guide, on the page _Notification channels_. A closed app stays a matter for plain channels, since a core channel needs a running host.

## Hosts

Each runtime has a host, and a channel registers with the host of the runtime that drives its surface:

| Host | File | Works over | Instances |
| --- | --- | --- | --- |
| Frontend host | `apps/client/src/services/notification_core_channels.ts` | The store of the window, `services/notifications.ts` | One per window |
| Backend host | `packages/trilium-core/src/services/notifications/core_channels.ts` | `NotificationService`, through the feed watcher (`feed_watcher.ts`) | One per backend |

`registerCoreChannel(channel)` connects the channel at once and returns the function that removes it. A second channel with an `id` that is registered is refused, and so is a backend channel that asks for the `session` text. In core, `registerCoreChannel()` is exported by `services/notifications/index.ts`. Only built-in code registers a channel: neither scripts nor plugins have an API for it.

The windows of a backend are not channels of that backend. They stay its clients over REST and the WebSocket.

## The contract

The types and the rules that both hosts share are in `packages/commons/src/lib/notification_core_channels.ts`.

```typescript
interface CoreNotificationChannel<P extends CoreNotificationPort> {
    readonly id: string;                    // "trilium:<surface>" for a built-in one
    readonly actor: "user" | "program";     // who presses through it
    readonly text: "public" | "session";    // which text it gets
    readonly alertRank?: number;            // the panel has 0
    connect(port: P): void | (() => void);
    presentAlert?(alert: NotificationAlert, offer: AlertOffer): void | Promise<void>;
}
```

### Text scopes

*   `public` has no private text of a sensitive notification and no title of a protected note, also while a protected session is open. Every backend channel and every surface outside the window take it, since a notification center or a lock screen keeps what it shows.
*   `session` exists in a window only. It is the text that the panel shows, with the private text while the window has it.

The feed, an alert and `describe()` follow the scope of the channel. `readNotificationText()` of commons is the text rule of both scopes.

### The port

| Member | What it does |
| --- | --- |
| `getFeed()` | Gives the feed as the host has it now. |
| `subscribe(listener)` | Calls the listener at each wake of the host. Returns the function that unsubscribes. |
| `setState(refs, state)` | Marks the generations `seen` or `read`. |
| `dismiss(refs, reason)` | `user` is _Remove_, which leaves a persistent notification. `force` is _Dismiss anyway_. |
| `markMatching(filter, state, reach?)` | Marks every notification that the filter selects. _Mark all as read_ passes `{}`. |
| `dismissMatching(filter, reach?)` | Dismisses the standard notifications that the filter selects. _Clear all_ passes `{}`. |
| `getActions(notification)` | Gives the actions of the notification when a handler of this host runs them. A handler can still refuse one of them. |
| `invoke(target, action, options?)` | Runs a button, or the default action for `null`. |

A call takes any number of refs and reads them once. The host splits them into the batches of its transport.

A frontend port returns promises, and adds `whenComplete()`, `describe()`, `hasDefaultAction()`, `hasHandler()` and `setSilent()`. It also has `render()` and `getRenderHookFilters()`, which give access to the [render hooks](#render-hooks) of the window. A backend port is synchronous and runs in the transaction of the caller, and it adds `getFeed({ nowMs })`, `getView({ nowMs })`, `find(id, { nowMs })` and `wakeIfDue({ nowMs, monotonicMs })`. It also has `confirmAlert(key)` and `releaseAlert(key)`, which [end a claim](#alerts-of-a-backend-channel).

### The feed and its changes

A feed holds the view (newest first), the transient notifications (oldest first), `pendingCount`, `unreadCount`, `progress`, `hasIndeterminateProgress`, `isComplete`, `limits` and `isSilent`. It is frozen, with everything in it. A host keeps the object of every notification whose fields did not change, also across a reload, so a surface compares notifications by reference.

At each wake, a listener gets a `NotificationFeedChange`: the new feed, a `cause` (`load`, `live` or `failed`), `isViewWake`, `areHandlersChanged`, and the entries that changed, by `id`:

*   `added`: an `id` that the view did not show.
*   `replaced`: a new generation of the `id`, with another `raisedAt`. A transient notification is never replaced.
*   `updated`: the same generation with another field, such as its text, icon, progress, actions, state or private text.
*   `removed`: the view shows no generation of the `id` any more.

A wake that found nothing different gives two empty lists. A listener is not called when it subscribes, so it reads `getFeed()` first. In a window, the change also has `areRenderHooksChanged`, which is true after a render hook is registered, replaced or removed.

### Alerts

The backend decides which notification gets an alert. It offers the alert to its own channels first, then sends it to every window with what its channels claimed. Each host offers the alert to its channels, one turn each, by `alertRank`, highest first. Each channel gets `offer.earlier`, which is what the channels before it claimed.

In a window, a turn ends at the first of: the claim, the end of `presentAlert()`, or one second. On the backend, a turn is synchronous: it ends at the claim, or when `presentAlert()` returns, without waiting for a promise that it returns. After the turn, `claim()` returns `false` and `offer.signal` is aborted.

*   Claim before any side effect: show or sound nothing before `claim()` returned `true`, and nothing at all once it returned `false`.
*   In a window, a claim is final. A display that fails after its claim is logged, and the alert is not offered again. A backend channel [ends its claim](#alerts-of-a-backend-channel) instead.
*   The display follows the claim at the pace of the channel. Read the generation from the feed again right before showing it, and show nothing once it left the feed or is no longer pending.
*   `isSilent` and `isSoundOn` bind every channel: nothing that interrupts while the device is silent, and no sound while it is silent or while sound alerts are off.

The panel has the rank 0 and comes last, so it stands in for a channel that did not claim. In the windows of the desktop app, `offer.earlier` starts from what the backend claimed, so the panel shows no toast for an alert that a backend channel shows. A browser connected to the desktop app runs on another device, so it starts from nothing and shows its toast.

### Alerts of a backend channel

A backend channel shows an alert after its turn, so its claim of `isShown` ends later, in one of three ways:

*   `port.confirmAlert(key)` reports that the system showed the alert.
*   `port.releaseAlert(key)` gives the alert back. The backend sends the alert to the windows again, with `isReoffer: true` and `claimed: { isSounded: true }`, so their panel shows the toast and does not ring.
*   With neither call within 10 seconds, the claim counts as released. `offer.settlesAtMs` is the end of these 10 seconds, on the clock of `performance.now()`, and the channel shows nothing of the claim after it.

Both calls return `false` for a key that the channel did not claim, or whose claim already ended. After a `false` from `confirmAlert()`, the windows showed the toast, so the channel closes what it showed. Removing a channel releases its claims. A channel can also call them in its turn: the backend acts on the end of a claim only after the last turn.

A reminder that a backend channel claims counts as announced only when the claim is confirmed. The summary of the reminders that came due while Trilium was closed takes the same path. While a backend channel presents alerts, the backend offers the summary to it even when no window is open.

### Presses

A button is named by its place among the actions, `{ index, id }`, since two actions can share an ID. A press by a ref (`{ id, raisedAt }`) also carries the `revision` of the notification that showed the button. A host checks a press against the generation that its feed shows, with `checkPress()` of commons, and answers with an `ActionOutcome`: `opened`, `handled`, `no-handler`, `not-found`, `stale` or `failed`.

A host runs the handlers of its own runtime. A window runs the handlers that `registerActionHandler()` of its store registers. A backend runs the backend handlers of `packages/trilium-core/src/services/notifications/actions.ts`, which only built-in code registers. The reminders register the handlers of their two classes there, `trilium:reminders` and `trilium:reminders:due`, with `answerPress()` of `services/reminders/answers.ts`, which shares the command path of the reminders with the ETAPI routes and the AI tools. It refuses the `mark` button of a due date, since only a window plans the state of a task. A backend has nothing to open, so a click through a backend port answers `no-handler`. A press stays in the runtime of its host: the desktop app [relays the presses](#the-built-in-channels) on its system notifications to a window itself.

## Marks

A mark means the same from every surface, since it syncs and holds back the plain channels:

*   Showing a notification marks nothing.
*   `seen` is for a notification that the user had in front of them and put away, such as a card in view for a second, or a toast or a system notification that the user closed.
*   `read` is for a notification that the user opened or answered. The default action marks it read itself.

## Render hooks

A render hook is a function of a window that changes how the surfaces of the window show a notification. It can change the title, the description, the icon, the progress and the label of the progress. A hook can also add classes to the title and the description of a card. The stored notification stays as it is, and so do its buttons.

Use a render hook for information that changes after the raise, such as the time that is left until an event. The new text keeps the context of the stored text and adds to it. To change the stored text, call `update()` instead.

Only built-in code of the client registers a render hook, with `registerRenderHook()` of `apps/client/src/services/notifications.ts`. For example, this hook adds a line to the notification of a backup, which shows for how many minutes the backup has run:

```typescript
const remove = notificationStore.registerRenderHook({
    name: "trilium:backup:elapsed",
    filter: { tag: "trilium:backup:running" },
    isLiveOnly: true,
    render({ notification, rendition, nowMs }) {
        if (notification.type === "transient") {
            return null;
        }
        const raisedAtMs = Date.parse(notification.raisedAt.replace(" ", "T"));
        const minutes = Math.floor((nowMs - raisedAtMs) / 60_000);
        const elapsed = t("backup.running-for", { count: minutes });
        return { description: [ rendition.description, elapsed ].filter(Boolean).join("\n") };
    }
});
```

The cards of due dates are the example in the application. The hook in `apps/client/src/services/reminder_cards.ts` writes the time that is left and the date, such as _Due in 3 days (Dec 25, 2026)_, in place of the first line of the stored text, which has the date alone. The lines below stay. Its class sets the color of this line alone, because the card draws the first line of a description in an element of its own, `notification-card-description-lead`.

The function that `registerRenderHook()` returns removes the hook. The cards in the panel draw again at each registration and at each removal.

| Field | Meaning |
| --- | --- |
| `name` | The name of the hook in the console. A second hook with the same name replaces the first one. |
| `filter` | The notifications that the hook applies to, by `tag`, `tagPrefix` or `handler`. It has at least one of these fields, and a notification has to match every field that is given. |
| `isLiveOnly` | Whether the result goes out of date by itself. Only a surface that draws a notification again as time passes applies such a hook. |
| `render()` | Returns a patch with the fields to change, or `null` to change nothing. |

The types and the rules are in `packages/commons/src/lib/notification_render_hooks.ts`. A filter that names a `trilium:` tag or handler selects only the notifications of Trilium itself.

### What a render hook returns

`render()` gets the notification, the text scope of the surface, the current time as `nowMs`, and the _rendition_, which is what the surface shows so far. It has to be synchronous and fast, because it runs each time the panel draws. It also has to be pure: it reads only what it gets and what never changes.

*   The fields of a patch pass the same checks as the fields of a raise. If one of them fails, the whole patch is refused. A patch with an unknown field, such as `actions`, is refused too.
*   `null` removes the description, the progress or its label. A title and an icon can be replaced, but not removed.
*   A class cannot start with `notification-`, because the panel finds the parts of a card by these classes.
*   Several hooks can select the same notification. They run in the order of their registration, each on the rendition of the one before.
*   A hook that throws, or whose patch is refused, changes nothing. The console names it once, and the other hooks still run.

### Where render hooks apply

| Surface | Hooks | When it draws again |
| --- | --- | --- |
| A card in the panel, also of a transient notification | All of them | Each minute, at each change of the feed, and when a hook is registered or removed |
| A toast | Those without `isLiveOnly` | When its notification changes |
| A system notification of the desktop app | Those without `isLiveOnly` | When its notification changes what it shows |

`port.describe()` gives the result of the hooks, so a surface that shows a description needs no code of its own for them. ETAPI, the plain channels and _Copy notification message_ use the stored text.

A hook needs `isLiveOnly` when its result depends on something that changes without the notification, such as the time or whether the notification is read. Otherwise, a system notification can show an old text for days.

### Render hooks on a system notification

The main process of the desktop app has no render hooks, so it asks a window:

1.  Each window reports the filters of its render hooks to the main process, together with its handlers.
2.  Before the main process shows a notification that one of the filters selects, it sends the _base_ of the notification to one window. The base is what the system notification shows without a hook.
3.  The window applies its hooks and answers with a patch. The main process checks the patch by the same rules, and shows the result.

If no answer comes within 400 milliseconds, the main process shows the base. It asks a window again only when the base changes, because Windows, GNOME and KDE show the banner of a notification each time it shows again. The main process never asks a window about a sensitive notification.

## The built-in channels

| Channel | File | Text | Actor |
| --- | --- | --- | --- |
| `trilium:panel` | `apps/client/src/widgets/notifications/panel_channel.ts` | `session` | `user` |
| `trilium:etapi` | `apps/server/src/etapi/notifications.ts` | `public` | `program` |
| `trilium:desktop` | `apps/desktop/src/services/system_notifications/channel.ts` | `public` | `user` |
| `trilium:desktop-companion` | `apps/client/src/services/desktop_notifications.ts` | `public` | `user` |

`trilium:panel` is the bell, the panel, the card, the toasts and the sound. The hooks of `widgets/react/hooks/notifications.ts` read its feed, and no file of the panel imports the store.

`trilium:etapi` serves the list of ETAPI, its long poll, the marks and the dismissals. Its answers to reminders call the own commands of the reminders, which name a card rather than a button.

`trilium:desktop` shows the alerts as system notifications from the main process of the desktop app, so it works also while every window is hidden. It is a backend channel with the rank 100. It claims `isShown`, and also `isSounded` while sound alerts are on and no window of the app is on screen. A system notification shows the public text of the notification, as `readNotificationText()` gives it for the `public` scope, and never its private text, because the system can keep it in its history after a crash. A sensitive notification adds a hint to open Trilium. It also shows the buttons of each handler that a window reports, and the progress. A window can [change what it shows](#render-hooks-on-a-system-notification) with a render hook.

`trilium:desktop-companion` runs in each window of the desktop app. It reports the handlers and the render hooks of its window to the main process. It runs the clicks and the buttons that the main process passes to it, draws the icons that the main process asks for, and applies the render hooks to a notification that the main process asks about. For a press on a system notification, the main process shows a window and passes the press to it. The press then runs through the host of that window, as a press on the card in the panel does. A handler can then ask for more, as the reminders ask for the length of a snooze. When the window reloads or crashes, the main process passes the press to another window only if the companion had not started to run it, so one press never runs a handler twice.

## Writing a surface

1.  Choose the runtime that drives the surface, and the text scope: `public`, unless the surface is drawn inside the window.
2.  In `connect()`, read `port.getFeed()`, then subscribe and update the surface from each change. Return the function that unsubscribes.
3.  To present alerts, give the channel an `alertRank` above 0 and implement `presentAlert()`: decide, claim, then display. Read `offer.earlier` to leave alone what an earlier channel claimed. On the backend, end each claim of `isShown` with `confirmAlert()` or `releaseAlert()`.
4.  Mark `seen` and `read` with the meanings above, and press through `port.invoke()`.
5.  Register the channel where its runtime starts. Load code that only some shells need with a dynamic `import()`, and check `pnpm dev:check-startup` for a module that became eager.

For the specs, a fake channel on a real host covers a case of the contract: `notification_core_channels.spec.ts` in the client, and `core_channels.spec.ts` and `feed_watcher.spec.ts` in core, which run under the server and the standalone runners. The specs of the panel mock the host with `apps/client/src/test/fake_notification_host.ts`. For `trilium:desktop`, the specs next to its modules mock `electron` with a fake `Notification` class that records its options and emits the events that a spec asks for. The cases of `notification_render_fixtures.ts` in commons cover the render hooks. The specs of commons, of `trilium:desktop-companion` and of `trilium:desktop` read the same cases, so a card and a system notification show the same.