# Built-in channel types: adding one in code

A built-in channel type is code of Trilium that the user creates channels of in the channels
card, as the webhook and the email channel are. Script channels need no code change
([channel-scripts.md](channel-scripts.md)); add a type when a destination needs what a script
cannot have: credentials kept out of the database, a network policy, a dialog of its own.

Two types implement the contract. The webhook is the simple path: one attempt counted at its
start, no limits of its own. The email type shows what a type adds when an attempt costs
something outside Trilium: a handoff, deferred and permanent failures, a sign-in, and limits kept
in the keyring.

| Piece | Webhook | Email |
| --- | --- | --- |
| The type | `apps/server/src/services/notifications/webhook.ts` | `apps/server/src/services/notifications/email/email_channel.ts` |
| Its entries in the keyring | `notification_secrets.ts` beside it | `email/email_settings.ts` |
| Its routes | `apps/server/src/routes/api/notification_secrets.ts` | `apps/server/src/routes/api/notification_email.ts` |
| What it sends | a body template, `body_template.ts` of core | a fixed text, `email/message.ts` |
| Its dialog | `WebhookDialog.tsx` | `EmailDialog.tsx` |
| Its User Guide page | _Notification channels_ | _Notification channels_ → _Email channels_ |

Shared by both: the contract (`packages/trilium-core/src/services/notifications/channels/types.ts`),
the registry (`registry.ts` beside it), the items in the keyring
(`apps/server/src/services/notifications/channel_secrets.ts`), and the card with its table of
types (`ChannelsCard.tsx` and `channel_types.tsx` in
`apps/client/src/widgets/type_widgets/options/notification_channels/`).

## The contract

```ts
export interface NotificationChannelType {
    readonly type: string;
    readonly title: string;
    readonly icon: string;
    readonly reportsHandoff?: boolean;
    isAvailable(): boolean;
    checkConfig(config: unknown): NotificationChannelConfig;
    getAddressState(channelId: string): ChannelAddressState | null | "unknown";
    send(request: ChannelSendRequest): Promise<void>;
    forget?(channelId: string): void;
    getProblem?(channelId: string): NotificationDeliveryErrorCode | null;
}
```

- **`type`**: a token, stored in each channel's `channel` record. Never rename it: the records of
  existing channels keep the old name, and a type that this runtime lacks makes them fail with
  `policy`.
- **`title`**: the list route reads `notifications.channel-type-<type>` of the server catalogue
  first, with `title` as the default; a getter over `t()` works too (the webhook's does).
- **`icon`**: a class such as `bx bx-broadcast`.
- **`reportsHandoff`**: the attempt counts from `delivery.startHandoff()` instead of its start.
  See _The handoff_ below.
- **`isAvailable()`**: `false` where the runtime cannot keep the type's policy. Creating or
  enabling an unavailable type is refused as `type-unavailable`; its deliveries fail with `policy`.
- **`checkConfig(config)`**: checks the part of the configuration that is **not** secret and
  returns it as it is stored. The create route passes `config ?? {}`, the edit route the new
  `config` when one is given. Throw `NotificationError("invalid-input")` (or `invalid-template`,
  `too-large`). `NotificationChannelConfig` holds `template?` today: a field of a new type is added
  to it in `packages/commons/src/lib/notification_channels.ts` and to `parseDefinition()` in
  `model.ts`, which drops every field it does not know when it reads a record. The email type
  keeps everything in the keyring, so its `config` is always `{}`.
- **`getAddressState(channelId)`**: what this instance holds of the channel's destination, `null`
  when nothing is entered here, or `"unknown"` while it cannot be read. See _Addresses and secrets_
  below.
- **`send(request)`**: one attempt. See _Sending_ below.
- **`forget(channelId)`**: removes what this instance keeps of a channel whose `channel` record is
  deleted, also by a deletion that arrives through sync. The forwarder calls it once per lifetime
  for each deleted built-in channel (`forgetDeletedChannels()`). Both types call `forgetItem()` of
  `channel_secrets.ts`.
- **`getProblem(channelId)`**: a failure that is known without an attempt, such as an OAuth channel
  that is not signed in, or an account whose sign-ins are stopped. The forwarder raises the
  `failing` notice for it.

## Registration

Register the type before the forwarder starts. `start()` calls `loadChannelTypes()` once, so a
loader registered later never runs; a `registerChannelType()` call takes effect at once, but the
start has already matched the addresses of the channels that it found.

- **Code that runs everywhere** (no Node built-ins, the rules of core in `CLAUDE.md`):
  `registerChannelType(type)` from core, so the server, the desktop app and standalone all have it.
- **Node-only code**: a loader from the server, called before `buildApp()` in
  `apps/server/src/www.ts`, as `registerWebhookChannelType()` and `registerEmailChannelType()` do.
  The loader imports the type's module with `import()`, so its code stays out of the startup
  bundle (analyzing-backend-bundle skill), and can load its files first; the email loader reads
  the items of the keyring (`loadItems()`) and its limits before it returns the type:

  ```ts
  export function registerPagerChannelType() {
      registerChannelTypeLoader(async () => {
          const { pagerChannelType } = await import("./pager.js");
          return [ pagerChannelType ];
      });
  }
  ```

  The desktop app runs `www.ts` too, so it gets server types. Standalone and the mobile app do
  not: a channel of the type, synced from another device, shows there with the
  `bx bx-broadcast` icon and runs nothing. To list it as unavailable instead, add a placeholder to
  `PLACEHOLDERS` of `registry.ts` with `createUnavailableType()`, as the webhook and the email
  type have, and let the server's registration replace it (the last registration of a `type`
  wins).

