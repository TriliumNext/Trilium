# Render hooks: showing more than the stored text

A **render hook** is a function of a window that changes how a notification shows, and leaves the
stored notification as it is. It changes the title, the description, the icon, the progress and its
label, and it adds classes to the title and the description of a card. Use one for information that
changes after the raise, such as the time that has passed or the time left. To change what is
stored, call `update()`.

A hook never changes the buttons, the order of the cards, or the info line and the time of a card.
Its text keeps the context of the stored one and adds to it: the buttons, the channels and _Copy
notification message_ still show or send the stored notification.

Only built-in code of the client registers a hook. Scripts and plugins have no API for it, and
neither does the backend. The rules are in `packages/commons/src/lib/notification_render_hooks.ts`.
The hook to read as an example is `DUE_CARD_HOOK` of `apps/client/src/services/reminder_cards.ts`,
which writes how far a due date is in place of the stored date, and repeats the date in that line.

## Registering

```ts
import { t } from "./i18n.js";
import notificationStore from "./notifications.js";

/** The card of a backup that runs shows for how many minutes it has run. */
export function registerBackupHook() {
    return notificationStore.registerRenderHook({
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
}
```

- Register it once per window, next to the handlers in `app_startup.ts`, before
  `notificationStore.start()`. A new eager module shows in `pnpm dev:check-startup`
  (measure-startup-requests skill).
- A hook that is live only shows on the cards of the panel alone, so the panel can register it
  when it loads and nothing is added to the start, as `NotificationPanel.tsx` does with
  `registerReminderCardHooks()` of `services/reminder_cards.ts`.
- `render()` is synchronous, so a hook that needs a heavy module registers after an `import()` of
  that module. The cards draw again at the registration; a toast or a system notification that
  shows already keeps what it shows.
- `registerRenderHook()` returns the function that removes the hook. A second hook with the same
  `name` takes the place of the first one, and the older remover then does nothing.
- It throws `NotificationRequestError` with the code `invalid-input` for a hook that fails a check,
  and an `Error` at the 51st distinct filter of the window (`MAX_RENDER_FILTERS`). Hooks that share
  a filter count once, and those that are live only do not count.

## The filter

| Field | Selects |
| --- | --- |
| `tag` | the notifications with this tag |
| `tagPrefix` | the notifications whose tag starts with it, for tags that contain data; not together with `tag` |
| `handler` | the notifications that name this handler |

A filter has at least one field, each one a token, and a notification matches every field that is
given. A tag or a handler with the prefix `trilium:` selects a notification only when it has a
`trilium:` ID and a built-in producer, so a hook of a feature never changes the notification of a
script that borrowed the name. A transient notification has no tag, so only `handler` selects it.

## `render()` and its patch

`render()` gets `notification`, `rendition` (what the surface shows so far), `scope` (`session` on a
card and a toast, `public` for a system notification) and `nowMs`. Both objects are frozen. In
the scope `public`, the notification has no private text. On a card, `nowMs` moves on at each
whole minute of the clock. It is never before the `raisedAt` of the card's notification, which a
backend whose clock runs ahead can date later.

**It is pure, synchronous and fast.** It runs at each draw of a card that it selects, of which the
panel can have hundreds, so it reads only its context and what never changes, and it takes the
time from `nowMs`. What it reads elsewhere draws no card again.

It returns the fields to change, or `null` for none:

| Field | Refused | Removed with |
| --- | --- | --- |
| `title` | an empty text, a line break or another control character | never |
| `description` | a control character other than a line break | `null` or `""` |
| `icon` | anything but classes | never |
| `progress` | a number above 1, or not finite; a negative one shows a moving bar | `null` |
| `progressLabel` | a line break or another control character | `null` or `""` |
| `titleClass`, `descriptionClass` | a class that starts with `notification-`, by which the panel finds the parts of a card | never: the classes of all hooks add up |

- **A patch applies whole or not at all.** An unknown field refuses it, `actions` and `state`
  included, and so does a promise.
