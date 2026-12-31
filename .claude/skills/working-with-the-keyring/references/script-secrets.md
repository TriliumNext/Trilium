# Script secrets

`api.secrets` of backend scripts: whose secrets a script uses, when a call works, the digest and
its approval, `#secret` labels, bindings and `fetch()`, the _Secrets of scripts_ card with its
routes, and how to change the API. The behavior is in
`packages/trilium-core/src/services/keyring/script_secrets.ts` and `script_approvals.ts`.

## The API

| Call | Answers |
| --- | --- |
| `get(name)` | The value, or `null` for a secret that is not set. |
| `set(name, value, binding?)` | Sets or replaces a secret. With a binding, `fetch()` can send it to that destination. |
| `has(name)` | Whether the secret is set. |
| `delete(name)` | Removes the secret, and answers whether one was set. |
| `getNames()` | The names of the secrets that are set. |
| `fetch(name, request)` | Sends a request to the secret's destination, with the credential in its place. |

Every call returns a promise. A refusal rejects with a `KeyringError` whose `code` and message are
the code alone. Names are `[A-Za-z0-9_.:-]`, 1 to 128 characters, else `invalid-input`.

```js
const token = await api.secrets.get("apiToken");
if (token === null) {
    throw new Error("Set the apiToken secret in Options → Advanced.");
}
```

## Whose secrets

The owner is `script:<noteId>` of the bundle's root note, the note that the run starts from. Every
note of the bundle gets the same `api.secrets`, so child modules share the root's secrets. Two
scripts never share secrets. Frontend scripts have no `api.secrets`; the owner `page:<noteId>` is
reserved for them.

## When a call works

Each call checks, in this order:

1. **The run has a context**, a `ScriptSecretRun` with the root note, the digest of its bundle and
   the installation at the start. `getSecretRun()` in `script.ts` gives one to a backend bundle
   that Trilium builds from the database: at its root, without content that overrides the
   stored one, and not as a repeated module. Code that a page sends, such as
   `api.runOnBackend()`, has none and gets `not-allowed`.
2. **The keyring is still in the installation of the start.** A restore or a reset during the run
   gives `stale`.
3. **This device approved the digest.** Otherwise the call rejects with `not-approved`, and a
   notification _A script needs approval to use its secrets_ links to Options → Advanced. It is
   raised once per digest in a process.
4. **The store accepts the call**: `locked`, `unavailable`, `invalid-input` or `too-large` come
   from here.

The note is recorded as a caller (`getCallingNoteIds()`) before the approval is checked, so the
options card lists it even without a label or a stored secret.

## The digest and its approval

- The digest is the SHA-512 of the bundle's record, in base64url (`digestOfRecord()`). The record
  holds the title, type, MIME type, content and attributes of every note of the bundle,
  recursively (`ScriptRecordNote`). A change to any of them, a new `#secret` label included,
  gives another digest.
- The approval is the device state entry `approval:<32 hex digits>`, a hash of the document ID
  and the note ID (`approvalStateName()`), whose value is the approved digest.
- `getApprovalState()` answers `approved` (the entry holds the digest of now), `changed` (it holds
  another), `waiting` (no entry) or `not-runnable` (the note is gone, is not a backend script, or
  its code cannot be read now).
- An approval is made only through a confirmed ticket ([confirmations](confirmations.md)). A
  withdrawal needs no confirmation: `DELETE /api/script-secrets/script/:noteId/approval`.
- An approval goes away with a withdrawal, a reset, a replacement of the database, or the erasure
  of the note.

## Labels

An owned `#secret=<name>` label of the root note names a secret that the script uses. The card
lists the name as set or not set, and marks a stored secret that no label names. A label creates,
protects and approves nothing, and a value that is not a valid name is ignored.

## Bindings and fetch()

A binding ties a secret to one destination, so that `fetch()` can send it there and nowhere else.
The user sets it with the value in the card, or a script with `set()`. It is stored with its value
as `{ "v": 1, "value": ..., "binding": ... }` (`serializeSecret()`), and changes only with it.

