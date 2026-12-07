---
name: working-with-the-keyring
description: Use whenever code keeps a password, token, API key or other credential on a server or desktop app, or reads, replaces or removes one, as a consumer of the keyring. Covers built-in features (`getKeyring()`, owners such as `trilium:notifications`, revision and installation guards, the notification channels as the model: `channel_secrets.ts` with the webhook and the email channel on top of it), backend scripts' `api.secrets` (`get`, `set`, `has`, `delete`, `getNames`, `fetch()` with a binding, `#secret` labels, approvals of a bundle's digest), approvals and resets that the device confirms (`native`, `console` and `page` authorities, tickets), the routes `/api/keyring/*` and `/api/script-secrets/*`, the client's `services/keyring.ts` and the Keyring cards in Options, and what a lock, restore, reset or erasure does to items (`keyring.json`, the `TRILIUM_KEYRING_*` variables). Explains refusal codes, limits and spec fixtures (`MemoryKeyring`, `SealedTableKeyring`). Not for changing the store itself.
---

# Working with the keyring

The keyring keeps secrets on one device: a server or a desktop app. Each item is encrypted in the
table `keyring` of the database, under a key that lives in `keyring.json` in the data directory,
never in the database. Nothing of it syncs: every device has its own items and its own approvals.
Standalone and mobile have no keyring; there, every call rejects with `unavailable`.

This skill is the consumer side: how a built-in feature or a backend script stores and uses a
secret, how the UI shows and changes one, and how an approval or a reset gets confirmed on the
device. It does not cover changing the store itself (the sealing, `keyring.json`, the protectors);
for that, read `apps/server/src/services/keyring/` and its specs.

What the user sees is in the User Guide: `Advanced Usage/Keyring.md`, `Scripting/Secrets in
scripts.md` and, for the notification channels, `Basic Concepts and Features/Notifications/
Notification channels.md` with its child page `Email channels.md`. A change of behavior updates
them in the same change (writing-documentation skill).

## The model