## Addresses and secrets

A built-in channel's `channel` record syncs, so it holds only what may be on every device:
the title and `config`. Credentials and addresses stay on the forwarding instance, in its keyring,
as one item per channel of the owner `trilium:notifications`, named by the channel ID
(working-with-the-keyring skill).

- **`channel_secrets.ts` keeps the items of every type.** A type registers how it reads its values
  with `registerItemType(type, { parse, getVersionNumber? })`, and the store writes each value as
  JSON with the `type`, so that no type reads an item of another. `getItem(channelId)` answers
  from memory: `"unknown"` until a read succeeds in the current installation of the keyring, then
  the item or `null`. The store reads every item when the type loads (`loadItems()`), and again
  on `DB_INITIALIZED` and `KEYRING_INSTALLATION_CHANGED` (`startItemReloads()`). A read that fails
  while the keyring is open is tried again a minute later. Each read that succeeds removes the
  items of the channels whose records are deleted.
- **Changes** run through `changeItem(channelId, type, expected, change, addressChange)`: one
  queue, and a write guarded by the revision and the installation. `expected` is the version that
  the page read, `<installation>:<number>` (`formatVersion()`); another one is refused as
  `stale-revision`, so a page that read before a restore or a reset saves nothing. The number is
  the item's revision unless the type names another with `getVersionNumber`: the email type names
  the revision of its last change through `PUT`, so a token refresh does not make an open dialog
  stale. `updateItem()` writes a state that an attempt records, such as accepted credentials or
  refreshed tokens, without a version and without notifying anyone.
- `getAddressState(channelId)` returns `{ configurationId, templateHash, changedAt }`:
  - **`configurationId`**: a new random ID whenever the destination changes: a new URL for the
    webhook, a new recipient for the email type. A change of the webhook's headers or secret
    values, or of the email type's server, sign-in, sender or subject line, keeps it, so queued
    deliveries go out with the new settings. The forwarding instance copies it into the `channel`
    record (at start, and on `notifyAddressChanged()`), each delivery records it when written,
    and an attempt whose recorded ID differs from the current one ends as skipped with `address`.
    A new destination therefore never receives what was queued for the old one.
  - **`templateHash`**: the SHA-256, in hex, of the template that the credentials were entered
    for: `hashTemplate(definition.config.template)` of `body_template.ts`. An attempt whose
    current template does not hash to it ends as skipped with `template`. **A type without a
    template returns `hashTemplate(undefined)`**, the hash of the empty string; any other value
    skips every delivery.
  - **`changedAt`**: when the address last changed, shown on the card.
- **`"unknown"`**, as while the keyring is locked, makes the deliveries of the channel wait: the
  forwarder holds the channel for 5 minutes and looks again at each read of the items, and the
  record keeps its `configurationId`. A test send ends as `secret`.
