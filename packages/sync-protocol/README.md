# @triliumnext/sync-protocol

The protocol of Sync v2, the planned successor of Trilium's synchronization: the format of changes,
their encryption, and the rules by which a relay accepts or rejects them.

> [!IMPORTANT]
> In development, and not used by Trilium yet. It has the names and keys of registers, the types of a
> change and their wire format, the rules by which a relay compares the base of a change, the device
> side with its outbox and the resolution of conflicts, and the connection between the two. Signatures,
> rights, encryption, scopes, erasures and restored relays are missing. The design is in the Developer
> Guide, under
> [Sync v2](../../docs/Developer%20Guide/Developer%20Guide/Concepts/Synchronisation/Sync%20v2.md).

## Rules of this package

- **It imports nothing from Trilium**, not even types from `@triliumnext/commons` or
  `@triliumnext/core`. Both are under the AGPL, and this package is under Apache-2.0, so that other
  clients can use it. Core depends on it, never the reverse.
- **It doesn't know its platform.** It runs in Node, Electron, browser workers and Cloudflare Workers,
  so storage and crypto are interfaces that the host implements. `tsconfig.lib.json` leaves out the
  types of Node and of the DOM to enforce this.
- **The rules of Trilium's features stay in core**, such as the merge of reminder labels.

## Tests

```bash
pnpm --filter sync-protocol test
```

CI runs them with `--coverage`, and fails below 100%.

`src/simulation.spec.ts` lets three devices edit and delete notes over a network that loses, repeats and
reorders messages, and checks that they end with the same data and that no edit disappears silently. A
failure names its seed, which repeats the same run. After a change to the rules, raise `SEEDS` to
20,000 once, which takes about a minute: some faults appear in fewer than one of 10,000 runs.

## Trying it

`dev/` has a relay over WebSocket and a device with a single note, for the terminal. Start each one in a
terminal of its own, and a second device with another name:

```bash
pnpm --filter sync-protocol dev:relay
pnpm --filter sync-protocol dev:device laptop
```

A device understands `title <text>`, `add <line>`, `show`, `offline`, `online` and `quit`. To see a
conflict, take one device offline and change the title on both. `PORT` sets another port than 8765.

> [!WARNING]
> Nothing is encrypted or signed, each device can choose its name, and all data is lost at the end. The
> relay accepts only connections from the same computer.

## License

[Apache-2.0](LICENSE)
