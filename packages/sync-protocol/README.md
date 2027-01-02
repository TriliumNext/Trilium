# @triliumnext/sync-protocol

The protocol of Sync v2, the planned successor of Trilium's synchronization: the format of changes,
their encryption, and the rules by which a relay accepts or rejects them.

> [!IMPORTANT]
> In development, and not used by Trilium yet. It has the names and keys of registers, the types of a
> change and their wire format, the encryption and the signature of a change, the rules by which a relay
> compares the base of a change, the device side with its outbox and the resolution of conflicts, and the
> connection between the two. Devices pair with a code, sign in, and hold the signed list of devices. The
> contents of notes and files are inside the changes up to 4 KB, and larger ones move over HTTP in
> encrypted chunks. A new device starts from an encrypted snapshot that another device made. Passwords, the
> recovery key, rights, moves between scopes, compaction, erasures, devices that return after months and
> restored relays are missing. Nobody has reviewed the encryption yet. The design is in the Developer Guide, under
> [Sync v2](../../docs/Developer%20Guide/Developer%20Guide/Concepts/Synchronisation/Sync%20v2.md).

## Rules of this package

- **It imports nothing from Trilium**, not even types from `@triliumnext/commons` or
  `@triliumnext/core`. Both are under the AGPL, and this package is under Apache-2.0, so that other
  clients can use it. Core depends on it, never the reverse.
- **It doesn't know its platform.** It runs in Node, Electron, browser workers and Cloudflare Workers,
  so storage and crypto are interfaces that the host implements. For storage, the host only passes its
  SQLite connection as a `SqlDatabase`. `tsconfig.lib.json` leaves out the
  types of Node and of the DOM to enforce this.
- **The rules of Trilium's features stay in core**, such as the merge of reminder labels.

## Tests

```bash
pnpm --filter sync-protocol test
```

CI runs them with `--coverage`, and fails below 100%.

`src/simulation.spec.ts` lets three devices edit and delete notes over a network that loses, repeats and
reorders messages, while a fourth one joins later, mostly from a snapshot. It checks that they end with
the same data and that no edit disappears silently. A failure names its seed, which repeats the same run.
The specs of everything that uses a store run twice, in memory and in SQLite. To run only one of them, add
`--project memory` or `--project sqlite`.

After a change to the rules, raise `SEEDS` to 20,000 once, which takes about a minute: some faults appear
in fewer than one of 10,000 runs.

## Trying it

`dev/` has a relay over WebSocket and a device with a single note, for the terminal. Start the relay and
the first device, each in a terminal of its own:

```bash
pnpm --filter sync-protocol dev:relay
pnpm --filter sync-protocol dev:device laptop
```

To add a second device, type `invite` on the first one, and run the command that it prints in another
terminal. The new device shows a code. Type `approve <code>` on the first device.

A device also understands `title <text>`, `add <line>`, `show`, `devices`, `revoke <device>`, `offline`,
`online` and `quit`. To see a conflict, take one device offline and change the title on both. `PORT` sets
another port than 8765. The content of the note is a blob, which goes over HTTP once it takes more than 4 KB compressed.

> [!WARNING]
> Only for trying the protocol. The first device that reaches the relay creates the document, without a
> secret. It also holds the owner key without a password, so only it can add and revoke others. All notes
> are lost at the end. The relay accepts only connections from the same computer.

### Measuring with a real database

```bash
pnpm --filter sync-protocol dev:benchmark /path/to/copy-of-document.db
```

This starts a relay on this computer, uploads the registers and the blobs of the database from one device,
and downloads them on a second one, which reads the stream from its start. A third one starts from a
snapshot, so the two can be compared. It opens the file read-only and prints only numbers. Use a copy, as
Trilium can write to the original at the same time. The relay keeps the encrypted chunks in the folder for
temporary files until the end, which needs up to as much space as the blobs. Everything else stays in memory, unless `STORAGE` is set.

Three variables change what is measured:

- `STORAGE=/path/to/folder` keeps the data of the relay and of each device in SQLite databases in this folder,
  which must be empty. **They hold the titles and texts of the database without encryption**, so delete them
  afterwards. Use a real disk, as a folder in memory hides the time that writing takes.
- `LINK=20,100,30` puts a slower network between the devices and the relay: the speed up and down in
  Mbit/s, and the time of a round trip in milliseconds. It has neither TLS nor lost packets, so a real
  network is a little slower.
- `SAMPLE=10` takes one of ten notes, always the same ones. Compare only runs with the same sample, as a
  few large files can make up most of its size. With fewer than 100 changes, no snapshot is made, and the
  third device is left out.

## License

[Apache-2.0](LICENSE)