| Binding field | Rule |
| --- | --- |
| `origin` | An `https` or `http` origin, without a path, a query or credentials. |
| `placement` | `{ header, prefix? }`: an HTTP token that is no transport header, with a prefix of up to 64 Latin-1 characters. Or `{ query }`: `[A-Za-z0-9_.~-]`, 1 to 64 characters. |
| `pathPrefix` | Starts with `/`, up to 1024 characters, without `?`, `#`, dot segments or encoded separators. |
| `methods` | A non-empty set of `GET`, `HEAD`, `POST`, `PUT`, `PATCH` and `DELETE`. |
| `network` | `{ allowPrivate, allowLoopback }`, both booleans. |

```js
const response = await api.secrets.fetch("apiToken", {
    path: "/v1/items",
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title: "Sent from Trilium" })
});
api.log(response.status, response.body);
```

| Request field | Rule |
| --- | --- |
| `path` | Starts with `/`. Resolved against the origin, it must stay at the origin and under `pathPrefix`. A path with `//`, `%2f`, `%5c`, `%2e` or `\` is `not-allowed`. |
| `method` | `GET` by default, and one of the binding's methods, or of the standard ones without a list. |
| `headers` | HTTP token names and Latin-1 values. Never a transport header, `Authorization`, or the header that the binding places. |
| `body` | A string, not with `GET` or `HEAD`. Over 1 MiB it is `too-large`. |
| `responseType` | `text` (the default) or `base64`. |

- A request of the wrong shape is `invalid-input`. One that leaves the binding (another origin,
  path or method, a reserved header) is `not-allowed`, and so is a secret without a binding.
- A script sends up to 60 requests a minute; the next one is `too-large`.
- The server sends the request (`secret_fetch.ts`) without following a redirect: a redirect
  answers its status with no headers and an empty body. It waits up to 30 seconds, reads up to 5
  MiB of the answer (`too-large` above), and drops `set-cookie` and `location` from it.
- A private or loopback address is reached only where both the binding's `network` and the host's
  `allowLocalNetworkWebhooks` allow it. Plain HTTP goes only to those addresses.
- A refused destination is `not-allowed`, any other failure `failed`. No message holds the URL.
- A binding limits `fetch()` alone: approved code can still read the value with `get()`.

## The Secrets of scripts card

`listScriptSecretOwners()` lists, by title, the notes with an owned `#secret` label, the owners
that hold an item, and the notes that called `api.secrets` since the start. Each
`ScriptSecretsOwnerView` carries the approval state, `hasProtectedNote` and the secrets as
`ScriptSecretView` (`name`, `isSet`, `isDeclared`, `revision`, `binding`), never a value.

| Route | Body | Answers |
| --- | --- | --- |
| `GET /api/script-secrets` | | `{ owners }` |
| `PUT /api/script-secrets/script/:noteId/secrets/:name` | `{ value, binding?, expected }` | the owner's view |
| `DELETE /api/script-secrets/script/:noteId/secrets/:name` | `{ expected }` | the owner's view, `not-found` when nothing was set |
| `DELETE /api/script-secrets/script/:noteId/approval` | | the owner's view |
| `GET /api/script-secrets/script/:noteId/review` | | `ScriptSecretReview`: the review text, the digest and the declared names |

These routes are server-only and need the signed-in session alone. A note that does not exist is
`not-found`, and a 51st secret of one script is `too-large`. The client calls them with
`listScriptSecrets()`, `putScriptSecret()`, `deleteScriptSecret()`, `withdrawApproval()` and
`getScriptReview()` of `services/keyring.ts`.

## Changing api.secrets

- The public types are `ScriptSecretsApi`, `ScriptSecretBinding`, `ScriptSecretRequest` and
  `ScriptSecretResponse` in `packages/commons/src/lib/script_api.ts`. They generate the Backend
  API page of the User Guide at every docs sync, so their comments are user-facing text.
- `backend_script_api.ts` checks them against core's own types with `_Mismatch`, so the typecheck
  fails when one side changes alone.
- The behavior is in core's `script_secrets.ts`, the sending side in the server's
  `secret_fetch.ts`.
- `Scripting/Secrets in scripts.md` describes the API to users, in the same change.
