# Development plan
Sync v2 is built on `main` in small steps behind a flag, not on a branch that lives for months. Code that is merged reaches nightly builds and releases, so the rules below keep it away from users until it is ready.

## Rules

1.  **A document uses v1 or v2, never both.** Converting a document is a step in one direction, and closes v1 for all its devices at once. Before that, v2 can watch and compare, but never applies changes to notes.
2.  **Nothing runs or loads unless v2 is enabled.** v2 loads with a dynamic `import()`, so that it stays out of the startup of the server and the desktop app, and out of the worker of the standalone version. A dependency added to core reaches the standalone bundle, which is the cost to weigh.
3.  **The flag belongs to the device.** `getPlatform().getEnv("TRILIUM_SYNC_V2")`, or an option that isn't synced. Not `experimentalFeatures`: it is synced, so v1 would enable v2 on other devices in the middle of their work.
4.  **New modules, few hooks.** v2 touches the files of v1 in one or two places: the end of a transaction, where the outbox is written, and the check of the flag. This keeps conflicts with other work small.
5.  **The tables of v2 are in the same database.** A change must enter the outbox in the same transaction as the entity. The server and the standalone version use SQLite in WAL mode, where an attached second file doesn't commit atomically with the first.
6.  **No migration while v2 is experimental.** v2 creates its tables, with the prefix `sync2_`, with `CREATE TABLE IF NOT EXISTS` when it is enabled. A migration comes with the release, so that each revision of the design doesn't need one.
7.  **No changelog entry** until users can notice something. Users of nightly builds get v2 only by setting the flag, and v2 warns that it is experimental.

## Steps

### Before step 1

Steps 1 and 3 already encrypt and verify signatures, so the support of AES-GCM, Ed25519 and X25519 in WebCrypto had to be known first. The results are under _Crypto in core_ in <a class="reference-link" href="Encryption%20and%20devices.md">Encryption and devices</a>. Node, Electron, Chromium, Firefox and WebKit on Linux were tested. Two tests on real devices remain:

*   **The iOS app**, whose page has the address `capacitor://localhost`: whether `crypto.subtle` exists in its worker, and whether the wrapped device keys survive a restart.
*   **The time on a phone** to open and verify the changes of a large snapshot, with WebCrypto and with the library.

### 1\. The protocol library