- `null` means that no address is entered here: deliveries end as `address`, the card's
  `isAddressSet` (read from the record's `configurationId`) is false, and an enabled channel
  raises the `address` notice.
- **Call `notifyAddressChanged(channelId, { isReplaced })`** after every change of the stored
  address or credentials, on the forwarding instance; `changeItem()` does it. Without it, the
  `channel` record keeps its old `configurationId` until the next start. `isReplaced: true` marks
  a destination replaced as a whole, a webhook's new URL or an email request with `server`, and
  raises the `replaced` notice for an enabled channel. The call also ends the hold of the channel
  and advances its generation (below).
- A route that writes credentials needs the signed-in session alone, as both types' routes do. A
  change of destination carries the credentials again: the webhook refuses another template
  without a new URL, and the email type another recipient or account without `server`, both as
  `address-required`. Never return a secret value from a route: return names and whether they are
  set.

## Sending

`send({ channelId, template, payload, delivery })`:

- **Read everything before the first `await`**: the address, the credentials and the
  configuration. A change after the call must not reach the request.
- Use `template` as passed: the forwarder read it once and compared its hash.
- Honour `delivery.signal`: it aborts after 30 seconds, and the attempt then counts as `timeout`.
  The channel takes no other attempt until the promise settles.
- Send `delivery.key` (the delivery key, the same for every attempt and device) so the receiver
  can drop repeats: the webhook sends it as `Idempotency-Key`, and the email type derives its
  `Message-ID` from it. `delivery.isTest` marks a test send, which has no delivery in the ledger.
- **Fail with `ChannelSendError(code, details)`**, never with a message of the receiver or of the
  address. `details.httpStatus` and `details.smtpStatus` (`535 5.7.8`) are shown on the card and
  in the answer of a test send; `details.retryAfterMs` holds the channel's next attempt back by up
  to an hour. Any other error counts as `network`.
- Codes: `timeout`, `refused-destination` (a policy refused the destination), `redirect`, `http`,
  `network`, `policy` (never retried), `secret` (credentials missing), `auth` (a refused sign-in,
  or none), `tls` (no verified TLS connection), `smtp` (an error status of a mail server) and
  `limit` (a limit of the type holds the attempt back); `record` is the forwarder's own. A counted
  failure other than `policy` is retried after 1, 5 and 30 minutes.
- **`details.isPermanent`**: no retry can mend the failure, such as a 5xx status for the
  recipient. The delivery ends as failed at once.
- **`details.isDeferred`**: the attempt ended before its handoff and wrote nothing to its
  delivery, as for an unreachable server or a limit. The forwarder holds the channel for
  `retryAfterMs`, a minute at least, and each delivery is due again after the hold at its own
  time, until its deadline of 23 hours. A deferred try still takes a place of the channel's 30
  first attempts an hour.
- **Declare `send()` `async`**, as both types do. A synchronous throw escapes the handling of
  failures: it is logged as `Notification channel task attempt failed: internal.`, counts as no
  failed attempt, so no retry delay applies, and the delivery stays due.
- Over HTTP, use `safeFetch()` of `apps/server/src/services/safe_fetch.ts` with a policy, as the
  webhook does: public HTTPS addresses, plus the private or loopback ranges that the user allowed
  for that channel while the host's `allowLocalNetworkWebhooks` (in `[Notifications]`, on by
  default) lets them; plain HTTP to local addresses only; no redirects; the signal as the only
  deadline. Over another protocol, resolve and check the host with `resolveDestination()` of the
  same module and connect to the checked addresses alone with `createPinnedLookup()`, as
  `email/smtp_client.ts` does.

## The handoff

A type whose attempt does work before anything can reach the receiver, such as a token refresh,
a DNS lookup or a TLS handshake, sets `reportsHandoff: true`. Its attempt counts from
`delivery.startHandoff()`, which the type calls once the receiver could get the notification and
before anything is sent: the email type calls it when its socket is connected and nodemailer does
not have it yet. The forwarder counts the other types at the start.

The handoff runs the checks of the start again in one synchronous step (a pause, the delivery
record, `checkDelivery()`, the generation, and whether a sensitive notification may still go out)
and counts the attempt with the time of its retry. When a check fails, it throws
`ChannelHandoffRefusal`: send nothing, close what the attempt opened, and reject with it. A
notification that the user read while the connection was being made is therefore not sent. A test
send has a handoff of its own, which counts nothing and refuses a recipient that changed.

## Generations

`notifyAddressChanged()` advances the generation of the channel (`getChannelGeneration()` of
`registry.ts`), and `delivery.generation` is the generation that the attempt started in. The
result of an attempt of an older generation touches its own delivery alone: no hold, no notice and
no last error of the channel. A type that keeps state of its own per channel, such as a stop of
sign-ins or a refused token, applies a late result only while what the attempt read is current: a
revision, a grant ID or the installation of the keyring.

