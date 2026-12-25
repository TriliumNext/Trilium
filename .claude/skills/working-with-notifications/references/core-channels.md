# Core channels: surfaces that show notifications and act on them

A **core channel** has the notifications of an instance as they are now: the view, the transient
notifications, the counts and the progress. It follows every change, and it marks, dismisses and
presses. A **plain channel** (webhook, email, script) forwards one `high` notification or
reminder once, to a receiver outside Trilium. The two kinds stay side by side; this file is the first kind. The
Developer Guide page _Core notification channels_ is the overview.

Built in today: `trilium:panel` (the bell, the panel, the card, the toasts and the sound of a
window), `trilium:etapi` (ETAPI's list, its long poll, marks and dismissals), and
`trilium:desktop`, the system notifications of the desktop application, a backend channel in its
main process. Its companion `trilium:desktop-companion` runs in each window: it reports the
handlers of the window and the filters of its [render hooks](render-hooks.md), runs the clicks and
the buttons that the main process passes to it, draws the icons that the main process asks for, and
applies the render hooks to a notification that it asks about. The
system notification shows the public text of a notification (`readNotificationText()`, scope
`public`) and never its private text, also with a protected session open, so that nothing private
stays in the system's history after a crash; a sensitive notification adds a hint to open Trilium.
On Linux the body is escaped, as Electron passes it to a server that reads `body-markup`. It shows
the buttons of any handler that a window reports, a script's included; `canRunHandler()` keeps a
built-in handler to Trilium's own notifications, and an action without a caption gets no button. A
progress shows as a bar on Windows and as a line of the text elsewhere. Windows, GNOME and KDE
show the banner of a notification that shows again, so there a change of the progress alone does
not show it again (`isProgressFollowed()`). The channel follows the feed from its connection to
its end, also with its option off, and shows the feed's progress, transient notifications
included, on the taskbar of each window (the Dock on macOS). Its icon is the glyph of the
notification's own icon, its note's or its category's, on a disc in the note's `#color`. The
window draws a note's color (`isNoteColor`) as a note's icon in the light TriliumNext theme, with
the HSL values of `--note-icon-custom-*` on its hue, or the theme's plain icon colors for a gray
(`getIconColors()` of the companion); the main process tracks no light or dark theme. A
sensitive notification, or one about a protected note, gets its category's icon without the
color, and one that becomes sensitive while it shows is closed at once. A window draws the
picture at the main process's request; the main process waits 400 ms for it, checks and caches
it, and shows the application's icon without it. A browser's or the phone's notifications would
be other surfaces.

Each display and each refresh of `channel.ts` takes the same steps: read the notification, ask a
window for its rendition when a hook selects it, load the picture of the icon, show. After each
wait the notification is read again (`prepare()`), so nothing old shows. A record keeps a
`PresentationPair` for each native object: the presentation of the **base**, which shows without a
hook, and what shows. A wake compares bases. A refresh that waits keeps its base in
`record.preparation`: a refresh for the same base ends, and one for another base takes its place.

## The pieces

| Piece | File |
| --- | --- |
| Contract and shared rules | `packages/commons/src/lib/notification_core_channels.ts` |
| Host of a window | `apps/client/src/services/notification_core_channels.ts` (`registerCoreChannel()`, `CoreChannelHost`) |
| Run of a press in a window (lazy) | `apps/client/src/services/notification_presses.ts` (`runPress()`, `openNotification()`) |
| `describe()` of a window (lazy) | `apps/client/src/services/notification_display.ts` (`describeNotification()`) |
| `trilium:panel` | `apps/client/src/widgets/notifications/panel_channel.ts`, read by the hooks of `widgets/react/hooks/notifications.ts` |
| Host of a backend | `packages/trilium-core/src/services/notifications/core_channels.ts` (`BackendNotificationHost`), registered through `registerCoreChannel()` of `services/notifications/index.ts` |
| Feed of a backend | `packages/trilium-core/src/services/notifications/feed_watcher.ts` (`FeedWatcher`) |
| Backend handlers | `packages/trilium-core/src/services/notifications/actions.ts` (`registerActionHandler()`) |
| `trilium:etapi` | `apps/server/src/etapi/notifications.ts`, with `notification_waits.ts` |
| `trilium:desktop` | `apps/desktop/src/services/system_notifications/`: `channel.ts` (the claim, the display and its end, the feed, the option, the progress on the taskbar), `presenter.ts` (one `electron.Notification`), `presentation.ts` (the base and what shows, the icon, the progress, the buttons and their digest, the XML of a toast and its arguments), `press_relay.ts` (the window of a press, the handler names and the hook filters of the windows, `PressGate`), `window_requests.ts` (a request that one window answers over IPC within a time), `icons.ts` (the pictures of the icons: the check, the cache, the files on Windows), `renditions.ts` (what the render hooks of a window make of a base) |
| `trilium:desktop-companion` | `apps/client/src/services/desktop_notifications.ts`, loaded by `app_startup.ts` in the desktop application; it draws an icon with `renderIconImage()` of `icon_glyphs.ts` |

Only built-in code registers a channel. Scripts and plugins have no API for it, on purpose: the
contract is not script API.

## The channel

```ts
const channel: FrontendNotificationChannel = {
    id: "trilium:<surface>",       // unique per host; a second registration of it throws
    actor: "user",                 // "program" for a program, such as ETAPI
    text: "public",                // "session" only for a surface drawn inside the window
    alertRank: 100,                // above the panel's 0 to be offered an alert before it
    connect(port) {
        const feed = port.getFeed();
        // ...draw from the feed...
        return port.subscribe((change) => { /* ...update from change.feed... */ });
    },
    presentAlert(alert, offer) { /* see "Alerts" */ }
};
const remove = registerCoreChannel(channel);
```

- `connect()` runs at once, inside `registerCoreChannel()`. What it returns runs at the removal.
- A backend host throws for a channel with `text: "session"`: a backend never gives private text.
- The panel registers when `panel_channel.ts` loads, which the bell's hooks cause at the first
  render. A surface whose code only some shells need loads behind `import()`; a module that
  becomes eager fails `pnpm dev:check-startup` (measure-startup-requests skill) until it is lazy
  or the allowlists are updated with `--update` after reading the failure.

## Text scopes

- `public`: no `protectedTitle`, no `protectedDescription`, and no title of a protected note,
  **also while a protected session is open**. The feed holds copies without the private fields
  (`toPublicNotification()`), and an alert and `describe()` read from that feed.
- `session`: the window's own objects, with the private text while the window has it. Only the
  panel uses it.

`readNotificationText()` of commons is the text rule of both scopes. `public` shows the title of a
note only for a notification that is not sensitive and a note that is known to be plain
(`isNoteProtected === false`); a sensitive notification gives its public text and
`isPrivateTextHidden`, and the surface adds its own hint (the panel's is
`notifications.enter-protected-session`, through `withPrivateTextHint()`).

## The port

| Member | Window | Backend |
| --- | --- | --- |
| `getFeed()` | the feed of the channel's scope | `getFeed({ nowMs })`, read at that moment |
| `subscribe(listener)` | every wake of the host | the same, while the watcher runs |
| `setState(refs, state)` | shows the marks at once, sends them 500 ms later with the others of that time | in batches of 500, in the caller's transaction |
| `dismiss(refs, reason)` | `user` drops only standard ones from the view; requests of 200; `refused` summed; a failed request stops, reloads the view and rejects | batches of 500, one transaction, `refused` summed |
| `markMatching(filter, state, reach?)` | waits for the whole view, sends at once, resolves after the posts | the service's `markMatching()` |
| `dismissMatching(filter, reach?)` | waits for the whole view, reloads after a dismissal (for the full warning) | the service's `dismissMatching()` |
| `getActions(n)` | the notification's own actions while a window handler runs them | the same for a backend handler, which can still refuse one, as that of reminders refuses `mark` |
| `invoke(target, action, options?)` | promise of an `ActionOutcome` | the outcome at once; `nowMs` in the options |
| more | `whenComplete()`, `describe()`, `render()`, `getRenderHookFilters()`, `hasDefaultAction()`, `hasHandler()`, `setSilent()`, `getHandlerNames()` | `getView({ nowMs })`, `find(id, { nowMs })`, `wakeIfDue({ nowMs, monotonicMs })`, `confirmAlert(key)`, `releaseAlert(key)` |

- **Refs are read once.** A `Set` or a generator serves; a later change of it does not count.
- **Any number of refs.** Each host splits them into the batches of its transport.
- **A selection call that waits for the view** rejects with the code of the failed load, and
  writes nothing, when the window could not load the whole view (`NotificationRequestError`).
- **A backend call** throws `NotificationError` for a refusal, as the service does, and
  `find()` refuses an ID of another form with `invalid-input`.

## The feed and its changes

```ts
interface NotificationFeed {
    notifications;              // the view, newest first
    transients;                 // oldest first
    pendingCount; unreadCount;  // the bell's number and its dot
    progress; hasIndeterminateProgress;
    isComplete;                 // a window: false until its first load finished
    limits;                     // { isFull, dailyBudgetReached }
    isSilent;
}
```

- Frozen, with every object in it. A notification whose fields did not change keeps its object,
  also across a reload, and so does a list where nothing changed: compare by reference.
- Until a window's feed is complete, `pendingCount` and `unreadCount` are the counts that the
  backend gave with the first page, as the bell has always shown them.
- `NotificationFeedChange`: `feed`, `cause` (`load`: a load published a page or swapped the view;
  `live`; `failed`: the read of the view threw, with `error`, and the feed is the last one),
  `isViewWake` (the stored view woke the host, rather than the transient notifications, a budget,
  Silent, a token's name, a handler or a render hook), `areHandlersChanged`, and the entries by
  `id`: `added`, `replaced` (a new generation; never for a transient notification), `updated`,
  `removed`. The change of a window (`FrontendFeedChange`) adds `areRenderHooksChanged`.
- A wake that found nothing different gives two empty lists. A listener is not called when it
  subscribes; it reads `getFeed()` first. A listener that throws is logged by the channel's ID
  and the next one is called.
- A port call made inside a listener runs at once, but the change it causes reaches the listeners
  only after every listener had the current change.

### The backend feed

The watcher keeps one read of the stored view per stamp (`getViewStamp()`), read with
`isTokenNameOmitted`, and reads every other input at each read of the feed:

| Input | Read | Wakes a listener | `isViewWake` |
| --- | --- | --- | --- |
| the view, `limits.isFull` | when `seq` grew or the clock left the span | 100 ms after the first change of a burst; at `validUntilMs` | yes |
| `etapiTokenName` | once per token among the producers, at each read | a token's entity event | no |
| transient notifications | at each read (`listTransients()` sweeps the expired) | beside each `transient-notifications` message | no |
| `limits.dailyBudgetReached` | at each read | when a counted raise turns a day old | no |
| `isSilent` | at each read | the option's entity event | no |

- A read of the view that throws keeps the old read and gives every listener `failed`; the
  watcher logs nothing, the listener reports it. Another input that throws keeps its last value
  and is logged by a code; it never fails a read.
- Nothing is armed without a listener. A read through `getFeed()` or `getView()` never calls a
  listener and never cancels a wake: the span of a wake is the one of the view that the listeners
  got last (`wakeStamp`), not the one of the kept read that serves the reads.
- `wakeIfDue({ nowMs, monotonicMs })` runs a wake of the view that is due at that one sample (a
  burst that ended, or a wall clock past the `wakeStamp` span) at once, and consumes it: the long
  poll calls it at each deadline so that one comparison serves the wake and the deadline.
- A spec that deletes rows without an entity change calls `watcher.dropKeptView()`
  (`clearNotifications()` of `apps/server/spec/etapi/notification_utils.ts` does).

## Alerts

The backend decides which generation gets an alert (`isAlertDue()`). It offers the alert to its
own channels that present alerts first (below), then sends `notification-alert` or
`reminder-summary` to every window, with what they claimed in `claimed`. A window's host waits up
to 5 s for the generation to reach its store, drops it when not pending, then offers the alert to
its channels one turn each, by `alertRank`, highest first (registration order within a rank).

```ts
presentAlert(alert, offer) {
    if (alert.isSilent || offer.earlier.isShown || !this.isWanted()) {
        return;                                    // no claim: the panel stands in
    }
    if (!offer.claim({ isShown: true })) {         // claim before any side effect
        return;
    }
    return this.display(alert.key);                // at the channel's pace
}
```

- A turn ends at the first of: the claim, the end of `presentAlert()` (return, promise or throw),
  one second. After it, `claim()` returns false and `offer.signal` aborts.
- In a window, a claim is final, and it is all the channel does for the alert. A display that fails
  after it is logged by the channel's ID; the alert is not offered again. A backend channel ends
  its claim instead (below).
- `offer.earlier` is what the channels before claimed, merged.
- Before displaying, read the generation from the feed again and display nothing once it left or
  is no longer pending; read `isSilent` again right before a sound.
- `isSilent` and `isSoundOn` bind every channel.
- A surface that every window of an application shares (the system's notification center) is a
  backend channel, as `trilium:desktop` is: the backend offers the alert to it once, and its claim
  reaches every window with the message. No window claims for it.

The panel claims at the start of its turn: the toast unless an earlier channel claimed `isShown`,
the ring unless one claimed `isSounded` (`AlertClaims` then picks the tab that rings, which reads
Silent again before it plays and shakes the bell either way).

### Alerts of a backend channel

`BackendNotificationHost.offerAlert()` gives each backend channel with `presentAlert()` one turn,
by rank, before the message goes to the windows. Without such a channel it reads nothing and
returns `{}`, so the message is the same as before.

- **A turn is synchronous.** It ends at the claim, or when `presentAlert()` returns or throws; a
  promise that it returns is not awaited. The host reads the alert from the public view before
  each turn and ends the offer once the generation is gone or no longer pending. A throw is logged
  by the channel's ID, and so is a turn over 50 ms.
- **A claim of `isShown` ends once.** The channel calls `port.confirmAlert(key)` when the system
  showed it and `port.releaseAlert(key)` when it did not. Neither within 10 s counts as released.
  Both return false for a key that the channel did not claim or whose claim ended: after a false
  `confirmAlert()`, the windows showed the toast, so the channel closes what it showed. Both also
  work in the turn: the host stores the pending offer before the first turn and runs `onSettled`
  only after `offerAlert()` returns, so the caller reserves the generations first.
- **`offer.settlesAtMs`** (`BackendAlertOffer`) is the end of those 10 s on the clock of
  `performance.now()`. The channel shows nothing of the claim after it.
- **A release sends the alert again**, with `isReoffer: true` and `claimed: { isSounded: true }`:
  the first offer rang already. Removing a channel releases its claims, and a new offer of a key
  releases the one that is pending.
- **`claimed` binds the windows of the desktop application** (`isBoundByBackendClaims()`, which
  reads `isElectron()`): their host starts `earlier` from it. Any other window starts from nothing,
  and drops a second offer of a key that it offered within ten minutes. A key whose generation
  did not reach the store as pending within 5 s is forgotten, so the second offer presents it.
- **The gate of the producer** hears `onAlertPending()` at a claim of `isShown`, then `onAlerted()`
  or `onAlertDropped()` at its end (producers.md). The summary of the reminders takes the same
  path in `ReminderAnnouncements.announce()`, and runs without a client while a backend channel
  presents alerts (`hasAlertPresenter()`).

### A press on a system notification

`trilium:desktop` runs no press itself: the main process focuses a window and passes it the
press, and the companion runs it through `port.invoke()` of the window, so a handler can ask for
more, as the reminders ask for the length of a snooze.

- **The window** is the last focused one that reported the notification's handler. A window that
  loads its page again keeps its handler names for 10 s, and a press that needs one waits there.
- **A window that reloads or crashes** passes its presses to another window, except those that
  its companion reported as started (`reportPressStarted()`, before the first `port.invoke()`):
  their handler can have saved changes, so `PressRelay` drops them and logs it.
- **A button names what the pressed object showed**: its index, ID and the `revision` of that
  presentation. A presentation shows again when a button's index, ID or caption changes, so a
  press of a replaced button is `stale`; a change of the revision alone keeps the buttons working.
- **A button whose handler is missing** waits up to 10 s in the companion for the handler to
  register, then runs once more. Nothing else runs in its place.
- **Windows** passes a press to `Notification.handleActivation()`, also for a toast that an ended
  process left. The arguments of a toast name its native ID and a digest of its buttons
  (`parseToastArguments()`); a button runs only while the digest matches the buttons that the
  notification shows now. `PressGate` lets each press through once: Windows passes a button
  twice, and a click of an activation waits 300 ms for a button of the same toast.

## Presses

```ts
const outcome = await port.invoke(notification, { index: 1, id: "apply" });  // a shown object
const later = await port.invoke({ id, raisedAt }, { index: 1, id: "apply", revision });  // a ref
```

- **A button is named by its place**, `{ index, id }`: two actions can share an ID.
- **A ref needs the `revision`** of the notification that showed the button; another revision is
  `stale`, since the producer can reorder the buttons within a generation. A shown object needs
  none: its handler gets that object and its own action at the index.
- Outcomes: `opened` (the default action opened the link or the note, and marked it read),
  `handled` (with the handler's `result`), `no-handler`, `not-found` (no generation of the ID),
  `stale` (another generation, another revision, or the button left its place), `failed` (with a
  code: the handler threw, or its result was refused). The host reports; the channel tells the
  user its own way (the panel's toast `notifications.handler-failed`).
- A window looks a ref up once `whenComplete()` settled, and a transient notification by its ID.
- A host runs the handlers of its own runtime, and never passes a press to another one (the relay
  of `trilium:desktop`, above, is outside the hosts): a window runs `registerActionHandler()` of
  its store; a backend runs backend handlers:

```ts
registerActionHandler("trilium:backup", (request) => {
    // request: { notification, action, index, input, actor, channelId, nowMs }
    return { outcome: "handled", result };       // or "stale" / "not-found"; throws its refusals
});
```

- The `trilium:` rule (`canRunHandler()`) holds on both: a built-in handler runs only for a
  notification with a `trilium:` ID from a built-in producer.
- The reminders' backend handler, under both names of `REMINDER_HANDLERS`, is `answerPress()` of
  `services/reminders/answers.ts`: `snooze` with `input.duration`, `dismiss` with `input.start`,
  the actor as the source. It refuses `mark` as `invalid-input`, since only a window plans the
  state of a task. ETAPI's answer
  routes and the AI tools keep calling `snoozeCard()` and `dismissCard()` directly; an answer names
  a card, not a button.

## Marks

A mark syncs and holds back a plain channel with a grace time, so it means the same everywhere:
showing marks nothing; `seen` is for a notification the user had in front of them and put away
(a card in view for a second, a toast or a system notification they closed); `read` is for one
they opened or answered. The default action marks read itself.

## `describe()` (window)

`port.describe(notification)` resolves the text of the channel's scope (loading the note
through froca) and the icon (its own, its note's or its category's), both after the
[render hooks](render-hooks.md) that are not live only, the buttons that a press runs
with their `ActionRef` (revision included) and the caption each shows, and `isClickable`. The
toast uses it; a surface not drawn by the panel's components does too. A surface with a base of
its own calls `port.render(notification, base)`, as the companion does for the main process.

## Testing

- **A window's host**: a `CoreChannelHost` over a `NotificationStore` of the spec, with channels
  that record their changes (`notification_core_channels.spec.ts`: `createHost()`, `connect()`,
  `presenter()`). Two hosts in one spec stand for two windows, and a fake arbiter between them.
- **The panel's components and toasts**: `vi.mock()` the host module with
  `apps/client/src/test/fake_notification_host.ts`, then drive `fakeHost.setFeed()`,
  `fakeHost.registerHandler()` and `fakeHost.offer(alert, earlier)`, and assert the spies of
  `fakePort`. After `vi.resetModules()`, take the fake through the mocked path, or the spec holds
  another instance than the panel.
- **A backend**: `feed_watcher.spec.ts` builds a `FeedWatcher` on a fake service (`createWatcher()`
  with `commit()`, `changeTransients()`, `emitEntityEvent()`); `core_channels.spec.ts` registers
  channels with a `BackendNotificationHost` over the real service. Both run on the server and the
  standalone runners.
- **The alerts of a backend**: `createAlertHost()` and `presenter()` of `core_channels.spec.ts`
  build a host of the spec's own and offer to it directly; `makeAlertHost()` of `service.spec.ts`
  gives a private service a host, for the messages and the calls of the gate; `startInstance()` of
  `reminders/summary.spec.ts` adds a channel whose `claim` the test sets, for the reservations.
- **The long poll**: `notification_waits.spec.ts` runs the real host and watcher on the fake
  service it builds, so the access checks, the 500 of a failed read and the deadlines run through
  the port.
- **`trilium:desktop`**: the specs next to each module of `apps/desktop/src/services/
  system_notifications/` mock `electron`. `channel.spec.ts` has a `FakeNotification` class that
  records its options and emits the events a spec asks for, fake windows, and `process.platform`
  set per case with `Object.defineProperty()`. Its `fakeHooks()` is a window that the spec answers
  for, over the real `NotificationRenditions`. The companion's spec is
  `apps/client/src/services/desktop_notifications.spec.ts`.

## Traps

- `Omit<NotificationAlert, …>` collapses the union to its common keys; spell the two bodies out.
- `as const` makes an `actions` array readonly, which `TriliumNotification` refuses.
- The Silent switch reaches a window's host through `options.subscribe()`, which fires on every
  `options.set()`: a local save, its revert, and the entity change that `froca_updater.ts` applies.
- A window's store keeps the code of a failed load from `internal` on; it is read only while the
  view is not whole.