# Built-in features

How a feature of Trilium keeps a credential in the keyring. The webhook channel is the reference:
`apps/server/src/services/notifications/notification_secrets.ts`, its route
`apps/server/src/routes/api/notification_secrets.ts`, and the `WebhookDialog` of
`apps/client/src/widgets/type_widgets/options/notification_channels/`.

## When a secret belongs here

A value goes in the keyring when a copy of the database must not reveal it: a password, an access
token, an API key, a URL that carries a token, a signing secret. Settings that sync (a title, a
template, a schedule) stay in options, labels or the feature's own rows. Only the credential goes
in the keyring, and every device keeps its own.

The keys of the LLM providers stay out of the keyring, by decision. Don't move them without
asking.

The keyring exists on the server and the desktop app. Core code can call `getKeyring()` anywhere,
but on standalone and mobile every call rejects with `unavailable`. A feature that needs a secret
runs where the keyring is, or says that it is not available there.

Items stay on their device. Decide which device uses the secret and keep it there: the webhooks'
credentials live on the forwarding instance (the one without a sync server), and their secret
route answers `not-forwarding` on any other.

## Owner and names

Give the feature one owner, `trilium:<area>`, and name each item by what it belongs to. The
webhooks use the owner `trilium:notifications` (`SECRETS_OWNER`), with one item per channel, named
by the channel ID. `checkIdentifier()` checks both: `[A-Za-z0-9_.:-]`, 1 to 128 characters, which
an entity ID always is. The owners `script:` and `page:` belong to scripts; a feature never writes
them.

## Values

An item holds one string of up to 64 KiB of UTF-8 (`MAX_VALUE_BYTES`, checked by `checkValue()`,
`too-large` above). For more than one field:

- Store JSON with a version, `{ "v": 1, ... }`, and read it back defensively: answer `null` for a
  text that this module did not write, as `parseStoredEntry()` and `parseStoredSecret()` do.
- Store a map as an array of pairs, so that no name that a user typed becomes a key of an object
  (`StoredEntry.headers` is `[ string, string ][]`).
- Keep the destination in the same item as the credential, so that one write changes both.

## Reading and writing

```ts
import { getKeyring } from "@triliumnext/core";

const SECRETS_OWNER = "trilium:mail";

async function readAccount(channelId: string) {
    const keyring = getKeyring();
    const revision = await keyring.getRevision(SECRETS_OWNER, channelId);
    const text = await keyring.get(SECRETS_OWNER, channelId);
    return { account: text === null ? null : parseAccount(text), revision };
}

async function writeAccount(channelId: string, account: MailAccount, expected: number) {
    await getKeyring().set(SECRETS_OWNER, channelId, serializeAccount(account),
        { revision: expected });
}
```

- `get()` answers `null` for an item that does not exist, was removed, or does not open because
  it was written in another document or under another key. `has()` answers the same as a boolean.
- `set()` creates or replaces. The first write to an empty keyring creates its key.
- `delete()` answers whether an item was there.
- `getNames(owner)` lists the names of the items that open, and `getOwners(prefix)` the owners
  that have one.
- A write takes a `WriteGuard`. `{ revision }` rejects with `stale` when the item has another
  revision, and `{ installation }` when the keyring started another installation. Compare with
  the revision that the page showed (`expected`), and write with it as the guard: a revision read
  just before the write would accept any change made in between.
- `deleteOwner()` and `reset()` take the installation that the caller saw. They serve erasures
  and confirmed resets, not features.

Every call is asynchronous and runs outside the caller's database transaction, through one queue
of the store. A rollback does not undo a write to the keyring.

## One step at a time

Two requests can interleave between a read and the write that depends on it. Run each
read-modify-write of the feature through a queue of its own, as `notification_secrets.ts` does
with `enqueue()`. The store's guard then turns a lost race into `stale` instead of a lost write.

## Synchronous readers

A check that runs synchronously, such as the forwarder's check of a webhook before a send, cannot
await the keyring. Keep the entries in memory instead:

- Read them all when the feature starts (`loadNotificationSecrets()`), and again on
  `DB_INITIALIZED`, which a restored database raises (`reloadNotificationSecrets()`).
- Keep the installation that the read started in, and treat the copy as empty once
  `getKeyring().getStatus().installation` differs (`getSecretEntry()`).
- Update the copy after each write that succeeded, inside the same queue.

## Refusals

`KeyringError.code` is `locked`, `unavailable`, `invalid-input`, `too-large`, `stale` or
`failed`. Turn it into the feature's own codes at its boundary, as `withKeyringCodes()` does:
`stale` becomes `stale-revision`, `locked` becomes `keyring-locked`, `unavailable` becomes
`keyring-unavailable`, and an unknown code becomes `internal`.

A refusal while the feature starts is logged in one line and leaves the feature without its
secrets. It does not stop the start: the webhooks then have no address until the keyring opens.

## The secret route

- The route is server-only: a handler in `apps/server/src/routes/api/`, registered with
  `asyncApiRoute` in `apps/server/src/routes/routes.ts` (adding-internal-api-route skill).
- `GET` answers what is set: names, `isSet` flags, a label that the user gave, and the revision
  as `version`. It never answers a value or a part of a URL (`getSecretView()`).
- `PUT` and `DELETE` carry `expected`, the revision that the page saw. A body field outside the
  known list is `invalid-input`.
- A change of destination replaces the whole entry. Without a new URL, a `PUT` that carries
  another body template is refused with `address-required` (`applySecretPut()`), so stored
  credentials never follow a template that names another receiver.
- A refusal is `[ status, { code } ]` from a `STATUS_OF_CODE` table: 404 for `not-found`, 409 for
  a conflict of state (`stale-revision`, `keyring-locked`, `keyring-unavailable`,
  `address-required`), 500 for `internal`, 400 for the rest. An unexpected error is logged by its
  stack frames alone (`getStackFrames()`), since its message can hold a value.
- The route needs only the signed-in session. Storing a secret is not an operation that the
  device confirms; only approvals and resets are.

## The client

- A dialog never shows a stored value. It shows what is set and offers to replace it.
- Every field that takes a secret renders `PlainHttpSecretNotice` from
  `widgets/react/Admonition.tsx`, which warns while the page is not in a secure context.
- Send `expected` from the view that the dialog opened with, and load the view again after
  `stale`.
- Requests pass the silent refusal options and turn a refusal into its code, as
  `KeyringRequestError` and `getKeyringErrorCode()` do in `services/keyring.ts`. Each code maps
  to a sentence of the feature's catalog.
- `getKeyringStatus()` answers the keyring's state, the reason of a lock and the authority, for a
  dialog that explains why a secret cannot be saved.

## Removal

When the entity that an item belongs to is deleted, delete its item. The keyring removes only the
`script:` and `page:` items of erased notes by itself. Deleting a webhook channel does not remove
its item, so its credentials stay in the keyring until a reset: don't copy that part.

## Documenting

The feature's User Guide page says where the secret is entered, that it stays on the device, and
what to do after a restore or a move to another computer, as `Notification channels.md` does in
"After a restore or a move".