## Notices

Beside its notices about channels that stopped, the forwarder raises three for built-in
channels, each at most once an hour, `medium`, never forwarded, and in the `general` category
except `replaced`, which is `security`:

| Notice | When |
| --- | --- |
| `address` | the channel is enabled, its type runs here, and the forwarding instance has no address for it; not while the address is `"unknown"` |
| `failing` | an attempt failed as `auth` or `tls`, `getProblem()` answers a code, or every try of the channel failed for an hour; a sent delivery, a change of the settings or a disabling ends it |
| `replaced` | the destination of an enabled channel was replaced (`isReplaced`) |

## The revision

A built-in channel's revision is a hash of its `type` and `config`
(`getBuiltInRevision()` of `catalog.ts`). **An edit of `config` stops the channel** until the user
enables it again; an edit of the title does not.

## The routes it uses

All in `packages/trilium-core/src/routes/api/notification_channels.ts`, generic over types:

| Route | Does |
| --- | --- |
| `POST notification-channels` `{ type, title, config? }` | creates a channel: `not-found` for an unknown type, `type-unavailable` |
| `PATCH notification-channels/:channelId` `{ title?, config? }` | edits it |
| `DELETE notification-channels/:channelId` | disables it, then deletes its record |
| `GET notification-channels/:channelId/review` | what an enabling would run, with its revision |
| `POST notification-channels/:channelId/enable` | enables the reviewed revision; labels are refused for a built-in channel |
| `DELETE notification-channels/:channelId/enable` | disables it; refused only for a malformed ID (`invalid-input`) and, after the switch-off, an unknown channel (`not-found`) |
| `PATCH notification-channels/:channelId/settings` | changes the grace time or _Protected notes_ |
| `POST notification-channels/:channelId/test` | a test send, on the backend it is sent to: status 200 with a code and `httpStatus` or `smtpStatus`, or 404 `not-found`, 409 `rate-limit` |

A channel title is one line of up to 200 characters, not blank.

## The client side

The card takes its built-in types from `BUILT_IN_CHANNEL_TYPES` in `channel_types.tsx`. A new type
needs an entry there:

- `addButtonName` and `addLabelKey` for its add button, shown where `list.types` has the type
  available, and `unavailableKey` for the hint where it is not, as "Email channels need a sync
  server";
- `addressUnsetKey` and `addressUnsetElsewhereKey` for the line of a channel without an address,
  on the forwarding instance and on another one;
- `readAddressDetails(channelId)`, which reads the time of the last address change from the
  type's route, and `isSignedOut` for a type that signs in;
- `Dialog`: a create and edit dialog that takes `BuiltInDialogProps` (`Modal` with `portal` and the
  `helpPageId` of its User Guide page, the building-client-ui skill). It calls `createChannel()`
  and `editChannel()` of `apps/client/src/services/notification_channels.ts`, plus the type's own
  requests on the forwarding instance.

A channel of a type that the table lacks, from a newer version, keeps its row, its switch and its
delete button, gets no edit button, and says that this version does not know its kind. The
strings go in `apps/client/src/translations/en/translation.json`, and
`notifications.channel-type-<type>` in the server catalogue (working-with-translations skill).

The enable dialog (`ChannelDialog.tsx`), the switch, the test button and the settings work for any
type unchanged.

## Documentation and changelog

A new type is user-facing: give it a User Guide page of its own under _Notification channels_, as
_Email channels_ is, open it from the dialog's help button, mention the type on _Notification
channels_ and _Keyring_, and add a changelog entry (writing-documentation skill).

## Edge cases

- **A loader registered after the forwarder started** never runs, and the type stays unknown
  until a restart. Register it before `buildApp()`.
- **A device without the type** (standalone, mobile) shows the channel but never runs it; only the
  forwarding instance writes deliveries of built-in channels, so a server type works for users of
  a server.
- **A restore** pauses the forwarding instance until the user checks the channels and resumes
  ([channel-scripts.md](channel-scripts.md)). The entries of both types are items of the keyring,
  in the database, so a restore brings back those of the backup where this device's key sealed
  them, and the keyring starts another installation.
- **A reset of the keyring** raises `KEYRING_INSTALLATION_CHANGED`: the store reads the items
  again, and every channel that keeps its address in the keyring has none at once.
- **A type whose destination needs no address** still returns an address state with a stable
  `configurationId`; otherwise every delivery ends as `address`.