- **A line above the text**: put it first in `description`, before a line break. A card draws the
  first line of a description as `.notification-card-description-lead`, which also describes the
  card to assistive technology, so `descriptionClass` can style that line alone.
- **The hint of a private text that is hidden** is in the `description` that a hook gets on a card.
  The card adds it again after a hook that removed the description. A hook that replaces a line of
  the stored text checks first that `rendition.description` is the `description` or the
  `protectedDescription` of the notification, or it drops the hint.
- **A date in the text** has no bidi control character, which a card shows as `[U+200F]`. In Arabic,
  `formatDateTime()` with the style `medium` and the numeric formats have some, and
  `formatShortDate()` has none.
- A rendition takes at most 8 KiB as JSON, or the size of its base if that is larger.
- A label shows only with a progress, so a hook that adds a progress gives its label too.
- Several hooks run in the order of their registration, each on the `rendition` of the one before.
- A hook that throws or returns a refused patch changes nothing, and the next one runs. The console
  names it once for each kind of failure.

## Where a hook applies

| Surface | Hooks | Draws again |
| --- | --- | --- |
| a card, stored or transient (`CardMain` of `NotificationCard.tsx`) | all | at each whole minute of the clock, at a change of its notification or of the title or the icon of its note, when a protected session opens, when a handler is registered, and when a hook is registered or removed |
| a toast, and any surface that uses `port.describe()` | those that are not live only | when its notification changes |
| a system notification of the desktop application | those that are not live only, applied by one window | when its base changes |

The classes show on a card only; style them in the CSS file of the feature. The bell, the taskbar,
ETAPI and the plain channels have the stored notification.

### Live only

A toast, and above all a system notification, can stay on screen long after it was drawn. Set
`isLiveOnly` when the output depends on anything that changes without the notification:

- the time;
- `notification.state`: a mark changes no `revision`;
- the actions, which the base of a system notification does not have;
- the progress, in a **text** such as "20% copied": on Windows, GNOME and KDE a change of the
  progress alone shows nothing again, so the text would stay. A patch of `progress` itself needs no
  flag.

### System notifications

The main process has no hooks. The companion of each window reports the filters of the hooks that
are not live only, together with its handlers. Before the main process shows a notification that a
filter selects, it asks one window what the hooks make of its **base**, which is what shows without
a hook (`renditions.ts`, over `window_requests.ts`). The window answers with a patch, which
`applyRenderPatch()` checks again in the main process. After 400 ms without an answer, the base
shows.

- The result is a snapshot. The channel compares bases, so a wake that leaves the base as it is asks
  nothing and shows nothing again.
- An answer counts only for the revision and the base that the window was asked about. A notification
  that changed during the wait is asked about again, until the claim of its first display ends.
- No window is asked about a sensitive notification, or about one of a protected note.
- `rendition.progress` is in whole percent there, such as `0.2` for a stored `0.204`.

## Testing

- **A hook of a feature**: export the hook, or the function that makes its text, and call
  `render()` with a context of the spec, as `reminder_cards.spec.ts` does. For the filter and the
  checks too, pass the hook to
  `applyRenderHooks([ hook ], notification, base, { scope, isLive, nowMs }, onFailure)`.
- **On a card**: `NotificationCard.spec.tsx` registers hooks on `notificationStore` and draws with
  `apps/client/src/test/fake_notification_host.ts`. The store is one object for the whole spec
  file, so each test removes its hooks.
- **A change of the rules**: add a case to `NOTIFICATION_RENDER_FIXTURES`
  (`packages/commons/src/lib/notification_render_fixtures.ts`). The specs of the rules, of the
  companion and of the main process read the same cases, so a card and a system notification stay
  equal.
- **The desktop channel**: `fakeHooks()` of `channel.spec.ts` stands for a window whose hooks select
  the tag `hooked`: `requests()` gives what the window was asked, and `answer(patch)` answers it.
- **In the running app**: in the console of a page of the development server, import the store with
  the URL that the Network tab shows for `services/notifications.ts`, and call
  `registerRenderHook()` on its default export. Another URL of the same file loads a second store,
  whose hooks no card uses.
