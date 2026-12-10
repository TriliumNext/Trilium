# Testing

## A feature's specs: MemoryKeyring

`packages/trilium-core/src/test/memory_keyring.ts` keeps the contract of `KeyringProvider` in
memory: documents, revisions, installations and one queue. Each call checks its input first, then
the state of the store, then its guard. It is the store of consumer specs, in core and on the
server alike (`notification_secrets.spec.ts` uses it too).

```ts
import { MemoryKeyring } from "../../test/memory_keyring.js";
import { createUnavailableKeyring, initKeyring } from "./keyring.js";

let keyring: MemoryKeyring;

beforeEach(async () => {
    keyring = new MemoryKeyring();
    await keyring.setDocument(optionService.getOption("documentId"));
    initKeyring(keyring);
});

afterEach(() => {
    initKeyring(createUnavailableKeyring());
});
```

- Without `setDocument()`, every item call rejects with `locked` (`no-document`). Any string
  serves as a document where the spec reads no option (`"documentA"`).
- `keyring.lock(reason)` and `unlock()` give a locked keyring. `setDocument(null)` starts another
  installation and withdraws the device state, as a restore does.
- `getStatus().store` is `memory`.
- A feature that keeps a copy in memory reads it again after the store is installed, as
  `notification_secrets.spec.ts` calls `clearItems()` and `loadItems()` of `channel_secrets.ts`
  in its `beforeEach`.

## Script runs

A spec of `api.secrets` builds the run itself, with the approval in device state and the
installation of the moment (`createRun()` in `script_secrets.spec.ts`):

```ts
await keyring.setDeviceState(approvalStateName(documentId, note.noteId), digest);
const api = createScriptSecretsApi({
    noteId: note.noteId, digest, installation: keyring.getStatus().installation
});
```

- `createScriptSecretsApi(undefined)` is a run without a context: every call is `not-allowed`.
- `initSecretFetch(null)` makes `fetch()` reject with `unavailable` after its checks, so the
  checks are tested without a network. A port `{ send: vi.fn(...) }` answers instead.
- The notice of a waiting script goes through `getNotificationService().create()`: spy on it.
- A whole run goes through `scriptService.executeNote(note, {})` inside `cls.init()`, as `run()`
  of the route spec does.
- `forgetErasedNotes()` works in a later task, after the erasure's transaction: wait for it
  (`settle()`) before checking.

## Both runners

Core specs run under the server runner and the standalone runner, so run both:

```bash
pnpm --filter server test services/keyring/script_secrets.spec
pnpm --filter standalone test services/keyring/script_secrets.spec
```

A core spec never imports the server's store: the standalone runner has no Node built-ins.

## The real store: SealedTableKeyring

A spec of a route, or of a server feature against the real store, uses a `SealedTableKeyring` in a
data directory of its own. `apps/server/src/routes/api/keyring.spec.ts` is the model:

```ts
vi.mock("../../services/data_dir.js", async (importOriginal) => {
    const original = await importOriginal<typeof import("../../services/data_dir.js")>();
    const { mkdtempSync } = await import("fs");
    const { tmpdir } = await import("os");
    const { join } = await import("path");
    return {
        ...original,
        default: {
            ...original.default,
            TRILIUM_DATA_DIR: mkdtempSync(join(tmpdir(), "trilium-keyring-spec-"))
        }
    };
});

beforeAll(async () => {
    getSql().execute("DELETE FROM keyring");
    keyring = new SealedTableKeyring({
        dataDir: dataDir.TRILIUM_DATA_DIR,
        environment: { password: null, previousPassword: null, protector: null, reason: null }
    });
    await keyring.setDocument(options.getOption("documentId"));
    initKeyring(keyring);
});

afterAll(() => fs.rmSync(dataDir.TRILIUM_DATA_DIR, { recursive: true, force: true }));
```

- The server specs share one database: delete the table's rows first, and remove what the spec
  wrote.
- `whenOpened()` settles once the key file is open, or the keyring is locked.
- A spec of the `password` protector passes a password in `environment` and a fast `kdf`, such as
  `{ N: 16384, r: 8, p: 1 }` (`FAST_KDF` of `sealed_table.spec.ts`).
- The spec of file permissions skips on Windows.

## Confirmations

- **`console`**: register it with a captured output, and read the code back from what it
  printed.

  ```ts
  let printed = "";
  registerNativeAuthority(createConsoleAuthority(dataDir.TRILIUM_DATA_DIR, (text) => {
      printed += text;
  }));

  function codeOf(ticket: { ticketId: string }): string {
      const pattern = new RegExp(
          `keyring-confirm-${ticket.ticketId}\\.txt\\n  Code: +([A-Z2-9]{10})`);
      return pattern.exec(printed)?.[1] ?? "";
  }
  ```

- **`page`**: `registerNativeAuthority(createPageAuthority())`, with the password in the
  `trilium-cred` header as the base64 of `user:<password>`. The route spec turns authentication on
  (`config.General.noAuthentication = false`, then `refreshAuth()`), signs in with a supertest
  agent (`/login` with `demo1234`), and sends the CSRF token from `/bootstrap`.
- **`native`**: `apps/desktop/src/services/keyring_authority.spec.ts` mocks `electron`.
- **The limits**: `new Confirmations(authority, () => clock)` with a fake authority and a clock,
  as `confirmations.spec.ts` does.

`registerNativeAuthority()` starts the confirmations afresh, so a spec file registers its
authority once, before its first ticket.

## Client specs

`apps/client/src/widgets/type_widgets/options/keyring/KeyringCards.spec.tsx` is the model for
the cards and dialogs. It mocks `services/server` with a table of routes (`get`,
`getWithSilentErrors`, `put`, `remove`, `postWithSilentErrors`, `postWithTimeout`,
`withCredentials`), `services/i18n` so that `t()` returns its key, `services/dialog`,
`services/toast`, `NoteLink` and `Modal`.

## Traps

- A store left installed leaks into the next test: put the unavailable store back in
  `afterEach`.
- Server specs assert the English text of `server.json`: the notices and the texts of operations.
  A change of wording updates them. Client and desktop specs assert keys.
- `getStatus()` is synchronous, but the store's other calls wait for its queue. A spec that writes
  and then reads awaits each call.