A new package, such as `packages/sync-protocol`: the format of changes, register keys, encryption, the rules for accepting and rejecting, and the compaction of one document. Plain TypeScript with interfaces for storage and for crypto, without any link to Trilium, under Apache-2.0. The interface for encryption and signatures is asynchronous, and the library never calls it inside a transaction of the storage. Hashes, from which register keys are made, have a synchronous interface of their own. See _Crypto in core_ in <a class="reference-link" href="Encryption%20and%20devices.md">Encryption and devices</a>. See [Licensing](#licensing) below.

### 2\. The simulation

Several devices and a relay in one process, over a network under the control of the test: messages reordered, dropped or repeated, answers that are lost, partitions, clocks that differ, restarts at any point, such as between sending a change and marking it as sent, devices with different versions that maintain and migrate the same data, or can't read each other's values, a relay or a device that goes back to an older state, two copies of the same device, a relay that sends old changes again or accepts conflicting ones, a note in two scopes that are held by different devices, a scope change during an edit. It checks two properties: all devices end up with the same data, and no edit is lost without a record of the conflict. The test compares the whole data itself, and also checks that the hashes of <a class="reference-link" href="Checks.md">Checks</a> find a fork, a replayed change, a skipped change and an incomplete snapshot when the test causes one. Each pair of conflicting changes runs in both orders, as a rule can hold in one order and fail in the other.

Every later step runs against it, so it comes early.

### 3\. The relay

On top of step 1, in two hosts: `apps/server` behind the flag, as the relay of its own document, and `apps/sync-relay-cloudflare`, the relay of many documents, with Durable Objects and R2. Both pass the same contract tests.

### 4\. Keys and devices

The life of the keys, as the encryption and the signatures of changes are already in step 1: creating and storing the name key and the device keys, new generations of scope keys, the owner key and the recovery key, pairing and revocation, through `getCrypto()`. The device keys go into the keyring, or into IndexedDB in the standalone version, and anonymized copies leave out the tables of Sync v2.

### 5\. Shadow mode

On real devices, v2 derives register writes from the `entity_changes` of v1 and the changes of the rows, synchronizes them with a development relay, and computes the state it would have, without applying anything. It reports where that state differs from the real state of v1.

*   This tests v2 on real data from the start, without any risk to the notes.
*   Every difference at a conflict is an edit that v1 lost without telling the user, which measures how often <a class="reference-link" href="Problems%20with%20v1.md">Problems with v1</a> actually happen.

### 6\. v2 in charge of test documents

_Convert this document to v2_: one device creates the keys of the document and uploads the latest write of every register as the start of the log. Then the other devices pair. The merges for each note type come in this step, code and text first, the text editor last.

### 7\. Release

v2 becomes the default for new setups, with a migration and the pages of the _Trilium database format_. Existing documents can convert, and v1 stays for the others.

Before the release, registers that need a newer version must be read-only, as described in <a class="reference-link" href="Compatibility%20between%20versions.md">Compatibility between versions</a>. A restored relay and a restored device must work too, as described in <a class="reference-link" href="Backups%20and%20restores.md">Backups and restores</a>. The action _Return the document to this backup_ can come later, as it only writes ordinary changes.

### After the release

Two parts aren't needed for the release:

*   **Synchronization for several users.** It also needs the branch for multiple users to be merged. Steps 1 to 4 touch nothing that the branch changes, so they can start at once.
*   **Private subtrees** on trusted servers, which replace the shared key of protected notes.

See _Order_ in <a class="reference-link" href="Multiple%20users.md">Multiple users</a>.

## Licensing

Trilium is under AGPL-3.0-or-later, and the monorepo already has packages under other licenses, such as `trilium-backup-container` (MIT) and `share-theme` (Apache-2.0). Sync v2 uses three licenses:

| Part | License | Reason |
| --- | --- | --- |
| `packages/sync-protocol`: the format of changes, messages, encryption, the client, the rules of one document | Apache-2.0 | Other clients can use it, and the AGPL app can include it. The patent grant matters for a library of protocol and crypto. |
| The relay of one document in `apps/server` | AGPL-3.0-or-later | It is part of the server, which stays under the AGPL. |
| `apps/sync-relay-cloudflare`: the relay of many documents, for several customers | FSL-1.1-ALv2 | Anybody can run it for themselves, but not offer it to others as a competing service. Each version becomes Apache-2.0 two years after its release. |

*   **Individuals and organizations can run every part for their own use.** The FSL only forbids a competing use: offering the relay to others as a product or service.
*   **The server stays a relay of one document**, like the sync server of v1, described under _One document on each sync server_ in <a class="reference-link" href="../../Synchronisation.md">Synchronisation</a>. The AGPL allows no further restriction, so the relay of many documents, which a hosted service needs, exists only under the FSL. A company that hosts a Trilium server for each customer can already do so today.
*   **The Apache package imports nothing under the AGPL**, not even types from `@triliumnext/commons` or `@triliumnext/core`. Core depends on it, never the reverse.
*   **The rules of Trilium features stay in core**, such as the merge of reminder labels and the check of notifications. They derive from AGPL code, and they aren't part of the protocol.
*   **Contributions to the FSL relay need a contributor agreement** that lets the project license them, as the project must hold the rights to that code.
*   **Each package states its license** in a `LICENSE` file and in the `license` field of its `package.json`. The README of the relay says that it is source-available, not open source.

A license protects the code, not the protocol: anybody can write another relay from the Apache package and this documentation. The name and the logo of Trilium, in a trademark policy, and the official relay offered by default in the app protect the service more than the license.

## In the meantime

Two small changes to v1 are worth making anyway.

### Syncing sooner

Start a sync a few seconds after a local change, instead of waiting for the 60-second timer. A notice of new changes from the server over long polling isn't worth building, as v2 replaces it.

### The order of siblings

Order branches with the same position by their note ID, as described under _Positions_ in <a class="reference-link" href="Conflicts%20and%20merges.md">Conflicts and merges</a>. In v1, two devices can already show such notes in a different order. These places compare only positions:

| Code | What it orders |
| --- | --- |
| `BNote.sortChildren()`, and the sorting of the branches in `becca_loader.ts` | The children in Becca, and so in exports, ETAPI and scripts |
| `FNote.sortChildren()` | The children in Froca |
| `sortChildren()` in `note_tree.ts` | The nodes of the note tree |
| `ORDER BY notePosition` in `shaca_loader.ts` | The children on shared pages |

*   **All of them compare the IDs with `<`**, and the SQL adds `noteId` to its `ORDER BY`, which gives the same order. `localeCompare()`, which `space_usage.ts` uses for this, depends on the language of the device.
*   **The order of some notes can change once** after the update, where a document already has notes with the same position.