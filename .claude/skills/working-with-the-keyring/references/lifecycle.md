# Lifecycle

What happens to the keyring and its items from the start of a process to a reset, and what a
consumer does at each step. The store of the server and the desktop app is `SealedTableKeyring`
in `apps/server/src/services/keyring/sealed_table.ts`.

## States

| State | Meaning | Item calls |
| --- | --- | --- |
| `uninitialized` | No key yet, and nothing locks the keyring. The first write creates the key. | work |
| `unlocked` | The key is open. | work |
| `locked` | A reason stops it (see below). | reject with `locked` |
| `unavailable` | This platform has no keyring: standalone and mobile. | reject with `unavailable` |

`getStatus()` answers synchronously: `state`, `store` (`sealed-table`, `unavailable`, or `memory`
in specs), `protector`, `reason`, `unreadable` (items that the key and the document don't open)
and `installation`.

## The start

- `createServerKeyring()` builds the store: `apps/server/src/core_init.ts` on the server,
  `apps/desktop/src/main.ts` on the desktop app, with the operating system's protector. It reads
  the environment, opens `keyring.json` without holding the start back, and lets
  `api.secrets.fetch()` send requests.
- Until the database opens, the keyring has no document and is `locked` with `no-document`. Once
  the database is open, `setDocument(documentId)` names it. A keyring that is then locked for
  another reason raises one notification, `trilium:keyring:locked:<device>`, with a high attention
  level and a link to Options → Advanced.
- A feature that reads its secrets as it starts waits for the database, and takes `locked` as "no
  secrets for now".

## The document and the installation

- Every item is bound to the `documentId` of the database that it was written in, besides its
  owner and name. A copy of the table in another database does not open: its items count as
  `unreadable`, and `get()` answers `null` for them.
- The installation is a random ID that changes at every replacement of the database and every
  reset. Writes guarded with `{ installation }`, copies tagged with it and pending tickets all
  notice the change. A consumer that keeps a copy in memory reads again on `DB_INITIALIZED`,
  which a replaced database raises, and on `KEYRING_INSTALLATION_CHANGED`, which a reset raises.

## A restore

`apps/server/src/services/database_restore.ts` names no document while it swaps the database
(`setDocument(null)`), then names the new one. The keyring then:

- starts a new installation, so copies in memory and pending tickets of the old one end;
- withdraws every entry of device state, so every script needs a new approval;
- opens the restored database's items again where this key sealed them. Items sealed under another
  key stay unreadable.

`DB_INITIALIZED` fires for the database that opened, and a feature reads its secrets again then.

## A reset

`reset(installation)` runs only from `carryOut()` of a confirmed ticket. It removes every item,
every entry of device state and the key, and starts a new installation; the next write creates a
new key. The database stays open, so no `DB_INITIALIZED` follows: the store raises
`KEYRING_INSTALLATION_CHANGED` instead, and the notification channels read their items again on
it, so that every channel has no entry at once. A crash during a reset leaves a keyring that is
locked or empty, never one that still opens with the old key.

## An erasure

`forgetErasedNotes()` runs after an erasure, local or from sync (`erase.ts`, `sync_update.ts`).
For each note that is no longer stored, it removes the items of `script:<noteId>` and
`page:<noteId>` and the note's approval. It starts after the erasure's transaction, so a note
whose erasure rolled back keeps them. Built-in owners remove their own items, as the
notification channels do through `forget()` of their types
([built-in features](built-in-features.md)).

## Copies of the database

- The table `keyring` has no entity changes, so it never syncs.
- A backup holds the items, still sealed, without the key. Restoring it on another computer needs
  the matching `keyring.json`, and its password where it has one.
- Anonymized copies and support copies delete the table
  (`apps/server/src/services/anonymization.ts`).

## keyring.json and the protectors

`keyring.json` in the data directory holds the data key under a protector, and the device state
beside it.

| Protector | The key is | Used |
| --- | --- | --- |
| `file` | in the file, unprotected | when nothing else applies |
| `password` | wrapped with scrypt under `TRILIUM_KEYRING_PASSWORD` | when a password is set |
| `os` | wrapped by the operating system's keyring, through `safeStorage` on the desktop app | when the system has one and no password is set |

`chooseProtector()` picks the protector that `TRILIUM_KEYRING_PROTECTOR` names where it can be
used, else `password` when one is set, else `os` where the system has a keyring, else `file`. A
start moves an opened key to that protector.

## Environment variables

| Variable | Effect |
| --- | --- |
| `TRILIUM_KEYRING_PASSWORD` | The password that protects the key. Fewer than 8 characters is `password-weak`. |
| `TRILIUM_KEYRING_PASSWORD_FILE` | A file that holds the password, without its last line break. Set together with the variable, or unreadable, it is `configuration`. |
| `TRILIUM_KEYRING_PASSWORD_PREVIOUS`, `TRILIUM_KEYRING_PASSWORD_PREVIOUS_FILE` | The old password, for one start after a change of password. |
| `TRILIUM_KEYRING_PROTECTOR` | `file`, `password` or `os`. Any other value is `configuration`. |
| `TRILIUM_KEYRING_CONFIRMATION` | On a server: `console` (the default) or `page` ([confirmations](confirmations.md)). |

The keyring reads them from the environment only, not from `config.ini`. It removes the two
password variables from the environment at the start, so that no child process inherits them.

## Lock reasons

| Reason | Cause |
| --- | --- |
| `key-missing` | The table holds items, but `keyring.json` is missing. |
| `key-unreadable` | `keyring.json` cannot be read while the table holds items. Without items, the file is set aside and the next write creates a new key. |
| `version-unsupported` | A later version of Trilium wrote `keyring.json`. |
| `kdf-unsupported` | `keyring.json` asks for scrypt parameters that this version refuses. |
| `password-missing` | A password protects the key, and none is set. |
| `password-wrong` | The password, and the previous one where set, do not open the key. |
| `password-weak` | The password has fewer than 8 characters. |
| `os-keyring` | The operating system's keyring does not open the key, as on another computer. |
| `configuration` | The variables contradict each other. |
| `no-document` | No database is open yet. It raises no notification. |