| Term | Meaning |
| --- | --- |
| owner | Who an item belongs to: `trilium:<area>` for a built-in feature, `script:<noteId>` for a backend script. `page:<noteId>` is reserved for frontend scripts. |
| name | An item's name within its owner. Owners and names are `[A-Za-z0-9_.:-]`, 1 to 128 characters. |
| item | A string of up to 64 KiB of UTF-8, encrypted and bound to its document, owner and name. |
| revision | How many times an item was written, 0 for one that never existed. A write can name the revision that it expects. |
| document | The `documentId` of the open database. An item opens only in the document that it was written in. |
| installation | A random ID of the keyring. It changes at every replacement of the database (a restore) and at every reset. |
| device state | Small entries of the device that belong to no document, kept in `keyring.json`: the approvals. |
| approval | The digest of a backend script's bundle that this device approved, in the device state entry `approval:<hash>`. |
| authority | Who confirms an approval or a reset: `native` (a window of the desktop app), `console` (a code on the server's console) or `page` (the password, typed in the page). |
| protector | How `keyring.json` keeps the key: `file` (unprotected), `password` or `os`. |

## Pick the surface

| You are writing | Use | Read |
| --- | --- | --- |
| A built-in feature that keeps a credential | `getKeyring()` with a `trilium:<area>` owner | [built-in features](references/built-in-features.md) |
| A route or a dialog that changes such a secret | the routes and dialogs of the webhook and the email channel as the models | [built-in features](references/built-in-features.md) |
| A backend script that uses a secret | `api.secrets` and a `#secret` label | [script secrets](references/script-secrets.md) |
| Code that sends a secret to one service only | a binding and `api.secrets.fetch()` | [script secrets](references/script-secrets.md) |
| An operation that the device must confirm | a ticket of the confirmations | [confirmations](references/confirmations.md) |
| Code that keeps secrets across restarts, restores, resets or erasures | the lifecycle of items | [lifecycle](references/lifecycle.md) |
| Handling a refusal | `KeyringError.code`, the route codes | [errors and limits](references/errors-and-limits.md) |
| Specs | `MemoryKeyring`, `SealedTableKeyring`, the authorities | [testing](references/testing.md) |

## Reference files

- [references/built-in-features.md](references/built-in-features.md): when a secret belongs in
  the keyring, owners and names, values, reads and guarded writes, a copy in memory for
  synchronous readers, the secret routes, the client side, removal, with the notification
  channels as the reference.
- [references/script-secrets.md](references/script-secrets.md): `api.secrets` of backend
  scripts, the run context, the digest and its approval, `#secret` labels, bindings and
  `fetch()`, the routes of the _Secrets of scripts_ card, and changing the script API.
- [references/confirmations.md](references/confirmations.md): what needs the device, the three
  authorities, tickets and their limits, protected notes, the client calls and the dialog, and
  adding a kind of operation.
- [references/lifecycle.md](references/lifecycle.md): states, the start, the document and the
  installation, restores, resets, erasures, copies of the database, `keyring.json`, protectors,
  the environment variables and the lock reasons.
- [references/errors-and-limits.md](references/errors-and-limits.md): every code with its HTTP
  status and cause, and every limit with where it is defined.
- [references/testing.md](references/testing.md): the fixtures of the core, server, desktop and
  client specs, and their traps.

## Rules that bite

1. **Every call is asynchronous and runs outside the caller's database transaction.** A rollback
   does not undo a keyring write, and a synchronous check cannot await one. A reader that must
   answer synchronously keeps a copy in memory, as `channel_secrets.ts` does for the notification
   channels. ([built-in features](references/built-in-features.md))
2. **No value leaves the keyring by accident.** A route answers names, revisions and what is set,
   never a value or part of a URL. `KeyringError`'s message is its code alone, a refusal's body
   is `{ code }`, and a log line names codes, never values or paths.
3. **A change of destination carries the secret again.** Credentials are bound to where they go:
   a webhook's URL and body template, an email channel's mail server, account and recipient, a
   script secret's binding. A change that points stored credentials somewhere else would let a
   page send them to a receiver of its choice. The webhook refuses another template without a new
   URL, and the email routes another recipient or account without a new mail server, both as
   `address-required`; a binding is set only together with its value.
4. **Name the version that the page saw.** Writes take `{ revision, installation }`, and a route
   takes what the page read as `expected`: for the notification channels a version
   `<installation>:<number>`, so that a page that read before a restore or a reset saves nothing.
   A write that finds another revision rejects with `stale` (409). A revision of 0 also matches an
   item that was removed or does not open.
5. **A cached entry is valid only in the installation that it was read in.** A restore or a reset
   changes the installation, and the old entries no longer apply. Compare
   `getKeyring().getStatus().installation` before using a copy, answer "unknown" rather than
   "none" until a read succeeds in the current installation, and read again on `DB_INITIALIZED`
   and on `KEYRING_INSTALLATION_CHANGED`, which a reset raises.
   ([lifecycle](references/lifecycle.md))
6. **A locked or unavailable keyring is a normal state, not a crash.** Item calls reject with
   `locked` until the database is open and the key opens, and with `unavailable` on standalone
   and mobile. A feature degrades: the channels' addresses stay unknown, their deliveries wait,
   and the start logs one line.
7. **`api.secrets` works only in an approved bundle that Trilium built from the database.** Code
   that a page sends, such as `api.runOnBackend()`, has no run context and gets `not-allowed`. Any
   change to a note of the bundle (its title, content or attributes) changes the digest, and every
   call rejects with `not-approved` until the user approves again.
   ([script secrets](references/script-secrets.md))
8. **Storing a secret needs only the signed-in session; an approval or a reset needs the
   device.** Never write an `approval:` entry of device state or call `reset()` outside
   `carryOut()` of a confirmed ticket. ([confirmations](references/confirmations.md))
9. **A script's secrets belong to the root note of its bundle**, and its child notes share them.
   A `#secret` label only lists a name in the options; it creates, protects and approves nothing.
10. **Remove an item when what it belongs to goes.** The keyring removes the `script:` and `page:`
    items and the approval of an erased note by itself. A built-in owner removes its own items:
    the notification channels remove the item of a deleted channel through `forget()` of its
    type, also after a deletion that arrived through sync.
11. **Core specs run twice**, under the server and the standalone runners. Install a
    `MemoryKeyring` in each, and put the unavailable store back afterwards.
    ([testing](references/testing.md))

## Where the code is

| Path | Holds |
| --- | --- |
| `packages/commons/src/lib/keyring.ts` | states, lock reasons, protectors, error codes, route bodies, the views of script secrets |
| `packages/commons/src/lib/script_api.ts` | `ScriptSecretsApi` and its types for the Backend API reference, drift-guarded in `backend_script_api.ts` |
| `packages/trilium-core/src/services/keyring/keyring.ts` | `KeyringProvider`, `KeyringError`, `getKeyring()`, `initKeyring()`, `checkIdentifier()`, `checkValue()`, the unavailable store |
| `packages/trilium-core/src/services/keyring/script_secrets.ts` | `api.secrets`, the owners, bindings and the checks of `fetch()`, approval names, `forgetErasedNotes()` |
| `packages/trilium-core/src/services/keyring/script_approvals.ts` | approval subjects and states, withdrawals, the scripts of the options card |
| `packages/trilium-core/src/services/script.ts` | `digestOfRecord()`, the run context of a bundle (`getSecretRun()`) |
| `packages/trilium-core/src/test/memory_keyring.ts` | `MemoryKeyring`, the store of consumer specs |
| `apps/server/src/services/keyring/index.ts` | `createServerKeyring()`, the notice of a locked keyring |
| `apps/server/src/services/keyring/sealed_table.ts` | `SealedTableKeyring`, the store of the server and the desktop app |
| `apps/server/src/services/keyring/confirmations.ts` | tickets, the `console` and `page` authorities, `carryOut()`, the texts of operations |
| `apps/server/src/services/keyring/secret_fetch.ts` | what sends the requests of `api.secrets.fetch()` |
| `apps/server/src/services/keyring/protectors.ts`, `key_file.ts`, `sealing.ts` | the environment variables, `keyring.json`, the encryption |
| `apps/server/src/routes/api/keyring.ts` | the status and confirmation routes, `answer()`, `refuse()`, `STATUS_OF_CODE` |
| `apps/server/src/routes/api/script_secrets.ts` | the routes of the _Secrets of scripts_ card |
| `apps/server/src/services/notifications/channel_secrets.ts` | the items of every channel type: the copy in memory, versions, removals; the reference for a built-in feature |
| `apps/server/src/services/notifications/notification_secrets.ts`, `email/email_settings.ts` | the entries of the webhook and of the email channel |
| `apps/server/src/services/notifications/email/email_limits.ts` | the email channel's counts of its limits, under a second owner, `trilium:notification-limits` |
| `apps/server/src/routes/api/notification_secrets.ts`, `notification_email.ts` | the webhook's secret route, the email channel's routes |
| `apps/desktop/src/services/keyring_authority.ts`, `os_keyring.ts` | the `native` authority, the `os` protector |
| `apps/client/src/services/keyring.ts` | the client requests, `KeyringRequestError`, `getKeyringErrorCode()` |
| `apps/client/src/widgets/type_widgets/options/keyring/` | the cards and dialogs of Options → Advanced |
| `apps/client/src/widgets/react/Admonition.tsx` | `PlainHttpSecretNotice`, shown beside every field that takes a secret |
