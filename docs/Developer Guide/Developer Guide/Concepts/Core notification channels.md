# Core notification channels
A core notification channel is a surface that has the notifications of an instance as they are now, and acts on them: it follows every change, marks notifications seen or read, dismisses them and runs their buttons. The bell with its panel and its toasts is one, and so is the ETAPI adapter.

## Two kinds of channel

Trilium has two kinds of notification channel, which answer two different questions:

|  | Plain channel | Core channel |
| --- | --- | --- |
| Question | Whom to tell when nobody looked | What is there now, to show and to answer |
| Examples | The webhook, the email channel, a code note with `#notificationChannel` | `trilium:panel` in each window, `trilium:etapi` on the server |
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
| `getActions(notification)` | Gives the actions that a press through this host can run. |
| `invoke(target, action, options?)` | Runs a button, or the default action for `null`. |

A call takes any number of refs and reads them once. The host splits them into the batches of its transport.

A frontend port returns promises, and adds `whenComplete()`, `describe()`, `hasDefaultAction()`, `hasHandler()` and `setSilent()`. A backend port is synchronous and runs in the transaction of the caller, and it adds `getFeed({ nowMs })`, `getView({ nowMs })`, `find(id, { nowMs })` and `wakeIfDue({ nowMs, monotonicMs })`.

### The feed and its changes

A feed holds the view (newest first), the transient notifications (oldest first), `pendingCount`, `unreadCount`, `progress`, `hasIndeterminateProgress`, `isComplete`, `limits` and `isSilent`. It is frozen, with everything in it. A host keeps the object of every notification whose fields did not change, also across a reload, so a surface compares notifications by reference.

At each wake, a listener gets a `NotificationFeedChange`: the new feed, a `cause` (`load`, `live` or `failed`), `isViewWake`, `areHandlersChanged`, and the entries that changed, by `id`:

*   `added`: an `id` that the view did not show.
*   `replaced`: a new generation of the `id`, with another `raisedAt`. A transient notification is never replaced.
*   `updated`: the same generation with another field, such as its text, icon, progress, actions, state or private text.
*   `removed`: the view shows no generation of the `id` any more.

A wake that found nothing different gives two empty lists. A listener is not called when it subscribes, so it reads `getFeed()` first.

### Alerts

An alert is offered to the channels of a window, one turn each, by `alertRank`, highest first. Each channel gets `offer.earlier`, which is what the channels before it claimed. A turn ends at the first of: the claim, the end of `presentAlert()`, or one second. After that, `claim()` returns `false` and `offer.signal` is aborted.

*   Claim before any side effect: show or sound nothing before `claim()` returned `true`, and nothing at all once it returned `false`.
*   A claim is final. A display that fails after its claim is logged, and the alert is not offered again.
*   The display follows the claim at the pace of the channel. Read the generation from the feed again right before showing it, and show nothing once it left the feed or is no longer pending.
*   `isSilent` and `isSoundOn` bind every channel: nothing that interrupts while the device is silent, and no sound while it is silent or while sound alerts are off.

The panel has the rank 0 and comes last, so it stands in for a channel that did not claim. A surface that several windows share, such as the notification center of the system, needs one arbiter that sees every window, such as the main process of the desktop app or a service worker. The arbiter displays only after the claim of a window was accepted.

### Presses

A button is named by its place among the actions, `{ index, id }`, since two actions can share an ID. A press by a ref (`{ id, raisedAt }`) also carries the `revision` of the notification that showed the button. A host checks a press against the generation that its feed shows, with `checkPress()` of commons, and answers with an `ActionOutcome`: `opened`, `handled`, `no-handler`, `not-found`, `stale` or `failed`.

A host runs the handlers of its own runtime. A window runs the handlers that `registerActionHandler()` of its store registers. A backend runs the backend handlers of `packages/trilium-core/src/services/notifications/actions.ts`, which only built-in code registers. The reminders register `trilium:reminders` there, with `answerPress()` of `services/reminders/answers.ts`, which shares the command path of the reminders with the ETAPI routes and the AI tools. A backend has nothing to open, so a click through a backend port answers `no-handler`. A press does not cross from one runtime to the other.

## Marks

A mark means the same from every surface, since it syncs and holds back the plain channels:

*   Showing a notification marks nothing.
*   `seen` is for a notification that the user had in front of them and put away, such as a card in view for a second or a toast that the user closed.
*   `read` is for a notification that the user opened or answered. The default action marks it read itself.

## The built-in channels

| Channel | File | Text | Actor |
| --- | --- | --- | --- |
| `trilium:panel` | `apps/client/src/widgets/notifications/panel_channel.ts` | `session` | `user` |
| `trilium:etapi` | `apps/server/src/etapi/notifications.ts` | `public` | `program` |

`trilium:panel` is the bell, the panel, the card, the toasts and the sound. The hooks of `widgets/react/hooks/notifications.ts` read its feed, and no file of the panel imports the store.

`trilium:etapi` serves the list of ETAPI, its long poll, the marks and the dismissals. Its answers to reminders call the own commands of the reminders, which name a card rather than a button.

## Writing a surface

1.  Choose the runtime that drives the surface, and the text scope: `public`, unless the surface is drawn inside the window.
2.  In `connect()`, read `port.getFeed()`, then subscribe and update the surface from each change. Return the function that unsubscribes.
3.  To present alerts, give the channel an `alertRank` above 0 and implement `presentAlert()`: decide, claim, then display. Read `offer.earlier` to leave alone what an earlier channel claimed.
4.  Mark `seen` and `read` with the meanings above, and press through `port.invoke()`.
5.  Register the channel where its runtime starts. Load code that only some shells need with a dynamic `import()`, and check `pnpm dev:check-startup` for a module that became eager.

For the specs, a fake channel on a real host covers a case of the contract: `notification_core_channels.spec.ts` in the client, and `core_channels.spec.ts` and `feed_watcher.spec.ts` in core, which run under the server and the standalone runners. The specs of the panel mock the host with `apps/client/src/test/fake_notification_host.ts`.